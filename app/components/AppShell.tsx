'use client';

import { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Notification, User } from '../lib/types';
import { saveReturnHash } from '../lib/game-nav';
import { type Route, ROUTES } from '../lib/types';
import { Format } from '../lib/format';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getNotifications, getUnreadNotificationCount, markNotificationRead, markAllNotificationsRead } from '../lib/services';
import { keys } from '../lib/queries';
import { getIsDark, getServerIsDark, subscribeTheme, toggleTheme } from '../lib/theme';
import { usePush } from '../lib/use-push';

interface Props {
  /** null mientras la sesion/perfiles cargan: el shell se pinta igual con placeholders. */
  user: User | null;
  allUsers: User[];
  route: Route;
  notifKey: number;
  onNavigate: (r: Route) => void;
  onLogout: () => void;
  onOpenTask: (taskId: number, focus?: 'comments' | null) => void;
  showToast: (msg: string) => void;
  children: React.ReactNode;
}

const NOTIF_SECTION: Record<string, string> = {
  task_created: 'Nidito de amor',
  task_done: 'Nidito de amor',
  expense_created: 'Cuentas',
  shopping_added: 'Super duper',
  comment_created: 'Nidito de amor',
  game_invite: 'Juego',
};

export default function AppShell({ user, allUsers, route, notifKey, onNavigate, onLogout, onOpenTask, showToast, children }: Props) {
  const [goodbyeOpen, setGoodbyeOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const isDark = useSyncExternalStore(subscribeTheme, getIsDark, getServerIsDark);
  const push = usePush(user);
  const router = useRouter();
  const viewsRef = useRef<HTMLDivElement>(null);
  const routeRef = useRef(route);
  const notifDialogRef = useRef<HTMLDialogElement>(null);
  const goodbyeDialogRef = useRef<HTMLDialogElement>(null);
  const navDialogRef = useRef<HTMLDialogElement>(null);

  // Theme: el tema se lee del store externo y se aplica al <html>
  useEffect(() => {
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  }, [isDark]);

  // Notifications
  // El contador usa un count liviano; la lista completa solo se pide al abrir el panel.
  const qc = useQueryClient();
  const userId = user?.id ?? '';
  const unreadQuery = useQuery({
    queryKey: keys.unread(userId),
    queryFn: () => getUnreadNotificationCount(userId),
    enabled: !!user,
  });
  const notifsQuery = useQuery({
    queryKey: keys.notifications(userId),
    queryFn: () => getNotifications(userId),
    enabled: !!user && notifOpen,
  });
  const notifications = notifsQuery.data ?? [];
  const unreadCount = unreadQuery.data ?? 0;

  function refreshNotifs() {
    qc.invalidateQueries({ queryKey: keys.unread(userId) });
    qc.invalidateQueries({ queryKey: keys.notifications(userId) });
  }
  const firstNotifKey = useRef(true);
  useEffect(() => {
    if (firstNotifKey.current) { firstNotifKey.current = false; return; }
    refreshNotifs();
  }, [notifKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dialogs
  useEffect(() => {
    const d = notifDialogRef.current;
    if (!d) return;
    if (notifOpen && !d.open) d.showModal();
    else if (!notifOpen && d.open) d.close();
  }, [notifOpen]);

  useEffect(() => {
    const d = goodbyeDialogRef.current;
    if (!d) return;
    if (goodbyeOpen && !d.open) d.showModal();
    else if (!goodbyeOpen && d.open) d.close();
  }, [goodbyeOpen]);

  // Update routeRef for swipe
  useEffect(() => { routeRef.current = route; }, [route]);

  // Swipe navigation
  useEffect(() => {
    const container = viewsRef.current;
    if (!container) return;
    const MOUSE_IGNORE = 'input, textarea, select, .switch';
    const START = 10;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let gesture: { id: number; x: number; y: number; t: number; dx: number; dragging: boolean; peerEl: HTMLElement | null; peerRoute: Route | null } | null = null;
    let animating = false;
    let swallowClick = false;

    const getEl = (r: Route) => container.querySelector<HTMLElement>(`#view-${r}`);

    const prepare = (r: Route) => {
      const el = getEl(r);
      if (!el) return null;
      const top = Math.max(0, window.scrollY - (container.getBoundingClientRect().top + window.scrollY));
      el.classList.add('swipe-peer');
      (el as HTMLElement).style.top = `${top}px`;
      el.hidden = false;
      return el;
    };

    const releasePeer = (el: HTMLElement) => {
      el.classList.remove('swipe-peer', 'swipe-anim');
      el.style.transform = '';
      el.style.top = '';
      el.hidden = true;
    };

    const onDown = (e: PointerEvent) => {
      if (animating || !e.isPrimary || e.button !== 0) return;
      if (e.pointerType === 'mouse' && (e.target as Element).closest(MOUSE_IGNORE)) return;
      gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, dx: 0, dragging: false, peerEl: null, peerRoute: null };
      if (e.pointerType === 'mouse') container.classList.add('mouse-down');
    };

    const onMove = (e: PointerEvent) => {
      if (!gesture || e.pointerId !== gesture.id) return;
      const dx = e.clientX - gesture.x;
      const dy = e.clientY - gesture.y;
      if (!gesture.dragging) {
        if (Math.abs(dy) > START && Math.abs(dy) >= Math.abs(dx)) { gesture = null; container.classList.remove('mouse-down', 'dragging'); return; }
        if (Math.abs(dx) <= START || Math.abs(dx) < Math.abs(dy) * 1.3) return;
        gesture.dragging = true;
        container.setPointerCapture(gesture.id);
        container.classList.add('dragging');
      }
      gesture.dx = dx;
      const idx = ROUTES.indexOf(routeRef.current);
      const peerRoute = dx < 0 ? (ROUTES[idx + 1] ?? null) : (ROUTES[idx - 1] ?? null);
      if (peerRoute !== gesture.peerRoute) {
        if (gesture.peerEl) releasePeer(gesture.peerEl);
        gesture.peerRoute = peerRoute;
        gesture.peerEl = peerRoute ? prepare(peerRoute) : null;
      }
      const active = getEl(routeRef.current);
      const width = container.clientWidth;
      const shift = gesture.peerEl ? dx : dx * 0.25;
      if (active) active.style.transform = `translateX(${shift}px)`;
      if (gesture.peerEl) gesture.peerEl.style.transform = `translateX(${shift + (dx < 0 ? width : -width)}px)`;
    };

    const settle = (go: boolean) => {
      if (!gesture) return;
      const g = gesture;
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 60);
      const active = getEl(routeRef.current);
      const width = container.clientWidth;
      const finish = () => {
        if (go && g.peerRoute) onNavigate(g.peerRoute);
        if (active) { active.classList.remove('swipe-anim'); active.style.transform = ''; }
        if (g.peerEl) {
          g.peerEl.classList.remove('swipe-peer', 'swipe-anim');
          g.peerEl.style.transform = '';
          g.peerEl.style.top = '';
          if (!go) g.peerEl.hidden = true;
        }
        animating = false;
      };
      gesture = null;
      container.classList.remove('mouse-down', 'dragging');
      animating = true;
      if (reduced.matches) { finish(); return; }
      if (active) active.classList.add('swipe-anim');
      if (g.peerEl) g.peerEl.classList.add('swipe-anim');
      const dir = g.dx < 0 ? -1 : 1;
      if (active) active.style.transform = go ? `translateX(${dir * width}px)` : '';
      if (g.peerEl) g.peerEl.style.transform = go ? 'translateX(0)' : `translateX(${-dir * width}px)`;
      setTimeout(finish, 230);
    };

    const onUp = (e: PointerEvent) => {
      if (!gesture || e.pointerId !== gesture.id) return;
      if (!gesture.dragging) { gesture = null; container.classList.remove('mouse-down', 'dragging'); return; }
      const speed = Math.abs(gesture.dx) / Math.max(1, e.timeStamp - gesture.t);
      const go = !!gesture.peerEl && (Math.abs(gesture.dx) > container.clientWidth * 0.22 || (speed > 0.5 && Math.abs(gesture.dx) > 30));
      settle(go);
    };

    const onClickCapture = (e: MouseEvent) => {
      if (swallowClick) { e.preventDefault(); e.stopPropagation(); swallowClick = false; }
    };

    container.addEventListener('pointerdown', onDown);
    container.addEventListener('pointermove', onMove);
    container.addEventListener('pointerup', onUp);
    container.addEventListener('pointercancel', () => { if (gesture?.dragging) settle(false); else { gesture = null; container.classList.remove('mouse-down', 'dragging'); } });
    container.addEventListener('click', onClickCapture, true);
    return () => {
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerup', onUp);
      container.removeEventListener('click', onClickCapture, true);
    };
  }, [onNavigate]);

  async function handleNotifClick(notif: Notification) {
    await markNotificationRead(notif.id);
    setNotifOpen(false);
    if (notif.task_id) onOpenTask(notif.task_id, notif.type === 'comment_created' ? 'comments' : null);
    else if (notif.type === 'expense_created') onNavigate('cuentas');
    else if (notif.type === 'shopping_added') onNavigate('superduper');
    else if (notif.type === 'game_invite') {
      saveReturnHash();
      router.push('/juego-1');
    }
    refreshNotifs();
  }

  async function handleMarkAllRead() {
    if (!user) return;
    await markAllNotificationsRead(user.id);
    refreshNotifs();
  }

  async function handlePushToggle() {
    if (push.state === 'subscribed') {
      showToast((await push.disable()) ? 'Notificaciones desactivadas' : 'No se pudo desactivar las notificaciones');
    } else {
      const res = await push.enable();
      showToast(res.ok ? 'Notificaciones activadas' : `No se pudo activar las notificaciones${res.error ? `: ${res.error}` : ''}`);
    }
  }

  const partner = user ? allUsers.find(u => u.id !== user.id) : undefined;
  const bellLabel = unreadCount === 1 ? 'Notificaciones, 1 sin leer' : `Notificaciones, ${unreadCount} sin leer`;

  return (
    <>
      <header className="topbar gutter">
        <div className="inner">
          <button id="menu-open" className="icon-btn" type="button" aria-label="Abrir menú"
            aria-haspopup="dialog" onClick={() => navDialogRef.current?.showModal()}>
            <svg className="icon"><use href="#i-menu"/></svg>
          </button>
          <div className="brand">
            <svg aria-hidden="true"><use href="#i-heart"/></svg>
            Fortachones
          </div>
          <div className="who">
            <button className="icon-btn bell" type="button" aria-haspopup="dialog"
              aria-label={bellLabel} onClick={() => setNotifOpen(true)}>
              <svg className="icon"><use href="#i-bell"/></svg>
              {unreadCount > 0 && (
                <span className="bell-badge" aria-hidden="true">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            <span>
              {user
                ? (
                  <svg className="avatar" data-user={user.username} viewBox="0 0 120 120" aria-hidden="true">
                    <use href={`#${user.face}`}/>
                  </svg>
                )
                : <span className="avatar sk-block" aria-hidden="true" />}
            </span>
          </div>
          <div className="page-dots" aria-hidden="true">
            {ROUTES.map(r => <span key={r} className="page-dot" data-on={r === route} />)}
          </div>
        </div>
      </header>

      <div ref={viewsRef} id="views">
        {children}
      </div>

      {/* Nav drawer */}
      <dialog id="nav-drawer" ref={navDialogRef} aria-label="Menú de navegación"
        onClick={e => { if ((e.target as Element) === e.currentTarget || (e.target as Element).closest('[data-tab], [data-close], #logout-btn')) navDialogRef.current?.close(); }}>
        <div className="drawer">
          <div className="drawer-head">
            <div className="brand"><svg aria-hidden="true"><use href="#i-heart"/></svg>Fortachones</div>
            <button className="icon-btn" type="button" aria-label="Cerrar menú"
              onClick={() => navDialogRef.current?.close()}>
              <svg className="icon"><use href="#i-close"/></svg>
            </button>
          </div>
          <div className="drawer-user">
            {user
              ? (
                <>
                  <svg className="avatar" data-user={user.username} viewBox="0 0 120 120" aria-hidden="true">
                    <use href={`#${user.face}`}/>
                  </svg>
                  <span>{user.display_name}</span>
                </>
              )
              : (
                <>
                  <span className="avatar sk-block" aria-hidden="true" />
                  <span className="sk-line inline" aria-hidden="true" />
                </>
              )}
          </div>
          <nav className="drawer-nav" aria-label="Secciones">
            {([['calculadora','Calculadora'],['mantenedor','Mantenedor'],['historico','Histórico'],['cuentas','Cuentas'],['nidito','Nidito de amor'],['superduper','Super duper']] as [Route,string][]).map(([r,label]) => (
              <a key={r} href={`#${r}`} data-tab={r} aria-current={route === r ? 'page' : undefined}
                onClick={() => onNavigate(r)}>
                {label}
              </a>
            ))}
          </nav>
          {/* Ruta real fuera de la SPA de hash: no forma parte de ROUTES, swipe ni page-dots. */}
          <nav className="drawer-nav drawer-games" aria-label="Juegos">
            <Link href="/juego-1" data-close onClick={saveReturnHash}>Carrera de toques</Link>
          </nav>
          <div className="drawer-foot">
            <button className="drawer-action" type="button" onClick={toggleTheme}>
              <svg className="icon" aria-hidden="true"><use href={isDark ? '#i-sun' : '#i-moon'}/></svg>
              {isDark ? 'Modo claro' : 'Modo oscuro'}
            </button>
            {user && push.state !== 'unsupported' && (
              push.state === 'denied'
                ? (
                  <button className="drawer-action" type="button" disabled>
                    <svg className="icon" aria-hidden="true"><use href="#i-bell"/></svg>
                    Bloqueadas: habilítalas en Ajustes de Android
                  </button>
                )
                : (
                  <button className="drawer-action" type="button" disabled={push.busy} onClick={handlePushToggle}>
                    <svg className="icon" aria-hidden="true"><use href="#i-bell"/></svg>
                    {push.state === 'subscribed' ? 'Desactivar notificaciones' : 'Activar notificaciones'}
                  </button>
                )
            )}
            <button className="drawer-action" type="button" id="logout-btn"
              onClick={() => setGoodbyeOpen(true)}>
              <svg className="icon"><use href="#i-exit"/></svg>
              Salir
            </button>
          </div>
        </div>
      </dialog>

      {/* Notifications dialog */}
      <dialog ref={notifDialogRef} aria-labelledby="notif-title" onClose={() => setNotifOpen(false)}
        onClick={e => { if (e.target === e.currentTarget) notifDialogRef.current?.close(); }}>
        <div className="notif-panel">
          <div className="notif-head">
            <h2 id="notif-title">Notificaciones</h2>
            <button className="icon-btn" type="button" aria-label="Cerrar"
              onClick={() => setNotifOpen(false)}>
              <svg className="icon"><use href="#i-close"/></svg>
            </button>
          </div>
          <ul className="notif-list">
            {notifications.length === 0
              ? <li className="empty">{notifsQuery.isPending ? 'Cargando…' : 'Sin notificaciones por ahora.'}</li>
              : notifications.map(n => {
                  const isLegacy = !n.type || n.type === 'task_created';
                  const actor = allUsers.find(u => u.id === (isLegacy ? n.tasks?.author_id : n.payload?.actor_id));
                  const section = NOTIF_SECTION[n.type ?? 'task_created'] ?? 'Notificación';
                  const day = isLegacy ? n.tasks?.date : n.created_at?.slice(0, 10);
                  return (
                    <li key={n.id}>
                      <button className="notif-item" type="button" data-unread={!n.read}
                        onClick={() => handleNotifClick(n)}>
                        {actor && (
                          <svg className="avatar" data-user={actor.username} viewBox="0 0 120 120" aria-hidden="true">
                            <use href={`#${actor.face}`}/>
                          </svg>
                        )}
                        <span>
                          <span className="notif-text">
                            {isLegacy ? `${actor?.display_name} agregó ${n.tasks?.title}` : n.payload?.body}
                          </span>
                          <span className="notif-meta">{section} · {day ? Format.dayMonth(day) : ''}</span>
                        </span>
                        {!n.read && <span className="notif-dot" title="Sin leer" />}
                      </button>
                    </li>
                  );
                })}
          </ul>
          {unreadCount > 0 && (
            <button className="chip notif-read-all" type="button" onClick={handleMarkAllRead}>
              Marcar todas como leídas
            </button>
          )}
        </div>
      </dialog>

      {/* Goodbye dialog */}
      <dialog ref={goodbyeDialogRef} aria-labelledby="goodbye-title" onClose={() => setGoodbyeOpen(false)}>
        <div className="goodbye">
          {goodbyeOpen && <Drops />}
          <div className="goodbye-box">
            {partner && <SadFace user={partner} />}
            <h2 id="goodbye-title">No me dejes... Yo Te Amo</h2>
            <div className="goodbye-actions">
              <button className="btn btn-ghost" type="button" onClick={onLogout}>Salir igual</button>
              <button className="btn" type="button" autoFocus
                onClick={() => { setGoodbyeOpen(false); showToast('Sabía que te quedarías'); }}>
                Me quedo contigo
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}

/** Gotas de lluvia: se montan solo al abrir el dialogo (valores aleatorios fuera del SSR/render del shell). */
function Drops() {
  const [drops] = useState(() => Array.from({ length: 70 }, () => {
    const d = 0.7 + Math.random() * 0.8;
    return {
      '--x': `${(Math.random() * 100).toFixed(1)}%`,
      '--y': `${(Math.random() * 95).toFixed(1)}%`,
      '--h': `${(14 + Math.random() * 16).toFixed(0)}px`,
      '--o': `${(0.25 + Math.random() * 0.4).toFixed(2)}`,
      '--d': `${d.toFixed(2)}s`,
      '--delay': `${(-Math.random() * d).toFixed(2)}s`,
    } as React.CSSProperties;
  }));
  return (
    <div className="drops" aria-hidden="true">
      {drops.map((style, i) => <i key={i} style={style} />)}
    </div>
  );
}

function SadFace({ user }: { user: User }) {
  const isFortachona = user.username === 'fortachona';
  const skin = isFortachona ? 'var(--skin-a)' : 'var(--skin-b)';
  const ink = isFortachona ? 'var(--hair-a)' : 'var(--hair-b)';
  return (
    <svg className="goodbye-face" viewBox="0 0 200 200" role="img" aria-label={`Cara triste de ${user.display_name}`}>
      {isFortachona && <path fill={ink} d="M100 20C50 20 18 60 20 110c1 30-6 50-10 70 20 10 40 6 52-6h76c12 12 32 16 52 6-4-20-11-40-10-70 2-50-30-90-80-90z"/>}
      <circle cx="100" cy="105" r="72" fill={skin}/>
      <path fill={ink} d={isFortachona
        ? 'M30 98C34 56 62 32 100 32s66 24 70 66c-20-18-44-26-70-26s-50 8-70 26z'
        : 'M26 100C20 50 58 22 100 22s80 28 74 78c-14-16-40-28-74-28s-60 12-74 28z'}/>
      <path d="M58 92l28-13M142 92l-28-13" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round"/>
      <circle cx="74" cy="108" r="7.5" fill={ink}/>
      <circle cx="126" cy="108" r="7.5" fill={ink}/>
      <path d="M76 156q24-24 48 0" fill="none" stroke="var(--lip)" strokeWidth="6" strokeLinecap="round"/>
      <path className="tear" d="M70 118c5 8 8 12 8 16a8 8 0 0 1-16 0c0-4 3-8 8-16z"/>
      <path className="tear tear-late" d="M130 118c5 8 8 12 8 16a8 8 0 0 1-16 0c0-4 3-8 8-16z"/>
    </svg>
  );
}
