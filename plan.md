# Plan: Juego "Carrera de toques" en `/juego-1`

## 1. Alcance y supuestos
- Entra: ruta real `app/juego-1/` (fuera de la SPA de hash), enlace en el drawer, botón volver, juego simultáneo de 2 por Supabase Realtime (Presence + Broadcast), lógica pura + script node, invitación por push `game_invite` (fase 3, separable), ajuste de `sw.js` para rutas reales.
- No entra: tabla `game_scores` (v2, ver §7), sonido, >2 jugadores, varias salas, reanudar una partida cortada, anti-trampa en servidor, refactor de `page.tsx`.
- Supuestos (verificar): `notifications.type` es `text` sin CHECK (docs/push-setup.md solo hace `add column type text`); si hay CHECK, el implementer lo anota en `docs/game-setup.md` (sin ejecutar SQL). Canal Realtime público (no `private`), basta con estar autenticado. Node 24 (type stripping) para el script. Límite Realtime plan Free ≈100 msg/s por proyecto: el diseño usa ≤20 msg/s.
- Hechos del código: `layout.tsx` solo pone `Providers` (QueryClient + Toast); `AppShell`, `IconSprite`, la sesión (`restoreSession`), el tema (`data-theme` lo aplica un efecto de AppShell) y el registro del SW viven en `app/page.tsx`. En `/juego-1` hay que montar `IconSprite`, aplicar el tema y resolver la sesión por cuenta propia.

## 2. Archivos
Crear:
- `app/juego-1/page.tsx` (Server Component): `export const metadata` (title "Carrera de toques · Fortachones", description). Renderiza `<TapRaceRoute/>`. Sin datos dinámicos: se prerenderiza (cacheComponents).
- `app/components/game/TapRaceRoute.tsx` ('use client'): `IconSprite`, efecto de tema (`getIsDark/subscribeTheme`, igual que AppShell), `dynamic(() => import('./TapRaceView'), { ssr:false, loading: TapRaceSkeleton })` (mismo patrón que las vistas de `page.tsx`; `ssr:false` no se permite en Server Components).
- `app/components/game/TapRaceView.tsx`: guard de sesión + pantallas (lobby, cuenta, juego, resultado). Usa `useGameSession` y `useTapRace`.
- `app/components/game/RaceLane.tsx`: barra de progreso con avatar grande (`svg.avatar[data-user]` + `<use href="#face-x">`), nombre y contador.
- `app/components/Skeletons.tsx` (modificar): `TapRaceSkeleton` con `.sk-block/.sk-line` (topbar, 2 carriles, zona de toque).
- `app/lib/tap-race.ts` (puro, sin imports de valor): constantes, tipos, `reducer`, `decideWinner`, `progressPct`, `pickHost`.
- `app/lib/clock-sync.ts` (puro): `offsetFromSample`, `bestOffset`, `toLocalTime`.
- `app/lib/use-tap-race.ts` ('use client'): canal, Presence, Broadcast, throttle, timers, wake lock, visibilidad. Única pieza con efectos.
- `app/lib/use-game-session.ts`: `readStoredSession` + `restoreSession` → `{ status:'checking'|'in'|'out', user, partner }`.
- `scripts/check-tap-race.mjs`: asserts sobre `tap-race.ts` y `clock-sync.ts`.
- `docs/game-setup.md`: cómo probar con 2 dispositivos, límites Realtime, SQL opcional `game_scores` (v2, no ejecutar).
Modificar:
- `app/components/AppShell.tsx`: enlace "Carrera de toques" en el drawer (bloque aparte bajo `.drawer-nav`, sin `data-tab`), cierre del dialog incluyendo ese enlace; fase 3: `NOTIF_SECTION.game_invite = 'Juego'` y en `handleNotifClick` `router.push('/juego-1')`.
- `app/globals.css`: estilos `.race-*` con tokens existentes (`--red`, `--purple`, `--*-soft`, `--surface`, `--line`).
- `public/sw.js`, `app/lib/types.ts`, `app/lib/push-server.ts`, `app/api/push/notify/route.ts`: fase 3 (§4.4).
- NO tocar `ROUTES`, `route-store.ts`, page-dots ni el swipe.

