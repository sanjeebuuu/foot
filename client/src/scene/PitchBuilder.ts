import * as THREE from 'three';
import {
  BALL_RADIUS,
  CENTER_CIRCLE_RADIUS,
  GOAL_DEPTH,
  GOAL_HALF_WIDTH,
  GOAL_HEIGHT,
  GOAL_POST_RADIUS,
  KEEPER_BOX_HALF_WIDTH,
  KEEPER_BOX_LENGTH,
  PITCH_HALF_LENGTH,
  PITCH_HALF_WIDTH,
  WALL_HEIGHT,
} from '@football/shared';

export function buildPitchScene(scene: THREE.Scene): { ballMesh: THREE.Group } {
  scene.background = new THREE.Color(0x0b1120);
  scene.fog = new THREE.Fog(0x0b1120, 58, 140);

  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.45);
  sunLight.position.set(18, 32, 22);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 90;
  sunLight.shadow.camera.left = -34;
  sunLight.shadow.camera.right = 34;
  sunLight.shadow.camera.top = 24;
  sunLight.shadow.camera.bottom = -24;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  // Outer stadium floor
  const outerGeo = new THREE.PlaneGeometry(160, 120);
  const outerMat = new THREE.MeshStandardMaterial({ color: 0x162033, roughness: 0.95 });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.rotation.x = -Math.PI / 2;
  outerMesh.position.y = -0.04;
  outerMesh.receiveShadow = true;
  scene.add(outerMesh);

  // Pitch turf with alternating mowed stripes
  const stripeCount = 12;
  const pitchLength = PITCH_HALF_LENGTH * 2;
  const pitchWidth = PITCH_HALF_WIDTH * 2;
  const stripeLen = pitchLength / stripeCount;

  const lightTurf = new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: 0.88 });
  const darkTurf = new THREE.MeshStandardMaterial({ color: 0x267749, roughness: 0.88 });

  for (let i = 0; i < stripeCount; i++) {
    const geo = new THREE.PlaneGeometry(stripeLen, pitchWidth);
    const mesh = new THREE.Mesh(geo, i % 2 === 0 ? lightTurf : darkTurf);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(-PITCH_HALF_LENGTH + stripeLen * (i + 0.5), 0, 0);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // White pitch markings
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const lineW = 0.14;

  const addLine = (w: number, d: number, x: number, z: number): void => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.012, z);
    scene.add(mesh);
  };

  addLine(lineW, pitchWidth, 0, 0);
  addLine(lineW, pitchWidth, -PITCH_HALF_LENGTH + lineW * 0.5, 0);
  addLine(lineW, pitchWidth, PITCH_HALF_LENGTH - lineW * 0.5, 0);
  addLine(pitchLength, lineW, 0, -PITCH_HALF_WIDTH + lineW * 0.5);
  addLine(pitchLength, lineW, 0, PITCH_HALF_WIDTH - lineW * 0.5);

  const circleGeo = new THREE.RingGeometry(
    CENTER_CIRCLE_RADIUS - lineW * 0.5,
    CENTER_CIRCLE_RADIUS + lineW * 0.5,
    48
  );
  const circleMesh = new THREE.Mesh(circleGeo, lineMat);
  circleMesh.rotation.x = -Math.PI / 2;
  circleMesh.position.y = 0.014;
  scene.add(circleMesh);

  const spotGeo = new THREE.CircleGeometry(0.28, 20);
  const spotMesh = new THREE.Mesh(spotGeo, lineMat);
  spotMesh.rotation.x = -Math.PI / 2;
  spotMesh.position.y = 0.015;
  scene.add(spotMesh);

  for (const xSign of [-1, 1] as const) {
    const boxEdgeX = xSign * (PITCH_HALF_LENGTH - KEEPER_BOX_LENGTH);
    addLine(lineW, KEEPER_BOX_HALF_WIDTH * 2, boxEdgeX, 0);
    const sideCenterX = xSign * (PITCH_HALF_LENGTH - KEEPER_BOX_LENGTH * 0.5);
    addLine(KEEPER_BOX_LENGTH, lineW, sideCenterX, -KEEPER_BOX_HALF_WIDTH);
    addLine(KEEPER_BOX_LENGTH, lineW, sideCenterX, KEEPER_BOX_HALF_WIDTH);
  }

  // Perimeter arena walls
  const boardMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.5,
    metalness: 0.2,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.14,
    roughness: 0.15,
  });
  const boardH = 1.05;
  const glassH = WALL_HEIGHT - boardH;

  const addWallSegment = (lenX: number, lenZ: number, x: number, z: number, accentColor?: number): void => {
    const board = new THREE.Mesh(new THREE.BoxGeometry(lenX, boardH, lenZ), boardMat);
    board.position.set(x, boardH * 0.5, z);
    board.castShadow = true;
    board.receiveShadow = true;
    scene.add(board);

    if (accentColor !== undefined) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(lenX + 0.02, 0.12, lenZ + 0.02),
        new THREE.MeshBasicMaterial({ color: accentColor })
      );
      strip.position.set(x, boardH + 0.02, z);
      scene.add(strip);
    }

    const glass = new THREE.Mesh(new THREE.BoxGeometry(lenX, glassH, lenZ), glassMat);
    glass.position.set(x, boardH + glassH * 0.5, z);
    scene.add(glass);
  };

  addWallSegment(pitchLength + 0.4, 0.3, 0, -PITCH_HALF_WIDTH - 0.15, 0x38bdf8);
  addWallSegment(pitchLength + 0.4, 0.3, 0, PITCH_HALF_WIDTH + 0.15, 0x38bdf8);

  const endSideLen = PITCH_HALF_WIDTH - GOAL_HALF_WIDTH;
  const endSideCenterZ = GOAL_HALF_WIDTH + endSideLen * 0.5;
  for (const xSign of [-1, 1] as const) {
    const endX = xSign * (PITCH_HALF_LENGTH + 0.15);
    const accent = xSign < 0 ? 0x3b82f6 : 0xef4444;
    addWallSegment(0.3, endSideLen, endX, -endSideCenterZ, accent);
    addWallSegment(0.3, endSideLen, endX, endSideCenterZ, accent);

    const topWallH = WALL_HEIGHT - GOAL_HEIGHT;
    const topGlass = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, topWallH, GOAL_HALF_WIDTH * 2),
      glassMat
    );
    topGlass.position.set(endX, GOAL_HEIGHT + topWallH * 0.5, 0);
    scene.add(topGlass);

    buildGoal(scene, xSign, accent);
  }

  // Instanced perimeter stanchions & low-poly stadium spectators (zero draw-call bloat)
  buildInstancedStanchions(scene);
  buildInstancedCrowd(scene);

  const ballMesh = buildBallMesh();
  scene.add(ballMesh);

  return { ballMesh };
}

