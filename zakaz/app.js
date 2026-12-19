'use strict';
/* Заявки ремонтника на детали (роль repair).
   Ремонтник создаёт заявку, набирает детали с подсказками (поиск и остаток 1С — как в «Учёте»)
   и нажимает «Отправить». Дописывать и править можно, пока заявка новая или собирается: во время сборки
   правку принимает hleb (или отказывает — тогда список возвращается к принятому, base_items).
   Статусы ставит hleb во вкладке «Заказы» учёта: ◷ сборка, ✓ готово, ~ собрано частично, ✕ отмена;
   у каждой детали он отмечает «выдано» — ремонтник видит, чего не хватило.
   Данные — таблица parts_orders (items: [{ code, name, qty, issued? }]); права проверяет сервер (RLS):
   ремонтник видит и меняет только свои заявки, и только пока они новые или собираются.
   Детали для подсказок — каталог potreblenie_catalog_v1 из sklad_kv (названия, коды, модели, остаток 1С). */
const APP_VERSION = "v3.0";   // меняется вместе с uchet/js/core.js, baza/app.js и CACHE_NAME в sw.js
const CATALOG_KEY = "sklad2_zakaz_catalog_v1";   // каталог и свои заявки — на устройстве, чтобы открывалось без связи
const ORDERS_KEY = "sklad2_zakaz_orders_v1";
const SAVE_DELAY_MS = 600;

const $ = (id) => document.getElementById(id);
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function plural(n, a, b, c) { const m = n % 10, h = n % 100; return n + " " + (m === 1 && h !== 11 ? a : (m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c)); }
function sb() { return window.Auth && Auth.sb; }
function errText(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
function loadLocal(key, def) { try { return JSON.parse(localStorage.getItem(key) || "null") || def; } catch (e) { return def; } }
function saveLocal(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }
// окно открыто — страница под ним не прокручивается (стили — в ../uchet/style.css)
// iPhone не слушает overflow:hidden у body — страницу на время окна фиксируем на месте и потом возвращаем прокрутку.
let modalLockY = 0;
function syncModalLock() {
  const on = !!document.querySelector(".modal-overlay.open, .photo-view:not([hidden])"), html = document.documentElement;
  if (on === html.classList.contains("modal-lock")) return;
  if (on) { modalLockY = window.pageYOffset; document.body.style.top = -modalLockY + "px"; html.classList.add("modal-lock"); }
  else { html.classList.remove("modal-lock"); document.body.style.top = ""; window.scrollTo({ top: modalLockY, behavior: "instant" }); }
}
function openModal(id) { $(id).classList.add("open"); syncModalLock(); }
function closeModal(id) { $(id).classList.remove("open"); syncModalLock(); }
function fmtWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso), p = (n) => String(n).padStart(2, "0");
  return p(d.getDate()) + "." + p(d.getMonth() + 1) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

/* ---------- доступ: сюда ремонтник или мувер с включённым «Заказом» (Auth.access); остальных — по их разделам ---------- */
let ROLE = null, LOGIN = "", ACCESS = null;
try { const c = window.Auth && Auth.cachedRole(); if (c) { ROLE = c.role; LOGIN = c.login || ""; ACCESS = Auth.access(c); } } catch (e) {}
let noAccessShown = false;
function leaveIfNotAllowed() {
  if (!ROLE || (ACCESS.crew && ACCESS.zakaz)) return false;   // бригадиру и начальнику «Заказы» — вкладка учёта, не это приложение
  if (ACCESS.crew && !ACCESS.nomera) {   // ничего не включено — экран «Доступ не включён»
    if (!noAccessShown) { noAccessShown = true; Auth.showNoAccess(); }
    return true;
  }
  location.replace(ACCESS.crew ? "../nomera/" : LOGIN === "hleb" ? "../uchet/#orders" : "../uchet/");
  return true;
}
// «Склад» (остатки) и нижняя панель — по переключателям доступа; панель — если разделов больше одного
function applyAccess() {
  const a = ROLE ? ACCESS : { sklad: true };
  document.body.classList.toggle("no-sklad", !a.sklad);
  $("zkTabStock").hidden = !a.sklad;
  $("tbNomera").hidden = !a.nomera;
  const many = 1 + !!a.sklad + !!a.nomera > 1;
  $("crewTabbar").hidden = !many;
  document.body.classList.toggle("has-tabbar", many);
  if (!a.sklad && ROLE && stockMode) setMode(false);
}
if (!leaveIfNotAllowed()) { try { localStorage.setItem("sklad2_last_module", "zakaz"); } catch (e) {} }
$("appVersionBadge").textContent = APP_VERSION;

/* ---------- состояние ---------- */
let catalog = loadLocal(CATALOG_KEY, { parts: [] });
const ordersKey = () => ORDERS_KEY + "_" + LOGIN;   // у каждого ремонтника — свои (общий телефон)
let orders = loadLocal(ordersKey(), []);   // свои заявки по порядку создания
let currentId = null;
try { currentId = sessionStorage.getItem("sklad2_zakaz_sel"); } catch (e) {}
function current() { return orders.find((o) => o.id === currentId) || null; }
function orderNumber(o) { return orders.indexOf(o) + 1; }
// Править можно, пока заявка новая или собирается (то же правило на сервере)
function editable(o) { return !!o && (o.status === "new" || o.status === "picking"); }
// Во время сборки: правки после начала сборки ждут, пока hleb примет или откажет
const bare = (list) => JSON.stringify((list || []).map((it) => [it.code || "", it.name, it.qty]));
function waitsApproval(o) { return o.status === "picking" && bare(o.items) !== bare(o.base_items); }

