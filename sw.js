// Service worker: lets the app open with no signal once it has been opened with signal.
// Change CACHE_NAME whenever any app file changes, so phones pick up the new build.
const CACHE_NAME = 'ahcd-productivity-b5-6';
const SHELL = ['./', './index.html', './app.js', './lang.js', './tools.js', './glossary.js', './flow.js', './plan.js', './board.js', './norms.js', './live.js', './config.js', './supabase.js', './manifest.json', './icon-192.png', './icon-512.png', './logo.png'];
const RUNTIME = ['https://cdn.sheetjs.com/'];   // Excel tool: kept after its first use

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => Promise.all(SHELL.map((u) =>
    fetch(u, { cache: 'reload' }).then((r) => { if(!r.ok) throw new Error(u + ' ' + r.status); return c.put(u, r); })
  ))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  // Data always comes live from Supabase; never cached here.
  if(url.origin !== location.origin && !RUNTIME.some((p) => req.url.startsWith(p))) return;
  if(req.mode === 'navigate'){
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  // App files: answer from the phone at once, refresh in the background.
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => {
    const net = fetch(req).then((r) => { if(r.ok){ const copy = r.clone(); caches.open(CACHE_NAME).then((c) => c.put(req, copy)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});

// Tapping the daily reminder opens the app (or brings it to the front).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => 'focus' in x);
    return c ? c.focus() : self.clients.openWindow((e.notification.data && e.notification.data.url) || './');
  }));
});