function buildInstancedStanchions(scene: THREE.Scene): void {
  const posts: { x: number; z: number }[] = [];
  for (let x = -PITCH_HALF_LENGTH; x <= PITCH_HALF_LENGTH; x += 4) {
    posts.push({ x, z: -PITCH_HALF_WIDTH - 0.32 });
    posts.push({ x, z: PITCH_HALF_WIDTH + 0.32 });
  }
  const geo = new THREE.BoxGeometry(0.16, WALL_HEIGHT + 0.2, 0.16);
  const mat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.4, roughness: 0.4 });
  const inst = new THREE.InstancedMesh(geo, mat, posts.length);
  const dummy = new THREE.Object3D();
  posts.forEach((p, i) => {
    dummy.position.set(p.x, (WALL_HEIGHT + 0.2) * 0.5, p.z);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  scene.add(inst);
}

function buildInstancedCrowd(scene: THREE.Scene): void {
  // Two tiered spectator rows along both sidelines using 1 instanced draw call
  const positions: { x: number; y: number; z: number; color: number }[] = [];
  const palette = [0x60a5fa, 0xf87171, 0xfacc15, 0x38bdf8, 0xcbd5e1];

  for (const zSign of [-1, 1] as const) {
    for (let tier = 0; tier < 3; tier++) {
      const z = zSign * (PITCH_HALF_WIDTH + 4.5 + tier * 2.2);
      const y = 1.2 + tier * 1.1;
      for (let x = -PITCH_HALF_LENGTH + 1; x <= PITCH_HALF_LENGTH - 1; x += 1.9) {
        if ((Math.abs(Math.round(x * 7 + tier * 3)) % 5) === 0) continue; // subtle gaps
        const c = palette[Math.abs(Math.round(x + tier * 2)) % palette.length]!;
        positions.push({ x, y, z, color: c });
      }
    }
  }

  const geo = new THREE.BoxGeometry(0.65, 1.1, 0.65);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true });
  const inst = new THREE.InstancedMesh(geo, mat, positions.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  positions.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    color.setHex(p.color);
    inst.setColorAt(i, color);
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  scene.add(inst);
}

