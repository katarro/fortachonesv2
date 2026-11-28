'use client';

import Image from 'next/image';
import { memo, useState, useMemo, useCallback, useEffect } from 'react';
import dynamic from 'next/dynamic';
import type { Task, TaskComment, User } from '../../lib/types';
import { useQueryClient } from '@tanstack/react-query';
import { notifyPartner, deleteNotificationsForTask, markCommentNotificationsRead } from '../../lib/services';
import { useTasks, setTasksCache } from '../../lib/queries';
import { useEver } from '../../lib/hooks';
import ByLine from '../ByLine';
import { BillGridSkeleton } from '../Skeletons';

// Los modales no se ven al inicio: su codigo se carga la primera vez que se abren.
const TaskModal = dynamic(() => import('../TaskModals').then(m => m.TaskModal));
const TaskDetailModal = dynamic(() => import('../TaskModals').then(m => m.TaskDetailModal));

interface Props {
  user: User | null;
  allUsers: User[];
  isActive: boolean;
  initialOpenTaskId: number | null;
  /** 'comments' = abierto desde un aviso de comentario: el detalle enfoca la caja de texto. */
  initialFocus: 'comments' | null;
  onTaskOpened: () => void;
  onNotifChange: () => void;
  showToast: (msg: string) => void;
}

