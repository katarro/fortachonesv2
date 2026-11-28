'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { bestOffset, offsetFromSample, toLocalTime, type ClockSample } from './clock-sync';
import {
  COUNTDOWN_MS, LEAD_MS, SEND_EVERY_MS, DEFAULT_TARGET,
  clampTarget, initialState, pickHost, reducer, targetLocked,
  type AbortReason, type GameEvent, type GameState,
} from './tap-race';
import type { User } from './types';

const CHANNEL = 'game:juego-1';
const TARGET_KEY = 'fortachones-meta-toques';
const PINGS = 5;
const PING_EVERY_MS = 150;
const FINAL_EVERY_MS = 400;
const FINAL_MAX_SENDS = 8;
const FINAL_WAIT_MS = 3000;
const RETRY_MS = 4000;

const isActive = (p: GameState['phase']) => p === 'countdown' || p === 'playing' || p === 'finishing';
const isReason = (r: unknown): r is AbortReason => r === 'peer_left' || r === 'hidden' || r === 'timeout';
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
function readTarget(): number {
  try {
    const raw = localStorage.getItem(TARGET_KEY);
    return raw === null ? DEFAULT_TARGET : clampTarget(Number(raw));
  } catch {
    return DEFAULT_TARGET;
  }
}
function saveTarget(n: number) {
  try { localStorage.setItem(TARGET_KEY, String(n)); } catch { /* sin almacenamiento */ }
}
const newGameId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

interface Actions {
  tap: () => void;
  setReady: (ready: boolean) => void;
  setTarget: (value: number) => void;
  rematch: () => void;
  leave: () => void;
}

interface View {
  /** 3, 2, 1 en la cuenta; 0 = "Ya" (primer instante de la ronda); null = no aplica. */
  countdown: number | null;
}

export interface TapRaceApi extends View {
  state: GameState;
  /** false mientras el invitado sincroniza el reloj con el anfitrion (no puede marcar "Listo"). */
  clockReady: boolean;
  tap: () => void;
  setReady: (ready: boolean) => void;
  /** Cambia la meta en el lobby (se ignora si alguien ya pulso "Listo"). */
  setTarget: (value: number) => void;
  rematch: () => void;
  leave: () => void;
}

/**
 * Transporte de la Carrera de toques (Supabase Realtime: Presence + Broadcast) y unico lugar con efectos.
 * Las reglas viven en tap-race.ts / clock-sync.ts; aqui solo se conectan a la red, los timers y el dispositivo.
 */
