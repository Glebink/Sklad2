/* Тесты: «Учёт»: заявки, подсказки, ключевые слова, сменщик, вкладки, шапка, обмен между устройствами. Запуск — из tests/run.js. */
const { device, sync, quiet, names, addItem, assert, eq, STOCK, seededServer, TODAY } = require("./helpers");

module.exports = {
  async "учёт: заявка, позиции, количество, отмена, обмен с сервером"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/");
    await sync(p);
    eq(await p.evaluate(() => warehouse.parts.length), 4, "склад пришёл с сервера");
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    const key = await p.evaluate(() => currentDate);
    eq(key, TODAY(), "заявка на сегодня по Москве");
    await addItem(p, "Болт М6", 3);
    await addItem(p, "Болт М6", 2);
    await addItem(p, "Мотор-колесо", 1);
    eq(await p.evaluate((k) => dataByDate[k].counts, key), { "code::111": 5, "code::333": 1 }, "повторный ввод прибавляет количество");
    await p.click("#undoBtn"); await quiet(p, 100);
    eq(await names(p, key), ["Болт М6"], "отмена убирает последнюю позицию");
    await p.click("#redoBtn"); await quiet(p, 100);
    await sync(p);
    eq(s.kv("potreblenie_data_by_date_v3")[key].sections.parts.length, 2, "заявка ушла на сервер");
    eq(await p.$$eval("#ticketCards .t-card", (a) => a.length), 1, "карточка в списке");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "учёт на телефоне: «Отметить все», строки карточками, долгое нажатие на число — окно количества"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 760, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.tap("#ticketNewBtn"); await p.tap("#newTicketYes"); await quiet(p, 200);
    await addItem(p, "Болт М6", 3); await addItem(p, "Мотор-колесо", 2);
    const state = () => p.evaluate(() => ({ all: document.querySelector(".ca-all-chip .ca-check-all").classList.contains("on"), on: document.querySelectorAll("#body-parts .chk-toggle.on").length }));
    await p.tap('#body-parts tr[data-key="code::111"] .chk-toggle'); await quiet(p, 100);
    eq(await state(), { all: false, on: 1 }, "одна отмечена — главная не отмечена");
    await p.tap(".ca-all-chip"); await quiet(p, 100);
    eq(await state(), { all: true, on: 2 }, "главная — отметить все");
    await p.tap(".ca-all-chip"); await quiet(p, 100);
    eq(await state(), { all: false, on: 0 }, "ещё раз — снять со всех");
    // долгое нажатие на число — окно количества; короткое — нет
    const qty = '#body-parts tr[data-key="code::111"] .ca-qty';
    const hold = async (ms) => { const r = await p.$eval(qty, (e) => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }); await p.mouse.move(r[0], r[1]); await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up(); await p.waitForTimeout(300); };
    await hold(120);
    eq(await p.isVisible("#caQtySheet .modal-box"), false, "короткое нажатие окно не открывает");
    await hold(650);
    eq([await p.isVisible("#caQtySheet .modal-box"), await p.inputValue("#caqVal")], [true, "3"], "долгое — окно с количеством");
    eq([await p.isVisible("#caqChipsAdd"), await p.isVisible("#caqChipsSet")], [true, false], "долгое нажатие — прежние кнопки +5 / +10 / +25");
    await p.tap('#caQtySheet .caq-chips [data-d="10"]'); await p.tap('#caQtySheet .caq-btn[data-d="-1"]'); await p.tap("#caqDone"); await quiet(p, 150);
    eq(await p.textContent(qty + " b"), "12", "+10 и −1 → 12");
    eq(await p.$$eval('#body-parts tr[data-key="code::111"] td', (a) => a.length), 3, "в строке: ✓, название с кодом, число");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "список заявок: группы «Сегодня / Вчера / Ранее», кольцо «учтено», чужой автор, действия долгим нажатием"() {
    const s = seededServer(), day = (n) => new Date(Date.now() + 3 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
    const it = (c, n) => ({ code: c, name: n }), T = day(0), Y = day(1), E = day(4);
    s.db.sklad_kv.find((r) => r.key === "potreblenie_data_by_date_v3").value = {
      [T]: { sections: { parts: [it("111", "Болт М6"), it("333", "Мотор-колесо")] }, counts: { "code::111": 2, "code::333": 1 }, by: "hleb", note: "Срочно" },
      [Y]: { sections: { parts: [it("444", "Отвертка крестовая")] }, counts: { "code::444": 1 }, by: "sklad" },
      [E]: { sections: { parts: [it("111", "Болт М6")] }, counts: { "code::111": 1 }, by: "hleb" } };
    s.seed("potreblenie_checks_v1_hleb", { [T]: { "code::111": true }, [Y]: { "code::444": true } });
    const d = await device(s, { width: 390, height: 760, touch: true }), p = await d.open("/uchet/"); await sync(p); await quiet(p, 200);
    eq(await p.$$eval("#ticketCards .t-group", (a) => a.map((x) => x.textContent)), ["Сегодня", "Вчера", "Ранее"], "группы");
    const row = (k) => `#ticketCards .t-card[data-key="${k}"]`;
    eq([await p.textContent(row(T) + " .t-ring"), await p.$$eval(row(Y) + " .t-ok", (a) => a.length), await p.textContent(row(E) + " .t-ring")], ["1/2", 1, "0/1"], "кольцо «учтено» и ✓");
    eq([await p.textContent(row(T) + " .t-note"), await p.$$eval(row(T) + " .t-who", (a) => a.length), await p.textContent(row(Y) + " .t-who")], ["Срочно", 0, "Sklad"], "комментарий; своё имя не пишется, чужое — ярлыком");
    eq(await p.isVisible(row(T) + " .t-menu-btn"), false, "на телефоне «⋯» нет");
    const r = await p.$eval(row(Y), (e) => { const b = e.getBoundingClientRect(); return [b.x + 60, b.y + b.height / 2]; });
    await p.touchscreen.tap(r[0], r[1]); await quiet(p, 150);
    eq(await p.evaluate(() => currentDate), Y, "короткое касание — открыть заявку");
    await p.evaluate(() => selectTicket(null)); await quiet(p, 150);
    // долгое нажатие пальцем: pointerdown (touch) и отпускание через 0,65 с
    const hold = (k, ms) => p.evaluate(([k, ms]) => new Promise((res) => {
      const c = document.querySelector(`#ticketCards .t-card[data-key="${k}"]`), b = c.getBoundingClientRect();
      const o = { pointerType: "touch", bubbles: true, clientX: b.x + 60, clientY: b.y + b.height / 2, isPrimary: true };
      c.dispatchEvent(new PointerEvent("pointerdown", o));
      setTimeout(() => { c.dispatchEvent(new PointerEvent("pointerup", o)); c.dispatchEvent(new MouseEvent("click", { bubbles: true })); res(); }, ms);
    }), [k, ms]);
    await hold(T, 650); await p.waitForTimeout(300);
    eq(await p.isVisible("#ticketActSheet .modal-box"), true, "долгое нажатие — окно действий");
    eq(await p.textContent("#tActSub"), "2 позиции · учтено 1", "в окне — сколько учтено");
    await p.tap('#ticketActSheet [data-act="cancel"]'); await quiet(p, 150);
    eq([await p.isVisible("#ticketActSheet .modal-box"), await p.evaluate(() => currentDate)], [false, null], "«Отмена» — заявка не открылась");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "список заявок: поиск спрятан за лупой, нажатие раскрывает поле, пустое поле сворачивается обратно"() {
    const s = seededServer(), day = (n) => new Date(Date.now() + 3 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
    s.db.sklad_kv.find((r) => r.key === "potreblenie_data_by_date_v3").value = {
      [day(0)]: { sections: { parts: [{ code: "111", name: "Болт М6" }] }, counts: { "code::111": 1 }, by: "hleb" },
      [day(1)]: { sections: { parts: [{ code: "444", name: "Отвертка" }] }, counts: { "code::444": 1 }, by: "hleb" } };
    const d = await device(s, { width: 390, height: 760, touch: true }), p = await d.open("/uchet/"); await sync(p); await quiet(p, 200);
    const st = () => p.evaluate(() => ({ btn: !!document.getElementById("ticketSearchBtn").offsetParent, field: !!document.getElementById("ticketSearchField").offsetParent, focus: document.activeElement.id }));
    eq(await st(), { btn: true, field: false, focus: "" }, "по умолчанию — только лупа, пустого поля не видно");
    await p.tap("#ticketSearchBtn"); await quiet(p, 150);
    eq(await st(), { btn: false, field: true, focus: "ticketSearchInput" }, "нажатие на лупу — поле, курсор в нём");
    await p.fill("#ticketSearchInput", "отверт"); await quiet(p, 150);
    eq(await p.$$eval("#ticketCards .t-card", (a) => a.length), 1, "поиск фильтрует заявки");
    await p.evaluate(() => document.getElementById("ticketSearchInput").blur()); await quiet(p, 100);
    eq((await st()).field, true, "в поле есть текст — не сворачивается");
    await p.focus("#ticketSearchInput"); await p.keyboard.press("Escape"); await quiet(p, 150);
    eq([await st(), await p.$$eval("#ticketCards .t-card", (a) => a.length)], [{ btn: true, field: false, focus: "" }, 2], "Esc — очищает, показывает все заявки и сворачивает в лупу");
    await p.tap("#ticketSearchBtn"); await quiet(p, 100); await p.evaluate(() => document.getElementById("ticketSearchInput").blur()); await quiet(p, 100);
    eq((await st()).field, false, "пустое поле без фокуса — снова лупа");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заявки: копировать / вырезать / вставить неотмеченные позиции"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    const a = await p.evaluate(() => currentDate);
    await addItem(p, "Болт М6", 3); await addItem(p, "Мотор-колесо", 2); await addItem(p, "Куртка рабочая", 1);
    await p.click('#body-parts tr[data-key="code::111"] .chk-toggle'); await quiet(p, 100);   // болт уже учтён
    await p.evaluate(() => selectTicket(null));
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    const b = await p.evaluate(() => currentDate);
    await addItem(p, "Мотор-колесо", 1);
    const menu = async (key, act) => {
      await p.click(`#ticketCards .t-card[data-key="${key}"] .t-menu-btn`);
      await p.click(`#ticketCards .t-card[data-key="${key}"] .t-act[data-act="${act}"]`); await quiet(p, 150);
    };
    await menu(a, "copy");
    assert((await p.textContent("#ticketToast")).includes("2 позиции"), "скопированы 2 неотмеченные");
    await menu(b, "paste");
    eq(await p.evaluate((k) => dataByDate[k].counts, b), { "code::333": 3, "code::222": 1 }, "вставка прибавляет");
    eq(await p.evaluate((k) => dataByDate[k].counts, a), { "code::111": 3, "code::333": 2, "code::222": 1 }, "копирование исходную не трогает");
    await menu(a, "cut");
    eq(await p.$$eval(`#ticketCards .t-card[data-key="${a}"] .t-act[data-act="paste"]`, (x) => x.length), 0, "вырезанное в ту же заявку не вставить");
    await menu(b, "paste");
    eq(await p.evaluate((k) => dataByDate[k].counts, a), { "code::111": 3 }, "после вставки вырезанное убрано, отмеченное осталось");
    eq(await p.evaluate((k) => dataByDate[k].counts, b), { "code::333": 5, "code::222": 2 }, "вырезанное вставлено");
    eq(await p.$$eval('.t-act[data-act="paste"]', (x) => x.length), 0, "буфер после вставки вырезанного пуст");
    // скопированный код подсвечен до нажатия вне его ячейки или до другого кода
    await p.evaluate(() => selectTicket(currentDate));
    const mark = () => p.$$eval("#body-parts .code-text.code-copied", (a) => a.map((x) => x.dataset.code));
    await p.click('#body-parts .code-text[data-code="333"]'); await quiet(p, 100);
    eq(await mark(), ["333"], "подсветка после копирования");
    await p.waitForTimeout(700); eq(await mark(), ["333"], "подсветка не гаснет сама");
    await p.click('#body-parts .code-text[data-code="222"]'); await quiet(p, 100);
    eq(await mark(), ["222"], "другой код — подсветка переходит");
    await p.click("#ticketList", { position: { x: 5, y: 5 } }).catch(() => p.mouse.click(5, 300)); await quiet(p, 100);
    eq(await mark(), [], "нажатие в другом месте — подсветка снята");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заявки: номер и порядок — по дате (задним числом встаёт на своё место)"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    const today = await p.evaluate(() => currentDate);
    const y = await p.evaluate(() => { const t = new Date(todayStr() + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); });
    await p.evaluate(() => selectTicket(null));
    await p.click("#ticketNewBtn");
    assert(await p.isHidden("#newTicketDate"), "календарь скрыт, пока не выбрана «Другая дата»");
    await p.click('#newTicketSeg [data-d="1"]');
    const tm = await p.evaluate(() => mskDateStr(1));
    eq(await p.inputValue("#newTicketDate"), tm, "«Завтра» — дата завтра");
    assert((await p.textContent("#newTicketText")).startsWith("Заявка №2 · "), "завтра — №2: " + await p.textContent("#newTicketText"));
    await p.click('#newTicketSeg [data-d="other"]'); assert(await p.isVisible("#newTicketDate"), "«Другая дата» — календарь");
    await p.fill("#newTicketDate", y); await quiet(p, 100);
    assert((await p.textContent("#newTicketText")).startsWith("Заявка №1 · "), "задним числом — №1: " + await p.textContent("#newTicketText"));
    await p.click("#newTicketYes"); await quiet(p, 200);
    eq(await p.evaluate(() => ticketNumberMap()), { [y]: 1, [today]: 2 }, "номера по дате");
    eq(await p.$$eval("#ticketCards .t-card", (a) => a.map((c) => c.dataset.key)), [today, y], "сверху — сегодняшняя");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "две вкладки одного устройства видят правки друг друга"() {
    const s = seededServer(), d = await device(s);
    const a = await d.open("/uchet/"); await sync(a);
    await a.click("#ticketNewBtn"); await a.click("#newTicketYes"); await quiet(a, 200);
    const key = await a.evaluate(() => currentDate);
    const b = await d.open("/uchet/"); await b.click("#ticketCards .t-card"); await quiet(b, 200);
    await addItem(b, "Болт М6", 1); await addItem(a, "Куртка рабочая", 1); await addItem(b, "Мотор-колесо", 1);
    await quiet(a, 200);
    eq(await names(a, key), ["Болт М6", "Куртка рабочая", "Мотор-колесо"], "вкладка А");
    eq(await a.$$eval("#body-parts tr[data-index]", (t) => t.length), 3, "строки на экране вкладки А");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "вкладки и фильтры «Склада» и «1С»"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    const rows = (id) => p.$$eval(`#${id} tr[data-index]`, (t) => t.length);
    const pick = async (panel, title, cat) => { await p.click("#" + title); await p.click(`#${panel} [data-cat="${cat}"][data-model="all"]`); await quiet(p, 100); };
    await p.click("#tabWarehouseBtn"); await quiet(p, 150);
    await pick("whFilterPanel", "whTitle", "all"); eq(await rows("wh-body-parts"), 4, "склад: все");
    await pick("whFilterPanel", "whTitle", "cloth"); eq(await rows("wh-body-parts"), 1, "склад: одежда");
    await pick("whFilterPanel", "whTitle", "tool"); eq(await rows("wh-body-parts"), 1, "склад: инструменты");
    await p.click("#tabOneCBtn"); await quiet(p, 150);
    await pick("ocFilterPanel", "ocTitle", "all"); eq(await rows("oc-body-parts"), 4, "1С: все");
    await p.click("#ocTitle"); await p.click("#ocStockToggle"); await p.fill("#ocFilterQty", "10"); await quiet(p, 150);
    eq(await rows("oc-body-parts"), 2, "1С: остаток < 10");
    eq(await p.evaluate(() => location.hash), "#onec", "вкладка в адресе");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "сменщик: только учёт, одна заявка в день"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name })), consumables: [] });
    const d = await device(s, { login: "sklad", role: "shift" }), p = await d.open("/uchet/#onec"); await sync(p);
    eq(await p.isVisible("#tabsStrip"), false, "строки вкладок нет");
    eq(await p.isVisible("#viewOneC"), false, "«1С» не открывается по адресу");
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    await addItem(p, "Болт М6", 2);
    await p.evaluate(() => selectTicket(null)); await p.click("#ticketNewBtn"); await quiet(p, 200);
    eq(await p.evaluate(() => ticketKeys().length), 1, "вторая заявка за день не создаётся");
    eq(await p.$$eval(".t-menu-btn", (a) => a.length), 0, "меню «⋮» нет");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "подсказки: совпадение по коду выше совпадений по названию"() {
    const s = seededServer();
    // много деталей 9Bot с годами «21-25» в названии — запрос «25.21» совпадает с ними по словам
    const wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts;
    for (let i = 1; i <= 15; i++) wh.push({ code: "AB.16.02.00.39" + String(i).padStart(2, "0"), name: `Деталь ${i} 21-25`, model: "9Bot", qty: 0 });
    wh.push({ code: "AB.50.0025.21", name: "Втулка-коннектор тормоза(22)", model: "9Bot", qty: 0 });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    const first = async (q) => { await p.fill("#newItemName", q); await quiet(p, 100); return p.$eval("#addSuggestBox .suggest-item .code", (e) => e.textContent); };
    eq(await first("25.21"), "AB.50.0025.21", "часть кода");
    eq(await first("AB.50.0025.21"), "AB.50.0025.21", "код целиком");
    eq(await first("втулка"), "AB.50.0025.21", "по названию по-прежнему находится");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "подсказки учёта: нулевые остатки 1С — в конце"() {
    const s = seededServer();
    const kv = (k) => s.db.sklad_kv.find((r) => r.key === k).value.parts;
    [["R1", 0], ["R2", 3], ["R3", 0], ["R4", null]].forEach(([code, q]) => {
      kv("potreblenie_warehouse_v1").push({ code, name: "Ролик " + code, model: "", qty: 0 });
      if (q !== null) kv("potreblenie_onec_v1").push({ code, name: "Ролик " + code, qty: q });
    });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    await p.fill("#newItemName", "ролик"); await quiet(p, 100);
    eq(await p.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent)), ["R2", "R4", "R1", "R3"], "сначала с остатком и без пары в 1С, нулевые — в конце");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "🔧 окно моделей на телефоне целиком на экране (не уезжает вправо)"() {
    const s = seededServer();
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.push({ code: "M4", name: "Ролик А", model: "YGW 4.0", qty: 0 }, { code: "M9", name: "Ролик Б", model: "9Bot", qty: 0 });
    const d = await device(s, { width: 390, height: 844, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.tap("#ticketNewBtn"); await p.tap("#newTicketYes"); await quiet(p, 200);
    await p.tap("#modelsBtn"); await quiet(p, 150);
    const r = await p.evaluate(() => { const b = document.getElementById("modelsPop").getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), w: innerWidth, vis: b.width > 0 }; });
    eq(r.vis, true, "окно открылось");
    eq(r.left >= 0 && r.right <= r.w, true, "окно в границах экрана: " + JSON.stringify(r));
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "🔧 модели в подсказках учёта: выключенная модель не подсказывается, настройка уходит на сервер"() {
    const s = seededServer();
    const wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts;
    wh.push({ code: "M4", name: "Ролик А", model: "YGW 4.0", qty: 0 }, { code: "M9", name: "Ролик Б", model: "9Bot", qty: 0 },
      { code: "M49", name: "Ролик В", model: "YGW 4.0", model2: "9Bot", qty: 0 }, { code: "M0", name: "Ролик Г", model: "", qty: 0 });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    eq(await p.isVisible("#modelsBtn"), true, "у hleb кнопка есть");
    const codes = async () => { await p.fill("#newItemName", "ролик"); await quiet(p, 100);
      return p.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent).sort()); };
    eq(await codes(), ["M0", "M4", "M49", "M9"], "все модели включены");
    await p.fill("#newItemName", ""); await quiet(p, 100);
    await p.click("#modelsBtn");
    eq(await p.$$eval("#modelsPop .sw", (a) => a.map((e) => e.dataset.model + ":" + e.checked)), ["YGW 4.0:true", "YGW 5.0:true", "9Bot:true"], "три переключателя");
    await p.click('#modelsPop .sw[data-model="9Bot"]');
    await p.keyboard.press("Escape");
    eq(await codes(), ["M0", "M4", "M49"], "9Bot выключен: только у 9Bot пропала, у 4.0+9Bot и без модели — есть");
    await sync(p);
    eq(s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.offModels, ["9Bot"], "настройка на сервере");
    const d2 = await device(s, { login: "boss", role: "boss" }), p2 = await d2.open("/uchet/"); await sync(p2);
    eq(await p2.evaluate(() => document.getElementById("modelsWrap").hidden), true, "у других кнопки нет");
    eq(d.errors.concat(d2.errors), [], "ошибки страницы"); await d.close(); await d2.close();
    // сменщик: своя кнопка и своя настройка (на его устройстве), настройка hleb на него не действует
    const s3 = seededServer();
    s3.seed("potreblenie_catalog_v1", { parts: [{ code: "M4", name: "Ролик А", model: "YGW 4.0" }, { code: "M9", name: "Ролик Б", model: "9Bot" },
      { code: "M49", name: "Ролик В", model: "YGW 4.0", model2: "9Bot" }], consumables: [] });
    const d3 = await device(s3, { login: "sklad", role: "shift" });
    let p3 = await d3.open("/uchet/"); await sync(p3);
    await p3.click("#ticketNewBtn"); await p3.click("#newTicketYes"); await quiet(p3, 200);
    const codes3 = async () => { await p3.fill("#newItemName", "ролик"); await quiet(p3, 100);
      const r = await p3.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent).sort());
      await p3.fill("#newItemName", ""); await quiet(p3, 100); return r; };
    eq(await codes3(), ["M4", "M49", "M9"], "у сменщика всё включено");
    eq(await p3.isVisible("#modelsBtn"), true, "у сменщика кнопка есть");
    await p3.click("#modelsBtn"); await p3.click('#modelsPop .sw[data-model="9Bot"]'); await p3.keyboard.press("Escape");
    eq(await codes3(), ["M4", "M49"], "сменщик выключил 9Bot");
    await p3.reload(); await quiet(p3, 400);
    eq(await codes3(), ["M4", "M49"], "после перезагрузки настройка осталась");
    eq(d3.errors, [], "ошибки страницы у сменщика"); await d3.close();
  },

  async "ключевые слова позиции склада: правка hleb, поиск везде"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    await p.click("#tabWarehouseBtn"); await quiet(p, 150);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333")));
    eq(await p.isVisible("#whEditKeys"), true, "поле видно hleb");
    await p.fill("#whEditKeys", " шина,покрышка ,, резина  передняя, Шина"); await p.click("#whEditSave"); await quiet(p, 150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").keys), "шина, покрышка, резина передняя", "слова сохранены без повторов");
    const first = async (input, box, q) => { await p.fill(input, q); await quiet(p, 100); return p.$$eval(box + " .suggest-item .code", (a) => a.map((e) => e.textContent)); };
    await sync(p); await quiet(p, 300);
    await p.click("#tabConsumptionBtn"); await p.waitForSelector("#newItemName", { state: "visible", timeout: 3000 });
    eq(await first("#newItemName", "#addSuggestBox", "покрыш"), ["333"], "подсказка «Учёта» по слову");
    eq(await first("#newItemName", "#addSuggestBox", "резина пер"), ["333"], "по фразе");
    eq(await first("#newItemName", "#addSuggestBox", "шина колесо"), ["333"], "слово + название");
    eq(await first("#newItemName", "#addSuggestBox", "резина болт"), [], "слова из разных позиций не смешиваются");
    await p.fill("#newItemName", "");
    await p.click("#tabOneCBtn"); await quiet(p, 150);
    const ocHits = await p.evaluate(() => { const i = document.getElementById("ocSearchInput"); i.value = "шина"; i.dispatchEvent(new Event("input"));
      return Array.from(document.querySelectorAll("#oc-body-parts tr.row-match")).map((t) => onec.parts[+t.dataset.index].code); });
    eq(ocHits, ["333"], "поиск по «1С» — через позицию склада");
    await sync(p);
    eq(s.kv("potreblenie_warehouse_v1").parts.find((x) => x.code === "333").keys, "шина, покрышка, резина передняя", "на сервере");
    // каталог для сменщика и ремонтников собирает сервер — здесь подкладываем как он
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, ocqty: x.qty, ...(x.code === "333" ? { keys: "шина, покрышка" } : {}) })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair" }), z = await r.open("/zakaz/"); await quiet(z, 200);
    await z.click("#zkNewBtn"); await quiet(z, 200);
    await z.fill("#newItemName", "шина"); await quiet(z, 100);
    eq(await z.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent)), ["333"], "подсказка ремонтника");
    const sh = await device(s, { login: "sklad", role: "shift" }), q = await sh.open("/uchet/"); await sync(q);
    await q.click("#ticketNewBtn"); await q.click("#newTicketYes"); await quiet(q, 200);
    await q.fill("#newItemName", "покрышка"); await quiet(q, 100);
    eq(await q.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent)), ["333"], "подсказка сменщика");
    eq(d.errors.concat(r.errors, sh.errors), [], "ошибки страницы"); await d.close(); await r.close(); await sh.close();
  },

  async "шапка: «Учёт ▾», вкладки (на телефоне — внизу), «Ещё», профиль-буква; помещается"() {
    const s = seededServer();
    for (const width of [360, 390, 1280]) {
      const d = await device(s, { width, height: 700, touch: width < 900 }), p = await d.open("/uchet/"); await sync(p);
      const r = await p.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect();
        const vis = (id) => { const e = document.getElementById(id); return !!e.offsetParent || getComputedStyle(e).position === "fixed"; };
        return { over: document.documentElement.scrollWidth - innerWidth, title: document.querySelector("#modMenuBtn span").textContent,
          tabs: ["tabConsumptionBtn", "tabOrdersBtn", "tabWarehouseBtn", "tabOneCBtn", "tabMoreBtn"].map(vis),
          bottom: Math.round(innerHeight - box("tabsStrip").bottom), ava: document.getElementById("profileAva").textContent,
          gap: box("profileBtn").left - Math.max(box("tabsStrip").right * (innerWidth >= 900), box("modMenuBtn").right) };
      });
      assert(r.over <= 0, `ширина ${width}: страница шире экрана на ${r.over}`);
      eq([r.title, r.ava], ["Учёт", "H"], `ширина ${width}: «Учёт» и буква профиля`);
      eq(r.tabs, [true, true, true, true, true], `ширина ${width}: Учёт, Заказы, Склад, 1С, Ещё`);
      assert(r.gap >= 0, `ширина ${width}: шапка наезжает на профиль (${r.gap})`);
      if (width < 900) eq(r.bottom, 0, `ширина ${width}: вкладки — внизу экрана`);
      else assert(r.bottom > 400, `ширина ${width}: вкладки — в шапке`);
      await (width < 900 ? p.tap("#tabMoreBtn") : p.click("#tabMoreBtn")); await quiet(p, 80);
      eq(await p.$$eval("#tabMorePanel .mod-item", (a) => a.filter((x) => !x.hidden).map((x) => x.textContent)), ["Карта склада", "Инвентаризация"], `ширина ${width}: в «Ещё»`);
      await (width < 900 ? p.tap("#tabInvBtn") : p.click("#tabInvBtn")); await quiet(p, 150);
      eq([await p.textContent("#tabMoreLabel"), await p.$eval("#tabMoreBtn", (b) => b.classList.contains("active"))], ["Инвент.", true], `ширина ${width}: «Ещё» подписано открытой вкладкой`);
      eq(await p.evaluate(() => document.getElementById("appVersionBadge").closest("#syncOverlay") !== null), true, "версия — в окне профиля");
      eq(d.errors, [], "ошибки страницы"); await d.close();
    }
  },

  async "название раздела со стрелкой: меню у всех, у кого в нём несколько разделов"() {
    const s = seededServer();
    const arrow = (p) => p.evaluate(() => { const c = document.querySelector("#modMenuBtn .brand-caret"); if (!c) return null; const r = c.getBoundingClientRect(); return { shown: getComputedStyle(c).display !== "none" && r.width > 8, over: document.documentElement.scrollWidth - innerWidth }; });
    for (const [login, role, url] of [["hleb", "requester", "/uchet/"], ["boss", "boss", "/uchet/"], ["sklad", "shift", "/uchet/"], ["hleb", "requester", "/baza/"], ["hleb", "requester", "/nomera/"]]) {
      const d = await device(s, { login, role, width: 360, height: 700, touch: true }), p = await d.open(url); await quiet(p, 300);
      const a = await arrow(p);
      assert(a && a.shown, `${role} ${url}: стрелки у названия нет`);
      assert(a.over <= 0, `${role} ${url}: со стрелкой страница шире экрана на ${a.over}`);
      await d.close();
    }
    const m = await device(s, { login: "nikita", role: "mover", width: 360, height: 700, touch: true }), n = await m.open("/nomera/"); await quiet(n, 300);
    const am = await arrow(n);
    assert(am && !am.shown, "мувер: меню нет — стрелки быть не должно");
    await m.close();
  },

  async "учёт: двойной код в таблице — каждый копируется отдельно"() {
    const s = seededServer();
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.find((x) => x.code === "333").code = "531XX40-01-0 / 531SQ40-01-0";
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await d.ctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    await addItem(p, "Мотор-колесо", 1);
    eq(await p.$$eval("#body-parts .code-split .code-text", (a) => a.map((x) => x.dataset.code)), ["531XX40-01-0", "531SQ40-01-0"], "два отдельных кода");
    await p.click('#body-parts .code-text[data-code="531SQ40-01-0"]'); await quiet(p, 150);
    eq(await p.$$eval("#body-parts .code-text.code-copied", (a) => a.map((x) => x.dataset.code)), ["531SQ40-01-0"], "подсвечен только нажатый");
    const clip = await p.evaluate(() => navigator.clipboard.readText().catch(() => null));
    if (clip !== null) eq(clip, "531SQ40-01-0", "в буфере — один код");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "учёт на ПК: − / + — сразу на 1, число — окно количества; «Добавить / Списать» больше нет"() {
    const s = seededServer(), d = await device(s, { width: 1280, height: 800 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    await addItem(p, "Болт М6", 3);
    const n = () => p.evaluate(() => counts[countKey("parts", sections.parts[0])]);
    await p.click("#body-parts .btn.plus"); await quiet(p, 100); eq(await n(), 4, "+ — на 1 больше");
    await p.click("#body-parts .btn.minus"); await p.click("#body-parts .btn.minus"); await p.click("#body-parts .btn.minus"); await quiet(p, 100);
    eq(await n(), 1, "− — на 1 меньше");
    eq(await p.isVisible("#caQtySheet .modal-box"), false, "окна нет");
    await p.click("#body-parts .ca-num"); await quiet(p, 150);
    eq(await p.isVisible("#caQtySheet .modal-box"), true, "клик по числу — окно количества");
    await p.fill("#caqVal", "7"); await p.click("#caqDone"); await quiet(p, 150); eq(await n(), 7, "из окна — 7");
    eq(await p.$("#qtyAdjustOverlay"), null, "старого окна «Добавить / Списать» нет");
    await p.evaluate(() => { counts[countKey("parts", sections.parts[0])] = 1; renderSection("parts"); });
    await p.click("#body-parts .btn.minus"); await quiet(p, 150);   // подтверждение принимается само (helpers)
    eq(await p.evaluate(() => sections.parts.length), 0, "− на 1 штуке — позиция убрана после подтверждения");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "история сохранений: лента по дням, фильтры, подробности по нажатию"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    await addItem(p, "Болт М6", 3);
    await p.evaluate(() => addSyncHistoryEntry("local", ["Учёт за " + formatShort(currentDate) + ":", "  + Болт М6 (111) (3)", "Склад:", "  ~ Болт М6 (111)  10 → 7", "  − Гайка"], "ok"));
    await p.click("#syncHistoryBtn"); await quiet(p, 200);
    eq(await p.textContent("#syncHistoryList .sh-day"), "Сегодня", "день — «Сегодня»");
    const t = await p.textContent("#syncHistoryList .sh-ev b");
    assert(/^Учёт \d\d\.\d\d: \+1 · Склад: −1, кол-во 1$/.test(t), "заголовок по разделам: " + t);
    eq(await p.isVisible("#syncHistoryList .sh-ev .sync-history-body"), false, "подробности свёрнуты");
    await p.click("#syncHistoryList .sh-ev"); eq(await p.isVisible("#syncHistoryList .sh-ev .sync-history-body"), true, "нажатие — подробности");
    await p.click('#syncHistoryFilter [data-model="−"]'); await quiet(p, 100);
    eq(await p.textContent("#syncHistoryList .sh-ev b"), "Склад: −1", "фильтр «Удаления»");
    await p.click('#syncHistoryFilter [data-model=""]'); await quiet(p, 100);
    assert((await p.textContent("#syncHistoryList .sh-ev b")).includes("кол-во 1"), "«Все» — снова всё");
    await p.click("#syncHistoryClose"); eq(await p.isVisible("#syncHistoryOverlay .modal-box"), false, "✕ закрывает");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },
};
