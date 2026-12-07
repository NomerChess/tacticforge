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