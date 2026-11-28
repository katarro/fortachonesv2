export type StoredSession = 'unknown' | 'yes' | 'no';

// supabase-js guarda la sesion en localStorage bajo `sb-<ref>-auth-token`.
const AUTH_KEY = /^sb-.+-auth-token$/;

/** Detecta sin red si hay una sesion guardada (evita parpadear el login). */
export function readStoredSession(): StoredSession {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && AUTH_KEY.test(key)) return 'yes';
    }
    return 'no';
  } catch {
    return 'unknown';
  }
}

export const subscribeNone = () => () => {};
