/* Учёт потребления — «Карта» склада (только hleb, только ПК).
   Общее помещение (hall) — прямоугольник; в его левом верхнем углу — склад деталей (cage):
   две стороны — стены помещения (сверху и слева), две — сетка (справа и снизу), дверь — в сетке.
   Внутри склада — стеллажи с полками, перед сеткой — паллеты. Всё в миллиметрах, шаг сетки 50 мм.
   Хранится в sklad_kv под ключом sklad_map_v1 (не через общий обмен sync.js: свой простой обмен ниже).
   Вид: план сверху (SVG, правка мышью) + 3D (three.js, js/map3d.js, грузится при первом открытии). */

const MAP_KV = "sklad_map_v1";
const MAP_LS = "sklad2_map_v1";          // { data, at: updated_at сервера, dirty }
const MAP_GRID = 50;
const MAP_LETTERS = "АБВГДЕЖЗИКЛМНПРСТУФХЦЧШЭЮЯ";
const MAP_DOOR_SIDES = { s: "Снизу", e: "Справа" };

function canMap() { return MY_LOGIN === "hleb"; }

let mapData = null, mapAt = null, mapDirty = false;
const mapFold = { gaps: true };                       // какие сворачиваемые блоки панели раскрыты: {dims, rack, pallet, box}
let mapSel = null;                        // id выбранного стеллажа/паллеты или null
// Мультивыделение ящиков/коробок (Ctrl/⌘ + клик): mapSel — главный, mapMulti — остальные.
// Сбрасывается, как только mapSel сменился не через Ctrl-клик (mapMultiAnchor — mapSel на момент правки набора).
let mapMulti = new Set(), mapMultiAnchor = null, mapClip = null;
let mapUndo = [], mapRedo = [];
let mapSaveTimer = null, mapSaving = false, mapStatusText = "";
let map3d = null, map3dLoading = null;

function mapUid() { return Math.random().toString(36).slice(2, 10); }
function mapSnap(v) { return Math.round(v / MAP_GRID) * MAP_GRID; }
function mapNum(v, def) { const n = Math.round(Number(String(v).replace(",", "."))); return isFinite(n) ? n : def; }
function mapClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function mapEvenShelves(h, n) {
  n = mapClamp(n | 0, 1, 20);
  if (n === 1) return [120];
  const out = [];
  for (let i = 0; i < n; i++) out.push(Math.round((120 + i * (h - 120) / (n - 1)) / 10) * 10);
  return out;
}
// Верхняя стена помещения: окно во внутренний склад и справа от него дверь туда (800, открывается в помещение,
// петли справа — зеркально калитке склада деталей). Перед сеткой — место под паллеты 1,2×1,2 (и половинки 0,6×1,2).
function mapHallDefaults(H) {
  H.win = H.win || { off: 6200, w: 1800 };
  if (H.win.off === 6200 && H.win.w === 2800) H.win.w = 1800;   // правая часть была стеной — окно до 8 м
  H.door = H.door || { off: 9200, w: 800 };
  H.alarm = H.alarm || { off: 8600 };                            // кнопка пожарной тревоги на стене между окном и дверью
  return H;
}
function mapDefaultPallets() {
  return [{ id: mapUid(), name: "П1", x: 8000, y: 2400, rot: 0, w: 1200, d: 1200 }, { id: mapUid(), name: "П2", x: 8000, y: 5400, rot: 0, w: 1200, d: 1200 }];
}
function mapNewLayout(name) {
  return {
    id: mapUid(), name: name || "Основная",
    hall: mapHallDefaults({ w: 12000, d: 8500 }),
    cage: { w: 7000, d: 7000, h: 2500, door: { side: "e", off: 3100, w: 800 } },   // калитка посередине правой сетки
    racks: [], pallets: mapDefaultPallets()
  };
}
function mapNormalize(d) {
  if (!d || !Array.isArray(d.layouts) || !d.layouts.length) {
    const L = mapNewLayout(); L.boxes = [];
    return { v: 7, cur: L.id, layouts: [L], types: JSON.parse(JSON.stringify(MAP_DEF_TYPES)) };
  }
  d.layouts.forEach((L) => {
    L.hall = L.hall || { w: 12000, d: 10000 };
    L.cage = L.cage || { w: 7000, d: 7000, h: 2500 };
    const dd = L.cage.door;
    // прежние места калитки по умолчанию (снизу у левой стены; справа у переднего угла) — на деле она посередине правой сетки, шириной 800
    if (!dd || (dd.side === "s" && dd.off === 500 && dd.w === 900) || (dd.side === "e" && dd.off === L.cage.d - 1300 && dd.w === 800))
      L.cage.door = { side: "e", off: Math.max(0, Math.round((L.cage.d - 800) / 2)), w: 800 };
    L.racks = L.racks || []; L.pallets = L.pallets || [];
    // прежнее помещение по умолчанию (12 м, без окна) — шире на 10 паллет (12 м), окно и дверь во внутренний склад
    if (!L.hall.win) {
      if (L.hall.w === 12000) L.hall.w = 24000;
      if (!L.pallets.length) L.pallets = mapDefaultPallets();
    }
    mapHallDefaults(L.hall);
  });
  d.layouts.forEach((L) => { L.boxes = L.boxes || []; });
  // v2: помещение по умолчанию 24 × 10 м урезано до 12 × 8,5 м (лишнее справа и снизу не нужно)
  if (!(d.v >= 2)) {
    d.layouts.forEach((L) => {
      if (L.hall.w === 24000 && L.hall.d === 10000) {
        L.hall.w = 12000; L.hall.d = 8500;
        L.racks.forEach((r) => mapFit("rack", r, L)); L.pallets.forEach((p) => mapFit("pallet", p, L));
      }
    });
    d.v = 2;
  }
  // v3: половинка паллеты — 0,6 × 1,2 м (была 0,6 × 0,6)
  if (!(d.v >= 3)) {
    d.layouts.forEach((L) => L.pallets.forEach((p) => { if (p.w === 600 && p.d === 600) { p.d = 1200; mapFit("pallet", p, L); } }));
    d.v = 3;
  }
  // v4: настоящие размеры зелёного, красного и синего ящика — 310 × 500 × 250
  if (!(d.v >= 4)) {
    d.types.forEach((t) => { if (["green", "red", "blue"].includes(t.id)) Object.assign(t, { w: 310, d: 500, h: 250 }); });
    d.v = 4;
  }
  if (!Array.isArray(d.types) || !d.types.length) d.types = JSON.parse(JSON.stringify(MAP_DEF_TYPES));
  // v5: ящик глубже полки свисает вперёд (до 20% своей глубины), а не торчит сзади
  if (!(d.v >= 5)) {
    d.layouts.forEach((L) => L.boxes.forEach((b) => {
      if (b.on) return;
      const r = L.racks.find((x) => x.id === b.rack); if (!r) return;
      const t = b.t === "carton" ? b.size || {} : d.types.find((x) => x.id === b.t) || {};
      const dd = (b.rot || 0) % 2 ? t.w : t.d; if (!(dd > 0)) return;
      const back = b.y + dd - r.d;
      if (back > 0 && b.y - back >= -dd * MAP_OVERHANG) b.y -= back;
    }));
    d.v = 5;
  }
  // v6: стеллаж, развёрнутый лицом в стену, сетку или в спину соседнему, — разворачиваем лицом в проход
  // (ящики остаются на своих местах, наклейки смотрят в проход)
  if (!(d.v >= 6)) {
    d.layouts.forEach((L) => L.racks.forEach((r) => { if (mapRackFaceBlocked(L, r, true) && !mapRackFaceBlocked(L, r, false)) mapRackFlip(L, r, d.types); }));
    d.v = 6;
  }
  // v7: стеллаж лицом наружу склада (в стену или сетку) разворачиваем лицом внутрь, даже если сзади — другой стеллаж
  if (!(d.v >= 7)) {
    // ящики, повёрнутые на 180° ради наклейки внутрь, после разворота — снова 0° (наклейки внутрь у всех)
    d.layouts.forEach((L) => L.racks.forEach((r) => {
      if (!mapRackFaceBlocked(L, r, true, true)) return;
      mapRackFlip(L, r, d.types);
      L.boxes.forEach((b) => { if (mapBoxRoot(L, b).rack === r.id && b.rot) b.rot = b.rot % 2 ? (b.rot + 2) % 4 : 0; });
    }));
    d.v = 7;
  }
  if (!d.layouts.some((L) => L.id === d.cur)) d.cur = d.layouts[0].id;
  d.layouts.forEach((L) => mapKeepOnShelves(L, d.types));   // вылезшие раньше — обратно на полку
  return d;
}
// Ящики не выходят за полку: сзади (сетка/стена), с боков (стойки) и вперёд дальше допустимого свеса.
// После любой правки: смена глубины стеллажа, поворот, «на бок», поля — что бы ни сдвинуло, возвращает на полку.
function mapKeepOnShelves(L, types) {
  L.boxes.forEach((b) => {
    if (b.on) return;
    const r = L.racks.find((x) => x.id === b.rack); if (!r) return;
    const D = mapBoxDims(b, types), minY = Math.max(mapMinY(r, D), -Math.floor(D.d * MAP_OVERHANG));
    b.x = mapClamp(b.x, 0, Math.max(0, mapInnerW(r) - D.w));
    b.y = mapClamp(b.y, minY, mapMaxY(r, D));
  });
}
// Перед стеллажа (на плане): rot 0 — вниз, 90 — влево, 180 — вверх, 270 — вправо.
// Полоса 150 мм перед (front) или за (!front) стеллажом больше чем наполовину упирается в стену/сетку склада деталей
// или в другие стеллажи?
function mapRackFaceBlocked(L, r, front, wallOnly) {
  const f = mapFoot(r), k = 150, dir = (((r.rot || 0) + (front ? 0 : 180)) % 360 + 360) % 360;
  const st = { 0: { x: r.x, y: r.y + f.d, w: f.w, d: k }, 90: { x: r.x - k, y: r.y, w: k, d: f.d },
    180: { x: r.x, y: r.y - k, w: f.w, d: k }, 270: { x: r.x + f.w, y: r.y, w: k, d: f.d } }[dir];
  if (!st) return false;
  const along = st.w > st.d, n = 20; let hit = 0;
  for (let i = 0; i < n; i++) {
    const px = along ? st.x + st.w * (i + 0.5) / n : st.x + st.w / 2, py = along ? st.y + st.d / 2 : st.y + st.d * (i + 0.5) / n;
    if (px < 0 || py < 0 || px > L.cage.w || py > L.cage.d || !wallOnly &&
      L.racks.some((o) => { if (o === r) return false; const f = mapFoot(o); return px > o.x && px < o.x + f.w && py > o.y && py < o.y + f.d; })) hit++;
  }
  return hit > n / 2;
}
// Развернуть стеллаж лицом в другую сторону: на месте; ящики остаются на тех же местах по длине стеллажа (отражаем),
// у нового лица — как стояли у старого; наклейки смотрят в новую сторону
function mapRackFlip(L, r, types) {
  r.rot = ((r.rot || 0) + 180) % 360;
  const W = mapInnerW(r);
  L.boxes.forEach((b) => {
    if (b.on || b.rack !== r.id) return;
    const D = mapBoxDims(b, types), minY = mapMinY(r, D);
    b.x = mapClamp(W - b.x - D.w, 0, Math.max(0, W - D.w));
    b.y = mapClamp(b.y, minY, mapMaxY(r, D));
  });
}

/* ---------- выбранная расстановка (текущая или черновик) ---------- */
let mapViewId = null;                     // какую расстановку смотрим/правим
function mapLayout() {
  if (!mapData) return null;
  return mapData.layouts.find((L) => L.id === mapViewId) || mapData.layouts.find((L) => L.id === mapData.cur) || mapData.layouts[0];
}
function mapItems(L) { return L.racks.map((r) => ({ kind: "rack", o: r })).concat(L.pallets.map((p) => ({ kind: "pallet", o: p }))); }
function mapFind(id) {
  const L = mapLayout(); if (!L || !id) return null;
  return mapItems(L).find((x) => x.o.id === id) || null;
}
// Размер на плане с учётом поворота
// Замок: L.lock.rack / L.lock.pallet — все стеллажи (паллеты) закреплены: не двигаются, не поворачиваются,
// не удаляются, размеры не правятся. Полки и ящики — можно.
function mapLocked(kind, L) {
  L = L || mapLayout(); if (!L) return false;
  if (kind === "hall") return !(L.lock && L.lock.hall === false);   // сетка и помещение — закреплены по умолчанию
  return !!(L.lock && L.lock[kind === "rack" ? "rack" : "pallet"]);
}
function mapFoot(o) { const sw = (o.rot || 0) % 180 !== 0; return { w: sw ? o.d : o.w, d: sw ? o.w : o.d }; }
function mapRectOf(o) { const f = mapFoot(o); return { x: o.x, y: o.y, w: f.w, d: f.d }; }
function mapOverlap(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.d && b.y < a.y + a.d; }
// Где может стоять: стеллаж — внутри склада деталей, паллета — в помещении
function mapBounds(kind, L) { return kind === "rack" ? { w: L.cage.w, d: L.cage.d } : { w: L.hall.w, d: L.hall.d }; }
function mapFit(kind, o, L) {
  const f = mapFoot(o), b = mapBounds(kind, L);
  o.x = mapClamp(o.x, 0, Math.max(0, b.w - f.w));
  o.y = mapClamp(o.y, 0, Math.max(0, b.d - f.d));
}
// Сдвиг с упором: стеллаж/паллета не заезжает на соседей (и паллета — на склад деталей), а встаёт вплотную.
// Сначала по X, потом по Y — вдоль соседа можно скользить. С кем уже пересекался до сдвига — не мешает (можно выехать).
function mapMoveTo(kind, o, L, tx, ty) {
  const f = mapFoot(o), b = mapBounds(kind, L);
  tx = mapClamp(tx, 0, Math.max(0, b.w - f.w)); ty = mapClamp(ty, 0, Math.max(0, b.d - f.d));
  const me = mapRectOf(o);
  const obs = mapItems(L).filter((it) => it.o !== o).map((it) => mapRectOf(it.o));
  if (kind === "pallet") obs.push({ x: 0, y: 0, w: L.cage.w, d: L.cage.d });
  const free = obs.filter((r) => !mapOverlap(me, r));
  let x = o.x, y = o.y;
  free.forEach((r) => {
    if (!(r.y < y + f.d && y < r.y + r.d)) return;            // не на пути по X
    if (tx > x && r.x >= x + f.w) tx = Math.min(tx, r.x - f.w);
    if (tx < x && r.x + r.w <= x) tx = Math.max(tx, r.x + r.w);
  });
  x = tx;
  free.forEach((r) => {
    if (!(r.x < x + f.w && x < r.x + r.w)) return;            // не на пути по Y
    if (ty > y && r.y >= y + f.d) ty = Math.min(ty, r.y - f.d);
    if (ty < y && r.y + r.d <= y) ty = Math.max(ty, r.y + r.d);
  });
  o.x = x; o.y = ty;
}
// Что с чем пересекается (подсветка пунктиром)
function mapClashes(L) {
  const bad = new Set(), it = mapItems(L);
  for (let i = 0; i < it.length; i++) {
    const a = mapRectOf(it[i].o);
    if (it[i].kind === "pallet" && mapOverlap(a, { x: 0, y: 0, w: L.cage.w, d: L.cage.d })) bad.add(it[i].o.id);
    for (let j = i + 1; j < it.length; j++) if (mapOverlap(a, mapRectOf(it[j].o))) { bad.add(it[i].o.id); bad.add(it[j].o.id); }
  }
  return bad;
}

