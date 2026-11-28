// Logica pura de la "Carrera de toques" (sin imports, sin efectos, sin relojes propios).
// Todos los tiempos (`now`, `startAtLocal`) estan en la MISMA base de reloj monotono (performance.now()).

/** Meta de toques: configurable en el lobby (clamp en cada recepcion). */
export const DEFAULT_TARGET = 60;
export const MIN_TARGET = 5;
export const MAX_TARGET = 500;
export const COUNTDOWN_MS = 3000;
/** Margen para que el mensaje `start` llegue antes de que empiece la cuenta. */
export const LEAD_MS = 600;
export const SEND_EVERY_MS = 100;
/** Anti-trampa basico: salto maximo de toques entre dos `progress` y tiempo minimo creible para llegar a meta. */
export const MAX_JUMP = 30;
/** Validacion de `final`: intervalo minimo creible entre toques (50 toques/s) y duracion maxima de cordura (1 h). */
export const MIN_TAP_INTERVAL_MS = 20;
export const MAX_FINISH_MS = 3_600_000;

export type Phase = 'connecting' | 'lobby' | 'countdown' | 'playing' | 'finishing' | 'result' | 'aborted';
export type AbortReason = 'peer_left' | 'hidden' | 'timeout';

export interface PlayerState {
  id: string;
  online: boolean;
  ready: boolean;
  count: number;
  seq: number;
  /** Tiempo (performance.now/reloj sincronizado) desde el inicio hasta la meta; null = no llego. */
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
  /** Meta de toques de la ronda (en el lobby, la propuesta vigente). */
  target: number;
  /** Numero de secuencia del ultimo cambio de meta y quien lo hizo (gana el mayor; empate: menor id). */
  targetSeq: number;
  targetBy: string | null;
  winner: 'me' | 'peer' | 'tie' | null;
  abortReason: AbortReason | null;
  session: SessionScore;
}

export type GameEvent =
  | { type: 'conn'; ok: boolean }
  | { type: 'presence'; peerOnline: boolean }
  | { type: 'ready'; who: 'me' | 'peer'; ready: boolean }
  | { type: 'target'; value: number; seq: number; by: string }
  | { type: 'setTarget'; value: number }
  | { type: 'retarget' }
  | { type: 'start'; gameId: string; startAtLocal: number; target: number }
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

/** Entero dentro de [MIN_TARGET, MAX_TARGET]; no numerico -> DEFAULT_TARGET. */
export function clampTarget(n: unknown): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_TARGET;
  return Math.min(MAX_TARGET, Math.max(MIN_TARGET, Math.round(n)));
}

/** Estado inicial; `target` (p. ej. la ultima meta guardada) arranca con seq 1 si difiere de la de por defecto. */
export function initialState(meId: string, peerId: string, target: number = DEFAULT_TARGET): GameState {
  const t = clampTarget(target);
  const custom = t !== DEFAULT_TARGET;
  return {
    phase: 'connecting',
    gameId: null,
    me: newPlayer(meId, false),
    peer: newPlayer(peerId, false),
    startAtLocal: null,
    target: t,
    targetSeq: custom ? 1 : 0,
    targetBy: custom ? meId : null,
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

export function progressPct(count: number, target: number): number {
  if (!(count > 0) || !(target > 0)) return 0;
  return Math.min(100, (count / target) * 100);
}

/** La meta se bloquea en cuanto alguien pulsa "Listo". */
export function targetLocked(s: GameState): boolean {
  return s.me.ready || s.peer.ready;
}

/**
 * Ganador entre `a` y `b` (sin tope de tiempo): gana quien llego a la meta; si ambos, el menor `finishMs`
 * (igual = empate exacto). Ninguno con meta no ocurre en una ronda valida: se trata como empate.
 * Simetrico: decideWinner(a,b) y decideWinner(b,a) coinciden.
 */
export function decideWinner(a: Result, b: Result): 'a' | 'b' | 'tie' {
  const af = a.finishMs;
  const bf = b.finishMs;
  if (af !== null && bf !== null) return af < bf ? 'a' : af > bf ? 'b' : 'tie';
  if (af !== null) return 'a';
  if (bf !== null) return 'b';
  return 'tie';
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

/** Avanza por tiempo: cuenta -> juego -> fin (solo si el rival ya llego a la meta antes de lo que yo podria). */
function advance(s: GameState, now: number): GameState {
  const start = s.startAtLocal;
  if (start === null) return s;
  if (s.phase === 'countdown' && now >= start) s = { ...s, phase: 'playing' };
  if (s.phase !== 'playing') return s;
  const elapsed = now - start;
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
    case 'setTarget': {
      // Cambio propio: solo en lobby y sin "Listo" de nadie; seq siempre mayor que el vigente.
      if (s.phase !== 'lobby' || targetLocked(s)) return s;
      const value = clampTarget(e.value);
      if (value === s.target) return s;
      return { ...s, target: value, targetSeq: s.targetSeq + 1, targetBy: s.me.id };
    }
    case 'retarget': {
      // Reafirma la meta vigente con un seq nuevo (al desbloquear): converge si hubo un cambio perdido por el bloqueo.
      if (s.phase !== 'lobby' || targetLocked(s)) return s;
      return { ...s, targetSeq: s.targetSeq + 1, targetBy: s.me.id };
    }
    case 'target': {
      // Cambio del rival: gana el mayor seq; con seq igual, el menor id (mismo criterio en ambos lados).
      if (s.phase !== 'lobby' || targetLocked(s) || !Number.isFinite(e.value) || !Number.isFinite(e.seq)) return s;
      const newer = e.seq > s.targetSeq || (e.seq === s.targetSeq && (s.targetBy === null || e.by < s.targetBy));
      if (!newer) return s;
      const value = clampTarget(e.value);
      if (value === s.target && e.seq === s.targetSeq && e.by === s.targetBy) return s;
      return { ...s, target: value, targetSeq: e.seq, targetBy: e.by };
    }
    case 'start': {
      if (s.phase !== 'lobby') return s;
      return {
        ...s,
        phase: 'countdown',
        gameId: e.gameId,
        startAtLocal: e.startAtLocal,
        target: clampTarget(e.target),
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
      if (t.phase !== 'playing' || t.startAtLocal === null || t.me.count >= t.target) return t;
      const count = t.me.count + 1;
      if (count >= t.target) return toFinishing(t, e.now - t.startAtLocal, count);
      return { ...t, me: { ...t.me, count } };
    }
    case 'progress': {
      if (e.gameId !== s.gameId || !isActive(s.phase)) return s;
      const p = s.peer;
      if (e.seq <= p.seq || e.count < p.count || e.count > s.target || e.count - p.count > MAX_JUMP) return s;
      return { ...s, peer: { ...p, count: e.count, seq: e.seq } };
    }
    case 'final': {
      if (e.gameId !== s.gameId || !isActive(s.phase)) return s;
      if (e.count < 0 || e.count > s.target) return s;
      if (e.finishMs !== null && (
        !Number.isFinite(e.finishMs) || e.count !== s.target
        || e.finishMs < (s.target - 1) * MIN_TAP_INTERVAL_MS || e.finishMs > MAX_FINISH_MS
      )) return s;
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