const STATUS = {
  draft:   { icon: "", text: "Черновик", cls: "zk-st-draft" },
  sent:    { icon: "●", text: "Отправлена", cls: "zk-st-sent" },
  picking: { icon: `<svg class="st-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`, text: "Собирается", cls: "zk-st-picking" },
  ready:   { icon: "✓", text: "Готово", cls: "zk-st-ready" },
  partial: { icon: "~", text: "Собрано частично", cls: "zk-st-partial" },
  cancel:  { icon: "✕", text: "Отмена", cls: "zk-st-cancel" }
};
function statusOf(o) { return o.status !== "new" ? STATUS[o.status] || STATUS.sent : o.sent_at ? STATUS.sent : STATUS.draft; }

/* ---------- раскладка: список / заявка ---------- */
function updateLayout() {
  const o = stockMode ? null : current();   // в «Складе» — без заявки (на телефоне: вкладки, без «‹»)
  document.body.classList.toggle("zk-stock-mode", stockMode);
  $("zkStock").hidden = !stockMode;
  $("zkTabOrders").classList.toggle("active", !stockMode);
  $("zkTabStock").classList.toggle("active", stockMode);
  $("zkTitle").textContent = stockMode ? "Склад" : "Заявки";
  document.body.classList.toggle("no-ticket", !o);
  document.body.classList.toggle("has-ticket", !!o);
  $("zkEmpty").hidden = !!o;
  $("zkView").hidden = !o;
  if (stockMode) { $("zkHeadTitle").textContent = "Склад"; return; }
  $("zkHeadTitle").textContent = o ? "Заявка № " + orderNumber(o) + " · " + fmtWhen(o.created_at) : "Заявки на детали";
}
function selectOrder(id) {
  currentId = id && orders.some((o) => o.id === id) ? id : null;
  try { if (currentId) sessionStorage.setItem("sklad2_zakaz_sel", currentId); else sessionStorage.removeItem("sklad2_zakaz_sel"); } catch (e) {}
  render();
  window.scrollTo(0, 0);
}
$("zkBackBtn").addEventListener("click", () => selectOrder(null));
function render() { renderList(); updateLayout(); if (stockMode) renderStock(); else renderView(); }

function renderList() {
  const list = orders.slice().reverse();   // новые сверху
  $("zkCards").innerHTML = list.length ? list.map((o) => {
    const st = statusOf(o), n = o.items.length;
    // собранная заявка с ячейкой — «язычок» сверху с номером коробки, которую забирать
    const tab = o.cell && (o.status === "ready" || o.status === "partial");
    return `<button class="t-card${o.id === currentId ? " sel" : ""}${tab ? " zk-has-tab" : ""}" data-id="${esc(o.id)}">`
      + (tab ? `<span class="zk-tab">Ячейка <b>${esc(o.cell)}</b></span>` : "")
      + `<div class="t-row"><span class="mono">№ ${orderNumber(o)}</span>`
      + (st.icon ? `<span class="zk-badge ${st.cls}" title="${st.text}">${st.icon}</span>` : "")
      + `<span class="t-date">${fmtWhen(o.created_at)}</span></div>`
      + `<div class="t-row t-sub"><span>${plural(n, "позиция", "позиции", "позиций")}</span>`
      + `<span class="${st.cls}">${st.text}</span></div>`
      + `</button>`;
  }).join("") : `<div class="t-empty">Заявок нет. Создайте кнопкой «+».</div>`;
}
$("zkCards").addEventListener("click", (e) => {
  const card = e.target.closest(".t-card");
  if (card) selectOrder(card.dataset.id);
});

