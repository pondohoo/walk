import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  type CharacterId,
  type ClientMessage,
  type ComboId,
  type PlayerSnapshot,
  type PowerCastEvent,
  type PowerId,
  type ServerMessage,
  type WorldState,
  createInitialWorldState,
} from '../shared/protocol.ts';

interface RoomMember {
  id: string;
  ws: WebSocket;
  character: CharacterId;
  snapshot: PlayerSnapshot;
}

interface RecentCast {
  power: PowerId;
  caster: CharacterId;
  dir: [number, number, number];
  timestamp: number;
}

interface Room {
  code: string;
  members: Map<string, RoomMember>;
  worldState: WorldState;
  recentCasts: RecentCast[];
}

const MAX_LOTUS_PADS = 24;
const COMBO_WINDOW_MS = 4500;
const COMBO_COS_THRESHOLD = Math.cos(0.45);

const rooms = new Map<string, Room>();

function sanitizeRoomCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return cleaned || 'WALK';
}

function getOrCreateRoom(code: string): Room {
  let room = rooms.get(code);
  if (!room) {
    room = {
      code,
      members: new Map(),
      worldState: createInitialWorldState(),
      recentCasts: [],
    };
    rooms.set(code, room);
  }
  return room;
}

function sendJson(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoom(room: Room, msg: ServerMessage, excludeId?: string): void {
  for (const member of room.members.values()) {
    if (member.id !== excludeId) {
      sendJson(member.ws, msg);
    }
  }
}

function pickAvailableCharacter(room: Room, preferred: CharacterId): CharacterId | null {
  if (room.members.size >= 2) return null;
  const taken = new Set<CharacterId>();
  for (const m of room.members.values()) taken.add(m.character);
  if (!taken.has(preferred)) return preferred;
  const other: CharacterId = preferred === 'theo' ? 'menthy' : 'theo';
  if (!taken.has(other)) return other;
  return null;
}

function defaultSpawnForCharacter(character: CharacterId): {
  pos: [number, number, number];
  quat: [number, number, number, number];
} {
  // Place Theo and Menthy near Neon Yokocho / Sakura overlook facing each other gently
  const offset = character === 'theo' ? -0.05 : 0.05;
  const r = 32.05;
  const x = Math.sin(offset) * r;
  const y = 0.08 * r;
  const z = Math.cos(offset) * Math.sqrt(r * r - y * y);
  return {
    pos: [x, y, z],
    quat: [0, 0, 0, 1],
  };
}

function dotDirs(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function detectCombo(
  room: Room,
  currentPower: PowerId,
  caster: CharacterId,
  dir: [number, number, number],
  now: number,
): ComboId | undefined {
  room.recentCasts = room.recentCasts.filter((c) => now - c.timestamp <= COMBO_WINDOW_MS);

  // Environment-based solo or duo combo
  if (currentPower === 'spark' && room.worldState.skyMode === 'neon-night') {
    room.recentCasts.push({ power: currentPower, caster, dir, timestamp: now });
    return 'hanabi-festival';
  }
  if (currentPower === 'gale' && room.worldState.skyMode === 'snowy-twilight') {
    room.recentCasts.push({ power: currentPower, caster, dir, timestamp: now });
    return 'aurora-flurry';
  }

  for (const prev of room.recentCasts) {
    if (dotDirs(prev.dir, dir) < COMBO_COS_THRESHOLD && prev.power !== 'skyshift') {
      continue;
    }
    const pair = new Set([prev.power, currentPower]);
    if (pair.has('bloom') && pair.has('gale')) {
      room.recentCasts.push({ power: currentPower, caster, dir, timestamp: now });
      return 'sakura-vortex';
    }
    if (pair.has('bloom') && pair.has('spark')) {
      room.recentCasts.push({ power: currentPower, caster, dir, timestamp: now });
      return 'spirit-lanterns';
    }
    if (pair.has('spark') && pair.has('skyshift')) {
      room.recentCasts.push({ power: currentPower, caster, dir, timestamp: now });
      return 'hanabi-festival';
    }
    if (pair.has('gale') && pair.has('skyshift')) {
      room.recentCasts.push({ power: currentPower, caster, dir, timestamp: now });
      return 'aurora-flurry';
    }
  }

  room.recentCasts.push({ power: currentPower, caster, dir, timestamp: now });
  return undefined;
}

function applyWorldMutation(room: Room, event: PowerCastEvent): void {
  const ws = room.worldState;
  if (event.power === 'bloom') {
    if (event.targetIds) {
      const set = new Set(ws.bloomedIds);
      for (const id of event.targetIds) set.add(id);
      ws.bloomedIds = Array.from(set);
    }
    if (event.lotusPad) {
      ws.lotusPads.push(event.lotusPad);
      if (ws.lotusPads.length > MAX_LOTUS_PADS) {
        ws.lotusPads.splice(0, ws.lotusPads.length - MAX_LOTUS_PADS);
      }
    }
  } else if (event.power === 'spark') {
    if (event.targetIds) {
      const set = new Set(ws.sparkedIds);
      for (const id of event.targetIds) set.add(id);
      ws.sparkedIds = Array.from(set);
    }
  } else if (event.power === 'skyshift' && event.nextSkyMode) {
    ws.skyMode = event.nextSkyMode;
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, '..', 'dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }

  if (process.env.NODE_ENV === 'production' && fs.existsSync(distDir)) {
    const safeRel = path.normalize(urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, ''));
    let filePath = path.join(distDir, safeRel);
    if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Walk WebSocket room server is running.\n');
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const playerId = randomUUID().slice(0, 8);
  let activeRoom: Room | null = null;
  let activeMember: RoomMember | null = null;

  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw)) as ClientMessage;
    } catch {
      return;
    }

    if (msg.type === 'join') {
      const code = sanitizeRoomCode(msg.roomCode);
      const room = getOrCreateRoom(code);
      const assigned = pickAvailableCharacter(room, msg.character);
      if (!assigned) {
        sendJson(ws, { type: 'room_full', roomCode: code });
        return;
      }

      if (activeRoom && activeMember) {
        activeRoom.members.delete(activeMember.id);
        broadcastRoom(activeRoom, {
          type: 'partner_left',
          playerId: activeMember.id,
          character: activeMember.character,
        });
        if (activeRoom.members.size === 0) rooms.delete(activeRoom.code);
      }

      const spawn = defaultSpawnForCharacter(assigned);
      const snapshot: PlayerSnapshot = {
        id: playerId,
        character: assigned,
        pos: spawn.pos,
        quat: spawn.quat,
        speed: 0,
        flying: false,
        sitting: false,
        castingPower: null,
        outfit: msg.outfit,
      };
      const member: RoomMember = { id: playerId, ws, character: assigned, snapshot };

      const existingPartner = Array.from(room.members.values())[0]?.snapshot ?? null;
      room.members.set(playerId, member);
      activeRoom = room;
      activeMember = member;

      sendJson(ws, {
        type: 'joined',
        playerId,
        roomCode: code,
        character: assigned,
        partner: existingPartner,
        worldState: room.worldState,
      });

      broadcastRoom(room, { type: 'partner_joined', partner: snapshot }, playerId);
      return;
    }

    if (!activeRoom || !activeMember) return;

    switch (msg.type) {
      case 'state_update': {
        activeMember.snapshot = {
          ...activeMember.snapshot,
          ...msg.snapshot,
          id: activeMember.id,
          character: activeMember.character,
        };
        broadcastRoom(
          activeRoom,
          { type: 'state_update', snapshot: activeMember.snapshot },
          activeMember.id,
        );
        break;
      }
      case 'outfit_update': {
        activeMember.snapshot.outfit = msg.outfit;
        broadcastRoom(
          activeRoom,
          {
            type: 'outfit_update',
            playerId: activeMember.id,
            character: activeMember.character,
            outfit: msg.outfit,
          },
          activeMember.id,
        );
        break;
      }
      case 'swap_character': {
        const taken = Array.from(activeRoom.members.values()).some(
          (m) => m.id !== activeMember?.id && m.character === msg.character,
        );
        if (taken) return;
        activeMember.character = msg.character;
        activeMember.snapshot.character = msg.character;
        if (msg.outfit) activeMember.snapshot.outfit = msg.outfit;
        broadcastRoom(activeRoom, {
          type: 'character_swapped',
          playerId: activeMember.id,
          character: msg.character,
          outfit: activeMember.snapshot.outfit,
        });
        break;
      }
      case 'power_cast': {
        const now = Date.now();
        const combo =
          msg.event.combo ??
          detectCombo(activeRoom, msg.event.power, activeMember.character, msg.event.dir, now);
        const fullEvent: PowerCastEvent = {
          ...msg.event,
          caster: activeMember.character,
          combo,
          timestamp: now,
        };
        applyWorldMutation(activeRoom, fullEvent);
        broadcastRoom(activeRoom, {
          type: 'power_cast',
          event: fullEvent,
          worldState: activeRoom.worldState,
        });
        break;
      }
      case 'emote': {
        broadcastRoom(
          activeRoom,
          {
            type: 'emote',
            playerId: activeMember.id,
            character: activeMember.character,
            emoji: msg.emoji,
          },
          activeMember.id,
        );
        break;
      }
      case 'world_reset': {
        activeRoom.worldState = {
          ...createInitialWorldState(),
          resetEpoch: activeRoom.worldState.resetEpoch + 1,
        };
        activeRoom.recentCasts = [];
        broadcastRoom(activeRoom, {
          type: 'world_sync',
          worldState: activeRoom.worldState,
        });
        break;
      }
    }
  });

  ws.on('close', () => {
    if (!activeRoom || !activeMember) return;
    activeRoom.members.delete(activeMember.id);
    broadcastRoom(activeRoom, {
      type: 'partner_left',
      playerId: activeMember.id,
      character: activeMember.character,
    });
    if (activeRoom.members.size === 0) {
      rooms.delete(activeRoom.code);
    }
    activeRoom = null;
    activeMember = null;
  });
});

const defaultPort = process.env.NODE_ENV === 'production' ? 3000 : 3001;
const port = Number(process.env.PORT || defaultPort);

server.listen(port, () => {
  console.log(`[walk-server] listening on http://localhost:${port} (ws path /ws)`);
});
