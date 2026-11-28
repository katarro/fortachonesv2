// Verifica la logica pura de la Carrera de toques. Uso: node scripts/check-tap-race.mjs (Node 22.6+ / 24 con type stripping).
import assert from 'node:assert/strict';
import {
  TARGET, MAX_MS, COUNTDOWN_MS, LEAD_MS, MAX_JUMP,
  initialState, reducer, decideWinner, pickHost, progressPct,
} from '../app/lib/tap-race.ts';
import { offsetFromSample, bestOffset, toLocalTime } from '../app/lib/clock-sync.ts';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    console.error(`FAIL ${name}\n${err.stack}`);
    process.exitCode = 1;
  }
}

const run = (s, ...events) => events.reduce(reducer, s);
const lobby = () => run(initialState('a', 'b'), { type: 'conn', ok: true }, { type: 'presence', peerOnline: true });
const START = 10_000;
const counting = () => run(lobby(), { type: 'start', gameId: 'g1', startAtLocal: START });
const playing = () => run(counting(), { type: 'tick', now: START });
const taps = (s, n, t0 = START + 100, step = 100) => {
  for (let i = 0; i < n; i++) s = reducer(s, { type: 'tap', now: t0 + i * step });
  return s;
};

// ---- decideWinner ----
test('decideWinner: ambos con meta gana el menor finishMs', () => {
  assert.equal(decideWinner({ count: 60, finishMs: 7000 }, { count: 60, finishMs: 8000 }), 'a');
  assert.equal(decideWinner({ count: 60, finishMs: 9000 }, { count: 60, finishMs: 8000 }), 'b');
});
test('decideWinner: mismo finishMs es empate', () => {
  assert.equal(decideWinner({ count: 60, finishMs: 7000 }, { count: 60, finishMs: 7000 }), 'tie');
});
test('decideWinner: solo uno llego a meta', () => {
  assert.equal(decideWinner({ count: 60, finishMs: 14000 }, { count: 59, finishMs: null }), 'a');
  assert.equal(decideWinner({ count: 10, finishMs: null }, { count: 60, finishMs: 14900 }), 'b');
});
test('decideWinner: ninguno llego, gana el de mas toques; iguales empatan', () => {
  assert.equal(decideWinner({ count: 50, finishMs: null }, { count: 40, finishMs: null }), 'a');
  assert.equal(decideWinner({ count: 30, finishMs: null }, { count: 41, finishMs: null }), 'b');
  assert.equal(decideWinner({ count: 33, finishMs: null }, { count: 33, finishMs: null }), 'tie');
});
test('decideWinner: simetria', () => {
  const cases = [
    [{ count: 60, finishMs: 5000 }, { count: 60, finishMs: 6000 }],
    [{ count: 60, finishMs: 5000 }, { count: 20, finishMs: null }],
    [{ count: 20, finishMs: null }, { count: 21, finishMs: null }],
    [{ count: 20, finishMs: null }, { count: 20, finishMs: null }],
    [{ count: 60, finishMs: 5000 }, { count: 60, finishMs: 5000 }],
  ];
  const flip = { a: 'b', b: 'a', tie: 'tie' };
  for (const [x, y] of cases) assert.equal(decideWinner(y, x), flip[decideWinner(x, y)]);
});

