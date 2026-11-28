'use client';

import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { useQueryClient } from '@tanstack/react-query';
import type { User } from './lib/types';
import { type Route, ROUTES } from './lib/types';
import { Format } from './lib/format';
import { restoreSession, getAllProfiles, signOut } from './lib/services';
import { registerServiceWorker, unsubscribePush } from './lib/push';
import { readStoredSession, subscribeNone, type StoredSession } from './lib/session';
import { getRoute, getServerRoute, navigateTo, subscribeRoute } from './lib/route-store';
import { useToast } from './components/Toast';
import IconSprite from './components/IconSprite';
import LoginView from './components/LoginView';
import AppShell from './components/AppShell';
import WarmUp from './components/WarmUp';
import { useShoppingRealtime, useTaskCommentsRealtime, useSalariesRealtime } from './lib/realtime';
import { AccountListSkeleton, BillGridSkeleton, ShopListSkeleton } from './components/Skeletons';

// Titulo de Cuentas para el esqueleto: depende de la fecha, asi que en el prerender usa un texto fijo
// (Next no permite `new Date()` en el prerender de un Client Component) y en el cliente el mes actual.
const clientMonthTitle = () => `Cuentas de ${Format.monthName(Format.monthKey(new Date()))}`;
const serverMonthTitle = () => 'Cuentas';
function CuentasFallback() {
  const title = useSyncExternalStore(subscribeNone, clientMonthTitle, serverMonthTitle);
  return <BillGridSkeleton title={title} />;
}

// Cada vista es su propio chunk y solo se renderiza en cliente (usan la fecha actual y datos del usuario);
// el shell se prerenderiza con el esqueleto de la vista, que es el mismo que usa la vista al cargar datos.
const CuentasView = dynamic(() => import('./components/views/CuentasView'), {
  ssr: false,
  loading: () => <CuentasFallback />,
});
const HistoricoView = dynamic(() => import('./components/views/HistoricoView'), {
  ssr: false,
  loading: () => <BillGridSkeleton title="Histórico" />,
});
const CalculadoraView = dynamic(() => import('./components/views/CalculadoraView'), {
  ssr: false,
  loading: () => <BillGridSkeleton count={2} title="Calculadora" />,
});
const MantenedorView = dynamic(() => import('./components/views/MantenedorView'), {
  ssr: false,
  loading: () => <AccountListSkeleton title="Mantenedor de cuentas" />,
});
const NiditoView = dynamic(() => import('./components/views/NiditoView'), {
  ssr: false,
  loading: () => <BillGridSkeleton title="Nidito de amor" />,
});
const SuperduperView = dynamic(() => import('./components/views/SuperduperView'), {
  ssr: false,
  loading: () => <ShopListSkeleton title="Super duper" />,
});

const serverStoredSession = (): StoredSession => 'unknown';

