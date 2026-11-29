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
          '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · Stays</title><main><h1>You are offline</h1><p>Reconnect and check My bookings before retrying a reservation or payment.</p><a href="/bookings">My bookings</a> · <a href="/homes">Browse homes</a></main></html>',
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