/* ---------- хранение: на устройстве + на сервере ---------- */
function mapLoadLocal() {
  try {
    const s = JSON.parse(localStorage.getItem(MAP_LS) || "null");
    if (s && s.data) { mapData = mapNormalize(s.data); mapAt = s.at || null; mapDirty = !!s.dirty; return; }
  } catch (e) {}
  mapData = mapNormalize(null); mapAt = null; mapDirty = false;
}
function mapSaveLocal() {
  try { localStorage.setItem(MAP_LS, JSON.stringify({ data: mapData, at: mapAt, dirty: mapDirty })); } catch (e) {}
}
function mapSetStatus(t) { mapStatusText = t; const el = document.getElementById("mapStatus"); if (el) el.textContent = t; }
function mapOnline() { return !!(window.Auth && Auth.sb && typeof syncUserOk !== "undefined" && syncUserOk); }

function mapTouched() {
  mapDirty = true; mapSaveLocal();
  mapSetStatus("Не сохранено…");
  clearTimeout(mapSaveTimer);
  mapSaveTimer = setTimeout(() => mapPush().catch(() => {}), 1200);
}
async function mapPull() {
  if (!mapOnline() || !canMap()) return;
  const r = await Auth.sb.from("sklad_kv").select("value, updated_at").eq("key", MAP_KV).maybeSingle();
  if (r.error) { mapSetStatus("Нет связи — правки на устройстве"); return; }
  const row = r.data;
  if (!row) { if (mapDirty || mapData.layouts.some((L) => L.racks.length || L.pallets.length)) { mapDirty = true; await mapPush(); } return; }
  if (row.updated_at === mapAt) { if (mapDirty) await mapPush(); else mapSetStatus("Сохранено"); return; }
  if (mapDirty && !confirm("Карту склада изменили на другом устройстве. Оставить вашу версию?\n\nОК — оставить вашу, Отмена — взять с сервера.")) mapDirty = false;
  if (!mapDirty) {
    mapData = mapNormalize(row.value); mapAt = row.updated_at; mapSaveLocal();
    mapUndo = []; mapRedo = [];
    if (!mapSelValid()) mapSel = null;
    mapSetStatus("Сохранено");
    if (currentTab === "map") mapRender();
    return;
  }
  mapAt = row.updated_at; await mapPush();
}
async function mapPush() {
  clearTimeout(mapSaveTimer);
  if (!mapDirty) return;
  if (!mapOnline()) { mapSetStatus("Нет связи — правки на устройстве"); return; }
  if (mapSaving) { mapSaveTimer = setTimeout(() => mapPush().catch(() => {}), 800); return; }
  mapSaving = true; mapSetStatus("Сохраняю…");
  const snap = JSON.stringify(mapData);
  try {
    const value = JSON.parse(snap);
    const r = mapAt
      ? await Auth.sb.from("sklad_kv").update({ value }).eq("key", MAP_KV).eq("updated_at", mapAt).select("updated_at")
      : await Auth.sb.from("sklad_kv").insert({ key: MAP_KV, value }).select("updated_at");
    if (r.error) {
      if (r.error.code === "23505") { mapSaving = false; return mapPull(); }
      mapSetStatus("Нет связи — правки на устройстве"); return;
    }
    if (!r.data || !r.data.length) { mapSaving = false; return mapPull(); }   // на сервере новее
    mapAt = r.data[0].updated_at;
    if (JSON.stringify(mapData) === snap) mapDirty = false;
    mapSaveLocal();
    mapSetStatus(mapDirty ? "Не сохранено…" : "Сохранено");
    if (mapDirty) mapSaveTimer = setTimeout(() => mapPush().catch(() => {}), 800);
  } finally { mapSaving = false; }
}
window.addEventListener("pagehide", () => { if (mapDirty) mapPush().catch(() => {}); });

/* ---------- правка с отменой ---------- */
function mapEdit(fn) {
  const before = JSON.stringify(mapData);
  fn();
  mapData.layouts.forEach((L) => mapKeepOnShelves(L));
  if (JSON.stringify(mapData) === before) { mapRender(); return; }
  mapUndo.push(before); if (mapUndo.length > 100) mapUndo.shift();
  mapRedo = [];
  mapTouched(); mapRender();
}
function mapUndoRedo(back) {
  const from = back ? mapUndo : mapRedo, to = back ? mapRedo : mapUndo;
  if (!from.length) return;
  to.push(JSON.stringify(mapData));
  mapData = mapNormalize(JSON.parse(from.pop()));
  if (!mapSelValid()) mapSel = null;
  mapTouched(); mapRender();
}

/* ---------- добавление ---------- */
function mapNextRackName(L) {
  const used = new Set(L.racks.map((r) => r.name));
  for (const ch of MAP_LETTERS) if (!used.has(ch)) return ch;
  return "С" + (L.racks.length + 1);
}
function mapNextPalletName(L) {
  const used = new Set(L.pallets.map((p) => p.name));
  for (let i = 1; ; i++) if (!used.has("П" + i)) return "П" + i;
}
// Первое свободное место (шагом 100 мм)
function mapFreeSpot(kind, o, L) {
  const f = mapFoot(o), b = mapBounds(kind, L), others = mapItems(L).filter((x) => x.o !== o).map((x) => mapRectOf(x.o));
  if (kind === "pallet") others.push({ x: 0, y: 0, w: L.cage.w + 200, d: L.cage.d + 200 });
  // паллеты — сначала перед сеткой, оставив проход ~1 м у калитки
  const starts = kind === "pallet" ? [L.cage.w + 1000, 0] : [0];
  for (const x0 of starts) for (let x = x0; x + f.w <= b.w; x += 100) for (let y = 0; y + f.d <= b.d; y += 100) {
    const r = { x, y, w: f.w, d: f.d };
    if (!others.some((q) => mapOverlap(r, q))) { o.x = x; o.y = y; return; }
  }
  o.x = 0; o.y = 0; mapFit(kind, o, L);
}
function mapAddRack() {
  mapEdit(() => {
    const L = mapLayout();
    const r = { id: mapUid(), name: mapNextRackName(L), x: 0, y: 0, rot: 0, w: 1000, d: 500, h: 2000 };
    r.shelves = mapEvenShelves(r.h, 5);
    mapFreeSpot("rack", r, L); L.racks.push(r); mapSel = r.id;
  });
}
function mapAddPallet(w, d) {
  w = w || 1200; d = d || 1200;
  mapEdit(() => {
    const L = mapLayout();
    const p = { id: mapUid(), name: mapNextPalletName(L), x: 0, y: 0, rot: 0, w, d };
    mapFreeSpot("pallet", p, L); L.pallets.push(p); mapSel = p.id;
  });
}
function mapDuplicate() {
  if (mapSelBox()) { mapBoxCopy(); return; }
  const hit = mapFind(mapSel); if (!hit || mapLocked(hit.kind)) return;
  mapEdit(() => {
    const L = mapLayout(), o = JSON.parse(JSON.stringify(hit.o));
    o.id = mapUid(); o.name = hit.kind === "rack" ? mapNextRackName(L) : mapNextPalletName(L);
    o.x += 100; o.y += 100;
    mapFreeSpot(hit.kind, o, L);
    (hit.kind === "rack" ? L.racks : L.pallets).push(o); mapSel = o.id;
  });
}
function mapDelete() {
  if (mapBoxDeleteMany()) return;
  if (mapSelBox()) { mapBoxDelete(); return; }
  const hit = mapFind(mapSel); if (!hit || mapLocked(hit.kind)) return;
  const nb = hit.kind === "rack" ? mapLayout().boxes.filter((b) => mapBoxRoot(mapLayout(), b).rack === hit.o.id).length : 0;
  if (!confirm("Удалить " + (hit.kind === "rack" ? "стеллаж «" : "паллету «") + hit.o.name + "»?" + (nb ? " Ящиков на нём: " + nb + " — удалятся тоже." : ""))) return;
  mapEdit(() => {
    const L = mapLayout();
    if (hit.kind === "rack") {
      L.boxes = L.boxes.filter((b) => mapBoxRoot(L, b).rack !== hit.o.id);
      L.racks = L.racks.filter((r) => r.id !== hit.o.id);
    }
    else L.pallets = L.pallets.filter((p) => p.id !== hit.o.id);
    mapSel = null;
  });
}
// Поворот на 90° вокруг центра
function mapRotate() {
  if (mapSelBox()) { mapBoxRotate(); return; }
  const hit = mapFind(mapSel); if (!hit || mapLocked(hit.kind)) return;
  mapEdit(() => {
    const o = hit.o, f0 = mapFoot(o), cx = o.x + f0.w / 2, cy = o.y + f0.d / 2;
    o.rot = ((o.rot || 0) + 90) % 360;
    const f = mapFoot(o);
    o.x = mapSnap(cx - f.w / 2); o.y = mapSnap(cy - f.d / 2);
    mapFit(hit.kind, o, mapLayout());
  });
}
function mapMoveBy(dx, dy) {
  if (mapSelBox()) { mapBoxMove(Math.sign(dx) * (Math.abs(dx) >= 500 ? 100 : 10), dy > 0 ? -1 : dy < 0 ? 1 : 0); return; }
  const hit = mapFind(mapSel); if (!hit || mapLocked(hit.kind)) return;
  mapEdit(() => { const L = mapLayout(); mapMoveTo(hit.kind, hit.o, L, hit.o.x + dx, hit.o.y + dy); });
}

/* ---------- расстановки: текущая и черновики ---------- */
function mapNewDraft() {
  const src = mapLayout();
  const name = prompt("Название черновика", "Черновик " + mapData.layouts.length);
  if (name === null) return;
  mapEdit(() => {
    const L = JSON.parse(JSON.stringify(src));
    L.id = mapUid(); L.name = name.trim() || ("Черновик " + mapData.layouts.length);
    mapData.layouts.push(L); mapViewId = L.id; mapSel = null;
  });
}
function mapRenameLayout() {
  const L = mapLayout();
  const name = prompt("Название расстановки", L.name);
  if (name === null || !name.trim()) return;
  mapEdit(() => { L.name = name.trim(); });
}
function mapMakeCurrent() {
  const L = mapLayout();
  if (L.id === mapData.cur) return;
  if (!confirm("Сделать «" + L.name + "» текущей расстановкой склада?")) return;
  mapEdit(() => { mapData.cur = L.id; });
}
function mapDeleteLayout() {
  const L = mapLayout();
  if (L.id === mapData.cur) { alert("Текущую расстановку удалить нельзя. Сначала сделайте текущей другую."); return; }
  if (!confirm("Удалить черновик «" + L.name + "»?")) return;
  mapEdit(() => { mapData.layouts = mapData.layouts.filter((x) => x.id !== L.id); mapViewId = mapData.cur; mapSel = null; });
}

/* ---------- отрисовка ---------- */
function mapOpen() {
  if (!mapData) mapLoadLocal();
  if (!mapViewId) mapViewId = mapData.cur;
  mapRender();
  mapPull().catch(() => mapSetStatus("Нет связи — правки на устройстве"));
  mapEnsure3d();
}
// На ПК карта — ровно до низа окна, чтобы страница не прокручивалась ради пары сантиметров
// Расстояния от выбранного стеллажа/паллеты до соседей по 4 сторонам (мм): соседний предмет, сетка или стена.
// Паллеты: соседние паллеты, клетка склада деталей, стены помещения. Стеллажи: соседние стеллажи, стены и сетка клетки.
function mapGaps(L, hit) {
  const me = mapRectOf(hit.o), out = [];
  const obs = (hit.kind === "rack" ? L.racks : L.pallets).filter((o) => o !== hit.o).map((o) => ({ r: mapRectOf(o), name: o.name }));
  if (hit.kind === "pallet") obs.push({ r: { x: 0, y: 0, w: L.cage.w, d: L.cage.d }, name: "сетка" });
  const B = mapBounds(hit.kind, L), rack = hit.kind === "rack";
  const wall = { l: "стена", u: "стена", r: rack ? "сетка" : "стена", d: rack ? "сетка" : "стена" };
  const mid = (a1, a2, b1, b2) => (Math.max(a1, b1) + Math.min(a2, b2)) / 2;
  [["l", -1, 0], ["r", 1, 0], ["u", 0, -1], ["d", 0, 1]].forEach(([dir, sx, sy]) => {
    let best = null;
    obs.forEach(({ r, name }) => {
      if (sx) {
        if (!(r.y < me.y + me.d && me.y < r.y + r.d)) return;
        const g = sx < 0 ? me.x - (r.x + r.w) : r.x - (me.x + me.w);
        if (g >= 0 && (!best || g < best.gap)) best = { gap: g, to: name, at: mid(me.y, me.y + me.d, r.y, r.y + r.d) };
      } else {
        if (!(r.x < me.x + me.w && me.x < r.x + r.w)) return;
        const g = sy < 0 ? me.y - (r.y + r.d) : r.y - (me.y + me.d);
        if (g >= 0 && (!best || g < best.gap)) best = { gap: g, to: name, at: mid(me.x, me.x + me.w, r.x, r.x + r.w) };
      }
    });
    const wg = dir === "l" ? me.x : dir === "u" ? me.y : dir === "r" ? B.w - me.x - me.w : B.d - me.y - me.d;
    if (!best || wg < best.gap) best = { gap: wg, to: wall[dir], at: sx ? me.y + me.d / 2 : me.x + me.w / 2 };
    if (best.gap <= 0) return;
    const e = sx < 0 ? me.x : sx > 0 ? me.x + me.w : sy < 0 ? me.y : me.y + me.d;
    const f = e + (sx || sy) * best.gap;
    out.push(Object.assign(best, { dir, x1: sx ? e : best.at, y1: sx ? best.at : e, x2: sx ? f : best.at, y2: sx ? best.at : f }));
  });
  return out;
}
function mapCm(mm) { const v = Math.round(mm) / 10; return (Number.isInteger(v) ? v : v.toFixed(1).replace(".", ",")) + " см"; }
function mapDims3d(L) {
  const hit = mapFind(mapSel); if (!hit) return [];
  return mapGaps(L, hit).map((g) => ({ x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2, text: mapCm(g.gap) }));
}
function mapFitHeight() {
  const v = document.getElementById("viewMap"), body = v && v.querySelector(".map-body");
  if (!body || !v.offsetParent) return;
  if (matchMedia("(max-width: 899px)").matches) { v.style.removeProperty("--map-h"); return; }
  const top = body.getBoundingClientRect().top + window.scrollY;
  const page = document.querySelector(".page"), padB = page ? parseFloat(getComputedStyle(page).paddingBottom) || 0 : 0;
  const vPad = parseFloat(getComputedStyle(v).paddingBottom) || 0;
  let h = Math.max(380, Math.floor(window.innerHeight - top - vPad - padB - 4));
  v.style.setProperty("--map-h", h + "px");
  const extra = document.documentElement.scrollHeight - window.innerHeight;   // что ещё ниже карты (отступы страницы) — тоже убираем
  if (extra > 0 && h > 380) v.style.setProperty("--map-h", Math.max(380, h - extra) + "px");
}
window.addEventListener("resize", () => { if (typeof currentTab !== "undefined" && currentTab === "map") mapFitHeight(); });
function mapRender() {
  if (!mapData) return;
  mapFitHeight();
  const L = mapLayout();
  mapViewId = L.id;
  if (!mapSelValid()) mapSel = null;
  const fr = mapFrontRack(L); if (fr) mapLastRack = fr.id;
  mapRenderBar(L);
  mapRenderPlan(L);
  mapRenderSide(L);
  mapRenderFront(L);
  mapRenderPad(L);
  mapRenderLayers(L);
  mapSetStatus(mapStatusText || (mapDirty ? "Не сохранено…" : "Сохранено"));
  if (map3d) map3d.update(L, mapSelIds(), mapBoxes3d(L), mapDims3d(L), mapLayer);
}
function mapRenderBar(L) {
  const sel = document.getElementById("mapLayoutSel");
  sel.innerHTML = mapData.layouts.map((x) => `<option value="${x.id}"${x.id === L.id ? " selected" : ""}>${escapeHtml(x.name)}${x.id === mapData.cur ? " — текущая" : " — черновик"}</option>`).join("");
  document.getElementById("mapMakeCurBtn").hidden = L.id === mapData.cur;
  document.getElementById("mapDelLayoutBtn").hidden = L.id === mapData.cur;
  document.getElementById("mapUndoBtn").disabled = !mapUndo.length;
  document.getElementById("mapRedoBtn").disabled = !mapRedo.length;
}