export default function FortachonesApp() {
  const qc = useQueryClient();
  const showToast = useToast();
  const storedSession = useSyncExternalStore(subscribeNone, readStoredSession, serverStoredSession);
  const route = useSyncExternalStore(subscribeRoute, getRoute, getServerRoute);
  const [user, setUser] = useState<User | null>(null);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [warm, setWarm] = useState(false);
  const [notifKey, setNotifKey] = useState(0);
  const [openTask, setOpenTask] = useState<{ id: number; focus: 'comments' | null } | null>(null);

  // Restaura la sesion y perfiles en segundo plano: el shell ya esta pintado.
  useEffect(() => {
    restoreSession()
      .catch(() => null)
      .then(session => {
        if (session) {
          setUser(session.user);
          setAllUsers(session.allUsers);
        }
        setSessionChecked(true);
      });
  }, []);

  const handleLogin = useCallback(async (profile: User) => {
    const profiles = await getAllProfiles();
    setAllUsers(profiles);
    setUser(profile);
    // notifications loaded in AppShell via notifKey — trigger refresh
    setNotifKey(k => k + 1);
    showToast(`Hola, ${profile.display_name}`);
  }, [showToast]);

  const navigate = useCallback((r: Route) => navigateTo(r), []);

  const handleLogout = useCallback(async () => {
    // La baja de la suscripcion necesita la sesion activa (RLS): va antes de signOut. Errores ignorados.
    await unsubscribePush().catch(() => undefined);
    await signOut();
    setUser(null);
    setAllUsers([]);
    setWarm(false);
    qc.clear();
  }, [qc]);

  const handleOpenTask = useCallback((taskId: number, focus?: 'comments' | null) => {
    navigateTo('nidito');
    setOpenTask({ id: taskId, focus: focus ?? null });
  }, []);

  // Service worker de push + mensajes del SW (abrir tarea / refrescar campana).
  useEffect(() => {
    registerServiceWorker();
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; taskId?: number; route?: string; focus?: string | null } | null;
      if (data?.type === 'open-task' && typeof data.taskId === 'number') {
        handleOpenTask(data.taskId, data.focus === 'comments' ? 'comments' : null);
      }
      else if (data?.type === 'navigate' && ROUTES.includes(data.route as Route)) navigateTo(data.route as Route);
      else if (data?.type === 'push-received') setNotifKey(k => k + 1);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [handleOpenTask]);

  // Deep link ?task=<id> (notificacion tocada con la app cerrada).
  const hasUser = !!user;
  useEffect(() => {
    if (!hasUser) return;
    const raw = new URLSearchParams(window.location.search).get('task');
    if (raw === null) return;
    const id = Number(raw);
    const focus = new URLSearchParams(window.location.search).get('focus') === 'comments' ? 'comments' : null;
    if (Number.isInteger(id) && id > 0) queueMicrotask(() => handleOpenTask(id, focus));
    window.history.replaceState(null, '', '/#nidito');
  }, [hasUser, handleOpenTask]);

  const handleTaskOpened = useCallback(() => setOpenTask(null), []);
  const handleNotifChange = useCallback(() => setNotifKey(k => k + 1), []);
  const handleWarm = useCallback(() => setWarm(true), []);
  useShoppingRealtime(!!user);
  useTaskCommentsRealtime(!!user, user?.id);
  useSalariesRealtime(!!user);

  // El login solo aparece cuando se sabe que no hay sesion (evita parpadeo para usuarios con sesion guardada).
  const showLogin = !user && (sessionChecked || storedSession === 'no');
  if (showLogin) {
    return (
      <>
        <IconSprite />
        <LoginView onLogin={handleLogin} />
      </>
    );
  }

  // Con sesion guardada las consultas pueden salir ya (supabase-js espera su propia init); no hace falta esperar perfiles.
  const dataReady = !!user || storedSession === 'yes';

  return (
    <>
      <IconSprite />
      <AppShell
        user={user}
        allUsers={allUsers}
        route={route}
        notifKey={notifKey}
        onNavigate={navigate}
        onLogout={handleLogout}
        onOpenTask={handleOpenTask}
        showToast={showToast}
      >
        {ROUTES.map(r => (
          <div key={r} id={`view-${r}`} hidden={r !== route}>
            {(r === route || warm) && r === 'calculadora' && (
              <CalculadoraView user={user} allUsers={allUsers} isActive={dataReady && route === 'calculadora'} showToast={showToast} />
            )}
            {(r === route || warm) && r === 'cuentas' && (
              <CuentasView user={user} allUsers={allUsers} isActive={dataReady && route === 'cuentas'} showToast={showToast} />
            )}
            {(r === route || warm) && r === 'historico' && (
              <HistoricoView user={user} allUsers={allUsers} isActive={dataReady && route === 'historico'} showToast={showToast} />
            )}
            {(r === route || warm) && r === 'mantenedor' && (
              <MantenedorView isActive={dataReady && route === 'mantenedor'} showToast={showToast} />
            )}
            {(r === route || warm) && r === 'nidito' && (
              <NiditoView
                user={user} allUsers={allUsers} isActive={dataReady && route === 'nidito'}
                initialOpenTaskId={openTask?.id ?? null} initialFocus={openTask?.focus ?? null} onTaskOpened={handleTaskOpened}
                onNotifChange={handleNotifChange}
                showToast={showToast}
              />
            )}
            {(r === route || warm) && r === 'superduper' && (
              <SuperduperView user={user} allUsers={allUsers} isActive={dataReady && route === 'superduper'} showToast={showToast} />
            )}
          </div>
        ))}
      </AppShell>
      <WarmUp enabled={!!user} onWarm={handleWarm} />
    </>
  );
}
