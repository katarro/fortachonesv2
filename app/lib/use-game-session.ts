'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { User } from './types';
import { getAllProfiles, restoreSession } from './services';
import { readStoredSession, subscribeNone, type StoredSession } from './session';

export interface GameSession {
  /** checking: aun no se sabe (skeleton); in: hay usuario; out: mostrar login. */
  status: 'checking' | 'in' | 'out';
  user: User | null;
  partner: User | null;
  /** Para LoginView: carga los perfiles y entra con el usuario que inicio sesion. */
  login: (profile: User) => Promise<void>;
}

const serverStoredSession = (): StoredSession => 'unknown';

/** Sesion para rutas fuera de `app/page.tsx`: misma deteccion sin parpadeo de login que la SPA. */
export function useGameSession(): GameSession {
  const stored = useSyncExternalStore(subscribeNone, readStoredSession, serverStoredSession);
  const [user, setUser] = useState<User | null>(null);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    restoreSession()
      .catch(() => null)
      .then(session => {
        if (cancelled) return;
        if (session) {
          setUser(session.user);
          setAllUsers(session.allUsers);
        }
        setChecked(true);
      });
    return () => { cancelled = true; };
  }, []);

  const login = useCallback(async (profile: User) => {
    const profiles = await getAllProfiles();
    setAllUsers(profiles);
    setUser(profile);
  }, []);

  const status: GameSession['status'] = user ? 'in' : (checked || stored === 'no') ? 'out' : 'checking';
  const partner = user ? (allUsers.find(u => u.id !== user.id) ?? null) : null;
  return { status, user, partner, login };
}
