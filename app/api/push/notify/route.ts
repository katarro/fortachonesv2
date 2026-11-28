import { timingSafeEqual } from 'node:crypto';
import { buildPayload, getAdminClient, PushConfigError, sendToUser } from '../../../lib/push-server';

interface NotificationRecord {
  id: number;
  recipient_id: string;
  task_id: number;
  read: boolean;
}

interface WebhookBody {
  type: string;
  table?: string;
  record?: NotificationRecord;
}

function isWebhookBody(value: unknown): value is WebhookBody {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.type !== 'string') return false;
  if (v.type !== 'INSERT') return true; // se ignora mas adelante (skipped: not_insert)
  const r = v.record as Record<string, unknown> | null | undefined;
  return (
    typeof r === 'object' && r !== null &&
    typeof r.recipient_id === 'string' && r.recipient_id.length > 0 &&
    typeof r.task_id === 'number' && Number.isFinite(r.task_id)
  );
}

function secretMatches(received: string | null, expected: string): boolean {
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  try {
    const expected = process.env.PUSH_WEBHOOK_SECRET;
    if (!expected) throw new PushConfigError('Falta la variable de entorno PUSH_WEBHOOK_SECRET');
    if (!secretMatches(request.headers.get('x-webhook-secret'), expected)) {
      return Response.json({ error: 'No autorizado' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: 'JSON invalido' }, { status: 400 });
    }
    if (!isWebhookBody(body)) {
      return Response.json({ error: 'Cuerpo invalido' }, { status: 400 });
    }
    if (body.type !== 'INSERT' || body.table !== 'notifications' || !body.record) {
      return Response.json({ skipped: 'not_insert' });
    }

    const { recipient_id: recipientId, task_id: taskId } = body.record;
    const db = getAdminClient();

    const { data: task, error: taskError } = await db
      .from('tasks')
      .select('title, author_id')
      .eq('id', taskId)
      .maybeSingle();
    if (taskError) throw taskError;
    if (!task) return Response.json({ error: 'Tarea no encontrada' }, { status: 404 });
    if (task.author_id === recipientId) return Response.json({ skipped: 'self' });

    const { data: author, error: authorError } = await db
      .from('profiles')
      .select('display_name')
      .eq('id', task.author_id)
      .maybeSingle();
    if (authorError) throw authorError;

    const result = await sendToUser(db, recipientId, buildPayload(author?.display_name ?? 'Tu pareja', task.title, taskId));
    if (result.total === 0) return Response.json({ skipped: 'no_subscriptions' });
    return Response.json({ sent: result.sent, removed: result.removed, failed: result.failed });
  } catch (err) {
    const message = err instanceof PushConfigError ? err.message : 'Error interno al enviar la notificacion';
    console.error('[push/notify]', err instanceof Error ? err.message : err);
    return Response.json({ error: message }, { status: 500 });
  }
}
