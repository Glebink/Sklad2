/* Учёт потребления — Импорт остатков 1С из .xlsx, остатки «Бестужевской», список на перемещение, сравнение остатков.
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
/* ==================== Импорт остатков из Excel в 1С ====================
   Вставляем строки из Excel (Код / Наименование / Остаток — в любом
   порядке, заголовок распознаётся и пропускается). Правила слияния:
     • позиция уже есть в 1С (по коду, а если кода нет — по названию) →
       обновляем ТОЛЬКО остаток; название, код и связь со складом/учётом
       не трогаем;
     • позиции нет в 1С → добавляем новую (модель проставится
       автоматически по метке в названии);
     • склад не изменяется вообще — импорт только в 1С. */
/* ==================== Чтение .xlsx прямо в приложении ====================
   Файл .xlsx — это ZIP с XML внутри. Нужны только два файла:
   xl/sharedStrings.xml (тексты) и xl/worksheets/sheet1.xml (ячейки).
   Распаковываем встроенным DecompressionStream («deflate-raw») — без
   сторонних библиотек, чтобы приложение осталось автономным офлайн. */
async function inflateRaw(bytes) {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function readZipEntries(buf, wanted) {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  // ищем End Of Central Directory с конца
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= 0 && i > buf.byteLength - 66000; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Это не похоже на файл .xlsx");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = {};
  const dec = new TextDecoder("utf-8");
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commLen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (wanted.indexOf(name) !== -1) {
      // локальный заголовок: смещение данных зависит от длин полей в нём
      const lNameLen = dv.getUint16(lho + 26, true);
      const lExtraLen = dv.getUint16(lho + 28, true);
      const start = lho + 30 + lNameLen + lExtraLen;
      const raw = bytes.subarray(start, start + compSize);
      out[name] = (method === 0) ? raw : await inflateRaw(raw);
    }
    p += 46 + nameLen + extraLen + commLen;
  }
  return out;
}
function colToIndex(ref) {          // "AB12" -> 27 (1-based номер столбца)
  const m = /^([A-Z]+)/.exec(ref || "");
  if (!m) return 0;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
/* Чтение таблицы .xlsx в «сетку»: массив строк, где строка — объект
   { номер_столбца: значение }. Общая часть для обоих разборов — выгрузки
   1С и простого файла склада. */
async function readXlsxGrid(file) {
  const buf = await file.arrayBuffer();
  const files = await readZipEntries(buf, ["xl/sharedStrings.xml", "xl/worksheets/sheet1.xml"]);
  const dec = new TextDecoder("utf-8");
  const parser = new DOMParser();
  // общие строки
  let shared = [];
  if (files["xl/sharedStrings.xml"]) {
    const doc = parser.parseFromString(dec.decode(files["xl/sharedStrings.xml"]), "application/xml");
    shared = Array.from(doc.getElementsByTagName("si")).map((si) =>
      Array.from(si.getElementsByTagName("t")).map((t) => t.textContent).join("")
    );
  }
  if (!files["xl/worksheets/sheet1.xml"]) throw new Error("В файле не найден лист с данными.");
  const doc = parser.parseFromString(dec.decode(files["xl/worksheets/sheet1.xml"]), "application/xml");
  const rows = [];
  Array.from(doc.getElementsByTagName("row")).forEach((row) => {
    const cells = {};
    Array.from(row.getElementsByTagName("c")).forEach((cEl) => {
      const idx = colToIndex(cEl.getAttribute("r"));
      const t = cEl.getAttribute("t");
      const vEl = cEl.getElementsByTagName("v")[0];
      let val = "";
      if (t === "s") {
        val = vEl ? (shared[parseInt(vEl.textContent, 10)] || "") : "";
      } else if (t === "inlineStr") {
        const isEl = cEl.getElementsByTagName("is")[0];
        val = isEl ? Array.from(isEl.getElementsByTagName("t")).map((x) => x.textContent).join("") : "";
      } else {
        val = vEl ? vEl.textContent : "";
      }
      cells[idx] = String(val).trim();
    });
    rows.push(cells);
  });
  return rows;
}
async function parseXlsxFile(file) {
  const rows = await readXlsxGrid(file);
  // Столбцы: A(1) — Артикул, D(4) — Номенклатура, H(8) — «В наличии».
  // Именно так устроена выгрузка «Остатки и доступность товаров» из УТ 11.
  // Заголовки ищем сами, чтобы не сломаться, если 1С сдвинет колонки.
  let iCode = 1, iName = 4, iQty = 8, dataStart = 0;
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const vals = rows[r];
    let foundCode = 0, foundName = 0, foundQty = 0;
    Object.keys(vals).forEach((k) => {
      const v = (vals[k] || "").toLowerCase();
      if (/артикул|^код$/.test(v)) foundCode = +k;
      else if (/номенклатур|наимен|назван/.test(v)) foundName = +k;
      else if (/в наличии|остат/.test(v)) foundQty = +k;
    });
    if (foundCode && foundName && foundQty) {
      iCode = foundCode; iName = foundName; iQty = foundQty; dataStart = r + 1; break;
    }
  }
  const out = [];
  for (let r = dataStart; r < rows.length; r++) {
    const code = (rows[r][iCode] || "").trim();
    const name = (rows[r][iName] || "").trim();
    const qtyRaw = (rows[r][iQty] || "").replace(/\s|\u00a0/g, "").replace(",", ".");
    const qty = Math.max(0, Math.round(parseFloat(qtyRaw) || 0));
    if (!name) continue;                       // пустые и служебные строки
    if (!code && /^сервисн|^склад|^итог/i.test(name)) continue;  // строка-итог по складу
    out.push({ code, name, qty });
  }
  return out;
}