function buildGoal(scene: THREE.Scene, xSign: -1 | 1, teamColor: number): void {
  const postMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.3,
    metalness: 0.4,
  });
  const netMat = new THREE.MeshBasicMaterial({
    color: teamColor,
    wireframe: true,
    transparent: true,
    opacity: 0.35,
  });

  const postX = xSign * PITCH_HALF_LENGTH;
  const postGeo = new THREE.CylinderGeometry(GOAL_POST_RADIUS, GOAL_POST_RADIUS, GOAL_HEIGHT, 12);

  for (const zSign of [-1, 1] as const) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(postX, GOAL_HEIGHT * 0.5, zSign * GOAL_HALF_WIDTH);
    post.castShadow = true;
    scene.add(post);
  }

  const crossbar = new THREE.Mesh(
    new THREE.CylinderGeometry(
      GOAL_POST_RADIUS,
      GOAL_POST_RADIUS,
      GOAL_HALF_WIDTH * 2 + GOAL_POST_RADIUS * 2,
      12
    ),
    postMat
  );
  crossbar.rotation.x = Math.PI / 2;
  crossbar.position.set(postX, GOAL_HEIGHT, 0);
  crossbar.castShadow = true;
  scene.add(crossbar);

  const goalTurf = new THREE.Mesh(
    new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_HALF_WIDTH * 2),
    new THREE.MeshStandardMaterial({ color: 0x1e5c3a, roughness: 0.9 })
  );
  goalTurf.rotation.x = -Math.PI / 2;
  goalTurf.position.set(xSign * (PITCH_HALF_LENGTH + GOAL_DEPTH * 0.5), 0.005, 0);
  goalTurf.receiveShadow = true;
  scene.add(goalTurf);

  const goalCenterX = xSign * (PITCH_HALF_LENGTH + GOAL_DEPTH * 0.5);
  const backNet = new THREE.Mesh(
    new THREE.PlaneGeometry(GOAL_HALF_WIDTH * 2, GOAL_HEIGHT, 10, 6),
    netMat
  );
  backNet.rotation.y = xSign > 0 ? -Math.PI / 2 : Math.PI / 2;
  backNet.position.set(xSign * (PITCH_HALF_LENGTH + GOAL_DEPTH), GOAL_HEIGHT * 0.5, 0);
  scene.add(backNet);

  for (const zSign of [-1, 1] as const) {
    const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_HEIGHT, 5, 6), netMat);
    sideNet.rotation.y = zSign > 0 ? Math.PI : 0;
    sideNet.position.set(goalCenterX, GOAL_HEIGHT * 0.5, zSign * GOAL_HALF_WIDTH);
    scene.add(sideNet);
  }

  const topNet = new THREE.Mesh(
    new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_HALF_WIDTH * 2, 5, 10),
    netMat
  );
  topNet.rotation.x = Math.PI / 2;
  topNet.position.set(goalCenterX, GOAL_HEIGHT, 0);
  scene.add(topNet);
}

function buildBallMesh(): THREE.Group {
  const group = new THREE.Group();
  const sphere = new THREE.Mesh(
    new THREE.IcosahedronGeometry(BALL_RADIUS, 1),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      flatShading: true,
    })
  );
  sphere.castShadow = true;
  group.add(sphere);

  const band = new THREE.Mesh(
    new THREE.IcosahedronGeometry(BALL_RADIUS * 1.01, 1),
    new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
    })
  );
  group.add(band);

  return group;
}
