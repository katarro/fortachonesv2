'use client';

import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { bumpCommentCount, keys, setCommentsCache, setShoppingCache } from './queries';
import { locallyDeletedCommentIds } from './comments';
import type { ShoppingItem, TaskComment } from './types';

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

function toComment(row: Record<string, unknown>): TaskComment {
  return {
    id: row.id as number, task_id: row.task_id as number, author_id: row.author_id as string,
    body: row.body as string, created_at: row.created_at as string,
  };
}

const sortComments = (list: TaskComment[]) =>
  list.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);

/** Aplica un evento de Realtime de task_comments. Idempotente: devuelve la misma referencia si ya esta aplicado. */
function applyCommentEvent(
  qc: QueryClient, userId: string | undefined, type: 'INSERT' | 'UPDATE' | 'DELETE',
  newRow: Record<string, unknown>, oldRow: Record<string, unknown>,
) {
  if (type === 'UPDATE') return; // los comentarios no se editan
  if (type === 'INSERT') {
    const comment = toComment(newRow);
    const own = comment.author_id === userId;
    let alreadyCounted = false;
    setCommentsCache(qc, comment.task_id, old => {
      if (old.some(c => c.id === comment.id)) { alreadyCounted = own; return old; }
      // Propio: reemplaza al optimista pendiente con el mismo texto (evita un duplicado fugaz).
      const pendingIdx = own ? old.findIndex(c => c.pending && c.body === comment.body) : -1;
      if (pendingIdx >= 0) { alreadyCounted = true; return old.map((c, i) => (i === pendingIdx ? comment : c)); }
      return sortComments([...old, comment]);
    });
    // Propio ya aplicado (optimista) ya se conto; un comentario propio de otro dispositivo si debe contarse.
    if (!alreadyCounted) bumpCommentCount(qc, comment.task_id, +1);
    return;
  }
  // DELETE: con RLS el evento puede traer solo la PK, asi que se busca el id en las caches de hilos.
  const id = oldRow.id as number | undefined;
  if (id == null) { void qc.invalidateQueries({ queryKey: keys.tasks }); return; }
  if (locallyDeletedCommentIds.has(id)) return; // borrado propio, ya aplicado
  let taskId = typeof oldRow.task_id === 'number' ? oldRow.task_id : undefined;
  if (taskId === undefined) {
    for (const [key, list] of qc.getQueriesData<TaskComment[]>({ queryKey: ['task-comments'] })) {
      if (list?.some(c => c.id === id)) { taskId = key[1] as number; break; }
    }
  }
  if (taskId === undefined) { void qc.invalidateQueries({ queryKey: keys.tasks }); return; }
  const tid = taskId;
  let removed = false;
  setCommentsCache(qc, tid, old => {
    if (!old.some(c => c.id === id)) return old;
    removed = true;
    return old.filter(c => c.id !== id);
  });
  if (removed || oldRow.task_id !== undefined) bumpCommentCount(qc, tid, -1);
}

/**
 * Sincroniza en tiempo real los hilos de comentarios y el contador de las tarjetas. Montar mientras haya sesion.
 * Al (re)conectar o volver a la pestana se revalida por seguridad (eventos perdidos).
 */
export function useTaskCommentsRealtime(enabled: boolean, userId: string | undefined) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const revalidate = () => {
      void qc.invalidateQueries({ queryKey: ['task-comments'] });
      void qc.invalidateQueries({ queryKey: keys.tasks });
    };
    let hasSubscribed = false;

    const channel: RealtimeChannel = supabase
      .channel('task-comments')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_comments' }, payload => {
        applyCommentEvent(qc, userId, payload.eventType as 'INSERT' | 'UPDATE' | 'DELETE',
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
  }, [enabled, userId, qc]);
}

/**
 * Sincroniza los sueldos de la Calculadora. Son 2 filas: cada evento invalida la query (sin merge fino).
 * Tambien revalida al reconectar y al volver a la pestana.
 */
export function useSalariesRealtime(enabled: boolean) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const revalidate = () => { void qc.invalidateQueries({ queryKey: keys.salaries }); };
    let hasSubscribed = false;

    const channel: RealtimeChannel = supabase
      .channel('salaries')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'salaries' }, revalidate)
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
