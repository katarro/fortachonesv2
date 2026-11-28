import { timingSafeEqual } from 'node:crypto';
import { buildPayload, buildTypedPayload, getAdminClient, PushConfigError, sendToUser } from '../../../lib/push-server';

type TypedNotificationType = 'task_done' | 'expense_created' | 'shopping_added' | 'comment_created' | 'game_invite';
const TYPED = ['task_done', 'expense_created', 'shopping_added', 'comment_created', 'game_invite'] as const;
const isTyped = (t: unknown): t is TypedNotificationType => (TYPED as readonly unknown[]).includes(t);

interface NotificationRecord {
  id: number;
  recipient_id: string;
  /** null en tipos que no son de tarea. */
  task_id: number | null;
  read: boolean;
  /** null/ausente o 'task_created' = comportamiento original (tarea creada). */
  type?: string | null;
  ref_id?: string | null;
  payload?: { title?: string; body?: string; actor_id?: string } | null;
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
  if (typeof r !== 'object' || r === null) return false;
  if (typeof r.recipient_id !== 'string' || r.recipient_id.length === 0) return false;
  const type = r.type ?? null;
  if (type === null || type === 'task_created') {
    return typeof r.task_id === 'number' && Number.isFinite(r.task_id);
  }
  if (typeof type !== 'string') return false;
  if (!isTyped(type)) return true; // tipo desconocido: se ignora (skipped: unknown_type)
  const p = r.payload as Record<string, unknown> | null | undefined;
  return (
    typeof p === 'object' && p !== null &&
    typeof p.body === 'string' && p.body.length > 0 &&
    typeof p.actor_id === 'string' && p.actor_id.length > 0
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

    const record = body.record;
    const recipientId = record.recipient_id;
    const db = getAdminClient();
    let payload;

    if (!record.type || record.type === 'task_created') {
      const taskId = record.task_id as number;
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
      payload = buildPayload(author?.display_name ?? 'Tu pareja', task.title, taskId);
    } else if (isTyped(record.type)) {
      // El texto ya viene resuelto en el payload de la fila: no depende de task_id ni de otra tabla.
      if (record.payload?.actor_id === recipientId) return Response.json({ skipped: 'self' });
      payload = buildTypedPayload(record.type, String(record.ref_id ?? record.id), record.task_id ?? null, record.payload?.body ?? '');
    } else {
      return Response.json({ skipped: 'unknown_type' });
    }

    const result = await sendToUser(db, recipientId, payload);
    if (result.total === 0) return Response.json({ skipped: 'no_subscriptions' });
    return Response.json({ sent: result.sent, removed: result.removed, failed: result.failed });
  } catch (err) {
    const message = err instanceof PushConfigError ? err.message : 'Error interno al enviar la notificacion';
    console.error('[push/notify]', err instanceof Error ? err.message : err);
    return Response.json({ error: message }, { status: 500 });
  }
}
