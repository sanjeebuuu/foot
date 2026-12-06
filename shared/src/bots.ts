import { angleDiff, isInsideKeeperBox } from './physics.js';
import {
  GOAL_HALF_WIDTH,
  KEEPER_BOX_LENGTH,
  PASS_CHARGE_TIME,
  PITCH_HALF_LENGTH,
  SHOOT_CHARGE_TIME,
  SIM_HZ,
  VOLLEY_REACH,
} from './constants.js';
import type { MatchSimulation, SimPlayer } from './simulation.js';
import type { DiveDirection, PlayerInput } from './types.js';

interface BotMemory {
  seq: number;
  chargeHoldTicks: number;
  chargeKind: 'none' | 'pass' | 'shoot';
  aimYaw: number;
  curve: number;
  lofted: boolean;
  throughBall: boolean;
  passWaitCooldown: number;
}

const SHOOT_SWEET_TICKS = Math.round(SHOOT_CHARGE_TIME * 0.9 * SIM_HZ); // ~46 ticks (timed green finisher)
const PASS_HOLD_TICKS = Math.round(PASS_CHARGE_TIME * 0.65 * SIM_HZ); // ~25 ticks

/**
 * Finite-state-machine AI generating standard PlayerInput frames using all
 * player & keeper mechanics with pre-allocated scratch buffers (zero per-tick churn).
 */
export class BotController {
  private memories = new Map<string, BotMemory>();
  private playerScratch: SimPlayer[] = [];

  public clear(): void {
    this.memories.clear();
    this.playerScratch.length = 0;
  }

  public generateInputs(sim: MatchSimulation): void {
    const bp = sim.ballBody.translation();
    const bv = sim.ballBody.linvel();

    this.playerScratch.length = 0;
    let closestBlueId = '';
    let bestBlueDist = Infinity;
    let closestRedId = '';
    let bestRedDist = Infinity;

    for (const p of sim.players.values()) {
      this.playerScratch.push(p);
      if (p.role !== 'keeper') {
        const d = Math.hypot(bp.x - p.x, bp.z - p.z);
        if (p.team === 'blue') {
          if (d < bestBlueDist) {
            bestBlueDist = d;
            closestBlueId = p.id;
          }
        } else if (d < bestRedDist) {
          bestRedDist = d;
          closestRedId = p.id;
        }
      }
    }

    const players = this.playerScratch;
    const ballSpeed = Math.hypot(bv.x, bv.y, bv.z);

    for (let i = 0; i < players.length; i++) {
      const p = players[i]!;
      if (!p.isBot) continue;

      let mem = this.memories.get(p.id);
      if (!mem) {
        mem = {
          seq: 0,
          chargeHoldTicks: 0,
          chargeKind: 'none',
          aimYaw: p.yaw,
          curve: 0,
          lofted: false,
          throughBall: false,
          passWaitCooldown: 0,
        };
        this.memories.set(p.id, mem);
      }
      mem.seq += 1;
      if (mem.passWaitCooldown > 0) mem.passWaitCooldown -= 1;

      const isClosest = p.team === 'blue' ? p.id === closestBlueId : p.id === closestRedId;
      const input =
        p.role === 'keeper'
          ? this.computeKeeperInput(sim, p, mem, bp.x, bp.y, bp.z, bv.x, bv.z, players)
          : this.computeOutfieldInput(
              sim,
              p,
              mem,
              bp.x,
              bp.y,
              bp.z,
              ballSpeed,
              players,
              isClosest
            );

      sim.applyInput(p.id, input);
    }
  }

