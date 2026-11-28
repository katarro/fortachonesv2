'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';

const ToastContext = createContext<(msg: string) => void>(() => {});

/** Aisla el estado del toast: al mostrarse solo se re-renderiza este componente, no la app. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<{ msg: string; key: number } | null>(null);
  const showToast = useCallback((msg: string) => setToast({ msg, key: Date.now() }), []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      {toast && <div className="toast" role="status" aria-live="polite">{toast.msg}</div>}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
