/* Уведомления на устройство (Web Push). Общий для всех приложений.
   Сервер: Supabase — функция order-push (ключ VAPID и рассылка) и таблица push_subs (адреса устройств, по строке на устройство).
   Состояние: "need-home" (iPhone: сайт не добавлен на экран «Домой») · "unsupported" · "denied" · "off" · "on".
   Показ уведомления — в sw.js (события push и notificationclick). */
(function () {
  "use strict";
  var FN = "order-push";
  function ios() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
  function standalone() { return navigator.standalone === true || !!(window.matchMedia && matchMedia("(display-mode: standalone)").matches); }
  function supported() { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; }
  function toKey(s) {   // открытый ключ сервера: base64url → байты
    var b = (s + "=".repeat((4 - s.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"), r = atob(b), a = new Uint8Array(r.length);
    for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i);
    return a;
  }
  function call(action) {
    return Auth.sb.functions.invoke(FN, { body: { action: action } }).then(function (r) { if (r.error) throw r.error; return r.data; });
  }
  async function state() {
    if (ios() && !standalone()) return "need-home";
    if (!supported()) return "unsupported";
    if (Notification.permission === "denied") return "denied";
    try { var s = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); return s ? "on" : "off"; } catch (e) { return "off"; }
  }
  async function enable(login) {
    if (!supported()) throw new Error("unsupported");
    if ((await Notification.requestPermission()) !== "granted") throw new Error("denied");
    var reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey((await call("key")).key) });
    var j = sub.toJSON();
    var r = await Auth.sb.from("push_subs").upsert({ endpoint: j.endpoint, login: login, p256dh: j.keys.p256dh, auth: j.keys.auth, ua: String(navigator.userAgent).slice(0, 200) }, { onConflict: "endpoint" });
    if (r.error) { try { await sub.unsubscribe(); } catch (e) {} throw r.error; }
  }
  async function disable() {
    var s = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!s) return;
    var endpoint = s.endpoint;
    await s.unsubscribe();
    try { await Auth.sb.from("push_subs").delete().eq("endpoint", endpoint); } catch (e) {}
  }
  window.Push = { state: state, enable: enable, disable: disable, test: function () { return call("test"); }, supported: supported };
})();
