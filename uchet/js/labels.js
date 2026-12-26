/* Учёт потребления — печать этикеток (20.12). Одна кнопка «Печать этикеток» на «Складе» (🖨 в строке
   инструментов) вместо старой «🖨️» у каждой детали.
   Набор: любые детали склада (поиск или «отмеченные на складе»), у каждой — сколько этикеток каждого формата:
     пять размеров, мм: 55×20 (42 на лист A4), 85×32 (18), 97×40 (14), 120×60 (4), 143×64 (4).
   На этикетке QR детали (js/qr.js, если он у детали есть), название, код, модель, у двух больших (120×60, 143×64) — «В коробке: N шт».
   Набор хранится на устройстве (sklad2_labels_v1), пока его не очистят. Печать — листы A4 с линиями реза
   в #printArea и window.print() (окно браузера; масштаб 100 %). Размеры дал пользователь (21.12).
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
const LABEL_FORMATS = [
  /* w×h — размер этикетки, мм; сколько влезает на лист в режиме «один размер на лист» — считается из поля листа (labelGrid).
     frame [a, b, c] — рамка-трапеция внутри этикетки (контейнеры стоят на подставках с бумажками, края съедены): боковые линии
       отступают от края на a мм вверху и на b мм внизу, дно — на c мм от нижнего края; сверху рамка открыта. null — без рамки.
     qr — сторона QR вместе с белой рамкой, qx / qy — его отступ слева / сверху; tx / tr — отступ текста слева / справа;
     stack — большие этикетки: шрифты 24 / 16,5 пт, модели столбиком внизу справа. Размеры дал пользователь 21.12. */
  { id: "w55",  title: "Контейнер мал.",    name: "5,5×2",    w: 55,  h: 20, frame: [2, 2, 2],     qr: 15, qx: 3.5, qy: 1.5, tx: 20.5, tr: 4 },
  { id: "w85",  title: "Контейнер сред.",   name: "8,5×3,2",  w: 85,  h: 32,  frame: [2, 3, 3],     qr: 20, qx: 4,   qy: 4.5, tx: 27,   tr: 5 },
  { id: "w97",  title: "Контейнер сред.2",  name: "9,7×4",    w: 97,  h: 40,  frame: [3, 4, 4],     qr: 25, qx: 5,   qy: 5.5, tx: 34,   tr: 6 },
  { id: "w120", title: "Ящик серый",        name: "12×6",     w: 120, h: 60,  frame: null,          qr: 40, qx: 10,  qy: 10,  tx: 58,   tr: 8, stack: true },
  { id: "w143", title: "Контейнер большой", name: "14,3×6,4", w: 143, h: 64,  frame: [5, 6.5, 5.3], qr: 40, qx: 12.8, qy: 5.6, tx: 71.8, tr: 8, stack: true },
  /* sheet — «Лист A4»: одна этикетка на весь лист (размер — рабочее поле выбранной бумаги, SHEET_W × SHEET_H): крупное название по центру сверху
     (шрифт подбирается, чтобы любое название влезло), под ним версия самоката (4.0 | 5.0 | 9Bot), QR 10 × 10 см по центру ближе к низу. Эскиз пользователя 26.12. */
  { id: "wA4", title: "Лист A4", name: "весь лист", sheet: true, get w() { return SHEET_W; }, get h() { return SHEET_H; }, frame: null }
];
const SHEET_QR = 100, SHEET_TOP = 14, SHEET_SIDE = 12, SHEET_BOTTOM = 16;   // мм: QR, отступ названия сверху, от боков, отступ QR от низа
/* Крупное название на листе: наибольший шрифт (пт), при котором название точно умещается в отведённое место (wMm × hMm).
   Меряем настоящей версткой браузера (скрытый блок с теми же стилями, ширина с запасом 2 %); слишком длинные слова переносятся по буквам. */
