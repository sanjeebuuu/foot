import * as THREE from 'three';
import {
  accelerate2D,
  angleDiff,
  BALL_RADIUS,
  clampPlayerToBounds,
  GK_DIVE_COOLDOWN,
  GK_DIVE_DURATION,
  GK_DIVE_SPEED,
  GK_DIVE_UP_VY,
  GK_GETUP_DURATION,
  GRAVITY,
  INTERP_BUFFER_MS,
  isInsideKeeperBox,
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
  vy: number;
  vz: number;
  yaw: number;
  stamina: number;
  sprinting: boolean;
  hasBall: boolean;
  role: Role;
  team: Team;
  activeBuff: PowerupType | null;
  diveTimer: number;
  diveCooldown: number;
  diveDirX: number;
  diveDirZ: number;
  tackleTimer: number;
  skillTimer: number;
  recoveryTimer: number;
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
  private lastRecvMs: number | null = null;
  private lastServerMs: number | null = null;
  private jitterMs = 0;
  private adaptiveBufferMs = INTERP_BUFFER_MS;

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
    this.lastRecvMs = null;
    this.lastServerMs = null;
    this.jitterMs = 0;
    this.adaptiveBufferMs = INTERP_BUFFER_MS;
  }

  public pushSnapshot(snapshot: MatchSnapshot): void {
    const now = performance.now();
    // Measure packet arrival jitter & adapt interpolation buffer for poor/jittery connections
    if (this.lastRecvMs !== null && this.lastServerMs !== null) {
      const arrivalDelta = now - this.lastRecvMs;
      const serverDelta = Math.max(1, snapshot.serverTime - this.lastServerMs);
      const sampleJitter = Math.abs(arrivalDelta - serverDelta);
      this.jitterMs += (Math.min(120, sampleJitter) - this.jitterMs) * 0.12;
      const targetBuf = Math.max(42, Math.min(135, INTERP_BUFFER_MS + this.jitterMs * 1.8));
      this.adaptiveBufferMs += (targetBuf - this.adaptiveBufferMs) * 0.1;
    }
    this.lastRecvMs = now;
    this.lastServerMs = snapshot.serverTime;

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
    if (this.buffer.length > 40) {
      this.buffer.shift();
    }

    let serverLocal: PlayerSnapshot | undefined;
    for (let i = 0; i < snapshot.players.length; i++) {
      if (snapshot.players[i]!.id === this.localId) {
        serverLocal = snapshot.players[i];
        break;
      }
    }
    if (!serverLocal) return;

    const ackSeq = snapshot.lastProcessedSeq[this.localId] ?? 0;
    while (this.pendingInputs.length > 0 && this.pendingInputs[0]!.seq <= ackSeq) {
      this.pendingInputs.shift();
    }

    const prevX = this.localState?.x ?? serverLocal.x;
    const prevY = this.localState?.y ?? serverLocal.y;
    const prevZ = this.localState?.z ?? serverLocal.z;

    const canPredict =
      (snapshot.phase === 'playing' || snapshot.phase === 'golden_goal') &&
      serverLocal.tackleTimer <= 0 &&
      serverLocal.skillTimer <= 0 &&
      serverLocal.recoveryTimer <= 0;

    if (!this.localState) {
      this.localState = {
        x: serverLocal.x,
        y: serverLocal.y,
        z: serverLocal.z,
        vx: serverLocal.vx,
        vy: 0,
        vz: serverLocal.vz,
        yaw: serverLocal.yaw,
        stamina: serverLocal.stamina,
        sprinting: false,
        hasBall: serverLocal.hasBall,
        role: serverLocal.role,
        team: serverLocal.team,
        activeBuff: serverLocal.activeBuff,
        diveTimer: serverLocal.diveTimer,
        diveCooldown: serverLocal.diveCooldown,
        diveDirX: 0,
        diveDirZ: 0,
        tackleTimer: serverLocal.tackleTimer,
        skillTimer: serverLocal.skillTimer,
        recoveryTimer: serverLocal.recoveryTimer,
      };
    } else {
      this.localState.x = serverLocal.x;
      this.localState.y = serverLocal.y;
      this.localState.z = serverLocal.z;
      this.localState.vx = serverLocal.vx;
      this.localState.vz = serverLocal.vz;
      this.localState.yaw = serverLocal.yaw;
      this.localState.stamina = serverLocal.stamina;
      this.localState.hasBall = serverLocal.hasBall;
      this.localState.role = serverLocal.role;
      this.localState.team = serverLocal.team;
      this.localState.activeBuff = serverLocal.activeBuff;
      this.localState.diveTimer = serverLocal.diveTimer;
      this.localState.diveCooldown = serverLocal.diveCooldown;
      this.localState.tackleTimer = serverLocal.tackleTimer;
      this.localState.skillTimer = serverLocal.skillTimer;
      this.localState.recoveryTimer = serverLocal.recoveryTimer;
      if (serverLocal.diveTimer <= 0) {
        this.localState.vy = 0;
        this.localState.diveDirX = 0;
        this.localState.diveDirZ = 0;
      }
    }

    if (canPredict) {
      for (let i = 0; i < this.pendingInputs.length; i++) {
        const item = this.pendingInputs[i]!;
        this.integrateLocal(this.localState, item.input, item.dt);
      }
    }

    const dx = prevX - this.localState.x;
    const dz = prevZ - this.localState.z;
    const jumpDist = Math.hypot(dx, dz) + Math.abs(prevY - this.localState.y);
    if (jumpDist > 3.0) {
      this.errX = 0;
      this.errZ = 0;
    } else if (jumpDist > 0.025) {
      this.errX = dx;
      this.errZ = dz;
    } else {
      this.errX = 0;
      this.errZ = 0;
    }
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

  public getLocalPredictedState(): PredictedLocalState | null {
    return this.localState;
  }

  public getLocalRenderPos(out: { x: number; y: number; z: number; yaw: number }, frameDt: number): boolean {
    if (!this.localState) return false;
    if (frameDt > 0) {
      const decay = Math.exp(-18 * frameDt);
      this.errX *= decay;
      this.errZ *= decay;
    }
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
    const renderServerTime = estServerNow - this.adaptiveBufferMs;
    const newest = this.buffer[len - 1]!.snapshot;

    // If ahead of newest snapshot due to packet delay/jitter, smoothly extrapolate (capped at 95ms)
    if (renderServerTime >= newest.serverTime) {
      const extraSec = Math.min(0.095, (renderServerTime - newest.serverTime) / 1000);
      const damp = 1 - extraSec * 0.6;
      ballPosOut.set(
        newest.ball.x + newest.ball.vx * extraSec * damp,
        Math.max(BALL_RADIUS, newest.ball.y + newest.ball.vy * extraSec + 0.5 * GRAVITY * extraSec * extraSec),
        newest.ball.z + newest.ball.vz * extraSec * damp
      );
      ballQuatOut.set(newest.ball.qx, newest.ball.qy, newest.ball.qz, newest.ball.qw);
      for (let i = 0; i < newest.players.length; i++) {
        const p = newest.players[i]!;
        onPlayer(p, p.x + p.vx * extraSec * damp, p.y, p.z + p.vz * extraSec * damp, p.yaw);
      }
      return newest;
    }

    let idxA = 0;
    let idxB = 1;
    for (let i = len - 2; i >= 0; i--) {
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
    if (st.diveCooldown > 0) st.diveCooldown = Math.max(0, st.diveCooldown - dt);

    if (st.recoveryTimer > 0) {
      st.recoveryTimer = Math.max(0, st.recoveryTimer - dt);
      const decel = accelerate2D(st.vx, st.vz, 0, 0, dt, false);
      st.vx = decel.vx;
      st.vz = decel.vz;
      st.x += st.vx * dt;
      st.z += st.vz * dt;
      const clamped = clampPlayerToBounds(st.x, st.z, st.vx, st.vz, st.role, st.team);
      st.x = clamped.x;
      st.z = clamped.z;
      st.vx = clamped.vx;
      st.vz = clamped.vz;
      return;
    }

    if (st.diveTimer > 0) {
      st.diveTimer = Math.max(0, st.diveTimer - dt);
      if (st.diveDirX !== 0 || st.diveDirZ !== 0) {
        st.vx = st.diveDirX * GK_DIVE_SPEED;
        st.vz = st.diveDirZ * GK_DIVE_SPEED;
      }
      st.x += st.vx * dt;
      st.z += st.vz * dt;
      st.vy += GRAVITY * dt;
      st.y = Math.max(0, st.y + st.vy * dt);
      if (st.y === 0) st.vy = 0;
      const clamped = clampPlayerToBounds(st.x, st.z, st.vx, st.vz, st.role, st.team);
      st.x = clamped.x;
      st.z = clamped.z;
      st.vx = clamped.vx;
      st.vz = clamped.vz;
      if (st.diveTimer === 0) {
        st.vx = 0;
        st.vz = 0;
        st.recoveryTimer = GK_GETUP_DURATION;
      }
      return;
    }

    if (
      st.role === 'keeper' &&
      !st.hasBall &&
      inp.dive !== 0 &&
      st.diveCooldown <= 0 &&
      isInsideKeeperBox(st.x, st.z, st.team)
    ) {
      st.diveTimer = GK_DIVE_DURATION;
      st.diveCooldown = GK_DIVE_COOLDOWN;
      const yaw = st.yaw;
      if (inp.dive === 1) {
        st.diveDirX = Math.sin(yaw);
        st.diveDirZ = -Math.cos(yaw);
        st.vy = GK_DIVE_UP_VY * 0.55;
      } else if (inp.dive === 3) {
        st.diveDirX = -Math.sin(yaw);
        st.diveDirZ = Math.cos(yaw);
        st.vy = GK_DIVE_UP_VY * 0.55;
      } else {
        st.diveDirX = Math.cos(yaw) * 0.85;
        st.diveDirZ = Math.sin(yaw) * 0.85;
        st.vy = GK_DIVE_UP_VY * 0.85;
      }
      return;
    }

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
    } else if (st.hasBall || st.role === 'keeper') {
      const turnRate = st.sprinting ? TURN_RATE_SPRINT : TURN_RATE_WALK;
      const diff = angleDiff(st.yaw, inp.aimYaw);
      const maxTurn = turnRate * dt;
      st.yaw += Math.abs(diff) <= maxTurn ? diff : Math.sign(diff) * maxTurn;
    }
  }
}
