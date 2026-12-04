import * as THREE from 'three';
import {
  accelerate2D,
  angleDiff,
  clampPlayerToBounds,
  INTERP_BUFFER_MS,
  MatchSnapshot,
  MAX_STAMINA,
  PlayerInput,
  PlayerSnapshot,
  PowerupType,
  Role,
  STAMINA_DRAIN_SPRINT,
  STAMINA_MIN_SPRINT,
  STAMINA_REGEN_RATE,
  SPRINT_SPEED,
  Team,
  TURN_RATE_SPRINT,
  TURN_RATE_WALK,
  WALK_SPEED,
} from '@football/shared';

interface BufferedSnapshot {
  recvTime: number;
  snapshot: MatchSnapshot;
}

interface PendingInput {
  seq: number;
  input: PlayerInput;
  dt: number;
}

export interface PredictedLocalState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  stamina: number;
  sprinting: boolean;
  role: Role;
  team: Team;
  activeBuff: PowerupType | null;
}

/**
 * Handles client-side prediction + reconciliation for the local player
 * and server-clock-synced snapshot interpolation for remote players & ball.
 */
export class StateSync {
  private buffer: BufferedSnapshot[] = [];
  private pendingInputs: PendingInput[] = [];
  private localState: PredictedLocalState | null = null;
  private errX = 0;
  private errZ = 0;
  private localId = '';
  private clockOffsetMs: number | null = null;

  // Pre-allocated scratch quaternions for zero-GC interpolation
  private qA = new THREE.Quaternion();
  private qB = new THREE.Quaternion();
  private qOut = new THREE.Quaternion();

  public reset(localPlayerId: string): void {
    this.localId = localPlayerId;
    this.buffer.length = 0;
    this.pendingInputs.length = 0;
    this.localState = null;
    this.errX = 0;
    this.errZ = 0;
    this.clockOffsetMs = null;
  }

  public pushSnapshot(snapshot: MatchSnapshot): void {
    const now = performance.now();
    // Smooth server-client clock offset to remove packet arrival jitter from interpolation
    const sampleOffset = snapshot.serverTime - now;
    if (this.clockOffsetMs === null) {
      this.clockOffsetMs = sampleOffset;
    } else {
      const diff = sampleOffset - this.clockOffsetMs;
      if (Math.abs(diff) > 250) {
        this.clockOffsetMs = sampleOffset;
      } else {
        this.clockOffsetMs += diff * 0.1;
      }
    }

    this.buffer.push({ recvTime: now, snapshot });
    if (this.buffer.length > 35) {
      this.buffer.shift();
    }

    const serverLocal = snapshot.players.find((p) => p.id === this.localId);
    if (!serverLocal) return;

    const ackSeq = snapshot.lastProcessedSeq[this.localId] ?? 0;
    while (this.pendingInputs.length > 0 && this.pendingInputs[0]!.seq <= ackSeq) {
      this.pendingInputs.shift();
    }

    const prevX = this.localState?.x ?? serverLocal.x;
    const prevZ = this.localState?.z ?? serverLocal.z;

    const canPredict =
      (snapshot.phase === 'playing' || snapshot.phase === 'golden_goal') &&
      serverLocal.tackleTimer <= 0 &&
      serverLocal.skillTimer <= 0 &&
      serverLocal.diveTimer <= 0 &&
      serverLocal.recoveryTimer <= 0;

    const reconciled: PredictedLocalState = {
      x: serverLocal.x,
      y: serverLocal.y,
      z: serverLocal.z,
      vx: serverLocal.vx,
      vz: serverLocal.vz,
      yaw: serverLocal.yaw,
      stamina: serverLocal.stamina,
      sprinting: false,
      role: serverLocal.role,
      team: serverLocal.team,
      activeBuff: serverLocal.activeBuff,
    };

    if (canPredict) {
      for (const item of this.pendingInputs) {
        this.integrateLocal(reconciled, item.input, item.dt);
      }
    }

    const dx = prevX - reconciled.x;
    const dz = prevZ - reconciled.z;
    const jumpDist = Math.hypot(dx, dz);
    if (jumpDist > 3.0) {
      this.errX = 0;
      this.errZ = 0;
    } else if (jumpDist > 0.015) {
      this.errX = dx;
      this.errZ = dz;
    } else {
      // Tiny floating-point difference: don't introduce laggy smoothing offset
      this.errX = 0;
      this.errZ = 0;
    }

    this.localState = reconciled;
  }

