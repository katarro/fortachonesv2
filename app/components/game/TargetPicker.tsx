'use client';

import { useState } from 'react';
import { MAX_TARGET, MIN_TARGET, clampTarget } from '../../lib/tap-race';

const QUICK = [10, 30, 60, 100];
const STEP = 5;

interface Props {
  value: number;
  locked: boolean;
  onChange: (value: number) => void;
}

/** Selector de la meta de toques: stepper +/- , campo numerico y valores rapidos. Se bloquea con "Listo". */
export default function TargetPicker({ value, locked, onChange }: Props) {
  // Borrador solo mientras se escribe; si es null el campo muestra el valor sincronizado.
  const [draft, setDraft] = useState<string | null>(null);

  function commit(raw: string) {
    setDraft(null);
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) return;
    onChange(clampTarget(n));
  }

  return (
    <fieldset className="race-target" disabled={locked}>
      <legend>Meta de toques{locked ? ' (bloqueada)' : ''}</legend>
      <div className="race-target-row">
        <button className="chip race-step" type="button" aria-label={`Restar ${STEP} toques`}
          disabled={value <= MIN_TARGET} onClick={() => onChange(clampTarget(value - STEP))}>−</button>
        <input className="race-target-input" type="number" inputMode="numeric" min={MIN_TARGET} max={MAX_TARGET}
          aria-label={`Toques para ganar (${MIN_TARGET} a ${MAX_TARGET})`}
          value={draft ?? String(value)}
          onChange={e => setDraft(e.target.value)}
          onBlur={e => commit(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <button className="chip race-step" type="button" aria-label={`Sumar ${STEP} toques`}
          disabled={value >= MAX_TARGET} onClick={() => onChange(clampTarget(value + STEP))}>+</button>
      </div>
      <div className="race-target-quick">
        {QUICK.map(n => (
          <button key={n} className="chip" type="button" aria-pressed={value === n} onClick={() => onChange(n)}>{n}</button>
        ))}
      </div>
    </fieldset>
  );
}
