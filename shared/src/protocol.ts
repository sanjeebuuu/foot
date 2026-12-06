import type {
  DiveDirection,
  MatchMode,
  MatchPhase,
  MatchSnapshot,
  PlayerInput,
  PlayerSnapshot,
  PowerupOrb,
  PowerupType,
  Role,
  RoomStateInfo,
  Team,
} from './types.js';

export type WireInput = [
  'i',
  number, // seq
  number, // moveX
  number, // moveZ
  number, // aimYaw
  number, // flags bitmask
  number, // curve
  DiveDirection, // dive
];

export type WirePlayerMeta = [string, string, 0 | 1, 0 | 1, 0 | 1]; // [id, name, teamIdx, roleIdx, isBot]

export type WireSnapshot = [
  's',
  number, // tick
  number, // serverTime
  number, // phaseIdx
  number, // phaseTimer
  number, // matchTimeRemaining
  number, // scoreBlue
  number, // scoreRed
  number, // lastScorerTeamIdx (-1 none, 0 blue, 1 red)
  string | null, // lastScorerName
  number, // winnerIdx (-1 none, 0 blue, 1 red)
  number, // rosterSig hash
  [number, number][], // [playerIdx, lastSeq] for human players
  number[], // ball: [x,y,z,vx,vy,vz,qx,qy,qz,qw,ownerIdx,lastTouchTeamIdx]
  number[][], // players dynamic state arrays
  [string, number, number, number][], // powerups: [id, typeIdx, x, z]
  WirePlayerMeta[]?, // optional metadata when roster changes
];

export type ClientMessage =
  | { type: 'ping'; clientTime: number }
  | { type: 'quick_play'; playerName: string; mode: MatchMode }
  | { type: 'create_room'; playerName: string; mode: MatchMode; isPrivate: boolean }
  | { type: 'join_room'; playerName: string; roomCode: string }
  | { type: 'reconnect'; playerName: string; roomCode: string; playerId: string }
  | { type: 'select_slot'; team: Team; role: Role }
  | { type: 'toggle_ready'; ready: boolean }
  | { type: 'start_match' }
  | { type: 'rematch' }
  | { type: 'leave_room' }
  | { type: 'input'; input: PlayerInput }
  | WireInput;

export type ServerMessage =
  | { type: 'pong'; clientTime: number; serverTime: number }
  | { type: 'error'; message: string }
  | { type: 'joined_room'; playerId: string; room: RoomStateInfo }
  | { type: 'room_update'; room: RoomStateInfo }
  | { type: 'match_started'; playerId: string; room: RoomStateInfo }
  | { type: 'snapshot'; snapshot: MatchSnapshot }
  | WireSnapshot
  | { type: 'goal_scored'; team: Team; scorerName: string | null; scoreBlue: number; scoreRed: number }
  | { type: 'powerup_picked'; playerId: string; playerName: string; team: Team; powerupType: PowerupType }
  | { type: 'sim_fx'; kind: 'kick' | 'pass' | 'tackle' | 'catch' | 'volley' | 'skill'; x: number; z: number; power?: number }
  | { type: 'match_ended'; winner: Team | null; scoreBlue: number; scoreRed: number; players: PlayerSnapshot[] };

const PHASES: MatchPhase[] = ['lobby', 'kickoff', 'playing', 'goal', 'golden_goal', 'finished'];
const POWERUP_TYPES: PowerupType[] = ['speed', 'power_shot', 'freeze_grief', 'magnet_grief', 'shield'];
const CHARGE_TYPES: ('none' | 'pass' | 'shoot')[] = ['none', 'pass', 'shoot'];

const q3 = (n: number): number => Math.round(n * 1000) / 1000;
const q2 = (n: number): number => Math.round(n * 100) / 100;

export function encodeInputPacket(inp: PlayerInput): WireInput {
  let flags = 0;
  if (inp.sprint) flags |= 1;
  if (inp.passHold) flags |= 2;
  if (inp.shootHold) flags |= 4;
  if (inp.lofted) flags |= 8;
  if (inp.tackle) flags |= 16;
  if (inp.press) flags |= 32;
  if (inp.skillMove) flags |= 64;
  return ['i', inp.seq, q3(inp.moveX), q3(inp.moveZ), q3(inp.aimYaw), flags, q2(inp.curve), inp.dive];
}

