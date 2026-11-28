# Carrera de toques (`/juego-1`)

Juego para dos: gana el primero en llegar a la meta de toques (configurable en el lobby, 5 a 500, por defecto 60). No hay tiempo límite: la partida solo termina cuando alguien llega a la meta. Si ambos llegan casi a la vez, gana el menor tiempo interno de llegada (ms desde el inicio, reloj sincronizado); empate solo si son exactamente iguales. Es una ruta real de Next (`app/juego-1/page.tsx`), fuera de la SPA de hash: no está en `ROUTES`, swipe ni puntos de paginación. Se abre desde el menú lateral ("Carrera de toques"); "volver" regresa a `/` + la vista guardada en `sessionStorage['fortachones-return']` (o `#cuentas`).

Funciona sin cambios en la base de datos: usa Supabase Realtime (Presence + Broadcast) en el canal `game:juego-1`. El marcador es solo de la sesión (en memoria): se pierde al salir.

## Cómo probar con 2 dispositivos

1. Cada persona entra con su propio usuario (dos celulares, o un navegador normal + una ventana de incógnito).
2. Abrir el menú > "Carrera de toques" en ambos. Debe aparecer "{pareja} está aquí".
3. En el lobby cualquiera cambia la meta (−/+, campo numérico o 10/30/60/100); el otro celular debe ver el mismo valor. Al pulsar "Listo" (cualquiera) la meta se bloquea; al cancelar ambos "Listo" se desbloquea. Probar con una meta chica (10): puede ganarse en menos de 2 s.
4. Ambos pulsan "Listo". Empieza la cuenta 3-2-1 y ambos juegan con la misma meta; las barras se calculan contra ella.
5. Al terminar, ambos deben ver el mismo ganador (o empate). Quien pierde ve su carita triste (la del modal "No me dejes... Yo Te Amo") y "Perdiste" / "{nombre} perdió"; el ganador ve su cara normal. Un empate no muestra carita triste. "Revancha" vuelve al lobby (probar 3+ veces seguidas).
6. Cancelaciones a probar: cerrar la pestaña del otro a media partida, mandar la app a segundo plano en la cuenta y jugando, modo avión 2 s.
7. En desarrollo con `next dev` abierto por IP de la red local (http) todo funciona, pero sin HTTPS no hay `crypto.randomUUID` (hay un respaldo) ni Wake Lock (se ignora).

## Meta de toques y protocolo

- Mensaje `target` (Broadcast): `{ userId, value, seq, by }`. Gana el `seq` mayor; con `seq` igual, el menor `by` (mismo criterio en ambos celulares). Cada cambio propio incrementa `seq`; se reenvía al entrar el otro jugador y al cancelar "Listo" (con `seq` nuevo, para converger si un cambio se cruzó con el bloqueo).
- El anfitrión incluye la meta en `start` (`{ gameId, startAtHost, target }`); ambos juegan con esa. Se acota a [5, 500] en cada recepción.
- La última meta usada se guarda en `localStorage['fortachones-meta-toques']` (solo conveniencia; si falla se usa 60).
- Sin tiempo límite se conservan los cortes de seguridad: desconexión del rival, app en segundo plano y 3 s esperando el `final` del rival (`timeout`). No se muestra tiempo restante.
- `final` se valida: `finishMs` finito, entre `(meta-1) × 20 ms` y 1 h, y `count` igual a la meta. El umbral fijo de 2 s se eliminó (una meta pequeña puede ganarse en menos).
- Precisión del desempate: los dos `finishMs` se miden en relojes distintos alineados por la sincronización (error típico de pocos ms); en diferencias menores a eso el resultado puede ser arbitrario pero ambos celulares ven el mismo.

## Límites y notas

- Realtime plan Free: ≈100 mensajes/s por proyecto. El juego envía ≤20 msg/s (cada cliente manda su total acumulado como máximo cada 100 ms).
- El canal es público (no `private`): basta con estar autenticado; con 2 usuarios no es un riesgo práctico. No hay anti-trampa en servidor (solo validaciones básicas en el cliente).
- Si la partida se corta (desconexión, pestaña en segundo plano) se cancela; no se reanuda.
- iOS: sin `navigator.vibrate`; Wake Lock solo desde iOS 16.4.

## Invitación por push (`game_invite`)

El botón "Invitar a {pareja}" (lobby, solo si la pareja no está en línea; espera de 60 s entre invitaciones) inserta una fila en `notifications` con `type = 'game_invite'` (mismo flujo que el resto de eventos: ver `docs/push-setup.md`). El webhook existente llama a `/api/push/notify`, que envía el push con URL `/juego-1`. No requiere variables nuevas.

**Verificar (no ejecutado por el agente):** que `notifications.type` no tenga un CHECK que rechace `game_invite`. En el repo `type` se documenta como `text` sin restricción (`docs/push-setup.md`), pero la base real no se pudo consultar. Para comprobarlo en el SQL editor:

```sql
select conname, pg_get_constraintdef(oid)
from pg_constraint
where conrelid = 'public.notifications'::regclass and contype = 'c';
```

Si aparece un CHECK sobre `type`, hay que ampliarlo (ajusta el nombre y la lista a lo que devuelva la consulta):

```sql
alter table public.notifications drop constraint <nombre_del_check>;
alter table public.notifications add constraint <nombre_del_check>
  check (type is null or type in ('task_created','task_done','expense_created','shopping_added','comment_created','game_invite'));
```

Sin esa ampliación (si existiera el CHECK) el insert falla en silencio (`notifyPartner` no lanza) y la invitación no llega.

## Marcador histórico (v2, NO ejecutar)

Borrador por si más adelante se quiere guardar el historial. Escribiría solo el anfitrión (el menor `id`) al terminar cada partida.

```sql
create table if not exists public.game_scores (
  id bigint generated always as identity primary key,
  game text not null default 'juego-1',
  played_at timestamptz not null default now(),
  winner_id uuid references auth.users(id),   -- null = empate
  loser_id uuid references auth.users(id),
  winner_count int not null,
  loser_count int not null,
  winner_ms int,                              -- null si nadie llegó a la meta
  tie boolean not null default false
);
alter table public.game_scores enable row level security;
create policy "game_scores_select" on public.game_scores
  for select to authenticated using (true);
create policy "game_scores_insert" on public.game_scores
  for insert to authenticated with check ((select auth.uid()) is not null);
```

## Verificación de la lógica

`node scripts/check-tap-race.mjs` prueba sin red las reglas puras (`app/lib/tap-race.ts`, `app/lib/clock-sync.ts`): ganador, reducer, anfitrión y sincronización de reloj.
