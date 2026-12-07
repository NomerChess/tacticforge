import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowUpDown, BarChart3, Bot, Check, ChevronLeft, ChevronRight,
  Compass, Copy, Crown, Flag, Flame, Handshake, Link2, Puzzle,
  RefreshCw, RotateCcw, Sparkles, Swords, Trophy, User, Volume2, VolumeX, Zap
} from 'lucide-react';

type Col = 'w' | 'b';
type BoardTheme = 'chesscom' | 'wood' | 'tournament';
type TabMode = 'play' | 'puzzles' | 'analysis' | 'profile';

interface Over {
  result: string;
  reason: string;
}

const SERVER_URL = 'https://onrender.com';
const P_BASE = 'https://githubusercontent.com';

const PIECE_SVG: Record<string, string> = {
  wK: P_BASE + '/wK.svg', wQ: P_BASE + '/wQ.svg', wR: P_BASE + '/wR.svg',
  wB: P_BASE + '/wB.svg', wN: P_BASE + '/wN.svg', wP: P_BASE + '/wP.svg',
  bK: P_BASE + '/bK.svg', bQ: P_BASE + '/bQ.svg', bR: P_BASE + '/bR.svg',
  bB: P_BASE + '/bB.svg', bN: P_BASE + '/bN.svg', bP: P_BASE + '/bP.svg',
};

const TCS: [string, string, string][] = [
  ['60+0', '1 мин', 'Пуля'],
  ['180+0', '3 мин', 'Блиц'],
  ['180+2', '3 | 2', 'Блиц'],
  ['300+0', '5 мин', 'Блиц'],
  ['600+0', '10 мин', 'Рапид'],
  ['900+10', '15 | 10', 'Рапид'],
];

const BOTS = [
  { id: '400', name: 'Мартин', rating: 250, tag: 'Новичок', avatar: '👨🏻' },
  { id: '800', name: 'Эмир', rating: 800, tag: 'Любитель', avatar: '🧑🏽' },
  { id: '1200', name: 'Свен', rating: 1100, tag: 'Клубный', avatar: '🧔🏼' },
  { id: '1600', name: 'Нельсон', rating: 1300, tag: 'Агрессор', avatar: '🕴🏾' },
  { id: '2000', name: 'Антонио', rating: 1500, tag: 'Мастер', avatar: '🎩' },
  { id: '2200', name: 'Магнус', rating: 2882, tag: 'Чемпион', avatar: '👑' },
];

const THEMES: Record<BoardTheme, { name: string; light: string; dark: string; sel: string; last: string }> = {
  chesscom: { name: 'Классика', light: '#ebecd0', dark: '#739552', sel: '#f5f682', last: 'rgba(245, 246, 130, 0.55)' },
  wood: { name: 'Дерево', light: '#f0d9b5', dark: '#b58863', sel: '#cdd26a', last: 'rgba(205, 210, 106, 0.55)' },
  tournament: { name: 'Турнир', light: '#dee3e6', dark: '#8ca2ad', sel: '#7fa650', last: 'rgba(127, 166, 80, 0.45)' },
};

const REASON: Record<string, string> = {
  checkmate: 'мат', resignation: 'сдача', timeout: 'время вышло', stalemate: 'пат',
  'insufficient material': 'недостаточно материала', 'threefold repetition': 'повторение ходов',
  'fifty-move rule': 'правило 50 ходов', agreement: 'ничья по соглашению', abandonment: 'соперник вышел',
};

const PUZ: [string, string[], string, number][] = [
  ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', ['d1d8'], 'Мат по 8-й горизонтали', 450],
  ['k7/8/1K6/8/8/8/8/7R w - - 0 1', ['h1h8'], 'Линейный мат ладьёй', 500],
  ['7k/P7/6K1/8/8/8/8/8 w - - 0 1', ['a7a8q'], 'Превращение с матом', 600],
  ['r1bqkb1r/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1', ['f3f7'], 'Детский мат', 650],
  ['r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 0', ['d5f6', 'g7f6', 'c4f7'], 'Мат Легаля', 1050],
  ['r1b1kb1r/pppp1ppp/5q2/4n3/3KP3/2N5/PPP2PPP/R1BQ1B1R b kq - 0 1', ['f8c5', 'd4c5', 'f6b6'], 'Атака на короля', 1200],
  ['5rk1/pp4pp/4p3/2R3Q1/3n4/2q4r/P1P2PPP/5RK1 b - - 0 1', ['d4e2', 'g1h1', 'h3h2', 'h1h2', 'f8h8'], 'Жертва ладьи и мат', 1400],
  ['2rr3k/pp3pp1/1nnqbN1p/3pN3/2pP4/2P3Q1/PPB2PPP/R4RK1 w - - 0 1', ['g3g6', 'f7g6', 'e5g6'], 'Спёртый мат', 1550],
];

const VAL: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function evalPos(chess: Chess): number {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -9999 : 9999;
  if (chess.isDraw()) return 0;
  let s = 0;
  const b = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p) continue;
      let v = VAL[p.type] || 0;
      if (p.type !== 'k') v += ((3.5 - Math.abs(3.5 - r)) + (3.5 - Math.abs(3.5 - c))) * 6;
      s += p.color === 'w' ? v : -v;
    }
  }
  return s;
}
function pickBotMove(fen: string, level: string): string | null {
  const g = new Chess(fen);
  const moves = g.moves({ verbose: true });
  if (!moves.length) return null;
  const lvl = Number(level);
  if (lvl <= 400 && Math.random() < 0.55) {
    const m = moves[Math.floor(Math.random() * moves.length)];
    return m.from + m.to + (m.promotion || '');
  }
  const depth = lvl >= 2000 ? 3 : lvl >= 1200 ? 2 : 1;
  const isW = g.turn() === 'w';
  function mm(ch: Chess, d: number, a: number, b: number, max: boolean): number {
    if (d === 0 || ch.isGameOver()) return evalPos(ch);
    const ms = ch.moves({ verbose: true });
    if (max) {
      let best = -99999;
      for (const m of ms) {
        ch.move(m);
        best = Math.max(best, mm(ch, d - 1, a, b, false));
        ch.undo();
        a = Math.max(a, best);
        if (b <= a) break;
      }
      return best;
    }
    let best = 99999;
    for (const m of ms) {
      ch.move(m);
      best = Math.min(best, mm(ch, d - 1, a, b, true));
      ch.undo();
      b = Math.min(b, best);
      if (b <= a) break;
    }
    return best;
  }
  let bestM = moves[0];
  let bestV = isW ? -99999 : 99999;
  for (const m of [...moves].sort(() => Math.random() - 0.5)) {
    g.move(m);
    const v = mm(g, depth - 1, -99999, 99999, !isW);
    g.undo();
    if ((isW && v > bestV) || (!isW && v < bestV)) {
      bestV = v;
      bestM = m;
    }
  }
  return bestM.from + bestM.to + (bestM.promotion || '');
}

