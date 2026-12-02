import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  FIXED_DT,
  GOAL_CELEBRATION_SECONDS,
  KICKOFF_FREEZE_SECONDS,
  MatchSimulation,
  MAX_STAMINA,
  PITCH_HALF_LENGTH,
  PlayerInput,
} from '../shared/src/index.js';

function makeInput(overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    seq: 1,
    moveX: 0,
    moveZ: 0,
    aimYaw: 0,
    sprint: false,
    passHold: false,
    shootHold: false,
    lofted: false,
    tackle: false,
    press: false,
    dive: 0,
    ...overrides,
  };
}

function stepSeconds(sim: MatchSimulation, seconds: number): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    sim.step(FIXED_DT);
  }
}

test('Milestone 2 & 3: core mechanics, dribble, pass assist, shoot, tackle, press, keeper, goal, golden goal', async () => {
  await RAPIER.init();

  const sim = new MatchSimulation(RAPIER, [
    { id: 'b1', name: 'Blue1', team: 'blue', role: 'outfield', isBot: false },
    { id: 'b2', name: 'Blue2', team: 'blue', role: 'outfield', isBot: false },
    { id: 'bgk', name: 'BlueGK', team: 'blue', role: 'keeper', isBot: false },
    { id: 'r1', name: 'Red1', team: 'red', role: 'outfield', isBot: false },
    { id: 'rgk', name: 'RedGK', team: 'red', role: 'keeper', isBot: false },
  ]);

  // 1. Kickoff freeze transitions to playing
  assert.equal(sim.phase, 'kickoff');
  stepSeconds(sim, KICKOFF_FREEZE_SECONDS + 0.05);
  assert.equal(sim.phase, 'playing');

  // 2. Sprint drains stamina, stopping regenerates it
  const b1 = sim.players.get('b1')!;
  sim.applyInput('b1', makeInput({ moveX: 1, moveZ: 0, sprint: true }));
  stepSeconds(sim, 1.0);
  assert.ok(b1.stamina < MAX_STAMINA - 15, `Expected stamina drain, got ${b1.stamina}`);
  const drained = b1.stamina;

  sim.applyInput('b1', makeInput({ moveX: 0, moveZ: 0, sprint: false }));
  stepSeconds(sim, 1.0);
  assert.ok(b1.stamina > drained + 10, `Expected stamina regen, got ${b1.stamina}`);

  // 3. Dribble & Pass assist
  const b2 = sim.players.get('b2')!;
  b1.x = 0;
  b1.z = 0;
  b1.yaw = 0;
  b2.x = 10;
  b2.z = 1.5; // slightly off-axis within pass assist cone
  sim.ballBody.setTranslation({ x: 0.7, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  stepSeconds(sim, 0.1);
  assert.equal(sim.ballOwnerId, 'b1', 'b1 should pick up dribble');

  // Charge pass aiming straight along +X (yaw = 0), should assist slightly toward b2 (+Z)
  sim.applyInput('b1', makeInput({ aimYaw: 0, passHold: true }));
  stepSeconds(sim, 0.3);
  sim.applyInput('b1', makeInput({ aimYaw: 0, passHold: false }));
  stepSeconds(sim, FIXED_DT);
  const passVel = sim.ballBody.linvel();
  assert.ok(passVel.x > 8 && passVel.z > 0.5, `Pass should assist toward b2 (+X, +Z), got (${passVel.x}, ${passVel.z})`);

  // 4. Cannot pass/shoot without ball, and holding shoot pauses shooter to aim while others keep moving
  b1.hasBall = false;
  sim.ballOwnerId = null;
  sim.ballBody.setTranslation({ x: 8, y: 0.36, z: 0 }, true);
  sim.applyInput('b1', makeInput({ aimYaw: 0, shootHold: true }));
  stepSeconds(sim, 0.2);
  assert.equal(b1.chargeType, 'none', 'Should not charge shoot without the ball');
  sim.applyInput('b1', makeInput({ aimYaw: 0, shootHold: false }));

  // Give b1 the ball, hold shoot + WASD -> b1 pauses in place while r1 keeps moving
  sim.ballBody.setTranslation({ x: 0.7, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  b1.x = 0;
  b1.z = 0;
  b1.regrabCooldown = 0;
  stepSeconds(sim, 0.1);
  assert.equal(sim.ballOwnerId, 'b1');

  sim.applyInput('b1', makeInput({ moveX: 1, moveZ: 1, aimYaw: 0.25, shootHold: true, lofted: true }));
  stepSeconds(sim, 0.4);
  assert.equal(b1.chargeType, 'shoot', 'b1 should be charging shot');

  sim.applyInput('b1', makeInput({ aimYaw: 0.25, shootHold: false, lofted: true }));
  stepSeconds(sim, FIXED_DT);
  const shotVel = sim.ballBody.linvel();
  assert.ok(shotVel.x > 14 && shotVel.y > 4, `Lofted shot should have high speed & lift, got (${shotVel.x}, ${shotVel.y})`);

  // 5. Tackle dislodges ball from opponent & Press chases opponent
  const r1 = sim.players.get('r1')!;
  r1.x = 4;
  r1.z = 0;
  r1.yaw = Math.PI;
  r1.regrabCooldown = 0;
  sim.ballBody.setTranslation({ x: 3.3, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  stepSeconds(sim, 0.1);
  assert.equal(sim.ballOwnerId, 'r1');

  b1.x = 2.6;
  b1.z = 0;
  b1.tackleCooldown = 0;
  b1.recoveryTimer = 0;
  sim.applyInput('b1', makeInput({ aimYaw: 0, tackle: true }));
  stepSeconds(sim, 0.15);
  assert.notEqual(sim.ballOwnerId, 'r1', 'Tackle should dislodge ball from r1');
  assert.ok(r1.recoveryTimer > 0, 'Victim should enter brief stun recovery');

  // Press toward carrier
  r1.recoveryTimer = 0;
  r1.regrabCooldown = 0;
  sim.ballBody.setTranslation({ x: 3.3, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  sim.ballOwnerId = 'r1';
  r1.hasBall = true;
  b1.x = -2;
  b1.z = 0;
  b1.vx = 0;
  b1.vz = 0;
  b1.tackleTimer = 0;
  b1.recoveryTimer = 0;
  b1.stamina = 100;
  sim.applyInput('b1', makeInput({ press: true }));
  stepSeconds(sim, 0.3);
  assert.ok(b1.vx > 8, `Press should accelerate toward ball carrier, vx=${b1.vx}`);

  // 6. Goalkeeper dive, catch, punt
  const rgk = sim.players.get('rgk')!;
  rgk.x = PITCH_HALF_LENGTH - 2;
  rgk.z = 0;
  rgk.yaw = Math.PI;
  rgk.diveCooldown = 0;
  rgk.recoveryTimer = 0;
  sim.ballOwnerId = null;
  r1.hasBall = false;
  sim.applyInput('rgk', makeInput({ aimYaw: Math.PI, dive: 1 }));
  stepSeconds(sim, 0.15);
  assert.ok(rgk.diveTimer > 0, 'GK should be diving');
  stepSeconds(sim, 0.45);
  assert.ok(rgk.recoveryTimer > 0, 'GK should enter get-up delay after dive');

  // GK catch & punt
  rgk.recoveryTimer = 0;
  rgk.regrabCooldown = 0;
  sim.ballBody.setTranslation({ x: rgk.x - 0.5, y: 0.8, z: rgk.z }, true);
  sim.ballBody.setLinvel({ x: 5, y: 0, z: 0 }, true);
  stepSeconds(sim, 0.08);
  assert.equal(sim.ballOwnerId, 'rgk', 'GK should catch ball');
  sim.applyInput('rgk', makeInput({ aimYaw: Math.PI, shootHold: true }));
  stepSeconds(sim, 0.05);
  assert.equal(sim.ballOwnerId, null, 'GK punt should release ball');
  assert.ok(sim.ballBody.linvel().x < -15, 'GK punt should travel strongly downfield');

  // 7. Goal scored -> celebration -> kickoff reset -> Golden Goal
  sim.ballOwnerId = null;
  sim.ballBody.setTranslation({ x: PITCH_HALF_LENGTH + 0.8, y: 0.6, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 5, y: 0, z: 0 }, true);
  stepSeconds(sim, FIXED_DT * 2);
  assert.equal(sim.scoreBlue, 1);
  assert.equal(sim.phase, 'goal');

  stepSeconds(sim, GOAL_CELEBRATION_SECONDS + 0.1);
  assert.equal(sim.phase, 'kickoff');

  // Simulate tie at 0:00 -> golden goal -> Red scores -> finished
  sim.scoreRed = 1;
  sim.matchTimeRemaining = 0.05;
  sim.phase = 'playing';
  stepSeconds(sim, 0.15);
  assert.equal(sim.phase, 'golden_goal');

  sim.ballBody.setTranslation({ x: -(PITCH_HALF_LENGTH + 0.8), y: 0.6, z: 0 }, true);
  sim.ballBody.setLinvel({ x: -5, y: 0, z: 0 }, true);
  stepSeconds(sim, FIXED_DT * 2);
  assert.equal(sim.scoreRed, 2);
  assert.equal(sim.winner, 'red');
  stepSeconds(sim, GOAL_CELEBRATION_SECONDS + 0.1);
  assert.equal(sim.phase, 'finished');
});