function renderView() {
  const o = current();
  if (!o) return;
  const st = statusOf(o), can = editable(o), done = o.status !== "new" && o.status !== "picking";
  $("zkViewTitle").textContent = "Заявка № " + orderNumber(o) + " · " + fmtWhen(o.created_at);
  $("zkStatus").className = "zk-status " + st.cls;
  // у черновика в заголовке статус не пишем (в списке — «Черновик»)
  $("zkStatus").innerHTML = st === STATUS.draft ? "" : (st.icon ? st.icon + " " : "") + esc(st.text)
    + (o.cell ? `<span class="zk-cell">Ячейка <b>${esc(o.cell)}</b></span>` : "");   // коробка, где лежит заказ
  $("zkAddBlock").hidden = !can;
  document.body.classList.toggle("zk-done", done);
  document.body.classList.toggle("zk-editable", can);
  $("zkBody").innerHTML = o.items.length ? o.items.map((it, i) => {
    const issued = issuedOf(o, it), cls = !done || issued >= it.qty ? "" : issued <= 0 ? "zk-short" : "zk-part";
    return `<tr data-i="${i}"${cls ? ` class="${cls}"` : ""}><td class="zk-n">${i + 1}</td>`
      + `<td class="code">${it.code ? esc(it.code) : "—"}</td>`
      + `<td class="name">${it.photo ? `<button class="zk-photo" data-photo="${esc(it.photo)}" aria-label="Фото детали"><img alt=""><span>${esc(it.name || "Фото")}</span></button>` : esc(it.name)}`
      // кладовщик заменил деталь — прежняя мелко
      + `${it.was ? `<div class="zk-was">вместо: ${esc((it.was.code ? it.was.code + " — " : "") + it.was.name)}</div>` : ""}</td>`
      // количество: − число +; «−» при 1 шт. — убрать из заявки (с вопросом)
      + `<td class="zk-num zk-qty-cell">${can ? `<button class="zk-step${it.qty <= 1 ? " zk-del" : ""}" data-d="-1" aria-label="${it.qty <= 1 ? "Убрать" : "Меньше"}">−</button>`
        + `<input type="text" class="zk-qty" inputmode="numeric" pattern="[0-9]*" maxlength="4" value="${it.qty}" aria-label="Количество">`
        + `<button class="zk-step" data-d="1" aria-label="Больше">+</button>` : it.qty + " шт"}</td>`
      + `<td class="zk-num zk-issued-col">${done ? issued : ""}</td></tr>`;
  }).join("") : `<tr><td colspan="${done ? 5 : 4}" class="wh-empty">${can ? "Добавьте детали строкой сверху." : "Позиций нет."}</td></tr>`;
  renderFoot(o);
  loadPhotoThumbs();
}
// Сколько выдано: hleb ставит число у детали; не поставил — выдано всё (при отмене — ничего)
function issuedOf(o, it) { return it.issued != null ? it.issued : o.status === "cancel" ? 0 : it.qty; }
const CAM_BTN = `<button class="zk-round zk-cam" id="zkCamBtn" title="Сфотографировать деталь" aria-label="Сфотографировать деталь"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7.5h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="12.5" r="3.5"/></svg></button>`;
// фото деталей можно, пока hleb не запретил («Фото» в «Аккаунтах»; сервер проверяет то же)
function canPhoto() { try { return me.photos !== false; } catch (e) { return true; } }
function renderFoot(o) {
  const foot = $("zkFoot");
  if (o.status === "new" && !o.sent_at) {
    // круглые: корзина слева, фото детали по центру, «отправить» (самолётик) справа
    foot.innerHTML = `<button class="zk-round zk-drop" id="zkDropBtn" title="Удалить черновик" aria-label="Удалить черновик"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg></button>`
      + (canPhoto() ? CAM_BTN : `<span class="zk-cam-gap"></span>`)
      + `<button class="zk-round zk-send" id="zkSendBtn" title="Отправить" aria-label="Отправить"${o.items.length ? "" : " disabled"}><svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M2.6 10.6 20.3 3.3c.9-.4 1.8.4 1.5 1.4l-4.2 15.6c-.3 1-1.4 1.4-2.2.8l-4.6-3.4-2.4 2.3c-.4.4-1.1.2-1.2-.4l-.6-4.3 9.7-8.6c.2-.2-.1-.5-.3-.3L5.9 13.1l-3.2-1.1c-.8-.3-.8-1.1-.1-1.4z"/></svg></button>`;
  } else if (o.status === "new") {
    foot.innerHTML = `${canPhoto() ? `<div class="zk-cam-row">${CAM_BTN}</div>` : ""}<p class="zk-note">Отправлена ${fmtWhen(o.sent_at)}. Пока заявку не начали собирать, её можно дописать или поправить.</p>`;
  } else if (o.status === "picking") {
    foot.innerHTML = `${canPhoto() ? `<div class="zk-cam-row">${CAM_BTN}</div>` : ""}<p class="zk-note${waitsApproval(o) ? " zk-wait" : ""}">${waitsApproval(o)
      ? "Изменения отправлены — ждут подтверждения кладовщика. Если он откажет, список вернётся к прежнему."
      : "Заявку собирают. Поправить ещё можно — изменения подтвердит кладовщик."}</p>`;
  } else {
    const short = o.items.filter((it) => issuedOf(o, it) < it.qty).length;
    foot.innerHTML = `<p class="zk-note">${o.status === "cancel" ? "Заявка отменена." : short ? "Выдано не всё: жёлтые строки — выдано частично, красные — не выдано." : "Всё выдано."}</p>`;
  }
}

/* ---------- правка заявки ---------- */
const saveTimers = {};
function scheduleSave(o) {
  saveLocal(ordersKey(), orders);
  clearTimeout(saveTimers[o.id]);
  saveTimers[o.id] = setTimeout(() => saveItems(o), SAVE_DELAY_MS);
  setDot("dirty");
}
async function saveItems(o) {
  delete saveTimers[o.id];
  try {
    const r = await Auth.withTimeout(sb().from("parts_orders").update({ items: o.items }).eq("id", o.id).select("id"), 15000);
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) {   // заявку уже собирают (стоит статус) — сервер правку не принял
      alert("Заявку уже собрали — изменить её нельзя. Если нужно что-то ещё, создайте новую заявку.");
      await loadOrders();
      return;
    }
    setDot("ok");
  } catch (e) {
    setDot("err", "Не сохранено: " + errText(e) + ". Повторю, когда появится связь.");
    saveTimers[o.id] = setTimeout(() => saveItems(o), 10000);
  }
}
function setDot(state, title) {
  const d = $("syncDot");
  d.className = "sync-dot" + (state === "ok" ? "" : " " + state);
  d.title = title || "";
}

async function createOrder() {
  const r = await Auth.withTimeout(sb().from("parts_orders").insert({ items: [] }).select("*").single(), 15000);
  if (r.error) throw r.error;
  const o = normalize(r.data);
  orders.push(o);
  saveLocal(ordersKey(), orders);
  return o;
}
$("zkNewBtn").addEventListener("click", async () => {
  const empty = orders.find((o) => !o.sent_at && !o.items.length);   // пустой черновик уже есть — открываем его
  if (empty) { selectOrder(empty.id); return; }
  try {
    const o = await createOrder();
    selectOrder(o.id);
    setTimeout(() => { try { $("newItemName").focus(); } catch (e) {} }, 50);
  } catch (e) { alert("Не удалось создать заявку (нет связи?): " + errText(e)); }
});