## 3. Interfaces y contratos
- `tap-race.ts`: `TARGET = 60`, `MAX_MS = 15000`, `COUNTDOWN_MS = 3000`, `LEAD_MS = 600` (margen para que llegue `start`), `SEND_EVERY_MS = 100`.
- `type Phase = 'connecting'|'lobby'|'countdown'|'playing'|'finishing'|'result'|'aborted'`.
- `interface PlayerState { id: string; online: boolean; ready: boolean; count: number; seq: number; finishMs: number | null; final: boolean }`.
- `interface GameState { phase: Phase; gameId: string | null; me: PlayerState; peer: PlayerState; startAtLocal: number | null; winner: 'me'|'peer'|'tie'|null; abortReason: 'peer_left'|'hidden'|'timeout'|null; session: { me: number; peer: number; ties: number } }`.
- `type GameEvent = presence{peerOnline} | ready{who,ready} | start{gameId,startAtLocal} | tick{now} | tap{now} | progress{gameId,count,seq} | final{who,gameId,count,finishMs} | abort{reason} | rematch`.
- `reducer(s, e): GameState` puro; ignora eventos de otro `gameId`; `progress` solo aplica si `seq > peer.seq` y `count >= peer.count` (idempotente, tolera duplicados/desorden); `tap` solo en `playing` y si `count < TARGET`; al llegar a TARGET fija `finishMs = now - startAtLocal`.
- `decideWinner(a:{count,finishMs}, b:{count,finishMs})`: ambos con `finishMs` → menor gana (igual → `tie`); solo uno → ese; ninguno → más toques; iguales → `tie`. Puro y simétrico: ambos clientes calculan lo mismo con los dos `final`.
- `pickHost(ids: string[])`: menor `id` lexicográfico (determinista, sin negociación).
- `clock-sync.ts`: `offsetFromSample(t0, tHost, t1) → { offset: tHost - (t0+t1)/2, rtt: t1 - t0 }`; `bestOffset(samples)` = offset del menor rtt; `toLocalTime(hostTs, offset) = hostTs - offset`.
- Canal: `supabase.channel('game:juego-1', { config: { broadcast: { self:false }, presence: { key: user.id } } })`. Eventos broadcast: `ready{userId,ready}`, `ping{id,t0}`, `pong{id,t0,tHost}`, `start{gameId,startAtHost,target,maxMs}`, `progress{gameId,userId,count,seq}`, `final{gameId,userId,count,finishMs}`, `abort{gameId,reason}`, `rematch{userId}`. `gameId = crypto.randomUUID()` generado por el host.
- `useTapRace(user, partner) → { state, tap(), setReady(b), rematch(), leave() }`.
- `useGameSession() → { status, user, partner }` (partner = `allUsers.find(u => u.id !== user.id)`).

