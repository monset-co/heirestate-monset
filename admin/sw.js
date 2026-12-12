// The admin's service worker, as the Monset dashboard's: vite.admin.config.js fills in VERSION and
// ASSETS at build and emits it as /sw.js. It keeps the app's own files for opening fast and offline,
// and never touches Supabase or /api (other origin, or the Worker), so data is always live.
const VERSION = "__VERSION__";
const ASSETS = __ASSETS__;
const CACHE = `heir-admin-${VERSION}`;

self.addEventListener("install", (e) => {
  // an install that fails leaves no empty cache behind to be kept in place of the real last one
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).catch((err) => caches.delete(CACHE).then(() => Promise.reject(err))));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      // the last version's files are kept one deploy longer: a tab still open on it can load its next
      // page from them, instead of reloading mid-edit; the "new version" toast offers the reload
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).slice(0, -1).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// a push notification from the admin Worker (admin/worker/push.js): { title, body, url }
self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data?.json() ?? {};
  } catch {
    m = { body: e.data?.text() }; // not JSON: still a notification, never Chrome's "updated in the background"
  }
  e.waitUntil(self.registration.showNotification(m.title ?? "Heir Estates", { body: m.body, icon: "/icon-192.png", badge: "/icon-192.png", data: { url: m.url ?? "/" } }));
});

// tapped: bring the app forward on that page, or open it
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let url = new URL(e.notification.data?.url ?? "/", location.origin);
  url = url.origin === location.origin ? url.href : `${location.origin}/`; // only ever into the admin
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => w.url.startsWith(location.origin));
      return win ? win.navigate(url).then((w) => (w ?? win).focus()).catch(() => self.clients.openWindow(url)) : self.clients.openWindow(url);
    })
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // pages: network first, so a deploy shows at once; the kept shell when offline, or when the network
  // hasn't answered in 3 s (a weak signal shouldn't hold the app on its splash)
  if (req.mode === "navigate") {
    // this version's shell, never the kept last one's (caches.match alone looks in the oldest first)
    // "/", not "/index.html": Cloudflare redirects that one, and a kept redirect can't answer a page load
    const shell = () => caches.open(CACHE).then((c) => c.match("/")).catch(() => undefined);
    e.respondWith(
      new Promise((done) => {
        const slow = setTimeout(() => shell().then((hit) => hit && done(hit)), 3000);
        fetch(req).then(
          (res) => (clearTimeout(slow), done(res)),
          () => (clearTimeout(slow), shell().then((hit) => done(hit ?? Response.error())))
        );
      })
    );
    return;
  }
  // hashed files never change: kept copy first, this version's before the last one's (that one only
  // serves a tab still open on it); one not kept at install is kept on first use
  e.respondWith(
    caches
      .match(req, { cacheName: CACHE })
      .then((hit) => hit ?? caches.match(req))
      .then(
      (hit) =>
        hit ??
        fetch(req).then((res) => {
          // a file gone since a deploy comes back as the app's page (200, text/html): not kept as it
          if (res.ok && url.pathname.startsWith("/assets/") && !res.headers.get("content-type")?.includes("text/html")) {
            const copy = res.clone();
            e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
          }
          return res;
        })
    )
  );
});
