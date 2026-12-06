import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { MSG } from '../shared/protocol.js';
import { initRapier } from './physics.js';
import { GameRoom } from './room.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = process.env.PORT || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm'
};

const httpServer = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  let filePath;
  if (cleanUrl === '/') filePath = path.join(ROOT, 'client', 'index.html');
  else if (cleanUrl.startsWith('/shared/')) filePath = path.join(ROOT, cleanUrl);
  else filePath = path.join(ROOT, 'client', cleanUrl);

  if (!path.resolve(filePath).startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(content);
  });
});

const io = new Server(httpServer, { cors: { origin: '*' } });
const rooms = new Map();
const socketRoom = new Map();

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? genCode() : code;
}

io.on('connection', (socket) => {
  socket.on(MSG.ROOM_CREATE, ({ name }) => {
    const code = genCode();
    const room = new GameRoom(code, io);
    rooms.set(code, room);
    room.addPlayer(socket, name);
    socketRoom.set(socket.id, code);
  });

  socket.on(MSG.ROOM_JOIN, ({ code, name }) => {
    const upper = String(code || '').trim().toUpperCase();
    const room = rooms.get(upper);
    if (!room) { socket.emit(MSG.ERROR, { message: `Комната ${upper} не найдена.` }); return; }
    if (!room.addPlayer(socket, name)) { socket.emit(MSG.ERROR, { message: 'Комната переполнена.' }); return; }
    socketRoom.set(socket.id, upper);
  });

  socket.on(MSG.LOBBY_SELECT_CLASS, ({ cls }) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (room) room.selectClass(socket.id, cls);
  });

  socket.on(MSG.LOBBY_DIFFICULTY, ({ difficulty }) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (room && room.hostId === socket.id) room.setDifficulty(difficulty);
  });

  socket.on(MSG.LOBBY_MODE, ({ mode }) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (room && room.hostId === socket.id) room.setGameMode(mode);
  });

  socket.on(MSG.LOBBY_READY, () => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (room) room.toggleReady(socket.id);
  });

  socket.on(MSG.LOBBY_START, () => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (!room) {
      socket.emit(MSG.ERROR, { message: 'Соединение с комнатой потеряно — обновите страницу (F5).' });
      return;
    }
    if (room.hostId === socket.id && room.phase === 'lobby') {
      try {
        room.startGame(false);
      } catch (err) {
        console.error('[startGame] ошибка запуска:', err);
        room.phase = 'lobby';
        socket.emit(MSG.ERROR, { message: `Ошибка запуска матча: ${err.message}` });
      }
    }
  });

  socket.on(MSG.RESTART, () => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (room && room.hostId === socket.id) {
      try {
        room.startGame(false);
      } catch (err) {
        console.error('[restart] ошибка перезапуска:', err);
        socket.emit(MSG.ERROR, { message: `Ошибка перезапуска: ${err.message}` });
      }
    }
  });

  socket.on(MSG.INPUT, (data) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (!room) return;
    try {
      room.handleInput(socket.id, data);
    } catch (err) {
      console.error('[INPUT] ошибка обработки:', err);
    }
  });

  socket.on(MSG.ACTION, (action) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (!room) return;
    try {
      room.handleAction(socket.id, action);
    } catch (err) {
      console.error('[ACTION] ошибка обработки:', err);
    }
  });

  socket.on(MSG.CHAT, ({ text }) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || !text) return;
    const p = room.players.get(socket.id);
    io.to(code).emit(MSG.CHAT_BROADCAST, { sender: p ? p.name : 'Игрок', text: String(text).slice(0, 140) });
  });

  socket.on(MSG.PING, (t) => socket.emit(MSG.PONG, t));

  socket.on('disconnect', () => {
    const code = socketRoom.get(socket.id);
    socketRoom.delete(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    room.removePlayer(socket.id);
    const anyHuman = [...room.players.values()].some((p) => !p.isBot);
    if (!anyHuman) {
      room.destroy();
      rooms.delete(code);
    }
  });
});

await initRapier();
httpServer.listen(PORT, () => {
  console.log(`[Medieval 4 Dead] Сервер запущен на http://localhost:${PORT}`);
});

// WHY: Предотвращаем падение всего процесса Render (502) при единичной неожиданной ошибке
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