/* ---------- «+» в карточке «Склада»: деталь — в последнюю сегодняшнюю заявку ---------- */
// последняя созданная сегодня; если её уже выдали / собрали / отменили (или сегодня заявок нет) — будет новая
function todayOrder() {
  const day = new Date().toDateString();
  const today = orders.filter((o) => new Date(o.created_at).toDateString() === day);
  const last = today[today.length - 1];
  return last && editable(last) ? last : null;
}
let addPart = null;
function askAdd(it) {
  if (!it) return;
  addPart = it;
  const o = todayOrder();
  $("zkAddWhere").textContent = o ? "В заявку № " + orderNumber(o) + " · " + fmtWhen(o.created_at) : "В новую заявку";
  $("zkAddName").textContent = (it.code ? it.code + " — " : "") + it.name;
  $("zkAddQty").value = "1";
  openModal("zkAddAsk");
  setTimeout(() => { try { $("zkAddQty").focus(); $("zkAddQty").select(); } catch (e) {} }, 50);
}
function addQty() { return Math.max(1, parseInt($("zkAddQty").value, 10) || 1); }
$("zkAddQty").addEventListener("input", () => { const d = $("zkAddQty").value.replace(/\D+/g, ""); if (d !== $("zkAddQty").value) $("zkAddQty").value = d; });
$("zkAddMinus").addEventListener("click", () => { $("zkAddQty").value = Math.max(1, addQty() - 1); });
$("zkAddPlus").addEventListener("click", () => { $("zkAddQty").value = Math.min(9999, addQty() + 1); });
$("zkAddNo").addEventListener("click", () => closeModal("zkAddAsk"));
// нажатие мимо окна его не закрывает — только «Отмена» (защита от случайных нажатий)
$("zkAddQty").addEventListener("keydown", (e) => { if (e.key === "Enter") $("zkAddYes").click(); });
let adding = false;
$("zkAddYes").addEventListener("click", async () => {
  if (!addPart || adding) return;
  const it = addPart, qty = addQty();
  adding = true; $("zkAddYes").disabled = true;
  try {
    let o = todayOrder();
    if (!o) o = await createOrder();
    const same = o.items.find((x) => !x.photo && x.code === (it.code || "") && x.name === it.name);   // та же деталь — количество прибавляется
    if (same) same.qty += qty; else o.items.push({ code: it.code || "", name: it.name, qty });
    closeModal("zkAddAsk");
    scheduleSave(o);
    renderList();
    toast("Добавлено в заявку № " + orderNumber(o) + ": " + qty + " шт.");
  } catch (e) { alert("Не удалось создать заявку (нет связи?): " + errText(e)); }
  finally { adding = false; $("zkAddYes").disabled = false; }
});
let toastTimer = 0;
function toast(text) {
  const t = $("zkToast");
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2500);
}

// модель для подсказок: Все / YGW 4.0 / YGW 5.0 / 9Bot (у детали модель — model или model2)
const MODEL_KEY = "sklad2_zakaz_model_v1";
let model = "";
try { model = localStorage.getItem(MODEL_KEY) || ""; } catch (e) {}
function setModel(m) {
  model = m;
  try { localStorage.setItem(MODEL_KEY, m); } catch (e) {}
  $("zkModel").querySelectorAll(".ms-opt").forEach((b) => b.classList.toggle("active", (b.dataset.model || "") === m));
}
setModel(model);
$("zkModel").addEventListener("click", (e) => {
  const b = e.target.closest(".ms-opt");
  if (!b) return;
  setModel(b.dataset.model || "");
  if (nameInput.value.trim()) renderSuggest();
});
function catalogForModel() {
  return model ? { parts: catalog.parts.filter((it) => hasModel(it, model)) } : catalog;
}

// строка добавления: деталь из подсказки (или своим текстом) + количество
let picked = null;
const nameInput = $("newItemName"), qtyInput = $("newItemQty"), box = $("addSuggestBox");
function closeSuggest() { box.classList.remove("open"); box.innerHTML = ""; }
function renderSuggest() {
  const q = nameInput.value;
  $("newItemClear").classList.toggle("show", !!q);
  if (!q.trim()) { closeSuggest(); return; }
  const found = searchStore(catalogForModel(), q);
  box.innerHTML = found.length ? found.map((r, i) => {
    const models = modelsOf(r).map((m) => `<span class="suggest-model">${esc(m)}</span>`).join("");
    const oc = r.ocqty != null ? `<span class="suggest-oc-qty">${r.ocqty}</span>` : "";
    return `<div class="suggest-item" data-i="${i}">${oc}<span class="code">${esc(r.code || "—")}</span> — ${esc(r.name)}${models}</div>`;
  }).join("") : `<div class="suggest-empty">${model ? "У " + esc(model) + " не найдено — выберите «Все»" : "В каталоге не найдено"} или добавьте своим названием.</div>`;
  box.classList.add("open");
  box.querySelectorAll(".suggest-item").forEach((el) => el.addEventListener("click", () => {
    const r = found[+el.dataset.i];
    picked = { code: r.code || "", name: r.name };
    nameInput.value = r.name;
    closeSuggest();
    qtyInput.focus();
  }));
}
nameInput.addEventListener("input", () => { picked = null; renderSuggest(); });
// крестик только чистит: фокус не ставим — иначе на телефоне снова вылезает клавиатура
$("newItemClear").addEventListener("click", () => { nameInput.value = ""; picked = null; renderSuggest(); nameInput.blur(); });
qtyInput.addEventListener("input", () => { const d = qtyInput.value.replace(/\D+/g, ""); if (d !== qtyInput.value) qtyInput.value = d; });
document.addEventListener("click", (e) => { if (!$("zkAddPanel").contains(e.target) && !$("zkModel").contains(e.target)) closeSuggest(); });
function addItem() {
  const o = current(), name = nameInput.value.trim();
  if (!editable(o) || !name) return;
  const it = picked && picked.name === name ? picked : { code: "", name };
  const qty = Math.max(1, parseInt(qtyInput.value, 10) || 1);
  const same = o.items.find((x) => !x.photo && x.code === it.code && x.name === it.name);   // та же деталь — количество прибавляется
  if (same) same.qty += qty; else o.items.push({ code: it.code, name: it.name, qty });
  nameInput.value = ""; qtyInput.value = ""; picked = null; closeSuggest();
  $("newItemClear").classList.remove("show");
  scheduleSave(o);
  render();
  nameInput.focus();
}
$("addItemBtn").addEventListener("click", addItem);
[nameInput, qtyInput].forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") addItem(); }));

