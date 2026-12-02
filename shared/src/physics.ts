import type RAPIER_NS from '@dimforge/rapier3d-compat';
import {
  BALL_ANGULAR_DAMPING,
  BALL_FRICTION,
  BALL_LINEAR_DAMPING,
  BALL_MASS,
  BALL_RADIUS,
  BALL_RESTITUTION,
  GOAL_DEPTH,
  GOAL_HALF_WIDTH,
  GOAL_HEIGHT,
  GOAL_POST_RADIUS,
  KEEPER_BOX_HALF_WIDTH,
  KEEPER_BOX_LENGTH,
  PITCH_HALF_LENGTH,
  PITCH_HALF_WIDTH,
  PLAYER_ACCEL,
  PLAYER_DECEL,
  PLAYER_RADIUS,
  WALL_HEIGHT,
  WALL_THICKNESS,
} from './constants.js';
import type { Role, Team } from './types.js';

export type RapierModule = typeof RAPIER_NS;

export interface PitchPhysics {
  world: RAPIER_NS.World;
  ballBody: RAPIER_NS.RigidBody;
}

/**
 * Creates a Rapier world containing the pitch floor, perimeter walls,
 * goal frames (posts, crossbar, back/side goal nets), and the dynamic ball.
 */
export function createPitchWorld(RAPIER: RapierModule, gravityY = -19.6): PitchPhysics {
  const world = new RAPIER.World({ x: 0, y: gravityY, z: 0 });

  // Ground plane (y <= 0)
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const groundCollider = RAPIER.ColliderDesc.cuboid(
    PITCH_HALF_LENGTH + GOAL_DEPTH + 4,
    0.5,
    PITCH_HALF_WIDTH + 4
  )
    .setTranslation(0, -0.5, 0)
    .setFriction(BALL_FRICTION)
    .setRestitution(0.55);
  world.createCollider(groundCollider, groundBody);

  // Side walls (+Z and -Z)
  const sideWallLen = PITCH_HALF_LENGTH + WALL_THICKNESS;
  const wallHalfH = WALL_HEIGHT * 0.5;
  const wallHalfT = WALL_THICKNESS * 0.5;

  for (const sign of [-1, 1] as const) {
    const wall = RAPIER.ColliderDesc.cuboid(sideWallLen, wallHalfH, wallHalfT)
      .setTranslation(0, wallHalfH, sign * (PITCH_HALF_WIDTH + wallHalfT))
      .setRestitution(0.78)
      .setFriction(0.1);
    world.createCollider(wall, groundBody);
  }

  // End walls (-X and +X) split around the goal mouth
  const endWallSideZLen = (PITCH_HALF_WIDTH - GOAL_HALF_WIDTH) * 0.5;
  const endWallSideZCenter = GOAL_HALF_WIDTH + endWallSideZLen;

  for (const xSign of [-1, 1] as const) {
    const endX = xSign * (PITCH_HALF_LENGTH + wallHalfT);

    // Left and right segments beside the goal
    for (const zSign of [-1, 1] as const) {
      const seg = RAPIER.ColliderDesc.cuboid(wallHalfT, wallHalfH, endWallSideZLen)
        .setTranslation(endX, wallHalfH, zSign * endWallSideZCenter)
        .setRestitution(0.78)
        .setFriction(0.1);
      world.createCollider(seg, groundBody);
    }

    // Wall segment above the crossbar
    const topWallH = Math.max(0.2, WALL_HEIGHT - GOAL_HEIGHT) * 0.5;
    const topWallY = GOAL_HEIGHT + topWallH;
    const topSeg = RAPIER.ColliderDesc.cuboid(wallHalfT, topWallH, GOAL_HALF_WIDTH)
      .setTranslation(endX, topWallY, 0)
      .setRestitution(0.75)
      .setFriction(0.1);
    world.createCollider(topSeg, groundBody);

    // Goal box back net and side nets (deadened restitution so ball settles inside net)
    const goalCenterX = xSign * (PITCH_HALF_LENGTH + GOAL_DEPTH * 0.5);
    const goalBackX = xSign * (PITCH_HALF_LENGTH + GOAL_DEPTH + 0.15);

    // Back net
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.15, GOAL_HEIGHT * 0.5, GOAL_HALF_WIDTH)
        .setTranslation(goalBackX, GOAL_HEIGHT * 0.5, 0)
        .setRestitution(0.2)
        .setFriction(0.8),
      groundBody
    );

    // Side nets
    for (const zSign of [-1, 1] as const) {
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(GOAL_DEPTH * 0.5, GOAL_HEIGHT * 0.5, 0.1)
          .setTranslation(goalCenterX, GOAL_HEIGHT * 0.5, zSign * (GOAL_HALF_WIDTH + 0.1))
          .setRestitution(0.2)
          .setFriction(0.8),
        groundBody
      );
    }

    // Top net
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(GOAL_DEPTH * 0.5, 0.1, GOAL_HALF_WIDTH)
        .setTranslation(goalCenterX, GOAL_HEIGHT + 0.1, 0)
        .setRestitution(0.2)
        .setFriction(0.8),
      groundBody
    );

    // Goal posts & crossbar (cylinders/capsules for crisp deflection!)
    const postX = xSign * PITCH_HALF_LENGTH;
    for (const zSign of [-1, 1] as const) {
      world.createCollider(
        RAPIER.ColliderDesc.cylinder(GOAL_HEIGHT * 0.5, GOAL_POST_RADIUS)
          .setTranslation(postX, GOAL_HEIGHT * 0.5, zSign * GOAL_HALF_WIDTH)
          .setRestitution(0.85)
          .setFriction(0.1),
        groundBody
      );
    }
    // Crossbar along Z
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(GOAL_POST_RADIUS, GOAL_POST_RADIUS, GOAL_HALF_WIDTH)
        .setTranslation(postX, GOAL_HEIGHT, 0)
        .setRestitution(0.85)
        .setFriction(0.1),
      groundBody
    );
  }

  // Dynamic ball
  const ballBodyDesc = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(0, BALL_RADIUS + 0.05, 0)
    .setLinearDamping(BALL_LINEAR_DAMPING)
    .setAngularDamping(BALL_ANGULAR_DAMPING)
    .setCcdEnabled(true);
  const ballBody = world.createRigidBody(ballBodyDesc);

  const ballColliderDesc = RAPIER.ColliderDesc.ball(BALL_RADIUS)
    .setMass(BALL_MASS)
    .setRestitution(BALL_RESTITUTION)
    .setFriction(BALL_FRICTION);
  world.createCollider(ballColliderDesc, ballBody);

  return { world, ballBody };
}

