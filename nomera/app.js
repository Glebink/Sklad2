'use strict';
/* Номера на самокаты (роли mover, foreman и hleb).
   Мувер сканирует QR на самокате (внутри — ссылка вида https://go.yandex/scooters?number=HC188A, берём номер),
   отмечает, какие номера нужны (передний, задний, левый, правый), и самокат попадает в общий список дня.
   Тот, кто клеит, видит список, берёт самокат («Взять» → «В работе») и отмечает сделанные номера;
   когда отмечены все нужные — статус «Готово» ставит сервер.
   Данные — таблица plate_jobs (один день — один список, день по Москве; прошлые дни — «История», только чтение).
   Статус и день считает триггер plate_jobs_guard, права проверяет RLS. Realtime — список обновляется сразу.
   Сканер: камера (getUserMedia) + jsQR из lib/ — одинаково на iPhone и Android; запасной путь — снимок QR и ввод вручную. */
const APP_VERSION = "v3.0";   // меняется вместе с uchet/js/core.js, baza/app.js, zakaz/app.js и CACHE_NAME в sw.js
const CACHE_KEY = "sklad2_nomera_today_v1";
const PLATES = [["front", "Передний", "Пер"], ["rear", "Задний", "Зад"], ["left", "Левый", "Лев"], ["right", "Правый", "Прав"]];
const PLATE_NAME = { front: "передний", rear: "задний", left: "левый", right: "правый" };
const STATUS = { "new": "Новый", work: "В работе", done: "Готово" };

const $ = (id) => document.getElementById(id);
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function sb() { return window.Auth && Auth.sb; }
function errText(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
function plural(n, a, b, c) { const m = n % 10, h = n % 100; return n + " " + (m === 1 && h !== 11 ? a : (m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c)); }
let modalLockY = 0;
function syncModalLock() {
  const on = !!document.querySelector(".modal-overlay.open, .nm-scanner:not([hidden])"), html = document.documentElement;
  if (on === html.classList.contains("modal-lock")) return;
  if (on) { modalLockY = window.pageYOffset; document.body.style.top = -modalLockY + "px"; html.classList.add("modal-lock"); }
  else { html.classList.remove("modal-lock"); document.body.style.top = ""; window.scrollTo(0, modalLockY); }
}
function openModal(id) { $(id).classList.add("open"); syncModalLock(); }
function closeModal(id) { $(id).classList.remove("open"); syncModalLock(); }
let toastTimer = 0;
function toast(msg) {
  const t = $("nmToast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}
// «Сегодня» — по Москве (как на сервере)
function todayStr() { return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10); }
function fmtDay(d) { const p = String(d).split("-"); return p[2] + "." + p[1] + "." + p[0]; }
function fmtTime(iso) { const d = new Date(new Date(iso).getTime() + 3 * 3600 * 1000), p = (n) => String(n).padStart(2, "0"); return p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()); }

/* ---------- доступ: hleb, бригадир и «парни» с включёнными «Номерами» (Auth.access); остальных — в их разделы ---------- */
let ROLE = null, LOGIN = "", ACCESS = null;
try { const c = window.Auth && Auth.cachedRole(); if (c) { ROLE = c.role; LOGIN = c.login || ""; ACCESS = Auth.access(c); } } catch (e) {}
function leaveIfNotAllowed() {
  if (!ROLE || ACCESS.nomera) return false;
  location.replace(ACCESS.crew ? "../zakaz/" : "../uchet/");   // в «Заказе» — экран «Доступ не включён», если и он выключен
  return true;
}
// Меню разделов «Номера ▾» — у hleb и бригадира (Учёт / База знаний / Номера); у «парня» — просто название,
// а при включённом «Заказе» — нижняя панель «Заявки · Склад · Номера».
function applyRole() {
  const crew = !!ACCESS && ACCESS.crew;
  document.body.classList.toggle("nm-mover", !ACCESS || crew);   // роль ещё неизвестна — тоже без меню
  const bar = crew && ACCESS.zakaz;
  $("crewTabbar").hidden = !bar;
  $("tbStock").hidden = !(bar && ACCESS.sklad);
  document.body.classList.toggle("has-tabbar", bar);
}
if (!leaveIfNotAllowed()) { try { localStorage.setItem("sklad2_last_module", "nomera"); } catch (e) {} }
applyRole();
$("appVersionBadge").textContent = APP_VERSION;
// значок профиля — первая буква логина (до входа — «?»)
function setProfileAva() { $("profileAva").textContent = (LOGIN || "?").slice(0, 1).toUpperCase(); }
setProfileAva();

/* ---------- состояние ---------- */
let today = todayStr();
let jobs = [];                 // сегодняшний список
let names = {};                // логин → имя
let filter = "queue";
let mode = "today";            // today / hist
let histDay = null, histRows = [];
try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); if (c && c.day === today) jobs = c.jobs || []; } catch (e) {}
function saveCache() { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ day: today, jobs })); } catch (e) {} }
function nameOf(login) { return names[login] || login || ""; }
function findJob(code) { return jobs.find((j) => j.code === code) || null; }

