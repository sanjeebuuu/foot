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
    curve: 0,
    tackle: false,
    press: false,
    skillMove: false,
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

  // 3b. Lofted pass (R) pops ball in an arc toward teammate
  sim.ballBody.setTranslation({ x: 0.7, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  b1.x = 0;
  b1.z = 0;
  b1.regrabCooldown = 0;
  stepSeconds(sim, 0.1);
  assert.equal(sim.ballOwnerId, 'b1');
  sim.applyInput('b1', makeInput({ aimYaw: 0, passHold: true, lofted: true }));
  stepSeconds(sim, 0.3);
  sim.applyInput('b1', makeInput({ aimYaw: 0, passHold: false, lofted: true }));
  stepSeconds(sim, FIXED_DT);
  const loftPassVel = sim.ballBody.linvel();
  assert.ok(loftPassVel.x > 8 && loftPassVel.y > 4.5, `Lofted pass should have arc & forward velocity, got (${loftPassVel.x}, ${loftPassVel.y})`);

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

  // 4b. Finesse / Curve Shot bends laterally in flight
  sim.ballBody.setTranslation({ x: 0.7, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  b1.x = 0;
  b1.z = 0;
  b1.regrabCooldown = 0;
  b1.recoveryTimer = 0;
  stepSeconds(sim, 0.1);
  assert.equal(sim.ballOwnerId, 'b1');
  sim.applyInput('b1', makeInput({ aimYaw: 0, shootHold: true, curve: 1 }));
  stepSeconds(sim, 0.4);
  sim.applyInput('b1', makeInput({ aimYaw: 0, shootHold: false, curve: 1 }));
  stepSeconds(sim, 0.35);
  assert.ok(sim.ballBody.translation().z > 0.4, `Finesse shot with curve=+1 should bend toward +Z, got z=${sim.ballBody.translation().z}`);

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

  // 6b. Opposing GK touching ball while player dribbles grabs it
  b1.x = PITCH_HALF_LENGTH - 2.6;
  b1.z = 0;
  b1.yaw = 0;
  b1.regrabCooldown = 0;
  b1.recoveryTimer = 0;
  b1.hasBall = true;
  sim.ballOwnerId = 'b1';
  sim.ballBody.setTranslation({ x: b1.x + 0.6, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  rgk.x = PITCH_HALF_LENGTH - 1.7;
  rgk.z = 0;
  rgk.hasBall = false;
  rgk.regrabCooldown = 0;
  rgk.recoveryTimer = 0;
  stepSeconds(sim, FIXED_DT * 2);
  assert.equal(sim.ballOwnerId, 'rgk', 'GK touching dribbled ball should grab it');
  assert.equal(b1.hasBall, false);
  assert.equal(rgk.hasBall, true);

  // 6b-2. Sweeper GK can move outside box, tackle, cannot dive/use hands outside box
  rgk.hasBall = false;
  rgk.gkHoldTimer = 0;
  sim.ballOwnerId = null;
  sim.ballBody.setTranslation({ x: 10, y: 0.36, z: 10 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  b1.x = -8;
  b1.z = 0;
  sim.applyInput('b1', makeInput());
  rgk.x = 0; // midfield (outside Red's box)
  rgk.z = 0;
  rgk.vx = 0;
  rgk.vz = 0;
  rgk.diveCooldown = 0;
  rgk.tackleCooldown = 0;
  rgk.recoveryTimer = 0;
  sim.applyInput('rgk', makeInput({ moveX: -1, moveZ: 0, dive: 1 }));
  stepSeconds(sim, 0.15);
  assert.equal(rgk.diveTimer, 0, 'GK cannot dive outside their box');
  assert.ok(rgk.x < -0.1, 'GK can freely move outside their box');

  sim.applyInput('rgk', makeInput({ aimYaw: Math.PI, tackle: true }));
  stepSeconds(sim, FIXED_DT * 2);
  assert.ok(rgk.tackleTimer > 0, 'GK can tackle outside their box');

  // Outside box, GK picks up loose ball with feet (gkHoldTimer === 0) rather than hands
  rgk.tackleTimer = 0;
  rgk.recoveryTimer = 0;
  rgk.regrabCooldown = 0;
  rgk.x = 0;
  rgk.z = 0;
  rgk.vx = 0;
  rgk.vz = 0;
  sim.applyInput('rgk', makeInput({ aimYaw: Math.PI }));
  sim.ballBody.setTranslation({ x: -0.4, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  stepSeconds(sim, FIXED_DT * 2);
  assert.equal(sim.ballOwnerId, 'rgk', 'GK outside box picks up loose ball at feet');
  assert.equal(rgk.gkHoldTimer, 0, 'GK outside box does not hold ball with hands');

  // 6c. Powerup pickup emits powerup event & applies effect
  sim.powerups.push({ id: 'test-pu', type: 'speed', x: 5, z: 5 });
  b1.x = 5;
  b1.z = 5;
  sim.drainEvents();
  stepSeconds(sim, FIXED_DT * 2);
  const events = sim.drainEvents();
  const puEv = events.find((e) => e.type === 'powerup');
  assert.ok(puEv, 'Picking up powerup should emit powerup event');
  assert.equal(puEv.powerupType, 'speed');
  assert.equal(b1.activeBuff, 'speed');

  // 6d. Skill move (V) flicks ball up & dashes forward; One-touch volley strikes airborne loose ball
  b1.x = 0;
  b1.z = 0;
  b1.yaw = 0;
  b1.vx = 0;
  b1.vz = 0;
  b1.hasBall = true;
  b1.skillCooldown = 0;
  b1.regrabCooldown = 0;
  b1.recoveryTimer = 0;
  sim.ballOwnerId = 'b1';
  sim.ballBody.setTranslation({ x: 0.7, y: 0.36, z: 0 }, true);
  sim.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  sim.applyInput('b1', makeInput({ aimYaw: 0, skillMove: true }));
  stepSeconds(sim, FIXED_DT * 2);
  assert.ok(b1.skillTimer > 0, 'Skill move should trigger dash');
  assert.ok(sim.ballBody.linvel().y > 3.5, 'Skill flick should pop ball upward');

  // One-touch volley on nearby airborne loose ball
  b1.skillTimer = 0;
  b1.hasBall = false;
  b1.recoveryTimer = 0;
  b1.tackleTimer = 0;
  sim.ballOwnerId = null;
  sim.ballBody.setTranslation({ x: b1.x + 1.0, y: 1.4, z: 0 }, true);
  sim.ballBody.setLinvel({ x: -2, y: 0, z: 0 }, true);
  sim.applyInput('b1', makeInput({ aimYaw: 0, shootHold: false }));
  stepSeconds(sim, FIXED_DT);
  sim.applyInput('b1', makeInput({ aimYaw: 0, shootHold: true }));
  stepSeconds(sim, FIXED_DT);
  assert.ok(sim.ballBody.linvel().x > 20, 'One-touch volley should fire ball powerfully toward aim');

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