// Калитка: петли слева (если смотреть на склад снаружи), открывается наружу.
// a, b — края проёма (по ходу линии сетки), free — свободный край закрытой калитки, open — край открытой.
function mapDoorGeom(L) {
  const c = L.cage, dr = c.door, w = dr.w;
  if (dr.side === "e") {
    const off = mapClamp(dr.off, 0, Math.max(0, c.d - w));
    // снаружи справа смотрим влево: левая рука — к переднему краю (вниз на плане)
    return { a: [c.w, off + w], b: [c.w, off], hinge: [c.w, off + w], free: [c.w, off], open: [c.w + w, off + w] };
  }
  const off = mapClamp(dr.off, 0, Math.max(0, c.w - w));
  // снаружи снизу смотрим вверх: левая рука — к левой стене
  return { a: [off, c.d], b: [off + w, c.d], hinge: [off, c.d], free: [off + w, c.d], open: [off, c.d + w] };
}
// Секции сетки: a — от стены до калитки, b — от калитки до угла, o — сторона без калитки
function mapCageSecs(C) {
  const len = C.door.side === "e" ? C.d : C.w, a = mapClamp(C.door.off, 0, Math.max(0, len - C.door.w));
  return { a, b: Math.max(0, len - a - C.door.w), o: C.door.side === "e" ? C.w : C.d, len };
}
function mapWallSpan(H, o) {
  const w = Math.min(o.w, H.w), x0 = mapClamp(o.off, 0, H.w - w);
  return { x0, x1: x0 + w };
}
function mapRenderPlan(L) {
  const svg = document.getElementById("mapPlan");
  const H = L.hall, C = L.cage, pad = 400;
  svg.setAttribute("viewBox", `${-pad} ${-pad} ${H.w + pad * 2} ${H.d + pad * 2}`);
  document.getElementById("viewMap").style.setProperty("--map-ar", ((H.w + pad * 2) / (H.d + pad * 2)).toFixed(3));   // на телефоне — высота плана по форме помещения
  const out = [];
  // помещение и сетка 0,5 / 1 м
  out.push(`<rect class="mp-hall" x="0" y="0" width="${H.w}" height="${H.d}"/>`);
  out.push(`<rect class="mp-cage" x="0" y="0" width="${C.w}" height="${C.d}"/>`);
  let g = "";
  for (let x = 1000; x < H.w; x += 1000) g += `M${x} 0V${H.d}`;
  for (let y = 1000; y < H.d; y += 1000) g += `M0 ${y}H${H.w}`;
  out.push(`<path class="mp-grid" d="${g}"/>`);   // сетка 1 м, без подписей
  // стены помещения
  out.push(`<rect class="mp-wall" x="-60" y="-60" width="${H.w + 120}" height="${H.d + 120}"/>`);
  // окно (проём в стене + две тонкие линии) и дверь во внутренний склад: петли справа, открывается в помещение
  const Wn = mapWallSpan(H, H.win), Dr = mapWallSpan(H, H.door);
  out.push(`<rect class="mp-gap" x="${Wn.x0}" y="-130" width="${Wn.x1 - Wn.x0}" height="140"/>`);
  out.push(`<path class="mp-win" d="M${Wn.x0} -100H${Wn.x1}M${Wn.x0} -20H${Wn.x1}M${Wn.x0} -130V10M${Wn.x1} -130V10"/>`);
  const ax = mapClamp(H.alarm.off, 0, H.w);
  out.push(`<rect class="mp-alarm" x="${ax - 90}" y="0" width="180" height="120"><title>Кнопка пожарной тревоги</title></rect>`);
  out.push(`<rect class="mp-gap" x="${Dr.x0}" y="-130" width="${Dr.x1 - Dr.x0}" height="140"/>`);
  out.push(`<path class="mp-hdoor" d="M${Dr.x1} 0L${Dr.x1} ${Dr.x1 - Dr.x0}"/>`);
  out.push(`<path class="mp-hdoor-arc" d="M${Dr.x0} 0A${Dr.x1 - Dr.x0} ${Dr.x1 - Dr.x0} 0 0 0 ${Dr.x1} ${Dr.x1 - Dr.x0}"/>`);
  // сетка склада деталей (справа и снизу) с проёмом двери
  const D = mapDoorGeom(L);
  if (C.door.side === "s") {
    out.push(`<path class="mp-mesh" d="M0 ${C.d}H${D.a[0]}M${D.b[0]} ${C.d}H${C.w}V0"/>`);
  } else {
    out.push(`<path class="mp-mesh" d="M0 ${C.d}H${C.w}V${D.a[1]}M${C.w} ${D.b[1]}V0"/>`);
  }
  // дверь: открытое полотно и дуга
  const r = C.door.w;
  out.push(`<path class="mp-door" d="M${D.hinge[0]} ${D.hinge[1]}L${D.open[0]} ${D.open[1]}"/>`);
  out.push(`<path class="mp-door-arc" d="M${D.free[0]} ${D.free[1]}A${r} ${r} 0 0 1 ${D.open[0]} ${D.open[1]}"/>`);
  // стеллажи и паллеты
  const bad = mapClashes(L), selB = mapSelBox(), selRack = selB ? mapBoxRoot(L, selB).rack : null;
  mapItems(L).forEach(({ kind, o }) => {
    const f = mapFoot(o), cls = "mp-item mp-" + kind + (o.id === mapSel || o.id === selRack ? " sel" : "") + (bad.has(o.id) ? " bad" : "") + (mapLocked(kind, L) ? " locked" : "");
    let front = "";
    if (kind === "rack") {
      const rot = o.rot || 0, t = 70;
      const fr = rot === 0 ? [o.x, o.y + f.d - t, f.w, t] : rot === 90 ? [o.x, o.y, t, f.d] : rot === 180 ? [o.x, o.y, f.w, t] : [o.x + f.w - t, o.y, t, f.d];
      front = `<rect class="mp-front" x="${fr[0]}" y="${fr[1]}" width="${fr[2]}" height="${fr[3]}"/>`;
    }
    const fs = Math.max(220, Math.min(420, Math.min(f.w, f.d) * 0.6));
    out.push(`<g class="${cls}" data-id="${o.id}"><rect x="${o.x}" y="${o.y}" width="${f.w}" height="${f.d}"/>${front}` +
      `<text class="mp-name" x="${o.x + f.w / 2}" y="${o.y + f.d / 2 + fs * 0.35}" text-anchor="middle" font-size="${fs}">${escapeHtml(o.name)}</text></g>`);
  });
  // размеры до соседей у выбранного
  const selHit = mapFind(mapSel);
  if (selHit) mapGaps(L, selHit).forEach((g) => {
    const hz = g.y1 === g.y2, tk = 90, cx = (g.x1 + g.x2) / 2, cy = (g.y1 + g.y2) / 2;
    const ticks = hz ? `M${g.x1} ${g.y1 - tk}V${g.y1 + tk}M${g.x2} ${g.y2 - tk}V${g.y2 + tk}` : `M${g.x1 - tk} ${g.y1}H${g.x1 + tk}M${g.x2 - tk} ${g.y2}H${g.x2 + tk}`;
    out.push(`<g class="mp-dim"><path d="M${g.x1} ${g.y1}L${g.x2} ${g.y2}${ticks}"/>` +
      `<text x="${hz ? cx : cx + 120}" y="${hz ? cy - 110 : cy + 70}" text-anchor="${hz ? "middle" : "start"}">${mapCm(g.gap)}</text></g>`);
  });
  svg.innerHTML = out.join("");
}

function mapField(label, key, val, attrs) {
  label = String(label).replace(/, мм$/, "");
  return `<label class="map-f${attrs && attrs.text ? "" : " mm"}"><span>${label}</span><input type="${attrs && attrs.text ? "text" : "number"}" data-k="${key}" value="${escapeHtml(String(val))}"${attrs && attrs.text ? "" : ' step="50" inputmode="numeric"'}></label>`;
}
function mapRenderSide(L) {
  const side = document.getElementById("mapSide");
  const hit = mapFind(mapSel), selBox = mapSelBox();
  // запоминаем раскрытые блоки до перерисовки, без ожидания события toggle
  side.querySelectorAll("details[data-fold]").forEach((d) => { mapFold[d.dataset.fold] = d.open; });
  let h = "";
  if (selBox) h += mapBoxSideHtml(L, selBox);
  else if (!hit) {
    const C = L.cage;
    h += mapFoldOpen("dims", "Размеры основные");
    const S = mapCageSecs(C), hallLk = mapLocked("hall", L), h0 = h.length;
    h += `<div class="map-h map-h-lock"><span>Сетка</span><label class="map-sw" title="Закрепить сетку и помещение: размеры не меняются"><input type="checkbox" data-lock="hall"${hallLk ? " checked" : ""}><i></i></label></div>`;
    h += `<label class="map-f"><span>Калитка</span><select data-k="door.side">${Object.keys(MAP_DOOR_SIDES).map((k) => `<option value="${k}"${C.door.side === k ? " selected" : ""}>${MAP_DOOR_SIDES[k]}</option>`).join("")}</select></label>`;
    h += mapField("До калитки", "sec.a", S.a) + mapField("Калитка", "door.w", C.door.w) + mapField("После калитки", "sec.b", S.b);
    h += mapField("Сторона без калитки", "sec.o", S.o) + mapField("Высота", "cage.h", C.h);
    h += `<div class="map-hint">Сторона с калиткой — ${S.len} мм</div>`;
    h += `<div class="map-h">Помещение</div>`;
    h += mapField("Ширина, мм", "hall.w", L.hall.w) + mapField("Глубина, мм", "hall.d", L.hall.d);
    h += `<div class="map-h">Окно во внутренний склад</div>`;
    h += mapField("От левой стены, мм", "win.off", L.hall.win.off) + mapField("Ширина, мм", "win.w", L.hall.win.w);
    h += mapField("Кнопка тревоги", "alarm.off", L.hall.alarm.off);
    h += `<div class="map-h">Дверь во внутренний склад</div>`;
    h += mapField("От левой стены, мм", "hdoor.off", L.hall.door.off) + mapField("Ширина, мм", "hdoor.w", L.hall.door.w);
    if (hallLk) h = h.slice(0, h0) + h.slice(h0).replace(/<(input|select) (?!type="checkbox")/g, "<$1 disabled ");
    h += `</details>`;
    const items = mapItems(L), racks = items.filter((x) => x.kind === "rack"), pals = items.filter((x) => x.kind !== "rack");
    const chips = (arr) => `<div class="map-list">${arr.map(({ o }) => `<button type="button" class="map-li" data-pick="${o.id}">${escapeHtml(o.name)}</button>`).join("")}</div>`;
    const lockH = (kind, title) => `<div class="map-h map-h-lock"><span>${title}</span><label class="map-sw" title="Закрепить: нельзя двигать, поворачивать, удалять и менять размеры"><input type="checkbox" data-lock="${kind}"${mapLocked(kind, L) ? " checked" : ""}><i></i></label></div>`;
    if (racks.length) h += lockH("rack", "Стеллажи") + chips(racks);
    if (pals.length) h += lockH("pallet", "Паллеты") + chips(pals);
    if (!items.length) h += `<div class="map-hint">Пусто</div>`;
    h += mapTypesHtml();
  } else {
    const o = hit.o, rack = hit.kind === "rack", lk = mapLocked(hit.kind, L);
    // название — прямо в заголовке: нажать и вписать (занятое у другого — они меняются названиями)
    h += `<div class="map-title">${rack ? "Стеллаж" : "Паллета"} <input class="map-name-in" type="text" data-k="name" value="${escapeHtml(o.name)}" maxlength="12" size="${Math.max(2, String(o.name).length + 1)}" title="Переименовать" autocomplete="off" spellcheck="false">${lk ? ' <span class="map-lk" title="Закреплено">🔒</span>' : ""}${MAP_CLOSE}</div>`;
    // настройки — тремя кнопками в строку; нажал — раскрылась нужная (повторно — свернулась)
    const gaps = mapGaps(L, hit), tabs = [["dims", "Размеры"]];
    if (gaps.length) tabs.push(["gaps", "Расстояния"]);
    if (rack) tabs.push(["shelves", "Полки", o.shelves.length]);
    const tab = tabs.some((t) => t[0] === mapTab) ? mapTab : null;
    h += `<div class="map-seg map-rtabs">${tabs.map(([k, t, v]) => `<button type="button" data-rtab="${k}"${k === tab ? ' class="on" aria-pressed="true"' : ""}>${t}${v != null ? ` <b>${v}</b>` : ""}</button>`).join("")}</div>`;
    if (tab === "dims") {
      let dm = mapField("Ширина, мм", "w", o.w) + mapField("Глубина, мм", "d", o.d);
      if (rack) dm += mapField("Высота, мм", "h", o.h);
      dm += mapField("X", "x", o.x) + mapField("Y", "y", o.y);
      if (lk) dm = dm.replace(/<input /g, "<input disabled ");
      // свободно за стеллажом до стены: коробки могут свисать назад (замок не мешает — стеллаж не двигается)
      if (rack) dm += mapField("Зазор сзади, мм", "back", o.back || 0).replace('step="50"', 'step="10"');
      h += `<div class="map-tabbody">${dm}`;
      if (rack) h += `<div class="map-f map-f-dots"><span>Цвет ящиков</span><span class="map-cdots" title="Новые ящики на этом стеллаже — этого цвета">${mapColorDots(mapRackBin(o), "data-rackcolor")}</span></div>`;
      // одна кнопка: +90° вокруг своей оси (4 нажатия — полный круг); лицевая сторона и ящики поворачиваются вместе
      h += (lk ? "" : `<div class="map-btns"><button type="button" class="util" data-act="rot" title="Повернуть на 90° вокруг своей оси (R)">↻ Повернуть на 90°</button></div>`) + `</div>`;
    }
    if (tab === "gaps") {
      const ar = { l: "←", r: "→", u: "↑", d: "↓" };
      h += `<div class="map-tabbody">` + gaps.map((g) => `<label class="map-f cm"><span>${ar[g.dir]} ${escapeHtml(g.to)}</span><input type="number" data-k="gap.${g.dir}" value="${Math.round(g.gap) / 10}" step="1" min="0" inputmode="decimal"${lk ? " disabled" : ""}></label>`).join("") + `</div>`;
    }
    if (rack) {
      if (tab === "shelves") {
        h += `<div class="map-tabbody"><div class="map-shelf-n"><label class="map-f"><span>Количество</span><input type="number" data-k="shelfN" value="${o.shelves.length}" min="1" max="20" step="1"></label></div>`;
        h += `<div class="map-shelves">${o.shelves.map((z, i) => ({ z, i })).reverse().map(({ z, i }) =>
          `<label class="map-f mm"><span>Полка ${i + 1}</span><input type="number" data-k="shelf" data-i="${i}" value="${z}" step="10"></label>`).join("")}</div></div>`;
      }
      if (o.h > L.cage.h) h += `<div class="map-hint map-warn">Выше сетки</div>`;
      if (!tab) h += mapRackBoxesHtml(L, o);
    }
    if (mapClashes(L).has(o.id)) h += `<div class="map-hint map-warn">Пересекается</div>`;
    h += `<div class="map-btns">${lk ? "" : `<button type="button" class="util" data-act="dup">Копировать</button><button type="button" class="util map-del" data-act="del">Удалить</button>`}</div>`;
  }
  // не перерисовываем, пока человек печатает в поле этой панели
  const fo = document.activeElement;
  const keep = fo && side.contains(fo) && fo.dataset.k ? { k: fo.dataset.k, i: fo.dataset.i, t: fo.dataset.t } : null;
  side.innerHTML = h;
  if (keep) {
    const el = side.querySelector(`[data-k="${keep.k}"]${keep.i != null ? `[data-i="${keep.i}"]` : ""}${keep.t != null ? `[data-t="${keep.t}"]` : ""}`);
    if (el) el.focus();
  }
}

