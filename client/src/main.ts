import './style.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BotController,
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
  const powerupMeshes = new Map<string, THREE.Mesh>();
  const powerupGeo = new THREE.OctahedronGeometry(0.42, 0);
  const powerupColors: Record<string, number> = {
    speed: 0x06b6d4,
    power_shot: 0xf97316,
    freeze_grief: 0x38bdf8,
    magnet_grief: 0xa855f7,
  };

  const syncPowerups = (orbs: MatchSnapshot['powerups'], timeSec: number): void => {
    for (const [id, mesh] of powerupMeshes.entries()) {
      if (!orbs.some((o) => o.id === id)) {
        scene.remove(mesh);
        powerupMeshes.delete(id);
      }
    }
    for (let i = 0; i < orbs.length; i++) {
      const orb = orbs[i]!;
      let mesh = powerupMeshes.get(orb.id);
      if (!mesh) {
        const mat = new THREE.MeshStandardMaterial({
          color: powerupColors[orb.type] ?? 0xfacc15,
          emissive: powerupColors[orb.type] ?? 0xfacc15,
          emissiveIntensity: 0.45,
          roughness: 0.25,
          flatShading: true,
        });
        mesh = new THREE.Mesh(powerupGeo, mat);
        scene.add(mesh);
        powerupMeshes.set(orb.id, mesh);
      }
      mesh.position.set(orb.x, 0.75 + Math.sin(timeSec * 3.2 + i) * 0.16, orb.z);
      mesh.rotation.y = timeSec * 2.2;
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

  const updatePlayerVisual = (
    p: PlayerSnapshot,
    x: number,
    y: number,
    z: number,
    yaw: number,
    timeSec: number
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
    animatePlayerVisual(vis, p, timeSec, p.id === localId, input.getAimYaw());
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
    onGoalScored: () => {
      sfx.playGoal();
    },
    onPowerupPicked: (_playerId, playerName, team, powerupType) => {
      hud.showPowerupToast(playerName, team, powerupType);
    },
    onMatchEnded: (winner, scoreBlue, scoreRed) => {
      if (appMode !== 'online') return;
      postMatchShown = true;
      input.setEnabled(false);
      sfx.playWhistle();
      const canRematch = currentRoom?.hostId === localId;
      menu.showPostMatch(winner, scoreBlue, scoreRed, Boolean(canRematch));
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
          if (ev.type === 'kick') sfx.playKick(ev.power);
          else if (ev.type === 'pass') sfx.playPass();
          else if (ev.type === 'tackle') sfx.playTackle();
          else if (ev.type === 'whistle') sfx.playWhistle();
          else if (ev.type === 'goal') sfx.playGoal();
          else if (ev.type === 'powerup' && ev.powerupType && ev.team) {
            hud.showPowerupToast(ev.playerName ?? 'Player', ev.team, ev.powerupType);
          }
          else if (ev.type === 'match_end' && !postMatchShown) {
            postMatchShown = true;
            input.setEnabled(false);
            menu.showPostMatch(offlineSim.winner, offlineSim.scoreBlue, offlineSim.scoreRed, true);
          }
        }
      }

      const snap = offlineSim.getSnapshot(now);
      const timeSec = now * 0.001;
      for (let i = 0; i < snap.players.length; i++) {
        const p = snap.players[i]!;
        updatePlayerVisual(p, p.x, p.y, p.z, p.yaw, timeSec);
      }
      syncPowerups(snap.powerups, timeSec);
      ballMesh.position.set(snap.ball.x, snap.ball.y, snap.ball.z);
      ballMesh.quaternion.set(snap.ball.qx, snap.ball.qy, snap.ball.qz, snap.ball.qw);

      const localPlayer = snap.players.find((p) => p.id === localId);
      hud.update(snap, localPlayer, input.isPointerLocked());
      if (snap.phase === 'goal') {
        targetCamPos.set(snap.ball.x * 0.75, 8.5, 13);
        targetCamLook.set(snap.ball.x, 0.8, snap.ball.z);
        camPos.lerp(targetCamPos, 0.08);
        camLook.lerp(targetCamLook, 0.12);
        camera.position.copy(camPos);
        camera.lookAt(camLook);
      } else {
        updateCamera(localPlayer, snap.ball.x, snap.ball.z);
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
      const snap = stateSync.sampleInterpolated(
        ballPosScratch,
        ballQuatScratch,
        (p, ix, iy, iz, iyaw) => {
          if (p.id === localId) {
            if (stateSync.getLocalRenderPos(localRenderScratch, frameDt)) {
              updatePlayerVisual(
                p,
                localRenderScratch.x,
                localRenderScratch.y,
                localRenderScratch.z,
                localRenderScratch.yaw,
                timeSec
              );
              return;
            }
          }
          updatePlayerVisual(p, ix, iy, iz, iyaw, timeSec);
        }
      );

      if (snap) {
        syncPowerups(snap.powerups, timeSec);
        ballMesh.position.copy(ballPosScratch);
        ballMesh.quaternion.copy(ballQuatScratch);
        const localPlayer = snap.players.find((p) => p.id === localId);
        hud.update(snap, localPlayer, input.isPointerLocked());
        const camPlayerX = stateSync.getLocalRenderPos(localRenderScratch, 0)
          ? localRenderScratch.x
          : localPlayer?.x ?? 0;
        const camPlayerZ = stateSync.getLocalRenderPos(localRenderScratch, 0)
          ? localRenderScratch.z
          : localPlayer?.z ?? 0;
        if (snap.phase === 'goal') {
          targetCamPos.set(ballPosScratch.x * 0.75, 8.5, 13);
          targetCamLook.set(ballPosScratch.x, 0.8, ballPosScratch.z);
          camPos.lerp(targetCamPos, 0.08);
          camLook.lerp(targetCamLook, 0.12);
          camera.position.copy(camPos);
          camera.lookAt(camLook);
        } else {
          updateCameraCoord(camPlayerX, camPlayerZ, ballPosScratch.x, ballPosScratch.z);
        }
      }
    } else {
      // Gentle idle camera orbit behind menu
      const t = now * 0.00018;
      targetCamPos.set(Math.cos(t) * 28, 14, Math.sin(t) * 22);
      camera.position.copy(targetCamPos);
      camera.lookAt(0, 0.5, 0);
    }

    renderer.render(scene, camera);
  }

  function updateCamera(localPlayer: PlayerSnapshot | undefined, bx: number, bz: number): void {
    updateCameraCoord(localPlayer?.x ?? 0, localPlayer?.z ?? 0, bx, bz);
  }

  function updateCameraCoord(px: number, pz: number, bx: number, bz: number): void {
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
