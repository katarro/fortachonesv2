'use client';

import { memo, useState, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import type { User } from '../../lib/types';
import { useQueryClient } from '@tanstack/react-query';
import { addShoppingItem, toggleShoppingItem, notifyPartner } from '../../lib/services';
import { keys, useShoppingItems, setShoppingCache } from '../../lib/queries';
import { ShopListSkeleton } from '../Skeletons';
import type { EditChange } from '../ShopModals';

// Los modales no se ven al inicio: su codigo se carga la primera vez que se abren.
const ShopEditModal = dynamic(() => import('../ShopModals').then(m => m.ShopEditModal));
const ShopClearModal = dynamic(() => import('../ShopModals').then(m => m.ShopClearModal));

interface Props { user: User | null; allUsers: User[]; isActive: boolean; showToast: (msg: string) => void; }

type Filter = 'all' | 'pending' | 'bought';

function SuperduperView({ user, allUsers, isActive, showToast }: Props) {
  const qc = useQueryClient();
  const itemsQuery = useShoppingItems(isActive);
  const items = useMemo(() => itemsQuery.data ?? [], [itemsQuery.data]);
  const loading = itemsQuery.isPending;
  const [filter, setFilter] = useState<Filter>('all');
  const [editId, setEditId] = useState<number | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const addInputRef = useRef<HTMLInputElement>(null);
  // tap detector
  const tapPendingRef = useRef<number | null>(null);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const text = addInputRef.current?.value.trim() ?? '';
    if (!text) return;
    if (addInputRef.current) addInputRef.current.value = '';
    addInputRef.current?.focus();
    const added = await addShoppingItem(text);
    const partner = user ? allUsers.find(u => u.id !== user.id) : undefined;
    if (added && user && partner) {
      void notifyPartner({
        partnerId: partner.id, actorId: user.id, type: 'shopping_added', refId: added.id,
        title: 'Super duper', body: `${user.display_name} agregó ${added.text}`,
      });
    }
    if (added) setShoppingCache(qc, old => (old.some(i => i.id === added.id) ? old : [...old, added])); // Realtime puede haberlo insertado antes
    else qc.invalidateQueries({ queryKey: keys.shopping });
  }

  function tap(id: number) {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    if (tapPendingRef.current === id) {
      tapPendingRef.current = null;
      setEditId(id);
      return;
    }
    if (tapPendingRef.current !== null) handleToggle(tapPendingRef.current);
    tapPendingRef.current = id;
    tapTimerRef.current = setTimeout(() => { tapPendingRef.current = null; handleToggle(id); }, 260);
  }

  async function handleToggle(id: number) {
    const item = items.find(i => i.id === id);
    if (!item) return;
    // Optimista: se marca al instante; si el servidor falla se revierte.
    if (!user) return;
    const nextBuyer = item.bought_by_id ? null : user.id;
    setShoppingCache(qc, old => old.map(i => (i.id === id ? { ...i, bought_by_id: nextBuyer } : i)));
    const saved = await toggleShoppingItem(id, nextBuyer);
    if (saved) setShoppingCache(qc, old => old.map(i => (i.id === id ? saved : i)));
    else setShoppingCache(qc, old => old.map(i => (i.id === id ? { ...i, bought_by_id: item.bought_by_id } : i)));
  }

  function applyEdit(change: EditChange) {
    if (change.type === 'update') setShoppingCache(qc, old => old.map(i => (i.id === change.item.id ? change.item : i)));
    else setShoppingCache(qc, old => old.filter(i => i.id !== change.id));
  }

  function applyClear(scope: 'bought' | 'pending' | 'all') {
    setShoppingCache(qc, old => scope === 'all' ? [] : old.filter(i => scope === 'bought' ? !i.bought_by_id : !!i.bought_by_id));
  }

  const visible = useMemo(() => items.filter(i =>
    filter === 'all' ? true : filter === 'bought' ? !!i.bought_by_id : !i.bought_by_id
  ), [items, filter]);
  const bought = useMemo(() => items.filter(i => !!i.bought_by_id).length, [items]);
  const pending = items.length - bought;
  const EMPTY: Record<Filter, string> = {
    all: 'La lista está vacía. Escribe arriba la primera compra.',
    pending: 'No queda nada por comprar.',
    bought: 'Todavía no han comprado nada.',
  };

  if (loading) return <ShopListSkeleton title="Super duper" />;

  return (
    <>
      <section className="band gutter"><div className="inner"><div className="band-head"><div>
        <h1>Super duper</h1>
        <p className="band-note">{pending} por comprar · {bought} {bought === 1 ? 'comprado' : 'comprados'}</p>
      </div></div></div></section>
      <div className="gutter"><main className="inner single">
        <form className="shop-add" onSubmit={handleAdd}>
          <input ref={addInputRef} id="shop-input" type="text" maxLength={80} required
            placeholder="Agregar una compra" aria-label="Agregar una compra" autoComplete="off" />
          <button className="btn" type="submit">Agregar</button>
        </form>
        <div className="shop-tools">
          <div className="chips" id="shop-filter" role="group" aria-label="Filtrar la lista">
            {(['all','pending','bought'] as Filter[]).map(v => (
              <button key={v} className="chip" type="button" aria-pressed={filter === v}
                onClick={() => setFilter(v)}>
                {v === 'all' ? 'Todos' : v === 'pending' ? 'Pendientes' : 'Comprados'}
              </button>
            ))}
          </div>
          <button className="btn btn-ghost" type="button" disabled={items.length === 0}
            onClick={() => setClearOpen(true)}>Limpiar</button>
        </div>
        <section className="panel" aria-label="Lista de compras">
          <p className="hint shop-hint">Un toque marca como comprado. Dos toques abren editar o eliminar.</p>
          <ul className="shop-list">
            {visible.length === 0
              ? <li className="empty">{EMPTY[filter]}</li>
              : visible.map(item => {
                  const buyer = item.bought_by_id ? allUsers.find(u => u.id === item.bought_by_id) : undefined;
                  return (
                    <li key={item.id} className="shop-item">
                      <button className="shop-row" type="button" aria-pressed={!!item.bought_by_id}
                        aria-label={`${item.text}, ${item.bought_by_id ? (buyer ? `comprado por ${buyer.display_name}` : 'comprado') : 'pendiente'}`}
                        onClick={() => tap(item.id)}>
                        <span className="shop-mark"><svg className="icon" aria-hidden="true"><use href="#i-check"/></svg></span>
                        <span className="shop-text">{item.text}</span>
                        {buyer
                          ? <span className="shop-who" title={`Comprado por ${buyer.display_name}`}>
                              <svg className="avatar" data-user={buyer.username} viewBox="0 0 120 120" aria-hidden="true"><use href={`#${buyer.face}`}/></svg>
                            </span>
                          : item.bought_by_id && !user
                            ? <span className="shop-who"><span className="avatar sk-block" aria-hidden="true" /></span>
                            : <span />}
                      </button>
                    </li>
                  );
                })}
          </ul>
        </section>
      </main></div>

      {/* Edit modal */}
      {editId !== null && (
        <ShopEditModal key={editId} id={editId} items={items} onSaved={(change) => { setEditId(null); applyEdit(change); }}
          onClose={() => setEditId(null)} showToast={showToast} />
      )}
      {/* Clear modal */}
      {clearOpen && (
        <ShopClearModal items={items} onCleared={(scope) => { setClearOpen(false); applyClear(scope); }}
          onClose={() => setClearOpen(false)} showToast={showToast} />
      )}
    </>
  );
}

export default memo(SuperduperView);
