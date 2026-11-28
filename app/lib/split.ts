/** Reparto proporcional al sueldo, en pesos enteros. Sin imports: se puede ejecutar directo con node. */

/** Decimales del % antes de repartir (0 = entero). null = proporcion exacta. */
export const PERCENT_DECIMALS: number | null = 0;

export interface Share { id: string; salary: number; percent: number; amount: number }

// BigInt(n) en vez de literales 0n: el target de tsconfig es ES2017.
const ZERO = BigInt(0);
const ONE = BigInt(1);
const HUNDRED = BigInt(100);
const TEN = BigInt(10);

interface Entry { index: number; salary: bigint; units: bigint; rem: bigint }

/** Reparte `total` unidades segun `weights` (mayor resto; empate: mayor sueldo, luego orden de entrada). */
function allocate(total: bigint, weights: bigint[], salaries: bigint[]): bigint[] {
  const sum = weights.reduce((a, b) => a + b, ZERO);
  const entries: Entry[] = weights.map((w, index) => ({
    index, salary: salaries[index], units: (total * w) / sum, rem: (total * w) % sum,
  }));
  let left = total - entries.reduce((a, e) => a + e.units, ZERO);
  const order = [...entries].sort((a, b) =>
    a.rem !== b.rem ? (a.rem > b.rem ? -1 : 1)
      : a.salary !== b.salary ? (a.salary > b.salary ? -1 : 1)
        : a.index - b.index);
  for (const e of order) {
    if (left <= ZERO) break;
    e.units += ONE;
    left -= ONE;
  }
  return entries.map(e => e.units);
}

export function splitProportional(
  amount: number,
  salaries: { id: string; salary: number }[],
  percentDecimals: number | null = PERCENT_DECIMALS,
): Share[] | null {
  const sal = salaries.map(s => BigInt(Math.max(0, Math.trunc(Number.isFinite(s.salary) ? s.salary : 0))));
  const totalSalary = sal.reduce((a, b) => a + b, ZERO);
  if (totalSalary === ZERO) return null;
  const money = BigInt(Number.isFinite(amount) && amount > 0 ? Math.trunc(amount) : 0);

  if (percentDecimals === null) {
    const amounts = allocate(money, sal, sal); // sin redondear el %: el monto se reparte directo por sueldo
    return salaries.map((s, i) => ({
      id: s.id, salary: Number(sal[i]), percent: Number(sal[i] * HUNDRED * HUNDRED / totalSalary) / 100, amount: Number(amounts[i]),
    }));
  }
  const scale = TEN ** BigInt(percentDecimals);
  const percentUnits = allocate(HUNDRED * scale, sal, sal);
  const amounts = allocate(money, percentUnits, sal);
  return salaries.map((s, i) => ({
    id: s.id, salary: Number(sal[i]), percent: Number(percentUnits[i]) / Number(scale), amount: Number(amounts[i]),
  }));
}
