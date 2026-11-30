/* CONNEXUS Web Push service worker */
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text() || 'Incoming call' }; }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visibleClient = windows.find((client) => client.visibilityState === 'visible');
    if (visibleClient) {
      visibleClient.postMessage({ type: 'connexus-push', payload });
      return;
    }
    await self.registration.showNotification(payload.title || 'Incoming call on CONNEXUS', {
      body: payload.body || 'Someone is calling you.',
      icon: '/favicon.ico',
      badge: '/favicon.ico',
      tag: payload.tag || 'connexus-incoming-call',
      renotify: true,
      requireInteraction: true,
      vibrate: [250, 150, 250, 150, 500],
      data: { url: payload.url || '/dashboard', caller: payload.caller || '' },
      actions: [
        { action: 'open', title: 'Open CONNEXUS' },
        { action: 'dismiss', title: 'Dismiss' }
      ]
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  const targetUrl = new URL(event.notification.data?.url || '/dashboard', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(targetUrl);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
