function configureServiceWorker({ cacheName, version, urls, scope, bytes }) {
  const base = new URL(scope);
  const belongs = (url) => {
    const parsed = new URL(url);
    return (
      parsed.origin === base.origin && parsed.pathname.startsWith(base.pathname)
    );
  };
  async function ready() {
    const cache = await caches.open(cacheName);
    for (const url of urls) if (!(await cache.match(url))) return false;
    return true;
  }
  function clientBuild(client) {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => finish(null), 1200);
      const finish = (value) => {
        clearTimeout(timer);
        channel.port1.close();
        channel.port2.close();
        resolve(value);
      };
      channel.port1.onmessage = (event) => finish(event.data?.build || null);
      try {
        client.postMessage({ type: "REQUEST_CLIENT_BUILD" }, [channel.port2]);
      } catch {
        finish(null);
      }
    });
  }
  async function prune() {
    if (!(await ready())) return { removed: 0, reason: "not-ready" };
    if (self.registration.installing || self.registration.waiting)
      return { removed: 0, reason: "update-pending" };
    const clients = (
      await self.clients.matchAll({ type: "window", includeUncontrolled: true })
    ).filter((client) => belongs(client.url));
    const builds = await Promise.all(clients.map(clientBuild));
    if (builds.some((build) => build !== version))
      return { removed: 0, reason: "old-pages" };
    const again = (
      await self.clients.matchAll({ type: "window", includeUncontrolled: true })
    ).filter((client) => belongs(client.url));
    if (
      again.length !== clients.length ||
      again.some((client) => !clients.some((old) => old.id === client.id))
    )
      return { removed: 0, reason: "old-pages" };
    const owned = [];
    for (const name of await caches.keys()) {
      if (!/^karaoke-[a-f0-9]{16}$/.test(name)) continue;
      const keys = await (await caches.open(name)).keys();
      if (
        keys.some((request) => request.url === new URL("main.js", base).href) &&
        keys.every((request) => belongs(request.url))
      )
        owned.push(name);
    }
    // Preserve the active release and two most recently created releases.
    // This also protects a new installation starting during the checks.
    const keep = new Set([cacheName, ...owned.slice(-2)]);
    let removed = 0;
    for (const name of owned) {
      if (keep.has(name)) continue;
      if (self.registration.installing || self.registration.waiting) break;
      if (await caches.delete(name)) removed++;
    }
    return { removed, reason: "complete" };
  }
  let repairing = null;
  async function repair() {
    if (repairing) return repairing;
    repairing = (async () => {
      try {
        const response = await fetch(new URL("version.js", base).href, {
          cache: "reload",
        });
        const source = await response.text();
        const remote = source.match(/APP_BUILD\s*=\s*["']([a-f0-9]{16})/);
        if (!response.ok || remote?.[1] !== version)
          return { ready: false, reason: "new-version" };
        const cache = await caches.open(cacheName);
        for (const url of urls)
          if (!(await cache.match(url))) {
            const asset = await fetch(url, { cache: "reload" });
            if (!asset.ok) throw Error("Asset unavailable");
            await cache.put(url, asset);
          }
        return { ready: await ready(), version };
      } catch {
        return { ready: false, reason: "network" };
      }
    })().finally(() => {
      repairing = null;
    });
    return repairing;
  }
  self.addEventListener("install", (event) =>
    event.waitUntil(
      (async () => {
        const cache = await caches.open(cacheName);
        try {
          for (const url of urls) {
            const response = await fetch(url, { cache: "reload" });
            if (!response.ok) throw Error("Asset unavailable");
            await cache.put(url, response);
          }
        } catch (error) {
          await caches.delete(cacheName);
          throw error;
        }
      })(),
    ),
  );
  self.addEventListener("activate", (event) =>
    event.waitUntil(self.clients.claim()),
  );
  self.addEventListener("message", (event) => {
    if (event.data === "ACTIVATE") {
      self.skipWaiting();
      return;
    }
    if (event.data === "CHECK_READY")
      event.waitUntil(
        (async () => {
          event.ports[0]?.postMessage({ ready: await ready(), version, bytes });
        })(),
      );
    if (event.data === "REPAIR_ASSETS")
      event.waitUntil(
        (async () => event.ports[0]?.postMessage(await repair()))(),
      );
    if (event.data === "PRUNE_ASSETS")
      event.waitUntil(
        (async () => {
          try {
            event.ports[0]?.postMessage(await prune());
          } catch {
            event.ports[0]?.postMessage({ removed: 0, reason: "unavailable" });
          }
        })(),
      );
  });
  self.addEventListener("fetch", (event) => {
    if (event.request.method !== "GET" || !urls.includes(event.request.url))
      return;
    event.respondWith(
      (async () =>
        (await (await caches.open(cacheName)).match(event.request.url)) ||
        fetch(event.request))(),
    );
  });
}
