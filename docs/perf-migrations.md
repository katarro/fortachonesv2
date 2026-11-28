# Migraciones de rendimiento (Supabase)

Estado: aplicadas en Supabase. La app asume que estan hechas.

## 1. Bucket de Storage para fotos (requerido)

El bucket `photos` es obligatorio: la app ya no guarda fotos como data URL base64. Si el bucket no existe, la subida falla con un toast claro y no se guarda el registro. Todas las `photo_url` existentes son URLs (no queda base64).

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 2097152, array['image/webp', 'image/jpeg'])
on conflict (id) do nothing;

-- Lectura publica (las URLs se usan en <img>)
create policy "photos_public_read" on storage.objects
  for select using (bucket_id = 'photos');

-- Solo usuarios autenticados suben / borran
create policy "photos_auth_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'photos');

create policy "photos_auth_delete" on storage.objects
  for delete to authenticated using (bucket_id = 'photos');
```

## 2. Conteo de registros por cuenta (RPC)

Reemplaza descargar todos los `account_id`. Si la RPC no existe, el cliente cae a un conteo por cuenta.

```sql
create or replace function public.expense_counts_by_account()
returns table (account_id bigint, total bigint)
language sql stable security invoker
as $$
  select e.account_id::bigint, count(*)::bigint
  from public.expenses e
  group by e.account_id
$$;

grant execute on function public.expense_counts_by_account() to authenticated;
```

## 3. Indices (HECHO)

Ya creados en Supabase; se dejan como referencia para entornos nuevos.

```sql
create index if not exists expenses_month_idx on public.expenses (month);
create index if not exists expenses_account_id_idx on public.expenses (account_id);
create index if not exists notifications_recipient_read_idx on public.notifications (recipient_id, read);
create index if not exists notifications_task_id_idx on public.notifications (task_id);
create index if not exists tasks_created_at_idx on public.tasks (created_at desc);
```

## Notas

- Las fotos reemplazadas o de registros borrados quedan huerfanas en el bucket (no se borran desde el cliente). Se puede limpiar luego con un job.
- `getExpenses` es una sola consulta e incluye `photo_url` (siempre una URL) para las miniaturas de Cuentas e Historico.

## 4. Realtime Superduper (PENDIENTE: ejecutar en el SQL editor de Supabase)

No se ejecuto nada en la base de datos (no hay MCP de Supabase en la sesion). La app ya se suscribe a `public.shopping_items` (`app/lib/realtime.ts`); sin esto no llegaran eventos.

```sql
-- Publicar la tabla en Realtime
alter publication supabase_realtime add table public.shopping_items;

-- DELETE/UPDATE con fila completa (la app solo necesita id en DELETE, pero asi es robusto)
alter table public.shopping_items replica identity full;

-- Verificacion
select * from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'shopping_items';
select polname, polcmd, roles from pg_policies where tablename = 'shopping_items';
```

Realtime respeta RLS: el rol `authenticated` necesita una policy de SELECT sobre `shopping_items` (ya la tiene si la lista carga). Si el `alter publication` da "already member", ya estaba habilitada.
