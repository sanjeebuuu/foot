export type Team = 'blue' | 'red';
export type Role = 'keeper' | 'outfield';
export type MatchMode = '2v2' | '3v3' | '4v4';
export type DiveDirection = 0 | 1 | 2 | 3; // 0=none, 1=left, 2=right, 3=up
export type PowerupType = 'speed' | 'power_shot' | 'freeze_grief' | 'magnet_grief' | 'shield';

export interface PowerupOrb {
  id: string;
  type: PowerupType;
  x: number;
  z: number;
}

export type MatchPhase =
  | 'lobby'
  | 'kickoff'
  | 'playing'
  | 'goal'
  | 'golden_goal'
  | 'finished';

export interface PlayerInput {
  seq: number;
  moveX: number; // -1..1 (camera-relative or world-mapped by client before sending? We send camera-relative or world-space desired direction)
  moveZ: number; // -1..1
  aimYaw: number; // radians, direction player is looking/aiming in world XZ (0 = +X, PI/2 = +Z or standard atan2)
  sprint: boolean;
  passHold: boolean;
  shootHold: boolean;
  lofted: boolean;
  curve: number; // -1 (curl left) .. 1 (curl right)
  tackle: boolean;
  press: boolean;
  skillMove: boolean;
  dive: DiveDirection;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface PlayerStats {
  goals: number;
  assists: number;
  saves: number;
  tackles: number;
}

export interface PlayerSnapshot {
  id: string;
  name: string;
  team: Team;
  role: Role;
  isBot: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  stamina: number;
  hasBall: boolean;
  chargeType: 'none' | 'pass' | 'shoot';
  chargeRatio: number;
  curveRatio: number;
  tackleTimer: number; // >0 while lunging
  recoveryTimer: number; // >0 while recovering/stunned
  tackleCooldown: number;
  skillTimer: number;
  skillCooldown: number;
  diveTimer: number;
  diveDir: DiveDirection;
  diveCooldown: number;
  gkHoldTimer: number;
  activeBuff: PowerupType | null;
  stats: PlayerStats;
}

export interface BallSnapshot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  ownerId: string | null;
  lastTouchTeam: Team | null;
}

export interface MatchSnapshot {
  tick: number;
  serverTime: number;
  lastProcessedSeq: Record<string, number>;
  phase: MatchPhase;
  phaseTimer: number;
  matchTimeRemaining: number;
  scoreBlue: number;
  scoreRed: number;
  lastScorerTeam: Team | null;
  lastScorerName: string | null;
  winner: Team | null;
  players: PlayerSnapshot[];
  ball: BallSnapshot;
  powerups: PowerupOrb[];
}

export interface LobbySlot {
  slotIndex: number;
  team: Team;
  role: Role;
  playerId: string | null;
  playerName: string | null;
  connected: boolean;
  ready: boolean;
}

export interface RoomStateInfo {
  roomCode: string;
  mode: MatchMode;
  isPrivate: boolean;
  hostId: string;
  phase: MatchPhase;
  slots: LobbySlot[];
}
