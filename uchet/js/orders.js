/* Учёт потребления — вкладка «Заказы» (только hleb): заказы деталей от ремонтников.
   Ремонтник (роль repair, ../zakaz/) набирает детали и отправляет заказ — он появляется здесь.
   hleb собирает: у каждой детали «выдано» (по умолчанию — сколько просили), статус заказа —
   ◷ сборка / ✓ готово / ✕ отмена (ремонтник видит его у себя). «Готово», когда выдано меньше, чем просили,
   сохраняется как «~ собрано частично» (отдельной кнопки нет; правка «Шт» после — пересчитывает). «Перенести в учёт» кладёт
   выданное по отмеченным галочкой ✓ позициям в последнюю сегодняшнюю заявку на учёт (нет — создаёт) и отмечает заказ «Учтено».
   Сборка: hleb работает со своей копией списка (hleb_items, с «выдано»), ремонтник ещё правит свой (items).
   Его правки сами не подмешиваются: у кнопки ⟳ появляется «!», hleb смотрит изменения и принимает
   (копия обновляется, base_items := items) или отказывает (items := base_items). На ✓ / ~ / ✕ список ремонтника
   становится списком сборки. «⋯» в шапке заказа — отменить или удалить заказ.
   Данные — таблица parts_orders (items: [{ code, name, qty, issued? }]), права — на сервере (RLS).
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
let orders = [], ordCurrent = null, ordChannel = null;
try { ordCurrent = sessionStorage.getItem("sklad2_sel_order"); } catch (e) {}
function canOrders() { return MY_LOGIN === "hleb" || (ACCESS.staff && ACCESS.zakaz); }   // начальник с «Заказами» — те же «Заказы», что у hleb
function ordModeOn() { return currentTab === "orders" && canOrders(); }
function ordSelected() { return orders.find((o) => o.id === ordCurrent) || null; }
const ORD_STATUS = {
  new:     { icon: "●", text: "Новый", cls: "ord-st-new" },
  picking: { icon: `<svg class="st-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`, text: "Сборка", cls: "ord-st-picking" },
  ready:   { icon: "✓", text: "Готово", cls: "ord-st-ready" },
  partial: { icon: "~", text: "Собрано частично", cls: "ord-st-partial" },
  cancel:  { icon: "✕", text: "Отмена", cls: "ord-st-cancel" }
};
// Сколько выдано: число у детали; не поставлено — выдано всё, что просили (при отмене — ничего)
function ordIssued(o, it) { return it.issued != null ? it.issued : o.status === "cancel" ? 0 : it.qty; }
// Список, который видит и собирает hleb: при сборке — своя копия, иначе — список заказа
function ordItems(o) { return o.status === "picking" && Array.isArray(o.hleb_items) ? o.hleb_items : o.items; }
// позиция-фото (ремонтник сфотографировал деталь): photo — путь в бакете order_photos
// строка-фото узнаётся по фото (её код и название hleb может уточнить), остальные — по коду и названию
const ordKey = (it) => it.photo ? "photo\u0001" + it.photo : (it.code || "") + "\u0001" + it.name;
// фото, по которому hleb уже указал деталь, — идёт в учёт как обычная позиция
const ordPhotoKnown = (it) => !!it.photo && !!(it.code || (it.name && it.name !== "Фото"));
const ordBare = (list) => (list || []).map((it) => ({ code: it.code || "", name: it.name, qty: it.qty, ...(it.photo ? { photo: it.photo } : {}) }));
// Ремонтник поменял список во время сборки, а hleb ещё не принял и не отказал
function ordPending(o) { return o.status === "picking" && JSON.stringify(ordBare(o.items)) !== JSON.stringify(ordBare(o.base_items)); }
function ordDiff(o) {
  const was = new Map(ordBare(o.base_items).map((it) => [ordKey(it), it])), now = ordBare(o.items), out = [];
  now.forEach((it) => {
    const b = was.get(ordKey(it));
    if (!b) out.push({ kind: "add", it });
    else if (b.qty !== it.qty) out.push({ kind: "qty", it, from: b.qty });
    was.delete(ordKey(it));
  });
  was.forEach((it) => out.push({ kind: "del", it }));
  return out;
}
// Имя и фото ремонтника: имя — profiles.name (задаёт hleb), фото — user_avatars (ставит сам ремонтник)
let ordPeople = {};
try { ordPeople = JSON.parse(localStorage.getItem("sklad2_order_people_v1") || "{}") || {}; } catch (e) {}
function ordAuthor(o) { return (ordPeople[o.author] && ordPeople[o.author].name) || o.author; }
function ordAva(o) {
  const p = ordPeople[o.author], name = ordAuthor(o);
  return p && p.avatar ? `<img class="ord-ava" src="${escapeHtml(p.avatar)}" alt="">`
    : `<span class="ord-ava ord-ava-none" aria-hidden="true">${escapeHtml(name.trim().charAt(0).toUpperCase())}</span>`;
}
async function loadPeople() {
  const [p, a] = await Promise.all([
    Auth.withTimeout(Auth.sb.from("profiles").select("login, name").eq("role", "repair"), 15000),
    Auth.withTimeout(Auth.sb.from("user_avatars").select("login, data"), 15000)
  ]);
  if (p.error || a.error) return;
  const next = {};
  (p.data || []).forEach((r) => { if (r.login) next[r.login] = { name: r.name || "", avatar: "" }; });
  (a.data || []).forEach((r) => { (next[r.login] = next[r.login] || { name: "", avatar: "" }).avatar = r.data; });
  ordPeople = next;
  try { localStorage.setItem("sklad2_order_people_v1", JSON.stringify(ordPeople)); } catch (e) {}
  if (ordModeOn()) ordRender();
}
function ordWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso), p = (n) => String(n).padStart(2, "0");
  return p(d.getDate()) + "." + p(d.getMonth() + 1) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

/* ---------- загрузка ---------- */
async function loadOrders() {
  if (!canOrders() || !window.Auth) return;
  if (!orders.length || !Object.keys(ordPeople).length) loadPeople().catch(() => {});
  const r = await Auth.withTimeout(Auth.sb.from("parts_orders").select("*").order("sent_at"), 15000);
  if (r.error) throw r.error;
  orders = (r.data || []).filter((o) => o.sent_at).map((o) => ({ ...o, items: Array.isArray(o.items) ? o.items : [] }));
  if (ordCurrent && !ordSelected()) ordCurrent = null;
  renderOrdersBadge();
  ordNotifyNew();
  ordDeepLink();
  if (ordModeOn()) ordRender();
}
function startOrdersRealtime() {   // новый заказ или правка ремонтника приходят сразу
  if (ordChannel || !canOrders() || !window.Auth || !Auth.sb.channel) return;
  try {
    ordChannel = Auth.sb.channel("parts_orders_all")
      .on("postgres_changes", { event: "*", schema: "public", table: "parts_orders" }, () => { loadOrders().catch(() => {}); })
      .on("postgres_changes", { event: "*", schema: "public", table: "user_avatars" }, () => { loadPeople().catch(() => {}); })
      .subscribe();
  } catch (e) { ordChannel = null; }
}
// запасной опрос раз в минуту: realtime мог отвалиться (сон ноутбука, обрыв связи)
setInterval(() => { if (syncUserOk && canOrders()) loadOrders().catch(() => {}); }, 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && syncUserOk && canOrders()) { loadPeople().catch(() => {}); loadOrders().catch(() => {}); }
});

