// Verifica la logica pura de la Carrera de toques. Uso: node scripts/check-tap-race.mjs (Node 22.6+ / 24 con type stripping).
import assert from 'node:assert/strict';
import {
  DEFAULT_TARGET, MIN_TARGET, MAX_TARGET, COUNTDOWN_MS, LEAD_MS, MAX_JUMP,
  initialState, reducer, decideWinner, pickHost, progressPct, clampTarget, targetLocked,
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

const TARGET = DEFAULT_TARGET;
const run = (s, ...events) => events.reduce(reducer, s);
const lobby = () => run(initialState('a', 'b'), { type: 'conn', ok: true }, { type: 'presence', peerOnline: true });
const START = 10_000;
const counting = (target = TARGET) => run(lobby(), { type: 'start', gameId: 'g1', startAtLocal: START, target });
const playing = (target = TARGET) => run(counting(target), { type: 'tick', now: START });
const taps = (s, n, t0 = START + 100, step = 100) => {
  for (let i = 0; i < n; i++) s = reducer(s, { type: 'tap', now: t0 + i * step });
  return s;
};
const peerFinal = (s, count, finishMs) => reducer(s, { type: 'final', who: 'peer', gameId: 'g1', count, finishMs });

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
test('decideWinner: sin tiempo los toques no deciden (ninguno con meta es un estado invalido = empate)', () => {
  assert.equal(decideWinner({ count: 50, finishMs: null }, { count: 40, finishMs: null }), 'tie');
});
test('decideWinner: desempate por milisegundos y empate solo si exactamente iguales', () => {
  assert.equal(decideWinner({ count: 10, finishMs: 1234.5 }, { count: 10, finishMs: 1234.6 }), 'a');
  assert.equal(decideWinner({ count: 10, finishMs: 1234.6 }, { count: 10, finishMs: 1234.5 }), 'b');
  assert.equal(decideWinner({ count: 10, finishMs: 1234.5 }, { count: 10, finishMs: 1234.5 }), 'tie');
});
test('decideWinner: simetria', () => {
  const cases = [
    [{ count: 60, finishMs: 5000 }, { count: 60, finishMs: 6000 }],
    [{ count: 60, finishMs: 5000 }, { count: 20, finishMs: null }],
    [{ count: 20, finishMs: null }, { count: 20, finishMs: null }],
    [{ count: 60, finishMs: 5000 }, { count: 60, finishMs: 5000 }],
  ];
  const flip = { a: 'b', b: 'a', tie: 'tie' };
  for (const [x, y] of cases) assert.equal(decideWinner(y, x), flip[decideWinner(x, y)]);
});

// ---- reducer: ronda ----
test('reducer: tap fuera de playing no cuenta', () => {
  assert.equal(reducer(lobby(), { type: 'tap', now: 1 }).me.count, 0);
  assert.equal(reducer(counting(), { type: 'tap', now: START - 1 }).me.count, 0);
});
test('reducer: el primer tap despues del inicio pasa a playing y cuenta', () => {
  const s = reducer(counting(), { type: 'tap', now: START + 5 });
  assert.equal(s.phase, 'playing');
  assert.equal(s.me.count, 1);
});
test('reducer: llegar a la meta fija finishMs, finishing y no supera la meta', () => {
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
test('reducer: sin tope de tiempo, pasados 10 min sigue en playing y se puede seguir tocando', () => {
  let s = reducer(taps(playing(), 5), { type: 'tick', now: START + 10 * 60_000 });
  assert.equal(s.phase, 'playing');
  s = reducer(s, { type: 'tap', now: START + 10 * 60_000 + 1 });
  assert.equal(s.me.count, 6);
  assert.equal(s.me.finishMs, null);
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
test('reducer: progress anti-trampa (sobre la meta o salto grande)', () => {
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
test('reducer: final valido con meta corta puede durar menos de 2 s', () => {
  const r = peerFinal(playing(10), 10, 1500);
  assert.equal(r.peer.final, true);
  assert.equal(r.peer.finishMs, 1500);
});
test('reducer: final invalido se ignora (finishMs negativo/NaN/imposible, count distinto de la meta)', () => {
  const s = playing(10);
  assert.equal(peerFinal(s, 10, -5), s);
  assert.equal(peerFinal(s, 10, NaN), s);
  assert.equal(peerFinal(s, 10, 100), s); // 9 intervalos * 20 ms = 180 ms minimo creible
  assert.equal(peerFinal(s, 10, 4_000_000), s);
  assert.equal(peerFinal(s, 9, 1500), s);
  assert.equal(peerFinal(s, 11, 1500), s);
  assert.notEqual(peerFinal(s, 10, 180), s);
  assert.notEqual(peerFinal(s, 7, null), s);
});
test('reducer: ambos final -> result con ganador y marcador; mismo resultado desde ambos lados', () => {
  // Yo llego a 60 a los ~7000 ms; el rival a los 8000 ms.
  let me = taps(playing(), TARGET, START + 1000, 7000 / 59 - 1000 / 59);
  const finishMe = me.me.finishMs;
  assert.ok(finishMe >= 6900 && finishMe <= 7100, `finishMe=${finishMe}`);
  me = peerFinal(me, TARGET, 8000);
  assert.equal(me.phase, 'result');
  assert.equal(me.winner, 'me');
  assert.deepEqual(me.session, { me: 1, peer: 0, ties: 0 });

  // Espejo: el rival ve mi final y su propio resultado.
  let peerSide = run(lobby(), { type: 'start', gameId: 'g1', startAtLocal: START, target: TARGET }, { type: 'tick', now: START });
  peerSide = taps(peerSide, TARGET, START + 1000, 7000 / 59);
  peerSide = peerFinal(peerSide, TARGET, finishMe);
  assert.equal(peerSide.phase, 'result');
  assert.equal(peerSide.winner, 'peer');
});
test('reducer: el rival llego primero y yo sigo jugando: pierdo al pasar su tiempo', () => {
  let s = taps(playing(), 10);
  s = peerFinal(s, TARGET, 6000);
  assert.equal(s.phase, 'playing');
  s = reducer(s, { type: 'tick', now: START + 6000 });
  assert.equal(s.phase, 'result');
  assert.equal(s.winner, 'peer');
});
test('reducer: llego primero a la meta y el rival llega despues: gano', () => {
  let s = taps(playing(10), 10, START + 100, 100);
  assert.equal(s.me.finishMs, 1000);
  s = peerFinal(s, 10, 1400);
  assert.equal(s.phase, 'result');
  assert.equal(s.winner, 'me');
});
test('reducer: desempate casi simultaneo gana el menor finishMs (mismo ganador visto desde ambos lados)', () => {
  const a = peerFinal(reducer(taps(playing(10), 9, START + 100, 100), { type: 'tap', now: START + 1000 }), 10, 999.5);
  assert.equal(a.me.finishMs, 900 + 100);
  assert.equal(a.winner, 'peer');
  const b = peerFinal(reducer(taps(playing(10), 9, START + 100, 100), { type: 'tap', now: START + 999.5 }), 10, 1000);
  assert.equal(b.winner, 'me');
});
test('reducer: finishMs exactamente igual es empate y suma al marcador de empates', () => {
  const s = peerFinal(reducer(taps(playing(10), 9, START + 100, 100), { type: 'tap', now: START + 1000 }), 10, 1000);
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
test('reducer: un segundo final del rival se ignora (el primero ya se fijo)', () => {
  let s = playing();
  s = peerFinal(s, 20, null);
  assert.equal(s.peer.final, true);
  assert.equal(peerFinal(s, TARGET, 9000), s);
});
test('reducer: rematch tras resultado resetea la ronda y conserva el marcador de sesion', () => {
  let s = taps(playing(), TARGET);
  s = peerFinal(s, TARGET, 99_000);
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
  s = reducer(s, { type: 'start', gameId: 'g2', startAtLocal: 500, target: 60 });
  assert.equal(s.phase, 'countdown');
  assert.equal(s.me.ready || s.peer.ready, false);
  assert.equal(reducer(s, { type: 'start', gameId: 'g3', startAtLocal: 900, target: 60 }), s);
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
  assert.equal(DEFAULT_TARGET, 60);
  assert.equal(MIN_TARGET, 5);
  assert.equal(MAX_TARGET, 500);
  assert.equal(COUNTDOWN_MS, 3000);
  assert.equal(LEAD_MS, 600);
});

// ---- meta configurable ----
test('meta variable (5, 17 y 500): la ronda termina exactamente en la meta', () => {
  for (const t of [MIN_TARGET, 17, MAX_TARGET]) {
    const s = taps(playing(t), t + 3, START + 100, 30);
    assert.equal(s.target, t);
    assert.equal(s.me.count, t);
    assert.equal(s.phase, 'finishing');
  }
  assert.equal(reducer(playing(7), { type: 'progress', gameId: 'g1', count: 8, seq: 1 }).peer.count, 0);
  assert.equal(reducer(playing(7), { type: 'progress', gameId: 'g1', count: 7, seq: 1 }).peer.count, 7);
});
test('start: la meta del mensaje se aplica con clamp', () => {
  assert.equal(counting(40).target, 40);
  assert.equal(counting(2).target, MIN_TARGET);
  assert.equal(counting(9999).target, MAX_TARGET);
  assert.equal(counting(NaN).target, DEFAULT_TARGET);
});
test('clampTarget: redondea, limita y rechaza no numericos', () => {
  assert.equal(clampTarget(0), MIN_TARGET);
  assert.equal(clampTarget(4), MIN_TARGET);
  assert.equal(clampTarget(5), 5);
  assert.equal(clampTarget(500), 500);
  assert.equal(clampTarget(501), 500);
  assert.equal(clampTarget(12.6), 13);
  assert.equal(clampTarget('30'), DEFAULT_TARGET);
  assert.equal(clampTarget(undefined), DEFAULT_TARGET);
  assert.equal(clampTarget(Infinity), DEFAULT_TARGET);
});
test('meta en lobby: cambio propio sube seq, valor igual no hace nada, se aplica clamp', () => {
  let s = lobby();
  assert.equal(s.target, DEFAULT_TARGET);
  assert.equal(s.targetSeq, 0);
  s = reducer(s, { type: 'setTarget', value: 30 });
  assert.deepEqual([s.target, s.targetSeq, s.targetBy], [30, 1, 'a']);
  assert.equal(reducer(s, { type: 'setTarget', value: 30 }), s);
  s = reducer(s, { type: 'setTarget', value: 1 });
  assert.deepEqual([s.target, s.targetSeq], [MIN_TARGET, 2]);
  s = reducer(s, { type: 'setTarget', value: 99999 });
  assert.deepEqual([s.target, s.targetSeq], [MAX_TARGET, 3]);
});
test('meta en lobby: el cambio del rival gana solo con seq mayor; seq igual desempata por menor id', () => {
  let s = reducer(lobby(), { type: 'setTarget', value: 30 }); // yo='a', seq 1
  assert.equal(reducer(s, { type: 'target', value: 100, seq: 0, by: 'b' }), s); // viejo
  s = reducer(s, { type: 'target', value: 100, seq: 2, by: 'b' });
  assert.deepEqual([s.target, s.targetSeq, s.targetBy], [100, 2, 'b']);
  // Cambios simultaneos con mismo seq: gana el id menor ('a') en ambos lados.
  const sideA = run(lobby(), { type: 'setTarget', value: 30 }, { type: 'target', value: 70, seq: 1, by: 'b' });
  assert.equal(sideA.target, 30);
  const sideB = run(initialState('b', 'a'), { type: 'conn', ok: true }, { type: 'presence', peerOnline: true },
    { type: 'setTarget', value: 70 }, { type: 'target', value: 30, seq: 1, by: 'a' });
  assert.equal(sideB.target, 30);
  // Valor recibido fuera de rango se acota; no numerico se ignora.
  assert.equal(reducer(lobby(), { type: 'target', value: 9999, seq: 1, by: 'b' }).target, MAX_TARGET);
  const l = lobby();
  assert.equal(reducer(l, { type: 'target', value: NaN, seq: 1, by: 'b' }), l);
});
test('meta: se bloquea con "Listo" de cualquiera y se desbloquea al cancelar', () => {
  let s = reducer(lobby(), { type: 'setTarget', value: 30 });
  s = reducer(s, { type: 'ready', who: 'peer', ready: true });
  assert.equal(targetLocked(s), true);
  assert.equal(reducer(s, { type: 'setTarget', value: 50 }), s);
  assert.equal(reducer(s, { type: 'target', value: 50, seq: 9, by: 'b' }), s);
  assert.equal(reducer(s, { type: 'retarget' }), s);
  s = reducer(s, { type: 'ready', who: 'peer', ready: false });
  assert.equal(targetLocked(s), false);
  assert.equal(reducer(s, { type: 'setTarget', value: 50 }).target, 50);
  assert.equal(reducer(s, { type: 'retarget' }).targetSeq, s.targetSeq + 1);
});
test('meta: revancha conserva la meta y la deja editable (tambien tras abortar)', () => {
  let r = peerFinal(taps(playing(10), 10), 10, 5000);
  assert.equal(r.phase, 'result');
  r = reducer(r, { type: 'rematch' });
  assert.equal(r.phase, 'lobby');
  assert.equal(r.target, 10);
  assert.equal(targetLocked(r), false);
  assert.equal(reducer(r, { type: 'setTarget', value: 20 }).target, 20);
  const a = reducer(reducer(playing(25), { type: 'abort', reason: 'hidden' }), { type: 'rematch' });
  assert.equal(a.target, 25);
});
test('meta: fuera del lobby no cambia', () => {
  const s = playing();
  assert.equal(reducer(s, { type: 'setTarget', value: 10 }), s);
  assert.equal(reducer(s, { type: 'target', value: 10, seq: 5, by: 'b' }), s);
});
test('meta: estado inicial con meta guardada usa seq 1 y gana a la por defecto del rival', () => {
  const c = initialState('a', 'b', 100);
  assert.deepEqual([c.target, c.targetSeq, c.targetBy], [100, 1, 'a']);
  assert.deepEqual([initialState('a', 'b').targetSeq, initialState('a', 'b', 60).targetSeq], [0, 0]);
  assert.equal(initialState('a', 'b', 9999).target, MAX_TARGET);
  const peerDefault = reducer(run(initialState('b', 'a'), { type: 'conn', ok: true }), { type: 'target', value: 100, seq: 1, by: 'a' });
  assert.equal(peerDefault.target, 100);
});

// ---- pickHost / progressPct ----
test('pickHost: menor id, estable ante el orden', () => {
  assert.equal(pickHost(['b-2', 'a-1']), 'a-1');
  assert.equal(pickHost(['a-1', 'b-2']), 'a-1');
  assert.equal(pickHost(['b']), 'b');
  assert.equal(pickHost([]), null);
});
test('progressPct contra la meta elegida', () => {
  assert.equal(progressPct(0, 60), 0);
  assert.equal(progressPct(30, 60), 50);
  assert.equal(progressPct(5, 10), 50);
  assert.equal(progressPct(100, 500), 20);
  assert.equal(progressPct(60, 60), 100);
  assert.equal(progressPct(70, 60), 100);
  assert.equal(progressPct(5, 0), 0);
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
