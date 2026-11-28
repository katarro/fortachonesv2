# Configuración de la Calculadora

Reparte un gasto en proporción al sueldo de cada uno. Los sueldos se guardan en la tabla `salaries` (compartida entre ambos celulares, con RLS y Realtime). No hay notificaciones por cambios de sueldo (dato sensible).

Orden recomendado: 1) ejecutar el SQL, 2) verificar, 3) desplegar la app. Si despliegas antes de crear la tabla, la app sigue funcionando: la vista Calculadora muestra "La calculadora aún no está configurada".

## 1. SQL (Supabase > SQL editor, idempotente)

```sql
create table if not exists public.salaries (
  user_id uuid primary key references auth.users(id) on delete cascade,
  amount bigint not null default 0 constraint salaries_amount_range check (amount between 0 and 999999999),
  updated_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.salaries enable row level security;
revoke all on public.salaries from anon;

drop policy if exists "salaries_select_couple" on public.salaries;
create policy "salaries_select_couple" on public.salaries for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid())));

drop policy if exists "salaries_insert_couple" on public.salaries;
create policy "salaries_insert_couple" on public.salaries for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()))
    and exists (select 1 from public.profiles p where p.id = salaries.user_id)
    and updated_by = (select auth.uid()));

drop policy if exists "salaries_update_couple" on public.salaries;
create policy "salaries_update_couple" on public.salaries for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p where p.id = salaries.user_id)
    and updated_by = (select auth.uid()));

-- Sin policy DELETE.

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'public' and tablename = 'salaries') then
    alter publication supabase_realtime add table public.salaries;
  end if;
end $$;

notify pgrst, 'reload schema';
```

Ambos usuarios leen y editan ambos sueldos (la RLS asume que solo la pareja tiene perfil; si se agrega un tercer usuario, revisa las policies).

## 2. Verificación

```sql
select policyname, cmd from pg_policies where tablename = 'salaries';
-- Esperado: SELECT, INSERT, UPDATE. Ninguna DELETE.

select * from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'salaries';
-- Esperado: 1 fila.
```

Seguridad: con la clave anon y sin sesión, un `select` a `salaries` debe devolver 0 filas o error.

## 3. Prueba manual (dos sesiones, A y B)

1. Antes del SQL: la vista Calculadora muestra el estado "aún no configurada" y la app no falla.
2. Drawer: el orden es Calculadora, Mantenedor, Histórico, Cuentas, Nidito de amor, Super duper; hay 6 puntos de página.
3. Swipe a la derecha desde Mantenedor abre Calculadora; desde Calculadora no hay vista a la izquierda. `/#calculadora` abre la vista directo.
4. A pulsa "Editar sueldos", guarda, y B ve los nuevos sueldos sin recargar.
5. Escribir 100000 en "Monto a repartir" muestra "100.000" con el cursor estable y el reparto por persona.
6. Modo oscuro, teclado numérico en Android y cerrar sesión (la caché de sueldos se borra).
