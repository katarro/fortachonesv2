// Sincronizacion de reloj tipo NTP (pura, sin imports).
// t0 = envio del ping (reloj local), tHost = reloj del anfitrion al responder, t1 = llegada del pong (reloj local).

export interface ClockSample {
  /** Diferencia (reloj del anfitrion - reloj local), asumiendo trayecto simetrico. */
  offset: number;
  rtt: number;
}

export function offsetFromSample(t0: number, tHost: number, t1: number): ClockSample {
  return { offset: tHost - (t0 + t1) / 2, rtt: t1 - t0 };
}

/** Offset de la muestra con menor RTT (la menos distorsionada por la red); null si no hay muestras. */
export function bestOffset(samples: ClockSample[]): number | null {
  let best: ClockSample | null = null;
  for (const s of samples) {
    // RTT negativo (Date.now retrocedio) o no finito: muestra inutil, no puede "ganar" por tener el menor RTT.
    if (!Number.isFinite(s.rtt) || !Number.isFinite(s.offset) || s.rtt < 0) continue;
    if (best === null || s.rtt < best.rtt) best = s;
  }
  return best === null ? null : best.offset;
}

/** Convierte un instante del reloj del anfitrion al reloj local. */
export function toLocalTime(hostTs: number, offset: number): number {
  return hostTs - offset;
}
