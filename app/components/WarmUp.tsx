'use client';

import { useEffect, useRef } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { prefetchAllViews } from '../lib/queries';

/** Ejecuta `cb` cuando el navegador esta ocioso (fallback a setTimeout). Devuelve la funcion de cancelacion. */
function whenIdle(cb: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(cb, { timeout: 3000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(cb, 1200);
  return () => clearTimeout(id);
}

/**
 * Cuando la vista activa termino de cargar y el navegador esta ocioso, precarga los datos y el codigo
 * de las demas vistas/modales para que cambiar de vista sea instantaneo. Una sola vez por sesion.
 */
export default function WarmUp({ enabled, onWarm }: { enabled: boolean; onWarm: () => void }) {
  const qc = useQueryClient();
  const fetching = useIsFetching();
  const done = useRef(false);

  useEffect(() => {
    if (!enabled) { done.current = false; return; }
    if (done.current || fetching > 0) return;
    return whenIdle(() => {
      done.current = true;
      onWarm();
      void prefetchAllViews(qc);
      void import('./ExpenseModal');
      void import('./ExpenseDetailModal');
      void import('./TaskModals');
      void import('./ShopModals');
      void import('./SalaryModal');
    });
  }, [enabled, fetching, qc, onWarm]);

  return null;
}