  public predictLocal(input: PlayerInput, dt: number): void {
    if (!this.localState) return;
    const latest = this.getLatestSnapshot();
    if (latest && latest.phase !== 'playing' && latest.phase !== 'golden_goal') {
      return;
    }
    this.pendingInputs.push({ seq: input.seq, input, dt });
    if (this.pendingInputs.length > 120) {
      this.pendingInputs.shift();
    }
    this.integrateLocal(this.localState, input, dt);
  }

  public getLatestSnapshot(): MatchSnapshot | null {
    return this.buffer.length > 0 ? this.buffer[this.buffer.length - 1]!.snapshot : null;
  }

  public getLocalRenderPos(out: { x: number; y: number; z: number; yaw: number }, frameDt: number): boolean {
    if (!this.localState) return false;
    const decay = Math.exp(-22 * frameDt);
    this.errX *= decay;
    this.errZ *= decay;
    out.x = this.localState.x + this.errX;
    out.y = this.localState.y;
    out.z = this.localState.z + this.errZ;
    out.yaw = this.localState.yaw;
    return true;
  }

  /**
   * Computes interpolated remote player positions and ball transform on smoothed serverTime.
   */
  public sampleInterpolated(
    ballPosOut: THREE.Vector3,
    ballQuatOut: THREE.Quaternion,
    onPlayer: (p: PlayerSnapshot, x: number, y: number, z: number, yaw: number) => void
  ): MatchSnapshot | null {
    const len = this.buffer.length;
    if (len === 0) return null;
    if (len === 1) {
      const s = this.buffer[0]!.snapshot;
      ballPosOut.set(s.ball.x, s.ball.y, s.ball.z);
      ballQuatOut.set(s.ball.qx, s.ball.qy, s.ball.qz, s.ball.qw);
      for (const p of s.players) {
        onPlayer(p, p.x, p.y, p.z, p.yaw);
      }
      return s;
    }

    const estServerNow = performance.now() + (this.clockOffsetMs ?? 0);
    const renderServerTime = estServerNow - INTERP_BUFFER_MS;
    const newest = this.buffer[len - 1]!.snapshot;

    // If slightly ahead of newest snapshot, lightly extrapolate (capped at 40ms) to avoid stutter
    if (renderServerTime >= newest.serverTime) {
      const extraSec = Math.min(0.04, (renderServerTime - newest.serverTime) / 1000);
      ballPosOut.set(
        newest.ball.x + newest.ball.vx * extraSec,
        Math.max(0.36, newest.ball.y + newest.ball.vy * extraSec),
        newest.ball.z + newest.ball.vz * extraSec
      );
      ballQuatOut.set(newest.ball.qx, newest.ball.qy, newest.ball.qz, newest.ball.qw);
      for (let i = 0; i < newest.players.length; i++) {
        const p = newest.players[i]!;
        onPlayer(p, p.x + p.vx * extraSec, p.y, p.z + p.vz * extraSec, p.yaw);
      }
      return newest;
    }

    let idxA = 0;
    let idxB = 1;
    for (let i = 0; i < len - 1; i++) {
      if (
        this.buffer[i]!.snapshot.serverTime <= renderServerTime &&
        this.buffer[i + 1]!.snapshot.serverTime >= renderServerTime
      ) {
        idxA = i;
        idxB = i + 1;
        break;
      }
    }

    const snapA = this.buffer[idxA]!.snapshot;
    const snapB = this.buffer[idxB]!.snapshot;
    const span = snapB.serverTime - snapA.serverTime;
    const t = span > 0.001 ? Math.max(0, Math.min(1, (renderServerTime - snapA.serverTime) / span)) : 1;

    const aBall = snapA.ball;
    const bBall = snapB.ball;
    ballPosOut.set(
      aBall.x + (bBall.x - aBall.x) * t,
      aBall.y + (bBall.y - aBall.y) * t,
      aBall.z + (bBall.z - aBall.z) * t
    );
    this.qA.set(aBall.qx, aBall.qy, aBall.qz, aBall.qw);
    this.qB.set(bBall.qx, bBall.qy, bBall.qz, bBall.qw);
    this.qOut.slerpQuaternions(this.qA, this.qB, t);
    ballQuatOut.copy(this.qOut);

    const bPlayers = snapB.players;
    const aPlayers = snapA.players;
    for (let i = 0; i < bPlayers.length; i++) {
      const pb = bPlayers[i]!;
      let pa: PlayerSnapshot | undefined;
      for (let j = 0; j < aPlayers.length; j++) {
        if (aPlayers[j]!.id === pb.id) {
          pa = aPlayers[j];
          break;
        }
      }
      if (!pa) {
        onPlayer(pb, pb.x, pb.y, pb.z, pb.yaw);
      } else {
        const ix = pa.x + (pb.x - pa.x) * t;
        const iy = pa.y + (pb.y - pa.y) * t;
        const iz = pa.z + (pb.z - pa.z) * t;
        const iyaw = pa.yaw + angleDiff(pa.yaw, pb.yaw) * t;
        onPlayer(pb, ix, iy, iz, iyaw);
      }
    }

    return snapB;
  }

