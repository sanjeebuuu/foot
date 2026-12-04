import { angleDiff } from './physics.js';
import {
  GOAL_HALF_WIDTH,
  KEEPER_BOX_LENGTH,
  PITCH_HALF_LENGTH,
} from './constants.js';
import type { MatchSimulation, SimPlayer } from './simulation.js';
import type { DiveDirection, PlayerInput } from './types.js';

interface BotMemory {
  seq: number;
  chargeHoldTicks: number;
  chargeKind: 'none' | 'pass' | 'shoot';
}

/**
 * Simple finite-state-machine AI generating standard PlayerInput frames
 * so bots run through the exact same simulation pipeline as humans.
 */
export class BotController {
  private memories = new Map<string, BotMemory>();

  public clear(): void {
    this.memories.clear();
  }

  public generateInputs(sim: MatchSimulation): void {
    const bp = sim.ballBody.translation();
    const bv = sim.ballBody.linvel();
    const players = Array.from(sim.players.values());

    // Determine closest outfield player to ball per team
    const closestOutfieldByTeam = new Map<'blue' | 'red', string>();
    for (const team of ['blue', 'red'] as const) {
      let bestId = '';
      let bestDist = Infinity;
      for (const p of players) {
        if (p.team !== team || p.role === 'keeper') continue;
        const d = Math.hypot(bp.x - p.x, bp.z - p.z);
        if (d < bestDist) {
          bestDist = d;
          bestId = p.id;
        }
      }
      if (bestId) closestOutfieldByTeam.set(team, bestId);
    }

    for (const p of players) {
      if (!p.isBot) continue;

      let mem = this.memories.get(p.id);
      if (!mem) {
        mem = { seq: 0, chargeHoldTicks: 0, chargeKind: 'none' };
        this.memories.set(p.id, mem);
      }
      mem.seq += 1;

      const input =
        p.role === 'keeper'
          ? this.computeKeeperInput(sim, p, mem, bp.x, bp.y, bp.z, bv.x, bv.z, players)
          : this.computeOutfieldInput(
              sim,
              p,
              mem,
              bp.x,
              bp.z,
              players,
              closestOutfieldByTeam.get(p.team) === p.id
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
        let bestDist = Infinity;
        for (const mate of players) {
          if (mate.id === p.id || mate.team !== p.team) continue;
          const d = Math.hypot(mate.x - p.x, mate.z - p.z);
          if (d < 22 && d < bestDist) {
            bestDist = d;
            bestMate = mate;
          }
        }
        if (bestMate) {
          const aim = Math.atan2(bestMate.z - p.z, bestMate.x - p.x);
          return this.baseInput(mem.seq, 0, 0, aim, { passHold: true });
        }
        return this.baseInput(mem.seq, 0, 0, faceOutYaw + (Math.random() - 0.5) * 0.4, {
          shootHold: true,
        });
      }
      return this.baseInput(mem.seq, 0, 0, faceOutYaw);
    }

    const incomingToGoal = isBlue ? bvx < -11 && bx < -5 : bvx > 11 && bx > 5;
    let dive: DiveDirection = 0;
    if (incomingToGoal && p.diveCooldown <= 0 && Math.abs(bx - p.x) < 10) {
      const timeToLine = Math.abs((p.x - bx) / (bvx || 1));
      const predZ = bz + bvz * timeToLine;
      const dz = predZ - p.z;
      if (by > 1.5 && Math.abs(dz) < 1.2) {
        dive = 2;
      } else if (dz < -0.9) {
        dive = isBlue ? 1 : 3;
      } else if (dz > 0.9) {
        dive = isBlue ? 3 : 1;
      }
    }

    const targetZ = Math.max(-GOAL_HALF_WIDTH + 0.6, Math.min(GOAL_HALF_WIDTH - 0.6, bz * 0.65));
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

    return this.baseInput(mem.seq, moveX, moveZ, faceOutYaw, {
      sprint: dist > 2.5 && p.stamina > 30,
      dive,
    });
  }

