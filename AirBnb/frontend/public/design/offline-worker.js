// Only recover same-origin document navigations. Never cache account pages or replay submissions.
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim())
);
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (
    request.mode !== 'navigate' ||
    new URL(request.url).origin !== self.location.origin
  )
    return;
  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(
          '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · Aashray</title><style>:root{font:100%/1.6 system-ui;background:#ffffff;color:#332329}main{max-width:36rem;margin:12vh auto;padding:2rem;background:#fff8f7;border:1px solid #ef96a6;border-radius:1rem}h1{font:3rem Georgia,serif}a{color:#a61e3a}</style><main><h1>You are offline</h1><p>Reconnect and check My bookings before retrying a reservation or payment.</p><a href="/bookings">My bookings</a> · <a href="/homes">Browse homes</a></main></html>',
          {
            status: 503,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          }
        )
    )
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {}
  const path = typeof data.path === 'string' && /^\/(?![\/\\])/.test(data.path) ? data.path : '/notifications';
  event.waitUntil(
    self.registration.showNotification(String(data.title || 'Aashray'), {
      body: String(data.body || ''),
      icon: '/design/icon.svg',
      data: { path },
    })
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.path) || '/notifications', self.location.origin).href;
  event.waitUntil(self.clients.openWindow(url));
});
