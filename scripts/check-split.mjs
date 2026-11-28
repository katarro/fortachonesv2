// Verificacion numerica de splitProportional, thousands y parseAmountInput.
// Ejecutar: node scripts/check-split.mjs
import assert from 'node:assert/strict';
import { splitProportional } from '../app/lib/split.ts';
import { Format, parseAmountInput } from '../app/lib/format.ts';

const U = (a, b) => [{ id: 'fortachon', salary: a }, { id: 'fortachona', salary: b }];
const amounts = r => r.map(s => s.amount);
const pcts = r => r.map(s => s.percent);
const sum = r => r.reduce((a, s) => a + s.amount, 0);
const run = (monto, a, b, d) => splitProportional(monto, U(a, b), d);

// 1. 1.500.000 / 1.200.000 (55,56 % / 44,44 %), 100.000
// Nota: con redondeo a % entero por mayor resto el % da 56 / 44 (no 55 / 45): ver reporte.
let r = run(100000, 1500000, 1200000, 0);
assert.deepEqual(pcts(r), [56, 44]); assert.deepEqual(amounts(r), [56000, 44000]);
r = run(100000, 1500000, 1200000, null);
assert.deepEqual(amounts(r), [55556, 44444]); assert.equal(sum(r), 100000);
// 2. monto 1 -> 1 / 0
r = run(1, 1500000, 1200000, 0); assert.deepEqual(amounts(r), [1, 0]);
// 3. empate: gana el orden de entrada
r = run(101, 1000000, 1000000, 0); assert.deepEqual(amounts(r), [51, 50]);
// 4. 101 / 99 -> % 51 / 49 (gana el sueldo mayor)
r = run(100, 101, 99, 0); assert.deepEqual(pcts(r), [51, 49]);
// 5. 1 / 2 -> % 33 / 67
r = run(100, 1, 2, 0); assert.deepEqual(pcts(r), [33, 67]); assert.equal(pcts(r)[0] + pcts(r)[1], 100);
// 6. 0 / 1.000.000
r = run(50000, 0, 1000000, 0); assert.deepEqual(amounts(r), [0, 50000]); assert.deepEqual(pcts(r), [0, 100]);
// 7. 0 / 0 -> null
assert.equal(run(1000, 0, 0, 0), null);
// 8. monto 0, negativo o NaN
for (const m of [0, -5, NaN]) assert.deepEqual(amounts(run(m, 1500000, 1200000, 0)), [0, 0]);
// 9. monto grande: suma exacta
for (const d of [0, 2, null]) assert.equal(sum(run(999999999999, 1500000, 1200000, d)), 999999999999);
// 10. invariante en muchos casos
for (const [a, b] of [[1, 1], [1, 2], [3, 7], [1500000, 1200000], [999999999, 1], [0, 5]]) {
  for (const m of [0, 1, 2, 3, 99, 100, 101, 12345, 777777, 999999999999]) {
    for (const d of [0, 1, 2, null]) {
      const x = run(m, a, b, d);
      assert.equal(sum(x), m, `suma ${a}/${b} monto ${m} d=${d}`);
      if (d !== null) assert.ok(Math.abs(pcts(x).reduce((p, q) => p + q, 0) - 100) < 1e-9);
    }
  }
}

// parseAmountInput
const p = parseAmountInput;
assert.equal(p('1.500.000'), 1500000);
assert.equal(p('$ 1.500.000'), 1500000);
assert.equal(p('-500'), 500);
assert.equal(p('007'), 7);
assert.equal(p('1500,75'), 1500);
assert.equal(p(''), null);
assert.equal(p('abc'), null);
assert.equal(p('1234567890123'), 123456789012);
// thousands
assert.equal(Format.thousands(1500), '1.500');
assert.equal(Format.thousands(1500000), '1.500.000');
assert.equal(Format.thousands(0), '0');

console.log('check-split: OK');