/* ---------- отрисовка ---------- */
function renderOrdersBadge() {
  const n = orders.filter((o) => o.status === "new" || ordPending(o)).length, b = document.getElementById("ordBadge");
  b.textContent = n; b.hidden = !n;
}
function selectOrder(id) {
  ordCurrent = id && orders.some((o) => o.id === id) ? id : null;
  try { if (ordCurrent) sessionStorage.setItem("sklad2_sel_order", ordCurrent); else sessionStorage.removeItem("sklad2_sel_order"); } catch (e) {}
  ordRender();
  window.scrollTo(0, 0);
}
function ordRender() {
  updateLayoutClasses();
  syncStickyTopHeight(true);
  if (!ordModeOn()) return;
  renderOrdersList();
  renderOrderView();
}
// Статус на карточке — плашкой; группа списка — по статусу
function ordPill(o) {
  if (ordPending(o)) return `<span class="ord-pill ord-p-ch" title="Ремонтник изменил список">! изменён</span>`;
  if (o.status === "ready" || o.status === "partial")
    return o.accounted_at ? `<span class="ord-pill ord-p-done ord-acc">✓ Учтено</span>`
      : `<span class="ord-pill ${o.status === "partial" ? "ord-p-part" : "ord-p-ready"} ord-noacc">${o.status === "partial" ? "Частично" : "Готово"} · не учтено</span>`;
  const st = ORD_STATUS[o.status] || ORD_STATUS.new;
  return `<span class="ord-pill ord-p-${o.status === "picking" ? "pick" : o.status === "cancel" ? "cancel" : "new"} ${st.cls}">${st.text}</span>`;
}
function ordGroup(o) {
  return o.status === "new" ? "Новые" : o.status === "picking" ? "В сборке" : o.status === "cancel" ? "Отменённые" : "Готово";
}
let ordQuery = "";
function ordMatches(o, q) {
  if (!q) return true;
  const hay = [ordAuthor(o), o.cell || "", ...ordItems(o).map((it) => (it.code || "") + " " + it.name)].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}
