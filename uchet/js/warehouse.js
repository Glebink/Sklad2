/* Учёт потребления — Вкладка «Склад»: модели и категории, фильтр, таблица, меню строки, правка позиции, отмена/повтор.
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
/* ==================== ВКЛАДКА СКЛАД: логика ==================== */
/* ==================== Модели самоката у позиции ====================
   У позиции до трёх моделей: model, model2, model3 (setItemModels в search.js).
   Показываются одна под другой в правом верхнем углу ячейки названия. */
// Модели равноправны: всегда в одном порядке (4.0, 5.0, 9Bot, прочие), независимо от того, какая записана первой.
// MODEL_DISPLAY_ORDER, modelsOf, hasModel — в js/search.js (общие с приложением ремонтника)
// Модель позиции 1С: если она есть на складе — модель склада (одна на пару), иначе своя.
function ocModelsOf(it) {
  const w = it && it.code ? warehouseInfoFor(it.code, it.name) : null;
  return w ? modelsOf(w) : modelsOf(it);
}
function modelBadgesHtml(models, stripYgw) {
  if (!models || !models.length) return "";
  return `<span class="model-badges">${models.map((m) =>
    `<span>${escapeHtml(stripYgw ? String(m).replace(/^YGW\s*/i, "") : m)}</span>`).join("")}</span>`;
}

/* ==================== Категории склада ====================
   Фильтр: Все (вся таблица), Самокаты (Все / YGW 5.0 / YGW 4.0 / 9Bot / Без модели), Инструменты,
   Расходники, Одежда, Остальное. Категория позиции — поле cat (ставится в окне правки);
   если не задана, определяется правилами ниже по названию, коду и модели.
   Только просмотр: фильтр данные не меняет, выбор запоминается на устройстве. */
// WH_CATS, правила категорий, guessWhCat, whCatOf — в js/search.js (общие с приложением ремонтника)

const WH_FILTER_KEY = "sklad2_wh_filter_v2";
let whFilter = (function () {
  try {
    const f = JSON.parse(localStorage.getItem(WH_FILTER_KEY) || "null");
    if (f && (f.cat === "all" || WH_CATS[f.cat])) return { cat: f.cat, model: f.model || "all", group: f.group || "" };
  } catch (e) {}
  return { cat: "scooter", model: "all" };
})();
function saveWhFilter() {
  try { localStorage.setItem(WH_FILTER_KEY, JSON.stringify(whFilter)); } catch (e) {}
}
// ВАРИАНТ Б: узлы модели — WH_GROUPS и whGroupsFor в js/search.js (общие с приложением ремонтника)
whGroupListsSrc = () => warehouse && warehouse.groupLists;   // списки узлов, правленые hleb, — в данных склада
function whGroupOn() { return whFilter.cat === "scooter" && !!whGroupsFor(whFilter.model); }
// позиция в категории (и модели самоката) — для счётчиков списка категорий
function whInCat(item, cat, model) {
  if (cat === "all") return true;
  if (whCatOf(item) !== cat) return false;
  if (cat !== "scooter" || model === "all") return true;
  return model === "none" ? modelsOf(item).length === 0 : hasModel(item, model);
}
function whMatches(item) {
  if (whFilter.cat === "all") return true;
  if (whCatOf(item) !== whFilter.cat) return false;
  // выбран узел — только детали этого узла (расходников в узлах нет)
  if (whGroupOn() && whFilter.group && (whFilter.group === "none" ? !!groupOf(item, whFilter.model) : groupOf(item, whFilter.model) !== whFilter.group)) return false;
  if (whFilter.cat !== "scooter" || whFilter.model === "all") return true;
  if (whFilter.model === "none") return modelsOf(item).length === 0;
  return hasModel(item, whFilter.model);
}
// Показать все позиции категории этой позиции (для перехода к строке, скрытой фильтром).
function whFilterShowItem(item) {
  whFilter = { cat: whCatOf(item), model: "all" };
  saveWhFilter();
}
function whFilterTitle() {
  if (whFilter.cat === "all") return "Все";
  if (whFilter.cat !== "scooter" || whFilter.model === "all") return WH_CATS[whFilter.cat];
  return "Самокаты · " + (whFilter.model === "none" ? "без модели" : whFilter.model);
}
// Пары { item, i } — исходный индекс нужен, иначе кнопки в строках стали бы
// указывать не на те позиции.
function whFilteredPairs(section) {
  return warehouse[section].map((item, i) => ({ item, i })).filter(({ item }) => whMatches(item));
}
/* Список не пересобираем, если он не изменился. Для каждой строки помним её html с прошлой отрисовки (tbody._whRows) и сами элементы (_whEls):
   тот же набор строк — остаются в странице как есть (фото не перезагружаются, вёрстка не пересчитывается), заменяются только изменившиеся (до WH_PATCH_MAX);
   другой набор (фильтр, поиск, добавили или удалили деталь) или правок много (смена ширины окна) — строим заново целиком. */
