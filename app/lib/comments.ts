'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TaskComment, User } from './types';
import { addTaskComment, deleteTaskComment } from './services';
import { bumpCommentCount, keys, setCommentsCache } from './queries';

let tempSeq = 0;
const nextTempId = () => -(Date.now() * 1000 + (tempSeq++ % 1000));

const byOrder = (a: TaskComment, b: TaskComment) =>
  a.created_at.localeCompare(b.created_at) || a.id - b.id;

/**
 * Ids de comentarios borrados por este cliente: el evento DELETE de Realtime que llega despues ya esta aplicado
 * (optimismo) y no debe provocar una revalidacion de tareas.
 */
export const locallyDeletedCommentIds = new Set<number>();

/** Alta optimista: aparece al instante como `pending`; si falla se quita y se avisa. */
export function useAddComment({ taskId, user, onCreated, showToast }: {
  taskId: number;
  user: User;
  onCreated: (comment: TaskComment) => void;
  showToast: (msg: string) => void;
}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => addTaskComment(taskId, user.id, body),
    onMutate: async (body: string) => {
      await qc.cancelQueries({ queryKey: keys.taskComments(taskId) });
      const tempId = nextTempId();
      const temp: TaskComment = {
        id: tempId, task_id: taskId, author_id: user.id, body: body.trim(),
        created_at: new Date().toISOString(), pending: true,
      };
      setCommentsCache(qc, taskId, old => [...old, temp]);
      bumpCommentCount(qc, taskId, +1);
      return { tempId };
    },
    onError: (_err, _body, ctx) => {
      if (ctx) setCommentsCache(qc, taskId, old => old.filter(c => c.id !== ctx.tempId));
      bumpCommentCount(qc, taskId, -1);
      showToast('No se pudo enviar el comentario');
    },
    onSuccess: (real, _body, ctx) => {
      // Realtime pudo traer `real` antes de la respuesta: se deduplica por id.
      setCommentsCache(qc, taskId, old => {
        const rest = old.filter(c => c.id !== ctx.tempId && c.id !== real.id);
        return [...rest, real].sort(byOrder);
      });
      onCreated(real);
    },
  });
}

/** Borrado optimista del propio comentario; rollback con aviso si falla. */
export function useDeleteComment(taskId: number, showToast: (msg: string) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (comment: TaskComment) => deleteTaskComment(comment.id),
    onMutate: async (comment: TaskComment) => {
      await qc.cancelQueries({ queryKey: keys.taskComments(taskId) });
      locallyDeletedCommentIds.add(comment.id);
      setCommentsCache(qc, taskId, old => old.filter(c => c.id !== comment.id));
      bumpCommentCount(qc, taskId, -1);
    },
    onError: (_err, comment) => {
      locallyDeletedCommentIds.delete(comment.id);
      setCommentsCache(qc, taskId, old => (old.some(c => c.id === comment.id) ? old : [...old, comment].sort(byOrder)));
      bumpCommentCount(qc, taskId, +1);
      showToast('No se pudo borrar el comentario');
    },
    onSuccess: (_data, comment) => {
      // El evento de Realtime llega poco despues; se olvida el id pasado un rato.
      setTimeout(() => locallyDeletedCommentIds.delete(comment.id), 15000);
    },
  });
}
