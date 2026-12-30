// Rumors service worker: shows the weekly notification. It doesn't cache pages or intercept requests.
self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data.json(); } catch { /* show the default text */ }
  event.waitUntil(self.registration.showNotification(m.title || 'This week in Toronto', {
    body: m.body || 'New stories are up on Rumors.',
    icon: '/icon-512.png',
    tag: 'weekly',
    data: { url: m.url || '/' },
    actions: [{ action: 'settings', title: 'Notification settings' }],
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.action === 'settings' ? '/notifications' : event.notification.data?.url || '/', self.location.origin);
  event.waitUntil(self.clients.openWindow(url.origin === self.location.origin ? url.href : '/'));
});

// The browser replaced its push address: tell the server, so notifications keep arriving.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const { key } = await (await fetch('/api/notifications/key')).json();
    const sub = event.newSubscription || await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await fetch('/api/notifications/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub }),
    });
  })());
});
