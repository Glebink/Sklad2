'use strict';
/* База знаний — список: слева ячейки с названиями, справа — файлы выбранной ячейки строками
   (на телефоне — отдельным экраном, как заявки в «Учёте»). Нажатие на файл открывает его
   на весь экран (view.html): на ПК — в новой вкладке, в приложении на главном экране — в том же окне.
   hleb — админ: создаёт, переименовывает, двигает и удаляет ячейки, добавляет, двигает, удаляет
   и скачивает файлы. Остальные (boss, sklad) — только смотрят.
   Общее со страницей просмотра — common.js. */
const APP_VERSION = "v3.0";   // меняется вместе с uchet/js/core.js и CACHE_NAME в sw.js
function plural(n, a, b, c) { const m = n % 10, h = n % 100; return n + " " + (m === 1 && h !== 11 ? a : (m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c)); }
function saveCellsLocal(cells) { try { localStorage.setItem(CELLS_CACHE_KEY, JSON.stringify(cells)); } catch (e) {} }
const KIND_LABEL = { docx: "DOCX", xlsx: "XLSX", pdf: "PDF", image: "IMG" };
function fmtSize(n) {
  if (!n) return "";
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + " КБ";
  return (n / 1024 / 1024).toFixed(1).replace(".", ",") + " МБ";
}
function viewUrl(cellId, path) { return "view.html?cell=" + encodeURIComponent(cellId) + "&path=" + encodeURIComponent(path); }
function uncacheFile(path) {
  blobMem.delete(path);
  try { caches.open(FILE_CACHE).then((c) => c.delete(cacheKey(path))); } catch (e) {}
}

let cells = loadCellsLocal();
let currentId = null;
let MY_LOGIN = "", ROLE = null;
let query = "";
try { localStorage.setItem("sklad2_last_module", "baza"); } catch (e) {}
try { const c = window.Auth && Auth.cachedRole(); if (c) { ROLE = c.role; MY_LOGIN = c.login || ""; } } catch (e) {}
if (ROLE === "repair" || ROLE === "mover") location.replace(Auth.crewHome(Auth.cachedRole()));   // «парням» — «Заказ» или «Номера»
try { currentId = sessionStorage.getItem("sklad2_kb_sel") || null; } catch (e) {}

function isAdmin() { return MY_LOGIN === "hleb"; }
// окно открыто — страница под ним не прокручивается (стили — в ../uchet/style.css)
function syncModalLock() { document.documentElement.classList.toggle("modal-lock", !!document.querySelector(".modal-overlay.open")); }
function openModal(id) { $(id).classList.add("open"); syncModalLock(); }
function closeModal(id) { $(id).classList.remove("open"); syncModalLock(); }
function current() { return cells.find((c) => c.id === currentId) || null; }

$("appVersionBadge").textContent = APP_VERSION;
// значок профиля — первая буква логина (до входа — «?»)
function setProfileAva() { $("profileAva").textContent = (MY_LOGIN || "?").slice(0, 1).toUpperCase(); }
setProfileAva();
function applyRole() {
  document.body.classList.toggle("role-shift", ROLE === "shift");
  document.body.classList.toggle("kb-admin", isAdmin());
  $("kbNewBtn").hidden = !isAdmin();
  const a = window.Auth ? Auth.access(Object.assign({}, Auth.cachedRole(), { role: ROLE })) : {};
  const nl = $("modNomeraLink"); if (nl) nl.hidden = !(isAdmin() || (a.staff && a.nomera));   // бригадир / начальник — если включены «Номера»
  $("kbAddFileBtn").hidden = !isAdmin();
  $("kbCellMoreBtn").hidden = !isAdmin();
  $("kbDrop").hidden = !isAdmin();
}
applyRole();

/* ---------- раскладка: список / выбранная ячейка (как заявки в «Учёте») ---------- */
function updateLayout() {
  const c = current();
  document.body.classList.toggle("no-ticket", !c);
  document.body.classList.toggle("has-ticket", !!c);
  $("kbEmpty").hidden = !!c;
  $("kbView").hidden = !c;
  $("kbHeadTitle").textContent = c ? c.title : "База знаний";
}

