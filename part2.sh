#!/bin/bash
# TacticForge — ЧАСТЬ 2/2: фронтенд и установка пакетов. Запускать из корня проекта.
echo '== Часть 2/2: запись фронтенда =='
mkdir -p server src/engine
mkdir -p "$(dirname package.json)"
cat << 'EOF' > package.json
{
  "name": "tacticforge",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "concurrently -k -n server,client \"npm --prefix server run start\" \"vite --host\"",
    "dev": "npm run start",
    "client": "vite --host",
    "build": "vite build",
    "postinstall": "npm --prefix server install"
  },
  "dependencies": {
    "chess.js": "^1.0.0",
    "lucide-react": "^0.460.0",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "socket.io-client": "^4.7.5"
  },
  "devDependencies": {
    "@types/react": "^18.3.3",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.1",
    "autoprefixer": "^10.4.20",
    "concurrently": "^8.2.2",
    "postcss": "^8.4.41",
    "tailwindcss": "^3.4.10",
    "typescript": "^5.5.4",
    "vite": "^5.4.2"
  }
}
EOF
mkdir -p "$(dirname vite.config.ts)"
cat << 'EOF' > vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
export default defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [tailwindcss({ content: ['./index.html', './src/**/*.{ts,tsx}'] }), autoprefixer()],
    },
  },
  server: {
    host: true,
    proxy: { '/socket.io': { target: 'http://localhost:3001', ws: true, changeOrigin: true } },
  },
  worker: { format: 'es' },
});
EOF
mkdir -p "$(dirname index.html)"
cat << 'EOF' > index.html
<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#121417" />
    <title>TacticForge — шахматная платформа</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