// Поиск позиции 1С отдельно по коду и отдельно по названию — так импорт
// может сначала разобрать все совпадения по коду (приоритет), и только
// потом добирать оставшиеся по названию.
function findOcItemByCode(code) {
  if (!code) return null;
  const want = codeVariants(code);
  const i = onec.parts.findIndex((it) => it.code && codeVariants(it.code).some((v) => want.includes(v)));
  return i === -1 ? null : { section: "parts", index: i };
}
function findOcItemByName(name) {
  if (!name) return null;
  const target = normItemName(name);
  const i = onec.parts.findIndex((it) => normItemName(it.name) === target);
  return i === -1 ? null : { section: "parts", index: i };
}
function stockInfo(st) {
  if (!st || !st.rows) return "ещё не загружен";
  const d = new Date(st.savedAt), p2 = (n) => String(n).padStart(2, "0");
  return `${st.rows.length} поз. · ${p2(d.getDate())}.${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
// что загружено сейчас и когда: «Ферма» — позиций во вкладке «1С» (время — с первого импорта после 20.12), два других склада — из своих выгрузок
function ocImportInfo(id) {
  if (id === "ocImportFile") return "мой склад · " + (onec.importedAt ? stockInfo({ savedAt: onec.importedAt, rows: onec.parts }) : "в 1С " + onec.parts.length + " поз.");
  return stockInfo(id === "ocImportFileBest" ? bestStock : csStock);
}
const OC_IMPORT_FILES = ["ocImportFile", "ocImportFileBest", "ocImportFileCs"];
function ocImportRunState() {
  document.getElementById("ocImportRun").disabled = !(ocImportFileRows || ocImportFileRowsBest || ocImportFileRowsCs);
}
function openOcImport() {
  document.getElementById("ocMorePanel").classList.remove("open");
  ocImportFileRows = ocImportFileRowsBest = ocImportFileRowsCs = null;
  OC_IMPORT_FILES.forEach((id) => {
    document.getElementById(id).value = "";
    const info = document.getElementById(id + "Info");
    info.textContent = ocImportInfo(id); info.className = "";
  });
  ocImportRunState();
  openModal("ocImportOverlay");
}
function closeOcImport() {
  closeModal("ocImportOverlay");
}
document.getElementById("ocImportBtn").addEventListener("click", openOcImport);
document.getElementById("ocImportMenuBtn").addEventListener("click", openOcImport);
document.getElementById("ocImportClose").addEventListener("click", closeOcImport);
document.getElementById("ocImportOverlay").addEventListener("click", (e) => {
  if (e.target.id === "ocImportOverlay") closeOcImport();
});
// «⋯» вкладки «1С»
document.getElementById("ocMoreBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const panel = document.getElementById("ocMorePanel");
  panel.style.left = "0px";
  if (!panel.classList.toggle("open")) return;
  // не за край экрана: правый край меню — не дальше 8 px от края, левый — не левее 8 px
  const r = panel.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 8);
  if (over > 0) panel.style.left = Math.max(8 - (r.left), -over) + "px";
});
document.addEventListener("click", (e) => { if (!e.target.closest(".oc-more-wrap")) document.getElementById("ocMorePanel").classList.remove("open"); });
// Файлы трёх складов: читаются при выборе, а применяются только по «Загрузить выбранные» —
// любой склад можно загрузить отдельно, без остальных.
let ocImportFileRows = null, ocImportFileRowsBest = null, ocImportFileRowsCs = null;
function bindStockFile(inputId, infoId, set) {
  document.getElementById(inputId).addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    const info = document.getElementById(infoId);
    set(null); ocImportRunState();
    info.className = "";
    if (!file) { info.textContent = ocImportInfo(inputId); return; }
    info.textContent = "Читаю файл…";
    try {
      const rows = await parseXlsxFile(file);
      set(rows); ocImportRunState();
      const withQty = rows.filter((r) => r.qty > 0).length;
      info.textContent = `Файл прочитан: ${rows.length} строк, с остатком ${withQty}`;
      info.className = "oi-ok";
    } catch (err) {
      info.textContent = "Не удалось прочитать файл: " + err.message;
      info.className = "oi-bad";
    }
  });
}
bindStockFile("ocImportFile", "ocImportFileInfo", (r) => { ocImportFileRows = r; });
bindStockFile("ocImportFileBest", "ocImportFileBestInfo", (r) => { ocImportFileRowsBest = r; });
bindStockFile("ocImportFileCs", "ocImportFileCsInfo", (r) => { ocImportFileRowsCs = r; });

/* ==================== Список на перемещение ====================
   Что нужно привезти со второго склада. Пополняется кнопкой «+» из окна
   сравнения; остаток на «Бестужевской» подтягивается заново при открытии,
   чтобы список не устаревал после новой выгрузки. */
/* Добавление позиции в список на перемещение из вкладки «1С»
   (кнопка 🚚 в меню строки). Остаток на «Бестужевской» подтягивается
   автоматически по коду, при отсутствии кода — по названию. */
function addOcItemToTransfer(section, index) {
  const it = onec[section][index];
  if (!it) return;
  if (isInTransfer({ code: it.code, name: it.name })) {
    alert("Эта позиция уже в списке на перемещение.");
    return;
  }
  const idx = buildBestIndex();
  let found = null;
  if (it.code) {
    for (const v of codeVariants(it.code)) { if (idx.byCode[v]) { found = idx.byCode[v]; break; } }
  }
  if (!found) {
    const n = String(it.name || "").toLowerCase().replace(/\s+/g, " ").trim();
    found = idx.byName[n] || null;
  }
  const other = found ? (found.qty || 0) : 0;
  const mine = it.qty || 0;   // остаток по 1С — это и есть моя «Ферма»

  transferList.push({ code: it.code || "", name: it.name, model: it.model || "", mine, other });
  saveTransferList();
  alert(!bestStock
    ? `«${it.name}» добавлена. Данные «Бестужевской» ещё не загружены — остаток появится после загрузки файла.`
    : `«${it.name}» добавлена в список на перемещение. На Бестужевской: ${other}.`);
}
function renderTransferList() {
  const idx = buildBestIndex(), csIdx = buildStockIndex(csStock);
  const summary = document.getElementById("ocTransferSummary");
  const list = document.getElementById("ocTransferList");
  // освежаем цифры по актуальной выгрузке второго склада
  transferList.forEach((t) => {
    let found = null;
    if (t.code) {
      for (const v of codeVariants(t.code)) { if (idx.byCode[v]) { found = idx.byCode[v]; break; } }
    }
    if (!found) {
      const n = String(t.name || "").toLowerCase().replace(/\s+/g, " ").trim();
      found = idx.byName[n] || null;
    }
    t.other = found ? (found.qty || 0) : 0;
    t.cs = stockQtyIn(csIdx, t);   // остаток на «ЦС»; null — позиции там нет или склад не загружен
    // и свой остаток — из текущего списка 1С
    const mineItem = (t.code ? findOcItemByCode(t.code) : null) || findOcItemByName(t.name);
    if (mineItem) t.mine = onec[mineItem.section][mineItem.index].qty || 0;
  });
  // Цифры производные (считаются из 1С и Бестужевской при каждом показе), поэтому
  // здесь НЕ сохраняем: иначе простое открытие окна меняло бы данные и давало
  // ложный конфликт синхронизации. Сохранятся вместе со следующей реальной правкой.

  summary.textContent = transferList.length
    ? `Позиций в списке: ${transferList.length}.`
    : "";
  list.innerHTML = transferList.length === 0
    ? '<div class="sync-history-empty">Список пуст. Добавьте позиции кнопкой «+» в окне сравнения остатков.</div>'
    : transferList.map((t, i) => cmpCardHtml(t, i, false, true)).join("");
  Array.from(list.querySelectorAll(".cmp-add")).forEach((btn) => {
    btn.addEventListener("click", () => {
      transferList.splice(parseInt(btn.dataset.idx, 10), 1);
      saveTransferList();
      renderTransferList();
    });
  });
}
function transferAsText() {
  return "Список на перемещение\nФерма / Бестуж / ЦС\n" + transferList.map((t) =>
    `${t.code ? t.code + " — " : ""}${t.name}: ${t.mine} / ${t.other} / ${t.cs == null ? "—" : t.cs}`
  ).join("\n");
}
document.getElementById("ocTransferBtn").addEventListener("click", () => {
  document.getElementById("ocMorePanel").classList.remove("open");
  openModal("ocTransferOverlay");
  renderTransferList();
});
document.getElementById("ocTransferClose").addEventListener("click", () => {
  closeModal("ocTransferOverlay");
});
document.getElementById("ocTransferClear").addEventListener("click", () => {
  if (transferList.length === 0) return;
  if (!confirm("Очистить весь список на перемещение?")) return;
  transferList = [];
  saveTransferList();
  renderTransferList();
});
document.getElementById("ocTransferCopy").addEventListener("click", async () => {
  if (transferList.length === 0) { alert("Список пуст."); return; }
  try {
    await navigator.clipboard.writeText(transferAsText());
    alert("Список скопирован.");
  } catch (e) { alert("Не удалось скопировать."); }
});
document.getElementById("ocTransferPrint").addEventListener("click", () => {
  if (transferList.length === 0) { alert("Список пуст."); return; }
  const rows = transferList.map((t) => `<tr>
      <td>${escapeHtml(t.name)}</td>
      <td>${escapeHtml(t.code || "—")}</td>
      <td style="text-align:center">${t.mine}</td>
      <td style="text-align:center">${t.other}</td>
      <td style="text-align:center">${t.cs == null ? "—" : t.cs}</td>
    </tr>`).join("");
  document.getElementById("printArea").innerHTML = `
    <h1>Список на перемещение</h1>
    <div class="print-date">Позиций: ${transferList.length}</div>
    <table>
      <thead><tr><th>Наименование</th><th style="width:130px;">Код</th><th style="width:70px;">У меня</th><th style="width:90px;">Бестуж.</th><th style="width:70px;">ЦС</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  window.print();
});

