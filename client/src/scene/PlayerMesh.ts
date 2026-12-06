import * as THREE from 'three';
import { PLAYER_RADIUS, PlayerSnapshot, Role, Team } from '@football/shared';

export interface PlayerVisual {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  bodyMesh: THREE.Mesh;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  ringMesh: THREE.Mesh;
  labelCanvas: HTMLCanvasElement;
  labelTexture: THREE.CanvasTexture;
}

// Shared geometries & materials across all players (eliminates redundant GPU allocations)
const SHARED_GEO = {
  torso: new THREE.BoxGeometry(0.42, 0.56, 0.52),
  shorts: new THREE.BoxGeometry(0.38, 0.24, 0.48),
  head: new THREE.IcosahedronGeometry(0.22, 1),
  hair: new THREE.BoxGeometry(0.34, 0.14, 0.36),
  visor: new THREE.BoxGeometry(0.14, 0.08, 0.28),
  leg: new THREE.BoxGeometry(0.17, 0.42, 0.17),
  sock: new THREE.BoxGeometry(0.18, 0.2, 0.18),
  boot: new THREE.BoxGeometry(0.25, 0.1, 0.19),
  sleeve: new THREE.BoxGeometry(0.16, 0.22, 0.16),
  forearm: new THREE.BoxGeometry(0.13, 0.24, 0.13),
  ring: new THREE.RingGeometry(PLAYER_RADIUS * 1.05, PLAYER_RADIUS * 1.28, 24),
};

const SHARED_MAT = {
  shorts: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7, flatShading: true }),
  skin: new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.6, flatShading: true }),
  boot: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4, flatShading: true }),
  hair: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8, flatShading: true }),
  visor: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 }),
};

