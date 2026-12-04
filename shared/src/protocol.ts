import type { MatchMode, MatchSnapshot, PlayerInput, PlayerSnapshot, PowerupType, Role, RoomStateInfo, Team } from './types.js';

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
  | { type: 'input'; input: PlayerInput };

export type ServerMessage =
  | { type: 'pong'; clientTime: number; serverTime: number }
  | { type: 'error'; message: string }
  | { type: 'joined_room'; playerId: string; room: RoomStateInfo }
  | { type: 'room_update'; room: RoomStateInfo }
  | { type: 'match_started'; playerId: string; room: RoomStateInfo }
  | { type: 'snapshot'; snapshot: MatchSnapshot }
  | { type: 'goal_scored'; team: Team; scorerName: string | null; scoreBlue: number; scoreRed: number }
  | { type: 'powerup_picked'; playerId: string; playerName: string; team: Team; powerupType: PowerupType }
  | { type: 'sim_fx'; kind: 'kick' | 'pass' | 'tackle' | 'catch' | 'volley' | 'skill'; x: number; z: number; power?: number }
  | { type: 'match_ended'; winner: Team | null; scoreBlue: number; scoreRed: number; players: PlayerSnapshot[] };
