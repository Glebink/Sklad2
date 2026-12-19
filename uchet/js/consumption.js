/* Учёт потребления — Вкладка «Учёт»: таблица позиций заявки, количество, добавление позиции, подсказки, история выдачи, этикетки.
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
/* ==================== Рендер: вкладка «Учёт» ==================== */
/* Порядок групп в «Учёте». Всё, чего здесь нет, идёт следом по алфавиту,
   а позиции без модели — в самом конце. */
const CA_MODEL_ORDER = ["9Bot", "YGW 4.0", "YGW 5.0"];
// Группа в «Учёте»: у детали с двумя моделями — YGW 5.0, если она среди них,
// иначе первая по порядку CA_MODEL_ORDER. В строке при этом видны обе модели.
function caModelOf(item) {
  const info = item.code ? warehouseInfoFor(item.code, item.name) : null;
  const ms = modelsOf(info);
  if (!ms.length) return "";
  if (ms.indexOf("YGW 5.0") !== -1) return "YGW 5.0";
  return ms.slice().sort((a, b) => {
    const ra = CA_MODEL_ORDER.indexOf(a), rb = CA_MODEL_ORDER.indexOf(b);
    return (ra === -1 ? 99 : ra) - (rb === -1 ? 99 : rb);
  })[0];
}
/* Раскладывает позиции раздела по моделям в нужном порядке.
   Возвращает [{ model, pairs: [{ item, i }] }] — i остаётся ИНДЕКСОМ В
   МАССИВЕ, а не номером строки на экране: на него завязаны кнопки строки,
   поиск, подсветка и переходы. */
function caGroups(section) {
  const byModel = new Map();
  sections[section].forEach((item, i) => {
    const m = caModelOf(item);
    if (!byModel.has(m)) byModel.set(m, []);
    byModel.get(m).push({ item, i });
  });
  const rank = (m) => {
    if (!m) return 3000;                                  // без модели — в конец
    const known = CA_MODEL_ORDER.indexOf(m);
    return known === -1 ? 2000 : known;                   // прочие — между
  };
  return [...byModel.keys()]
    .sort((a, b) => (rank(a) - rank(b)) || a.localeCompare(b, "ru"))
    .map((model) => ({ model, pairs: byModel.get(model) }));
}

