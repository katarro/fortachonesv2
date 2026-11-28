# Plan: Calculadora de gastos proporcional al sueldo

## 1. Alcance y supuestos
- Entra: vista `calculadora` (a la izquierda de Mantenedor), sueldos compartidos en Supabase (`salaries`), modal "Editar sueldos", input reactivo "Monto a repartir" con reparto exacto en pesos, Realtime de sueldos, `docs/calculator-setup.md`, script de verificación numérica.
- No entra: historial de sueldos, guardar los repartos calculados, push/notificaciones de cambios de sueldo (dato sensible; no se notifica), más de 2 personas.
- Supuestos: solo existen 2 perfiles (`fortachon`, `fortachona`) y son los únicos usuarios autenticados; `profiles.id = auth.users.id` (uuid, ver docs/comments-setup.md). No hay CLAUDE.md ni suite de tests; Node 24 ejecuta `.ts` sin build (type stripping).
- **Discrepancia del ejemplo**: 1.500.000 / 2.700.000 = 55,56 %, no 55 %. El reparto exacto de 100.000 es 55.556 / 44.444. El ejemplo del usuario (55.000 / 45.000) solo sale si el % se redondea a entero antes de repartir. Por defecto se sigue el ejemplo (D1), con una constante para cambiarlo.
- Árbol de trabajo con cambios sin commitear (feature comentarios): no revertir ni reformatear esos archivos.

## 2. Navegación
- Orden final de `ROUTES` (types.ts): `calculadora, mantenedor, historico, cuentas, nidito, superduper`. Ruta por defecto sigue `cuentas`.
- `route-store.ts`, swipe de AppShell, page-dots y el mensaje `navigate` del SW usan `ROUTES` y no se tocan: el swipe a la derecha desde Mantenedor abre Calculadora; `/#calculadora` funciona como enlace directo.
- AppShell: agregar `['calculadora','Calculadora']` como primer ítem de la lista del drawer (está escrita a mano, no deriva de ROUTES).
- page.tsx: `dynamic(() => import('./components/views/CalculadoraView'), { ssr:false, loading: () => <BillGridSkeleton count={2} title="Calculadora" /> })` y su rama en el `ROUTES.map` (`user`, `allUsers`, `isActive`, `showToast`).
- Ícono: no se agrega. El drawer no usa íconos; los avatares `face-a`/`face-b` del sprite cubren las tarjetas.

## 3. Datos (recomendado: tabla `salaries`)
- Tabla en Supabase: ambos celulares ven lo mismo, se protege con RLS y tiene Realtime. Columna en `profiles`: depende de una RLS de profiles que no está en el repo y expone el sueldo en cada `select('*')` de perfiles (getAllProfiles), así que se descarta. localStorage: no se sincroniza entre los dos celulares, así que se descarta.
- Permisos: ambos leen y editan ambos sueldos (D2), porque el modal edita los dos. Se guarda `updated_by` para saber quién cambió cada uno.
- SQL idempotente para `docs/calculator-setup.md` (incluir también la verificación con `pg_policies` y `pg_publication_tables` y la prueba manual, igual que comments-setup.md):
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
-- Sin policy DELETE. Variante D2 "cada uno el suyo": agregar `and user_id = (select auth.uid())` en insert/update.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'public' and tablename = 'salaries') then
    alter publication supabase_realtime add table public.salaries;
  end if;
