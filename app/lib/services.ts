import { supabase } from './supabase';
import type { Account, Expense, Notification, NotificationType, ShoppingItem, Task, User } from './types';

// --- Auth ---

export async function signIn(username: string, password: string): Promise<User | null> {
  const email = `${username.toLowerCase().trim()}@fortachones.local`;
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return null;
  return getProfile(data.user.id);
}

export async function signOut() {
  await supabase.auth.signOut();
}

export async function restoreSession(): Promise<{ user: User; allUsers: User[] } | null> {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.user) return null;
  const [user, allUsers] = await Promise.all([getProfile(data.session.user.id), getAllProfiles()]);
  return user ? { user, allUsers } : null;
}

export async function getProfile(userId: string): Promise<User | null> {
  const { data } = await supabase.from('profiles').select('*').eq('id', userId).single();
  return data;
}

export async function getAllProfiles(): Promise<User[]> {
  const { data } = await supabase.from('profiles').select('*');
  return data ?? [];
}

// --- Accounts ---

export async function getAccounts(): Promise<Account[]> {
  const { data, error } = await supabase.from('accounts').select('id, name, active').order('id');
  if (error) throw error;
  return data ?? [];
}

export async function addAccount(name: string): Promise<{ account: Account } | { error: string }> {
  const { data, error } = await supabase
    .from('accounts')
    .insert({ name: name.trim(), active: true })
    .select()
    .single();
  if (error) {
    if (error.code === '23505') return { error: `Ya existe una cuenta llamada "${name}".` };
    return { error: 'No se pudo agregar la cuenta. Intenta de nuevo.' };
  }
  return { account: data };
}

export async function updateAccount(id: number, changes: Partial<Account>): Promise<Account | null> {
  const { data, error } = await supabase.from('accounts').update(changes).eq('id', id).select().single();
  if (error) {
    if (error.code === '23505') return null;
  }
  return data ?? null;
}

export async function deleteAccount(id: number): Promise<boolean> {
  const { error } = await supabase.from('accounts').delete().eq('id', id);
  return !error;
}

// --- Expenses ---

const EXPENSE_LIST_COLUMNS = 'id, account_id, amount, date, month, author_id, photo_url';

