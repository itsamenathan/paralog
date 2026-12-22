type ReminderPayload = { title?: unknown; body?: unknown; url?: unknown; tag?: unknown };

// Shows the Reminders the server pushes, and opens their Day when tapped.
export function showReminders(worker: ServiceWorkerGlobalScope) {
  worker.addEventListener("push", (event) => {
    let payload: ReminderPayload = {};
    try { payload = event.data?.json() || {}; } catch { /* Fall back to a generic reminder. */ }
    const text = (value: unknown, otherwise: string) => typeof value === "string" ? value : otherwise;
    const url = text(payload.url, "/");
    event.waitUntil(worker.registration.showNotification(text(payload.title, "Time to journal"), {
      body: text(payload.body, "Add a thought to today’s entry."),
      icon: "/icon-192.png",
      badge: "/notification-badge.png",
      tag: text(payload.tag, "paralog-reminder"),
      data: { url: url.startsWith("/") ? url : "/" },
    }));
  });

  worker.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const url = new URL(event.notification.data?.url || "/", worker.location.origin).href;
    event.waitUntil(worker.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async ([client]) => {
      if (!client) return worker.clients.openWindow(url);
      await client.navigate(url);
      return client.focus();
    }));
  });
}