$("zkBody").addEventListener("change", (e) => {
  const inp = e.target.closest(".zk-qty"), o = current();
  if (!inp || !editable(o)) return;
  const it = o.items[+inp.closest("tr").dataset.i];
  const q = parseInt(inp.value, 10);
  if (q > 0) it.qty = q; else inp.value = it.qty;
  scheduleSave(o);
  renderFoot(o);
});
$("zkBody").addEventListener("input", (e) => {
  const inp = e.target.closest(".zk-qty");
  if (inp) { const d = inp.value.replace(/\D+/g, ""); if (d !== inp.value) inp.value = d; }
});
$("zkBody").addEventListener("click", (e) => {
  const ph = e.target.closest(".zk-photo");
  if (ph) { openPhoto(ph.dataset.photo); return; }
  const st = e.target.closest(".zk-step:not(.zk-del)"), o0 = current();
  if (st && editable(o0)) {
    const it = o0.items[+st.closest("tr").dataset.i];
    if (it) { it.qty = Math.max(1, Math.min(9999, it.qty + +st.dataset.d)); scheduleSave(o0); renderView(); }
    return;
  }
  const del = e.target.closest(".zk-del"), o = current();
  if (!del || !editable(o)) return;
  const it = o.items[+del.closest("tr").dataset.i];
  if (!it) return;
  delAsk = { o, it };
  $("zkDelName").textContent = it.photo && !it.name ? "Фото детали" : (it.code ? it.code + " — " : "") + (it.name || "Фото детали") + " · " + it.qty + " шт.";
  openModal("zkDelAsk");
});
// подтверждение удаления позиции: нажатие мимо окна его не закрывает
let delAsk = null;
$("zkDelNo").addEventListener("click", () => { delAsk = null; closeModal("zkDelAsk"); });
$("zkDelYes").addEventListener("click", () => {
  closeModal("zkDelAsk");
  if (!delAsk) return;
  const { o, it } = delAsk; delAsk = null;
  const i = o.items.indexOf(it);
  if (i < 0 || !editable(o)) return;
  o.items.splice(i, 1);
  if (it.photo) sb().storage.from(PHOTO_BUCKET).remove([it.photo]).catch(() => {});
  scheduleSave(o);
  render();
});
$("zkFoot").addEventListener("click", async (e) => {
  const o = current();
  if (!o) return;
  if (e.target.closest("#zkCamBtn")) { if (editable(o)) openModal("zkCamAsk"); return; }
  if (e.target.closest("#zkSendBtn")) {
    if (!o.items.length) return;
    clearTimeout(saveTimers[o.id]);
    try {
      const r = await Auth.withTimeout(sb().from("parts_orders").update({ items: o.items, sent_at: new Date().toISOString() }).eq("id", o.id).select("*"), 15000);
      if (r.error) throw r.error;
      if (r.data && r.data[0]) Object.assign(o, normalize(r.data[0]));
      saveLocal(ordersKey(), orders);
      setDot("ok");
      render();
    } catch (err) { alert("Не удалось отправить (нет связи?): " + errText(err)); }
  }
  if (e.target.closest("#zkDropBtn")) {
    if (o.items.length && !confirm("Удалить черновик заявки № " + orderNumber(o) + "?")) return;
    try {
      const r = await Auth.withTimeout(sb().from("parts_orders").delete().eq("id", o.id), 15000);
      if (r.error) throw r.error;
      orders = orders.filter((x) => x.id !== o.id);
      saveLocal(ordersKey(), orders);
      selectOrder(null);
    } catch (err) { alert("Не удалось удалить: " + errText(err)); }
  }
});

/* ---------- фото детали: камера → сжатие (до 1600 px) → закрытое хранилище → строка «Фото» ---------- */
const PHOTO_BUCKET = "order_photos";   // папка = логин ремонтника; видят он и hleb (правила на сервере)
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("не удалось сжать фото"))), "image/jpeg", 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("не удалось прочитать фото")); };
    img.src = url;
  });
}
// перед камерой — «Сделать фото детали?» Да / Нет (камера открывается по нажатию «Да»)
$("zkCamYes").addEventListener("click", () => { closeModal("zkCamAsk"); if (editable(current())) $("zkPhotoFile").click(); });
$("zkCamNo").addEventListener("click", () => closeModal("zkCamAsk"));
$("zkCamAsk").addEventListener("click", (e) => { if (e.target.id === "zkCamAsk") closeModal("zkCamAsk"); });
$("zkPhotoFile").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0], o = current();
  e.target.value = "";
  if (!f || !editable(o)) return;
  const btn = $("zkCamBtn");
  if (btn) btn.disabled = true;
  setDot("busy", "Загружаю фото…");
  try {
    const blob = await shrinkPhoto(f);
    const path = LOGIN + "/" + o.id + "/" + Date.now() + ".jpg";
    const r = await Auth.withTimeout(sb().storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false }), 60000);
    if (r.error) throw r.error;
    o.items.push({ code: "", name: "Фото", qty: 1, photo: path });
    scheduleSave(o);
    render();
  } catch (err) {
    setDot("err");
    alert("Не удалось загрузить фото (нет связи?): " + errText(err));
  } finally { if ($("zkCamBtn")) $("zkCamBtn").disabled = false; }
});
const photoUrls = {};   // путь → временная ссылка (на час)
async function photoUrl(path) {
  if (photoUrls[path]) return photoUrls[path];
  const r = await sb().storage.from(PHOTO_BUCKET).createSignedUrl(path, 3600);
  if (r.error) throw r.error;
  return (photoUrls[path] = r.data.signedUrl);
}
function loadPhotoThumbs() {
  document.querySelectorAll("#zkBody .zk-photo img:not([src])").forEach((img) => {
    photoUrl(img.closest(".zk-photo").dataset.photo).then((u) => { img.src = u; }).catch(() => {});
  });
}
async function openPhoto(path) {
  const img = photoViewOpen();
  try { img.src = await photoUrl(path); } catch (e) { photoViewClose(); alert("Фото не загрузилось: " + errText(e)); }
}

