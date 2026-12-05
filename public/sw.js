// TonInsider's service worker: only there for push notifications (src/lib/webPush.ts). It shows what the site
// sends ({title, body, article}) and opens the post on a click. Nothing is cached or intercepted.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let notice = {};
  try { notice = event.data ? event.data.json() : {}; } catch {}
  const article = Number.isInteger(notice.article) ? notice.article : undefined;
  event.waitUntil(self.registration.showNotification(notice.title || "TonInsider", {
    body: notice.body || "",
    icon: "/brand/apple-touch-icon.png",
    // The same post again (corrected) replaces its notification.
    tag: article ? `article-${article}` : undefined,
    data: { url: article ? `/artikel/${article}/` : "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    // A tab of ours that is open goes there; else a new one.
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const tab = tabs.find((t) => "focus" in t);
    if (tab) { await tab.focus(); if ("navigate" in tab) await tab.navigate(url).catch(() => {}); return; }
    await self.clients.openWindow(url);
  })());
});
