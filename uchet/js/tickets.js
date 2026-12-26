/* Учёт потребления — Левый столбец: список заявок на учёт, создание, комментарий, удаление.
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
/* ==================== Левый столбец: заявки на учёт ==================== */
let ticketQuery = "";
function pluralRu(n, a, b, c) {
  const m = n % 10, h = n % 100;
  return n + " " + (m === 1 && h !== 11 ? a : (m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c));
}
function ticketDateLong(key) {
  const [y, m, d] = key.slice(0, 10).split("-");
  return d + "." + m + "." + String(y).slice(2);
}
function updateLayoutClasses() {
  const cons = currentTab === "consumption";
  const inv = typeof invModeOn === "function" && invModeOn();   // раздел «Инвентаризация» (в виде «1С»)
  document.body.classList.toggle("inv-mode", inv);
  document.body.classList.toggle("inv-none", inv && !invSelected());
  const ord = typeof ordModeOn === "function" && ordModeOn();   // вкладка «Заказы»
  document.body.classList.toggle("ord-mode", ord);
  document.body.classList.toggle("ord-none", ord && !ordSelected());
  document.body.classList.toggle("has-list", cons || inv || ord);
  document.body.classList.toggle("no-ticket", cons && !currentDate);
  document.body.classList.toggle("has-ticket", cons && !!currentDate);
}
function ticketMatches(key, e, q) {
  // возвращает null (не подходит), [] (подходит по номеру/дате) или список найденных позиций
  const num = ticketNumberMap()[key];
  const head = ("№" + num + " " + num + " " + ticketDateLong(key) + " " + formatShort(key) + " " + (e.note || "")).toLowerCase();
  const found = [];
  ((e.sections && e.sections.parts) || []).forEach((it) => {
    const hay = ((it.name || "") + " " + (it.code || "")).toLowerCase();
    if (hay.indexOf(q) !== -1) found.push({ it, s: "parts" });
  });
  if (found.length) return found;
  return head.indexOf(q) !== -1 ? [] : null;
}
// Личная пометка «всё учтено»: сколько позиций заявки отмечено галочкой на этом устройстве и аккаунте.
// null — в заявке нет позиций (кружок не показываем).
function ticketCheckState(k, e) {
  const items = (e && e.sections && e.sections.parts) || [];
  if (!items.length) return null;
  const ch = localChecks[k] || {};
  return { done: items.filter((it) => ch[countKey("parts", it)]).length, total: items.length };
}
// Кольцо «учтено» (только hleb): пустое — ничего не отмечено, жёлтое заполняется по мере отметок; всё отмечено — зелёная ✓
function checkRing(st) {
  if (!st || MY_LOGIN !== "hleb") return "";
  if (st.done === st.total) return `<span class="t-ok" title="Все позиции отмечены">✓</span>`;
  // жёлтая дуга — доля отмеченных; внутри — «отмечено/всего» (длинное число — мельче)
  const L = 2 * Math.PI * 18, f = (L * st.done / st.total).toFixed(1), txt = st.done + "/" + st.total;
  return `<span class="t-ring${txt.length > 5 ? " long" : ""}" title="Отмечено ${st.done} из ${st.total}"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18" class="t-ring-bg"/>`
    + (st.done ? `<circle cx="20" cy="20" r="18" class="t-ring-fg" stroke-dasharray="${f} ${L.toFixed(1)}" transform="rotate(-90 20 20)"/>` : "")
    + `</svg>${txt}</span>`;
}
function authorLabel(login) { const l = String(login || ""); return l.charAt(0).toUpperCase() + l.slice(1); }
// Группа заявки по дате: «Сегодня», «Вчера», «Ранее»
function ticketGroup(k) {
  const d = k.slice(0, 10), t = todayStr();
  if (d === t) return "Сегодня";
  const y = new Date(t + "T12:00:00"); y.setDate(y.getDate() - 1);
  return d === y.toISOString().slice(0, 10) ? "Вчера" : (d > t ? "Позже" : "Ранее");
}
// Под номером: время создания (если известно и заявка сегодняшняя/вчерашняя), иначе дата «ДД.ММ»
function ticketWhen(k, e) {
  const g = ticketGroup(k);
  if (e.created && (g === "Сегодня" || g === "Вчера")) { const d = new Date(e.created), p = (n) => String(n).padStart(2, "0"); return p(d.getHours()) + ":" + p(d.getMinutes()); }
  return k.slice(8, 10) + "." + k.slice(5, 7);
}
function ticketMenuHtml(k) {
  return `<span class="t-menu-wrap"><span class="t-menu-btn" role="button" tabindex="0" title="Действия" aria-label="Действия">⋯</span>`
    + `<span class="t-menu"><span class="t-act" role="button" data-act="note" data-key="${escapeHtml(k)}">✎ Комментарий</span>`
    + `<span class="t-act" role="button" data-act="copy" data-key="${escapeHtml(k)}">⧉ Копировать</span>`
    + `<span class="t-act" role="button" data-act="cut" data-key="${escapeHtml(k)}">✂ Вырезать</span>`
    + (ticketClip && ticketClip.from !== k   // в ту же заявку не вставляем — удвоило бы количество
        ? `<span class="t-act" role="button" data-act="paste" data-key="${escapeHtml(k)}">📋 Вставить (${ticketClip.lines.length})</span>` : "")
    + `<span class="t-act danger" role="button" data-act="del" data-key="${escapeHtml(k)}">🗑 Удалить</span></span></span>`;
}
/* Список заявок (20.12): группы «Сегодня / Вчера / Ранее», строки в одной карточке:
   слева «№N» и время (или дата), в середине число позиций, чужой автор ярлыком и комментарий, справа кольцо «учтено».
   Действия (hleb): ПК — «⋯» при наведении или правый клик; телефон — долгое нажатие (окно снизу). */