/* ==================== Сравнение остатков между складами ====================
   Берём свои позиции 1С с остатком меньше порога и ищем их на втором
   складе («Бестужевская», загружается отдельным файлом). Сопоставляем по
   коду, при отсутствии кода — по названию. */
let ocCompareRows = [];
function buildStockIndex(st) {
  const byCode = {}, byName = {};
  if (!st || !st.rows) return { byCode, byName };
  st.rows.forEach((r) => {
    if (r.code) codeVariants(r.code).forEach((v) => { if (!(v in byCode)) byCode[v] = r; });
    const n = String(r.name || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (n && !(n in byName)) byName[n] = r;
  });
  return { byCode, byName };
}
function buildBestIndex() { return buildStockIndex(bestStock); }
// Остаток позиции на другом складе: по коду, иначе по названию; null — позиции там нет (или склад не загружен)
function stockQtyIn(idx, it) {
  let f = null;
  if (it.code) for (const v of codeVariants(it.code)) { if (idx.byCode[v]) { f = idx.byCode[v]; break; } }
  if (!f) f = idx.byName[String(it.name || "").toLowerCase().replace(/\s+/g, " ").trim()] || null;
  return f ? (f.qty || 0) : null;
}
/* Сравнение остатков: таблица Код / Наименование / Ферма / Бестуж / ЦС / «+» (в список на перемещение).
   Строки — позиции «1С» (мой склад «Ферма»). Фильтр по категории (как во вкладке «1С»), «Остаток <» — по «Ферме»,
   поиск — по коду и названию. Выбор категории и порог запоминаются на устройстве. */
const OC_CMP_KEY = "sklad2_oc_compare_v1";
let ocCmp = (() => { try { const f = JSON.parse(localStorage.getItem(OC_CMP_KEY) || "null"); if (f && (f.cat === "all" || f.cat === "nowh" || WH_CATS[f.cat])) return { cat: f.cat, model: f.model || "all", limit: f.limit, desc: !!f.desc }; } catch (e) {} return { cat: "all", model: "all", limit: "", desc: false }; })();
function saveOcCmp() { try { localStorage.setItem(OC_CMP_KEY, JSON.stringify(ocCmp)); } catch (e) {} }
function ocCmpCatMatch(it, cat, model) {
  if (cat === "nowh") return !(it.code && warehouseInfoFor(it.code, it.name));
  if (cat !== "all" && ocCatOf(it) !== cat) return false;
  if (cat !== "scooter" || model === "all") return true;
  return model === "none" ? ocModelsOf(it).length === 0 : ocModelsOf(it).indexOf(model) !== -1;
}
function ocCmpTitle() {
  let t = OC_CATS[ocCmp.cat];
  if (ocCmp.cat === "scooter" && ocCmp.model !== "all") t += " · " + (ocCmp.model === "none" ? "без модели" : ocCmp.model);
  return t;
}
function runOcCompare() {
  rebuildCrossIndexes();
  const bi = buildStockIndex(bestStock), ci = buildStockIndex(csStock);
  const lim = ocCmp.limit === "" || ocCmp.limit == null ? null : Math.max(0, +ocCmp.limit || 0);
  const out = [];
  onec.parts.forEach((it) => {
    const mine = it.qty || 0;
    if (lim !== null && !(mine < lim)) return;
    if (!ocCmpCatMatch(it, ocCmp.cat, ocCmp.model)) return;
    const other = stockQtyIn(bi, it), cs = stockQtyIn(ci, it);
    out.push({ code: it.code || "", name: it.name, model: it.model || "", mine, other: other || 0, best: other, cs, missing: other === null });
  });
  // по остатку «Фермы»: от меньшего к большему, нажатие на заголовок — наоборот
  out.sort((a, b) => (ocCmp.desc ? b.mine - a.mine : a.mine - b.mine) || String(a.name).localeCompare(String(b.name), "ru"));
  document.getElementById("ocCompareSortArrow").textContent = ocCmp.desc ? "↓" : "↑";
  ocCompareRows = out;
  document.getElementById("ocCompareCatTitle").textContent = ocCmpTitle();
  renderOcCompareList();
}
/* Отрисовка с учётом поиска (без пересчёта сравнения). В data-idx — индекс в ИСХОДНОМ ocCompareRows,
   иначе «+» добавлял бы не ту позицию. */
function renderOcCompareList() {
  const list = document.getElementById("ocCompareList");
  const q = (document.getElementById("ocCompareSearch").value || "").toLowerCase().trim();
  const shown = ocCompareRows.map((r, i) => ({ r, i })).filter(({ r }) => !q ||
    String(r.name || "").toLowerCase().includes(q) || String(r.code || "").toLowerCase().includes(q));
  document.getElementById("ocCompareSummary").textContent = shown.length + " поз.";
  const n = (v) => v === null || v === undefined ? '<span class="cmp-none">—</span>' : v;
  list.innerHTML = shown.length === 0
    ? '<tr><td colspan="6" class="cmp-empty">Ничего не найдено.</td></tr>'
    : shown.map(({ r, i }) => { const added = isInTransfer(r); return `<tr>
        <td class="cmp-t-code">${r.code ? escapeHtml(r.code) : "—"}</td>
        <td class="cmp-t-name">${escapeHtml(r.name)}${r.code ? `<div class="cmp-sub">${escapeHtml(r.code)}</div>` : ""}</td>
        <td class="num cmp-t-mine">${r.mine}</td><td class="num">${n(r.best)}</td><td class="num">${n(r.cs)}</td>
        <td><button class="cmp-add${added ? " added" : ""}" data-idx="${i}" title="Добавить в список на перемещение">${added ? "✓" : "+"}</button></td>
      </tr>`; }).join("");
  Array.from(list.querySelectorAll(".cmp-add")).forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = ocCompareRows[parseInt(btn.dataset.idx, 10)];
      if (!r || isInTransfer(r)) return;
      transferList.push({ code: r.code, name: r.name, model: r.model || "", mine: r.mine, other: r.other });
      saveTransferList();
      btn.textContent = "✓";
      btn.classList.add("added");
    });
  });
}
/* Карточка позиции в сравнении/перемещении:
     код слева сверху · модель справа сверху
     название по центру
     снизу два блока с остатками (Ферма / Бестужевская) и кнопка действия */