// Остаток позиции в 1С (как в подсказках при вводе); undefined — позиции нет в 1С.
function caStockOf(item) {
  if (!item.code) return undefined;
  const w = warehouseInfoFor(item.code, item.name);
  const wi = w && warehouse[w.section][w.index];
  if (isShift()) return wi ? shiftOcQty(wi) : undefined;
  const oc = oneCInfoFor(item.code, wi || item);
  return oc ? oc.qty : undefined;
}
function renderSection(section) {
  const tbody = document.getElementById("body-" + section);
  tbody.innerHTML = "";
  const groups = caGroups(section);
  // Заголовок модели показываем всегда, даже если вся заявка одной модели;
  // не нужен только единственный заголовок «Без модели».
  const showHeaders = groups.length > 1 || (groups.length === 1 && !!groups[0].model);
  groups.forEach(({ model, pairs }) => {
    let rowNo = 0;                     // нумерация своя внутри каждой модели
    if (showHeaders) {
      const head = document.createElement("tr");
      head.className = "group-row";
      head.innerHTML = `<td colspan="${caPcView() ? 6 : 3}">${escapeHtml(model || "Без модели")} · ${pairs.length}</td>`;
      tbody.appendChild(head);
    }
    pairs.forEach(({ item, i }) => {
    rowNo++;
    const key = countKey(section, item);
    if (counts[key] === undefined) counts[key] = 0;
    const isChecked = !!checked[key];
    const stock = caStockOf(item);
    const tr = document.createElement("tr");
    tr.dataset.key = key;
    tr.dataset.index = i;          // индекс в массиве: строки идут не по нему
    tr.classList.toggle("ca-done", isChecked);
    const chk = `<td class="check"><button class="chk-toggle${isChecked ? " on" : ""}" data-section="${section}" data-index="${i}" title="Отметить как учтено">${isChecked ? "✓" : ""}</button></td>`;
    const qty = `<input type="number" min="0" value="${counts[key]}" class="countInput" data-section="${section}" data-index="${i}"${!canEditCurrent() ? " readonly" : ""}>`;
    const pm = (t) => `<button class="btn ${t}" data-section="${section}" data-index="${i}" title="Указать количество">${t === "minus" ? "–" : "+"}</button>`;
    const del = `<button class="ca-del-badge" data-section="${section}" data-index="${i}" title="Удалить строку">🗑</button>`;
    // ПК: ✓ · Код (клик — копия) · Наименование · 1С · − Шт + · 🗑 (видна при наведении)
    if (caPcView()) tr.innerHTML = chk
      + `<td class="code">${item.code ? codeCellHtml(item.code) : "—"}</td>`
      + `<td class="name">${escapeHtml(item.name)}</td>`
      + `<td class="oc">${stock !== undefined ? stock : ""}</td>`
      + `<td class="count ca-step">${pm("minus")}${qty}${pm("plus")}</td>`
      + `<td class="ca-del-col">${del}</td>`;
    // Телефон: ✓ · название и код под ним (касание кода — копия) · справа число и «1С N»;
    // долгое нажатие на число — окно количества снизу (короткое и прокрутка его не открывают)
    else tr.innerHTML = chk
      + `<td class="ca-main"><div class="ca-nm">${escapeHtml(item.name)}</div>`
      + `<div class="code">${item.code ? codeCellHtml(item.code) : "—"}</div></td>`
      + `<td class="ca-qty${canEditCurrent() ? " editable" : ""}" data-section="${section}" data-index="${i}"><b>${counts[key]}</b>`
      + `${stock !== undefined ? `<small>1С ${stock}</small>` : ""}</td>`;
    tbody.appendChild(tr);
    });
  });
  updateCheckAll();
  applyPickHighlight(selectedCA, section, tbody, sections[section], (it) => countKey(section, it));
  if (typeof applyCaSearch === "function") applyCaSearch();
}
// Главная галочка в шапке столбца: все отмечены — ✓; нажатие — отметить все или снять со всех.
// Её две (ячейка для ПК и для телефона) — обе обновляются; обработчик — один на документ.
function updateCheckAll() {
  const items = sections.parts || [], n = items.filter((it) => checked[countKey("parts", it)]).length;
  const all = items.length > 0 && n === items.length;
  document.querySelectorAll(".ca-check-all").forEach((b) => {
    b.classList.toggle("on", all); b.textContent = all ? "✓" : "";
    b.classList.toggle("some", n > 0 && !all); if (b.tagName === "BUTTON") b.disabled = !items.length;
  });
  document.querySelector(".ca-all-chip").disabled = !items.length;
  // заголовок: «Заявка 20.12» и «13 позиций · учтено 9»
  document.getElementById("caTitle").textContent = currentDate ? "Заявка " + formatShort(currentDate) : "Позиции";
  document.getElementById("caSum").textContent = items.length ? pluralRu(items.length, "позиция", "позиции", "позиций") + " · учтено " + n : "";
}
document.addEventListener("click", (e) => {
  if (!e.target.closest(".ca-check-all, .ca-all-chip")) return;
  e.stopPropagation();
  const items = sections.parts || [];
  if (!currentDate || !items.length) return;
  const on = !items.every((it) => checked[countKey("parts", it)]);
  items.forEach((it) => { const k = countKey("parts", it); if (on) checked[k] = true; else delete checked[k]; });
  persistCurrentLocalOnly();
  renderSection("parts");
});
// Вид таблицы «Учёта»: ПК (≥ 900 px) или телефон; при смене ширины — перерисовка строк
const caPcMq = window.matchMedia ? matchMedia("(min-width: 900px)") : null;
function caPcView() { return !!(caPcMq && caPcMq.matches); }
document.body.classList.toggle("ca-pc", caPcView());
if (caPcMq) caPcMq.addEventListener("change", () => { document.body.classList.toggle("ca-pc", caPcView()); renderSection("parts"); });
function renderAll() {
  // Модели групп «Учёта» берутся со склада (у сменщика — из каталога): индекс должен быть свежим,
  // иначе у сменщика, который не открывает «Склад»/«1С», он оставался пустым и группы не показывались.
  rebuildCrossIndexes();
  renderSection("parts");
  document.getElementById("dateDisplayText").textContent = currentDate ? formatShort(currentDate) : "—";
}

function itemAt(section, index) { return sections[section][index]; }

function handleCountClick(e) {
  const section = e.currentTarget.id.replace("body-", "");
  const btn = e.target.closest("button");
  if (btn) {
    const index = parseInt(btn.dataset.index, 10);
    const item = itemAt(section, index);
    if (!item) return;
    const key = countKey(section, item);
    // «–»/«+» обрабатывает setupQtyButtons (окно ввода количества).
    if (!btn.classList.contains("chk-toggle") && !canEditCurrent()) return;   // закрытая заявка — только отметки
    if (btn.classList.contains("chk-toggle")) {
      checked[key] = !checked[key];
      // Отметка «учтено» — рабочая пометка для себя, а не изменение данных:
      // сохраняем только локально, без запуска синхронизации. Иначе при
      // отметке позиций одна за другой каждый тап дёргал загрузку на сервер.
      persistCurrentLocalOnly();
      renderSection(section);
    } else if (btn.classList.contains("ca-del-badge")) {
      if (!confirm(`Удалить «${item.name}» из списка?`)) return;
      pushHistory();
      sections[section].splice(index, 1);
      delete counts[key];
      delete checked[key];
      selectedCA[section].delete(key);
      persistCurrent();
      renderSection(section);
    }
    return;
  }
  const nameTd = e.target.closest("td.name");
  if (nameTd) {
    const tr = nameTd.closest("tr");
    toggleRowPick(selectedCA, section, tr.dataset.key, tr);
  }
}
document.getElementById("body-parts").addEventListener("click", handleCountClick);