// ---- reducer ----
test('reducer: tap fuera de playing no cuenta', () => {
  assert.equal(reducer(lobby(), { type: 'tap', now: 1 }).me.count, 0);
  assert.equal(reducer(counting(), { type: 'tap', now: START - 1 }).me.count, 0);
});
test('reducer: el primer tap despues del inicio pasa a playing y cuenta', () => {
  const s = reducer(counting(), { type: 'tap', now: START + 5 });
  assert.equal(s.phase, 'playing');
  assert.equal(s.me.count, 1);
});
test('reducer: llegar a TARGET fija finishMs, finishing y no supera TARGET', () => {
  let s = taps(playing(), TARGET, START + 100, 100);
  assert.equal(s.phase, 'finishing');
  assert.equal(s.me.count, TARGET);
  assert.equal(s.me.finishMs, 100 + (TARGET - 1) * 100);
  assert.equal(s.me.final, true);
  s = reducer(s, { type: 'tap', now: START + 9000 });
  assert.equal(s.me.count, TARGET);
});
test('reducer: tick sin cambios devuelve el mismo objeto', () => {
  const s = playing();
  assert.equal(reducer(s, { type: 'tick', now: START + 10 }), s);
});
test('reducer: tope MAX_MS termina sin meta', () => {
  const s = reducer(taps(playing(), 5), { type: 'tick', now: START + MAX_MS });
  assert.equal(s.phase, 'finishing');
  assert.equal(s.me.finishMs, null);
  assert.equal(s.me.count, 5);
  assert.equal(reducer(s, { type: 'tap', now: START + MAX_MS + 1 }).me.count, 5);
});
test('reducer: progress duplicado o con seq menor se ignora', () => {
  let s = playing();
  s = reducer(s, { type: 'progress', gameId: 'g1', count: 5, seq: 3 });
  assert.equal(s.peer.count, 5);
  const same = reducer(s, { type: 'progress', gameId: 'g1', count: 5, seq: 3 });
  assert.equal(same, s);
  const older = reducer(s, { type: 'progress', gameId: 'g1', count: 9, seq: 2 });
  assert.equal(older.peer.count, 5);
  const back = reducer(s, { type: 'progress', gameId: 'g1', count: 4, seq: 4 });
  assert.equal(back.peer.count, 5);
  const newer = reducer(s, { type: 'progress', gameId: 'g1', count: 8, seq: 4 });
  assert.equal(newer.peer.count, 8);
});
test('reducer: progress anti-trampa (sobre TARGET o salto grande)', () => {
  const s = playing();
  assert.equal(reducer(s, { type: 'progress', gameId: 'g1', count: TARGET + 1, seq: 1 }), s);
  assert.equal(reducer(s, { type: 'progress', gameId: 'g1', count: MAX_JUMP + 1, seq: 1 }), s);
  assert.equal(reducer(s, { type: 'progress', gameId: 'g1', count: MAX_JUMP, seq: 1 }).peer.count, MAX_JUMP);
});
test('reducer: eventos de otro gameId se ignoran', () => {
  const s = playing();
  assert.equal(reducer(s, { type: 'progress', gameId: 'otro', count: 5, seq: 1 }), s);
  assert.equal(reducer(s, { type: 'final', who: 'peer', gameId: 'otro', count: 5, finishMs: null }), s);
});
test('reducer: final con finishMs < 2000 se ignora', () => {
  const s = playing();
  assert.equal(reducer(s, { type: 'final', who: 'peer', gameId: 'g1', count: TARGET, finishMs: 1500 }), s);
});
test('reducer: ambos final -> result con ganador y marcador; mismo resultado desde ambos lados', () => {
  // Yo llego a 60 a los 7000 ms; el rival a los 8000 ms.
  let me = taps(playing(), TARGET, START + 1000, 7000 / 59 - 1000 / 59); // ultimo tap a ~7000
  const finishMe = me.me.finishMs;
  assert.ok(finishMe >= 6900 && finishMe <= 7100, `finishMe=${finishMe}`);
  me = reducer(me, { type: 'final', who: 'peer', gameId: 'g1', count: TARGET, finishMs: 8000 });
  assert.equal(me.phase, 'result');
  assert.equal(me.winner, 'me');
  assert.deepEqual(me.session, { me: 1, peer: 0, ties: 0 });

  // Espejo: el rival ve mi final y su propio resultado.
  let peerSide = run(
    lobby(),
    { type: 'start', gameId: 'g1', startAtLocal: START },
    { type: 'tick', now: START },
  );
  peerSide = taps(peerSide, TARGET, START + 1000, 7000 / 59);
  peerSide = reducer(peerSide, { type: 'final', who: 'peer', gameId: 'g1', count: TARGET, finishMs: finishMe });
  assert.equal(peerSide.phase, 'result');
  assert.equal(peerSide.winner, 'peer');
});
test('reducer: el rival con meta corta mi ronda cuando ya no puedo superarlo', () => {
  let s = taps(playing(), 10);
  s = reducer(s, { type: 'final', who: 'peer', gameId: 'g1', count: TARGET, finishMs: 6000 });
  assert.equal(s.phase, 'playing');
  s = reducer(s, { type: 'tick', now: START + 6000 });
  assert.equal(s.phase, 'result');
  assert.equal(s.winner, 'peer');
});
test('reducer: empate por tiempo agotado con mismos toques', () => {
  let s = taps(playing(), 10);
  s = reducer(s, { type: 'tick', now: START + MAX_MS });
  s = reducer(s, { type: 'final', who: 'peer', gameId: 'g1', count: 10, finishMs: null });
  assert.equal(s.winner, 'tie');
  assert.equal(s.session.ties, 1);
});
test('reducer: peer_left en countdown/playing aborta; en lobby solo cambia presencia', () => {
  assert.equal(reducer(playing(), { type: 'presence', peerOnline: false }).phase, 'aborted');
  assert.equal(reducer(playing(), { type: 'presence', peerOnline: false }).abortReason, 'peer_left');
  assert.equal(reducer(counting(), { type: 'presence', peerOnline: false }).phase, 'aborted');
  const l = reducer(lobby(), { type: 'presence', peerOnline: false });
  assert.equal(l.phase, 'lobby');
  assert.equal(l.peer.online, false);
});
test('reducer: abort (hidden/timeout) solo en partida activa', () => {
  assert.equal(reducer(playing(), { type: 'abort', reason: 'hidden' }).abortReason, 'hidden');
  assert.equal(reducer(lobby(), { type: 'abort', reason: 'hidden' }).phase, 'lobby');
});
test('reducer: rematch resetea la ronda y conserva el marcador de sesion', () => {
  let s = taps(playing(), TARGET);
  s = reducer(s, { type: 'final', who: 'peer', gameId: 'g1', count: 20, finishMs: null });
  assert.equal(s.phase, 'result');
  s = reducer(s, { type: 'rematch' });
  assert.equal(s.phase, 'lobby');
  assert.equal(s.me.count, 0);
  assert.equal(s.peer.count, 0);
  assert.equal(s.me.ready, false);
  assert.equal(s.gameId, null);
  assert.equal(s.peer.online, true);
  assert.deepEqual(s.session, { me: 1, peer: 0, ties: 0 });
  assert.equal(reducer(s, { type: 'rematch' }), s); // idempotente en lobby
});
test('reducer: ready y start (start solo desde lobby, resetea listos)', () => {
  let s = lobby();
  s = reducer(s, { type: 'ready', who: 'me', ready: true });
  s = reducer(s, { type: 'ready', who: 'peer', ready: true });
  assert.equal(s.me.ready && s.peer.ready, true);
  s = reducer(s, { type: 'start', gameId: 'g2', startAtLocal: 500 });
  assert.equal(s.phase, 'countdown');
  assert.equal(s.me.ready || s.peer.ready, false);
  assert.equal(reducer(s, { type: 'start', gameId: 'g3', startAtLocal: 900 }), s);
  assert.equal(reducer(playing(), { type: 'ready', who: 'me', ready: true }).me.ready, false);
});
test('reducer: conn ok->lobby; conn fallida vuelve a connecting', () => {
  const c = initialState('a', 'b');
  assert.equal(c.phase, 'connecting');
  assert.equal(reducer(c, { type: 'conn', ok: true }).phase, 'lobby');
  const s = reducer(playing(), { type: 'conn', ok: false });
  assert.equal(s.phase, 'connecting');
});
test('constantes coherentes', () => {
  assert.equal(TARGET, 60);
  assert.equal(MAX_MS, 15000);
  assert.equal(COUNTDOWN_MS, 3000);
  assert.equal(LEAD_MS, 600);
});