/* ---------- «Склад»: позиции склада с остатком 1С — только просмотр ---------- */
let stockMode = location.hash === "#sklad" && !(ROLE && !ACCESS.sklad);
let stockList = [];   // позиции, показанные на «Складе» (для «+»)
const STOCK_FILTER_KEY = "sklad2_zakaz_stock_filter_v1";
let stockFilter = loadLocal(STOCK_FILTER_KEY, { cat: "all", model: "all" });
function setMode(stock) {
  stockMode = stock;
  try { history.replaceState(null, "", stock ? "#sklad" : location.pathname + location.search); } catch (e) {}
  render();
  window.scrollTo(0, 0);
}
$("zkTabOrders").addEventListener("click", (e) => { e.preventDefault(); setMode(false); });
$("zkTabStock").addEventListener("click", (e) => { e.preventDefault(); setMode(true); });
const STOCK_CATS = { scooter: "Самокаты", tool: "Инструменты", cons: "Расходники" };
const STOCK_HIDDEN = ["cloth", "other"];
// ремонтникам не показываем одежду и «Остальное»
function stockVisible(it) { return !STOCK_HIDDEN.includes(whCatOf(it)); }
// узлы модели (как на «Складе» у hleb): кнопка «Все узлы ▾» у самокатов той модели, где узлы есть
whGroupListsSrc = () => catalog && catalog.groupLists;   // списки узлов, правленые hleb, — в каталоге
function stockGroupOn() { return stockFilter.cat === "scooter" && !!whGroupsFor(stockFilter.model); }
if (!STOCK_CATS[stockFilter.cat] && stockFilter.cat !== "all") stockFilter = { cat: "all", model: "all" };   // был выбран скрытый раздел
function stockTitle() {
  if (stockFilter.cat === "all") return "Все";
  if (stockFilter.cat !== "scooter" || stockFilter.model === "all") return STOCK_CATS[stockFilter.cat];
  return "Самокаты · " + (stockFilter.model === "none" ? "без модели" : stockFilter.model);
}
function renderStock() {
  if (!stockMode) return;
  $("zkStockTitle").textContent = stockTitle();
  $("zkGroupWrap").hidden = !stockGroupOn();
  $("zkGroupBtn").textContent = !stockFilter.group ? "Все узлы" : stockFilter.group === "none" ? "Без узла" : stockFilter.group;
  document.querySelectorAll("#zkStockPanel [data-cat]").forEach((b) => {
    const on = b.dataset.cat === stockFilter.cat && (!b.dataset.model || b.dataset.model === stockFilter.model || b.dataset.cat !== "scooter");
    b.classList.toggle("primary", b.dataset.model ? on : b.dataset.cat === stockFilter.cat);
  });
  const q = $("zkStockSearch").value.trim().toLowerCase();
  $("zkStockClear").classList.toggle("show", !!q);
  const all = catalog.parts.some((it) => it.wh) ? catalog.parts.filter((it) => it.wh) : catalog.parts;   // только «Склад» (старый кэш — всё)
  const list = all.filter((it) => {
    if (!stockVisible(it)) return false;
    if (stockFilter.cat !== "all" && whCatOf(it) !== stockFilter.cat) return false;
    if (stockFilter.cat === "scooter" && stockFilter.model === "none" && modelsOf(it).length) return false;
    if (stockFilter.cat === "scooter" && !["all", "none"].includes(stockFilter.model) && !hasModel(it, stockFilter.model)) return false;
    if (stockGroupOn() && stockFilter.group && (stockFilter.group === "none" ? !!groupOf(it, stockFilter.model) : groupOf(it, stockFilter.model) !== stockFilter.group)) return false;
    return !q || nameMatchesQuery(it.name, q) || (it.code && it.code.toLowerCase().includes(q)) || keysMatchQuery(it, q);
  }).sort((a, b) => {
    // «Остаток» в заголовке: по убыванию → по возрастанию → по названию (без остатка — в конце)
    if (stockSort) { const qa = a.ocqty == null ? -1 : a.ocqty, qb = b.ocqty == null ? -1 : b.ocqty; if (qa !== qb) return stockSort === "desc" ? qb - qa : (qa < 0) - (qb < 0) || qa - qb; }
    return a.name.localeCompare(b.name, "ru");
  });
  $("zkStockSortMark").textContent = stockSort === "desc" ? "↓" : stockSort === "asc" ? "↑" : "⇅";
  $("zkStockSort").classList.toggle("on", !!stockSort);
  stockList = list;
  $("zkStockBody").innerHTML = list.length ? list.map((it, i) => {
    const n = it.ocqty;
    // карточка в две строки: сверху код | модель | остаток, снизу название | фото (нажатие — на весь экран); без фото — название во всю ширину
    const photos = [it.photo, it.photo2].filter(Boolean);
    return `<tr class="zk-ph-row${photos.length ? " has-photo" : ""}${n === 0 ? " zk-zero" : ""}"><td class="zk-ph" colspan="2"><div class="zk-ph-grid${photos.length ? "" : " no-ph"}">`
      + `<div class="zk-ph-code">${cardCodeHtml(it.code)}</div>`
      + `<div class="zk-ph-model">${modelsOf(it).map((m) => `<span>${esc(m.replace(/^YGW\s*/i, ""))}</span>`).join("")}</div>`
      + `<div class="zk-ph-qty${n === 0 ? " zero" : ""}">${n == null ? "—" : n}</div>`
      + `<div class="zk-ph-name"><span>${esc(it.name)}</span><button type="button" class="zk-add" data-i="${i}" title="В заявку" aria-label="Добавить в заявку">+</button></div>`
      + (photos.length ? `<div class="zk-ph-photo">${photos.map((ph) => `<span class="zk-ph-img" data-photo="${esc(ph)}"><img data-part-photo="${esc(ph)}" alt="" loading="lazy"></span>`).join("")}</div>` : "") + `</div></td></tr>`;
  }).join("") : `<tr><td colspan="2" class="wh-empty">Ничего не найдено.</td></tr>`;
  markCopied();
  fillPartPhotos($("zkStockBody"), sb());
}
// раскрывающийся список категорий — как на «Складе» учёта
let stockSort = "";   // "", "desc", "asc"
$("zkStockSort").addEventListener("click", () => { stockSort = stockSort === "" ? "desc" : stockSort === "desc" ? "asc" : ""; renderStock(); });
// код — нажатием в буфер; подсветка держится до нажатия в другом месте или копирования другого кода
let copiedCode = "";
function markCopied() { document.querySelectorAll("#zkStockBody .code-text").forEach((el) => el.classList.toggle("code-copied", !!copiedCode && el.dataset.code === copiedCode)); }
document.addEventListener("click", (e) => {
  const add = e.target.closest("#zkStockBody .zk-add");
  if (add) { askAdd(stockList[+add.dataset.i]); return; }
  const ph = e.target.closest("#zkStockBody .zk-ph-img");
  if (ph) { openPartPhoto(ph.dataset.photo, sb()); return; }
  const span = e.target.closest("#zkStockBody .code-text");
  if (span) {
    const t = span.dataset.code;
    const done = () => { copiedCode = t; markCopied(); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, done); else done();
    return;
  }
  if (copiedCode && !(e.target.closest("td") && e.target.closest("td").querySelector(".code-copied"))) { copiedCode = ""; markCopied(); }
});
$("zkStockTitle").addEventListener("click", (e) => {
  e.stopPropagation();
  $("zkGroupPanel").classList.remove("open");   // список узлов закрываем
  if ($("zkStockPanel").classList.toggle("open")) {
    $("zkStockSub").hidden = stockFilter.cat !== "scooter";
    // число позиций в конце строки каждой категории
    const all = (catalog.parts.some((it) => it.wh) ? catalog.parts.filter((it) => it.wh) : catalog.parts).filter(stockVisible);
    $("zkStockPanel").querySelectorAll("[data-cat]").forEach((b) => {
      const cat = b.dataset.cat, model = b.dataset.model || "all";
      const n = all.filter((it) => cat === "all" || (whCatOf(it) === cat && (cat !== "scooter" || model === "all"
        || (model === "none" ? !modelsOf(it).length : hasModel(it, model))))).length;
      let el = b.querySelector(".cat-n");
      if (!el) { el = document.createElement("span"); el.className = "cat-n"; b.appendChild(el); }
      el.textContent = n;
    });
  }
});
$("zkStockPanel").addEventListener("click", (e) => {
  const b = e.target.closest("[data-cat]");
  if (!b) return;
  e.stopPropagation();
  if (!b.dataset.model) { $("zkStockSub").hidden = !$("zkStockSub").hidden; return; }   // «Самокаты ▸» — выбор модели
  stockFilter = { cat: b.dataset.cat, model: b.dataset.model, group: "" };
  $("zkGroupPanel").classList.remove("open");
  saveLocal(STOCK_FILTER_KEY, stockFilter);
  $("zkStockPanel").classList.remove("open");
  renderStock();
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("#zkStock .wh-filter-wrap")) $("zkStockPanel").classList.remove("open");
  if (!e.target.closest("#zkGroupWrap")) $("zkGroupPanel").classList.remove("open");
});
$("zkGroupBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const p = $("zkGroupPanel");
  $("zkStockPanel").classList.remove("open");   // открыт список категорий — закрыть
  if (!p.classList.contains("open")) {
    const base = catalog.parts.filter((it) => (it.wh || !catalog.parts.some((x) => x.wh)) && stockVisible(it) && whCatOf(it) === "scooter" && hasModel(it, stockFilter.model));
    const n = (g) => base.filter((it) => !g || (g === "none" ? !groupOf(it, stockFilter.model) : groupOf(it, stockFilter.model) === g)).length;
    const btn = (g, t) => `<button class="util${(stockFilter.group || "") === g ? " primary" : ""}" data-group="${esc(g)}">${esc(t)}<span class="cat-n">${n(g)}</span></button>`;
    p.innerHTML = btn("", "Все узлы") + whGroupsFor(stockFilter.model).map((g) => btn(g, g)).join("") + (n("none") ? btn("none", "Без узла") : "");
  }
  p.style.left = "";
  if (p.classList.toggle("open")) {   // не вылезать за правый край экрана
    const over = p.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
    if (over > 0) p.style.left = -Math.min(over, p.parentElement.getBoundingClientRect().left - 8) + "px";
  }
});
$("zkGroupPanel").addEventListener("click", (e) => {
  const b = e.target.closest("[data-group]");
  if (!b) return;
  e.stopPropagation();
  stockFilter.group = b.dataset.group;
  saveLocal(STOCK_FILTER_KEY, stockFilter);
  $("zkGroupPanel").classList.remove("open");
  renderStock();
});
$("zkStockSearch").addEventListener("input", renderStock);
$("zkStockClear").addEventListener("click", () => { $("zkStockSearch").value = ""; renderStock(); $("zkStockSearch").blur(); });

