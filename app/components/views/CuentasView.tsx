'use client';

import Image from 'next/image';
import { memo, useState, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import type { Account, Expense, User } from '../../lib/types';
import { Format } from '../../lib/format';
import { useQueryClient } from '@tanstack/react-query';
import { useAccounts, useExpenses, upsertExpenseInCache, removeExpenseFromCache } from '../../lib/queries';
import { useEver } from '../../lib/hooks';
import { notifyPartner } from '../../lib/services';
import ByLine from '../ByLine';
import { BillGridSkeleton } from '../Skeletons';

// Los modales no se ven al inicio: su codigo se carga la primera vez que se abren.
const ExpenseModal = dynamic(() => import('../ExpenseModal'));
const ExpenseDetailModal = dynamic(() => import('../ExpenseDetailModal'));

interface Props {
  user: User | null;
  allUsers: User[];
  isActive: boolean;
  showToast: (msg: string) => void;
}

interface ModalTarget { accountId: number; month: string }

function CuentasView({ user, allUsers, isActive, showToast }: Props) {
  const qc = useQueryClient();
  const [modal, setModal] = useState<ModalTarget | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const month = useMemo(() => Format.monthKey(new Date()), []);
  const monthList = useMemo(() => [month], [month]);
  const accountsQuery = useAccounts(isActive);
  const expensesQuery = useExpenses(monthList, isActive);
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const expenses = useMemo(() => expensesQuery.data ?? [], [expensesQuery.data]);
  const loading = accountsQuery.isPending || expensesQuery.isPending;
  const profilesLoading = !user;
  const mountEditModal = useEver(modal !== null);
  const mountDetailModal = useEver(detailId !== null);

  const active = useMemo(() => accounts.filter(a => a.active), [accounts]);
  const total = useMemo(
    () => expenses
      .filter(e => active.some(a => a.id === e.account_id))
      .reduce((s, e) => s + Number(e.amount), 0),
    [expenses, active],
  );
  const uploaded = useMemo(
    () => active.filter(a => expenses.some(e => e.account_id === a.id)).length,
    [active, expenses],
  );

  const handleSaved = useCallback((saved: Expense | null) => {
    const acc = accounts.find(a => a.id === modal?.accountId);
    const amount = saved ? `: ${Format.money(Number(saved.amount))}` : '';
    showToast(`${acc?.name ?? ''}${amount} guardado`);
    setModal(null);
    // Solo el alta de un gasto avisa; actualizar uno existente no.
    const partner = user ? allUsers.find(u => u.id !== user.id) : undefined;
    if (saved && user && partner && !expenses.some(e => e.id === saved.id)) {
      void notifyPartner({
        partnerId: partner.id, actorId: user.id, type: 'expense_created', refId: saved.id,
        title: 'Cuentas',
        body: `${user.display_name} registró ${acc?.name ?? 'una cuenta'}: ${Format.money(Number(saved.amount))}`,
      });
    }
    if (saved) upsertExpenseInCache(qc, saved);
    else qc.invalidateQueries({ queryKey: ['expenses'] });
  }, [accounts, expenses, modal, user, allUsers, showToast, qc]);

  const handleDeleted = useCallback((id: number) => {
    const acc = accounts.find(a => a.id === modal?.accountId);
    showToast(`${acc?.name ?? 'Cuenta'} quitada`);
    setModal(null);
    removeExpenseFromCache(qc, id);
  }, [accounts, modal, showToast, qc]);

  const closeModal = useCallback(() => setModal(null), []);
  const closeDetail = useCallback(() => setDetailId(null), []);
  const editFromDetail = useCallback((id: number) => { setDetailId(null); setModal({ accountId: id, month }); }, [month]);
  const deletedFromDetail = useCallback((id: number) => removeExpenseFromCache(qc, id), [qc]);

  if (loading) return <BillGridSkeleton title={`Cuentas de ${Format.monthName(month)}`} />;

  return (
    <>
      <section className="band gutter">
        <div className="inner">
          <div className="band-head">
            <div>
              <h1>Cuentas de {Format.monthName(month)}</h1>
              <p className="band-note">
                {uploaded} de {active.length} subidas
                {' · '}Total {Format.money(total)}
              </p>
            </div>
          </div>
        </div>
      </section>
      <div className="gutter">
        <main className="inner single">
          <div className="bill-grid">
            {active.length === 0 ? (
              <p className="empty" style={{ gridColumn: '1/-1' }}>
                No hay cuentas activas. Actívalas o agrégalas en <a href="#mantenedor">Mantenedor</a>.
              </p>
            ) : active.map(account => {
              const expense = expenses.find(e => e.account_id === account.id);
              const author = expense ? allUsers.find(u => u.id === expense.author_id) : undefined;
              return (
                <BillCard key={account.id} account={account} expense={expense} author={author}
                  profilesLoading={profilesLoading}
                  onClick={expense
                    ? () => setDetailId(account.id)
                    : () => setModal({ accountId: account.id, month })} />
              );
            })}
          </div>
        </main>
      </div>
      {user && mountEditModal && (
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
      {mountDetailModal && (
        <ExpenseDetailModal
          accountId={detailId}
          accounts={accounts}
          expenses={expenses}
          allUsers={allUsers}
          profilesLoading={profilesLoading}
          month={month}
          onEdit={editFromDetail}
          onDeleted={deletedFromDetail}
          onClose={closeDetail}
          showToast={showToast}
        />
      )}
    </>
  );
}

export default memo(CuentasView);

function BillCard({ account, expense, author, profilesLoading, onClick }: {
  account: Account;
  expense: Expense | undefined;
  author: User | undefined;
  profilesLoading: boolean;
  onClick: () => void;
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
      aria-label={`Ver la cuenta de ${account.name}: ${Format.money(Number(expense.amount))}`}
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
