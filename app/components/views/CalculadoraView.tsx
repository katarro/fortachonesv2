'use client';

import { memo, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import type { User } from '../../lib/types';
import { Format } from '../../lib/format';
import { splitProportional } from '../../lib/split';
import { useSalaries } from '../../lib/queries';
import AmountInput from '../AmountInput';
import { BillGridSkeleton } from '../Skeletons';

// El modal no se ve al inicio: su codigo se carga la primera vez que se abre.
const SalaryModal = dynamic(() => import('../SalaryModal'));

interface Props { user: User | null; allUsers: User[]; isActive: boolean; showToast: (msg: string) => void; }

const ORDER = ['fortachon', 'fortachona'];
const percentFmt = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

function CalculadoraView({ user, allUsers, isActive, showToast }: Props) {
  const salariesQuery = useSalaries(isActive);
  const [amount, setAmount] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const people = useMemo(
    () => [...allUsers].sort((a, b) => ORDER.indexOf(a.username) - ORDER.indexOf(b.username)),
    [allUsers],
  );
  const state = salariesQuery.data;
  const byUser = useMemo(() => state?.byUser ?? {}, [state]);
  const available = state?.available ?? false;

  const shares = useMemo(
    () => splitProportional(amount ?? 0, people.map(p => ({ id: p.id, salary: byUser[p.id] ?? 0 }))),
    [amount, people, byUser],
  );
  const totalSalary = people.reduce((acc, p) => acc + (byUser[p.id] ?? 0), 0);

  if (salariesQuery.isError) {
    return (
      <>
        <section className="band gutter"><div className="inner"><div className="band-head"><div>
          <h1>Calculadora</h1>
        </div></div></div></section>
        <div className="gutter"><main className="inner single">
          <section className="panel narrow">
            <p className="form-error" role="alert">No se pudieron cargar los sueldos.</p>
            <button className="btn btn-ghost" type="button" onClick={() => { void salariesQuery.refetch(); }}>Reintentar</button>
          </section>
        </main></div>
      </>
    );
  }

  if (salariesQuery.isPending || people.length < 2) return <BillGridSkeleton count={2} title="Calculadora" />;

  const distributed = shares?.reduce((acc, s) => acc + s.amount, 0) ?? 0;

  return (
    <>
      <section className="band gutter"><div className="inner"><div className="band-head"><div>
        <h1>Calculadora</h1>
        <p className="band-note">{totalSalary > 0 ? `Total sueldos ${Format.money(totalSalary)}` : 'Sin sueldos aún'}</p>
      </div></div></div></section>
      <div className="gutter"><main className="inner single">
        <section className="panel narrow" aria-label="Monto a repartir">
          <h2>Monto a repartir</h2>
          <AmountInput id="calc-amount" label="Monto" maxDigits={12} value={amount} onChange={setAmount}
            placeholder="0" aria-describedby="calc-sum" />
          {!available ? (
            <p className="empty">La calculadora aún no está configurada</p>
          ) : !shares ? (
            <div className="empty">
              <p>Ingresa los sueldos para calcular</p>
              {user && <button className="btn btn-ghost" type="button" onClick={() => setModalOpen(true)}>Editar sueldos</button>}
            </div>
          ) : null}
          <div className="bill-grid" aria-live="polite">
            {[...people].reverse().map(p => {
              const share = shares?.find(s => s.id === p.id);
              return (
                <div key={p.id} className="bill">
                  <span className="bill-media" data-user={p.username}>
                    <svg className="avatar calc-avatar" data-user={p.username} viewBox="0 0 120 120" aria-hidden="true"><use href={`#${p.face}`} /></svg>
                  </span>
                  <span className="bill-body">
                    <span className="bill-name">{p.display_name}</span>
                    <span className="bill-amount">{Format.money(share?.amount ?? 0)}</span>
                    <span className="bill-by">{percentFmt.format(share?.percent ?? 0)} % del total</span>
                  </span>
                </div>
              );
            })}
          </div>
          <p id="calc-sum" className="hint">Suman {Format.money(distributed)}</p>
        </section>

        <section className="panel narrow" aria-label="Sueldos">
          <div className="panel-head">
            <h2>Sueldos</h2>
            <button className="btn btn-ghost" type="button" disabled={!available || !user} onClick={() => setModalOpen(true)}>
              Editar sueldos
            </button>
          </div>
          {people.map(p => {
            const share = shares?.find(s => s.id === p.id);
            return (
              <div key={p.id} className="as-user calc-row">
                <svg className="avatar" data-user={p.username} viewBox="0 0 120 120" aria-hidden="true"><use href={`#${p.face}`} /></svg>
                <span>{p.display_name}</span>
                <span className="calc-row-end">{Format.money(byUser[p.id] ?? 0)} · {percentFmt.format(share?.percent ?? 0)} %</span>
              </div>
            );
          })}
          <div className="as-user calc-row calc-total">
            <span>Total</span>
            <span className="calc-row-end">{Format.money(totalSalary)}</span>
          </div>
        </section>
      </main></div>

      {modalOpen && user && (
        <SalaryModal users={people} salaries={byUser} actor={user} showToast={showToast}
          onClose={() => setModalOpen(false)} />
      )}
    </>
  );
}

export default memo(CalculadoraView);
