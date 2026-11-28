'use client';

import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { keys, setShoppingCache } from './queries';
import type { ShoppingItem } from './types';

const sameItem = (a: ShoppingItem, b: ShoppingItem) => a.text === b.text && a.bought_by_id === b.bought_by_id;

function toItem(row: Record<string, unknown>): ShoppingItem {
  return { id: row.id as number, text: row.text as string, bought_by_id: (row.bought_by_id as string | null) ?? null };
}

/**
 * Aplica un evento de Realtime a la cache. Es idempotente: si el cambio ya esta aplicado (por el propio
 * usuario de forma optimista) se devuelve la misma referencia y React Query no notifica (sin parpadeo).
 */
function applyShoppingEvent(qc: QueryClient, type: 'INSERT' | 'UPDATE' | 'DELETE', newRow: Record<string, unknown>, oldRow: Record<string, unknown>) {
  if (type === 'DELETE') {
    const id = oldRow.id as number | undefined;
    if (id == null) { void qc.invalidateQueries({ queryKey: keys.shopping }); return; }
    setShoppingCache(qc, old => (old.some(i => i.id === id) ? old.filter(i => i.id !== id) : old));
    return;
  }
  const item = toItem(newRow);
  setShoppingCache(qc, old => {
    const existing = old.find(i => i.id === item.id);
    if (!existing) return [...old, item];
    return sameItem(existing, item) ? old : old.map(i => (i.id === item.id ? item : i));
  });
}

/**
 * Mantiene la lista de Superduper sincronizada en tiempo real. Montar mientras haya sesion.
 * Al (re)conectar o volver a la pestana se revalida por seguridad (eventos perdidos).
 */
export function useShoppingRealtime(enabled: boolean) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const revalidate = () => { void qc.invalidateQueries({ queryKey: keys.shopping }); };
    let hasSubscribed = false;

    const channel: RealtimeChannel = supabase
      .channel('shopping-items')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items' }, payload => {
        applyShoppingEvent(qc, payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
          payload.new as Record<string, unknown>, payload.old as Record<string, unknown>);
      })
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          if (hasSubscribed) revalidate(); // reconexion
          hasSubscribed = true;
        }
      });

    const onVisible = () => { if (document.visibilityState === 'visible') revalidate(); };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [enabled, qc]);
}
