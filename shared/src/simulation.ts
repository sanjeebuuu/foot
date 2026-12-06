import type RAPIER_NS from '@dimforge/rapier3d-compat';
import {
  BALL_RADIUS,
  DRIBBLE_DROP_SHARP_TURN_RAD,
  DRIBBLE_OFFSET_DIST,
  DRIBBLE_PICKUP_DIST,
  DRIBBLE_PICKUP_MAX_BALL_HEIGHT,
  DRIBBLE_PICKUP_MAX_BALL_SPEED,
  DRIBBLE_REGRAB_COOLDOWN,
  FINESSE_CURVE_STRENGTH,
  GK_CATCH_RADIUS,
  GK_DIVE_COOLDOWN,
  GK_DIVE_DURATION,
  GK_DIVE_SPEED,
  GK_DIVE_UP_VY,
  GK_GETUP_DURATION,
  GK_HOLD_MAX_TIME,
  GK_PUNT_LIFT,
  GK_PUNT_POWER,
  GK_THROW_POWER,
  GOAL_CELEBRATION_SECONDS,
  KICKOFF_FREEZE_SECONDS,
  MATCH_DURATION_SECONDS,
  MAX_STAMINA,
  PASS_ASSIST_CONE_RAD,
  PASS_ASSIST_MAX_DIST,
  PASS_CHARGE_TIME,
  PASS_MAX_POWER,
  PASS_MIN_POWER,
  PITCH_HALF_LENGTH,
  PITCH_HALF_WIDTH,
  PLAYER_RADIUS,
  PRESS_MAX_DIST,
  PRESS_SPEED,
  SHOOT_CHARGE_TIME,
  SHOOT_DEFAULT_LIFT,
  SHOOT_LOFTED_LIFT,
  SHOOT_MAX_POWER,
  SHOOT_MIN_POWER,
  SKILL_COOLDOWN,
  SKILL_DASH_DURATION,
  SKILL_DASH_SPEED,
  SPRINT_SPEED,
  STAMINA_DRAIN_PRESS,
  STAMINA_DRAIN_SPRINT,
  STAMINA_MIN_SPRINT,
  STAMINA_REGEN_RATE,
  TACKLE_COOLDOWN,
  TACKLE_LUNGE_DURATION,
  TACKLE_LUNGE_SPEED,
  TACKLE_REACH,
  TACKLE_RECOVERY_BEHIND,
  TACKLE_RECOVERY_HIT,
  TACKLE_RECOVERY_MISS,
  TACKLE_STUN_VICTIM,
  TURN_RATE_SPRINT,
  TURN_RATE_WALK,
  VOLLEY_POWER,
  VOLLEY_REACH,
  WALK_SPEED,
} from './constants.js';
import {
  accelerate2D,
  angleDiff,
  checkGoalScored,
  clampPlayerToBounds,
  createPitchWorld,
  isInsideKeeperBox,
  RapierModule,
} from './physics.js';
import type {
  BallSnapshot,
  DiveDirection,
  MatchPhase,
  MatchSnapshot,
  PlayerInput,
  PlayerSnapshot,
  PlayerStats,
  PowerupOrb,
  PowerupType,
  Role,
  Team,
} from './types.js';

export interface SimPlayer {
  id: string;
  name: string;
  team: Team;
  role: Role;
  isBot: boolean;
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
  regrabCooldown: number;
  chargeType: 'none' | 'pass' | 'shoot';
  chargeTime: number;
  chargeLofted: boolean;
  chargeCurve: number;
  prevPassHold: boolean;
  prevShootHold: boolean;
  tackleTimer: number;
  tackleDirX: number;
  tackleDirZ: number;
  tackleHit: boolean;
  tackleCooldown: number;
  skillTimer: number;
  skillDirX: number;
  skillDirZ: number;
  skillCooldown: number;
  recoveryTimer: number;
  diveTimer: number;
  diveDir: DiveDirection;
  diveDirX: number;
  diveDirZ: number;
  diveCooldown: number;
  gkHoldTimer: number;
  activeBuff: PowerupType | null;
  buffTimer: number;
  stats: PlayerStats;
  lastSeq: number;
  latestInput: PlayerInput;
}

export interface SimEvent {
  type: 'kick' | 'pass' | 'tackle' | 'dive' | 'catch' | 'goal' | 'whistle' | 'match_end' | 'powerup' | 'volley' | 'skill';
  team?: Team;
  playerId?: string;
  playerName?: string;
  scorerName?: string | null;
  power?: number;
  x?: number;
  z?: number;
  powerupType?: PowerupType;
}

export interface PlayerSpawnConfig {
  id: string;
  name: string;
  team: Team;
  role: Role;
  isBot: boolean;
}

const DEFAULT_INPUT: PlayerInput = {
  seq: 0,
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
};

