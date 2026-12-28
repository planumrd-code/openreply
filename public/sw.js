// Shows notifications and opens the right conversation when one is tapped.
// It deliberately caches nothing, so the panel is always the current version.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Still show something: iOS revokes permission after silent pushes.
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "OpenReply", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: data.tag,
      renotify: Boolean(data.tag),
      data: { url: data.url || "/inbox" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/inbox", self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window" });
      for (const client of windows) {
        try {
          await client.focus();
          await client.navigate(url.href);
          return;
        } catch {
          // Not every browser lets a worker reuse a window; open one instead.
        }
      }
      await self.clients.openWindow(url.href);
    })()
  );
});
