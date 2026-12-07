import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowUpDown, BarChart3, Bot, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
  Copy, Flag, Handshake, Lightbulb, Link2, Puzzle, Search, Share2, X,
} from 'lucide-react';

// ───────────────────────────── Константы и данные ───────────────────────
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

// [FEN, решение в UCI (ход игрока, ответ соперника, ход игрока…), название, сложность]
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

// ───────────────────────────── Звуки (Web Audio API) ────────────────────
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

// ───────────────────────────── SVG-фигуры ───────────────────────────────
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
const pf = (c: Col) => (c === 'w' ? '#ffffff' : '#2a2a2a');
const ps = (c: Col) => (c === 'w' ? '#1c1c1c' : '#000000');
const Piece = ({ t, c, dim }: { t: string; c: Col; dim?: boolean }) => (
  <svg viewBox="0 0 100 100" className={`pointer-events-none h-[90%] w-[90%] drop-shadow-[0_2px_2px_rgba(0,0,0,.45)] ${dim ? 'opacity-30' : ''}`}>
    <use href={'#' + t} fill={pf(c)} stroke={ps(c)} strokeWidth={3} strokeLinejoin="round" />
  </svg>
);

// ───────────────────────────── Доска (палитра в стиле Lichess) ──────────
const LIGHT = '#f0d9b5', DARK = '#b58863';
interface BoardProps {
  fen: string; flip: boolean; last: { from: string; to: string } | null; sel: string | null;
  targets: Record<string, boolean>; check: string | null; best: string | null; dragFrom: string | null;
  onDown: (sq: string, e: React.PointerEvent) => void; size?: string;
}
function Board({ fen, flip, last, sel, targets, check, best, dragFrom, onDown, size }: BoardProps) {
  const grid = useMemo(() => new Chess(fen).board(), [fen]);
  const cells = [];
  for (let i = 0; i < 64; i++) {
    const r = flip ? 7 - (i >> 3) : i >> 3, c = flip ? 7 - (i & 7) : i & 7;
    const sq = 'abcdefgh'[c] + (8 - r), p = grid[r][c], dark = (r + c) % 2 === 1;
    const rankLab = c === (flip ? 0 : 7) ? String(8 - r) : '';
    const fileLab = r === (flip ? 0 : 7) ? 'abcdefgh'[c] : '';
    const lc = dark ? LIGHT : DARK;
    cells.push(
      <div key={sq} data-sq={sq} onPointerDown={(e) => onDown(sq, e)} className="relative flex items-center justify-center" style={{ background: dark ? DARK : LIGHT }}>
        {last && (sq === last.from || sq === last.to) && <div className="absolute inset-0" style={{ background: 'rgba(155,199,0,.41)' }} />}
        {sq === check && <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at center,rgba(255,0,0,1) 0%,rgba(231,0,0,1) 25%,rgba(169,0,0,0) 89%,rgba(158,0,0,0) 100%)' }} />}
        {sq === sel && <div className="absolute inset-0" style={{ background: 'rgba(20,85,30,.5)' }} />}
        {best && (sq === best.slice(0, 2) || sq === best.slice(2, 4)) && <div className="absolute inset-0" style={{ background: 'rgba(0,156,100,.45)' }} />}
        {sq in targets && <div className="absolute inset-0" style={{ background: targets[sq]
          ? 'radial-gradient(rgba(0,0,0,0) 0%,rgba(0,0,0,0) 79%,rgba(20,85,0,.3) 80%)'
          : 'radial-gradient(rgba(20,85,0,.5) 19%,rgba(0,0,0,0) 20%)' }} />}
        {p && <Piece t={p.type} c={p.color} dim={sq === dragFrom} />}
        {rankLab && <span className="pointer-events-none absolute right-[3px] top-px text-[11px] font-bold" style={{ color: lc }}>{rankLab}</span>}
        {fileLab && <span className="pointer-events-none absolute bottom-px right-[3px] text-[11px] font-bold" style={{ color: lc }}>{fileLab}</span>}
      </div>,
    );
  }
  return (
    <div className="grid grid-cols-8 grid-rows-8 overflow-hidden rounded-[3px] shadow-[0_4px_14px_rgba(0,0,0,.5)]"
      style={{ width: size || 'min(calc(100vw - 16px), calc(100vh - 150px), 720px)', aspectRatio: '1', touchAction: 'none', userSelect: 'none' }}>
      {cells}
    </div>
  );
}