/* ---------- список ячеек ---------- */
const FOLDER_ICO = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
function fmtDay(iso) {
  if (!iso) return "";
  const d = new Date(iso), t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "сегодня";
  if (d.toDateString() === y.toDateString()) return "вчера";
  return String(d.getDate()).padStart(2, "0") + "." + String(d.getMonth() + 1).padStart(2, "0");
}
function renderList() {
  const q = query.trim().toLowerCase();
  const list = cells.filter((c) => !q || c.title.toLowerCase().includes(q)
    || (c.files || []).some((f) => String(f.name || "").toLowerCase().includes(q)));
  const admin = isAdmin();
  $("kbCards").innerHTML = list.length ? list.map((c) => {
    const n = (c.files || []).length, day = fmtDay(c.updated_at);
    return `<button class="t-card kb-card${c.id === currentId ? " sel" : ""}" data-id="${esc(c.id)}">`
      + `<span class="kb-fold">${FOLDER_ICO}</span>`
      + `<span class="kb-card-main"><span class="kb-card-title">${esc(c.title)}</span>`
      + `<small>${n ? plural(n, "файл", "файла", "файлов") : "нет файлов"}${day ? " · " + day : ""}</small></span>`
      + (admin ? `<span class="t-menu-btn kb-card-more" role="button" tabindex="0" title="Действия" data-id="${esc(c.id)}">⋯</span>` : `<span class="kb-chev">›</span>`)
      + `</button>`;
  }).join("") : `<div class="t-empty">${q ? "Ничего не найдено" : (admin ? "Ячеек нет. Создайте кнопкой «+»." : "Ячеек пока нет.")}</div>`;
}
$("kbCards").addEventListener("click", (e) => {
  const mb = e.target.closest(".kb-card-more");
  if (mb) { e.stopPropagation(); openCellActs(mb.dataset.id); return; }
  const card = e.target.closest(".t-card");
  if (card) selectCell(card.dataset.id);
});
$("kbSearchInput").addEventListener("input", (e) => { query = e.target.value; renderList(); });

/* ---------- окно действий: с ячейкой или с файлом (hleb) ---------- */
let kbAct = null;   // { kind: "cell", id } | { kind: "file", idx }
function openActs(title, sub, items, ctx) {
  kbAct = ctx;
  $("kbActTitle").textContent = title; $("kbActSub").textContent = sub || "";
  $("kbActList").innerHTML = items.map(([act, label, danger]) => `<button type="button" data-act="${act}"${danger ? ` class="danger"` : ""}>${label}</button>`).join("");
  openModal("kbActSheet");
}
function openCellActs(id) {
  const c = cells.find((x) => x.id === id), i = cells.indexOf(c);
  if (!c || !isAdmin()) return;
  openActs(c.title, plural((c.files || []).length, "файл", "файла", "файлов"),
    [["rename", "Переименовать"], i > 0 && ["up", "Выше в списке"], i < cells.length - 1 && ["down", "Ниже в списке"], ["del", "Удалить ячейку", true]].filter(Boolean), { kind: "cell", id });
}
function openFileActs(idx) {
  const c = current(), f = c && (c.files || [])[idx];
  if (!f) return;
  const n = c.files.length;
  openActs(f.name, fmtSize(f.size), [["open", "Открыть"], ["dl", "Скачать"], idx > 0 && ["up", "Выше в списке"], idx < n - 1 && ["down", "Ниже в списке"], ["del", "Удалить файл", true]].filter(Boolean), { kind: "file", idx });
}
function closeActs() { kbAct = null; closeModal("kbActSheet"); }
$("kbActCancel").addEventListener("click", closeActs);
$("kbActSheet").addEventListener("click", (e) => {
  if (e.target.id === "kbActSheet") { closeActs(); return; }
  const b = e.target.closest("[data-act]"); if (!b || !kbAct) return;
  const ctx = kbAct, act = b.dataset.act;
  closeActs();
  if (ctx.kind === "cell") cellAction(act, ctx.id);
  else if (act === "open") { const c = current(), f = c && c.files[ctx.idx]; if (f) { if (isStandalone()) location.href = viewUrl(c.id, f.path); else window.open(viewUrl(c.id, f.path), "_blank"); } }
  else fileAction(act, ctx.idx);
});
$("kbCellMoreBtn").addEventListener("click", () => { if (currentId) openCellActs(currentId); });