// ---- pickHost / progressPct ----
test('pickHost: menor id, estable ante el orden', () => {
  assert.equal(pickHost(['b-2', 'a-1']), 'a-1');
  assert.equal(pickHost(['a-1', 'b-2']), 'a-1');
  assert.equal(pickHost(['b']), 'b');
  assert.equal(pickHost([]), null);
});
test('progressPct', () => {
  assert.equal(progressPct(0), 0);
  assert.equal(progressPct(30), 50);
  assert.equal(progressPct(TARGET), 100);
  assert.equal(progressPct(TARGET + 10), 100);
});

// ---- clock-sync ----
test('offsetFromSample: reloj del anfitrion adelantado', () => {
  // local 1000 -> 1100 (rtt 100); anfitrion marca 5050 => offset 5050 - 1050 = 4000
  const s = offsetFromSample(1000, 5050, 1100);
  assert.equal(s.rtt, 100);
  assert.equal(s.offset, 4000);
});
test('bestOffset elige la muestra de menor rtt', () => {
  const samples = [
    offsetFromSample(0, 4100, 200), // rtt 200, offset 4000
    offsetFromSample(1000, 5030, 1060), // rtt 60, offset 4000
    offsetFromSample(2000, 6090, 2400), // rtt 400, offset 3890
  ];
  assert.equal(bestOffset(samples), 4000);
  assert.equal(bestOffset([]), null);
});
test('bestOffset ignora muestras con rtt negativo o no finito', () => {
  const samples = [
    { offset: 999, rtt: -5 },
    { offset: 111, rtt: NaN },
    { offset: 7, rtt: 80 },
    { offset: 5, rtt: Infinity },
  ];
  assert.equal(bestOffset(samples), 7);
  assert.equal(bestOffset([{ offset: 1, rtt: -1 }, { offset: 2, rtt: NaN }]), null);
});
test('toLocalTime con offset positivo y negativo', () => {
  assert.equal(toLocalTime(9000, 4000), 5000);
  assert.equal(toLocalTime(9000, -2000), 11000);
  assert.equal(toLocalTime(9000, 0), 9000);
});

console.log(`\n${passed} pruebas OK${process.exitCode ? ' (con fallos)' : ''}`);