## 4. Diseño
4.1 Rutas/navegación
- Drawer: `<Link href="/juego-1">` (next/link, navegación cliente: conserva QueryClient y toasts). Antes de navegar guarda `sessionStorage['fortachones-return'] = location.hash` (try/catch).
- Volver: botón `.icon-btn` con `#i-left` en una topbar propia (mismas clases `.topbar .inner .brand`) → `Link href={'/' + (hash guardado || '#cuentas')}`. El botón atrás del navegador funciona por historial. `getRoute()` lee el hash al montar `/`.
- Guard: `storedSession==='no'` o `restoreSession` null → renderizar `LoginView` en la misma ruta (`onLogin` → `getAllProfiles` y seguir), sin redirect (evita perder el destino). Con `'yes'` se muestra skeleton hasta tener user, sin parpadeo de login.
- Sin partner (perfil faltante) → mensaje vacío + volver.
4.2 Tiempo real (protocolo)
- Lobby: Presence `track({ userId, name })`; `presence sync` → `peerOnline`. Texto "Esperando a {partner}…" / "{partner} está aquí". Botón "Listo" (toggle) broadcast `ready`; al recibir `sync` el cliente re-emite su `ready` (quien llega tarde lo ve).
- Reloj: al haber ambos online, el no-host hace 5 `ping` (cada 150 ms), el host responde `pong` con `Date.now()`; se toma `bestOffset`. Se repite antes de cada partida.
- Inicio: ambos listos → solo el host emite `start{startAtHost = Date.now() + LEAD_MS + COUNTDOWN_MS}`; host y guest convierten a `startAtLocal` (el host con offset 0). Cuenta 3-2-1 dibujada desde `startAtLocal - now` con `requestAnimationFrame` (no setInterval). Tras `start` se usa `performance.now()` anclado (`startPerf = performance.now() + (startAtLocal - Date.now())`) para que cambios de hora del sistema no afecten.
- Ronda: meta 60 toques con tope 15 s. Toque → `dispatch(tap)` inmediato (UI optimista). Throttle: cada 100 ms, si `count` cambió, envía `progress{count, seq++}` (≤10 msg/s por cliente, total ≤20 msg/s). Se envía el total, no deltas.
- Fin: al llegar a meta o a `MAX_MS`, cada cliente emite `final` y lo reenvía cada 400 ms hasta recibir el `final` del otro (máx. 8). Ambos calculan `decideWinner` con los dos `final` (autoridad compartida, sin host: mismo input → mismo resultado). Si a los 3 s tras el fin falta el `final` del otro → `aborted('timeout')`.
- Revancha: `rematch` → vuelve a lobby con `ready=false` y nuevo `gameId`; marcador de sesión en memoria (`session`).
- Desconexión: Presence `leave` del peer en `countdown/playing/finishing` → `aborted('peer_left')` + toast; en lobby solo cambia el texto. Reconexión → lobby (no se reanuda). `visibilitychange: hidden` durante la partida → `abort{reason:'hidden'}` (los timers en segundo plano se congelan). Estado `CHANNEL_ERROR/TIMED_OUT` → fase `connecting` con reintento del propio cliente.
- Anti-trampa básico: ignorar `progress` con `count > TARGET` o salto >30 en 100 ms; ignorar `final` con `finishMs < 2000`.
- Batería: canal solo montado en `/juego-1`; rAF solo en countdown/playing; `removeChannel` al desmontar.
4.3 UX
- Móvil-first: topbar (volver, "Carrera de toques"), `.band` con el estado y marcador de sesión, dos `RaceLane` (yo arriba), zona de toque grande (`button.race-pad`, ≥45 vh) con el contador, overlay de cuenta regresiva (`aria-live="assertive"`), resultado con avatar ganador, "Revancha" (`.btn`) y "Salir" (`.btn-ghost`).
- Zona de toque: `touch-action: manipulation; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; -webkit-tap-highlight-color: transparent`; handler en `onPointerDown` con `preventDefault()` (no `click`: menos latencia y sin doble conteo); multi-touch permitido (cada pointerdown cuenta). Contenedor del juego `overscroll-behavior: none` y sin scroll durante `playing`.
- `navigator.vibrate?.(8)` opcional en cada toque (desactivable con un switch guardado en localStorage); vibración larga al ganar. Sin sonido.
- Wake lock: `navigator.wakeLock?.request('screen')` en countdown, se libera en result/abort/desmontaje; se re-pide al volver visible.
- A11y: la zona es un `<button>` con `aria-label="Tocar"`; barras con `role="progressbar" aria-valuenow/max`; resultado en `aria-live="polite"`. Teclado: Espacio/Enter cuenta (útil para pruebas en escritorio).
- Oscuro: solo tokens; `prefers-reduced-motion` desactiva animaciones de barra/escala (el ancho cambia sin transición).
4.4 Push `game_invite` (fase 3, recomendado en v1)
- Botón "Invitar a {partner}" en el lobby cuando el peer no está online (cooldown 60 s) → `notifyPartner({ type:'game_invite', refId: Date.now(), title:'Carrera de toques', body:'{nombre} te invita a jugar' })`.
- `types.ts`: añadir `'game_invite'` a `NotificationType`. `route.ts`: añadir a `TYPED`. `push-server.ts`: `PushPayload.route` admite `null` y case `game_invite` → `{ url:'/juego-1', route:null, tag:'game-invite' }`.
- `sw.js` notificationclick: si el cliente existente no está en `/` o el `url` destino no es `/` (pathname distinto), usar `existing.navigate(url)` y luego `focus()`; si no, el `postMessage` actual. Esto también arregla tocar una push de tarea con la ventana en `/juego-1` (hoy nadie escucha el mensaje ahí).
- AppShell: sección "Juego" y navegación con `useRouter().push('/juego-1')`.

## 5. SOLID
- SRP: reglas (reducer/winner/clock) puras; transporte en el hook; UI solo pinta. Testeable sin red.
- OCP: nuevas reglas (otro modo) = nuevas constantes/criterio en `tap-race.ts`, sin tocar el transporte.
- DIP: la vista depende de la interfaz de `useTapRace`, no de Supabase.
- No se toca `ROUTES` ni el swipe: el juego no altera el contrato de la SPA.