function renderOrdersList() {
  // новые — сверху (раньше отправленные — выше); остальные — свежие сверху
  const list = orders.filter((o) => ordMatches(o, ordQuery)).sort((a, b) => ((a.status === "new") === (b.status === "new")
    ? (a.status === "new" ? a.sent_at.localeCompare(b.sent_at) : b.sent_at.localeCompare(a.sent_at))
    : (a.status === "new" ? -1 : 1)));
  const order = ["Новые", "В сборке", "Готово", "Отменённые"], groups = {};
  list.forEach((o) => {
    (groups[ordGroup(o)] = groups[ordGroup(o)] || []).push(`<button class="t-card ord-card${o.id === ordCurrent ? " sel" : ""}" data-id="${escapeHtml(o.id)}">`
      + ordAva(o)
      + `<span class="ord-card-main"><span class="ord-author">${escapeHtml(ordAuthor(o))}</span>`
      + `<small>${pluralRu(ordItems(o).length, "позиция", "позиции", "позиций")} · ${ordWhen(o.sent_at)}`
      + (o.cell ? ` · <span class="ord-cell-tag" title="Ячейка">яч. ${escapeHtml(o.cell)}</span>` : "") + `</small></span>`
      + ordPill(o) + `</button>`);
  });
  const html = order.filter((g) => groups[g]).map((g) => `<div class="t-group">${g} · ${groups[g].length}</div><div class="t-glist">${groups[g].join("")}</div>`).join("");
  document.getElementById("ordCards").innerHTML = html || `<div class="t-empty">${ordQuery ? "Ничего не найдено." : "Заказов от ремонтников пока нет."}</div>`;
}
document.getElementById("ordSearchInput").addEventListener("input", (e) => { ordQuery = e.target.value.trim(); renderOrdersList(); });
// Модель детали (со «Склада», по коду): 4.0 / 5.0 / 9Bot — пометкой перед ✓
function ordModelTags(it) {
  const w = it.code ? warehouseInfoFor(it.code, it.name) : null;
  const ms = w ? modelsOf(w) : [];
  return ms.length ? `<span class="ord-models">${ms.map((m) => escapeHtml(m.replace(/^YGW\s*/i, ""))).join(" ")}</span>` : "";
}
function renderOrderView() {
  const o = ordSelected();
  if (!o) return;
  const list = ordItems(o);
  const locked = !!o.accounted_at;   // перенесённый в учёт заказ больше не правится
  const cellIn = document.getElementById("ordCellInput");
  if (document.activeElement !== cellIn) cellIn.value = o.cell || "";
  document.getElementById("ordTitle").innerHTML = ordAva(o) + `<span class="ord-title-txt"><b>${escapeHtml(ordAuthor(o))}</b>`
    + `<small>${ordWhen(o.sent_at)} · ${pluralRu(list.length, "позиция", "позиции", "позиций")}</small></span>`;
  // шаги: пройденные — зелёные, текущий — выделен; «Готово» при недовыдаче — «Частично»
  const stepIdx = { new: 0, picking: 1, ready: 2, partial: 2 }[o.status];
  document.querySelectorAll("#ordStatusBtns .ord-step").forEach((b, k) => {
    b.classList.toggle("on", k === stepIdx);
    b.classList.toggle("past", stepIdx != null && k < stepIdx);
    if (b.dataset.st) b.disabled = locked;
  });
  const rd = document.querySelector('#ordStatusBtns [data-st="ready"]');
  rd.textContent = o.status === "partial" ? "Частично" : "Готово";
  document.getElementById("ordStatusBtns").hidden = o.status === "cancel";
  document.getElementById("ordCancelled").hidden = o.status !== "cancel";
  document.getElementById("ordCancelBtn").hidden = locked || o.status === "cancel";
  document.getElementById("ordBody").innerHTML = list.length ? list.map((it, i) => {
    const w = it.code ? oneCInfoFor(it.code, it) : null, iss = ordIssued(o, it);
    return `<tr data-i="${i}" class="${it.done ? "ord-done" : ""}${iss <= 0 ? " ord-short" : iss < it.qty ? " ord-part" : ""}">`
      // ✓ «собрано» — первым столбцом, как в «Учёте»
      + `<td class="ord-chk-col"><button class="chk-toggle ord-chk${it.done ? " on" : ""}" title="Собрано"${locked ? " disabled" : ""}>${it.done ? "✓" : ""}</button></td>`
      + `<td class="code${it.photo ? " ord-code-photo" : ""}">${it.code ? codeCellHtml(it.code) : "—"}`
      // у фото — «?»: указать, что это за деталь (тогда уйдёт в учёт)
      + (it.photo ? `<button class="ord-ident${ordPhotoKnown(it) ? " known" : ""}" title="Что это за деталь?" aria-label="Указать деталь">?</button>` : "") + `</td>`
      + `<td class="name"><div class="ord-name-row">${it.photo
          ? (ordPhotoKnown(it)
              ? `<div class="main-name ord-photo-stack"><span>${escapeHtml(it.name)}</span><span class="ord-photo-sep">—</span>`
                + `<button class="util ord-photo-btn" data-photo="${escapeHtml(it.photo)}">Изображение</button></div>${ordModelTags(it)}`
              : `<button class="util ord-photo-btn" data-photo="${escapeHtml(it.photo)}">Изображение</button><span class="main-name"></span>`)
          // нажатие на название — заменить деталь (ремонтник ошибся); прежняя — мелко «было: …»
          : `<div class="main-name${locked ? "" : " ord-name-edit"}" title="${locked ? "" : "Заменить деталь"}">${escapeHtml(it.name)}${it.was ? `<div class="ord-was">было: ${escapeHtml((it.was.code ? it.was.code + " — " : "") + it.was.name)}</div>` : ""}</div>${ordModelTags(it)}`}`
      + `</div></td>`
      // «Шт» — сколько выдаём: сначала сколько просили, нет столько — вписываем, сколько есть (в углу — сколько просили)
      + `<td class="ord-num ord-iss"><input type="text" class="ord-iss-input${iss !== it.qty ? " has-ask" : ""}" inputmode="numeric" pattern="[0-9]*" maxlength="4" value="${iss}"${locked ? " disabled" : ""} aria-label="Шт, выдаём">`
      + (w && w.qty != null ? `<span class="ord-oc" title="Остаток 1С">${w.qty}</span>` : "")   // остаток 1С — в правом верхнем углу «Шт»
      + (iss !== it.qty ? `<span class="ord-ask" title="Просили">из ${it.qty}</span>` : "") + `</td></tr>`;
  }).join("") : `<tr><td colspan="4" class="wh-empty">Позиций нет.</td></tr>`;   // ✓, Код, Наименование, Шт
  // перенести можно и повторно (если с учётом что-то случилось) — с вопросом
  // переносятся только позиции с галочкой ✓
  const canMove = (o.status === "ready" || o.status === "partial") && o.items.some((it) => it.done && (!it.photo || ordPhotoKnown(it)) && ordIssued(o, it) > 0);
  document.getElementById("ordRefreshBtn").classList.toggle("pending", ordPending(o));
  const btn = document.getElementById("ordToTicketBtn");
  btn.disabled = !canMove;
  btn.textContent = locked ? "Перенести ещё раз" : "Перенести в учёт";
  document.getElementById("ordAccState").textContent = locked ? "✓ Учтено " + ordWhen(o.accounted_at) : (o.status === "ready" || o.status === "partial") ? (canMove ? "Не учтено" : "Отметьте галочкой ✓, что перенести в учёт.")
    : o.status === "new" ? "Нажмите «Сборка», потом «Готово» — и перенесите в учёт."
    : o.status === "picking" ? (ordPending(o) ? "Ремонтник изменил список — нажмите «!» у кнопки обновления." : "Идёт сборка. Собрали — «Готово» (выдали меньше — станет «собрано частично»).") : "";
}