export function decodeInputPacket(w: WireInput): PlayerInput {
  const flags = w[5];
  return {
    seq: w[1],
    moveX: w[2],
    moveZ: w[3],
    aimYaw: w[4],
    sprint: (flags & 1) !== 0,
    passHold: (flags & 2) !== 0,
    shootHold: (flags & 4) !== 0,
    lofted: (flags & 8) !== 0,
    tackle: (flags & 16) !== 0,
    press: (flags & 32) !== 0,
    skillMove: (flags & 64) !== 0,
    curve: w[6],
    dive: w[7],
  };
}

export function computeRosterSig(players: PlayerSnapshot[]): number {
  let h = players.length * 131;
  for (let i = 0; i < players.length; i++) {
    const p = players[i]!;
    for (let j = 0; j < p.id.length; j++) {
      h = ((h << 5) - h + p.id.charCodeAt(j)) | 0;
    }
    for (let j = 0; j < p.name.length; j++) {
      h = ((h << 5) - h + p.name.charCodeAt(j)) | 0;
    }
    h = ((h << 3) ^ (p.team === 'red' ? 1 : 0) ^ (p.role === 'keeper' ? 2 : 0) ^ (p.isBot ? 4 : 0)) | 0;
  }
  return h;
}

export function encodeSnapshotPacket(snap: MatchSnapshot, rosterSig: number, includeMeta: boolean): WireSnapshot {
  const playersArr: number[][] = [];
  const metaArr: WirePlayerMeta[] | undefined = includeMeta ? [] : undefined;
  const ackArr: [number, number][] = [];
  const b = snap.ball;
  let ownerIdx = -1;

  for (let i = 0; i < snap.players.length; i++) {
    const p = snap.players[i]!;
    if (b.ownerId !== null && p.id === b.ownerId) {
      ownerIdx = i;
    }
    if (!p.isBot) {
      ackArr.push([i, snap.lastProcessedSeq[p.id] ?? 0]);
    }
    if (metaArr) {
      metaArr.push([p.id, p.name, p.team === 'blue' ? 0 : 1, p.role === 'keeper' ? 0 : 1, p.isBot ? 1 : 0]);
    }
    const chargeIdx = p.chargeType === 'pass' ? 1 : p.chargeType === 'shoot' ? 2 : 0;
    const pFlags = (p.hasBall ? 1 : 0) | (chargeIdx << 1);
    const buffIdx = p.activeBuff ? POWERUP_TYPES.indexOf(p.activeBuff) : -1;
    playersArr.push([
      q2(p.x),
      q2(p.y),
      q2(p.z),
      q2(p.vx),
      q2(p.vz),
      q3(p.yaw),
      Math.round(p.stamina),
      pFlags,
      q2(p.chargeRatio),
      q2(p.curveRatio),
      q2(p.tackleTimer),
      q2(p.recoveryTimer),
      q2(p.tackleCooldown),
      q2(p.skillTimer),
      q2(p.skillCooldown),
      q2(p.diveTimer),
      p.diveDir,
      q2(p.diveCooldown),
      q2(p.gkHoldTimer),
      buffIdx,
      p.stats.goals,
      p.stats.assists,
      p.stats.saves,
      p.stats.tackles,
    ]);
  }

  const lastTouchIdx = b.lastTouchTeam === 'blue' ? 0 : b.lastTouchTeam === 'red' ? 1 : -1;
  const ballArr = [
    q2(b.x),
    q2(b.y),
    q2(b.z),
    q2(b.vx),
    q2(b.vy),
    q2(b.vz),
    q3(b.qx),
    q3(b.qy),
    q3(b.qz),
    q3(b.qw),
    ownerIdx,
    lastTouchIdx,
  ];

  const powerupsArr: [string, number, number, number][] = [];
  for (let i = 0; i < snap.powerups.length; i++) {
    const pu = snap.powerups[i]!;
    powerupsArr.push([pu.id, POWERUP_TYPES.indexOf(pu.type), q2(pu.x), q2(pu.z)]);
  }

  const phaseIdx = PHASES.indexOf(snap.phase);
  const lastScorerIdx = snap.lastScorerTeam === 'blue' ? 0 : snap.lastScorerTeam === 'red' ? 1 : -1;
  const winnerIdx = snap.winner === 'blue' ? 0 : snap.winner === 'red' ? 1 : -1;

  const pkt: WireSnapshot = [
    's',
    snap.tick,
    Math.round(snap.serverTime),
    phaseIdx < 0 ? 2 : phaseIdx,
    q2(snap.phaseTimer),
    q2(snap.matchTimeRemaining),
    snap.scoreBlue,
    snap.scoreRed,
    lastScorerIdx,
    snap.lastScorerName,
    winnerIdx,
    rosterSig,
    ackArr,
    ballArr,
    playersArr,
    powerupsArr,
  ];
  if (metaArr) pkt.push(metaArr);
  return pkt;
}

