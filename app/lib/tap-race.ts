// Logica pura de la "Carrera de toques" (sin imports, sin efectos, sin relojes propios).
// Todos los tiempos (`now`, `startAtLocal`) estan en la MISMA base de reloj monotono (performance.now()).

export const TARGET = 60;
export const MAX_MS = 15000;
export const COUNTDOWN_MS = 3000;
/** Margen para que el mensaje `start` llegue antes de que empiece la cuenta. */
export const LEAD_MS = 600;
export const SEND_EVERY_MS = 100;
/** Anti-trampa basico: salto maximo de toques entre dos `progress` y tiempo minimo creible para llegar a meta. */
export const MAX_JUMP = 30;
export const MIN_FINISH_MS = 2000;

export type Phase = 'connecting' | 'lobby' | 'countdown' | 'playing' | 'finishing' | 'result' | 'aborted';
export type AbortReason = 'peer_left' | 'hidden' | 'timeout';

export interface PlayerState {
  id: string;
  online: boolean;
  ready: boolean;
  count: number;
  seq: number;
  finishMs: number | null;
  final: boolean;
}

export interface SessionScore {
  me: number;
  peer: number;
  ties: number;
}

export interface GameState {
  phase: Phase;
  gameId: string | null;
  me: PlayerState;
  peer: PlayerState;
  startAtLocal: number | null;
  winner: 'me' | 'peer' | 'tie' | null;
  abortReason: AbortReason | null;
  session: SessionScore;
}

export type GameEvent =
  | { type: 'conn'; ok: boolean }
  | { type: 'presence'; peerOnline: boolean }
  | { type: 'ready'; who: 'me' | 'peer'; ready: boolean }
  | { type: 'start'; gameId: string; startAtLocal: number }
  | { type: 'tick'; now: number }
  | { type: 'tap'; now: number }
  | { type: 'progress'; gameId: string; count: number; seq: number }
  | { type: 'final'; who: 'me' | 'peer'; gameId: string; count: number; finishMs: number | null }
  | { type: 'abort'; reason: AbortReason }
  | { type: 'rematch' };

export interface Result {
  count: number;
  finishMs: number | null;
}

const newPlayer = (id: string, online: boolean): PlayerState => ({
  id, online, ready: false, count: 0, seq: 0, finishMs: null, final: false,
});

export function initialState(meId: string, peerId: string): GameState {
  return {
    phase: 'connecting',
    gameId: null,
    me: newPlayer(meId, false),
    peer: newPlayer(peerId, false),
    startAtLocal: null,
    winner: null,
    abortReason: null,
    session: { me: 0, peer: 0, ties: 0 },
  };
}

/** Anfitrion determinista: el id lexicografico menor (sin negociacion). */
export function pickHost(ids: string[]): string | null {
  let host: string | null = null;
  for (const id of ids) if (host === null || id < host) host = id;
  return host;
}

export function progressPct(count: number): number {
  if (!(count > 0)) return 0;
  return Math.min(100, (count / TARGET) * 100);
}

/**
 * Ganador entre `a` y `b`: ambos con meta -> menor tiempo (igual = empate); solo uno con meta -> ese;
 * ninguno -> mas toques (igual = empate). Simetrico: decideWinner(a,b) y decideWinner(b,a) coinciden.
 */
export function decideWinner(a: Result, b: Result): 'a' | 'b' | 'tie' {
  const af = a.finishMs;
  const bf = b.finishMs;
  if (af !== null && bf !== null) return af < bf ? 'a' : af > bf ? 'b' : 'tie';
  if (af !== null) return 'a';
  if (bf !== null) return 'b';
  return a.count > b.count ? 'a' : a.count < b.count ? 'b' : 'tie';
}

const isActive = (p: Phase) => p === 'countdown' || p === 'playing' || p === 'finishing';

/** Estado de lobby: conserva presencia, marcador de sesion y ids; descarta la ronda. */
function toLobby(s: GameState): GameState {
  return {
    ...s,
    phase: 'lobby',
    gameId: null,
    me: { ...newPlayer(s.me.id, true) },
    peer: { ...newPlayer(s.peer.id, s.peer.online) },
    startAtLocal: null,
    winner: null,
    abortReason: null,
  };
}