function labelFitTitle(text, wMm, hMm, maxPt, minPt) {
  const probe = document.createElement("div");
  probe.style.cssText = `position:fixed;left:-99999px;top:0;visibility:hidden;width:${(wMm * 0.98).toFixed(1)}mm;font:700 ${maxPt}pt/1.08 "IBM Plex Sans", Arial, sans-serif;overflow-wrap:anywhere;text-align:center`;
  probe.textContent = text; document.body.appendChild(probe);
  const maxPx = hMm * 96 / 25.4; let pt = maxPt;
  for (; pt > minPt; pt--) { probe.style.fontSize = pt + "pt"; if (probe.offsetHeight <= maxPx) break; }
  probe.remove(); return pt;
}
const LABELS_KEY = "sklad2_labels_v1";
let labelList = [];   // [{ code, name, w55, w85, w97, w120, w143 }] — число этикеток каждого размера
try { labelList = JSON.parse(localStorage.getItem(LABELS_KEY) || "[]") || []; } catch (e) { labelList = []; }
function saveLabelList() { try { localStorage.setItem(LABELS_KEY, JSON.stringify(labelList)); } catch (e) {} }
const labelKey = (x) => (x.code || "") + "::" + (x.name || "");
// Индексы временные: обновляем при каждом рендере окна и непосредственно перед печатью.
let labelContext = null;
function buildLabelContext() {
  const byKey = new Map(), codeCounts = new Map();
  (warehouse.parts || []).forEach((w) => {
    const k = labelKey(w);
    if (!byKey.has(k)) byKey.set(k, w);
    const code = String(w.code || "").trim().toLowerCase();
    if (code) codeCounts.set(code, (codeCounts.get(code) || 0) + 1);
  });
  return { byKey, codeCounts };
}
function labelWh(x) {
  return labelContext ? (labelContext.byKey.get(labelKey(x)) || null)
    : ((warehouse.parts || []).find((w) => labelKey(w) === labelKey(x)) || null);
}
function labelQrEligible(item) {
  if (!item || whCatOf(item) !== "scooter") return false;
  const code = String(item.code || "").trim();
  if (!code || !/^[\x21-\x7e ]+$/.test(code) || isAmbiguousCode(code)) return false;
  return (labelContext ? (labelContext.codeCounts.get(code.toLowerCase()) || 0)
    : (warehouse.parts || []).filter((w) => String(w.code || "").trim().toLowerCase() === code.toLowerCase()).length) <= 1;
}
function labelAdd(w) {
  const k = labelKey(w);
  if (labelList.some((x) => labelKey(x) === k)) return false;
  // Новая деталь добавляется без выбранного формата; пользователь сам задаёт количество.
  const x = { code: w.code || "", name: w.name }; LABEL_FORMATS.forEach((f) => { x[f.id] = 0; });
  labelList.push(x);
  return true;
}
/* Режим раскладки на листе: «mixed» — вперемешку, этикетки разных деталей и размеров рядами на одном листе
   (автоукладка); «grid» — один размер на лист ровной сеткой (как раньше). Помнится на устройстве. */
const LABEL_MODE_KEY = "sklad2_labels_mode_v1";
let labelMode = "mixed"; try { labelMode = localStorage.getItem(LABEL_MODE_KEY) === "grid" ? "grid" : "mixed"; } catch (e) {}
/* Рабочее поле листа (мм), в которое укладываются этикетки. Зависит от того, как печатаем:
   «Без полей» — ПК, в окне печати «Поля: Нет», лист A4 (поле 200 × 281, сдвиг вниз на 8 мм);
   «С полями» — телефон (iPhone/Android) и печать с полями по умолчанию: браузер сам отступает от краёв (≈15 мм по бокам, ≈15 сверху,
   ≈20 снизу под колонтитулы) и сам выбирает бумагу (A4 или Letter; на iPhone @page игнорируется) → берём запас: 176 × 240, без сдвига.
   Пример «поехавшей» печати (iPhone, Letter, 15 страниц вместо 4) получился именно из-за жёсткого поля 200 × 281. */