end $$;
notify pgrst, 'reload schema';
```
- Fallback: si el error es `PGRST205` o `42P01` (la tabla no existe), `getSalaries` devuelve `{ available:false, byUser:{} }` y la vista muestra un estado vacío sin romperse. Cualquier otro error se lanza y la vista muestra el error con "Reintentar".

## 4. Contratos
- `types.ts`: `Route` + `'calculadora'`; `interface SalaryState { available: boolean; byUser: Record<string, number> }`.
- `services.ts`: `getSalaries(): Promise<SalaryState>` (select `user_id, amount`); `saveSalaries(entries: {userId: string; amount: number}[], actorId: string): Promise<void>`, que hace `upsert` con `onConflict:'user_id'`, `updated_by: actorId` y `updated_at` ISO, y lanza si hay error. Validar antes: entero, 0 ≤ amount ≤ 999.999.999.
- `queries.ts`: `keys.salaries = ['salaries']`, `salariesOptions`, `useSalaries(enabled)`, `setSalariesCache(qc, fn)`, y `prefetchQuery(salariesOptions)` en `prefetchAllViews`.
- `realtime.ts`: `useSalariesRealtime(enabled)` con canal `'salaries'`. Cada evento invalida `keys.salaries` (son 2 filas, no hace falta merge fino); también revalida al reconectar y al volver a la pestaña, igual que shopping. Se monta en page.tsx.
- `app/lib/split.ts` (sin imports, para poder ejecutarlo con node):
  `export const PERCENT_DECIMALS: number | null = 0` (null = proporción exacta);
  `export interface Share { id: string; salary: number; percent: number; amount: number }`;
  `export function splitProportional(amount: number, salaries: {id: string; salary: number}[], percentDecimals = PERCENT_DECIMALS): Share[] | null`.
  - Devuelve null si la suma de sueldos es 0. amount ≤ 0 o NaN se trata como 0. Cálculo interno con BigInt (evita perder precisión con montos grandes).
  - Si `percentDecimals` es un número: los % se redondean por mayor resto para que sumen exactamente 100. El monto se reparte con esos % y el residuo en pesos va por mayor resto. Si es null: el monto se reparte directo por sueldo, también por mayor resto.
  - Empates: gana el sueldo mayor y, si sigue el empate, el orden de entrada. Invariante: la suma de los `amount` es exactamente el monto.
- `format.ts`: `Format.thousands(n)` con `Intl.NumberFormat('es-CL', { maximumFractionDigits:0, useGrouping:'always' })`, que da "1.500" y "1.500.000". `parseAmountInput(text, maxDigits = 12): number | null` corta en la primera coma, quita todo lo que no sea dígito (`$`, `.`, `-`, espacios), recorta a `maxDigits` y devuelve null si queda vacío.
- `AmountInput.tsx`: input controlado `{ id, value: number|null, onChange(n|null), maxDigits, label?, ...aria }`, con `type="text" inputMode="numeric" autoComplete="off" enterKeyHint="done"`. Muestra el valor formateado en cada tecla y repone el cursor contando dígitos para que no salte al final.
- `SalaryModal.tsx`: `{ users: User[]; salaries: Record<string,number>; actor: User; onClose(): void; showToast(m): void }`. Usa `<dialog>` + `.modal-form` + `.modal-actions` igual que ShopEditModal: una fila con avatar y un AmountInput (máx. 9 dígitos) por persona, Cancelar/Guardar, botón deshabilitado y "Guardando…" mientras guarda. Optimista: aplica `setSalariesCache` y llama `saveSalaries`. Si falla, revierte, muestra un toast y deja el modal abierto. Si funciona, muestra "Sueldos actualizados" y cierra. Se carga con `dynamic` y se agrega a WarmUp.

## 5. UX de CalculadoraView (memo, mismo patrón que SuperduperView)
- Banda: `h1` "Calculadora" y `band-note` "Total sueldos $2.700.000", o "Sin sueldos aún" si no hay.
- Panel 1 "Monto a repartir" (`.panel narrow`): `.field` con AmountInput (máx. 12 dígitos). Debajo, `.bill-grid` con 2 `.bill` (`div`, no botón) por persona: avatar en `bill-media data-user`, `bill-name` con el nombre, `bill-amount` con `Format.money(parte)` y `bill-by` con "55 % del total". Abajo, el hint "Suman $100.000". El cálculo corre en cada tecla, sin botón.
- Panel 2 "Sueldos": `panel-head` con h2 y `btn btn-ghost` "Editar sueldos" (deshabilitado si `available=false`), 2 filas avatar + nombre + `Format.money(sueldo)` + %, y el total.
- Personas: `allUsers` ordenados `fortachon`, `fortachona`. Mientras no haya perfiles o la query esté pendiente, se muestra `BillGridSkeleton count=2`.
- Estados:
  - Sin tabla: `.empty` "La calculadora aún no está configurada" y sueldos en $0.
  - Ambos sueldos en 0: `.empty` "Ingresa los sueldos para calcular" con el botón de editar.
  - Monto vacío: las tarjetas muestran $0.
  - Un sueldo en 0: esa persona paga 0 (0 %) y la otra el 100 %.
  - Error: `.form-error` con un botón "Reintentar" que hace `refetch`.
- % visible: entero por defecto (D1), formateado como "55 %" con `Intl` es-CL.
- Accesibilidad: label visible en cada input; resultados en `aria-live="polite"`; foco al primer input al abrir el modal; `enterKeyHint`. Los inputs ya están excluidos del swipe con mouse (`MOUSE_IGNORE`).
- CSS: reutilizar clases existentes. Solo se permite agregar 1 o 2 reglas `.calc-*` en globals.css (fila del total, separación) con los tokens actuales, sin tocar reglas existentes.

## 6. Archivos y orden de implementación
1. `app/lib/split.ts` + funciones nuevas en `format.ts` + `scripts/check-split.mjs`, que importa `../app/lib/split.ts` y `../app/lib/format.ts`, usa `node:assert` y se ejecuta con `node scripts/check-split.mjs`.
2. `docs/calculator-setup.md` (SQL de la sección 3, verificación y prueba manual).
3. types.ts → services.ts → queries.ts (con prefetch) → realtime.ts.
4. `AmountInput.tsx` → `SalaryModal.tsx` → `views/CalculadoraView.tsx`.
5. Integración: page.tsx (dynamic, rama de render, `useSalariesRealtime`), AppShell (ítem del drawer), WarmUp (`import('./SalaryModal')`), globals.css (mínimo).

## 7. Criterios de aceptación y pruebas
- `npx tsc --noEmit`, `npm run lint`, `npm run build` y `node scripts/check-split.mjs` pasan sin errores.
- Casos de `splitProportional` (orden `[fortachon, fortachona]`):
  1. 1.500.000 / 1.200.000, 100.000 → 55 % / 45 %, 55.000 / 45.000. Con null: 55.556 / 44.444.
  2. Mismos sueldos, monto 1 → 1 / 0.
  3. 1.000.000 / 1.000.000, monto 101 → 51 / 50 (empate: gana el orden de entrada).
  4. 101 / 99 (50,5 % / 49,5 %) → % 51 / 49 (gana el sueldo mayor).
  5. 1 / 2 → % 33 / 67 (suman 100).
  6. 0 / 1.000.000, monto 50.000 → 0 / 50.000, 0 % / 100 %.
  7. 0 / 0 → null.
  8. Monto 0, negativo o NaN → 0 / 0.
  9. Monto 999.999.999.999 → la suma es exacta.
  10. En todos los casos la suma de las partes es igual al monto.
- Casos de `parseAmountInput` y `thousands`: "1.500.000" → 1500000; "$ 1.500.000" → 1500000; "-500" → 500; "007" → 7; "1500,75" → 1500; "" y "abc" → null; 13 dígitos → se recortan a 12; `thousands(1500)` = "1.500"; `thousands(0)` = "0".
- Pruebas manuales con dos sesiones (A y B):
  - El orden del drawer y los 6 puntos de página son correctos.
  - Swipe a la derecha desde Mantenedor abre Calculadora y desde Calculadora no hay vista más a la izquierda.
  - `/#calculadora` abre la vista directo.
  - A edita los sueldos y B los ve sin recargar.
  - Escribir 100000 muestra "100.000" con el cursor estable y 55.000 / 45.000.
  - Antes del SQL la vista muestra el estado vacío y la app no falla.
  - Modo oscuro, teclado numérico en Android y logout (`qc.clear` borra los sueldos de la cache).
