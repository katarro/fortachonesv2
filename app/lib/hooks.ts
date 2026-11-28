import { useState } from 'react';

/** Pasa a true la primera vez que `value` es true y ya no vuelve a false (monta modales perezosos una vez). */
export function useEver(value: boolean): boolean {
  const [ever, setEver] = useState(value);
  if (value && !ever) setEver(true);
  return ever;
}