/**
 * Checks if the ball center has completely crossed a goal line within the goal mouth.
 */
export function checkGoalScored(bx: number, by: number, bz: number): Team | null {
  if (by > GOAL_HEIGHT + BALL_RADIUS) return null;
  if (Math.abs(bz) > GOAL_HALF_WIDTH - BALL_RADIUS * 0.25) return null;

  // Ball entered Red's goal (+X) => Blue scores!
  if (bx > PITCH_HALF_LENGTH + BALL_RADIUS * 0.85) {
    return 'blue';
  }
  // Ball entered Blue's goal (-X) => Red scores!
  if (bx < -(PITCH_HALF_LENGTH + BALL_RADIUS * 0.85)) {
    return 'red';
  }
  return null;
}

/**
 * Clamps a player inside the playable pitch (or keeper box if keeper),
 * returning corrected position and zeroing outward velocity on wall contact.
 */
export function clampPlayerToBounds(
  x: number,
  z: number,
  vx: number,
  vz: number,
  role: Role,
  team: Team
): { x: number; z: number; vx: number; vz: number } {
  let minX = -PITCH_HALF_LENGTH + PLAYER_RADIUS;
  let maxX = PITCH_HALF_LENGTH - PLAYER_RADIUS;
  let minZ = -PITCH_HALF_WIDTH + PLAYER_RADIUS;
  let maxZ = PITCH_HALF_WIDTH - PLAYER_RADIUS;

  if (role === 'keeper') {
    if (team === 'blue') {
      minX = -PITCH_HALF_LENGTH + PLAYER_RADIUS;
      maxX = -PITCH_HALF_LENGTH + KEEPER_BOX_LENGTH - PLAYER_RADIUS;
    } else {
      minX = PITCH_HALF_LENGTH - KEEPER_BOX_LENGTH + PLAYER_RADIUS;
      maxX = PITCH_HALF_LENGTH - PLAYER_RADIUS;
    }
    minZ = -KEEPER_BOX_HALF_WIDTH + PLAYER_RADIUS;
    maxZ = KEEPER_BOX_HALF_WIDTH - PLAYER_RADIUS;
  }

  let nx = x;
  let nz = z;
  let nvx = vx;
  let nvz = vz;

  if (nx < minX) {
    nx = minX;
    if (nvx < 0) nvx = 0;
  } else if (nx > maxX) {
    nx = maxX;
    if (nvx > 0) nvx = 0;
  }

  if (nz < minZ) {
    nz = minZ;
    if (nvz < 0) nvz = 0;
  } else if (nz > maxZ) {
    nz = maxZ;
    if (nvz > 0) nvz = 0;
  }

  return { x: nx, z: nz, vx: nvx, vz: nvz };
}

/**
 * Shortest signed angular difference (target - current) in [-PI, PI].
 */
export function angleDiff(current: number, target: number): number {
  let d = (target - current) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Smoothly moves a 2D velocity vector toward a target velocity with accel/decel.
 */
export function accelerate2D(
  vx: number,
  vz: number,
  targetVx: number,
  targetVz: number,
  dt: number,
  hasInput: boolean
): { vx: number; vz: number } {
  const rate = hasInput ? PLAYER_ACCEL : PLAYER_DECEL;
  const dx = targetVx - vx;
  const dz = targetVz - vz;
  const dist = Math.hypot(dx, dz);
  const maxStep = rate * dt;
  if (dist <= maxStep || dist === 0) {
    return { vx: targetVx, vz: targetVz };
  }
  const scale = maxStep / dist;
  return {
    vx: vx + dx * scale,
    vz: vz + dz * scale,
  };
}
