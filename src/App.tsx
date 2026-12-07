import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowUpDown, BarChart3, Bot, Check, ChevronLeft, ChevronRight,
  ChevronsLeft, ChevronsRight, Copy, Crown, Flag, Flame, Handshake,
  Link2, Puzzle, RotateCcw, Swords, User, Volume2, VolumeX, Zap
} from 'lucide-react';

type Col = 'w' | 'b';
type BoardTheme = 'emerald' | 'wood' | 'ice';
type ViewMode = 'home' | 'online' | 'bot' | 'puzzles' | 'analysis';

interface Over {
  result: string;
  reason: string;
  ratings?: { white: { old: number; new: number }; black: { old: number; new: number } } | null;
}

const SERVER_URL = 'https://onrender.com';

const TCS: [string, string, string][] = [
  ['60+0', 'Bullet 1+0', 'Пуля · 1 мин'],
  ['180+2', 'Blitz 3+2', 'Блиц · 3+2'],
  ['600+0', 'Rapid 10+0', 'Рапид · 10 мин'],
];

const BOTS = [
  { id: '400', name: 'Миша', rating: 400, avatar: '🐣' },
  { id: '800', name: 'Алина', rating: 800, avatar: '🦊' },
  { id: '1200', name: 'Артём', rating: 1200, avatar: '🐺' },
  { id: '1600', name: 'Елена', rating: 1600, avatar: '🦅' },
  { id: '2000', name: 'Виктор', rating: 2000, avatar: '🦁' },
  { id: '2200', name: 'Магнус AI', rating: 2400, avatar: '👑' },
];

const THEMES: Record<BoardTheme, { name: string; light: string; dark: string; sel: string; last: string }> = {
  emerald: { name: 'Изумруд', light: '#eeeed2', dark: '#769656', sel: '#f6f669', last: 'rgba(246, 246, 105, 0.55)' },
  wood: { name: 'Дерево', light: '#f0d9b5', dark: '#b58863', sel: '#cdd26a', last: 'rgba(205, 210, 106, 0.55)' },
  ice: { name: 'Лёд', light: '#dee3e6', dark: '#8ca2ad', sel: '#7fa650', last: 'rgba(127, 166, 80, 0.45)' },
};

const REASON: Record<string, string> = {
  checkmate: 'мат',
  resignation: 'сдача',
  timeout: 'время вышло',
  stalemate: 'пат',
  'insufficient material': 'недостаточно материала',
  'threefold repetition': 'троекратное повторение',
  'fifty-move rule': 'правило 50 ходов',
  agreement: 'ничья по соглашению',
  abandonment: 'соперник покинул игру',
  'timeout vs insufficient material': 'время вышло, но мат невозможен',
};

const ERR: Record<string, string> = {
  ALREADY_IN_GAME: 'Вы уже в партии',
  ROOM_NOT_FOUND: 'Комната не найдена или устарела',
  OWN_ROOM: 'Это ваша собственная комната',
  HOST_OFFLINE: 'Создатель комнаты не в сети',
  OFFER_TOO_SOON: 'Подождите пару ходов перед новым предложением',
  OFFER_PENDING: 'Предложение уже отправлено',
};

const PUZ: [string, string[], string, number][] = [
  ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', ['d1d8'], 'Мат ладьёй по последней горизонтали', 400],
  ['k7/8/1K6/8/8/8/8/7R w - - 0 1', ['h1h8'], 'Мат ладьёй с помощью короля', 450],
  ['7k/P7/6K1/8/8/8/8/8 w - - 0 1', ['a7a8q'], 'Превращение пешки с матом', 450],
  ['7k/5K2/8/6Q1/8/8/8/8 w - - 0 1', ['g5g7'], 'Ферзь и король ставят мат', 500],
  ['6k1/5ppp/8/8/8/8/1Q3PPP/6K1 w - - 0 1', ['b2b8'], 'Ферзь на последнюю горизонталь', 500],
  ['r1bqkb1r/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1', ['f3f7'], 'Детский мат в один ход', 550],
  ['6k1/5p1p/6p1/8/8/8/5PPP/3R2K1 w - - 0 1', ['d1d8'], 'Слабость 8-й горизонтали', 600],
  ['r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 0', ['d5f6', 'g7f6', 'c4f7'], 'Классический мат Легаля', 950],
  ['r1b1kb1r/pppp1ppp/5q2/4n3/3KP3/2N5/PPP2PPP/R1BQ1B1R b kq - 0 1', ['f8c5', 'd4c5', 'f6b6'], 'Атака на короля в центре', 1050],
  ['5rk1/pp4pp/4p3/2R3Q1/3n4/2q4r/P1P2PPP/5RK1 b - - 0 1', ['d4e2', 'g1h1', 'h3h2', 'h1h2', 'f8h8'], 'Жертва ладьи и мат', 1200],
];

const P_BASE = ['https:/', 'raw' + '.' + 'githubusercontent' + '.' + 'com', 'lichess-org', 'lila', 'master', 'public', 'piece', 'cburnett'].join('/');



const PIECE_SVG: Record<string, string> = {
  wK: P_BASE + '/wK.svg',
  wQ: P_BASE + '/wQ.svg',
  wR: P_BASE + '/wR.svg',
  wB: P_BASE + '/wB.svg',
  wN: P_BASE + '/wN.svg',
  wP: P_BASE + '/wP.svg',
  bK: P_BASE + '/bK.svg',
  bQ: P_BASE + '/bQ.svg',
  bR: P_BASE + '/bR.svg',
  bB: P_BASE + '/bB.svg',
  bN: P_BASE + '/bN.svg',
  bP: P_BASE + '/bP.svg',
};



