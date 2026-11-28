# Configuración de Web Push (Android PWA)

Push al crear una tarea en Nidito: el cliente inserta en `notifications`, un Database Webhook de Supabase llama a `POST /api/push/notify` y la ruta envía el push con `web-push` a las suscripciones del destinatario.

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
4. Con el otro usuario, crea una tarea en Nidito: la notificación debe llegar con la app cerrada, y al tocarla abre la tarea.

## Respuestas de `POST /api/push/notify`

200 `{ sent, removed, failed }` · 200 `{ skipped: 'self' | 'not_insert' | 'no_subscriptions' }` · 400 cuerpo inválido · 401 secreto incorrecto · 404 tarea inexistente · 500 variable de entorno faltante o error interno.
