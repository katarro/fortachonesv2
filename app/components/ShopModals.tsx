'use client';

import { useState, useEffect, useRef } from 'react';
import type { ShoppingItem } from '../lib/types';
import { updateShoppingItem, deleteShoppingItem, clearShoppingItems } from '../lib/services';

const SCOPES = [
  { value: 'bought' as const, label: 'Comprados', question: (n: number) => `lo comprado (${n})` },
  { value: 'pending' as const, label: 'Pendientes', question: (n: number) => `lo pendiente (${n})` },
  { value: 'all' as const, label: 'Todos', question: (n: number) => `todos los registros (${n})` },
];

export type EditChange = { type: 'update'; item: ShoppingItem } | { type: 'delete'; id: number };

export function ShopEditModal({ id, items, onSaved, onClose, showToast }: {
  id: number; items: ShoppingItem[]; onSaved: (change: EditChange) => void; onClose: () => void; showToast: (m: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const item = items.find(i => i.id === id);

  useEffect(() => {
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
    if (inputRef.current && item) inputRef.current.value = item.text;
  }, [id]); // eslint-disable-line

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const text = inputRef.current?.value.trim() ?? '';
    if (!text) return;
    const saved = await updateShoppingItem(id, text);
    if (!saved) return;
    dialogRef.current?.close();
    showToast('Compra actualizada');
    onSaved({ type: 'update', item: saved });
  }

  async function handleDelete() {
    const ok = await deleteShoppingItem(id);
    if (!ok) return;
    dialogRef.current?.close();
    showToast(`${item?.text ?? ''} eliminado`);
    onSaved({ type: 'delete', id });
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="shop-modal-title" onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) dialogRef.current?.close(); }}>
      <form className="modal-form" onSubmit={handleSave}>
        <h2 id="shop-modal-title" style={{ fontSize: '1.5rem', lineHeight: '1.2' }}>Editar compra</h2>
        <div className="field">
          <label htmlFor="shop-edit-text">Compra</label>
          <input ref={inputRef} id="shop-edit-text" type="text" maxLength={80} required autoComplete="off" />
        </div>
        {!confirming ? (
          <div className="modal-actions">
            <button className="btn btn-danger" type="button" onClick={() => setConfirming(true)}>Eliminar</button>
            <button className="btn btn-ghost" type="button" onClick={() => dialogRef.current?.close()}>Cancelar</button>
            <button className="btn" type="submit">Guardar</button>
          </div>
        ) : (
          <div className="modal-actions">
            <p className="confirm-text" style={{ flex: '1 1 100%' }}>¿Eliminar este registro? No se puede deshacer.</p>
            <button className="btn btn-ghost" type="button" onClick={() => setConfirming(false)}>No, conservar</button>
            <button className="btn" type="button" onClick={handleDelete}>Sí, eliminar</button>
          </div>
        )}
      </form>
    </dialog>
  );
}

export function ShopClearModal({ items, onCleared, onClose, showToast }: {
  items: ShoppingItem[]; onCleared: (scope: 'bought' | 'pending' | 'all') => void; onClose: () => void; showToast: (m: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const count = (s: 'bought'|'pending'|'all') =>
    items.filter(i => s === 'all' ? true : s === 'bought' ? !!i.bought_by_id : !i.bought_by_id).length;
  const [scope, setScope] = useState<'bought' | 'pending' | 'all'>(
    () => SCOPES.find(o => count(o.value) > 0)?.value ?? 'bought',
  );
  const [step, setStep] = useState<'choose' | 'confirm'>('choose');

  useEffect(() => {
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
  }, []);

  async function handleClear() {
    await clearShoppingItems(scope);
    dialogRef.current?.close();
    const n = count(scope);
    showToast(n === 1 ? 'Se limpió 1 registro' : `Se limpiaron ${n} registros`);
    onCleared(scope);
  }

  const option = SCOPES.find(o => o.value === scope)!;

  return (
    <dialog ref={dialogRef} aria-labelledby="clear-title" onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) dialogRef.current?.close(); }}>
      <form className="modal-form" onSubmit={e => { e.preventDefault(); setStep('confirm'); }}>
        <h2 id="clear-title" style={{ fontSize: '1.5rem', lineHeight: '1.2' }}>Limpiar la lista</h2>
        {step === 'choose' ? (
          <>
            <fieldset className="choice-list">
              <legend className="hint" style={{ padding: '0 0 6px' }}>¿Qué quieres limpiar?</legend>
              {SCOPES.map(o => (
                <label key={o.value} className="choice">
                  <input type="radio" name="clear-scope" value={o.value} checked={scope === o.value}
                    disabled={count(o.value) === 0} onChange={() => setScope(o.value)} />
                  <span>{o.label}</span><span>{count(o.value)}</span>
                </label>
              ))}
            </fieldset>
            <div className="modal-actions">
              <button className="btn btn-ghost" type="button" onClick={() => dialogRef.current?.close()}>Cancelar</button>
              <button className="btn" type="submit">Continuar</button>
            </div>
          </>
        ) : (
          <div className="modal-form" style={{ padding: 0 }}>
            <p className="confirm-text">
              ¿Seguro que quieres limpiar {option.question(count(scope))}? No se puede deshacer.
            </p>
            <div className="modal-actions">
              <button className="btn btn-ghost" type="button" onClick={() => setStep('choose')}>No, volver</button>
              <button className="btn" type="button" onClick={handleClear}>Sí, limpiar</button>
            </div>
          </div>
        )}
      </form>
    </dialog>
  );
}