/** Si ambos terminaron, fija ganador y marcador. */
function settle(s: GameState): GameState {
  if (s.phase !== 'finishing' || !s.me.final || !s.peer.final) return s;
  const w = decideWinner(s.me, s.peer);
  const winner = w === 'a' ? 'me' : w === 'b' ? 'peer' : 'tie';
  return {
    ...s,
    phase: 'result',
    winner,
    session: {
      me: s.session.me + (winner === 'me' ? 1 : 0),
      peer: s.session.peer + (winner === 'peer' ? 1 : 0),
      ties: s.session.ties + (winner === 'tie' ? 1 : 0),
    },
  };
}

function toFinishing(s: GameState, finishMs: number | null, count = s.me.count): GameState {
  return settle({ ...s, phase: 'finishing', me: { ...s.me, count, finishMs, final: true } });
}

/** Avanza por tiempo: cuenta -> juego -> fin (tope, o rival ya con meta que no puedo superar). */
function advance(s: GameState, now: number): GameState {
  const start = s.startAtLocal;
  if (start === null) return s;
  if (s.phase === 'countdown' && now >= start) s = { ...s, phase: 'playing' };
  if (s.phase !== 'playing') return s;
  const elapsed = now - start;
  if (elapsed >= MAX_MS) return toFinishing(s, null);
  if (s.peer.final && s.peer.finishMs !== null && elapsed >= s.peer.finishMs) return toFinishing(s, null);
  return s;
}

export function reducer(s: GameState, e: GameEvent): GameState {
  switch (e.type) {
    case 'conn': {
      if (e.ok) return s.phase === 'connecting' ? toLobby(s) : s;
      if (s.phase === 'connecting') return s;
      return { ...toLobby(s), phase: 'connecting', me: newPlayer(s.me.id, false), peer: newPlayer(s.peer.id, false) };
    }
    case 'presence': {
      if (s.peer.online === e.peerOnline) return s;
      if (e.peerOnline) return { ...s, peer: { ...s.peer, online: true } };
      if (isActive(s.phase)) return { ...s, phase: 'aborted', abortReason: 'peer_left', peer: { ...s.peer, online: false } };
      // En lobby se pierde su "listo"; en result/aborted solo cambia la presencia.
      return { ...s, peer: { ...s.peer, online: false, ready: s.phase === 'lobby' ? false : s.peer.ready } };
    }
    case 'ready': {
      if (s.phase !== 'lobby') return s;
      const key = e.who === 'me' ? 'me' : 'peer';
      if (s[key].ready === e.ready) return s;
      return { ...s, [key]: { ...s[key], ready: e.ready } };
    }
    case 'start': {
      if (s.phase !== 'lobby') return s;
      return {
        ...s,
        phase: 'countdown',
        gameId: e.gameId,
        startAtLocal: e.startAtLocal,
        winner: null,
        abortReason: null,
        me: newPlayer(s.me.id, true),
        peer: newPlayer(s.peer.id, s.peer.online),
      };
    }
    case 'tick':
      return advance(s, e.now);
    case 'tap': {
      const t = advance(s, e.now);
      if (t.phase !== 'playing' || t.startAtLocal === null || t.me.count >= TARGET) return t;
      const count = t.me.count + 1;
      if (count >= TARGET) return toFinishing(t, e.now - t.startAtLocal, count);
      return { ...t, me: { ...t.me, count } };
    }
    case 'progress': {
      if (e.gameId !== s.gameId || !isActive(s.phase)) return s;
      const p = s.peer;
      if (e.seq <= p.seq || e.count < p.count || e.count > TARGET || e.count - p.count > MAX_JUMP) return s;
      return { ...s, peer: { ...p, count: e.count, seq: e.seq } };
    }
    case 'final': {
      if (e.gameId !== s.gameId || !isActive(s.phase)) return s;
      if (e.count < 0 || e.count > TARGET) return s;
      if (e.finishMs !== null && (e.finishMs < MIN_FINISH_MS || e.finishMs > MAX_MS || e.count !== TARGET)) return s;
      if (e.who === 'me') return s; // mi resultado lo fija la propia ronda
      if (s.peer.final) return s;
      return settle({ ...s, peer: { ...s.peer, count: Math.max(s.peer.count, e.count), finishMs: e.finishMs, final: true } });
    }
    case 'abort':
      return isActive(s.phase) ? { ...s, phase: 'aborted', abortReason: e.reason } : s;
    case 'rematch':
      return s.phase === 'result' || s.phase === 'aborted' ? toLobby(s) : s;
  }
}
