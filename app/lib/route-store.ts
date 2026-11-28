import { type Route, ROUTES } from './types';

const listeners = new Set<() => void>();

export function subscribeRoute(cb: () => void) {
  listeners.add(cb);
  window.addEventListener('hashchange', cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('hashchange', cb);
  };
}

export function getRoute(): Route {
  const hash = location.hash.slice(1) as Route;
  return ROUTES.includes(hash) ? hash : 'cuentas';
}

export const getServerRoute = (): Route => 'cuentas';

export function navigateTo(route: Route) {
  location.hash = route;
  listeners.forEach(l => l());
}
