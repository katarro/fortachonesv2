import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import type { Account, Expense, SalaryState, ShoppingItem, Task, TaskComment } from './types';
import {
  getAccounts, getExpenses, getExpenseMonths, getExpenseCountsByAccount,
  getTasks, getShoppingItems, getTaskComments, getSalaries,
} from './services';
import { CHART_MONTHS, Format, lastMonths } from './format';

export const keys = {
  accounts: ['accounts'] as const,
  expenses: (months?: string[]) => ['expenses', months ? [...months].sort() : null] as const,
  expenseMonths: ['expense-months'] as const,
  expenseCounts: ['expense-counts'] as const,
  tasks: ['tasks'] as const,
  shopping: ['shopping'] as const,
  salaries: ['salaries'] as const,
  taskComments: (taskId: number) => ['task-comments', taskId] as const,
  notifications: (userId: string) => ['notifications', userId] as const,
  unread: (userId: string) => ['notifications-unread', userId] as const,
};

// Opciones compartidas por las vistas y por el prefetch: mismas keys y fetchers.
export const accountsOptions = queryOptions({ queryKey: keys.accounts, queryFn: getAccounts });
export const expensesOptions = (months: string[] | undefined) =>
  queryOptions({ queryKey: keys.expenses(months), queryFn: () => getExpenses(months) });
export const expenseMonthsOptions = queryOptions({ queryKey: keys.expenseMonths, queryFn: getExpenseMonths });
export const expenseCountsOptions = queryOptions({ queryKey: keys.expenseCounts, queryFn: getExpenseCountsByAccount });
export const tasksOptions = queryOptions({ queryKey: keys.tasks, queryFn: getTasks });
export const shoppingOptions = queryOptions({ queryKey: keys.shopping, queryFn: getShoppingItems });
export const salariesOptions = queryOptions({ queryKey: keys.salaries, queryFn: getSalaries });
export const taskCommentsOptions = (taskId: number) =>
  queryOptions({ queryKey: keys.taskComments(taskId), queryFn: () => getTaskComments(taskId) });

// `enabled` = la vista esta activa: se carga al entrar y se revalida en segundo plano al volver.
export const useAccounts = (enabled: boolean) => useQuery({ ...accountsOptions, enabled });

export const useExpenses = (months: string[] | undefined, enabled: boolean) =>
  useQuery({ ...expensesOptions(months), enabled, placeholderData: prev => prev });

export const useExpenseMonths = (enabled: boolean) => useQuery({ ...expenseMonthsOptions, enabled });

export const useExpenseCounts = (enabled: boolean) => useQuery({ ...expenseCountsOptions, enabled });

export const useTasks = (enabled: boolean) => useQuery({ ...tasksOptions, enabled });

export const useShoppingItems = (enabled: boolean) => useQuery({ ...shoppingOptions, enabled });

export const useSalaries = (enabled: boolean) => useQuery({ ...salariesOptions, enabled });

// Con taskId null la consulta queda inactiva (detalle cerrado).
export const useTaskComments = (taskId: number | null) =>
  useQuery({ ...taskCommentsOptions(taskId ?? -1), enabled: taskId != null });

/**
 * Precarga los datos de todas las vistas. Lo que ya esta en cache fresco o en vuelo no se repite
 * (React Query deduplica por key). Los meses coinciden con los que piden Cuentas e Historico por defecto.
 */
export function prefetchAllViews(qc: QueryClient) {
  return Promise.allSettled([
    qc.prefetchQuery(accountsOptions),
    qc.prefetchQuery(expensesOptions([Format.monthKey(new Date())])),
    qc.prefetchQuery(expensesOptions(lastMonths(CHART_MONTHS))),
    qc.prefetchQuery(expenseMonthsOptions),
    qc.prefetchQuery(expenseCountsOptions),
    qc.prefetchQuery(tasksOptions),
    qc.prefetchQuery(shoppingOptions),
    qc.prefetchQuery(salariesOptions),
  ]);
}

/* ---- Helpers de cache (mutaciones sin refetch completo) ---- */

export function upsertExpenseInCache(qc: QueryClient, expense: Expense) {
  for (const [key, old] of qc.getQueriesData<Expense[]>({ queryKey: ['expenses'] })) {
    if (!old) continue;
    const months = key[1] as string[] | null;
    if (months && !months.includes(expense.month)) continue;
    const next = old.some(e => e.id === expense.id)
      ? old.map(e => (e.id === expense.id ? expense : e))
      : [...old, expense];
    qc.setQueryData(key, next.sort((a, b) => b.date.localeCompare(a.date)));
  }
  qc.setQueryData<string[]>(keys.expenseMonths, old =>
    old && !old.includes(expense.month) ? [...old, expense.month].sort() : old);
  qc.invalidateQueries({ queryKey: keys.expenseCounts });
}

export function removeExpenseFromCache(qc: QueryClient, id: number) {
  qc.setQueriesData<Expense[]>({ queryKey: ['expenses'] }, old => old?.filter(e => e.id !== id));
  qc.invalidateQueries({ queryKey: keys.expenseCounts });
}

export const setAccountsCache = (qc: QueryClient, fn: (old: Account[]) => Account[]) =>
  qc.setQueryData<Account[]>(keys.accounts, old => (old ? fn(old) : old));

export const setTasksCache = (qc: QueryClient, fn: (old: Task[]) => Task[]) =>
  qc.setQueryData<Task[]>(keys.tasks, old => (old ? fn(old) : old));

export const setShoppingCache = (qc: QueryClient, fn: (old: ShoppingItem[]) => ShoppingItem[]) =>
  qc.setQueryData<ShoppingItem[]>(keys.shopping, old => (old ? fn(old) : old));

export const setSalariesCache = (qc: QueryClient, fn: (old: SalaryState) => SalaryState) =>
  qc.setQueryData<SalaryState>(keys.salaries, old => (old ? fn(old) : old));

export const setCommentsCache = (qc: QueryClient, taskId: number, fn: (old: TaskComment[]) => TaskComment[]) =>
  qc.setQueryData<TaskComment[]>(keys.taskComments(taskId), old => (old ? fn(old) : old));

/** Ajusta el contador de comentarios de la tarjeta (nunca baja de 0). */
export const bumpCommentCount = (qc: QueryClient, taskId: number, delta: number) =>
  setTasksCache(qc, old =>
    old.map(t => (t.id === taskId ? { ...t, comment_count: Math.max(0, (t.comment_count ?? 0) + delta) } : t)));