- Seguridad (no ejecutado por el planner): con la clave anon y sin sesión, `select` a `salaries` devuelve 0 filas o error.

## 8. Riesgos y deuda
- El redondeo del % a entero se desvía hasta 0,5 % del monto frente a la proporción exacta. Se informa al usuario (D1).
- Que `useGrouping:'always'` llegue a todos los navegadores: es soportado en navegadores modernos y Node 24. Si no, el texto cae a "1500", lo que solo afecta lo visual.
- La RLS depende de que solo la pareja tenga perfil. Si se agrega un tercer usuario, hay que revisar las policies.
- Hay caché de sueldos en memoria (React Query, sin persistencia): aceptable.
- Deuda detectada (sin abordar): la lista del drawer está duplicada respecto de ROUTES; no existe una suite de tests.

## 9. Decisiones abiertas (valor por defecto entre paréntesis)
- D1. ¿El % se redondea a entero antes de repartir, como en el ejemplo (55.000 / 45.000)? (Sí, `PERCENT_DECIMALS=0`; la alternativa exacta da 55.556 / 44.444.) ¿Mostrar decimales en el %? (No.)
- D2. ¿Quién edita qué sueldo? (Ambos editan ambos y se registra `updated_by`; la alternativa es "cada uno el suyo", ver nota en el SQL.)
- D3. ¿Guardar historial de sueldos? (No; `updated_at` basta.)
- D4. ¿Redondear a pesos sin decimales? (Sí, CLP entero, y la suma de las partes es exactamente el monto.)
- D5. ¿Notificar cambios de sueldo? (No, es un dato sensible.)
