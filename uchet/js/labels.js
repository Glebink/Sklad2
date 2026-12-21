/* Учёт потребления — печать этикеток (20.12). Одна кнопка «Печать этикеток» на «Складе» (🖨 в строке
   инструментов) вместо старой «🖨️» у каждой детали.
   Набор: любые детали склада (поиск или «отмеченные на складе»), у каждой — сколько этикеток каждого формата:
     пять размеров, мм: 55×20 (42 на лист A4), 85×32 (18), 97×40 (14), 120×60 (4), 143×64 (4).
   На этикетке QR детали (js/qr.js, если он у детали есть), название, код, модель, у двух больших (120×60, 143×64) — «В коробке: N шт».
   Набор хранится на устройстве (sklad2_labels_v1), пока его не очистят. Печать — листы A4 с линиями реза
   в #printArea и window.print() (окно браузера; масштаб 100 %). Размеры дал пользователь (21.12).
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
const LABEL_FORMATS = [   // w×h в мм; cols×rows — сколько влезает на лист A4 (210 × 289 мм без верхнего поля 8 мм)
  { id: "w55",  name: "5,5×2",   w: 55,  h: 20, cols: 3, rows: 14 },
  { id: "w85",  name: "8,5×3,2", w: 85,  h: 32, cols: 2, rows: 9 },
  { id: "w97",  name: "9,7×4",   w: 97,  h: 40, cols: 2, rows: 7 },
  { id: "w120", name: "12×6",    w: 120, h: 60, cols: 1, rows: 4, box: true },
  { id: "w143", name: "14,3×6,4", w: 143, h: 64, cols: 1, rows: 4, box: true }
];
const LABEL_DEFAULT = "w97";   // формат, который ставится при добавлении детали в набор
const LABELS_KEY = "sklad2_labels_v1";
let labelList = [];   // [{ code, name, w55, w85, w97, w120, w143 }] — число этикеток каждого размера
try { labelList = JSON.parse(localStorage.getItem(LABELS_KEY) || "[]") || []; } catch (e) { labelList = []; }
function saveLabelList() { try { localStorage.setItem(LABELS_KEY, JSON.stringify(labelList)); } catch (e) {} }
const labelKey = (x) => (x.code || "") + "::" + (x.name || "");
function labelWh(x) { return (warehouse.parts || []).find((w) => labelKey(w) === labelKey(x)) || null; }
function labelAdd(w, n) {
  const k = labelKey(w);
  if (labelList.some((x) => labelKey(x) === k)) return false;
  const x = { code: w.code || "", name: w.name }; LABEL_FORMATS.forEach((f) => { x[f.id] = f.id === LABEL_DEFAULT ? (n === undefined ? 1 : n) : 0; });
  labelList.push(x);
  return true;
}
function labelTotals() {
  const per = {}; let total = 0, sheets = 0;
  LABEL_FORMATS.forEach((f) => { per[f.id] = labelList.reduce((s, x) => s + (x[f.id] || 0), 0); total += per[f.id]; sheets += Math.ceil(per[f.id] / (f.cols * f.rows)); });
  return { per, total, sheets };
}

/* ---------- окно набора ---------- */
function openLabels() {
  renderLabels();
  document.getElementById("lblSearch").value = "";
  document.getElementById("lblSuggest").innerHTML = "";
  openModal("labelsOverlay");
}
function renderLabels() {
  const picked = [...(selectedWH.parts || [])].length;
  const pb = document.getElementById("lblAddPicked");
  pb.hidden = !picked; pb.textContent = "Добавить отмеченные на складе (" + picked + ")";
  const box = document.getElementById("lblList");
  box.innerHTML = labelList.length ? labelList.map((x, i) => {
    const w = labelWh(x), qr = w && qrEligibility(w).ok;
    return `<div class="lbl-row" data-i="${i}"><div class="lbl-who"><b>${escapeHtml(x.name)}</b>`
      + `<span class="mono">${escapeHtml(x.code || "—")}</span>${qr ? `<span class="lbl-qr" title="На этикетке будет QR">QR</span>` : ""}`
      + `<button type="button" class="lbl-del" data-act="del" title="Убрать из набора" aria-label="Убрать">✕</button></div>`
      + `<div class="lbl-cnts">` + LABEL_FORMATS.map((f) => `<div class="lbl-cnt"><span>${f.name}</span>`
        + `<button type="button" data-act="dec" data-f="${f.id}" aria-label="Меньше">−</button><b>${x[f.id] || 0}</b>`
        + `<button type="button" data-act="inc" data-f="${f.id}" aria-label="Больше">+</button></div>`).join("") + `</div></div>`;
  }).join("") : `<div class="t-empty">Набор пуст. Найдите деталь выше или отметьте детали на «Складе».</div>`;
  const t = labelTotals();
  document.getElementById("lblTotal").textContent = t.total ? `${t.total} ${pluralWord(t.total, "этикетка", "этикетки", "этикеток")} · ${t.sheets} ${pluralWord(t.sheets, "лист", "листа", "листов")} A4` : "";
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
function labelHtml(f, x) {
  const w = labelWh(x) || x, qr = qrEligibility(w).ok ? qrSvg(qrText(w)) : "";
  const model = modelsOf(w).join(" · "), box = f.box && w.box ? `В коробке: ${escapeHtml(String(w.box))} шт` : "";
  return `<div class="lbl lbl-${f.id}${qr ? "" : " no-qr"}" style="width:${f.w}mm;height:${f.h}mm">`
    + (qr ? `<div class="lbl-qrimg">${qr}</div>` : "")
    + `<div class="lbl-txt"><div class="lbl-name">${escapeHtml(w.name || "")}</div>`
    + `<div class="lbl-code">${escapeHtml(w.code || "")}</div>`
    + (model ? `<div class="lbl-meta">${escapeHtml(model)}</div>` : "")
    + (box ? `<div class="lbl-meta lbl-box-n">${box}</div>` : "")
    + `</div></div>`;
}
function buildLabelPages() {
  const pages = [];
  LABEL_FORMATS.forEach((f) => {
    const all = [];
    labelList.forEach((x) => { for (let i = 0; i < (x[f.id] || 0); i++) all.push(labelHtml(f, x)); });
    const per = f.cols * f.rows;
    for (let i = 0; i < all.length; i += per) {
      pages.push(`<div class="lbl-page" style="grid-template-columns:repeat(${f.cols},${f.w}mm);grid-auto-rows:${f.h}mm">${all.slice(i, i + per).join("")}</div>`);
    }
  });
  return pages.join("");
}
document.getElementById("lblPrint").addEventListener("click", () => {
  if (!labelTotals().total) return;
  document.getElementById("printArea").innerHTML = buildLabelPages();
  closeModal("labelsOverlay");
  setTimeout(() => window.print(), 50);
});