const VAL: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function evalPosition(chess: Chess): number {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -9999 : 9999;
  if (chess.isDraw()) return 0;
  let score = 0;
  const b = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p) continue;
      let v = VAL[p.type] || 0;
      const centerBonus = (3.5 - Math.abs(3.5 - r)) + (3.5 - Math.abs(3.5 - c));
      if (p.type === 'n' || p.type === 'b' || p.type === 'p') v += centerBonus * 6;
      score += p.color === 'w' ? v : -v;
    }
  }
  return score;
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
  const isWhite = g.turn() === 'w';

  function minimax(ch: Chess, d: number, alpha: number, beta: number, maxing: boolean): number {
    if (d === 0 || ch.isGameOver()) return evalPosition(ch);
    const ms = ch.moves({ verbose: true });
    if (maxing) {
      let best = -99999;
      for (const m of ms) {
        ch.move(m);
        best = Math.max(best, minimax(ch, d - 1, alpha, beta, false));
        ch.undo();
        alpha = Math.max(alpha, best);
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = 99999;
      for (const m of ms) {
        ch.move(m);
        best = Math.min(best, minimax(ch, d - 1, alpha, beta, true));
        ch.undo();
        beta = Math.min(beta, best);
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  let bestMove = moves[0];
  let bestVal = isWhite ? -99999 : 99999;
  const shuffled = [...moves].sort(() => Math.random() - 0.5);

  for (const m of shuffled) {
    g.move(m);
    const v = minimax(g, depth - 1, -99999, 99999, !isWhite);
    g.undo();
    if ((isWhite && v > bestVal) || (!isWhite && v < bestVal)) {
      bestVal = v;
      bestMove = m;
    }
  }
  return bestMove.from + bestMove.to + (bestMove.promotion || '');
}

function playTone(type: 'move' | 'capture' | 'check' | 'end', muted: boolean) {
  if (muted) return;
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    if (type === 'move') {
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.06);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.06);
    } else if (type === 'capture') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.1);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.start(now);
      osc.stop(now + 0.1);
    } else if (type === 'check') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.setValueAtTime(660, now + 0.07);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.start(now);
      osc.stop(now + 0.16);
    } else {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(554, now + 0.1);
      osc.frequency.setValueAtTime(659, now + 0.2);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.start(now);
      osc.stop(now + 0.35);
    }
  } catch {}
}

