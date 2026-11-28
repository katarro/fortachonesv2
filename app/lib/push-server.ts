// Solo servidor: usa SUPABASE_SERVICE_ROLE_KEY. Nunca importar desde componentes cliente.
import * as webpush from 'web-push';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  taskId: number;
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

export function buildPayload(authorName: string, title: string, taskId: number): PushPayload {
  return {
    title: 'Nidito de amor',
    body: `${authorName} agregó ${title}`,
    url: `/?task=${taskId}#nidito`,
    tag: `task-${taskId}`,
    taskId,
  };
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
