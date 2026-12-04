import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import type { ClientMessage, MatchSnapshot, RoomStateInfo, ServerMessage } from '../shared/src/index.js';

function connectClient(port: number): Promise<{
  ws: WebSocket;
  nextMessage: (predicate: (m: ServerMessage) => boolean, timeoutMs?: number) => Promise<ServerMessage>;
  send: (msg: ClientMessage) => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const queue: ServerMessage[] = [];
    const waiters: { predicate: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      const idx = waiters.findIndex((w) => w.predicate(msg));
      if (idx !== -1) {
        const [waiter] = waiters.splice(idx, 1);
        waiter!.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        send: (msg) => ws.send(JSON.stringify(msg)),
        nextMessage: (predicate, timeoutMs = 4000) => {
          const qIdx = queue.findIndex(predicate);
          if (qIdx !== -1) {
            const [m] = queue.splice(qIdx, 1);
            return Promise.resolve(m!);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
            waiters.push({
              predicate,
              resolve: (m) => {
                clearTimeout(timer);
                res(m);
              },
            });
          });
        },
      });
    });

    ws.on('error', reject);
  });
}

test('Milestone 4 & 5: Multiplayer rooms, matchmaking, 60Hz sim, bots, disconnect/reconnect, cleanup', async () => {
  const testPort = 3456;
  const proc = spawn(process.execPath, ['server/dist/index.js'], {
    env: { ...process.env, PORT: String(testPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    // Wait for server listening
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server failed to start')), 5000);
      proc.stdout.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('listening on')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        console.error('[server stderr]', chunk.toString());
      });
    });

    // Health check
    const healthRes = await fetch(`http://127.0.0.1:${testPort}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { status: string; rooms: number };
    assert.equal(healthJson.status, 'ok');

    // Connect two tabs
    const tabA = await connectClient(testPort);
    const tabB = await connectClient(testPort);

    // Tab A creates private 3v3 room
    tabA.send({ type: 'create_room', playerName: 'Alice', mode: '3v3', isPrivate: true });
    const joinedA = (await tabA.nextMessage((m) => m.type === 'joined_room')) as Extract<
      ServerMessage,
      { type: 'joined_room' }
    >;
    const roomCode = joinedA.room.roomCode;
    assert.equal(joinedA.room.mode, '3v3');
    assert.equal(joinedA.room.slots.length, 6);

    // Tab B joins by code
    tabB.send({ type: 'join_room', playerName: 'Bob', roomCode });
    const joinedB = (await tabB.nextMessage((m) => m.type === 'joined_room')) as Extract<
      ServerMessage,
      { type: 'joined_room' }
    >;
    assert.equal(joinedB.room.roomCode, roomCode);

    // Tab B selects Red outfield slot
    tabB.send({ type: 'select_slot', team: 'red', role: 'outfield' });
    const updatedRoom = (await tabA.nextMessage(
      (m) =>
        m.type === 'room_update' &&
        m.room.slots.some((s) => s.playerId === joinedB.playerId && s.team === 'red')
    )) as Extract<ServerMessage, { type: 'room_update' }>;
    assert.ok(updatedRoom);

    // Host A starts match -> remaining 4 slots become bots
    tabA.send({ type: 'start_match' });
    await tabA.nextMessage((m) => m.type === 'match_started');
    await tabB.nextMessage((m) => m.type === 'match_started');

    // Wait past 0.8s kickoff freeze and send movement input from Tab A
    await new Promise((r) => setTimeout(r, 950));
    const initialSnapMsg = (await tabA.nextMessage((m) => m.type === 'snapshot')) as Extract<
      ServerMessage,
      { type: 'snapshot' }
    >;
    const initialA = initialSnapMsg.snapshot.players.find((p) => p.id === joinedA.playerId)!;
    assert.equal(initialSnapMsg.snapshot.players.length, 6, '3v3 should have 6 players including bots');
    assert.equal(
      initialSnapMsg.snapshot.players.filter((p) => p.isBot).length,
      4,
      '4 empty slots should be bots'
    );

    for (let seq = 1; seq <= 10; seq++) {
      tabA.send({
        type: 'input',
        input: {
          seq,
          moveX: 1,
          moveZ: 0,
          aimYaw: 0,
          sprint: true,
          passHold: false,
          shootHold: false,
          lofted: false,
          curve: 0,
          tackle: false,
          press: false,
          skillMove: false,
          dive: 0,
        },
      });
      await new Promise((r) => setTimeout(r, 16));
    }

    const movedSnapMsg = (await tabA.nextMessage(
      (m) => m.type === 'snapshot' && (m.snapshot.lastProcessedSeq[joinedA.playerId] ?? 0) >= 10
    )) as Extract<ServerMessage, { type: 'snapshot' }>;
    const movedA = movedSnapMsg.snapshot.players.find((p) => p.id === joinedA.playerId)!;
    assert.ok(movedA.x > initialA.x + 0.5, `Alice should move +X, was ${initialA.x}, now ${movedA.x}`);

    // Disconnect Tab B -> bot takes over slot -> reconnect within 30s reclaims slot
    tabB.ws.close();
    const botTakeoverSnap = (await tabA.nextMessage(
      (m) =>
        m.type === 'snapshot' &&
        Boolean(m.snapshot.players.find((p) => p.id === joinedB.playerId)?.isBot)
    )) as Extract<ServerMessage, { type: 'snapshot' }>;
    assert.ok(botTakeoverSnap);

    const tabB2 = await connectClient(testPort);
    tabB2.send({
      type: 'reconnect',
      playerName: 'Bob',
      roomCode,
      playerId: joinedB.playerId,
    });
    const rejoinedB = (await tabB2.nextMessage((m) => m.type === 'joined_room')) as Extract<
      ServerMessage,
      { type: 'joined_room' }
    >;
    assert.equal(rejoinedB.playerId, joinedB.playerId);

    const reclaimedSnap = (await tabA.nextMessage(
      (m) =>
        m.type === 'snapshot' &&
        m.snapshot.players.find((p) => p.id === joinedB.playerId)?.isBot === false
    )) as Extract<ServerMessage, { type: 'snapshot' }>;
    assert.ok(reclaimedSnap);

    // Leave both players -> room cleans up to 0
    tabA.send({ type: 'leave_room' });
    tabB2.send({ type: 'leave_room' });
    await new Promise((r) => setTimeout(r, 150));

    const healthAfter = (await (await fetch(`http://127.0.0.1:${testPort}/health`)).json()) as {
      rooms: number;
    };
    assert.equal(healthAfter.rooms, 0, 'Empty room should be cleaned up');

    tabA.ws.close();
    tabB2.ws.close();
  } finally {
    proc.kill('SIGTERM');
  }
});