EOF
mkdir -p "$(dirname src/main.tsx)"
cat << 'EOF' > src/main.tsx
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
createRoot(document.getElementById('root')!).render(<App />);
EOF
mkdir -p "$(dirname src/index.css)"
cat << 'EOF' > src/index.css
@tailwind base;
@tailwind components;
@tailwind utilities;
html, body, #root { min-height: 100%; }
body {
  margin: 0;
  background: #121417;
  color: #e5e7eb;
  font-family: "Trebuchet MS", "Segoe UI", system-ui, -apple-system, sans-serif;
  -webkit-tap-highlight-color: transparent;
  padding-top: env(safe-area-inset-top);
  padding-bottom: env(safe-area-inset-bottom);
}
button { touch-action: manipulation; }
EOF
mkdir -p "$(dirname src/App.tsx)"
cat << 'EOF' > src/App.tsx
import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowUpDown, BarChart3, Bot, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  Copy, Flag, Handshake, Lightbulb, Link2, Puzzle, Search, Share2, X,
} from 'lucide-react';
type Col = 'w' | 'b';
interface Over { result: string; reason: string; ratings?: { white: { old: number; new: number }; black: { old: number; new: number } } | null }
const TCS: [string, string][] = [['60+0', 'Bullet 1+0'], ['180+2', 'Blitz 3+2'], ['600+0', 'Rapid 10+0']];
const CAT: Record<string, string> = { '60+0': 'bullet', '180+2': 'blitz', '600+0': 'rapid' };
const LEVELS = ['400', '800', '1200', '1600', '2000', '2200'];
const REASON: Record<string, string> = {
  checkmate: 'мат', resignation: 'сдача', timeout: 'время вышло', stalemate: 'пат',
  'insufficient material': 'недостаточно материала', 'threefold repetition': 'троекратное повторение',
  'fifty-move rule': 'правило 50 ходов', agreement: 'ничья по соглашению', abandonment: 'соперник покинул игру',
  'timeout vs insufficient material': 'время вышло, но мат невозможен',
};
const ERR: Record<string, string> = {
  ALREADY_IN_GAME: 'Вы уже в партии', ROOM_NOT_FOUND: 'Комната не найдена или устарела', OWN_ROOM: 'Это ваша собственная комната',
  HOST_OFFLINE: 'Создатель комнаты не в сети', OFFER_TOO_SOON: 'Подождите пару ходов перед новым предложением', OFFER_PENDING: 'Предложение уже отправлено',
};
const PUZ: [string, string[], string, number][] = [
  ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', ['d1d8'], 'Мат ладьёй по последней горизонтали', 400],
  ['k7/8/1K6/8/8/8/8/7R w - - 0 1', ['h1h8'], 'Мат ладьёй с помощью короля', 450],
  ['7k/P7/6K1/8/8/8/8/8 w - - 0 1', ['a7a8q'], 'Превращение с матом', 450],
  ['7k/5K2/8/6Q1/8/8/8/8 w - - 0 1', ['g5g7'], 'Ферзь и король ставят мат', 500],
  ['6k1/5ppp/8/8/8/8/1Q3PPP/6K1 w - - 0 1', ['b2b8'], 'Ферзь на последнюю горизонталь', 500],
  ['r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1', ['f3f7'], 'Детский мат', 600],
  ['6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', ['g5f7'], 'Мат конём в углу', 650],
  ['4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', ['d1d5'], 'Заберите ферзя', 700],
  ['3q3k/8/8/4N3/8/8/8/4K3 w - - 0 1', ['e5f7'], 'Вилка конём: король и ферзь', 750],
  ['r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', ['b5c7'], 'Вилка конём: король и ладья', 800],
  ['3k3q/8/8/8/8/8/8/R3K3 w - - 0 1', ['a1a8', 'd8d7', 'a8h8'], 'Сквозной удар: шах и ферзь', 850],
  ['3qk3/8/8/4B3/8/8/8/4R1K1 w - - 0 1', ['e5f6'], 'Вскрытый шах выигрывает ферзя', 900],
  ['6k1/5ppp/6RR/8/8/6b1/Q4PPP/6K1 w - - 0 1', ['a2a8', 'g3b8', 'a8b8'], 'Мат в 2 хода', 1000],
  ['6k1/5ppp/8/1b6/4Q3/8/5PPP/3B1RK1 w - - 0 1', ['e4a8', 'b5e8', 'a8e8'], 'Мат в 2 хода', 1050],
  ['Q2b2k1/1R3ppp/8/8/8/8/n3rPPP/3N2K1 w - - 0 1', ['a8d8', 'e2e8', 'd8e8'], 'Мат в 2 хода', 1100],
  ['6k1/5ppp/5Q2/4r1q1/2b5/8/R4PPP/6K1 w - - 0 1', ['a2a8', 'e5e8', 'a8e8'], 'Мат в 2 хода', 1150],
  ['6k1/5ppp/8/2r2R2/8/5Q1R/5PPP/6K1 w - - 0 1', ['f3a8', 'c5c8', 'a8c8'], 'Мат в 2 хода', 1200],
  ['6k1/5ppp/8/8/4r3/8/Q3bPPP/Rn4K1 w - - 0 1', ['a2a8', 'e4e8', 'a8e8'], 'Мат в 2 хода', 1250],
  ['1r1N2k1/Q4ppp/7R/8/2n2R2/8/5PPP/6K1 w - - 0 1', ['a7f7', 'g8h8', 'f7e8'], 'Мат в 2 хода', 1300],
  ['2N3k1/3R1ppp/8/8/4r3/5R2/5PPP/4Q1K1 w - - 0 1', ['d7d8', 'e4e8', 'e1e8'], 'Мат в 2 хода', 1350],
];
let ac: AudioContext | null = null;
function sfx(t: 'move' | 'capture' | 'check' | 'end') {
  try {
    const A = window.AudioContext || (window as any).webkitAudioContext;
    ac = ac || new A();
    if (ac.state === 'suspended') ac.resume();
    const seq = {
      move: [[330, 0.07, 'triangle']], capture: [[170, 0.12, 'square']],
      check: [[520, 0.08, 'sawtooth'], [700, 0.12, 'sawtooth']],
      end: [[440, 0.15, 'sine'], [330, 0.15, 'sine'], [220, 0.3, 'sine']],
    }[t] as [number, number, OscillatorType][];
    let a = ac.currentTime;
    for (const [f, d, w] of seq) {
      const o = ac.createOscillator(), v = ac.createGain();
      o.type = w; o.frequency.value = f;
      v.gain.setValueAtTime(0.14, a); v.gain.exponentialRampToValueAtTime(0.001, a + d);
      o.connect(v); v.connect(ac.destination); o.start(a); o.stop(a + d); a += d;
    }
  } catch { /* звук необязателен */ }
}
function unlockAudio() {
  try {
    const A = window.AudioContext || (window as any).webkitAudioContext;
    ac = ac || new A();
    if (ac.state === 'suspended') ac.resume();
  } catch { /* ignore */ }
}
const snd = (o: Move) => sfx(o.san.includes('#') ? 'end' : o.san.includes('+') ? 'check' : o.captured ? 'capture' : 'move');
const PieceDefs = () => (
  <svg width="0" height="0" className="absolute" aria-hidden>
    <defs>
      <symbol id="p" viewBox="0 0 100 100"><circle cx="50" cy="30" r="13" /><path d="M34 82L41 50H59L66 82Z" /></symbol>
      <symbol id="r" viewBox="0 0 100 100"><path d="M26 82V68H33L37 42H29V22H40V30H46V22H54V30H60V22H71V42H63L67 68H74V82Z" /></symbol>
      <symbol id="n" viewBox="0 0 100 100"><path d="M28 82C28 62 36 50 50 42L38 36 44 20 62 28C74 40 76 62 74 82Z" /></symbol>
      <symbol id="b" viewBox="0 0 100 100"><path d="M50 12L64 38Q68 50 58 56L68 82H32L42 56Q32 50 36 38Z" /></symbol>
      <symbol id="q" viewBox="0 0 100 100"><path d="M24 82L20 30 38 52 50 20 62 52 80 30 76 82Z" /></symbol>
      <symbol id="k" viewBox="0 0 100 100"><path d="M44 10H56V20H66V32H56V40L72 82H28L44 40V32H34V20H44Z" /></symbol>
    </defs>
  </svg>
);
const Piece = ({ t, c, dim }: { t: string; c: Col; dim?: boolean }) => (
  <svg viewBox="0 0 100 100" className={`pointer-events-none h-[86%] w-[86%] drop-shadow-[0_2px_2px_rgba(0,0,0,.55)] ${dim ? 'opacity-30' : ''}`}>
    <use href={'#' + t} fill={c === 'w' ? '#F4F1EA' : '#15181d'} stroke={c === 'w' ? '#0d0f12' : '#F59E0B'} strokeWidth={3} strokeLinejoin="round" />
  </svg>
);
interface BoardProps {
  fen: string; flip: boolean; last: { from: string; to: string } | null; sel: string | null;
  targets: Record<string, boolean>; check: string | null; best: string | null; dragFrom: string | null;
  onDown: (sq: string, e: React.PointerEvent) => void;
}
function Board({ fen, flip, last, sel, targets, check, best, dragFrom, onDown }: BoardProps) {
  const grid = useMemo(() => new Chess(fen).board(), [fen]);
  const cells = [];
  for (let i = 0; i < 64; i++) {
    const r = flip ? 7 - (i >> 3) : i >> 3, c = flip ? 7 - (i & 7) : i & 7;
    const sq = 'abcdefgh'[c] + (8 - r), p = grid[r][c];
    const lab = (c === (flip ? 7 : 0) ? String(8 - r) : '') + (r === (flip ? 0 : 7) ? 'abcdefgh'[c] : '');
    cells.push(
      <div key={sq} data-sq={sq} onPointerDown={(e) => onDown(sq, e)} className="relative flex items-center justify-center"
        style={{ background: (r + c) % 2 ? '#2A2F3A' : '#475061' }}>
        {last && (sq === last.from || sq === last.to) && <div className="absolute inset-0 bg-amber-500/40" />}
        {sq === check && <div className="absolute inset-0" style={{ background: 'radial-gradient(circle,#ef4444 0,rgba(239,68,68,0) 75%)' }} />}
        {sq === sel && <div className="absolute inset-0 ring-[3px] ring-inset ring-cyan-400" />}
        {best && (sq === best.slice(0, 2) || sq === best.slice(2, 4)) && <div className="absolute inset-0 ring-[3px] ring-inset ring-emerald-400" />}
        {sq in targets && (targets[sq]
          ? <div className="absolute inset-[6%] rounded-full border-4 border-cyan-400/85" />
          : <div className="absolute h-[30%] w-[30%] rounded-full bg-cyan-400/80" />)}
        {p && <Piece t={p.type} c={p.color} dim={sq === dragFrom} />}
        {lab && <span className="pointer-events-none absolute left-[3px] top-px text-[10px] text-slate-400">{lab}</span>}
      </div>,
    );
  }
  return (
    <div className="grid grid-cols-8 grid-rows-8 overflow-hidden rounded-md"
      style={{ width: 'min(calc(100vw - 40px), 66vh, 600px)', aspectRatio: '1', touchAction: 'none', userSelect: 'none' }}>
      {cells}
    </div>
  );
}
const fmt = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const card = 'rounded-xl bg-[#1B1E23] p-3';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#363c47] bg-[#262a31] px-3 py-2 text-sm active:bg-[#323843] disabled:opacity-40';
const btnP = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-[#121417] active:bg-amber-400 disabled:opacity-40';
const chip = (on: boolean) => `rounded-lg border px-3 py-1.5 text-sm ${on ? 'border-amber-500 bg-amber-500 font-semibold text-[#121417]' : 'border-[#363c47] bg-[#262a31]'}`;
function Bar({ name, clock, active }: { name: string; clock?: number; active?: boolean }) {
  return (
    <div className="flex items-center justify-between px-1 py-0.5 text-sm">
      <span className="truncate font-semibold">{name}</span>
      {clock !== undefined && (
        <span className={`rounded-md px-2.5 py-1 font-mono text-lg font-bold ${active ? 'bg-amber-500 text-[#121417]' : 'bg-[#0e1013]'}`}>{fmt(clock)}</span>
      )}
    </div>
  );
}
export default function App() {
  const chess = useRef(new Chess()).current;
  const [, force] = useState(0);
  const rerender = () => force((x) => x + 1);
  const H = useRef<any>({}); // всегда свежие обработчики для сокета и воркера
  const [screen, setScreen] = useState<'menu' | 'play' | 'puz'>('menu');
  const [kind, setKind] = useState<'bot' | 'online' | 'analysis'>('bot');
  const [view, setView] = useState<number | null>(null);
  const [orient, setOrient] = useState<Col>('w');
  const [my, setMy] = useState<Col>('w');
  const [sel, setSel] = useState<string | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const [msg, setMsg] = useState('');
  const [cp, setCp] = useState(0);
  const [thinking, setThinking] = useState(false);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; t: string; c: Col; from: string } | null>(null);
  const [lvl, setLvl] = useState(2);
  const [botCol, setBotCol] = useState<'w' | 'b' | 'r'>('w');
  const worker = useRef<Worker | null>(null);
  const botId = useRef(0);
  const sock = useRef<Socket | null>(null);
  const [conn, setConn] = useState(false);
  const [me, setMe] = useState<any>(null);
  const [tc, setTc] = useState('180+2');
  const [friendCol, setFriendCol] = useState<'w' | 'b' | 'r'>('r');
  const [queue, setQueue] = useState<{ tc: string; waited: number } | null>(null);
  const [room, setRoom] = useState<{ id: string; link: string } | null>(null);
  const [joinInfo, setJoinInfo] = useState<any>(null);
  const [og, setOg] = useState<any>(null);
  const [ck, setCk] = useState<{ w: number; b: number; turn: Col; at: number } | null>(null);
  const [drawIn, setDrawIn] = useState(false);
  const [oppOff, setOppOff] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState(false);
  const [pi, setPi] = useState(() => Number(localStorage.getItem('tf.pi') || 0));
  const [pr, setPr] = useState(() => Number(localStorage.getItem('tf.pr') || 800));
  const [pstep, setPstep] = useState(0);
  const [psolved, setPsolved] = useState(false);
  const pfail = useRef(false);
  const [an, setAn] = useState<{ status: 'idle' | 'run' | 'done'; cp: number[]; best: (string | null)[]; prog: number }>({ status: 'idle', cp: [], best: [], prog: 0 });
  const anQ = useRef<{ on: boolean; fens: string[]; i: number; cp: number[]; best: (string | null)[] }>({ on: false, fens: [], i: 0, cp: [], best: [] });
  const hist = chess.history({ verbose: true });
  const fens = [hist.length ? hist[0].before : chess.fen(), ...hist.map((h) => h.after)];
  const idx = view === null ? hist.length : Math.min(view, hist.length);
  const fen = fens[idx];
  const live = idx === hist.length;
  const pos = useMemo(() => new Chess(fen), [fen]);
  const last = idx > 0 ? hist[idx - 1] : null;
  let checkSq: string | null = null;
  if (pos.inCheck())
    pos.board().forEach((row, r) => row.forEach((p, c) => { if (p && p.type === 'k' && p.color === pos.turn()) checkSq = 'abcdefgh'[c] + (8 - r); }));
  const canMove = () => {
    if (promo || over || !live || thinking) return false;
    if (screen === 'puz') return !psolved && chess.turn() === my;
    if (kind === 'online') return !!og && chess.turn() === my;
    if (kind === 'bot') return chess.turn() === my;
    return false;
  };
  const targets: Record<string, boolean> = {};
  if (sel && canMove()) chess.moves({ square: sel as Square, verbose: true }).forEach((m) => { targets[m.to] = !!m.captured; });
  const resetBoard = (startFen?: string) => {
    botId.current++; anQ.current.on = false;
    chess.reset(); if (startFen) chess.load(startFen);
    setView(null); setSel(null); setOver(null); setMsg(''); setThinking(false); setPromo(null); setCp(0);
    setAn({ status: 'idle', cp: [], best: [], prog: 0 }); setOg(null); setCk(null); setDrawIn(false); setOppOff(false);
  };
  const endCheck = () => {
    if (!chess.isGameOver()) return false;
    let result = '1/2-1/2', reason: string;
    if (chess.isCheckmate()) { result = chess.turn() === 'w' ? '0-1' : '1-0'; reason = 'checkmate'; }
    else reason = chess.isStalemate() ? 'stalemate' : chess.isThreefoldRepetition() ? 'threefold repetition' : chess.isInsufficientMaterial() ? 'insufficient material' : 'fifty-move rule';
    setOver({ result, reason }); sfx('end');
    return true;
  };
  const botMove = (mine: Col) => {
    if (chess.isGameOver() || chess.turn() === mine) return;
    const id = ++botId.current;
    setThinking(true);
    worker.current?.postMessage({ type: 'search', id, fen: chess.fen(), level: lvl });
  };
  const startBot = () => {
    const c: Col = botCol === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : botCol;
    resetBoard(); setMy(c); setOrient(c); setKind('bot'); setScreen('play');
    botMove(c);
  };
  const loadOnline = (s: any) => {
    resetBoard();
    try { for (const san of s.moves) chess.move(san); } catch { /* рассинхрон — следующий sync исправит */ }
    setOg({ gameId: s.gameId, white: s.white, black: s.black, tc: s.tc, rated: s.rated });
    setMy(s.color); setOrient(s.color); setKind('online'); setScreen('play');
    setQueue(null); setRoom(null); setJoinInfo(null);
    setCk({ w: s.clock.w, b: s.clock.b, turn: s.turn, at: Date.now() });
    if (s.drawOffer && s.drawOffer !== s.color) setDrawIn(true);
    if (s.over) setOver({ result: s.result, reason: s.reason, ratings: s.ratings });
    rerender();
  };
  const commit = (m: { from: string; to: string; promotion?: string }) => {
    setPromo(null); setSel(null);
    if (screen === 'puz') return puzMove(m);
    const o = chess.move(m); snd(o); setView(null); rerender();
    if (kind === 'online') {
      sock.current?.emit('game:move', { gameId: og.gameId, ...m }, (r: any) => {
        if (!r?.ok) sock.current?.emit('game:sync', { gameId: og.gameId }, (s: any) => s?.ok && loadOnline(s.state));
      });
      return;
    }
    if (!endCheck()) botMove(my);
  };
  const attempt = (from: string, to: string) => {
    const m = chess.moves({ square: from as Square, verbose: true }).find((x) => x.to === to);
    if (!m) return;
    if (m.promotion) setPromo({ from, to }); else commit({ from, to });
  };
  const onDown = (sq: string, e: React.PointerEvent) => {
    if (!canMove()) return;
    if (sel && targets[sq] !== undefined) { attempt(sel, sq); return; }
    const p = chess.get(sq as Square);
    if (p && p.color === chess.turn() && p.color === my) {
      setSel(sq); setDrag({ x: e.clientX, y: e.clientY, t: p.type, c: p.color, from: sq });
    } else setSel(null);
  };
  const loadPuz = (i: number) => {
    const P = PUZ[i % PUZ.length];
    resetBoard(P[0]);
    setMy(chess.turn()); setOrient(chess.turn()); setPstep(0); setPsolved(false); pfail.current = false;
    setPi(i); localStorage.setItem('tf.pi', String(i)); setMsg('Ваш ход: найдите лучшее продолжение'); setScreen('puz');
  };
  const puzMove = (m: { from: string; to: string; promotion?: string }) => {
    const line = PUZ[pi % PUZ.length][1];
    const u = m.from + m.to + (m.promotion || '');
    const o = chess.move(m);
    if (!(u === line[pstep] || chess.isCheckmate())) {
      chess.undo(); rerender(); sfx('capture'); setMsg('Не то. Подумайте ещё и попробуйте снова');
      if (!pfail.current) { pfail.current = true; const v = Math.max(100, pr - 7); setPr(v); localStorage.setItem('tf.pr', String(v)); }
      return;
    }
    snd(o); setView(null); rerender();
    const rep = line[pstep + 1];
    if (chess.isCheckmate() || !rep) {
      const v = pr + (pfail.current ? 3 : 10); setPr(v); localStorage.setItem('tf.pr', String(v));
      setPsolved(true); setMsg('Верно! Задача решена'); sfx('end'); return;
    }
    setThinking(true); setMsg('Верно, продолжайте…');
    setTimeout(() => {
      const r = chess.move({ from: rep.slice(0, 2), to: rep.slice(2, 4), promotion: rep[4] });
      snd(r); setPstep(pstep + 2); setThinking(false); rerender();
    }, 500);
  };
  const analysisNext = () => {
    const q = anQ.current;
    while (q.i < q.fens.length) {
      const c = new Chess(q.fens[q.i]);
      if (c.isGameOver()) { q.cp.push(c.isCheckmate() ? (c.turn() === 'w' ? -99999 : 99999) : 0); q.best.push(null); q.i++; continue; }
      worker.current?.postMessage({ type: 'search', id: 1e6 + q.i, fen: q.fens[q.i], level: 4, depth: 3, timeMs: 350, useBook: false });
      setAn({ status: 'run', cp: [...q.cp], best: [...q.best], prog: q.i / q.fens.length });
      return;
    }
    setAn({ status: 'done', cp: [...q.cp], best: [...q.best], prog: 1 });
  };
  const startAnalysis = () => {
    anQ.current = { on: true, fens, i: 0, cp: [], best: [] };
    setKind('analysis'); setScreen('play'); setView(0); setSel(null); setPromo(null);
    analysisNext();
  };
  const search = (t: string) => sock.current?.emit('queue:join', { tc: t }, (r: any) => (r?.ok ? setQueue({ tc: t, waited: 0 }) : setMsg(ERR[r?.error] || 'Не удалось начать поиск')));
  const cancelSearch = () => { sock.current?.emit('queue:leave'); setQueue(null); };
  const makeRoom = () => sock.current?.emit('room:create', { tc, color: friendCol }, (r: any) => {
    if (r?.ok) setRoom({ id: r.roomId, link: `${location.origin}${location.pathname}?room=${r.roomId}` }); else setMsg(ERR[r?.error] || 'Ошибка');
  });
  const joinRoom = () => sock.current?.emit('room:join', { roomId: joinInfo.id }, (r: any) => {
    history.replaceState(null, '', location.pathname);
    if (!r?.ok) { setMsg(ERR[r?.error] || 'Не удалось войти'); setJoinInfo(null); }
  });
  const copyLink = async () => {
    if (!room) return;
    try { await navigator.clipboard.writeText(room.link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { window.prompt('Скопируйте ссылку', room.link); }
  };
  const shareLink = () => {
    if (!room) return;
    if (navigator.share) navigator.share({ title: 'TacticForge', text: 'Сыграем в шахматы?', url: room.link }).catch(() => {}); else copyLink();
  };
  const act = (ev: string) => sock.current?.emit(ev, { gameId: og?.gameId }, (r: any) => { if (r && !r.ok) setMsg(ERR[r.error] || ''); });
  H.current = {
    attempt, targets,
    onWorker: (m: any) => {
      if (m.id >= 1e6) {
        const q = anQ.current;
        if (!q.on || (m.type !== 'result' && m.type !== 'error')) return;
        if (m.type === 'result') { q.cp.push(m.cp); q.best.push(m.from + m.to + (m.promotion || '')); } else { q.cp.push(0); q.best.push(null); }
        q.i++; analysisNext(); return;
      }
      if (m.type === 'info' && m.id === botId.current) { setCp(m.cp); return; }
      if (m.id !== botId.current || screen !== 'play' || kind !== 'bot' || over) return;
      setThinking(false);
      if (m.type === 'result') {
        try { const o = chess.move({ from: m.from, to: m.to, promotion: m.promotion }); snd(o); setCp(m.cp); setView(null); rerender(); endCheck(); } catch { /* устаревший ответ */ }
      }
    },
    onStart: (d: any) => loadOnline(d),
    onMove: (d: any) => {
      if (!og || d.gameId !== og.gameId) return;
      if (chess.fen() !== d.fen) {
        try { const o = chess.move({ from: d.from, to: d.to, promotion: d.promotion }); snd(o); }
        catch { sock.current?.emit('game:sync', { gameId: d.gameId }, (s: any) => s?.ok && loadOnline(s.state)); }
      }
      setCk({ w: d.clock.w, b: d.clock.b, turn: d.turn, at: Date.now() }); setView(null); setDrawIn(false); rerender();
    },
    onOver: (d: any) => {
      if (!og || d.gameId !== og.gameId) return;
      setOver({ result: d.result, reason: d.reason, ratings: d.ratings }); setCk((c) => c && { ...c, w: d.clock.w, b: d.clock.b, at: Date.now() });
      setDrawIn(false); sfx('end');
      const nr = d.ratings?.[my === 'w' ? 'white' : 'black']?.new;
      if (nr) setMe((p: any) => p && { ...p, ratings: { ...p.ratings, [CAT[og.tc]]: nr } });
    },
  };
  useEffect(() => {
    const w = new Worker(new URL('./engine/search.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w; w.onmessage = (e) => H.current.onWorker(e.data);
    return () => w.terminate();
  }, []);
  useEffect(() => {
    let id = localStorage.getItem('tf.id');
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(16).slice(2) + Date.now().toString(16) + 'abcdef0123456789').slice(0, 36);
      localStorage.setItem('tf.id', id);
    }
    const s = io({ auth: { playerId: id } });
    sock.current = s;
    s.on('connect', () => setConn(true)); s.on('disconnect', () => setConn(false)); s.on('connect_error', () => setConn(false));
    s.on('auth:ok', (d) => setMe(d.player));
    s.on('queue:status', (d) => setQueue((q) => q && { ...q, waited: d.waitedSec }));
    s.on('game:start', (d) => H.current.onStart(d)); s.on('game:state', (d) => H.current.onStart(d));
    s.on('game:move', (d) => H.current.onMove(d)); s.on('game:over', (d) => H.current.onOver(d));
    s.on('game:draw:offered', () => setDrawIn(true));
    s.on('game:draw:declined', () => { setDrawIn(false); setMsg('Ничья отклонена'); });
    s.on('game:opponent', (d) => setOppOff(!d.connected));
    return () => { s.close(); };
  }, []);
  useEffect(() => { // приглашение по ссылке ?room=...
    if (!conn) return;
    const rid = new URLSearchParams(location.search).get('room');
    if (rid && !og) sock.current?.emit('room:info', { roomId: rid }, (r: any) => (r?.ok ? setJoinInfo({ id: rid, ...r }) : setMsg(ERR[r?.error] || 'Комната не найдена')));
  }, [conn]);
  useEffect(() => { // тикающие часы
    if (kind !== 'online' || !ck || over) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [kind, ck, over]);
  useEffect(() => { // перетаскивание фигуры
    if (!drag) return;
    const from = drag.from;
    const mv = (e: PointerEvent) => setDrag((d) => d && { ...d, x: e.clientX, y: e.clientY });
    const up = (e: PointerEvent) => {
      const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-sq]') as HTMLElement | null;
      const to = el?.dataset.sq; setDrag(null);
      if (to && to !== from && H.current.targets[to] !== undefined) H.current.attempt(from, to);
    };
    const cancel = () => setDrag(null);
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel);
    return () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); };
  }, [!!drag]);
  const go = (i: number) => { setSel(null); setView(i >= hist.length ? null : Math.max(0, i)); };
  const left = (c: Col) => (ck ? Math.max(0, ck[c] - (ck.turn === c && !over ? now - ck.at : 0)) : 0);
  const who = (c: Col) => {
    if (kind === 'online' && og) { const p = c === 'w' ? og.white : og.black; return `${p.name} (${p.rating})`; }
    if (kind === 'analysis') return c === 'w' ? 'Белые' : 'Чёрные';
    return c === my ? 'Вы' : `Бот · ${LEVELS[lvl]}`;
  };
  const bestUci = kind === 'analysis' ? an.best[idx] : null;
  const bestSan = (() => { if (!bestUci) return ''; try { return new Chess(fen).move({ from: bestUci.slice(0, 2), to: bestUci.slice(2, 4), promotion: bestUci[4] }).san; } catch { return ''; } })();
  const evalCp = kind === 'analysis' ? an.cp[idx] ?? 0 : cp;
  const isMate = Math.abs(evalCp) > 90000;
  const evalPct = isMate ? (evalCp > 0 ? 100 : 0) : 50 + 50 * Math.tanh(evalCp / 450);
  const showEval = screen === 'play' && (kind === 'bot' || kind === 'analysis');
  const tag = (i: number) => {
    if (an.status === 'idle' || an.cp[i] === undefined || an.cp[i - 1] === undefined) return '';
    const b = an.cp[i - 1], a = an.cp[i];
    if (Math.abs(b) > 90000 || Math.abs(a) > 90000) return '';
    const loss = hist[i - 1].color === 'w' ? b - a : a - b;
    return loss >= 250 ? '??' : loss >= 120 ? '?' : loss >= 60 ? '?!' : '';
  };
  const resText = over ? `${over.result === '1-0' ? 'Победа белых' : over.result === '0-1' ? 'Победа чёрных' : 'Ничья'} — ${REASON[over.reason] ?? over.reason}` : '';
  const status = kind === 'analysis' && screen === 'play'
    ? (an.status === 'run' ? `Анализ… ${Math.round(an.prog * 100)}%` : 'Анализ партии готов')
    : resText || (promo ? 'Выберите фигуру' : thinking && screen === 'play' ? 'Бот думает…' : msg || `${chess.turn() === 'w' ? 'Ход белых' : 'Ход чёрных'}${chess.inCheck() ? ' — шах!' : ''}`);
  const ratingDelta = over?.ratings && og ? over.ratings[my === 'w' ? 'white' : 'black'] : null;
  const top: Col = orient === 'w' ? 'b' : 'w', bottom: Col = orient;
  const mistakes = (c: Col) => hist.reduce((n, m, i) => n + (m.color === c && ['?', '??'].includes(tag(i + 1)) ? 1 : 0), 0);
  const BoardBlock = (
    <div className="flex flex-col gap-1">
      {screen === 'play' && <Bar name={who(top)} clock={kind === 'online' ? left(top) : undefined} active={kind === 'online' && !over && chess.turn() === top} />}
      <div className="flex gap-2">
        {showEval && (
          <div className={`relative w-3.5 shrink-0 overflow-hidden rounded-full border border-[#363c47] bg-[#0b0d10] ${orient === 'b' ? 'rotate-180' : ''}`} title={isMate ? 'Мат' : (evalCp / 100).toFixed(1)}>
            <div className="absolute inset-x-0 bottom-0 bg-[#F4F1EA] transition-all duration-300" style={{ height: `${evalPct}%` }} />
          </div>
        )}
        <div className="relative">
          <Board fen={fen} flip={orient === 'b'} last={last} sel={sel} targets={targets} check={checkSq} best={bestUci} dragFrom={drag?.from ?? null} onDown={onDown} />
          {promo && (
            <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-black/70">
              {['q', 'r', 'b', 'n'].map((t) => (
                <button key={t} className="flex h-16 w-16 items-center justify-center rounded-lg bg-[#2A2F3A]" onClick={() => commit({ ...promo, promotion: t })}>
                  <svg viewBox="0 0 100 100" className="h-full w-full"><use href={'#' + t} fill={my === 'w' ? '#F4F1EA' : '#15181d'} stroke={my === 'w' ? '#0d0f12' : '#F59E0B'} strokeWidth={3} /></svg>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {screen === 'play' && <Bar name={who(bottom)} clock={kind === 'online' ? left(bottom) : undefined} active={kind === 'online' && !over && chess.turn() === bottom} />}
    </div>
  );
  const MoveList = (
    <div className={card}>
      <div className="mb-2 flex gap-1.5">
        <button className={btn} onClick={() => go(0)}><ChevronsLeft size={16} /></button>
        <button className={btn} onClick={() => go(idx - 1)}><ChevronLeft size={16} /></button>
        <button className={btn} onClick={() => go(idx + 1)}><ChevronRight size={16} /></button>
        <button className={btn} onClick={() => go(hist.length)}><ChevronsRight size={16} /></button>
        <button className={`${btn} ml-auto`} onClick={() => setOrient((o) => (o === 'w' ? 'b' : 'w'))}><ArrowUpDown size={16} /></button>
      </div>
      <div className="flex max-h-40 flex-wrap items-center gap-1 overflow-y-auto text-sm">
        {hist.length === 0 && <span className="text-slate-500">Ходов пока нет</span>}
        {hist.map((m, i) => (
          <span key={i} className="contents">
            {i % 2 === 0 && <span className="w-7 text-xs text-slate-500">{i / 2 + 1}.</span>}
            <button onClick={() => go(i + 1)} className={`rounded px-1.5 py-0.5 ${idx === i + 1 ? 'bg-cyan-500 text-[#06222a]' : ''} ${['?', '??'].includes(tag(i + 1)) ? 'text-red-400' : ''}`}>
              {m.san}{tag(i + 1)}
            </button>
          </span>
        ))}
      </div>
    </div>
  );
  const head = (
    <header className="flex items-center gap-2 border-b border-[#2c313a] px-3 py-2">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-label="TacticForge"><rect x="1" y="1" width="30" height="30" rx="8" fill="#F59E0B" /><path d="M9 25h14v-3l-3-1c2-3 3-6 1-9l-3-3-1 3-5 5z" fill="#121417" /><circle cx="19" cy="12" r="1.6" fill="#06B6D4" /></svg>
      <b className="font-serif text-lg">TacticForge</b>
      <span className={`ml-auto h-2.5 w-2.5 rounded-full ${conn ? 'bg-emerald-400' : 'bg-red-500'}`} title={conn ? 'Сервер на связи' : 'Нет связи с сервером'} />
      {me && <span className="rounded-md bg-[#262a31] px-2 py-0.5 text-xs">{CAT[tc] === 'bullet' ? '⚡' : CAT[tc] === 'rapid' ? '🕙' : '🔥'} {me.ratings[CAT[tc]]}</span>}
      {screen !== 'menu' && !(kind === 'online' && og && !over) && <button className={btn} onClick={() => { resetBoard(); setScreen('menu'); }}><X size={16} /> Меню</button>}
    </header>
  );
  if (screen === 'menu')
    return (
      <div className="min-h-screen bg-[#121417] text-slate-200">
        <PieceDefs />{head}
        <main className="mx-auto flex max-w-xl flex-col gap-3 p-3">
          {msg && <div className="rounded-lg bg-red-500/15 p-2 text-sm text-red-300">{msg}</div>}
          {!conn && <div className="rounded-lg bg-amber-500/15 p-2 text-sm text-amber-300">Нет связи с сервером: онлайн-режимы недоступны, бот и задачи работают.</div>}
          {joinInfo && (
            <div className={`${card} border border-cyan-500/50`}>
              <p className="mb-2 text-sm"><b>{joinInfo.hostName}</b> приглашает вас на партию ({TCS.find((t) => t[0] === joinInfo.tc)?.[1]}).</p>
              <button className={btnP} onClick={joinRoom}>Принять вызов</button>
            </div>
          )}
          <section className={card}>
            <h2 className="mb-2 flex items-center gap-2 font-semibold"><Search size={18} className="text-amber-500" /> Онлайн-поиск</h2>
            {queue ? (
              <div className="flex items-center justify-between">
                <span className="text-sm">Ищем соперника ({TCS.find((t) => t[0] === queue.tc)?.[1]})… {queue.waited} с</span>
                <button className={btn} onClick={cancelSearch}>Отмена</button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">{TCS.map(([k, n]) => <button key={k} className={btnP} disabled={!conn} onClick={() => search(k)}>{n}</button>)}</div>
            )}
            <p className="mt-2 text-xs text-slate-500">Рейтинговая партия: ELO пересчитывает сервер.</p>
          </section>
          <section className={card}>
            <h2 className="mb-2 flex items-center gap-2 font-semibold"><Link2 size={18} className="text-amber-500" /> Игра с другом по ссылке</h2>
            <div className="mb-2 flex flex-wrap gap-1.5">{TCS.map(([k, n]) => <button key={k} className={chip(tc === k)} onClick={() => setTc(k)}>{n}</button>)}</div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {([['w', 'Белыми'], ['b', 'Чёрными'], ['r', 'Случайно']] as const).map(([k, n]) => <button key={k} className={chip(friendCol === k)} onClick={() => setFriendCol(k)}>{n}</button>)}
            </div>
            {room ? (
              <div className="flex flex-col gap-2">
                <div className="break-all rounded-lg bg-[#0e1013] p-2 text-xs">{room.link}</div>
                <div className="flex gap-2">
                  <button className={btnP} onClick={shareLink}><Share2 size={16} /> Поделиться</button>
                  <button className={btn} onClick={copyLink}><Copy size={16} /> {copied ? 'Скопировано' : 'Копировать'}</button>
                  <button className={btn} onClick={() => { sock.current?.emit('room:cancel'); setRoom(null); }}>Отмена</button>
                </div>
                <p className="text-xs text-slate-500">Ждём друга… Не закрывайте эту страницу. Дружеские партии не влияют на рейтинг.</p>
              </div>
            ) : <button className={btnP} disabled={!conn} onClick={makeRoom}>Создать ссылку</button>}
          </section>
          <section className={card}>
            <h2 className="mb-2 flex items-center gap-2 font-semibold"><Bot size={18} className="text-amber-500" /> Против бота</h2>
            <div className="mb-2 flex flex-wrap gap-1.5">{LEVELS.map((l, i) => <button key={l} className={chip(lvl === i)} onClick={() => setLvl(i)}>{l}</button>)}</div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {([['w', 'Белыми'], ['b', 'Чёрными'], ['r', 'Случайно']] as const).map(([k, n]) => <button key={k} className={chip(botCol === k)} onClick={() => setBotCol(k)}>{n}</button>)}
            </div>
            <button className={btnP} onClick={startBot}>Играть</button>
          </section>
          <section className={card}>
            <h2 className="mb-2 flex items-center gap-2 font-semibold"><Puzzle size={18} className="text-amber-500" /> Тактические задачи</h2>
            <p className="mb-2 text-sm text-slate-400">20 задач · ваш рейтинг задач: <b className="text-amber-500">{pr}</b></p>
            <button className={btnP} onClick={() => loadPuz(pi)}>Решать задачи</button>
          </section>
        </main>
      </div>
    );
  if (screen === 'puz') {
    const P = PUZ[pi % PUZ.length];
    return (
      <div className="min-h-screen bg-[#121417] text-slate-200" onPointerDown={unlockAudio}>
        <PieceDefs />{head}
        <main className="mx-auto flex max-w-4xl flex-col items-center gap-3 p-2 md:flex-row md:items-start md:justify-center">
          {BoardBlock}
          <div className="flex w-full flex-col gap-2 md:w-72">
            <div className={card}>
              <p className="text-xs text-slate-500">Задача {(pi % PUZ.length) + 1} из {PUZ.length} · сложность {P[3]}</p>
              <p className="font-semibold">{P[2]}</p>
              <p className={`mt-1 text-sm ${psolved ? 'text-emerald-400' : 'text-amber-400'}`}>{msg}</p>
              <p className="mt-1 text-sm text-slate-400">Рейтинг задач: <b className="text-amber-500">{pr}</b></p>
            </div>
            <div className="flex gap-2">
              <button className={btn} disabled={psolved || thinking} onClick={() => setSel(PUZ[pi % PUZ.length][1][pstep].slice(0, 2))}><Lightbulb size={16} /> Подсказка</button>
              <button className={btnP} onClick={() => loadPuz(pi + 1)}>{psolved ? 'Следующая' : 'Пропустить'}</button>
            </div>
          </div>
        </main>
        {drag && <div className="pointer-events-none fixed z-50 flex items-center justify-center" style={{ left: drag.x, top: drag.y, width: 64, height: 64, transform: 'translate(-50%,-50%)' }}><svg viewBox="0 0 100 100" className="h-full w-full"><use href={'#' + drag.t} fill={drag.c === 'w' ? '#F4F1EA' : '#15181d'} stroke={drag.c === 'w' ? '#0d0f12' : '#F59E0B'} strokeWidth={3} /></svg></div>}
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-[#121417] text-slate-200" onPointerDown={unlockAudio}>
      <PieceDefs />{head}
      <main className="mx-auto flex max-w-4xl flex-col items-center gap-3 p-2 md:flex-row md:items-start md:justify-center">
        {BoardBlock}
        <div className="flex w-full flex-col gap-2 md:w-80">
          <div className={card}>
            <p className="font-semibold text-amber-400">{status}</p>
            {ratingDelta && <p className="text-sm">Рейтинг: {ratingDelta.old} → <b>{ratingDelta.new}</b> ({ratingDelta.new - ratingDelta.old >= 0 ? '+' : ''}{ratingDelta.new - ratingDelta.old})</p>}
            {oppOff && !over && <p className="text-sm text-red-300">Соперник отключился — ждём возвращения (до 30 с)</p>}
            {bestSan && <p className="text-sm text-emerald-400">Лучший ход здесь: <b>{bestSan}</b></p>}
            {kind === 'analysis' && an.status === 'run' && <div className="mt-2 h-1.5 overflow-hidden rounded bg-[#0e1013]"><div className="h-full bg-cyan-400" style={{ width: `${an.prog * 100}%` }} /></div>}
            {kind === 'analysis' && an.status === 'done' && <p className="text-xs text-slate-400">Ошибок: белые {mistakes('w')}, чёрные {mistakes('b')} (ходы с «?» подсвечены красным)</p>}
          </div>
          {kind === 'analysis' && an.cp.length > 1 && (
            <div className={card}>
              <svg viewBox="0 0 200 60" className="w-full">
                <line x1="0" y1="30" x2="200" y2="30" stroke="#363c47" strokeDasharray="3 3" />
                <polyline fill="none" stroke="#06B6D4" strokeWidth="2" strokeLinejoin="round"
                  points={an.cp.map((v, i) => `${(i / Math.max(1, fens.length - 1)) * 200},${30 - Math.max(-600, Math.min(600, v)) / 20}`).join(' ')} />
                <line x1={(idx / Math.max(1, fens.length - 1)) * 200} y1="0" x2={(idx / Math.max(1, fens.length - 1)) * 200} y2="60" stroke="#F59E0B" />
              </svg>
            </div>
          )}
          {drawIn && !over && (
            <div className={`${card} border border-amber-500/50`}>
              <p className="mb-2 text-sm">Соперник предлагает ничью</p>
              <div className="flex gap-2"><button className={btnP} onClick={() => { act('game:draw:accept'); }}>Принять</button><button className={btn} onClick={() => { act('game:draw:decline'); setDrawIn(false); }}>Отклонить</button></div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {!over && kind === 'online' && <>
              <button className={btn} onClick={() => { act('game:draw:offer'); setMsg('Ничья предложена'); }}><Handshake size={16} /> Ничья</button>
              <button className={btn} onClick={() => act('game:resign')}><Flag size={16} /> Сдаться</button>
            </>}
            {!over && kind === 'bot' && <button className={btn} onClick={() => { botId.current++; setThinking(false); setOver({ result: my === 'w' ? '0-1' : '1-0', reason: 'resignation' }); }}><Flag size={16} /> Сдаться</button>}
            {(over || kind === 'analysis') && hist.length > 0 && kind !== 'analysis' && <button className={btnP} onClick={startAnalysis}><BarChart3 size={16} /> Анализ партии</button>}
            {over && kind === 'bot' && <button className={btn} onClick={startBot}>Реванш</button>}
            {kind === 'analysis' && <button className={btn} onClick={() => { anQ.current.on = false; setKind(og ? 'online' : 'bot'); setView(null); }}>К партии</button>}
          </div>
          {MoveList}
        </div>
      </main>
      {drag && <div className="pointer-events-none fixed z-50 flex items-center justify-center" style={{ left: drag.x, top: drag.y, width: 64, height: 64, transform: 'translate(-50%,-50%)' }}><svg viewBox="0 0 100 100" className="h-full w-full"><use href={'#' + drag.t} fill={drag.c === 'w' ? '#F4F1EA' : '#15181d'} stroke={drag.c === 'w' ? '#0d0f12' : '#F59E0B'} strokeWidth={3} /></svg></div>}
    </div>
  );
}
EOF
echo '== Устанавливаю пакеты (1–3 минуты) =='
npm install
echo '== Готово! Запускайте: npm start =='