  private computeKeeperInput(
    sim: MatchSimulation,
    p: SimPlayer,
    mem: BotMemory,
    bx: number,
    by: number,
    bz: number,
    bvx: number,
    bvz: number,
    players: SimPlayer[]
  ): PlayerInput {
    const isBlue = p.team === 'blue';
    const goalX = isBlue ? -PITCH_HALF_LENGTH + 1.4 : PITCH_HALF_LENGTH - 1.4;
    const faceOutYaw = isBlue ? 0 : Math.PI;

    if (p.hasBall) {
      if (p.gkHoldTimer < 3.4) {
        let bestMate: SimPlayer | null = null;
        let bestScore = -Infinity;
        for (let i = 0; i < players.length; i++) {
          const mate = players[i]!;
          if (mate.id === p.id || mate.team !== p.team) continue;
          const d = Math.hypot(mate.x - p.x, mate.z - p.z);
          if (d < 22) {
            const score = (isBlue ? mate.x - p.x : p.x - mate.x) - d * 0.25;
            if (score > bestScore) {
              bestScore = score;
              bestMate = mate;
            }
          }
        }
        if (bestMate) {
          const aim = Math.atan2(bestMate.z - p.z, bestMate.x - p.x);
          return this.makeInput(mem.seq, 0, 0, aim, false, true, false, false, 0, false, false, false, 0);
        }
        const puntYaw = faceOutYaw + Math.sin(sim.tick * 0.2) * 0.35;
        return this.makeInput(mem.seq, 0, 0, puntYaw, false, false, true, false, 0, false, false, false, 0);
      }
      return this.makeInput(mem.seq, 0, 0, faceOutYaw, false, false, false, false, 0, false, false, false, 0);
    }

    // Directional dive relative to keeper's actual facing yaw
    const incomingToGoal = isBlue ? bvx < -10 && bx < -4 : bvx > 10 && bx > 4;
    let dive: DiveDirection = 0;
    if (incomingToGoal && p.diveCooldown <= 0 && Math.abs(bx - p.x) < 11) {
      const timeToLine = Math.abs((p.x - bx) / (bvx || 1));
      const predZ = bz + bvz * timeToLine;
      const dxPred = bx - p.x;
      const dzPred = predZ - p.z;
      // Keeper's local right vector in XZ (since yaw=0 -> +X, left is -Z, right is +Z)
      const rightX = -Math.sin(p.yaw);
      const rightZ = Math.cos(p.yaw);
      const lateral = dxPred * rightX + dzPred * rightZ;
      if (by > 1.35 && Math.abs(lateral) < 1.3) {
        dive = 2; // front / high leap
      } else if (lateral < -0.75) {
        dive = 1; // left relative to keeper facing
      } else if (lateral > 0.75) {
        dive = 3; // right relative to keeper facing
      }
    }

    const targetZ = Math.max(-GOAL_HALF_WIDTH + 0.6, Math.min(GOAL_HALF_WIDTH - 0.6, bz * 0.68));
    const ballInBox = isBlue
      ? bx < -PITCH_HALF_LENGTH + KEEPER_BOX_LENGTH && Math.abs(bz) < GOAL_HALF_WIDTH + 2
      : bx > PITCH_HALF_LENGTH - KEEPER_BOX_LENGTH && Math.abs(bz) < GOAL_HALF_WIDTH + 2;
    const targetX = ballInBox && sim.ballOwnerId === null ? bx : goalX;

    const dx = targetX - p.x;
    const dz = targetZ - p.z;
    const dist = Math.hypot(dx, dz);
    const scale = dist > 0.15 ? Math.min(1, dist / 1.5) : 0;
    const moveX = dist > 0.001 ? (dx / dist) * scale : 0;
    const moveZ = dist > 0.001 ? (dz / dist) * scale : 0;
    const owner = sim.ballOwnerId ? sim.players.get(sim.ballOwnerId) : null;
    const oppHasBall = owner !== null && owner !== undefined && owner.team !== p.team;
    const ballDist = Math.hypot(bx - p.x, bz - p.z);
    const tackle =
      !isInsideKeeperBox(p.x, p.z, p.team) &&
      oppHasBall &&
      ballDist < 1.55 &&
      p.tackleCooldown <= 0;

    return this.makeInput(
      mem.seq,
      moveX,
      moveZ,
      faceOutYaw,
      dist > 2.4 && p.stamina > 30,
      false,
      false,
      false,
      0,
      tackle,
      false,
      false,
      dive
    );
  }