/* ==================== Учёт: «–»/«+» открывают окно ввода количества ==================== */
function setupQtyButtons(tbody) {
  tbody.addEventListener("click", (e) => {
    const btn = e.target.closest(".btn.plus, .btn.minus");
    if (!btn) return;
    if (!canEditCurrent()) return;
    openQtyAdjust(btn.dataset.section, Number(btn.dataset.index), btn.classList.contains("plus") ? "plus" : "minus");
  });
}
setupQtyButtons(document.getElementById("body-parts"));

function handleCountEdit(e) {
  const input = e.target.closest(".countInput");
  if (!input) return;
  if (!canEditCurrent()) { renderSection(input.dataset.section); return; }
  const section = input.dataset.section;
  const index = parseInt(input.dataset.index, 10);
  const item = itemAt(section, index);
  if (!item) return;
  const key = countKey(section, item);
  const raw = input.value.trim();
  let val = parseInt(raw, 10);
  if (raw === "" || isNaN(val) || val <= 0) {
    // Стёрли количество (или поставили 0) — позиция целиком удаляется
    // из списка, как и при списании кнопкой «–» до нуля.
    pushHistory();
    sections[section].splice(index, 1);
    delete counts[key];
    delete checked[key];
    selectedCA[section].delete(key);
    persistCurrent();
    renderSection(section);
    return;
  }
  pushHistory();
  counts[key] = val;
  persistCurrent();
  renderSection(section);
}
document.getElementById("body-parts").addEventListener("change", handleCountEdit);
document.getElementById("body-parts").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.classList.contains("countInput")) e.target.blur();
});

/* ==================== Учёт: списать / добавить количество через модалку ====================
   Кнопки «–» и «+» открывают модалку, где вводится, сколько списать или добавить.
   Если после списания количество становится 0 или меньше — позиция удаляется из списка. */
let pendingQtyAdjust = null; // { section, index, mode: 'plus'|'minus' }
const qtyAdjustInput = document.getElementById("qtyAdjustInput");

function openQtyAdjust(section, index, mode) {
  const item = itemAt(section, index);
  if (!item || !canEditCurrent()) return;
  const key = countKey(section, item);
  const current = counts[key] || 0;
  pendingQtyAdjust = { section, index, mode };
  document.getElementById("qtyAdjustTitle").textContent = (mode === "plus" ? "Добавить: " : "Списать: ") + item.name;
  document.getElementById("qtyAdjustInfo").textContent = "Сейчас в учёте: " + current + " шт."
    + (mode === "minus" ? " Если списать всё (или больше) — позиция будет удалена из списка." : "");
  document.getElementById("qtyAdjustConfirm").textContent = mode === "plus" ? "Добавить" : "Списать";
  document.getElementById("qtyAdjustConfirm").style.background = mode === "plus" ? "var(--accent)" : "var(--danger)";
  qtyAdjustInput.value = "";
  openModal("qtyAdjustOverlay");
  // фокус сразу, в рамках нажатия: иначе iOS не показывает клавиатуру
  qtyAdjustInput.focus();
  setTimeout(() => qtyAdjustInput.focus(), 60);
}
function closeQtyAdjust() {
  pendingQtyAdjust = null;
  closeModal("qtyAdjustOverlay");
}
document.getElementById("qtyAdjustCancel").addEventListener("click", closeQtyAdjust);
document.getElementById("qtyAdjustOverlay").addEventListener("click", (e) => {
  if (e.target.id === "qtyAdjustOverlay") closeQtyAdjust();
});
function applyQtyAdjust() {
  if (!pendingQtyAdjust) return;
  const { section, index, mode } = pendingQtyAdjust;
  const item = itemAt(section, index);
  if (!item) { closeQtyAdjust(); return; }
  const key = countKey(section, item);
  const val = parseInt(qtyAdjustInput.value, 10);
  if (isNaN(val) || val <= 0) { qtyAdjustInput.focus(); return; }
  pushHistory();
  if (mode === "plus") {
    counts[key] = (counts[key] || 0) + val;
  } else {
    const newVal = (counts[key] || 0) - val;
    if (newVal <= 0) {
      sections[section].splice(index, 1);
      delete counts[key];
      delete checked[key];
      selectedCA[section].delete(key);
    } else {
      counts[key] = newVal;
    }
  }
  persistCurrent();
  renderSection(section);
  closeQtyAdjust();
}
document.getElementById("qtyAdjustConfirm").addEventListener("click", applyQtyAdjust);
qtyAdjustInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") applyQtyAdjust();
});

