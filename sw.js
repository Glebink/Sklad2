// Общий service worker сервиса «Склад» (Учёт потребления + База знаний).
// Версия держится одинаковой с APP_VERSION в uchet/js/core.js, baza/app.js и zakaz/app.js.
const CACHE_NAME = "sklad2-cache-v3.1";
const SHELL = [
  "./", "index.html", "manifest.json", "auth.js", "auth.css", "theme.js", "push.js", "icon-192.png", "icon-512.png",
  "uchet/", "uchet/index.html", "uchet/style.css",
  "uchet/js/core.js", "uchet/js/search.js", "uchet/js/consumption.js", "uchet/js/tickets.js", "uchet/js/warehouse.js", "uchet/js/tabs.js", "uchet/js/stock-import.js", "uchet/js/onec.js", "uchet/js/ui.js", "uchet/js/sync.js", "uchet/js/inventory.js", "uchet/js/orders.js", "uchet/js/map.js", "uchet/js/map3d.js", "uchet/js/qr.js", "uchet/js/labels.js", "lib/qrcode-generator-1.4.4.js", "lib/jsQR-1.4.0.js", "uchet/js/accounts.js", "uchet/js/start.js",
  "zakaz/", "zakaz/index.html", "zakaz/style.css", "zakaz/app.js",
  "nomera/", "nomera/index.html", "nomera/style.css", "nomera/app.js",
  "baza/", "baza/index.html", "baza/style.css", "baza/common.js", "baza/app.js", "baza/view.html", "baza/view.css", "baza/view.js",   // библиотеки просмотра (lib/kb) кэшируются при первом открытии файла
  "lib/three/three.module.min.js", "lib/three/OrbitControls.js",   // 3D-карта (hleb) работает без связи
  "lib/supabase-2.45.4.js",  // библиотека и шрифты лежат в репозитории: CDN из РФ бывает недоступен
  "lib/fonts/fonts.css",
  "lib/fonts/ibm-plex-mono-cyrillic-500-normal.woff2",
  "lib/fonts/ibm-plex-mono-latin-500-normal.woff2",
  "lib/fonts/ibm-plex-sans-cyrillic-400-normal.woff2",
  "lib/fonts/ibm-plex-sans-cyrillic-500-normal.woff2",
  "lib/fonts/ibm-plex-sans-cyrillic-600-normal.woff2",
  "lib/fonts/ibm-plex-sans-cyrillic-700-normal.woff2",
  "lib/fonts/ibm-plex-sans-latin-400-normal.woff2",
  "lib/fonts/ibm-plex-sans-latin-500-normal.woff2",
  "lib/fonts/ibm-plex-sans-latin-600-normal.woff2",
  "lib/fonts/ibm-plex-sans-latin-700-normal.woff2"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // cache: "reload" — мимо HTTP-кэша браузера (сервер может отдавать файлы с max-age)
      Promise.all(SHELL.map((u) => cache.add(new Request(u, { cache: "reload" })).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Supabase (данные, фото, вход) не кэшируем
  if (url.hostname.endsWith("supabase.co") || url.pathname.includes("/sb/")) return;   // /sb/ — посредник к Supabase на своём сервере
  // Чужие адреса — как обычно, через браузер
  if (url.origin !== self.location.origin) return;
  // Файлы приложения: сначала сеть (чтобы обновления доходили), без сети — из кэша
  event.respondWith(
    // cache: "no-cache" — всегда сверяться с сервером (ETag), а не брать файл из HTTP-кэша браузера:
    // сервер может разрешать кэш на несколько минут, и исправления иначе доезжали бы с задержкой
    fetch(req, { cache: "no-cache" }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match(url.pathname.includes("/baza/") ? "baza/index.html" : url.pathname.includes("/zakaz/") ? "zakaz/index.html" : url.pathname.includes("/nomera/") ? "nomera/index.html" : "uchet/index.html")))
  );
});

/* ---------- Уведомления (Web Push) ----------
   Шлёт Supabase-функция order-push: админу — «Новый заказ», ремонтнику — смена статуса его заказа.
   Если приложение открыто и в фокусе, там своё окно со звуком: уведомление показываем без звука и убираем через 4 с
   (браузер требует показывать уведомление на каждый push, иначе покажет своё служебное). */
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : "" }; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = wins.some((w) => w.focused), tag = d.tag || "sklad";
    await self.registration.showNotification(d.title || "Склад", { body: d.body || "", tag, icon: "icon-192.png", badge: "icon-192.png", silent: open, data: { url: d.url || "/uchet/#orders" } });
    if (open) { await new Promise((r) => setTimeout(r, 4000)); (await self.registration.getNotifications({ tag })).forEach((n) => n.close()); }
  })());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/uchet/#orders", self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (!w.url.startsWith(self.registration.scope)) continue;
      await w.focus();
      try { await w.navigate(url); } catch (e) {}
      return;
    }
    await self.clients.openWindow(url);
  })());
});
