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

  const skinColor = 0xfde68a;
  const shortsColor = 0x0f172a;
  const bootColor = 0x111827;

  const jerseyMat = new THREE.MeshStandardMaterial({
    color: jerseyColor,
    roughness: 0.55,
    flatShading: true,
  });
  const shortsMat = new THREE.MeshStandardMaterial({
    color: shortsColor,
    roughness: 0.7,
    flatShading: true,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.6,
    flatShading: true,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: bootColor,
    roughness: 0.4,
    flatShading: true,
  });

  // Torso
  const torsoGeo = new THREE.BoxGeometry(0.42, 0.56, 0.52);
  const bodyMesh = new THREE.Mesh(torsoGeo, jerseyMat);
  bodyMesh.position.y = 0.96;
  bodyMesh.castShadow = true;
  bodyPivot.add(bodyMesh);

  // Shorts / Pelvis
  const shorts = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.48), shortsMat);
  shorts.position.y = 0.58;
  shorts.castShadow = true;
  bodyPivot.add(shorts);

  // Head
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), skinMat);
  head.position.y = 1.46;
  head.castShadow = true;
  bodyPivot.add(head);

  // Hair cap
  const hair = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.14, 0.36),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8, flatShading: true })
  );
  hair.position.set(-0.02, 1.62, 0);
  bodyPivot.add(hair);

  // Forward-facing visor/eyes (+X is forward)
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.08, 0.28),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 })
  );
  visor.position.set(0.17, 1.48, 0);
  bodyPivot.add(visor);

  // Articulated Legs (pivot at hip y = 0.52)
  const makeLeg = (zOffset: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.52, zOffset);

    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.42, 0.17), skinMat);
    leg.position.y = -0.21;
    leg.castShadow = true;
    pivot.add(leg);

    const sock = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.18), jerseyMat);
    sock.position.y = -0.34;
    pivot.add(sock);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.1, 0.19), bootMat);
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

    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.16), jerseyMat);
    sleeve.position.y = -0.11;
    sleeve.castShadow = true;
    pivot.add(sleeve);

    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.24, 0.13), skinMat);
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
  const ringGeo = new THREE.RingGeometry(PLAYER_RADIUS * 1.05, PLAYER_RADIUS * 1.28, 24);
  const ringMat = new THREE.MeshBasicMaterial({
    color: isLocal ? 0xfacc15 : team === 'blue' ? 0x60a5fa : 0xf87171,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: isLocal ? 0.9 : 0.45,
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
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

export function animatePlayerVisual(
  vis: PlayerVisual,
  p: PlayerSnapshot,
  timeSec: number,
  _isLocal: boolean,
  _localAimYaw: number
): void {
  const speed = Math.hypot(p.vx, p.vz);

  // Reset base transforms
  vis.bodyPivot.position.y = 0;
  vis.bodyPivot.rotation.set(0, 0, 0);

  if (p.tackleTimer > 0) {
    // Low turf slide-tackle: torso reclines backward (+Z), tackling leg extends straight ahead
    vis.bodyPivot.position.y = -0.32;
    vis.bodyPivot.rotation.z = 0.72;
    vis.rightLegPivot.rotation.z = 0.85;
    vis.leftLegPivot.rotation.z = 0.2;
    vis.leftArmPivot.rotation.z = -0.75;
    vis.rightArmPivot.rotation.z = 0.55;
  } else if (p.diveTimer > 0) {
    // Outstretched goalkeeper dive reach
    vis.bodyPivot.position.y = 0.14;
    vis.bodyPivot.rotation.z = -0.52;
    vis.leftArmPivot.rotation.z = 2.05;
    vis.rightArmPivot.rotation.z = 2.05;
    vis.leftLegPivot.rotation.z = -0.3;
    vis.rightLegPivot.rotation.z = -0.15;
  } else if (p.skillTimer > 0) {
    // Quick hop/dash skill burst
    vis.bodyPivot.position.y = 0.18;
    vis.bodyPivot.rotation.z = -0.25;
    vis.leftLegPivot.rotation.z = 0.5;
    vis.rightLegPivot.rotation.z = -0.45;
    vis.leftArmPivot.rotation.z = -0.5;
    vis.rightArmPivot.rotation.z = 0.6;
  } else if (p.recoveryTimer > 0) {
    // Stunned / getting up
    vis.bodyPivot.rotation.z = 0.25;
    vis.leftLegPivot.rotation.z = 0.15;
    vis.rightLegPivot.rotation.z = -0.15;
    vis.leftArmPivot.rotation.z = 0.4;
    vis.rightArmPivot.rotation.z = -0.4;
  } else if (p.chargeType === 'shoot') {
    // Rematch-style paused wind-up pose!
    vis.bodyPivot.rotation.z = 0.14;
    vis.rightLegPivot.rotation.z = -0.75; // Right leg cocked back
    vis.leftLegPivot.rotation.z = 0.18;
    vis.leftArmPivot.rotation.z = 0.6;
    vis.rightArmPivot.rotation.z = -0.45;
  } else if (speed > 0.35) {
    // Running / walking cycle
    const freq = speed > 9 ? 15 : 10;
    const amp = Math.min(0.85, speed / 11);
    const phase = timeSec * freq;
    const swing = Math.sin(phase) * amp;

    vis.leftLegPivot.rotation.z = swing;
    vis.rightLegPivot.rotation.z = -swing;
    vis.leftArmPivot.rotation.z = -swing * 0.75;
    vis.rightArmPivot.rotation.z = swing * 0.75;
    vis.bodyPivot.position.y = Math.abs(Math.cos(phase)) * 0.06;
    vis.bodyPivot.rotation.z = -Math.min(0.22, speed * 0.018);
  } else {
    // Idle breathing
    const breath = Math.sin(timeSec * 2.5) * 0.03;
    vis.leftLegPivot.rotation.z = 0;
    vis.rightLegPivot.rotation.z = 0;
    vis.leftArmPivot.rotation.z = breath;
    vis.rightArmPivot.rotation.z = -breath;
  }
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

  ctx.fillStyle = isLocal ? 'rgba(250, 204, 21, 0.92)' : 'rgba(15, 23, 42, 0.78)';
  ctx.beginPath();
  ctx.roundRect(18, 12, canvas.width - 36, 40, 10);
  ctx.fill();

  ctx.strokeStyle = team === 'blue' ? '#60a5fa' : '#f87171';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = isLocal ? '#0f172a' : '#f8fafc';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 14), canvas.width / 2, 33);
  texture.needsUpdate = true;
}