/* ---------- сервер ---------- */
const COLS = "id, day, code, need, done, status, author, taken_by, created_at, updated_at";
function setDot(state, title) { const d = $("syncDot"); d.className = "sync-dot " + (state || ""); d.title = title || ""; }
async function loadToday() {
  today = todayStr();
  const r = await Auth.withTimeout(sb().from("plate_jobs").select(COLS).eq("day", today).order("created_at", { ascending: false }), 15000);
  if (r.error) throw r.error;
  jobs = r.data || []; saveCache(); render();
}
async function loadNames() {
  const r = await Auth.withTimeout(sb().from("profiles").select("login, name"), 15000);
  if (r.error || !r.data) return;
  names = {}; r.data.forEach((p) => { names[p.login] = p.name || p.login; });
  const me = names[LOGIN]; $("nmMeName").textContent = me || LOGIN || "—";
}
async function refresh() {
  try { await Promise.all([loadToday(), loadNames()]); setDot("ok"); if (mode === "hist") await loadHist(); }
  catch (e) { setDot("err", "Нет связи с сервером — показан сохранённый список."); render(); }
}
let channel = null;
function startRealtime() {
  if (channel || !sb() || !sb().channel) return;
  try {
    channel = sb().channel("plate_jobs_live")
      .on("postgres_changes", { event: "*", schema: "public", table: "plate_jobs" }, () => { loadToday().catch(() => {}); })
      .subscribe();
  } catch (e) { channel = null; }
}
async function dbUpdate(job, patch) {
  try {
    const r = await Auth.withTimeout(sb().from("plate_jobs").update(patch).eq("id", job.id).select(COLS), 15000);
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) { toast("Нельзя изменить: день закончился или запись убрали"); await loadToday(); return false; }
    Object.assign(job, r.data[0]); saveCache(); render(); return true;
  } catch (e) { toast("Не сохранилось: " + errText(e)); return false; }
}

