'use client';

import { useEffect, useRef, useState } from 'react';
import type { TaskComment, User } from '../lib/types';
import { Format } from '../lib/format';
import { COMMENT_MAX_LENGTH } from '../lib/services';
import { useTaskComments } from '../lib/queries';
import { useAddComment, useDeleteComment } from '../lib/comments';

const NEAR_BOTTOM_PX = 120;
const COUNTER_FROM = 400;
const EMPTY: TaskComment[] = [];

/** Hilo plano de comentarios de una tarea + caja de texto. Solo presentacion: la cache y las mutaciones viven en lib/. */
export default function TaskComments({ taskId, user, allUsers, autoFocus, onCreated, showToast }: {
  taskId: number;
  user: User;
  allUsers: User[];
  autoFocus: boolean;
  onCreated: (comment: TaskComment) => void;
  showToast: (msg: string) => void;
}) {
  const query = useTaskComments(taskId);
  const comments = query.data ?? EMPTY;
  const add = useAddComment({ taskId, user, onCreated, showToast });
  const del = useDeleteComment(taskId, showToast);
  const [text, setText] = useState('');
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const endRef = useRef<HTMLLIElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(false);
  const lastLenRef = useRef(0);
  const focusedRef = useRef(false);

  // El scroll lo hace el <dialog>: se recuerda si el usuario esta cerca del final para no robarle el scroll.
  useEffect(() => {
    const scroller = sectionRef.current?.closest('dialog');
    if (!scroller) return;
    const onScroll = () => {
      nearBottomRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_BOTTOM_PX;
    };
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, []);

  // Comentario nuevo: baja al ultimo solo si es propio o ya se estaba cerca del final.
  const last = comments[comments.length - 1];
  useEffect(() => {
    const grew = comments.length > lastLenRef.current;
    const first = lastLenRef.current === 0;
    lastLenRef.current = comments.length;
    if (!grew || first) return;
    if (last?.author_id === user.id || nearBottomRef.current) endRef.current?.scrollIntoView({ block: 'end' });
  }, [comments.length, last?.author_id, user.id]);

  // Abierto desde una notificacion de comentario: tras cargar, muestra la seccion y enfoca la caja de texto.
  const loaded = query.isSuccess;
  useEffect(() => {
    if (!autoFocus || !loaded || focusedRef.current) return;
    focusedRef.current = true;
    // Un frame despues: el <dialog> del padre se abre en su propio efecto y solo entonces acepta foco.
    const raf = requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ block: 'start' });
      textareaRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [autoFocus, loaded]);

  function resize(el: HTMLTextAreaElement) {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`; // el tope (~5 lineas) lo pone max-height en CSS
  }

  function submit() {
    const body = text.trim();
    if (!body || add.isPending) return;
    add.mutate(body);
    setText('');
    const el = textareaRef.current;
    if (el) { el.style.height = ''; el.focus(); } // el teclado sigue abierto para escribir otro
  }

  function handleFocus(e: React.FocusEvent<HTMLTextAreaElement>) {
    // Con el teclado movil la ventana visible cambia de alto: se vuelve a mostrar la caja.
    const el = e.currentTarget;
    const reveal = () => el.scrollIntoView({ block: 'nearest' });
    window.visualViewport?.addEventListener('resize', reveal, { once: true });
    window.setTimeout(reveal, 350);
  }

  const people = new Map(allUsers.map(u => [u.id, u]));
  // Aviso a lectores de pantalla solo de lo nuevo que escribe la pareja (no de lo propio).
  const announce = last && last.author_id !== user.id && !last.pending
    ? `${people.get(last.author_id)?.display_name ?? 'Tu pareja'} comentó: ${last.body}`
    : '';
  const titleId = `comments-title-${taskId}`;
  const showError = query.isError && !query.data;

  return (
    <section ref={sectionRef} className="comments" aria-labelledby={titleId}>
      <h3 id={titleId}>Comentarios{query.data ? ` (${comments.length})` : ''}</h3>
      <p className="visually-hidden" aria-live="polite">{announce}</p>

      {query.isPending ? (
        <ol className="comment-list" aria-busy="true" aria-label="Cargando comentarios">
          {[0, 1].map(i => (
            <li key={i} className="comment" aria-hidden="true">
              <span className="avatar sk-block" />
              <span className="comment-main">
                <span className="sk-line w-40" />
                <span className="sk-line w-80" style={{ marginTop: 8 }} />
              </span>
            </li>
          ))}
        </ol>
      ) : showError ? (
        <div className="comments-error" role="alert">
          <span>No se pudieron cargar los comentarios.</span>
          <button className="btn btn-ghost" type="button" onClick={() => void query.refetch()}>Reintentar</button>
        </div>
      ) : comments.length === 0 ? (
        <p className="empty comments-empty">Aún no hay comentarios. Escribe el primero.</p>
      ) : (
        <ol className="comment-list">
          {comments.map(c => {
            const author = people.get(c.author_id);
            const own = c.author_id === user.id;
            return (
              <li key={c.id} className="comment" data-pending={c.pending ? 'true' : undefined}>
                {author
                  ? (
                    <svg className="avatar" data-user={author.username} viewBox="0 0 120 120" aria-hidden="true">
                      <use href={`#${author.face}`} />
                    </svg>
                  )
                  : <span className="avatar sk-block" aria-hidden="true" />}
                <div className="comment-main">
                  <div className="comment-head">
                    <b>{author?.display_name ?? 'Tu pareja'}</b>
                    <span aria-hidden="true">·</span>
                    {c.pending
                      ? <span>Enviando…</span>
                      : (
                        <time dateTime={c.created_at}
                          title={new Date(c.created_at).toLocaleString('es-CL', { dateStyle: 'full', timeStyle: 'short' })}>
                          {Format.relative(c.created_at)}
                        </time>
                      )}
                  </div>
                  <p className="comment-body">{c.body}</p>
                </div>
                {own && !c.pending && (
                  confirmId === c.id ? (
                    <div className="comment-confirm" role="group" aria-label="Confirmar borrado">
                      <span>¿Borrar?</span>
                      <button className="chip" type="button"
                        onClick={() => { setConfirmId(null); del.mutate(c); }}>Sí</button>
                      <button className="chip" type="button" onClick={() => setConfirmId(null)}>No</button>
                    </div>
                  ) : (
                    <button className="icon-btn comment-del" type="button" aria-label="Borrar comentario"
                      onClick={() => setConfirmId(c.id)}>
                      <svg className="icon" aria-hidden="true"><use href="#i-close" /></svg>
                    </button>
                  )
                )}
              </li>
            );
          })}
          <li ref={endRef} aria-hidden="true" className="comment-end" />
        </ol>
      )}

      <form className="composer" onSubmit={e => { e.preventDefault(); submit(); }}>
        <label className="visually-hidden" htmlFor={`comment-input-${taskId}`}>Escribe un comentario</label>
        <div className="composer-row">
          <textarea ref={textareaRef} id={`comment-input-${taskId}`} rows={1} maxLength={COMMENT_MAX_LENGTH}
            enterKeyHint="enter" placeholder="Escribe un comentario…" value={text}
            onChange={e => { setText(e.target.value); resize(e.currentTarget); }}
            onFocus={handleFocus}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } }} />
          <button className="btn" type="submit" disabled={!text.trim() || add.isPending}>Enviar</button>
        </div>
        {text.length >= COUNTER_FROM && (
          <span className="composer-count" aria-live="off">{text.length}/{COMMENT_MAX_LENGTH}</span>
        )}
      </form>
    </section>
  );
}