// ───────────────────────────── Мелкие компоненты ────────────────────────
const fmt = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const TCB: Record<string, [string, string]> = { '60+0': ['1+0', 'Пуля'], '180+2': ['3+2', 'Блиц'], '600+0': ['10+0', 'Рапид'] };
const panelC = 'rounded bg-[#262421] p-3';
const abtn = 'inline-flex items-center justify-center gap-1.5 rounded bg-[#302e2c] px-3 py-2 text-[15px] text-[#d0d0d0] hover:bg-[#3c3a37] active:bg-[#4a4743] disabled:opacity-40';
const gbtn = 'inline-flex items-center justify-center gap-1.5 rounded bg-[#629924] px-4 py-2 text-[15px] font-semibold text-white hover:bg-[#6fae28] active:bg-[#5a8c20] disabled:opacity-40';
const chip = (on: boolean) => `rounded px-3 py-1.5 text-[15px] ${on ? 'bg-[#629924] font-semibold text-white' : 'bg-[#302e2c] text-[#d0d0d0] hover:bg-[#3c3a37]'}`;

function Strip({ name, clock, active, low }: { name: string; clock?: number; active?: boolean; low?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded bg-[#262421] px-3 py-1.5">
      <span className="truncate text-[15px] font-medium text-[#d9d9d9]">{name}</span>
      {clock !== undefined && (
        <span className={`rounded px-2.5 py-0.5 font-mono text-[24px] leading-tight ${low && active ? 'bg-[#8e2b2b] text-white' : active ? 'bg-[#3c3a37] text-white' : 'text-[#7a7771]'}`}>{fmt(clock)}</span>
      )}
    </div>
  );
}

// ───────────────────────────── Приложение ───────────────────────────────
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

  // бот
  const [lvl, setLvl] = useState(2);
  const [botCol, setBotCol] = useState<'w' | 'b' | 'r'>('w');
  const worker = useRef<Worker | null>(null);
  const botId = useRef(0);

  // онлайн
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

  // задачи
  const [pi, setPi] = useState(() => Number(localStorage.getItem('tf.pi') || 0));
  const [pr, setPr] = useState(() => Number(localStorage.getItem('tf.pr') || 800));
  const [pstep, setPstep] = useState(0);
  const [psolved, setPsolved] = useState(false);
  const pfail = useRef(false);

  // анализ
  const [an, setAn] = useState<{ status: 'idle' | 'run' | 'done'; cp: number[]; best: (string | null)[]; prog: number }>({ status: 'idle', cp: [], best: [], prog: 0 });
  const anQ = useRef<{ on: boolean; fens: string[]; i: number; cp: number[]; best: (string | null)[] }>({ on: false, fens: [], i: 0, cp: [], best: [] });

  // ── производные значения позиции ──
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

  // ── сброс и запуск партий ──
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

  // ── ходы ──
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

  // ── задачи ──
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

  // ── анализ партии ──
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

  // ── онлайн ──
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

  // ── обработчики, которые всегда видят свежее состояние ──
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

  // ── эффекты ──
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

  // ── отображение ──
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

  const [panel, setPanel] = useState<'friend' | 'bot' | null>(null);
  const locked = screen === 'play' && kind === 'online' && !!og && !over;
  const goHome = () => { if (!locked) { resetBoard(); setScreen('menu'); } };
  const goPuz = () => { if (!locked) loadPuz(pi); };
  const lowT = (c: Col) => kind === 'online' && !over && left(c) < 20000;
  const navBtn = (on: boolean) => `rounded px-3 py-1.5 text-[15px] ${on ? 'bg-[#3c3a37] text-white' : 'text-[#bababa] hover:text-white'} ${locked ? 'opacity-50' : ''}`;
  const ghost = drag && (
    <div className="pointer-events-none fixed z-50" style={{ left: drag.x, top: drag.y, width: 72, height: 72, transform: 'translate(-50%,-50%)' }}>
      <svg viewBox="0 0 100 100" className="h-full w-full"><use href={'#' + drag.t} fill={pf(drag.c)} stroke={ps(drag.c)} strokeWidth={3} strokeLinejoin="round" /></svg>
    </div>
  );
  const header = (
    <header className="flex h-12 items-center gap-1 bg-[#262421] px-3 shadow-[0_2px_6px_rgba(0,0,0,.5)]">
      <button onClick={goHome} className="mr-3 flex items-center gap-2 font-serif text-[22px] font-bold tracking-tight text-[#d9d9d9]">
        <svg width="26" height="26" viewBox="0 0 32 32" aria-label="TacticForge"><rect x="1" y="1" width="30" height="30" rx="7" fill="#629924" /><path d="M9 25h14v-3l-3-1c2-3 3-6 1-9l-3-3-1 3-5 5z" fill="#fff" /></svg>
        <span className="hidden sm:inline">TacticForge</span>
      </button>
      <button className={navBtn(screen === 'menu')} onClick={goHome}>Играть</button>
      <button className={navBtn(screen === 'puz')} onClick={goPuz}>Задачи</button>
      <span className="ml-auto flex items-center gap-2 text-sm">
        {me && <span className="rounded bg-[#302e2c] px-2 py-0.5 text-[#d0d0d0]" title="Ваш рейтинг">{TCB[tc]?.[1]} {me.ratings[CAT[tc]]}</span>}
        <span className={`h-2.5 w-2.5 rounded-full ${conn ? 'bg-[#8bc34a]' : 'bg-red-500'}`} title={conn ? 'Сервер на связи' : 'Нет связи с сервером'} />
      </span>
    </header>
  );
  const shell = (body: React.ReactNode) => (
    <div className="min-h-screen bg-[#161512] text-[#bababa]" onPointerDown={unlockAudio}><PieceDefs />{header}{body}{ghost}</div>
  );
  const evalBar = showEval && (
    <div className={`relative w-5 shrink-0 overflow-hidden rounded-[3px] bg-[#2b2b2b] ${orient === 'b' ? 'rotate-180' : ''}`} title={isMate ? 'Мат' : (evalCp / 100).toFixed(1)}>
      <div className="absolute inset-x-0 bottom-0 bg-white transition-all duration-300" style={{ height: `${evalPct}%` }} />
    </div>
  );
  const boardEl = (
    <div className="relative">
      <Board fen={fen} flip={orient === 'b'} last={last} sel={sel} targets={targets} check={checkSq} best={bestUci} dragFrom={drag?.from ?? null} onDown={onDown} />
      {promo && (
        <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-black/70">
          {['q', 'r', 'b', 'n'].map((t) => (
            <button key={t} className="flex h-16 w-16 items-center justify-center rounded bg-[#b58863] hover:bg-[#c99a73]" onClick={() => commit({ ...promo, promotion: t })}>
              <svg viewBox="0 0 100 100" className="h-full w-full"><use href={'#' + t} fill={pf(my)} stroke={ps(my)} strokeWidth={3} strokeLinejoin="round" /></svg>
            </button>
          ))}
        </div>
      )}
    </div>
  );
  const BoardBlock = (
    <div className="flex flex-col gap-1">
      {screen === 'play' && <Strip name={who(top)} clock={kind === 'online' ? left(top) : undefined} active={kind === 'online' && !over && chess.turn() === top} low={lowT(top)} />}
      <div className="flex gap-1.5">{evalBar}{boardEl}</div>
      {screen === 'play' && <Strip name={who(bottom)} clock={kind === 'online' ? left(bottom) : undefined} active={kind === 'online' && !over && chess.turn() === bottom} low={lowT(bottom)} />}
    </div>
  );
  const rows: number[] = [];
  for (let i = 0; i < hist.length; i += 2) rows.push(i);
  const bad = (t: string) => t === '?' || t === '??';
  const MovesEl = (
    <div className="max-h-[240px] min-h-[110px] overflow-y-auto rounded bg-[#262421] text-[15px] lg:max-h-[380px]">
      {rows.length === 0 && <p className="p-3 text-[#6f6c66]">Ходов пока нет</p>}
      {rows.map((i) => (
        <div key={i} className="grid grid-cols-[44px_1fr_1fr]">
          <span className="bg-[#302e2c] py-1.5 text-center text-[#8b8982]">{i / 2 + 1}</span>
          {[i, i + 1].map((j) => hist[j]
            ? <button key={j} onClick={() => go(j + 1)} className={`px-3 py-1.5 text-left ${idx === j + 1 ? 'bg-[#3b6ea5] text-white' : 'hover:bg-[#3c3a37]'} ${bad(tag(j + 1)) ? 'text-[#e06c6c]' : ''}`}>{hist[j].san}{tag(j + 1)}</button>
            : <span key={j} />)}
        </div>
      ))}
      {over && (
        <div className="border-t border-[#3c3934] p-3 text-center">
          <div className="text-lg font-bold text-white">{over.result === '1/2-1/2' ? '½-½' : over.result}</div>
          <div className="text-sm">{resText}</div>
          {ratingDelta && <div className="text-sm">Рейтинг {ratingDelta.old} → <b className="text-white">{ratingDelta.new}</b> ({ratingDelta.new - ratingDelta.old >= 0 ? '+' : ''}{ratingDelta.new - ratingDelta.old})</div>}
        </div>
      )}
    </div>
  );
  const NavEl = (
    <div className="grid grid-cols-5 gap-px overflow-hidden rounded bg-[#3c3934]">
      {([[ChevronsLeft, () => go(0)], [ChevronLeft, () => go(idx - 1)], [ChevronRight, () => go(idx + 1)], [ChevronsRight, () => go(hist.length)], [ArrowUpDown, () => setOrient((o) => (o === 'w' ? 'b' : 'w'))]] as const).map(([Ic, fn], k) => (
        <button key={k} onClick={fn} className="flex justify-center bg-[#302e2c] py-2.5 text-[#d0d0d0] hover:bg-[#3c3a37]"><Ic size={18} /></button>
      ))}
    </div>
  );

  // ───────────── лобби ─────────────
  if (screen === 'menu')
    return shell(
      <main className="mx-auto grid max-w-[1000px] gap-4 p-3 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          {msg && <div className="rounded bg-[#8e2b2b]/40 p-2 text-sm text-[#f0b0b0]">{msg}</div>}
          {!conn && <div className="rounded bg-[#6b5a1e]/40 p-2 text-sm text-[#e9d58a]">Нет связи с сервером: онлайн-режимы недоступны, бот и задачи работают.</div>}
          {joinInfo && (
            <div className={`${panelC} border border-[#629924]`}>
              <p className="mb-2 text-sm"><b className="text-white">{joinInfo.hostName}</b> приглашает вас на партию ({TCB[joinInfo.tc]?.[0]} {TCB[joinInfo.tc]?.[1]}).</p>
              <button className={gbtn} onClick={joinRoom}>Принять вызов</button>
            </div>
          )}
          <div className={panelC}>
            <h2 className="mb-2 text-[13px] font-bold uppercase tracking-wide text-[#8b8982]">Быстрая игра</h2>
            {queue ? (
              <div className="flex items-center justify-between rounded bg-[#302e2c] p-4">
                <span>Ищем соперника ({TCB[queue.tc]?.[0]})… <b className="text-white">{queue.waited} с</b></span>
                <button className={abtn} onClick={cancelSearch}>Отмена</button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {TCS.map(([k]) => (
                  <button key={k} disabled={!conn} onClick={() => search(k)} className="flex flex-col items-center rounded bg-[#302e2c] py-5 hover:bg-[#3c3a37] active:bg-[#4a4743] disabled:opacity-40">
                    <span className="text-[26px] font-light text-white">{TCB[k][0]}</span>
                    <span className="text-sm text-[#8b8982]">{TCB[k][1]}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <button className={abtn} onClick={() => setPanel(panel === 'friend' ? null : 'friend')}><Link2 size={16} /> Игра с другом</button>
              <button className={abtn} onClick={() => setPanel(panel === 'bot' ? null : 'bot')}><Bot size={16} /> С компьютером</button>
            </div>
          </div>

          {panel === 'friend' && (
            <div className={panelC}>
              <h2 className="mb-2 text-[13px] font-bold uppercase tracking-wide text-[#8b8982]">Игра с другом по ссылке</h2>
              <div className="mb-2 flex flex-wrap gap-1.5">{TCS.map(([k]) => <button key={k} className={chip(tc === k)} onClick={() => setTc(k)}>{TCB[k][0]} {TCB[k][1]}</button>)}</div>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {([['w', 'Белыми'], ['b', 'Чёрными'], ['r', 'Случайно']] as const).map(([k, n]) => <button key={k} className={chip(friendCol === k)} onClick={() => setFriendCol(k)}>{n}</button>)}
              </div>
              {room ? (
                <div className="flex flex-col gap-2">
                  <div className="break-all rounded bg-[#161512] p-2 text-xs">{room.link}</div>
                  <div className="flex flex-wrap gap-2">
                    <button className={gbtn} onClick={shareLink}><Share2 size={16} /> Поделиться</button>
                    <button className={abtn} onClick={copyLink}><Copy size={16} /> {copied ? 'Скопировано' : 'Копировать'}</button>
                    <button className={abtn} onClick={() => { sock.current?.emit('room:cancel'); setRoom(null); }}>Отмена</button>
                  </div>
                  <p className="text-xs text-[#6f6c66]">Ждём друга… Не закрывайте страницу. Партия без рейтинга.</p>
                </div>
              ) : <button className={gbtn} disabled={!conn} onClick={makeRoom}>Создать ссылку</button>}
            </div>
          )}

          {panel === 'bot' && (
            <div className={panelC}>
              <h2 className="mb-2 text-[13px] font-bold uppercase tracking-wide text-[#8b8982]">Игра с компьютером</h2>
              <p className="mb-1 text-sm">Уровень</p>
              <div className="mb-2 flex flex-wrap gap-1.5">{LEVELS.map((l, i) => <button key={l} className={chip(lvl === i)} onClick={() => setLvl(i)}>{l}</button>)}</div>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {([['w', 'Белыми'], ['b', 'Чёрными'], ['r', 'Случайно']] as const).map(([k, n]) => <button key={k} className={chip(botCol === k)} onClick={() => setBotCol(k)}>{n}</button>)}
              </div>
              <button className={gbtn} onClick={startBot}>Играть</button>
            </div>
          )}
        </div>

        <div className="hidden flex-col items-center gap-2 lg:flex">
          <Board fen={PUZ[pi % PUZ.length][0]} flip={false} last={null} sel={null} targets={{}} check={null} best={null} dragFrom={null} onDown={() => goPuz()} size="min(100%, 480px)" />
          <button className="text-sm text-[#8bb4e0] hover:underline" onClick={goPuz}>Тактическая задача · {PUZ[pi % PUZ.length][2]} · рейтинг {pr}</button>
        </div>
      </main>,
    );

  // ───────────── задачи ─────────────
  if (screen === 'puz') {
    const P = PUZ[pi % PUZ.length];
    return shell(
      <main className="mx-auto flex max-w-[1100px] flex-col gap-2 p-2 lg:flex-row lg:justify-center lg:gap-4">
        {BoardBlock}
        <aside className="flex w-full flex-col gap-2 lg:w-[320px]">
          <div className={panelC}>
            <p className="text-lg font-bold text-white">Задача {(pi % PUZ.length) + 1} из {PUZ.length}</p>
            <p className="text-sm">Сложность: {P[3]}</p>
            <p className="mt-2 text-[15px] text-[#d9d9d9]">{P[2]}</p>
            <p className="mt-1 text-sm text-[#8b8982]">Вы играете {my === 'w' ? 'белыми' : 'чёрными'}</p>
            <p className={`mt-2 font-semibold ${psolved ? 'text-[#8bc34a]' : 'text-[#e9b44c]'}`}>{msg}</p>
          </div>
          <div className={panelC}>Ваш рейтинг задач: <b className="text-white">{pr}</b></div>
          <div className="grid grid-cols-2 gap-2">
            <button className={abtn} disabled={psolved || thinking} onClick={() => setSel(P[1][pstep].slice(0, 2))}><Lightbulb size={16} /> Подсказка</button>
            <button className={gbtn} onClick={() => loadPuz(pi + 1)}>{psolved ? 'Дальше' : 'Пропустить'}</button>
          </div>
        </aside>
      </main>,
    );
  }

  // ───────────── партия / анализ ─────────────
  return shell(
    <main className="mx-auto flex max-w-[1100px] flex-col gap-2 p-2 lg:flex-row lg:justify-center lg:gap-4">
      {BoardBlock}
      <aside className="flex w-full flex-col gap-2 lg:w-[320px]">
        <div className={panelC}>
          <p className="font-semibold text-[#e9b44c]">{status}</p>
          {og && <p className="text-sm text-[#8b8982]">{og.rated ? 'Рейтинговая' : 'Дружеская'} · {TCB[og.tc]?.[0]} {TCB[og.tc]?.[1]}</p>}
          {oppOff && !over && <p className="text-sm text-[#f0b0b0]">Соперник отключился — ждём до 30 с</p>}
          {bestSan && <p className="text-sm text-[#8bc34a]">Лучший ход: <b>{bestSan}</b></p>}
          {kind === 'analysis' && an.status === 'run' && <div className="mt-2 h-1.5 overflow-hidden rounded bg-[#161512]"><div className="h-full bg-[#629924]" style={{ width: `${an.prog * 100}%` }} /></div>}
          {kind === 'analysis' && an.status === 'done' && <p className="text-xs text-[#8b8982]">Ошибок: белые {mistakes('w')}, чёрные {mistakes('b')} (красные ходы с «?»)</p>}
        </div>
        {kind === 'analysis' && an.cp.length > 1 && (
          <div className={panelC}>
            <svg viewBox="0 0 200 60" className="w-full">
              <rect x="0" y="30" width="200" height="30" fill="#2b2b2b" /><rect x="0" y="0" width="200" height="30" fill="#e8e8e8" opacity=".9" />
              <polyline fill="none" stroke="#629924" strokeWidth="2" strokeLinejoin="round" points={an.cp.map((v, i) => `${(i / Math.max(1, fens.length - 1)) * 200},${30 - Math.max(-600, Math.min(600, v)) / 20}`).join(' ')} />
              <line x1={(idx / Math.max(1, fens.length - 1)) * 200} y1="0" x2={(idx / Math.max(1, fens.length - 1)) * 200} y2="60" stroke="#e9b44c" />
            </svg>
          </div>
        )}
        {drawIn && !over && (
          <div className={`${panelC} border border-[#e9b44c]/60`}>
            <p className="mb-2 text-sm">Соперник предлагает ничью</p>
            <div className="flex gap-2"><button className={gbtn} onClick={() => act('game:draw:accept')}>Принять</button><button className={abtn} onClick={() => { act('game:draw:decline'); setDrawIn(false); }}>Отклонить</button></div>
          </div>
        )}
        {MovesEl}
        {NavEl}
        <div className="flex flex-wrap gap-2">
          {!over && kind === 'online' && <>
            <button className={abtn} onClick={() => { act('game:draw:offer'); setMsg('Ничья предложена'); }}><Handshake size={16} /> Ничья</button>
            <button className={abtn} onClick={() => act('game:resign')}><Flag size={16} /> Сдаться</button>
          </>}
          {!over && kind === 'bot' && <button className={abtn} onClick={() => { botId.current++; setThinking(false); setOver({ result: my === 'w' ? '0-1' : '1-0', reason: 'resignation' }); }}><Flag size={16} /> Сдаться</button>}
          {over && kind !== 'analysis' && hist.length > 0 && <button className={gbtn} onClick={startAnalysis}><BarChart3 size={16} /> Анализ партии</button>}
          {over && kind === 'bot' && <button className={abtn} onClick={startBot}>Реванш</button>}
          {kind === 'analysis' && <button className={abtn} onClick={() => { anQ.current.on = false; setKind(og ? 'online' : 'bot'); setView(null); }}>К партии</button>}
          {over && kind !== 'analysis' && <button className={abtn} onClick={goHome}><X size={16} /> В лобби</button>}
        </div>
      </aside>
    </main>,
  );
}
