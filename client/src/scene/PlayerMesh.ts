import * as THREE from 'three';
import { PLAYER_RADIUS, Role, Team } from '@football/shared';

export interface PlayerVisual {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  visorMesh: THREE.Mesh;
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

  const jerseyColor =
    role === 'keeper'
      ? team === 'blue'
        ? 0x06b6d4
        : 0xf59e0b
      : team === 'blue'
        ? 0x2563eb
        : 0xdc2626;

  // Torso (low-poly cylinder/capsule)
  const torsoGeo = new THREE.CylinderGeometry(PLAYER_RADIUS * 0.78, PLAYER_RADIUS * 0.65, 0.95, 8);
  const torsoMat = new THREE.MeshStandardMaterial({
    color: jerseyColor,
    roughness: 0.55,
    flatShading: true,
  });
  const bodyMesh = new THREE.Mesh(torsoGeo, torsoMat);
  bodyMesh.position.y = 0.75;
  bodyMesh.castShadow = true;
  group.add(bodyMesh);

  // Shorts
  const shortsGeo = new THREE.CylinderGeometry(PLAYER_RADIUS * 0.66, PLAYER_RADIUS * 0.6, 0.38, 8);
  const shortsMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.7,
    flatShading: true,
  });
  const shorts = new THREE.Mesh(shortsGeo, shortsMat);
  shorts.position.y = 0.25;
  shorts.castShadow = true;
  group.add(shorts);

  // Head
  const headGeo = new THREE.IcosahedronGeometry(0.26, 1);
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfde68a,
    roughness: 0.6,
    flatShading: true,
  });
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.y = 1.46;
  head.castShadow = true;
  group.add(head);

  // Forward-facing visor/band so facing direction is super readable (+X in local space)
  const visorGeo = new THREE.BoxGeometry(0.18, 0.1, 0.34);
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.3,
  });
  const visorMesh = new THREE.Mesh(visorGeo, visorMat);
  visorMesh.position.set(0.18, 1.48, 0);
  group.add(visorMesh);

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

  // Nameplate sprite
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
  sprite.position.y = 2.1;
  sprite.scale.set(1.8, 0.45, 1);
  group.add(sprite);

  return { group, bodyMesh, visorMesh, ringMesh, labelCanvas, labelTexture };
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
