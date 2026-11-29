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
          '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · Stays</title><style>:root{font:100%/1.6 system-ui;background:#91132e;color:#fff4f5}main{max-width:36rem;margin:12vh auto;padding:2rem;background:#76142d;border:1px solid #ef96a6;border-radius:1rem}h1{font:3rem Georgia,serif}a{color:#ffe1e5}@media(prefers-color-scheme:dark){:root{background:#330916}main{background:#501024}}</style><main><h1>You are offline</h1><p>Reconnect and check My bookings before retrying a reservation or payment.</p><a href="/bookings">My bookings</a> · <a href="/homes">Browse homes</a></main></html>',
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
