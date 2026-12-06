import './style.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BALL_RADIUS,
  BotController,
  DRIBBLE_OFFSET_DIST,
  FIXED_DT,
  MatchMode,
  MatchSimulation,
  MatchSnapshot,
  PlayerSnapshot,
  PlayerSpawnConfig,
  RoomStateInfo,
} from '@football/shared';
import { buildPitchScene } from './scene/PitchBuilder';
import { animatePlayerVisual, createPlayerVisual, drawNameplate, PlayerVisual } from './scene/PlayerMesh';
import { InputManager } from './input/InputManager';
import { Hud } from './ui/Hud';
import { MenuOverlay } from './ui/MenuOverlay';
import { NetClient } from './net/NetClient';
import { StateSync } from './net/StateSync';
import { SoundFX } from './audio/SoundFX';

type AppMode = 'menu' | 'offline' | 'online';

function buildPracticeRoster(name: string, mode: MatchMode): PlayerSpawnConfig[] {
  const perTeam = mode === '2v2' ? 2 : mode === '3v3' ? 3 : 4;
  const roster: PlayerSpawnConfig[] = [
    { id: 'local-player', name, team: 'blue', role: 'outfield', isBot: false },
    { id: 'blue-gk', name: 'Blue GK', team: 'blue', role: 'keeper', isBot: true },
  ];
  for (let i = 2; i < perTeam; i++) {
    roster.push({
      id: `blue-bot-${i}`,
      name: `Blue ${i}`,
      team: 'blue',
      role: 'outfield',
      isBot: true,
    });
  }
  roster.push({ id: 'red-gk', name: 'Red GK', team: 'red', role: 'keeper', isBot: true });
  for (let i = 1; i < perTeam; i++) {
    roster.push({
      id: `red-bot-${i}`,
      name: `Red ${i}`,
      team: 'red',
      role: 'outfield',
      isBot: true,
    });
  }
  return roster;
}