/* ---------- загрузка с сервера ---------- */
function normalize(o) { return { ...o, items: Array.isArray(o.items) ? o.items : [] }; }
async function loadOrders() {
  const r = await Auth.withTimeout(sb().from("parts_orders").select("id, items, base_items, status, cell, created_at, sent_at, updated_at").order("created_at"), 15000);
  if (r.error) throw r.error;
  const fresh = (r.data || []).map(normalize);
  // несохранённая правка на устройстве важнее того, что пришло
  fresh.forEach((f) => { const mine = orders.find((o) => o.id === f.id); if (mine && saveTimers[f.id]) f.items = mine.items; });
  orders = fresh;
  saveLocal(ordersKey(), orders);
  if (currentId && !current()) currentId = null;
  render();
}
async function loadCatalog() {
  const r = await Auth.withTimeout(sb().from("sklad_kv").select("value").eq("key", "potreblenie_catalog_v1").maybeSingle(), 15000);
  if (r.error || !r.data || !r.data.value || !Array.isArray(r.data.value.parts)) return;
  catalog = { parts: r.data.value.parts.map((it) => ({ code: it.code || "", name: it.name || "", model: it.model || "", model2: it.model2 || "", model3: it.model3 || "", ocqty: it.ocqty, keys: it.keys || "", cat: it.cat || "", wh: !!it.wh, groups: it.groups || {}, photo: it.photo || "", photo2: it.photo2 || "" })), groupLists: r.data.value.groupLists || null };
  saveLocal(CATALOG_KEY, catalog);
  renderStock();   // «Склад» открыт — показать свежие остатки
}
async function refresh() {
  try { await Promise.all([loadOrders(), loadCatalog(), loadMe()]); setDot("ok"); }
  catch (e) { setDot("err", "Нет связи с сервером — показаны сохранённые на устройстве заявки."); }
}
let channel = null;
function startRealtime() {   // статус от hleb приходит сразу
  if (channel || !sb() || !sb().channel) return;
  try {
    channel = sb().channel("parts_orders_mine")
      .on("postgres_changes", { event: "*", schema: "public", table: "parts_orders" }, () => { loadOrders().catch(() => {}); })
      .subscribe();
  } catch (e) { channel = null; }
}