/* ---------- список ---------- */
function visible(j) {
  return filter === "all" || (filter === "queue" ? j.status === "new" : j.status === filter);
}
// Карточка самоката: номер, статус, ⋯ (Изменить / Убрать); только нужные номера полными словами
// (нажатие — сделан / не сделан); одна заметная кнопка: «Взять в работу» или «Готово — все номера».
function cardHtml(j, readonly) {
  const plates = PLATES.filter((p) => j.need.indexOf(p[0]) >= 0).map((p) => {
    const done = j.done.indexOf(p[0]) >= 0;
    return `<button type="button" class="nm-pl ${done ? "done" : "need"}${readonly ? "" : " tap"}" data-p="${p[0]}"${readonly ? " tabindex=\"-1\"" : ""}>${p[1]}${done ? " ✓" : ""}</button>`;
  }).join("");
  const main = readonly ? "" : j.status === "new" ? `<button class="nm-main" data-act="take">Взять в работу</button>`
    : j.status === "work" ? `<button class="nm-main" data-act="finish">Готово — все номера</button>` : "";
  const more = readonly ? "" : `<button type="button" class="nm-more-btn" data-act="more" aria-label="Изменить или убрать" title="Изменить или убрать">⋯</button>`
    + `<div class="nm-more"><button data-act="edit">Изменить номера</button><button class="nm-del" data-act="del">Убрать из очереди</button></div>`;
  const who = j.taken_by ? "делает " + esc(nameOf(j.taken_by)) : "принёс " + esc(nameOf(j.author));
  return `<div class="nm-card st-${j.status}" data-id="${esc(j.id)}">`
    + `<div class="nm-row"><span class="nm-num">${esc(j.code)}</span><span class="nm-st st-${j.status}">${STATUS[j.status]}</span><span class="nm-grow"></span>${more}</div>`
    + `<div class="nm-meta">${who} · ${fmtTime(j.created_at)}</div>`
    + `<div class="nm-plates">${plates}</div>` + main + `</div>`;
}
function render() {
  const cnt = { "new": 0, work: 0, done: 0 };
  jobs.forEach((j) => { cnt[j.status]++; });
  $("nmCntQueue").textContent = cnt["new"] || ""; $("nmCntWork").textContent = cnt.work || ""; $("nmCntDone").textContent = cnt.done || "";
  const list = jobs.filter(visible);
  // новые — старые выше (кто раньше принёс, тот раньше в работу); остальные — свежие сверху
  list.sort((a, b) => filter === "queue" || (filter === "all" && a.status === "new" && b.status === "new") ? (a.created_at < b.created_at ? -1 : 1) : (a.created_at < b.created_at ? 1 : -1));
  $("nmList").innerHTML = list.length ? list.map((j) => cardHtml(j, false)).join("")
    : `<div class="t-empty">${jobs.length ? "В этом разделе пусто." : "Сегодня самокатов ещё нет. Отсканируйте QR."}</div>`;
}
$("nmFilter").addEventListener("click", (e) => {
  const b = e.target.closest("[data-f]"); if (!b) return;
  filter = b.dataset.f;
  Array.prototype.forEach.call($("nmFilter").querySelectorAll(".ms-opt"), (x) => x.classList.toggle("active", x === b));
  render();
});
$("nmList").addEventListener("click", async (e) => {
  const card = e.target.closest(".nm-card"); if (!card) return;
  const j = jobs.find((x) => x.id === card.dataset.id); if (!j) return;
  const pl = e.target.closest(".nm-pl.tap");
  if (pl) {
    const p = pl.dataset.p, done = j.done.indexOf(p) >= 0 ? j.done.filter((x) => x !== p) : j.done.concat([p]);
    dbUpdate(j, { done });
    return;
  }
  const b = e.target.closest("[data-act]"); if (!b) return;
  const open = $("nmList").querySelector(".nm-card.more-open");
  if (open && (open !== card || b.dataset.act !== "more")) open.classList.remove("more-open");
  if (b.dataset.act === "more") { card.classList.toggle("more-open"); return; }
  if (b.dataset.act === "take") dbUpdate(j, { taken_by: LOGIN });
  else if (b.dataset.act === "finish") dbUpdate(j, { done: j.need.slice() });
  else if (b.dataset.act === "edit") openPick(j.code, true);
  else if (b.dataset.act === "del") askDelete(j);
});

