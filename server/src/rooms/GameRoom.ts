import { WebSocket } from 'ws';
import {
  BotController,
  computeRosterSig,
  encodeSnapshotPacket,
  FIXED_DT,
  LobbySlot,
  MatchMode,
  MatchPhase,
  MatchSimulation,
  PlayerInput,
  PlayerSpawnConfig,
  RECONNECT_GRACE_SECONDS,
  Role,
  RoomStateInfo,
  ServerMessage,
  SNAPSHOT_INTERVAL_MS,
  Team,
} from '@football/shared';
import type RAPIER_NS from '@dimforge/rapier3d-compat';

interface ConnectedClient {
  playerId: string;
  playerName: string;
  ws: WebSocket;
}

interface DisconnectedHold {
  playerId: string;
  playerName: string;
  slotIndex: number;
  expiresAt: number;
}

function buildSlotsForMode(mode: MatchMode): LobbySlot[] {
  const perTeam = mode === '2v2' ? 2 : mode === '3v3' ? 3 : 4;
  const slots: LobbySlot[] = [];
  let idx = 0;

  for (const team of ['blue', 'red'] as const) {
    slots.push({
      slotIndex: idx++,
      team,
      role: 'keeper',
      playerId: null,
      playerName: null,
      connected: false,
      ready: false,
    });
    for (let i = 1; i < perTeam; i++) {
      slots.push({
        slotIndex: idx++,
        team,
        role: 'outfield',
        playerId: null,
        playerName: null,
        connected: false,
        ready: false,
      });
    }
  }
  return slots;
}

export class GameRoom {
  public readonly roomCode: string;
  public readonly mode: MatchMode;
  public readonly isPrivate: boolean;
  public hostId: string;
  public phase: MatchPhase = 'lobby';
  public slots: LobbySlot[];

  private RAPIER: typeof RAPIER_NS;
  private clients = new Map<string, ConnectedClient>();
  private disconnectedHolds = new Map<string, DisconnectedHold>();
  private sim: MatchSimulation | null = null;
  private bots = new BotController();
  private tickInterval: NodeJS.Timeout | null = null;
  private lastTickTime = 0;
  private accumulator = 0;
  private lastSnapshotTime = 0;
  private lastRosterSig = 0;
  private metaSyncCounter = 0;
  private forceMetaSync = true;
  private onEmpty: (roomCode: string) => void;

  constructor(
    RAPIER: typeof RAPIER_NS,
    roomCode: string,
    mode: MatchMode,
    isPrivate: boolean,
    hostId: string,
    onEmpty: (roomCode: string) => void
  ) {
    this.RAPIER = RAPIER;
    this.roomCode = roomCode;
    this.mode = mode;
    this.isPrivate = isPrivate;
    this.hostId = hostId;
    this.slots = buildSlotsForMode(mode);
    this.onEmpty = onEmpty;
  }

  public get connectedCount(): number {
    return this.clients.size;
  }

  public hasOpenSlot(): boolean {
    return this.slots.some((s) => s.playerId === null);
  }

  public getRoomInfo(): RoomStateInfo {
    return {
      roomCode: this.roomCode,
      mode: this.mode,
      isPrivate: this.isPrivate,
      hostId: this.hostId,
      phase: this.phase,
      slots: this.slots.map((s) => ({ ...s })),
    };
  }

