import { WebSocket } from 'ws';
import crypto from 'node:crypto';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { MatchMode } from '@football/shared';
import { GameRoom } from './GameRoom.js';

export interface ClientSession {
  playerId: string;
  playerName: string;
  roomCode: string | null;
}

export class RoomManager {
  private rooms = new Map<string, GameRoom>();

  constructor(private RAPIER: typeof RAPIER_NS) {}

  public createRoom(
    session: ClientSession,
    ws: WebSocket,
    mode: MatchMode,
    isPrivate: boolean
  ): GameRoom {
    this.leaveCurrentRoom(session, true);
    const code = this.generateCode();
    const room = new GameRoom(this.RAPIER, code, mode, isPrivate, session.playerId, (rc) => {
      this.rooms.delete(rc);
    });
    this.rooms.set(code, room);
    room.addPlayer(session.playerId, session.playerName, ws);
    session.roomCode = code;
    return room;
  }

  public quickPlay(session: ClientSession, ws: WebSocket, mode: MatchMode): GameRoom {
    this.leaveCurrentRoom(session, true);

    for (const room of this.rooms.values()) {
      if (!room.isPrivate && room.mode === mode && room.phase !== 'finished' && room.hasOpenSlot()) {
        if (room.addPlayer(session.playerId, session.playerName, ws)) {
          session.roomCode = room.roomCode;
          return room;
        }
      }
    }

    return this.createRoom(session, ws, mode, false);
  }

  public joinRoom(session: ClientSession, ws: WebSocket, roomCode: string): GameRoom | null {
    const cleanCode = roomCode.trim().toUpperCase();
    const room = this.rooms.get(cleanCode);
    if (!room) return null;
    if (!room.hasOpenSlot()) return null;

    this.leaveCurrentRoom(session, true);
    if (!room.addPlayer(session.playerId, session.playerName, ws)) {
      return null;
    }
    session.roomCode = room.roomCode;
    return room;
  }

  public reconnect(
    session: ClientSession,
    ws: WebSocket,
    roomCode: string,
    previousPlayerId: string
  ): boolean {
    const room = this.rooms.get(roomCode.trim().toUpperCase());
    if (!room) return false;
    if (room.reconnectPlayer(previousPlayerId, session.playerName, ws)) {
      session.playerId = previousPlayerId;
      session.roomCode = room.roomCode;
      return true;
    }
    return false;
  }

  public getRoom(roomCode: string | null): GameRoom | undefined {
    if (!roomCode) return undefined;
    return this.rooms.get(roomCode);
  }

  public leaveCurrentRoom(session: ClientSession, immediate: boolean): void {
    if (!session.roomCode) return;
    const room = this.rooms.get(session.roomCode);
    if (room) {
      room.handleDisconnect(session.playerId, immediate);
    }
    session.roomCode = null;
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  private generateCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 5; i++) {
        code += chars[crypto.randomInt(chars.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }
}
