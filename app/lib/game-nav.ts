import { ROUTES, type Route } from './types';

// El juego vive en una ruta real (/juego-1), fuera de la SPA de hash: se recuerda la vista para el boton "volver".
const RETURN_KEY = 'fortachones-return';
const DEFAULT_RETURN = '#cuentas';

/** Guarda el hash actual (vista de la SPA) antes de salir hacia el juego. */
export function saveReturnHash() {
  try {
    sessionStorage.setItem(RETURN_KEY, location.hash);
  } catch {
    // sin almacenamiento: se vuelve a #cuentas
  }
}

/** Destino de "volver": `/` + el hash guardado (solo vistas validas) o #cuentas. */
export function getReturnHref(): string {
  try {
    const hash = sessionStorage.getItem(RETURN_KEY) ?? '';
    if (ROUTES.includes(hash.slice(1) as Route)) return `/${hash}`;
  } catch {
    // ignorar
  }
  return `/${DEFAULT_RETURN}`;
}

export const getServerReturnHref = () => `/${DEFAULT_RETURN}`;