let pendingDelete = null; // { kind: 'reset'|'warehouse'|'onec'|'ticket', section, index }

/* ==================== Подтверждение удаления/обнуления (общее для 3 вкладок) ====================
   Раньше у каждого вида удаления (склад, 1С, обнулить учёт, обнулить склад,
   удалить всё) была своя копия «записать pendingDelete → показать текст →
   открыть модалку», а обработчик «Да» разруливал их через 5 почти
   одинаковых if. Теперь одна функция открытия + один конфиг действий. */
function openConfirmDelete(kind, text, section, index) {
  pendingDelete = { kind, section, index };
  document.getElementById("confirmText").textContent = text;
  openModal("confirmOverlay");
}
function openConfirmWarehouse(section, index) {
  const item = warehouse[section][index];
  openConfirmDelete("warehouse",
    `Удалить «${item.name}» (${item.code}) со склада? Прошлые записи в учёте сохранятся, но перестанут быть связаны со складом.`,
    section, index);
}
function closeConfirm() {
  pendingDelete = null;
  closeModal("confirmOverlay");
}
document.getElementById("confirmNo").addEventListener("click", closeConfirm);
document.getElementById("confirmOverlay").addEventListener("click", (e) => {
  if (e.target.id === "confirmOverlay") closeConfirm();
});

// Что делает каждый вид подтверждения. pendingDelete доступен внутри
// (section/index — если действие точечное, для «обнулить»/«удалить всё» не нужны).
const DELETE_ACTIONS = {
  warehouse: () => {
    pushWhHistory();
    const { section, index } = pendingDelete;
    const item = warehouse[section][index];
    const key = countKey(section, item);
    warehouse[section].splice(index, 1);
    selectedWH[section].delete(key);
    saveWarehouse();
    renderWarehouseAll();
  },
  onec: () => {
    pushOcHistory();
    const { section, index } = pendingDelete;
    onec[section].splice(index, 1);
    saveOneC();
    renderOneCAll();
  },
  ticket: () => {
    const key = pendingDelete.section;          // ключ заявки
    if (!canDeleteTickets() || !dataByDate[key]) return;
    delete dataByDate[key];
    if (localChecks[key]) { delete localChecks[key]; saveChecksLocal(); }
    if (currentDate === key) {
      currentDate = null;
      try { sessionStorage.removeItem("sklad2_sel_ticket"); } catch (e) {}
    }
    bindCurrent();
    saveDataByDate();
    afterTicketChange();
  },
};
document.getElementById("confirmYes").addEventListener("click", () => {
  if (!pendingDelete) return;
  const action = DELETE_ACTIONS[pendingDelete.kind];
  if (action) action();
  closeConfirm();
});

/* ==================== Подсказки в строках добавления (поиск — js/search.js) ==================== */
function renderSuggestionsFrom(box, query, onPick, store, emptyText, opts) {
  const withOcQty = !!(opts && opts.ocQty);
  // свой остаток у позиции (каталог сменщика, снимок инвентаризации) — он; иначе из «1С»
  const qtyOf = (r) => !r.code ? undefined : r.ocqty !== undefined ? r.ocqty : isShift() ? shiftOcQty(r) : (oneCInfoFor(r.code, r) || {}).qty;
  const results = searchStore(store, query, withOcQty ? qtyOf : null);   // нулевые остатки — в конце
  if (!query.trim()) { box.classList.remove("open"); box.innerHTML = ""; return; }
  if (results.length === 0) {
    box.innerHTML = `<div class="suggest-empty">${emptyText}</div>`;
    box.classList.add("open");
    return;
  }
  box.innerHTML = results.map((r, idx) => {
    // Остаток из «1С» в конце строки: сразу видно, есть ли деталь в наличии,
    // не выходя из формы добавления. Позиции без пары в «1С» остатка не
    // получают — там пусто, а не ноль: это разные вещи.
    let ocQty = "";
    if (withOcQty && r.code) {
      const q = qtyOf(r);
      if (q !== undefined && q !== null) ocQty = `<span class="suggest-oc-qty">${q}</span>`;
    }
    // Остаток стоит ПЕРВЫМ в разметке: он прижат к правому краю через float,
    // а float цепляется за ту строку, в которой объявлен. Иначе у названий,
    // переносящихся на две строки, число уезжало бы на вторую.
    return `<div class="suggest-item" data-idx="${idx}">${ocQty}
       <span class="code">${escapeHtml(r.code || "—")}</span> — ${escapeHtml(r.name)}${modelsOf(r).map((m) => `<span class="suggest-model">${escapeHtml(m)}</span>`).join("")}
     </div>`;
  }).join("");
  box.classList.add("open");
  Array.from(box.querySelectorAll(".suggest-item")).forEach((el) => {
    el.addEventListener("click", () => {
      onPick(results[parseInt(el.dataset.idx, 10)]);
      box.classList.remove("open");
      box.innerHTML = "";
    });
  });
}
/* Модели, детали которых не подсказываются в «Учёте» (🔧 у hleb и у сменщика — у каждого своя настройка).
   hleb — в складе (warehouse.offModels), синхронизируется со всеми его устройствами; сменщик — на своём устройстве
   (склад он не пишет). Позиция прячется, только если ВСЕ её модели выключены; без модели — видна всегда. */