  private integrateLocal(st: PredictedLocalState, inp: PlayerInput, dt: number): void {
    let moveX = inp.moveX;
    let moveZ = inp.moveZ;
    const mag = Math.hypot(moveX, moveZ);
    if (mag > 1) {
      moveX /= mag;
      moveZ /= mag;
    }

    const wantsSprint = inp.sprint && mag > 0.1;
    const hasSpeedBuff = st.activeBuff === 'speed';
    if (hasSpeedBuff) {
      st.sprinting = wantsSprint;
      st.stamina = MAX_STAMINA;
    } else if (wantsSprint && (st.sprinting ? st.stamina > 0.5 : st.stamina >= STAMINA_MIN_SPRINT)) {
      st.sprinting = true;
      st.stamina = Math.max(0, st.stamina - STAMINA_DRAIN_SPRINT * dt);
    } else {
      st.sprinting = false;
      st.stamina = Math.min(MAX_STAMINA, st.stamina + STAMINA_REGEN_RATE * dt);
    }

    const baseSpeed = st.sprinting ? SPRINT_SPEED : WALK_SPEED;
    const speed = hasSpeedBuff ? baseSpeed * 1.38 : baseSpeed;
    const hasInput = mag > 0.05;
    const targetVx = hasInput ? moveX * speed : 0;
    const targetVz = hasInput ? moveZ * speed : 0;
    const vel = accelerate2D(st.vx, st.vz, targetVx, targetVz, dt, hasInput);
    st.vx = vel.vx;
    st.vz = vel.vz;
    st.x += st.vx * dt;
    st.z += st.vz * dt;

    const clamped = clampPlayerToBounds(st.x, st.z, st.vx, st.vz, st.role, st.team);
    st.x = clamped.x;
    st.z = clamped.z;
    st.vx = clamped.vx;
    st.vz = clamped.vz;

    if (hasInput) {
      const desiredYaw = Math.atan2(st.vz, st.vx);
      const turnRate = st.sprinting ? TURN_RATE_SPRINT : TURN_RATE_WALK;
      const diff = angleDiff(st.yaw, desiredYaw);
      const maxTurn = turnRate * dt;
      st.yaw += Math.abs(diff) <= maxTurn ? diff : Math.sign(diff) * maxTurn;
    }
  }
}