/* ---------- выбор номеров ---------- */
let pickCode = "", pickEditing = false;
function selected() { return Array.prototype.map.call($("nmOpts").querySelectorAll(".nm-opt.on"), (b) => b.dataset.p); }
function setSelected(arr) { Array.prototype.forEach.call($("nmOpts").querySelectorAll(".nm-opt"), (b) => b.classList.toggle("on", arr.indexOf(b.dataset.p) >= 0)); }
function openPick(code, edit) {
  pickCode = code; const j = findJob(code);
  pickEditing = !j || !!edit;
  $("nmPickCode").textContent = code;
  const ex = $("nmPickExists"), opts = $("nmOpts");
  $("nmPick").classList.toggle("nm-dupmode", !!j && !pickEditing);
  if (j && !pickEditing) { try { if (navigator.vibrate) navigator.vibrate([90, 60, 90]); } catch (e) {} }   // повторный скан — ещё и вибрация
  if (j && !pickEditing) {
    $("nmPickTitle").textContent = "Уже в очереди";
    ex.hidden = false;
    ex.textContent = STATUS[j.status] + (j.taken_by ? " · делает " + nameOf(j.taken_by) : " · принёс " + nameOf(j.author))
      + ". Нужны: " + j.need.map((p) => PLATE_NAME[p]).join(", ") + (j.done.length ? ". Сделаны: " + j.done.map((p) => PLATE_NAME[p]).join(", ") : "") + ".";
    setSelected(j.need); opts.classList.add("view");
    $("nmPickNo").textContent = "Закрыть"; $("nmPickYes").textContent = "Редактировать";
  } else {
    $("nmPickTitle").textContent = j ? "Изменить номера" : "Какие номера сделать?";
    ex.hidden = true; setSelected(j ? j.need : []); opts.classList.remove("view");
    $("nmPickNo").textContent = "Отмена"; $("nmPickYes").textContent = j ? "Сохранить" : "Отправить";
  }
  openModal("nmPick");
}
$("nmOpts").addEventListener("click", (e) => { const b = e.target.closest(".nm-opt"); if (b) b.classList.toggle("on"); });
$("nmPickNo").addEventListener("click", () => closeModal("nmPick"));
$("nmPick").addEventListener("click", (e) => { if (e.target.id === "nmPick") closeModal("nmPick"); });
$("nmPickYes").addEventListener("click", async () => {
  const j = findJob(pickCode);
  if (j && !pickEditing) { openPick(pickCode, true); return; }   // «Уже в очереди» → «Редактировать»
  const need = PLATES.map((p) => p[0]).filter((p) => selected().indexOf(p) >= 0);
  if (!need.length) { toast("Отметьте хотя бы один номер"); return; }
  $("nmPickYes").disabled = true;
  try {
    if (j) { if (await dbUpdate(j, { need })) { closeModal("nmPick"); toast("Сохранено"); } }
    else {
      const r = await Auth.withTimeout(sb().from("plate_jobs").insert({ code: pickCode, need }).select(COLS), 15000);
      if (r.error) {
        if (r.error.code === "23505") { await loadToday(); closeModal("nmPick"); openPick(pickCode, false); }   // уже успели добавить
        else throw r.error;
      } else {
        jobs.unshift(r.data[0]); saveCache(); render(); closeModal("nmPick");
        toast(pickCode + ": " + need.map((p) => PLATE_NAME[p]).join(", ") + " — в очереди");
      }
    }
  } catch (e) { toast("Не отправилось: " + errText(e)); }
  $("nmPickYes").disabled = false;
});

/* ---------- удаление из очереди (может любой мувер и hleb) ---------- */
let delJob = null;
function askDelete(j) { delJob = j; $("nmDelCode").textContent = j.code; openModal("nmDelAsk"); }
$("nmDelNo").addEventListener("click", () => closeModal("nmDelAsk"));
$("nmDelYes").addEventListener("click", async () => {
  const j = delJob; closeModal("nmDelAsk"); if (!j) return;
  try {
    const r = await Auth.withTimeout(sb().from("plate_jobs").delete().eq("id", j.id).select("id"), 15000);
    if (r.error) throw r.error;
    jobs = jobs.filter((x) => x.id !== j.id); saveCache(); render();
  } catch (e) { toast("Не убралось: " + errText(e)); }
});