/* ---------- правка: статус, «выдано» ---------- */
async function ordSave(o, patch) {
  try {
    const r = await Auth.withTimeout(Auth.sb.from("parts_orders").update(patch).eq("id", o.id).select("*"), 15000);
    if (r.error) throw r.error;
    if (r.data && r.data[0]) Object.assign(o, r.data[0], { items: Array.isArray(r.data[0].items) ? r.data[0].items : [] });
    return true;
  } catch (e) {
    alert("Не удалось сохранить заказ (нет связи?): " + ((e && e.message) || e));
    await loadOrders().catch(() => {});
    return false;
  } finally {
    renderOrdersBadge();
    if (ordModeOn()) { renderOrdersList(); renderOrderView(); }
  }
}
const ordCopy = (x) => JSON.parse(JSON.stringify(x || []));
// «Готово» при недовыдаче — «собрано частично»
const ordShort = (o, list) => list.some((it) => ordIssued({ status: "ready" }, it) < it.qty);
function ordDoneStatus(o, list) { return ordShort(o, list) ? "partial" : "ready"; }
function ordStatusPatch(o, st) {
  if (st === "picking") return { status: st, hleb_items: ordCopy(o.items), base_items: ordBare(o.items) };   // начало сборки — своя копия
  if (o.status === "picking") return { status: st, items: ordCopy(ordItems(o)), base_items: null };          // итог сборки — ремонтнику
  return { status: st, items: o.items };
}
document.getElementById("ordStatusBtns").addEventListener("click", (e) => {
  const b = e.target.closest("[data-st]"), o = ordSelected();
  if (!b || !o || o.accounted_at) return;
  const st = b.dataset.st === "ready" ? ordDoneStatus(o, ordItems(o)) : b.dataset.st;
  if (st === o.status) return;
  if (o.status === "picking" && ordPending(o) && !confirm("Ремонтник изменил список, а вы изменения не приняли. Они будут отклонены. Продолжить?")) return;
  ordSave(o, ordStatusPatch(o, st));
});
document.getElementById("ordBody").addEventListener("input", (e) => {
  const inp = e.target.closest(".ord-iss-input");
  if (inp) { const d = inp.value.replace(/\D+/g, ""); if (d !== inp.value) inp.value = d; }
});
document.getElementById("ordBody").addEventListener("change", (e) => {
  const inp = e.target.closest(".ord-iss-input"), o = ordSelected();
  if (!inp || !o || o.accounted_at) return;
  const v = parseInt(inp.value, 10);
  ordEditItem(o, +inp.closest("tr").dataset.i, (it) => { it.issued = isNaN(v) ? it.qty : Math.max(0, v); });
});
// Правка строки у hleb (сколько выдаём, галочка «собрано»): у нового заказа — значит, сборка началась
function ordEditItem(o, i, change, keepStatus) {
  const set = (list) => { change(list[i]); return list; };
  if (keepStatus && o.status === "new") { ordSave(o, { items: set(o.items) }); return; }   // уточнение фото не начинает сборку
  if (o.status === "new") ordSave(o, { status: "picking", hleb_items: set(ordCopy(o.items)), base_items: ordBare(o.items) });
  else if (o.status === "picking") ordSave(o, { hleb_items: set(ordCopy(ordItems(o))) });
  else {
    const items = set(o.items), patch = { items };
    if (o.status === "ready" || o.status === "partial") patch.status = ordDoneStatus(o, items);   // готово ↔ частично по «Шт»
    ordSave(o, patch);
  }
}
document.getElementById("ordBody").addEventListener("click", (e) => {
  const b = e.target.closest(".chk-toggle"), o = ordSelected();
  if (!b || !o || o.accounted_at) return;
  b.classList.toggle("on"); b.textContent = b.classList.contains("on") ? "✓" : "";   // сразу, не дожидаясь сервера
  b.closest("tr").classList.toggle("ord-done", b.classList.contains("on"));
  ordEditItem(o, +b.closest("tr").dataset.i, (it) => { if (it.done) delete it.done; else it.done = true; });
});
document.getElementById("ordBody").addEventListener("keydown", (e) => {   // Enter — к следующей детали
  if (e.key !== "Enter" || !e.target.classList.contains("ord-iss-input")) return;
  e.preventDefault();
  const all = Array.from(document.querySelectorAll("#ordBody .ord-iss-input"));
  const next = all[all.indexOf(e.target) + 1];
  if (next) next.focus(); else e.target.blur();
});
document.getElementById("ordBody").addEventListener("focusin", (e) => {
  if (e.target.classList.contains("ord-iss-input")) setTimeout(() => { try { e.target.select(); } catch (err) {} }, 0);
});

