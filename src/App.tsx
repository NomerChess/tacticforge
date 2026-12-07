import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowUpDown, BarChart3, Bot, Check, ChevronLeft, ChevronRight,
  ChevronsLeft, ChevronsRight, Compass, Copy, Crown, Flag, Flame,
  Handshake, Link2, Puzzle, RefreshCw, RotateCcw, Swords, User,
  Volume2, VolumeX, Zap
} from 'lucide-react';

type Col = 'w' | 'b';
type BoardTheme = 'emerald' | 'wood' | 'ice';
type TabMode = 'play' | 'puzzles' | 'analysis' | 'profile';

interface Over {
  result: string;
  reason: string;
}

const SERVER_URL = ['https:/', 'tacticforge-server' + '.' + 'onrender' + '.' + 'com'].join('/');
const P_BASE = ['https:/', 'raw' + '.' + 'githubusercontent' + '.' + 'com', 'lichess-org', 'lila', 'master', 'public', 'piece', 'cburnett'].join('/');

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
  { id: '400', name: 'Миша', rating: 400, tag: 'Новичок', avatar: '🐣' },
  { id: '800', name: 'Алина', rating: 800, tag: 'Любитель', avatar: '🦊' },
  { id: '1200', name: 'Артём', rating: 1200, tag: 'Клубный', avatar: '🐺' },
  { id: '1600', name: 'Елена', rating: 1600, tag: 'Разрядник', avatar: '🦅' },
  { id: '2000', name: 'Виктор', rating: 2000, tag: 'Кандидат', avatar: '🦁' },
  { id: '2200', name: 'Магнус AI', rating: 2500, tag: 'Гроссмейстер', avatar: '👑' },
];

const THEMES: Record<BoardTheme, { name: string; light: string; dark: string; sel: string; last: string }> = {
  emerald: { name: 'Изумруд', light: '#eeeed2', dark: '#769656', sel: '#f6f669', last: 'rgba(246, 246, 105, 0.55)' },
  wood: { name: 'Дерево', light: '#f0d9b5', dark: '#b58863', sel: '#cdd26a', last: 'rgba(205, 210, 106, 0.55)' },
  ice: { name: 'Лёд', light: '#dee3e6', dark: '#8ca2ad', sel: '#7fa650', last: 'rgba(127, 166, 80, 0.45)' },
};

const REASON: Record<string, string> = {
  checkmate: 'мат', resignation: 'сдача', timeout: 'время вышло', stalemate: 'пат',
  'insufficient material': 'недостаточно материала', 'threefold repetition': 'повторение ходов',
  'fifty-move rule': 'правило 50 ходов', agreement: 'ничья по соглашению', abandonment: 'соперник вышел',
};

