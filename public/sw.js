// Service worker de Web Push. Solo presenta notificaciones y navega al tocarlas (sin cache/offline).

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Fortachones';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'fortachones',
    renotify: true,
    data: { url: data.url || '/', taskId: data.taskId ?? null, route: data.route ?? null, focus: data.focus ?? null },
  };
  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach(c => c.postMessage({ type: 'push-received' }));
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const { url, taskId, route, focus } = event.notification.data || {};
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = clients.find(c => new URL(c.url).origin === self.location.origin);
    if (existing) {
      // La app hash-SPA solo escucha mensajes en "/". Si la ventana esta en otra ruta (p. ej. /juego-1) o el destino
      // es otra ruta, se navega a la URL completa (la SPA lee ?task=... al montar).
      const target = new URL(url || '/', self.location.origin);
      if (new URL(existing.url).pathname !== target.pathname) {
        try {
          const navigated = await existing.navigate(target.href);
          await (navigated || existing).focus();
          return;
        } catch {
          await self.clients.openWindow(target.href);
          return;
        }
      }
      await existing.focus();
      if (taskId != null) existing.postMessage({ type: 'open-task', taskId, focus });
      else if (route) existing.postMessage({ type: 'navigate', route });
      return;
    }
    await self.clients.openWindow(url || '/');
  })());
});