export function getSpawnTransform(
  team: Team,
  role: Role,
  outfieldIndex: number,
  outfieldCount: number
): { x: number; z: number; yaw: number } {
  const xSign = team === 'blue' ? -1 : 1;
  const yaw = team === 'blue' ? 0 : Math.PI;

  if (role === 'keeper') {
    return { x: xSign * (PITCH_HALF_LENGTH - 2.2), z: 0, yaw };
  }

  // Spread outfield players cleanly across formation slots
  if (outfieldCount <= 1) {
    return { x: xSign * 5.0, z: 0, yaw };
  }
  if (outfieldCount === 2) {
    const zOffsets = [-4.2, 4.2];
    const xOffsets = [4.5, 8.5];
    return {
      x: xSign * (xOffsets[outfieldIndex % 2] ?? 5),
      z: zOffsets[outfieldIndex % 2] ?? 0,
      yaw,
    };
  }
  // 3 outfield (4v4): striker + two wingers/defenders
  const positions = [
    { x: 4.0, z: 0 },
    { x: 8.0, z: -5.5 },
    { x: 8.0, z: 5.5 },
  ];
  const slot = positions[outfieldIndex % positions.length] ?? { x: 6, z: 0 };
  return { x: xSign * slot.x, z: slot.z, yaw };
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export class MatchSimulation {
  public world: RAPIER_NS.World;
  public ballBody: RAPIER_NS.RigidBody;
  public players = new Map<string, SimPlayer>();

  public tick = 0;
  public phase: MatchPhase = 'kickoff';
  public phaseTimer = KICKOFF_FREEZE_SECONDS;
  public matchTimeRemaining = MATCH_DURATION_SECONDS;
  public scoreBlue = 0;
  public scoreRed = 0;
  public firstToGoals = 0; // 0 = disabled
  public isGoldenGoal = false;
  public lastScorerTeam: Team | null = null;
  public lastScorerName: string | null = null;
  public winner: Team | null = null;

  public ballOwnerId: string | null = null;
  public ballCurve = 0;
  public lastTouchPlayerId: string | null = null;
  public lastTouchTeam: Team | null = null;
  public prevTouchPlayerId: string | null = null;
  public prevTouchTeam: Team | null = null;

  public powerups: PowerupOrb[] = [];
  private powerupSpawnTimer = 6.0;
  private nextPowerupId = 1;

  private events: SimEvent[] = [];
  private playerListScratch: SimPlayer[] = [];

  constructor(RAPIER: RapierModule, initialPlayers: PlayerSpawnConfig[], firstToGoals = 0) {
    const physics = createPitchWorld(RAPIER);
    this.world = physics.world;
    this.ballBody = physics.ballBody;
    this.firstToGoals = firstToGoals;

    this.setRoster(initialPlayers);
    this.resetKickoff(true);
  }

  public setRoster(roster: PlayerSpawnConfig[]): void {
    this.players.clear();
    const blueOut = roster.filter((p) => p.team === 'blue' && p.role === 'outfield').length;
    const redOut = roster.filter((p) => p.team === 'red' && p.role === 'outfield').length;
    let bIdx = 0;
    let rIdx = 0;

    for (const cfg of roster) {
      let idx = 0;
      let total = 1;
      if (cfg.role === 'outfield') {
        if (cfg.team === 'blue') {
          idx = bIdx++;
          total = blueOut;
        } else {
          idx = rIdx++;
          total = redOut;
        }
      }
      const spawn = getSpawnTransform(cfg.team, cfg.role, idx, total);
      this.players.set(cfg.id, {
        id: cfg.id,
        name: cfg.name,
        team: cfg.team,
        role: cfg.role,
        isBot: cfg.isBot,
        x: spawn.x,
        y: 0,
        z: spawn.z,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: spawn.yaw,
        stamina: MAX_STAMINA,
        sprinting: false,
        hasBall: false,
        regrabCooldown: 0,
        chargeType: 'none',
        chargeTime: 0,
        chargeLofted: false,
        chargeCurve: 0,
        prevPassHold: false,
        prevShootHold: false,
        tackleTimer: 0,
        tackleDirX: 1,
        tackleDirZ: 0,
        tackleHit: false,
        tackleCooldown: 0,
        skillTimer: 0,
        skillDirX: 1,
        skillDirZ: 0,
        skillCooldown: 0,
        recoveryTimer: 0,
        diveTimer: 0,
        diveDir: 0,
        diveDirX: 0,
        diveDirZ: 0,
        diveCooldown: 0,
        gkHoldTimer: 0,
        activeBuff: null,
        buffTimer: 0,
        stats: { goals: 0, assists: 0, saves: 0, tackles: 0 },
        lastSeq: 0,
        latestInput: { ...DEFAULT_INPUT, aimYaw: spawn.yaw },
      });
    }
  }

  public resetMatch(roster?: PlayerSpawnConfig[]): void {
    if (roster) {
      this.setRoster(roster);
    }
    this.scoreBlue = 0;
    this.scoreRed = 0;
    this.matchTimeRemaining = MATCH_DURATION_SECONDS;
    this.isGoldenGoal = false;
    this.lastScorerTeam = null;
    this.lastScorerName = null;
    this.winner = null;
    this.lastTouchPlayerId = null;
    this.lastTouchTeam = null;
    this.prevTouchPlayerId = null;
    this.prevTouchTeam = null;
    for (const p of this.players.values()) {
      p.stats = { goals: 0, assists: 0, saves: 0, tackles: 0 };
    }
    this.resetKickoff(true);
    this.events.push({ type: 'whistle' });
  }

  public resetKickoff(freeze: boolean): void {
    this.ballOwnerId = null;
    this.ballCurve = 0;
    this.ballBody.setTranslation({ x: 0, y: BALL_RADIUS + 0.12, z: 0 }, true);
    this.ballBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.ballBody.setAngvel({ x: 0, y: 0, z: 0 }, true);

    const all = Array.from(this.players.values());
    const blueOut = all.filter((p) => p.team === 'blue' && p.role === 'outfield').length;
    const redOut = all.filter((p) => p.team === 'red' && p.role === 'outfield').length;
    let bIdx = 0;
    let rIdx = 0;

    for (const p of all) {
      let idx = 0;
      let total = 1;
      if (p.role === 'outfield') {
        if (p.team === 'blue') {
          idx = bIdx++;
          total = blueOut;
        } else {
          idx = rIdx++;
          total = redOut;
        }
      }
      const spawn = getSpawnTransform(p.team, p.role, idx, total);
      p.x = spawn.x;
      p.y = 0;
      p.z = spawn.z;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.yaw = spawn.yaw;
      p.stamina = MAX_STAMINA;
      p.hasBall = false;
      p.regrabCooldown = 0;
      p.chargeType = 'none';
      p.chargeTime = 0;
      p.tackleTimer = 0;
      p.tackleCooldown = 0;
      p.skillTimer = 0;
      p.skillCooldown = 0;
      p.recoveryTimer = 0;
      p.diveTimer = 0;
      p.diveCooldown = 0;
      p.gkHoldTimer = 0;
      p.activeBuff = null;
      p.buffTimer = 0;
    }

    if (freeze) {
      this.phase = 'kickoff';
      this.phaseTimer = KICKOFF_FREEZE_SECONDS;
    } else {
      this.phase = this.isGoldenGoal ? 'golden_goal' : 'playing';
      this.phaseTimer = 0;
    }
  }

  public applyInput(playerId: string, input: PlayerInput): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.latestInput = input;
    p.lastSeq = input.seq;
  }

  public drainEvents(): SimEvent[] {
    if (this.events.length === 0) return [];
    const copy = this.events;
    this.events = [];
    return copy;
  }

  public step(dt: number): void {
    this.tick += 1;

    // Phase timers
    if (this.phase === 'kickoff') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = this.isGoldenGoal ? 'golden_goal' : 'playing';
        this.phaseTimer = 0;
        this.events.push({ type: 'whistle' });
      }
    } else if (this.phase === 'goal') {
      this.phaseTimer -= dt;
      // Still step ball physics for net settle during celebration
      this.world.timestep = dt;
      this.world.step();
      if (this.phaseTimer <= 0) {
        if (this.winner !== null) {
          this.phase = 'finished';
          this.events.push({ type: 'match_end', team: this.winner });
        } else {
          this.resetKickoff(true);
        }
      }
      return;
    } else if (this.phase === 'finished') {
      this.world.timestep = dt;
      this.world.step();
      return;
    } else if (this.phase === 'playing') {
      this.matchTimeRemaining = Math.max(0, this.matchTimeRemaining - dt);
      if (this.matchTimeRemaining <= 0) {
        if (this.scoreBlue !== this.scoreRed) {
          this.winner = this.scoreBlue > this.scoreRed ? 'blue' : 'red';
          this.phase = 'finished';
          this.events.push({ type: 'whistle' });
          this.events.push({ type: 'match_end', team: this.winner });
          return;
        } else {
          this.isGoldenGoal = true;
          this.phase = 'golden_goal';
          this.events.push({ type: 'whistle' });
        }
      }
    }

    const canMovePlayers = this.phase === 'playing' || this.phase === 'golden_goal';

    for (const p of this.players.values()) {
      this.stepPlayer(p, dt, canMovePlayers);
    }

    // Player-to-player soft separation
    this.resolvePlayerCollisions();

    // Dribble / loose ball interactions & powerups
    if (canMovePlayers) {
      this.stepBallInteraction(dt);
      this.stepBallCurve(dt);
      this.stepPowerups(dt);
    }

    // Step Rapier physics
    this.world.timestep = dt;
    this.world.step();

    // Check goals
    if (canMovePlayers) {
      const bp = this.ballBody.translation();
      const scoredBy = checkGoalScored(bp.x, bp.y, bp.z);
      if (scoredBy !== null) {
        this.handleGoal(scoredBy);
      }
    }
  }

  private stepPlayer(p: SimPlayer, dt: number, canAct: boolean): void {
    const inp = p.latestInput;

    // Tick cooldowns & active buffs
    if (p.regrabCooldown > 0) p.regrabCooldown = Math.max(0, p.regrabCooldown - dt);
    if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
    if (p.skillCooldown > 0) p.skillCooldown = Math.max(0, p.skillCooldown - dt);
    if (p.diveCooldown > 0) p.diveCooldown = Math.max(0, p.diveCooldown - dt);
    if (p.buffTimer > 0) {
      p.buffTimer = Math.max(0, p.buffTimer - dt);
      if (p.buffTimer === 0) p.activeBuff = null;
    }

    if (!canAct) {
      p.vx = 0;
      p.vz = 0;
      return;
    }

    // Recovery / stunned state
    if (p.recoveryTimer > 0) {
      p.recoveryTimer = Math.max(0, p.recoveryTimer - dt);
      const decel = accelerate2D(p.vx, p.vz, 0, 0, dt, false);
      p.vx = decel.vx;
      p.vz = decel.vz;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      if (p.y > 0) {
        p.vy -= 19.6 * dt;
        p.y = Math.max(0, p.y + p.vy * dt);
        if (p.y === 0) p.vy = 0;
      }
      const clamped = clampPlayerToBounds(p.x, p.z, p.vx, p.vz, p.role, p.team);
      p.x = clamped.x;
      p.z = clamped.z;
      p.vx = clamped.vx;
      p.vz = clamped.vz;
      p.stamina = Math.min(MAX_STAMINA, p.stamina + STAMINA_REGEN_RATE * 0.5 * dt);
      return;
    }

    // Keeper dive active
    if (p.diveTimer > 0) {
      p.diveTimer = Math.max(0, p.diveTimer - dt);
      p.vx = p.diveDirX * GK_DIVE_SPEED;
      p.vz = p.diveDirZ * GK_DIVE_SPEED;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.vy -= 19.6 * dt;
      p.y = Math.max(0, p.y + p.vy * dt);
      if (p.y === 0) p.vy = 0;

      const clamped = clampPlayerToBounds(p.x, p.z, p.vx, p.vz, p.role, p.team);
      p.x = clamped.x;
      p.z = clamped.z;
      p.vx = clamped.vx;
      p.vz = clamped.vz;

      if (p.diveTimer === 0) {
        p.vx = 0;
        p.vz = 0;
        p.recoveryTimer = GK_GETUP_DURATION;
        p.diveDir = 0;
      }
      return;
    }

    // Tackle lunge active
    if (p.tackleTimer > 0) {
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      p.vx = p.tackleDirX * TACKLE_LUNGE_SPEED;
      p.vz = p.tackleDirZ * TACKLE_LUNGE_SPEED;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      const clamped = clampPlayerToBounds(p.x, p.z, p.vx, p.vz, p.role, p.team);
      p.x = clamped.x;
      p.z = clamped.z;
      p.vx = clamped.vx;
      p.vz = clamped.vz;

      this.checkTackleHit(p);

      if (p.tackleTimer === 0 && !p.tackleHit) {
        p.recoveryTimer = TACKLE_RECOVERY_MISS;
      }
      return;
    }

    // Skill dash active
    if (p.skillTimer > 0) {
      p.skillTimer = Math.max(0, p.skillTimer - dt);
      p.vx = p.skillDirX * SKILL_DASH_SPEED;
      p.vz = p.skillDirZ * SKILL_DASH_SPEED;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      const clamped = clampPlayerToBounds(p.x, p.z, p.vx, p.vz, p.role, p.team);
      p.x = clamped.x;
      p.z = clamped.z;
      p.vx = clamped.vx;
      p.vz = clamped.vz;
      return;
    }

    // Keeper holding ball with hands: only allowed inside their box
    if (p.role === 'keeper' && p.hasBall && p.gkHoldTimer > 0) {
      if (!isInsideKeeperBox(p.x, p.z, p.team)) {
        // Walked out of box -> transition to foot dribble
        p.gkHoldTimer = 0;
      } else {
        p.gkHoldTimer -= dt;
        if (p.gkHoldTimer <= 0) {
          this.executeKeeperKick(p, 'punt');
        }
      }
    }

    // Trigger keeper dive (only inside own box), relative to where keeper is facing (p.yaw)
    if (
      p.role === 'keeper' &&
      !p.hasBall &&
      inp.dive !== 0 &&
      p.diveCooldown <= 0 &&
      isInsideKeeperBox(p.x, p.z, p.team)
    ) {
      this.startKeeperDive(p, inp.dive, p.yaw);
      return;
    }

    // Trigger tackle (when without the ball, including sweeper keepers)
    if (!p.hasBall && inp.tackle && p.tackleCooldown <= 0) {
      this.startTackle(p, inp);
      return;
    }

    // Trigger skill move / dash-flick (V)
    if (inp.skillMove && p.skillCooldown <= 0 && (p.role === 'outfield' || !isInsideKeeperBox(p.x, p.z, p.team))) {
      this.startSkillMove(p, inp);
      return;
    }

    // Movement & Sprint / Press
    let moveX = inp.moveX;
    let moveZ = inp.moveZ;
    const moveMag = Math.hypot(moveX, moveZ);
    if (moveMag > 1) {
      moveX /= moveMag;
      moveZ /= moveMag;
    }

    let pressing = false;
    if (!p.hasBall && inp.press && p.stamina > STAMINA_MIN_SPRINT && p.role === 'outfield') {
      const target = this.findPressTarget(p);
      if (target) {
        const dx = target.x - p.x;
        const dz = target.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.2) {
          moveX = dx / d;
          moveZ = dz / d;
          pressing = true;
        }
      }
    }

    const wantsSprint = !pressing && inp.sprint && moveMag > 0.1;
    const hasSpeedBuff = p.activeBuff === 'speed';
    if (hasSpeedBuff) {
      p.sprinting = wantsSprint;
      p.stamina = MAX_STAMINA;
    } else if (wantsSprint && (p.sprinting ? p.stamina > 0.5 : p.stamina >= STAMINA_MIN_SPRINT)) {
      p.sprinting = true;
      p.stamina = Math.max(0, p.stamina - STAMINA_DRAIN_SPRINT * dt);
    } else if (pressing) {
      p.sprinting = false;
      p.stamina = Math.max(0, p.stamina - STAMINA_DRAIN_PRESS * dt);
    } else {
      p.sprinting = false;
      p.stamina = Math.min(MAX_STAMINA, p.stamina + STAMINA_REGEN_RATE * dt);
    }

    const baseSpeed = pressing ? PRESS_SPEED : p.sprinting ? SPRINT_SPEED : WALK_SPEED;
    const speed = hasSpeedBuff ? baseSpeed * 1.38 : baseSpeed;
    const hasInput = pressing || moveMag > 0.05;
    const targetVx = hasInput ? moveX * speed : 0;
    const targetVz = hasInput ? moveZ * speed : 0;

    const vel = accelerate2D(p.vx, p.vz, targetVx, targetVz, dt, hasInput);
    p.vx = vel.vx;
    p.vz = vel.vz;
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    if (p.y > 0 || p.vy !== 0) {
      p.vy -= 19.6 * dt;
      p.y = Math.max(0, p.y + p.vy * dt);
      if (p.y === 0) p.vy = 0;
    }

    const clamped = clampPlayerToBounds(p.x, p.z, p.vx, p.vz, p.role, p.team);
    p.x = clamped.x;
    p.z = clamped.z;
    p.vx = clamped.vx;
    p.vz = clamped.vz;

    // Turning & sharp turn dribble-loss check
    const bp = this.ballBody.translation();
    const desiredYaw =
      p.isBot && p.role === 'keeper' && !p.hasBall && isInsideKeeperBox(p.x, p.z, p.team)
        ? Math.atan2(bp.z - p.z, bp.x - p.x)
        : hasInput
          ? Math.atan2(p.vz, p.vx)
          : p.hasBall || (p.role === 'keeper' && !p.isBot)
            ? inp.aimYaw
            : p.yaw;
    const turnRate = p.sprinting ? TURN_RATE_SPRINT : TURN_RATE_WALK;
    const diff = angleDiff(p.yaw, desiredYaw);
    const maxTurn = turnRate * dt;
    const appliedTurn = Math.abs(diff) <= maxTurn ? diff : Math.sign(diff) * maxTurn;
    p.yaw += appliedTurn;

    if (p.hasBall && p.sprinting && Math.abs(diff) > DRIBBLE_DROP_SHARP_TURN_RAD && Math.hypot(p.vx, p.vz) > WALK_SPEED * 1.1) {
      // Sharp turn while sprinting loses tight dribble control slightly forward
      this.releaseDribble(p, p.vx * 1.15, p.vz * 1.15, 0.35);
    }

    // Charge pass / shoot handling
    this.handleChargeActions(p, dt, inp);
  }

  private handleChargeActions(p: SimPlayer, dt: number, inp: PlayerInput): void {
    // Keeper holding ball with hands (inside box): pass = short throw, shoot = long punt
    if (p.role === 'keeper' && p.hasBall && p.gkHoldTimer > 0 && isInsideKeeperBox(p.x, p.z, p.team)) {
      if (inp.passHold && !p.prevPassHold) {
        this.executeKeeperKick(p, 'throw');
      } else if (inp.shootHold && !p.prevShootHold) {
        this.executeKeeperKick(p, 'punt');
      }
      p.prevPassHold = inp.passHold;
      p.prevShootHold = inp.shootHold;
      return;
    }

    // Must have the ball with us to charge pass/shoot — OR strike a one-touch volley/pass on a nearby loose ball!
    if (!p.hasBall) {
      p.chargeType = 'none';
      p.chargeTime = 0;

      if (this.ballOwnerId === null && p.recoveryTimer <= 0 && p.tackleTimer <= 0) {
        const bp = this.ballBody.translation();
        const bv = this.ballBody.linvel();
        const dist = Math.hypot(bp.x - p.x, bp.z - p.z);
        const speed = Math.hypot(bv.x, bv.y, bv.z);
        const isVolleyable = dist <= VOLLEY_REACH && bp.y <= 2.35 && (bp.y >= 0.55 || speed >= 3.5);
        if (isVolleyable) {
          if (inp.shootHold && !p.prevShootHold) {
            this.executeVolley(p, inp.aimYaw, inp.lofted);
          } else if (inp.passHold && !p.prevPassHold) {
            this.executePass(p, 0.5, inp.aimYaw, inp.lofted, inp.sprint);
          }
        }
      }

      p.prevPassHold = inp.passHold;
      p.prevShootHold = inp.shootHold;
      return;
    }

    // Fake-Shot Cut: pressing Pass (E) while charging a shot feints sharply and keeps the ball!
    if (p.chargeType === 'shoot' && inp.passHold && !p.prevPassHold && p.skillCooldown <= 0) {
      const moveMag = Math.hypot(inp.moveX, inp.moveZ);
      const cutYaw = moveMag > 0.1 ? Math.atan2(inp.moveZ, inp.moveX) : p.yaw + Math.PI * 0.42;
      p.chargeType = 'none';
      p.chargeTime = 0;
      p.chargeCurve = 0;
      p.yaw = cutYaw;
      p.skillDirX = Math.cos(cutYaw);
      p.skillDirZ = Math.sin(cutYaw);
      p.skillTimer = SKILL_DASH_DURATION * 0.85;
      p.skillCooldown = SKILL_COOLDOWN * 0.7;
      this.events.push({ type: 'skill', playerId: p.id, team: p.team, x: p.x, z: p.z });
      p.prevPassHold = inp.passHold;
      p.prevShootHold = inp.shootHold;
      return;
    }

    // Start charging shoot
    if (inp.shootHold) {
      if (p.chargeType !== 'shoot') {
        p.chargeType = 'shoot';
        p.chargeTime = 0;
        p.chargeCurve = 0;
      }
      p.chargeTime = Math.min(SHOOT_CHARGE_TIME, p.chargeTime + dt);
      p.chargeLofted = inp.lofted;
      p.chargeCurve = Math.max(-1, Math.min(1, inp.curve));
    } else if (p.chargeType === 'shoot') {
      // Released shoot!
      const ratio = Math.min(1, p.chargeTime / SHOOT_CHARGE_TIME);
      const curveVal = Math.abs(inp.curve) > Math.abs(p.chargeCurve) ? inp.curve : p.chargeCurve;
      this.executeShot(p, ratio, p.chargeLofted || inp.lofted, inp.aimYaw, curveVal);
      p.chargeType = 'none';
      p.chargeTime = 0;
      p.chargeCurve = 0;
    } else if (inp.passHold) {
      if (p.chargeType !== 'pass') {
        p.chargeType = 'pass';
        p.chargeTime = 0;
      }
      p.chargeTime = Math.min(PASS_CHARGE_TIME, p.chargeTime + dt);
      p.chargeLofted = inp.lofted;
    } else if (p.chargeType === 'pass') {
      // Released pass! (Shift + E triggers threaded Through-Ball)
      const ratio = Math.min(1, p.chargeTime / PASS_CHARGE_TIME);
      this.executePass(p, ratio, inp.aimYaw, p.chargeLofted || inp.lofted, inp.sprint);
      p.chargeType = 'none';
      p.chargeTime = 0;
    }

    p.prevPassHold = inp.passHold;
    p.prevShootHold = inp.shootHold;
  }

  private isWithinKickRange(p: SimPlayer): boolean {
    if (this.ballOwnerId !== null && this.ballOwnerId !== p.id) return false;
    const bp = this.ballBody.translation();
    const dist = Math.hypot(bp.x - p.x, bp.z - p.z);
    return dist <= DRIBBLE_PICKUP_DIST * 1.25 && bp.y <= DRIBBLE_PICKUP_MAX_BALL_HEIGHT + 0.4;
  }

  private executePass(p: SimPlayer, chargeRatio: number, aimYaw: number, lofted = false, throughBall = false): void {
    let dirX = Math.cos(aimYaw);
    let dirZ = Math.sin(aimYaw);

    // Light assist toward nearest teammate in aim cone
    let bestScore = Infinity;
    let assistDirX = dirX;
    let assistDirZ = dirZ;

    for (const mate of this.players.values()) {
      if (mate.id === p.id || mate.team !== p.team) continue;
      const dx = mate.x - p.x;
      const dz = mate.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.5 || dist > PASS_ASSIST_MAX_DIST) continue;
      const angle = Math.abs(angleDiff(aimYaw, Math.atan2(dz, dx)));
      if (angle <= PASS_ASSIST_CONE_RAD) {
        const score = angle * 10 + dist * 0.2;
        if (score < bestScore) {
          bestScore = score;
          // Lead based on teammate velocity (throughBall pushes deeper into space)
          const leadScale = throughBall ? 1.55 : 1.0;
          const leadTime = Math.min(throughBall ? 0.95 : 0.45, (dist / PASS_MAX_POWER) * leadScale);
          const atkDir = p.team === 'blue' ? 1 : -1;
          const lx = mate.x + mate.vx * leadTime + (throughBall ? atkDir * 2.4 : 0) - p.x;
          const lz = mate.z + mate.vz * leadTime - p.z;
          const lDist = Math.hypot(lx, lz);
          if (lDist > 0.1) {
            assistDirX = lx / lDist;
            assistDirZ = lz / lDist;
          }
        }
      }
    }

    // Blend 75% toward assisted teammate if found
    dirX = dirX * 0.25 + assistDirX * 0.75;
    dirZ = dirZ * 0.25 + assistDirZ * 0.75;
    const norm = Math.hypot(dirX, dirZ) || 1;
    dirX /= norm;
    dirZ /= norm;

    const basePower = PASS_MIN_POWER + (PASS_MAX_POWER - PASS_MIN_POWER) * chargeRatio;
    const power = basePower * (lofted ? 1.12 : throughBall ? 1.18 : 1.0);
    const vy = lofted ? 5.2 + 3.2 * chargeRatio : 0.7;
    this.launchBall(p, dirX * power, vy, dirZ * power, Math.atan2(dirZ, dirX));
    this.events.push({ type: 'pass', playerId: p.id, team: p.team, power, x: p.x, z: p.z });
  }

  private executeShot(
    p: SimPlayer,
    chargeRatio: number,
    lofted: boolean,
    aimYaw: number,
    curve = 0
  ): void {
    const dirX = Math.cos(aimYaw);
    const dirZ = Math.sin(aimYaw);
    const clampedCharge = Math.max(0, Math.min(1, chargeRatio));
    const curved = Math.pow(clampedCharge, 1.15);
    let power = SHOOT_MIN_POWER + (SHOOT_MAX_POWER - SHOOT_MIN_POWER) * curved;
    // Timed Green Finisher sweet-spot (84%-99% charge)
    const timedBonus = clampedCharge >= 0.84 && clampedCharge <= 0.99;
    if (timedBonus) {
      power *= 1.12;
    }
    if (p.activeBuff === 'power_shot') {
      power *= 1.45;
      p.activeBuff = null;
      p.buffTimer = 0;
    }
    const vy = (lofted ? SHOOT_LOFTED_LIFT : SHOOT_DEFAULT_LIFT) * (0.5 + 0.5 * curved);
    const clampedCurve = Math.max(-1, Math.min(1, curve)) * (timedBonus ? 1.2 : 1.0);

    this.launchBall(p, dirX * power, vy, dirZ * power, aimYaw, clampedCurve);
    this.events.push({ type: 'kick', playerId: p.id, team: p.team, power, x: p.x, z: p.z });
  }

  private executeVolley(p: SimPlayer, aimYaw: number, lofted: boolean): void {
    const dirX = Math.cos(aimYaw);
    const dirZ = Math.sin(aimYaw);
    const bp = this.ballBody.translation();
    const isAerialLeap = bp.y >= 1.15;
    let power = VOLLEY_POWER * (isAerialLeap ? 1.18 : 1.0);
    if (isAerialLeap) {
      p.y = Math.max(p.y, 0.08);
      p.vy = 5.4;
    }
    if (p.activeBuff === 'power_shot') {
      power *= 1.35;
      p.activeBuff = null;
      p.buffTimer = 0;
    }
    // Header / downward driven strike if ball is high, otherwise rising volley
    const vy = lofted ? SHOOT_LOFTED_LIFT * 0.85 : bp.y > 1.25 ? -1.8 : 2.8;
    this.launchBall(p, dirX * power, vy, dirZ * power, aimYaw);
    this.events.push({ type: 'volley', playerId: p.id, team: p.team, power, x: bp.x, z: bp.z });
  }

  private startSkillMove(p: SimPlayer, inp: PlayerInput): void {
    const moveMag = Math.hypot(inp.moveX, inp.moveZ);
    const yaw = moveMag > 0.1 ? Math.atan2(inp.moveZ, inp.moveX) : inp.aimYaw;
    p.yaw = yaw;
    p.skillDirX = Math.cos(yaw);
    p.skillDirZ = Math.sin(yaw);
    p.skillTimer = SKILL_DASH_DURATION;
    p.skillCooldown = SKILL_COOLDOWN;
    p.chargeType = 'none';
    p.chargeTime = 0;

    if (p.hasBall) {
      // Hop-flick the ball over defenders and dash after it
      p.hasBall = false;
      p.regrabCooldown = SKILL_DASH_DURATION + 0.04;
      if (this.ballOwnerId === p.id) {
        this.ballOwnerId = null;
      }
      this.recordTouch(p.id, p.team);
      this.ballBody.setLinvel(
        { x: p.skillDirX * 15.8, y: 5.6, z: p.skillDirZ * 15.8 },
        true
      );
    }
    this.events.push({ type: 'skill', playerId: p.id, team: p.team, x: p.x, z: p.z });
  }

  private executeKeeperKick(p: SimPlayer, kind: 'punt' | 'throw'): void {
    const aimYaw = p.latestInput.aimYaw;
    let dirX = Math.cos(aimYaw);
    let dirZ = Math.sin(aimYaw);

    if (kind === 'throw') {
      // Cone assist to open teammate
      let bestDist = Infinity;
      for (const mate of this.players.values()) {
        if (mate.id === p.id || mate.team !== p.team) continue;
        const dx = mate.x - p.x;
        const dz = mate.z - p.z;
        const dist = Math.hypot(dx, dz);
        const angle = Math.abs(angleDiff(aimYaw, Math.atan2(dz, dx)));
        if (angle < PASS_ASSIST_CONE_RAD * 1.4 && dist < bestDist) {
          bestDist = dist;
          dirX = dx / (dist || 1);
          dirZ = dz / (dist || 1);
        }
      }
      this.launchBall(p, dirX * GK_THROW_POWER, 2.5, dirZ * GK_THROW_POWER, Math.atan2(dirZ, dirX));
      this.events.push({ type: 'pass', playerId: p.id, team: p.team, power: GK_THROW_POWER });
    } else {
      this.launchBall(p, dirX * GK_PUNT_POWER, GK_PUNT_LIFT, dirZ * GK_PUNT_POWER, aimYaw);
      this.events.push({ type: 'kick', playerId: p.id, team: p.team, power: GK_PUNT_POWER });
    }
    p.gkHoldTimer = 0;
  }

  private launchBall(
    p: SimPlayer,
    vx: number,
    vy: number,
    vz: number,
    faceYaw: number,
    curve = 0
  ): void {
    p.hasBall = false;
    p.regrabCooldown = DRIBBLE_REGRAB_COOLDOWN;
    p.yaw = faceYaw;
    if (this.ballOwnerId === p.id) {
      this.ballOwnerId = null;
    }
    this.ballCurve = curve;
    this.recordTouch(p.id, p.team);

    const bp = this.ballBody.translation();
    // Ensure ball starts just outside player radius in kick direction
    const speedXZ = Math.hypot(vx, vz) || 1;
    const nx = vx / speedXZ;
    const nz = vz / speedXZ;
    const minDist = PLAYER_RADIUS + BALL_RADIUS + 0.08;
    const curDist = Math.hypot(bp.x - p.x, bp.z - p.z);
    if (curDist < minDist) {
      this.ballBody.setTranslation(
        { x: p.x + nx * minDist, y: Math.max(BALL_RADIUS + 0.05, bp.y), z: p.z + nz * minDist },
        true
      );
    }

    this.ballBody.setLinvel({ x: vx, y: vy, z: vz }, true);
    // Spin around Y reflects finesse curve + rolling spin
    this.ballBody.setAngvel({ x: -vz * 0.8, y: curve * 14, z: vx * 0.8 }, true);
  }

  private releaseDribble(p: SimPlayer, vx: number, vz: number, cooldown: number): void {
    p.hasBall = false;
    p.regrabCooldown = cooldown;
    if (this.ballOwnerId === p.id) {
      this.ballOwnerId = null;
    }
    this.ballBody.setLinvel({ x: vx, y: 0.4, z: vz }, true);
  }

  private startTackle(p: SimPlayer, inp: PlayerInput): void {
    const moveMag = Math.hypot(inp.moveX, inp.moveZ);
    const yaw = moveMag > 0.1 ? Math.atan2(inp.moveZ, inp.moveX) : inp.aimYaw;
    p.yaw = yaw;
    p.tackleDirX = Math.cos(yaw);
    p.tackleDirZ = Math.sin(yaw);
    p.tackleTimer = TACKLE_LUNGE_DURATION;
    p.tackleHit = false;
    p.tackleCooldown = TACKLE_COOLDOWN;
    p.chargeType = 'none';
    p.chargeTime = 0;
    this.events.push({ type: 'tackle', playerId: p.id, team: p.team, x: p.x, z: p.z });
  }

  private checkTackleHit(tackler: SimPlayer): void {
    if (tackler.tackleHit) return;

    const bp = this.ballBody.translation();
    const ballDist = Math.hypot(bp.x - tackler.x, bp.z - tackler.z);

    // Check opposing ball carrier or opponent near tackler
    for (const victim of this.players.values()) {
      if (victim.id === tackler.id || victim.team === tackler.team) continue;
      const dx = victim.x - tackler.x;
      const dz = victim.z - tackler.z;
      const dist = Math.hypot(dx, dz);

      if (dist <= TACKLE_REACH) {
        tackler.tackleHit = true;

        // Iron Shield deflects slide tackles!
        if (victim.activeBuff === 'shield') {
          tackler.tackleTimer = 0;
          tackler.recoveryTimer = TACKLE_RECOVERY_BEHIND;
          tackler.vx = -tackler.tackleDirX * 5.0;
          tackler.vz = -tackler.tackleDirZ * 5.0;
          this.events.push({ type: 'catch', playerId: victim.id, team: victim.team, x: victim.x, z: victim.z });
          return;
        }

        // Check if tackling from behind
        const victimFwdX = Math.cos(victim.yaw);
        const victimFwdZ = Math.sin(victim.yaw);
        const behindDot = tackler.tackleDirX * victimFwdX + tackler.tackleDirZ * victimFwdZ;
        const fromBehind = behindDot > 0.55;

        if (victim.hasBall) {
          victim.hasBall = false;
          victim.regrabCooldown = DRIBBLE_REGRAB_COOLDOWN * 2;
          victim.recoveryTimer = TACKLE_STUN_VICTIM;
          tackler.stats.tackles += 1;
          this.ballOwnerId = null;
          this.recordTouch(tackler.id, tackler.team);

          // Dislodge ball forward in tackler's direction
          this.ballBody.setLinvel(
            { x: tackler.tackleDirX * 11.0, y: 1.8, z: tackler.tackleDirZ * 11.0 },
            true
          );
          tackler.tackleTimer = 0;
          tackler.recoveryTimer = fromBehind ? TACKLE_RECOVERY_BEHIND : TACKLE_RECOVERY_HIT;
        } else {
          // Missed the ball and hit the player!
          victim.recoveryTimer = TACKLE_STUN_VICTIM * 0.7;
          tackler.tackleTimer = 0;
          tackler.recoveryTimer = fromBehind ? TACKLE_RECOVERY_BEHIND : TACKLE_RECOVERY_MISS;
        }
        return;
      }
    }

    // Tackling a loose ball directly
    if (this.ballOwnerId === null && ballDist <= TACKLE_REACH && bp.y <= 1.2) {
      tackler.tackleHit = true;
      this.recordTouch(tackler.id, tackler.team);
      this.ballBody.setLinvel(
        { x: tackler.tackleDirX * 13.5, y: 1.4, z: tackler.tackleDirZ * 13.5 },
        true
      );
      tackler.tackleTimer = 0;
      tackler.recoveryTimer = TACKLE_RECOVERY_HIT;
    }
  }

  private startKeeperDive(p: SimPlayer, dive: DiveDirection, facingYaw: number): void {
    p.diveDir = dive;
    p.diveTimer = GK_DIVE_DURATION;
    p.diveCooldown = GK_DIVE_COOLDOWN;
    p.chargeType = 'none';
    p.chargeTime = 0;

    // 1 = left, 2 = front/up, 3 = right relative to keeper's facingYaw
    if (dive === 1) {
      p.diveDirX = Math.sin(facingYaw);
      p.diveDirZ = -Math.cos(facingYaw);
      p.vy = GK_DIVE_UP_VY * 0.55;
    } else if (dive === 3) {
      p.diveDirX = -Math.sin(facingYaw);
      p.diveDirZ = Math.cos(facingYaw);
      p.vy = GK_DIVE_UP_VY * 0.55;
    } else {
      // Dive front / up based on where keeper is facing
      p.diveDirX = Math.cos(facingYaw) * 0.85;
      p.diveDirZ = Math.sin(facingYaw) * 0.85;
      p.vy = GK_DIVE_UP_VY * 0.85;
    }
    this.events.push({ type: 'dive', playerId: p.id, team: p.team });
  }

  private findPressTarget(p: SimPlayer): SimPlayer | null {
    if (this.ballOwnerId) {
      const owner = this.players.get(this.ballOwnerId);
      if (owner && owner.team !== p.team) {
        const d = Math.hypot(owner.x - p.x, owner.z - p.z);
        if (d <= PRESS_MAX_DIST) return owner;
      }
    }
    return null;
  }

  private resolvePlayerCollisions(): void {
    const list = this.playerListScratch;
    list.length = 0;
    for (const p of this.players.values()) list.push(p);
    const minDist = PLAYER_RADIUS * 2;
    const len = list.length;
    for (let i = 0; i < len; i++) {
      const a = list[i]!;
      for (let j = i + 1; j < len; j++) {
        const b = list[j]!;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist < minDist && dist > 0.0001) {
          const overlap = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.x -= nx * overlap;
          a.z -= nz * overlap;
          b.x += nx * overlap;
          b.z += nz * overlap;
        }
      }
    }
  }

  private stepBallInteraction(dt: number): void {
    const bp = this.ballBody.translation();
    const bv = this.ballBody.linvel();
    const ballSpeed = Math.hypot(bv.x, bv.y, bv.z);

    // If someone currently owns the ball
    if (this.ballOwnerId !== null) {
      const owner = this.players.get(this.ballOwnerId);
      if (!owner || !owner.hasBall) {
        this.ballOwnerId = null;
      } else if (owner.role === 'keeper' && owner.gkHoldTimer > 0 && isInsideKeeperBox(owner.x, owner.z, owner.team)) {
        // Keeper holds ball securely near chest/hands inside box
        const holdX = owner.x + Math.cos(owner.yaw) * 0.6;
        const holdZ = owner.z + Math.sin(owner.yaw) * 0.6;
        this.ballBody.setTranslation({ x: holdX, y: 1.15, z: holdZ }, true);
        this.ballBody.setLinvel({ x: owner.vx, y: 0, z: owner.vz }, true);
        this.ballBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
        return;
      } else {
        // Check if an opposing goalkeeper inside their box touches the ball being dribbled -> GK grabs it!
        for (const gk of this.players.values()) {
          if (
            gk.role !== 'keeper' ||
            gk.team === owner.team ||
            gk.regrabCooldown > 0 ||
            gk.recoveryTimer > 0 ||
            !isInsideKeeperBox(gk.x, gk.z, gk.team)
          ) {
            continue;
          }
          const gdx = bp.x - gk.x;
          const gdy = bp.y - (gk.y + 0.85);
          const gdz = bp.z - gk.z;
          const gkDist = Math.hypot(gdx, gdy, gdz);
          const grabReach = gk.diveTimer > 0 ? GK_CATCH_RADIUS * 1.25 : PLAYER_RADIUS + BALL_RADIUS + 0.65;
          if (gkDist <= grabReach) {
            owner.hasBall = false;
            owner.regrabCooldown = DRIBBLE_REGRAB_COOLDOWN * 2;
            gk.hasBall = true;
            gk.gkHoldTimer = GK_HOLD_MAX_TIME;
            gk.diveTimer = 0;
            gk.recoveryTimer = 0;
            gk.y = 0;
            gk.vy = 0;
            this.ballOwnerId = gk.id;
            if (this.lastTouchTeam && this.lastTouchTeam !== gk.team) {
              gk.stats.saves += 1;
            }
            this.recordTouch(gk.id, gk.team);
            this.events.push({ type: 'catch', playerId: gk.id, team: gk.team });
            return;
          }
        }

        // Outfield soft dribble in front of feet
        const targetX = owner.x + Math.cos(owner.yaw) * DRIBBLE_OFFSET_DIST;
        const targetZ = owner.z + Math.sin(owner.yaw) * DRIBBLE_OFFSET_DIST;
        const dx = targetX - bp.x;
        const dz = targetZ - bp.z;
        const distToSpot = Math.hypot(dx, dz);

        if (distToSpot > 2.2) {
          // Ball got knocked away
          owner.hasBall = false;
          this.ballOwnerId = null;
        } else {
          // Smooth spring velocity toward dribble pocket
          const followGain = Math.min(1, 22 * dt);
          const desiredVx = owner.vx + dx * 16;
          const desiredVz = owner.vz + dz * 16;
          const newVx = bv.x + (desiredVx - bv.x) * followGain;
          const newVz = bv.z + (desiredVz - bv.z) * followGain;
          this.ballBody.setLinvel({ x: newVx, y: Math.min(bv.y, 0), z: newVz }, true);
          // Clamp vertical height softly
          if (bp.y > BALL_RADIUS + 0.15) {
            this.ballBody.setTranslation({ x: bp.x, y: BALL_RADIUS + 0.05, z: bp.z }, true);
          }
          return;
        }
      }
    }

    // Loose ball: check keeper catch/deflect first (only inside their own box!)
    for (const p of this.players.values()) {
      if (
        p.role !== 'keeper' ||
        p.regrabCooldown > 0 ||
        p.recoveryTimer > 0 ||
        !isInsideKeeperBox(p.x, p.z, p.team)
      ) {
        continue;
      }
      const dx = bp.x - p.x;
      const dy = bp.y - (p.y + 0.9);
      const dz = bp.z - p.z;
      const dist3D = Math.hypot(dx, dy, dz);
      const catchReach = p.diveTimer > 0 ? GK_CATCH_RADIUS * 1.3 : GK_CATCH_RADIUS;

      if (dist3D <= catchReach) {
        // Keeper catches or deflects!
        if (this.lastTouchTeam && this.lastTouchTeam !== p.team) {
          p.stats.saves += 1;
        }
        this.recordTouch(p.id, p.team);
        if (p.diveTimer > 0 && ballSpeed > 18) {
          // Powerful shot while diving: parry away!
          const parryX = p.team === 'blue' ? 1 : -1;
          this.ballBody.setLinvel(
            { x: parryX * 9 + p.diveDirX * 4, y: 4.5, z: p.diveDirZ * 8 },
            true
          );
          p.regrabCooldown = DRIBBLE_REGRAB_COOLDOWN * 2;
        } else {
          // Clean catch & hold!
          p.hasBall = true;
          p.gkHoldTimer = GK_HOLD_MAX_TIME;
          p.diveTimer = 0;
          p.recoveryTimer = 0;
          p.y = 0;
          p.vy = 0;
          this.ballOwnerId = p.id;
        }
        this.events.push({ type: 'catch', playerId: p.id, team: p.team });
        return;
      }
    }

    // Loose ball: check outfield pickup into dribble
    if (bp.y <= DRIBBLE_PICKUP_MAX_BALL_HEIGHT && ballSpeed <= DRIBBLE_PICKUP_MAX_BALL_SPEED) {
      let closest: SimPlayer | null = null;
      let closestDist = DRIBBLE_PICKUP_DIST;

      for (const p of this.players.values()) {
        // Keepers outside their box can pick up loose balls into foot-dribble
        if (p.role === 'keeper' && isInsideKeeperBox(p.x, p.z, p.team)) continue;
        if (p.regrabCooldown > 0 || p.recoveryTimer > 0 || p.tackleTimer > 0) continue;
        const d = Math.hypot(bp.x - p.x, bp.z - p.z);
        if (d < closestDist) {
          closestDist = d;
          closest = p;
        }
      }

      if (closest) {
        closest.hasBall = true;
        this.ballOwnerId = closest.id;
        this.recordTouch(closest.id, closest.team);
        return;
      }
    }

    // Physical bounce off players when ball is moving fast or high
    for (const p of this.players.values()) {
      if (p.skillTimer > 0) continue;
      const dx = bp.x - p.x;
      const dz = bp.z - p.z;
      const distXZ = Math.hypot(dx, dz);
      const minDist = PLAYER_RADIUS + BALL_RADIUS;
      if (distXZ < minDist && distXZ > 0.001 && bp.y < 1.85) {
        const nx = dx / distXZ;
        const nz = dz / distXZ;
        this.ballBody.setTranslation(
          { x: p.x + nx * (minDist + 0.02), y: bp.y, z: p.z + nz * (minDist + 0.02) },
          true
        );
        const relVx = bv.x - p.vx;
        const relVz = bv.z - p.vz;
        const vn = relVx * nx + relVz * nz;
        if (vn < 0) {
          this.ballBody.setLinvel(
            {
              x: bv.x - 1.5 * vn * nx,
              y: Math.max(bv.y, 1.2),
              z: bv.z - 1.5 * vn * nz,
            },
            true
          );
          this.recordTouch(p.id, p.team);
        }
      }
    }
  }

  private recordTouch(playerId: string, team: Team): void {
    if (this.lastTouchPlayerId !== playerId) {
      this.prevTouchPlayerId = this.lastTouchPlayerId;
      this.prevTouchTeam = this.lastTouchTeam;
      this.lastTouchPlayerId = playerId;
      this.lastTouchTeam = team;
    }
  }

  private handleGoal(scoringTeam: Team): void {
    if (scoringTeam === 'blue') {
      this.scoreBlue += 1;
    } else {
      this.scoreRed += 1;
    }

    const scorer = this.lastTouchPlayerId ? this.players.get(this.lastTouchPlayerId) : null;
    this.lastScorerTeam = scoringTeam;
    this.lastScorerName = scorer && scorer.team === scoringTeam ? scorer.name : null;

    if (scorer && scorer.team === scoringTeam) {
      scorer.stats.goals += 1;
      if (this.prevTouchPlayerId && this.prevTouchPlayerId !== scorer.id && this.prevTouchTeam === scoringTeam) {
        const assister = this.players.get(this.prevTouchPlayerId);
        if (assister) assister.stats.assists += 1;
      }
    }

    this.ballOwnerId = null;
    for (const p of this.players.values()) {
      p.hasBall = false;
      p.chargeType = 'none';
      p.chargeTime = 0;
    }

    if (this.isGoldenGoal || (this.firstToGoals > 0 && (this.scoreBlue >= this.firstToGoals || this.scoreRed >= this.firstToGoals))) {
      this.winner = scoringTeam;
    }

    this.phase = 'goal';
    this.phaseTimer = GOAL_CELEBRATION_SECONDS;
    this.events.push({
      type: 'goal',
      team: scoringTeam,
      scorerName: this.lastScorerName,
    });
  }

  public getSnapshot(serverTime: number): MatchSnapshot {
    const bp = this.ballBody.translation();
    const bv = this.ballBody.linvel();
    const br = this.ballBody.rotation();

    const lastProcessedSeq: Record<string, number> = {};
    const players: PlayerSnapshot[] = [];

    for (const p of this.players.values()) {
      lastProcessedSeq[p.id] = p.lastSeq;
      let chargeRatio = 0;
      if (p.chargeType === 'pass') chargeRatio = p.chargeTime / PASS_CHARGE_TIME;
      if (p.chargeType === 'shoot') chargeRatio = p.chargeTime / SHOOT_CHARGE_TIME;

      players.push({
        id: p.id,
        name: p.name,
        team: p.team,
        role: p.role,
        isBot: p.isBot,
        x: r3(p.x),
        y: r3(p.y),
        z: r3(p.z),
        vx: r3(p.vx),
        vz: r3(p.vz),
        yaw: r3(p.yaw),
        stamina: r3(p.stamina),
        hasBall: p.hasBall,
        chargeType: p.chargeType,
        chargeRatio: r3(chargeRatio),
        curveRatio: r3(p.chargeCurve),
        tackleTimer: r3(p.tackleTimer),
        recoveryTimer: r3(p.recoveryTimer),
        tackleCooldown: r3(p.tackleCooldown),
        skillTimer: r3(p.skillTimer),
        skillCooldown: r3(p.skillCooldown),
        diveTimer: r3(p.diveTimer),
        diveDir: p.diveDir,
        diveCooldown: r3(p.diveCooldown),
        gkHoldTimer: r3(p.gkHoldTimer),
        activeBuff: p.activeBuff,
        stats: { ...p.stats },
      });
    }

    const ball: BallSnapshot = {
      x: r3(bp.x),
      y: r3(bp.y),
      z: r3(bp.z),
      vx: r3(bv.x),
      vy: r3(bv.y),
      vz: r3(bv.z),
      qx: r3(br.x),
      qy: r3(br.y),
      qz: r3(br.z),
      qw: r3(br.w),
      ownerId: this.ballOwnerId,
      lastTouchTeam: this.lastTouchTeam,
    };

    return {
      tick: this.tick,
      serverTime,
      lastProcessedSeq,
      phase: this.phase,
      phaseTimer: this.phaseTimer,
      matchTimeRemaining: this.matchTimeRemaining,
      scoreBlue: this.scoreBlue,
      scoreRed: this.scoreRed,
      lastScorerTeam: this.lastScorerTeam,
      lastScorerName: this.lastScorerName,
      winner: this.winner,
      players,
      ball,
      powerups: this.powerups,
    };
  }

  private stepBallCurve(dt: number): void {
    if (this.ballOwnerId !== null || Math.abs(this.ballCurve) < 0.02) {
      if (this.ballOwnerId !== null) this.ballCurve = 0;
      return;
    }
    const bv = this.ballBody.linvel();
    const speedXZ = Math.hypot(bv.x, bv.z);
    if (speedXZ < 4.5) {
      this.ballCurve = 0;
      return;
    }
    // Lateral Magnus-style bend perpendicular to horizontal travel direction
    const perpX = -bv.z / speedXZ;
    const perpZ = bv.x / speedXZ;
    const accel = this.ballCurve * FINESSE_CURVE_STRENGTH * dt;
    this.ballBody.setLinvel(
      { x: bv.x + perpX * accel, y: bv.y, z: bv.z + perpZ * accel },
      true
    );
    this.ballCurve *= Math.exp(-0.5 * dt);
  }

  private stepPowerups(dt: number): void {
    this.powerupSpawnTimer -= dt;
    if (this.powerupSpawnTimer <= 0 && this.powerups.length < 2) {
      this.powerupSpawnTimer = 10.0;
      const types: PowerupType[] = ['speed', 'power_shot', 'freeze_grief', 'magnet_grief', 'shield'];
      const type = types[Math.floor(Math.random() * types.length)]!;
      const x = (Math.random() * 2 - 1) * (PITCH_HALF_LENGTH - 7);
      const z = (Math.random() * 2 - 1) * (PITCH_HALF_WIDTH - 4);
      this.powerups.push({ id: `pu-${this.nextPowerupId++}`, type, x, z });
    }

    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const orb = this.powerups[i]!;
      for (const p of this.players.values()) {
        if (p.role === 'keeper') continue;
        if (Math.hypot(p.x - orb.x, p.z - orb.z) <= 1.45) {
          this.applyPowerup(p, orb.type);
          this.powerups.splice(i, 1);
          break;
        }
      }
    }
  }

  private applyPowerup(picker: SimPlayer, type: PowerupType): void {
    this.events.push({
      type: 'powerup',
      playerId: picker.id,
      playerName: picker.name,
      team: picker.team,
      powerupType: type,
    });
    if (type === 'speed') {
      picker.activeBuff = 'speed';
      picker.buffTimer = 6.0;
      picker.stamina = MAX_STAMINA;
    } else if (type === 'power_shot') {
      picker.activeBuff = 'power_shot';
      picker.buffTimer = 10.0;
    } else if (type === 'shield') {
      picker.activeBuff = 'shield';
      picker.buffTimer = 7.0;
    } else if (type === 'freeze_grief') {
      for (const opp of this.players.values()) {
        if (opp.team === picker.team) continue;
        if (Math.hypot(opp.x - picker.x, opp.z - picker.z) <= 12.0) {
          opp.recoveryTimer = Math.max(opp.recoveryTimer, 2.0);
          opp.vx = 0;
          opp.vz = 0;
        }
      }
    } else if (type === 'magnet_grief') {
      if (this.ballOwnerId && this.ballOwnerId !== picker.id) {
        const owner = this.players.get(this.ballOwnerId);
        if (owner && owner.team !== picker.team) {
          owner.hasBall = false;
          owner.regrabCooldown = 0.6;
          this.ballOwnerId = null;
        }
      }
      const bp = this.ballBody.translation();
      const dx = picker.x - bp.x;
      const dz = picker.z - bp.z;
      const d = Math.hypot(dx, dz) || 1;
      this.ballBody.setLinvel({ x: (dx / d) * 14, y: 1.5, z: (dz / d) * 14 }, true);
    }
  }
}