export function useTapRace(user: User, partner: User): TapRaceApi {
  const meId = user.id;
  const peerId = partner.id;
  const meName = user.display_name;
  const isHost = pickHost([meId, peerId]) === meId;
  const [state, setState] = useState<GameState>(() => initialState(meId, peerId, readTarget()));
  const [view, setView] = useState<View>({ countdown: null });
  const [clockReady, setClockReady] = useState(isHost);
  const actionsRef = useRef<Actions | null>(null);

  useEffect(() => {
    let cur = initialState(meId, peerId, readTarget());
    let disposed = false;
    let connected = false;
    let channel: RealtimeChannel | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let rafId = 0;
    let progressTimer: ReturnType<typeof setInterval> | undefined;
    let finalTimer: ReturnType<typeof setInterval> | undefined;
    let finalWait: ReturnType<typeof setTimeout> | undefined;
    let wakeLock: WakeLockSentinel | null = null;
    let seq = 0;
    let lastSent = 0;
    // Sincronizacion de reloj (solo el invitado)
    let offset: number | null = null;
    let syncing = false;
    let syncRun = 0;
    let syncTimer: ReturnType<typeof setInterval> | undefined;
    let syncEnd: ReturnType<typeof setTimeout> | undefined;
    const pings = new Map<string, number>();
    const samples: ClockSample[] = [];

    const send = (event: string, payload: Record<string, unknown>) => {
      if (!channel || !connected) return;
      channel.send({ type: 'broadcast', event, payload }).catch(() => undefined);
    };

    // ---- Dispositivo ----
    const releaseWakeLock = () => {
      const lock = wakeLock;
      wakeLock = null;
      lock?.release().catch(() => undefined);
    };
    const acquireWakeLock = () => {
      if (!('wakeLock' in navigator) || wakeLock) return;
      navigator.wakeLock.request('screen').then(lock => {
        if (disposed || !isActive(cur.phase)) { lock.release().catch(() => undefined); return; }
        wakeLock = lock;
      }).catch(() => undefined);
    };

    // ---- Vista (cuenta atras) ----
    const updateView = (now: number) => {
      let countdown: number | null = null;
      const start = cur.startAtLocal;
      if (start !== null) {
        if (cur.phase === 'countdown') countdown = Math.min(3, Math.max(1, Math.ceil((start - now) / 1000)));
        else if (cur.phase === 'playing' && now - start < 600) countdown = 0;
      }
      setView(prev => (prev.countdown === countdown ? prev : { countdown }));
    };

    // ---- Estado ----
    const dispatch = (e: GameEvent) => {
      const prev = cur;
      const next = reducer(prev, e);
      if (next === prev) return;
      cur = next;
      setState(next);
      if (next.phase !== prev.phase) onPhase(next, prev.phase);
    };

    const stopRaf = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    };
    const stopProgress = () => {
      clearInterval(progressTimer);
      progressTimer = undefined;
    };
    const stopFinals = () => {
      clearInterval(finalTimer);
      clearTimeout(finalWait);
      finalTimer = undefined;
      finalWait = undefined;
    };

    const frame = () => {
      rafId = 0;
      if (disposed) return;
      const now = performance.now();
      dispatch({ type: 'tick', now });
      updateView(now);
      if (cur.phase === 'countdown' || cur.phase === 'playing') rafId = requestAnimationFrame(frame);
    };
    const startRaf = () => {
      if (!rafId) rafId = requestAnimationFrame(frame);
    };

    // Envia el total acumulado (no deltas) cada SEND_EVERY_MS solo si cambio: tolera perdidas y desorden.
    const startProgress = () => {
      if (progressTimer) return;
      progressTimer = setInterval(() => {
        if (cur.gameId === null || cur.me.count === lastSent) return;
        lastSent = cur.me.count;
        seq += 1;
        send('progress', { gameId: cur.gameId, userId: meId, count: cur.me.count, seq });
      }, SEND_EVERY_MS);
    };

    const sendTarget = () => {
      send('target', { userId: meId, value: cur.target, seq: cur.targetSeq, by: cur.targetBy ?? meId });
    };
    // Al desbloquear (nadie "Listo") se reafirma la meta con seq nuevo para que ambos converjan.
    const reassertTarget = () => {
      if (cur.phase !== 'lobby' || targetLocked(cur)) return;
      dispatch({ type: 'retarget' });
      sendTarget();
    };

    const sendFinal = () => {
      send('final', { gameId: cur.gameId, userId: meId, count: cur.me.count, finishMs: cur.me.finishMs });
    };
    const startFinals = () => {
      stopFinals();
      sendFinal();
      let sends = 1;
      // Se reenvia hasta FINAL_MAX_SENDS veces aunque ya llegue el del rival: el suyo podria no haber recibido el mio.
      finalTimer = setInterval(() => {
        if (sends >= FINAL_MAX_SENDS) { clearInterval(finalTimer); finalTimer = undefined; return; }
        sends += 1;
        sendFinal();
      }, FINAL_EVERY_MS);
      finalWait = setTimeout(() => {
        if (cur.phase === 'finishing') dispatch({ type: 'abort', reason: 'timeout' });
      }, FINAL_WAIT_MS);
    };

    function onPhase(next: GameState, prevPhase: GameState['phase']) {
      switch (next.phase) {
        case 'countdown':
          stopFinals();
          saveTarget(next.target);
          seq = 0;
          lastSent = 0;
          acquireWakeLock();
          startRaf();
          break;
        case 'playing':
          startProgress();
          startRaf();
          break;
        case 'finishing':
          stopRaf();
          stopProgress();
          updateView(performance.now());
          startFinals();
          break;
        case 'result':
          // Los reenvios de `final` siguen hasta agotarse; solo se libera lo demas.
          // Si se llega a result sin pasar por finishing (el rival ya habia llegado a la meta), mi final aun no se envio.
          if (prevPhase !== 'finishing') startFinals();
          clearTimeout(finalWait);
          finalWait = undefined;
          stopRaf();
          stopProgress();
          releaseWakeLock();
          updateView(performance.now());
          break;
        case 'aborted':
        case 'connecting':
          stopRaf();
          stopProgress();
          stopFinals();
          releaseWakeLock();
          updateView(performance.now());
          if (next.phase === 'connecting') resetClock();
          break;
        case 'lobby':
          stopRaf();
          stopProgress();
          stopFinals();
          releaseWakeLock();
          updateView(performance.now());
          resetClock();
          maybeSync();
          break;
      }
    }

    // ---- Reloj ----
    function resetClock() {
      syncRun += 1;
      syncing = false;
      clearInterval(syncTimer);
      clearTimeout(syncEnd);
      pings.clear();
      samples.length = 0;
      offset = null;
      setClockReady(isHost);
    }
    function maybeSync() {
      if (isHost || offset !== null || syncing || cur.phase !== 'lobby' || !cur.peer.online) return;
      syncing = true;
      const run = ++syncRun;
      samples.length = 0;
      pings.clear();
      let sent = 0;
      const finish = () => {
        if (run !== syncRun || disposed) return;
        syncing = false;
        const best = bestOffset(samples);
        if (best === null) {
          syncEnd = setTimeout(maybeSync, 1000); // sin pongs: reintenta mientras siga en el lobby
          return;
        }
        offset = best;
        setClockReady(true);
      };
      syncTimer = setInterval(() => {
        if (run !== syncRun) return;
        const id = `${run}-${sent}`;
        const t0 = Date.now();
        pings.set(id, t0);
        send('ping', { id, t0 });
        sent += 1;
        if (sent >= PINGS) {
          clearInterval(syncTimer);
          syncEnd = setTimeout(finish, 500);
        }
      }, PING_EVERY_MS);
    }

    // ---- Inicio de ronda ----
    const beginRound = (gameId: string, startAtEpoch: number, target: number) => {
      const startAtLocal = performance.now() + (startAtEpoch - Date.now());
      dispatch({ type: 'start', gameId, startAtLocal, target });
    };
    // Solo el anfitrion emite `start` (si ambos pulsan "Listo" a la vez no hay carrera).
    const maybeStart = () => {
      if (!isHost || cur.phase !== 'lobby' || !cur.me.ready || !cur.peer.ready || !cur.peer.online) return;
      const startAtHost = Date.now() + LEAD_MS + COUNTDOWN_MS;
      const gameId = newGameId();
      send('start', { gameId, startAtHost, target: cur.target });
      beginRound(gameId, startAtHost, cur.target);
    };

    // ---- Canal ----
    const connect = () => {
      if (disposed) return;
      const ch = supabase.channel(CHANNEL, {
        config: { broadcast: { self: false }, presence: { key: meId } },
      });
      channel = ch;

      ch.on('presence', { event: 'sync' }, () => {
        if (channel !== ch) return;
        dispatch({ type: 'presence', peerOnline: Object.keys(ch.presenceState()).includes(peerId) });
        if (cur.phase !== 'lobby') return;
        // Quien llega tarde ve mi "Listo".
        if (cur.me.ready) send('ready', { userId: meId, ready: true });
        sendTarget();
        maybeSync();
        maybeStart();
      });

      ch.on('broadcast', { event: 'ready' }, ({ payload }) => {
        if (payload?.userId !== peerId || typeof payload.ready !== 'boolean') return;
        dispatch({ type: 'ready', who: 'peer', ready: payload.ready });
        if (!payload.ready) reassertTarget();
        maybeStart();
      });
      ch.on('broadcast', { event: 'target' }, ({ payload }) => {
        if (payload?.userId !== peerId || typeof payload.by !== 'string' || !isNum(payload.value) || !isNum(payload.seq)) return;
        dispatch({ type: 'target', value: payload.value, seq: payload.seq, by: payload.by });
      });
      ch.on('broadcast', { event: 'ping' }, ({ payload }) => {
        if (!isHost || typeof payload?.id !== 'string' || !isNum(payload.t0)) return;
        send('pong', { id: payload.id, t0: payload.t0, tHost: Date.now() });
      });
      ch.on('broadcast', { event: 'pong' }, ({ payload }) => {
        if (isHost || !syncing || typeof payload?.id !== 'string' || !isNum(payload.tHost)) return;
        const t0 = pings.get(payload.id);
        if (t0 === undefined) return;
        pings.delete(payload.id);
        samples.push(offsetFromSample(t0, payload.tHost, Date.now()));
      });
      ch.on('broadcast', { event: 'start' }, ({ payload }) => {
        if (isHost || cur.phase !== 'lobby' || typeof payload?.gameId !== 'string' || !isNum(payload.startAtHost) || !isNum(payload.target)) return;
        beginRound(payload.gameId, toLocalTime(payload.startAtHost, offset ?? 0), payload.target);
      });
      ch.on('broadcast', { event: 'progress' }, ({ payload }) => {
        if (payload?.userId !== peerId || typeof payload.gameId !== 'string' || !isNum(payload.count) || !isNum(payload.seq)) return;
        dispatch({ type: 'progress', gameId: payload.gameId, count: payload.count, seq: payload.seq });
      });
      ch.on('broadcast', { event: 'final' }, ({ payload }) => {
        if (payload?.userId !== peerId || typeof payload.gameId !== 'string' || !isNum(payload.count)) return;
        const finishMs = payload.finishMs === null ? null : isNum(payload.finishMs) ? payload.finishMs : undefined;
        if (finishMs === undefined) return;
        dispatch({ type: 'final', who: 'peer', gameId: payload.gameId, count: payload.count, finishMs });
      });
      ch.on('broadcast', { event: 'abort' }, ({ payload }) => {
        if (payload?.gameId !== cur.gameId || !isReason(payload.reason)) return;
        dispatch({ type: 'abort', reason: payload.reason });
      });
      ch.on('broadcast', { event: 'rematch' }, ({ payload }) => {
        if (payload?.userId !== peerId) return;
        dispatch({ type: 'rematch' });
        // Si yo ya estaba en el lobby, mi meta/"listo" llegaron al rival cuando el aun estaba en result y se ignoraron: reenvio.
        if (cur.phase === 'lobby') {
          sendTarget();
          if (cur.me.ready) send('ready', { userId: meId, ready: true });
        }
      });

      ch.subscribe(status => {
        if (disposed || channel !== ch) return;
        if (status === 'SUBSCRIBED') {
          connected = true;
          clearTimeout(retryTimer);
          ch.track({ userId: meId, name: meName }).catch(() => undefined);
          dispatch({ type: 'conn', ok: true });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          connected = false;
          dispatch({ type: 'conn', ok: false });
          clearTimeout(retryTimer);
          // Reintento propio: si la libreria no se reengancha sola, se recrea el canal.
          retryTimer = setTimeout(() => {
            if (disposed || connected) return;
            const old = channel;
            channel = null;
            if (old) supabase.removeChannel(old).catch(() => undefined);
            connect();
          }, RETRY_MS);
        }
      });
    };

    // Los timers de una pestaña en segundo plano se congelan: la partida activa se cancela para ambos.
    const onVisibility = () => {
      if (!document.hidden || !isActive(cur.phase)) return;
      send('abort', { gameId: cur.gameId, reason: 'hidden' });
      dispatch({ type: 'abort', reason: 'hidden' });
    };
    document.addEventListener('visibilitychange', onVisibility);

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      stopRaf();
      stopProgress();
      stopFinals();
      clearTimeout(retryTimer);
      clearInterval(syncTimer);
      clearTimeout(syncEnd);
      releaseWakeLock();
      const ch = channel;
      channel = null;
      connected = false;
      if (ch) supabase.removeChannel(ch).catch(() => undefined);
    };

    actionsRef.current = {
      tap: () => dispatch({ type: 'tap', now: performance.now() }),
      setReady: ready => {
        if (cur.phase !== 'lobby' || (ready && !isHost && offset === null)) return;
        dispatch({ type: 'ready', who: 'me', ready });
        send('ready', { userId: meId, ready });
        if (!ready) reassertTarget();
        maybeStart();
      },
      setTarget: value => {
        const prevSeq = cur.targetSeq;
        dispatch({ type: 'setTarget', value });
        if (cur.targetSeq !== prevSeq) sendTarget();
      },
      rematch: () => {
        if (cur.phase !== 'result' && cur.phase !== 'aborted') return;
        send('rematch', { userId: meId });
        dispatch({ type: 'rematch' });
      },
      leave: dispose,
    };

    connect();
    return () => {
      actionsRef.current = null;
      dispose();
    };
  }, [meId, peerId, meName, isHost]);

  const tap = useCallback(() => actionsRef.current?.tap(), []);
  const setReady = useCallback((ready: boolean) => actionsRef.current?.setReady(ready), []);
  const setTarget = useCallback((value: number) => actionsRef.current?.setTarget(value), []);
  const rematch = useCallback(() => actionsRef.current?.rematch(), []);
  const leave = useCallback(() => actionsRef.current?.leave(), []);

  return { state, clockReady, countdown: view.countdown, tap, setReady, setTarget, rematch, leave };
}