/* ---------- ячейка (номер коробки) ---------- */
document.getElementById("ordCellInput").addEventListener("change", (e) => {
  const o = ordSelected(), v = e.target.value.trim().slice(0, 10);
  if (!o || v === (o.cell || "")) return;
  ordSave(o, { cell: v || null });
});
document.getElementById("ordCellInput").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });

/* ---------- перенос в учёт ---------- */
// Последняя сегодняшняя заявка на учёт; нет — создаётся новая (от hleb).
function todayTicketKey() {
  const d = todayStr(), keys = ticketKeys().filter((k) => k.slice(0, 10) === d);
  if (keys.length) return keys[keys.length - 1];
  let key = d;
  for (let n = 2; dataByDate[key]; n++) key = d + "#" + n;
  dataByDate[key] = emptyEntry();
  dataByDate[key].created = Date.now();
  if (MY_LOGIN) dataByDate[key].by = MY_LOGIN;
  return key;
}
document.getElementById("ordToTicketBtn").addEventListener("click", async () => {
  const o = ordSelected();
  if (!o) return;
  const again = !!o.accounted_at;
  // позиции-фото в учёт не идут: детали по фото нет ни на «Складе», ни в 1С
  // фото без уточнения детали в учёт не идут; уточнённые («?») — как обычные позиции
  // переносятся только отмеченные галочкой ✓
  const lines = o.items.filter((it) => it.done && (!it.photo || ordPhotoKnown(it))).map((it) => ({ it, qty: ordIssued(o, it) })).filter((l) => l.qty > 0);
  const photos = o.items.filter((it) => it.done && it.photo && !ordPhotoKnown(it)).length;
  const unchecked = o.items.filter((it) => !it.done).length;
  if (!lines.length) { alert(photos ? "Отмечены только фото без детали — в учёт переносить нечего." : "Отметьте галочкой ✓ позиции, которые перенести в учёт."); return; }
  if (!confirm((again ? "Заказ уже перенесён в учёт " + ordWhen(o.accounted_at) + ". Перенести ещё раз? Количество ПРИБАВИТСЯ к сегодняшней заявке.\n\n" : "")
    + "Перенести в учёт за сегодня: " + pluralRu(lines.length, "позицию", "позиции", "позиций") + " из заказа " + ordAuthor(o) + "?"
    + (unchecked ? "\nБез галочки (" + unchecked + ") не переносятся." : "")
    + (photos ? "\nПозиции-фото (" + photos + ") в учёт не переносятся." : ""))) return;
  // сначала отметка на сервере — без связи перенос не выполняется, иначе можно перенести дважды
  if (!(await ordSave(o, { accounted_at: new Date().toISOString(), items: o.items })) || !o.accounted_at) return;
  rebuildCrossIndexes();
  persistCurrentLocalOnly();
  const key = todayTicketKey(), e = entryFor(key);
  lines.forEach(({ it, qty }) => {
    // в «Учёте» позиция — как на «Складе» (код и название склада), если она там есть
    const w = it.code ? warehouseInfoFor(it.code, it.name) : null;
    const item = { code: w ? w.code : (it.code || ""), name: w ? w.name : it.name };
    const k = countKey("parts", item);
    if (e.counts[k] === undefined) { e.sections.parts.push(item); e.counts[k] = 0; }
    e.counts[k] += qty;
  });
  if (currentDate === key) bindCurrent();
  saveDataByDate();
  renderTicketList();
  document.getElementById("ordAccState").textContent = "✓ Учтено " + ordWhen(o.accounted_at) + " — в заявке № " + ticketNumberMap()[key] + " за сегодня.";
});

