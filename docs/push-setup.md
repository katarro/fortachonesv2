# Configuración de Web Push (Android PWA)

Push a la pareja ante eventos de la app: el cliente inserta en `notifications` (`notifyPartner` en `app/lib/services.ts`), un Database Webhook de Supabase llama a `POST /api/push/notify` y la ruta envía el push con `web-push` a las suscripciones del destinatario.

## Eventos que notifican

| `type` | Cuándo | Título / vista | Tag (colapsa repetidas) |
|---|---|---|---|
| `task_created` (o `null`, filas antiguas) | Nueva tarea en Nidito | Nidito de amor · `/?task=<id>#nidito` | `task-<id>` |
| `task_done` | Tarea marcada como comprada o reabierta (cambio de `done` al editar) | Nidito de amor · `/?task=<id>#nidito` | `task-<id>` (reemplaza al push de creación) |
| `expense_created` | Alta de un gasto nuevo en Cuentas (monto, cuenta, quién) | Cuentas · `/#cuentas` | `expense-<id>` |
| `shopping_added` | Ítem nuevo en Super duper | Super duper · `/#superduper` | `shopping` (varias altas seguidas = 1 notificación) |
| `comment_created` | Comentario nuevo en una tarea (ver `docs/comments-setup.md`) | Nidito de amor · `/?task=<id>&focus=comments#nidito` (enfoca la caja de comentarios) | `comments-<taskId>` (varios comentarios de la misma tarea = 1 notificación) |

No notifican (a propósito, para evitar ruido): editar texto/foto de una tarea, borrar tareas/gastos/ítems, actualizar un gasto existente, marcar/desmarcar compras en Super duper, limpiar la lista. Histórico y Mantenedor no emiten push: son de consulta/gestión y no hay un evento claramente útil para la pareja.

El título, la URL y el tag los decide el servidor según `type` (no se confía en una URL del cliente); el cuerpo viene de `payload.body`. Nunca se notifica al autor (`payload.actor_id` = destinatario → `skipped: 'self'`).

## 0. SQL de migración (ejecutar ANTES de desplegar esta versión)

```sql
alter table public.notifications add column if not exists type text;
alter table public.notifications add column if not exists ref_id text;
alter table public.notifications add column if not exists payload jsonb;
alter table public.notifications alter column task_id drop not null;

-- Verificación
select column_name, data_type, is_nullable from information_schema.columns
where table_schema = 'public' and table_name = 'notifications' order by ordinal_position;
```

`payload` = `{ "title": text, "body": text, "actor_id": uuid }`. Las filas antiguas (`type` null) siguen funcionando como "tarea creada". Si la migración aún no está aplicada, el cliente cae al esquema antiguo (lista de notificaciones y alta de tareas siguen funcionando; los eventos nuevos no se registran). Si `task_id` tiene FK a `tasks`, mantenla (los tipos de tarea siguen llenándolo; los demás lo dejan en null).

### RLS de `notifications`

El cliente inserta la fila con `recipient_id` = la pareja (no el propio usuario), así que la policy de INSERT debe permitir a `authenticated` insertar filas de otro destinatario; el SELECT/UPDATE/DELETE debe limitarse al destinatario. Ya era necesario para `task_created`; la migración no la cambia. Si no existe, créala:

```sql
-- Verificación (debe existir una policy INSERT sin exigir recipient_id = auth.uid())
select polname, polcmd, pg_get_expr(polwithcheck, polrelid) as with_check, pg_get_expr(polqual, polrelid) as using_expr
from pg_policy where polrelid = 'public.notifications'::regclass;

-- Ejemplo (solo si falta; ajusta nombres a lo existente)
create policy "notifications_insert_authenticated" on public.notifications
  for insert to authenticated with check ((select auth.uid()) is not null);
create policy "notifications_select_recipient" on public.notifications
  for select to authenticated using ((select auth.uid()) = recipient_id);
```

Los nuevos campos (`type`, `ref_id`, `payload`) no requieren policies adicionales. Sin la policy de INSERT para otro destinatario, `notifyPartner` falla en silencio y no hay push.

## 1. SQL (Supabase > SQL editor)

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

-- Verificación
select polname, polcmd from pg_policies where tablename = 'push_subscriptions';
```

El service role ignora RLS (lo usa solo la ruta API).

## 2. Llaves VAPID

```bash
npx web-push generate-vapid-keys
```

Genera un par público/privado una sola vez. Guarda la privada fuera del repositorio. No las commitees.

## 3. Variables de entorno

Configúralas en Vercel (Production y Preview) y en `.env.local` (ver `.env.example`):

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | llave pública VAPID (se inyecta en build: requiere redeploy) |
| `VAPID_PRIVATE_KEY` | llave privada VAPID |
| `VAPID_SUBJECT` | `mailto:<tu-correo>` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase > Settings > API (nunca con prefijo `NEXT_PUBLIC_`) |
| `PUSH_WEBHOOK_SECRET` | secreto aleatorio, p. ej. `openssl rand -hex 32` |

Si falta alguna, la ruta responde 500 con un mensaje claro y la app sigue funcionando.

## 4. Database Webhook (Supabase > Database > Webhooks)

- Tabla: `public.notifications`
- Evento: `INSERT`
- Tipo: HTTP Request, método `POST`
- URL: `https://<dominio-produccion>/api/push/notify` (usa el dominio de producción: Deployment Protection de Vercel bloquearía previews)
- Header: `x-webhook-secret: <valor de PUSH_WEBHOOK_SECRET>`
- Timeout: 5000 ms

El webhook es "fire and forget" (sin reintentos).

## 5. Prueba en Android

1. Abre el dominio de producción en Chrome > "Instalar app" y abre la PWA.
2. Menú lateral > "Activar notificaciones" > Permitir.
3. Verifica en Ajustes > Apps > Fortachones > Notificaciones que estén activas y sin ahorro de batería restrictivo.
4. Con el otro usuario (app cerrada en tu móvil), prueba cada evento:
   - Crear una tarea en Nidito: llega el push; al tocarla abre la tarea.
   - Editar la tarea y marcar "Ya lo compramos" (y luego desmarcar): llega "compró…" / "volvió a poner por comprar…"; reemplaza al push anterior de esa tarea.
   - Subir una cuenta nueva en Cuentas: llega "X registró <cuenta>: $monto"; al tocar abre Cuentas.
   - Agregar un ítem en Super duper: llega "X agregó <ítem>"; al tocar abre Super duper. Agregar varios seguidos deja una sola notificación.
   - Con la app abierta en segundo plano, tocar la notificación enfoca la ventana y navega a la vista correspondiente.
5. Comprobaciones: actualizar un gasto existente, borrar o desmarcar compras NO deben notificar. La campana muestra el texto del evento y el contador de no leídas se actualiza.

## Respuestas de `POST /api/push/notify`

200 `{ sent, removed, failed }` · 200 `{ skipped: 'self' | 'not_insert' | 'no_subscriptions' | 'unknown_type' }` · 400 cuerpo inválido · 401 secreto incorrecto · 404 tarea inexistente (solo `task_created`/`null`; los tipos nuevos usan el payload de la fila y responden 400 si falta `payload.body`/`payload.actor_id`) · 500 variable de entorno faltante o error interno.