function fmtTime(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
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

  const chess = useMemo(() => new Chess(fen), [fen]);
  const board = chess.board();
  const t = THEMES[theme];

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
        if (p && p.type === 'k' && p.color === turn) {
          return 'abcdefgh'[c] + (8 - r);
        }
      }
    }
    return null;
  }, [chess, board]);

  useEffect(() => {
    setSel(null);
    setPromoTo(null);
  }, [fen]);

      const rows = Array.from({ length: 8 }, (v, i) => (flip ? 7 - i : i));
  const cols = Array.from({ length: 8 }, (v, i) => (flip ? 7 - i : i));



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
    <div className="relative w-full aspect-square rounded-lg overflow-hidden shadow-2xl border-2 border-[#312e2b] select-none">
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
                    style={{ background: 'radial-gradient(circle, rgba(235,30,30,0.85) 0%, rgba(235,30,30,0) 75%)' }}
                  />
                )}
                {ci === 0 && (
                  <span
                    style={{ color: isDark ? t.light : t.dark }}
                    className="absolute top-0.5 left-1 text-[10px] font-bold leading-none pointer-events-none"
                  >
                    {8 - r}
                  </span>
                )}
                {ri === 7 && (
                  <span
                    style={{ color: isDark ? t.light : t.dark }}
                    className="absolute bottom-0.5 right-1 text-[10px] font-bold leading-none pointer-events-none"
                  >
                    {'abcdefgh'[c]}
                  </span>
                )}
                {p && (
                  <img
                    src={PIECE_SVG[p.color + p.type.toUpperCase()]}
                    alt=""
                    draggable={false}
                    className="w-[84%] h-[84%] object-contain z-10 transition-transform duration-100 active:scale-110"
                  />
                )}
                {targetCap !== undefined && (
                  <div
                    className={
                      'z-20 pointer-events-none rounded-full ' +
                      (targetCap ? 'w-[85%] h-[85%] border-[5px] border-black/20' : 'w-[30%] h-[30%] bg-black/20')
                    }
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {promoTo && (
        <div className="absolute inset-0 bg-black/60 z-30 flex items-center justify-center gap-2 p-4">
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
                className="w-16 h-16 bg-[#262421] hover:bg-[#81b64c] rounded-xl flex items-center justify-center border border-white/20 shadow-xl"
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
  const [view, setView] = useState<ViewMode>('home');
  const [theme, setTheme] = useState<BoardTheme>(() => (localStorage.getItem('tf_theme') as BoardTheme) || 'emerald');
  const [muted, setMuted] = useState(false);

  const [nickname, setNickname] = useState(() => localStorage.getItem('tf_nick') || '');
  const [localRating, setLocalRating] = useState(() => Number(localStorage.getItem('tf_local_elo')) || 800);
  const [showProfileModal, setShowProfileModal] = useState(() => !localStorage.getItem('tf_nick'));
  const [draftNick, setDraftNick] = useState(nickname || 'Игрок');
  const [draftStartElo, setDraftStartElo] = useState(localRating);

  const socketRef = useRef<Socket | null>(null);
  const [online, setOnline] = useState(false);
  const [serverElo, setServerElo] = useState<Record<string, number>>({ bullet: 1200, blitz: 1200, rapid: 1200 });
  const [queueTc, setQueueTc] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [mode, setMode] = useState<'bot' | 'online' | 'analysis'>('bot');
  const [botLevel, setBotLevel] = useState('1200');
  const [botChoiceColor] = useState<'w' | 'b' | 'rand'>('w');
  const [linkTc, setLinkTc] = useState('180+2');
  const [linkColor] = useState<'w' | 'b' | 'rand'>('rand');

  const [fen, setFen] = useState(() => new Chess().fen());
  const [history, setHistory] = useState<string[]>([]);
  const [fens, setFens] = useState<string[]>([new Chess().fen()]);
  const [viewIdx, setViewIdx] = useState<number | null>(null);
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [mySide, setMySide] = useState<Col>('w');
  const [flip, setFlip] = useState(false);
  const [over, setOver] = useState<Over | null>(null);
  const [oppName, setOppName] = useState('Бот Артём (1200)');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [wTime, setWTime] = useState(180);
  const [bTime, setBTime] = useState(180);
  const [drawOffered, setDrawOffered] = useState(false);
  const [reviewStats, setReviewStats] = useState<{ acc: number; best: number; blunders: number } | null>(null);

  const [puzIdx, setPuzIdx] = useState(0);
  const [puzStep, setPuzStep] = useState(0);
  const [puzFen, setPuzFen] = useState(PUZ[0][0]);
  const [puzRating, setPuzRating] = useState(() => Number(localStorage.getItem('tf_puz_elo')) || 800);
  const [puzStreak, setPuzStreak] = useState(0);
  const [puzStatus, setPuzStatus] = useState<'solving' | 'wrong' | 'solved'>('solving');

  const activeFen = viewIdx !== null ? fens[viewIdx] : fen;
  const evalScore = useMemo(() => evalPosition(new Chess(activeFen)), [activeFen]);
  const evalPct = useMemo(() => {
    const clamped = Math.max(-1000, Math.min(1000, evalScore));
    return Math.round(50 + (clamped / 1000) * 46);
  }, [evalScore]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }

  function saveProfile() {
    const clean = draftNick.trim() || 'Игрок';
    setNickname(clean);
    setLocalRating(draftStartElo);
    localStorage.setItem('tf_nick', clean);
    localStorage.setItem('tf_local_elo', String(draftStartElo));
    setShowProfileModal(false);
  }

  useEffect(() => {
    localStorage.setItem('tf_theme', theme);
  }, [theme]);

  useEffect(() => {
    let id = localStorage.getItem('tf_pid');
    if (!id) {
      id = 'p_' + Math.random().toString(36).slice(2, 12);
      localStorage.setItem('tf_pid', id);
    }
    const s = io(SERVER_URL, { auth: { playerId: id } });
    socketRef.current = s;

    s.on('connect', () => {
      setOnline(true);
      const joinCode = new URLSearchParams(window.location.search).get('join');
      if (joinCode) {
        s.emit('join_room', { roomId: joinCode });
        window.history.replaceState({}, '', window.location.pathname);
      }
    });
    s.on('disconnect', () => setOnline(false));
    s.on('profile', (p: { ratings?: Record<string, number> }) => {
      if (p?.ratings) setServerElo(p.ratings);
    });
    s.on('error_msg', (code: string) => {
      notify(ERR[code] || code);
      setQueueTc(null);
    });
    s.on('room_created', (d: { roomId: string }) => {
      const url = window.location.origin + '/?join=' + d.roomId;
      setInviteUrl(url);
    });
    s.on('game_start', (g: { roomId: string; color: Col; fen: string; tc: string; whiteTime: number; blackTime: number }) => {
      setQueueTc(null);
      setInviteUrl(null);
      setMode('online');
      setView('online');
      setRoomId(g.roomId);
      setMySide(g.color);
      setFlip(g.color === 'b');
      setFen(g.fen);
      setFens([g.fen]);
      setHistory([]);
      setViewIdx(null);
      setLastMove(null);
      setOver(null);
      setReviewStats(null);
      setDrawOffered(false);
      setWTime(Math.round(g.whiteTime / 1000));
      setBTime(Math.round(g.blackTime / 1000));
      setOppName('Соперник (' + g.tc + ')');
      playTone('move', muted);
    });
    s.on('state', (st: { fen: string; lastMove?: [string, string]; whiteTime: number; blackTime: number; san?: string }) => {
      setFen(st.fen);
      setFens((prev) => [...prev, st.fen]);
      if (st.san) setHistory((prev) => [...prev, st.san!]);
      if (st.lastMove) setLastMove(st.lastMove);
      setViewIdx(null);
      setWTime(Math.round(st.whiteTime / 1000));
      setBTime(Math.round(st.blackTime / 1000));
      setDrawOffered(false);
      playTone('move', muted);
    });
    s.on('draw_offered', () => {
      setDrawOffered(true);
      notify('Соперник предлагает ничью');
    });
    s.on('game_over', (o: Over) => {
      setOver(o);
      playTone('end', muted);
    });

    return () => {
      s.disconnect();
    };
  }, []);
  useEffect(() => {
    if (over || view === 'home' || view === 'puzzles' || mode === 'analysis') return;
    const ch = new Chess(fen);
    if (history.length === 0) return;
    const t = setInterval(() => {
      if (ch.turn() === 'w') setWTime((v) => Math.max(0, v - 1));
      else setBTime((v) => Math.max(0, v - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [fen, over, view, mode, history.length]);

  useEffect(() => {
    if (mode !== 'bot' || view !== 'bot' || over) return;
    const ch = new Chess(fen);
    if (ch.isGameOver() || ch.turn() === mySide) return;
    const timer = setTimeout(() => {
      const uci = pickBotMove(fen, botLevel);
      if (!uci) return;
      const from = uci.slice(0, 2) as Square;
      const to = uci.slice(2, 4) as Square;
      const promotion = uci[4];
      const m = ch.move({ from, to, promotion });
      if (!m) return;
      const nextFen = ch.fen();
      setFen(nextFen);
      setFens((p) => [...p, nextFen]);
      setHistory((p) => [...p, m.san]);
      setLastMove([from, to]);
      playTone(ch.inCheck() ? 'check' : m.captured ? 'capture' : 'move', muted);
      if (ch.isGameOver()) {
        finishBotGame(ch);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [fen, mode, view, over, mySide, botLevel]);

  function finishBotGame(ch: Chess) {
    let result = 'Ничья';
    let reason = 'draw';
    let delta = 0;
    if (ch.isCheckmate()) {
      const winner: Col = ch.turn() === 'w' ? 'b' : 'w';
      const iWon = winner === mySide;
      result = iWon ? 'Победа!' : 'Поражение';
      reason = 'checkmate';
      delta = iWon ? 12 : -10;
    } else if (ch.isStalemate()) {
      reason = 'stalemate';
    }
    if (delta !== 0) {
      const nextElo = Math.max(100, localRating + delta);
      setLocalRating(nextElo);
      localStorage.setItem('tf_local_elo', String(nextElo));
    }
    setOver({ result, reason });
    playTone('end', muted);
  }

  function startBotGame(lvl = botLevel, choice = botChoiceColor) {
    const side: Col = choice === 'rand' ? (Math.random() < 0.5 ? 'w' : 'b') : choice;
    const bot = BOTS.find((b) => b.id === lvl) || BOTS[2];
    const startFen = new Chess().fen();
    setBotLevel(lvl);
    setMode('bot');
    setView('bot');
    setMySide(side);
    setFlip(side === 'b');
    setFen(startFen);
    setFens([startFen]);
    setHistory([]);
    setViewIdx(null);
    setLastMove(null);
    setOver(null);
    setReviewStats(null);
    setWTime(600);
    setBTime(600);
    setOppName(bot.avatar + ' ' + bot.name + ' (' + bot.rating + ')');
  }

  function startAnalysisBoard() {
    const startFen = new Chess().fen();
    setMode('analysis');
    setView('analysis');
    setMySide('w');
    setFlip(false);
    setFen(startFen);
    setFens([startFen]);
    setHistory([]);
    setViewIdx(null);
    setLastMove(null);
    setOver(null);
    setReviewStats(null);
  }

  function handlePlayerMove(from: Square, to: Square, promotion?: string): boolean {
    if (over || viewIdx !== null) return false;
    if (mode === 'online') {
      const ch = new Chess(fen);
      const m = ch.move({ from, to, promotion });
      if (!m) return false;
      socketRef.current?.emit('move', { roomId, from, to, promotion });
      return true;
    }
    const ch = new Chess(fen);
    const m = ch.move({ from, to, promotion });
    if (!m) return false;
    const nextFen = ch.fen();
    setFen(nextFen);
    setFens((p) => [...p, nextFen]);
    setHistory((p) => [...p, m.san]);
    setLastMove([from, to]);
    playTone(ch.inCheck() ? 'check' : m.captured ? 'capture' : 'move', muted);
    if (mode === 'bot' && ch.isGameOver()) {
      finishBotGame(ch);
    }
    return true;
  }

  function runGameReview() {
    let blunders = 0;
    let best = 0;
    for (let i = 1; i < fens.length; i += 2) {
      const prev = evalPosition(new Chess(fens[i - 1]));
      const curr = evalPosition(new Chess(fens[i]));
      const drop = mySide === 'w' ? prev - curr : curr - prev;
      if (drop > 250) blunders++;
      else if (drop <= 30) best++;
    }
    const total = Math.max(1, Math.ceil(fens.length / 2));
    const acc = Math.max(35, Math.min(99, Math.round(((total - blunders * 0.8) / total) * 100)));
    setReviewStats({ acc, best, blunders });
    setViewIdx(0);
  }

  function loadPuzzle(idx: number) {
    const cleanIdx = idx % PUZ.length;
    setPuzIdx(cleanIdx);
    setPuzStep(0);
    setPuzFen(PUZ[cleanIdx][0]);
    setPuzStatus('solving');
  }

  function handlePuzzleMove(from: Square, to: Square, promotion?: string): boolean {
    if (puzStatus !== 'solving') return false;
    const [, solution, , rating] = PUZ[puzIdx];
    const uci = from + to + (promotion || '');
    const ch = new Chess(puzFen);
    const m = ch.move({ from, to, promotion });
    if (!m) return false;

    if (uci === solution[puzStep]) {
      const nextStep = puzStep + 1;
      if (nextStep >= solution.length) {
        setPuzFen(ch.fen());
        setPuzStatus('solved');
        const nextElo = puzRating + Math.max(8, Math.round((rating - puzRating) / 25) + 12);
        setPuzRating(nextElo);
        setPuzStreak((s) => s + 1);
        localStorage.setItem('tf_puz_elo', String(nextElo));
        playTone('end', muted);
      } else {
        const reply = solution[nextStep];
        ch.move({ from: reply.slice(0, 2) as Square, to: reply.slice(2, 4) as Square, promotion: reply[4] });
        setPuzFen(ch.fen());
        setPuzStep(nextStep + 1);
        playTone('move', muted);
      }
      return true;
    } else {
      setPuzStatus('wrong');
      setPuzStreak(0);
      const nextElo = Math.max(200, puzRating - 10);
      setPuzRating(nextElo);
      localStorage.setItem('tf_puz_elo', String(nextElo));
      playTone('capture', muted);
      return false;
    }
  }

  const puzSide: Col = useMemo(() => new Chess(PUZ[puzIdx][0]).turn(), [puzIdx]);
  return (
    <div className="min-h-screen bg-[#302e2b] text-[#f3f3f3] flex flex-col font-sans">
      <header className="bg-[#262421] border-b border-white/10 px-3 py-2.5 flex items-center justify-between sticky top-0 z-40">
        <button onClick={() => setView('home')} className="flex items-center gap-2 text-left">
          <div className="w-8 h-8 rounded-lg bg-[#81b64c] flex items-center justify-center shadow">
            <Crown className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="font-extrabold text-base tracking-tight leading-none">
              Tactic<span className="text-[#81b64c]">Forge</span>
            </div>
            <div className="text-[10px] text-white/50 flex items-center gap-1 mt-0.5">
              <span className={'w-2 h-2 rounded-full ' + (online ? 'bg-[#81b64c]' : 'bg-amber-500 animate-pulse')} />
              {online ? 'Онлайн-сервер активен' : 'Подключение к серверу...'}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowProfileModal(true)}
            className="bg-[#302e2b] hover:bg-[#3c3a37] px-2.5 py-1.5 rounded-lg border border-white/10 flex items-center gap-1.5 text-xs font-semibold"
          >
            <User className="w-3.5 h-3.5 text-[#81b64c]" />
            <span>{nickname || 'Игрок'}</span>
            <span className="bg-[#81b64c]/20 text-[#9ee05a] px-1.5 py-0.5 rounded font-bold">{localRating}</span>
          </button>

          <button
            onClick={() => setMuted((m) => !m)}
            className="p-2 rounded-lg bg-[#302e2b] hover:bg-[#3c3a37] border border-white/10 text-white/70"
            title="Звук"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-[#262421] border border-[#81b64c] text-white px-4 py-2 rounded-xl shadow-2xl text-sm font-medium">
          {toast}
        </div>
      )}

      {showProfileModal && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
          <div className="bg-[#262421] border border-white/15 rounded-2xl max-w-sm w-full p-5 shadow-2xl">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="w-10 h-10 rounded-xl bg-[#81b64c] flex items-center justify-center">
                <Crown className="w-6 h-6 text-white" />
              </div>
              <div>
                <h2 className="font-bold text-lg leading-tight">Добро пожаловать в TacticForge</h2>
                <p className="text-xs text-white/60">Настройте ваш шахматный профиль</p>
              </div>
            </div>

            <label className="block text-xs text-white/70 mb-1 font-medium">Ваш никнейм</label>
            <input
              value={draftNick}
              onChange={(e) => setDraftNick(e.target.value)}
              placeholder="Введите имя..."
              className="w-full bg-[#302e2b] border border-white/15 rounded-xl px-3 py-2.5 text-sm mb-4 focus:outline-none focus:border-[#81b64c]"
            />

            <label className="block text-xs text-white/70 mb-1.5 font-medium">Ваш текущий уровень игры</label>
            <div className="grid grid-cols-2 gap-2 mb-5">
              {[
                { elo: 400, label: 'Новичок', sub: '400 ELO' },
                { elo: 800, label: 'Любитель', sub: '800 ELO' },
                { elo: 1200, label: 'Клубный', sub: '1200 ELO' },
                { elo: 1600, label: 'Опытный', sub: '1600 ELO' },
              ].map((lvl) => (
                <button
                  key={lvl.elo}
                  onClick={() => setDraftStartElo(lvl.elo)}
                  className={
                    'p-2.5 rounded-xl border text-left transition ' +
                    (draftStartElo === lvl.elo
                      ? 'bg-[#81b64c]/20 border-[#81b64c] text-white'
                      : 'bg-[#302e2b] border-white/10 text-white/75')
                  }
                >
                  <div className="font-bold text-sm">{lvl.label}</div>
                  <div className="text-xs text-white/60">{lvl.sub}</div>
                </button>
              ))}
            </div>

            <button
              onClick={saveProfile}
              className="w-full py-3 rounded-xl bg-[#81b64c] hover:bg-[#95c85c] text-white font-bold text-base shadow-lg"
            >
              Начать играть
            </button>
          </div>
        </div>
      )}

      {view === 'home' && (
        <main className="max-w-5xl w-full mx-auto p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 flex flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <span className="text-lg">👑</span>
                <span className="font-bold text-sm text-white/90">Магнус AI · 2400</span>
              </div>
              <div className="flex items-center gap-1">
                {(['emerald', 'wood', 'ice'] as BoardTheme[]).map((th) => (
                  <button
                    key={th}
                    onClick={() => setTheme(th)}
                    className={
                      'px-2 py-1 rounded text-[11px] font-medium border ' +
                      (theme === th ? 'border-[#81b64c] bg-[#81b64c]/20 text-white' : 'border-white/10 text-white/60')
                    }
                  >
                    {THEMES[th].name}
                  </button>
                ))}
              </div>
            </div>

            <ChessBoard
              fen={fen}
              flip={false}
              canMove={true}
              side="both"
              lastMove={lastMove}
              theme={theme}
              onMove={(from, to, promo) => {
                const ok = handlePlayerMove(from, to, promo);
                if (ok) {
                  setMode('bot');
                  setView('bot');
                }
                return ok;
              }}
            />

            <div className="flex items-center justify-between px-1 text-xs text-white/60">
              <span>Сделайте ход на доске или выберите режим</span>
              <span>{nickname || 'Игрок'} ({localRating})</span>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-3">
            <div className="bg-[#262421] rounded-2xl p-4 border border-white/10 shadow-xl">
              <h1 className="text-xl font-extrabold mb-1">Играйте в шахматы онлайн</h1>
              <p className="text-xs text-white/60 mb-4">Партии с друзьями, рейтинговый поиск, боты и разбор ошибок</p>

              <button
                onClick={() => startBotGame('1200', 'w')}
                className="w-full py-3.5 px-4 rounded-xl bg-[#81b64c] hover:bg-[#95c85c] text-white font-extrabold text-base flex items-center justify-between shadow-lg mb-2.5 transition"
              >
                <div className="flex items-center gap-3">
                  <Zap className="w-6 h-6" />
                  <div className="text-left">
                    <div>Быстрая игра с ботом</div>
                    <div className="text-[11px] font-normal text-white/90">Мгновенный старт · разбор точности</div>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5" />
              </button>

              <button
                onClick={() => setView('puzzles')}
                className="w-full py-3 px-4 rounded-xl bg-[#383531] hover:bg-[#45423d] text-white font-bold text-sm flex items-center justify-between border border-white/10 transition"
              >
                <div className="flex items-center gap-3">
                  <Puzzle className="w-5 h-5 text-amber-400" />
                  <div className="text-left">
                    <div>Решать задачи</div>
                    <div className="text-[11px] font-normal text-white/60">Ваш рейтинг задач: {puzRating}</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-white/50" />
              </button>
            </div>
            <div className="bg-[#262421] rounded-2xl p-4 border border-white/10">
              <div className="flex items-center justify-between mb-2.5">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <Swords className="w-4 h-4 text-[#81b64c]" />
                  <span>Онлайн-партия на рейтинг</span>
                </div>
                <span className="text-[11px] text-white/50">Блиц: {serverElo.blitz || 1200}</span>
              </div>

              <div className="grid grid-cols-3 gap-2 mb-3">
                {TCS.map(([tc, label, sub]) => (
                  <button
                    key={tc}
                    disabled={!online}
                    onClick={() => {
                      if (queueTc === tc) {
                        socketRef.current?.emit('leave_queue');
                        setQueueTc(null);
                      } else {
                        socketRef.current?.emit('join_queue', { tc });
                        setQueueTc(tc);
                      }
                    }}
                    className={
                      'p-2 rounded-xl border text-center transition ' +
                      (queueTc === tc
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200 animate-pulse'
                        : online
                        ? 'bg-[#302e2b] hover:bg-[#3c3a37] border-white/10'
                        : 'bg-[#302e2b]/50 border-white/5 opacity-50')
                    }
                  >
                    <div className="font-bold text-xs">{queueTc === tc ? 'Поиск...' : label}</div>
                    <div className="text-[10px] text-white/50">{sub}</div>
                  </button>
                ))}
              </div>

              <div className="pt-2.5 border-t border-white/10">
                <div className="text-xs font-semibold text-white/80 mb-2 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[#81b64c]" />
                  <span>Сыграть с другом по ссылке</span>
                </div>
                <div className="flex gap-1.5 mb-2">
                  {TCS.map(([tc, label]) => (
                    <button
                      key={tc}
                      onClick={() => setLinkTc(tc)}
                      className={
                        'flex-1 py-1.5 rounded-lg text-xs font-semibold border ' +
                        (linkTc === tc ? 'bg-[#81b64c]/20 border-[#81b64c] text-white' : 'bg-[#302e2b] border-white/10 text-white/60')
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  disabled={!online}
                  onClick={() => socketRef.current?.emit('create_room', { tc: linkTc, color: linkColor })}
                  className="w-full py-2.5 rounded-xl bg-[#383531] hover:bg-[#45423d] disabled:opacity-50 text-sm font-bold border border-white/10"
                >
                  Создать ссылку для друга
                </button>

                {inviteUrl && (
                  <div className="mt-2 p-2.5 bg-[#302e2b] rounded-xl border border-[#81b64c]/50 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-white/80 truncate">{inviteUrl}</span>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(inviteUrl);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#81b64c] text-xs font-bold shrink-0 flex items-center gap-1"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Скопировано' : 'Копия'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-[#262421] rounded-2xl p-4 border border-white/10">
              <div className="flex items-center justify-between mb-2">
                <span className="font-bold text-sm flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-[#81b64c]" /> Выбрать соперника-бота
                </span>
                <button onClick={startAnalysisBoard} className="text-xs text-[#81b64c] hover:underline font-semibold">
                  Анализ-доска →
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {BOTS.map((b) => (
                  <button
                    key={b.id}
                    onClick={() => startBotGame(b.id, 'w')}
                    className="p-2 rounded-xl bg-[#302e2b] hover:bg-[#3c3a37] border border-white/10 text-left"
                  >
                    <div className="text-base">{b.avatar}</div>
                    <div className="font-bold text-xs truncate">{b.name}</div>
                    <div className="text-[10px] text-[#81b64c] font-semibold">{b.rating}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </main>
      )}
      {(view === 'bot' || view === 'online' || view === 'analysis') && (
        <main className="max-w-5xl w-full mx-auto p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 flex flex-col gap-2">
            <div className="bg-[#262421] px-3 py-2 rounded-xl flex items-center justify-between border border-white/10">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#383531] flex items-center justify-center text-sm font-bold">
                  {mode === 'analysis' ? '🔍' : '♟'}
                </div>
                <div>
                  <div className="font-bold text-sm leading-none">
                    {mode === 'analysis' ? 'Свободный анализ позиции' : oppName}
                  </div>
                  <div className="text-[10px] text-white/50 mt-0.5">
                    Оценка: {evalScore > 0 ? '+' + (evalScore / 100).toFixed(1) : (evalScore / 100).toFixed(1)}
                  </div>
                </div>
              </div>
              {mode !== 'analysis' && (
                <div className="bg-[#1b1a18] px-3 py-1 rounded-lg font-mono font-bold text-base border border-white/10">
                  {fmtTime(flip ? wTime : bTime)}
                </div>
              )}
            </div>

            <div className="flex gap-2 items-stretch">
              <div className="w-3 rounded-lg overflow-hidden bg-[#1b1a18] border border-white/15 flex flex-col justify-end shrink-0">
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

            <div className="bg-[#262421] px-3 py-2 rounded-xl flex items-center justify-between border border-white/10">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#81b64c] flex items-center justify-center text-xs font-extrabold">
                  {(nickname || 'И')[0].toUpperCase()}
                </div>
                <div>
                  <div className="font-bold text-sm leading-none">{nickname || 'Игрок'}</div>
                  <div className="text-[10px] text-[#81b64c] font-semibold mt-0.5">Рейтинг: {localRating}</div>
                </div>
              </div>
              {mode !== 'analysis' && (
                <div className="bg-[#1b1a18] px-3 py-1 rounded-lg font-mono font-bold text-base border border-white/10">
                  {fmtTime(flip ? bTime : wTime)}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#262421] rounded-2xl p-4 border border-white/10 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <button
                onClick={() => setView('home')}
                className="text-xs text-white/70 hover:text-white flex items-center gap-1 font-semibold"
              >
                <ChevronLeft className="w-4 h-4" /> В меню
              </button>
              <button
                onClick={() => setFlip((f) => !f)}
                className="p-1.5 rounded-lg bg-[#302e2b] hover:bg-[#3c3a37] border border-white/10"
                title="Перевернуть доску"
              >
                <ArrowUpDown className="w-4 h-4" />
              </button>
            </div>
            {over && (
              <div className="p-3.5 rounded-xl bg-[#302e2b] border border-[#81b64c] text-center">
                <div className="text-lg font-extrabold text-[#9ee05a]">{over.result}</div>
                <div className="text-xs text-white/70 mb-3">Причина: {REASON[over.reason] || over.reason}</div>

                {!reviewStats ? (
                  <button
                    onClick={runGameReview}
                    className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c85c] text-white font-bold text-sm flex items-center justify-center gap-2 mb-2"
                  >
                    <BarChart3 className="w-4 h-4" /> Разбор партии (Точность)
                  </button>
                ) : (
                  <div className="bg-[#262421] p-2.5 rounded-xl border border-white/10 mb-2 grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="text-lg font-extrabold text-[#81b64c]">{reviewStats.acc}%</div>
                      <div className="text-[10px] text-white/60">Точность</div>
                    </div>
                    <div>
                      <div className="text-lg font-extrabold text-sky-400">{reviewStats.best}</div>
                      <div className="text-[10px] text-white/60">Сильных</div>
                    </div>
                    <div>
                      <div className="text-lg font-extrabold text-rose-400">{reviewStats.blunders}</div>
                      <div className="text-[10px] text-white/60">Зевков</div>
                    </div>
                  </div>
                )}

                <button
                  onClick={() => (mode === 'bot' ? startBotGame(botLevel, botChoiceColor) : setView('home'))}
                  className="w-full py-2 rounded-xl bg-[#383531] hover:bg-[#45423d] text-xs font-bold"
                >
                  Новая партия
                </button>
              </div>
            )}

            <div className="bg-[#1b1a18] rounded-xl p-2.5 h-44 overflow-y-auto border border-white/10 font-mono text-xs">
              {history.length === 0 ? (
                <div className="text-white/40 text-center py-12">Сделайте первый ход на доске</div>
              ) : (
                <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                  {Array.from({ length: Math.ceil(history.length / 2) }, (val, i) => (
                    <div key={i} className="contents">
                      <button
                        onClick={() => setViewIdx(i * 2 + 1)}
                        className={
                          'text-left px-1.5 py-0.5 rounded ' +
                          (viewIdx === i * 2 + 1 ? 'bg-[#81b64c] text-white font-bold' : 'hover:bg-white/5')
                        }
                      >
                        <span className="text-white/40 mr-1.5">{i + 1}.</span>
                        {history[i * 2]}
                      </button>
                      {history[i * 2 + 1] ? (
                        <button
                          onClick={() => setViewIdx(i * 2 + 2)}
                          className={
                            'text-left px-1.5 py-0.5 rounded ' +
                            (viewIdx === i * 2 + 2 ? 'bg-[#81b64c] text-white font-bold' : 'hover:bg-white/5')
                          }
                        >
                          {history[i * 2 + 1]}
                        </button>
                      ) : (
                        <div />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              <button
                onClick={() => setViewIdx(0)}
                className="py-2 rounded-lg bg-[#302e2b] hover:bg-[#3c3a37] flex justify-center border border-white/10"
              >
                <ChevronsLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewIdx((v) => Math.max(0, (v ?? fens.length - 1) - 1))}
                className="py-2 rounded-lg bg-[#302e2b] hover:bg-[#3c3a37] flex justify-center border border-white/10"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() =>
                  setViewIdx((v) => {
                    if (v === null) return null;
                    return v + 1 >= fens.length - 1 ? null : v + 1;
                  })
                }
                className="py-2 rounded-lg bg-[#302e2b] hover:bg-[#3c3a37] flex justify-center border border-white/10"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewIdx(null)}
                className="py-2 rounded-lg bg-[#302e2b] hover:bg-[#3c3a37] flex justify-center border border-white/10"
              >
                <ChevronsRight className="w-4 h-4" />
              </button>
            </div>
            {!over && mode !== 'analysis' && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    if (mode === 'online') socketRef.current?.emit('resign', { roomId });
                    else setOver({ result: 'Поражение', reason: 'resignation' });
                  }}
                  className="py-2.5 rounded-xl bg-[#302e2b] hover:bg-rose-950/50 border border-white/10 text-xs font-bold flex items-center justify-center gap-1.5 text-rose-300"
                >
                  <Flag className="w-3.5 h-3.5" /> Сдаться
                </button>
                {mode === 'online' ? (
                  <button
                    onClick={() => {
                      if (drawOffered) socketRef.current?.emit('accept_draw', { roomId });
                      else socketRef.current?.emit('offer_draw', { roomId });
                    }}
                    className={
                      'py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ' +
                      (drawOffered
                        ? 'bg-[#81b64c] border-[#81b64c] text-white'
                        : 'bg-[#302e2b] hover:bg-[#3c3a37] border-white/10')
                    }
                  >
                    <Handshake className="w-3.5 h-3.5" />
                    {drawOffered ? 'Принять ничью' : 'Ничья'}
                  </button>
                ) : (
                  <button
                    onClick={() => startBotGame(botLevel, botChoiceColor)}
                    className="py-2.5 rounded-xl bg-[#302e2b] hover:bg-[#3c3a37] border border-white/10 text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Заново
                  </button>
                )}
              </div>
            )}

            {mode === 'analysis' && (
              <button
                onClick={startAnalysisBoard}
                className="py-2.5 rounded-xl bg-[#302e2b] hover:bg-[#3c3a37] border border-white/10 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Сбросить позицию
              </button>
            )}
          </div>
        </main>
      )}

      {view === 'puzzles' && (
        <main className="max-w-5xl w-full mx-auto p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7">
            <ChessBoard
              fen={puzFen}
              flip={puzSide === 'b'}
              canMove={puzStatus === 'solving'}
              side={puzSide}
              lastMove={null}
              theme={theme}
              onMove={handlePuzzleMove}
            />
          </div>

          <div className="lg:col-span-5 bg-[#262421] rounded-2xl p-4 border border-white/10 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <button
                onClick={() => setView('home')}
                className="text-xs text-white/70 hover:text-white flex items-center gap-1 font-semibold"
              >
                <ChevronLeft className="w-4 h-4" /> В меню
              </button>
              <div className="flex items-center gap-2">
                <span className="text-xs bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded font-bold flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5" /> Серия: {puzStreak}
                </span>
                <span className="text-xs bg-[#81b64c]/20 text-[#9ee05a] px-2 py-0.5 rounded font-bold">
                  Рейтинг: {puzRating}
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#302e2b] border border-white/10">
              <div className="text-xs text-white/50 mb-1">
                Задача #{puzIdx + 1} · Сложность {PUZ[puzIdx][3]}
              </div>
              <div className="font-bold text-base mb-1">{PUZ[puzIdx][2]}</div>
              <div className="text-xs text-[#81b64c] font-semibold">
                {puzSide === 'w' ? 'Ход белых — найдите лучший ход' : 'Ход чёрных — найдите лучший ход'}
              </div>
            </div>

            {puzStatus === 'solved' && (
              <div className="p-3 rounded-xl bg-[#81b64c]/20 border border-[#81b64c] text-center">
                <div className="font-extrabold text-[#9ee05a] text-base mb-2">Верно! Задача решена</div>
                <button
                  onClick={() => loadPuzzle(puzIdx + 1)}
                  className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c85c] text-white font-bold text-sm"
                >
                  Следующая задача →
                </button>
              </div>
            )}

            {puzStatus === 'wrong' && (
              <div className="p-3 rounded-xl bg-rose-500/20 border border-rose-500 text-center">
                <div className="font-extrabold text-rose-300 text-base mb-2">Неточный ход! Попробуйте ещё раз</div>
                <button
                  onClick={() => loadPuzzle(puzIdx)}
                  className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm"
                >
                  Повторить задачу
                </button>
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  );
}

export default App;