const LABEL_PAPERS = { nomargin: { w: 200, h: 281, top: 8, hint: "Лист A4 без полей. На ПК в окне печати поставьте «Поля — Нет». Поле 200×281 мм." }, margin: { w: 176, h: 240, top: 0, hint: "Для телефона и печати с полями по умолчанию. Поле 176×240 мм: этикетки не режутся по краям и между листами." } };
const LABEL_PAPER_KEY = "sklad2_labels_paper_v1";
let labelPaper = "nomargin";
try {
  const saved = localStorage.getItem(LABEL_PAPER_KEY);
  labelPaper = LABEL_PAPERS[saved] ? saved : (window.matchMedia && matchMedia("(pointer: coarse)").matches ? "margin" : "nomargin");   // касание (телефон, планшет) — с полями
} catch (e) {}
let SHEET_W = LABEL_PAPERS[labelPaper].w, SHEET_H = LABEL_PAPERS[labelPaper].h;
function labelSetPaper(k) {
  labelPaper = k; SHEET_W = LABEL_PAPERS[k].w; SHEET_H = LABEL_PAPERS[k].h;
  try { localStorage.setItem(LABEL_PAPER_KEY, k); } catch (e) {}
}
function labelGrid(f) {   // сколько этикеток формата f влезает на лист ровной сеткой
  return { cols: Math.max(1, Math.floor(SHEET_W / f.w)), rows: Math.max(1, Math.floor(SHEET_H / f.h)) };
}
function labelPageStyle() { const p = LABEL_PAPERS[labelPaper]; return `width:${p.w}mm;height:${p.h}mm;margin:${p.top}mm auto 0`; }
function labelItems() {   // все этикетки набора по одной: [{ f: формат, x: деталь }]
  const out = [];
  LABEL_FORMATS.forEach((f) => labelList.forEach((x) => { for (let i = 0; i < (x[f.id] || 0); i++) out.push({ f, x }); }));
  return out;
}
/* Автоукладка рядами: этикетки от высоких к низким; каждая встаёт в первый ряд, где хватает ширины,
   иначе открывает новый ряд на первом листе, куда он влезает по высоте, иначе — на новом листе.
   Результат: [{ h: занятая высота, rows: [{ h: высота ряда, used: занятая ширина, items: [{ f, x }] }] }]. */
function packLabels(items) {
  const sorted = items.map((it, i) => ({ f: it.f, x: it.x, i })).sort((a, b) => b.f.h - a.f.h || b.f.w - a.f.w || a.i - b.i);
  const pages = [];
  sorted.forEach((it) => {
    for (const pg of pages) for (const row of pg.rows) {
      if (row.h >= it.f.h && row.used + it.f.w <= SHEET_W) { row.items.push(it); row.used += it.f.w; return; }
    }
    let pg = pages.find((p) => p.h + it.f.h <= SHEET_H);
    if (!pg) { pg = { h: 0, rows: [] }; pages.push(pg); }
    pg.rows.push({ h: it.f.h, used: it.f.w, items: [it] }); pg.h += it.f.h;
  });
  return pages;
}
function labelTotals(items, pages) {
  const per = {}; let total = 0, gridSheets = 0, area = 0;
  LABEL_FORMATS.forEach((f) => { per[f.id] = labelList.reduce((s, x) => s + (x[f.id] || 0), 0); total += per[f.id]; area += per[f.id] * f.w * f.h; { const g = labelGrid(f); gridSheets += Math.ceil(per[f.id] / (g.cols * g.rows)); } });
  const sheets = labelMode === "mixed" ? (pages || packLabels(items || labelItems())).length : gridSheets;
  return { per, total, sheets, gridSheets, fill: sheets ? Math.round(area / (sheets * SHEET_W * SHEET_H) * 100) : 0 };
}

