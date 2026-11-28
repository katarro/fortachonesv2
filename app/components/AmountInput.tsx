'use client';

import { useLayoutEffect, useRef } from 'react';
import { Format, parseAmountInput } from '../lib/format';

interface Props {
  id: string;
  value: number | null;
  onChange: (value: number | null) => void;
  maxDigits?: number;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
}

const text = (value: number | null) => (value === null ? '' : Format.thousands(value));

/** Posicion en `formatted` justo despues del digito numero `digits` (0 = al inicio). */
function caretFor(formatted: string, digits: number) {
  if (digits <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i]) && ++seen === digits) return i + 1;
  }
  return formatted.length;
}

/** Input numerico controlado: muestra miles ("1.500.000") en cada tecla y mantiene el cursor estable. */
export default function AmountInput({ id, value, onChange, maxDigits = 12, label, placeholder, autoFocus, ...aria }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const caretDigits = useRef<number | null>(null);

  // Tras renderizar el nuevo texto se repone el cursor contando digitos.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || caretDigits.current === null || document.activeElement !== el) return;
    const pos = caretFor(el.value, caretDigits.current);
    el.setSelectionRange(pos, pos);
    caretDigits.current = null;
  });

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const el = e.target;
    const raw = el.value;
    const before = raw.slice(0, el.selectionStart ?? raw.length).split(',')[0].replace(/\D/g, '').length;
    const next = parseAmountInput(raw, maxDigits);
    const digits = next === null ? 0 : String(next).length;
    caretDigits.current = Math.min(before, digits);
    if (next === value) {
      // Sin cambio de valor no hay re-render del padre: se repone el texto y el cursor aqui.
      el.value = text(next);
      const pos = caretFor(el.value, caretDigits.current);
      el.setSelectionRange(pos, pos);
      caretDigits.current = null;
      return;
    }
    onChange(next);
  }

  const input = (
    <input ref={inputRef} id={id} type="text" inputMode="numeric" autoComplete="off" enterKeyHint="done"
      value={text(value)} onChange={handleChange} placeholder={placeholder} autoFocus={autoFocus} {...aria} />
  );
  if (!label) return input;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {input}
    </div>
  );
}
