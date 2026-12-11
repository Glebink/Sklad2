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
let mapSel = null;                        // id выбранного стеллажа/паллеты или null
let mapUndo = [], mapRedo = [];
let mapSaveTimer = null, mapSaving = false, mapStatusText = "";
let map3d = null, map3dLoading = null;

function mapUid() { return Math.random().toString(36).slice(2, 10); }
function mapSnap(v) { return Math.round(v / MAP_GRID) * MAP_GRID; }
function mapNum(v, def) { const n = Math.round(Number(String(v).replace(",", "."))); return isFinite(n) ? n : def; }
function mapClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function mapEvenShelves(h, n) {
  n = mapClamp(n | 0, 1, 20);
  if (n === 1) return [100];
  const out = [];
  for (let i = 0; i < n; i++) out.push(Math.round((100 + i * (h - 100) / (n - 1)) / 10) * 10);
  return out;
}
// Верхняя стена помещения: окно во внутренний склад и справа от него дверь туда (800, открывается в помещение,
// петли справа — зеркально калитке склада деталей). Перед сеткой — место под паллеты 1,2×1,2 (и половинки 0,6×0,6).
function mapHallDefaults(H) {
  H.win = H.win || { off: 6200, w: 2800 };
  H.door = H.door || { off: 9200, w: 800 };
  return H;
}
function mapDefaultPallets() {
  return [{ id: mapUid(), name: "П1", x: 8000, y: 2400, rot: 0, w: 1200, d: 1200 }, { id: mapUid(), name: "П2", x: 8000, y: 5400, rot: 0, w: 1200, d: 1200 }];
}
function mapNewLayout(name) {
  return {
    id: mapUid(), name: name || "Основная",
    hall: mapHallDefaults({ w: 24000, d: 10000 }),
    cage: { w: 7000, d: 7000, h: 2500, door: { side: "e", off: 3100, w: 800 } },   // калитка посередине правой сетки
    racks: [], pallets: mapDefaultPallets()
  };
}
function mapNormalize(d) {
  if (!d || !Array.isArray(d.layouts) || !d.layouts.length) {
    const L = mapNewLayout();
    return { v: 1, cur: L.id, layouts: [L] };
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
  if (!d.layouts.some((L) => L.id === d.cur)) d.cur = d.layouts[0].id;
  return d;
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
    if (mapSel && !mapFind(mapSel)) mapSel = null;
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
  if (mapSel && !mapFind(mapSel)) mapSel = null;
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
function mapAddPallet(size) {
  size = size || 1200;
  mapEdit(() => {
    const L = mapLayout();
    const p = { id: mapUid(), name: mapNextPalletName(L), x: 0, y: 0, rot: 0, w: size, d: size };
    mapFreeSpot("pallet", p, L); L.pallets.push(p); mapSel = p.id;
  });
}
function mapDuplicate() {
  const hit = mapFind(mapSel); if (!hit) return;
  mapEdit(() => {
    const L = mapLayout(), o = JSON.parse(JSON.stringify(hit.o));
    o.id = mapUid(); o.name = hit.kind === "rack" ? mapNextRackName(L) : mapNextPalletName(L);
    o.x += 100; o.y += 100;
    mapFreeSpot(hit.kind, o, L);
    (hit.kind === "rack" ? L.racks : L.pallets).push(o); mapSel = o.id;
  });
}
function mapDelete() {
  const hit = mapFind(mapSel); if (!hit) return;
  if (!confirm("Удалить " + (hit.kind === "rack" ? "стеллаж «" : "паллету «") + hit.o.name + "»?")) return;
  mapEdit(() => {
    const L = mapLayout();
    if (hit.kind === "rack") L.racks = L.racks.filter((r) => r.id !== hit.o.id);
    else L.pallets = L.pallets.filter((p) => p.id !== hit.o.id);
    mapSel = null;
  });
}
// Поворот на 90° вокруг центра
function mapRotate() {
  const hit = mapFind(mapSel); if (!hit) return;
  mapEdit(() => {
    const o = hit.o, f0 = mapFoot(o), cx = o.x + f0.w / 2, cy = o.y + f0.d / 2;
    o.rot = ((o.rot || 0) + 90) % 360;
    const f = mapFoot(o);
    o.x = mapSnap(cx - f.w / 2); o.y = mapSnap(cy - f.d / 2);
    mapFit(hit.kind, o, mapLayout());
  });
}
function mapMoveBy(dx, dy) {
  const hit = mapFind(mapSel); if (!hit) return;
  mapEdit(() => { hit.o.x += dx; hit.o.y += dy; mapFit(hit.kind, hit.o, mapLayout()); });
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
function mapRender() {
  if (!mapData) return;
  const L = mapLayout();
  mapViewId = L.id;
  if (mapSel && !mapFind(mapSel)) mapSel = null;
  mapRenderBar(L);
  mapRenderPlan(L);
  mapRenderSide(L);
  mapSetStatus(mapStatusText || (mapDirty ? "Не сохранено…" : "Сохранено"));
  if (map3d) map3d.update(L, mapSel);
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
  for (let x = 500; x < H.w; x += 500) g += `M${x} 0V${H.d}`;
  for (let y = 500; y < H.d; y += 500) g += `M0 ${y}H${H.w}`;
  out.push(`<path class="mp-grid" d="${g}"/>`);
  g = "";
  for (let x = 1000; x < H.w; x += 1000) g += `M${x} 0V${H.d}`;
  for (let y = 1000; y < H.d; y += 1000) g += `M0 ${y}H${H.w}`;
  out.push(`<path class="mp-grid mp-grid-m" d="${g}"/>`);
  // подписи метров
  for (let x = 0; x <= H.w; x += 1000) out.push(`<text class="mp-axis" x="${x}" y="${-120}" text-anchor="middle">${x / 1000}</text>`);
  for (let y = 1000; y <= H.d; y += 1000) out.push(`<text class="mp-axis" x="${-120}" y="${y + 60}" text-anchor="end">${y / 1000}</text>`);
  // стены помещения
  out.push(`<rect class="mp-wall" x="-60" y="-60" width="${H.w + 120}" height="${H.d + 120}"/>`);
  // окно (проём в стене + две тонкие линии) и дверь во внутренний склад: петли справа, открывается в помещение
  const Wn = mapWallSpan(H, H.win), Dr = mapWallSpan(H, H.door);
  out.push(`<rect class="mp-gap" x="${Wn.x0}" y="-130" width="${Wn.x1 - Wn.x0}" height="140"/>`);
  out.push(`<path class="mp-win" d="M${Wn.x0} -100H${Wn.x1}M${Wn.x0} -20H${Wn.x1}M${Wn.x0} -130V10M${Wn.x1} -130V10"/>`);
  out.push(`<text class="mp-label" x="${(Wn.x0 + Wn.x1) / 2}" y="420" text-anchor="middle">окно</text>`);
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
  out.push(`<text class="mp-label mp-label-s" x="${C.w / 2}" y="${C.d - 300}" text-anchor="middle">склад деталей</text>`);
  // стеллажи и паллеты
  const bad = mapClashes(L);
  mapItems(L).forEach(({ kind, o }) => {
    const f = mapFoot(o), cls = "mp-item mp-" + kind + (o.id === mapSel ? " sel" : "") + (bad.has(o.id) ? " bad" : "");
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
  svg.innerHTML = out.join("");
}

function mapField(label, key, val, attrs) {
  return `<label class="map-f"><span>${label}</span><input type="${attrs && attrs.text ? "text" : "number"}" data-k="${key}" value="${escapeHtml(String(val))}"${attrs && attrs.text ? "" : ' step="50" inputmode="numeric"'}></label>`;
}
function mapRenderSide(L) {
  const side = document.getElementById("mapSide");
  const hit = mapFind(mapSel);
  let h = "";
  if (!hit) {
    const C = L.cage;
    h += `<div class="map-h">Склад деталей (сетка)</div>`;
    h += mapField("Ширина, мм", "cage.w", C.w) + mapField("Глубина, мм", "cage.d", C.d) + mapField("Высота сетки, мм", "cage.h", C.h);
    h += `<div class="map-h">Калитка в сетке</div>`;
    h += `<label class="map-f"><span>Сторона</span><select data-k="door.side">${Object.keys(MAP_DOOR_SIDES).map((k) => `<option value="${k}"${C.door.side === k ? " selected" : ""}>${MAP_DOOR_SIDES[k]}</option>`).join("")}</select></label>`;
    h += mapField(C.door.side === "s" ? "От левой стены, мм" : "От верхней стены, мм", "door.off", C.door.off) + mapField("Ширина, мм", "door.w", C.door.w);
    h += `<div class="map-hint">Петли слева (если смотреть снаружи), открывается наружу.</div>`;
    h += `<div class="map-h">Помещение</div>`;
    h += mapField("Ширина, мм", "hall.w", L.hall.w) + mapField("Глубина, мм", "hall.d", L.hall.d);
    h += `<div class="map-h">Окно во внутренний склад <span class="map-sub">в верхней стене</span></div>`;
    h += mapField("От левой стены, мм", "win.off", L.hall.win.off) + mapField("Ширина, мм", "win.w", L.hall.win.w);
    h += `<div class="map-h">Дверь во внутренний склад</div>`;
    h += mapField("От левой стены, мм", "hdoor.off", L.hall.door.off) + mapField("Ширина, мм", "hdoor.w", L.hall.door.w);
    h += `<div class="map-hint">Открывается в помещение, петли справа.</div>`;
    h += `<div class="map-h">Стеллажи и паллеты</div>`;
    const items = mapItems(L);
    h += items.length ? `<div class="map-list">${items.map(({ kind, o }) => {
      const f = mapFoot(o);
      return `<button type="button" class="map-li" data-pick="${o.id}"><b>${escapeHtml(o.name)}</b><span>${kind === "rack" ? "стеллаж " + o.w + "×" + o.d + "×" + o.h + ", полок " + o.shelves.length : "паллета " + f.w + "×" + f.d}</span></button>`;
    }).join("")}</div>` : `<div class="map-hint">Пока пусто. «+ Стеллаж» — поставить в склад деталей, «+ Паллета» — перед сеткой.</div>`;
  } else {
    const o = hit.o, rack = hit.kind === "rack";
    h += `<div class="map-h">${rack ? "Стеллаж" : "Паллета"}</div>`;
    h += mapField("Название", "name", o.name, { text: 1 });
    h += mapField("Ширина, мм", "w", o.w) + mapField("Глубина, мм", "d", o.d);
    if (rack) h += mapField("Высота, мм", "h", o.h);
    h += mapField(rack ? "X от левой стены, мм" : "X, мм", "x", o.x) + mapField(rack ? "Y от верхней стены, мм" : "Y, мм", "y", o.y);
    h += `<div class="map-btns"><button type="button" class="util" data-act="rot">↻ Повернуть (${o.rot || 0}°)</button></div>`;
    if (rack) {
      h += `<div class="map-h">Полки <span class="map-sub">высота от пола, мм</span></div>`;
      h += `<div class="map-shelf-n"><label class="map-f"><span>Количество</span><input type="number" data-k="shelfN" value="${o.shelves.length}" min="1" max="20" step="1"></label><button type="button" class="util" data-act="even">Равномерно</button></div>`;
      h += `<div class="map-shelves">${o.shelves.map((z, i) => ({ z, i })).reverse().map(({ z, i }) =>
        `<label class="map-f"><span>Полка ${i + 1}${i === 0 ? " (низ)" : ""}</span><input type="number" data-k="shelf" data-i="${i}" value="${z}" step="10"></label>`).join("")}</div>`;
      if (o.h > L.cage.h) h += `<div class="map-hint">Выше сетки (${L.cage.h} мм).</div>`;
    }
    if (mapClashes(L).has(o.id)) h += `<div class="map-hint map-warn">${rack ? "Пересекается с другим стеллажом." : "Пересекается с другой паллетой или со складом деталей."}</div>`;
    h += `<div class="map-btns"><button type="button" class="util" data-act="dup">Копировать</button><button type="button" class="util map-del" data-act="del">Удалить</button><button type="button" class="util" data-act="desel">Готово</button></div>`;
    h += `<div class="map-hint map-kbd">Мышью — двигать. Стрелки — на 50 мм (Shift — на 500), R — повернуть, Del — удалить, Ctrl+D — копия, Ctrl+Z — отменить.</div>`;
  }
  // не перерисовываем, пока человек печатает в поле этой панели
  const fo = document.activeElement;
  const keep = fo && side.contains(fo) && fo.dataset.k ? { k: fo.dataset.k, i: fo.dataset.i } : null;
  side.innerHTML = h;
  if (keep) {
    const el = side.querySelector(`[data-k="${keep.k}"]${keep.i != null ? `[data-i="${keep.i}"]` : ""}`);
    if (el) el.focus();
  }
}

/* ---------- правка полями панели ---------- */
function mapApplyField(el) {
  const k = el.dataset.k, L = mapLayout(), hit = mapFind(mapSel);
  mapEdit(() => {
    if (!hit) {
      const C = L.cage;
      if (k === "door.side") { C.door.side = el.value === "e" ? "e" : "s"; return; }
      const v = mapNum(el.value, null); if (v === null) return;
      if (k === "cage.w") C.w = mapClamp(mapSnap(v), 1000, 50000);
      if (k === "cage.d") C.d = mapClamp(mapSnap(v), 1000, 50000);
      if (k === "cage.h") C.h = mapClamp(v, 500, 10000);
      if (k === "door.off") C.door.off = mapClamp(v, 0, 50000);
      if (k === "door.w") C.door.w = mapClamp(v, 400, 5000);
      if (k === "hall.w") L.hall.w = mapClamp(mapSnap(v), 1000, 100000);
      if (k === "hall.d") L.hall.d = mapClamp(mapSnap(v), 1000, 100000);
      if (k === "win.off") L.hall.win.off = mapClamp(v, 0, 100000);
      if (k === "win.w") L.hall.win.w = mapClamp(v, 200, 20000);
      if (k === "hdoor.off") L.hall.door.off = mapClamp(v, 0, 100000);
      if (k === "hdoor.w") L.hall.door.w = mapClamp(v, 400, 5000);
      L.hall.w = Math.max(L.hall.w, C.w); L.hall.d = Math.max(L.hall.d, C.d);
      L.racks.forEach((r) => mapFit("rack", r, L)); L.pallets.forEach((p) => mapFit("pallet", p, L));
      return;
    }
    const o = hit.o;
    if (k === "name") { const n = el.value.trim(); if (n) o.name = n; return; }
    const v = mapNum(el.value, null); if (v === null) return;
    if (k === "w") o.w = mapClamp(v, 100, 20000);
    if (k === "d") o.d = mapClamp(v, 100, 20000);
    if (k === "x") o.x = v;
    if (k === "y") o.y = v;
    if (k === "h") { const old = o.h; o.h = mapClamp(v, 200, 10000); if (old !== o.h) o.shelves = o.shelves.map((z) => Math.min(z, o.h)); }
    if (k === "shelfN") o.shelves = mapEvenShelves(o.h, v);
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
  const p = mapSvgPoint(svg, e);
  mapDrag = { id: hit.o.id, dx: p.x - hit.o.x, dy: p.y - hit.o.y, before: JSON.stringify(mapData), moved: false };
  if (mapSel !== hit.o.id) { mapSel = hit.o.id; mapRender(); }
  try { svg.setPointerCapture(e.pointerId); } catch (err) {}
}
function mapPlanMove(e) {
  if (!mapDrag) return;
  const hit = mapFind(mapDrag.id); if (!hit) return;
  const p = mapSvgPoint(e.currentTarget, e);
  const x = mapSnap(p.x - mapDrag.dx), y = mapSnap(p.y - mapDrag.dy);
  if (x === hit.o.x && y === hit.o.y) return;
  hit.o.x = x; hit.o.y = y; mapFit(hit.kind, hit.o, mapLayout());
  mapDrag.moved = true;
  mapRenderPlan(mapLayout());
  if (map3d) map3d.update(mapLayout(), mapSel);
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

/* ---------- 3D (лениво: three.js ~700 КБ грузится только при открытии карты) ---------- */
function mapEnsure3d() {
  if (map3d || map3dLoading) return map3dLoading;
  const box = document.getElementById("map3d");
  // тот же ?v=, что у map.js — обновление файлов доходит сразу
  const me = document.querySelector('script[src*="js/map.js"]');
  const src = me ? me.src.replace("js/map.js", "js/map3d.js") : new URL("js/map3d.js", document.baseURI).href;
  map3dLoading = import(src).then((m) => {
    map3d = m.create(box, { onPick: (id) => { mapSel = id; mapRender(); } });
    map3d.update(mapLayout(), mapSel);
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
  document.getElementById("mapLayoutSel").addEventListener("change", (e) => { mapViewId = e.target.value; mapSel = null; mapRender(); });
  const on = (id, fn) => document.getElementById(id).addEventListener("click", fn);
  on("mapAddRackBtn", mapAddRack);
  on("mapAddPalletBtn", () => mapAddPallet(1200));
  on("mapAddHalfBtn", () => mapAddPallet(600));
  on("mapNewDraftBtn", mapNewDraft);
  on("mapRenameBtn", mapRenameLayout);
  on("mapMakeCurBtn", mapMakeCurrent);
  on("mapDelLayoutBtn", mapDeleteLayout);
  on("mapUndoBtn", () => mapUndoRedo(true));
  on("mapRedoBtn", () => mapUndoRedo(false));
  const side = document.getElementById("mapSide");
  side.addEventListener("change", (e) => { if (e.target.dataset.k) mapApplyField(e.target); });
  side.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset.k) { e.preventDefault(); mapApplyField(e.target); } });
  side.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick]");
    if (pick) { mapSel = pick.dataset.pick; mapRender(); return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    const a = b.dataset.act;
    if (a === "rot") mapRotate();
    if (a === "dup") mapDuplicate();
    if (a === "del") mapDelete();
    if (a === "desel") { mapSel = null; mapRender(); }
    if (a === "even") { const hit = mapFind(mapSel); if (hit) mapEdit(() => { hit.o.shelves = mapEvenShelves(hit.o.h, hit.o.shelves.length); }); }
  });
  document.addEventListener("keydown", (e) => {
    if (currentTab !== "map" || !canMap()) return;
    const t = e.target, typing = t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    if (typing || document.querySelector(".modal-overlay.open")) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && (k === "z" || k === "я")) { e.preventDefault(); mapUndoRedo(!e.shiftKey); return; }
    if (ctrl && (k === "y" || k === "н")) { e.preventDefault(); mapUndoRedo(false); return; }
    if (ctrl && (k === "d" || k === "в")) { e.preventDefault(); mapDuplicate(); return; }
    if (ctrl || e.altKey || !mapSel) return;
    const st = e.shiftKey ? 500 : MAP_GRID;
    const mv = { arrowleft: [-st, 0], arrowright: [st, 0], arrowup: [0, -st], arrowdown: [0, st] }[k];
    if (mv) { e.preventDefault(); mapMoveBy(mv[0], mv[1]); return; }
    if (k === "r" || k === "к") { e.preventDefault(); mapRotate(); return; }
    if (k === "delete" || k === "backspace") { e.preventDefault(); mapDelete(); return; }
    if (k === "escape") { mapSel = null; mapRender(); }
  });
})();