/* ---------- окно набора ---------- */
function openLabels() {
  if (document.fonts && document.fonts.load) document.fonts.load('700 20px "IBM Plex Sans"', "Аб");   // шрифт заранее — для точного подбора размера названия на листе
  renderLabels();
  document.getElementById("lblSearch").value = "";
  document.getElementById("lblSuggest").innerHTML = "";
  openModal("labelsOverlay");
}
function renderLabels() {
  labelContext = buildLabelContext();
  const items = labelMode === "mixed" ? labelItems() : null;
  const pages = items ? packLabels(items) : null;
  const picked = [...(selectedWH.parts || [])].length;
  const pb = document.getElementById("lblAddPicked");
  pb.hidden = !picked; pb.textContent = "Добавить отмеченные на складе (" + picked + ")";
  const box = document.getElementById("lblList");
  box.innerHTML = labelList.length ? labelList.map((x, i) => {
    const w = labelWh(x), qr = w && labelQrEligible(w), mdl = w ? modelsOf(w).map((m) => m.replace(/^YGW\s*/i, "")).join(" | ") : "";
    return `<div class="lbl-row" data-i="${i}"><div class="lbl-who"><span class="lbl-nm"><b>${escapeHtml(x.name)}</b>${mdl ? `<i class="lbl-mdl" title="Версия самоката">${escapeHtml(mdl)}</i>` : ""}</span>`
      + `<span class="mono">${escapeHtml(x.code || "—")}</span>${qr ? `<span class="lbl-qr" title="На этикетке будет QR">QR</span>` : ""}`
      + `<button type="button" class="lbl-del" data-act="del" title="Убрать из набора" aria-label="Убрать">✕</button></div>`
      + `<div class="lbl-cnts">` + LABEL_FORMATS.map((f) => `<div class="lbl-cnt"><span>${f.title}<br>${f.name}${f.sheet ? "" : " см"}</span>`
        + `<button type="button" data-act="dec" data-f="${f.id}" aria-label="Меньше">−</button><b>${x[f.id] || 0}</b>`
        + `<button type="button" data-act="inc" data-f="${f.id}" aria-label="Больше">+</button></div>`).join("") + `</div></div>`;
  }).join("") : `<div class="t-empty">Набор пуст. Найдите деталь выше или отметьте детали на «Складе».</div>`;
  const t = labelTotals(items, pages);
  document.getElementById("lblTotal").textContent = t.total ? `${t.total} ${pluralWord(t.total, "этикетка", "этикетки", "этикеток")} · ${t.sheets} ${pluralWord(t.sheets, "лист", "листа", "листов")} A4 · заполнено ${t.fill}%`
    + (labelMode === "mixed" && t.gridSheets > t.sheets ? ` (по одному размеру — ${t.gridSheets})` : "") : "";
  document.querySelectorAll("#lblMode button").forEach((b) => b.classList.toggle("on", b.dataset.m === labelMode));
  document.querySelectorAll("#lblPaper button").forEach((b) => b.classList.toggle("on", b.dataset.p === labelPaper));
  document.getElementById("lblPaperHint").textContent = LABEL_PAPERS[labelPaper].hint;
  renderLabelPreview(pages);
  document.getElementById("lblPrint").disabled = !t.total;
  document.getElementById("lblClear").hidden = !labelList.length;
}
function pluralWord(n, one, few, many) { const s = pluralRu(n, one, few, many); return s.slice(s.indexOf(" ") + 1); }
document.getElementById("lblSearch").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase(), box = document.getElementById("lblSuggest");
  if (q.length < 2) { box.innerHTML = ""; return; }
  const found = (warehouse.parts || []).filter((w) => (w.name || "").toLowerCase().includes(q) || String(w.code || "").toLowerCase().includes(q)).slice(0, 8);
  box.innerHTML = found.length ? found.map((w) => `<button type="button" class="lbl-sug" data-k="${escapeHtml(labelKey(w))}"><b>${escapeHtml(w.name)}</b><span class="mono">${escapeHtml(w.code || "—")}</span></button>`).join("")
    : `<div class="lbl-none">Ничего не найдено</div>`;
});
document.getElementById("lblSuggest").addEventListener("click", (e) => {
  const b = e.target.closest(".lbl-sug"); if (!b) return;
  const w = (warehouse.parts || []).find((x) => labelKey(x) === b.dataset.k); if (!w) return;
  labelAdd(w); saveLabelList();
  document.getElementById("lblSearch").value = ""; document.getElementById("lblSuggest").innerHTML = "";
  renderLabels();
});
document.getElementById("lblAddPicked").addEventListener("click", () => {
  const keys = new Set(selectedWH.parts || []);
  (warehouse.parts || []).forEach((w) => { if (keys.has(countKey("parts", w))) labelAdd(w); });
  saveLabelList(); renderLabels();
});
document.getElementById("lblList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"), row = e.target.closest(".lbl-row"); if (!b || !row) return;
  const x = labelList[+row.dataset.i]; if (!x) return;
  if (b.dataset.act === "del") labelList.splice(+row.dataset.i, 1);
  else x[b.dataset.f] = Math.max(0, Math.min(999, (x[b.dataset.f] || 0) + (b.dataset.act === "inc" ? 1 : -1)));
  saveLabelList(); renderLabels();
});
document.getElementById("lblClear").addEventListener("click", () => {
  if (!confirm("Очистить набор этикеток?")) return;
  labelList = []; saveLabelList(); renderLabels();
});
document.getElementById("lblClose").addEventListener("click", () => closeModal("labelsOverlay"));
document.getElementById("labelsOverlay").addEventListener("click", (e) => { if (e.target.id === "labelsOverlay") closeModal("labelsOverlay"); });
document.getElementById("whPrintBtn").addEventListener("click", openLabels);

