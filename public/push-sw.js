// Gestione delle notifiche push (caricato dal service worker principale)
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { /* payload non valido */ }
  event.waitUntil(self.registration.showNotification(d.title || 'Phyzx', {
    body: d.body || 'Dati aggiornati',
    icon: self.registration.scope + 'icon-192.png',
    tag: 'phyzx-update',
    renotify: true,
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow(self.registration.scope);
  }));
});

// Condivisione verso Phyzx: il file arriva con una POST, lo teniamo in cache e apriamo l'app, che lo importa.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'POST') return;
  if (!new URL(req.url).pathname.endsWith('/share-target')) return;
  event.respondWith((async () => {
    let ok = false;
    try {
      const fd = await req.formData();
      let text = '';
      for (const v of fd.getAll('file')) { if (v && typeof v !== 'string') { text = await v.text(); break; } }
      if (!text) text = ['text', 'title'].map(k => fd.get(k)).filter(x => typeof x === 'string' && x.includes('\n')).join('\n');
      if (text) {
        const cache = await caches.open('phyzx-share');
        await cache.put('/__phyzx_shared__', new Response(text, { headers: { 'Content-Type': 'text/csv' } }));
        ok = true;
      }
    } catch (e) { /* file non leggibile */ }
    return Response.redirect(self.registration.scope + (ok ? '?shared=1' : '?shared=0'), 303);
  })());
});