function selectCell(id) {
  currentId = id && cells.some((c) => c.id === id) ? id : null;
  try { if (currentId) sessionStorage.setItem("sklad2_kb_sel", currentId); else sessionStorage.removeItem("sklad2_kb_sel"); } catch (e) {}
  renderList();
  updateLayout();
  renderView();
  window.scrollTo(0, 0);
}
$("kbBackBtn").addEventListener("click", () => selectCell(null));

/* ---------- загрузка с сервера ---------- */
async function loadCells() {
  if (!sb()) return;
  const r = await Auth.withTimeout(sb().from("kb_cells").select("id, title, position, files, updated_at").order("position").order("created_at"), 15000);
  if (r.error) throw r.error;
  const before = JSON.stringify(cells);
  cells = (r.data || []).map((c) => ({ ...c, files: Array.isArray(c.files) ? c.files : [] }));
  saveCellsLocal(cells);
  if (JSON.stringify(cells) === before) return;
  if (currentId && !current()) currentId = null;
  renderList();
  updateLayout();
  renderView();
}
async function refresh() {
  try { await loadCells(); }
  catch (e) { if (!cells.length) $("kbCards").innerHTML = `<div class="t-empty">Нет связи с сервером — список не загрузился.</div>`; }
}

/* ---------- действия hleb с ячейками ---------- */
let nameMode = null;   // { kind: "new" } | { kind: "rename", id }
function askName(mode, value) {
  nameMode = mode;
  $("kbNameTitle").textContent = mode.kind === "new" ? "Новая ячейка" : "Переименовать ячейку";
  $("kbNameInput").value = value || "";
  openModal("kbNameOverlay");
  setTimeout(() => { try { $("kbNameInput").focus(); $("kbNameInput").select(); } catch (e) {} }, 50);
}
$("kbNewBtn").addEventListener("click", () => askName({ kind: "new" }, ""));
$("kbNameNo").addEventListener("click", () => closeModal("kbNameOverlay"));
$("kbNameOverlay").addEventListener("click", (e) => { if (e.target.id === "kbNameOverlay") closeModal("kbNameOverlay"); });
$("kbNameInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("kbNameYes").click(); });
$("kbNameYes").addEventListener("click", async () => {
  const title = $("kbNameInput").value.trim();
  if (!title || !nameMode) return;
  closeModal("kbNameOverlay");
  try {
    if (nameMode.kind === "new") {
      const pos = cells.reduce((m, c) => Math.max(m, c.position || 0), 0) + 1;
      const r = await sb().from("kb_cells").insert({ title, position: pos }).select("id").single();
      if (r.error) throw r.error;
      await loadCells();
      selectCell(r.data.id);
    } else {
      const r = await sb().from("kb_cells").update({ title }).eq("id", nameMode.id);
      if (r.error) throw r.error;
      await loadCells();
    }
  } catch (e) { alert("Не удалось сохранить: " + errText(e)); }
});
async function cellAction(act, id) {
  const c = cells.find((x) => x.id === id);
  if (!c) return;
  try {
    if (act === "rename") { askName({ kind: "rename", id }, c.title); return; }
    if (act === "up" || act === "down") {
      const i = cells.indexOf(c), j = act === "up" ? i - 1 : i + 1;
      const o = cells[j];
      if (!o) return;
      // меняем местами; если позиции совпадали — разводим
      let pc = o.position, po = c.position;
      if (pc === po) { pc = act === "up" ? po - 0.5 : po + 0.5; }
      const r1 = await sb().from("kb_cells").update({ position: pc }).eq("id", c.id);
      if (r1.error) throw r1.error;
      const r2 = await sb().from("kb_cells").update({ position: po }).eq("id", o.id);
      if (r2.error) throw r2.error;
      await loadCells();
      return;
    }
    if (act === "del") {
      const n = (c.files || []).length;
      if (!confirm("Удалить ячейку «" + c.title + "»" + (n ? " и " + plural(n, "файл", "файла", "файлов") + " в ней" : "") + "? Это нельзя отменить.")) return;
      const paths = (c.files || []).map((f) => f.path);
      if (paths.length) { const rs = await sb().storage.from(BUCKET).remove(paths); if (rs.error) throw rs.error; }
      const r = await sb().from("kb_cells").delete().eq("id", c.id);
      if (r.error) throw r.error;
      paths.forEach(uncacheFile);
      if (currentId === c.id) currentId = null;
      await loadCells();
      selectCell(currentId);
    }
  } catch (e) { alert("Не удалось: " + errText(e)); }
}

/* ---------- файлы ячейки: добавление (hleb) ---------- */
const MAX_SIZE = 50 * 1024 * 1024;
const TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif"
};
function setStatus(t) { const s = $("kbStatus"); s.textContent = t || ""; s.hidden = !t; }
$("kbAddFileBtn").addEventListener("click", () => $("kbFileInput").click());
$("kbFileInput").addEventListener("change", (e) => {
  const list = Array.from(e.target.files || []);
  e.target.value = "";
  addFiles(list);
});
async function addFiles(list) {
  const c = current();
  if (!c || !list.length) return;
  const added = [], bad = [];
  for (let k = 0; k < list.length; k++) {
    const f = list[k];
    const ext = (f.name.match(/\.([a-z0-9]+)$/i) || [])[1];
    const type = TYPES[String(ext || "").toLowerCase()];
    if (!type) { bad.push(f.name + " — формат не поддерживается (нужен .docx, .xlsx, .pdf или картинка)"); continue; }
    if (f.size > MAX_SIZE) { bad.push(f.name + " — больше 50 МБ"); continue; }
    setStatus("Загрузка " + (k + 1) + " из " + list.length + ": " + f.name + "…");
    // в адресе файла — только латиница: хранилище не принимает русские буквы; имя для показа — в name
    const path = c.id + "/" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + "." + ext.toLowerCase();
    const r = await sb().storage.from(BUCKET).upload(path, f, { contentType: type, upsert: false });
    if (r.error) { bad.push(f.name + " — " + errText(r.error)); continue; }
    added.push({ path, name: f.name, type, size: f.size });
  }
  if (added.length) {
    // берём свежий список файлов с сервера, чтобы не потерять добавленное с другого устройства
    const fresh = await sb().from("kb_cells").select("files").eq("id", c.id).single();
    const files = (!fresh.error && Array.isArray(fresh.data.files) ? fresh.data.files : c.files || []).concat(added);
    const r = await sb().from("kb_cells").update({ files }).eq("id", c.id);
    if (r.error) bad.push("Не удалось сохранить список файлов: " + errText(r.error));
  }
  setStatus("");
  await refresh();
  if (bad.length) alert("Не загружено:\n" + bad.join("\n"));
}
async function fileAction(act, idx) {
  const c = current();
  if (!c) return;
  const files = (c.files || []).slice(), f = files[idx];
  if (!f) return;
  try {
    if (act === "dl") { downloadFile(f); return; }
    if (act === "up" || act === "down") {
      const j = act === "up" ? idx - 1 : idx + 1;
      if (!files[j]) return;
      [files[idx], files[j]] = [files[j], files[idx]];
      const r = await sb().from("kb_cells").update({ files }).eq("id", c.id);
      if (r.error) throw r.error;
      await loadCells();
      return;
    }
    if (act === "del") {
      if (!confirm("Удалить файл «" + f.name + "» из ячейки «" + c.title + "»?")) return;
      const rs = await sb().storage.from(BUCKET).remove([f.path]);
      if (rs.error) throw rs.error;
      files.splice(idx, 1);
      const r = await sb().from("kb_cells").update({ files }).eq("id", c.id);
      if (r.error) throw r.error;
      uncacheFile(f.path);
      await loadCells();
    }
  } catch (e) { alert("Не удалось: " + errText(e)); }
}
$("kbFiles").addEventListener("click", (e) => {
  const b = e.target.closest("[data-fmenu]");
  if (b) { e.preventDefault(); e.stopPropagation(); openFileActs(+b.dataset.fmenu); }
});
// ПК: файлы можно перетащить мышью на ячейку — как через «+ Файл»
["dragenter", "dragover"].forEach((ev) => $("kbView").addEventListener(ev, (e) => {
  if (!isAdmin() || !e.dataTransfer || ![...e.dataTransfer.types].includes("Files")) return;
  e.preventDefault(); $("kbDrop").classList.add("over");
}));
["dragleave", "drop"].forEach((ev) => $("kbView").addEventListener(ev, () => $("kbDrop").classList.remove("over")));
$("kbView").addEventListener("drop", (e) => {
  if (!isAdmin() || !e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault(); addFiles(Array.from(e.dataTransfer.files));
});
async function downloadFile(f) {
  if (!isAdmin()) return;
  try {
    const blob = await getFileBlob(f);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } catch (e) { alert("Не удалось скачать: " + errText(e)); }
}

/* ---------- файлы выбранной ячейки — строками; нажатие открывает файл ---------- */
function renderView() {
  const c = current();
  const box = $("kbFiles");
  if (!c) { box.innerHTML = ""; return; }
  $("kbViewTitle").textContent = c.title;
  const files = c.files || [];
  $("kbViewSub").textContent = files.length ? plural(files.length, "файл", "файла", "файлов") + " · " + fmtSize(files.reduce((t, f) => t + (f.size || 0), 0)) : "";
  if (!files.length) {
    box.innerHTML = `<div class="kb-empty">${isAdmin() ? "Файлов нет. Добавьте кнопкой «+ Файл»: Excel (.xlsx), Word (.docx), PDF или картинки." : "В этой ячейке пока нет файлов."}</div>`;
    return;
  }
  const admin = isAdmin(), target = isStandalone() ? "" : ` target="_blank"`;
  box.innerHTML = files.map((f, i) => {
    const kind = fileKind(f), ext = (String(f.name).match(/\.([a-z0-9]+)$/i) || [])[1];
    return `<a class="kb-row" href="${esc(viewUrl(c.id, f.path))}"${target} title="Открыть">`
      + `<span class="kb-ico kb-ico-${kind || "other"}">${esc((ext || KIND_LABEL[kind] || "?").toUpperCase().slice(0, 4))}</span>`
      + `<span class="kb-row-main"><span class="kb-row-name">${esc(f.name)}</span>`
      + `<span class="kb-row-sub">${fmtSize(f.size)}</span></span>`
      + (admin ? `<button class="iconbtn kb-dots" data-fmenu="${i}" title="Действия с файлом" aria-label="Действия с файлом">⋯</button>` : "")
      + `</a>`;
  }).join("");
}

/* ---------- меню разделов, аккаунт ---------- */
(function () {
  const btn = $("modMenuBtn"), panel = $("modMenuPanel");
  btn.addEventListener("click", (e) => { e.stopPropagation(); panel.classList.toggle("open"); });
  document.addEventListener("click", (e) => {
    if (!panel.classList.contains("open")) return;
    if (e.target.closest("#modMenuPanel") || e.target.closest("#modMenuBtn")) return;
    panel.classList.remove("open");
  });
  $("modKbBtn").addEventListener("click", () => panel.classList.remove("open"));
})();
$("profileBtn").addEventListener("click", () => {
  $("kbAccountLine").textContent = MY_LOGIN ? "Вы вошли как " + MY_LOGIN + (isAdmin() ? " — можно добавлять и менять ячейки и файлы." : " — только просмотр.") : "Вход не выполнен.";
  openModal("kbAccountOverlay");
});
$("kbAccountClose").addEventListener("click", () => closeModal("kbAccountOverlay"));
$("kbAccountOverlay").addEventListener("click", (e) => { if (e.target.id === "kbAccountOverlay") closeModal("kbAccountOverlay"); });
$("kbLogoutBtn").addEventListener("click", () => { closeModal("kbAccountOverlay"); if (window.Auth) Auth.logout(); });

/* ---------- старт ---------- */
if (currentId && !current()) currentId = null;
renderList();
updateLayout();
renderView();
if (window.Auth) {
  Auth.gate({
    onLogin: async () => {
      try {
        const r = await Auth.loadRole();
        if (r) { if (r.role === "repair" || r.role === "mover") { location.replace(Auth.crewHome(r)); return; } ROLE = r.role; MY_LOGIN = r.login; applyRole(); setProfileAva(); }
      } catch (e) {}
      await refresh();
      renderList();
      renderView();
    },
    onLogout: () => {}
  });
} else {
  $("kbCards").innerHTML = `<div class="t-empty">Не загрузилась библиотека входа — нет связи с сервером.</div>`;
}
// Возврат в приложение — свежий список (hleb мог что-то добавить с другого устройства)
document.addEventListener("visibilitychange", () => { if (!document.hidden && window.Auth) refresh(); });
