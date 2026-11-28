const KEY = 'fortachones-tema';
const listeners = new Set<() => void>();

export function subscribeTheme(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function getIsDark(): boolean {
  try {
    const saved = localStorage.getItem(KEY);
    return saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export const getServerIsDark = () => false;

export function toggleTheme() {
  const next = !getIsDark();
  try { localStorage.setItem(KEY, next ? 'dark' : 'light'); } catch { /* sin almacenamiento */ }
  document.documentElement.dataset.theme = next ? 'dark' : 'light';
  listeners.forEach(l => l());
}