const SHIFT_OFF_MODELS_KEY = "sklad2_shift_off_models_v1";
function offModels() {
  if (isShift()) { try { const a = JSON.parse(localStorage.getItem(SHIFT_OFF_MODELS_KEY)); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  return Array.isArray(warehouse.offModels) ? warehouse.offModels : [];
}
function modelEnabledFor(it) {
  const off = offModels();
  if (!off.length) return true;
  const ms = modelsOf(it);
  return !ms.length || ms.some((m) => off.indexOf(m) === -1);
}
function renderModelsPop() {
  const off = offModels();
  document.getElementById("modelsPop").innerHTML = '<div class="models-h">Модели в подсказках</div>' +
    MODEL_DISPLAY_ORDER.map((m) => `<label class="models-row"><span>${escapeHtml(m)}</span>` +
      `<input type="checkbox" class="sw" data-model="${escapeHtml(m)}"${off.indexOf(m) === -1 ? " checked" : ""}></label>`).join("");
  document.getElementById("modelsBtn").classList.toggle("on", off.length > 0);
}
function setModelOn(m, on) {
  const off = offModels().filter((x) => x !== m);
  if (!on) off.push(m);
  const sorted = MODEL_DISPLAY_ORDER.filter((x) => off.indexOf(x) !== -1);
  if (isShift()) {
    try { if (sorted.length) localStorage.setItem(SHIFT_OFF_MODELS_KEY, JSON.stringify(sorted)); else localStorage.removeItem(SHIFT_OFF_MODELS_KEY); } catch (e) {}
  } else {
    if (sorted.length) warehouse.offModels = sorted; else delete warehouse.offModels;
    saveWarehouse();
  }
  renderModelsPop();
}
function updateModelsBtn() {
  const wrap = document.getElementById("modelsWrap");
  wrap.hidden = !(MY_LOGIN === "hleb" || isShift());
  if (!wrap.hidden) renderModelsPop();
}
(function () {
  const btn = document.getElementById("modelsBtn"), pop = document.getElementById("modelsPop");
  const close = () => { pop.hidden = true; btn.setAttribute("aria-expanded", "false"); };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!pop.hidden) return close();
    renderModelsPop(); pop.hidden = false; btn.setAttribute("aria-expanded", "true");
  });
  pop.addEventListener("click", (e) => e.stopPropagation());
  pop.addEventListener("change", (e) => { const t = e.target; if (t.dataset.model) setModelOn(t.dataset.model, t.checked); });
  document.addEventListener("click", () => { if (!pop.hidden) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) close(); });
})();
function renderSuggestions(box, query, onPick, opts) {
  const off = offModels();
  const store = off.length ? Object.assign({}, warehouse, { parts: warehouse.parts.filter(modelEnabledFor) }) : warehouse;
  renderSuggestionsFrom(box, query, onPick, store,
    "Совпадений на складе нет — можно добавить как новую позицию без кода.", opts);
}

/* --- Добавление новой позиции в дневной список --- */
let addPicked = null; // { code, name } если выбрано из подсказки
const newItemInput = document.getElementById("newItemName");
const addSuggestBox = document.getElementById("addSuggestBox");
// На iOS при открытии клавиатуры видимая область экрана уменьшается уже
// ПОСЛЕ того, как страница отрисовалась — из-за этого поле может оказаться
// под прилипающей шапкой. Подстраховываемся: после открытия клавиатуры
// прокручиваем поле в центр видимой области.
/* Крестик очистки поля названия: виден только когда есть что стирать. */
const newItemClearBtn = document.getElementById("newItemClear");
function updateNewItemClear() {
  if (newItemClearBtn) newItemClearBtn.classList.toggle("show", !!newItemInput.value);
}
if (newItemClearBtn) {
  newItemClearBtn.addEventListener("click", () => {
    newItemInput.value = "";
    addPicked = null;
    addSuggestBox.classList.remove("open");
    addSuggestBox.innerHTML = "";
    updateNewItemClear();
    newItemInput.blur();   // только чистим: фокус на телефоне снова поднимал клавиатуру
  });
}
newItemInput.addEventListener("input", updateNewItemClear);
updateNewItemClear();