  public addPlayer(playerId: string, playerName: string, ws: WebSocket): boolean {
    const cleanName = playerName.trim().slice(0, 16) || 'Player';
    // Prefer outfield slot first, fallback to keeper
    let slot = this.slots.find((s) => s.playerId === null && s.role === 'outfield');
    if (!slot) {
      slot = this.slots.find((s) => s.playerId === null);
    }
    if (!slot) return false;

    slot.playerId = playerId;
    slot.playerName = cleanName;
    slot.connected = true;
    slot.ready = false;

    this.clients.set(playerId, { playerId, playerName: cleanName, ws });

    // If match already running, swap bot slot to this human immediately!
    if (this.sim) {
      const simPlayer = this.findSimPlayerForSlot(slot.slotIndex);
      if (simPlayer) {
        simPlayer.isBot = false;
        simPlayer.name = cleanName;
        // Re-key simPlayer id if needed or map slot->id
        this.sim.players.delete(simPlayer.id);
        simPlayer.id = playerId;
        this.sim.players.set(playerId, simPlayer);
      }
    }

    this.sendTo(ws, { type: 'joined_room', playerId, room: this.getRoomInfo() });
    this.forceMetaSync = true;
    this.broadcastRoomUpdate();
    return true;
  }

  public reconnectPlayer(playerId: string, playerName: string, ws: WebSocket): boolean {
    const hold = this.disconnectedHolds.get(playerId);
    if (!hold || Date.now() > hold.expiresAt) {
      this.disconnectedHolds.delete(playerId);
      return false;
    }
    const slot = this.slots[hold.slotIndex];
    if (!slot || slot.playerId !== playerId) return false;

    this.disconnectedHolds.delete(playerId);
    slot.connected = true;
    slot.playerName = playerName.trim().slice(0, 16) || hold.playerName;
    this.clients.set(playerId, { playerId, playerName: slot.playerName, ws });

    if (this.sim) {
      const sp = this.sim.players.get(playerId);
      if (sp) {
        sp.isBot = false;
        sp.name = slot.playerName;
      }
    }

    this.sendTo(ws, { type: 'joined_room', playerId, room: this.getRoomInfo() });
    if (this.phase !== 'lobby') {
      this.sendTo(ws, { type: 'match_started', playerId, room: this.getRoomInfo() });
    }
    this.broadcastRoomUpdate();
    return true;
  }

  public selectSlot(playerId: string, team: Team, role: Role): void {
    if (this.phase !== 'lobby') return;
    const currentSlot = this.slots.find((s) => s.playerId === playerId);
    const targetSlot = this.slots.find(
      (s) => s.team === team && s.role === role && s.playerId === null
    );
    if (!currentSlot || !targetSlot) return;

    targetSlot.playerId = currentSlot.playerId;
    targetSlot.playerName = currentSlot.playerName;
    targetSlot.connected = currentSlot.connected;
    targetSlot.ready = false;

    currentSlot.playerId = null;
    currentSlot.playerName = null;
    currentSlot.connected = false;
    currentSlot.ready = false;

    this.broadcastRoomUpdate();
  }

  public toggleReady(playerId: string, ready: boolean): void {
    if (this.phase !== 'lobby') return;
    const slot = this.slots.find((s) => s.playerId === playerId);
    if (!slot) return;
    slot.ready = ready;
    this.broadcastRoomUpdate();
  }

  public startMatch(requesterId: string): void {
    if (this.phase !== 'lobby' && this.phase !== 'finished') return;
    if (requesterId !== this.hostId) return;

    const roster: PlayerSpawnConfig[] = this.slots.map((s) => ({
      id: s.playerId ?? `bot-${s.slotIndex}`,
      name: s.playerName ?? `${s.team === 'blue' ? 'Blue' : 'Red'} ${s.role === 'keeper' ? 'GK' : `Bot ${s.slotIndex + 1}`}`,
      team: s.team,
      role: s.role,
      isBot: s.playerId === null || !s.connected,
    }));

    this.bots.clear();
    if (!this.sim) {
      this.sim = new MatchSimulation(this.RAPIER, roster);
    } else {
      this.sim.resetMatch(roster);
    }

    this.phase = this.sim.phase;
    for (const c of this.clients.values()) {
      this.sendTo(c.ws, {
        type: 'match_started',
        playerId: c.playerId,
        room: this.getRoomInfo(),
      });
    }

    this.startLoop();
  }