  private computeOutfieldInput(
    sim: MatchSimulation,
    p: SimPlayer,
    mem: BotMemory,
    bx: number,
    by: number,
    bz: number,
    ballSpeed: number,
    players: SimPlayer[],
    isClosestToBall: boolean
  ): PlayerInput {
    const isBlue = p.team === 'blue';
    const oppGoalX = isBlue ? PITCH_HALF_LENGTH : -PITCH_HALF_LENGTH;
    const ownGoalX = isBlue ? -PITCH_HALF_LENGTH : PITCH_HALF_LENGTH;
    const attackDir = isBlue ? 1 : -1;

    if (p.hasBall) {
      const distToGoal = Math.hypot(oppGoalX - p.x, -p.z);
      const goalYaw = Math.atan2(-p.z, oppGoalX - p.x);

      // Find nearest defender & check if blocking front cone
      let nearestOppDist = Infinity;
      let nearestOppX = 0;
      let nearestOppZ = 0;
      let oppKeeper: SimPlayer | null = null;
      for (let i = 0; i < players.length; i++) {
        const opp = players[i]!;
        if (opp.team === p.team) continue;
        if (opp.role === 'keeper') oppKeeper = opp;
        const d = Math.hypot(opp.x - p.x, opp.z - p.z);
        if (d < nearestOppDist) {
          nearestOppDist = d;
          nearestOppX = opp.x;
          nearestOppZ = opp.z;
        }
      }

      // Active shoot charge -> Fake-Shot Cut if tightly closed down, otherwise Timed Finisher + Curve!
      if (mem.chargeKind === 'shoot') {
        if (nearestOppDist < 2.25 && p.skillCooldown <= 0 && mem.chargeHoldTicks > 6) {
          // Fake-Shot Cut away from defender
          const cutSide = (nearestOppZ - p.z) >= 0 ? -1 : 1;
          const cutYaw = goalYaw + cutSide * 0.95;
          mem.chargeKind = 'none';
          mem.chargeHoldTicks = 0;
          return this.makeInput(
            mem.seq,
            Math.cos(cutYaw),
            Math.sin(cutYaw),
            mem.aimYaw,
            false,
            true,
            true,
            false,
            0,
            false,
            false,
            false,
            0
          );
        }
        mem.chargeHoldTicks -= 1;
        if (mem.chargeHoldTicks > 0) {
          return this.makeInput(
            mem.seq,
            Math.cos(mem.aimYaw),
            Math.sin(mem.aimYaw),
            mem.aimYaw,
            false,
            false,
            true,
            mem.lofted,
            mem.curve,
            false,
            false,
            false,
            0
          );
        }
        mem.chargeKind = 'none';
        return this.makeInput(
          mem.seq,
          Math.cos(mem.aimYaw),
          Math.sin(mem.aimYaw),
          mem.aimYaw,
          false,
          false,
          false,
          mem.lofted,
          mem.curve,
          false,
          false,
          false,
          0
        );
      }

      // Active pass charge -> Through-Ball (Shift+E) or Lofted/Ground pass
      if (mem.chargeKind === 'pass') {
        mem.chargeHoldTicks -= 1;
        if (mem.chargeHoldTicks > 0) {
          return this.makeInput(
            mem.seq,
            Math.cos(mem.aimYaw),
            Math.sin(mem.aimYaw),
            mem.aimYaw,
            mem.throughBall,
            true,
            false,
            mem.lofted,
            0,
            false,
            false,
            false,
            0
          );
        }
        mem.chargeKind = 'none';
        mem.passWaitCooldown = 35;
        return this.makeInput(
          mem.seq,
          Math.cos(mem.aimYaw),
          Math.sin(mem.aimYaw),
          mem.aimYaw,
          mem.throughBall,
          false,
          false,
          mem.lofted,
          0,
          false,
          false,
          false,
          0
        );
      }

      // Shoot when within range (aim away from opposing keeper with finesse curl + lofted chip if keeper rushes)
      if (distToGoal < 18) {
        const keeperZ = oppKeeper ? oppKeeper.z : 0;
        const cornerZ = keeperZ > 0 ? -GOAL_HALF_WIDTH * 0.68 : GOAL_HALF_WIDTH * 0.68;
        const shotYaw = Math.atan2(cornerZ - p.z, oppGoalX - p.x);
        const curveSign = cornerZ < 0 ? -1 : 1;
        const keeperClose = oppKeeper ? Math.hypot(oppKeeper.x - p.x, oppKeeper.z - p.z) < 8.5 : false;

        mem.chargeKind = 'shoot';
        mem.chargeHoldTicks = nearestOppDist < 3.6 ? 20 : SHOOT_SWEET_TICKS;
        mem.aimYaw = shotYaw;
        mem.lofted = keeperClose || distToGoal > 15.5;
        mem.curve = curveSign * 0.72;
        return this.makeInput(
          mem.seq,
          Math.cos(shotYaw),
          Math.sin(shotYaw),
          shotYaw,
          false,
          false,
          true,
          mem.lofted,
          mem.curve,
          false,
          false,
          false,
          0
        );
      }

      // Skill hop-flick past defender directly ahead
      if (nearestOppDist < 2.8 && p.skillCooldown <= 0) {
        const oppYaw = Math.atan2(nearestOppZ - p.z, nearestOppX - p.x);
        if (Math.abs(angleDiff(goalYaw, oppYaw)) < 0.65) {
          const evadeYaw = goalYaw + ((nearestOppZ - p.z) > 0 ? -0.45 : 0.45);
          return this.makeInput(
            mem.seq,
            Math.cos(evadeYaw),
            Math.sin(evadeYaw),
            evadeYaw,
            false,
            false,
            false,
            false,
            0,
            false,
            false,
            true,
            0
          );
        }
      }

      // Under pressure -> pass or through-ball to best forward teammate
      if (nearestOppDist < 4.5 && mem.passWaitCooldown <= 0) {
        const mate = this.findBestPassMate(p, players, attackDir);
        if (mate) {
          const mateForward = (mate.x - p.x) * attackDir > 3.5;
          const mateRunning = Math.hypot(mate.vx, mate.vz) > 4.5;
          const passYaw = Math.atan2(mate.z - p.z, mate.x - p.x);
          const laneBlocked = this.isLaneBlocked(p, mate.x, mate.z, players);
          mem.chargeKind = 'pass';
          mem.chargeHoldTicks = PASS_HOLD_TICKS;
          mem.aimYaw = passYaw;
          mem.throughBall = !laneBlocked && mateForward && mateRunning;
          mem.lofted = laneBlocked;
          return this.makeInput(
            mem.seq,
            Math.cos(passYaw),
            Math.sin(passYaw),
            passYaw,
            mem.throughBall,
            true,
            false,
            mem.lofted,
            0,
            false,
            false,
            false,
            0
          );
        }
      }

      // Dribble forward toward goal
      const canSprint = p.stamina > 38 && Math.abs(angleDiff(p.yaw, goalYaw)) < 0.4;
      return this.makeInput(
        mem.seq,
        Math.cos(goalYaw),
        Math.sin(goalYaw),
        goalYaw,
        canSprint,
        false,
        false,
        false,
        0,
        false,
        false,
        false,
        0
      );
    }

    mem.chargeKind = 'none';

    const owner = sim.ballOwnerId ? sim.players.get(sim.ballOwnerId) : null;

    // Loose airborne/fast ball within volley reach -> One-touch volley/header!
    if (!owner && p.recoveryTimer <= 0 && p.tackleTimer <= 0) {
      const distToBall = Math.hypot(bx - p.x, bz - p.z);
      if (distToBall <= VOLLEY_REACH && by <= 2.35 && (by >= 0.55 || ballSpeed >= 3.5)) {
        const oppGoalDist = Math.hypot(oppGoalX - p.x, -p.z);
        if (oppGoalDist < 24) {
          const volleyYaw = Math.atan2(Math.sin(sim.tick * 0.15) * 1.8 - p.z, oppGoalX - p.x);
          return this.makeInput(
            mem.seq,
            Math.cos(volleyYaw),
            Math.sin(volleyYaw),
            volleyYaw,
            false,
            false,
            true,
            false,
            0,
            false,
            false,
            false,
            0
          );
        }
        const mate = this.findBestPassMate(p, players, attackDir);
        const clearYaw = mate ? Math.atan2(mate.z - p.z, mate.x - p.x) : Math.atan2(-p.z, oppGoalX - p.x);
        return this.makeInput(
          mem.seq,
          Math.cos(clearYaw),
          Math.sin(clearYaw),
          clearYaw,
          false,
          true,
          false,
          true,
          0,
          false,
          false,
          false,
          0
        );
      }
    }

    // Grab nearby powerup orb opportunistically if close (< 6.5m) & not closest defender to enemy carrier
    const oppHasBall = owner !== null && owner !== undefined && owner.team !== p.team;
    if ((!isClosestToBall || !oppHasBall) && sim.powerups.length > 0 && !p.activeBuff) {
      let nearPuX = 0;
      let nearPuZ = 0;
      let nearPuD = 6.5;
      for (let i = 0; i < sim.powerups.length; i++) {
        const pu = sim.powerups[i]!;
        const pd = Math.hypot(pu.x - p.x, pu.z - p.z);
        if (pd < nearPuD) {
          nearPuD = pd;
          nearPuX = pu.x;
          nearPuZ = pu.z;
        }
      }
      if (nearPuD < 6.5) {
        const dx = nearPuX - p.x;
        const dz = nearPuZ - p.z;
        const inv = 1 / (nearPuD || 1);
        const aim = Math.atan2(dz, dx);
        return this.makeInput(
          mem.seq,
          dx * inv,
          dz * inv,
          aim,
          nearPuD > 2.5 && p.stamina > 30,
          false,
          false,
          false,
          0,
          false,
          false,
          false,
          0
        );
      }
    }

    // Teammate has ball -> make attacking wing/space run for through-balls
    if (owner && owner.team === p.team) {
      const wingZ = owner.z > 0 ? -7.5 : 7.5;
      const targetX = Math.max(
        -PITCH_HALF_LENGTH + 4,
        Math.min(PITCH_HALF_LENGTH - 3.5, owner.x + attackDir * 8.5)
      );
      const dx = targetX - p.x;
      const dz = wingZ - p.z;
      const d = Math.hypot(dx, dz);
      const aim = Math.atan2(bz - p.z, bx - p.x);
      return this.makeInput(
        mem.seq,
        d > 1 ? dx / d : 0,
        d > 1 ? dz / d : 0,
        aim,
        d > 6.5 && p.stamina > 38,
        false,
        false,
        false,
        0,
        false,
        false,
        false,
        0
      );
    }

    // Closest to ball -> contest / press / tackle / catch-up dash
    if (isClosestToBall) {
      const dx = bx - p.x;
      const dz = bz - p.z;
      const d = Math.hypot(dx, dz);
      const aim = Math.atan2(dz, dx);

      let shouldTackle = false;
      if (oppHasBall && owner && d < 1.6 && p.tackleCooldown <= 0 && owner.activeBuff !== 'shield') {
        const ownerFwdX = Math.cos(owner.yaw);
        const ownerFwdZ = Math.sin(owner.yaw);
        const behindDot = (dx / (d || 1)) * ownerFwdX + (dz / (d || 1)) * ownerFwdZ;
        shouldTackle = behindDot <= 0.5;
      } else if (!owner && d < 1.55 && ballSpeed > 2 && p.tackleCooldown <= 0) {
        shouldTackle = true;
      }

      const shouldPress = oppHasBall && d < 9.0 && d > 1.8 && p.stamina > 32;
      const shouldDash = oppHasBall && d >= 3.5 && d <= 5.5 && p.skillCooldown <= 0 && Math.abs(angleDiff(p.yaw, aim)) < 0.35;

      return this.makeInput(
        mem.seq,
        d > 0.2 ? dx / d : 0,
        d > 0.2 ? dz / d : 0,
        aim,
        !shouldPress && d > 3.8 && p.stamina > 22,
        false,
        false,
        false,
        0,
        shouldTackle,
        shouldPress,
        shouldDash,
        0
      );
    }

    // Support defender positioning
    const defX = (bx + ownGoalX) * 0.5;
    const defZ = bz * 0.45 + (p.z >= 0 ? 4.2 : -4.2);
    const dx = defX - p.x;
    const dz = defZ - p.z;
    const d = Math.hypot(dx, dz);
    const aim = Math.atan2(bz - p.z, bx - p.x);

    return this.makeInput(
      mem.seq,
      d > 0.8 ? dx / d : 0,
      d > 0.8 ? dz / d : 0,
      aim,
      d > 8.5 && p.stamina > 42,
      false,
      false,
      false,
      0,
      false,
      false,
      false,
      0
    );
  }