/* ---------- номер из QR или вручную ---------- */
// В QR — ссылка с номером (?number=HC188A); на всякий случай принимаем и просто номер.
function parseCode(text) {
  const s = String(text || "").trim();
  let m = s.match(/[?&]number=([A-Za-z0-9]{3,20})(?:[&#]|$)/i);
  if (m) return m[1].toUpperCase();
  if (/^[A-Za-z0-9]{3,20}$/.test(s)) return s.toUpperCase();
  return "";
}
function useCode(code) {
  if (!code) return false;
  openPick(code, false); return true;
}
$("nmManualInput").addEventListener("input", () => { $("nmManualClear").style.display = $("nmManualInput").value ? "" : "none"; });
$("nmManualClear").addEventListener("click", () => { $("nmManualInput").value = ""; $("nmManualClear").style.display = "none"; $("nmManualInput").focus(); });
function manualGo() {
  const code = parseCode($("nmManualInput").value.replace(/\s+/g, ""));
  if (!code) { toast("Номер: латиница и цифры, 3–20 знаков"); return; }
  $("nmManualInput").value = ""; $("nmManualClear").style.display = "none";
  useCode(code);
}
$("nmManualBtn").addEventListener("click", manualGo);
$("nmManualInput").addEventListener("keydown", (e) => { if (e.key === "Enter") manualGo(); });
$("nmManualClear").style.display = "none";

/* ---------- сканер ---------- */
let stream = null, scanTimer = 0, scanTick = 0, scanBusy = false;
const canvas = document.createElement("canvas");
// Камеру не гасим между сканированиями: каждый новый getUserMedia браузер (особенно Safari) встречает вопросом
// о разрешении. Поток живёт, пока страница на экране, и гаснет через 5 минут без сканирования.
let keepTimer = 0, torchOn = false;
function stopCamera() {
  clearTimeout(scanTimer); scanTimer = 0; clearTimeout(keepTimer); keepTimer = 0;
  if (stream) { try { stream.getTracks().forEach((t) => t.stop()); } catch (e) {} stream = null; }
  torchOn = false; setTorchUi(false, false);
  const v = $("nmVideo"); try { v.pause(); } catch (e) {} v.srcObject = null;
}
function closeScanner() {
  clearTimeout(scanTimer); scanTimer = 0;
  setTorch(false);   // фонарик не оставляем гореть
  try { $("nmVideo").pause(); } catch (e) {}
  $("nmScanner").hidden = true; syncModalLock();
  clearTimeout(keepTimer); keepTimer = setTimeout(stopCamera, 5 * 60 * 1000);
}
/* ---------- фонарик (где камера это умеет: Chrome на Android; iPhone в Safari — нет) ---------- */
function videoTrack() { return stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null; }
function torchSupported() {
  const t = videoTrack();
  try { const c = t && t.getCapabilities ? t.getCapabilities() : null; return !!(c && c.torch); } catch (e) { return false; }
}
function setTorchUi(supported, on) {
  const b = $("nmTorchBtn"); b.hidden = !supported;
  b.classList.toggle("on", !!on); b.setAttribute("aria-pressed", on ? "true" : "false");
  b.textContent = "Фонарик: " + (on ? "вкл" : "выкл");
}
async function setTorch(on) {
  const t = videoTrack();
  if (!t || !torchSupported()) { torchOn = false; return; }
  try { await t.applyConstraints({ advanced: [{ torch: !!on }] }); torchOn = !!on; }
  catch (e) { torchOn = false; toast("Фонарик не включился"); }
  setTorchUi(true, torchOn);
}
$("nmTorchBtn").addEventListener("click", () => setTorch(!torchOn));
function decodeCanvas(w, h, both) {
  const ctx = canvas.getContext("2d");
  const d = ctx.getImageData(0, 0, w, h);
  const r = window.jsQR && jsQR(d.data, w, h, { inversionAttempts: both ? "attemptBoth" : "dontInvert" });
  return r && r.data ? r.data : "";
}
function scanLoop() {
  scanTimer = 0;
  const v = $("nmVideo");
  if (!stream) return;
  if (v.readyState >= 2 && v.videoWidth) {
    const maxW = scanTick++ % 3 === 2 ? 1000 : 640, k = Math.min(1, maxW / v.videoWidth);
    const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(v, 0, 0, w, h);
    let text = "";
    try { text = decodeCanvas(w, h, false); } catch (e) {}
    if (text) {
      const code = parseCode(text);
      if (code) { try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {} closeScanner(); useCode(code); return; }
      $("nmScanMsg").textContent = "Это не QR самоката";
    }
  }
  scanTimer = setTimeout(scanLoop, 110);
}
async function openScanner() {
  $("nmScanMsg").textContent = "Наведите камеру на QR самоката";
  $("nmScanner").hidden = false; syncModalLock();
  clearTimeout(keepTimer); keepTimer = 0;
  const live = videoTrack();
  if (live && live.readyState === "live") {   // камера уже открыта — повторно разрешение не спрашивается
    const v = $("nmVideo"); try { await v.play(); } catch (e) {}
    setTorchUi(torchSupported(), false); torchOn = false;
    scanTick = 0; scanTimer = setTimeout(scanLoop, 100); return;
  }
  stopCamera();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $("nmScanMsg").textContent = "Камера недоступна здесь. Сфотографируйте QR или введите номер."; return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    const v = $("nmVideo"); v.srcObject = stream; v.setAttribute("playsinline", ""); v.muted = true;
    try { await v.play(); } catch (e) {}
    setTorchUi(torchSupported(), false);
    scanTick = 0; scanTimer = setTimeout(scanLoop, 200);
  } catch (e) {
    stopCamera();
    $("nmScanMsg").textContent = /denied|permission|notallowed/i.test(String(e && (e.name || e.message))) ? "Нет доступа к камере. Разрешите её в настройках или сфотографируйте QR." : "Камера не открылась. Сфотографируйте QR или введите номер.";
  }
}
$("nmScanBtn").addEventListener("click", openScanner);
$("nmScanClose").addEventListener("click", closeScanner);
$("nmTypeBtn").addEventListener("click", () => { closeScanner(); $("nmManualInput").focus(); });
$("nmShotBtn").addEventListener("click", () => { $("nmShotFile").click(); });
// запасной путь: снимок QR системной камерой (работает и там, где видео с камеры недоступно)
$("nmShotFile").addEventListener("change", (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = "";
  if (!f) return;
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => {
    let text = "";
    const sizes = [1000, 700, 850, 1400, 500, 400];
    for (let i = 0; i < sizes.length && !text; i++) {
      const k = Math.min(1, sizes[i] / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      canvas.width = w; canvas.height = h; canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      try { text = decodeCanvas(w, h, true); } catch (er) {}
    }
    URL.revokeObjectURL(url);
    const code = parseCode(text);
    if (code) { closeScanner(); useCode(code); }
    else toast(text ? "Это не QR самоката" : "QR не найден. Снимите ближе и ровнее");
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast("Не удалось прочитать снимок"); };
  img.src = url;
});
document.addEventListener("visibilitychange", () => { if (document.hidden && stream) { closeScanner(); stopCamera(); } });

/* ---------- история: прошлые дни ---------- */
async function loadHist() {
  const r = await Auth.withTimeout(sb().from("plate_jobs").select(COLS).lt("day", todayStr()).order("day", { ascending: false }).order("created_at", { ascending: false }).limit(3000), 20000);
  if (r.error) throw r.error;
  histRows = r.data || []; renderHist();
}
function renderHist() {
  $("nmHistBack").hidden = !histDay;
  if (histDay) {
    const rows = histRows.filter((j) => j.day === histDay);
    $("nmHistTitle").textContent = fmtDay(histDay);
    $("nmHistList").innerHTML = rows.map((j) => cardHtml(j, true)).join("") || `<div class="t-empty">Пусто.</div>`;
    return;
  }
  $("nmHistTitle").textContent = "История";
  const days = [];
  histRows.forEach((j) => { let d = days[days.length - 1]; if (!d || d.day !== j.day) { d = { day: j.day, n: 0, done: 0 }; days.push(d); } d.n++; if (j.status === "done") d.done++; });
  $("nmHistList").innerHTML = days.map((d) => `<button type="button" class="nm-day" data-day="${d.day}"><b>${fmtDay(d.day)}</b><span>${plural(d.n, "самокат", "самоката", "самокатов")} · готово ${d.done}</span></button>`).join("")
    || `<div class="t-empty">Прошлых дней пока нет.</div>`;
}
$("nmHistList").addEventListener("click", (e) => { const b = e.target.closest("[data-day]"); if (b) { histDay = b.dataset.day; renderHist(); window.scrollTo(0, 0); } });
$("nmHistBack").addEventListener("click", () => { histDay = null; renderHist(); });
function setMode(m) {
  mode = m;
  $("nmToday").hidden = m !== "today"; $("nmHist").hidden = m !== "hist";
  $("nmTabToday").classList.toggle("active", m === "today"); $("nmTabHist").classList.toggle("active", m === "hist");
  try { history.replaceState(null, "", m === "hist" ? "#history" : location.pathname + location.search); } catch (e) {}
  if (m === "hist") { histDay = null; renderHist(); if (sb()) loadHist().catch(() => { $("nmHistList").innerHTML = `<div class="t-empty">Нет связи с сервером.</div>`; }); }
}
$("nmTabToday").addEventListener("click", (e) => { e.preventDefault(); setMode("today"); });
$("nmTabHist").addEventListener("click", (e) => { e.preventDefault(); setMode("hist"); });
$("tbNomera").addEventListener("click", (e) => { e.preventDefault(); setMode("today"); window.scrollTo(0, 0); });

/* ---------- меню разделов, аккаунт ---------- */
(function () {
  const btn = $("modMenuBtn"), panel = $("modMenuPanel");
  btn.addEventListener("click", (e) => { e.stopPropagation(); if (!document.body.classList.contains("nm-mover")) panel.classList.toggle("open"); });
  document.addEventListener("click", (e) => { if (!panel.classList.contains("open")) return; if (e.target.closest("#modMenuPanel") || e.target.closest("#modMenuBtn")) return; panel.classList.remove("open"); });
  $("modNmBtn").addEventListener("click", () => panel.classList.remove("open"));
})();
$("profileBtn").addEventListener("click", () => {
  $("nmMeLogin").textContent = LOGIN || "—"; $("nmMeName").textContent = names[LOGIN] || LOGIN || "—";
  $("nmMeAva").textContent = (LOGIN || "?").slice(0, 1).toUpperCase();
  $("nmMeRole").textContent = ({ mover: "Мувер", repair: "Ремонтник", foreman: "Бригадир", requester: "Кладовщик" })[ROLE] || "";
  $("nmAccountLine").textContent = LOGIN ? "" : "Вход не выполнен.";
  openModal("nmAccount");
});
$("nmAccountClose").addEventListener("click", () => closeModal("nmAccount"));
$("nmAccount").addEventListener("click", (e) => { if (e.target.id === "nmAccount") closeModal("nmAccount"); });
$("nmLogoutBtn").addEventListener("click", () => { closeModal("nmAccount"); if (window.Auth) Auth.logout(); });

/* ---------- старт ---------- */
render();
if (location.hash === "#history") setMode("hist");
if (window.Auth) {
  Auth.gate({
    onLogin: async () => {
      try { const r = await Auth.loadRole(); if (r) { ROLE = r.role; LOGIN = r.login; ACCESS = Auth.access(r); applyRole(); setProfileAva(); if (leaveIfNotAllowed()) return; } } catch (e) {}
      await refresh();
      startRealtime();
    },
    onLogout: () => { closeScanner(); stopCamera(); }
  });
} else {
  $("nmList").innerHTML = `<div class="t-empty">Не загрузилась библиотека входа — нет связи с сервером.</div>`;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && window.Auth) refresh(); });
// сменился день (полночь по Москве) — сегодняшний список новый, прежний уходит в историю
setInterval(() => { if (todayStr() !== today && window.Auth) { jobs = []; render(); refresh(); } }, 60000);