function renderTicketList() {
  const box = document.getElementById("ticketCards");
  if (!box) return;
  const nums = ticketNumberMap();
  const q = ticketQuery.trim().toLowerCase();
  const keys = ticketKeys().slice().reverse();   // новые сверху
  const groups = [];
  keys.forEach((k) => {
    const e = dataByDate[k];
    let found = [];
    if (q) { const r = ticketMatches(k, e, q); if (r === null) return; found = r; }
    const cnt = entryItemCount(e);
    const shown = found.slice(0, 6).map((f) => {
      const qty = (e.counts || {})[countKey(f.s, f.it)] || 0;
      return `<div class="t-hit"><span class="t-hit-name">${escapeHtml(f.it.name || "")}</span>`
        + `<span class="t-hit-meta">${f.it.code ? escapeHtml(f.it.code) + " · " : ""}${qty} шт</span></div>`;
    }).join("");
    const more = found.length > 6 ? `<div class="t-hit-more">и ещё ${found.length - 6}</div>` : "";
    const g = ticketGroup(k);
    if (!groups.length || groups[groups.length - 1].name !== g) groups.push({ name: g, rows: [] });
    groups[groups.length - 1].rows.push(`<button class="t-card t-line${k === currentDate ? " sel" : ""}" data-key="${escapeHtml(k)}">`
      + `<span class="t-line-main"><span class="t-id"><b class="mono">№${nums[k]}</b><small>${ticketWhen(k, e)}</small></span>`
      + `<span class="t-mid"><span class="t-cnt">${pluralRu(cnt, "позиция", "позиции", "позиций")}`
      + `${e.by && e.by !== MY_LOGIN ? `<span class="t-who">${escapeHtml(authorLabel(e.by))}</span>` : ""}</span>`
      + `${e.note ? `<span class="t-note" title="${escapeHtml(e.note)}">${escapeHtml(e.note)}</span>` : ""}</span>`
      + (canDeleteTickets() ? ticketMenuHtml(k) : "")
      + checkRing(ticketCheckState(k, e)) + `</span>`
      + `${shown}${more}`
      + `</button>`);
  });
  box.innerHTML = groups.length ? groups.map((g) => `<div class="t-group">${g.name}</div><div class="t-glist">${g.rows.join("")}</div>`).join("")
    : `<div class="t-empty">${q ? "Ничего не найдено" : "Заявок на учёт нет. Создайте кнопкой «+»."}</div>`;
}
function afterTicketChange() {
  caHistory.reset();
  selectedCA.parts.clear();
  renderAll();
  renderTicketList();
  updateAddPanelVisibility();
  try { window.scrollTo(0, 0); } catch (e) {}
}
function selectTicket(key) {
  if (key === currentDate) { afterTicketChange(); return; }
  persistCurrentLocalOnly();
  currentDate = key && dataByDate[key] ? key : null;
  bindCurrent();
  try { if (currentDate) sessionStorage.setItem("sklad2_sel_ticket", currentDate); else sessionStorage.removeItem("sklad2_sel_ticket"); } catch (e) {}
  afterTicketChange();
}
// date — дата заявки «ГГГГ-ММ-ДД» (hleb выбирает при создании), по умолчанию сегодня.
function createTicket(note, date) {
  if (shiftTodayTicket()) return;
  persistCurrentLocalOnly();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date : todayStr();
  let key = d, n = 1;
  while (dataByDate[key]) { n++; key = d + "#" + n; }
  dataByDate[key] = emptyEntry();
  dataByDate[key].created = Date.now();          // пустая заявка удалится сама через час
  if (MY_LOGIN) dataByDate[key].by = MY_LOGIN;   // автор заявки (показывается в карточке)
  if (note) dataByDate[key].note = note;         // комментарий hleb — рядом с номером в карточке
  currentDate = key;
  bindCurrent();
  saveDataByDate();
  try { sessionStorage.setItem("sklad2_sel_ticket", currentDate); } catch (e) {}
  afterTicketChange();
}
// Одна заявка в день на аккаунт (кроме hleb): если своя за сегодня уже есть, открываем её, а не создаём новую.
function shiftTodayTicket() {
  if (!MY_LOGIN || MY_LOGIN === "hleb") return null;
  const t = todayStr();
  return ticketKeys().find((k) => k.slice(0, 10) === t && dataByDate[k].by === MY_LOGIN) || null;
}
document.getElementById("ticketNewBtn").addEventListener("click", () => {
  const own = shiftTodayTicket();
  if (own) { selectTicket(own); alert("На сегодня заявка уже есть. Добавляйте позиции в неё."); return; }
  const hleb = MY_LOGIN === "hleb";
  const note = document.getElementById("newTicketNote");
  note.value = "";
  note.hidden = !hleb;
  document.getElementById("newTicketSeg").hidden = !hleb;   // дату выбирает только hleb, у остальных — сегодня
  setNewTicketDay("0");
  openModal("newTicketOverlay");
});
/* Дата новой заявки: «Сегодня» / «Завтра» / «Другая дата» (тогда появляется календарь). */
function setNewTicketDay(d) {
  const date = document.getElementById("newTicketDate");
  document.querySelectorAll("#newTicketSeg .ms-opt").forEach((b) => b.classList.toggle("active", b.dataset.d === d));
  date.hidden = d !== "other";
  if (d !== "other") date.value = mskDateStr(Number(d));
  updateNewTicketText();
}
const WEEKDAYS = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
function updateNewTicketText() {
  const d = document.getElementById("newTicketDate").value || todayStr();
  const t = new Date(d + "T12:00");
  // номер — по дате: после всех заявок этой даты и раньше
  const n = ticketKeys().filter((k) => k.slice(0, 10) <= d).length + 1;
  document.getElementById("newTicketText").textContent = "Заявка №" + n + " · " + WEEKDAYS[t.getDay()] + ", " + t.getDate() + " " + MONTHS_FULL_GEN[t.getMonth()]
    + (d.slice(0, 4) !== todayStr().slice(0, 4) ? " " + d.slice(0, 4) : "");
}
document.getElementById("newTicketSeg").addEventListener("click", (e) => {
  const b = e.target.closest(".ms-opt"); if (!b) return;
  setNewTicketDay(b.dataset.d);
  if (b.dataset.d === "other") { const i = document.getElementById("newTicketDate"); try { i.showPicker(); } catch (er) { i.focus(); } }
});
document.getElementById("newTicketDate").addEventListener("input", updateNewTicketText);
document.getElementById("newTicketNo").addEventListener("click", () => closeModal("newTicketOverlay"));
document.getElementById("newTicketOverlay").addEventListener("click", (e) => {
  if (e.target.id === "newTicketOverlay") closeModal("newTicketOverlay");
});
document.getElementById("newTicketYes").addEventListener("click", () => {
  closeModal("newTicketOverlay");
  const hleb = MY_LOGIN === "hleb";
  createTicket(hleb ? document.getElementById("newTicketNote").value.trim() : "",
               hleb ? document.getElementById("newTicketDate").value : "");
});
document.getElementById("ticketBackBtn").addEventListener("click", () => selectTicket(null));
/* ---------- Копировать / вырезать / вставить (hleb, меню «⋮» заявки) ----------
   Берутся только позиции БЕЗ галочки (отмеченные уже учтены в своём дне). «Вставить» в другую заявку
   прибавляет их количество; после вставки вырезанного они убираются из исходной заявки (не раньше —
   ничего не теряется, если вставить так и не нажали). Буфер — на этом устройстве. */