/* Тап по полю — курсор в конец набранного, как у полей количества. Только
   на фокус: повторным тапом внутри текста курсор можно поставить где нужно. */
newItemInput.addEventListener("focus", () => {
  const end = newItemInput.value.length;
  setTimeout(() => { try { newItemInput.setSelectionRange(end, end); } catch (e) {} }, 0);
  setTimeout(() => {
    newItemInput.scrollIntoView({ block: "center", behavior: "smooth" });
  }, 300);
});
newItemInput.addEventListener("input", () => {
  addPicked = null;
  renderSuggestions(addSuggestBox, newItemInput.value, (r) => {
    addPicked = r;
    newItemInput.value = r.name;
    updateNewItemClear();
    newItemQtyInput.focus();   // после выбора из списка сразу ввод количества
  }, { ocQty: true });
});

registerSuggestZone(addSuggestBox, [newItemInput]);

/* Поле количества: только цифры; пустое = 1 (серая подсказка, не мешает вводу);
   при входе в поле содержимое выделяется, чтобы набор заменял его, а не дописывался. */
const newItemQtyInput = document.getElementById("newItemQty");
newItemQtyInput.addEventListener("input", () => {
  const d = newItemQtyInput.value.replace(/\D+/g, "");
  if (d !== newItemQtyInput.value) newItemQtyInput.value = d;
});
newItemQtyInput.addEventListener("focus", () => {
  setTimeout(() => { try { newItemQtyInput.select(); } catch (e) {} }, 0);
});

document.getElementById("addItemBtn").addEventListener("click", () => {
  if (!canEditCurrent()) return;
  const name = newItemInput.value.trim();
  if (!name) return;
  const code = (addPicked && addPicked.name === name) ? addPicked.code : "";
  const section = "parts";
  const qtyInput = document.getElementById("newItemQty");
  let qty = parseInt(qtyInput.value, 10);
  if (isNaN(qty) || qty < 1) qty = 1;   // не указали — считаем как 1
  const clearForm = () => {
    newItemInput.value = "";
    qtyInput.value = "";
    addPicked = null;
    addSuggestBox.classList.remove("open");
    updateNewItemClear();
  };
  // Уникальность позиции определяет КОД, а не название: одинаково
  // названные детали под разные модели (например «Подшипник вилки»
  // с кодами 456JY50-01-0 и 454LB40-01-0) — это разные позиции, и обе
  // должны добавляться. Совпадением считаем только одинаковый код;
  // если кода нет ни у новой, ни у существующей — сравниваем по названию.
  const dupIndex = sections[section].findIndex((it) =>
    code ? (it.code === code) : (!it.code && it.name === name)
  );
  if (dupIndex !== -1) {
    // Позиция уже в списке — прибавляем количество к набранному.
    const existing = sections[section][dupIndex];
    const key = countKey(section, existing);
    pushHistory();
    counts[key] = (counts[key] || 0) + qty;
    persistCurrent();
    clearForm();
    renderSection(section);
    flashRow(rowByDataIndex("body-" + section, dupIndex));
    return;
  }
  pushHistory();
  const newItem = { name, code };
  sections[section].push(newItem);
  counts[countKey(section, newItem)] = qty;
  persistCurrent();
  clearForm();
  renderSection(section);
  // Новая позиция уходит в свою группу по модели, а не в конец списка —
  // ищем её по индексу, иначе подсветилась бы чужая строка.
  flashRow(rowByDataIndex("body-" + section, sections[section].length - 1));
});
newItemInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("addItemBtn").click();
});
document.getElementById("newItemQty").addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("addItemBtn").click();
});

/* ==================== История выдачи по позиции (только расход по дням) ==================== */
let historyTarget = null; // { key, name }

function collectHistoryEntries(key) {
  const map = {}; // date -> minus (кол-во выдано в этот день)
  Object.keys(dataByDate).forEach((date) => {
    const c = (dataByDate[date] && dataByDate[date].counts) || {};
    if (c[key]) map[date] = (map[date] || 0) + c[key];
  });
  return map;
}