export function decodeSnapshotPacket(
  w: WireSnapshot,
  metaCache: { sig: number; players: WirePlayerMeta[] }
): MatchSnapshot | null {
  if (w[16]) {
    metaCache.sig = w[11];
    metaCache.players = w[16];
  } else if (metaCache.sig !== w[11] || metaCache.players.length !== w[14].length) {
    // Metadata missing on out-of-order/first packet; wait for next periodic/meta sync
    return null;
  }

  const meta = metaCache.players;
  const pArr = w[14];
  const players: PlayerSnapshot[] = [];
  for (let i = 0; i < pArr.length; i++) {
    const d = pArr[i]!;
    const m = meta[i]!;
    const flags = d[7]!;
    players.push({
      id: m[0],
      name: m[1],
      team: m[2] === 0 ? 'blue' : 'red',
      role: m[3] === 0 ? 'keeper' : 'outfield',
      isBot: m[4] === 1,
      x: d[0]!,
      y: d[1]!,
      z: d[2]!,
      vx: d[3]!,
      vz: d[4]!,
      yaw: d[5]!,
      stamina: d[6]!,
      hasBall: (flags & 1) !== 0,
      chargeType: CHARGE_TYPES[(flags >> 1) & 3] ?? 'none',
      chargeRatio: d[8]!,
      curveRatio: d[9]!,
      tackleTimer: d[10]!,
      recoveryTimer: d[11]!,
      tackleCooldown: d[12]!,
      skillTimer: d[13]!,
      skillCooldown: d[14]!,
      diveTimer: d[15]!,
      diveDir: d[16]! as DiveDirection,
      diveCooldown: d[17]!,
      gkHoldTimer: d[18]!,
      activeBuff: d[19]! >= 0 ? (POWERUP_TYPES[d[19]!] ?? null) : null,
      stats: {
        goals: d[20]!,
        assists: d[21]!,
        saves: d[22]!,
        tackles: d[23]!,
      },
    });
  }

  const lastProcessedSeq: Record<string, number> = {};
  const ackArr = w[12];
  for (let i = 0; i < ackArr.length; i++) {
    const [idx, seq] = ackArr[i]!;
    const m = meta[idx];
    if (m) lastProcessedSeq[m[0]] = seq;
  }

  const b = w[13];
  const ownerIdx = b[10]!;
  const lastTouchIdx = b[11]!;
  const powerups: PowerupOrb[] = [];
  const puArr = w[15];
  for (let i = 0; i < puArr.length; i++) {
    const pu = puArr[i]!;
    powerups.push({
      id: pu[0],
      type: POWERUP_TYPES[pu[1]] ?? 'speed',
      x: pu[2],
      z: pu[3],
    });
  }

  return {
    tick: w[1],
    serverTime: w[2],
    lastProcessedSeq,
    phase: PHASES[w[3]] ?? 'playing',
    phaseTimer: w[4],
    matchTimeRemaining: w[5],
    scoreBlue: w[6],
    scoreRed: w[7],
    lastScorerTeam: w[8] === 0 ? 'blue' : w[8] === 1 ? 'red' : null,
    lastScorerName: w[9],
    winner: w[10] === 0 ? 'blue' : w[10] === 1 ? 'red' : null,
    players,
    ball: {
      x: b[0]!,
      y: b[1]!,
      z: b[2]!,
      vx: b[3]!,
      vy: b[4]!,
      vz: b[5]!,
      qx: b[6]!,
      qy: b[7]!,
      qz: b[8]!,
      qw: b[9]!,
      ownerId: ownerIdx >= 0 && ownerIdx < meta.length ? meta[ownerIdx]![0] : null,
      lastTouchTeam: lastTouchIdx === 0 ? 'blue' : lastTouchIdx === 1 ? 'red' : null,
    },
    powerups,
  };
}