let actx: AudioContext | null = null;
function playWood(type: 'move' | 'capture' | 'castle' | 'check' | 'end', muted: boolean) {
  if (muted) return;
  try {
    if (!actx) {
      const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (C) actx = new C();
    }
    if (!actx) return;
    if (actx.state === 'suspended') actx.resume();
    const knock = (delay: number, freq: number, vol: number) => {
      if (!actx) return;
      const t = actx.currentTime + delay;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.055);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      o.connect(g);
      g.connect(actx.destination);
      o.start(t);
      o.stop(t + 0.065);
    };
    if (type === 'move') knock(0, 175, 0.35);
    else if (type === 'castle') { knock(0, 170, 0.32); knock(0.085, 195, 0.32); }
    else if (type === 'capture') { knock(0, 130, 0.5); knock(0.015, 290, 0.25); }
    else if (type === 'check') { knock(0, 185, 0.35); knock(0.06, 620, 0.16); }
    else { knock(0, 440, 0.18); knock(0.09, 554, 0.18); knock(0.18, 659, 0.2); }
  } catch {}
}

function fmtTime(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
}

function getMaterialInfo(fen: string) {
  const ch = new Chess(fen);
  const b = ch.board();
  const start: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const wCur: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const bCur: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  let wPts = 0;
  let bPts = 0;
  const pts: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p || p.type === 'k') continue;
      if (p.color === 'w') {
        wCur[p.type]++;
        wPts += pts[p.type];
      } else {
        bCur[p.type]++;
        bPts += pts[p.type];
      }
    }
  }

  const order = ['q', 'r', 'b', 'n', 'p'];
  const wCaptured: string[] = [];
  const bCaptured: string[] = [];
  for (const t of order) {
    for (let i = 0; i < Math.max(0, start[t] - bCur[t]); i++) wCaptured.push('b' + t.toUpperCase());
    for (let i = 0; i < Math.max(0, start[t] - wCur[t]); i++) bCaptured.push('w' + t.toUpperCase());
  }

  return {
    wCaptured,
    bCaptured,
    wAdv: wPts > bPts ? wPts - bPts : 0,
    bAdv: bPts > wPts ? bPts - wPts : 0,
  };
}
function ChessBoard({
  fen,
  flip,
  canMove,
  side,
  lastMove,
  theme,
  onMove,
}: {
  fen: string;
  flip: boolean;
  canMove: boolean;
  side: Col | 'both';
  lastMove: [string, string] | null;
  theme: BoardTheme;
  onMove: (from: Square, to: Square, promo?: string) => boolean;
}) {
  const [sel, setSel] = useState<Square | null>(null);
  const [promoTo, setPromoTo] = useState<{ from: Square; to: Square } | null>(null);
  const [animMove, setAnimMove] = useState<{ to: string; dx: number; dy: number } | null>(null);
  const prevFenRef = useRef(fen);

  const chess = useMemo(() => new Chess(fen), [fen]);
  const board = chess.board();
  const t = THEMES[theme];

  useEffect(() => {
    if (prevFenRef.current !== fen && lastMove) {
      const [from, to] = lastMove;
      const fc = from.charCodeAt(0) - 97;
      const fr = 8 - Number(from[1]);
      const tc = to.charCodeAt(0) - 97;
      const tr = 8 - Number(to[1]);
      const dx = (flip ? fc - tc : tc - fc) * 100;
      const dy = (flip ? fr - tr : tr - fr) * 100;
      setAnimMove({ to, dx: -dx, dy: -dy });
      const id = requestAnimationFrame(() => {
        requestAnimationFrame(() => setAnimMove(null));
      });
      prevFenRef.current = fen;
      return () => cancelAnimationFrame(id);
    }
    prevFenRef.current = fen;
  }, [fen, lastMove, flip]);

  const legalTargets = useMemo(() => {
    if (!sel) return new Map<string, boolean>();
    const map = new Map<string, boolean>();
    for (const m of chess.moves({ square: sel, verbose: true })) {
      map.set(m.to, Boolean(m.captured));
    }
    return map;
  }, [chess, sel]);

  const checkSq = useMemo(() => {
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.type === 'k' && p.color === turn) return 'abcdefgh'[c] + (8 - r);
      }
    }
    return null;
  }, [chess, board]);

  useEffect(() => {
    setSel(null);
    setPromoTo(null);
  }, [fen]);

  const rows = Array.from({ length: 8 }, (_, i) => (flip ? 7 - i : i));
  const cols = Array.from({ length: 8 }, (_, i) => (flip ? 7 - i : i));

  function handleSquareClick(sq: Square) {
    if (!canMove) return;
    if (sel) {
      if (sel === sq) {
        setSel(null);
        return;
      }
      if (legalTargets.has(sq)) {
        const piece = chess.get(sel);
        const isPromo =
          piece?.type === 'p' &&
          ((piece.color === 'w' && sq[1] === '8') || (piece.color === 'b' && sq[1] === '1'));
        if (isPromo) {
          setPromoTo({ from: sel, to: sq });
          return;
        }
        if (onMove(sel, sq)) {
          setSel(null);
          return;
        }
      }
    }
    const p = chess.get(sq);
    if (p && p.color === chess.turn() && (side === 'both' || p.color === side)) {
      setSel(sq);
    } else {
      setSel(null);
    }
  }

  return (
    <div className="relative w-full aspect-square rounded-md overflow-hidden shadow-2xl select-none touch-manipulation">
      <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
        {rows.map((r, ri) =>
          cols.map((c, ci) => {
            const sq = ('abcdefgh'[c] + (8 - r)) as Square;
            const isDark = (r + c) % 2 === 1;
            const p = board[r][c];
            const isSel = sel === sq;
            const isLast = lastMove && (lastMove[0] === sq || lastMove[1] === sq);
            const isCheck = checkSq === sq;
            const targetCap = legalTargets.get(sq);
            const isSliding = animMove && animMove.to === sq;

            let bg = isDark ? t.dark : t.light;
            if (isSel) bg = t.sel;

            return (
              <div
                key={sq}
                onClick={() => handleSquareClick(sq)}
                style={{ backgroundColor: bg }}
                className="relative flex items-center justify-center cursor-pointer"
              >
                {isLast && !isSel && (
                  <div className="absolute inset-0 pointer-events-none" style={{ backgroundColor: t.last }} />
                )}
                {isCheck && (
                  <div
                    className="absolute inset-0 pointer-events-none"
                    style={{ background: 'radial-gradient(circle, rgba(235,30,30,0.9) 0%, rgba(235,30,30,0) 75%)' }}
                  />
                )}
                {ci === 0 && (
                  <span
                    style={{ color: isDark ? t.light : t.dark }}
                    className="absolute top-0.5 left-1 text-[10px] font-extrabold leading-none pointer-events-none"
                  >
                    {8 - r}
                  </span>
                )}
                {ri === 7 && (
                  <span
                    style={{ color: isDark ? t.light : t.dark }}
                    className="absolute bottom-0.5 right-1 text-[10px] font-extrabold leading-none pointer-events-none"
                  >
                    {'abcdefgh'[c]}
                  </span>
                )}
                {p && (
                  <img
                    src={PIECE_SVG[p.color + p.type.toUpperCase()]}
                    alt=""
                    draggable={false}
                    style={
                      isSliding
                        ? { transform: 'translate(' + animMove.dx + '%, ' + animMove.dy + '%)', transition: 'none' }
                        : { transform: 'translate(0%, 0%)', transition: 'transform 170ms cubic-bezier(0.2, 0.8, 0.2, 1)' }
                    }
                    className="w-[88%] h-[88%] object-contain z-10 pointer-events-none"
                  />
                )}
                {targetCap !== undefined && (
                  <div
                    className={
                      'z-20 pointer-events-none rounded-full ' +
                      (targetCap ? 'w-[88%] h-[88%] border-[5px] border-black/15' : 'w-[32%] h-[32%] bg-black/15')
                    }
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {promoTo && (
        <div className="absolute inset-0 bg-black/70 z-30 flex items-center justify-center gap-2 p-4">
          {(['q', 'r', 'b', 'n'] as const).map((pr) => {
            const col = chess.turn();
            return (
              <button
                key={pr}
                onClick={() => {
                  onMove(promoTo.from, promoTo.to, pr);
                  setPromoTo(null);
                  setSel(null);
                }}
                className="w-16 h-16 bg-[#262421] active:bg-[#81b64c] rounded-xl flex items-center justify-center border border-white/20 shadow-2xl"
              >
                <img src={PIECE_SVG[col + pr.toUpperCase()]} alt={pr} className="w-12 h-12" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
export function App() {
  const [tab, setTab] = useState<TabMode>('play');
  const [theme, setTheme] = useState<BoardTheme>(() => (localStorage.getItem('tf_theme') as BoardTheme) || 'chesscom');
  const [muted, setMuted] = useState(false);
  const [nickname, setNickname] = useState(() => localStorage.getItem('tf_nick') || 'ChessPlayer_' + Math.floor(100 + Math.random() * 900));
  const [localRating, setLocalRating] = useState(() => Number(localStorage.getItem('tf_elo')) || 1200);
  const [toast, setToast] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const [online, setOnline] = useState(false);
  const [waking, setWaking] = useState(false);
  const [searching, setSearching] = useState(false);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);

  const [selectedTc, setSelectedTc] = useState('180+0');
  const [botLevel, setBotLevel] = useState('1200');
  const [playerColor, setPlayerColor] = useState<'w' | 'b' | 'random'>('w');

  const [inGame, setInGame] = useState(false);
  const [mode, setMode] = useState<'bot' | 'online' | 'analysis'>('bot');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [mySide, setMySide] = useState<Col>('w');
  const [flip, setFlip] = useState(false);
  const [oppName, setOppName] = useState('Мартин');
  const [oppRating, setOppRating] = useState(250);
  const [oppAvatar, setOppAvatar] = useState('👨🏻');
  const [fen, setFen] = useState(() => new Chess().fen());
  const [fens, setFens] = useState<string[]>(() => [new Chess().fen()]);
  const [history, setHistory] = useState<string[]>([]);
  const [viewIdx, setViewIdx] = useState<number | null>(null);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [wTime, setWTime] = useState(180);
  const [bTime, setBTime] = useState(180);
  const [incSec, setIncSec] = useState(0);
  const [over, setOver] = useState<Over | null>(null);
  const [drawOffered, setDrawOffered] = useState(false);
  const [reviewStats, setReviewStats] = useState<{ acc: number; best: number; mistakes: number; blunders: number } | null>(null);

  const [puzIdx, setPuzIdx] = useState(0);
  const [puzFen, setPuzFen] = useState(PUZ[0][0]);
  const [puzStep, setPuzStep] = useState(0);
  const [puzStatus, setPuzStatus] = useState<'playing' | 'solved' | 'wrong'>('playing');
  const [puzRating, setPuzRating] = useState(() => Number(localStorage.getItem('tf_puz_elo')) || 800);
  const [puzStreak, setPuzStreak] = useState(0);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }

  async function wakeServer() {
    setWaking(true);
    try {
      await fetch(SERVER_URL);
      showToast('Подключаемся к серверу...');
    } catch {
      showToast('Сервер просыпается, подождите 10 сек');
    } finally {
      setTimeout(() => setWaking(false), 2500);
    }
  }

  useEffect(() => {
    const s = io(SERVER_URL, { transports: ['websocket', 'polling'] });
    socketRef.current = s;
    s.on('connect', () => setOnline(true));
    s.on('disconnect', () => {
      setOnline(false);
      setSearching(false);
    });
    s.on('invite_created', ({ code }: { code: string }) => setInviteCode(code));
    s.on('game_start', (data: { roomId: string; color: Col; fen: string; opponent?: string; opponentRating?: number; whiteTime?: number; blackTime?: number; increment?: number }) => {
      const startFen = data.fen || new Chess().fen();
      setSearching(false);
      setInviteCode(null);
      setDrawOffered(false);
      setMode('online');
      setRoomId(data.roomId);
      setMySide(data.color);
      setFlip(data.color === 'b');
      setOppName(data.opponent || 'Соперник');
      setOppRating(data.opponentRating || 1200);
      setOppAvatar('🌍');
      setFen(startFen);
      setFens([startFen]);
      setHistory([]);
      setViewIdx(null);
      setLastMove(null);
      setWTime(data.whiteTime ?? 180);
      setBTime(data.blackTime ?? 180);
      setIncSec(data.increment ?? 0);
      setOver(null);
      setReviewStats(null);
      setInGame(true);
      playWood('move', muted);
    });
    s.on('move_made', (data: { fen: string; from: string; to: string; san?: string; whiteTime?: number; blackTime?: number }) => {
      setFen(data.fen);
      setFens((prev) => [...prev, data.fen]);
      if (data.san) setHistory((prev) => [...prev, data.san!]);
      setLastMove([data.from, data.to]);
      if (typeof data.whiteTime === 'number') setWTime(data.whiteTime);
      if (typeof data.blackTime === 'number') setBTime(data.blackTime);
      playWood('move', muted);
    });
    s.on('draw_offered', () => {
      setDrawOffered(true);
      showToast('Соперник предлагает ничью');
    });
    s.on('game_over', (data: Over) => {
      setOver(data);
      setDrawOffered(false);
      playWood('end', muted);
    });
    s.on('error_msg', (msg: string) => {
      showToast(msg);
      setSearching(false);
    });
    return () => { s.disconnect(); };
  }, []);

  useEffect(() => {
    if (!inGame || over || mode === 'analysis') return;
    const turn = new Chess(fen).turn();
    const id = setInterval(() => {
      if (turn === 'w') {
        setWTime((t) => {
          if (t <= 1) { setOver({ result: 'Победа чёрных', reason: 'timeout' }); return 0; }
          return t - 1;
        });
      } else {
        setBTime((t) => {
          if (t <= 1) { setOver({ result: 'Победа белых', reason: 'timeout' }); return 0; }
          return t - 1;
        });
      }
    }, 1000);
    return () => clearInterval(id);
  }, [inGame, over, mode, fen]);
  useEffect(() => {
    if (!inGame || mode !== 'bot' || over) return;
    const ch = new Chess(fen);
    if (ch.turn() === mySide) return;

    const timer = setTimeout(() => {
      const uci = pickBotMove(fen, botLevel);
      if (!uci) return;
      const from = uci.slice(0, 2) as Square;
      const to = uci.slice(2, 4) as Square;
      const promotion = uci[4];
      const move = ch.move({ from, to, promotion });
      if (!move) return;

      const nextFen = ch.fen();
      setFen(nextFen);
      setFens((prev) => [...prev, nextFen]);
      setHistory((prev) => [...prev, move.san]);
      setLastMove([from, to]);
      if (ch.turn() === 'w') setBTime((t) => t + incSec);
      else setWTime((t) => t + incSec);

      if (ch.isCheckmate()) {
        setOver({ result: 'Поражение', reason: 'checkmate' });
        playWood('end', muted);
      } else if (ch.isDraw()) {
        setOver({ result: 'Ничья', reason: ch.isStalemate() ? 'stalemate' : 'threefold repetition' });
        playWood('end', muted);
      } else {
        playWood(ch.inCheck() ? 'check' : move.captured ? 'capture' : 'move', muted);
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [inGame, mode, over, fen, mySide, botLevel, incSec, muted]);

  function startBotGame(level: string) {
    const bot = BOTS.find((b) => b.id === level) || BOTS[2];
    const side: Col = playerColor === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : playerColor;
    const [base, inc] = selectedTc.split('+').map(Number);
    const startFen = new Chess().fen();

    setBotLevel(level);
    setMode('bot');
    setMySide(side);
    setFlip(side === 'b');
    setOppName(bot.name);
    setOppRating(bot.rating);
    setOppAvatar(bot.avatar);
    setFen(startFen);
    setFens([startFen]);
    setHistory([]);
    setViewIdx(null);
    setLastMove(null);
    setWTime(base || 180);
    setBTime(base || 180);
    setIncSec(inc || 0);
    setOver(null);
    setDrawOffered(false);
    setReviewStats(null);
    setInGame(true);
    playWood('move', muted);
  }

  function handlePlayerMove(from: Square, to: Square, promo?: string): boolean {
    const ch = new Chess(fen);
    try {
      const move = ch.move({ from, to, promotion: promo });
      if (!move) return false;

      if (mode === 'online') {
        socketRef.current?.emit('make_move', { roomId, from, to, promotion: promo });
      }

      const nextFen = ch.fen();
      setFen(nextFen);
      setFens((prev) => [...prev, nextFen]);
      setHistory((prev) => [...prev, move.san]);
      setLastMove([from, to]);

      if (mode !== 'analysis') {
        if (move.color === 'w') setWTime((t) => t + incSec);
        else setBTime((t) => t + incSec);
      }

      if (ch.isCheckmate()) {
        setOver({ result: mode === 'analysis' ? 'Мат' : 'Победа!', reason: 'checkmate' });
        if (mode === 'bot') {
          const nextElo = localRating + 12;
          setLocalRating(nextElo);
          localStorage.setItem('tf_elo', String(nextElo));
        }
        playWood('end', muted);
      } else if (ch.isDraw()) {
        setOver({ result: 'Ничья', reason: ch.isStalemate() ? 'stalemate' : 'insufficient material' });
        playWood('end', muted);
      } else {
        playWood(ch.inCheck() ? 'check' : move.captured ? 'capture' : move.san.startsWith('O-O') ? 'castle' : 'move', muted);
      }
      return true;
    } catch {
      return false;
    }
  }

  function runGameReview() {
    let best = 0;
    let mistakes = 0;
    let blunders = 0;
    for (let i = 1; i < fens.length; i++) {
      const prev = evalPos(new Chess(fens[i - 1]));
      const curr = evalPos(new Chess(fens[i]));
      const diff = Math.abs(curr - prev);
      if (diff < 65) best++;
      else if (diff > 260) blunders++;
      else if (diff > 140) mistakes++;
    }
    const total = Math.max(1, fens.length - 1);
    const acc = Math.max(32, Math.min(99, Math.round(100 - blunders * 16 - mistakes * 7 - (total - best) * 2)));
    setReviewStats({ acc, best, mistakes, blunders });
  }

  function handlePuzzleMove(from: Square, to: Square, promotion?: string): boolean {
    const ch = new Chess(puzFen);
    const [, sol, , rating] = PUZ[puzIdx];
    try {
      const m = ch.move({ from, to, promotion });
      if (!m) return false;
    } catch {
      return false;
    }

    if (from + to + (promotion || '') === sol[puzStep]) {
      const next = puzStep + 1;
      if (next >= sol.length) {
        setPuzFen(ch.fen());
        setPuzStatus('solved');
        const nextElo = puzRating + Math.max(8, Math.round((rating - puzRating) / 25) + 12);
        setPuzRating(nextElo);
        setPuzStreak((s) => s + 1);
        localStorage.setItem('tf_puz_elo', String(nextElo));
        playWood('end', muted);
      } else {
        const rep = sol[next];
        ch.move({ from: rep.slice(0, 2) as Square, to: rep.slice(2, 4) as Square, promotion: rep[4] });
        setPuzFen(ch.fen());
        setPuzStep(next + 1);
        playWood('move', muted);
      }
      return true;
    }
    setPuzStatus('wrong');
    setPuzStreak(0);
    playWood('capture', muted);
    return false;
  }

  const activeFen = viewIdx !== null && fens[viewIdx] ? fens[viewIdx] : fen;
  const activeTurn = useMemo(() => new Chess(activeFen).turn(), [activeFen]);
  const mat = useMemo(() => getMaterialInfo(activeFen), [activeFen]);
  const evalScore = useMemo(() => evalPos(new Chess(activeFen)), [activeFen]);
  const evalPct = Math.max(5, Math.min(95, 50 + evalScore / 22));
  const puzSide: Col = useMemo(() => new Chess(PUZ[puzIdx][0]).turn(), [puzIdx]);
  const topCol: Col = flip ? 'w' : 'b';
  const botCol: Col = flip ? 'b' : 'w';
  const topCaptured = topCol === 'w' ? mat.wCaptured : mat.bCaptured;
  const botCaptured = botCol === 'w' ? mat.wCaptured : mat.bCaptured;
  const topAdv = topCol === 'w' ? mat.wAdv : mat.bAdv;
  const botAdv = botCol === 'w' ? mat.wAdv : mat.bAdv;
  const topClock = topCol === 'w' ? wTime : bTime;
  const botClock = botCol === 'w' ? wTime : bTime;

  return (
    <div className="min-h-screen bg-[#302e2b] text-[#f3f3f3] flex flex-col pb-16 font-sans select-none">
      <header className="bg-[#262421] border-b border-black/30 px-3 py-2 flex items-center justify-between sticky top-0 z-40">
        <button onClick={() => { setInGame(false); setTab('play'); }} className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#81b64c] border-b-2 border-[#5d8734] flex items-center justify-center shadow">
            <Crown className="w-5 h-5 text-white" />
          </div>
          <div className="text-left">
            <div className="font-black text-base tracking-tight leading-none">
              Chess<span className="text-[#81b64c]">.com</span>
            </div>
            <div className="text-[10px] text-white/50 flex items-center gap-1 mt-0.5">
              <span className={'w-2 h-2 rounded-full ' + (online ? 'bg-[#81b64c]' : 'bg-amber-500 animate-pulse')} />
              {online ? 'Онлайн активен' : 'Сервер спит'}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1.5">
          {!online && (
            <button
              onClick={wakeServer}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 text-[11px] font-bold flex items-center gap-1"
            >
              <RefreshCw className={'w-3 h-3 ' + (waking ? 'animate-spin' : '')} />
              {waking ? 'Запуск...' : 'Разбудить'}
            </button>
          )}
          <button
            onClick={() => setMuted((m) => !m)}
            className="p-2 rounded-lg bg-[#383531] text-white/80 active:scale-95"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-[#211f1c] border border-[#81b64c] px-4 py-2 rounded-xl shadow-2xl text-xs font-bold whitespace-nowrap">
          {toast}
        </div>
      )}

      {inGame && (
        <main className="max-w-md w-full mx-auto px-2.5 pt-2 flex flex-col gap-1.5">
          {/* Верхний игрок (Соперник) */}
          <div className="flex items-center justify-between py-1">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-9 h-9 rounded-md bg-[#262421] border border-white/10 flex items-center justify-center text-xl shrink-0">
                {mode === 'analysis' ? '🔍' : oppAvatar}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-xs truncate">
                    {mode === 'analysis' ? 'Анализ позиции' : oppName}
                  </span>
                  {mode !== 'analysis' && (
                    <span className="text-[11px] text-white/50 font-semibold">({oppRating})</span>
                  )}
                </div>
                <div className="flex items-center gap-0.5 h-4 mt-0.5">
                  {topCaptured.map((pc, idx) => (
                    <img key={idx} src={PIECE_SVG[pc]} alt="" className="w-3.5 h-3.5 -ml-1 first:ml-0" />
                  ))}
                  {topAdv > 0 && <span className="text-[10px] font-bold text-white/60 ml-1">+{topAdv}</span>}
                </div>
              </div>
            </div>

            {mode !== 'analysis' && (
              <div
                className={
                  'px-3 py-1.5 rounded-md font-mono font-extrabold text-base tracking-tight ' +
                  (activeTurn === topCol && !over
                    ? topClock <= 15
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-white text-[#262421]'
                    : 'bg-[#211f1c] text-white/45')
                }
              >
                {fmtTime(topClock)}
              </div>
            )}
          </div>

          {/* Полоса оценки + Доска */}
          <div className="flex gap-1.5 items-stretch">
            <div className="w-3 rounded overflow-hidden bg-[#1b1a18] border border-black/40 flex flex-col justify-end shrink-0 relative">
              <div
                style={{ height: (flip ? 100 - evalPct : evalPct) + '%' }}
                className="bg-[#f3f3f3] transition-all duration-300"
              />
            </div>
            <div className="flex-1">
              <ChessBoard
                fen={activeFen}
                flip={flip}
                canMove={!over && viewIdx === null}
                side={mode === 'analysis' ? 'both' : mySide}
                lastMove={lastMove}
                theme={theme}
                onMove={handlePlayerMove}
              />
            </div>
          </div>

          {/* Нижний игрок (Вы) */}
          <div className="flex items-center justify-between py-1">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-9 h-9 rounded-md bg-[#81b64c] flex items-center justify-center text-sm font-black text-white shrink-0">
                {nickname[0].toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-xs truncate">{nickname}</span>
                  <span className="text-[11px] text-white/50 font-semibold">({localRating})</span>
                </div>
                <div className="flex items-center gap-0.5 h-4 mt-0.5">
                  {botCaptured.map((pc, idx) => (
                    <img key={idx} src={PIECE_SVG[pc]} alt="" className="w-3.5 h-3.5 -ml-1 first:ml-0" />
                  ))}
                  {botAdv > 0 && <span className="text-[10px] font-bold text-white/60 ml-1">+{botAdv}</span>}
                </div>
              </div>
            </div>

            {mode !== 'analysis' && (
              <div
                className={
                  'px-3 py-1.5 rounded-md font-mono font-extrabold text-base tracking-tight ' +
                  (activeTurn === botCol && !over
                    ? botClock <= 15
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-white text-[#262421]'
                    : 'bg-[#211f1c] text-white/45')
                }
              >
                {fmtTime(botClock)}
              </div>
            )}
          </div>
          {drawOffered && !over && (
            <div className="bg-[#262421] border border-[#81b64c] p-2.5 rounded-xl flex items-center justify-between">
              <span className="text-xs font-bold">Соперник предлагает ничью</span>
              <div className="flex gap-1.5">
                <button
                  onClick={() => {
                    socketRef.current?.emit('accept_draw', { roomId });
                    setDrawOffered(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#81b64c] text-xs font-extrabold"
                >
                  Принять
                </button>
                <button
                  onClick={() => setDrawOffered(false)}
                  className="px-3 py-1.5 rounded-lg bg-[#383531] text-xs font-bold"
                >
                  Отмена
                </button>
              </div>
            </div>
          )}

          {over && (
            <div className="p-3.5 rounded-2xl bg-[#262421] border-2 border-[#81b64c] shadow-2xl text-center">
              <div className="flex items-center justify-center gap-1.5 text-lg font-black text-white">
                <Trophy className="w-5 h-5 text-[#81b64c]" />
                <span>{over.result}</span>
              </div>
              <div className="text-[11px] text-white/60 mb-3">
                {REASON[over.reason] || over.reason}
              </div>

              {!reviewStats ? (
                <button
                  onClick={runGameReview}
                  className="w-full py-2.5 rounded-xl bg-[#81b64c] border-b-4 border-[#5d8734] active:translate-y-0.5 font-extrabold text-xs flex items-center justify-center gap-1.5 mb-2"
                >
                  <Sparkles className="w-4 h-4" /> Обзор партии (Game Review)
                </button>
              ) : (
                <div className="bg-[#1b1a18] p-2.5 rounded-xl mb-2.5 border border-white/10">
                  <div className="flex items-center justify-between px-2 pb-2 mb-2 border-b border-white/10">
                    <span className="text-xs font-bold text-white/70">Точность игры</span>
                    <span className="text-base font-black text-[#81b64c]">{reviewStats.acc}%</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1 text-center">
                    <div>
                      <div className="font-black text-sm text-[#9ee05a]">{reviewStats.best}</div>
                      <div className="text-[10px] text-white/50">Лучших</div>
                    </div>
                    <div>
                      <div className="font-black text-sm text-amber-400">{reviewStats.mistakes}</div>
                      <div className="text-[10px] text-white/50">Ошибок</div>
                    </div>
                    <div>
                      <div className="font-black text-sm text-rose-400">{reviewStats.blunders}</div>
                      <div className="text-[10px] text-white/50">Зевков</div>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => (mode === 'bot' ? startBotGame(botLevel) : setInGame(false))}
                  className="py-2.5 rounded-xl bg-[#383531] font-extrabold text-xs"
                >
                  Новая игра
                </button>
                <button
                  onClick={() => setInGame(false)}
                  className="py-2.5 rounded-xl bg-[#211f1c] text-white/70 font-bold text-xs"
                >
                  В меню
                </button>
              </div>
            </div>
          )}

          {/* Лента ходов и кнопки управления */}
          <div className="bg-[#262421] p-2 rounded-xl border border-black/30 flex flex-col gap-2">
            <div className="flex gap-1 overflow-x-auto pb-1 font-mono text-xs">
              {history.length === 0 ? (
                <span className="text-white/40 text-[11px] px-1">Сделайте первый ход</span>
              ) : (
                history.map((san, idx) => (
                  <button
                    key={idx}
                    onClick={() => setViewIdx(idx + 1)}
                    className={
                      'px-2 py-1 rounded shrink-0 ' +
                      (viewIdx === idx + 1 ? 'bg-[#81b64c] text-white font-bold' : 'bg-[#302e2b] text-white/80')
                    }
                  >
                    {idx % 2 === 0 ? Math.floor(idx / 2) + 1 + '. ' : ''}{san}
                  </button>
                ))
              )}
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              <button
                onClick={() => setInGame(false)}
                className="py-2 rounded-lg bg-[#302e2b] text-xs font-bold text-white/80"
              >
                Меню
              </button>
              <button
                onClick={() => setViewIdx((v) => Math.max(0, (v ?? fens.length - 1) - 1))}
                className="py-2 rounded-lg bg-[#302e2b] flex justify-center items-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewIdx((v) => (v === null || v + 1 >= fens.length - 1 ? null : v + 1))}
                className="py-2 rounded-lg bg-[#302e2b] flex justify-center items-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => setFlip((f) => !f)}
                className="py-2 rounded-lg bg-[#302e2b] flex justify-center items-center"
              >
                <ArrowUpDown className="w-4 h-4" />
              </button>
              {!over && mode !== 'analysis' ? (
                <div className="grid grid-cols-2 gap-1">
                  {mode === 'online' && (
                    <button
                      onClick={() => {
                        socketRef.current?.emit('offer_draw', { roomId });
                        showToast('Ничья предложена');
                      }}
                      className="py-2 rounded-lg bg-[#302e2b] text-amber-300 flex justify-center items-center"
                    >
                      <Handshake className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (mode === 'online') socketRef.current?.emit('resign', { roomId });
                      else setOver({ result: 'Поражение', reason: 'resignation' });
                    }}
                    className={'py-2 rounded-lg bg-rose-950/70 text-rose-300 flex justify-center items-center ' + (mode !== 'online' ? 'col-span-2' : '')}
                  >
                    <Flag className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => startBotGame(botLevel)}
                  className="py-2 rounded-lg bg-[#302e2b] flex justify-center items-center"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </main>
      )}
      {!inGame && tab === 'play' && (
        <main className="max-w-md w-full mx-auto p-3 flex flex-col gap-3">
          {/* Карточка онлайн-игры */}
          <div className="bg-[#262421] p-3.5 rounded-2xl border border-black/30 shadow-lg">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-extrabold text-white/80 flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-[#81b64c]" /> Контроль времени
              </span>
              <div className="flex gap-1 bg-[#1b1a18] p-1 rounded-lg">
                {(['w', 'random', 'b'] as const).map((c) => (
                  <button
                    key={c}
                    onClick={() => setPlayerColor(c)}
                    className={
                      'px-2 py-0.5 rounded text-[11px] font-bold ' +
                      (playerColor === c ? 'bg-[#81b64c] text-white' : 'text-white/50')
                    }
                  >
                    {c === 'w' ? 'Белые' : c === 'b' ? 'Чёрные' : 'Случайно'}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 mb-3">
              {TCS.map(([val, label, cat]) => (
                <button
                  key={val}
                  onClick={() => setSelectedTc(val)}
                  className={
                    'py-2 px-2 rounded-xl border text-center transition ' +
                    (selectedTc === val
                      ? 'bg-[#81b64c]/20 border-[#81b64c] text-white'
                      : 'bg-[#302e2b] border-white/5 text-white/75')
                  }
                >
                  <div className="font-black text-xs">{label}</div>
                  <div className="text-[10px] text-white/45">{cat}</div>
                </button>
              ))}
            </div>

            <button
              onClick={() => {
                if (!online) return wakeServer();
                setSearching(true);
                socketRef.current?.emit('find_match', {
                  tc: selectedTc,
                  name: nickname,
                  rating: localRating,
                });
              }}
              className="w-full py-3.5 rounded-xl bg-[#81b64c] border-b-4 border-[#5d8734] active:translate-y-0.5 font-black text-base tracking-wide shadow-xl flex items-center justify-center gap-2"
            >
              <Swords className="w-5 h-5" />
              {searching ? 'Поиск соперника...' : 'Играть онлайн'}
            </button>

            {searching && (
              <button
                onClick={() => {
                  setSearching(false);
                  socketRef.current?.emit('cancel_search');
                }}
                className="w-full mt-2 py-2 rounded-xl bg-[#302e2b] text-xs font-bold text-white/60"
              >
                Отменить поиск
              </button>
            )}
          </div>

          {/* Сыграть с другом */}
          <div className="bg-[#262421] p-3.5 rounded-2xl border border-black/30">
            <div className="text-xs font-extrabold text-white/80 mb-2 flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[#81b64c]" /> Сыграть с другом
            </div>
            {!inviteCode ? (
              <div className="flex gap-1.5">
                <button
                  onClick={() => {
                    if (!online) return wakeServer();
                    socketRef.current?.emit('create_invite', {
                      tc: selectedTc,
                      name: nickname,
                      color: playerColor,
                    });
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-[#302e2b] active:bg-[#3a3734] text-xs font-extrabold border border-white/10"
                >
                  Создать вызов
                </button>
                <input
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="КОД"
                  className="w-24 px-2 py-2 rounded-xl bg-[#1b1a18] border border-white/10 text-xs font-mono font-bold text-center uppercase"
                />
                <button
                  onClick={() => {
                    if (!joinCode.trim()) return;
                    socketRef.current?.emit('join_invite', {
                      code: joinCode.trim(),
                      name: nickname,
                    });
                  }}
                  className="px-3.5 py-2.5 rounded-xl bg-[#81b64c] border-b-2 border-[#5d8734] text-xs font-extrabold"
                >
                  Войти
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between bg-[#1b1a18] p-2.5 rounded-xl border border-[#81b64c]/40">
                <div>
                  <div className="text-[10px] text-white/50">Отправьте код другу:</div>
                  <div className="font-mono font-black text-base text-[#81b64c]">{inviteCode}</div>
                </div>
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(inviteCode);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="px-3 py-2 rounded-lg bg-[#302e2b] text-xs font-extrabold flex items-center gap-1"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[#81b64c]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Готово' : 'Копия'}
                </button>
              </div>
            )}
          </div>

          {/* Боты Chess.com */}
          <div className="bg-[#262421] p-3.5 rounded-2xl border border-black/30">
            <div className="text-xs font-extrabold text-white/80 mb-2.5 flex items-center gap-1.5">
              <Bot className="w-4 h-4 text-[#81b64c]" /> Играть с ботами
            </div>
            <div className="grid grid-cols-2 gap-2">
              {BOTS.map((b) => (
                <button
                  key={b.id}
                  onClick={() => startBotGame(b.id)}
                  className="p-2.5 rounded-xl bg-[#302e2b] active:bg-[#3a3734] border border-white/5 flex items-center gap-2.5 text-left"
                >
                  <span className="text-2xl">{b.avatar}</span>
                  <div className="min-w-0">
                    <div className="font-extrabold text-xs truncate">{b.name}</div>
                    <div className="text-[10px] text-[#81b64c] font-bold">
                      {b.rating} • {b.tag}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </main>
      )}
      {!inGame && tab === 'puzzles' && (
        <main className="max-w-md w-full mx-auto p-3 flex flex-col gap-2.5">
          <div className="bg-[#262421] p-3 rounded-xl border border-black/30 flex items-center justify-between">
            <div>
              <div className="font-extrabold text-sm">{PUZ[puzIdx][2]}</div>
              <div className="text-[11px] text-white/50">
                Ход {puzSide === 'w' ? 'белых' : 'чёрных'} • Рейтинг задачи {PUZ[puzIdx][3]}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-300 text-xs font-extrabold flex items-center gap-1">
                <Flame className="w-3.5 h-3.5" /> {puzStreak}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[#81b64c]/20 text-[#9ee05a] text-xs font-black">
                {puzRating}
              </span>
            </div>
          </div>

          <ChessBoard
            fen={puzFen}
            flip={puzSide === 'b'}
            canMove={puzStatus === 'playing'}
            side={puzSide}
            lastMove={null}
            theme={theme}
            onMove={handlePuzzleMove}
          />

          <div className="bg-[#262421] p-3 rounded-xl border border-black/30 flex items-center justify-between">
            <span className="text-xs font-extrabold">
              {puzStatus === 'playing' && 'Найдите лучший ход'}
              {puzStatus === 'solved' && <span className="text-[#9ee05a]">Верно! Задача решена</span>}
              {puzStatus === 'wrong' && <span className="text-rose-400">Неточный ход, попробуйте снова</span>}
            </span>
            <div className="flex gap-1.5">
              <button
                onClick={() => {
                  setPuzFen(PUZ[puzIdx][0]);
                  setPuzStep(0);
                  setPuzStatus('playing');
                }}
                className="px-3 py-2 rounded-lg bg-[#302e2b] text-xs font-bold"
              >
                Заново
              </button>
              <button
                onClick={() => {
                  const next = (puzIdx + 1) % PUZ.length;
                  setPuzIdx(next);
                  setPuzFen(PUZ[next][0]);
                  setPuzStep(0);
                  setPuzStatus('playing');
                }}
                className="px-3.5 py-2 rounded-lg bg-[#81b64c] border-b-2 border-[#5d8734] text-xs font-extrabold"
              >
                Дальше
              </button>
            </div>
          </div>
        </main>
      )}

      {!inGame && tab === 'profile' && (
        <main className="max-w-md w-full mx-auto p-3 flex flex-col gap-3">
          <div className="bg-[#262421] p-4 rounded-2xl border border-black/30 flex flex-col gap-3.5">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-[#81b64c] flex items-center justify-center text-xl font-black">
                {nickname[0].toUpperCase()}
              </div>
              <div>
                <div className="font-black text-base">{nickname}</div>
                <div className="text-xs text-white/50">Профиль игрока Chess.com</div>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold text-white/60 block mb-1">Никнейм</label>
              <input
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#1b1a18] border border-white/10 text-sm font-bold"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="bg-[#1b1a18] p-3 rounded-xl border border-white/5">
                <div className="text-[10px] text-white/50 font-bold">Блиц / Рапид</div>
                <div className="text-xl font-black text-[#81b64c]">{localRating}</div>
              </div>
              <div className="bg-[#1b1a18] p-3 rounded-xl border border-white/5">
                <div className="text-[10px] text-white/50 font-bold">Рейтинг задач</div>
                <div className="text-xl font-black text-amber-400">{puzRating}</div>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold text-white/60 block mb-1.5">Оформление доски</label>
              <div className="grid grid-cols-3 gap-2">
                {(Object.keys(THEMES) as BoardTheme[]).map((k) => (
                  <button
                    key={k}
                    onClick={() => setTheme(k)}
                    className={
                      'p-2.5 rounded-xl border text-xs font-extrabold flex flex-col items-center gap-1.5 ' +
                      (theme === k ? 'border-[#81b64c] bg-[#81b64c]/15' : 'border-white/10 bg-[#302e2b]')
                    }
                  >
                    <div className="w-9 h-9 rounded overflow-hidden grid grid-cols-2 shadow">
                      <div style={{ backgroundColor: THEMES[k].light }} />
                      <div style={{ backgroundColor: THEMES[k].dark }} />
                      <div style={{ backgroundColor: THEMES[k].dark }} />
                      <div style={{ backgroundColor: THEMES[k].light }} />
                    </div>
                    {THEMES[k].name}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={() => {
                localStorage.setItem('tf_nick', nickname);
                localStorage.setItem('tf_theme', theme);
                showToast('Настройки сохранены');
              }}
              className="w-full py-3 rounded-xl bg-[#81b64c] border-b-4 border-[#5d8734] active:translate-y-0.5 font-extrabold text-xs"
            >
              Сохранить настройки
            </button>
          </div>
        </main>
      )}

      <nav className="fixed bottom-0 inset-x-0 bg-[#262421] border-t border-black/40 grid grid-cols-4 py-1.5 z-40">
        <button
          onClick={() => { setInGame(false); setTab('play'); }}
          className={'flex flex-col items-center gap-0.5 text-[10px] font-extrabold ' + (!inGame && tab === 'play' ? 'text-[#81b64c]' : 'text-white/50')}
        >
          <Swords className="w-5 h-5" />
          <span>Играть</span>
        </button>
        <button
          onClick={() => { setInGame(false); setTab('puzzles'); }}
          className={'flex flex-col items-center gap-0.5 text-[10px] font-extrabold ' + (!inGame && tab === 'puzzles' ? 'text-[#81b64c]' : 'text-white/50')}
        >
          <Puzzle className="w-5 h-5" />
          <span>Задачи</span>
        </button>
        <button
          onClick={() => {
            const s = new Chess().fen();
            setMode('analysis');
            setInGame(true);
            setMySide('w');
            setFlip(false);
            setFen(s);
            setFens([s]);
            setHistory([]);
            setViewIdx(null);
            setLastMove(null);
            setOver(null);
          }}
          className={'flex flex-col items-center gap-0.5 text-[10px] font-extrabold ' + (inGame && mode === 'analysis' ? 'text-[#81b64c]' : 'text-white/50')}
        >
          <Compass className="w-5 h-5" />
          <span>Анализ</span>
        </button>
        <button
          onClick={() => { setInGame(false); setTab('profile'); }}
          className={'flex flex-col items-center gap-0.5 text-[10px] font-extrabold ' + (!inGame && tab === 'profile' ? 'text-[#81b64c]' : 'text-white/50')}
        >
          <User className="w-5 h-5" />
          <span>Профиль</span>
        </button>
      </nav>
    </div>
  );
}

export default App;
