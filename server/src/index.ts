import express from 'express';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import RAPIER from '@dimforge/rapier3d-compat';
import { ClientMessage, decodeInputPacket, ServerMessage } from '@football/shared';
import { ClientSession, RoomManager } from './rooms/RoomManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

async function main(): Promise<void> {
  await RAPIER.init();

  const app = express();
  const roomManager = new RoomManager(RAPIER);

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      uptime: process.uptime(),
      rooms: roomManager.getRoomCount(),
    });
  });

  const clientDistPath = path.resolve(__dirname, '../../client/dist');
  app.use(express.static(clientDistPath));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/ws') || req.path === '/health') {
      next();
      return;
    }
    res.sendFile(path.join(clientDistPath, 'index.html'), (err) => {
      if (err) {
        res.status(404).send('Client build not found. Run npm run build first.');
      }
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false });

  wss.on('connection', (ws: WebSocket) => {
    // Disable Nagle's algorithm so 60Hz/30Hz game packets send immediately
    const sock = (ws as unknown as { _socket?: { setNoDelay?: (noDelay: boolean) => void } })._socket;
    sock?.setNoDelay?.(true);

    const session: ClientSession = {
      playerId: crypto.randomUUID(),
      playerName: 'Player',
      roomCode: null,
    };

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientMessage;
      } catch {
        return;
      }

      if (Array.isArray(msg)) {
        if (msg[0] === 'i') {
          const room = roomManager.getRoom(session.roomCode);
          room?.handleInput(session.playerId, decodeInputPacket(msg));
        }
        return;
      }

      switch (msg.type) {
        case 'ping':
          send(ws, { type: 'pong', clientTime: msg.clientTime, serverTime: Date.now() });
          break;

        case 'quick_play':
          session.playerName = msg.playerName || 'Player';
          roomManager.quickPlay(session, ws, msg.mode);
          break;

        case 'create_room':
          session.playerName = msg.playerName || 'Player';
          roomManager.createRoom(session, ws, msg.mode, msg.isPrivate);
          break;

        case 'join_room': {
          session.playerName = msg.playerName || 'Player';
          const room = roomManager.joinRoom(session, ws, msg.roomCode);
          if (!room) {
            send(ws, { type: 'error', message: 'Room not found or full.' });
          }
          break;
        }

        case 'reconnect': {
          session.playerName = msg.playerName || 'Player';
          const ok = roomManager.reconnect(session, ws, msg.roomCode, msg.playerId);
          if (!ok) {
            send(ws, { type: 'error', message: 'Reconnect window expired or room closed.' });
          }
          break;
        }

        case 'select_slot': {
          const room = roomManager.getRoom(session.roomCode);
          room?.selectSlot(session.playerId, msg.team, msg.role);
          break;
        }

        case 'toggle_ready': {
          const room = roomManager.getRoom(session.roomCode);
          room?.toggleReady(session.playerId, msg.ready);
          break;
        }

        case 'start_match': {
          const room = roomManager.getRoom(session.roomCode);
          room?.startMatch(session.playerId);
          break;
        }

        case 'rematch': {
          const room = roomManager.getRoom(session.roomCode);
          room?.startMatch(session.playerId);
          break;
        }

        case 'leave_room':
          roomManager.leaveCurrentRoom(session, true);
          break;

        case 'input': {
          const room = roomManager.getRoom(session.roomCode);
          room?.handleInput(session.playerId, msg.input);
          break;
        }
      }
    });

    ws.on('close', () => {
      // Reserve slot for 30s if in active match; remove immediately if in lobby
      roomManager.leaveCurrentRoom(session, false);
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(`Football server listening on http://${HOST}:${PORT}`);
  });

  const shutdown = (): void => {
    wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
