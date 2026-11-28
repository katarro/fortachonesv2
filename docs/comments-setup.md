# Configuración de comentarios en tareas (Nidito de amor)

Hilo plano de comentarios por tarea. Tabla `task_comments`, Realtime y notificación/push `comment_created` (reutiliza el Database Webhook de `notifications` de `docs/push-setup.md`: no hay webhook nuevo).

Orden recomendado: 0) verificar tipos, 1) ejecutar el SQL, 2) verificar, 3) desplegar la app. Si despliegas antes de crear la tabla, la app sigue funcionando: la lista de tareas cae a un `select` sin contador y el hilo muestra un error con "Reintentar".

## 0. Verificar tipos antes de ejecutar

El código trata `tasks.id` como `number` y los ids de usuario como `string` (`profiles.id` = `auth.users.id`, uuid). El esquema real de `tasks` no está en el repositorio, así que confírmalo:

```sql
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'tasks' and column_name = 'id';
```

- `bigint` (lo más probable con `generated ... as identity`): usar el SQL tal cual.
- `integer`: cambia `task_id bigint` por `task_id integer` (una FK `bigint -> integer` también funciona, pero conviene que coincidan).
- `uuid`: avisa antes de ejecutar; el cliente asume ids numéricos y habría que ajustar el código.

## 1. SQL (Supabase > SQL editor, idempotente)

```sql
create table if not exists public.task_comments (
  id bigint generated always as identity primary key,
  -- Ajusta a integer si tasks.id es integer (ver sección 0)
  task_id bigint not null references public.tasks(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  constraint task_comments_body_len check (char_length(btrim(body)) between 1 and 500)
);

create index if not exists task_comments_task_created_idx on public.task_comments (task_id, created_at);
create index if not exists task_comments_author_idx on public.task_comments (author_id);

alter table public.task_comments enable row level security;

-- Lectura: cualquier autenticado que pueda ver la tarea (delega en la RLS de tasks).
drop policy if exists "task_comments_select" on public.task_comments;
create policy "task_comments_select" on public.task_comments for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_comments.task_id));

-- Inserción: solo como uno mismo y sobre una tarea visible.
drop policy if exists "task_comments_insert_own" on public.task_comments;
create policy "task_comments_insert_own" on public.task_comments for insert to authenticated
  with check ((select auth.uid()) = author_id and exists (select 1 from public.tasks t where t.id = task_comments.task_id));

-- Borrado: solo los propios.
drop policy if exists "task_comments_delete_own" on public.task_comments;
create policy "task_comments_delete_own" on public.task_comments for delete to authenticated
  using ((select auth.uid()) = author_id);

-- Sin policy UPDATE: los comentarios no se editan.

-- Realtime: replica identity full para que DELETE traiga la fila anterior (con RLS solo llega la PK, la app lo contempla).
alter table public.task_comments replica identity full;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'public' and tablename = 'task_comments') then
    alter publication supabase_realtime add table public.task_comments;
  end if;
end $$;

-- Refrescar el schema cache de PostgREST (necesario para el embebido task_comments(count) en getTasks)
notify pgrst, 'reload schema';
```

### Advertencia sobre la lectura

La policy SELECT delega en la RLS de `tasks` mediante `exists (select 1 from public.tasks ...)`. Si `tasks` no tiene RLS activada, cualquier usuario `authenticated` puede leer todos los comentarios. Con dos usuarios es aceptable, pero verifica que `tasks` tenga RLS si eso cambia:

```sql
select relname, relrowsecurity from pg_class where oid = 'public.tasks'::regclass;
```

## 2. Verificación

```sql
select polname, polcmd from pg_policies where tablename = 'task_comments';
-- Esperado: select (r), insert (a), delete (d). Ninguna update (w).

select * from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'task_comments';
-- Esperado: 1 fila.
```

## 3. Notificaciones y push

- No hay SQL adicional: `comment_created` se guarda en `notifications` con el esquema de `docs/push-setup.md` (sección 0 ya aplicada) y el Database Webhook existente dispara el push.
- El push usa el tag `comments-<taskId>` (varios comentarios seguidos de la misma tarea = 1 notificación del sistema; la campana conserva todos) y abre `/?task=<id>&focus=comments#nidito`.
- Al abrir el hilo de una tarea se marcan como leídas las notificaciones `comment_created` de esa tarea.
- Borrar un comentario no borra la notificación ni el push ya enviados (RLS de `notifications`: solo el destinatario borra).

## 4. Prueba manual (dos sesiones, A y B)

1. A abre una tarea y comenta: aparece al instante ("Enviando…" y luego normal). B, con el hilo abierto, lo ve sin recargar; el contador de la tarjeta de B sube.
2. B (app cerrada) recibe el push "A comentó en X: …"; al tocarlo abre la tarea con el foco en la caja de texto.
3. Varios comentarios seguidos de A: una sola notificación del sistema, varias en la campana.
4. A borra su comentario (con confirmación): desaparece en A y B; el contador baja. B no ve "Borrar" en comentarios de A.
5. Sin la tabla creada (antes del SQL): las tareas cargan sin contador y el hilo muestra el error con "Reintentar".
6. Borrar una tarea con comentarios: los comentarios se eliminan en cascada y sus notificaciones también (`deleteNotificationsForTask`).
