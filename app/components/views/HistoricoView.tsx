'use client';

import Image from 'next/image';
import { memo, useState, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import type { Account, Expense, User } from '../../lib/types';
import { CHART_MONTHS, Format, lastMonths } from '../../lib/format';
import { useQueryClient } from '@tanstack/react-query';
import { useAccounts, useExpenses, useExpenseMonths, upsertExpenseInCache, removeExpenseFromCache } from '../../lib/queries';
import { useEver } from '../../lib/hooks';
import ByLine from '../ByLine';
import { BillGridSkeleton } from '../Skeletons';

// El modal no se ve al inicio: su codigo se carga la primera vez que se abre.
const ExpenseModal = dynamic(() => import('../ExpenseModal'));

interface Props {
  user: User | null;
  allUsers: User[];
  isActive: boolean;
  showToast: (msg: string) => void;
}

interface ModalTarget { accountId: number; month: string }

function HistoricoView({ user, allUsers, isActive, showToast }: Props) {
  const qc = useQueryClient();
  const [modal, setModal] = useState<ModalTarget | null>(null);
  const [category, setCategory] = useState<string>('all');
  const [currentMonth, setCurrentMonth] = useState(() => {
    const months = lastMonths(CHART_MONTHS);
    return months[months.length - 2];
  });
  const [showAll, setShowAll] = useState(false);

  const chartMonths = useMemo(() => lastMonths(CHART_MONTHS), []);

  // Solo los 6 meses del grafico + el mes elegido (todos los meses solo con "Todos").
  const monthsToFetch = useMemo(
    () => (showAll ? undefined : [...new Set([...chartMonths, currentMonth])]),
    [showAll, chartMonths, currentMonth]
  );
  const accountsQuery = useAccounts(isActive);
  const expensesQuery = useExpenses(monthsToFetch, isActive);
  const monthsQuery = useExpenseMonths(isActive);
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const expenses = useMemo(() => expensesQuery.data ?? [], [expensesQuery.data]);
  const loading = accountsQuery.isPending || expensesQuery.isPending;

  const profilesLoading = !user;
  const mountModal = useEver(modal !== null);

  const active = useMemo(() => accounts.filter(a => a.active), [accounts]);

  const pickableMonths = useMemo(() => {
    const fromExpenses = [...(monthsQuery.data ?? []), ...expenses.map(e => e.month)];
    return [...new Set([Format.monthKey(new Date()), ...fromExpenses])].sort().reverse();
  }, [expenses, monthsQuery.data]);

  // Reset category if account was deactivated/removed
  const validCategory = active.some(a => String(a.id) === category) ? category : 'all';

  const shownAccounts = useMemo(
    () => validCategory === 'all' ? active : active.filter(a => String(a.id) === validCategory),
    [active, validCategory],
  );
  const shownIds = useMemo(() => shownAccounts.map(a => a.id), [shownAccounts]);

  const chosenMonths = useMemo(
    () => (showAll ? pickableMonths : [currentMonth]),
    [showAll, pickableMonths, currentMonth],
  );

  const totalFor = useCallback((m: string, ids: number[]) =>
    expenses
      .filter(e => e.month === m && ids.includes(e.account_id))
      .reduce((s, e) => s + Number(e.amount), 0),
  [expenses]);

  const chartTotals = useMemo(
    () => chartMonths.map(m => ({ month: m, total: totalFor(m, shownIds) })),
    [chartMonths, totalFor, shownIds],
  );
  const max = useMemo(() => Math.max(...chartTotals.map(t => t.total), 1), [chartTotals]);
  const peak = useMemo(
    () => chartTotals.reduce((p, t) => t.total > p.total ? t : p, chartTotals[0]),
    [chartTotals],
  );
  const withData = useMemo(() => chartTotals.filter(t => t.total > 0), [chartTotals]);
  const average = useMemo(
    () => withData.length ? withData.reduce((s, t) => s + t.total, 0) / withData.length : 0,
    [withData],
  );
  const currentKey = chartMonths[chartMonths.length - 1];

  const uploadedCount = useMemo(
    () => chosenMonths.reduce(
      (n, m) => n + shownAccounts.filter(a => expenses.find(e => e.account_id === a.id && e.month === m)).length,
      0,
    ),
    [chosenMonths, shownAccounts, expenses],
  );

  const monthIndex = pickableMonths.indexOf(currentMonth);

  function step(offset: number) {
    const next = pickableMonths[monthIndex + offset];
    if (next) { setCurrentMonth(next); setShowAll(false); }
  }

  const handleSaved = useCallback((saved: Expense | null) => {
    showToast('Guardado');
    setModal(null);
    if (saved) upsertExpenseInCache(qc, saved);
    else qc.invalidateQueries({ queryKey: ['expenses'] });
  }, [showToast, qc]);

  const handleDeleted = useCallback((id: number) => {
    showToast('Eliminado');
    setModal(null);
    removeExpenseFromCache(qc, id);
  }, [showToast, qc]);

  const closeModal = useCallback(() => setModal(null), []);

  if (loading) return <BillGridSkeleton title="Histórico" />;

  return (
    <>
      <section className="band gutter">
        <div className="inner">
          <div className="band-head">
            <div>
              <h1>Histórico</h1>
              <p className="band-note" id="history-note">
                {uploadedCount} de {shownAccounts.length * chosenMonths.length} cuentas subidas
              </p>
            </div>
          </div>
        </div>
      </section>
      <div className="gutter">
        <main className="inner single">
          {/* Bar chart */}
          <section className="panel" aria-labelledby="chart-title">
            <div className="panel-head">
              <h2 id="chart-title">Evolución de los gastos</h2>
              <span className="hint">Últimos 6 meses. Toca una barra para ver ese mes.</span>
            </div>
            {/* Category filter */}
            <div className="chips" id="category-filter" role="group" aria-label="Filtrar por cuenta">
              {[{ value: 'all', label: 'Todas' }, ...active.map(a => ({ value: String(a.id), label: a.name }))]
                .map(({ value, label }) => (
                  <button key={value} className="chip" type="button"
                    aria-pressed={validCategory === value}
                    onClick={() => setCategory(value)}>
                    {label}
                  </button>
                ))}
            </div>
            {/* Chart bars */}
            <div className="chart" id="chart">
              {chartTotals.map(({ month, total }) => {
                const height = (total / max) * 84;
                const showLabel = total > 0 && (month === currentKey || month === peak?.month);
                return (
                  <button key={month} className="bar-col" type="button"
                    data-current={month === currentKey}
                    aria-pressed={!showAll && month === currentMonth}
                    aria-label={`${Format.monthLong(month)}: ${Format.money(total)}`}
                    title={Format.money(total)}
                    onClick={() => { setCurrentMonth(month); setShowAll(false); }}>
                    <span className="bar-track">
                      <span className="bar" style={{ height: `${height.toFixed(1)}%` }} />
                      <span className="bar-value" data-label={showLabel || undefined}
                        style={{ bottom: `calc(${height.toFixed(1)}% + 5px)` }}>
                        {Format.compact(total)}
                      </span>
                    </span>
                    <span className="bar-month">{Format.monthShort(month)}</span>
                  </button>
                );
              })}
            </div>
            <p className="chart-note" id="chart-note">
              {withData.length
                ? `Mes más alto: ${Format.monthName(peak.month)}, ${Format.money(peak.total)}. Promedio: ${Format.money(Math.round(average))}. El mes actual va en rojo.`
                : 'Todavía no hay cuentas subidas en los últimos 6 meses.'}
            </p>
          </section>

          {/* Month picker */}
          <div className="field">
            <span className="filter-label" id="months-label">Meses que quieres ver</span>
            <div className="month-nav" id="month-picker" role="group" aria-labelledby="months-label">
              <button className="chip" type="button" aria-pressed={showAll}
                onClick={() => setShowAll(v => !v)}>
                Todos
              </button>
              <div className="month-step">
                <button className="icon-btn" type="button" aria-label="Mes anterior"
                  disabled={monthIndex >= pickableMonths.length - 1} onClick={() => step(1)}>
                  <svg className="icon"><use href="#i-left" /></svg>
                </button>
                <span className="month-now" aria-live="polite">
                  {showAll ? 'Todos los meses' : Format.capital(Format.monthLong(currentMonth))}
                </span>
                <button className="icon-btn" type="button" aria-label="Mes siguiente"
                  disabled={monthIndex <= 0} onClick={() => step(-1)}>
                  <svg className="icon"><use href="#i-right" /></svg>
                </button>
              </div>
            </div>
          </div>

          {/* History list */}
          <div className="stack" id="history">
            {active.length === 0 ? (
              <p className="empty" style={{ gridColumn: '1/-1' }}>
                No hay cuentas activas. Actívalas o agrégalas en <a href="#mantenedor">Mantenedor</a>.
              </p>
            ) : chosenMonths.map(m => (
              <section key={m} className="month-section">
                <div className="month-head">
                  <span>{Format.monthLong(m)}</span>
                  <span>{Format.money(totalFor(m, shownIds))}</span>
                </div>
                <div className="bill-grid">
                  {shownAccounts.map(account => {
                    const expense = expenses.find(e => e.account_id === account.id && e.month === m);
                    const author = expense ? allUsers.find(u => u.id === expense.author_id) : undefined;
                    return (
                      <HistBillCard key={account.id} account={account} expense={expense} author={author}
                        profilesLoading={profilesLoading}
                        onClick={() => setModal({ accountId: account.id, month: m })} />
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </main>
      </div>
      {user && mountModal && (
        <ExpenseModal
          accountId={modal?.accountId ?? null}
          month={modal?.month ?? null}
          accounts={accounts}
          expenses={expenses}
          user={user}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
          onClose={closeModal}
          showToast={showToast}
        />
      )}
    </>
  );
}

export default memo(HistoricoView);

function HistBillCard({ account, expense, author, profilesLoading, onClick }: {
  account: Account; expense: Expense | undefined; author: User | undefined; profilesLoading: boolean; onClick: () => void;
}) {
  if (!expense) {
    return (
      <button className="bill" type="button" data-state="missing"
        aria-label={`Subir la cuenta de ${account.name}`} onClick={onClick}>
        <span className="bill-media">
          <svg className="icon" aria-hidden="true"><use href="#i-camera" /></svg>
        </span>
        <span className="bill-body">
          <span className="bill-name">{account.name}</span>
          <span className="bill-amount">Por subir</span>
          <span className="bill-by">Toca para subirla</span>
        </span>
      </button>
    );
  }
  return (
    <button className="bill" type="button" data-state="done"
      aria-label={`Actualizar ${account.name}: ${Format.money(Number(expense.amount))}`}
      onClick={onClick}>
      <span className="bill-media" data-user={!expense.photo_url ? author?.username : undefined}>
        {expense.photo_url
          ? <Image src={expense.photo_url} alt="" fill sizes="(min-width: 720px) 220px, 45vw" loading="lazy" decoding="async" />
          : <svg className="fill" aria-hidden="true"><use href="#i-heart" /></svg>}
      </span>
      <span className="bill-body">
        <span className="bill-name">
          <svg className="icon" aria-hidden="true"><use href="#i-check" /></svg>
          {account.name}
        </span>
        <span className="bill-amount">{Format.money(Number(expense.amount))}</span>
        <span className="bill-by">
          <ByLine prefix="Subida por" author={author} loading={profilesLoading} date={expense.date} />
        </span>
      </span>
    </button>
  );
}