/* ---------- листы на печать ---------- */
/* Превью листов в окне (только вперемешку): серые блоки — этикетки, как лягут на лист */
function renderLabelPreview(pages) {
  const box = document.getElementById("lblPreview"); if (!box) return;
  if (labelMode !== "mixed" || !labelList.length) { box.innerHTML = ""; return; }
  const pc = (v, of) => (v / of * 100).toFixed(2);   // превью — в координатах рабочего поля листа
  box.innerHTML = (pages || []).map((pg, n) => {
    let y = 0; const cells = [];
    pg.rows.forEach((row) => { let x = 0; row.items.forEach((it) => {
      cells.push(`<i title="${escapeHtml(it.x.name)} · ${it.f.title} ${it.f.name}${it.f.sheet ? "" : " см"}" style="left:${pc(x, SHEET_W)}%;top:${pc(y, SHEET_H)}%;width:${pc(it.f.w, SHEET_W)}%;height:${pc(it.f.h, SHEET_H)}%"></i>`); x += it.f.w; }); y += row.h; });
    return `<div class="lbl-pv" style="aspect-ratio:${SHEET_W} / ${SHEET_H}" aria-label="Лист ${n + 1}">${cells.join("")}<b>${n + 1}</b></div>`;
  }).join("");
}
document.getElementById("lblPaper").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-p]"); if (!b || b.dataset.p === labelPaper) return;
  labelSetPaper(b.dataset.p); renderLabels();
});
document.getElementById("lblMode").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-m]"); if (!b || b.dataset.m === labelMode) return;
  labelMode = b.dataset.m; try { localStorage.setItem(LABEL_MODE_KEY, labelMode); } catch (err) {}
  renderLabels();
});