/* ---------- ⟳: обновить; при «!» — правки ремонтника: принять / отказать ---------- */
function ordRenderChanges(o) {
  const rows = ordDiff(o).map((d) => {
    const name = `<b>${escapeHtml(d.it.name)}</b>${d.it.code ? ` <span class="mono">${escapeHtml(d.it.code)}</span>` : ""}`;
    return d.kind === "add" ? `<li class="ord-ch-add">+ ${name} — ${d.it.qty} шт</li>`
      : d.kind === "del" ? `<li class="ord-ch-del">− ${name} — убрал</li>`
      : `<li class="ord-ch-qty">~ ${name} — было ${d.from}, стало ${d.it.qty}</li>`;
  });
  document.getElementById("ordChTitle").textContent = ordAuthor(o) + " изменил список";
  document.getElementById("ordChList").innerHTML = rows.join("");
}
document.getElementById("ordRefreshBtn").addEventListener("click", () => {
  const o = ordSelected();
  if (o && ordPending(o)) { ordRenderChanges(o); openModal("ordChangesOverlay"); return; }
  loadPeople().catch(() => {}); loadOrders().catch(() => {});
});
document.getElementById("ordChAccept").addEventListener("click", () => {
  const o = ordSelected();
  closeModal("ordChangesOverlay");
  if (!o || !ordPending(o)) return;
  // список сборки — по новому списку ремонтника; уже поставленное «выдано» сохраняется (не больше, чем просят)
  // заменённая hleb деталь ищется и по новой, и по прежней (у ремонтника может быть ещё прежняя)
  const had = new Map();
  ordItems(o).forEach((it) => { had.set(ordKey(it), it); if (it.was) had.set(ordKey({ ...it, ...it.was }), it); });
  const next = ordBare(o.items).map((it) => {
    const h = had.get(ordKey(it));
    if (!h) return it;
    const n = { ...it };
    if (h.issued != null) n.issued = Math.min(h.issued, it.qty);
    if (h.done) n.done = true;
    if (it.photo && ordPhotoKnown(h)) { n.code = h.code; n.name = h.name; }   // уточнённое фото не теряется
    if (h.was) { n.code = h.code; n.name = h.name; n.was = h.was; }            // и замена детали
    return n;
  });
  ordSave(o, { hleb_items: next, base_items: ordBare(o.items) });
});
document.getElementById("ordChReject").addEventListener("click", () => {
  const o = ordSelected();
  closeModal("ordChangesOverlay");
  if (o && ordPending(o)) ordSave(o, { items: ordCopy(o.base_items) });
});
document.getElementById("ordChClose").addEventListener("click", () => closeModal("ordChangesOverlay"));
document.getElementById("ordChangesOverlay").addEventListener("click", (e) => { if (e.target.id === "ordChangesOverlay") closeModal("ordChangesOverlay"); });

/* ---------- удаление заказа ---------- */
async function ordDelete(id) {
  const o = orders.find((x) => x.id === id);
  if (!o || !confirm("Удалить заказ " + ordAuthor(o) + " от " + ordWhen(o.sent_at) + "? Ремонтник его тоже больше не увидит.")) return;
  try {
    const r = await Auth.withTimeout(Auth.sb.from("parts_orders").delete().eq("id", id), 15000);
    if (r.error) throw r.error;
    const paths = [...new Set([...(o.items || []), ...(o.hleb_items || []), ...(o.base_items || [])].map((it) => it.photo).filter(Boolean))];
    if (paths.length) Auth.sb.storage.from(ORD_PHOTOS).remove(paths).catch(() => {});   // фото заказа — тоже
    orders = orders.filter((x) => x.id !== id);
    if (ordCurrent === id) selectOrder(null); else ordRender();
    renderOrdersBadge();
  } catch (e) { alert("Не удалось удалить (нет связи?): " + ((e && e.message) || e)); }
}

/* ---------- фото детали от ремонтника: «Изображение» → на весь экран ---------- */
const ORD_PHOTOS = "order_photos";
const ordPhotoUrls = {};
document.getElementById("ordBody").addEventListener("click", async (e) => {
  const b = e.target.closest(".ord-photo-btn");
  if (!b) return;
  const img = photoViewOpen(), path = b.dataset.photo;
  try {
    if (!ordPhotoUrls[path]) {
      const r = await Auth.sb.storage.from(ORD_PHOTOS).createSignedUrl(path, 3600);
      if (r.error) throw r.error;
      ordPhotoUrls[path] = r.data.signedUrl;
    }
    img.src = ordPhotoUrls[path];
  } catch (err) { photoViewClose(); alert("Фото не загрузилось (нет связи?): " + ((err && err.message) || err)); }
});