function renderHistoryList() {
  if (!historyTarget) return;
  const from = document.getElementById("historyFrom").value;
  const to = document.getElementById("historyTo").value;
  const map = collectHistoryEntries(historyTarget.key);
  let dates = Object.keys(map).filter((d) => (!from || d >= from) && (!to || d <= to));
  dates.sort().reverse();
  const list = document.getElementById("historyList");
  if (dates.length === 0) {
    list.innerHTML = `<div class="history-empty">Нет данных о выдаче за выбранный период.</div>`;
    return;
  }
  list.innerHTML = dates.map((d) =>
    `<div class="history-row"><span class="h-date">${formatShort(d)}</span><span class="h-minus">−${map[d]} шт</span></div>`
  ).join("");
}

function openHistory(section, item) {
  const key = countKey(section, item);
  historyTarget = { key, name: item.name };
  document.getElementById("historyTitle").textContent = "История выдачи: " + item.name;
  document.getElementById("historyFrom").value = "";
  document.getElementById("historyTo").value = "";
  renderHistoryList();
  openModal("historyOverlay");
}
function closeHistory() {
  historyTarget = null;
  closeModal("historyOverlay");
}
document.getElementById("historyFrom").addEventListener("change", renderHistoryList);
document.getElementById("historyTo").addEventListener("change", renderHistoryList);
document.getElementById("historyClose").addEventListener("click", closeHistory);
document.getElementById("historyOverlay").addEventListener("click", (e) => {
  if (e.target.id === "historyOverlay") closeHistory();
});

/* ==================== Печать этикеток (эталон «большая») ====================
   90x45мм, 2x5=10 на лист. 4 условные строки высотой (10/10/10/15мм):
   1 — модель слева, «N шт» в правом углу; 2-3 — название (1 строка по
   центру обеих, длинное — переносом на 2); 4 — код, жирным, крупным
   шрифтом, растянутым под ширину/высоту строки. Единый дизайн — и для
   печати из меню строки «Склада».
   ВАЖНО: используем #printArea + window.print() — открытие через window.open() в установленном на «Домой»
   PWA виснет без адресной строки и кнопки закрытия. */
function fitCodeFontPt(text, maxWidthMm, startPt, minPt) {
  const canvas = fitCodeFontPt._canvas || (fitCodeFontPt._canvas = document.createElement("canvas"));
  const ctx = canvas.getContext("2d");
  const mmToPx = 96 / 25.4;
  const maxWidthPx = maxWidthMm * mmToPx;
  let pt = startPt;
  while (pt > minPt) {
    const px = pt * 96 / 72;
    ctx.font = `700 ${px}px monospace`;
    if (ctx.measureText(text).width <= maxWidthPx) break;
    pt -= 1;
  }
  return pt;
}
function buildLabelHtmlV2(name, code, qty, model) {
  const qtyNum = parseInt(qty, 10);
  const showQty = qty && !isNaN(qtyNum) && qtyNum > 0; // "0" или пусто — не печатаем
  const codeSize = code ? fitCodeFontPt(code, 84, 26, 14) : 26; // 90мм - 2×3мм полей
  return `<div class="print-label v2">
    <div class="pl2-row1">
      <span class="pl2-model">${model ? escapeHtml(model) : ""}</span>
      <span class="pl2-qty">${showQty ? qtyNum + " шт" : ""}</span>
    </div>
    <div class="pl2-name">${escapeHtml(name)}</div>
    ${code ? `<div class="pl2-code" style="font-size:${codeSize}pt;">${escapeHtml(code)}</div>` : ""}
  </div>`;
}
const LABELS_V2_PER_PAGE = 10; // 2x5, 90x45мм
function printLabelsV2(entries) {
  const allLabels = [];
  entries.forEach((e) => {
    const html = buildLabelHtmlV2(e.name, e.code, e.qty, e.model);
    const copies = Math.max(1, e.copies || 1);
    for (let i = 0; i < copies; i++) allLabels.push(html);
  });
  const pages = [];
  for (let i = 0; i < allLabels.length; i += LABELS_V2_PER_PAGE) {
    const slice = allLabels.slice(i, i + LABELS_V2_PER_PAGE).join("");
    pages.push(`<div class="print-labels-page"><div class="print-labels-grid" style="grid-template-columns: repeat(2, 85mm);">${slice}</div></div>`);
  }
  document.getElementById("printArea").innerHTML = pages.join("");
  window.print();
}
function printWarehouseLabels(item) {
  printLabelsV2([{ name: item.name, code: item.code || "", model: item.model || "", copies: LABELS_V2_PER_PAGE }]);
}

/* ==================== Телефон: окно количества (долгое нажатие на число в строке) ====================
   Долгое нажатие (~0,45 с) без сдвига пальца — открыть; сдвиг больше 10 px (прокрутка) — отмена.
   В окне: − число +, быстрые +5 / +10 / +25, «Готово» (0 — убрать позицию), «Убрать из заявки». */
