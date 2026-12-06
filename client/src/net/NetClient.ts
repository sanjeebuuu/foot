import {
  ClientMessage,
  decodeSnapshotPacket,
  encodeInputPacket,
  MatchMode,
  MatchSnapshot,
  PlayerInput,
  PlayerSnapshot,
  PowerupType,
  Role,
  RoomStateInfo,
  ServerMessage,
  Team,
  WirePlayerMeta,
} from '@football/shared';

export interface NetCallbacks {
  onStatusChange: (connected: boolean) => void;
  onPing: (ms: number) => void;
  onError: (message: string) => void;
  onJoinedRoom: (playerId: string, room: RoomStateInfo) => void;
  onRoomUpdate: (room: RoomStateInfo) => void;
  onMatchStarted: (playerId: string, room: RoomStateInfo) => void;
  onSnapshot: (snapshot: MatchSnapshot) => void;
  onGoalScored: (team: Team, scorerName: string | null, scoreBlue: number, scoreRed: number) => void;
  onPowerupPicked: (playerId: string, playerName: string, team: Team, powerupType: PowerupType) => void;
  onSimFx: (kind: 'kick' | 'pass' | 'tackle' | 'catch' | 'volley' | 'skill', x: number, z: number, power?: number) => void;
  onMatchEnded: (winner: Team | null, scoreBlue: number, scoreRed: number, players: PlayerSnapshot[]) => void;
}

const RECONNECT_STORAGE_KEY = 'football_reconnect_session';

export interface SavedReconnectInfo {
  roomCode: string;
  playerId: string;
  playerName: string;
  timestamp: number;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private pendingQueue: ClientMessage[] = [];
  private metaCache: { sig: number; players: WirePlayerMeta[] } = { sig: 0, players: [] };
  private idleSkips = 0;
  private lastSentSig = '';
  public playerId: string | null = null;
  public roomCode: string | null = null;
  public isConnected = false;

  constructor(private callbacks: NetCallbacks) {
    this.connect();
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.isConnected = true;
      this.callbacks.onStatusChange(true);
      while (this.pendingQueue.length > 0) {
        const queued = this.pendingQueue.shift()!;
        ws.send(JSON.stringify(queued));
      }
      this.send({ type: 'ping', clientTime: performance.now() });

      if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping', clientTime: performance.now() });
      }, 2000);
    });

    ws.addEventListener('message', (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(ev.data as string) as ServerMessage;
      } catch {
        return;
      }

      if (Array.isArray(msg)) {
        if (msg[0] === 's') {
          const decoded = decodeSnapshotPacket(msg, this.metaCache);
          if (decoded) {
            this.callbacks.onSnapshot(decoded);
          }
        }
        return;
      }

      switch (msg.type) {
        case 'pong':
          this.callbacks.onPing(Math.max(0, performance.now() - msg.clientTime));
          break;
        case 'error':
          this.callbacks.onError(msg.message);
          break;
        case 'joined_room':
          this.playerId = msg.playerId;
          this.roomCode = msg.room.roomCode;
          this.metaCache.sig = 0;
          this.callbacks.onJoinedRoom(msg.playerId, msg.room);
          break;
        case 'room_update':
          this.callbacks.onRoomUpdate(msg.room);
          break;
        case 'match_started':
          this.playerId = msg.playerId;
          this.roomCode = msg.room.roomCode;
          this.metaCache.sig = 0;
          this.lastSentSig = '';
          this.saveReconnectInfo(msg.room.roomCode, msg.playerId);
          this.callbacks.onMatchStarted(msg.playerId, msg.room);
          break;
        case 'snapshot':
          this.callbacks.onSnapshot(msg.snapshot);
          break;
        case 'goal_scored':
          this.callbacks.onGoalScored(msg.team, msg.scorerName, msg.scoreBlue, msg.scoreRed);
          break;
        case 'powerup_picked':
          this.callbacks.onPowerupPicked(msg.playerId, msg.playerName, msg.team, msg.powerupType);
          break;
        case 'sim_fx':
          this.callbacks.onSimFx(msg.kind, msg.x, msg.z, msg.power);
          break;
        case 'match_ended':
          this.clearReconnectInfo();
          this.callbacks.onMatchEnded(msg.winner, msg.scoreBlue, msg.scoreRed, msg.players);
          break;
      }
    });

    ws.addEventListener('close', () => {
      this.isConnected = false;
      this.callbacks.onStatusChange(false);
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      // Attempt gentle reconnect if dropped
      window.setTimeout(() => this.connect(), 2000);
    });

    ws.addEventListener('error', () => {
      this.isConnected = false;
      this.callbacks.onStatusChange(false);
    });
  }

  public quickPlay(playerName: string, mode: MatchMode): void {
    this.send({ type: 'quick_play', playerName, mode });
  }

  public createRoom(playerName: string, mode: MatchMode, isPrivate: boolean): void {
    this.send({ type: 'create_room', playerName, mode, isPrivate });
  }

  public joinRoom(playerName: string, roomCode: string): void {
    this.send({ type: 'join_room', playerName, roomCode });
  }

  public attemptReconnect(info: SavedReconnectInfo): void {
    this.send({
      type: 'reconnect',
      playerName: info.playerName,
      roomCode: info.roomCode,
      playerId: info.playerId,
    });
  }

  public selectSlot(team: Team, role: Role): void {
    this.send({ type: 'select_slot', team, role });
  }

  public toggleReady(ready: boolean): void {
    this.send({ type: 'toggle_ready', ready });
  }

  public startMatch(): void {
    this.send({ type: 'start_match' });
  }

  public rematch(): void {
    this.send({ type: 'rematch' });
  }

  public leaveRoom(): void {
    this.roomCode = null;
    this.clearReconnectInfo();
    this.send({ type: 'leave_room' });
  }

  public sendInput(input: PlayerInput): void {
    const wire = encodeInputPacket(input);
    const isIdle =
      wire[2] === 0 && wire[3] === 0 && wire[5] === 0 && wire[6] === 0 && wire[7] === 0;
    if (isIdle) {
      const sig = `${wire[4]}`;
      if (sig === this.lastSentSig && this.idleSkips < 3) {
        this.idleSkips += 1;
        return;
      }
      this.lastSentSig = sig;
      this.idleSkips = 0;
    } else {
      this.lastSentSig = '';
      this.idleSkips = 0;
    }
    this.send(wire);
  }

  public getSavedReconnectInfo(): SavedReconnectInfo | null {
    try {
      const raw = sessionStorage.getItem(RECONNECT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SavedReconnectInfo;
      if (Date.now() - parsed.timestamp > 30000) {
        sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  public clearReconnectInfo(): void {
    try {
      sessionStorage.removeItem(RECONNECT_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  private saveReconnectInfo(roomCode: string, playerId: string): void {
    try {
      const nameInput = document.getElementById('menu-name-input') as HTMLInputElement | null;
      const info: SavedReconnectInfo = {
        roomCode,
        playerId,
        playerName: nameInput?.value || 'Player',
        timestamp: Date.now(),
      };
      sessionStorage.setItem(RECONNECT_STORAGE_KEY, JSON.stringify(info));
    } catch {
      // ignore
    }
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      if (!Array.isArray(msg) && msg.type !== 'input' && msg.type !== 'ping') {
        this.pendingQueue.push(msg);
      }
    } else {
      if (!Array.isArray(msg) && msg.type !== 'input' && msg.type !== 'ping') {
        this.callbacks.onError('Not connected to server. Make sure the server is running (npm start or npm run dev).');
        this.connect();
      }
    }
  }
}
