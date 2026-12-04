import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FIXED_DT, MatchSnapshot, PlayerInput } from '../shared/src/index.js';
import { StateSync } from '../client/src/net/StateSync.js';

function makeSnapshot(tick: number, x: number, ackSeq: number): MatchSnapshot {
  return {
    tick,
    serverTime: tick * 40,
    lastProcessedSeq: { p1: ackSeq },
    phase: 'playing',
    phaseTimer: 0,
    matchTimeRemaining: 290,
    scoreBlue: 0,
    scoreRed: 0,
    lastScorerTeam: null,
    lastScorerName: null,
    winner: null,
    players: [
      {
        id: 'p1',
        name: 'Local',
        team: 'blue',
        role: 'outfield',
        isBot: false,
        x,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        yaw: 0,
        stamina: 100,
        hasBall: false,
        chargeType: 'none',
        chargeRatio: 0,
        curveRatio: 0,
        tackleTimer: 0,
        recoveryTimer: 0,
        tackleCooldown: 0,
        skillTimer: 0,
        skillCooldown: 0,
        diveTimer: 0,
        diveDir: 0,
        diveCooldown: 0,
        gkHoldTimer: 0,
        activeBuff: null,
        stats: { goals: 0, assists: 0, saves: 0, tackles: 0 },
      },
      {
        id: 'p2',
        name: 'Remote',
        team: 'red',
        role: 'outfield',
        isBot: true,
        x: tick === 1 ? 0 : 4,
        y: 0,
        z: 0,
        vx: 0,
        vz: 0,
        yaw: Math.PI,
        stamina: 100,
        hasBall: false,
        chargeType: 'none',
        chargeRatio: 0,
        curveRatio: 0,
        tackleTimer: 0,
        recoveryTimer: 0,
        tackleCooldown: 0,
        skillTimer: 0,
        skillCooldown: 0,
        diveTimer: 0,
        diveDir: 0,
        diveCooldown: 0,
        gkHoldTimer: 0,
        activeBuff: null,
        stats: { goals: 0, assists: 0, saves: 0, tackles: 0 },
      },
    ],
    ball: {
      x: tick === 1 ? 0 : 2,
      y: 0.36,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      ownerId: null,
      lastTouchTeam: null,
    },
    powerups: [],
  };
}

test('StateSync predicts local movement, reconciles with server ack, and interpolates remote entities', () => {
  const sync = new StateSync();
  sync.reset('p1');

  // Initial server snapshot
  sync.pushSnapshot(makeSnapshot(1, 0, 0));

  // Local client predicts 10 frames moving +X
  for (let seq = 1; seq <= 10; seq++) {
    const inp: PlayerInput = {
      seq,
      moveX: 1,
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
    };
    sync.predictLocal(inp, FIXED_DT);
  }

  const out = { x: 0, y: 0, z: 0, yaw: 0 };
  assert.ok(sync.getLocalRenderPos(out, FIXED_DT));
  assert.ok(out.x > 0.5, `Local prediction should advance +X, got ${out.x}`);

  // Server acks seq=5 at x=0.25 -> remaining seq 6..10 replayed cleanly
  sync.pushSnapshot(makeSnapshot(2, 0.25, 5));
  assert.ok(sync.getLocalRenderPos(out, FIXED_DT));
  assert.ok(out.x > 0.5, `Reconciled + replayed prediction should remain ahead, got ${out.x}`);

  // Interpolation output for ball & remote player
  const ballPos = new THREE.Vector3();
  const ballQuat = new THREE.Quaternion();
  let remoteSeen = false;
  sync.sampleInterpolated(ballPos, ballQuat, (p, x) => {
    if (p.id === 'p2') {
      remoteSeen = true;
      assert.ok(x >= 0 && x <= 4);
    }
  });
  assert.ok(remoteSeen);
});