  public handleInput(playerId: string, rawInput: PlayerInput): void {
    if (!this.sim) return;
    const p = this.sim.players.get(playerId);
    if (!p || p.isBot) return;

    // Anti-cheat validation: enforce monotonic sequence and bounded values
    if (typeof rawInput.seq !== 'number' || rawInput.seq <= p.lastSeq) return;

    const clampUnit = (v: number): number =>
      Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;

    const cleanInput: PlayerInput = {
      seq: rawInput.seq,
      moveX: clampUnit(rawInput.moveX),
      moveZ: clampUnit(rawInput.moveZ),
      aimYaw: Number.isFinite(rawInput.aimYaw) ? rawInput.aimYaw : p.yaw,
      sprint: Boolean(rawInput.sprint),
      passHold: Boolean(rawInput.passHold),
      shootHold: Boolean(rawInput.shootHold),
      lofted: Boolean(rawInput.lofted),
      curve: clampUnit(rawInput.curve),
      // Preserve unconsumed one-shot edge triggers if multiple inputs arrive before the next 60Hz tick
      tackle: Boolean(rawInput.tackle) || p.latestInput.tackle,
      press: Boolean(rawInput.press),
      skillMove: Boolean(rawInput.skillMove) || p.latestInput.skillMove,
      dive:
        rawInput.dive === 1 || rawInput.dive === 2 || rawInput.dive === 3
          ? rawInput.dive
          : p.latestInput.dive,
    };

    this.sim.applyInput(playerId, cleanInput);
  }

  public handleDisconnect(playerId: string, immediateLeave: boolean): void {
    this.clients.delete(playerId);
    const slot = this.slots.find((s) => s.playerId === playerId);

    if (slot) {
      if (this.phase === 'lobby' || immediateLeave) {
        slot.playerId = null;
        slot.playerName = null;
        slot.connected = false;
        slot.ready = false;
        this.disconnectedHolds.delete(playerId);

        if (this.sim) {
          const sp = this.sim.players.get(playerId);
          if (sp) {
            sp.isBot = true;
            sp.name = `${sp.team === 'blue' ? 'Blue' : 'Red'} Bot`;
          }
        }
      } else {
        // Reserve slot for 30s while bot takes over
        slot.connected = false;
        this.disconnectedHolds.set(playerId, {
          playerId,
          playerName: slot.playerName ?? 'Player',
          slotIndex: slot.slotIndex,
          expiresAt: Date.now() + RECONNECT_GRACE_SECONDS * 1000,
        });
        if (this.sim) {
          const sp = this.sim.players.get(playerId);
          if (sp) {
            sp.isBot = true;
          }
        }
      }
    }

    // Reassign host if needed
    if (this.hostId === playerId) {
      const next = this.clients.values().next().value as ConnectedClient | undefined;
      if (next) {
        this.hostId = next.playerId;
      }
    }

    this.broadcastRoomUpdate();
    this.checkEmptyCleanup();
  }

  private findSimPlayerForSlot(slotIndex: number) {
    if (!this.sim) return undefined;
    const slot = this.slots[slotIndex];
    if (!slot) return undefined;
    return this.sim.players.get(`bot-${slotIndex}`) ??
      Array.from(this.sim.players.values()).find((p) => p.team === slot.team && p.role === slot.role && p.isBot);
  }

  private startLoop(): void {
    if (this.tickInterval) return;
    this.lastTickTime = Date.now();
    this.lastSnapshotTime = 0;
    this.forceMetaSync = true;
    this.metaSyncCounter = 0;

    this.tickInterval = setInterval(() => {
      this.onTick();
    }, 1000 / 60);
  }

