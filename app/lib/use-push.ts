'use client';

import { useCallback, useEffect, useState } from 'react';
import type { User } from './types';
import { getPushState, resyncPush, subscribePush, unsubscribePush, type PushState } from './push';

export function usePush(user: User | null) {
  const [state, setState] = useState<PushState>('unsupported');
  const [busy, setBusy] = useState(false);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      try {
        await resyncPush(userId);
        const s = await getPushState();
        if (!cancelled) setState(s);
      } catch {
        // push es opcional: nunca debe romper la app
      }
    })();
    return () => { cancelled = true; };
  }, [userId]);

  const enable = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!userId) return { ok: false };
    setBusy(true);
    try {
      const next = await subscribePush(userId);
      setState(next);
      return { ok: next === 'subscribed' };
    } catch (err) {
      console.error('[push] enable failed', err);
      setState(await getPushState().catch(() => 'unsupported' as PushState));
      const e = err as { message?: string } | null;
      return { ok: false, error: e?.message || String(err) };
    } finally {
      setBusy(false);
    }
  }, [userId]);

  const disable = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    try {
      await unsubscribePush();
      setState(await getPushState());
      return true;
    } catch {
      setState(await getPushState().catch(() => 'unsupported' as PushState));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, busy, enable, disable };
}