function NiditoView({ user, allUsers, isActive, initialOpenTaskId, initialFocus, onTaskOpened, onNotifChange, showToast }: Props) {
  const qc = useQueryClient();
  const tasksQuery = useTasks(isActive);
  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const loading = tasksQuery.isPending;
  const [taskModalId, setTaskModalId] = useState<number | 'new' | null>(null);
  const [pickedDetailId, setPickedDetailId] = useState<number | null>(null);
  // Abrir desde una notificacion: el detalle se deriva de la prop (sin efecto ni setState en cascada).
  const detailId = pickedDetailId ?? (isActive ? initialOpenTaskId : null);
  const focusComments = pickedDetailId === null && initialFocus === 'comments';
  const profilesLoading = !user;
  const userId = user?.id;
  const mountTaskModal = useEver(taskModalId !== null);
  const mountDetailModal = useEver(detailId !== null);

  const partner = user ? allUsers.find(u => u.id !== user.id) : undefined;

  const sorted = useMemo(() => [...tasks].sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id), [tasks]);
  const pending = useMemo(() => tasks.filter(t => !t.done).length, [tasks]);
  const done = tasks.length - pending;

  const handleTaskSaved = useCallback(async (task: Task, isNew: boolean) => {
    const previous = isNew ? undefined : tasks.find(t => t.id === task.id);
    setTasksCache(qc, old => (isNew ? [task, ...old] : old.map(t => (t.id === task.id ? { ...task, comment_count: t.comment_count } : t))));
    if (partner && user) {
      // Solo altas y cambios de estado (comprado/reabierto) avisan; editar texto o borrar no (evita spam).
      if (isNew) {
        void notifyPartner({
          partnerId: partner.id, actorId: user.id, type: 'task_created', refId: task.id, taskId: task.id,
          title: 'Nidito de amor', body: `${user.display_name} agregó ${task.title}`,
        });
      } else if (previous && previous.done !== task.done) {
        void notifyPartner({
          partnerId: partner.id, actorId: user.id, type: 'task_done', refId: task.id, taskId: task.id,
          title: 'Nidito de amor',
          body: task.done ? `${user.display_name} compró ${task.title}` : `${user.display_name} volvió a poner por comprar ${task.title}`,
        });
      }
    }
    if (isNew) onNotifChange();
  }, [qc, partner, user, tasks, onNotifChange]);

  const handleTaskDeleted = useCallback(async (taskId: number) => {
    setTasksCache(qc, old => old.filter(t => t.id !== taskId));
    await deleteNotificationsForTask(taskId);
    onNotifChange();
  }, [qc, onNotifChange]);

  const handleCommentCreated = useCallback((task: Task, comment: TaskComment) => {
    if (!partner || !user) return;
    const oneLine = comment.body.replace(/\s+/g, ' ').trim();
    const snippet = oneLine.length > 80 ? `${oneLine.slice(0, 80)}…` : oneLine;
    void notifyPartner({
      partnerId: partner.id, actorId: user.id, type: 'comment_created', refId: comment.id, taskId: task.id,
      title: 'Nidito de amor', body: `${user.display_name} comentó en ${task.title}: ${snippet}`,
    });
  }, [partner, user]);

  // Abrir el hilo marca como leidos sus avisos de comentarios.
  useEffect(() => {
    if (detailId === null || !userId) return;
    void markCommentNotificationsRead(userId, detailId).then(changed => { if (changed > 0) onNotifChange(); });
  }, [detailId, userId, onNotifChange]);

  const closeTaskModal = useCallback(() => setTaskModalId(null), []);
  const closeDetail = useCallback(() => { setPickedDetailId(null); onTaskOpened(); }, [onTaskOpened]);
  const editFromDetail = useCallback((id: number) => { closeDetail(); setTaskModalId(id); }, [closeDetail]);

  if (loading) return <BillGridSkeleton title="Nidito de amor" />;

  return (
    <>
      <section className="band gutter">
        <div className="inner">
          <div className="band-head">
            <div>
              <h1>Nidito de amor</h1>
              <p className="band-note">{pending} por comprar · {done} {done === 1 ? 'comprado' : 'comprados'}</p>
            </div>
          </div>
        </div>
      </section>
      <div className="gutter">
        <main className="inner single">
          <div className="bill-grid" id="task-grid">
            {/* Add new card */}
            <button className="bill" type="button" data-task="new" data-state="missing"
              aria-label="Agregar algo para comprar" onClick={() => setTaskModalId('new')}>
              <span className="bill-media">
                <svg className="icon" aria-hidden="true"><use href="#i-plus" /></svg>
              </span>
              <span className="bill-body">
                <span className="bill-amount">Algo nuevo</span>
                <span className="bill-by">Toca para agregarlo</span>
              </span>
            </button>
            {sorted.map(task => {
              const author = allUsers.find(u => u.id === task.author_id);
              return (
                <button key={task.id} className="bill" type="button"
                  data-state={task.done ? 'finished' : 'open'}
                  aria-label={`Abrir ${task.title}${task.done ? ', ya comprado' : ''}${task.comment_count ? `, ${task.comment_count} ${task.comment_count === 1 ? 'comentario' : 'comentarios'}` : ''}`}
                  onClick={() => setPickedDetailId(task.id)}>
                  <span className="bill-media" data-user={!task.photo_url ? author?.username : undefined}>
                    {task.photo_url
                      ? <Image src={task.photo_url} alt="" fill sizes="(min-width: 720px) 220px, 45vw" loading="lazy" decoding="async" />
                      : <svg className="fill" aria-hidden="true"><use href="#i-heart" /></svg>}
                  </span>
                  <span className="bill-body">
                    <span className="bill-name">
                      {task.done && <svg className="icon" aria-hidden="true"><use href="#i-check" /></svg>}
                      <span>{task.title}</span>
                    </span>
                    <span className="bill-desc">{task.description}</span>
                    <span className="bill-by">
                      <ByLine prefix="Agregado por" author={author} loading={profilesLoading} date={task.date} />
                      {!!task.comment_count && (
                        <span className="bill-comments">
                          <svg className="icon" aria-hidden="true"><use href="#i-comment" /></svg>
                          {task.comment_count}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </main>
      </div>

      {user && mountTaskModal && (
        <TaskModal
          taskId={taskModalId}
          tasks={tasks}
          user={user}
          allUsers={allUsers}
          onSaved={handleTaskSaved}
          onClose={closeTaskModal}
          showToast={showToast}
        />
      )}
      {mountDetailModal && (
        <TaskDetailModal
          taskId={detailId}
          tasks={tasks}
          user={user}
          allUsers={allUsers}
          profilesLoading={profilesLoading}
          focusComments={focusComments}
          onEdit={editFromDetail}
          onDeleted={handleTaskDeleted}
          onCommentCreated={handleCommentCreated}
          onClose={closeDetail}
          showToast={showToast}
        />
      )}
    </>
  );
}

export default memo(NiditoView);