  private onTick(): void {
    if (!this.sim) return;

    const now = Date.now();
    const elapsed = Math.min(0.1, (now - this.lastTickTime) / 1000);
    this.lastTickTime = now;
    this.accumulator += elapsed;

    // Expire reconnect holds
    if (this.disconnectedHolds.size > 0) {
      let changed = false;
      for (const [id, hold] of this.disconnectedHolds.entries()) {
        if (now > hold.expiresAt) {
          this.disconnectedHolds.delete(id);
          const slot = this.slots[hold.slotIndex];
          if (slot && slot.playerId === id && !slot.connected) {
            slot.playerId = null;
            slot.playerName = null;
            changed = true;
          }
        }
      }
      if (changed) {
        this.broadcastRoomUpdate();
        this.checkEmptyCleanup();
      }
    }

    while (this.accumulator >= FIXED_DT) {
      this.bots.generateInputs(this.sim);
      this.sim.step(FIXED_DT);
      // Clear consumed one-shot edge triggers after each stepped simulation tick
      for (const sp of this.sim.players.values()) {
        if (!sp.isBot) {
          sp.latestInput.tackle = false;
          sp.latestInput.skillMove = false;
          sp.latestInput.dive = 0;
        }
      }
      this.accumulator -= FIXED_DT;

      const events = this.sim.drainEvents();
      for (const ev of events) {
        if (ev.type === 'goal' && ev.team) {
          this.broadcast({
            type: 'goal_scored',
            team: ev.team,
            scorerName: ev.scorerName ?? null,
            scoreBlue: this.sim.scoreBlue,
            scoreRed: this.sim.scoreRed,
          });
        } else if (ev.type === 'powerup' && ev.powerupType && ev.team && ev.playerId) {
          this.broadcast({
            type: 'powerup_picked',
            playerId: ev.playerId,
            playerName: ev.playerName ?? 'Player',
            team: ev.team,
            powerupType: ev.powerupType,
          });
        } else if (
          ev.type === 'kick' ||
          ev.type === 'pass' ||
          ev.type === 'tackle' ||
          ev.type === 'catch' ||
          ev.type === 'volley' ||
          ev.type === 'skill'
        ) {
          this.broadcast({
            type: 'sim_fx',
            kind: ev.type,
            x: ev.x ?? 0,
            z: ev.z ?? 0,
            power: ev.power,
          });
        } else if (ev.type === 'match_end') {
          this.phase = 'finished';
          this.broadcast({
            type: 'match_ended',
            winner: this.sim.winner,
            scoreBlue: this.sim.scoreBlue,
            scoreRed: this.sim.scoreRed,
            players: this.sim.getSnapshot(now).players,
          });
          this.broadcastRoomUpdate();
        }
      }
    }

    this.phase = this.sim.phase;

    if (this.clients.size > 0 && this.phase !== 'finished' && now - this.lastSnapshotTime >= SNAPSHOT_INTERVAL_MS) {
      this.lastSnapshotTime = now;
      const snapshot = this.sim.getSnapshot(now);
      const rosterSig = computeRosterSig(snapshot.players);
      this.metaSyncCounter += 1;
      const includeMeta =
        this.forceMetaSync || rosterSig !== this.lastRosterSig || this.metaSyncCounter >= 60;
      if (includeMeta) {
        this.forceMetaSync = false;
        this.lastRosterSig = rosterSig;
        this.metaSyncCounter = 0;
      }
      this.broadcast(encodeSnapshotPacket(snapshot, rosterSig, includeMeta));
    }
  }

  private checkEmptyCleanup(): void {
    if (this.clients.size === 0 && this.disconnectedHolds.size === 0) {
      this.destroy();
      this.onEmpty(this.roomCode);
    }
  }

  public destroy(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    this.clients.clear();
  }

  private broadcastRoomUpdate(): void {
    this.broadcast({ type: 'room_update', room: this.getRoomInfo() });
  }

  private broadcast(msg: ServerMessage): void {
    const raw = JSON.stringify(msg);
    for (const c of this.clients.values()) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(raw);
      }
    }
  }

  private sendTo(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}
