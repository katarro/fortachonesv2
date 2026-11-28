# Plan: Web Push (PWA Android, app cerrada)

## 1. Alcance y supuestos
- Entra: service worker con push/notificationclick, activar/desactivar push desde el drawer, tabla `push_subscriptions` con RLS, ruta API `POST /api/push/notify` invocada por Database Webhook en INSERT de `notifications`, limpieza 404/410, deep link a la tarea.
- No entra: offline/caché del SW, `pushsubscriptionchange` con auth en el SW, iOS, push para gastos/compras (hoy solo se insertan notificaciones al CREAR tareas en Nidito: `NiditoView.handleTaskSaved` -> `addNotification(partner.id, task.id)`; completar tarea no notifica).
- Supuestos: no hay CLAUDE.md; se sigue la estructura actual (`app/lib/*` servicios cliente, `app/components/*`). `profiles.id` = `auth.users.id` (uuid). `notifications` = (id, recipient_id, task_id, read). No existe `app/api/` ni framework de tests. Producción en Vercel sin Deployment Protection en el dominio de prod. No se ejecutó SQL ni MCP.
- Decisión de envío: **ruta API Next + `web-push`** (no Edge Function). Motivo: `web-push` es Node nativo (Deno requiere port/npm compat), un solo deploy (Vercel), env centralizadas, y se prueba localmente con curl.

## 2. Archivos
| Archivo | Acción | Responsabilidad |
|---|---|---|
| `public/sw.js` | crear | `push` -> `showNotification`; `notificationclick` -> enfocar/abrir; postMessage a clientes |
| `next.config.ts` | modificar | `headers()` para `/sw.js`: `Content-Type: application/javascript; charset=utf-8`, `Cache-Control: no-cache, no-store, must-revalidate`, `Content-Security-Policy: default-src 'self'; script-src 'self'` |
| `app/lib/push.ts` | crear (cliente) | soporte, registro SW, suscribir/desuscribir, `urlBase64ToUint8Array` |
| `app/lib/use-push.ts` | crear (cliente) | hook de estado para la UI |
| `app/lib/services.ts` | modificar | `savePushSubscription`, `deletePushSubscription` (supabase anon + RLS, igual que el resto) |
| `app/lib/push-server.ts` | crear (solo servidor) | cliente service-role, `buildPayload`, `sendToUser` con limpieza 404/410 |
| `app/api/push/notify/route.ts` | crear | `POST`: auth secreto, validación, orquesta envío |
| `app/components/AppShell.tsx` | modificar | botón en `drawer-foot` (icono `#i-bell` existente) |
| `app/page.tsx` | modificar | registrar SW al montar, deep link `?task=`, mensajes del SW, desuscribir en logout |
| `docs/push-setup.md` | crear | SQL de sección 3 + pasos manuales de sección 5 |
| `package.json` | modificar | deps `web-push`; devDeps `@types/web-push` |

