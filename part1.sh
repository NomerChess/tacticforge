#!/bin/bash
# TacticForge — ЧАСТЬ 1/2: очистка шаблона, сервер и воркер бота. Запускать из корня проекта.
echo '== Часть 1/2: очистка шаблона =='
rm -rf src/App.css src/assets public/vite.svg eslint.config.js .eslintrc.cjs README.md package-lock.json
mkdir -p server src/engine
mkdir -p "$(dirname server/package.json)"
cat << 'EOF' > server/package.json
{
  "name": "tacticforge-server",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "description": "TacticForge: Node.js + Express + Socket.io multiplayer chess server",
  "engines": { "node": ">=18.17" },
  "scripts": {
    "dev": "tsx watch index.ts",
    "start": "tsx index.ts"
  },
  "dependencies": {
    "chess.js": "^1.0.0",
    "cors": "^2.8.5",
    "express": "^4.19.2",
    "socket.io": "^4.7.5"
  },
  "devDependencies": {
    "@types/cors": "^2.8.17",
    "@types/express": "^4.17.21",
    "@types/node": "^20.14.0",
    "tsx": "^4.16.0",
    "typescript": "^5.5.0"
  }
}
EOF
mkdir -p "$(dirname server/index.ts)"
cat << 'EOF' > server/index.ts
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Server, type Socket } from 'socket.io';
import { Chess, type Color } from 'chess.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
const ORIGIN = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173';
const DATA_FILE = process.env.DATA_FILE ?? path.join(__dirname, 'data', 'players.json');
const RECONNECT_MS = 30_000; // сколько ждём вернувшегося игрока до технического поражения
const ROOM_TTL_MS = 15 * 60_000;
const FINISHED_TTL_MS = 10 * 60_000;
type Cat = 'bullet' | 'blitz' | 'rapid';
const TCS = {
  '60+0': { base: 60, inc: 0, cat: 'bullet' as Cat },
  '180+2': { base: 180, inc: 2, cat: 'blitz' as Cat },
  '600+0': { base: 600, inc: 0, cat: 'rapid' as Cat },
};
type TcKey = keyof typeof TCS;
const CATS: Cat[] = ['bullet', 'blitz', 'rapid'];
interface Player {
  id: string;
  name: string;
  ratings: Record<Cat, number>;
  games: Record<Cat, number>;
}
interface Game {
  id: string;
  tc: TcKey;
  rated: boolean;
  chess: Chess;
  white: string;
  black: string;
  clock: { w: number; b: number }; // мс на момент turnStart
  incMs: number;
  turnStart: number;
  flagTimer: NodeJS.Timeout | null;
  dc: { w: NodeJS.Timeout | null; b: NodeJS.Timeout | null };
  drawOffer: Color | null;
  lastOffer: { w: number; b: number }; // ply последнего предложения (анти-спам)
  start: { w: number; b: number }; // рейтинги в начале партии
  over: boolean;
  result: string | null;
  reason: string | null;
  ratings: { white: { old: number; new: number }; black: { old: number; new: number } } | null;
  pgn: string | null;
}
interface QueueEntry { pid: string; tc: TcKey; since: number }
interface Room { id: string; tc: TcKey; host: string; hostColor: Color | 'r'; created: number }
const players = new Map<string, Player>();
const games = new Map<string, Game>();
const playerGame = new Map<string, string>(); // playerId → gameId активной партии
const conns = new Map<string, number>(); // playerId → число открытых сокетов
const rooms = new Map<string, Room>();
let queue: QueueEntry[] = [];
type Ack = (res: unknown) => void;
const noop: Ack = () => {};
const ackOf = (a: unknown): Ack => (typeof a === 'function' ? (a as Ack) : noop);
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const isTc = (x: unknown): x is TcKey =>
  typeof x === 'string' && Object.prototype.hasOwnProperty.call(TCS, x);
const SQ = /^[a-h][1-8]$/;
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');
const colorOf = (g: Game, pid: string): Color | null => (g.white === pid ? 'w' : g.black === pid ? 'b' : null);
const pOf = (pid: string) => players.get(pid)!;
function cleanName(x: unknown): string {
  if (typeof x !== 'string') return '';
  return x.replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 20);
}
function loadPlayers() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as Player[];
    for (const p of raw) players.set(p.id, p);
    console.log(`Загружено игроков: ${players.size}`);
  } catch {
    /* файла ещё нет — это нормально */
  }
}
let saveTimer: NodeJS.Timeout | undefined;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = undefined; flushSave(); }, 2000);
}
function flushSave() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify([...players.values()]));
  } catch (e) {
    console.error('Не удалось сохранить игроков', e);
  }
}
const kFactor = (games: number, r: number) => (games < 30 ? 40 : r >= 2400 ? 10 : 20);
const newRating = (r: number, opp: number, score: number, games: number) =>
  Math.max(100, Math.round(r + kFactor(games, r) * (score - 1 / (1 + 10 ** ((opp - r) / 400)))));