/* ---------- правка полями панели ---------- */
function mapApplyField(el) {
  const k = el.dataset.k, L = mapLayout(), hit = mapFind(mapSel);
  if (k === "shelfSel") { mapShelfSel = +el.value || 0; mapRender(); return; }
  if (k === "add.part") {   // деталь для нового ящика/коробки: количество и размер — со «Склада»
    const v = el.value.trim();
    if (!v) { mapAdd.part = null; mapAdd.qty = ""; mapAdd.size = null; mapRender(); return; }
    const p = mapFindPart(v); if (!p) { alert("Нет такой позиции на складе: " + v); return; }
    if (mapAdd.part === p) return;
    mapAdd.part = p; mapAdd.qty = p.box || ""; mapAdd.size = mapPartSize(p); mapRender(); return;
  }
  if (k === "add.qty") { mapAdd.qty = el.value === "" ? "" : Math.max(0, mapNum(el.value, 0)); return; }
  if (/^add\.[wdh]$/.test(k)) { const v = mapNum(el.value, null), z = mapAddSize(); if (v > 0 && v !== z[k.slice(4)]) mapAdd.size = Object.assign(z, { [k.slice(4)]: v }); return; }
  if (/^(type|box|item)\./.test(k)) { mapApplyBoxField(el); return; }
  mapEdit(() => {
    if (!hit) {
      if (mapLocked("hall", L)) return;
      const C = L.cage;
      if (k === "door.side") { C.door.side = el.value === "e" ? "e" : "s"; return; }
      const v = mapNum(el.value, null); if (v === null) return;
      // сетка по секциям: до калитки, калитка, после калитки (их сумма — сторона с калиткой) и сторона без калитки
      if (k === "sec.a" || k === "sec.b" || k === "door.w" || k === "sec.o") {
        const S = mapCageSecs(C), side = C.door.side === "e" ? "d" : "w", other = side === "d" ? "w" : "d";
        if (k === "sec.o") { C[other] = mapClamp(Math.round(v), 1000, 50000); }
        else {
          const a = k === "sec.a" ? mapClamp(Math.round(v), 0, 50000) : S.a;
          const dw = k === "door.w" ? mapClamp(Math.round(v), 400, 5000) : C.door.w;
          const b = k === "sec.b" ? mapClamp(Math.round(v), 0, 50000) : S.b;
          C.door.off = a; C.door.w = dw; C[side] = mapClamp(a + dw + b, 1000, 50000);
        }
      }
      if (k === "cage.h") C.h = mapClamp(v, 500, 10000);
      if (k === "door.off") C.door.off = mapClamp(v, 0, 50000);
      if (k === "hall.w") L.hall.w = mapClamp(mapSnap(v), 1000, 100000);
      if (k === "hall.d") L.hall.d = mapClamp(mapSnap(v), 1000, 100000);
      if (k === "win.off") L.hall.win.off = mapClamp(v, 0, 100000);
      if (k === "win.w") L.hall.win.w = mapClamp(v, 200, 20000);
      if (k === "alarm.off") L.hall.alarm.off = mapClamp(v, 0, 100000);
      if (k === "hdoor.off") L.hall.door.off = mapClamp(v, 0, 100000);
      if (k === "hdoor.w") L.hall.door.w = mapClamp(v, 400, 5000);
      L.hall.w = Math.max(L.hall.w, C.w); L.hall.d = Math.max(L.hall.d, C.d);
      L.racks.forEach((r) => mapFit("rack", r, L)); L.pallets.forEach((p) => mapFit("pallet", p, L));
      return;
    }
    const o = hit.o;
    if (k === "name") {
      const n = el.value.trim(); if (!n || n === o.name) return;
      const twin = (hit.kind === "rack" ? L.racks : L.pallets).find((x) => x !== o && x.name.toLowerCase() === n.toLowerCase());
      if (twin) twin.name = o.name;   // такое уже есть — меняются названиями
      o.name = n; return;
    }
    const v = mapNum(el.value, null); if (v === null) return;
    if (mapLocked(hit.kind, L) && /^(w|d|h|x|y|gap\..)$/.test(k)) return;   // закреплено — размеры и место не меняются
    if (k.startsWith("gap.")) {   // расстояние до соседа, см — сдвигаем вплотную к нужному, без шага сетки
      const g = mapGaps(L, hit).find((x) => x.dir === k.slice(4)); if (!g || v < 0) return;
      const want = Math.round(Number(String(el.value).replace(",", ".")) * 10), dlt = g.gap - want;
      const dx = g.dir === "l" ? -dlt : g.dir === "r" ? dlt : 0, dy = g.dir === "u" ? -dlt : g.dir === "d" ? dlt : 0;
      mapMoveTo(hit.kind, o, L, o.x + dx, o.y + dy);
      return;
    }
    if (k === "w") o.w = mapClamp(v, 100, 20000);
    if (k === "d") o.d = mapClamp(v, 100, 20000);
    if (k === "back") o.back = mapClamp(v, 0, 2000) || undefined;
    if (k === "x") o.x = v;
    if (k === "y") o.y = v;
    if (k === "h") { const old = o.h; o.h = mapClamp(v, 200, 10000); if (old !== o.h) o.shelves = o.shelves.map((z) => Math.min(z, o.h)); }
    if (k === "shelfN") {
      o.shelves = mapEvenShelves(o.h, v);
      L.boxes.forEach((b) => { if (!b.on && b.rack === o.id && b.shelf >= o.shelves.length) b.shelf = o.shelves.length - 1; });
    }
    if (k === "shelf") { o.shelves[+el.dataset.i] = mapClamp(v, 0, o.h); o.shelves.sort((a, b) => a - b); }
    mapFit(hit.kind, o, L);
  });
}

