/* Тесты: Карта склада (2D, 3D, ящики, коробки) и связь карты со «Складом». Запуск — из tests/run.js. */
const { mapBtn, mapView, openTab, device, sync, quiet, tick, addBox, assert, eq, seededServer } = require("./helpers");

module.exports = {

  async "карта склада: стеллажи, паллеты, дверь, черновики, 3D"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    eq(await p.isVisible("#tabMoreBtn"), true, "у hleb есть «Ещё» (там «Карта»)");
    await openTab(p, "#tabMapBtn"); await tick(p);
    eq(await p.evaluate(() => [currentTab, location.hash]), ["map", "#map"], "вкладка открыта");
    await mapBtn(p, "#mapAddRackBtn"); await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    const L = () => p.evaluate(() => JSON.parse(JSON.stringify(mapLayout())));
    let l = await L();
    eq(l.racks.map((r) => r.name), ["А", "Б"], "стеллажи по буквам");
    eq(l.racks[0].shelves.length, 5, "5 полок по умолчанию");
    // мышью: сдвиг, шаг 50 мм, внутри склада деталей
    const id = l.racks[0].id, box = await p.$eval(`.mp-item[data-id="${id}"] rect`, (r) => { const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await p.mouse.move(box.x, box.y); await p.mouse.down(); await p.mouse.move(box.x + 240, box.y + 150, { steps: 8 }); await p.mouse.up(); await tick(p);   // вправо мимо стеллажа Б и вниз
    l = await L(); const r0 = l.racks[0];
    assert(r0.x > 0 && r0.y > 0 && r0.x % 50 === 0 && r0.y % 50 === 0, "сдвинут по сетке 50 мм: " + r0.x + "," + r0.y);
    assert(r0.x + r0.w <= l.cage.w && r0.y + r0.d <= l.cage.d, "внутри склада деталей");
    await p.keyboard.press("r"); await p.keyboard.press("ArrowLeft"); await tick(p);
    l = await L(); eq([l.racks[0].rot, l.racks[0].x % 50], [90, 0], "R — поворот, стрелка — сдвиг");
    eq(await p.isVisible('#mapSide [data-k="w"]'), false, "размеры стеллажа скрыты под кнопкой");
    await p.click('#mapSide [data-rtab="dims"]'); await tick(p);
    await p.fill('#mapSide [data-k="w"]', "1200"); await p.press('#mapSide [data-k="w"]', "Enter");
    await p.click('#mapSide [data-rtab="shelves"]'); await tick(p);
    await p.fill('#mapSide [data-k="shelfN"]', "4"); await p.press('#mapSide [data-k="shelfN"]', "Enter"); await tick(p);
    l = await L(); eq([l.racks[0].w, l.racks[0].shelves.length, l.racks[0].shelves[3]], [1200, 4, 2000], "ширина и полки из панели");
    eq([l.pallets.length, l.pallets[0].w, l.pallets[0].d, l.hall.w], [2, 1200, 1200, 12000], "по умолчанию — 2 паллеты 1,2×1,2, помещение 12 м");
    eq(l.hall.d, 8500, "глубина помещения 8,5 м");
    eq(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, "карта влезает в окно — страница не прокручивается");
    // один большой вид: «План» / «3D» / «Спереди»
    eq([await p.isVisible("#mapPlan"), await p.isVisible("#map3d")], [true, false], "по умолчанию — план");
    await p.click('#mapViewSeg [data-view="3d"]'); await tick(p);
    eq([await p.isVisible("#mapPlan"), await p.isVisible("#map3d")], [false, true], "«3D» — 3D вместо плана");
    assert(await p.$eval("#map3d", (e) => e.getBoundingClientRect().height) > 600, "3D на всю высоту");
    eq(await p.evaluate(() => localStorage.getItem("sklad2_map_view")), "3d", "вид запоминается");
    await p.click('#mapViewSeg [data-view="plan"]'); await tick(p);
    eq(await p.isVisible("#mapPlan"), true, "план снова виден");
    eq([l.hall.win.w, l.hall.door.w, l.hall.alarm.off], [1800, 800, 8600], "окно, дверь во внутренний склад, кнопка тревоги");
    eq(await p.$$eval("#mapPlan .mp-win, #mapPlan .mp-hdoor-arc", (a) => a.length), 2, "на плане — окно и дверь");
    await mapBtn(p, "#mapAddHalfBtn"); await tick(p);
    l = await L(); const pal = l.pallets[2];
    eq([pal.name, pal.w, pal.d], ["П3", 600, 1200], "половинка 0,6×1,2");
    assert(pal.x >= l.cage.w + 1000, "паллета — перед сеткой, с проходом у калитки: " + pal.x);
    await p.click("#mapPlan", { position: { x: 5, y: 5 } }); await p.keyboard.press("Control+z"); await tick(p);
    eq((await L()).pallets.length, 2, "Ctrl+Z отменяет");
    await p.keyboard.press("Control+y"); await tick(p);
    eq((await L()).pallets.length, 3, "Ctrl+Y возвращает");
    // дверь справа: на плане проём и дуга
    eq(await p.isVisible('#mapSide [data-k="door.side"]'), false, "размеры скрыты под кнопкой");
    await p.click('#mapSide .map-fold[data-fold=dims] > summary');
    eq(await p.$$eval('#mapSide [data-k="sec.a"], #mapSide [data-k="hall.w"], #mapSide [data-k="door.side"]', (a) => a.map((x) => x.disabled)), [true, true, true], "сетка и помещение закреплены по умолчанию");
    await p.click('#mapSide [data-lock="hall"] + i'); await tick(p);
    await p.selectOption('#mapSide [data-k="door.side"]', "e"); await tick(p);
    eq(await p.isVisible('#mapSide [data-k="sec.o"]'), true, "после правки блок размеров остаётся раскрытым");
    eq((await L()).cage.door.side, "e", "дверь справа");
    // сетка по секциям: до калитки, калитка, после калитки, сторона без калитки
    const setF = async (k, v) => { await p.fill(`#mapSide [data-k="${k}"]`, String(v)); await p.press(`#mapSide [data-k="${k}"]`, "Enter"); await tick(p); };
    const c0 = (await L()).cage;
    await setF("sec.a", 2000);
    eq([(await L()).cage.door.off, (await L()).cage.d], [2000, c0.d - c0.door.off + 2000], "«до калитки» сдвигает калитку, «после» не меняется");
    await setF("sec.b", 3000);
    eq((await L()).cage.d, 2000 + c0.door.w + 3000, "сторона с калиткой = до + калитка + после");
    await setF("door.w", 900);
    eq([(await L()).cage.door.off, (await L()).cage.d], [2000, 5900], "ширина калитки не трогает секции");
    await setF("sec.o", 6500);
    eq((await L()).cage.w, 6500, "сторона без калитки — своя");
    await setF("sec.a", c0.door.off); await setF("door.w", c0.door.w); await setF("sec.b", c0.d - c0.door.off - c0.door.w); await setF("sec.o", c0.w);
    eq([(await L()).cage.w, (await L()).cage.d, (await L()).cage.door.off], [c0.w, c0.d, c0.door.off], "вернули как было");
    eq(await p.$$eval("#mapPlan .mp-door-arc", (a) => a.length), 1, "дуга двери");
    // сохранение на сервер
    await p.waitForFunction(() => !mapDirty, null, { timeout: 6000 });   // сохранилось на сервер
    const sv = s.kv("sklad_map_v1"); assert(sv, "карта на сервере");
    eq([sv.layouts[0].racks.length, sv.layouts[0].pallets.length], [2, 3], "на сервере — 2 стеллажа и 3 паллеты");
    // черновик: копия, правки не трогают текущую
    await mapBtn(p, "#mapNewDraftBtn"); await tick(p);
    eq(await p.evaluate(() => [mapData.layouts.length, mapViewId !== mapData.cur]), [2, true], "черновик создан и открыт");
    await p.evaluate(() => { mapSel = mapLayout().racks[1].id; }); await p.click("#mapPlan", { position: { x: 5, y: 5 } });
    await p.evaluate(() => { mapSel = mapLayout().racks[1].id; mapDelete(); }); await tick(p);
    eq(await p.evaluate(() => mapData.layouts.map((x) => x.racks.length)), [2, 1], "удалили в черновике — текущая цела");
    await mapBtn(p, "#mapMakeCurBtn"); await tick(p);
    eq(await p.evaluate(() => mapData.cur === mapViewId), true, "черновик стал текущей");
    // 3D
    await p.waitForFunction(() => window.map3d || (typeof map3d !== "undefined" && map3d), null, { timeout: 8000 });
    eq(await p.$$eval("#map3d canvas", (a) => a.length), 1, "3D нарисовано");
    // второе устройство получает карту с сервера
    await p.waitForFunction(() => !mapDirty, null, { timeout: 6000 });   // сохранилось на сервер
    const d2 = await device(s, { width: 1440, height: 900 }), q = await d2.open("/uchet/#map"); await sync(q); await q.waitForTimeout(500);
    eq(await q.evaluate(() => [mapData.layouts.length, mapLayout().racks.length]), [2, 1], "на другом ПК — та же карта");
    // на телефоне вкладки нет
    const m = await device(s, { width: 390, height: 760, touch: true }), r = await m.open("/uchet/"); await sync(r);
    eq(await r.isVisible("#tabMoreBtn"), true, "на телефоне — в «Ещё» на нижней панели");
    eq(await r.evaluate(() => { const b = document.getElementById("profileBtn").getBoundingClientRect(); return b.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; }), true, "вкладки помещаются в шапку");
    await openTab(r, "#tabMapBtn", true); await quiet(r, 400);
    eq(await r.evaluate(() => [currentTab, mapLayout().racks.length]), ["map", 1], "карта открылась на телефоне");
    eq(await r.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "без прокрутки вбок");
    eq([await r.$eval("#mapPlan", (g) => getComputedStyle(g).touchAction), await r.$eval("#mapPlan .mp-item", (g) => getComputedStyle(g).touchAction)], ["pan-y", "auto"], "пальцем стеллаж не тащится — листается страница");
    eq(await r.isVisible("#mapAddRackBtn"), false, "кнопки — в «+ Добавить»");
    eq(await r.isVisible("#mapPlan"), true, "на телефоне тоже один вид — план");
    await mapBtn(r, "#mapAddRackBtn", true); await quiet(r, 100);
    eq(await r.evaluate(() => mapLayout().racks.length), 2, "добавление с телефона");
    eq(await r.isVisible("#mapAddRackBtn"), false, "меню закрылось после действия");
    // стрелки для выбранного стеллажа
    eq(await r.isVisible("#mapPad"), true, "стрелки появились");
    const x0 = await r.evaluate(() => mapFind(mapSel).o.x);
    await r.tap('#mapPad [data-mv="r"]'); await quiet(r, 80);
    await r.tap('#mapPad [data-mv="step"]'); await r.tap('#mapPad [data-mv="r"]'); await quiet(r, 80);
    eq(await r.evaluate(() => mapFind(mapSel).o.x) - x0, 550, "▶ на 5 см, потом на 50 см");
    await r.tap('#mapPad [data-mv="rot"]'); await quiet(r, 80);
    eq(await r.evaluate(() => mapFind(mapSel).o.rot), 90, "↻ поворот");
    await r.tap('#mapPad [data-mv="done"]'); await quiet(r, 80);
    // пальцем в 3D стеллаж не тащится (двигают стрелками)
    await r.tap('#mapViewSeg [data-view="3d"]'); await quiet(r, 200);
    await r.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 });
    const pl = await r.evaluate(() => { const o = mapLayout().racks[0]; return [o.id, o.x, o.y]; });
    await r.evaluate(() => document.getElementById("map3d").scrollIntoView({ block: "center" })); await quiet(r, 150);
    const at = await r.evaluate((id) => map3d.screenOf(id), pl[0]);
    eq(await r.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return !!e && e.tagName === "CANVAS"; }, at), true, "стеллаж виден в 3D");
    const cdp = await r.context().newCDPSession(r);
    const touch = (type, dx) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: at.x + dx, y: at.y + dx }] });
    await touch("touchStart", 0); for (let i = 1; i <= 6; i++) await touch("touchMove", i * 10); await touch("touchEnd", 60); await quiet(r, 150);
    eq(await r.evaluate((id) => { const o = mapLayout().racks.find((x) => x.id === id); return [o.id, o.x, o.y]; }, pl[0]), pl, "палец по стеллажу в 3D его не двигает");
    eq(await r.isVisible("#mapPad"), false, "✓ — стрелки убрались");
    eq(d.errors.concat(d2.errors, m.errors), [], "ошибки страницы"); await d.close(); await d2.close(); await m.close();
  },

  async "карта склада: паллету и стеллаж тащат мышью в 3D"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await mapView(p, "3d"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    const pal = await p.evaluate(() => { const o = mapLayout().pallets[0]; return { id: o.id, x: o.x, y: o.y }; });
    const at = await p.evaluate((id) => map3d.screenOf(id), pal.id);
    await p.mouse.move(at.x, at.y); await p.mouse.down();
    await p.mouse.move(at.x + 60, at.y + 40, { steps: 10 }); await p.mouse.up(); await tick(p);
    const now = await p.evaluate((id) => { const o = mapLayout().pallets.find((x) => x.id === id); return { x: o.x, y: o.y }; }, pal.id);
    assert(now.x !== pal.x || now.y !== pal.y, "паллета сдвинулась: " + JSON.stringify([pal, now]));
    eq(await p.evaluate((id) => mapSel === id, pal.id), true, "паллета выбрана");
    await p.click("#mapUndoBtn"); await tick(p);
    eq(await p.evaluate((id) => { const o = mapLayout().pallets.find((x) => x.id === id); return [o.x, o.y]; }, pal.id), [pal.x, pal.y], "отмена возвращает за один шаг");
    // упор: паллета не заезжает на соседнюю, а встаёт вплотную
    const [p1, p2] = await p.evaluate(() => mapLayout().pallets.map((o) => ({ id: o.id, x: o.x, y: o.y, d: mapFoot(o).d })));
    await p.evaluate((id) => { mapSel = id; mapRender(); }, p1.id);
    for (let i = 0; i < 6; i++) await p.keyboard.press("Shift+ArrowDown");
    await tick(p);
    eq(await p.evaluate((id) => { const o = mapLayout().pallets.find((x) => x.id === id); return [o.y, mapClashes(mapLayout()).size]; }, p1.id), [p2.y - p1.d, 0], "стрелками — до упора в соседнюю паллету");
    // мышью на плане: тянем П1 прямо на П2 — встаёт вплотную, не на неё
    await mapView(p, "plan");
    await p.evaluate((id) => { const o = mapLayout().pallets.find((x) => x.id === id); o.y = 2400; mapSel = null; mapRender(); }, p1.id);
    const g1 = await (await p.$(`#mapPlan .mp-item[data-id="${p1.id}"]`)).boundingBox(), g2 = await (await p.$(`#mapPlan .mp-item[data-id="${p2.id}"]`)).boundingBox();
    await p.mouse.move(g1.x + g1.width / 2, g1.y + g1.height / 2); await p.mouse.down();
    await p.mouse.move(g2.x + g2.width / 2, g2.y + g2.height / 2, { steps: 12 }); await p.mouse.up(); await tick(p);
    eq(await p.evaluate((id) => { const o = mapLayout().pallets.find((x) => x.id === id); return [o.x, o.y, mapClashes(mapLayout()).size]; }, p1.id), [p1.x, p2.y - p1.d, 0], "мышью — вплотную, без пересечения");
    // в склад деталей паллета не заезжает
    await p.evaluate((id) => { mapSel = id; mapRender(); }, p1.id);
    for (let i = 0; i < 30; i++) await p.keyboard.press("Shift+ArrowLeft");
    await tick(p);
    eq(await p.evaluate((id) => [mapLayout().pallets.find((x) => x.id === id).x, mapLayout().cage.w], p1.id).then(([x, w]) => x >= w), true, "упирается в сетку склада деталей");
    // по пустому полу — камера крутится, ничего не двигается
    await mapView(p, "3d");
    const box = await (await p.$("#map3d")).boundingBox();
    const L0 = await p.evaluate(() => JSON.stringify(mapLayout()));
    await p.mouse.move(box.x + 30, box.y + box.height - 30); await p.mouse.down(); await p.mouse.move(box.x + 120, box.y + box.height - 60, { steps: 5 }); await p.mouse.up();
    eq(await p.evaluate(() => JSON.stringify(mapLayout())), L0, "пустое место — расстановка не меняется");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: Ctrl+клик — несколько ящиков, Ctrl+C / Ctrl+V — такие же рядом, Delete — удалить выделенные"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    // столбик из 3 коробок у левой стойки нижней полки
    await p.click('#mapViewSeg [data-view="front"]'); await tick(p);
    const ids = await p.evaluate(() => (() => {
      const L = mapLayout(), r = L.racks[0], out = [];
      mapEdit(() => { let on = null;
        for (let i = 0; i < 3; i++) { const b = { id: mapUid(), t: "carton", rack: r.id, shelf: 0, x: 0, y: 0, on, rot: 0, size: { w: 300, d: 400, h: 130 }, items: [{ code: "C" + i, name: "Деталь " + i, qty: 10 + i }] };
          L.boxes.push(b); out.push(b.id); on = b.id; } mapSel = r.id; mapShelfSel = 0; });
      return out; })());
    await tick(p);
    // выделяем мышью на виде спереди: клик по первой, Ctrl+клик по двум остальным
    const click = async (id, mod) => { const g = await (await p.$(`#mapFront [data-box="${id}"]`)).boundingBox();
      if (mod) await p.keyboard.down("Control"); await p.mouse.click(g.x + g.width / 2, g.y + g.height / 2); if (mod) await p.keyboard.up("Control"); await tick(p); };
    await click(ids[0]); await click(ids[1], true); await click(ids[2], true);
    eq(await p.evaluate(() => mapSelBoxes().length), 3, "выделено 3");
    eq(await p.$$eval("#mapFront .mf-box.sel", (a) => a.length), 3, "подсвечены все три");
    eq(await p.isVisible("#mapSide .map-multi"), true, "в панели — «Выделено: 3»");
    await click(ids[1], true);
    eq(await p.evaluate(() => mapSelBoxes().map((b) => b.id)).then((a) => a.sort()), [ids[0], ids[2]].sort(), "Ctrl+клик ещё раз — снимает");
    await click(ids[1], true);
    await p.keyboard.press("Control+c"); await p.keyboard.press("Control+v"); await tick(p);
    const st = () => p.evaluate(() => { const L = mapLayout(); return { n: L.boxes.length, bad: mapBoxProblems(L).size,
      cols: L.boxes.filter((b) => !b.on).map((b) => [b.x, mapBoxChain(L, b).map((c) => c.items[0].code)]).sort((a, c) => a[0] - c[0]), sel: mapSelBoxes().length }; });
    eq(await st(), { n: 6, bad: 0, cols: [[0, ["C0", "C1", "C2"]], [300, ["C0", "C1", "C2"]]], sel: 3 }, "такой же столбик вплотную справа, выделен");
    await p.keyboard.press("Control+v"); await tick(p);
    eq((await st()).cols.map((c) => c[0]), [0, 300, 600], "ещё раз — следующий столбик правее");
    await p.keyboard.press("Delete"); await tick(p);
    eq(await st(), { n: 6, bad: 0, cols: [[0, ["C0", "C1", "C2"]], [300, ["C0", "C1", "C2"]]], sel: 0 }, "Delete — удалены все три выделенных");
    await p.keyboard.press("Control+z"); await tick(p);
    eq((await st()).n, 9, "↶ — вернулись");
    // на другую полку: выбран стеллаж и полка 2 — ставится туда
    await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapShelfSel = 1; mapRender(); }); await tick(p);
    await p.keyboard.press("Control+v"); await tick(p);
    eq(await p.evaluate(() => { const L = mapLayout(); return mapBoxesOn(L, L.racks[0].id, 1).length; }), 3, "на выбранную полку");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: замок — стеллажи и паллеты не двигаются, полки и ящики можно"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    await p.evaluate(() => { mapSel = null; mapRender(); });
    eq(await p.$$eval('#mapSide [data-lock]:not([data-lock=hall])', (a) => a.map((x) => [x.dataset.lock, x.checked])), [["rack", false], ["pallet", false]], "два переключателя, выключены");
    await p.click('#mapSide .map-sw:has([data-lock="rack"])'); await p.click('#mapSide .map-sw:has([data-lock="pallet"])'); await tick(p);
    eq(await p.evaluate(() => mapLayout().lock), { rack: true, pallet: true }, "закреплено в расстановке");
    const snap = () => p.evaluate(() => JSON.stringify(mapLayout().racks.concat(mapLayout().pallets).map((o) => [o.x, o.y, o.w, o.d, o.rot || 0])));
    const before = await snap();
    // план: тянем мышью — только выбор
    const r = await p.evaluate(() => mapLayout().racks[0].id), pl = await p.evaluate(() => mapLayout().pallets[0].id);
    for (const id of [r, pl]) {
      const g = await (await p.$(`#mapPlan .mp-item[data-id="${id}"]`)).boundingBox();
      await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await p.mouse.down(); await p.mouse.move(g.x + g.width / 2 + 80, g.y + g.height / 2 + 60, { steps: 8 }); await p.mouse.up(); await tick(p);
      eq(await p.evaluate(() => mapSel), id, "выбран");
    }
    // 3D: тянем паллету
    const at = await p.evaluate((id) => map3d.screenOf(id), pl);
    await p.mouse.move(at.x, at.y); await p.mouse.down(); await p.mouse.move(at.x + 60, at.y + 40, { steps: 8 }); await p.mouse.up(); await tick(p);
    // клавиши: стрелки, поворот, удаление, копия
    await p.evaluate((id) => { mapSel = id; mapRender(); document.activeElement && document.activeElement.blur(); }, r);
    for (const k of ["Shift+ArrowRight", "ArrowDown", "r", "Delete", "Control+d"]) await p.keyboard.press(k);
    await tick(p);
    eq(await snap(), before, "ничего не сдвинулось, не повернулось и не удалилось");
    eq(await p.evaluate(() => mapLayout().racks.length), 1, "копия не появилась");
    // панель: размеры недоступны, кнопок двигать нет, полки и ящики — есть
    await p.click('#mapSide [data-rtab="dims"]'); await tick(p);
    eq(await p.$$eval('#mapSide [data-k="w"], #mapSide [data-k="x"]', (a) => a.map((x) => x.disabled)), [true, true], "размеры и место не правятся");
    eq(await p.$$eval('#mapSide [data-act="rot"], #mapSide [data-act="del"], #mapSide [data-act="dup"]', (a) => a.length), 0, "нет поворота, удаления, копии");
    await addBox(p, "green"); await tick(p);
    eq(await p.evaluate(() => mapLayout().boxes.length), 1, "ящик на полку ставится");
    await p.evaluate((id) => { mapSel = id; mapRender(); }, r);
    await p.click('#mapSide [data-rtab="shelves"]'); await tick(p);
    await p.fill('#mapSide [data-k="shelfN"]', "5"); await p.press('#mapSide [data-k="shelfN"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => mapLayout().racks[0].shelves.length), 5, "полки правятся");
    // снять замок — снова двигается
    await p.evaluate(() => { mapSel = null; mapRender(); });
    await p.click('#mapSide .map-sw:has([data-lock="rack"])'); await tick(p);
    await p.evaluate((id) => { mapSel = id; mapRender(); document.activeElement && document.activeElement.blur(); }, r);
    await p.keyboard.press("Shift+ArrowRight"); await tick(p);
    assert(await snap() !== before, "без замка стеллаж двигается");
    await p.waitForFunction(() => !mapDirty, null, { timeout: 6000 });   // сохранилось на сервер
    eq(s.kv("sklad_map_v1").layouts[0].lock, { rack: false, pallet: true }, "замок на сервере");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: ящик мышью в 3D — на другую полку, другой стеллаж и на стопку"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    // стеллажи порознь, сверху видны верхние полки — на них и переносим
    const [ra, rb] = await p.evaluate(() => { const [a, b] = mapLayout().racks; Object.assign(a, { x: 0, y: 0 }); Object.assign(b, { x: 2500, y: 3000 }); mapRender(); return [a.id, b.id]; });
    const top = await p.evaluate(() => mapLayout().racks[0].shelves.length - 1);
    // два ящика на верхней полке стеллажа А
    await p.evaluate((id) => { mapSel = id[0]; mapShelfSel = id[1]; mapRender(); }, [ra, top]);
    await addBox(p, "green"); await tick(p);
    await p.evaluate((id) => { mapSel = id[0]; mapShelfSel = id[1]; mapRender(); }, [ra, top]);
    await addBox(p, "red"); await tick(p);
    const [b1, b2] = await p.evaluate(() => mapLayout().boxes.map((b) => b.id));
    await p.evaluate(() => { mapSel = null; mapSetView("3d"); mapRender(); });
    await tick(p);
    const drag = async (from, to) => {
      await p.mouse.move(from.x, from.y); await p.mouse.down();
      await p.mouse.move(to.x, to.y, { steps: 12 }); await p.mouse.up(); await tick(p);
    };
    // b1 → стеллаж Б, верхняя полка
    const cam = await p.evaluate(() => JSON.stringify(mapLayout().racks));
    await drag(await p.evaluate((id) => map3d.screenOfBox(id), b1), await p.evaluate((r) => map3d.screenOfShelf(r[0], r[1], 400, 200), [rb, top]));
    const m1 = await p.evaluate((id) => { const b = mapLayout().boxes.find((x) => x.id === id); return [b.rack, b.shelf, b.on || null]; }, b1);
    eq(m1, [rb, top, null], "ящик переехал на другой стеллаж и полку");
    eq(await p.evaluate(() => JSON.stringify(mapLayout().racks)), cam, "стеллажи не сдвинулись");
    eq(await p.evaluate(() => mapSel), b1, "ящик выбран");
    // b2 → на b1 сверху
    await drag(await p.evaluate((id) => map3d.screenOfBox(id), b2), await p.evaluate((id) => map3d.screenOfBox(id, 0.85), b1));
    eq(await p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).on, b2), b1, "встал на ящик сверху");
    eq(await p.evaluate((id) => mapBoxAddr(mapLayout(), mapLayout().boxes.find((x) => x.id === id)).slice(0, 3), b2),
      await p.evaluate((id) => mapBoxAddr(mapLayout(), mapLayout().boxes.find((x) => x.id === id)).slice(0, 3), b1), "адрес — тот же стеллаж и полка");
    // отмена — ящик снова на полке без стопки
    await p.evaluate(() => document.activeElement && document.activeElement.blur());
    await p.keyboard.press("Control+z"); await tick(p);
    eq(await p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).on || null, b2), null, "↶ отменяет перенос");
    await p.waitForFunction(() => !mapDirty, null, { timeout: 6000 });   // сохранилось на сервер
    eq(s.kv("sklad_map_v1").layouts[0].boxes.find((x) => x.id === b1).rack, rb, "сохранено на сервере");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: поля «Вглубь» и «От левой стойки» — не за полку и не в соседа"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    await p.evaluate(() => { const r = mapLayout().racks[0]; Object.assign(r, { w: 1080, d: 500 }); mapSel = r.id; mapShelfSel = 0; mapRender(); });
    await addBox(p, "carton"); await tick(p);
    await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapRender(); });
    await addBox(p, "carton"); await tick(p);
    const res = await p.evaluate(() => {
      const L = mapLayout(), [a, b] = L.boxes; a.size = { w: 300, d: 300, h: 200 }; b.size = { w: 300, d: 300, h: 200 };
      Object.assign(a, { x: 0, y: 0 }); Object.assign(b, { x: 600, y: 0 });
      const set = (box, k, v) => { mapSel = box.id; mapApplyField({ dataset: { k }, value: String(v) }); return [box.x, box.y]; };
      return [set(a, "box.y", 900), set(a, "box.y", -500), set(a, "box.x", 9999), set(b, "box.x", 0), set(b, "box.y", 150), mapBoxProblems(mapLayout()).size];
    });
    eq(res, [[0, 200], [0, 0], [300, 0], [0, 0], [0, 150], 0], "вглубь — до задней кромки, вперёд — до края, вбок — до соседа");
    // глубину стеллажа уменьшили, коробку повернули / положили на бок — всё равно не дальше задней кромки
    const res2 = await p.evaluate(() => {
      const L = mapLayout(), r = L.racks[0], [a, b] = L.boxes;
      mapSel = a.id; mapApplyField({ dataset: { k: "box.y" }, value: "900" });   // a у задней кромки: y 200
      mapSel = r.id; mapApplyField({ dataset: { k: "d" }, value: "400" });
      const y1 = a.y;
      a.size = { w: 300, d: 300, h: 450 }; mapSel = a.id; mapApplyField({ dataset: { k: "box.y" }, value: "900" });
      mapSel = a.id; mapBoxRotate("tilt");
      const D = mapBoxDims(a);
      return [y1, a.y + D.d <= 400, a.x + D.w <= mapInnerW(r)];
    });
    eq(res2, [100, true, true], "после смены глубины и «на бок» — на полке");
    // уже вылезшая (старые данные) — при загрузке обратно на полку
    const fixed = await p.evaluate(() => { const d = JSON.parse(JSON.stringify(mapData)); const L = d.layouts.find((x) => x.id === mapLayout().id);
      L.boxes[0].y = 670; L.boxes[0].x = 5000; mapNormalize(d); const b = L.boxes[0], D = mapBoxDims(b, d.types); return [b.y + D.d <= L.racks[0].d, b.x + D.w <= mapInnerW(L.racks[0])]; });
    eq(fixed, [true, true], "старые вылезшие — на полку при загрузке");
    // «Зазор сзади»: до стены свободно — коробки свисают назад на зазор (два ряда по 300 на полке 500), без зазора — нет
    const back = await p.evaluate(() => {
      const L = mapLayout(), r = L.racks[0], [a, b] = L.boxes;
      mapSel = r.id; mapApplyField({ dataset: { k: "d" }, value: "500" }); mapApplyField({ dataset: { k: "back" }, value: "100" });
      Object.assign(a, { x: 0, y: -60 }); Object.assign(b, { x: 0, y: 0 });
      mapSel = b.id; mapApplyField({ dataset: { k: "box.y" }, value: "900" });
      const y1 = b.y, ok = mapBoxProblems(mapLayout()).size;
      mapSel = r.id; mapApplyField({ dataset: { k: "back" }, value: "0" }); mapKeepOnShelves(mapLayout(), mapData.types);
      return [r.back, y1, ok, b.y];
    });
    eq(back, [undefined, 300, 0, 200], "зазор сзади — свес назад, без зазора — до задней кромки");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: слой — в 3D только одна полка на всех стеллажах, перенос по ней"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    for (let i = 0; i < 2; i++) { await mapBtn(p, "#mapAddRackBtn"); await tick(p); }
    const [ra, rb] = await p.evaluate(() => { const [a, b] = mapLayout().racks;
      Object.assign(a, { x: 0, y: 0, w: 1840, d: 500, shelves: [120, 750, 1400] }); Object.assign(b, { x: 2500, y: 0, w: 1840, d: 500, shelves: [120, 750] });
      mapRender(); return [a.id, b.id]; });
    // по ящику на полки 1 и 2 стеллажа А
    for (const sh of [0, 1]) { await p.evaluate((q) => { mapSel = q[0]; mapShelfSel = q[1]; mapRender(); }, [ra, sh]); await addBox(p, "green"); await tick(p); }
    const [b1, b2] = await p.evaluate(() => mapLayout().boxes.map((b) => b.id));
    await p.evaluate(() => { mapSel = null; mapSetView("3d"); mapRender(); }); await tick(p);
    eq(await p.$$eval("#mapLayers button", (a) => a.map((b) => b.textContent)), ["Все", "1", "2", "3"], "слои — по самому высокому стеллажу");
    await p.click('#mapLayers [data-layer="1"]'); await tick(p);
    eq(await p.evaluate((ids) => ids.map((id) => !!map3d.screenOfBox(id)), [b1, b2]), [false, true], "видна только 2-я полка");
    eq(await p.evaluate(() => mapShelfSel), 1, "новые ящики — на этот слой");
    // перетащить на стеллаж Б — встаёт на его 2-ю полку, не на другую
    const st = await p.evaluate((id) => map3d.screenOfBox(id), b2), to = await p.evaluate((r) => map3d.screenOfShelf(r, 1, 600, 200), rb);
    assert(to, "полка 2 стеллажа Б видна");
    await p.mouse.move(st.x, st.y); await p.mouse.down(); await p.mouse.move(to.x, to.y, { steps: 15 }); await p.mouse.up(); await tick(p);
    eq(await p.evaluate((id) => { const b = mapLayout().boxes.find((x) => x.id === id); return [b.rack, b.shelf]; }, b2), [rb, 1], "на 2-ю полку стеллажа Б");
    await p.click('#mapLayers [data-layer=""]'); await tick(p);
    eq(await p.evaluate((ids) => ids.map((id) => !!map3d.screenOfBox(id)), [b1, b2]), [true, true], "«Все» — снова все полки");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: карточка ящика — «Добавить», цвет — правило стеллажа"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    await p.evaluate(() => { const r = mapLayout().racks[0]; Object.assign(r, { w: 1840, d: 500 }); mapShelfSel = 1; mapRender(); });
    // стеллаж: цвет ящиков — в «Размерах», по умолчанию зелёный; «+ Ящик» — без выбора цвета
    eq(await p.$$eval("#mapSide [data-rackcolor]", (a) => a.length), 0, "цвет стеллажа не мешает — спрятан в «Размерах»");
    await p.click('#mapSide [data-add="bin"]'); await tick(p);
    eq(await p.$$eval("#mapSide [data-addbox]", (a) => a.map((b) => b.dataset.addbox)), ["green"], "одна кнопка «Поставить», зелёный");
    await p.click('#mapSide [data-rtab="dims"]'); await tick(p);
    await p.click('#mapSide [data-rackcolor="red"]'); await tick(p);
    eq(await p.evaluate(() => mapLayout().racks[0].bin), "red", "правило стеллажа — красный");
    eq(await p.$$eval("#mapSide [data-add], #mapSide [data-shelfsel]", (a) => a.length), 0, "открыты настройки — добавления нет");
    await p.click('#mapSide [data-rtab="shelves"]'); await tick(p);
    eq(await p.$$eval("#mapSide [data-add], #mapSide [data-act=even]", (a) => a.length), 0, "в «Полках» — нет «Равномерно» и добавления");
    await p.click('#mapSide [data-rtab="shelves"]'); await tick(p);
    await p.click('#mapSide [data-addbox="red"]'); await tick(p);
    const b1 = await p.evaluate(() => { const b = mapSelBox(); return [b.t, b.shelf]; });
    eq(b1, ["red", 1], "ящик — цвета стеллажа, на выбранную полку");
    // карточка ящика: нет кнопок цветов для добавления; «Добавить» → Ящик / Коробка
    eq(await p.$$eval("#mapSide .map-addbox", (a) => a.length), 0, "в карточке ящика нет цветных кнопок добавления");
    eq(await p.isVisible('#mapSide [data-act="addbin"]'), false, "меню свёрнуто");
    await p.click('#mapSide .map-menu > summary'); await p.click('#mapSide [data-act="addbin"]'); await tick(p);
    eq(await p.evaluate(() => { const b = mapSelBox(); return [b.t, b.shelf, mapLayout().boxes.length]; }), ["red", 1, 2], "«Добавить → Ящик» — цвета стеллажа, та же полка");
    // цвет конкретного ящика — точками в карточке
    await p.click('#mapSide [data-boxcolor="blue"]'); await tick(p);
    eq(await p.evaluate(() => mapSelBox().t), "blue", "цвет ящика меняется в карточке");
    await p.click('#mapSide .map-menu > summary'); await p.click('#mapSide [data-act="addcarton"]'); await tick(p);
    eq(await p.evaluate(() => mapSelBox().t), "carton", "«Добавить → Коробка»");
    eq(await p.$$eval("#mapSide [data-boxcolor]", (a) => a.length), 0, "у коробки цвета нет");
    // одна деталь — без пустой строки; «+ Деталь» — добавляет строку
    await p.evaluate(() => mapEdit(() => { mapSelBox().items = [{ code: "1", name: "A", qty: 1 }]; }));
    eq(await p.$$eval('#mapSide [data-k="item.part"]', (a) => a.length), 1, "лишней пустой строки нет");
    await p.click('#mapSide [data-act="moreitem"]'); await tick(p);
    eq(await p.$$eval('#mapSide [data-k="item.part"]', (a) => a.length), 2, "«+ Деталь» — ещё строка");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: ящик в 3D с нижней полки не улетает на полки соседних стеллажей"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    for (let i = 0; i < 2; i++) { await mapBtn(p, "#mapAddRackBtn"); await tick(p); }
    // А и Б — рядом у стены
    const [ra, rb] = await p.evaluate(() => { const [a, b] = mapLayout().racks;
      Object.assign(a, { x: 0, y: 0, w: 1840, d: 500 }); Object.assign(b, { x: 2000, y: 0, w: 1000, d: 500 });
      mapSel = a.id; mapShelfSel = 0; mapRender(); return [a.id, b.id]; });
    await addBox(p, "carton"); await tick(p);
    const id = await p.evaluate(() => { const b = mapLayout().boxes[0]; b.size = { w: 440, d: 370, h: 415 }; mapSel = null; mapSetView("3d"); mapRender(); return b.id; });
    await tick(p);
    const at = () => p.evaluate((id) => { const b = mapLayout().boxes.find((x) => x.id === id), q = mapBoxPos(mapLayout(), b); return [q.rack, q.shelf, q.x]; }, id);
    // вдоль нижней полки — остаётся на ней (скользит по полке за курсором)
    const along = async (pts) => {   // середина коробки идёт за курсором по нижней полке
      const g = await grabAt();
      await p.mouse.move(g.st.x, g.st.y); await p.mouse.down();
      for (const q of pts) { const sc = await aim(g, q[0], 0, q[1], q[2]); await p.mouse.move(sc.x, sc.y, { steps: 10 }); }
      await p.mouse.up(); await tick(p);
    };
    // взять коробку за переднюю грань; цель — где должна оказаться середина коробки (с поправкой на точку, за которую взяли)
    const grabAt = () => p.evaluate((id) => { const L = mapLayout(), b = L.boxes.find((x) => x.id === id), q = mapBoxPos(L, b), D = mapBoxDims(b);
      const st = map3d.screenOfBox(id, 0.3), h = map3d.shelfAt(st.x, st.y, q.rack, q.shelf);
      return { st, dx: h.x - (q.x + D.w / 2), dy: h.depth - (q.y + D.d / 2) }; }, id);
    const aim = (g, r, sh, X, Y) => p.evaluate((a) => map3d.screenOfShelf(a[0], a[1], a[2], a[3]), [r, sh, X + g.dx, Y + g.dy]);
    // просто нажать (даже с дрожанием мыши в 3 px) — коробка остаётся на месте
    const pos0 = await at(), g0 = await grabAt();
    await p.mouse.move(g0.st.x, g0.st.y); await p.mouse.down(); await p.mouse.move(g0.st.x + 3, g0.st.y + 2); await p.mouse.up(); await tick(p);
    eq(await at(), pos0, "нажатие без переноса — коробка не прыгает");
    // пока тащим — данные не меняются (едет копия), решается при отпускании
    const s1 = await aim(g0, ra, 0, 1300, 200);
    await p.mouse.move(g0.st.x, g0.st.y); await p.mouse.down(); await p.mouse.move(s1.x, s1.y, { steps: 10 });
    eq(await at(), pos0, "во время переноса данные не меняются");
    await p.mouse.up(); await tick(p);
    assert((await at())[2] > 600, "после отпускания — на новом месте: " + (await at())[2]);
    await p.keyboard.press("Control+z"); await tick(p);
    await along([[ra, 1000, 200], [ra, 1300, 200]]);
    const a1 = await at(); eq(a1[1], 0, "по нижней полке А"); assert(a1[2] > 600, "уехал вправо: " + a1[2]);
    // глубже: стеллаж 500, коробка 370 — от края до 130 мм вглубь; полка не меняется
    const dep = () => p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).y, id);
    const X = a1[2] + 220;
    await along([[ra, X, 200], [ra, X, 500]]);
    eq([...(await at()).slice(0, 2), await dep()], [ra, 0, 130], "задвинул вглубь до упора, на той же полке");
    await along([[ra, X, 200], [ra, X, -100]]);
    eq([(await at())[1], await dep()], [0, 0], "и обратно к краю");
    // вверх на третью полку (курсор — на её полке) и обратно вниз
    const go = async (pts) => {
      const g = await grabAt();
      await p.mouse.move(g.st.x, g.st.y); await p.mouse.down();
      for (const q of pts) { const sc = await aim(g, q[0], q[1], q[2], q[3]); await p.mouse.move(sc.x, sc.y, { steps: 10 }); }
      await p.mouse.up(); await tick(p);
    };
    await go([[ra, 2, 1300, 150]]);
    const up = await at(); eq([up[0], up[1]], [ra, 2], "на третью полку А");
    await go([[ra, 0, 1500, 150]]);
    const dn = await at(); eq([dn[0], dn[1]], [ra, 0], "обратно на нижнюю полку А");
    // на другой стеллаж — на его полку
    await go([[rb, 4, 500, 250]]);
    eq((await at())[0], rb, "перешёл на стеллаж Б");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: ящик не заезжает в соседа — встаёт вплотную"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    const r = await p.evaluate(() => { const r = mapLayout().racks[0]; r.w = 1840; r.d = 500; mapSel = r.id; mapShelfSel = 0; mapRender(); return r.id; });
    for (let i = 0; i < 2; i++) { await p.evaluate((id) => { mapSel = id; mapShelfSel = 0; mapRender(); }, r); await addBox(p, "green"); await tick(p); }
    const [b1, b2] = await p.evaluate(() => { const [a, b] = mapLayout().boxes; a.x = 0; b.x = 1000; mapRender(); return [a.id, b.id]; });
    const X = (id) => p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).x, id);
    // вид спереди: тянем второй ящик влево на первый — встаёт вплотную справа от него
    await p.evaluate((id) => { mapSel = id; mapSetView("front"); mapRender(); }, b2);
    const g = await (await p.$(`#mapFront [data-box="${b2}"]`)).boundingBox();
    const g1 = await (await p.$(`#mapFront [data-box="${b1}"]`)).boundingBox();
    await p.mouse.move(g.x + g.width / 2, g.y + g.height * 0.8); await p.mouse.down();
    await p.mouse.move(g1.x + g1.width * 1.3, g.y + g.height * 0.8, { steps: 15 });
    // пока тащим — ящик едет за курсором, данные не меняются
    const gb = await (await p.$(`#mapFront [data-box="${b2}"]`)).boundingBox();
    assert(Math.abs(gb.x + gb.width / 2 - (g1.x + g1.width * 1.3)) < 4, "ящик идёт за мышью");
    eq(await X(b2), 1000, "до отпускания — на старом месте");
    await p.mouse.up(); await tick(p);
    eq(await X(b2), 310, "вплотную к соседу (310 мм — ширина ящика)");
    eq(await p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).on || null, b2), null, "не встал сверху");
    // стрелкой влево — дальше не двигается
    await p.evaluate((id) => { mapSel = id; mapRender(); document.activeElement && document.activeElement.blur(); }, b2);
    await p.keyboard.press("Shift+ArrowLeft"); await tick(p);
    eq(await X(b2), 310, "стрелкой в соседа не заезжает");
    eq(await p.evaluate(() => mapBoxProblems(mapLayout()).size), 0, "нет пересечений");
    // зажатый соседями: 90° не встаёт — сразу 180°
    await p.evaluate(([a, b]) => { const L = mapLayout(), A = L.boxes.find((x) => x.id === a), B = L.boxes.find((x) => x.id === b); B.x = 310; B.rot = 0; A.rot = 0;
      const r = L.racks[0]; r.w = 620 + 80; mapSel = a; mapRender(); }, [b1, b2]);
    await p.click('#mapSide [data-act="rot"]'); await tick(p);
    eq(await p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).rot, b1), 2, "нижний зажатый ящик — на 180°");
    await p.evaluate(() => { const r = mapLayout().racks[0]; r.w = 1840; mapRender(); });
    // крестик закрывает панель, кнопки «Готово» нет
    eq(await p.$$eval('#mapSide .map-btns [data-act="desel"]', (a) => a.length), 0, "нет «Готово»");
    await p.click('#mapSide .map-title .map-close'); await tick(p);
    eq(await p.evaluate(() => mapSel), null, "× закрыл");
    // «+ Сверху» и «Ещё такой» — копия с той же деталью, количеством и названием
    await p.evaluate((id) => { const b = mapLayout().boxes.find((x) => x.id === id); b.items = [{ code: "524TZ80-01-0", name: "Колодка", qty: 20 }]; b.label = "Колодки"; mapSel = id; mapRender(); }, b1);
    await p.click('#mapSide .map-menu > summary'); await p.click('#mapSide [data-act="stack"]'); await tick(p);
    eq(await p.evaluate(() => { const b = mapSelBox(); return [b.on, b.items, b.label]; }), [b1, [{ code: "524TZ80-01-0", name: "Колодка", qty: 20 }], "Колодки"], "+ Сверху — такой же");
    await p.click('#mapSide .map-menu > summary'); await p.click('#mapSide [data-act="dup"]'); await tick(p);
    eq(await p.evaluate(() => { const b = mapSelBox(); return [b.items[0].qty, b.label]; }), [20, "Колодки"], "Ещё такой — такой же");
    await p.evaluate((id) => { mapLayout().boxes = mapLayout().boxes.slice(0, 2); mapSel = id; mapRender(); }, b2);   // копии убираем
    // серединой над соседом — встаёт на него сверху
    const h2 = await (await p.$(`#mapFront [data-box="${b2}"]`)).boundingBox(), h1 = await (await p.$(`#mapFront [data-box="${b1}"]`)).boundingBox();
    await p.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2); await p.mouse.down();
    await p.mouse.move(h1.x + h1.width / 2, h1.y - h1.height / 2, { steps: 15 }); await p.mouse.up(); await tick(p);
    eq(await p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).on, b2), b1, "встал на соседа сверху");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: коробку поворачивают и кладут на бок"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    await p.evaluate(() => { const r = mapLayout().racks[0]; r.w = 1840; r.d = 500; r.shelves = [120, 800, 1400]; mapSel = r.id; mapShelfSel = 0; mapRender(); });
    await addBox(p, "carton"); await tick(p);
    const id = await p.evaluate(() => { const b = mapLayout().boxes[0]; b.size = { w: 440, d: 370, h: 415 }; mapSel = b.id; mapRender(); return b.id; });
    const dims = () => p.evaluate((id) => { const b = mapLayout().boxes.find((x) => x.id === id); const D = mapBoxDims(b); return [D.w, D.d, D.h]; }, id);
    eq(await dims(), [440, 370, 415], "стоит");
    await p.click('#mapSide [data-act="rot"]'); await tick(p);
    eq(await dims(), [370, 440, 415], "↻ — вокруг вертикали");
    await p.click('#mapSide [data-act="rot"]'); await tick(p);
    await p.click('#mapSide [data-act="tilt"]'); await tick(p);
    eq(await dims(), [415, 370, 440], "на боку");
    await p.click('#mapSide [data-act="tilt"]'); await tick(p);
    eq(await dims(), [440, 415, 370], "лёжа");
    await p.evaluate(() => document.activeElement && document.activeElement.blur());
    await p.keyboard.press("t"); await tick(p);
    eq(await dims(), [440, 370, 415], "T — снова стоя");
    eq(await p.evaluate((id) => "tilt" in mapLayout().boxes.find((x) => x.id === id), id), false, "стоя — без лишнего поля");
    await p.keyboard.press("Control+z"); await tick(p);
    eq(await dims(), [440, 415, 370], "↶ отменяет поворот");
    // поворот — 4 положения: 0, 90, 180, 270 и снова 0
    const rots = [];
    for (let i = 0; i < 4; i++) { await p.click('#mapSide [data-act="rot"]'); await tick(p); rots.push(await p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).rot, id)); }
    eq(rots.map((r) => (r + 4 - rots[3]) % 4), [1, 2, 3, 0], "↻ — по кругу на 90°");
    // у пластикового ящика кнопки «На бок» нет
    await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapShelfSel = 1; mapRender(); });
    await addBox(p, "green"); await tick(p);
    await p.evaluate(() => { mapSel = mapLayout().boxes[1].id; mapRender(); });
    eq(await p.$$eval('#mapSide [data-act="tilt"]', (a) => a.length), 0, "у ящика — только поворот");
    eq(await p.$$eval('#mapSide [data-act="rot"]', (a) => a.length), 1, "поворот на виду");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: стеллаж лицом в проход — кнопкой и сам у стены"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    // старые данные: стеллаж у левой стены лицом в стену — разворачивается, ящик остаётся на месте
    const n = await p.evaluate(() => {
      const d = mapNormalize({ v: 5, cur: "L", types: JSON.parse(JSON.stringify(MAP_DEF_TYPES)), layouts: [{ id: "L", name: "x", cage: { w: 4100, d: 6000, h: 2500, door: { side: "e", off: 2300, w: 900 } },
        racks: [{ id: "a", name: "А", x: 0, y: 0, rot: 90, w: 1840, d: 450, h: 2000, shelves: [120, 1050] }, { id: "b", name: "Б", x: 2000, y: 0, rot: 0, w: 1000, d: 500, h: 2000, shelves: [120] }],
        pallets: [], boxes: [{ id: "x", t: "green", rack: "a", shelf: 0, x: 0, y: 0, on: null, rot: 0, items: [] }] }] });
      const L = d.layouts[0]; return [d.v, L.racks.map((r) => r.rot), L.boxes[0].x];
    });
    eq(n, [7, [270, 0], 1760 - 310], "лицом в стену → в проход, ящик на том же месте");
    // v7: лицом в сетку, а сзади другой стеллаж — тоже внутрь; ящики, повёрнутые на 180° ради наклейки, — снова 0°
    const n7 = await p.evaluate(() => {
      const d = mapNormalize({ v: 6, cur: "L", types: JSON.parse(JSON.stringify(MAP_DEF_TYPES)), layouts: [{ id: "L", name: "x", cage: { w: 4100, d: 6000, h: 2500, door: { side: "e", off: 2300, w: 900 } },
        racks: [{ id: "k", name: "К", x: 0, y: 5000, rot: 180, w: 1840, d: 500, h: 2000, shelves: [120] }, { id: "i", name: "И", x: 0, y: 5500, rot: 0, w: 1840, d: 500, h: 2000, shelves: [120] }],
        pallets: [], boxes: [{ id: "a", t: "green", rack: "i", shelf: 0, x: 0, y: 0, on: null, rot: 0, items: [] }, { id: "b", t: "green", rack: "i", shelf: 0, x: 0, y: 0, on: "a", rot: 2, items: [] }] }] });
      const L = d.layouts[0]; return [d.v, L.racks.map((r) => r.rot), L.boxes.map((b) => b.rot)];
    });
    eq(n7, [7, [180, 180], [0, 0]], "И лицом внутрь, наклейки внутрь");
    // кнопка
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    await p.evaluate(() => { const r = mapLayout().racks[0]; Object.assign(r, { x: 1000, y: 2000, rot: 0, w: 1000 }); mapSel = r.id; mapShelfSel = 0; mapRender(); });
    await addBox(p, "green"); await tick(p);
    await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapRender(); });
    await p.click('#mapSide [data-rtab="dims"]'); await tick(p);
    // одна кнопка «Повернуть на 90°»: вокруг своей оси, ящики — вместе со стеллажом; 4 нажатия — полный круг
    eq(await p.$$eval('#mapSide [data-act="flip"]', (a) => a.length), 0, "отдельной кнопки «Лицом в другую сторону» нет");
    const at = () => p.evaluate(() => { const r = mapLayout().racks[0]; return [r.rot, r.x, r.y, mapLayout().boxes[0].x]; });
    await p.click('#mapSide [data-act="rot"]'); await tick(p);
    eq(await at(), [90, 1250, 1750, 0], "90° — вокруг центра, ящик на своём месте стеллажа");
    await p.click('#mapSide [data-act="rot"]'); await tick(p);
    eq(await at(), [180, 1000, 2000, 0], "180° — лицом в другую сторону, на том же месте");
    await p.click('#mapSide [data-act="rot"]'); await tick(p); await p.click('#mapSide [data-act="rot"]'); await tick(p);
    eq(await at(), [0, 1000, 2000, 0], "4 нажатия — полный круг");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: название стеллажа и паллеты — в заголовке, занятое меняется местами"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    const [a, b] = await p.evaluate(() => mapLayout().racks.map((r) => r.id));
    await p.evaluate((id) => { mapSel = id; mapRender(); }, a);
    await p.fill('#mapSide .map-title [data-k="name"]', "Ж"); await p.press('#mapSide .map-title [data-k="name"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => mapLayout().racks.map((r) => r.name)), ["Ж", "Б"], "переименован в заголовке");
    await p.fill('#mapSide .map-title [data-k="name"]', "Б"); await p.press('#mapSide .map-title [data-k="name"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => mapLayout().racks.map((r) => r.name)), ["Б", "Ж"], "занятое — поменялись названиями");
    const [p1, p2] = await p.evaluate(() => mapLayout().pallets.map((x) => x.id));
    await p.evaluate((id) => { mapSel = id; mapRender(); }, p2);
    await p.fill('#mapSide .map-title [data-k="name"]', "П1"); await p.press('#mapSide .map-title [data-k="name"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => mapLayout().pallets.map((x) => x.name)), ["П2", "П1"], "паллеты — тоже");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: расстояния до соседей — на плане, в 3D и полями в см"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    // две паллеты в ряд по X, между ними 300 мм
    await p.evaluate(() => { mapEdit(() => { const L = mapLayout(), [a, b] = L.pallets; const Y = L.cage.d + 800; L.hall.d = Math.max(L.hall.d, Y + 3000); L.hall.w = Math.max(L.hall.w, 9000); a.x = 5000; a.y = Y; a.w = 1200; a.d = 1200; a.rot = 0; b.x = 6500; b.y = Y; b.w = 1200; b.d = 1200; b.rot = 0; L.pallets.length = 2; }); mapSel = mapLayout().pallets[0].id; mapRender(); });
    const g = await p.evaluate(() => mapGaps(mapLayout(), mapFind(mapSel)).map((x) => [x.dir, x.gap, x.to]));
    eq(g.find((x) => x[0] === "r"), ["r", 300, "П2"], "справа — до П2");
    eq(g.find((x) => x[0] === "l"), ["l", 5000, "стена"], "слева — до стены");
    eq(g.find((x) => x[0] === "u"), ["u", 800, "сетка"], "сверху — до сетки склада деталей");
    eq(await p.$$eval("#mapPlan .mp-dim", (a) => a.length), g.length, "на плане — размерные линии");
    assert(await p.$$eval("#mapPlan .mp-dim text", (a) => a.some((t) => t.textContent === "30 см")), "подпись 30 см");
    // поле: 12 см до П2 — паллета встаёт точно, без шага сетки
    eq(await p.$$eval('#mapSide .map-tabbody', (a) => a.length), 0, "настройки свёрнуты — три кнопки в строку");
    eq(await p.$$eval('#mapSide .map-rtabs [data-rtab]', (a) => a.map((b) => b.dataset.rtab)), ["dims", "gaps"], "у паллеты — Размеры и Расстояния");
    await p.click('#mapSide [data-rtab="gaps"]'); await tick(p);
    await p.fill('#mapSide [data-k="gap.r"]', "12"); await p.press('#mapSide [data-k="gap.r"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => mapLayout().pallets[0].x), 6500 - 1200 - 120, "до П2 ровно 12 см");
    // Ctrl+стрелка — по 1 см
    await p.evaluate(() => document.activeElement && document.activeElement.blur());
    await p.keyboard.press("Control+ArrowLeft"); await tick(p);
    eq(await p.evaluate(() => mapLayout().pallets[0].x), 6500 - 1200 - 130, "Ctrl+← — на 1 см");
    // ничего не выбрано — размеров нет
    await p.evaluate(() => { mapSel = null; mapRender(); });
    eq(await p.$$eval("#mapPlan .mp-dim", (a) => a.length), 0, "без выбора — без размеров");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад и карта: «Размер Д/Ш/В» и коробка с деталью — размер и количество со «Склада»"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(p, 200);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await quiet(p, 150);
    const lab = await p.$$eval("#whEditOverlay .field-label", (a) => a.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
    eq(lab.indexOf("Размер, мм"), lab.indexOf("В коробке") + 1, "сразу после «В коробке»");
    await p.fill("#whEditDimL", "400"); await p.fill("#whEditDimW", "300"); await p.click("#whEditSave"); await quiet(p, 150);
    eq(await p.evaluate(() => "dims" in warehouse.parts.find((x) => x.code === "333")), false, "два числа — не сохранилось");
    await p.fill("#whEditBox", "20"); await p.fill("#whEditDimH", "250"); await p.click("#whEditSave"); await quiet(p, 200);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").dims), [400, 300, 250], "размер сохранён");
    await sync(p); eq(s.kv("potreblenie_warehouse_v1").parts.find((x) => x.code === "333").dims, [400, 300, 250], "ушло на сервер");
    // карта: коробка с деталью — размер Ш×Д×В и количество «В коробке»
    await openTab(p, "#tabMapBtn"); await quiet(p, 300);
    await mapBtn(p, "#mapAddRackBtn"); await quiet(p, 100);
    await p.evaluate(() => { const r = mapLayout().racks[0]; r.w = 1840; r.d = 450; r.shelves = [100, 730, 1370, 2000]; mapRender(); });
    const lbl = await p.evaluate(() => mapPartLabel(warehouse.parts.find((x) => x.code === "333")));
    // сначала полка, потом «+ Коробка»: деталь подставляет количество и размер, «Поставить» — на выбранную полку
    eq(await p.$$eval('#mapSide [data-shelfsel]', (a) => a.length), 4, "полки — кнопками");
    eq(await p.$$eval('#mapSide .map-addform', (a) => a.length), 0, "форма добавления свёрнута");
    await p.click('#mapSide [data-add="carton"]'); await tick(p);
    await p.fill('#mapSide [data-k="add.part"]', lbl); await p.press('#mapSide [data-k="add.part"]', "Enter"); await tick(p);
    eq(await p.$$eval('#mapSide .map-addform [data-k^="add."]', (a) => a.map((x) => [x.dataset.k, x.value])), [["add.part", lbl], ["add.qty", "20"], ["add.w", "300"], ["add.d", "400"], ["add.h", "250"]], "количество и размер со «Склада»");
    await p.click('#mapSide [data-addbox="carton"]'); await tick(p);
    const b = await p.evaluate(() => { const b = mapLayout().boxes[0]; return { t: b.t, size: b.size, items: b.items.map((i) => [i.code, i.qty]), y: b.y, bad: mapBoxProblems(mapLayout()).has(b.id) }; });
    eq([b.t, b.size, b.items], ["carton", { w: 300, d: 400, h: 250 }, [["333", 20]]], "коробка детали: 300 спереди × 400 вглубь × 250, 20 шт");
    eq(b.bad, false, "встала без ошибок");
    // ящик 500 вглубь на полке 450 — свисает вперёд на 50, без подсветки
    await addBox(p, "green").catch(async () => { await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapRender(); }); await addBox(p, "green"); });
    await quiet(p, 100);
    eq(await p.evaluate(() => { const b = mapLayout().boxes[1]; return [b.y, mapBoxProblems(mapLayout()).has(b.id)]; }), [-50, false], "ящик глубже полки свисает вперёд");
    // обычная коробка + деталь в «Содержимое» — тоже подхватывает размер и количество
    await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapRender(); });
    await p.fill('#mapSide [data-k="add.part"]', ""); await p.press('#mapSide [data-k="add.part"]', "Enter"); await tick(p);
    await addBox(p, "carton"); await quiet(p, 100);
    await p.fill('#mapSide [data-k="item.part"][data-i="0"]', lbl); await p.press('#mapSide [data-k="item.part"][data-i="0"]', "Enter"); await quiet(p, 100);
    eq(await p.evaluate(() => { const b = mapLayout().boxes[2]; return [b.size, b.items[0].qty]; }), [{ w: 300, d: 400, h: 250 }, 20], "деталь в коробке — размер и количество со «Склада»");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: ящик с деталями — куча внутри и название спереди, пустой — пустой"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    for (let i = 0; i < 3; i++) await addBox(p, "green");
    const lbl = await p.evaluate(() => mapPartLabel(warehouse.parts.find((x) => x.code === "333")));
    const name = await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").name);
    await p.evaluate(() => { mapSel = mapLayout().boxes[0].id; mapRender(); });
    await p.fill('#mapSide [data-k="item.part"][data-i="0"]', lbl); await p.press('#mapSide [data-k="item.part"][data-i="0"]', "Enter"); await tick(p);
    eq(await p.inputValue('#mapSide [data-k="box.label"]'), name, "«Наименование» — как у детали на складе");
    const opt = await p.evaluate(() => { const it = warehouse.parts.find((x) => modelsOf(x).length); const o = it && [...document.querySelectorAll("#mapPartsList option")].find((e) => e.value === mapPartLabel(it)); return o ? [o.label, modelsOf(it).map((m) => m.replace(/^YGW\s*/i, "")).join(", ")] : null; });
    assert(opt && opt[0] === opt[1], "в списке деталей — модель самоката: " + JSON.stringify(opt));
    await p.evaluate(() => { const L = mapLayout(); mapEdit(() => { L.boxes[1].items = [{ code: "", name: "Болт без кода", qty: 2 }]; }); });
    await tick(p);
    eq(await p.evaluate(() => mapBoxes3d(mapLayout()).map((b) => [b.fill.length, b.label])), [[1, name], [1, "Болт без кода"], [0, ""]], "куча и название у наполненных, пустой — пустой");
    const ids = await p.evaluate(() => mapLayout().boxes.map((b) => b.id));
    eq(await p.$$eval(`#mapFront image`, (a) => a.length), 0, "фото нет");
    eq(await p.$eval(`#mapFront [data-box="${ids[0]}"] .mf-name title`, (e) => e.textContent), name, "спереди — название");
    eq(await p.$$eval(`#mapFront [data-box="${ids[2]}"] .mf-pile, #mapFront [data-box="${ids[2]}"] .mf-name`, (a) => a.length), 0, "пустой — пустой");
    // своё название — вручную; пустое — снова как у детали
    await p.evaluate((id) => { mapSel = id; mapRender(); }, ids[0]);
    await p.fill('#mapSide [data-k="box.label"]', "Колодки"); await p.press('#mapSide [data-k="box.label"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => [mapLayout().boxes[0].label, mapBoxes3d(mapLayout())[0].label]), ["Колодки", "Колодки"], "своё название");
    await p.fill('#mapSide [data-k="box.label"]', ""); await p.press('#mapSide [data-k="box.label"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => ["label" in mapLayout().boxes[0], mapBoxLabel(mapLayout().boxes[0])]), [false, name], "пусто — снова как у детали");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: ящики на полках — в ряд, стопкой, детали, вид спереди"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabMapBtn"); await tick(p);
    await mapBtn(p, "#mapAddRackBtn"); await tick(p);
    eq(await p.evaluate(() => mapData.types.map((t) => [t.name, t.w, t.d, t.h])), [["Зелёный", 310, 500, 250], ["Красный", 310, 500, 250], ["Синий", 310, 500, 250]], "типы по умолчанию — 310 × 500 × 250");
    // стеллаж под три ящика в ряд, между полками — на два ящика стопкой
    await p.evaluate(() => { const r = mapLayout().racks[0]; r.w = 1080; r.shelves = [100, 700, 1300, 1900]; mapRender(); });
    for (let i = 0; i < 4; i++) await addBox(p, "green");
    await tick(p);
    const B = () => p.evaluate(() => mapLayout().boxes.map((b) => ({ x: b.x, y: b.y, on: !!b.on, addr: mapBoxAddr(mapLayout(), b) })));
    let bx = await B();
    eq(bx.slice(0, 3).map((b) => [b.x, b.y, b.on]), [[0, 0, false], [310, 0, false], [620, 0, false]], "три в ряд у края полки");
    eq([bx[3].on, bx[3].addr], [true, "А-1-1 · ярус 2"], "четвёртый — сверху на стопку");
    eq(bx[0].addr, "А-1-1", "адрес нижнего");
    eq(await p.evaluate(() => mapFrontView), true, "открылся вид спереди");
    eq(await p.$$eval("#mapFront .mf-box", (a) => a.length), 4, "ящики на виде спереди");
    // детали в ящик
    await p.evaluate(() => { mapSel = mapLayout().boxes[1].id; mapRender(); });
    await p.fill('#mapSide [data-k="item.part"][data-i="0"]', "333"); await p.press('#mapSide [data-k="item.part"][data-i="0"]', "Enter"); await tick(p);
    await p.fill('#mapSide [data-k="item.qty"][data-i="0"]', "12"); await p.press('#mapSide [data-k="item.qty"][data-i="0"]', "Enter"); await tick(p);
    const it = await p.evaluate(() => mapLayout().boxes[1].items);
    eq([it.length, it[0].code, it[0].qty], [1, "333", 12], "деталь по коду и количество");
    assert(it[0].name, "название подставилось со склада");
    // перетащить третий ящик на второй — встаёт сверху
    const c = await p.$eval(`#mapFront [data-box="${await p.evaluate(() => mapLayout().boxes[2].id)}"] rect`, (r) => { const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, h: b.height }; });
    const t2 = await p.$eval(`#mapFront [data-box="${await p.evaluate(() => mapLayout().boxes[1].id)}"] rect`, (r) => { const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + 4 }; });
    await p.mouse.move(c.x, c.y); await p.mouse.down(); await p.mouse.move(t2.x, t2.y, { steps: 8 }); await p.mouse.up(); await tick(p);
    bx = await B();
    eq([bx[2].on, bx[2].addr], [true, "А-1-2 · ярус 2"], "отпустили на ящик — встал сверху");
    // полка выше — стрелкой
    await p.evaluate(() => { mapSel = mapLayout().boxes[0].id; mapRender(); document.activeElement && document.activeElement.blur(); });
    await p.keyboard.press("ArrowUp"); await tick(p);
    bx = await B();
    eq([bx[0].addr, bx[3].addr], ["А-2-1", "А-2-1 · ярус 2"], "стопка уехала на полку выше целиком");
    // удалить нижний — верхний опускается
    await p.evaluate(() => { mapSel = mapLayout().boxes[0].id; mapBoxDelete(); }); await tick(p);
    bx = await B();
    eq([bx.length, bx[2].on, bx[2].addr], [3, false, "А-2-1"], "удалили нижний — верхний встал на полку");
    // не влезает по высоте — подсветка
    await p.evaluate(() => { const L = mapLayout(); mapSel = L.boxes[1].id; mapBoxStack(); mapBoxStack(); });
    eq(await p.evaluate(() => mapBoxProblems(mapLayout()).size > 0), true, "третий ярус не влезает — отмечен");
    await p.waitForFunction(() => !mapDirty, null, { timeout: 6000 });   // сохранилось на сервер
    const sv = s.kv("sklad_map_v1");
    eq([sv.types.length, sv.layouts[0].boxes.length], [3, 5], "ящики на сервере");
    // коробка — свой размер у каждой, новая берёт размер последней
    await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapRender(); });
    await addBox(p, "carton"); await tick(p);
    await p.fill('#mapSide [data-k="box.w"]', "600"); await p.press('#mapSide [data-k="box.w"]', "Enter");
    await p.fill('#mapSide [data-k="box.h"]', "250"); await p.press('#mapSide [data-k="box.h"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => { const b = mapSelBox(); return [b.t, mapBoxDims(b).w, mapBoxDims(b).h]; }), ["carton", 600, 250], "размер коробки");
    eq(await p.$$eval("#mapFront .mf-tape", (a) => a.length), 1, "коробка на виде спереди");
    await addBox(p, "carton"); await tick(p);
    eq(await p.evaluate(() => { const b = mapSelBox(); return [mapBoxDims(b).w, mapBoxDims(b).d, mapBoxDims(b).h]; }), [600, 300, 250], "новая коробка — размер последней");
    await p.fill('#mapSide [data-k="box.w"]', "350"); await p.press('#mapSide [data-k="box.w"]', "Enter"); await tick(p);
    eq(await p.evaluate(() => mapLayout().boxes.filter((b) => b.t === "carton").map((b) => mapBoxDims(b).w)), [600, 350], "у каждой коробки свой размер");
    await p.click('#mapViewSeg [data-view="3d"]'); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 });
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },
};