## 3. Contratos
- Cliente (`push.ts`): `isPushSupported(): boolean`; `registerServiceWorker(): Promise<ServiceWorkerRegistration|null>` (`register('/sw.js', { scope: '/', updateViaCache: 'none' })`); `type PushState = 'unsupported'|'default'|'denied'|'subscribed'|'unsubscribed'`; `getPushState(): Promise<PushState>`; `subscribePush(userId): Promise<PushState>` (pide `Notification.requestPermission()` SOLO desde onClick; `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`; guarda `sub.toJSON()`); `unsubscribePush(): Promise<void>` (borra fila por endpoint y luego `sub.unsubscribe()`); `resyncPush(userId)` (si hay sub y permiso granted, upsert; cubre rotación de endpoint y cambio de usuario).
- Hook: `usePush(user: User|null) => { state, busy, enable(), disable() }`.
- Services: `savePushSubscription(userId: string, sub: PushSubscriptionJSON, userAgent: string)` -> `upsert({ user_id, endpoint, p256dh: keys.p256dh, auth: keys.auth, user_agent, updated_at }, { onConflict: 'endpoint' })`; `deletePushSubscription(endpoint: string)`.
- Webhook entrante (formato Supabase): `{ type: 'INSERT', table: 'notifications', schema: 'public', record: { id: number, recipient_id: string, task_id: number, read: boolean }, old_record: null }`. Header `x-webhook-secret: <PUSH_WEBHOOK_SECRET>` (comparar con `crypto.timingSafeEqual`, mismas longitudes). Validación con type guard manual (no hay zod).
- Payload push (JSON): `{ title: 'Nidito de amor', body: '<autor> agregó <titulo>', url: '/?task=<task_id>#nidito', tag: 'task-<task_id>', taskId: number }`. Opciones `web-push`: `TTL: 86400`, `urgency: 'high'`.
- Respuestas ruta: 200 `{ sent, removed, failed }` | 200 `{ skipped: 'self'|'not_insert'|'no_subscriptions' }` | 400 cuerpo inválido | 401 secreto ausente/incorrecto | 404 tarea inexistente | 405 otros métodos (implícito) | 500 env faltante o error DB.
- Lógica: tarea (`title, author_id`) por `task_id`; si `author_id === recipient_id` -> skip (evita notificar al autor); `display_name` del autor desde `profiles`; subs `where user_id = recipient_id`; `Promise.allSettled`; `statusCode 404|410` -> delete por endpoint.
- SW: `push`: `showNotification(title, { body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png' (ver riesgos), tag, renotify: true, data: { url, taskId } })` + postMessage `{ type: 'push-received' }` a clientes abiertos. `notificationclick`: `close()`; `clients.matchAll({ type: 'window', includeUncontrolled: true })`; si hay ventana del mismo origen -> `focus()` + postMessage `{ type: 'open-task', taskId }`; si no -> `clients.openWindow(data.url)`.
- `page.tsx`: al montar con sesión lee `URLSearchParams(location.search).get('task')` -> `handleOpenTask(id)` y `history.replaceState(null, '', '/#nidito')`; listener `navigator.serviceWorker 'message'`: `open-task` -> `handleOpenTask`, `push-received` -> `setNotifKey(k+1)`. Logout: `await unsubscribePush()` ANTES de `signOut()` (RLS necesita sesión); errores ignorados.
- UI drawer: unsupported -> oculto; default/unsubscribed -> "Activar notificaciones"; subscribed -> "Desactivar notificaciones"; denied -> texto "Bloqueadas: habilítalas en Ajustes de Android" (deshabilitado). Toast en éxito/fallo vía `showToast`.

### SQL (para `docs/push-setup.md`)
```sql
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_id_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "push_subs_select_own" on public.push_subscriptions for select to authenticated using ((select auth.uid()) = user_id);
create policy "push_subs_insert_own" on public.push_subscriptions for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "push_subs_update_own" on public.push_subscriptions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "push_subs_delete_own" on public.push_subscriptions for delete to authenticated using ((select auth.uid()) = user_id);
-- Verificacion
select polname, polcmd from pg_policies where tablename = 'push_subscriptions';
```
El service role ignora RLS (lo usa solo la ruta API).

## 4. SOLID
- SRP: SW solo presenta/navega; `push.ts` solo API del navegador; `services.ts` solo persistencia; `push-server.ts` solo envío; la ruta solo auth+validación+orquestación.
- DIP/OCP: `push-server.ts` recibe datos ya resueltos (`sendToUser(userId, payload)`), reutilizable si mañana se notifican gastos/compras sin tocar la ruta de transporte.
- ISP: el hook expone solo `state/enable/disable` a AppShell.

## 5. Orden de implementación
1. `npm i web-push` y `npm i -D @types/web-push`.
2. `docs/push-setup.md` (SQL + pasos manuales). Usuario ejecuta SQL.
3. `public/sw.js` + headers en `next.config.ts`.
4. `push.ts`, services, `use-push.ts`.
5. Botón en AppShell; registro SW, deep link, mensajes y logout en `page.tsx`.
6. `push-server.ts` + `app/api/push/notify/route.ts` (runtime Node por defecto; no añadir `export const dynamic`, incompatible con `cacheComponents`).
7. `tsc --noEmit`, `npm run lint`, `npm run build`; deploy; configurar webhook; prueba en dispositivo.