/* ---------- мышь на плане ---------- */
let mapDrag = null;
function mapSvgPoint(svg, e) {
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
function mapPlanDown(e) {
  if (e.button !== 0) return;
  const svg = e.currentTarget, g = e.target.closest(".mp-item");
  if (!g) { if (mapSel) { mapSel = null; mapRender(); } return; }
  e.preventDefault();
  const hit = mapFind(g.dataset.id); if (!hit) return;
  if (e.pointerType === "touch" || mapLocked(hit.kind)) { if (mapSel !== hit.o.id) { mapSel = hit.o.id; mapRender(); } return; }   // пальцем — только выбрать, двигают стрелками
  const p = mapSvgPoint(svg, e);
  mapDrag = { id: hit.o.id, dx: p.x - hit.o.x, dy: p.y - hit.o.y, before: JSON.stringify(mapData), moved: false };
  if (mapSel !== hit.o.id) { mapSel = hit.o.id; mapRender(); }
  try { svg.setPointerCapture(e.pointerId); } catch (err) {}
}
function mapPlanMove(e) {
  if (!mapDrag) return;
  const hit = mapFind(mapDrag.id); if (!hit) return;
  const p = mapSvgPoint(e.currentTarget, e);
  mapDragTo(hit, p.x - mapDrag.dx, p.y - mapDrag.dy);
}
// общий шаг перетаскивания — с плана и из 3D
function mapDragTo(hit, rx, ry) {
  const x = mapSnap(rx), y = mapSnap(ry);
  if (x === hit.o.x && y === hit.o.y) return;
  const ox = hit.o.x, oy = hit.o.y;
  mapMoveTo(hit.kind, hit.o, mapLayout(), x, y);
  if (hit.o.x === ox && hit.o.y === oy) return;
  mapDrag.moved = true;
  mapRenderPlan(mapLayout());
  if (map3d) map3d.update(mapLayout(), mapSelIds(), mapBoxes3d(mapLayout()), mapDims3d(mapLayout()), mapLayer);
}
// Перенос ящика мышью в 3D: t = { rack, x, z } — точка на стеллаже (x от левой стойки, z — высота от пола, мм).
// t.depth — курсор на своей полке (мм от лицевого края): ящик скользит по ней вширь и вглубь, полка не меняется.
// Как на виде «Спереди»: полка — по высоте; над верхней половиной соседа — встаёт на его стопку,
// иначе — на полку вплотную к соседям. Возвращает стеллаж, где ящик теперь стоит.
// Куда встанет ящик (с тем, что на нём), если отпустить в точке t = { rack, shelf, x, y } (угол, мм).
// Серединой над другим ящиком — на его стопку (если хватает высоты); иначе — ближайшее к курсору свободное место
// на полке, вплотную к соседям, не за стойки и не за заднюю кромку. Ничего не меняет.
function mapBoxResolve(L, b, t) {
  const r = L.racks.find((x) => x.id === t.rack); if (!r || !(t.shelf >= 0 && t.shelf < r.shelves.length)) return null;
  const sh = t.shelf, chain = mapBoxChain(L, b), D = mapBoxDims(b);
  const chainH = Math.max(...chain.map((o) => mapBoxBase(L, o) + mapBoxDims(o).h)) - mapBoxBase(L, b);
  const cx = t.x + D.w / 2, cy = t.y + D.d / 2;
  const under = mapBoxesOn(L, r.id, sh).find((o) => { if (o.on || chain.includes(o)) return false; const O = mapBoxDims(o);
    return cx >= o.x && cx <= o.x + O.w && cy >= o.y && cy <= o.y + O.d; });
  if (under) {
    const top = mapBoxTop(L, under), base = mapBoxBase(L, top) + mapBoxDims(top).h;
    if (!chain.includes(top) && base + chainH <= mapShelfGap(L, r, sh)) return { rack: r.id, shelf: sh, x: under.x, y: under.y, on: top.id, base };
  }
  const minY = mapMinY(r, D), maxY = mapMaxY(r, D), maxX = Math.max(0, mapInnerW(r) - D.w);
  const x0 = mapClamp(Math.round(t.x / 10) * 10, 0, maxX), y0 = mapClamp(Math.round(t.y / 10) * 10, minY, maxY);
  let best = null;
  for (let dy = 0; dy < 5000; dy += 10) {
    const ys = (dy ? [y0 - dy, y0 + dy] : [y0]).filter((y) => y >= minY && y <= maxY);
    if (!ys.length || (best && dy > best.c)) break;
    ys.forEach((y) => { const x = mapBoxFreeX(L, b, r, sh, y, x0); if (x === null) return;
      const c = Math.abs(x - x0) + Math.abs(y - y0); if (!best || c < best.c) best = { x, y, c }; });
  }
  return best ? { rack: r.id, shelf: sh, x: best.x, y: best.y, on: null, base: 0 } : null;
}
function mapBoxDrop(id, t) {
  const L = mapLayout(), b = mapBoxById(L, id); if (!b || !mapDrag || !mapDrag.box) return;
  const res = mapBoxResolve(L, b, t); if (!res) return;
  const was = JSON.stringify([b.rack, b.shelf, b.x, b.y, b.on || null]);
  Object.assign(b, { rack: res.rack, shelf: res.shelf, x: res.x, y: res.y, on: res.on });
  if (JSON.stringify([b.rack, b.shelf, b.x, b.y, b.on || null]) !== was) mapDrag.moved = true;
  mapShelfSel = res.shelf;
}
function mapPlanUp() {
  if (!mapDrag) return;
  const d = mapDrag; mapDrag = null;
  if (d.moved && JSON.stringify(mapData) !== d.before) {
    mapUndo.push(d.before); if (mapUndo.length > 100) mapUndo.shift();
    mapRedo = []; mapTouched();
  }
  mapRender();
}


/* ---------- ящики на полках ----------
   Тип ящика (mapData.types, общий для всех расстановок): ширина спереди w × глубина d × высота h, цвет.
   Ящик (L.boxes): { id, t: тип, rack, shelf: № полки снизу с 0, x: от левой стойки, y: от переднего края, on: id ящика снизу
   (тогда стоит на нём — положение берётся у нижнего), rot: 1 — повёрнут на 90°, tilt (коробка): 1 — на боку, 2 — лёжа, items: [{ code, name, qty }] — до 3 деталей }.
   Адрес — «А-3-2»: стеллаж, полка снизу, место слева (стопка — одно место, ярус пишется отдельно). */
const MAP_DEF_TYPES = [
  // пластиковые ящики с открытым передом: длина (вглубь) 500, ширина спереди 310, высота 250 — все три одинаковые
  { id: "green", name: "Зелёный", color: "#3E8E5E", w: 310, d: 500, h: 250 },
  { id: "red", name: "Красный", color: "#C0453A", w: 310, d: 500, h: 250 },
  { id: "blue", name: "Синий", color: "#2F6DB5", w: 310, d: 500, h: 250 }
];
const MAP_POST = 40, MAP_BEAM = 50;
const MAP_OVERHANG = 0.2;                 // ящик глубже полки может свисать вперёд на 20% своей глубины
function mapMinY(r, D) { return Math.min(0, r.d - D.d); }      // стойка и перекладина стеллажа, мм
// Дальше всего назад: до задней кромки полки + зазор сзади (свободно до стены — r.back, мм; у сетки 0)
function mapMaxY(r, D) { return Math.max(mapMinY(r, D), r.d - D.d + (r.back > 0 ? r.back : 0)); }
let mapFrontView = false;
// Слой в 3D: null — все полки; число — видна только эта полка (с 0) на всех стеллажах, перенос — только по ней
let mapLayer = null;
try { const v = localStorage.getItem("sklad_map_layer"); if (v !== null && v !== "") mapLayer = +v; } catch (e) {}
function mapSetLayer(n) {
  mapLayer = n == null ? null : n;
  try { localStorage.setItem("sklad_map_layer", mapLayer == null ? "" : String(mapLayer)); } catch (e) {}
  if (mapLayer != null) mapShelfSel = mapLayer;
  mapRender();
}
function mapRenderLayers(L) {
  const el = document.getElementById("mapLayers"); if (!el) return;
  const n = Math.max(0, ...L.racks.map((r) => r.shelves.length));
  if (mapLayer != null && mapLayer >= n) mapLayer = null;
  el.hidden = n < 2;
  el.innerHTML = `<span>Слой</span><button type="button" data-layer=""${mapLayer == null ? ' class="on"' : ""}>Все</button>` +
    Array.from({ length: n }, (_, i) => `<button type="button" data-layer="${i}"${mapLayer === i ? ' class="on"' : ""} title="Полка ${i + 1} на всех стеллажах">${i + 1}</button>`).join("");
}                 // под планом: false — 3D, true — стеллаж спереди
let mapShelfSel = 0, mapLastRack = null;

function mapType(id, types) { types = types || (mapData && mapData.types) || MAP_DEF_TYPES; return types.find((t) => t.id === id) || types[0] || MAP_DEF_TYPES[0]; }
// Коробка (t: "carton") — размер свой у каждой: b.size = {w, d, h}; новая берёт размер последней правленой
const MAP_CARTON = { id: "carton", name: "Коробка", color: "#B08A5A", w: 400, d: 300, h: 300 };
function mapBoxType(b, types) { return b.t === "carton" ? Object.assign({}, MAP_CARTON, b.size || {}) : mapType(b.t, types); }
function mapBoxById(L, id) { return id ? L.boxes.find((b) => b.id === id) || null : null; }
function mapSelBox() { const L = mapLayout(); return L ? mapBoxById(L, mapSel) : null; }
function mapMultiSync() {
  const L = mapLayout();
  if (mapSel !== mapMultiAnchor || !L || !mapBoxById(L, mapSel)) mapMulti.clear();
  if (L) mapMulti.forEach((id) => { if (id === mapSel || !mapBoxById(L, id)) mapMulti.delete(id); });
  mapMultiAnchor = mapSel;
}
function mapSelIds() { mapMultiSync(); return mapMulti.size ? [mapSel].concat(Array.from(mapMulti)) : mapSel; }
function mapIsSel(id) { return id === mapSel || (mapMulti.has(id) && mapSel === mapMultiAnchor); }
function mapSelBoxes() { const L = mapLayout(); mapMultiSync(); return [mapSel].concat(Array.from(mapMulti)).map((id) => mapBoxById(L, id)).filter(Boolean); }
// Ctrl/⌘ + клик по ящику: добавить в выделение или убрать из него
function mapToggleSel(id) {
  const L = mapLayout(); if (!mapBoxById(L, id)) { mapSel = id; mapRender(); return; }
  mapMultiSync();
  if (!mapBoxById(L, mapSel)) { mapSel = id; mapMulti.clear(); }
  else if (id === mapSel) { const rest = Array.from(mapMulti); mapSel = rest.shift() || null; mapMulti = new Set(rest); }
  else if (mapMulti.has(id)) mapMulti.delete(id);
  else mapMulti.add(id);
  mapMultiAnchor = mapSel;
  mapRender();
}
// Ctrl+C — запомнить выделенные ящики (вместе со стопками между ними), Ctrl+V — поставить такие же рядом
function mapBoxClipCopy() {
  const L = mapLayout(), bs = mapSelBoxes(); if (!bs.length) return false;
  const ids = new Set(bs.map((b) => b.id));
  const parentOf = (b) => { let c = b, n = 0; while (c.on && n++ < 50) { c = mapBoxById(L, c.on); if (!c) return null; if (ids.has(c.id)) return c.id; } return null; };
  const list = bs.map((b) => { const p = mapBoxPos(L, b); return { id: b.id, parent: parentOf(b), base: p.base, rack: p.rack, shelf: p.shelf, x: p.x, y: p.y, w: mapBoxDims(b).w,
    box: JSON.parse(JSON.stringify(b)) }; }).sort((a, c) => a.base - c.base);
  const roots = list.filter((e) => !e.parent);
  mapClip = { list, minX: Math.min.apply(null, roots.map((e) => e.x)), rack: roots[0].rack, shelf: roots[0].shelf };
  mapSetStatus("Скопировано: " + list.length + " — Ctrl+V поставит такие же рядом");
  return true;
}
function mapBoxClipPaste() {
  if (!mapClip) return false;
  const L = mapLayout();
  // куда: полка выделенного ящика (правее выделенных на ней), выбранный стеллаж и полка, иначе — туда же, откуда скопировали
  let rack = null, shelf = 0, anchor = null;
  const sel = mapSelBoxes();
  if (sel.length) {
    const p = mapBoxPos(L, sel[0]); rack = L.racks.find((r) => r.id === p.rack); shelf = p.shelf;
    sel.forEach((b) => { const q = mapBoxPos(L, b); if (q.rack === p.rack && q.shelf === p.shelf) anchor = Math.max(anchor === null ? -1e9 : anchor, q.x + mapBoxDims(b).w); });
  } else {
    const hit = mapFind(mapSel);
    if (hit && hit.kind === "rack") { rack = hit.o; shelf = mapClamp(mapShelfSel, 0, rack.shelves.length - 1); anchor = 0; }
  }
  if (!rack) { rack = L.racks.find((r) => r.id === mapClip.rack); shelf = mapClip.shelf; }
  if (!rack) return false;
  shelf = mapClamp(shelf, 0, rack.shelves.length - 1);
  if (anchor === null) anchor = mapClip.minX;
  const made = [];
  mapEdit(() => {
    const idmap = {};
    mapClip.list.forEach((e) => {
      const nb = JSON.parse(JSON.stringify(e.box)); nb.id = mapUid(); idmap[e.id] = nb.id;
      if (e.parent && idmap[e.parent]) {
        const par = mapBoxById(L, idmap[e.parent]), top = mapBoxTop(L, par), pp = mapBoxPos(L, par);
        Object.assign(nb, { rack: pp.rack, shelf: pp.shelf, x: pp.x, y: pp.y, on: top.id });
      } else {
        const D = mapBoxDims(nb), y = mapClamp(e.y, mapMinY(rack, D), mapMaxY(rack, D));
        Object.assign(nb, { rack: rack.id, shelf, x: 0, y, on: null });
        const x = mapBoxFreeX(L, nb, rack, shelf, y, anchor + (e.x - mapClip.minX));
        if (x === null) mapPlaceBox(L, rack, shelf, nb); else nb.x = x;
      }
      L.boxes.push(nb); made.push(nb.id);
    });
    mapSel = made[0]; mapMulti = new Set(made.slice(1)); mapMultiAnchor = mapSel; mapShelfSel = shelf;
  });
  return true;
}
// Удалить все выделенные ящики (верхние опускаются на место нижних, как при удалении одного)
function mapBoxDeleteMany() {
  const L = mapLayout(), bs = mapSelBoxes(); if (bs.length < 2) return false;
  if (!confirm("Удалить выделенные ящики: " + bs.length + "?")) return true;
  mapEdit(() => {
    bs.forEach((b0) => {
      const b = mapBoxById(L, b0.id); if (!b) return;
      const above = mapBoxAbove(L, b);
      if (above) { if (b.on) above.on = b.on; else { const p = mapBoxPos(L, b); Object.assign(above, { rack: p.rack, shelf: p.shelf, x: p.x, y: p.y, on: null }); } }
      L.boxes = L.boxes.filter((x) => x !== b);
    });
    mapSel = null; mapMulti.clear();
  });
  return true;
}
function mapSelValid() { return !mapSel || !!mapFind(mapSel) || !!mapSelBox(); }
// Размер ящика на полке: tilt (только коробка) — 1 на боку (ширина↔высота), 2 лёжа (глубина↔высота); rot — поворот на 90° вокруг вертикали
function mapBoxDims(b, types) {
  const t = mapBoxType(b, types); let w = t.w, d = t.d, h = t.h;
  if (b.t === "carton" && b.tilt === 1) [w, h] = [h, w];
  else if (b.t === "carton" && b.tilt === 2) [d, h] = [h, d];
  return (b.rot || 0) % 2 ? { w: d, d: w, h } : { w, d, h };
}
function mapBoxRoot(L, b) { let r = b, n = 0; while (r.on && n++ < 50) { const p = mapBoxById(L, r.on); if (!p) break; r = p; } return r; }
function mapBoxBase(L, b) { let z = 0, r = b, n = 0; while (r.on && n++ < 50) { const p = mapBoxById(L, r.on); if (!p) break; z += mapBoxDims(p).h; r = p; } return z; }
function mapBoxAbove(L, b) { return L.boxes.find((x) => x.on === b.id) || null; }
function mapBoxChain(L, b) { const out = [b]; let c = b, n = 0; while ((c = mapBoxAbove(L, c)) && n++ < 50) out.push(c); return out; }
function mapBoxTop(L, b) { const c = mapBoxChain(L, mapBoxRoot(L, b)); return c[c.length - 1]; }
function mapInnerW(r) { return Math.max(0, r.w - MAP_POST * 2); }
// Свободная высота над полкой: до низа перекладины следующей полки (у верхней — до верха сетки)
function mapShelfGap(L, r, i) { const z = r.shelves[i]; return (i + 1 < r.shelves.length ? r.shelves[i + 1] - MAP_BEAM : Math.max(z + 100, L.cage.h)) - z; }
function mapBoxPos(L, b) { const r = mapBoxRoot(L, b); return { rack: r.rack, shelf: r.shelf, x: r.x, y: r.y, base: mapBoxBase(L, b) }; }
function mapBoxesOn(L, rackId, shelf) { return L.boxes.filter((b) => { const r = mapBoxRoot(L, b); return r.rack === rackId && r.shelf === shelf; }); }
function mapBoxAddr(L, b) {
  const p = mapBoxPos(L, b), rack = L.racks.find((r) => r.id === p.rack); if (!rack) return "";
  const roots = mapBoxesOn(L, p.rack, p.shelf).filter((x) => !x.on).sort((a, c) => a.x - c.x || a.y - c.y);
  const root = mapBoxRoot(L, b), lvl = mapBoxChain(L, root).indexOf(b) + 1;
  return rack.name + "-" + (p.shelf + 1) + "-" + (roots.indexOf(root) + 1) + (lvl > 1 ? " · ярус " + lvl : "");
}
// Что не так с ящиком: выходит за полку, не влезает по высоте, шире нижнего, пересекается с соседним
function mapBoxProblems(L) {
  const bad = new Map();
  L.boxes.forEach((b) => {
    const p = mapBoxPos(L, b), r = L.racks.find((x) => x.id === p.rack); if (!r) return;
    const D = mapBoxDims(b);
    if (p.x < 0 || p.x + D.w > mapInnerW(r) + 1 || p.y < -D.d * MAP_OVERHANG - 1 || p.y + D.d > r.d + (r.back > 0 ? r.back : 0) + 1) bad.set(b.id, "выходит за полку");
    else if (p.base + D.h > mapShelfGap(L, r, p.shelf)) bad.set(b.id, "не влезает по высоте");
    const below = mapBoxById(L, b.on);
    if (below) { const B = mapBoxDims(below); if (D.w > B.w + 1 || D.d > B.d + 1) bad.set(b.id, "шире нижнего ящика"); }
  });
  L.racks.forEach((r) => r.shelves.forEach((z, i) => {
    const rs = mapBoxesOn(L, r.id, i).filter((b) => !b.on);
    for (let a = 0; a < rs.length; a++) for (let c = a + 1; c < rs.length; c++) {
      const A = mapBoxDims(rs[a]), C = mapBoxDims(rs[c]);
      if (mapOverlap({ x: rs[a].x, y: rs[a].y, w: A.w, d: A.d }, { x: rs[c].x, y: rs[c].y, w: C.w, d: C.d })) { bad.set(rs[a].id, "пересекается с соседним"); bad.set(rs[c].id, "пересекается с соседним"); }
    }
  }));
  return bad;
}
// Куда поставить: в ряд у переднего края, потом в глубину, потом сверху на стопку (если хватает высоты)
// Куда поставить ящик b по ширине полки, чтобы не заехать в соседей (те, что пересекаются с ним по глубине):
// ближайшее к wantX свободное место — вплотную к соседу. null — на полке нет места.
function mapBoxFreeX(L, b, r, shelf, y, wantX) {
  const D = mapBoxDims(b), maxX = Math.max(0, mapInnerW(r) - D.w), chain = mapBoxChain(L, b);
  const obs = mapBoxesOn(L, r.id, shelf).filter((o) => !o.on && !chain.includes(o)).map((o) => ({ o, O: mapBoxDims(o) }))
    .filter(({ o, O }) => y < o.y + O.d - 0.5 && y + D.d > o.y + 0.5);
  const free = (x) => x >= 0 && x <= maxX && !obs.some(({ o, O }) => x < o.x + O.w - 0.5 && x + D.w > o.x + 0.5);
  const want = mapClamp(wantX, 0, maxX);
  if (free(want)) return want;
  const cands = [0, maxX];
  obs.forEach(({ o, O }) => cands.push(o.x - D.w, o.x + O.w));
  let best = null;
  cands.filter(free).forEach((x) => { if (best === null || Math.abs(x - want) < Math.abs(best - want)) best = x; });
  return best;
}
function mapPlaceBox(L, r, shelf, b) {
  const D = mapBoxDims(b), W = mapInnerW(r);
  const others = mapBoxesOn(L, r.id, shelf).filter((x) => !x.on && x !== b);
  const free = (x, y) => !others.some((o) => { const O = mapBoxDims(o); return mapOverlap({ x, y, w: D.w, d: D.d }, { x: o.x, y: o.y, w: O.w, d: O.d }); });
  const y0 = mapMinY(r, D);
  if (y0 >= -D.d * MAP_OVERHANG) for (let y = y0; y + D.d <= r.d; y += 10) for (let x = 0; x + D.w <= W; x += 10)
    if (free(x, y)) { Object.assign(b, { rack: r.id, shelf, x, y, on: null }); return true; }
  for (const o of others.slice().sort((a, c) => a.y - c.y || a.x - c.x)) {
    const top = mapBoxTop(L, o), T = mapBoxDims(top);
    if (D.w <= T.w + 1 && D.d <= T.d + 1 && mapBoxBase(L, top) + T.h + D.h <= mapShelfGap(L, r, shelf)) {
      Object.assign(b, { rack: r.id, shelf, x: o.x, y: o.y, on: top.id }); return true;
    }
  }
  Object.assign(b, { rack: r.id, shelf, x: 0, y: Math.max(y0, -D.d * MAP_OVERHANG), on: null });
  return false;
}
// Стеллаж для вида спереди: выбранный, стеллаж выбранного ящика или последний открытый
function mapFrontRack(L) {
  const hit = mapFind(mapSel);
  if (hit && hit.kind === "rack") return hit.o;
  const b = mapSelBox();
  if (b) return L.racks.find((r) => r.id === mapBoxRoot(L, b).rack) || null;
  return L.racks.find((r) => r.id === mapLastRack) || null;
}
// размер коробки детали со «Склада»: dims = [длина (вглубь), ширина (спереди), высота], мм
function mapPartSize(p) { const a = p && p.dims; return Array.isArray(a) && a.length === 3 && a.every((n) => n > 0) ? { w: a[1], d: a[0], h: a[2] } : null; }
function mapBoxAdd(typeId, part, opt) {
  const L = mapLayout(), r = mapFrontRack(L); if (!r) return;
  let ok = true;
  mapEdit(() => {
    const shelf = mapClamp(mapShelfSel, 0, r.shelves.length - 1);
    const b = { id: mapUid(), t: typeId, rack: r.id, shelf, x: 0, y: 0, on: null, rot: 0, items: [] };
    if (typeId === "carton") { b.size = Object.assign({ w: MAP_CARTON.w, d: MAP_CARTON.d, h: MAP_CARTON.h }, mapData.lastCarton || {}, mapPartSize(part) || {}); mapFold.box = !part; }
    if (opt && opt.size && typeId === "carton") b.size = Object.assign({}, opt.size);
    if (part) b.items = [{ code: part.code || "", name: part.name || "", qty: part.box || 0 }];
    if (part && opt && opt.qty !== "" && opt.qty != null) b.items[0].qty = Math.max(0, +opt.qty || 0);
    ok = mapPlaceBox(L, r, shelf, b);
    L.boxes.push(b); mapSel = b.id; mapShelfSel = shelf;
  });
  mapSetView("front");   // новый ящик — сразу вид спереди
  if (!ok) alert("На полке нет места — ящик поставлен в левый угол, он подсвечен красным. Передвиньте его или выберите другую полку.");
}
// Ещё такой же ящик сверху на стопку
function mapBoxStack() {
  const L = mapLayout(), b = mapSelBox(); if (!b) return;
  mapEdit(() => {
    const top = mapBoxTop(L, b), p = mapBoxPos(L, top);
    const nb = { id: mapUid(), t: b.t, rack: p.rack, shelf: p.shelf, x: p.x, y: p.y, on: top.id, rot: b.rot || 0, tilt: b.tilt || undefined, items: [] };
    if (b.size) nb.size = Object.assign({}, b.size);
    nb.items = JSON.parse(JSON.stringify(b.items)); if (b.label) nb.label = b.label;   // такой же: с той же деталью и количеством
    L.boxes.push(nb); mapSel = nb.id;
  });
}
function mapBoxCopy() {
  const L = mapLayout(), b = mapSelBox(); if (!b) return;
  const r = L.racks.find((x) => x.id === mapBoxPos(L, b).rack); if (!r) return;
  mapEdit(() => {
    const nb = { id: mapUid(), t: b.t, rack: r.id, shelf: 0, x: 0, y: 0, on: null, rot: b.rot || 0, tilt: b.tilt || undefined, items: [] };
    if (b.size) nb.size = Object.assign({}, b.size);
    nb.items = JSON.parse(JSON.stringify(b.items)); if (b.label) nb.label = b.label;   // такой же: с той же деталью и количеством
    mapPlaceBox(L, r, mapBoxPos(L, b).shelf, nb); L.boxes.push(nb); mapSel = nb.id;
  });
}
function mapBoxDelete() {
  const L = mapLayout(), b = mapSelBox(); if (!b) return;
  if (b.items.length && !confirm("Удалить ящик " + mapBoxAddr(L, b) + " с деталями?")) return;
  mapEdit(() => {
    const above = mapBoxAbove(L, b);
    if (above) {   // верхние опускаются на его место
      if (b.on) above.on = b.on;
      else { const p = mapBoxPos(L, b); Object.assign(above, { rack: p.rack, shelf: p.shelf, x: p.x, y: p.y, on: null }); }
    }
    L.boxes = L.boxes.filter((x) => x !== b); mapSel = null;
  });
}
// Поворот ящика: "rot" — на 90° вокруг вертикали, "tilt" — коробку на бок / лёжа / снова стоя.
// Стоящий на полке встаёт на ближайшее свободное место; если повёрнутый не помещается — не поворачиваем.
function mapBoxRotate(kind) {
  const L = mapLayout(), b = mapSelBox(); if (!b) return;
  if (kind === "tilt" && b.t !== "carton") return;
  const old = { rot: b.rot || 0, tilt: b.tilt || 0, x: b.x };
  // стоящий на полке и зажатый соседями: положение, которое не влезает, пропускаем (0° → 180°, если 90° не встаёт)
  let ok = false;
  for (let i = 0; i < (kind === "tilt" ? 2 : 3) && !ok; i++) {
    if (kind === "tilt") b.tilt = ((b.tilt || 0) + 1) % 3; else b.rot = ((b.rot || 0) + 1) % 4;   // 0°, 90°, 180°, 270°
    if (!b.tilt) delete b.tilt;
    b.x = old.x; ok = true;
    if (!b.on) {
      const r = L.racks.find((x) => x.id === b.rack), x = r ? mapBoxFreeX(L, b, r, b.shelf, b.y, old.x) : null;
      if (x === null) ok = false; else b.x = x;
    }
  }
  const now = { rot: b.rot || 0, tilt: b.tilt || 0, x: b.x };
  b.rot = old.rot; b.x = old.x; if (old.tilt) b.tilt = old.tilt; else delete b.tilt;
  if (!ok) { mapSetStatus("Не помещается — рядом нет места"); return; }
  mapEdit(() => { b.rot = now.rot; b.x = now.x; if (now.tilt) b.tilt = now.tilt; else delete b.tilt; });
}
// Стрелки: влево/вправо — сдвиг стопки, вверх/вниз — на полку выше/ниже
function mapBoxMove(dx, dShelf) {
  const L = mapLayout(), b = mapSelBox(); if (!b) return;
  const root = mapBoxRoot(L, b), r = L.racks.find((x) => x.id === root.rack); if (!r) return;
  mapEdit(() => {
    if (dx) { const x = mapBoxFreeX(L, root, r, root.shelf, root.y, root.x + dx); if (x !== null) root.x = x; }
    if (dShelf) {
      const sh = mapClamp(root.shelf + dShelf, 0, r.shelves.length - 1), x = mapBoxFreeX(L, root, r, sh, root.y, root.x);
      if (x !== null) { root.shelf = sh; root.x = x; mapShelfSel = sh; }
    }
  });
}
function mapTypeAdd() {
  mapEdit(() => { mapData.types.push({ id: mapUid(), name: "Ящик " + (mapData.types.length + 1), color: "#8A8F98", w: 300, d: 400, h: 200 }); });
}
function mapTypeDelete(id) {
  const used = mapData.layouts.some((L) => L.boxes.some((b) => b.t === id));
  if (used) { alert("Этот тип стоит на полках — сначала уберите такие ящики."); return; }
  if (mapData.types.length < 2) return;
  mapEdit(() => { mapData.types = mapData.types.filter((t) => t.id !== id); });
}
function mapPartLabel(it) { return it.code ? it.code + " — " + (it.name || "") : it.name || ""; }
function mapFindPart(v) {
  v = String(v || "").trim(); if (!v) return null;
  const code = v.split(" — ")[0].trim().toLowerCase();
  const all = (warehouse.parts || []).concat(warehouse.consumables || []);
  return all.find((p) => mapPartLabel(p).toLowerCase() === v.toLowerCase()) || all.find((p) => String(p.code || "").toLowerCase() === code) || null;
}
function mapApplyBoxField(el) {
  const k = el.dataset.k, L = mapLayout(), b = mapSelBox();
  mapEdit(() => {
    if (k.startsWith("type.")) {
      const t = mapData.types.find((x) => x.id === el.dataset.t); if (!t) return;
      const f = k.slice(5);
      if (f === "name") { const n = el.value.trim(); if (n) t.name = n; return; }
      if (f === "color") { if (/^#[0-9a-f]{6}$/i.test(el.value)) t.color = el.value; return; }
      const v = mapNum(el.value, null); if (v !== null) t[f] = mapClamp(v, 20, 3000);
      return;
    }
    if (!b) return;
    if (k === "box.t") {
      if (el.value === "carton" && b.t !== "carton") { const t = mapType(b.t); b.size = { w: t.w, d: t.d, h: t.h }; b.t = "carton"; mapFold.box = true; }
      else if (mapData.types.some((t) => t.id === el.value)) { b.t = el.value; delete b.size; }
      return;
    }
    if (k === "box.w" || k === "box.d" || k === "box.h") {
      const v = mapNum(el.value, null); if (v === null || b.t !== "carton") return;
      b.size = Object.assign({ w: MAP_CARTON.w, d: MAP_CARTON.d, h: MAP_CARTON.h }, b.size || {});
      b.size[k.slice(4)] = mapClamp(v, 20, 3000);
      mapData.lastCarton = Object.assign({}, b.size);
      return;
    }
    if (k === "box.label") {   // своё название; пусто или как у детали — берётся название детали
      const v = el.value.trim(), it = b.items.find((x) => x.name || x.code), auto = it ? (it.name || it.code) : "";
      if (v && v !== auto) b.label = v; else delete b.label;
      return;
    }
    if (k === "box.x" || k === "box.y") {
      const v = mapNum(el.value, null); if (v === null) return;
      const root = mapBoxRoot(L, b);
      // не дальше полки (сзади — сетка/стена) и не внутрь соседей: упирается вплотную
      const r = L.racks.find((x) => x.id === root.rack); if (!r) return;
      const D = mapBoxDims(root), minY = Math.max(mapMinY(r, D), -Math.floor(D.d * MAP_OVERHANG)), maxY = mapMaxY(r, D);
      if (k === "box.y") {
        const want = mapClamp(v, minY, maxY), st = want > root.y ? -10 : 10;
        for (let y = want; st < 0 ? y >= root.y : y <= root.y; y += st) {
          if (mapBoxFreeX(L, root, r, root.shelf, y, root.x) === root.x) { root.y = y; break; }
        }
      } else {
        const x = mapBoxFreeX(L, root, r, root.shelf, root.y, Math.max(0, v));
        if (x !== null) root.x = x;
      }
      return;
    }
    const i = +el.dataset.i;
    if (k === "item.part") {
      const v = el.value.trim();
      if (!v) { b.items.splice(i, 1); return; }
      const p = mapFindPart(v);
      const it = b.items[i] || { qty: 0 };
      if (p) {
        it.code = p.code || ""; it.name = p.name || "";
        if (b.t === "carton" && !(it.qty > 0) && p.box) it.qty = p.box;                          // количество — «В коробке» со «Склада»
        if (b.t === "carton" && i === 0 && mapPartSize(p)) b.size = mapPartSize(p);                // размер — «Размер Д/Ш/В»
      } else { it.code = ""; it.name = v; }
      b.items[i] = it;
      b.items = b.items.filter(Boolean).slice(0, 3);
      return;
    }
    if (k === "item.qty" && b.items[i]) { const v = mapNum(el.value, 0); b.items[i].qty = Math.max(0, v); }
  });
}
function mapSetPane(front) {
  mapFrontView = !!front;
  document.getElementById("viewMap").classList.toggle("front-on", mapFrontView);
  document.getElementById("map3d").hidden = mapFrontView;
  document.getElementById("mapFront").toggleAttribute("hidden", !mapFrontView);   // у svg нет свойства hidden — только атрибут
  if (mapData) mapRenderFront(mapLayout());
}
// внутри ящика спереди — «куча» цветом деталей
function mapFrontFill(b, x, y, w, h) {
  const cs = mapPileColors(b), r = h * 0.8, base = y + h;
  let d = `M${x} ${base}`;
  const n = 7;
  for (let i = 0; i <= n; i++) { const px = x + (w * i) / n, k = 1 - Math.abs(i / n - 0.5) * 1.4, py = base - r * Math.max(0.15, k) - ((i * 37) % 5) * h * 0.02; d += `L${px} ${py}`; }
  d += `L${x + w} ${base}Z`;
  const dots = [0.18, 0.36, 0.52, 0.68, 0.84].map((f, i) => `<circle cx="${x + w * f}" cy="${base - r * (0.25 + (i % 2) * 0.25)}" r="${h * 0.13}" style="fill:${cs[(i + 1) % cs.length]}"/>`).join("");
  return `<g class="mf-pile"><path d="${d}" style="fill:${cs[0]}"/>${dots}</g>`;
}
function mapRenderFront(L) {
  const svg = document.getElementById("mapFront");
  if (!svg || svg.hasAttribute("hidden")) return;
  const r = mapFrontRack(L);
  if (!r) {
    svg.setAttribute("viewBox", "0 0 1000 400");
    svg.innerHTML = `<text class="mf-empty" x="500" y="200" text-anchor="middle">Выберите стеллаж на плане</text>`;
    return;
  }
  const top = Math.max(r.h, ...r.shelves.map((z, i) => z + mapShelfGap(L, r, i))), W = r.w;
  svg.setAttribute("viewBox", `${-260} ${-(top + 260)} ${W + 420} ${top + 420}`);
  const out = [], shelf = mapClamp(mapShelfSel, 0, r.shelves.length - 1);
  out.push(`<line class="mf-floor" x1="-200" y1="0" x2="${W + 200}" y2="0"/>`);
  // полки: зона над полкой — щелчок выбирает полку
  r.shelves.forEach((z, i) => {
    const gap = mapShelfGap(L, r, i);
    out.push(`<rect class="mf-zone${i === shelf ? " on" : ""}" data-shelf="${i}" x="${MAP_POST}" y="${-(z + gap)}" width="${mapInnerW(r)}" height="${gap}"/>`);
    out.push(`<rect class="mf-beam" x="${MAP_POST}" y="${-z}" width="${mapInnerW(r)}" height="${MAP_BEAM}"/>`);
    out.push(`<text class="mf-num${i === shelf ? " on" : ""}" x="-60" y="${-z + 20}" text-anchor="end">${i + 1}</text>`);
  });
  out.push(`<rect class="mf-post" x="0" y="${-r.h}" width="${MAP_POST}" height="${r.h}"/><rect class="mf-post" x="${W - MAP_POST}" y="${-r.h}" width="${MAP_POST}" height="${r.h}"/>`);
  // ящики: дальние ряды — бледнее, ближние поверх
  const bad = mapBoxProblems(L);
  const list = L.boxes.map((b) => ({ b, p: mapBoxPos(L, b) })).filter((x) => x.p.rack === r.id && r.shelves[x.p.shelf] !== undefined)
    .sort((a, c) => c.p.y - a.p.y || a.p.base - c.p.base);
  list.forEach(({ b, p }) => {
    const D = mapBoxDims(b), t = mapBoxType(b), z = r.shelves[p.shelf];
    const x = MAP_POST + p.x, y = -(z + p.base + D.h), back = p.y > 0;
    const txt = mapBoxLabel(b);
    const qty = b.items.length ? b.items.reduce((s, it) => s + (it.qty || 0), 0) : "";
    const fs = Math.max(40, Math.min(70, D.w / 7));
    out.push(`<g class="mf-box${mapIsSel(b.id) ? " sel" : ""}${bad.has(b.id) ? " bad" : ""}${back ? " back" : ""}" data-box="${b.id}">` +
      `<rect x="${x}" y="${y}" width="${D.w}" height="${D.h}" rx="12" style="fill:${t.color}"/>` +
      (b.t === "carton" ? `<path class="mf-tape" d="M${x + D.w / 2} ${y}v${D.h}"/>` : (b.rot ? `<rect class="mf-lip" x="${x}" y="${y}" width="${D.w}" height="${D.h * 0.12}"/>` :
        `<rect class="mf-in" x="${x + D.w * 0.06}" y="${y + D.h * 0.04}" width="${D.w * 0.88}" height="${D.h * 0.46}"/>` +
        (txt ? mapFrontFill(b, x + D.w * 0.06, y + D.h * 0.04, D.w * 0.88, D.h * 0.46) : "") +
        `<rect class="mf-lip" x="${x + D.w * 0.22}" y="${y + D.h * 0.58}" width="${D.w * 0.56}" height="${D.h * 0.3}" rx="6"/>`)) +
      (txt ? (() => {   // название — до 3 строк по ширине ящика
        const lh = fs * 1.05, nmax = b.t === "carton" ? Math.max(1, Math.min(3, Math.floor(D.h * 0.5 / lh))) : 2;
        const ls = mapWrap(txt, Math.max(6, Math.floor(D.w * 0.92 / (fs * 0.56))), nmax);
        const y0 = (b.t === "carton" ? y + D.h * 0.34 : y + D.h * 0.27) - (ls.length - 1) * lh / 2 + fs * 0.35;
        return `<text class="mf-name" x="${x + D.w / 2}" y="${y0}" text-anchor="middle" font-size="${fs}">${ls.map((l, i) => `<tspan x="${x + D.w / 2}" dy="${i ? lh : 0}">${escapeHtml(l)}</tspan>`).join("")}<title>${escapeHtml(txt)}</title></text>`;
      })() : "") +
      (qty !== "" ? `<text x="${x + D.w / 2}" y="${y + D.h * 0.75}" text-anchor="middle" font-size="${fs}" class="mf-qty">${qty} шт</text>` : "") +
      `</g>`);
  });
  svg.innerHTML = out.join("");
  mapFrontGhost();   // ящик, который сейчас тащим, — за курсором
}
// Мышь/палец в виде спереди: щелчок по полке — выбрать полку; ящик — тащить (со всем, что на нём стоит).
// Отпустили над другим ящиком (выше его середины) — встаёт на него сверху.
let mapFDrag = null;
function mapFrontDown(e) {
  if (e.button !== 0) return;
  const L = mapLayout(), r = mapFrontRack(L); if (!r) return;
  const g = e.target.closest("[data-box]");
  if (!g) {
    const z = e.target.closest("[data-shelf]");
    if (z) { mapShelfSel = +z.dataset.shelf; if (mapSelBox()) mapSel = r.id; mapRender(); }
    return;
  }
  const b = mapBoxById(L, g.dataset.box); if (!b) return;
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); mapToggleSel(b.id); return; }
  if (e.pointerType === "touch") { mapShelfSel = mapBoxPos(L, b).shelf; if (mapSel !== b.id) { mapSel = b.id; mapRender(); } return; }
  e.preventDefault();
  const pt = mapSvgPoint(e.currentTarget, e), p = mapBoxPos(L, b);
  mapFDrag = { id: b.id, dx: 0, dy: 0, before: JSON.stringify(mapData), moved: false, sx: pt.x, sy: pt.y };
  mapShelfSel = p.shelf;
  if (mapSel !== b.id) { mapSel = b.id; mapRender(); }
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
}
function mapFrontShelfAt(r, z) { let s = 0; r.shelves.forEach((sz, i) => { if (z >= sz - 20) s = i; }); return s; }
// Перенос мышью на виде спереди: пока тянем — ящик (со всеми, кто стоит на нём) едет за курсором как есть;
// отпустили — над стопкой встаёт на неё сверху, иначе — на полку вплотную к соседям; некуда — остаётся на месте
function mapFrontGhost() {
  if (!mapFDrag || !mapFDrag.moved) return;
  const L = mapLayout(), b = mapBoxById(L, mapFDrag.id); if (!b) return;
  mapBoxChain(L, b).forEach((o) => {
    const g = document.querySelector(`#mapFront [data-box="${o.id}"]`);
    if (g) { g.setAttribute("transform", `translate(${mapFDrag.dx} ${mapFDrag.dy})`); g.classList.add("drag"); g.parentNode.appendChild(g); }
  });
}
function mapFrontMove(e) {
  if (!mapFDrag) return;
  const pt = mapSvgPoint(e.currentTarget, e);
  if (!mapFDrag.moved && Math.hypot(pt.x - mapFDrag.sx, pt.y - mapFDrag.sy) < 30) return;
  mapFDrag.moved = true;
  mapFDrag.dx = pt.x - mapFDrag.sx; mapFDrag.dy = pt.y - mapFDrag.sy;
  mapFrontGhost();
}
function mapFrontUp(e) {
  if (!mapFDrag) return;
  const d = mapFDrag; mapFDrag = null;
  const L = mapLayout(), b = mapBoxById(L, d.id), r = mapFrontRack(L);
  if (d.moved && b && r) {
    const p = mapBoxPos(L, b), D = mapBoxDims(b), chain = mapBoxChain(L, b);
    const gx = p.x + d.dx, gz = r.shelves[p.shelf] + p.base - d.dy;   // где теперь левый нижний угол ящика, мм
    const sh = mapFrontShelfAt(r, gz + 60), cx = gx + D.w / 2;
    const under = mapBoxesOn(L, r.id, sh).filter((o) => !o.on && !chain.includes(o) && cx >= o.x && cx <= o.x + mapBoxDims(o).w)
      .sort((a, c) => a.y - c.y)[0];
    if (under) {
      const top = mapBoxTop(L, under);
      if (!chain.includes(top)) Object.assign(b, { on: top.id, rack: r.id, shelf: sh, x: under.x, y: under.y });
    } else {
      const x = mapBoxFreeX(L, b, r, sh, p.y, Math.round(gx / 10) * 10);
      if (x !== null) Object.assign(b, { on: null, rack: r.id, shelf: sh, x, y: p.y });
    }
    mapShelfSel = mapBoxPos(L, b).shelf;
  }
  if (d.moved && JSON.stringify(mapData) !== d.before) {
    mapUndo.push(d.before); if (mapUndo.length > 100) mapUndo.shift();
    mapRedo = []; mapTouched();
  }
  mapRender();
}
// Для 3D: где стоит каждый ящик (в мм относительно стеллажа)
// Наполненный ящик: цвета «кучи» по деталям (сталь, чёрный пластик, латунь, серебро…) и фото первой детали со «Склада»
const MAP_PILE = ["#8C9096", "#3A3D42", "#C9A64B", "#B8BCC2", "#6E7F95", "#A0735A", "#5E6B5A"];
function mapPileColors(b) {
  return b.items.filter((it) => it.code || it.name).map((it) => {
    let h = 0; for (const ch of String(it.code || it.name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return MAP_PILE[h % MAP_PILE.length];
  });
}
// Надпись ящика: своё «Наименование» (b.label) или название первой детали
function mapBoxLabel(b) { const it = b.items.find((x) => x.name || x.code); return (b.label || (it ? it.name || it.code : "") || "").trim(); }
// Перенос по словам: не больше n строк по m знаков, лишнее — «…»
function mapWrap(t, m, n) {
  const words = String(t).split(/\s+/).filter(Boolean), out = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w; else if ((cur + " " + w).length <= m) cur += " " + w; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  const lines = out.slice(0, n).map((l) => (l.length > m ? l.slice(0, m - 1) + "…" : l));
  if (out.length > n) lines[n - 1] = lines[n - 1].replace(/…?$/, "").slice(0, m - 1) + "…";
  return lines;
}
function mapBoxes3d(L) {
  const bad = mapBoxProblems(L);
  return L.boxes.map((b) => {
    const p = mapBoxPos(L, b), D = mapBoxDims(b), r = L.racks.find((x) => x.id === p.rack);
    if (!r || r.shelves[p.shelf] === undefined) return null;
    return { id: b.id, rack: r.id, shelf: p.shelf, x: p.x, y: p.y, z: r.shelves[p.shelf] + p.base, w: D.w, d: D.d, h: D.h, color: mapBoxType(b).color, bad: bad.has(b.id),
      kind: b.t === "carton" ? "carton" : "bin", rot: b.rot || 0, fill: mapPileColors(b), label: mapBoxLabel(b),
      tilt: b.t === "carton" ? b.tilt || 0 : 0, base: (({ w, d, h }) => ({ w, d, h }))(mapBoxType(b)) };
  }).filter(Boolean);
}
function mapTypesHtml() {
  let h = mapFoldOpen("types", "Типы ящиков", mapData.types.length);
  h += `<div class="map-type map-type-h"><span></span><span></span><span>Шир.</span><span>Глуб.</span><span>Выс.</span><span></span></div>`;
  h += mapData.types.map((t) => `<div class="map-type"><input type="color" data-k="type.color" data-t="${t.id}" value="${t.color}" title="Цвет">` +
    `<input type="text" data-k="type.name" data-t="${t.id}" value="${escapeHtml(t.name)}">` +
    ["w", "d", "h"].map((f) => `<input type="number" data-k="type.${f}" data-t="${t.id}" value="${t[f]}" step="10" inputmode="numeric">`).join("") +
    `<button type="button" class="map-x" data-act="deltype" data-t="${t.id}" title="Удалить тип">×</button></div>`).join("");
  h += `<div class="map-btns"><button type="button" class="util" data-act="addtype">+ Тип</button></div></details>`;
  return h;
}
function mapFoldOpen(key, title, val) {
  return `<details class="map-fold" data-fold="${key}"${mapFold[key] ? " open" : ""}><summary>${title}${val != null ? `<span class="map-fold-v">${val}</span>` : ""}</summary>`;
}
// Ящики стеллажа: сначала полка, потом «+ Ящик» или «+ Коробка» — под кнопкой раскрываются деталь, количество
// (у коробки — ещё размер) и чем ставить. Деталь подставляет из «Склада» количество «В коробке» и «Размер Д/Ш/В».
function mapRackBoxesHtml(L, r) {
  const shelf = mapClamp(mapShelfSel, 0, r.shelves.length - 1), n = L.boxes.filter((b) => mapBoxRoot(L, b).rack === r.id).length;
  let h = `<div class="map-h">Ящики${n ? ` <span class="map-sub">${n}</span>` : ""}</div>`;
  h += `<div class="map-seg map-shelfsel"><span>Полка</span>${r.shelves.map((z, i) => `<button type="button" data-shelfsel="${i}"${i === shelf ? ' class="on" aria-pressed="true"' : ""}>${i + 1}</button>`).join("")}</div>`;
  h += `<div class="map-seg map-adds">${[["bin", "+ Ящик"], ["carton", "+ Коробка"]].map(([k, t]) => `<button type="button" data-add="${k}"${mapAddOpen === k ? ' class="on" aria-pressed="true"' : ""}>${t}</button>`).join("")}</div>`;
  if (mapAddOpen) {
    mapPartsDatalist();
    const A = mapAdd, part = A.part ? mapPartLabel(A.part) : "";
    h += `<div class="map-addform">`;
    h += `<label class="map-f map-addpart"><span>Деталь</span><input type="text" list="mapPartsList" data-k="add.part" value="${escapeHtml(part)}" placeholder="код или название" autocomplete="off"></label>`;
    if (A.part) h += `<label class="map-f"><span>Количество, шт</span><input type="number" data-k="add.qty" value="${A.qty === "" ? "" : A.qty}" min="0" step="1" inputmode="numeric" placeholder="—"></label>`;
    if (mapAddOpen === "carton") {
      const z = mapAddSize();
      h += mapField("Ширина спереди", "add.w", z.w).replace('step="50"', 'step="10"') + mapField("Глубина", "add.d", z.d).replace('step="50"', 'step="10"') + mapField("Высота", "add.h", z.h).replace('step="50"', 'step="10"');
      h += `<div class="map-btns"><button type="button" class="map-addbox map-go" data-addbox="carton"><i style="background:${MAP_CARTON.color}"></i>Поставить на полку ${shelf + 1}</button></div>`;
    } else {
      const t = mapBoxType({ t: mapRackBin(r) });
      h += `<div class="map-btns"><button type="button" class="map-addbox map-go" data-addbox="${t.id}"><i style="background:${t.color}"></i>Поставить на полку ${shelf + 1}</button></div>`;
    }
    h += `</div>`;
  }
  return h;
}
// Черновик добавления: деталь, количество и размер коробки (остаётся, чтобы ставить ещё такие же)
let mapAddOpen = null, mapTab = null;
const mapAdd = { part: null, qty: "", size: null };
function mapAddSize() { return Object.assign({ w: MAP_CARTON.w, d: MAP_CARTON.d, h: MAP_CARTON.h }, mapData.lastCarton || {}, mapAdd.size || {}); }
function mapPartsDatalist() {
  const dl = document.getElementById("mapPartsList"); if (!dl) return;
  const all = (warehouse.parts || []).concat(warehouse.consumables || []);
  // в конце строки — модели самоката (подпись справа в списке; в поле подставляется только «код — название»)
  const html = all.map((p) => {
    const m = typeof modelsOf === "function" ? modelsOf(p).map((x) => x.replace(/^YGW\s*/i, "")).join(", ") : "";
    return `<option value="${escapeHtml(mapPartLabel(p))}"${m ? ` label="${escapeHtml(m)}"` : ""}></option>`;
  }).join("");
  if (dl._html !== html) { dl.innerHTML = html; dl._html = html; }
}
const MAP_CLOSE = `<button type="button" class="map-close" data-act="desel" title="Закрыть (Esc)" aria-label="Закрыть">×</button>`;
// Цвет ящиков стеллажа по умолчанию (новые ящики на нём — этого цвета, без вопроса)
function mapRackBin(r) { const id = r && r.bin; return mapData.types.some((t) => t.id === id) ? id : (mapData.types.find((t) => t.id === "green") || mapData.types[0]).id; }
function mapColorDots(cur, attr) {
  return mapData.types.map((t) => `<button type="button" class="map-cdot${t.id === cur ? " on" : ""}" ${attr}="${t.id}" title="${escapeHtml(t.name)}" aria-label="${escapeHtml(t.name)}"><i style="background:${t.color}"></i></button>`).join("");
}
let mapItemMore = null;   // в ящике уже есть деталь — пустая строка для ещё одной только по «+ Деталь»: { id, n }
function mapBoxSideHtml(L, b) {
  mapPartsDatalist();
  const p = mapBoxPos(L, b), D = mapBoxDims(b), prob = mapBoxProblems(L).get(b.id);
  const T = mapBoxType(b), carton = b.t === "carton";
  let h = `<div class="map-title"><i class="map-dot" style="background:${T.color}"></i><span class="map-title-t">${carton ? "Коробка" : "Ящик"} ${escapeHtml(mapBoxAddr(L, b))}</span>${MAP_CLOSE}</div>`;
  const nSel = mapSelBoxes().length;
  if (nSel > 1) h += `<div class="map-multi">Выделено: ${nSel} · Ctrl+C — копировать, Ctrl+V — вставить рядом, Delete — удалить</div>`;
  // цвет ящика — прямо здесь; поворот — значками
  h += `<div class="map-boxbar">` + (carton ? "" : `<div class="map-cdots">${mapColorDots(b.t, "data-boxcolor")}</div>`) +
    `<span class="map-sub map-dims">${D.w}×${D.d}×${D.h}</span>` +
    `<button type="button" class="util map-ico" data-act="rot" title="Повернуть вокруг вертикали (R)">↻ ${(b.rot || 0) * 90}°</button>` +
    (carton ? `<button type="button" class="util map-ico" data-act="tilt" title="Положить на бок (T)">⤾ ${["На бок", "Лёжа", "Стоя"][b.tilt || 0]}</button>` : "") + `</div>`;
  h += mapFoldOpen("box", "Размер и положение");
  if (carton) h += mapField("Ширина", "box.w", T.w).replace('step="50"', 'step="10"') + mapField("Глубина, мм", "box.d", T.d).replace('step="50"', 'step="10"') + mapField("Высота, мм", "box.h", T.h).replace('step="50"', 'step="10"');
  if (!b.on) h += mapField("От левой стойки", "box.x", p.x).replace('step="50"', 'step="10"') + mapField("Вглубь", "box.y", p.y).replace('step="50"', 'step="10"');
  else h += `<div class="map-hint">Ярус ${mapBoxChain(L, mapBoxRoot(L, b)).indexOf(b) + 1}</div>`;
  h += `<label class="map-f"><span>Тип</span><select data-k="box.t">${mapData.types.map((t) => `<option value="${t.id}"${t.id === b.t ? " selected" : ""}>${escapeHtml(t.name)}</option>`).join("")}<option value="carton"${carton ? " selected" : ""}>Коробка</option></select></label>`;
  h += `</details>`;
  h += `<div class="map-h">Содержимое</div>`;
  const rows = b.items.slice(0, 3), more = !!mapItemMore && mapItemMore.id === b.id && mapItemMore.n === b.items.length;
  if (!rows.length || (more && rows.length < 3)) rows.push({ code: "", name: "", qty: "" });
  h += rows.map((it, i) => {
    const info = it.code && typeof oneCInfoFor === "function" ? oneCInfoFor(it.code, it) : null;
    return `<div class="map-item"><input type="text" list="mapPartsList" data-k="item.part" data-i="${i}" value="${escapeHtml(mapPartLabel(it))}" placeholder="код или название">` +
      `<input type="number" data-k="item.qty" data-i="${i}" value="${it.qty === "" ? "" : it.qty}" placeholder="шт" min="0" step="1" inputmode="numeric"${it.code || it.name ? "" : " disabled"}>` +
      (it.code || it.name ? `<button type="button" class="map-x" data-act="delitem" data-i="${i}" title="Убрать">×</button>` : "") +
      (info ? `<div class="map-sub map-1c">1С: ${info.qty} шт</div>` : "") + `</div>`;
  }).join("");
  if (b.items.length && b.items.length < 3 && !more) h += `<button type="button" class="map-link" data-act="moreitem">+ Деталь</button>`;
  h += `<label class="map-f map-label"><span>Название</span><input type="text" data-k="box.label" value="${escapeHtml(mapBoxLabel(b))}" placeholder="как у детали" autocomplete="off"></label>`;
  if (prob) h += `<div class="map-hint map-warn">${prob[0].toUpperCase() + prob.slice(1)}</div>`;
  // «Добавить» — выпадает: ящик (цвет — по стеллажу), коробка, такой же сверху / рядом
  h += `<div class="map-btns"><details class="map-menu"><summary class="util">Добавить</summary><div class="map-menu-list">` +
    `<button type="button" data-act="addbin"><i style="background:${mapBoxType({ t: mapRackBin(L.racks.find((r) => r.id === p.rack)) }).color}"></i>Ящик</button>` +
    `<button type="button" data-act="addcarton"><i style="background:${MAP_CARTON.color}"></i>Коробка</button>` +
    `<hr><button type="button" data-act="stack">Такой же сверху</button><button type="button" data-act="dup">Такой же рядом</button></div></details>` +
    `<button type="button" class="util map-del" data-act="del">Удалить</button></div>`;
  return h;
}

/* ---------- стрелки (для телефона; на ПК — те же клавиши) ---------- */
let mapPadBig = false;                    // шаг: 5 см или 50 см (у ящика — 1 и 10 см)
function mapRenderPad(L) {
  const pad = document.getElementById("mapPad"); if (!pad) return;
  const hit = mapFind(mapSel), b = mapSelBox();
  pad.hidden = (!hit || mapLocked(hit.kind, L)) && !b;
  document.getElementById("viewMap").classList.toggle("pad-on", !pad.hidden);
  if (pad.hidden) return;
  document.getElementById("mapPadName").textContent = b ? "Ящик " + mapBoxAddr(L, b) : (hit.kind === "rack" ? "Стеллаж " : "Паллета ") + hit.o.name;
  document.getElementById("mapPadStep").textContent = b ? (mapPadBig ? "10 см" : "1 см") : (mapPadBig ? "50 см" : "5 см");
}
function mapPadPress(mv) {
  if (mv === "step") { mapPadBig = !mapPadBig; mapRenderPad(mapLayout()); return; }
  if (mv === "done") { mapSel = null; mapRender(); return; }
  if (mv === "rot") { mapRotate(); return; }
  const st = mapPadBig ? 500 : MAP_GRID;
  const d = { l: [-st, 0], r: [st, 0], u: [0, -st], d: [0, st] }[mv];
  if (d) mapMoveBy(d[0], d[1]);
}
function mapMenusClose() { ["mapAddPanel", "mapMorePanel"].forEach((id) => document.getElementById(id).classList.remove("open")); }
/* Вид карты — один большой: «План», «3D» или «Спереди» (запоминается на устройстве) */
function mapSetView(v, quiet) {
  if (!["plan", "3d", "front"].includes(v)) v = "plan";
  const el = document.getElementById("viewMap");
  el.dataset.view = v;
  document.querySelectorAll("#mapViewSeg [data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  try { localStorage.setItem("sklad2_map_view", v); } catch (e) {}
  if (v !== "plan") mapSetPane(v === "front");
  if (!quiet && mapData) mapRender();
}

/* ---------- 3D (лениво: three.js ~700 КБ грузится только при открытии карты) ---------- */
function mapEnsure3d() {
  if (map3d || map3dLoading) return map3dLoading;
  const box = document.getElementById("map3d");
  // тот же ?v=, что у map.js — обновление файлов доходит сразу
  const me = document.querySelector('script[src*="js/map.js"]');
  const src = me ? me.src.replace("js/map.js", "js/map3d.js") : new URL("js/map3d.js", document.baseURI).href;
  map3dLoading = import(src).then((m) => {
    map3d = m.create(box, {
      onPick: (id, ctrl) => { if (ctrl && id) { mapToggleSel(id); return; } mapSel = id; mapMulti.clear(); mapRender(); },
      // стеллаж, паллету, ящик и коробку можно тащить прямо в 3D
      drag: {
        start: (id, touch, ctrl) => {
          if (touch || ctrl) return null;   // Ctrl/⌘ — выделение, не перенос   // пальцем не тащим — только выбор, двигают стрелками
          const bx = mapBoxById(mapLayout(), id);
          if (bx) {   // ящик/коробка — по полкам и стеллажам, или на другой ящик
            mapDrag = { id, box: true, before: JSON.stringify(mapData), moved: false };
            mapShelfSel = mapBoxPos(mapLayout(), bx).shelf;
            if (mapSel !== id) { mapSel = id; mapRender(); }
            return { box: true, rack: mapBoxPos(mapLayout(), bx).rack, exclude: mapBoxChain(mapLayout(), bx).map((x) => x.id) };
          }
          const hit = mapFind(id); if (!hit || mapLocked(hit.kind)) return null;   // закреплённые — только выбрать
          mapDrag = { id, dx: 0, dy: 0, before: JSON.stringify(mapData), moved: false };
          if (mapSel !== id) { mapSel = id; mapRender(); }
          return { x: hit.o.x, y: hit.o.y };
        },
        move: (id, x, y) => { const hit = mapFind(id); if (hit && mapDrag) mapDragTo(hit, x, y); },
        boxResolve: (id, t) => { const L = mapLayout(), b = mapBoxById(L, id); return b ? mapBoxResolve(L, b, t) : null; },
        boxDrop: (id, t) => mapBoxDrop(id, t),
        boxAt: (id) => { const L = mapLayout(), b = mapBoxById(L, id); if (!b) return null; const p = mapBoxPos(L, b), r = L.racks.find((x) => x.id === p.rack), D = mapBoxDims(b);
          return r ? { rack: r.id, shelf: p.shelf, z: r.shelves[p.shelf] + p.base, x: p.x, y: p.y, w: D.w, d: D.d } : null; },
        end: () => mapPlanUp()
      }
    });
    map3d.update(mapLayout(), mapSelIds(), mapBoxes3d(mapLayout()), mapDims3d(mapLayout()), mapLayer);
    return map3d;
  }).catch((err) => {
    console.error("3D не загрузилось:", err);
    box.innerHTML = '<div class="map-hint" style="padding:16px">3D не загрузилось. План работает.</div>';
    map3dLoading = null;
  });
  return map3dLoading;
}

/* ---------- обработчики ---------- */
(function mapInit() {
  const plan = document.getElementById("mapPlan");
  if (!plan) return;
  plan.addEventListener("pointerdown", mapPlanDown);
  plan.addEventListener("pointermove", mapPlanMove);
  plan.addEventListener("pointerup", mapPlanUp);
  plan.addEventListener("pointercancel", mapPlanUp);
  const front = document.getElementById("mapFront");
  front.addEventListener("pointerdown", mapFrontDown);
  front.addEventListener("pointermove", mapFrontMove);
  front.addEventListener("pointerup", mapFrontUp);
  front.addEventListener("pointercancel", mapFrontUp);
  document.getElementById("mapLayers").addEventListener("click", (e) => { const b = e.target.closest("[data-layer]"); if (b) mapSetLayer(b.dataset.layer === "" ? null : +b.dataset.layer); });
  document.getElementById("mapLayoutSel").addEventListener("change", (e) => { mapViewId = e.target.value; mapSel = null; mapRender(); });
  const on = (id, fn) => document.getElementById(id).addEventListener("click", fn);
  on("mapAddRackBtn", mapAddRack);
  on("mapAddPalletBtn", () => mapAddPallet(1200));
  on("mapAddHalfBtn", () => mapAddPallet(600, 1200));   // половинка — 0,6 × 1,2 м
  on("mapNewDraftBtn", mapNewDraft);
  on("mapRenameBtn", mapRenameLayout);
  on("mapMakeCurBtn", mapMakeCurrent);
  on("mapDelLayoutBtn", mapDeleteLayout);
  // «+ Добавить ▾» и «⋯» — раскрывающиеся меню; после выбора закрываются
  [["mapAddBtn", "mapAddPanel"], ["mapMoreBtn", "mapMorePanel"]].forEach(([b, pn]) => {
    on(b, (e) => { e.stopPropagation(); const P = document.getElementById(pn), was = P.classList.contains("open"); mapMenusClose(); P.classList.toggle("open", !was); });
    document.getElementById(pn).addEventListener("click", (e) => { if (e.target.closest("button")) mapMenusClose(); });
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".map-menu-wrap")) mapMenusClose(); });
  document.getElementById("mapViewSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (b) mapSetView(b.dataset.view); });
  let v0 = "plan"; try { v0 = localStorage.getItem("sklad2_map_view") || "plan"; } catch (e) {}
  mapSetView(v0, true);
  document.getElementById("mapPad").addEventListener("click", (e) => { const b = e.target.closest("[data-mv]"); if (b) mapPadPress(b.dataset.mv); });
  on("mapUndoBtn", () => mapUndoRedo(true));
  on("mapRedoBtn", () => mapUndoRedo(false));
  const side = document.getElementById("mapSide");
  side.addEventListener("change", (e) => {
    const lk = e.target.dataset.lock;
    if (lk) { const on = e.target.checked; mapEdit(() => { const L = mapLayout(); L.lock = Object.assign({}, L.lock, { [lk]: on }); }); return; }
    if (e.target.dataset.k) mapApplyField(e.target);
  });
  side.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset.k) { e.preventDefault(); mapApplyField(e.target); } });
  side.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick]");
    if (pick) { mapSel = pick.dataset.pick; mapRender(); return; }
    const ab = e.target.closest("[data-addbox]");
    if (ab) {
      if (!ab.closest(".map-addform")) { mapBoxAdd(ab.dataset.addbox); return; }
      side.querySelectorAll(".map-addform [data-k]").forEach((f) => { if (f.dataset.k !== "add.part") mapApplyField(f); });   // что вписано, но не подтверждено
      mapBoxAdd(ab.dataset.addbox, mapAdd.part, { qty: mapAdd.qty, size: ab.dataset.addbox === "carton" ? mapAddSize() : null });
      return;
    }
    const tb = e.target.closest("[data-rtab]");
    if (tb) { mapTab = mapTab === tb.dataset.rtab ? null : tb.dataset.rtab; mapRender(); return; }
    const ss = e.target.closest("[data-shelfsel]");
    if (ss) { mapShelfSel = +ss.dataset.shelfsel; if (mapSelBox()) mapSel = mapBoxPos(mapLayout(), mapSelBox()).rack; mapRender(); return; }
    const bc = e.target.closest("[data-boxcolor]");
    if (bc) { const sb = mapSelBox(); if (sb && sb.t !== bc.dataset.boxcolor) mapEdit(() => { sb.t = bc.dataset.boxcolor; }); return; }
    const rc = e.target.closest("[data-rackcolor]");
    if (rc) { const hit = mapFind(mapSel); if (hit && hit.kind === "rack") mapEdit(() => { hit.o.bin = rc.dataset.rackcolor; }); return; }
    const ad = e.target.closest("[data-add]");
    if (ad) { mapAddOpen = mapAddOpen === ad.dataset.add ? null : ad.dataset.add; mapRender(); return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    if (b.tagName === "A") e.preventDefault();
    const a = b.dataset.act;
    if (a === "stack") mapBoxStack();
    if (a === "addbin" || a === "addcarton") {   // на ту же полку, что и выбранный; ящик — цвета стеллажа
      const L = mapLayout(), sb = mapSelBox(); if (!sb) return;
      const q = mapBoxPos(L, sb), r = L.racks.find((x) => x.id === q.rack); if (!r) return;
      mapShelfSel = q.shelf; mapBoxAdd(a === "addbin" ? mapRackBin(r) : "carton");
    }
    if (a === "moreitem") { const sb = mapSelBox(); if (!sb) return; mapItemMore = { id: sb.id, n: sb.items.length }; mapRender(); const f = [...document.querySelectorAll('#mapSide [data-k="item.part"]')].pop(); if (f) f.focus(); return; }
    if (a === "front") { mapSetView("front"); return; }
    if (a === "addtype") mapTypeAdd();
    if (a === "deltype") mapTypeDelete(b.dataset.t);
    if (a === "delitem") { const sb = mapSelBox(); if (sb) mapEdit(() => { sb.items.splice(+b.dataset.i, 1); }); }
    if (a === "rot") mapRotate();
    if (a === "tilt") mapBoxRotate("tilt");
    if (a === "dup") mapDuplicate();
    if (a === "del") mapDelete();
    if (a === "desel") { mapSel = null; mapRender(); }
  });
  document.addEventListener("keydown", (e) => {
    if (currentTab !== "map" || !canMap()) return;
    const t = e.target, typing = t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    if (typing || document.querySelector(".modal-overlay.open")) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && (k === "z" || k === "я")) { e.preventDefault(); mapUndoRedo(!e.shiftKey); return; }
    if (ctrl && (k === "y" || k === "н")) { e.preventDefault(); mapUndoRedo(false); return; }
    if (ctrl && (k === "d" || k === "в")) { e.preventDefault(); mapDuplicate(); return; }
    if (ctrl && (k === "c" || k === "с")) { if (mapBoxClipCopy()) e.preventDefault(); return; }
    if (ctrl && (k === "v" || k === "м")) { if (mapBoxClipPaste()) e.preventDefault(); return; }
    if (e.altKey || !mapSel) return;
    const st = e.shiftKey ? 500 : ctrl ? 10 : MAP_GRID;   // Ctrl — по 1 см
    const mv = { arrowleft: [-st, 0], arrowright: [st, 0], arrowup: [0, -st], arrowdown: [0, st] }[k];
    if (mv) { e.preventDefault(); mapMoveBy(mv[0], mv[1]); return; }
    if (ctrl) return;
    if (k === "r" || k === "к") { e.preventDefault(); mapRotate(); return; }
    if ((k === "t" || k === "е") && mapSelBox()) { e.preventDefault(); mapBoxRotate("tilt"); return; }
    if (k === "delete" || k === "backspace") { e.preventDefault(); mapDelete(); return; }
    if (k === "escape") { mapSel = null; mapMulti.clear(); mapRender(); }
  });
})();