async function main(): Promise<void> {
  const uiRoot = document.getElementById('ui-root') as HTMLDivElement;
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

  try {
    await RAPIER.init();
  } catch (err) {
    showFatalError(uiRoot, 'Unable to initialize 3D physics engine (WebAssembly). Please use a modern browser.');
    console.error(err);
    return;
  }

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch (err) {
    showFatalError(uiRoot, 'WebGL is unavailable on this device or browser.');
    console.error(err);
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200);
  const { ballMesh } = buildPitchScene(scene);

  const sfx = new SoundFX();
  const input = new InputManager(canvas);
  const stateSync = new StateSync();

  let appMode: AppMode = 'menu';
  let localId = 'local-player';
  let currentRoom: RoomStateInfo | null = null;
  let offlineSim: MatchSimulation | null = null;
  let offlineBots: BotController | null = null;
  let broadcastCam = false;
  let postMatchShown = false;

  input.setCameraToggleListener(() => {
    broadcastCam = !broadcastCam;
  });

  const visuals = new Map<string, { vis: PlayerVisual; lastName: string }>();
  const powerupMeshes = new Map<string, THREE.Group>();
  const powerupGeo = new THREE.OctahedronGeometry(0.4, 0);
  const powerupColors: Record<string, number> = {
    speed: 0x06b6d4,
    power_shot: 0xf97316,
    freeze_grief: 0x38bdf8,
    magnet_grief: 0xa855f7,
    shield: 0x10b981,
  };
  const powerupLabels: Record<string, { text: string; color: string }> = {
    speed: { text: '⚡ SPEED', color: '#22d3ee' },
    power_shot: { text: '🔥 POWER SHOT', color: '#fb923c' },
    freeze_grief: { text: '❄️ FREEZE', color: '#7dd3fc' },
    magnet_grief: { text: '🧲 SNATCH', color: '#c084fc' },
    shield: { text: '🛡️ SHIELD', color: '#34d399' },
  };

  const makePowerupLabelSprite = (type: string): THREE.Sprite => {
    const info = powerupLabels[type] ?? { text: type.toUpperCase(), color: '#fde047' };
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(2, 6, 23, 0.9)';
      ctx.strokeText(info.text, 128, 32);
      ctx.fillStyle = info.color;
      ctx.fillText(info.text, 128, 32);
    }
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.y = 0.72;
    sprite.scale.set(1.15, 0.28, 1);
    return sprite;
  };

  const syncPowerups = (orbs: MatchSnapshot['powerups'], timeSec: number): void => {
    for (const [id, grp] of powerupMeshes.entries()) {
      let found = false;
      for (let j = 0; j < orbs.length; j++) {
        if (orbs[j]!.id === id) {
          found = true;
          break;
        }
      }
      if (!found) {
        scene.remove(grp);
        powerupMeshes.delete(id);
      }
    }
    for (let i = 0; i < orbs.length; i++) {
      const orb = orbs[i]!;
      let grp = powerupMeshes.get(orb.id);
      if (!grp) {
        grp = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({
          color: powerupColors[orb.type] ?? 0xfacc15,
          emissive: powerupColors[orb.type] ?? 0xfacc15,
          emissiveIntensity: 0.45,
          roughness: 0.25,
          flatShading: true,
        });
        const orbMesh = new THREE.Mesh(powerupGeo, mat);
        grp.add(orbMesh);
        grp.add(makePowerupLabelSprite(orb.type));
        scene.add(grp);
        powerupMeshes.set(orb.id, grp);
      }
      grp.position.set(orb.x, 0.7 + Math.sin(timeSec * 3.2 + i) * 0.14, orb.z);
      grp.children[0]!.rotation.y = timeSec * 2.2;
    }
  };

  const clearVisuals = (): void => {
    for (const entry of visuals.values()) {
      scene.remove(entry.vis.group);
    }
    visuals.clear();
    for (const mesh of powerupMeshes.values()) {
      scene.remove(mesh);
    }
    powerupMeshes.clear();
  };

  // Pre-allocated Ball Speed Trail (zero per-frame allocations)
  const TRAIL_COUNT = 12;
  const trailMeshes: THREE.Mesh[] = [];
  const trailPositions: THREE.Vector3[] = [];
  const trailGeo = new THREE.SphereGeometry(0.24, 8, 6);
  for (let i = 0; i < TRAIL_COUNT; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0,
    });
    const m = new THREE.Mesh(trailGeo, mat);
    m.visible = false;
    scene.add(m);
    trailMeshes.push(m);
    trailPositions.push(new THREE.Vector3());
  }
  let trailHead = 0;
  let lastBallX = 0;
  let lastBallY = 0.36;
  let lastBallZ = 0;

  // Pre-allocated Impact Particle Pool (turf dust, kick sparks, goal confetti)
  interface Particle {
    mesh: THREE.Mesh;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    maxLife: number;
  }
  const PARTICLE_COUNT = 28;
  const particles: Particle[] = [];
  const particleGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
    const mesh = new THREE.Mesh(particleGeo, mat);
    mesh.visible = false;
    scene.add(mesh);
    particles.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4 });
  }
  let particleCursor = 0;
  let camShake = 0;
  let footstepTimer = 0;

  // Pre-allocated Instant Goal Replay ring buffer (zero per-frame allocations)
  interface ReplayPlayerSlot {
    snapshot: PlayerSnapshot | null;
    x: number;
    y: number;
    z: number;
    yaw: number;
  }
  interface ReplayFrame {
    t: number;
    bx: number;
    by: number;
    bz: number;
    bqx: number;
    bqy: number;
    bqz: number;
    bqw: number;
    playerCount: number;
    players: ReplayPlayerSlot[];
  }
  const REPLAY_WINDOW_MS = 3500;
  const REPLAY_CAP = 240;
  const MAX_REPLAY_PLAYERS = 8;
  const replayRing: ReplayFrame[] = Array.from({ length: REPLAY_CAP }, () => ({
    t: 0,
    bx: 0,
    by: 0.36,
    bz: 0,
    bqx: 0,
    bqy: 0,
    bqz: 0,
    bqw: 1,
    playerCount: 0,
    players: Array.from({ length: MAX_REPLAY_PLAYERS }, () => ({
      snapshot: null,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
    })),
  }));
  let replayHead = 0;
  let replayCount = 0;
  let lastReplayRecordMs = 0;
  let replayActive = false;
  let replayStartTime = 0;
  let replayGoalTime: number | null = null;
  const replayIndices: number[] = [];
  const replayQ1 = new THREE.Quaternion();
  const replayQ2 = new THREE.Quaternion();
  const replayQOut = new THREE.Quaternion();

  const recordReplayFrame = (
    snap: MatchSnapshot,
    nowMs: number,
    bx: number,
    by: number,
    bz: number,
    bqx: number,
    bqy: number,
    bqz: number,
    bqw: number
  ): void => {
    const inLivePlay = snap.phase === 'playing' || snap.phase === 'golden_goal';
    // Continue recording ~0.6s after goal so ball entering & hitting the net is captured
    const inPostGoalTail = snap.phase === 'goal' && snap.phaseTimer >= 4.35;

    if (snap.phase === 'goal' && replayGoalTime === null) {
      replayGoalTime = nowMs;
    }

    if (!inLivePlay && !inPostGoalTail) {
      if (snap.phase === 'kickoff') {
        replayActive = false;
        replayGoalTime = null;
        replayCount = 0;
        replayHead = 0;
      }
      return;
    }

    if (nowMs - lastReplayRecordMs < 16) return;
    lastReplayRecordMs = nowMs;

    const slot = replayRing[replayHead]!;
    slot.t = nowMs;
    slot.bx = bx;
    slot.by = by;
    slot.bz = bz;
    slot.bqx = bqx;
    slot.bqy = bqy;
    slot.bqz = bqz;
    slot.bqw = bqw;

    const pLen = Math.min(MAX_REPLAY_PLAYERS, snap.players.length);
    slot.playerCount = pLen;
    for (let i = 0; i < pLen; i++) {
      const p = snap.players[i]!;
      const rp = slot.players[i]!;
      const visEntry = visuals.get(p.id);
      rp.snapshot = p;
      rp.x = visEntry ? visEntry.vis.group.position.x : p.x;
      rp.y = visEntry ? visEntry.vis.group.position.y : p.y;
      rp.z = visEntry ? visEntry.vis.group.position.z : p.z;
      rp.yaw = visEntry ? -visEntry.vis.group.rotation.y : p.yaw;
    }

    replayHead = (replayHead + 1) % REPLAY_CAP;
    if (replayCount < REPLAY_CAP) replayCount += 1;
  };

  const renderGoalReplay = (nowMs: number, frameDt: number): void => {
    if (!replayActive) {
      replayActive = true;
      replayStartTime = nowMs;
      replayIndices.length = 0;
      const gTime = replayGoalTime ?? nowMs;
      const startCut = gTime - 2450;
      const endCut = gTime + 650;
      const startIdx = (replayHead - replayCount + REPLAY_CAP) % REPLAY_CAP;
      for (let i = 0; i < replayCount; i++) {
        const idx = (startIdx + i) % REPLAY_CAP;
        const f = replayRing[idx]!;
        if (f.t >= startCut && f.t <= endCut && f.t >= gTime - REPLAY_WINDOW_MS) {
          replayIndices.push(idx);
        }
      }
      if (replayIndices.length === 0 && replayCount > 0) {
        for (let i = 0; i < replayCount; i++) {
          replayIndices.push((startIdx + i) % REPLAY_CAP);
        }
      }
    }
    const rLen = replayIndices.length;
    if (rLen === 0) return;

    // Smooth 1.0x real-time playback over the exact 3s before the goal
    const firstT = replayRing[replayIndices[0]!]!.t;
    const lastT = replayRing[replayIndices[rLen - 1]!]!.t;
    const targetT = Math.min(lastT, firstT + (nowMs - replayStartTime));

    let idxA = replayIndices[0]!;
    let idxB = replayIndices[rLen - 1]!;
    for (let i = 0; i < rLen - 1; i++) {
      const a = replayIndices[i]!;
      const b = replayIndices[i + 1]!;
      if (replayRing[a]!.t <= targetT && replayRing[b]!.t >= targetT) {
        idxA = a;
        idxB = b;
        break;
      }
    }
    if (targetT >= lastT) {
      idxA = replayIndices[rLen - 1]!;
      idxB = idxA;
    }

    const fA = replayRing[idxA]!;
    const fB = replayRing[idxB]!;
    const span = fB.t - fA.t;
    const alpha = span > 0.001 ? Math.max(0, Math.min(1, (targetT - fA.t) / span)) : 0;
    const timeSec = nowMs * 0.001;

    for (let i = 0; i < fA.playerCount; i++) {
      const pA = fA.players[i]!;
      const pB = i < fB.playerCount ? fB.players[i]! : pA;
      if (!pA.snapshot) continue;
      const ix = pA.x + (pB.x - pA.x) * alpha;
      const iy = pA.y + (pB.y - pA.y) * alpha;
      const iz = pA.z + (pB.z - pA.z) * alpha;
      let dYaw = pB.yaw - pA.yaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const iyaw = pA.yaw + dYaw * alpha;
      updatePlayerVisual(pA.snapshot, ix, iy, iz, iyaw, timeSec, frameDt);
    }

    const bx = fA.bx + (fB.bx - fA.bx) * alpha;
    const by = fA.by + (fB.by - fA.by) * alpha;
    const bz = fA.bz + (fB.bz - fA.bz) * alpha;
    replayQ1.set(fA.bqx, fA.bqy, fA.bqz, fA.bqw);
    replayQ2.set(fB.bqx, fB.bqy, fB.bqz, fB.bqw);
    replayQOut.slerpQuaternions(replayQ1, replayQ2, alpha);

    ballMesh.position.set(bx, by, bz);
    ballMesh.quaternion.copy(replayQOut);
    updateBallTrail(bx, by, bz, frameDt);

    // Broadcast replay camera angle with frame-rate-independent smoothing
    const dtClamped = Math.min(frameDt, 0.05);
    const camAlpha = 1 - Math.exp(-8.5 * dtClamped);
    const lookAlpha = 1 - Math.exp(-10 * dtClamped);
    targetCamPos.set(bx * 0.45, 16.5, 23);
    targetCamLook.set(bx * 0.65, 0.8, bz * 0.45);
    camPos.lerp(targetCamPos, camAlpha);
    camLook.lerp(targetCamLook, lookAlpha);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  };

  const spawnBurst = (x: number, y: number, z: number, color: number, count: number, spread: number): void => {
    for (let i = 0; i < count; i++) {
      const p = particles[particleCursor]!;
      particleCursor = (particleCursor + 1) % PARTICLE_COUNT;
      p.mesh.position.set(x, y, z);
      (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
      p.vx = (Math.random() - 0.5) * spread;
      p.vy = 1.5 + Math.random() * (spread * 0.6);
      p.vz = (Math.random() - 0.5) * spread;
      p.maxLife = 0.32 + Math.random() * 0.25;
      p.life = p.maxLife;
      p.mesh.visible = true;
    }
  };

  const triggerFx = (
    kind: 'kick' | 'pass' | 'tackle' | 'catch' | 'volley' | 'skill',
    x: number,
    z: number,
    power = 20
  ): void => {
    if (kind === 'kick') {
      sfx.playKick(power);
      if (power > 23) {
        camShake = Math.min(0.45, camShake + 0.18);
        spawnBurst(x, 0.35, z, 0xfacc15, 7, 7);
      }
    } else if (kind === 'volley') {
      sfx.playVolley();
      camShake = Math.min(0.55, camShake + 0.26);
      spawnBurst(x, 0.7, z, 0xf97316, 10, 9);
    } else if (kind === 'pass') {
      sfx.playPass();
    } else if (kind === 'tackle') {
      sfx.playTackle();
      camShake = Math.min(0.35, camShake + 0.12);
      spawnBurst(x, 0.15, z, 0x4ade80, 6, 5);
    } else if (kind === 'catch') {
      sfx.playCatch();
    } else if (kind === 'skill') {
      sfx.playSkill();
      spawnBurst(x, 0.3, z, 0x38bdf8, 6, 4.5);
    }
  };

  const updatePlayerVisual = (
    p: PlayerSnapshot,
    x: number,
    y: number,
    z: number,
    yaw: number,
    timeSec: number,
    dt = 0.016
  ): void => {
    let entry = visuals.get(p.id);
    if (!entry) {
      const vis = createPlayerVisual(p.name, p.team, p.role, p.id === localId);
      scene.add(vis.group);
      entry = { vis, lastName: p.name };
      visuals.set(p.id, entry);
    } else if (entry.lastName !== p.name) {
      drawNameplate(entry.vis.labelCanvas, entry.vis.labelTexture, p.name, p.team, p.id === localId);
      entry.lastName = p.name;
    }

    const vis = entry.vis;
    vis.group.position.set(x, y, z);
    vis.group.rotation.y = -yaw;
    animatePlayerVisual(vis, p, timeSec, p.id === localId, input.getAimYaw(), dt);
  };

  let menu!: MenuOverlay;
  let hud!: Hud;

  const net = new NetClient({
    onStatusChange: (connected) => {
      if (!connected && appMode === 'online') {
        hud.setPing(null);
      }
    },
    onPing: (ms) => {
      if (appMode === 'online') hud.setPing(ms);
    },
    onError: (message) => {
      menu.showError(message);
    },
    onJoinedRoom: (playerId, room) => {
      localId = playerId;
      currentRoom = room;
      if (room.phase === 'lobby') {
        menu.showLobby(room, playerId);
      }
    },
    onRoomUpdate: (room) => {
      currentRoom = room;
      if (appMode === 'menu' && room.phase === 'lobby') {
        menu.showLobby(room, localId);
      }
    },
    onMatchStarted: (playerId, room) => {
      localId = playerId;
      currentRoom = room;
      appMode = 'online';
      postMatchShown = false;
      offlineSim = null;
      clearVisuals();
      stateSync.reset(playerId);
      const mySlot = room.slots.find((s) => s.playerId === playerId);
      input.setAimYaw(mySlot?.team === 'red' ? Math.PI : 0);
      input.setEnabled(true);
      menu.hide();
      hud.setVisible(true);
      sfx.unlock();
      sfx.playWhistle();
    },
    onSnapshot: (snapshot) => {
      if (appMode !== 'online') return;
      stateSync.pushSnapshot(snapshot);
    },
    onGoalScored: (team) => {
      sfx.playGoal();
      camShake = 0.55;
      spawnBurst(ballPosScratch.x, 1.4, ballPosScratch.z, team === 'blue' ? 0x60a5fa : 0xf87171, 18, 13);
    },
    onPowerupPicked: (_playerId, playerName, team, powerupType) => {
      sfx.playPowerup();
      hud.showPowerupToast(playerName, team, powerupType);
    },
    onSimFx: (kind, x, z, power) => {
      triggerFx(kind, x, z, power);
    },
    onMatchEnded: (winner, scoreBlue, scoreRed, players) => {
      if (appMode !== 'online') return;
      postMatchShown = true;
      input.setEnabled(false);
      sfx.playWhistle();
      const canRematch = currentRoom?.hostId === localId;
      menu.showPostMatch(winner, scoreBlue, scoreRed, Boolean(canRematch), players);
    },
  });

  const enterMenu = (): void => {
    if (appMode === 'online') {
      net.leaveRoom();
    }
    appMode = 'menu';
    offlineSim = null;
    offlineBots = null;
    currentRoom = null;
    postMatchShown = false;
    input.setEnabled(false);
    hud.setVisible(false);
    clearVisuals();
    menu.setReconnectCandidate(net.getSavedReconnectInfo());
    menu.showMain();
  };

  hud = new Hud(
    uiRoot,
    () => {
      sfx.muted = !sfx.muted;
      if (!sfx.muted) sfx.unlock();
      return sfx.muted;
    },
    enterMenu
  );

  let lastPracticeConfig: { name: string; mode: MatchMode } = { name: 'Striker', mode: '3v3' };

  const startPracticeMatch = (name: string, mode: MatchMode): void => {
    lastPracticeConfig = { name, mode };
    appMode = 'offline';
    localId = 'local-player';
    postMatchShown = false;
    clearVisuals();
    offlineSim = new MatchSimulation(RAPIER, buildPracticeRoster(name, mode));
    offlineBots = new BotController();
    input.setAimYaw(0);
    input.setEnabled(true);
    menu.hide();
    hud.setVisible(true);
    hud.setPing(null);
    sfx.unlock();
    sfx.playWhistle();
  };

  const startSoloPractice = (name: string): void => {
    appMode = 'offline';
    localId = 'local-player';
    postMatchShown = false;
    clearVisuals();
    offlineSim = new MatchSimulation(RAPIER, [
      { id: 'local-player', name, team: 'blue', role: 'outfield', isBot: false },
      { id: 'red-gk', name: 'Red GK', team: 'red', role: 'keeper', isBot: true },
    ]);
    offlineBots = new BotController();
    input.setAimYaw(0);
    input.setEnabled(true);
    menu.hide();
    hud.setVisible(true);
    hud.setPing(null);
    sfx.unlock();
    sfx.playWhistle();
  };

  menu = new MenuOverlay(uiRoot, {
    onQuickPlay: (name, mode) => {
      sfx.unlock();
      net.quickPlay(name, mode);
    },
    onCreatePrivate: (name, mode) => {
      sfx.unlock();
      net.createRoom(name, mode, true);
    },
    onJoinCode: (name, code) => {
      sfx.unlock();
      net.joinRoom(name, code);
    },
    onPractice: (name, mode) => {
      startPracticeMatch(name, mode);
    },
    onSoloPractice: (name) => {
      startSoloPractice(name);
    },
    onReconnect: (info) => {
      sfx.unlock();
      net.attemptReconnect(info);
    },
    onSelectSlot: (team, role) => net.selectSlot(team, role),
    onToggleReady: (ready) => net.toggleReady(ready),
    onStartMatch: () => net.startMatch(),
    onLeaveLobby: () => {
      net.leaveRoom();
      currentRoom = null;
      menu.showMain();
    },
    onRematch: () => {
      if (appMode === 'offline') {
        startPracticeMatch(lastPracticeConfig.name, lastPracticeConfig.mode);
      } else {
        net.rematch();
      }
    },
    onBackToMenu: enterMenu,
  });

  menu.setReconnectCandidate(net.getSavedReconnectInfo());
  menu.showMain();

  window.addEventListener('keydown', (e) => {
    if (appMode === 'menu' || e.repeat) return;
    if (e.code === 'KeyH') hud.toggleControls();
    if (e.code === 'KeyM') {
      sfx.muted = !sfx.muted;
      if (!sfx.muted) sfx.unlock();
      hud.syncMuteLabel(sfx.muted);
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Pre-allocated scratch structures for zero per-frame allocations
  let accumulator = 0;
  let lastTime = performance.now();
  const camPos = new THREE.Vector3(-12, 5, 0);
  const camLook = new THREE.Vector3(0, 1, 0);
  const targetCamPos = new THREE.Vector3();
  const targetCamLook = new THREE.Vector3();
  const ballPosScratch = new THREE.Vector3();
  const ballQuatScratch = new THREE.Quaternion();
  const localRenderScratch = { x: 0, y: 0, z: 0, yaw: 0 };
  let localPredSnapScratch: PlayerSnapshot | null = null;

  function animate(now: number): void {
    requestAnimationFrame(animate);
    const frameDt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (appMode === 'offline' && offlineSim && offlineBots) {
      accumulator += frameDt;
      while (accumulator >= FIXED_DT) {
        const camYaw = broadcastCam ? 0 : input.getAimYaw();
        const inp = input.sampleInput(camYaw);
        offlineSim.applyInput(localId, inp);
        offlineBots.generateInputs(offlineSim);
        offlineSim.step(FIXED_DT);
        accumulator -= FIXED_DT;

        for (const ev of offlineSim.drainEvents()) {
          if (ev.type === 'kick' || ev.type === 'pass' || ev.type === 'tackle' || ev.type === 'catch' || ev.type === 'volley' || ev.type === 'skill') {
            triggerFx(ev.type, ev.x ?? 0, ev.z ?? 0, ev.power);
          } else if (ev.type === 'whistle') {
            sfx.playWhistle();
          } else if (ev.type === 'goal') {
            sfx.playGoal();
            camShake = 0.55;
            const bp = offlineSim.ballBody.translation();
            spawnBurst(bp.x, 1.4, bp.z, ev.team === 'blue' ? 0x60a5fa : 0xf87171, 18, 13);
          } else if (ev.type === 'powerup' && ev.powerupType && ev.team) {
            sfx.playPowerup();
            hud.showPowerupToast(ev.playerName ?? 'Player', ev.team, ev.powerupType);
          } else if (ev.type === 'match_end' && !postMatchShown) {
            postMatchShown = true;
            input.setEnabled(false);
            menu.showPostMatch(
              offlineSim.winner,
              offlineSim.scoreBlue,
              offlineSim.scoreRed,
              true,
              offlineSim.getSnapshot(now).players
            );
          }
        }
      }

      const snap = offlineSim.getSnapshot(now);
      const timeSec = now * 0.001;
      let localPlayer: PlayerSnapshot | undefined;
      for (let i = 0; i < snap.players.length; i++) {
        if (snap.players[i]!.id === localId) {
          localPlayer = snap.players[i];
          break;
        }
      }
      hud.update(snap, localPlayer, input.isPointerLocked());

      if (snap.phase === 'goal' && snap.phaseTimer <= 3.0 && replayCount > 5) {
        renderGoalReplay(now, frameDt);
      } else {
        for (let i = 0; i < snap.players.length; i++) {
          const p = snap.players[i]!;
          updatePlayerVisual(p, p.x, p.y, p.z, p.yaw, timeSec, frameDt);
        }
        syncPowerups(snap.powerups, timeSec);
        ballMesh.position.set(snap.ball.x, snap.ball.y, snap.ball.z);
        ballMesh.quaternion.set(snap.ball.qx, snap.ball.qy, snap.ball.qz, snap.ball.qw);
        updateBallTrail(snap.ball.x, snap.ball.y, snap.ball.z, frameDt);
        updateFootsteps(localPlayer, frameDt);
        recordReplayFrame(
          snap,
          now,
          snap.ball.x,
          snap.ball.y,
          snap.ball.z,
          snap.ball.qx,
          snap.ball.qy,
          snap.ball.qz,
          snap.ball.qw
        );
        if (snap.phase === 'goal') {
          targetCamPos.set(snap.ball.x * 0.75, 8.5, 13);
          targetCamLook.set(snap.ball.x, 0.8, snap.ball.z);
          camPos.lerp(targetCamPos, 0.08);
          camLook.lerp(targetCamLook, 0.12);
          camera.position.copy(camPos);
          camera.lookAt(camLook);
        } else {
          updateCamera(localPlayer, snap.ball.x, snap.ball.z, frameDt);
        }
      }
    } else if (appMode === 'online') {
      accumulator += frameDt;
      while (accumulator >= FIXED_DT) {
        const camYaw = broadcastCam ? 0 : input.getAimYaw();
        const inp = input.sampleInput(camYaw);
        net.sendInput(inp);
        stateSync.predictLocal(inp, FIXED_DT);
        accumulator -= FIXED_DT;
      }

      const timeSec = now * 0.001;
      const predLocal = stateSync.getLocalPredictedState();
      const snap = stateSync.sampleInterpolated(
        ballPosScratch,
        ballQuatScratch,
        (p, ix, iy, iz, iyaw) => {
          if (p.id === localId) {
            if (stateSync.getLocalRenderPos(localRenderScratch, frameDt)) {
              if (!localPredSnapScratch) {
                localPredSnapScratch = { ...p };
              } else {
                Object.assign(localPredSnapScratch, p);
              }
              if (predLocal) {
                localPredSnapScratch.vx = predLocal.vx;
                localPredSnapScratch.vz = predLocal.vz;
                localPredSnapScratch.stamina = predLocal.stamina;
                localPredSnapScratch.diveTimer = predLocal.diveTimer > 0 ? predLocal.diveTimer : p.diveTimer;
                localPredSnapScratch.recoveryTimer = predLocal.recoveryTimer > 0 ? predLocal.recoveryTimer : p.recoveryTimer;
              }
              updatePlayerVisual(
                localPredSnapScratch,
                localRenderScratch.x,
                localRenderScratch.y,
                localRenderScratch.z,
                localRenderScratch.yaw,
                timeSec,
                frameDt
              );
              return;
            }
          }
          updatePlayerVisual(p, ix, iy, iz, iyaw, timeSec, frameDt);
        }
      );

      if (snap) {
        syncPowerups(snap.powerups, timeSec);
        let serverLocal: PlayerSnapshot | undefined;
        for (let i = 0; i < snap.players.length; i++) {
          if (snap.players[i]!.id === localId) {
            serverLocal = snap.players[i];
            break;
          }
        }
        const localPlayer = serverLocal && localPredSnapScratch ? localPredSnapScratch : serverLocal;
        hud.update(snap, localPlayer, input.isPointerLocked());

        if (snap.phase === 'goal' && snap.phaseTimer <= 3.0 && replayCount > 5) {
          renderGoalReplay(now, frameDt);
        } else {
          const hasLocalPos = stateSync.getLocalRenderPos(localRenderScratch, 0);
          if (snap.ball.ownerId === localId && hasLocalPos && localPlayer) {
            const offset = localPlayer.role === 'keeper' && localPlayer.gkHoldTimer > 0 ? 0.6 : DRIBBLE_OFFSET_DIST;
            const by = localPlayer.role === 'keeper' && localPlayer.gkHoldTimer > 0 ? 1.15 : BALL_RADIUS + 0.04;
            ballPosScratch.set(
              localRenderScratch.x + Math.cos(localRenderScratch.yaw) * offset,
              by,
              localRenderScratch.z + Math.sin(localRenderScratch.yaw) * offset
            );
          }
          ballMesh.position.copy(ballPosScratch);
          ballMesh.quaternion.copy(ballQuatScratch);
          updateBallTrail(ballPosScratch.x, ballPosScratch.y, ballPosScratch.z, frameDt);
          updateFootsteps(localPlayer, frameDt);
          recordReplayFrame(
            snap,
            now,
            ballPosScratch.x,
            ballPosScratch.y,
            ballPosScratch.z,
            ballQuatScratch.x,
            ballQuatScratch.y,
            ballQuatScratch.z,
            ballQuatScratch.w
          );
          if (snap.phase === 'goal') {
            targetCamPos.set(ballPosScratch.x * 0.75, 8.5, 13);
            targetCamLook.set(ballPosScratch.x, 0.8, ballPosScratch.z);
            camPos.lerp(targetCamPos, 0.08);
            camLook.lerp(targetCamLook, 0.12);
            camera.position.copy(camPos);
            camera.lookAt(camLook);
          } else {
            const camPlayerX = hasLocalPos ? localRenderScratch.x : localPlayer?.x ?? 0;
            const camPlayerZ = hasLocalPos ? localRenderScratch.z : localPlayer?.z ?? 0;
            updateCameraCoord(camPlayerX, camPlayerZ, ballPosScratch.x, ballPosScratch.z, frameDt);
          }
        }
      }
    } else {
      // Gentle idle camera orbit behind menu
      const t = now * 0.00018;
      targetCamPos.set(Math.cos(t) * 28, 14, Math.sin(t) * 22);
      camera.position.copy(targetCamPos);
      camera.lookAt(0, 0.5, 0);
    }

    updateParticles(frameDt);
    renderer.render(scene, camera);
  }

  function updateBallTrail(bx: number, by: number, bz: number, dt: number): void {
    const speed = dt > 0.0001 ? Math.hypot(bx - lastBallX, by - lastBallY, bz - lastBallZ) / dt : 0;
    lastBallX = bx;
    lastBallY = by;
    lastBallZ = bz;

    trailPositions[trailHead]!.set(bx, by, bz);
    trailHead = (trailHead + 1) % TRAIL_COUNT;

    const showTrail = speed > 13.5;
    for (let i = 0; i < TRAIL_COUNT; i++) {
      const idx = (trailHead + i) % TRAIL_COUNT;
      const ageRatio = (i + 1) / TRAIL_COUNT;
      const m = trailMeshes[i]!;
      if (showTrail) {
        m.visible = true;
        m.position.copy(trailPositions[idx]!);
        const s = ageRatio * 0.95;
        m.scale.set(s, s, s);
        (m.material as THREE.MeshBasicMaterial).opacity = ageRatio * 0.45;
      } else {
        m.visible = false;
      }
    }
  }

  function updateParticles(dt: number): void {
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = particles[i]!;
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.vy -= 14 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.06, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      const scale = p.life / p.maxLife;
      p.mesh.scale.set(scale, scale, scale);
    }
  }

  function updateFootsteps(localPlayer: PlayerSnapshot | undefined, dt: number): void {
    if (!localPlayer || localPlayer.tackleTimer > 0 || localPlayer.diveTimer > 0 || localPlayer.recoveryTimer > 0) {
      footstepTimer = 0;
      return;
    }
    const speed = Math.hypot(localPlayer.vx, localPlayer.vz);
    if (speed > 2.2) {
      const interval = speed > 9.5 ? 0.24 : 0.34;
      footstepTimer += dt;
      if (footstepTimer >= interval) {
        footstepTimer -= interval;
        sfx.playFootstep(speed > 9.5);
      }
    } else {
      footstepTimer = 0;
    }
  }

  function updateCamera(localPlayer: PlayerSnapshot | undefined, bx: number, bz: number, dt = 0.016): void {
    updateCameraCoord(localPlayer?.x ?? 0, localPlayer?.z ?? 0, bx, bz, dt);
  }

  function updateCameraCoord(px: number, pz: number, bx: number, bz: number, dt = 0.016): void {
    if (broadcastCam) {
      targetCamPos.set(bx * 0.45, 19, 26);
      targetCamLook.set(bx * 0.55, 0.5, bz * 0.35);
      camPos.lerp(targetCamPos, 0.08);
      camLook.lerp(targetCamLook, 0.1);
    } else {
      const aimYaw = input.getAimYaw();
      const backDist = 6.2;
      targetCamPos.set(px - Math.cos(aimYaw) * backDist, 3.2, pz - Math.sin(aimYaw) * backDist);
      targetCamLook.set(px + Math.cos(aimYaw) * 4.5, 1.2, pz + Math.sin(aimYaw) * 4.5);
      camPos.copy(targetCamPos);
      camLook.copy(targetCamLook);
    }
    if (camShake > 0.005) {
      camPos.x += (Math.random() - 0.5) * camShake;
      camPos.y += (Math.random() - 0.5) * camShake * 0.7;
      camPos.z += (Math.random() - 0.5) * camShake;
      camShake = Math.max(0, camShake - dt * 1.4);
    } else {
      camShake = 0;
    }
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }

  requestAnimationFrame(animate);
}

function showFatalError(container: HTMLElement, message: string): void {
  const div = document.createElement('div');
  div.className = 'fatal-fallback';
  div.innerHTML = `<div><h2>Unable to Start Football 3D</h2><p style="margin-top:8px;color:#94a3b8">${message}</p></div>`;
  container.appendChild(div);
}

main().catch((err) => {
  console.error('Client boot failed:', err);
});
