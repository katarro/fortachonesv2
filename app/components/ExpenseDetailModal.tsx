'use client';

import Image from 'next/image';
import { useState, useEffect, useRef } from 'react';
import type { Account, Expense, User } from '../lib/types';
import { Format } from '../lib/format';
import { deleteExpense } from '../lib/services';
import ByLine from './ByLine';

interface Props {
  accountId: number | null;
  accounts: Account[];
  expenses: Expense[];
  allUsers: User[];
  profilesLoading: boolean;
  month: string;
  onEdit: (accountId: number) => void;
  onDeleted: (id: number) => void;
  onClose: () => void;
  showToast: (msg: string) => void;
}

export default function ExpenseDetailModal({ accountId, accounts, expenses, allUsers, profilesLoading, month, onEdit, onDeleted, onClose, showToast }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  const account = accountId !== null ? accounts.find(a => a.id === accountId) : undefined;
  const expense = accountId !== null ? expenses.find(e => e.account_id === accountId) : undefined;
  const author = expense ? allUsers.find(u => u.id === expense.author_id) : undefined;
  const photoUrl = expense?.photo_url ?? null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (accountId !== null) {
      dialog.showModal();
      dialog.scrollTop = 0;
    } else if (dialog.open) {
      dialog.close();
    }
  }, [accountId]);

  function handleClose() {
    setConfirming(false);
    onClose();
  }

  async function handleDelete() {
    if (!expense || !account) return;
    const ok = await deleteExpense(expense.id);
    if (!ok) return;
    dialogRef.current?.close();
    showToast(`${account.name} quitada`);
    onDeleted(expense.id);
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="expense-detail-title"
      onClose={handleClose}
      onClick={e => { if (e.target === e.currentTarget) dialogRef.current?.close(); }}>
      <div className="detail">
        <div className="detail-head">
          <h2 id="expense-detail-title">{account?.name}</h2>
          <button className="icon-btn" type="button" aria-label="Cerrar"
            onClick={() => dialogRef.current?.close()}>
            <svg className="icon"><use href="#i-close" /></svg>
          </button>
        </div>
        {expense && (
          <>
            <div className="detail-media" data-user={!photoUrl ? author?.username : undefined}>
              {photoUrl
                ? <Image src={photoUrl} alt={account?.name ?? ""} width={0} height={0} sizes="(min-width: 760px) 720px, 94vw" style={{ width: '100%', height: 'auto' }} decoding="async" />
                : <svg aria-hidden="true"><use href="#i-heart" /></svg>}
            </div>
            <p className="detail-desc">{Format.money(Number(expense.amount))}</p>
            <div className="detail-meta">
              <span className="detail-by">
                <ByLine prefix="Subida por" author={author} loading={profilesLoading} date={expense.date} />
              </span>
              <span className="detail-status" data-done={true}>
                <svg className="icon" aria-hidden="true"><use href="#i-check" /></svg>
                {Format.capital(Format.monthLong(month))}
              </span>
            </div>
            {!confirming ? (
              <div className="detail-actions">
                <button className="btn btn-danger" type="button" onClick={() => setConfirming(true)}>Borrar</button>
                <button className="btn" type="button" onClick={() => { dialogRef.current?.close(); onEdit(expense.account_id); }}>Editar</button>
              </div>
            ) : (
              <div className="detail-actions">
                <p className="confirm-text" style={{ flex: '1 1 100%' }}>¿Quitar esta cuenta? No se puede deshacer.</p>
                <button className="btn btn-ghost" type="button" onClick={() => setConfirming(false)}>No, conservar</button>
                <button className="btn" type="button" onClick={handleDelete}>Sí, quitar</button>
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