const TICKET_CLIP_KEY = "sklad2_ticket_clip_v1";
let ticketClip = null;
try { ticketClip = JSON.parse(localStorage.getItem(TICKET_CLIP_KEY) || "null"); } catch (e) {}
function saveTicketClip() { try { if (ticketClip) localStorage.setItem(TICKET_CLIP_KEY, JSON.stringify(ticketClip)); else localStorage.removeItem(TICKET_CLIP_KEY); } catch (e) {} }
function ticketToast(text) {
  let t = document.getElementById("ticketToast");
  if (!t) { t = document.createElement("div"); t.id = "ticketToast"; t.className = "ticket-toast"; document.body.appendChild(t); }
  t.textContent = text; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600);
}
function ticketClipTake(key, mode) {
  persistCurrentLocalOnly();
  const e = dataByDate[key], ch = localChecks[key] || {};
  const lines = e.sections.parts.filter((it) => !ch[countKey("parts", it)])
    .map((it) => ({ item: JSON.parse(JSON.stringify(it)), qty: e.counts[countKey("parts", it)] || 0 }))
    .filter((l) => l.qty > 0);
  const n = ticketNumberMap()[key];
  if (!lines.length) { ticketToast("В заявке № " + n + " нет неотмеченных позиций."); return; }
  ticketClip = { mode, from: key, lines };
  saveTicketClip();
  renderTicketList();
  ticketToast((mode === "cut" ? "Вырезано" : "Скопировано") + " из № " + n + ": " + pluralRu(lines.length, "позиция", "позиции", "позиций") + ". Откройте «⋮» нужной заявки → «Вставить».");
}
function ticketClipPaste(key) {
  const clip = ticketClip;
  if (!clip || !dataByDate[key] || clip.from === key) return;
  persistCurrentLocalOnly();
  const to = entryFor(key);
  clip.lines.forEach(({ item, qty }) => {
    const k = countKey("parts", item);
    if (to.counts[k] === undefined) { to.sections.parts.push(JSON.parse(JSON.stringify(item))); to.counts[k] = 0; }
    to.counts[k] += qty;
  });
  let moved = clip.lines.length;
  if (clip.mode === "cut" && dataByDate[clip.from]) {   // убрать из исходной (если её ещё не удалили)
    const from = entryFor(clip.from), ch = localChecks[clip.from] || {};
    clip.lines.forEach(({ item, qty }) => {
      const k = countKey("parts", item);
      if (from.counts[k] === undefined || ch[k]) return;   // уже убрали или отметили — не трогаем
      from.counts[k] -= qty;
      if (from.counts[k] <= 0) {
        delete from.counts[k];
        from.sections.parts = from.sections.parts.filter((it) => countKey("parts", it) !== k);
      }
    });
    ticketClip = null;
    saveTicketClip();
  }
  caHistory.reset();
  bindCurrent();
  saveDataByDate();
  renderAll();
  renderTicketList();
  ticketToast("Вставлено в № " + ticketNumberMap()[key] + ": " + pluralRu(moved, "позиция", "позиции", "позиций") + (clip.mode === "cut" ? " (из № " + (ticketNumberMap()[clip.from] || "—") + " убраны)." : "."));
}
function closeTicketMenus() { document.querySelectorAll(".t-menu-wrap.open").forEach((w) => w.classList.remove("open")); }
document.addEventListener("click", (e) => { if (!e.target.closest(".t-menu-wrap")) closeTicketMenus(); });
// Комментарий заявки (только hleb): правка в отдельном окне
let ticketNoteKey = null;
function openTicketNote(key) {
  ticketNoteKey = key;
  document.getElementById("ticketNoteTitle").textContent = "Комментарий к заявке № " + ticketNumberMap()[key];
  const inp = document.getElementById("ticketNoteInput");
  inp.value = (dataByDate[key] && dataByDate[key].note) || "";
  openModal("ticketNoteOverlay");
  setTimeout(() => { inp.focus(); const end = inp.value.length; inp.setSelectionRange(end, end); }, 50);
}
function closeTicketNote() { ticketNoteKey = null; closeModal("ticketNoteOverlay"); }
document.getElementById("ticketNoteCancel").addEventListener("click", closeTicketNote);
document.getElementById("ticketNoteOverlay").addEventListener("click", (e) => { if (e.target.id === "ticketNoteOverlay") closeTicketNote(); });
document.getElementById("ticketNoteSave").addEventListener("click", () => {
  const key = ticketNoteKey;
  if (!key || !dataByDate[key] || !canDeleteTickets()) { closeTicketNote(); return; }
  const v = document.getElementById("ticketNoteInput").value.trim();
  if (v) dataByDate[key].note = v; else delete dataByDate[key].note;
  saveDataByDate();
  closeTicketNote();
  renderTicketList();
});
document.getElementById("ticketCards").addEventListener("click", (e) => {
  const mb = e.target.closest(".t-menu-btn");
  if (mb) {
    e.stopPropagation();
    const w = mb.parentElement, was = w.classList.contains("open");
    closeTicketMenus();
    w.classList.toggle("open", !was);
    return;
  }
  const act = e.target.closest(".t-act");
  if (act) { e.stopPropagation(); closeTicketMenus(); ticketAct(act.dataset.act, act.dataset.key); return; }
  if (e.target.closest(".t-menu")) return;
  if (ticketHoldFired) { ticketHoldFired = false; return; }   // долгое нажатие уже открыло окно действий
  const c = e.target.closest(".t-card");
  if (c) selectTicket(c.dataset.key === currentDate ? null : c.dataset.key);   // повторный тап снимает выбор
});
// Действие с заявкой (только hleb): комментарий, копировать / вырезать неотмеченные, вставить, удалить
function ticketAct(act, key) {
  if (!canDeleteTickets()) return;
  const e2 = dataByDate[key];
  if (!e2) return;
  if (act === "note") { openTicketNote(key); return; }
  if (act === "copy" || act === "cut") { ticketClipTake(key, act); return; }
  if (act === "paste") { ticketClipPaste(key); return; }
  if (act === "del") openConfirmDelete("ticket",
    `Удалить заявку на учёт № ${ticketNumberMap()[key]} за ${formatFull(key)} (${pluralRu(entryItemCount(e2), "позиция", "позиции", "позиций")})? Удаление уйдёт на сервер и на все устройства.`, key);
}
// ПК: правый клик по заявке — то же меню, что «⋯»
document.getElementById("ticketCards").addEventListener("contextmenu", (e) => {
  const c = e.target.closest(".t-card"); if (!c || !canDeleteTickets() || e.pointerType === "touch") return;
  const w = c.querySelector(".t-menu-wrap"); if (!w) return;
  e.preventDefault(); closeTicketMenus(); w.classList.add("open");
});
// Телефон: долгое нажатие (~0,45 с) на заявку — окно действий снизу; сдвиг пальца (прокрутка) — отмена
let ticketHoldFired = false, ticketActKey = null;
(function () {
  const box = document.getElementById("ticketCards");
  let t = 0, card = null, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(t); t = 0; if (card) card.classList.remove("holding"); card = null; };
  box.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || !canDeleteTickets()) return;
    const c = e.target.closest(".t-card"); if (!c) return;
    stop(); card = c; x0 = e.clientX; y0 = e.clientY; c.classList.add("holding");
    t = setTimeout(() => { const c2 = card; stop(); if (!c2) return; ticketHoldFired = true; try { if (navigator.vibrate) navigator.vibrate(15); } catch (er) {} openTicketActs(c2.dataset.key); }, 450);
  });
  box.addEventListener("pointermove", (e) => { if (card && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => box.addEventListener(ev, stop));
  box.addEventListener("contextmenu", (e) => { if (e.target.closest(".t-card") && (card || ticketHoldFired)) e.preventDefault(); });
  window.addEventListener("scroll", stop, { passive: true });
})();
function openTicketActs(key) {
  const e = dataByDate[key]; if (!e) return;
  ticketActKey = key;
  const st = ticketCheckState(key, e);
  document.getElementById("tActTitle").textContent = "Заявка №" + ticketNumberMap()[key] + " · " + key.slice(8, 10) + "." + key.slice(5, 7);
  document.getElementById("tActSub").textContent = pluralRu(entryItemCount(e), "позиция", "позиции", "позиций") + (st ? " · учтено " + st.done : "");
  const paste = document.getElementById("tActPaste");
  paste.hidden = !(ticketClip && ticketClip.from !== key);
  if (!paste.hidden) paste.textContent = "📋 Вставить (" + ticketClip.lines.length + ")";
  openModal("ticketActSheet");
}
document.getElementById("ticketActSheet").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (e.target.id !== "ticketActSheet" && !b) return;
  closeModal("ticketActSheet");
  setTimeout(() => { ticketHoldFired = false; }, 0);
  if (b && b.dataset.act !== "cancel" && ticketActKey) ticketAct(b.dataset.act, ticketActKey);
});
document.getElementById("ticketSearchInput").addEventListener("input", (e) => {
  ticketQuery = e.target.value;
  renderTicketList();
});
// Поиск спрятан за лупой: нажатие раскрывает поле; пустое поле при потере фокуса или Esc снова сворачивается в лупу
function ticketSearchOpen(open) {
  document.getElementById("ticketSearchField").hidden = !open;
  const b = document.getElementById("ticketSearchBtn"); b.hidden = open; b.setAttribute("aria-expanded", String(open));
  if (open) document.getElementById("ticketSearchInput").focus();
}
document.getElementById("ticketSearchBtn").addEventListener("click", () => ticketSearchOpen(true));
document.getElementById("ticketSearchInput").addEventListener("blur", () => { if (!ticketQuery.trim()) ticketSearchOpen(false); });
document.getElementById("ticketSearchInput").addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  e.target.value = ""; ticketQuery = ""; renderTicketList(); ticketSearchOpen(false);
});
