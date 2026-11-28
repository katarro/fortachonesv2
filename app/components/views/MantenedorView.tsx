'use client';

import { memo, useState, useRef, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { addAccount, updateAccount, deleteAccount } from '../../lib/services';
import { keys, useAccounts, useExpenseCounts, setAccountsCache } from '../../lib/queries';
import { AccountListSkeleton } from '../Skeletons';

interface Props {
  isActive: boolean;
  showToast: (msg: string) => void;
}

function MantenedorView({ isActive, showToast }: Props) {
  const qc = useQueryClient();
  const accountsQuery = useAccounts(isActive);
  const countsQuery = useExpenseCounts(isActive);
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const expCounts = countsQuery.data;
  const loading = accountsQuery.isPending || countsQuery.isPending;
  const [addError, setAddError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  async function handleAdd(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = nameInputRef.current?.value ?? '';
    if (!name.trim()) return;
    const result = await addAccount(name);
    if ('error' in result) { setAddError(result.error); return; }
    setAddError(null);
    if (nameInputRef.current) nameInputRef.current.value = '';
    showToast(`${result.account.name} agregada a las cuentas`);
    setAccountsCache(qc, old => [...old, result.account]);
  }

  async function handleToggle(id: number, active: boolean) {
    // Optimista: el switch cambia al instante; si falla se revalida.
    setAccountsCache(qc, old => old.map(a => (a.id === id ? { ...a, active } : a)));
    const updated = await updateAccount(id, { active });
    if (updated) {
      showToast(`${updated.name} ${updated.active ? 'activada' : 'desactivada'}`);
      setAccountsCache(qc, old => old.map(a => (a.id === id ? updated : a)));
    } else {
      qc.invalidateQueries({ queryKey: keys.accounts });
    }
  }

  async function handleRename(id: number, name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const current = accounts.find(a => a.id === id);
    if (current?.name === trimmed) return;
    const updated = await updateAccount(id, { name: trimmed });
    if (!updated) {
      showToast(`Ya existe una cuenta llamada "${trimmed}".`);
      qc.invalidateQueries({ queryKey: keys.accounts });
    } else {
      showToast(`Nombre cambiado a ${updated.name}`);
      setAccountsCache(qc, old => old.map(a => (a.id === id ? updated : a)));
    }
  }

  async function handleDelete(id: number) {
    const acc = accounts.find(a => a.id === id);
    const ok = await deleteAccount(id);
    if (!ok) { qc.invalidateQueries({ queryKey: keys.accounts }); return; }
    showToast(`${acc?.name ?? ''} eliminada`);
    setAccountsCache(qc, old => old.filter(a => a.id !== id));
  }

  const activeCount = useMemo(() => accounts.filter(a => a.active).length, [accounts]);

  if (loading) return <AccountListSkeleton title="Mantenedor de cuentas" />;

  return (
    <>
      <section className="band gutter">
        <div className="inner">
          <div className="band-head">
            <div>
              <h1>Mantenedor de cuentas</h1>
              <p className="band-note">{activeCount} de {accounts.length} activas</p>
            </div>
          </div>
        </div>
      </section>
      <div className="gutter">
        <main className="inner single">
          <section className="panel narrow" aria-labelledby="accounts-add-title">
            <h2 id="accounts-add-title">Agregar una cuenta</h2>
            <form className="account-add" onSubmit={handleAdd}>
              <div className="field">
                <label htmlFor="account-name">Nombre</label>
                <input ref={nameInputRef} id="account-name" type="text" maxLength={40}
                  required placeholder="Estacionamiento" />
              </div>
              <button className="btn" type="submit">Agregar</button>
            </form>
            {addError && <p className="form-error" role="alert">{addError}</p>}
          </section>

          <section className="panel narrow" aria-labelledby="accounts-title">
            <div className="panel-head">
              <h2 id="accounts-title">Cuentas del hogar</h2>
              <span className="hint">Solo las activas aparecen en Cuentas e Histórico.</span>
            </div>
            <div className="account-list">
              {accounts.map(account => {
                const count = expCounts?.[account.id] ?? 0;
                const usage = count === 1 ? '1 registro' : `${count} registros`;
                return (
                  <div key={account.id} className="account-row">
                    <label className="switch">
                      <input type="checkbox" id={`acct-on-${account.id}`} checked={account.active}
                        aria-label={`Activar ${account.name}`}
                        onChange={e => handleToggle(account.id, e.target.checked)} />
                      <span />
                    </label>
                    <input type="text" id={`acct-name-${account.id}`} defaultValue={account.name}
                      maxLength={40} aria-label={`Nombre de la cuenta ${account.name}`}
                      onBlur={e => handleRename(account.id, e.currentTarget.value)}
                      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                    <div className="account-meta">
                      <span>{usage}</span>
                      {count === 0 && (
                        <button className="account-delete" type="button"
                          onClick={() => handleDelete(account.id)}>
                          Eliminar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </main>
      </div>
    </>
  );
}

export default memo(MantenedorView);