## 6. Pasos manuales del usuario
1. `npx web-push generate-vapid-keys` (una vez; guardar privada fuera del repo).
2. Vercel (Production y Preview) y `.env.local`: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT=mailto:<correo>`, `SUPABASE_SERVICE_ROLE_KEY` (Supabase > Settings > API), `PUSH_WEBHOOK_SECRET` (`openssl rand -hex 32`). Redeploy (NEXT_PUBLIC se inyecta en build).
3. Supabase SQL editor: ejecutar SQL de sección 3.
4. Supabase > Database > Webhooks: tabla `public.notifications`, evento INSERT, HTTP POST a `https://<dominio-prod>/api/push/notify`, header `x-webhook-secret`, timeout 5000 ms.
5. Android Chrome: abrir dominio prod, "Instalar app", abrir la PWA, drawer > Activar notificaciones > Permitir. Verificar en Ajustes > Apps > Fortachones > Notificaciones que estén activas y sin ahorro de batería restrictivo.

## 7. Manifest (verificado)
`public/manifest.json` ya cumple: `display: standalone`, `start_url: /`, `scope: /`, `id: /`, iconos 192/512 `any` y `maskable`, enlazado en `app/layout.tsx` (`metadata.manifest`). No requiere cambios. Tester: Chrome DevTools > Application > Manifest sin errores.

## 8. Criterios de aceptación
- `/sw.js` responde 200 con `Cache-Control: no-cache, no-store, must-revalidate`; SW activo con scope `/`.
- El permiso solo se pide tras click en el drawer; denied muestra el mensaje y no vuelve a pedir.
- Activar crea 1 fila por dispositivo; reactivar no duplica (endpoint único); desactivar o logout borra la fila.
- Crear tarea en Nidito con la app del destinatario CERRADA -> llega notificación con icono; tocarla abre la PWA en Nidito con el detalle de la tarea.
- El autor nunca recibe push de su propia tarea.
- Endpoint inválido (410/404) se elimina de la tabla.
- `tsc`, lint y build pasan.

## 9. Casos de prueba
Automatizables (local `npm run dev` + curl/Invoke-RestMethod a `/api/push/notify`):
- 401: sin header / secreto erróneo. 400: JSON inválido, sin `record`, `task_id` no numérico. 200 skipped `not_insert` (type UPDATE).
- 404: `task_id` inexistente. 200 skipped `self`: recipient = author. 200 `no_subscriptions`. 500: sin `VAPID_PRIVATE_KEY` o `SUPABASE_SERVICE_ROLE_KEY`.
- Feliz: fila de prueba en `push_subscriptions` con endpoint falso -> `failed`/`removed` y la fila desaparece si responde 404/410.
- Estático: `npx tsc --noEmit`, `npm run lint`, `npm run build`.
Manuales (dispositivo / DevTools):
- DevTools > Application > Service Workers > "Push" con payload JSON de ejemplo -> notificación visible; click con app abierta (enfoca + abre tarea) y cerrada (openWindow con `?task=`).
- Hook/UI: estados unsupported (navegador sin PushManager), default, subscribed, denied; botón deshabilitado mientras `busy`.
- Logout -> fila borrada; login con el otro usuario en el mismo teléfono -> nueva fila con su `user_id`.
- Android real: app cerrada (swipe en recientes) y pantalla bloqueada recibe push; badge de campana se actualiza al volver (`push-received`).

## 10. Riesgos y deuda
- Cambio de usuario en el mismo dispositivo sin logout limpio: upsert por endpoint de otro `user_id` falla por RLS. Mitigado por borrado en logout; si persiste, RPC `security definer` para reasignar (fuera de alcance).
- `badge` debe ser PNG monocromo con transparencia; con `icon-192.png` Android muestra un cuadrado. Deuda: crear `public/icons/badge-96.png` (diseño).
- Deployment Protection de Vercel bloquearía el webhook en previews; usar URL de producción.
- Webhook de Supabase es "fire and forget" (pg_net, sin reintentos); push perdido = solo queda la fila en `notifications`.
- `addNotification` se llama desde el cliente; si falla, no hay push (comportamiento actual, no se cambia).
- Rotación de endpoint sin abrir la app: `resyncPush` solo corre al abrir la app logueado.
- `SUPABASE_SERVICE_ROLE_KEY` nunca con prefijo `NEXT_PUBLIC_` ni importado desde código cliente.
- Deuda existente (solo anotar): `app/lib/app.js` es un prototipo legado con su propio `NotificationService` en memoria.