  private isLaneBlocked(p: SimPlayer, tx: number, tz: number, players: SimPlayer[]): boolean {
    const ldx = tx - p.x;
    const ldz = tz - p.z;
    const lenSq = ldx * ldx + ldz * ldz;
    if (lenSq < 1) return false;
    for (let i = 0; i < players.length; i++) {
      const opp = players[i]!;
      if (opp.team === p.team) continue;
      const t = ((opp.x - p.x) * ldx + (opp.z - p.z) * ldz) / lenSq;
      if (t <= 0.1 || t >= 0.9) continue;
      const px = p.x + ldx * t - opp.x;
      const pz = p.z + ldz * t - opp.z;
      if (px * px + pz * pz < 2.25) return true;
    }
    return false;
  }

  private findBestPassMate(p: SimPlayer, players: SimPlayer[], attackDir: number): SimPlayer | null {
    let best: SimPlayer | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < players.length; i++) {
      const mate = players[i]!;
      if (mate.id === p.id || mate.team !== p.team || mate.role === 'keeper') continue;
      const forwardGain = (mate.x - p.x) * attackDir;
      const dist = Math.hypot(mate.x - p.x, mate.z - p.z);
      if (dist < 2.5 || dist > 23) continue;
      const score = forwardGain - dist * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = mate;
      }
    }
    return best;
  }

  private makeInput(
    seq: number,
    moveX: number,
    moveZ: number,
    aimYaw: number,
    sprint: boolean,
    passHold: boolean,
    shootHold: boolean,
    lofted: boolean,
    curve: number,
    tackle: boolean,
    press: boolean,
    skillMove: boolean,
    dive: DiveDirection
  ): PlayerInput {
    return {
      seq,
      moveX,
      moveZ,
      aimYaw,
      sprint,
      passHold,
      shootHold,
      lofted,
      curve,
      tackle,
      press,
      skillMove,
      dive,
    };
  }
}
