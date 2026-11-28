// Solo servidor: usa SUPABASE_SERVICE_ROLE_KEY. Nunca importar desde componentes cliente.
import * as webpush from 'web-push';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  /** Vista a abrir al tocar (el SW la usa con la ventana ya abierta). */
  route: 'nidito' | 'cuentas' | 'superduper' | null;
  taskId: number | null;
  /** 'comments' = al abrir la tarea enfoca la caja de comentarios. */
  focus?: 'comments';
}

export class PushConfigError extends Error {}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new PushConfigError(`Falta la variable de entorno ${name}`);
  return value;
}

/** Cliente service-role: ignora RLS, solo para uso en servidor. */
export function getAdminClient(): SupabaseClient {
  return createClient(requireEnv('NEXT_PUBLIC_SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const MAX_BODY = 200;

/** Push de tarea creada (filas antiguas, type null): el texto se arma desde la tarea. */
export function buildPayload(authorName: string, title: string, taskId: number): PushPayload {
  return {
    title: 'Nidito de amor',
    body: `${authorName} agregó ${title}`,
    url: `/?task=${taskId}#nidito`,
    tag: `task-${taskId}`,
    route: 'nidito',
    taskId,
  };
}

/**
 * Push para tipos nuevos: el cuerpo viene del payload de la fila; el titulo, la URL y el tag los decide el servidor
 * segun el tipo (nunca se confia en una URL enviada por el cliente).
 */
export function buildTypedPayload(
  type: 'task_done' | 'expense_created' | 'shopping_added' | 'comment_created' | 'game_invite',
  refId: string,
  taskId: number | null,
  body: string,
): PushPayload {
  const text = body.slice(0, MAX_BODY);
  switch (type) {
    case 'task_done':
      return {
        title: 'Nidito de amor', body: text, route: 'nidito', taskId,
        url: taskId != null ? `/?task=${taskId}#nidito` : '/#nidito',
        tag: `task-${taskId ?? refId}`, // colapsa con "tarea creada" de la misma tarea
      };
    case 'comment_created':
      return {
        title: 'Nidito de amor', body: text, route: 'nidito', taskId, focus: 'comments',
        url: taskId != null ? `/?task=${taskId}&focus=comments#nidito` : '/#nidito',
        tag: `comments-${taskId ?? refId}`, // colapsa varios comentarios de la misma tarea; no pisa `task-<id>`
      };
    case 'expense_created':
      return { title: 'Cuentas', body: text, route: 'cuentas', taskId: null, url: '/#cuentas', tag: `expense-${refId}` };
    case 'shopping_added':
      // Tag unico: varias altas seguidas se reemplazan en una sola notificacion.
      return { title: 'Super duper', body: text, route: 'superduper', taskId: null, url: '/#superduper', tag: 'shopping' };
    case 'game_invite':
      // Ruta real fuera de la SPA de hash: no hay vista que abrir por mensaje, el SW navega a la URL.
      return { title: 'Carrera de toques', body: text, route: null, taskId: null, url: '/juego-1', tag: 'game-invite' };
  }
}

export interface SendResult {
  sent: number;
  removed: number;
  failed: number;
  total: number;
}

export async function sendToUser(db: SupabaseClient, userId: string, payload: PushPayload): Promise<SendResult> {
  webpush.setVapidDetails(
    requireEnv('VAPID_SUBJECT'),
    requireEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY'),
    requireEnv('VAPID_PRIVATE_KEY'),
  );
  const { data, error } = await db
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth')
    .eq('user_id', userId);
  if (error) throw error;
  const subs = data ?? [];
  const body = JSON.stringify(payload);
  const results = await Promise.allSettled(
    subs.map(s =>
      webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
        TTL: 86400,
        urgency: 'high',
      }),
    ),
  );
  const gone: string[] = [];
  let sent = 0;
  let failed = 0;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') { sent++; return; }
    const status = (r.reason as { statusCode?: number })?.statusCode;
    if (status === 404 || status === 410) gone.push(subs[i].endpoint);
    else failed++;
  });
  if (gone.length > 0) await db.from('push_subscriptions').delete().in('endpoint', gone);
  return { sent, removed: gone.length, failed, total: subs.length };
}
