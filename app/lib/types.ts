export interface User {
  id: string;
  username: string;
  display_name: string;
  face: 'face-a' | 'face-b';
}

export interface Account {
  id: number;
  name: string;
  active: boolean;
}

export interface Expense {
  id: number;
  account_id: number;
  amount: number;
  date: string;
  month: string;
  author_id: string;
  photo_url: string | null;
}

export interface Task {
  id: number;
  title: string;
  description: string;
  author_id: string;
  done: boolean;
  date: string;
  photo_url: string | null;
  /** Total de comentarios; undefined si la tabla task_comments aun no existe. */
  comment_count?: number;
}

export interface TaskComment {
  id: number;
  task_id: number;
  author_id: string;
  body: string;
  created_at: string;
  /** Solo cliente: comentario optimista aun no confirmado (id temporal negativo). */
  pending?: boolean;
}

export type NotificationType = 'task_created' | 'task_done' | 'expense_created' | 'shopping_added' | 'comment_created' | 'game_invite';

export interface NotificationPayload {
  title: string;
  body: string;
  actor_id: string;
}

export interface Notification {
  id: number;
  recipient_id: string;
  task_id: number | null;
  read: boolean;
  /** null/undefined = fila antigua (tarea creada). */
  type?: NotificationType | null;
  ref_id?: string | null;
  payload?: NotificationPayload | null;
  created_at?: string;
  tasks?: { title: string; date: string; author_id: string } | null;
}

export interface ShoppingItem {
  id: number;
  text: string;
  bought_by_id: string | null;
}

export type Route = 'calculadora' | 'mantenedor' | 'historico' | 'cuentas' | 'nidito' | 'superduper';
export const ROUTES: Route[] = ['calculadora', 'mantenedor', 'historico', 'cuentas', 'nidito', 'superduper'];

export interface SalaryState {
  /** false si la tabla salaries aun no existe. */
  available: boolean;
  byUser: Record<string, number>;
}