  private computeOutfieldInput(
    sim: MatchSimulation,
    p: SimPlayer,
    mem: BotMemory,
    bx: number,
    bz: number,
    players: SimPlayer[],
    isClosestToBall: boolean
  ): PlayerInput {
    const isBlue = p.team === 'blue';
    const oppGoalX = isBlue ? PITCH_HALF_LENGTH : -PITCH_HALF_LENGTH;
    const ownGoalX = isBlue ? -PITCH_HALF_LENGTH : PITCH_HALF_LENGTH;
    const attackDir = isBlue ? 1 : -1;

    if (p.hasBall) {
      const distToGoal = Math.hypot(oppGoalX - p.x, 0 - p.z);
      const goalYaw = Math.atan2(0 - p.z, oppGoalX - p.x);

      if (mem.chargeKind === 'shoot') {
        mem.chargeHoldTicks -= 1;
        if (mem.chargeHoldTicks > 0) {
          return this.baseInput(mem.seq, Math.cos(goalYaw), Math.sin(goalYaw), goalYaw, {
            shootHold: true,
            lofted: distToGoal > 18,
          });
        }
        mem.chargeKind = 'none';
        return this.baseInput(mem.seq, Math.cos(goalYaw), Math.sin(goalYaw), goalYaw, {
          shootHold: false,
        });
      }

      if (mem.chargeKind === 'pass') {
        mem.chargeHoldTicks -= 1;
        const passTarget = this.findBestPassMate(p, players, attackDir);
        const aim = passTarget ? Math.atan2(passTarget.z - p.z, passTarget.x - p.x) : goalYaw;
        if (mem.chargeHoldTicks > 0) {
          return this.baseInput(mem.seq, Math.cos(aim), Math.sin(aim), aim, { passHold: true });
        }
        mem.chargeKind = 'none';
        return this.baseInput(mem.seq, Math.cos(aim), Math.sin(aim), aim, { passHold: false });
      }

      if (distToGoal < 17) {
        const aimOffset = Math.sin(sim.tick * 0.1 + p.z) * 2.2;
        const shotYaw = Math.atan2(aimOffset - p.z, oppGoalX - p.x);
        mem.chargeKind = 'shoot';
        mem.chargeHoldTicks = 18;
        return this.baseInput(mem.seq, Math.cos(shotYaw), Math.sin(shotYaw), shotYaw, {
          shootHold: true,
        });
      }

      let pressured = false;
      for (const opp of players) {
        if (opp.team === p.team) continue;
        if (Math.hypot(opp.x - p.x, opp.z - p.z) < 4.2) {
          pressured = true;
          break;
        }
      }
      if (pressured) {
        const mate = this.findBestPassMate(p, players, attackDir);
        if (mate) {
          const passYaw = Math.atan2(mate.z - p.z, mate.x - p.x);
          mem.chargeKind = 'pass';
          mem.chargeHoldTicks = 12;
          return this.baseInput(mem.seq, Math.cos(passYaw), Math.sin(passYaw), passYaw, {
            passHold: true,
          });
        }
      }

      return this.baseInput(mem.seq, Math.cos(goalYaw), Math.sin(goalYaw), goalYaw, {
        sprint: p.stamina > 45 && Math.abs(angleDiff(p.yaw, goalYaw)) < 0.4,
      });
    }

    mem.chargeKind = 'none';

    const owner = sim.ballOwnerId ? sim.players.get(sim.ballOwnerId) : null;
    if (owner && owner.team === p.team) {
      const wingZ = owner.z > 0 ? -7.5 : 7.5;
      const targetX = Math.max(
        -PITCH_HALF_LENGTH + 4,
        Math.min(PITCH_HALF_LENGTH - 4, owner.x + attackDir * 7.5)
      );
      const dx = targetX - p.x;
      const dz = wingZ - p.z;
      const d = Math.hypot(dx, dz);
      const aim = Math.atan2(bz - p.z, bx - p.x);
      return this.baseInput(mem.seq, d > 1 ? dx / d : 0, d > 1 ? dz / d : 0, aim, {
        sprint: d > 8 && p.stamina > 40,
      });
    }

    if (isClosestToBall) {
      const dx = bx - p.x;
      const dz = bz - p.z;
      const d = Math.hypot(dx, dz);
      const aim = Math.atan2(dz, dx);

      const oppHasBall = owner !== null && owner !== undefined && owner.team !== p.team;
      const shouldTackle = oppHasBall && d < 1.55 && p.tackleCooldown <= 0;
      const shouldPress = oppHasBall && d < 8.5 && d > 1.8 && p.stamina > 35;

      return this.baseInput(mem.seq, d > 0.2 ? dx / d : 0, d > 0.2 ? dz / d : 0, aim, {
        sprint: !shouldPress && d > 4 && p.stamina > 25,
        press: shouldPress,
        tackle: shouldTackle,
      });
    }

    const defX = (bx + ownGoalX) * 0.5;
    const defZ = bz * 0.45 + (p.z >= 0 ? 4.0 : -4.0);
    const dx = defX - p.x;
    const dz = defZ - p.z;
    const d = Math.hypot(dx, dz);
    const aim = Math.atan2(bz - p.z, bx - p.x);

    return this.baseInput(mem.seq, d > 0.8 ? dx / d : 0, d > 0.8 ? dz / d : 0, aim, {
      sprint: d > 9 && p.stamina > 45,
    });
  }

  private findBestPassMate(p: SimPlayer, players: SimPlayer[], attackDir: number): SimPlayer | null {
    let best: SimPlayer | null = null;
    let bestScore = -Infinity;
    for (const mate of players) {
      if (mate.id === p.id || mate.team !== p.team || mate.role === 'keeper') continue;
      const forwardGain = (mate.x - p.x) * attackDir;
      const dist = Math.hypot(mate.x - p.x, mate.z - p.z);
      if (dist < 2.5 || dist > 22) continue;
      const score = forwardGain - dist * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = mate;
      }
    }
    return best;
  }

  private baseInput(
    seq: number,
    moveX: number,
    moveZ: number,
    aimYaw: number,
    overrides: Partial<PlayerInput> = {}
  ): PlayerInput {
    return {
      seq,
      moveX,
      moveZ,
      aimYaw,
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
}