## 6. Orden de implementación
1. `tap-race.ts` + `clock-sync.ts` + `scripts/check-tap-race.mjs` (verde).
2. Ruta: `page.tsx`, `TapRaceRoute`, skeleton, `useGameSession`, guard con LoginView, topbar volver.
3. Enlace en el drawer + `sessionStorage` de retorno.
4. `useTapRace`: Presence/lobby → ready → reloj → start/cuenta → progress → final → revancha → abort.
5. UI de juego, CSS `.race-*`, vibración, wake lock, reduced-motion.
6. Fase 3: `game_invite` (types, push-server, route.ts, sw.js, AppShell). `docs/game-setup.md`.
7. `npx tsc --noEmit`, `npm run lint`, `npm run build`, `node scripts/check-tap-race.mjs`.

## 7. Decisiones abiertas (recomendación por defecto)
- Criterio: primero a 60 toques, tope 15 s (si nadie llega gana el de más toques). Cumple "llenar la barra" y acota la duración (~8-10 s a 6-7 toques/s).
- Marcador histórico: NO en v1 (marcador de sesión en memoria). Requiere tabla + RLS + decidir quién escribe (sería el host). SQL borrador en docs para v2.
- Push de invitación: SÍ, como último paso independiente (poco código, reutiliza todo el pipeline).
- Sonido: NO (autoplay, latencia en móviles). Vibración: SÍ, opcional.
- Sala única `game:juego-1` (solo hay una pareja).

## 8. Criterios de aceptación
- `/juego-1` carga con skeleton y sin parpadeo de login si hay sesión; sin sesión muestra LoginView.
- El drawer muestra el enlace; no aparece en page-dots, swipe ni `ROUTES`; "Volver" regresa al hash previo.
- Con 2 dispositivos: lobby refleja presencia, la cuenta regresiva termina con ≤150 ms de diferencia, las barras del rival se actualizan ~10 veces/s, ambos ven el mismo ganador/empate.
- Peer sale a media partida → abort con aviso en ≤5 s. Revancha funciona 3+ veces seguidas.
- Push de tarea con la ventana en `/juego-1` abre la tarea; push `game_invite` abre `/juego-1`.
- tsc, lint, build y script en verde; build lista `/juego-1` como estática.

## 9. Casos de prueba
- Script (lógica pura): `decideWinner` (ambos meta, menor `finishMs`; mismo `finishMs` → tie; uno solo meta; ninguno, más toques; iguales → tie; simetría a/b); reducer: `tap` fuera de `playing` no cuenta, no supera TARGET, `progress` duplicado/desordenado (seq menor) se ignora, `gameId` ajeno se ignora, `peer_left` en playing → aborted, en lobby no; `rematch` resetea counts y conserva `session`; `pickHost` estable; `bestOffset` elige menor rtt; `toLocalTime` con offset ±.
- API `/api/push/notify` (fase 3): feliz `game_invite` → sent; 400 sin `payload.body`; 401 secreto erróneo; self → skipped; sin suscripciones → skipped; 500 sin VAPID. (404 no aplica a tipos con payload.)
- UI/hooks manual: dos navegadores (normal + incógnito, cada uno un usuario) y dos celulares en la misma red y en 4G; pestaña a segundo plano en countdown y en playing; modo avión 2 s; doble toque rápido no hace zoom; scroll bloqueado; oscuro/claro; reduced-motion; teclado.
- Bordes: ambos pulsan "Listo" a la vez (solo el host emite start); host se va antes del start; relojes desfasados minutos (offset lo corrige); cambio de hora del sistema durante la partida.

## 10. Riesgos y deuda
- Latencia/relojes: offset por RTT/2 asume simetría (error típico 10-50 ms); aceptable para un juego de pareja. Monitorear empates "falsos".
- Throttling en segundo plano: por eso se aborta en `hidden`.
- Realtime: cuotas Free (msg/s, conexiones); 20 msg/s está holgado. Canal público: cualquiera autenticado podría unirse (solo hay 2 usuarios).
- iOS: sin `navigator.vibrate`; wake lock solo iOS 16.4+.
- Deuda (solo anotar): lógica de sesión duplicada entre `page.tsx` y `useGameSession`; tema aplicado solo por AppShell (no hay script de tema en layout → posible flash en carga directa); `PushPayload.route` acoplado a vistas hash; `sw.js` hoy no navega si la ventana está en otra ruta.
