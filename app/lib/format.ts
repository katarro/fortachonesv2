const relativeFmt = new Intl.RelativeTimeFormat('es-CL', { numeric: 'auto' });
const thousandsFmt = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0, useGrouping: 'always' });
const pad = (n: number) => String(n).padStart(2, '0');

export const Format = {
  clp: new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }),
  money(value: number) { return this.clp.format(value); },
  /** Entero con separador de miles ("1.500", "1.500.000"), sin simbolo. */
  thousands(value: number) { return thousandsFmt.format(value); },
  isoDate(date: Date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; },
  monthKey(date: Date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`; },
  parseMonth(key: string) { const [y, m] = key.split('-').map(Number); return new Date(y, m - 1, 1); },
  parseDate(iso: string) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); },
  monthLong(key: string) {
    return this.parseMonth(key).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' }).replace(' de ', ' ');
  },
  monthName(key: string) { return this.parseMonth(key).toLocaleDateString('es-CL', { month: 'long' }); },
  monthShort(key: string) {
    return this.parseMonth(key).toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
  },
  dayMonth(iso: string) {
    return this.parseDate(iso).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }).replace('.', '');
  },
  capital(text: string) { return text.charAt(0).toUpperCase() + text.slice(1); },
  /** "hace 5 min", "ayer"; pasados 7 dias, fecha corta. */
  relative(iso: string, now = Date.now()) {
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return '';
    const diffSec = Math.round((then - now) / 1000);
    const abs = Math.abs(diffSec);
    if (abs < 45) return 'justo ahora';
    if (abs < 3600) return relativeFmt.format(Math.round(diffSec / 60), 'minute');
    if (abs < 86400) return relativeFmt.format(Math.round(diffSec / 3600), 'hour');
    if (abs < 7 * 86400) return relativeFmt.format(Math.round(diffSec / 86400), 'day');
    return new Date(then).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }).replace('.', '');
  },
  compact(value: number) { return value >= 1000 ? `$${Math.round(value / 1000)} mil` : this.money(value); },
};

export const lastMonths = (count: number, from = new Date()): string[] =>
  Array.from({ length: count }, (_, i) =>
    Format.monthKey(new Date(from.getFullYear(), from.getMonth() - (count - 1 - i), 1)));

export function getMonthDateRange(month: string) {
  const first = Format.parseMonth(month);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const today = new Date();
  return { min: Format.isoDate(first), max: Format.isoDate(last < today ? last : today) };
}

/** Meses que muestra el grafico de Historico (y que se precargan). */
export const CHART_MONTHS = 6;

/**
 * Texto de un input de monto -> entero. Corta en la primera coma, deja solo digitos y recorta a `maxDigits`.
 * Devuelve null si no queda ningun digito.
 */
export function parseAmountInput(text: string, maxDigits = 12): number | null {
  const digits = text.split(',')[0].replace(/\D/g, '').slice(0, maxDigits);
  return digits === '' ? null : Number(digits);
}