const WH_PATCH_MAX = 40;
function renderWhRows(section) {
  const tbody = document.getElementById("wh-body-" + section);
  const picked = selectedWH[section], client = window.Auth && Auth.sb;
  const rows = whFilteredPairs(section).map(({ item, i }) => {
    const key = countKey(section, item);
    const ocInfo = oneCInfoFor(item.code, item);
    return whPhotoRowHtml(section, item, i, key, ocInfo, picked.has(key));
  });
  const prev = tbody._whRows, els = tbody._whEls;
  let done = false;
  if (prev && els && prev.length === rows.length && els.length === rows.length && tbody.children.length === rows.length && els.every((el, k) => el === tbody.children[k])) {
    const changed = [];
    for (let k = 0; k < rows.length; k++) if (rows[k] !== prev[k]) changed.push(k);
    if (changed.length <= WH_PATCH_MAX) {
      if (changed.length) {
        const tmp = document.createElement("tbody");
        tmp.innerHTML = changed.map((k) => rows[k]).join("");
        const fresh = Array.from(tmp.children);
        if (fresh.length === changed.length) {
          changed.forEach((k, n) => { tbody.replaceChild(fresh[n], els[k]); els[k] = fresh[n]; fillPartPhotos(fresh[n], client); });
          done = true;
        }
      } else done = true;
    }
  }
  if (!done) {
    tbody.innerHTML = rows.join("");
    fillPartPhotos(tbody, client);
    tbody._whEls = Array.from(tbody.children);
  }
  tbody._whRows = rows;
}
const WH_QR_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/></svg>`;
// Меню «⋮» детали: список с подписями (ПК); на телефоне вместо него — окно снизу (#whActSheet)
const WH_ACTS = [
  ["wh-edit", "✎", "Изменить"],
  ["wh-history", "🕘", "История выдачи"],
  ["wh-qr-menu", "▦", "QR детали"],
  ["wh-to-print", "🖨", "В набор на печать"],
  ["wh-del", "🗑", "Удалить со склада"]
];
function whRowMenuHtml(section, i) {
  return `<div class="menu-wrap wh-menu-wrap">
          <button class="iconbtn wh-menu-btn" data-section="${section}" data-index="${i}" title="Действия">⋮</button>
          <div class="menu-panel list wh-menu-panel">
            ${WH_ACTS.map(([c, ic, t]) => `<button class="${c}" data-section="${section}" data-index="${i}"><span class="mi" aria-hidden="true">${ic}</span>${t}</button>`).join("")}
          </div>
        </div>`;
}
// Позиция — карточка в две строки: сверху код | в коробке | ЦЗ | остаток 1С | ⋮; снизу наименование | столбик «модель(и) / вес / QR» | фото (нажатие — на весь экран).
// Фото два (photo, photo2) — делят свою ячейку пополам, ячейка не расширяется; без фото наименование занимает место под «коробкой» и ЦЗ, а столбик — под остатком и ⋮.
// Ячейка — td.name: нажатие по строке отмечает её, как у обычной.
// ≥ 900 px (ПК) — карточка по эскизу от 23.12; на телефоне пока прежняя (whPhotoRowHtmlNarrow). Смена ширины окна — перерисовка.
const WH_WIDE = window.matchMedia("(min-width: 900px)");
function whPhotoRowHtml(section, item, i, key, ocInfo, picked) {
  if (!WH_WIDE.matches) return whPhotoRowHtmlNarrow(section, item, i, key, ocInfo, picked);
  const models = modelsOf(item).map((m) => `<span>${escapeHtml(m.replace(/^YGW\s*/i, ""))}</span>`).join('<i class="sep">|</i>');
  const q = ocInfo ? ocInfo.qty : null;
  const photos = [item.photo, item.photo2].filter(Boolean);
  const hasTarget = item.targetQty !== undefined && item.targetQty !== null && item.targetQty !== "";
  const weight = item.weight ? whUnitText(String(item.weight).replace(".", ","), "гр") : "";
  const qrBtn = whCatOf(item) === "scooter" && item.code ? `<button class="wh-qr" data-section="${section}" data-index="${i}" title="QR детали" aria-label="QR детали">${WH_QR_ICON}</button>` : "";
  return `<tr class="wh-ph-row${photos.length ? " has-photo" : ""}${picked ? " row-picked" : ""}" data-key="${escapeHtml(key)}" data-index="${i}" data-section="${section}">
    <td class="name wh-ph" colspan="2"><div class="wh-ph-grid${photos.length ? "" : " no-ph"}">
      <div class="wh-ph-code">${cardCodeHtml(item.code)}</div>
      <div class="wh-ph-box" title="Стандартно в коробке">${item.box ? `<i>коробка</i><b>${escapeHtml(String(item.box))}</b>` : ""}</div>
      <div class="wh-ph-target" title="Целевое значение">${hasTarget ? `<i>ЦЗ</i><b>${escapeHtml(String(item.targetQty))}</b>` : ""}</div>
      <div class="wh-ph-qty${q === null ? "" : qtyLevelCls(q, item.box)}" title="Остаток 1С${item.box && q !== null && q > 0 && q < item.box ? " — меньше коробки" : ""}">${q === null ? "—" : q}</div>
      <div class="wh-ph-menu">${whRowMenuHtml(section, i)}</div>
      <div class="wh-ph-name"><div class="main-name">${escapeHtml(item.name)}</div>${ocInfo ? altNameHtml(item.code, ocInfo, true) : ""}</div>
      <div class="wh-ph-side"><div class="wh-ph-model">${models}</div><div class="wh-ph-weight">${escapeHtml(weight)}</div><div class="wh-ph-qrcell">${qrBtn}</div></div>
      ${photos.length ? `<div class="wh-ph-photo">${photos.map((ph) => `<span class="wh-ph-img" data-photo="${escapeHtml(ph)}" title="Фото на весь экран"><img data-part-photo="${escapeHtml(ph)}" alt="" loading="lazy"></span>`).join("")}</div>` : ""}
    </div></td>
  </tr>`;
}
// Прежняя карточка (телефон): сверху код + QR | остаток 1С | ⋮, снизу наименование (модель — в правом нижнем углу столбиком) | фото.
function whPhotoRowHtmlNarrow(section, item, i, key, ocInfo, picked) {
  const models = modelsOf(item).map((m) => `<span>${escapeHtml(m.replace(/^YGW\s*/i, ""))}</span>`).join("");
  const q = ocInfo ? ocInfo.qty : null;
  const photos = [item.photo, item.photo2].filter(Boolean);
  const hasTarget = item.targetQty !== undefined && item.targetQty !== null && item.targetQty !== "";
  return `<tr class="wh-ph-row${photos.length ? " has-photo" : ""}${picked ? " row-picked" : ""}" data-key="${escapeHtml(key)}" data-index="${i}" data-section="${section}">
    <td class="name wh-ph" colspan="2"><div class="wh-ph-grid${photos.length ? "" : " no-ph"}">
      <div class="wh-ph-code">${cardCodeHtml(item.code)}${whCatOf(item) === "scooter" && item.code ? `<button class="wh-qr" data-section="${section}" data-index="${i}" title="QR детали" aria-label="QR детали">${WH_QR_ICON}</button>` : ""}</div>
      <div class="wh-ph-target">${hasTarget ? `ЦЗ: <b>${escapeHtml(String(item.targetQty))}</b>` : ""}</div>
      <div class="wh-ph-box" title="Стандартно в коробке">${item.box ? `В коробке: <b>${escapeHtml(String(item.box))}</b>` : ""}</div>
      <div class="wh-ph-qty${q === null ? "" : qtyLevelCls(q, item.box)}" title="Остаток 1С${item.box && q !== null && q > 0 && q < item.box ? " — меньше коробки" : ""}">${q === null ? "—" : q}</div>
      <div class="wh-ph-menu">${whRowMenuHtml(section, i)}</div>
      <div class="wh-ph-name"><div class="main-name">${escapeHtml(item.name)}</div>${ocInfo ? altNameHtml(item.code, ocInfo, true) : ""}${models ? `<div class="wh-ph-model">${models}</div>` : ""}</div>
      ${photos.length ? `<div class="wh-ph-photo">${photos.map((ph) => `<span class="wh-ph-img" data-photo="${escapeHtml(ph)}" title="Фото на весь экран"><img data-part-photo="${escapeHtml(ph)}" alt="" loading="lazy"></span>`).join("")}</div>` : ""}
    </div></td>
  </tr>`;
}
WH_WIDE.addEventListener("change", () => { if (typeof renderWarehouseAll === "function") renderWarehouseAll(); });
// Пустое состояние и заголовок фильтра.
function whAfterRender() {
  const n = document.querySelectorAll("#wh-body-parts tr[data-index]").length;
  const empty = document.getElementById("wh-body-empty");
  if (empty) empty.hidden = n > 0;
  updateWhFilterUI();
}
function renderWarehouseAll() {
  // Индекс код→позиция должен быть свежим ДО построения строк (переход «Склад» ↔ «1С»).
  rebuildCrossIndexes();
  renderWhRows("parts");
  whAfterRender();
  if (typeof applyWhSearch === "function") applyWhSearch();
}
// окно правки: узел — у деталей самоката, если у его модели есть узлы (вариант Б)
// узел — отдельно для каждой модели позиции, у которой есть узлы
function whEditGroupFill(cur) {
  const box = document.getElementById("whEditGroups");
  const keep = cur || {};
  if (!cur) box.querySelectorAll("select[data-model]").forEach((s) => { keep[s.dataset.model] = s.value; });
  const models = getModelsSwitch(document.getElementById("whEditModel")).filter((m) => (whGroupsFor(m) || []).length);
  box.innerHTML = models.map((m) => `<div class="wh-edit-row"><div class="field-label">Узел ${escapeHtml(m.replace(/^YGW /, ""))}</div>` +
    `<select class="wh-edit-group" data-model="${escapeHtml(m)}"><option value="">— без узла —</option>` +
    whGroupsFor(m).map((g) => `<option${g === keep[m] ? " selected" : ""}>${escapeHtml(g)}</option>`).join("") + `</select></div>`).join("");
  document.getElementById("whEditGroupWrap").hidden = !models.length || getModelSwitch(document.getElementById("whEditCat")) !== "scooter";
}
["whEditModel"].forEach((id) => document.getElementById(id).addEventListener("click", () => setTimeout(() => { whEditModelLabel(); whEditGroupFill(); }, 0)));
// модель — раскрывающимся списком (можно отметить все); на кнопке — отмеченные
function whEditModelLabel() {
  const ms = getModelsSwitch(document.getElementById("whEditModel"));
  document.getElementById("whEditModelLabel").textContent = ms.length ? ms.map((m) => m.replace(/^YGW\s*/i, "")).join(" · ") : "—";
}
document.getElementById("whEditModelBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  document.getElementById("whEditCat").classList.remove("open");
  document.getElementById("whEditModel").classList.toggle("open");
});
// окно правки: категория — раскрывающимся списком; «Деталь / Расходник» — под моделью, только у «Самокатов»
function setWhEditCat(cat) {
  const el = document.getElementById("whEditCat");
  setModelSwitch(el, cat);
  el.querySelectorAll(".ms-opt").forEach((b) => b.classList.toggle("primary", b.dataset.model === cat));
  document.getElementById("whEditCatLabel").textContent = WH_CATS[cat] || "—";
}
document.getElementById("whEditCatBtn").addEventListener("click", (e) => { e.stopPropagation(); document.getElementById("whEditModel").classList.remove("open"); document.getElementById("whEditCat").classList.toggle("open"); });
document.getElementById("whEditCat").addEventListener("click", (e) => {
  const b = e.target.closest(".ms-opt");
  if (!b) return;
  e.stopPropagation();
  setWhEditCat(b.dataset.model);
  document.getElementById("whEditCat").classList.remove("open");
  whEditGroupFill();
});
document.getElementById("whEditOverlay").addEventListener("click", (e) => {
  if (!e.target.closest(".wh-edit-cat-wrap")) document.getElementById("whEditCat").classList.remove("open");
  if (!e.target.closest(".wh-edit-model-wrap")) document.getElementById("whEditModel").classList.remove("open");
});
// кнопка узлов: список узлов модели с числом деталей
function renderWhGroupPanel() {
  const groups = whGroupsFor(whFilter.model) || [];
  const base = warehouse.parts.filter((it) => whCatOf(it) === "scooter" && hasModel(it, whFilter.model));
  const n = (g) => base.filter((it) => g === "" ? true : g === "none" ? !groupOf(it, whFilter.model) : groupOf(it, whFilter.model) === g).length;
  const btn = (g, t) => `<button class="util${whFilter.group === g ? " primary" : ""}" data-group="${escapeHtml(g)}">${escapeHtml(t)}<span class="cat-n">${n(g)}</span></button>`;
  // «Без узла» — только если такие есть (новые позиции, ещё не разнесённые)
  document.getElementById("whGroupPanel").innerHTML = btn("", "Все узлы") + groups.map((g) => btn(g, g)).join("") + (n("none") || whFilter.group === "none" ? btn("none", "Без узла") : "");
}
document.getElementById("whGroupBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const p = document.getElementById("whGroupPanel");
  document.getElementById("whFilterPanel").classList.remove("open");   // открыт список категорий — закрыть
  document.getElementById("whGroupEditPanel").classList.remove("open");
  if (!p.classList.contains("open")) renderWhGroupPanel();
  p.classList.toggle("open");
});
document.getElementById("whGroupPanel").addEventListener("click", (e) => {
  const b = e.target.closest("[data-group]");
  if (!b) return;
  e.stopPropagation();
  whFilter.group = b.dataset.group;
  saveWhFilter();
  document.getElementById("whGroupPanel").classList.remove("open");
  renderWarehouseAll();
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".wh-group-menu")) document.getElementById("whGroupPanel").classList.remove("open");
  if (!e.target.closest(".wh-gedit-wrap")) document.getElementById("whGroupEditPanel").classList.remove("open");
});

/* --- Правка списка узлов модели (только hleb): переименовать, порядок ↑↓, добавить, удалить пустой --- */
function whGroupCount(model, g) { return warehouse.parts.filter((it) => groupOf(it, model) === g).length; }
function whGroupListEdit(model) {   // свой список модели в данных склада (первый раз — копия начального)
  warehouse.groupLists = Object.assign({}, warehouse.groupLists);
  warehouse.groupLists[model] = (whGroupsFor(model) || []).slice();
  return warehouse.groupLists[model];
}
function renderWhGroupEdit() {
  const model = whFilter.model, list = whGroupsFor(model) || [];
  document.getElementById("whGroupEditPanel").innerHTML =
    `<div class="wge-title">Узлы ${escapeHtml(model)}</div>` +
    list.map((g, i) => {
      const n = whGroupCount(model, g);
      return `<div class="wge-row" data-i="${i}">` +
        `<button type="button" class="iconbtn wge-move" data-i="${i}" data-d="-1"${i ? "" : " disabled"} title="Выше">↑</button>` +
        `<button type="button" class="iconbtn wge-move" data-i="${i}" data-d="1"${i < list.length - 1 ? "" : " disabled"} title="Ниже">↓</button>` +
        `<input type="text" class="wge-name" value="${escapeHtml(g)}" maxlength="40">` +
        `<span class="cat-n">${n}</span>` +
        `<button type="button" class="iconbtn wge-del" data-i="${i}"${n ? ` disabled title="В узле есть позиции — удалить нельзя"` : ` title="Удалить узел"`}>✕</button></div>`;
    }).join("") +
    `<div class="wge-row wge-add"><input type="text" id="wgeNew" placeholder="Новый узел" maxlength="40"><button type="button" class="util primary" id="wgeAdd">Добавить</button></div>`;
}
function whGroupNameOk(name, list, skip) {
  if (!name) return false;
  if (list.some((g, i) => i !== skip && g.toLowerCase() === name.toLowerCase())) { alert(`Узел «${name}» уже есть.`); return false; }
  return true;
}
function whGroupChanged() {
  saveWarehouse();
  renderWarehouseAll();
  renderWhGroupEdit();
}
function whGroupRename(i, name) {
  const model = whFilter.model, cur = whGroupsFor(model) || [], old = cur[i];
  name = name.replace(/\s+/g, " ").trim();
  if (old === undefined || name === old) return;
  if (!whGroupNameOk(name, cur, i)) { renderWhGroupEdit(); return; }
  pushWhHistory();
  whGroupListEdit(model)[i] = name;
  warehouse.parts = warehouse.parts.map((it) => groupOf(it, model) === old ? Object.assign({}, it, { groups: Object.assign({}, it.groups, { [model]: name }) }) : it);
  if (whFilter.group === old) { whFilter.group = name; saveWhFilter(); }
  whGroupChanged();
}
function whGroupAdd() {
  const inp = document.getElementById("wgeNew"), name = inp.value.replace(/\s+/g, " ").trim(), model = whFilter.model;
  if (!whGroupNameOk(name, whGroupsFor(model) || [], -1)) return;
  pushWhHistory();
  const list = whGroupListEdit(model), other = list.indexOf("Прочее");
  if (other >= 0) list.splice(other, 0, name); else list.push(name);   // «Прочее» остаётся последним
  whGroupChanged();
  document.getElementById("wgeNew").focus();
}
function whGroupMove(i, d) {   // порядок узлов в списке
  const model = whFilter.model, cur = whGroupsFor(model) || [], j = i + d;
  if (j < 0 || j >= cur.length) return;
  pushWhHistory();
  const list = whGroupListEdit(model);
  [list[i], list[j]] = [list[j], list[i]];
  whGroupChanged();
}
function whGroupDelete(i) {
  const model = whFilter.model, g = (whGroupsFor(model) || [])[i];
  if (g === undefined || whGroupCount(model, g)) return;   // в узле есть позиции — нельзя
  pushWhHistory();
  whGroupListEdit(model).splice(i, 1);
  if (whFilter.group === g) { whFilter.group = ""; saveWhFilter(); }
  whGroupChanged();
}
document.getElementById("whGroupEditBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const p = document.getElementById("whGroupEditPanel");
  document.getElementById("whGroupPanel").classList.remove("open");
  document.getElementById("whFilterPanel").classList.remove("open");
  if (!p.classList.contains("open")) renderWhGroupEdit();
  p.style.left = "";
  if (p.classList.toggle("open")) {   // не вылезать за правый край экрана
    const over = p.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
    if (over > 0) p.style.left = -Math.min(over, p.parentElement.getBoundingClientRect().left - 8) + "px";
  }
});
document.getElementById("whGroupEditPanel").addEventListener("change", (e) => {
  const row = e.target.closest(".wge-row[data-i]");
  if (row && e.target.classList.contains("wge-name")) whGroupRename(+row.dataset.i, e.target.value);
});
document.getElementById("whGroupEditPanel").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  if (e.target.id === "wgeNew") whGroupAdd(); else if (e.target.classList.contains("wge-name")) e.target.blur();
});
document.getElementById("whGroupEditPanel").addEventListener("click", (e) => {
  e.stopPropagation();   // окно перерисовывается — нажатая кнопка уже не в окне, иначе оно закроется
  if (e.target.id === "wgeAdd") whGroupAdd();
  const mv = e.target.closest(".wge-move");
  if (mv && !mv.disabled) whGroupMove(+mv.dataset.i, +mv.dataset.d);
  const d = e.target.closest(".wge-del");
  if (d && !d.disabled) whGroupDelete(+d.dataset.i);
});
function updateWhFilterUI() {
  const gw = document.getElementById("whGroupWrap");
  gw.hidden = !whGroupOn();
  document.getElementById("whGroupEditWrap").hidden = !canEditKeys();   // правка узлов — только hleb
  document.getElementById("whGroupBtn").textContent = !whFilter.group ? "Узлы" : whFilter.group === "none" ? "Без узла" : whFilter.group;
  const shown = document.querySelectorAll("#wh-body-parts tr[data-index]").length;
  const label = document.getElementById("whFilterLabel");
  if (label) label.textContent = String(shown);
  const title = document.getElementById("whTitle");
  if (title) title.textContent = whFilterTitle();
  document.querySelectorAll("#whFilterPanel [data-cat]").forEach((b) => {
    const on = b.dataset.cat === whFilter.cat && (!b.dataset.model || b.dataset.model === whFilter.model || b.dataset.cat !== "scooter");
    b.classList.toggle("primary", b.dataset.model ? on : b.dataset.cat === whFilter.cat);
  });
}
// телефон: кнопка «Узлы» шириной не меньше кнопки категорий над ней (CSS берёт --wh-title-w)
if (window.ResizeObserver) new ResizeObserver(() => {
  const w = document.getElementById("whTitle").offsetWidth;
  if (w) document.getElementById("whGroupBtn").style.setProperty("--wh-title-w", w + "px");
}).observe(document.getElementById("whTitle"));
document.getElementById("whTitle").addEventListener("click", (e) => {
  e.stopPropagation();
  document.getElementById("whGroupPanel").classList.remove("open");   // список узлов закрываем
  const panel = document.getElementById("whFilterPanel");
  const open = panel.classList.toggle("open");
  if (open) document.getElementById("whScooterSub").hidden = whFilter.cat !== "scooter";
  if (open) fillCatCounts(panel, (cat, model) => warehouse.parts.filter((it) => whInCat(it, cat, model)).length);
});
document.querySelectorAll("#whFilterPanel [data-cat]").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!btn.dataset.model) {   // «Самокаты ▸» — раскрыть выбор модели
      const sub = document.getElementById("whScooterSub");
      sub.hidden = !sub.hidden;
      return;
    }
    whFilter = { cat: btn.dataset.cat, model: btn.dataset.model, group: "" };
    document.getElementById("whGroupPanel").classList.remove("open");
    saveWhFilter();
    document.getElementById("whFilterPanel").classList.remove("open");
    renderWarehouseAll();      // только перерисовка, без синхронизации
  });
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".wh-filter-wrap")) {
    const p = document.getElementById("whFilterPanel");
    if (p) p.classList.remove("open");
  }
});

/* Меню строки лежит внутри таблицы, а у контейнера таблицы overflow-x:auto —
   браузер при этом обрезает и по вертикали, поэтому у нижних строк меню
   уходило под край и было не видно. Если снизу не хватает места —
   раскрываем меню вверх. */
/* Меню строки лежит внутри таблицы, а контейнер таблицы обрезает всё, что
   выходит за его край (из-за overflow-x:auto браузер обрезает и по
   вертикали). Раскрытия «вверх» не хватало: у предпоследних строк меню всё
   равно упиралось в край. Поэтому переводим панель в режим «поверх
   страницы» (position: fixed) и сами считаем координаты — обрезать её
   тогда физически нечем. */
function placeRowMenu(panel) {
  // Панель на время показа переезжает в <body>. Причина: таблицы лежат внутри
  // .table-scroll с -webkit-overflow-scrolling: touch, а у самой таблицы стоит
  // overflow: hidden. Safari на iPhone такой контейнер и обрезает вложенное
  // меню, и рисует его в СВОЁМ слое — поэтому у последней строки раздела
  // нижняя половина меню оказывалась под таблицей следующего раздела, и никакой
  // z-index не помогал. В <body> перекрывать и обрезать его нечем.
  const wrap = panel.parentElement;                 // .menu-wrap с кнопкой «⋮»
  const r = wrap.getBoundingClientRect();           // координаты — ДО переезда
  panel._homeWrap = wrap;
  document.body.appendChild(panel);
  panel.classList.add("floating", "portaled");
  panel.style.position = "fixed";
  panel.style.top = "0px";
  panel.style.left = "0px";
  panel.style.bottom = "auto";
  panel.style.right = "auto";
  const w = panel.offsetWidth || 150;
  const h = panel.offsetHeight || 150;
  const pad = 8;
  // по горизонтали — прижимаем правый край панели к правому краю кнопки
  let left = r.right - w;
  left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
  // по вертикали — под кнопкой, а если не помещается, то над ней
  let top = r.bottom + 6;
  if (top + h > window.innerHeight - pad) {
    const above = r.top - h - 6;
    top = (above >= pad) ? above : Math.max(pad, window.innerHeight - h - pad);
  }
  panel.style.left = left + "px";
  panel.style.top = top + "px";
}
/* Возвращаем панель в обычное состояние при закрытии, иначе она осталась бы
   висеть в углу экрана. */
function resetRowMenu(panel) {
  panel.classList.remove("floating", "drop-up", "portaled");
  panel.style.position = "";
  panel.style.top = panel.style.left = panel.style.bottom = panel.style.right = "";
  const home = panel._homeWrap;
  panel._homeWrap = null;
  if (!home) return;
  // Таблицу могли перерисовать, пока меню было открыто (пришли данные с
  // сервера, сменилась сортировка) — тогда возвращать панель некуда, и она
  // осталась бы висеть поверх страницы. Такую просто убираем.
  if (home.isConnected) home.appendChild(panel);
  else panel.remove();
}
/* Общая для «Склада» и «1С»: закрывает все открытые меню строк заданного
   класса, кроме `except` (обычно — только что открытое). */
function closeAllRowMenus(panelClass, except) {
  document.querySelectorAll("." + panelClass + ".open").forEach((p) => {
    if (p !== except) { p.classList.remove("open"); resetRowMenu(p); }
  });
}
function closeAllWhMenus(except) { closeAllRowMenus("wh-menu-panel", except); }
/* Общая для «Склада» и «1С»: открывает/закрывает меню строки по кнопке «⋮»,
   предварительно закрыв остальные такие же меню. */
function toggleRowMenu(btn, panelClass, closeAllFn) {
  const panel = btn.parentElement.querySelector("." + panelClass);
  const willOpen = !panel.classList.contains("open");
  closeAllFn();
  panel.classList.toggle("open", willOpen);
  if (willOpen) placeRowMenu(panel); else resetRowMenu(panel);
}
/* Действия строки «Склада» вынесены отдельно: их запускает и обработчик
   таблицы, и обработчик меню, вынесенного в <body> (см. placeRowMenu) —
   до таблицы клик оттуда уже не доходит. */
function runWhRowAction(section, index, btn) {
  if (btn.classList.contains("wh-del")) {
    openConfirmWarehouse(section, index);
  } else if (btn.classList.contains("wh-edit")) {
    openWhEdit(section, index);
  } else if (btn.classList.contains("wh-history")) {
    openHistory(section, warehouse[section][index]);
  } else if (btn.classList.contains("wh-qr") || btn.classList.contains("wh-qr-menu")) {
    openWhQr(section, index);   // js/qr.js
  } else if (btn.classList.contains("wh-to-print")) {
    const w = warehouse[section][index];
    ticketToast(labelAdd(w) ? "«" + w.name + "» — в наборе на печать (🖨 вверху)." : "«" + w.name + "» уже в наборе на печать.");   // js/labels.js
    saveLabelList();
  }
}
// Телефон: «⋮» — окно действий снизу вместо маленького списка
const whPhoneMenu = () => window.matchMedia && matchMedia("(max-width: 899px)").matches;
let whActAt = null;
function openWhActs(section, index) {
  const w = warehouse[section] && warehouse[section][index]; if (!w) return;
  whActAt = { section, index };
  document.getElementById("whActTitle").textContent = w.name;
  document.getElementById("whActSub").textContent = [w.code || "—", ...modelsOf(w).map((m) => m.replace(/^YGW\s*/i, ""))].join(" · ");
  openModal("whActSheet");
}
document.getElementById("whActSheet").addEventListener("click", (e) => {
  const b = e.target.closest("button[class]");
  if (e.target.id !== "whActSheet" && !b) return;
  closeModal("whActSheet");
  if (b && !b.classList.contains("t-act-cancel") && whActAt) runWhRowAction(whActAt.section, whActAt.index, b);
});
/* Клик по кнопке внутри вынесенного меню. Ловим на перехвате, чтобы сработать
   раньше общего «клик мимо меню — закрыть»: то закрытие возвращает панель в
   таблицу и сняло бы с неё классы до того, как мы прочитали, что нажали. */
document.addEventListener("click", (e) => {
  const panel = e.target.closest(".menu-panel.portaled");
  if (!panel) return;
  const btn = e.target.closest("button");
  if (!btn) return;
  const section = btn.dataset.section;
  const index = parseInt(btn.dataset.index, 10);
  if (panel.classList.contains("wh-menu-panel")) {
    closeAllWhMenus();
    runWhRowAction(section, index, btn);
  } else {
    closeAllOcMenus();
    runOcRowAction(section, index, btn);
  }
}, true);

function handleWarehouseClick(e) {
  const row = e.target.closest("tr[data-section]");
  const section = row ? row.dataset.section : e.currentTarget.id.replace("wh-body-", "");
  const btn = e.target.closest("button");
  if (btn) {
    const index = parseInt(btn.dataset.index, 10);
    if (btn.classList.contains("wh-menu-btn")) {
      e.stopPropagation();
      if (whPhoneMenu()) { closeAllWhMenus(); openWhActs(section, index); return; }
      toggleRowMenu(btn, "wh-menu-panel", closeAllWhMenus);
      return;
    }
    closeAllWhMenus();
    runWhRowAction(section, index, btn);
    return;
  }
  if (e.target.closest(".code-text")) return;   // нажатие на код — только копирование, карточку не отмечает
  const ph = e.target.closest(".wh-ph-img");
  if (ph) { openPartPhoto(ph.dataset.photo, window.Auth && Auth.sb); return; }
  const link = e.target.closest(".alt-link");
  if (link) {
    // Индекс берём из самой строки, а НЕ из её позиции среди отрисованных:
    // при включённом фильтре по модели на экране лишь часть склада, и позиция
    // указывала бы на чужую позицию массива.
    const tr = link.closest("tr");
    const index = parseInt(tr.dataset.index, 10);
    const item = warehouse[section][index];
    if (!item) return;
    jumpToOneC(item.code, section, index);
    return;
  }
  const nameTd = e.target.closest("td.name");
  if (nameTd) {
    if (String(window.getSelection())) return;      // идёт выделение текста — не переключаем
    const tr = nameTd.closest("tr");
    toggleRowPick(selectedWH, section, tr.dataset.key, tr);
  }
}
document.getElementById("wh-body-parts").addEventListener("click", handleWarehouseClick);
document.addEventListener("click", (e) => {
  // Меню лежит в <body>, поэтому клик внутри него не считается «мимо».
  if (!e.target.closest(".wh-menu-wrap") && !e.target.closest(".wh-menu-panel")) closeAllWhMenus();
  if (!e.target.closest(".oc-menu-wrap") && !e.target.closest(".oc-menu-panel")) closeAllOcMenus();
});

/* ==================== Переключатель модели (3 положения) ====================
   Общие функции для .model-switch: читаем/ставим значение и подсвечиваем
   активную кнопку. Используется и в модалке редактирования склада, и в
   панели добавления. */
function setModelSwitch(el, value) {
  const v = value || "";
  el.dataset.value = v;
  el.querySelectorAll(".ms-opt").forEach((btn) => {
    btn.classList.toggle("active", (btn.dataset.model || "") === v);
  });
}
function getModelSwitch(el) { return el.dataset.value || ""; }
// Переключатель с data-multi: можно отметить сколько угодно моделей (model, model2, model3 — по порядку 4.0, 5.0, 9Bot);
// повторное нажатие снимает отметку.
function setModelsSwitch(el, models) {
  const list = (models || []).filter(Boolean);
  el.dataset.value = list.join("|");
  el.querySelectorAll(".ms-opt").forEach((btn) => {
    btn.classList.toggle("active", list.indexOf(btn.dataset.model || "") !== -1);
  });
}
// Отмеченные модели в постоянном порядке (4.0, 5.0, 9Bot): ни одна не «основная».
function getModelsSwitch(el) { const v = (el.dataset.value || "").split("|"); return modelsOf({ model: v[0], model2: v[1], model3: v[2] }); }
function rawModelsSwitch(el) { return (el.dataset.value || "").split("|").filter(Boolean); }
document.querySelectorAll(".model-switch").forEach((el) => {
  el.addEventListener("click", (e) => {
    const btn = e.target.closest(".ms-opt");
    if (!btn) return;
    e.preventDefault();
    const m = btn.dataset.model || "";
    if (el.dataset.multi) {
      let list = rawModelsSwitch(el);
      if (list.indexOf(m) !== -1) list = list.filter((x) => x !== m);
      else list.push(m);   // моделей — сколько угодно
      setModelsSwitch(el, list);
    } else setModelSwitch(el, m);
  });
  if (el.dataset.multi) setModelsSwitch(el, []); else setModelSwitch(el, "");
});

/* --- Редактирование позиции склада (код/название/кол-во, ключевые слова) --- */
function canEditKeys() { return MY_LOGIN === "hleb"; }   // ключевые слова для поиска вписывает только hleb
// «шина,покрышка ,, резина  передняя» → «шина, покрышка, резина передняя»
function normKeys(s) {
  const seen = new Set();
  return String(s || "").split(",").map((k) => k.replace(/\s+/g, " ").trim())
    .filter((k) => k && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase())).join(", ");
}
let whEditingTarget = null;
const WH_DIM_IDS = ["whEditDimL", "whEditDimW", "whEditDimH"];
/* фото в окне правки — два места: 1 — деталь на самокате (photo), 2 — сама деталь (photo2). Путь в бакете part_photos;
   «Загрузить» — сжатие до 1200 px, файл в «wh/…»; «Убрать» — только ссылка (файл остаётся: фото каталога может быть у нескольких позиций) */
let whEditPhotos = ["", ""];
function whEditPhotoShow() {
  document.querySelectorAll("#whEditPhotoWrap .wh-edit-photo").forEach((row) => {
    const k = +row.dataset.slot, ph = whEditPhotos[k], prev = row.querySelector(".wh-edit-photo-prev"), img = prev.querySelector("img");
    prev.hidden = !ph;
    img.removeAttribute("src");
    if (ph) { img.dataset.partPhoto = ph; fillPartPhotos(prev, window.Auth && Auth.sb); } else delete img.dataset.partPhoto;
    row.querySelector(".wep-del").hidden = !ph;
    row.querySelector(".wep-add").textContent = ph ? "Заменить" : "+";
    row.classList.toggle("empty", !ph);
  });
}
document.getElementById("whEditPhotoWrap").addEventListener("click", (e) => {
  const row = e.target.closest(".wh-edit-photo");
  if (!row) return;
  const k = +row.dataset.slot;
  if (e.target.closest(".wep-add")) row.querySelector("input[type=file]").click();
  else if (e.target.closest(".wep-del")) { whEditPhotos[k] = ""; whEditPhotoShow(); }
  else if (e.target.closest(".wh-edit-photo-prev") && whEditPhotos[k]) openPartPhoto(whEditPhotos[k], window.Auth && Auth.sb);
});
document.getElementById("whEditPhotoWrap").addEventListener("change", async (e) => {
  const row = e.target.closest(".wh-edit-photo"), f = e.target.files && e.target.files[0];
  if (!row) return;
  const k = +row.dataset.slot, btn = row.querySelector(".wep-add");
  e.target.value = "";
  if (!f) return;
  btn.disabled = true; btn.textContent = "…";
  try {
    const blob = await shrinkImage(f, 1200);
    const path = "wh/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + ".jpg";
    const r = await Auth.sb.storage.from(PART_PHOTOS).upload(path, blob, { contentType: "image/jpeg", upsert: false });
    if (r.error) throw r.error;
    whEditPhotos[k] = path;
  } catch (err) { alert("Не удалось загрузить фото (нет связи?): " + ((err && err.message) || err)); }
  finally { btn.disabled = false; whEditPhotoShow(); }
});
function openWhEdit(section, index) {
  whEditingTarget = { section, index };
  const item = warehouse[section][index];
  document.getElementById("whEditCode").value = item.code;
  document.getElementById("whEditName").value = item.name;
  document.getElementById("whEditQty").value = item.qty || 0;
  setModelsSwitch(document.getElementById("whEditModel"), modelsOf(item));
  whEditModelLabel();
  document.getElementById("whEditModel").classList.remove("open");
  setWhEditCat(whCatOf(item));
  whEditGroupFill(Object.assign({}, item.groups));
  document.getElementById("whEditCat").classList.remove("open");
  document.getElementById("whEditKeys").value = item.keys || "";
  document.getElementById("whEditKeysWrap").hidden = !canEditKeys();
  document.getElementById("whEditBox").value = item.box || "";
  document.getElementById("whEditTarget").value = item.targetQty ?? "";
  document.getElementById("whEditWeight").value = item.weight ? whUnitText(String(item.weight).replace(".", ","), "гр") : "";
  const dm = Array.isArray(item.dims) ? item.dims : [];
  WH_DIM_IDS.forEach((id, k) => { document.getElementById(id).value = dm[k] || ""; });
  document.getElementById("whEditBoxGrp").hidden = !canEditKeys();
  document.getElementById("whEditPhotoWrap").hidden = !canEditKeys();
  whEditPhotos = [item.photo || "", item.photo2 || ""];
  whEditPhotoShow();
  const box = document.getElementById("whEditSuggestBox");
  if (box) { box.classList.remove("open"); box.innerHTML = ""; }
  openModal("whEditOverlay");
}
function closeWhEdit() {
  whEditingTarget = null;
  const box = document.getElementById("whEditSuggestBox");
  if (box) { box.classList.remove("open"); box.innerHTML = ""; }
  closeModal("whEditOverlay");
}
document.getElementById("whEditCancel").addEventListener("click", closeWhEdit);
// нажатие мимо окна его не закрывает — только «Отмена» / «Сохранить» (защита от случайных нажатий)
document.getElementById("whEditSave").addEventListener("click", () => {
  if (!whEditingTarget) return;
  const { section, index } = whEditingTarget;
  const code = document.getElementById("whEditCode").value.trim();
  const name = document.getElementById("whEditName").value.trim();
  let qty = parseInt(document.getElementById("whEditQty").value, 10);
  if (isNaN(qty) || qty < 0) qty = 0;
  const models = getModelsSwitch(document.getElementById("whEditModel"));
  const targetRaw = String(document.getElementById("whEditTarget").value).trim();
  const targetQty = targetRaw === "" ? null : Number(targetRaw);
  if (targetQty !== null && (!Number.isInteger(targetQty) || targetQty < 0)) { alert("Целевое значение должно быть целым числом не меньше нуля."); return; }
  const weightRaw = whUnitNumber(document.getElementById("whEditWeight").value);   // вес одной штуки, граммы
  const weight = weightRaw === "" ? null : Math.round(Number(weightRaw) * 100) / 100;
  if (weight !== null && !(weight > 0)) { alert("Вес штуки — число больше нуля, в граммах."); return; }
  if (!name) { closeWhEdit(); return; }

  // проверка дублей по коду (у кодов-заглушек 1С одинаковый код у разных позиций — можно)
  if (code && !isAmbiguousCode(code)) {
    const clash = warehouse[section].some((it, i) => i !== index && it.code === code);
    if (clash) {
      alert(`Позиция с кодом «${code}» уже есть на складе.`);
      return;
    }
  }

  // размер коробки: три поля Д / Ш / В (мм) — заполнены все три или ни одного
  let dims = null;
  const dimsRaw = canEditKeys() ? WH_DIM_IDS.map((id) => String(document.getElementById(id).value).trim()) : [];
  if (dimsRaw.some(Boolean)) {
    const n = dimsRaw.map((v) => Math.round(Number(v.replace(",", "."))));
    if (!n.every((v) => v > 0)) { alert("Размер коробки — заполните все три поля: длина, ширина, высота в мм."); return; }
    dims = n;
  }
  pushWhHistory();
  const oldItem = warehouse[section][index];
  const oldKey = countKey(section, oldItem);
  const newItem = setItemModels(Object.assign({}, oldItem, { code, name, qty }), models);
  if (targetQty === null) delete newItem.targetQty; else newItem.targetQty = targetQty;
  if (canEditKeys()) {
    const keys = normKeys(document.getElementById("whEditKeys").value);
    if (keys) newItem.keys = keys; else delete newItem.keys;
    const box = Math.round(Number(String(document.getElementById("whEditBox").value).replace(",", ".")));
    if (box > 0) newItem.box = box; else delete newItem.box;   // в коробке, шт.
    if (weight) newItem.weight = weight; else delete newItem.weight;   // вес одной штуки, граммы
    if (dims) newItem.dims = dims; else delete newItem.dims;   // размер коробки Д/Ш/В, мм
    const [ph1, ph2] = whEditPhotos.filter(Boolean);   // осталось одно — оно первое
    if (ph1) newItem.photo = ph1; else delete newItem.photo;
    if (ph2) newItem.photo2 = ph2; else delete newItem.photo2;
  }
  // Код-заглушка: при переименовании запоминаем название 1С, иначе пара потеряется
  if (!newItem.ocName && name !== oldItem.name && code === oldItem.code && isAmbiguousCode(code)) {
    rebuildCrossIndexes();
    const m = oneCMatchesFor(code, oldItem);
    if (m.length) newItem.ocName = onec[m[0].section][m[0].index].name;
  }
  const cat = getModelSwitch(document.getElementById("whEditCat"));
  if (WH_CATS[cat]) newItem.cat = cat;
  const groups = {};
  if (!document.getElementById("whEditGroupWrap").hidden)
    document.querySelectorAll("#whEditGroups select[data-model]").forEach((s) => { if (s.value) groups[s.dataset.model] = s.value; });
  if (Object.keys(groups).length) newItem.groups = groups; else delete newItem.groups;
  delete newItem.group;
  const wasPicked = selectedWH[section].has(oldKey);
  warehouse[section][index] = newItem;
  selectedWH[section].delete(oldKey);
  if (wasPicked) selectedWH[section].add(countKey(section, newItem));

  syncModelByCode(code, models, [name, newItem.ocName]);   // модели едины для склада и 1С
  saveWarehouse();
  saveOneCLocalOnly();
  renderOneCAll();
  renderWarehouseAll();
  closeWhEdit();
  if (typeof whCardReturnToAfterEdit !== "undefined" && whCardReturnToAfterEdit) {
    whCardReturnToAfterEdit = false;
    if (typeof whScanShow === "function") whScanShow(warehouse[section][index]);
  }
});

/* ==================== Отмена / повтор на «Складе» ==================== */
const WH_HISTORY_LIMIT = 50;

function whSnapshot() { return JSON.stringify(warehouse); }
function restoreWhSnapshot(json) {
  const before = warehouse;
  warehouse = JSON.parse(json);
  selectedWH.parts.clear();
  saveWarehouse();
  renderWarehouseAll();
  const hit = findChange(before, warehouse);
  if (hit) highlightAt("wh-body-", hit.section, hit.index);
}
const whHistory = makeUndoRedo({
  snapshotFn: whSnapshot,
  restoreFn: restoreWhSnapshot,
  undoBtnId: "whUndoBtn",
  redoBtnId: "whRedoBtn",
  limit: WH_HISTORY_LIMIT
});
function pushWhHistory() { whHistory.push(); }

/* ---------- поле с единицей: «12» → «12 гр» (вес штуки в окне правки) ----------
   Берём из поля только цифры и один разделитель, после числа сами дописываем « гр»; курсор остаётся внутри числа. */
function whUnitNumber(v) {   // «12,5 гр» → "12.5"; пусто, если цифр нет
  const t = String(v).replace(/[^\d.,]/g, "").replace(/,/g, ".");
  const i = t.indexOf(".");
  return i === -1 ? t : t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, "");
}
function whUnitText(num, unit) { return num === "" ? "" : num + " " + unit; }
document.querySelectorAll("#whEditOverlay input[data-unit]").forEach((el) => {
  el.addEventListener("input", () => {
    const unit = el.dataset.unit, before = el.value.slice(0, el.selectionStart || 0);
    const num = whUnitNumber(el.value).replace(".", ","), caret = Math.min(before.replace(/[^\d.,]/g, "").length, num.length);
    el.value = whUnitText(num, unit);
    try { el.setSelectionRange(caret, caret); } catch (e) {}
  });
  // нажали правее числа (на «гр») — курсор встаёт сразу после числа, чтобы стирались цифры, а не единица
  const toNumberEnd = () => setTimeout(() => {
    const n = whUnitNumber(el.value).replace(".", ",").length;
    if (document.activeElement === el && (el.selectionStart || 0) > n) { try { el.setSelectionRange(n, n); } catch (e) {} }
  }, 0);
  el.addEventListener("focus", toNumberEnd); el.addEventListener("click", toNumberEnd);
});