function labelFrame(f) {   // рамка-трапеция: левая линия, дно, правая линия (сверху открыто)
  if (!f.frame) return "";
  const [a, b, c] = f.frame, y = f.h - c;
  return `<svg class="lbl-frame" viewBox="0 0 ${f.w} ${f.h}" preserveAspectRatio="none"><polyline points="${a},0 ${b},${y} ${f.w - b},${y} ${f.w - a},0"/></svg>`;
}
function labelSheetHtml(f, w, qr) {
  const models = modelsOf(w).map((m) => m.replace(/^YGW\s*/i, "")).join(" | ");
  const free = f.h - SHEET_TOP - (qr ? SHEET_QR + SHEET_BOTTOM + 8 : 8) - (models ? 26 : 0);   // место под название, мм
  const pt = labelFitTitle(w.name || "", f.w - SHEET_SIDE * 2, free, 80, 24);
  return `<div class="lbl lbl-sheet" style="width:${f.w}mm;height:${f.h}mm"><div class="lbl-sh-top" style="top:${SHEET_TOP}mm;left:${SHEET_SIDE}mm;right:${SHEET_SIDE}mm">`
    + `<div class="lbl-sh-name" style="font-size:${pt}pt">${escapeHtml(w.name || "")}</div>${models ? `<div class="lbl-sh-model">${escapeHtml(models)}</div>` : ""}</div>`
    + (qr ? `<div class="lbl-sh-qr" style="width:${SHEET_QR}mm;height:${SHEET_QR}mm;margin-left:-${SHEET_QR / 2}mm;bottom:${SHEET_BOTTOM}mm">${qr}</div>` : "") + `</div>`;
}
function labelHtml(f, x) {
  const w = labelWh(x) || x, qr = labelQrEligible(w) ? qrSvg(qrText(w)) : "";
  if (f.sheet) return labelSheetHtml(f, w, qr);
  const models = modelsOf(w), box = f.box && w.box ? `В коробке: ${escapeHtml(String(w.box))} шт` : "";
  const vars = `--qr:${f.qr}mm;--qx:${f.qx}mm;--qy:${f.qy}mm;--tx:${f.tx}mm;--tr:${f.tr}mm;--base:${f.frame ? f.frame[2] : 0}mm`;
  return `<div class="lbl lbl-${f.id}${f.stack ? " lbl-stack" : ""}${qr ? "" : " no-qr"}" style="width:${f.w}mm;height:${f.h}mm;${vars}">`
    + labelFrame(f)
    + (qr ? `<div class="lbl-qrimg">${qr}</div>` : "")
    + `<div class="lbl-txt"><div class="lbl-name">${escapeHtml(w.name || "")}</div>`
    + `<div class="lbl-code">${escapeHtml(w.code || "")}</div>`
    + (models.length && !f.stack ? `<div class="lbl-meta">${escapeHtml(models.join(" · "))}</div>` : "")
    + (box ? `<div class="lbl-meta lbl-box-n">${box}</div>` : "")
    + `</div>`
    + (models.length && f.stack ? `<div class="lbl-models">${models.map((m) => `<div>${escapeHtml(m)}</div>`).join("")}</div>` : "")
    + `</div>`;
}
function buildLabelPages(packedPages) {
  if (labelMode === "mixed") {
    return (packedPages || packLabels(labelItems())).map((pg) => `<div class="lbl-page lbl-mixed" style="${labelPageStyle()}">${pg.rows.map((row) =>
      `<div class="lbl-prow" style="height:${row.h}mm">${row.items.map((it) => labelHtml(it.f, it.x)).join("")}</div>`).join("")}</div>`).join("");
  }
  const gridPages = [];
  LABEL_FORMATS.forEach((f) => {
    const all = [];
    labelList.forEach((x) => { for (let i = 0; i < (x[f.id] || 0); i++) all.push(labelHtml(f, x)); });
    const g = labelGrid(f), per = g.cols * g.rows;
    for (let i = 0; i < all.length; i += per) {
      gridPages.push(`<div class="lbl-page" style="${labelPageStyle()};grid-template-columns:repeat(${g.cols},${f.w}mm);grid-auto-rows:${f.h}mm">${all.slice(i, i + per).join("")}</div>`);
    }
  });
  return gridPages.join("");
}
document.getElementById("lblPrint").addEventListener("click", () => {
  labelContext = buildLabelContext();
  const items = labelMode === "mixed" ? labelItems() : null;
  const pages = items ? packLabels(items) : null;
  if (!labelTotals(items, pages).total) return;
  document.getElementById("printArea").innerHTML = buildLabelPages(pages);
  closeModal("labelsOverlay");
  setTimeout(() => window.print(), 50);
});
