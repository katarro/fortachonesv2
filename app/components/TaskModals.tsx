'use client';

import Image from 'next/image';
import { useState, useEffect, useRef } from 'react';
import type { Task, TaskComment, User } from '../lib/types';
import { Format } from '../lib/format';
import { addTask, updateTask, deleteTask } from '../lib/services';
import { photoErrorMessage } from '../lib/photos';
import PhotoField, { type PhotoFieldRef } from './PhotoField';
import ByLine from './ByLine';
import TaskComments from './TaskComments';

/* ---- TaskModal ---- */
export function TaskModal({ taskId, tasks, user, allUsers, onSaved, onClose, showToast }: {
  taskId: number | 'new' | null;
  tasks: Task[];
  user: User;
  allUsers: User[];
  onSaved: (task: Task, isNew: boolean) => void;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const photoRef = useRef<PhotoFieldRef>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const isOpen = taskId !== null;
  const isNew = taskId === 'new';
  const task = typeof taskId === 'number' ? tasks.find(t => t.id === taskId) : undefined;
  const author = task ? (allUsers.find(u => u.id === task.author_id) ?? user) : user;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      dialog.showModal();
      if (titleRef.current) titleRef.current.value = task?.title ?? '';
      if (descRef.current) descRef.current.value = task?.description ?? '';
      if (doneRef.current) doneRef.current.checked = task?.done ?? false;
      photoRef.current?.set(task?.photo_url ?? null);
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, taskId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const title = titleRef.current?.value.trim() ?? '';
      const description = descRef.current?.value.trim() ?? '';
      const photoField = photoRef.current;
      if (isNew) {
        const partner = allUsers.find(u => u.id !== user.id);
        const saved = await addTask({ title, description, photoUrl: (await photoField?.resolve()) ?? null, authorId: user.id, date: Format.isoDate(new Date()) });
        if (!saved) return;
        dialogRef.current?.close();
        showToast(`Agregado. Le avisamos a ${partner?.display_name ?? 'tu pareja'}.`);
        onSaved(saved, true);
      } else if (task) {
        const changes: Parameters<typeof updateTask>[1] = { title, description, done: doneRef.current?.checked ?? false };
        // Solo se reescribe la foto si el usuario la cambio o quito
        if (photoField?.dirty) changes.photo_url = await photoField.resolve();
        const saved = await updateTask(task.id, changes);
        if (!saved) return;
        dialogRef.current?.close();
        showToast('Cambios guardados');
        onSaved(saved, false);
      }
    } catch (err) {
      showToast(photoErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="task-modal-title"
      onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) dialogRef.current?.close(); }}>
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="modal-head">
          <h2 id="task-modal-title">{task?.title ?? 'Algo para la casa'}</h2>
        </div>
        <div className="field">
          <label htmlFor="task-title">¿Qué queremos comprar?</label>
          <input ref={titleRef} id="task-title" type="text" maxLength={80} required
            placeholder="Lámpara para el living" />
        </div>
        <div className="field">
          <span className="label">Foto <span className="hint">(opcional)</span></span>
          <PhotoField ref={photoRef} inputId="task-photo-input" />
        </div>
        <div className="field">
          <label htmlFor="task-desc">Descripción</label>
          <textarea ref={descRef} id="task-desc" maxLength={400} required
            placeholder="¿Dónde lo vimos, de qué color, cuánto cuesta?" />
        </div>
        {!isNew && (
          <label className="check-row">
            <input ref={doneRef} id="task-done" type="checkbox" /> Ya lo compramos
          </label>
        )}
        <div className="as-user">
          <svg className="avatar" data-user={author.username} viewBox="0 0 120 120" aria-hidden="true">
            <use href={`#${author.face}`} />
          </svg>
          <span>{task ? `Agregado por ${author.display_name}` : `Se guardará a nombre de ${author.display_name}`}</span>
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" type="button" disabled={saving} onClick={() => dialogRef.current?.close()}>Cancelar</button>
          <button className="btn" type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </dialog>
  );
}

/* ---- TaskDetailModal ---- */
export function TaskDetailModal({ taskId, tasks, user, allUsers, profilesLoading, focusComments, onEdit, onDeleted, onCommentCreated, onClose, showToast }: {
  taskId: number | null;
  tasks: Task[];
  user: User | null;
  allUsers: User[];
  profilesLoading: boolean;
  /** Abierto desde un aviso de comentario: enfoca la caja de texto del hilo. */
  focusComments: boolean;
  onEdit: (id: number) => void;
  onDeleted: (id: number) => void;
  onCommentCreated: (task: Task, comment: TaskComment) => void;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  const task = taskId !== null ? tasks.find(t => t.id === taskId) : undefined;
  const author = task ? allUsers.find(u => u.id === task.author_id) : undefined;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (taskId !== null) {
      dialog.showModal();
      dialog.scrollTop = 0;
    } else if (dialog.open) {
      dialog.close();
    }
  }, [taskId]);

  function handleClose() {
    setConfirming(false);
    onClose();
  }

  async function handleDelete() {
    if (!task) return;
    const ok = await deleteTask(task.id);
    if (!ok) return;
    dialogRef.current?.close();
    showToast(`${task.title} borrado de la lista`);
    onDeleted(task.id);
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="detail-title"
      onClose={handleClose}
      onClick={e => { if (e.target === e.currentTarget) dialogRef.current?.close(); }}>
      <div className="detail">
        <div className="detail-head">
          <h2 id="detail-title">{task?.title}</h2>
          <button className="icon-btn" type="button" aria-label="Cerrar"
            onClick={() => dialogRef.current?.close()}>
            <svg className="icon"><use href="#i-close" /></svg>
          </button>
        </div>
        {task && (
          <>
            <div className="detail-media" data-user={!task.photo_url ? author?.username : undefined}>
              {task.photo_url
                ? <Image src={task.photo_url} alt={task.title} width={0} height={0} sizes="(min-width: 760px) 720px, 94vw" style={{ width: '100%', height: 'auto' }} decoding="async" />
                : <svg aria-hidden="true"><use href="#i-heart" /></svg>}
            </div>
            <p className="detail-desc">{task.description}</p>
            <div className="detail-meta">
              <span className="detail-by">
                <ByLine prefix="Agregado por" author={author} loading={profilesLoading} date={task.date} />
              </span>
              <span className="detail-status" data-done={task.done}>
                <svg className="icon" aria-hidden="true">
                  <use href={task.done ? '#i-check' : '#i-clock'} />
                </svg>
                {task.done ? 'Ya comprado' : 'Por comprar'}
              </span>
            </div>
            {!confirming ? (
              <div className="detail-actions">
                <button className="btn btn-danger" type="button" onClick={() => setConfirming(true)}>Borrar</button>
                <button className="btn" type="button" onClick={() => { dialogRef.current?.close(); onEdit(task.id); }}>Editar</button>
              </div>
            ) : (
              <div className="detail-actions">
                <p className="confirm-text" style={{ flex: '1 1 100%' }}>¿Borrar esto de la lista? No se puede deshacer.</p>
                <button className="btn btn-ghost" type="button" onClick={() => setConfirming(false)}>No, conservar</button>
                <button className="btn" type="button" onClick={handleDelete}>Sí, borrar</button>
              </div>
            )}
            {user && (
              <TaskComments key={task.id} taskId={task.id} user={user} allUsers={allUsers} autoFocus={focusComments}
                onCreated={comment => onCommentCreated(task, comment)} showToast={showToast} />
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