/* ---------- «?» у фото: что это за деталь (подсказки — со «Склада») ---------- */
/* ---------- нажатие на название: заменить деталь (то же окно, подсказки со «Склада») ---------- */
let ordIdentRow = null, ordIdentPick = null, ordIdentReplace = false;
const ordIdentInput = document.getElementById("ordIdentName"), ordIdentBox = document.getElementById("ordIdentSuggest");
document.getElementById("ordBody").addEventListener("click", (e) => {
  const b = e.target.closest(".ord-ident, .ord-name-edit"), o = ordSelected();
  if (!b || !o || (b.classList.contains("ord-name-edit") && o.accounted_at)) return;
  ordIdentRow = +b.closest("tr").dataset.i;
  const it = ordItems(o)[ordIdentRow];
  ordIdentReplace = !it.photo;
  document.getElementById("ordIdentTitle").textContent = ordIdentReplace ? "Заменить деталь" : "Что это за деталь?";
  document.getElementById("ordIdentHelp").textContent = ordIdentReplace
    ? (it.was ? "Ремонтник просил: " + (it.was.code ? it.was.code + " — " : "") + it.was.name + "." : "Ремонтник увидит новую деталь и прежнюю мелко — «вместо».")
    : "Пусто — фото снова «не уточнено» и в учёт не идёт.";
  ordIdentPick = ordIdentReplace || ordPhotoKnown(it) ? { code: it.code || "", name: it.name } : null;
  ordIdentInput.value = ordIdentPick ? ordIdentPick.name : "";
  document.getElementById("ordIdentCode").textContent = ordIdentPick && ordIdentPick.code ? ordIdentPick.code : "";
  ordIdentBox.classList.remove("open"); ordIdentBox.innerHTML = "";
  openModal("ordIdentOverlay");
  setTimeout(() => ordIdentInput.focus(), 50);
});
ordIdentInput.addEventListener("input", () => {
  ordIdentPick = null;
  document.getElementById("ordIdentCode").textContent = "";
  renderSuggestionsFrom(ordIdentBox, ordIdentInput.value, (r) => {
    ordIdentPick = { code: r.code || "", name: r.name };
    ordIdentInput.value = r.name;
    document.getElementById("ordIdentCode").textContent = r.code || "";
  }, warehouse, "На складе не найдено — можно вписать своим названием (тогда без кода).", { ocQty: true });
});
registerSuggestZone(ordIdentBox, [ordIdentInput]);
function ordIdentClose() { closeModal("ordIdentOverlay"); ordIdentBox.classList.remove("open"); ordIdentRow = null; }
document.getElementById("ordIdentCancel").addEventListener("click", ordIdentClose);
document.getElementById("ordIdentSave").addEventListener("click", () => {
  const o = ordSelected(), name = ordIdentInput.value.trim(), i = ordIdentRow;
  if (!o || i == null) { ordIdentClose(); return; }
  const pick = ordIdentPick && ordIdentPick.name === name ? ordIdentPick : { code: "", name };
  const replace = ordIdentReplace;
  ordIdentClose();
  if (replace) {
    const it0 = ordItems(o)[i];
    if (!name || !it0 || ((it0.code || "") === pick.code && it0.name === pick.name)) return;   // пусто или то же — ничего
    ordEditItem(o, i, (it) => {
      if (!it.was) it.was = { code: it.code || "", name: it.name };
      it.code = pick.code; it.name = pick.name;
      if (it.was.code === it.code && it.was.name === it.name) delete it.was;   // вернули как было
    }, true);
    return;
  }
  ordEditItem(o, i, (it) => {
    if (pick.name) { it.code = pick.code; it.name = pick.name; }
    else { it.code = ""; it.name = "Фото"; }   // пусто — снова «не уточнено»
  }, true);
});

/* ---------- «⋯» заказа: отменить, удалить ---------- */
document.getElementById("ordMoreBtn").addEventListener("click", (e) => { e.stopPropagation(); document.getElementById("ordMorePanel").classList.toggle("open"); });
document.addEventListener("click", (e) => { if (!e.target.closest(".ord-more-wrap")) document.getElementById("ordMorePanel").classList.remove("open"); });
document.getElementById("ordCancelBtn").addEventListener("click", () => {
  const o = ordSelected();
  document.getElementById("ordMorePanel").classList.remove("open");
  if (!o || o.accounted_at || o.status === "cancel") return;
  if (!confirm("Отменить заказ " + ordAuthor(o) + "? Ремонтник увидит «Отмена».")) return;
  ordSave(o, ordStatusPatch(o, "cancel"));
});
document.getElementById("ordDelBtn").addEventListener("click", () => {
  document.getElementById("ordMorePanel").classList.remove("open");
  if (ordCurrent) ordDelete(ordCurrent);
});

/* ---------- список, назад ---------- */
document.getElementById("ordCards").addEventListener("click", (e) => {
  const c = e.target.closest(".t-card");
  if (c) selectOrder(c.dataset.id);
});
document.getElementById("ordBackBtn").addEventListener("click", () => selectOrder(null));

/* ---------- всплывающее «Новый заказ» (правый нижний угол) ----------
   Новый отправленный заказ, о котором ещё не сообщали (id — в localStorage, общий для вкладок),
   → яркое окно с анимацией, короткий звук, мигающий заголовок вкладки, пока она в фоне.
   Висит до «Открыть» / ✕. Самый первый запуск только запоминает уже имеющиеся заказы. */