/* ---------- аккаунт: логин, имя (задаёт hleb в profiles.name), фото (user_avatars) ---------- */
const ME_KEY = "sklad2_zakaz_me_v1";   // имя и фото — на устройстве, чтобы показывались сразу
let me = loadLocal(ME_KEY + "_" + LOGIN, { name: "", avatar: "", title: "" });
function renderMe() {
  const a = me.avatar || "";
  // в шапке: фото, иначе первая буква логина
  $("profileAvatar").hidden = !a; $("profileIcon").style.display = "none";
  $("profileAva").textContent = a ? "" : (LOGIN || "?").slice(0, 1).toUpperCase();
  if (a) $("profileAvatar").src = a;
  $("zkAvatarBig").hidden = !a; $("zkAvatarNone").style.display = a ? "none" : "";
  if (a) $("zkAvatarBig").src = a;
  $("zkAvatarDel").hidden = !a;
  $("zkMeLogin").textContent = LOGIN || "—";
  $("zkMeName").textContent = me.name || LOGIN || "—";
  $("zkMeTitle").textContent = me.title || "Ремонтник";   // должность задаёт hleb в «Аккаунтах»; не задана — Ремонтник
}
async function loadMe() {
  const [p, a] = await Promise.all([
    Auth.withTimeout(sb().from("profiles").select("name, photos, title").eq("login", LOGIN).maybeSingle(), 15000),
    Auth.withTimeout(sb().from("user_avatars").select("data").eq("login", LOGIN).maybeSingle(), 15000)
  ]);
  if (p.error || a.error) return;
  const photosWas = me.photos !== false;
  me = { name: (p.data && p.data.name) || "", title: (p.data && p.data.title) || "", avatar: (a.data && a.data.data) || "", photos: !(p.data && p.data.photos === false) };
  saveLocal(ME_KEY + "_" + LOGIN, me);
  renderMe();
  if (photosWas !== me.photos) render();   // hleb разрешил / запретил фото — кнопка камеры появляется / пропадает
}
// Фото: обрезка по центру в квадрат 256 px, JPEG — около 20–40 КБ
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const n = 256, s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas");
      c.width = c.height = n;
      c.getContext("2d").drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, n, n);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("не удалось прочитать картинку")); };
    img.src = url;
  });
}
$("zkAvatarPick").addEventListener("click", () => $("zkAvatarFile").click());
$("zkAvatarFile").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const data = await shrinkImage(f);
    const r = await Auth.withTimeout(sb().from("user_avatars").upsert({ login: LOGIN, data }), 15000);
    if (r.error) throw r.error;
    me.avatar = data; saveLocal(ME_KEY + "_" + LOGIN, me); renderMe();
  } catch (err) { alert("Не удалось сохранить фото (нет связи?): " + errText(err)); }
});
$("zkAvatarDel").addEventListener("click", async () => {
  if (!confirm("Убрать фото?")) return;
  try {
    const r = await Auth.withTimeout(sb().from("user_avatars").delete().eq("login", LOGIN), 15000);
    if (r.error) throw r.error;
    me.avatar = ""; saveLocal(ME_KEY + "_" + LOGIN, me); renderMe();
  } catch (err) { alert("Не удалось убрать фото: " + errText(err)); }
});
$("profileBtn").addEventListener("click", () => {
  $("zkAccountLine").textContent = LOGIN ? "" : "Вход не выполнен.";
  renderMe();
  openModal("zkAccountOverlay");
});
$("zkAccountClose").addEventListener("click", () => closeModal("zkAccountOverlay"));
$("zkAccountOverlay").addEventListener("click", (e) => { if (e.target.id === "zkAccountOverlay") closeModal("zkAccountOverlay"); });
$("zkLogoutBtn").addEventListener("click", () => { closeModal("zkAccountOverlay"); if (window.Auth) Auth.logout(); });

/* ---------- старт ---------- */
if (currentId && !current()) currentId = null;
applyAccess();
render();
renderMe();
if (window.Auth) {
  Auth.gate({
    onLogin: async () => {
      try {
        const r = await Auth.loadRole();
        if (r) { ROLE = r.role; LOGIN = r.login; ACCESS = Auth.access(r); applyAccess(); if (leaveIfNotAllowed()) return; }
        if (!orders.length) { orders = loadLocal(ordersKey(), []); render(); }
        me = loadLocal(ME_KEY + "_" + LOGIN, me); renderMe();
      } catch (e) {}
      await refresh();
      startRealtime();
    },
    onLogout: () => {}
  });
} else {
  $("zkCards").innerHTML = `<div class="t-empty">Не загрузилась библиотека входа — нет связи с сервером.</div>`;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && window.Auth) refresh(); });
