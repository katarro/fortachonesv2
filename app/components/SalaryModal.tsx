'use client';

import { useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SalaryState, User } from '../lib/types';
import { saveSalaries } from '../lib/services';
import { keys, setSalariesCache } from '../lib/queries';
import AmountInput from './AmountInput';

interface Props {
  users: User[];
  salaries: Record<string, number>;
  actor: User;
  onClose: () => void;
  showToast: (m: string) => void;
}

export default function SalaryModal({ users, salaries, actor, onClose, showToast }: Props) {
  const qc = useQueryClient();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Record<string, number | null>>(
    () => Object.fromEntries(users.map(u => [u.id, salaries[u.id] ?? 0])),
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const entries = users.map(u => ({ userId: u.id, amount: values[u.id] ?? 0 }));
    const previous = qc.getQueryData<SalaryState>(keys.salaries);
    setSaving(true);
    // Optimista: se aplica al instante; si falla se revierte y el modal queda abierto.
    setSalariesCache(qc, old => ({
      available: true,
      byUser: { ...old.byUser, ...Object.fromEntries(entries.map(en => [en.userId, en.amount])) },
    }));
    try {
      await saveSalaries(entries, actor.id);
      showToast('Sueldos actualizados');
      dialogRef.current?.close();
    } catch {
      if (previous) setSalariesCache(qc, () => previous);
      showToast('No se pudieron guardar los sueldos');
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="salary-modal-title" onClose={onClose} style={{ width: 'min(92vw, 440px)' }}
      onClick={e => { if (e.target === e.currentTarget && !saving) dialogRef.current?.close(); }}>
      <form className="modal-form" onSubmit={handleSave}>
        <h2 id="salary-modal-title" style={{ fontSize: '1.5rem', lineHeight: '1.2' }}>Editar sueldos</h2>
        {users.map((u, i) => (
          <div key={u.id} className="calc-salary-row">
            <svg className="avatar" data-user={u.username} viewBox="0 0 120 120" aria-hidden="true"><use href={`#${u.face}`} /></svg>
            <AmountInput id={`salary-${u.username}`} label={`Sueldo de ${u.display_name}`} maxDigits={9}
              value={values[u.id] ?? null} autoFocus={i === 0}
              onChange={v => setValues(prev => ({ ...prev, [u.id]: v }))} />
          </div>
        ))}
        <div className="modal-actions">
          <button className="btn btn-ghost" type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>Cancelar</button>
          <button className="btn" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </dialog>
  );
}