const app = express();
app.use(cors({ origin: ORIGIN }));
app.get('/health', (_req, res) => res.json({ ok: true, games: games.size, queue: queue.length }));
app.get('/api/leaderboard/:cat', (req, res) => {
  const cat = req.params.cat as Cat;
  if (!CATS.includes(cat)) { res.status(400).json({ error: 'BAD_CATEGORY' }); return; }
  const top = [...players.values()]
    .filter((p) => p.games[cat] > 0)
    .sort((a, b) => b.ratings[cat] - a.ratings[cat])
    .slice(0, 20)
    .map((p) => ({ name: p.name, rating: p.ratings[cat], games: p.games[cat] }));
  res.json(top);
});
const dist = path.resolve(__dirname, '../dist'); // собранный фронтенд (если есть)
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: ORIGIN } });
io.use((socket, next) => {
  const a = socket.handshake.auth as Record<string, unknown>;
  const id = typeof a?.playerId === 'string' && /^[\w-]{16,64}$/.test(a.playerId) ? a.playerId : null;
  if (!id) return next(new Error('INVALID_PLAYER_ID'));
  const name = cleanName(a.name);
  let p = players.get(id);
  if (!p) {
    p = {
      id,
      name: name || `Гость${id.slice(0, 4)}`,
      ratings: { bullet: 1200, blitz: 1200, rapid: 1200 },
      games: { bullet: 0, blitz: 0, rapid: 0 },
    };
    players.set(id, p);
    scheduleSave();
  } else if (name && name !== p.name) {
    p.name = name;
    scheduleSave();
  }
  socket.data.playerId = id;
  next();
});
function snap(g: Game) {
  if (g.over) return { w: Math.max(0, Math.round(g.clock.w)), b: Math.max(0, Math.round(g.clock.b)) };
  const el = Date.now() - g.turnStart;
  const t = g.chess.turn();
  return {
    w: Math.max(0, Math.round(g.clock.w - (t === 'w' ? el : 0))),
    b: Math.max(0, Math.round(g.clock.b - (t === 'b' ? el : 0))),
  };
}
function view(g: Game, pid: string) {
  return {
    gameId: g.id,
    tc: g.tc,
    rated: g.rated,
    color: colorOf(g, pid),
    white: { name: pOf(g.white).name, rating: g.start.w },
    black: { name: pOf(g.black).name, rating: g.start.b },
    fen: g.chess.fen(),
    moves: g.chess.history(),
    turn: g.chess.turn(),
    clock: snap(g),
    serverTime: Date.now(),
    drawOffer: g.drawOffer,
    over: g.over,
    result: g.result,
    reason: g.reason,
    ratings: g.ratings,
    pgn: g.pgn,
  };
}
/** Может ли сторона теоретически поставить мат (для ничьей при падении флажка). */
function canMate(ch: Chess, color: Color): boolean {
  let minors = 0;
  for (const row of ch.board())
    for (const sq of row) {
      if (!sq || sq.color !== color) continue;
      if (sq.type === 'p' || sq.type === 'r' || sq.type === 'q') return true;
      if (sq.type === 'b' || sq.type === 'n') minors++;
    }
  return minors >= 2;
}
function armFlag(g: Game) {
  if (g.flagTimer) clearTimeout(g.flagTimer);
  const t = g.chess.turn();
  const left = g.clock[t] - (Date.now() - g.turnStart);
  g.flagTimer = setTimeout(() => onFlag(g, t), Math.max(0, left) + 25);
}
function onFlag(g: Game, loser: Color) {
  if (g.over) return;
  const left = g.clock[loser] - (Date.now() - g.turnStart);
  if (left > 50) { armFlag(g); return; }
  g.clock[loser] = 0;
  const winner = other(loser);
  if (!canMate(g.chess, winner)) finish(g, '1/2-1/2', 'timeout vs insufficient material');
  else finish(g, winner === 'w' ? '1-0' : '0-1', 'timeout');
}
function clearDc(g: Game, c: Color) {
  const t = g.dc[c];
  if (t) { clearTimeout(t); g.dc[c] = null; }
}
function finish(g: Game, result: '1-0' | '0-1' | '1/2-1/2', reason: string): true {
  if (g.over) return true;
  g.over = true;
  g.result = result;
  g.reason = reason;
  if (g.flagTimer) clearTimeout(g.flagTimer);
  clearDc(g, 'w');
  clearDc(g, 'b');
  g.drawOffer = null;
  const snapClock = snap(g);
  g.clock.w = snapClock.w;
  g.clock.b = snapClock.b;
  const w = pOf(g.white);
  const b = pOf(g.black);
  const cat = TCS[g.tc].cat;
  if (g.rated) {
    const rw = w.ratings[cat], rb = b.ratings[cat];
    const sw = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
    const nw = newRating(rw, rb, sw, w.games[cat]);
    const nb = newRating(rb, rw, 1 - sw, b.games[cat]);
    w.ratings[cat] = nw; b.ratings[cat] = nb;
    w.games[cat]++; b.games[cat]++;
    g.ratings = { white: { old: rw, new: nw }, black: { old: rb, new: nb } };
    scheduleSave();
  }
  g.chess.header(
    'Event', 'TacticForge', 'Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    'White', w.name, 'Black', b.name, 'Result', result,
    'TimeControl', `${TCS[g.tc].base}+${TCS[g.tc].inc}`, 'Termination', reason,
  );
  g.pgn = g.chess.pgn();
  io.to(`game:${g.id}`).emit('game:over', {
    gameId: g.id, result, reason, ratings: g.ratings, pgn: g.pgn, clock: snapClock,
  });
  playerGame.delete(g.white);
  playerGame.delete(g.black);
  setTimeout(() => {
    games.delete(g.id);
    io.in(`game:${g.id}`).socketsLeave(`game:${g.id}`);
  }, FINISHED_TTL_MS).unref();
  return true;
}
/** Проверка окончания партии после хода. Возвращает true, если партия закончена. */
function checkEnd(g: Game, mover: Color): boolean {
  const c = g.chess;
  if (c.isCheckmate()) return finish(g, mover === 'w' ? '1-0' : '0-1', 'checkmate');
  if (c.isStalemate()) return finish(g, '1/2-1/2', 'stalemate');
  if (c.isInsufficientMaterial()) return finish(g, '1/2-1/2', 'insufficient material');
  if (c.isThreefoldRepetition()) return finish(g, '1/2-1/2', 'threefold repetition');
  if (c.isDraw()) return finish(g, '1/2-1/2', 'fifty-move rule');
  return false;
}
function removeFromQueues(pid: string) {
  queue = queue.filter((e) => e.pid !== pid);
}
function startGame(p1: string, p2: string, tc: TcKey, rated: boolean, p1Color?: Color): Game {
  const c1: Color = p1Color ?? (Math.random() < 0.5 ? 'w' : 'b');
  const white = c1 === 'w' ? p1 : p2;
  const black = c1 === 'w' ? p2 : p1;
  const cfg = TCS[tc];
  const id = randomBytes(6).toString('base64url');
  const g: Game = {
    id, tc, rated, chess: new Chess(), white, black,
    clock: { w: cfg.base * 1000, b: cfg.base * 1000 },
    incMs: cfg.inc * 1000, turnStart: Date.now(),
    flagTimer: null, dc: { w: null, b: null },
    drawOffer: null, lastOffer: { w: -99, b: -99 },
    start: { w: pOf(white).ratings[cfg.cat], b: pOf(black).ratings[cfg.cat] },
    over: false, result: null, reason: null, ratings: null, pgn: null,
  };
  games.set(id, g);
  playerGame.set(white, id);
  playerGame.set(black, id);
  for (const pid of [white, black]) {
    removeFromQueues(pid);
    for (const [rid, r] of rooms) if (r.host === pid) rooms.delete(rid);
    io.in(`p:${pid}`).socketsJoin(`game:${id}`);
  }
  armFlag(g);
  for (const pid of [white, black]) io.to(`p:${pid}`).emit('game:start', view(g, pid));
  return g;
}
function tryMatch() {
  const now = Date.now();
  const win = (e: QueueEntry) => 100 + Math.floor((now - e.since) / 5000) * 50; // окно расширяется со временем
  for (const tc of Object.keys(TCS) as TcKey[]) {
    const cat = TCS[tc].cat;
    const list = queue.filter((e) => e.tc === tc).sort((a, b) => a.since - b.since);
    const used = new Set<string>();
    for (const a of list) {
      if (used.has(a.pid)) continue;
      const ra = pOf(a.pid).ratings[cat];
      const b = list.find(
        (x) =>
          x !== a && !used.has(x.pid) && x.pid !== a.pid &&
          Math.abs(pOf(x.pid).ratings[cat] - ra) <= Math.max(win(a), win(x)),
      );
      if (!b) continue;
      used.add(a.pid);
      used.add(b.pid);
      startGame(a.pid, b.pid, tc, true);
    }
  }
}
setInterval(() => {
  tryMatch();
  const now = Date.now();
  for (const e of queue)
    io.to(`p:${e.pid}`).emit('queue:status', { tc: e.tc, waitedSec: Math.floor((now - e.since) / 1000) });
  for (const [id, r] of rooms) if (now - r.created > ROOM_TTL_MS) rooms.delete(id);
}, 1000).unref();
io.on('connection', (socket: Socket) => {
  const pid = socket.data.playerId as string;
  const me = pOf(pid);
  let tokens = 20;
  let lastRefill = Date.now();
  socket.use((_ev, next) => {
    const n = Date.now();
    tokens = Math.min(20, tokens + (n - lastRefill) / 100);
    lastRefill = n;
    if (tokens < 1) return next(new Error('RATE_LIMIT'));
    tokens--;
    next();
  });
  socket.join(`p:${pid}`);
  conns.set(pid, (conns.get(pid) ?? 0) + 1);
  socket.emit('auth:ok', { player: { id: me.id, name: me.name, ratings: me.ratings, games: me.games } });
  const activeId = playerGame.get(pid);
  const active = activeId ? games.get(activeId) : undefined;
  if (active && !active.over) {
    const c = colorOf(active, pid)!;
    socket.join(`game:${active.id}`);
    clearDc(active, c);
    io.to(`game:${active.id}`).emit('game:opponent', { gameId: active.id, color: c, connected: true });
    socket.emit('game:state', view(active, pid));
  }
  socket.on('queue:join', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    if (!isObj(p) || !isTc(p.tc)) return done({ ok: false, error: 'BAD_TC' });
    if (playerGame.has(pid)) return done({ ok: false, error: 'ALREADY_IN_GAME' });
    removeFromQueues(pid);
    queue.push({ pid, tc: p.tc, since: Date.now() });
    done({ ok: true, tc: p.tc });
    tryMatch();
  });
  socket.on('queue:leave', (_p: unknown, ack?: unknown) => {
    removeFromQueues(pid);
    ackOf(ack)({ ok: true });
  });
  socket.on('room:create', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    if (!isObj(p) || !isTc(p.tc)) return done({ ok: false, error: 'BAD_TC' });
    const color = p.color === 'w' || p.color === 'b' || p.color === 'r' ? p.color : 'r';
    if (playerGame.has(pid)) return done({ ok: false, error: 'ALREADY_IN_GAME' });
    removeFromQueues(pid);
    for (const [rid, r] of rooms) if (r.host === pid) rooms.delete(rid);
    const id = randomBytes(4).toString('base64url');
    rooms.set(id, { id, tc: p.tc, host: pid, hostColor: color, created: Date.now() });
    done({ ok: true, roomId: id, path: `/g/${id}` });
  });
  socket.on('room:info', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = isObj(p) && typeof p.roomId === 'string' ? rooms.get(p.roomId) : undefined;
    if (!r) return done({ ok: false, error: 'ROOM_NOT_FOUND' });
    done({ ok: true, tc: r.tc, hostName: pOf(r.host).name, hostColor: r.hostColor });
  });
  socket.on('room:join', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = isObj(p) && typeof p.roomId === 'string' ? rooms.get(p.roomId) : undefined;
    if (!r) return done({ ok: false, error: 'ROOM_NOT_FOUND' });
    if (r.host === pid) return done({ ok: false, error: 'OWN_ROOM' });
    if (playerGame.has(pid) || playerGame.has(r.host)) return done({ ok: false, error: 'ALREADY_IN_GAME' });
    if (!conns.get(r.host)) { rooms.delete(r.id); return done({ ok: false, error: 'HOST_OFFLINE' }); }
    rooms.delete(r.id);
    const hostColor: Color | undefined = r.hostColor === 'r' ? undefined : r.hostColor;
    const g = startGame(r.host, pid, r.tc, false, hostColor); // дружеские партии не влияют на рейтинг
    done({ ok: true, gameId: g.id });
  });
  socket.on('room:cancel', (_p: unknown, ack?: unknown) => {
    for (const [rid, r] of rooms) if (r.host === pid) rooms.delete(rid);
    ackOf(ack)({ ok: true });
  });
  const getGame = (p: unknown): { g: Game; color: Color } | string => {
    if (!isObj(p) || typeof p.gameId !== 'string') return 'BAD_PAYLOAD';
    const g = games.get(p.gameId);
    if (!g) return 'GAME_NOT_FOUND';
    const color = colorOf(g, pid);
    if (!color) return 'FORBIDDEN';
    return { g, color };
  };
  socket.on('game:sync', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = getGame(p);
    if (typeof r === 'string') return done({ ok: false, error: r });
    socket.join(`game:${r.g.id}`);
    done({ ok: true, state: view(r.g, pid) });
  });
  socket.on('game:move', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = getGame(p);
    if (typeof r === 'string') return done({ ok: false, error: r });
    const { g, color } = r;
    const m = p as Record<string, unknown>;
    if (g.over) return done({ ok: false, error: 'GAME_OVER' });
    if (typeof m.from !== 'string' || typeof m.to !== 'string' || !SQ.test(m.from) || !SQ.test(m.to))
      return done({ ok: false, error: 'BAD_SQUARE' });
    if (m.promotion !== undefined && !(typeof m.promotion === 'string' && /^[qrbn]$/.test(m.promotion)))
      return done({ ok: false, error: 'BAD_PROMOTION' });
    if (g.chess.turn() !== color) return done({ ok: false, error: 'NOT_YOUR_TURN' });
    const now = Date.now();
    const left = g.clock[color] - (now - g.turnStart);
    if (left <= 0) { onFlag(g, color); return done({ ok: false, error: 'FLAGGED' }); }
    let mv;
    try {
      mv = g.chess.move({ from: m.from, to: m.to, promotion: m.promotion as string | undefined });
    } catch {
      return done({ ok: false, error: 'ILLEGAL_MOVE' }); // сервер отклоняет любой нелегальный ход
    }
    g.clock[color] = left + g.incMs;
    g.turnStart = now;
    if (g.drawOffer && g.drawOffer !== color) {
      g.drawOffer = null; // продолжение игры = отказ от ничьей
      io.to(`game:${g.id}`).emit('game:draw:declined', { gameId: g.id });
    }
    io.to(`game:${g.id}`).emit('game:move', {
      gameId: g.id, from: mv.from, to: mv.to, san: mv.san, promotion: mv.promotion,
      captured: mv.captured, flags: mv.flags, fen: g.chess.fen(), turn: g.chess.turn(),
      check: g.chess.inCheck(), clock: snap(g), serverTime: now,
    });
    done({ ok: true });
    if (!checkEnd(g, color)) armFlag(g);
  });
  socket.on('game:resign', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = getGame(p);
    if (typeof r === 'string') return done({ ok: false, error: r });
    if (r.g.over) return done({ ok: false, error: 'GAME_OVER' });
    finish(r.g, r.color === 'w' ? '0-1' : '1-0', 'resignation');
    done({ ok: true });
  });
  socket.on('game:draw:offer', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = getGame(p);
    if (typeof r === 'string') return done({ ok: false, error: r });
    const { g, color } = r;
    if (g.over) return done({ ok: false, error: 'GAME_OVER' });
    const ply = g.chess.history().length;
    if (g.drawOffer) return done({ ok: false, error: 'OFFER_PENDING' });
    if (ply - g.lastOffer[color] < 2) return done({ ok: false, error: 'OFFER_TOO_SOON' });
    g.drawOffer = color;
    g.lastOffer[color] = ply;
    io.to(`p:${color === 'w' ? g.black : g.white}`).emit('game:draw:offered', { gameId: g.id });
    done({ ok: true });
  });
  socket.on('game:draw:accept', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = getGame(p);
    if (typeof r === 'string') return done({ ok: false, error: r });
    const { g, color } = r;
    if (g.over || !g.drawOffer || g.drawOffer === color) return done({ ok: false, error: 'NO_OFFER' });
    finish(g, '1/2-1/2', 'agreement');
    done({ ok: true });
  });
  socket.on('game:draw:decline', (p: unknown, ack?: unknown) => {
    const done = ackOf(ack);
    const r = getGame(p);
    if (typeof r === 'string') return done({ ok: false, error: r });
    const { g, color } = r;
    if (g.over || !g.drawOffer || g.drawOffer === color) return done({ ok: false, error: 'NO_OFFER' });
    g.drawOffer = null;
    io.to(`game:${g.id}`).emit('game:draw:declined', { gameId: g.id });
    done({ ok: true });
  });
  socket.on('disconnect', () => {
    const n = (conns.get(pid) ?? 1) - 1;
    if (n > 0) { conns.set(pid, n); return; } // открыта другая вкладка
    conns.delete(pid);
    removeFromQueues(pid);
    for (const [rid, r] of rooms) if (r.host === pid) rooms.delete(rid);
    const gid = playerGame.get(pid);
    const g = gid ? games.get(gid) : undefined;
    if (g && !g.over) {
      const c = colorOf(g, pid)!;
      io.to(`game:${g.id}`).emit('game:opponent', { gameId: g.id, color: c, connected: false, graceMs: RECONNECT_MS });
      clearDc(g, c);
      g.dc[c] = setTimeout(() => finish(g, c === 'w' ? '0-1' : '1-0', 'abandonment'), RECONNECT_MS);
    }
  });
});
loadPlayers();
server.listen(PORT, () => console.log(`TacticForge server: http://localhost:${PORT} (CORS: ${ORIGIN})`));
function shutdown() {
  flushSave();
  io.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
EOF
mkdir -p "$(dirname src/engine/search.worker.ts)"
cat << 'EOF' > src/engine/search.worker.ts
import { Chess } from 'chess.js';
export interface SearchRequest {
  type: 'search';
  id: number;
  fen: string;
  level?: number; // 0..5, см. LEVELS (по умолчанию 2)
  depth?: number; // переопределить глубину
  timeMs?: number; // переопределить лимит времени
  useBook?: boolean; // false — отключить дебютную книгу
}
export type WorkerMessage =
  | { type: 'ready' }
  | { type: 'info'; id: number; depth: number; cp: number; nodes: number; best: string }
  | {
      type: 'result'; id: number; from: string; to: string; promotion?: string; san: string;
      cp: number; depth: number; nodes: number; ms: number; book: boolean;
    }
  | { type: 'error'; id: number; message: string };
const ctx = self as unknown as {
  postMessage(m: WorkerMessage): void;
  onmessage: ((e: MessageEvent<SearchRequest>) => void) | null;
};
interface Level { elo: number; depth: number; timeMs: number; noise: number; blunder: number; book: number }
const LEVELS: Level[] = [
  { elo: 400, depth: 1, timeMs: 300, noise: 350, blunder: 0.35, book: 0.3 },
  { elo: 800, depth: 2, timeMs: 500, noise: 150, blunder: 0.12, book: 0.5 },
  { elo: 1200, depth: 3, timeMs: 900, noise: 60, blunder: 0.04, book: 0.7 },
  { elo: 1600, depth: 4, timeMs: 1500, noise: 20, blunder: 0, book: 0.9 },
  { elo: 2000, depth: 6, timeMs: 3000, noise: 0, blunder: 0, book: 1 },
  { elo: 2200, depth: 8, timeMs: 6000, noise: 0, blunder: 0, book: 1 },
];
const BOOK_LINES: [number, string][] = [
  [4, 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O'], // Испанская партия
  [4, 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O'], // Итальянская партия
  [3, 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4 Ba6'], // Шотландская партия
  [3, 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7'], // Защита Петрова
  [4, 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7'], // Сицилианская, Найдорф
  [3, 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O Nf3 c5'], // Французская защита
  [3, 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7'], // Каро-Канн
  [2, 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6'], // Скандинавская защита
  [2, 'e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3 Na6'], // Защита Пирца
  [4, 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6'], // Ферзевый гамбит отказанный
  [3, 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4'], // Славянская защита
  [3, 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5'], // Староиндийская защита
  [2, 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Be3 Qa5'], // Защита Грюнфельда
  [3, 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6'], // Защита Нимцовича
  [3, 'd4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O'], // Лондонская система
  [2, 'd4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6'], // Голландская защита
  [3, 'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7'], // Английское начало
  [2, 'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3 O-O Nbd2 c5'], // Дебют Рети
];
const posKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');
const book = new Map<string, Map<string, number>>();
(function buildBook() {
  for (const [w, line] of BOOK_LINES) {
    const c = new Chess();
    for (const san of line.split(' ')) {
      const k = posKey(c.fen());
      let m = book.get(k);
      if (!m) { m = new Map(); book.set(k, m); }
      m.set(san, (m.get(san) ?? 0) + w);
      try { c.move(san); } catch { break; } // защита от опечатки в линии
    }
  }
})();
/** Возвращает ход из книги (SAN) или null. Работает только в первых ~14 ходах. */
function bookMove(game: Chess): string | null {
  const full = Number(game.fen().split(' ')[5] ?? 99);
  if (full > 14) return null;
  const options = book.get(posKey(game.fen()));
  if (!options) return null;
  let total = 0;
  for (const w of options.values()) total += w;
  let r = Math.random() * total;
  for (const [san, w] of options) { r -= w; if (r <= 0) return san; }
  return null;
}
const INF = 1_000_000, MATE = 100_000, MAXP = 64;
const VAL = [0, 100, 320, 330, 500, 900, 20000];
const KN = [-33, -31, -18, -14, 14, 18, 31, 33];
const KG = [-17, -16, -15, -1, 1, 15, 16, 17];
const BD = [-17, -15, 15, 17];
const RD = [-16, -1, 1, 16];
const B = new Int8Array(128);
const ks = [4, 116]; // позиции королей: [белый, чёрный]
let side = 1; // 1 — ход белых, −1 — чёрных
let cas = 0; // права рокировки: 1 = K, 2 = Q, 4 = k, 8 = q
let ep = -1; // клетка взятия на проходе
let half = 0; // счётчик правила 50 ходов
const CR = new Int8Array(128).fill(15);
CR[4] = 12; CR[0] = 13; CR[7] = 14; CR[116] = 3; CR[112] = 7; CR[119] = 11;
const sM = new Int32Array(MAXP * 4 + 512), sCap = new Int8Array(MAXP * 4 + 512);
const sEp = new Int16Array(MAXP * 4 + 512), sCas = new Int8Array(MAXP * 4 + 512), sHalf = new Int16Array(MAXP * 4 + 512);
let sp = 0;
const mk = (from: number, to: number, promo: number, fl: number) => from | (to << 7) | (promo << 14) | (fl << 17);
function loadFen(fen: string) {
  B.fill(0);
  const [pos, stm, cs, eps, hm] = fen.split(' ');
  let r = 7, f = 0;
  for (const ch of pos) {
    if (ch === '/') { r--; f = 0; }
    else if (ch >= '1' && ch <= '8') f += +ch;
    else {
      const lower = ch.toLowerCase();
      const t = 'pnbrqk'.indexOf(lower) + 1;
      const sq = r * 16 + f;
      B[sq] = ch === lower ? -t : t;
      if (t === 6) ks[ch === lower ? 1 : 0] = sq;
      f++;
    }
  }
  side = stm === 'w' ? 1 : -1;
  cas = (cs.includes('K') ? 1 : 0) | (cs.includes('Q') ? 2 : 0) | (cs.includes('k') ? 4 : 0) | (cs.includes('q') ? 8 : 0);
  ep = eps && eps !== '-' ? (eps.charCodeAt(1) - 49) * 16 + (eps.charCodeAt(0) - 97) : -1;
  half = Number(hm) || 0;
  sp = 0;
}
/** Атакована ли клетка sq фигурами стороны by (1 или −1). */
function attacked(sq: number, by: number): boolean {
  let s: number;
  if (by === 1) {
    s = sq - 15; if (!(s & 0x88) && B[s] === 1) return true;
    s = sq - 17; if (!(s & 0x88) && B[s] === 1) return true;
  } else {
    s = sq + 15; if (!(s & 0x88) && B[s] === -1) return true;
    s = sq + 17; if (!(s & 0x88) && B[s] === -1) return true;
  }
  for (let i = 0; i < 8; i++) {
    s = sq + KN[i]; if (!(s & 0x88) && B[s] === 2 * by) return true;
    s = sq + KG[i]; if (!(s & 0x88) && B[s] === 6 * by) return true;
  }
  for (let i = 0; i < 4; i++) {
    const d = BD[i];
    s = sq + d;
    while (!(s & 0x88)) {
      const p = B[s];
      if (p !== 0) { if (p === 3 * by || p === 5 * by) return true; break; }
      s += d;
    }
  }
  for (let i = 0; i < 4; i++) {
    const d = RD[i];
    s = sq + d;
    while (!(s & 0x88)) {
      const p = B[s];
      if (p !== 0) { if (p === 4 * by || p === 5 * by) return true; break; }
      s += d;
    }
  }
  return false;
}
/** Генерация псевдолегальных ходов. capsOnly — только взятия и превращение в ферзя. */
function gen(buf: Int32Array, capsOnly: boolean): number {
  let n = 0;
  const s = side;
  for (let from = 0; from < 128; from++) {
    if (from & 0x88) { from += 7; continue; }
    const p = B[from];
    if (p === 0 || (p > 0 ? 1 : -1) !== s) continue;
    const t = p * s;
    if (t === 1) {
      const fwd = s === 1 ? 16 : -16, rank = from >> 4;
      const promoRank = s === 1 ? 6 : 1, startRank = s === 1 ? 1 : 6;
      const to1 = from + fwd;
      if (B[to1] === 0) {
        if (rank === promoRank) {
          buf[n++] = mk(from, to1, 5, 0);
          if (!capsOnly) { buf[n++] = mk(from, to1, 4, 0); buf[n++] = mk(from, to1, 3, 0); buf[n++] = mk(from, to1, 2, 0); }
        } else if (!capsOnly) {
          buf[n++] = mk(from, to1, 0, 0);
          if (rank === startRank && B[to1 + fwd] === 0) buf[n++] = mk(from, to1 + fwd, 0, 1);
        }
      }
      for (let dc = -1; dc <= 1; dc += 2) {
        const to = to1 + dc;
        if (to & 0x88) continue;
        const c = B[to];
        if (c !== 0 && (c > 0 ? 1 : -1) !== s) {
          if (rank === promoRank) {
            buf[n++] = mk(from, to, 5, 0);
            if (!capsOnly) { buf[n++] = mk(from, to, 4, 0); buf[n++] = mk(from, to, 3, 0); buf[n++] = mk(from, to, 2, 0); }
          } else buf[n++] = mk(from, to, 0, 0);
        } else if (c === 0 && to === ep) buf[n++] = mk(from, to, 0, 2);
      }
    } else if (t === 2 || t === 6) {
      const D = t === 2 ? KN : KG;
      for (let i = 0; i < 8; i++) {
        const to = from + D[i];
        if (to & 0x88) continue;
        const c = B[to];
        if (c === 0) { if (!capsOnly) buf[n++] = mk(from, to, 0, 0); }
        else if ((c > 0 ? 1 : -1) !== s) buf[n++] = mk(from, to, 0, 0);
      }
      if (t === 6 && !capsOnly) {
        if (s === 1 && from === 4) {
          if ((cas & 1) && B[5] === 0 && B[6] === 0 && !attacked(4, -1) && !attacked(5, -1) && !attacked(6, -1)) buf[n++] = mk(4, 6, 0, 3);
          if ((cas & 2) && B[3] === 0 && B[2] === 0 && B[1] === 0 && !attacked(4, -1) && !attacked(3, -1) && !attacked(2, -1)) buf[n++] = mk(4, 2, 0, 4);
        } else if (s === -1 && from === 116) {
          if ((cas & 4) && B[117] === 0 && B[118] === 0 && !attacked(116, 1) && !attacked(117, 1) && !attacked(118, 1)) buf[n++] = mk(116, 118, 0, 3);
          if ((cas & 8) && B[115] === 0 && B[114] === 0 && B[113] === 0 && !attacked(116, 1) && !attacked(115, 1) && !attacked(114, 1)) buf[n++] = mk(116, 114, 0, 4);
        }
      }
    } else {
      const D = t === 3 ? BD : t === 4 ? RD : KG;
      for (let i = 0; i < D.length; i++) {
        const d = D[i];
        let to = from + d;
        while (!(to & 0x88)) {
          const c = B[to];
          if (c === 0) { if (!capsOnly) buf[n++] = mk(from, to, 0, 0); }
          else { if ((c > 0 ? 1 : -1) !== s) buf[n++] = mk(from, to, 0, 0); break; }
          to += d;
        }
      }
    }
  }
  return n;
}
function make(m: number) {
  const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = (m >> 17) & 7;
  const piece = B[from];
  const capSq = fl === 2 ? to + (side === 1 ? -16 : 16) : to;
  sM[sp] = m; sCap[sp] = B[capSq]; sEp[sp] = ep; sCas[sp] = cas; sHalf[sp] = half;
  const captured = B[capSq] !== 0;
  sp++;
  B[capSq] = 0;
  B[from] = 0;
  B[to] = promo ? side * promo : piece;
  if (fl === 3) { B[to - 1] = B[to + 1]; B[to + 1] = 0; }
  else if (fl === 4) { B[to + 1] = B[to - 2]; B[to - 2] = 0; }
  const at = piece < 0 ? -piece : piece;
  if (at === 6) ks[side === 1 ? 0 : 1] = to;
  cas &= CR[from] & CR[to];
  ep = fl === 1 ? (from + to) >> 1 : -1;
  half = at === 1 || captured ? 0 : half + 1;
  side = -side;
}
function unmake() {
  sp--;
  side = -side;
  const m = sM[sp], from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = (m >> 17) & 7;
  const moved = promo ? side : B[to];
  B[from] = moved;
  if (fl === 2) { B[to] = 0; B[to + (side === 1 ? -16 : 16)] = sCap[sp]; }
  else B[to] = sCap[sp];
  if (fl === 3) { B[to + 1] = B[to - 1]; B[to - 1] = 0; }
  else if (fl === 4) { B[to - 2] = B[to + 1]; B[to + 1] = 0; }
  if ((moved < 0 ? -moved : moved) === 6) ks[side === 1 ? 0 : 1] = from;
  ep = sEp[sp]; cas = sCas[sp]; half = sHalf[sp];
}
const PST_P = [
  0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
  0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
];
const PST_N = [
  -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
  -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50,
];
const PST_B = [
  -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
  -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20,
];
const PST_R = [
  0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0,
];
const PST_Q = [
  -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5,
  0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20,
];
const PST_KM = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20,
];
const PST_KE = [
  -50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30,
  -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50,
];
const PST = [PST_P, PST_P, PST_N, PST_B, PST_R, PST_Q]; // индекс = тип фигуры
/** Оценка с точки зрения стороны, которая ходит (в сотых долях пешки). */
function evaluate(): number {
  let score = 0, npm = 0, pawns = 0, wb = 0, bb = 0, wkm = 0, wke = 0, bkm = 0, bke = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = B[sq];
    if (p === 0) continue;
    const w = p > 0, t = w ? p : -p;
    const idx = w ? (7 - (sq >> 4)) * 8 + (sq & 7) : (sq >> 4) * 8 + (sq & 7);
    if (t === 6) {
      if (w) { wkm = PST_KM[idx]; wke = PST_KE[idx]; } else { bkm = PST_KM[idx]; bke = PST_KE[idx]; }
    } else {
      const v = VAL[t] + PST[t][idx];
      score += w ? v : -v;
      if (t === 1) pawns++;
      else { npm += VAL[t]; if (t === 3) { if (w) wb++; else bb++; } }
    }
  }
  if (pawns === 0 && npm <= 330) return 0; // голый король / король + лёгкая фигура — ничья
  const phase = Math.min(1, npm / 6400); // 1 — миттельшпиль, 0 — эндшпиль
  score += (wkm - bkm) * phase + (wke - bke) * (1 - phase);
  if (wb >= 2) score += 30;
  if (bb >= 2) score -= 30;
  return (side === 1 ? score : -score) + 8; // +8 — бонус права хода
}
const ABORT = { abort: true };
const MV: Int32Array[] = [], SC: Int32Array[] = [];
for (let i = 0; i < MAXP; i++) { MV.push(new Int32Array(256)); SC.push(new Int32Array(256)); }
const K1 = new Int32Array(MAXP), K2 = new Int32Array(MAXP);
const H = new Int32Array(128 * 128);
let nodes = 0, deadline = 0, rootD = 0;
const timeUp = () => rootD > 1 && performance.now() > deadline;
const absP = (p: number) => (p < 0 ? -p : p);
/** Оценки для упорядочивания ходов: ход из прошлой итерации > взятия (MVV-LVA) > превращения > killer > history. */
function scoreMoves(ply: number, n: number) {
  const buf = MV[ply], sc = SC[ply];
  for (let i = 0; i < n; i++) {
    const m = buf[i], from = m & 127, to = (m >> 7) & 127, fl = (m >> 17) & 7, pr = (m >> 14) & 7;
    const victim = fl === 2 ? 1 : absP(B[to]);
    if (victim) sc[i] = 100000 + VAL[victim] * 16 - absP(B[from]);
    else if (pr) sc[i] = 90000 + pr;
    else if (m === K1[ply]) sc[i] = 80000;
    else if (m === K2[ply]) sc[i] = 70000;
    else sc[i] = H[from * 128 + to];
  }
}
function pick(ply: number, i: number, n: number) {
  const buf = MV[ply], sc = SC[ply];
  let b = i;
  for (let j = i + 1; j < n; j++) if (sc[j] > sc[b]) b = j;
  if (b !== i) {
    const tm = buf[i]; buf[i] = buf[b]; buf[b] = tm;
    const ts = sc[i]; sc[i] = sc[b]; sc[b] = ts;
  }
}
function hasPieces(s: number): boolean {
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = B[sq] * s;
    if (p >= 2 && p <= 5) return true;
  }
  return false;
}
/** Поиск покоя: разбираем только взятия, чтобы не оценивать позицию посреди размена. */
function qs(alpha: number, beta: number, ply: number, qd: number): number {
  if ((++nodes & 2047) === 0 && timeUp()) throw ABORT;
  const stand = evaluate();
  if (stand >= beta || qd >= 6 || ply >= MAXP - 2) return stand;
  if (stand > alpha) alpha = stand;
  const n = gen(MV[ply], true);
  scoreMoves(ply, n);
  let best = stand;
  for (let i = 0; i < n; i++) {
    pick(ply, i, n);
    make(MV[ply][i]);
    if (attacked(ks[side === 1 ? 1 : 0], side)) { unmake(); continue; }
    const s = -qs(-beta, -alpha, ply + 1, qd + 1);
    unmake();
    if (s > best) { best = s; if (s > alpha) { alpha = s; if (alpha >= beta) break; } }
  }
  return best;
}
/** Negamax с alpha-beta отсечением (minimax в форме «максимизируют все»). */
function negamax(depth: number, alpha: number, beta: number, ply: number, allowNull: boolean): number {
  if ((++nodes & 2047) === 0 && timeUp()) throw ABORT;
  if (ply >= MAXP - 2) return evaluate();
  const inChk = attacked(ks[side === 1 ? 0 : 1], -side);
  if (inChk && ply < rootD + 6) depth++; // расширение при шахе
  if (depth <= 0) return qs(alpha, beta, ply, 0);
  if (half >= 100) return 0; // правило 50 ходов
  if (allowNull && depth >= 3 && !inChk && beta < MATE - 100 && hasPieces(side)) {
    const e = ep;
    ep = -1; side = -side;
    const s = -negamax(depth - 3, -beta, -beta + 1, ply + 1, false);
    side = -side; ep = e;
    if (s >= beta) return s;
  }
  const n = gen(MV[ply], false);
  scoreMoves(ply, n);
  let best = -INF, legal = 0;
  for (let i = 0; i < n; i++) {
    pick(ply, i, n);
    const m = MV[ply][i];
    const to = (m >> 7) & 127;
    const quiet = B[to] === 0 && ((m >> 17) & 7) !== 2 && ((m >> 14) & 7) === 0;
    make(m);
    if (attacked(ks[side === 1 ? 1 : 0], side)) { unmake(); continue; } // ход оставил своего короля под шахом
    legal++;
    const s = -negamax(depth - 1, -beta, -alpha, ply + 1, true);
    unmake();
    if (s > best) {
      best = s;
      if (s > alpha) {
        alpha = s;
        if (alpha >= beta) {
          if (quiet) {
            if (K1[ply] !== m) { K2[ply] = K1[ply]; K1[ply] = m; }
            const hi = (m & 127) * 128 + to;
            H[hi] = Math.min(60000, H[hi] + depth * depth);
          }
          break;
        }
      }
    }
  }
  if (legal === 0) return inChk ? -MATE + ply : 0; // мат или пат
  return best;
}
interface SearchOpts { depth: number; timeMs: number; noise: number; blunder: number }
interface RootResult { move: number; cp: number; depth: number; nodes: number }
const sqName = (sq: number) => 'abcdefgh'[sq & 7] + ((sq >> 4) + 1);
const uci = (m: number) => sqName(m & 127) + sqName((m >> 7) & 127) + ['', '', 'n', 'b', 'r', 'q'][(m >> 14) & 7];
function searchRoot(o: SearchOpts, id: number): RootResult | null {
  const start = performance.now();
  nodes = 0;
  K1.fill(0); K2.fill(0); H.fill(0);
  const rootSide = side;
  const n = gen(MV[0], false);
  let ordered: number[] = [];
  for (let i = 0; i < n; i++) {
    const m = MV[0][i];
    make(m);
    if (!attacked(ks[side === 1 ? 1 : 0], side)) ordered.push(m);
    unmake();
  }
  if (ordered.length === 0) return null;
  const rootOrder = (m: number) => {
    const to = (m >> 7) & 127;
    return (B[to] !== 0 ? VAL[absP(B[to])] * 16 - absP(B[m & 127]) : 0) + ((m >> 14) & 7) * 1000;
  };
  ordered.sort((a, b) => rootOrder(b) - rootOrder(a));
  let results: { m: number; s: number }[] = ordered.map((m) => ({ m, s: 0 }));
  let reached = 0;
  for (let d = 1; d <= o.depth; d++) {
    rootD = d;
    deadline = start + o.timeMs;
    const iter: { m: number; s: number }[] = [];
    let alpha = -INF;
    try {
      for (const m of ordered) {
        make(m);
        const s = -negamax(d - 1, -INF, o.noise > 0 ? INF : -alpha, 1, true);
        unmake();
        iter.push({ m, s });
        if (s > alpha) alpha = s;
      }
    } catch (e) {
      if (e !== ABORT) throw e;
      break; // время вышло — используем результат предыдущей полной итерации
    }
    iter.sort((a, b) => b.s - a.s);
    results = iter;
    reached = d;
    ordered = iter.map((x) => x.m);
    const cpNow = rootSide === 1 ? iter[0].s : -iter[0].s;
    ctx.postMessage({ type: 'info', id, depth: d, cp: cpNow, nodes, best: uci(iter[0].m) });
    if (Math.abs(iter[0].s) > MATE - 100) break; // мат найден
    if (performance.now() - start > o.timeMs * 0.45) break; // следующая итерация не успеет
  }
  const best = results[0];
  let chosen = best;
  if (Math.abs(best.s) < MATE - 100) {
    if (o.blunder > 0 && Math.random() < o.blunder) chosen = results[(Math.random() * results.length) | 0];
    else if (o.noise > 0) {
      const pool = results.filter((r) => r.s >= best.s - o.noise);
      chosen = pool[(Math.random() * pool.length) | 0];
    }
  }
  return { move: chosen.m, cp: rootSide === 1 ? best.s : -best.s, depth: reached, nodes };
}
function run(req: SearchRequest): WorkerMessage {
  const t0 = performance.now();
  const L = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, req.level ?? 2))];
  const game = new Chess(req.fen);
  if (game.isGameOver()) throw new Error('Game is already over');
  if (req.useBook !== false && Math.random() < L.book) {
    const san = bookMove(game);
    if (san) {
      try {
        const mv = game.move(san);
        return {
          type: 'result', id: req.id, from: mv.from, to: mv.to, promotion: mv.promotion, san: mv.san,
          cp: 0, depth: 0, nodes: 0, ms: Math.round(performance.now() - t0), book: true,
        };
      } catch { /* ход из книги не подошёл — считаем сами */ }
    }
  }
  loadFen(req.fen);
  const res = searchRoot(
    { depth: req.depth ?? L.depth, timeMs: req.timeMs ?? L.timeMs, noise: L.noise, blunder: L.blunder },
    req.id,
  );
  if (!res) throw new Error('No legal moves');
  const from = sqName(res.move & 127), to = sqName((res.move >> 7) & 127);
  const promotion = ['', '', 'n', 'b', 'r', 'q'][(res.move >> 14) & 7] || undefined;
  let mv;
  try {
    mv = game.move({ from, to, promotion });
  } catch {
    const all = game.moves({ verbose: true });
    const r = all[(Math.random() * all.length) | 0];
    mv = game.move({ from: r.from, to: r.to, promotion: r.promotion });
  }
  return {
    type: 'result', id: req.id, from: mv.from, to: mv.to, promotion: mv.promotion, san: mv.san,
    cp: res.cp, depth: res.depth, nodes: res.nodes, ms: Math.round(performance.now() - t0), book: false,
  };
}
ctx.onmessage = (e) => {
  const req = e.data;
  if (!req || req.type !== 'search') return;
  try {
    ctx.postMessage(run(req));
  } catch (err) {
    ctx.postMessage({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err) });
  }
};
ctx.postMessage({ type: 'ready' });
EOF
echo '== Часть 1/2 готова: server/ и src/engine/ записаны. Теперь запустите часть 2 =='