const ORD_NOTE_KEY = "sklad2_ord_notified_v1";
function ordNotifyNew() {
  const fresh = orders.filter((o) => o.status === "new" && o.sent_at);
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(ORD_NOTE_KEY) || "null"); } catch (e) {}
  const first = !Array.isArray(seen), had = new Set(first ? [] : seen);
  const toShow = first ? [] : fresh.filter((o) => !had.has(o.id));
  // храним только id ещё существующих заказов, чтобы список не рос
  const ids = new Set(orders.map((o) => o.id)), keep = [...had].filter((id) => ids.has(id));
  fresh.forEach((o) => { if (!keep.includes(o.id)) keep.push(o.id); });
  try { localStorage.setItem(ORD_NOTE_KEY, JSON.stringify(keep)); } catch (e) {}
  if (!toShow.length) return;
  toShow.forEach(ordShowNote);
  ordChime();
  ordBlinkTitle();
}
function ordShowNote(o) {
  const box = document.getElementById("ordNotes");
  if (!box || box.querySelector(`[data-id="${CSS.escape(o.id)}"]`)) return;
  const n = (o.items || []).length, el = document.createElement("div");
  el.className = "ord-note"; el.dataset.id = o.id; el.setAttribute("role", "alert");
  el.innerHTML = `<div class="ord-note-head"><span class="ord-note-bell" aria-hidden="true">🔔</span><b>Новый заказ</b>`
    + `<button type="button" class="ord-note-x" title="Закрыть" aria-label="Закрыть">✕</button></div>`
    + `<div class="ord-note-body">${ordAva(o)}<div><div class="ord-note-who">${escapeHtml(ordAuthor(o))}</div>`
    + `<div class="ord-note-sub">${pluralRu(n, "позиция", "позиции", "позиций")}${o.cell ? " · яч. " + escapeHtml(o.cell) : ""} · ${ordWhen(o.sent_at)}</div></div></div>`
    + `<button type="button" class="ord-note-open">Открыть</button>`;
  box.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("show")));
}
function ordHideNote(el) {
  el.classList.remove("show"); el.classList.add("hide");
  setTimeout(() => el.remove(), 350);
}
document.getElementById("ordNotes").addEventListener("click", (e) => {
  const el = e.target.closest(".ord-note");
  if (!el) return;
  if (e.target.closest(".ord-note-x")) { ordHideNote(el); return; }
  if (e.target.closest(".ord-note-open")) {
    ordHideNote(el);
    switchTab("orders"); selectOrder(el.dataset.id);
  }
});
// короткий двойной сигнал (браузер разрешает звук только после первого нажатия на странице)
let ordAudio = null;
function ordChime() {
  try {
    ordAudio = ordAudio || new (window.AudioContext || window.webkitAudioContext)();
    const a = ordAudio, t = a.currentTime;
    if (a.state === "suspended") a.resume().catch(() => {});
    [[880, 0], [1320, 0.16]].forEach(([f, d]) => {
      const o = a.createOscillator(), g = a.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.35);
      o.connect(g).connect(a.destination); o.start(t + d); o.stop(t + d + 0.4);
    });
  } catch (e) {}
}
// вкладка в фоне — заголовок мигает «🔔 Новый заказ», пока на неё не вернутся
let ordTitleTimer = null, ordTitle0 = "";
function ordBlinkTitle() {
  if (!document.hidden || ordTitleTimer) return;
  ordTitle0 = document.title; let on = false;
  ordTitleTimer = setInterval(() => { on = !on; document.title = on ? "🔔 Новый заказ" : ordTitle0; }, 1000);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && ordTitleTimer) { clearInterval(ordTitleTimer); ordTitleTimer = null; document.title = ordTitle0; }
});

/* ---------- ссылка из уведомления: /uchet/?ord=<id>#orders открывает этот заказ (один раз, параметр убирается) ---------- */
function ordDeepLink() {
  let id = null;
  try { id = new URLSearchParams(location.search).get("ord"); } catch (e) {}
  if (!id) return;
  try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) {}
  if (orders.some((o) => o.id === id)) { switchTab("orders"); selectOrder(id); }
}

/* ---------- уведомления на устройство: профиль → «Уведомления о заказах» (только админ; сервер — Supabase order-push) ---------- */
const PUSH_TXT = { on: "Включены ✓", off: "Выключены", denied: "Запрещены", "need-home": "Нужен экран «Домой»", unsupported: "Не поддерживаются" };
const PUSH_HINT = {
  denied: "Уведомления запрещены в браузере. Разрешите: значок замка у адреса → Уведомления → Разрешить.",
  "need-home": "На iPhone уведомления работают, только если сайт добавлен на экран «Домой»: Safari → Поделиться → На экран «Домой», затем открыть сайт оттуда.",
  unsupported: "Этот браузер не умеет получать уведомления."
};
async function pfPushRefresh(msg) {
  const btn = document.getElementById("pfPushBtn"), test = document.getElementById("pfPushTest"), hint = document.getElementById("pfPushHint");
  if (!btn) return;
  const show = MY_LOGIN === "hleb" && !!window.Push;
  btn.hidden = !show; test.hidden = true; hint.hidden = true;
  if (!show) return;
  const st = await Push.state();
  document.getElementById("pfPushState").textContent = PUSH_TXT[st] || "";
  btn.dataset.state = st; test.hidden = st !== "on";
  hint.textContent = msg || PUSH_HINT[st] || ""; hint.hidden = !hint.textContent;
}
document.getElementById("pfPushBtn").addEventListener("click", async () => {
  const st = document.getElementById("pfPushBtn").dataset.state;
  try {
    if (st === "on") await Push.disable();
    else if (st === "off") await Push.enable(MY_LOGIN);
  } catch (e) { return pfPushRefresh(e && e.message === "denied" ? PUSH_HINT.denied : "Не получилось включить: " + ((e && e.message) || "ошибка")); }
  pfPushRefresh();
});
document.getElementById("pfPushTest").addEventListener("click", async () => {
  try { const r = await Push.test(); pfPushRefresh(r && r.sent ? "Тест отправлен на " + pluralRu(r.sent, "устройство", "устройства", "устройств") : "Нет подписанных устройств"); }
  catch (e) { pfPushRefresh("Тест не отправился"); }
});