function cmpCardHtml(r, idx, added, removeMode) {
  return `<div class="cmp-card">
    <div class="cmp-top">
      <span class="cmp-code">${r.code ? escapeHtml(r.code) : "—"}</span>
      <span class="cmp-model">${r.model ? escapeHtml(r.model) : ""}</span>
    </div>
    <div class="cmp-name">${escapeHtml(r.name)}</div>
    <div class="cmp-bottom">
      <div class="cmp-cell">
        <div class="cmp-cell-label">Ферма</div>
        <div class="cmp-cell-val">${r.mine}</div>
      </div>
      <div class="cmp-cell">
        <div class="cmp-cell-label">Бестуж.</div>
        <div class="cmp-cell-val">${r.other}${r.missing ? " *" : ""}</div>
      </div>
      <div class="cmp-cell">
        <div class="cmp-cell-label">ЦС</div>
        <div class="cmp-cell-val">${r.cs == null ? "—" : r.cs}</div>
      </div>
      ${removeMode
        ? `<button class="cmp-add danger" data-idx="${idx}" title="Убрать из списка">✕</button>`
        : `<button class="cmp-add${added ? " added" : ""}" data-idx="${idx}" title="Добавить в список на перемещение">${added ? "✓" : "+"}</button>`}
    </div>
  </div>`;
}
function isInTransfer(r) {
  return transferList.some((t) =>
    (r.code && t.code === r.code) || (!r.code && !t.code && t.name === r.name)
  );
}
document.getElementById("ocCompareBtn").addEventListener("click", () => {
  document.getElementById("ocMorePanel").classList.remove("open");
  document.getElementById("ocCompareSearch").value = "";
  document.getElementById("ocCompareLimit").value = ocCmp.limit === "" || ocCmp.limit == null ? "" : ocCmp.limit;
  openModal("ocCompareOverlay");
  runOcCompare();
});
document.getElementById("ocCompareLimit").addEventListener("input", (e) => {
  const v = e.target.value.trim();
  ocCmp.limit = v === "" ? "" : Math.max(0, parseInt(v, 10) || 0);
  saveOcCmp(); runOcCompare();
});
document.getElementById("ocCompareSortMine").addEventListener("click", () => { ocCmp.desc = !ocCmp.desc; saveOcCmp(); runOcCompare(); });
document.getElementById("ocCompareCatBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const panel = document.getElementById("ocCompareCatPanel");
  const open = panel.classList.toggle("open");
  if (open) {
    document.getElementById("ocCompareScooterSub").hidden = ocCmp.cat !== "scooter";
    rebuildCrossIndexes();
    fillCatCounts(panel, (cat, model) => onec.parts.filter((it) => ocCmpCatMatch(it, cat, model)).length);
    panel.querySelectorAll("[data-cat]").forEach((b) => b.classList.toggle("primary",
      b.dataset.cat === ocCmp.cat && (!b.dataset.model || b.dataset.cat !== "scooter" || b.dataset.model === ocCmp.model)));
  }
});
document.querySelectorAll("#ocCompareCatPanel [data-cat]").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!btn.dataset.model) { const sub = document.getElementById("ocCompareScooterSub"); sub.hidden = !sub.hidden; return; }
    ocCmp.cat = btn.dataset.cat; ocCmp.model = btn.dataset.model; saveOcCmp();
    document.getElementById("ocCompareCatPanel").classList.remove("open");
    runOcCompare();
  });
});
document.getElementById("ocCompareOverlay").addEventListener("click", (e) => {
  document.getElementById("ocCompareCatPanel").classList.remove("open");
  // нажатие мимо окна — только с подтверждением
  if (e.target.id === "ocCompareOverlay" && confirm("Закрыть окно сравнения?")) closeModal("ocCompareOverlay");
});
// Поиск по уже посчитанному списку — только перерисовка.
document.getElementById("ocCompareSearch").addEventListener("input", renderOcCompareList);
document.getElementById("ocCompareSearchClear").addEventListener("click", () => {
  const input = document.getElementById("ocCompareSearch");
  input.value = "";
  renderOcCompareList();
  input.blur();   // без фокуса — без клавиатуры на телефоне
});
document.getElementById("ocCompareX").addEventListener("click", () => {
  closeModal("ocCompareOverlay");
});
document.getElementById("ocImportRun").addEventListener("click", () => {
  const f = ocImportFileRows, b = ocImportFileRowsBest, c = ocImportFileRowsCs;
  if (!f && !b && !c) { alert("Выберите файл .xlsx хотя бы одного склада."); return; }
  if ([f, b, c].some((r) => r && r.length === 0)) { alert("Не удалось распознать ни одной строки в файле."); return; }
  const done = [];
  if (f) { const m = importFermaRows(f); if (m === null) return; done.push(m); }   // отмена — не сохраняем ничего
  if (b) { bestStock = { savedAt: Date.now(), rows: b }; saveBestStock(bestStock); done.push(`«Бестужевская»: сохранено ${b.length} поз.`); }
  if (c) { csStock = { savedAt: Date.now(), rows: c }; saveCsStock(csStock); done.push(`«ЦС»: сохранено ${c.length} поз.`); }
  closeOcImport();
  alert("Готово.\n" + done.join("\n"));
});
// Импорт «Фермы» в список 1С. Возвращает строку итога или null, если отменили.
function importFermaRows(rows) {

  // Импорт только обновляет остаток имеющихся позиций и добавляет новые;
  // названия, модели и категории не трогает. Ключ строки — код + название:
  // в 1С бывают «коды-заглушки» (ВРЕМЕННЫЙ, Б210426…) у разных товаров, их
  // нельзя сливать. Строки с одинаковыми кодом и названием складываются.
  // Позиция 1С с тем же кодом и названием получает остаток (все дубли);
  // если код в файле у одного названия, а в списке названия другие — это
  // переименование в 1С, обновляем по коду. Без кода — только по названию.
  const normName = (n) => String(n || "").toLowerCase().replace(/\s+/g, " ").trim();
  const codeKey = (c) => codeVariants(c).join("/");
  const merged = new Map();
  const namesByCode = new Map();
  rows.forEach((r) => {
    const ck = r.code ? codeKey(r.code) : "";
    const k = ck + "|" + normName(r.name);
    const m = merged.get(k);
    if (m) m.qty += r.qty; else merged.set(k, { code: r.code, name: r.name, qty: r.qty });
    if (ck) { if (!namesByCode.has(ck)) namesByCode.set(ck, new Set()); namesByCode.get(ck).add(normName(r.name)); }
  });
  const all = onec.parts.map((it, index) => ({ section: "parts", index, it }));
  const claimed = new Set();
  const pending = [];
  let updated = 0, added = 0;
  merged.forEach((r) => {
    let found;
    if (r.code) {
      const want = codeVariants(r.code);
      const byCode = all.filter(({ it }) => it.code && codeVariants(it.code).some((v) => want.includes(v)));
      found = byCode.filter(({ it }) => normName(it.name) === normName(r.name));
      if (!found.length && namesByCode.get(codeKey(r.code)).size === 1 &&
          new Set(byCode.map(({ it }) => normName(it.name))).size === 1) found = byCode;
    } else {
      found = all.filter(({ it }) => !it.code && normName(it.name) === normName(r.name));
    }
    if (found.length) {
      updated++;
      found.forEach(({ section, index }) => {
        const key = section + "|" + index;
        if (claimed.has(key)) return;
        claimed.add(key);
        pending.push({ type: "update", found: { section, index }, qty: r.qty });
      });
    } else {
      added++; pending.push({ type: "add", row: r });
    }
  });
  // Позиции, которых в свежей выгрузке нет вообще: 1С не выводит их, когда
  // остаток нулевой. Раньше они оставались со старым числом — например
  // «Задний барабан (Wind 5.0)» так и висел с 20 штуками, хотя в 1С уже 0.
  const zeroed = [];
  onec.parts.forEach((it, index) => {
    if (claimed.has("parts|" + index)) return;   // позиция была в файле — уже обновлена
    if ((it.qty || 0) === 0) return;             // и так ноль, трогать нечего
    zeroed.push({ section: "parts", index, name: it.name, was: it.qty });
  });

  // Страховка от неполной выгрузки: если обнулять пришлось бы больше
  // половины позиций с остатком — почти наверняка отчёт выгружен с
  // отбором (по группе, складу или товару), а не по всей номенклатуре.
  // Такой импорт молча обнулил бы почти весь список.
  const withStock = onec.parts.filter((it) => (it.qty || 0) > 0).length;
  const suspicious = withStock > 0 && zeroed.length > withStock / 2;
  if (suspicious) {
    const ok = confirm(
      `⚠️ Похоже, выгрузка неполная.\n\n` +
      `В файле ${rows.length} строк, а обнулить пришлось бы ${zeroed.length} из ${withStock} позиций с остатком.\n\n` +
      `Обычно так бывает, когда отчёт выгружен с отбором — по группе, складу или конкретному товару, а не по всей номенклатуре.\n\n` +
      `Импортировать только остатки из файла, НЕ обнуляя остальные?`
    );
    if (!ok) return null;
    zeroed.length = 0;      // обнуление отменяем, обновляем только то, что в файле
  }

  const zeroMsg = zeroed.length
    ? `\n\nЕщё ${zeroed.length} поз. есть в списке, но отсутствуют в файле — их остаток будет обнулён.`
    : "";
  if (!confirm(`Импорт: обновить остаток у ${updated} поз., добавить новых в 1С — ${added}.${zeroMsg}\n\nСклад не изменится. Продолжить?`)) return null;

  rebuildCrossIndexes();
  pushOcHistory();
  pending.forEach((p) => {
    if (p.type === "update") {
      onec[p.found.section][p.found.index].qty = p.qty;   // только остаток
    } else {
      const item = { code: p.row.code, name: p.row.name, qty: p.row.qty };
      // Модель — как у позиции склада с этим кодом, иначе по метке в названии
      const w = p.row.code ? warehouseInfoFor(p.row.code, p.row.name) : null;
      const wi = w && warehouse[w.section][w.index];
      if (wi && wi.model) setItemModels(item, modelsOf(wi));
      else { const model = detectModelFromName(p.row.name, p.row.code); if (model) item.model = model; }
      onec.parts.push(item);
    }
  });
  zeroed.forEach((z) => { onec[z.section][z.index].qty = 0; });
  onec.importedAt = Date.now();   // когда загружены остатки «Фермы» — видно в окне «Остатки 1С» (уходит на сервер вместе с 1С)
  saveOneC();
  renderOneCAll();
  return `«Ферма»: обновлено ${updated}, добавлено ${added}` + (zeroed.length ? `, обнулено ${zeroed.length}` : "") + ".";
}