export function createPlayerVisual(
  name: string,
  team: Team,
  role: Role,
  isLocal: boolean
): PlayerVisual {
  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const jerseyColor =
    role === 'keeper'
      ? team === 'blue'
        ? 0x06b6d4
        : 0xf59e0b
      : team === 'blue'
        ? 0x2563eb
        : 0xdc2626;

  const jerseyMat = new THREE.MeshStandardMaterial({
    color: jerseyColor,
    roughness: 0.55,
    flatShading: true,
  });

  // Torso
  const bodyMesh = new THREE.Mesh(SHARED_GEO.torso, jerseyMat);
  bodyMesh.position.y = 0.96;
  bodyMesh.castShadow = true;
  bodyPivot.add(bodyMesh);

  // Shorts / Pelvis
  const shorts = new THREE.Mesh(SHARED_GEO.shorts, SHARED_MAT.shorts);
  shorts.position.y = 0.58;
  shorts.castShadow = true;
  bodyPivot.add(shorts);

  // Head
  const head = new THREE.Mesh(SHARED_GEO.head, SHARED_MAT.skin);
  head.position.y = 1.46;
  head.castShadow = true;
  bodyPivot.add(head);

  // Hair cap
  const hair = new THREE.Mesh(SHARED_GEO.hair, SHARED_MAT.hair);
  hair.position.set(-0.02, 1.62, 0);
  bodyPivot.add(hair);

  // Forward-facing visor/eyes (+X is forward)
  const visor = new THREE.Mesh(SHARED_GEO.visor, SHARED_MAT.visor);
  visor.position.set(0.17, 1.48, 0);
  bodyPivot.add(visor);

  // Articulated Legs (pivot at hip y = 0.52)
  const makeLeg = (zOffset: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.52, zOffset);

    const leg = new THREE.Mesh(SHARED_GEO.leg, SHARED_MAT.skin);
    leg.position.y = -0.21;
    leg.castShadow = true;
    pivot.add(leg);

    const sock = new THREE.Mesh(SHARED_GEO.sock, jerseyMat);
    sock.position.y = -0.34;
    pivot.add(sock);

    const boot = new THREE.Mesh(SHARED_GEO.boot, SHARED_MAT.boot);
    boot.position.set(0.04, -0.47, 0);
    boot.castShadow = true;
    pivot.add(boot);

    return pivot;
  };

  const leftLegPivot = makeLeg(-0.13);
  const rightLegPivot = makeLeg(0.13);
  bodyPivot.add(leftLegPivot);
  bodyPivot.add(rightLegPivot);

  // Articulated Arms (pivot at shoulder y = 1.18)
  const makeArm = (zOffset: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 1.18, zOffset);

    const sleeve = new THREE.Mesh(SHARED_GEO.sleeve, jerseyMat);
    sleeve.position.y = -0.11;
    sleeve.castShadow = true;
    pivot.add(sleeve);

    const forearm = new THREE.Mesh(SHARED_GEO.forearm, SHARED_MAT.skin);
    forearm.position.y = -0.32;
    forearm.castShadow = true;
    pivot.add(forearm);

    return pivot;
  };

  const leftArmPivot = makeArm(-0.34);
  const rightArmPivot = makeArm(0.34);
  bodyPivot.add(leftArmPivot);
  bodyPivot.add(rightArmPivot);

  // Ground indicator ring
  const ringMat = new THREE.MeshBasicMaterial({
    color: isLocal ? 0xfacc15 : team === 'blue' ? 0x60a5fa : 0xf87171,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: isLocal ? 0.9 : 0.45,
  });
  const ringMesh = new THREE.Mesh(SHARED_GEO.ring, ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.025;
  group.add(ringMesh);

  // Nameplate sprite (compact so it never blocks view)
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = 256;
  labelCanvas.height = 64;
  const labelTexture = new THREE.CanvasTexture(labelCanvas);
  drawNameplate(labelCanvas, labelTexture, name, team, isLocal);

  const spriteMat = new THREE.SpriteMaterial({
    map: labelTexture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.position.y = 1.92;
  sprite.scale.set(0.9, 0.22, 1);
  group.add(sprite);

  return {
    group,
    bodyPivot,
    bodyMesh,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    ringMesh,
    labelCanvas,
    labelTexture,
  };
}

const damp = (cur: number, target: number, alpha: number): number => cur + (target - cur) * alpha;

export function animatePlayerVisual(
  vis: PlayerVisual,
  p: PlayerSnapshot,
  timeSec: number,
  _isLocal: boolean,
  _localAimYaw: number,
  dt = 0.016
): void {
  const speed = Math.hypot(p.vx, p.vz);
  const blend = 1 - Math.exp(-18 * Math.min(dt, 0.05));

  let bodyY = 0;
  let bodyRotX = 0;
  let bodyRotZ = 0;
  let lLegZ = 0;
  let rLegZ = 0;
  let rLegX = 0;
  let lArmZ = 0;
  let rArmZ = 0;
  let lArmX = 0;
  let rArmX = 0;

  if (p.tackleTimer > 0) {
    // Low turf slide-tackle: torso reclines backward (+Z), tackling leg extends straight ahead
    bodyY = -0.34;
    bodyRotZ = 0.78;
    rLegZ = 0.92;
    lLegZ = 0.22;
    lArmZ = -0.82;
    rArmZ = 0.6;
  } else if (p.diveTimer > 0) {
    // Directional outstretched goalkeeper dive reach
    bodyY = 0.18;
    if (p.diveDir === 1) {
      // Left dive
      bodyRotX = -1.05;
      lArmZ = 2.15;
      rArmZ = 1.95;
      lArmX = -0.35;
      rArmX = -0.35;
    } else if (p.diveDir === 3) {
      // Right dive
      bodyRotX = 1.05;
      lArmZ = 1.95;
      rArmZ = 2.15;
      lArmX = 0.35;
      rArmX = 0.35;
    } else {
      // Front / upward dive
      bodyRotZ = -0.78;
      lArmZ = 2.25;
      rArmZ = 2.25;
    }
    lLegZ = -0.32;
    rLegZ = -0.18;
  } else if (p.skillTimer > 0) {
    // Quick hop/dash skill burst
    bodyY = 0.2;
    bodyRotZ = -0.28;
    lLegZ = 0.55;
    rLegZ = -0.48;
    lArmZ = -0.55;
    rArmZ = 0.65;
  } else if (p.recoveryTimer > 0) {
    // Stunned / getting up
    bodyY = -0.12;
    bodyRotZ = 0.28;
    lLegZ = 0.18;
    rLegZ = -0.18;
    lArmZ = 0.45;
    rArmZ = -0.45;
  } else if (p.chargeType === 'shoot') {
    // Power-scaled wind-up pose
    const c = Math.min(1, p.chargeRatio);
    bodyRotZ = 0.12 + c * 0.1;
    rLegZ = -0.55 - c * 0.45;
    lLegZ = 0.22;
    lArmZ = 0.55 + c * 0.25;
    rArmZ = -0.45 - c * 0.15;
  } else if (p.chargeType === 'pass') {
    // Crisp inside-foot pass wind-up
    bodyRotZ = 0.06;
    rLegZ = -0.42;
    rLegX = 0.22;
    lLegZ = 0.14;
    lArmZ = 0.38;
    rArmZ = -0.3;
  } else if (speed > 0.35) {
    // Running / walking cycle
    const freq = speed > 9.2 ? 15.5 : 10.5;
    const amp = Math.min(0.88, speed / 10.8);
    const phase = timeSec * freq;
    const swing = Math.sin(phase) * amp;

    lLegZ = swing;
    rLegZ = -swing;
    lArmZ = -swing * 0.78;
    rArmZ = swing * 0.78;
    bodyY = Math.abs(Math.cos(phase)) * 0.065;
    bodyRotZ = -Math.min(0.24, speed * 0.019);
  } else if (p.role === 'keeper') {
    // Athletic goalkeeper ready stance
    const breath = Math.sin(timeSec * 3.0) * 0.035;
    bodyY = -0.06;
    bodyRotZ = -0.1;
    lLegZ = 0.1;
    rLegZ = -0.1;
    lArmZ = 0.48 + breath;
    rArmZ = 0.48 - breath;
  } else {
    // Idle breathing
    const breath = Math.sin(timeSec * 2.5) * 0.03;
    lArmZ = breath;
    rArmZ = -breath;
  }

  vis.bodyPivot.position.y = damp(vis.bodyPivot.position.y, bodyY, blend);
  vis.bodyPivot.rotation.x = damp(vis.bodyPivot.rotation.x, bodyRotX, blend);
  vis.bodyPivot.rotation.z = damp(vis.bodyPivot.rotation.z, bodyRotZ, blend);
  vis.leftLegPivot.rotation.z = damp(vis.leftLegPivot.rotation.z, lLegZ, blend);
  vis.rightLegPivot.rotation.z = damp(vis.rightLegPivot.rotation.z, rLegZ, blend);
  vis.rightLegPivot.rotation.x = damp(vis.rightLegPivot.rotation.x, rLegX, blend);
  vis.leftArmPivot.rotation.z = damp(vis.leftArmPivot.rotation.z, lArmZ, blend);
  vis.rightArmPivot.rotation.z = damp(vis.rightArmPivot.rotation.z, rArmZ, blend);
  vis.leftArmPivot.rotation.x = damp(vis.leftArmPivot.rotation.x, lArmX, blend);
  vis.rightArmPivot.rotation.x = damp(vis.rightArmPivot.rotation.x, rArmX, blend);

  const ringMat = vis.ringMesh.material as THREE.MeshBasicMaterial;
  ringMat.color.setHex(
    p.activeBuff === 'shield'
      ? 0x10b981
      : _isLocal
        ? 0xfacc15
        : p.team === 'blue'
          ? 0x60a5fa
          : 0xf87171
  );
}

export function drawNameplate(
  canvas: HTMLCanvasElement,
  texture: THREE.CanvasTexture,
  name: string,
  team: Team,
  isLocal: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(2, 6, 23, 0.88)';
  const label = name.slice(0, 14);
  ctx.strokeText(label, canvas.width / 2, 32);

  ctx.fillStyle = isLocal ? '#fde047' : team === 'blue' ? '#93c5fd' : '#fca5a5';
  ctx.fillText(label, canvas.width / 2, 32);
  texture.needsUpdate = true;
}