export async function getExpenses(months?: string[]): Promise<Expense[]> {
  let query = supabase.from('expenses').select(EXPENSE_LIST_COLUMNS);
  if (months?.length) query = query.in('month', months);
  const { data, error } = await query.order('date', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function getExpenseMonths(): Promise<string[]> {
  const { data, error } = await supabase.from('expenses').select('month');
  if (error) throw error;
  return [...new Set((data ?? []).map(r => r.month as string))].sort();
}

/** Registros por cuenta. Usa la RPC expense_counts_by_account (docs/perf-migrations.md); si no existe, cuenta en cliente. */
export async function getExpenseCountsByAccount(): Promise<Record<number, number>> {
  const counts: Record<number, number> = {};
  const rpc = await supabase.rpc('expense_counts_by_account');
  if (!rpc.error && rpc.data) {
    for (const row of rpc.data as { account_id: number; total: number }[]) counts[row.account_id] = Number(row.total);
    return counts;
  }
  // Fallback: un conteo en BD por cuenta (head: sin descargar filas), en paralelo.
  const { data: accs, error: accErr } = await supabase.from('accounts').select('id');
  if (accErr) throw accErr;
  const results = await Promise.all(
    (accs ?? []).map(async ({ id }) => {
      const { count, error } = await supabase
        .from('expenses')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', id);
      if (error) throw error;
      return [id as number, count ?? 0] as const;
    }),
  );
  for (const [id, count] of results) if (count > 0) counts[id] = count;
  return counts;
}

export async function upsertExpense(params: {
  accountId: number;
  month: string;
  amount: number;
  date: string;
  /** undefined = no tocar la foto existente. */
  photoUrl?: string | null;
  authorId: string;
  existingId?: number;
}): Promise<Expense | null> {
  const record: Record<string, unknown> = {
    account_id: params.accountId,
    month: params.month,
    amount: params.amount,
    date: params.date,
    author_id: params.authorId,
  };
  if (params.photoUrl !== undefined || !params.existingId) record.photo_url = params.photoUrl ?? null;
  if (params.existingId) {
    const { data } = await supabase.from('expenses').update(record).eq('id', params.existingId).select().single();
    return data ?? null;
  }
  const { data } = await supabase.from('expenses').insert(record).select().single();
  return data ?? null;
}

export async function deleteExpense(id: number): Promise<boolean> {
  const { error } = await supabase.from('expenses').delete().eq('id', id);
  return !error;
}

// --- Tasks ---

const TASK_COLUMNS = 'id, title, description, author_id, done, date, photo_url';
const TASK_LIMIT = 200;

export async function getTasks(): Promise<Task[]> {
  const { data, error } = await supabase
    .from('tasks')
    .select(TASK_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(TASK_LIMIT);
  if (error) throw error;
  return data ?? [];
}

export async function addTask(params: {
  title: string;
  description: string;
  photoUrl: string | null;
  authorId: string;
  date: string;
}): Promise<Task | null> {
  const { data } = await supabase
    .from('tasks')
    .insert({
      title: params.title,
      description: params.description,
      photo_url: params.photoUrl,
      author_id: params.authorId,
      date: params.date,
      done: false,
    })
    .select()
    .single();
  return data ?? null;
}

export async function updateTask(
  id: number,
  changes: { title?: string; description?: string; done?: boolean; photo_url?: string | null }
): Promise<Task | null> {
  const { data } = await supabase.from('tasks').update(changes).eq('id', id).select().single();
  return data ?? null;
}

export async function deleteTask(id: number): Promise<boolean> {
  const { error } = await supabase.from('tasks').delete().eq('id', id);
  return !error;
}

// --- Notifications ---

const NOTIFICATION_LIMIT = 30;

export async function getNotifications(recipientId: string): Promise<Notification[]> {
  const run = (columns: string) =>
    supabase
      .from('notifications')
      .select(columns)
      .eq('recipient_id', recipientId)
      .order('created_at', { ascending: false })
      .limit(NOTIFICATION_LIMIT);
  let res = await run('id, recipient_id, task_id, read, type, ref_id, payload, created_at, tasks(title, date, author_id)');
  // Migracion de docs/push-setup.md aun sin aplicar: se usa el esquema antiguo.
  if (res.error) res = await run('id, recipient_id, task_id, read, tasks(title, date, author_id)');
  if (res.error) throw res.error;
  return (res.data ?? []) as unknown as Notification[];
}

export async function getUnreadNotificationCount(recipientId: string): Promise<number> {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('recipient_id', recipientId)
    .eq('read', false);
  if (error) throw error;
  return count ?? 0;
}

export interface NotifyPartnerInput {
  partnerId: string;
  actorId: string;
  type: NotificationType;
  /** Id de la entidad (tarea, gasto, compra). */
  refId: number | string;
  /** Solo para tipos de tarea: habilita abrir la tarea y limpiar al borrarla. */
  taskId?: number;
  title: string;
  body: string;
}

/**
 * Inserta una notificacion para la pareja; el Database Webhook se encarga del push.
 * Nunca lanza ni bloquea: un fallo de notificacion no debe afectar al guardado.
 */
export async function notifyPartner(input: NotifyPartnerInput): Promise<void> {
  try {
    const { error } = await supabase.from('notifications').insert({
      recipient_id: input.partnerId,
      task_id: input.taskId ?? null,
      read: false,
      type: input.type,
      ref_id: String(input.refId),
      payload: { title: input.title, body: input.body, actor_id: input.actorId },
    });
    // Migracion pendiente: la tarea creada sigue notificando con el esquema antiguo.
    if (error && input.type === 'task_created' && input.taskId != null) {
      await supabase.from('notifications').insert({ recipient_id: input.partnerId, task_id: input.taskId, read: false });
    }
  } catch {
    // silencioso
  }
}

export async function markNotificationRead(id: number) {
  await supabase.from('notifications').update({ read: true }).eq('id', id);
}

export async function markAllNotificationsRead(recipientId: string) {
  await supabase.from('notifications').update({ read: true }).eq('recipient_id', recipientId).eq('read', false);
}

export async function deleteNotificationsForTask(taskId: number) {
  await supabase.from('notifications').delete().eq('task_id', taskId);
}

// --- Push ---

export async function savePushSubscription(userId: string, sub: PushSubscriptionJSON, userAgent: string) {
  const p256dh = sub.keys?.p256dh;
  const auth = sub.keys?.auth;
  if (!sub.endpoint || !p256dh || !auth) throw new Error('Suscripcion push invalida');
  const { error } = await supabase.from('push_subscriptions').upsert(
    { user_id: userId, endpoint: sub.endpoint, p256dh, auth, user_agent: userAgent, updated_at: new Date().toISOString() },
    { onConflict: 'endpoint' },
  );
  if (error) throw error;
}

export async function deletePushSubscription(endpoint: string) {
  const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
  if (error) throw error;
}

// --- Shopping ---

export async function getShoppingItems(): Promise<ShoppingItem[]> {
  const { data, error } = await supabase
    .from('shopping_items')
    .select('id, text, bought_by_id')
    .order('created_at');
  if (error) throw error;
  return data ?? [];
}

export async function addShoppingItem(text: string): Promise<ShoppingItem | null> {
  const { data } = await supabase
    .from('shopping_items')
    .insert({ text, bought_by_id: null })
    .select()
    .single();
  return data ?? null;
}

export async function toggleShoppingItem(id: number, userId: string | null): Promise<ShoppingItem | null> {
  const { data } = await supabase
    .from('shopping_items')
    .update({ bought_by_id: userId })
    .eq('id', id)
    .select()
    .single();
  return data ?? null;
}

export async function updateShoppingItem(id: number, text: string): Promise<ShoppingItem | null> {
  const { data } = await supabase
    .from('shopping_items')
    .update({ text })
    .eq('id', id)
    .select()
    .single();
  return data ?? null;
}

export async function deleteShoppingItem(id: number): Promise<boolean> {
  const { error } = await supabase.from('shopping_items').delete().eq('id', id);
  return !error;
}

export async function clearShoppingItems(scope: 'all' | 'bought' | 'pending') {
  if (scope === 'all') {
    await supabase.from('shopping_items').delete().gte('id', 0);
  } else if (scope === 'bought') {
    await supabase.from('shopping_items').delete().not('bought_by_id', 'is', null);
  } else {
    await supabase.from('shopping_items').delete().is('bought_by_id', null);
  }
}