let caqItem = null;   // { section, key }
const CA_HOLD_MS = 450;
(function () {
  const body = document.getElementById("body-parts");
  let t = 0, cell = null, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(t); t = 0; if (cell) cell.classList.remove("holding"); cell = null; };
  body.addEventListener("pointerdown", (e) => {
    const c = e.target.closest(".ca-qty.editable"); if (!c) return;
    stop(); cell = c; x0 = e.clientX; y0 = e.clientY; c.classList.add("holding");
    t = setTimeout(() => { const c2 = cell; stop(); if (!c2) return; try { if (navigator.vibrate) navigator.vibrate(15); } catch (er) {} openCaQty(c2.dataset.section, +c2.dataset.index); }, CA_HOLD_MS);
  });
  body.addEventListener("pointermove", (e) => { if (cell && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => body.addEventListener(ev, stop));
  body.addEventListener("contextmenu", (e) => { if (e.target.closest(".ca-qty")) e.preventDefault(); });   // без системного меню при удержании
  window.addEventListener("scroll", stop, { passive: true });
})();
function openCaQty(section, index) {
  const item = itemAt(section, index);
  if (!item || !canEditCurrent()) return;
  const key = countKey(section, item), stock = caStockOf(item);
  caqItem = { section, key };
  document.getElementById("caqName").textContent = item.name;
  document.getElementById("caqSub").textContent = (item.code || "—") + (stock !== undefined ? " · 1С " + stock : "");
  document.getElementById("caqVal").value = counts[key] || 0;
  document.getElementById("caqDel").hidden = false;
  openModal("caQtySheet");
}
// Скан QR (js/qr.js): деталь уже в заявке — её окно количества; нет — окно «новая в заявке» (добавится по «Готово»)
function openCaQtyForItem(it) {
  if (!canEditCurrent()) return;
  const i = sections.parts.findIndex((x) => it.code ? x.code === it.code : (!x.code && x.name === it.name));
  if (i >= 0) { openCaQty("parts", i); return; }
  const stock = caStockOf(it);
  caqItem = { section: "parts", key: countKey("parts", it), add: { name: it.name, code: it.code } };
  document.getElementById("caqName").textContent = it.name;
  document.getElementById("caqSub").textContent = (it.code || "—") + (stock !== undefined ? " · 1С " + stock : "") + " · новая в заявке";
  document.getElementById("caqVal").value = 1;
  document.getElementById("caqDel").hidden = true;
  openModal("caQtySheet");
}
function caqIndex() {
  if (!caqItem) return -1;
  return sections[caqItem.section].findIndex((it) => countKey(caqItem.section, it) === caqItem.key);
}
function caqVal() { return Math.max(0, parseInt(document.getElementById("caqVal").value, 10) || 0); }
function caqRemove(i) {
  const { section, key } = caqItem;
  pushHistory();
  sections[section].splice(i, 1);
  delete counts[key]; delete checked[key];
  selectedCA[section].delete(key);
  persistCurrent();
  renderSection(section);
}
function closeCaQty(saved) { caqItem = null; closeModal("caQtySheet"); if (typeof afterCaQtyClosed === "function") afterCaQtyClosed(!!saved); }
document.querySelectorAll("#caQtySheet [data-d]").forEach((b) => b.addEventListener("click", () => {
  document.getElementById("caqVal").value = Math.max(0, caqVal() + Number(b.dataset.d));
}));
document.getElementById("caqDone").addEventListener("click", () => {
  if (caqItem && caqItem.add) {   // новая позиция из скана
    const v = caqVal(), it = caqItem.add;
    if (v > 0) {
      pushHistory();
      sections.parts.push(it); counts[countKey("parts", it)] = v;
      persistCurrent(); renderSection("parts");
      flashRow(rowByDataIndex("body-parts", sections.parts.length - 1));
    }
    closeCaQty(v > 0); return;
  }
  const i = caqIndex(); if (i < 0) { closeCaQty(); return; }
  const v = caqVal();
  if (v <= 0) { if (confirm("Количество 0 — убрать позицию из заявки?")) caqRemove(i); else return; }
  else if (v !== counts[caqItem.key]) { pushHistory(); counts[caqItem.key] = v; persistCurrent(); renderSection(caqItem.section); }
  closeCaQty(true);
});
document.getElementById("caqDel").addEventListener("click", () => {
  const i = caqIndex(); if (i < 0) { closeCaQty(); return; }
  if (!confirm("Убрать «" + sections[caqItem.section][i].name + "» из заявки?")) return;
  caqRemove(i); closeCaQty();
});
document.getElementById("caqVal").addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("caqDone").click(); });
document.getElementById("caQtySheet").addEventListener("click", (e) => { if (e.target.id === "caQtySheet") closeCaQty(); });
