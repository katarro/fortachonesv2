import { savePushSubscription, deletePushSubscription } from './services';

export type PushState = 'unsupported' | 'default' | 'denied' | 'subscribed' | 'unsubscribed';

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  } catch {
    return null;
  }
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function getSubscription(): Promise<PushSubscription | null> {
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    return (await reg?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

export async function getPushState(): Promise<PushState> {
  if (!isPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await getSubscription();
  if (sub && Notification.permission === 'granted') return 'subscribed';
  return Notification.permission === 'granted' ? 'unsubscribed' : 'default';
}

/** Debe llamarse desde un gesto del usuario (click): pide el permiso de notificaciones. */
export async function subscribePush(userId: string): Promise<PushState> {
  if (!isPushSupported()) return 'unsupported';
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!publicKey) throw new Error('Falta NEXT_PUBLIC_VAPID_PUBLIC_KEY');
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'default';
  const reg = (await registerServiceWorker()) ? await navigator.serviceWorker.ready : null;
  if (!reg) throw new Error('No se pudo registrar el service worker');
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));
  await savePushSubscription(userId, sub.toJSON(), navigator.userAgent);
  return 'subscribed';
}

export async function unsubscribePush(): Promise<void> {
  if (!isPushSupported()) return;
  const sub = await getSubscription();
  if (!sub) return;
  try {
    await deletePushSubscription(sub.endpoint);
  } finally {
    await sub.unsubscribe().catch(() => false);
  }
}

/** Si ya hay suscripcion y permiso, la reasocia al usuario actual (rotacion de endpoint / cambio de usuario). */
export async function resyncPush(userId: string): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  const sub = await getSubscription();
  if (sub) await savePushSubscription(userId, sub.toJSON(), navigator.userAgent);
}