const PUZ: [string, string[], string, number][] = [
  ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', ['d1d8'], 'Мат по 8-й горизонтали', 400],
  ['k7/8/1K6/8/8/8/8/7R w - - 0 1', ['h1h8'], 'Линейный мат ладьёй', 450],
  ['7k/P7/6K1/8/8/8/8/8 w - - 0 1', ['a7a8q'], 'Превращение пешки с матом', 500],
  ['r1bqkb1r/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 0 1', ['f3f7'], 'Детский мат', 550],
  ['r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 0', ['d5f6', 'g7f6', 'c4f7'], 'Мат Легаля', 950],
  ['r1b1kb1r/pppp1ppp/5q2/4n3/3KP3/2N5/PPP2PPP/R1BQ1B1R b kq - 0 1', ['f8c5', 'd4c5', 'f6b6'], 'Атака на короля в центре', 1100],
  ['5rk1/pp4pp/4p3/2R3Q1/3n4/2q4r/P1P2PPP/5RK1 b - - 0 1', ['d4e2', 'g1h1', 'h3h2', 'h1h2', 'f8h8'], 'Жертва ладьи и мат', 1250],
  ['2rr3k/pp3pp1/1nnqbN1p/3pN3/2pP4/2P3Q1/PPB2PPP/R4RK1 w - - 0 1', ['g3g6', 'f7g6', 'e5g6'], 'Спёртый мат конём', 1350],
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
  if (lvl <= 400 && Math.random() < 0.5) {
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
      for (const m of ms) { ch.move(m); best = Math.max(best, mm(ch, d - 1, a, b, false)); ch.undo(); a = Math.max(a, best); if (b <= a) break; }
      return best;
    }
    let best = 99999;
    for (const m of ms) { ch.move(m); best = Math.min(best, mm(ch, d - 1, a, b, true)); ch.undo(); b = Math.min(b, best); if (b <= a) break; }
    return best;
  }
  let bestM = moves[0];
  let bestV = isW ? -99999 : 99999;
  for (const m of [...moves].sort(() => Math.random() - 0.5)) {
    g.move(m);
    const v = mm(g, depth - 1, -99999, 99999, !isW);
    g.undo();
    if ((isW && v > bestV) || (!isW && v < bestV)) { bestV = v; bestM = m; }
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
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + 0.065);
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

  // Плавное скольжение фигуры при каждом ходе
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
    <div className="relative w-full aspect-square rounded-lg overflow-hidden shadow-2xl border border-white/10 select-none">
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
                    style={{ background: 'radial-gradient(circle, rgba(235,30,30,0.88) 0%, rgba(235,30,30,0) 75%)' }}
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
                    style={
                      isSliding
                        ? { transform: 'translate(' + animMove.dx + '%, ' + animMove.dy + '%)', transition: 'none' }
                        : { transform: 'translate(0%, 0%)', transition: 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)' }
                    }
                    className="w-[86%] h-[86%] object-contain z-10 pointer-events-none"
                  />
                )}
                {targetCap !== undefined && (
                  <div
                    className={
                      'z-20 pointer-events-none rounded-full ' +
                      (targetCap ? 'w-[86%] h-[86%] border-[5px] border-black/20' : 'w-[30%] h-[30%] bg-black/20')
                    }
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      {promoTo && (
        <div className="absolute inset-0 bg-black/65 z-30 flex items-center justify-center gap-2 p-4">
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

  const puzSide: Col = useMemo(() => new Chess(PUZ[puzIdx][0]).turn(), [puzIdx]);
  return (
    <div className="min-h-screen bg-[#302e2b] text-[#f3f3f3] flex flex-col pb-16 font-sans">
      <header className="bg-[#262421] border-b border-white/10 px-3 py-2 flex items-center justify-between sticky top-0 z-40">
        <button onClick={() => { setInGame(false); setTab('play'); }} className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#81b64c] flex items-center justify-center shadow">
            <Crown className="w-5 h-5 text-white" />
          </div>
          <div className="text-left">
            <div className="font-extrabold text-base leading-none">
              Tactic<span className="text-[#81b64c]">Forge</span>
            </div>
            <div className="text-[10px] text-white/50 flex items-center gap-1 mt-0.5">
              <span className={'w-2 h-2 rounded-full ' + (online ? 'bg-[#81b64c]' : 'bg-amber-500 animate-pulse')} />
              {online ? 'В сети' : 'Сервер спит'}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1.5">
          {!online && (
            <button
              onClick={wakeServer}
              className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 text-[11px] font-bold flex items-center gap-1"
            >
              <RefreshCw className={'w-3 h-3 ' + (waking ? 'animate-spin' : '')} />
              {waking ? 'Будим...' : 'Разбудить'}
            </button>
          )}
          <button
            onClick={() => setMuted((m) => !m)}
            className="p-2 rounded-lg bg-[#302e2b] border border-white/10 text-white/75"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-[#262421] border border-[#81b64c] px-4 py-2 rounded-xl shadow-2xl text-xs font-bold">
          {toast}
        </div>
      )}

      {/* ЭКРАН АКТИВНОЙ ПАРТИИ (БОТ / ОНЛАЙН / АНАЛИЗ) */}
      {inGame && (
        <main className="max-w-lg w-full mx-auto p-2.5 flex flex-col gap-2">
          <div className="bg-[#262421] px-3 py-2 rounded-xl flex items-center justify-between border border-white/10">
            <div className="flex items-center gap-2">
              <span className="text-base">{mode === 'analysis' ? '🔍' : '♟'}</span>
              <div>
                <div className="font-bold text-xs">{mode === 'analysis' ? 'Свободный анализ' : oppName}</div>
                <div className="text-[10px] text-white/50">
                  Оценка: {evalScore > 0 ? '+' + (evalScore / 100).toFixed(1) : (evalScore / 100).toFixed(1)}
                </div>
              </div>
            </div>
            {mode !== 'analysis' && (
              <div className="bg-[#1b1a18] px-2.5 py-1 rounded-lg font-mono font-bold text-sm border border-white/10">
                {fmtTime(flip ? wTime : bTime)}
              </div>
            )}
          </div>

          <div className="flex gap-1.5 items-stretch">
            <div className="w-2.5 rounded-md overflow-hidden bg-[#1b1a18] border border-white/15 flex flex-col justify-end shrink-0">
              <div style={{ height: (flip ? 100 - evalPct : evalPct) + '%' }} className="bg-[#f3f3f3] transition-all duration-300" />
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
              <div className="w-6 h-6 rounded-md bg-[#81b64c] flex items-center justify-center text-xs font-extrabold">
                {nickname[0].toUpperCase()}
              </div>
              <span className="font-bold text-xs">{nickname} ({localRating})</span>
            </div>
            {mode !== 'analysis' && (
              <div className="bg-[#1b1a18] px-2.5 py-1 rounded-lg font-mono font-bold text-sm border border-white/10">
                {fmtTime(flip ? bTime : wTime)}
              </div>
            )}
          </div>

          {over && (
            <div className="p-3 rounded-xl bg-[#262421] border border-[#81b64c] text-center">
              <div className="text-base font-extrabold text-[#9ee05a]">{over.result}</div>
              <div className="text-[11px] text-white/60 mb-2.5">Причина: {REASON[over.reason] || over.reason}</div>
              {!reviewStats ? (
                <button
                  onClick={runGameReview}
                  className="w-full py-2.5 rounded-xl bg-[#81b64c] font-bold text-xs flex items-center justify-center gap-1.5 mb-2"
                >
                  <BarChart3 className="w-4 h-4" /> Разбор партии (Точность)
                </button>
              ) : (
                <div className="grid grid-cols-3 gap-2 bg-[#1b1a18] p-2 rounded-xl mb-2 text-center">
                  <div><div className="font-extrabold text-[#81b64c]">{reviewStats.acc}%</div><div className="text-[10px] text-white/50">Точность</div></div>
                  <div><div className="font-extrabold text-sky-400">{reviewStats.best}</div><div className="text-[10px] text-white/50">Сильных</div></div>
                  <div><div className="font-extrabold text-rose-400">{reviewStats.blunders}</div><div className="text-[10px] text-white/50">Зевков</div></div>
                </div>
              )}
              <button
                onClick={() => (mode === 'bot' ? startBotGame(botLevel) : setInGame(false))}
                className="w-full py-2 rounded-xl bg-[#383531] text-xs font-bold"
              >
                Новая партия
              </button>
            </div>
          )}

          {/* Панель управления ходами и кнопками */}
          <div className="bg-[#262421] p-2.5 rounded-xl border border-white/10 flex flex-col gap-2">
            <div className="flex gap-1.5 overflow-x-auto pb-1 font-mono text-xs">
              {history.length === 0 ? (
                <span className="text-white/40 text-[11px]">Сделайте первый ход</span>
              ) : (
                history.map((san, idx) => (
                  <button
                    key={idx}
                    onClick={() => setViewIdx(idx + 1)}
                    className={'px-2 py-1 rounded shrink-0 ' + (viewIdx === idx + 1 ? 'bg-[#81b64c] font-bold' : 'bg-[#302e2b]')}
                  >
                    {idx % 2 === 0 ? Math.floor(idx / 2) + 1 + '. ' : ''}{san}
                  </button>
                ))
              )}
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              <button onClick={() => setInGame(false)} className="py-2 rounded-lg bg-[#302e2b] flex justify-center text-xs font-bold">
                Выйти
              </button>
              <button onClick={() => setViewIdx((v) => Math.max(0, (v ?? fens.length - 1) - 1))} className="py-2 rounded-lg bg-[#302e2b] flex justify-center">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button onClick={() => setViewIdx((v) => (v === null || v + 1 >= fens.length - 1 ? null : v + 1))} className="py-2 rounded-lg bg-[#302e2b] flex justify-center">
                <ChevronRight className="w-4 h-4" />
              </button>
              <button onClick={() => setFlip((f) => !f)} className="py-2 rounded-lg bg-[#302e2b] flex justify-center">
                <ArrowUpDown className="w-4 h-4" />
              </button>
              {!over && mode !== 'analysis' ? (
                <button
                  onClick={() => {
                    if (mode === 'online') socketRef.current?.emit('resign', { roomId });
                    else setOver({ result: 'Поражение', reason: 'resignation' });
                  }}
                  className="py-2 rounded-lg bg-rose-950/60 text-rose-300 flex justify-center"
                >
                  <Flag className="w-4 h-4" />
                </button>
              ) : (
                <button onClick={() => startBotGame(botLevel)} className="py-2 rounded-lg bg-[#302e2b] flex justify-center">
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </main>
      )}
              Сохранить настройки
            </button>
          </div>
        </main>
      )}

      <nav className="fixed bottom-0 inset-x-0 bg-[#262421] border-t border-white/10 grid grid-cols-4 py-1.5 z-40">
        <button
          onClick={() => { setInGame(false); setTab('play'); }}
          className={'flex flex-col items-center gap-0.5 text-[10px] font-bold ' + (!inGame && tab === 'play' ? 'text-[#81b64c]' : 'text-white/50')}
        >
          <Swords className="w-5 h-5" />
          <span>Играть</span>
        </button>
        <button
          onClick={() => { setInGame(false); setTab('puzzles'); }}
          className={'flex flex-col items-center gap-0.5 text-[10px] font-bold ' + (!inGame && tab === 'puzzles' ? 'text-[#81b64c]' : 'text-white/50')}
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
          className={'flex flex-col items-center gap-0.5 text-[10px] font-bold ' + (inGame && mode === 'analysis' ? 'text-[#81b64c]' : 'text-white/50')}
        >
          <Compass className="w-5 h-5" />
          <span>Анализ</span>
        </button>
        <button
          onClick={() => { setInGame(false); setTab('profile'); }}
          className={'flex flex-col items-center gap-0.5 text-[10px] font-bold ' + (!inGame && tab === 'profile' ? 'text-[#81b64c]' : 'text-white/50')}
        >
          <User className="w-5 h-5" />
          <span>Профиль</span>
        </button>
      </nav>
    </div>
  );
}

export default App;
