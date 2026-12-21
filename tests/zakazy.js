/* Тесты: Заказы деталей: ремонтник, hleb, бригадир. Запуск — из tests/run.js. */
const { ROOT, fs, path, device, sync, quiet, addItem, assert, eq, STOCK, seededServer, TODAY } = require("./helpers");

module.exports = {

  async "заказы ремонтника: набор, отправка, сборка у hleb, перенос в учёт"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true });
    const u = await r.open("/uchet/"); await quiet(u, 300);
    assert(u.url().includes("/zakaz/"), "ремонтника из учёта уводит в его заявки");
    const p = await r.open("/zakaz/"); await quiet(p, 200);
    await p.tap("#zkNewBtn"); await quiet(p, 200);
    await p.fill("#newItemName", "болт"); await quiet(p, 100);
    eq(await p.$eval("#addSuggestBox .suggest-item .suggest-oc-qty", (e) => e.textContent), "5", "в подсказке остаток 1С");
    await p.tap("#addSuggestBox .suggest-item"); await p.fill("#newItemQty", "3"); await p.tap("#addItemBtn");
    await p.tap('#zkModel [data-model="YGW 4.0"]'); await p.fill("#newItemName", "колесо"); await quiet(p, 100);
    eq(await p.$$eval("#addSuggestBox .suggest-item", (a) => a.length), 0, "фильтр 4.0: мотор-колеса 5.0 нет");
    await p.tap('#zkModel [data-model="YGW 5.0"]'); await quiet(p, 100);
    await p.tap("#addSuggestBox .suggest-item"); await p.tap("#addItemBtn");
    await p.tap('#zkModel [data-model=""]');
    await p.fill("#newItemName", "Шайба 8"); await p.fill("#newItemQty", "2"); await p.tap("#addItemBtn");
    await p.waitForTimeout(800);
    eq(s.db.parts_orders[0].items, [{ code: "111", name: "Болт М6", qty: 3 }, { code: "333", name: "Мотор-колесо", qty: 1 }, { code: "", name: "Шайба 8", qty: 2 }], "черновик на сервере");
    eq(s.db.parts_orders[0].sent_at, null, "до «Отправить» hleb заявку не видит");
    await p.tap("#zkSendBtn"); await quiet(p, 200);
    assert(s.db.parts_orders[0].sent_at, "отправлена");
    // после отправки, пока нет статуса, ещё можно поправить
    await p.fill("#zkBody tr[data-i=\"2\"] .zk-qty", "4"); await p.press("#zkBody tr[data-i=\"2\"] .zk-qty", "Tab"); await p.waitForTimeout(800);
    eq(s.db.parts_orders[0].items[2].qty, 4, "правка после отправки");
    // профиль: логин, имя (задаёт hleb), своё фото
    await p.tap("#profileBtn");
    eq([await p.textContent("#zkMeLogin"), await p.textContent("#zkMeName")], ["ivan", "Иван"], "логин и имя в профиле");
    await p.setInputFiles("#zkAvatarFile", { name: "я.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(ROOT, "icon-512.png")) });
    await quiet(p, 400);
    assert(/^data:image\/jpeg/.test((s.db.user_avatars[0] || {}).data || ""), "фото сохранено на сервере");
    eq(await p.isVisible("#profileAvatar"), true, "фото на кнопке профиля");
    await p.tap("#zkAccountClose");

    const h = await device(s), q = await h.open("/uchet/"); await sync(q); await quiet(q, 200);
    eq(await q.textContent("#ordBadge"), "1", "у hleb — 1 новый заказ");
    await q.click("#tabOrdersBtn"); await quiet(q, 150);
    eq(await q.textContent("#ordCards .ord-author"), "Иван", "автор — имя ремонтника");
    eq(await q.$$eval("#ordCards img.ord-ava", (a) => a.length), 1, "фото ремонтника на карточке");
    await q.click("#ordCards .t-card"); await quiet(q, 150);
    eq(await q.isDisabled("#ordToTicketBtn"), true, "без статуса в учёт не переносится");
    const iss = q.locator('#ordBody tr[data-i="0"] .ord-iss-input');
    await iss.fill("2"); await iss.press("Tab"); await quiet(q, 150);
    eq(await q.textContent('#ordBody tr[data-i="0"] .ord-ask'), "из 3", "в «Шт» — сколько выдаём, в углу — сколько просили");
    await q.click('#ordBody tr[data-i="1"] .chk-toggle'); await quiet(q, 150);
    eq(s.db.parts_orders[0].hleb_items[1].done, true, "галочка «собрано»");
    eq(s.db.parts_orders[0].status, "picking", "«выдано» у нового заказа — началась сборка");
    // ремонтник правит во время сборки: у hleb список не меняется сам, у ⟳ — «!»
    await p.evaluate(() => loadOrders()); await quiet(p, 100);   // на устройстве статус приходит через Realtime
    eq((await p.textContent("#zkStatus")).trim(), "Собирается", "ремонтник видит сборку");
    const zq = '#zkBody tr[data-i="2"] .zk-qty';
    await p.fill(zq, "5"); await p.press(zq, "Tab"); await p.waitForTimeout(800);
    eq(s.db.parts_orders[0].items[2].qty, 5, "правка во время сборки ушла");
    assert((await p.textContent("#zkFoot")).includes("ждут подтверждения"), "ремонтник видит, что правка ждёт");
    await q.evaluate(() => loadOrders()); await quiet(q, 100);
    eq(await q.inputValue('#ordBody tr[data-i="2"] .ord-iss-input'), "4", "список сборки сам не обновился");
    eq(await q.$eval("#ordRefreshBtn", (b) => b.classList.contains("pending")), true, "«!» у кнопки обновления");
    await q.click("#ordRefreshBtn"); await quiet(q, 100);
    eq(await q.$$eval("#ordChList li", (a) => a.map((x) => x.textContent)), ["~ Шайба 8 — было 4, стало 5"], "окно с изменениями");
    await q.click("#ordChAccept"); await quiet(q, 150);
    eq(s.db.parts_orders[0].hleb_items.map((it) => [it.qty, it.issued]), [[3, 2], [1, undefined], [5, undefined]], "принято, «выдано» сохранилось");
    // убрал деталь — hleb отказывает: список ремонтника возвращается
    await p.tap('#zkBody tr[data-i="1"] .zk-del'); await quiet(p, 150);
    eq(await p.textContent("#zkDelName"), "333 — Мотор-колесо · 1 шт.", "подтверждение удаления: что удаляем");
    await p.mouse.click(5, 5); await p.tap("#zkDelNo"); await quiet(p, 100);
    eq(await p.$$eval("#zkBody tr[data-i]", (a) => a.length), 3, "«Нет» — позиция на месте");
    await p.tap('#zkBody tr[data-i="1"] .zk-del'); await quiet(p, 150); await p.tap("#zkDelYes"); await p.waitForTimeout(800);
    await q.evaluate(() => loadOrders()); await q.click("#ordRefreshBtn"); await quiet(q, 100);
    eq(await q.$$eval("#ordChList li", (a) => a.map((x) => x.textContent)), ["− Мотор-колесо 333 — убрал"], "удаление в окне");
    await q.click("#ordChReject"); await quiet(q, 150);
    eq(s.db.parts_orders[0].items.length, 3, "отказ — список ремонтника вернулся");
    await p.evaluate(() => loadOrders()); await quiet(p, 100);
    eq(await p.$$eval("#zkBody tr[data-i]", (a) => a.length), 3, "ремонтник видит вернувшийся список");
    eq(await q.$$eval('#ordStatusBtns [data-st="partial"]', (a) => a.length), 0, "кнопки «Частично» нет");
    await q.click('#ordStatusBtns [data-st="ready"]'); await quiet(q, 150);
    eq(s.db.parts_orders[0].status, "partial", "«Готово» при недовыдаче — «собрано частично»");
    eq(await q.$eval('#ordStatusBtns [data-st="ready"]', (b) => b.classList.contains("on")), true, "у hleb горит «Готово»");
    await q.fill("#ordCellInput", "7"); await q.press("#ordCellInput", "Enter"); await quiet(q, 150);
    eq(s.db.parts_orders[0].cell, "7", "ячейка на сервере");
    eq(await q.textContent("#ordCards .ord-cell-tag"), "яч. 7", "ячейка на карточке");
    eq(await q.textContent("#ordAccState"), "Не учтено", "ещё не учтено");
    // ремонтник больше не может править
    await p.evaluate(() => { const o = orders[0]; o.status = "new"; o.items[0].qty = 9; saveItems(o); });
    await quiet(p, 300);
    eq(s.db.parts_orders[0].items[0].qty, 3, "сервер не принял правку после статуса");
    await quiet(p, 200);
    eq(await p.textContent("#zkStatus"), "~ Собрано частичноЯчейка 7", "ремонтник видит статус и ячейку");
    eq(await p.isVisible("#zkAddPanel"), false, "строки добавления нет");
    eq(await p.$$eval("#zkBody tr.zk-part", (a) => a.length), 1, "частично выданная деталь — жёлтая");

    // переносятся только отмеченные галочкой
    await q.evaluate(() => { const o = ordSelected(); o.items.forEach((it) => delete it.done); ordRender(); });
    await q.click("#ordCards .t-card"); await quiet(q, 100);
    eq(await q.isDisabled("#ordToTicketBtn"), true, "без галочек перенести нельзя");
    eq(await q.textContent("#ordAccState"), "Отметьте галочкой ✓, что перенести в учёт.", "подсказка про галочки");
    await q.click('#ordBody tr[data-i="0"] .ord-chk'); await quiet(q, 150);
    await q.click('#ordBody tr[data-i="2"] .ord-chk'); await quiet(q, 150);
    await q.click("#ordToTicketBtn"); await quiet(q, 300);
    const key = await q.evaluate(() => ticketKeys().pop());
    eq(key, TODAY(), "заявка на сегодня создана");
    eq(await q.evaluate((k) => dataByDate[k].counts, key), { "code::111": 2, "parts::Шайба 8": 5 }, "в учёте — только отмеченное");
    assert(s.db.parts_orders[0].accounted_at, "отметка «Учтено» на сервере");
    assert((await q.textContent("#ordAccState")).startsWith("✓ Учтено"), "рядом — «Учтено»");
    eq(await q.textContent("#ordToTicketBtn"), "Перенести ещё раз", "можно перенести повторно");
    await q.click("#ordToTicketBtn"); await quiet(q, 300);   // диалог принимается сам
    eq(await q.evaluate((k) => dataByDate[k].counts, key), { "code::111": 4, "parts::Шайба 8": 10 }, "повторный перенос прибавил");
    eq(await q.isDisabled('#ordStatusBtns [data-st="ready"]'), true, "учтённый заказ не правится");
    // второй заказ за день идёт в ту же (последнюю сегодняшнюю) заявку
    s.db.parts_orders.push({ id: "ord2", author: "petr", author_name: "Пётр", items: [{ code: "111", name: "Болт М6", qty: 1, done: true }], status: "ready", created_at: "2026-01-01T00:00:00Z", sent_at: "2026-01-01T00:00:01Z", accounted_at: null, updated_at: "2026-01-01T00:00:01Z" });
    await q.evaluate(() => loadOrders()); await q.click('#ordCards .t-card[data-id="ord2"]'); await q.click("#ordToTicketBtn"); await quiet(q, 300);
    eq(await q.evaluate(() => ticketKeys().length), 1, "новая заявка не создаётся");
    eq(await q.evaluate((k) => dataByDate[k].counts["code::111"], key), 5, "прибавилось в сегодняшнюю");
    await sync(q);
    eq(s.kv("potreblenie_data_by_date_v3")[key].counts["code::111"], 5, "учёт ушёл на сервер");
    await q.click('#ordCards .t-card[data-id="ord2"]'); await q.click("#ordMoreBtn"); await q.click("#ordDelBtn"); await quiet(q, 150);
    eq(s.db.parts_orders.map((o) => o.id).includes("ord2"), false, "«⋯» → «Удалить заказ»");
    eq(await q.$$eval("#ordCards .t-card", (a) => a.length), 1, "и из списка");
    eq(r.errors.concat(h.errors), [], "ошибки страницы"); await r.close(); await h.close();
  },

  async "заказы: фото детали — камера у ремонтника, «Изображение» у hleb"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, ocqty: x.qty })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true }), p = await r.open("/zakaz/");
    await p.tap("#zkNewBtn"); await quiet(p, 200);
    await addItem(p, "Болт М6", 2);
    eq(await p.isVisible("#zkCamBtn"), true, "кнопка фото у черновика");
    await p.tap("#zkCamBtn"); await quiet(p, 100);
    eq(await p.isVisible("#zkCamAsk .modal-box"), true, "перед камерой — вопрос Да / Нет");
    await p.tap("#zkCamNo"); await quiet(p, 100);
    eq(await p.isVisible("#zkCamAsk .modal-box"), false, "«Нет» — закрыть");
    await p.setInputFiles("#zkPhotoFile", { name: "деталь.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(ROOT, "icon-512.png")) });
    await p.waitForTimeout(500);
    const ph = await p.evaluate(() => orders[0].items.find((it) => it.photo));
    assert(ph && /^ivan\/.+\.jpg$/.test(ph.photo) && ph.name === "Фото" && ph.qty === 1, "строка «Фото»: " + JSON.stringify(ph));
    assert(/^data:image\/jpeg/.test(s.db.files[ph.photo] || ""), "фото (JPEG) в хранилище");
    await quiet(p, 300);
    eq(await p.$eval("#zkBody .zk-photo img", (i) => !!i.src), true, "миниатюра");
    await p.tap("#zkBody .zk-photo"); await quiet(p, 200);
    eq(await p.isVisible("#photoView img"), true, "фото на весь экран"); await p.tap("#photoView");
    await p.waitForTimeout(700); await p.tap("#zkSendBtn"); await quiet(p, 200);
    eq(s.db.parts_orders[0].items.length, 2, "заказ с фото отправлен");
    const h = await device(s), q = await h.open("/uchet/"); await sync(q);
    await q.click("#tabOrdersBtn"); await q.click("#ordCards .t-card"); await quiet(q, 200);
    eq(await q.textContent("#ordBody .ord-photo-btn"), "Изображение", "у hleb — кнопка «Изображение»");
    await q.click("#ordBody .ord-photo-btn"); await quiet(q, 300);
    eq(await q.isVisible("#photoView img"), true, "у hleb фото раскрывается"); await q.click("#photoView");
    await q.click('#ordStatusBtns [data-st="ready"]'); await quiet(q, 150);
    await q.click('#ordBody tr[data-i="0"] .ord-chk'); await quiet(q, 150);
    await q.click('#ordBody tr[data-i="1"] .ord-chk'); await quiet(q, 150);
    await q.click("#ordToTicketBtn"); await quiet(q, 300);
    eq(await q.evaluate(() => dataByDate[ticketKeys().pop()].counts), { "code::111": 2 }, "фото без уточнения в учёт не переносится");
    // «?» — указать деталь: код и название со «Склада», теперь уходит в учёт
    await q.click("#ordBody .ord-ident"); await quiet(q, 100);
    await q.fill("#ordIdentName", "куртка"); await quiet(q, 150);
    await q.click("#ordIdentSuggest .suggest-item"); await q.click("#ordIdentSave"); await quiet(q, 200);
    const idt = s.db.parts_orders[0].items.find((it) => it.photo);
    eq([idt.code, idt.name], ["222", "Куртка рабочая"], "фото уточнено");
    eq(await q.textContent("#ordBody .ord-photo-stack span"), "Куртка рабочая", "название над «Изображением»");
    await q.click("#ordToTicketBtn"); await quiet(q, 300);   // повторный перенос (диалог принимается сам)
    eq(await q.evaluate(() => dataByDate[ticketKeys().pop()].counts), { "code::111": 4, "code::222": 1 }, "уточнённое фото ушло в учёт");
    eq(r.errors.concat(h.errors), [], "ошибки страницы"); await r.close(); await h.close();
  },

  async "ремонтник: «Склад» — остатки и фильтр, только просмотр"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty, wh: true }))
      .concat([{ code: "999", name: "Только в 1С", ocqty: 3 }, { code: "234JY35-01-0-02", name: "Обод заднего колеса", model: "YGW 5.0", ocqty: 466, wh: true },
        { code: "804YX04-06-0", name: "Винт M4x11", model: "YGW 5.0", cat: "scooter", kind: "cons", ocqty: 1650, wh: true }]).map((x) => x.code === "333" ? { ...x, groups: { "YGW 5.0": "Мотор" } } : x), consumables: [],
      groupLists: { "YGW 5.0": ["Мотор", "Колёса"] } });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, height: 700, touch: true }), p = await r.open("/zakaz/");
    await quiet(p, 300);
    await p.tap("#zkTabStock"); await quiet(p, 200);
    const rows = () => p.$$eval("#zkStockBody tr", (a) => a.map((t) => t.querySelector(".zk-ph-code") ? t.querySelector(".zk-ph-code").textContent + "|" + t.querySelector(".zk-ph-qty").textContent : t.textContent));
    await p.tap("#zkStockSort"); await quiet(p, 100);
    eq((await rows()).map((r) => r.split("|")[1]), ["1650", "466", "12", "5", "2"], "сортировка по остатку ↓");
    await p.tap("#zkStockSort"); await quiet(p, 100);
    eq((await rows()).map((r) => r.split("|")[1]), ["2", "5", "12", "466", "1650"], "по остатку ↑");
    await p.tap("#zkStockSort"); await quiet(p, 100);
    await p.tap('#zkStockBody .code-text[data-code="333"]'); await quiet(p, 100);
    eq(await p.$$eval("#zkStockBody .code-copied", (a) => a.map((x) => x.dataset.code)), ["333"], "код скопирован и подсвечен");
    eq((await rows()).length, 5, "все позиции «Склада», кроме 1С-only и одежды");
    eq(await p.$eval('#zkStockBody .code-text[data-code="234JY35-01-0-02"]', (el) => el.getBoundingClientRect().right <= el.closest(".zk-ph-code").getBoundingClientRect().right - 8), true, "длинный код помещается в ячейку");
    eq((await rows()).length, 5, "одежды нет (куртка скрыта)");
    eq(await p.$$eval('#zkStockPanel [data-cat="cloth"], #zkStockPanel [data-cat="other"]', (a) => a.length), 0, "в списке нет «Одежды» и «Остального»");
    await p.tap("#zkStockTitle"); await p.tap('#zkStockPanel [data-cat="tool"]'); await quiet(p, 100);
    eq(await rows(), ["444|2"], "фильтр «Инструменты» с остатком");
    await p.tap("#zkStockTitle"); await p.tap('#zkStockPanel [data-cat="scooter"][data-model=""]'); await p.tap('#zkStockPanel [data-model="YGW 5.0"]'); await quiet(p, 100);
    eq(await p.textContent("#zkStockTitle"), "Самокаты · YGW 5.0", "заголовок списка");
    eq(await rows(), ["804YX04-06-0|1650", "333|12", "234JY35-01-0-02|466"], "самокаты 5.0");
    eq(await p.isVisible("#zkGroupBtn"), true, "у 5.0 — узлы");
    await p.tap("#zkGroupBtn"); await p.tap('#zkGroupPanel [data-group="Мотор"]'); await quiet(p, 100);
    eq(await rows(), ["333|12"], "узел «Мотор»");
    await p.tap("#zkGroupBtn"); await quiet(p, 100);
    eq(await p.$$eval("#zkGroupPanel [data-group]", (a) => a.map((x) => x.dataset.group)), ["", "Мотор", "Колёса", "none"], "узлы — из списка hleb в каталоге");
    await p.tap("#zkGroupBtn"); await quiet(p, 100);
    await p.tap("#zkGroupBtn"); await p.tap('#zkGroupPanel [data-group=""]'); await quiet(p, 100);
    await p.tap("#zkStockTitle"); await p.tap('#zkStockPanel [data-cat="all"]'); await p.fill("#zkStockSearch", "болт"); await quiet(p, 100);
    eq(await rows(), ["111|5"], "поиск");
    eq(await p.$$eval("#zkStock input.zk-qty, #zkStock button.zk-del", (a) => a.length), 0, "без правки");
    await p.tap("#zkTabOrders"); await quiet(p, 100);
    eq([await p.isVisible("#zkList"), await p.isVisible("#zkStock")], [true, false], "назад к заявкам");
    eq(r.errors, [], "ошибки страницы"); await r.close();
  },

  // Подделка браузерных уведомлений: разрешение, воркер и подписка (настоящие в тестах недоступны — воркеры заблокированы)
  async "уведомления админа: включение в профиле, подписка уходит на сервер, тест и выключение"() {
    const s = seededServer();
    const d = await device(s);
    await d.ctx.addInitScript(() => {
      window.__push = { asked: 0, sub: null, subscribed: 0 };
      window.Notification = { permission: "default", requestPermission: async () => { __push.asked++; Notification.permission = "granted"; return "granted"; } };
      const mk = () => ({ endpoint: "https://push.example/dev1", toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "P256", auth: "AUTH" } }; }, unsubscribe: async () => { __push.sub = null; return true; } });
      Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { controller: null, addEventListener() {}, register: () => new Promise(() => {}),
        ready: Promise.resolve({ pushManager: { getSubscription: async () => __push.sub, subscribe: async () => { __push.subscribed++; return (__push.sub = mk()); } } }) } });
    });
    const p = await d.open("/uchet/"); await sync(p);
    await p.click("#profileBtn"); await quiet(p, 150);
    eq(await p.textContent("#pfPushState"), "Выключены", "сначала выключены");
    eq(await p.isVisible("#pfPushTest"), false, "тест виден только при включённых");
    await p.click("#pfPushBtn"); await quiet(p, 200);
    eq(await p.textContent("#pfPushState"), "Включены ✓", "после нажатия включены");
    eq(await p.evaluate(() => ({ asked: __push.asked, subscribed: __push.subscribed })), { asked: 1, subscribed: 1 }, "разрешение спросили и подписались по разу");
    eq(s.db.push_subs.map((r) => ({ login: r.login, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth })), [{ login: "hleb", endpoint: "https://push.example/dev1", p256dh: "P256", auth: "AUTH" }], "адрес устройства сохранён на сервере");
    await p.click("#pfPushTest"); await quiet(p, 200);
    assert(/Тест отправлен на 1 устройство/.test(await p.textContent("#pfPushHint")), "тест: " + await p.textContent("#pfPushHint"));
    await p.click("#pfPushBtn"); await quiet(p, 200);
    eq(await p.textContent("#pfPushState"), "Выключены", "после повторного нажатия выключены");
    eq(s.db.push_subs.length, 0, "адрес удалён с сервера");
    eq(await p.evaluate(() => __push.sub), null, "подписка в браузере снята");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "уведомления: другим сотрудникам строки нет; iPhone без экрана «Домой» — подсказка; запрет в браузере — подсказка"() {
    const s = seededServer();
    const b = await device(s, { login: "boss", role: "boss" }), q = await b.open("/uchet/"); await sync(q);
    await q.click("#profileBtn"); await quiet(q, 150);
    eq(await q.isVisible("#pfPushBtn"), false, "у начальника строки нет");
    await b.close();
    const i = await device(s);
    await i.ctx.addInitScript(() => { Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1" }); });
    const p = await i.open("/uchet/"); await sync(p);
    await p.click("#profileBtn"); await quiet(p, 150);
    eq(await p.textContent("#pfPushState"), "Нужен экран «Домой»", "iPhone в браузере");
    assert(/На экран «Домой»/.test(await p.textContent("#pfPushHint")), "подсказка про экран «Домой»");
    await i.close();
    const dn = await device(s);
    await dn.ctx.addInitScript(() => { window.Notification = { permission: "denied", requestPermission: async () => "denied" }; });
    const r = await dn.open("/uchet/"); await sync(r);
    await r.click("#profileBtn"); await quiet(r, 150);
    eq(await r.textContent("#pfPushState"), "Запрещены", "запрет в браузере");
    assert(/значок замка/.test(await r.textContent("#pfPushHint")), "подсказка, как разрешить");
    await dn.close();
  },

  async "уведомление ведёт к заказу: /uchet/?ord=<id> открывает этот заказ и убирает параметр"() {
    const s = seededServer(), t = new Date().toISOString();
    s.db.parts_orders.push({ id: "o1", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, items: [{ code: "111", name: "Болт М6", qty: 1 }] },
      { id: "o2", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, items: [{ code: "333", name: "Мотор-колесо", qty: 2 }] });
    const d = await device(s), p = await d.open("/uchet/?ord=o2#orders"); await sync(p); await quiet(p, 400);
    eq(await p.evaluate(() => ordCurrent), "o2", "открыт нужный заказ");
    assert(!/ord=/.test(await p.evaluate(() => location.search)), "параметр ord убран из адреса");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заказы: всплывающее «Новый заказ» у hleb"() {
    const s = seededServer(), t = new Date().toISOString();
    s.db.parts_orders.push({ id: "old1", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, items: [{ code: "111", name: "Болт М6", qty: 1 }] });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p); await quiet(p, 300);
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 0, "первый запуск: старые заказы не всплывают");
    s.db.parts_orders.push({ id: "new1", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, cell: "7",
      items: [{ code: "111", name: "Болт М6", qty: 3 }, { code: "333", name: "Мотор-колесо", qty: 1 }] });
    s.db.parts_orders.push({ id: "draft", author: "ivan", status: "new", created_at: t, sent_at: null, updated_at: t, items: [] });
    await p.evaluate(() => loadOrders()); await p.waitForTimeout(700);
    eq(await p.$$eval("#ordNotes .ord-note.show", (a) => a.map((x) => x.dataset.id)), ["new1"], "всплыл только новый отправленный");
    const r = await p.$eval("#ordNotes .ord-note", (e) => { const b = e.getBoundingClientRect(); return { right: innerWidth - b.right, bottom: innerHeight - b.bottom }; });
    assert(r.right < 40 && r.bottom < 40, "в правом нижнем углу " + JSON.stringify(r));
    assert(/2 позиции/.test(await p.$eval("#ordNotes .ord-note", (e) => e.textContent)), "число позиций");
    await p.evaluate(() => loadOrders()); await quiet(p, 200);
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 1, "повторная загрузка не дублирует");
    await p.click("#ordNotes .ord-note-open"); await p.waitForTimeout(500);
    eq(await p.evaluate(() => [currentTab, ordCurrent]), ["orders", "new1"], "«Открыть» — сразу этот заказ");
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 0, "окно ушло");
    await p.reload(); await sync(p); await quiet(p, 400);
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 0, "после перезагрузки не повторяется");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заказ у hleb: замена детали в строке"() {
    const s = seededServer(), t = new Date().toISOString();
    s.db.parts_orders.push({ id: "ord1", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, accounted_at: null,
      items: [{ code: "111", name: "Болт М6", qty: 3 }, { code: "", name: "Шайба 8", qty: 2 }] });
    const h = await device(s), q = await h.open("/uchet/"); await sync(q); await quiet(q, 200);
    await q.click("#tabOrdersBtn"); await quiet(q, 150); await q.click("#ordCards .t-card"); await quiet(q, 150);
    await q.click('#ordBody tr[data-i="0"] .ord-name-edit'); await quiet(q, 100);
    eq(await q.textContent("#ordIdentTitle"), "Заменить деталь", "окно замены");
    eq(await q.inputValue("#ordIdentName"), "Болт М6", "в поле — текущая деталь");
    await q.click("#ordIdentCancel");
    eq(s.db.parts_orders[0].items[0].code, "111", "«Отмена» — без изменений");
    await q.click('#ordBody tr[data-i="0"] .ord-name-edit'); await quiet(q, 100);
    await q.fill("#ordIdentName", "отвертка"); await quiet(q, 150);
    await q.click("#ordIdentSuggest .suggest-item"); await q.click("#ordIdentSave"); await quiet(q, 200);
    eq(s.db.parts_orders[0].items[0], { code: "444", name: "Отвертка крестовая", qty: 3, was: { code: "111", name: "Болт М6" } }, "строка заменена, прежняя — в was");
    eq(s.db.parts_orders[0].status, "new", "замена сборку не начинает");
    eq(await q.textContent('#ordBody tr[data-i="0"] .ord-was'), "было: 111 — Болт М6", "у hleb — «было»");
    // ремонтник видит замену
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true }), p = await r.open("/zakaz/");
    await quiet(p, 300); await p.evaluate(() => selectOrder("ord1")); await quiet(p, 150);
    eq(await p.textContent('#zkBody tr[data-i="0"] td.name'), "Отвертка крестовая" + "вместо: 111 — Болт М6", "у ремонтника — новая и «вместо»");
    // сборка: правка ремонтника принимается — замена не теряется
    await q.click('#ordBody tr[data-i="1"] .chk-toggle'); await quiet(q, 150);
    eq(s.db.parts_orders[0].status, "picking", "сборка");
    await p.evaluate(() => loadOrders()); await quiet(p, 100);
    const zq = '#zkBody tr[data-i="1"] .zk-qty';
    await p.fill(zq, "4"); await p.press(zq, "Tab"); await p.waitForTimeout(800);
    await q.evaluate(() => loadOrders()); await q.click("#ordRefreshBtn"); await quiet(q, 100);
    await q.click("#ordChAccept"); await quiet(q, 150);
    eq(s.db.parts_orders[0].hleb_items.map((it) => [it.code, it.name, it.qty]), [["444", "Отвертка крестовая", 3], ["", "Шайба 8", 4]], "после «Принять» замена на месте");
    // во время сборки — снова заменить и вернуть как было
    await q.click('#ordBody tr[data-i="0"] .ord-name-edit'); await quiet(q, 100);
    eq(await q.textContent("#ordIdentHelp"), "Ремонтник просил: 111 — Болт М6.", "в окне — что просил ремонтник");
    await q.fill("#ordIdentName", "болт"); await quiet(q, 150);
    await q.click("#ordIdentSuggest .suggest-item"); await q.click("#ordIdentSave"); await quiet(q, 200);
    eq(s.db.parts_orders[0].hleb_items[0], { code: "111", name: "Болт М6", qty: 3 }, "вернули как было — «было» убрано");
    eq(h.errors.concat(r.errors), [], "ошибки страницы"); await h.close(); await r.close();
  },

  async "ремонтник: «+» на «Складе» — деталь в сегодняшнюю заявку"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty, wh: true })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, height: 700, touch: true }), p = await r.open("/zakaz/");
    await quiet(p, 300); await p.tap("#zkTabStock"); await quiet(p, 200);
    const now = () => { const t = new Date().toISOString(); s.db.parts_orders.forEach((o) => { o.created_at = t; }); return p.evaluate((t) => orders.forEach((o) => { o.created_at = t; }), t); };
    const add = async (code, qty) => {
      await p.tap(`#zkStockBody tr:has(.code-text[data-code="${code}"]) .zk-add`); await quiet(p, 150);
      const where = await p.textContent("#zkAddWhere");
      if (qty) { await p.fill("#zkAddQty", String(qty)); } else await p.tap("#zkAddPlus");
      await p.tap("#zkAddYes"); await p.waitForTimeout(900);
      return where;
    };
    eq(await add("111", 3), "В новую заявку", "сегодня заявок нет — новая");
    eq(await p.isVisible("#zkStock"), true, "остаёмся на «Складе»");
    eq(s.db.parts_orders.length, 1, "заявка создана");
    eq(s.db.parts_orders[0].items, [{ code: "111", name: "Болт М6", qty: 3 }], "деталь с количеством");
    await now();
    assert(/^В заявку № 1/.test(await add("333")), "в ту же сегодняшнюю");
    await add("111", 2);
    eq(s.db.parts_orders.length, 1, "новая не создаётся");
    eq(s.db.parts_orders[0].items, [{ code: "111", name: "Болт М6", qty: 5 }, { code: "333", name: "Мотор-колесо", qty: 2 }], "та же деталь — количество прибавилось; «+» в окне — 2");
    s.db.parts_orders[0].status = "cancel"; await p.evaluate(() => { orders[0].status = "cancel"; });
    eq(await add("111", 1), "В новую заявку", "сегодняшнюю отменили — новая");
    eq(s.db.parts_orders.length, 2, "вторая заявка");
    eq(s.db.parts_orders[1].items, [{ code: "111", name: "Болт М6", qty: 1 }], "во второй — деталь");
    await p.tap("#zkStockBody .zk-add"); await quiet(p, 150);
    await p.mouse.click(5, 5); await quiet(p, 100);
    eq(await p.isVisible("#zkAddAsk .modal-box"), true, "нажатие мимо окна его не закрывает");
    await p.tap("#zkAddNo");
    eq(await p.isVisible("#zkAddAsk .modal-box"), false, "«Отмена» закрывает");
    eq(s.db.parts_orders.length, 2, "«Отмена» ничего не добавляет");
    eq(r.errors, [], "ошибки страницы"); await r.close();
  },
  async "ремонтник: в профиле видна должность (не задана — «Ремонтник»)"() {
    const s = seededServer();
    s.db.profiles.push({ login: "vadim", name: "Вадим", role: "repair", title: "Электронщик", zakaz: true, sklad: true });
    for (const [login, want] of [["ivan", "Ремонтник"], ["vadim", "Электронщик"]]) {
      const d = await device(s, { login, role: "repair" }), p = await d.open("/zakaz/"); await quiet(p, 300);
      await p.click("#profileBtn"); await quiet(p, 150);
      eq(await p.textContent("#zkMeTitle"), want, "должность в профиле: " + login);
      eq(d.errors, [], "ошибки страницы"); await d.close();
    }
  },

  async "ремонтник: строки заявки — − и + меняют количество, «−» при 1 шт. убирает (с вопросом); окна снизу"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty })), consumables: [] });
    const d = await device(s, { login: "ivan", role: "repair", width: 390, height: 760, touch: true }), p = await d.open("/zakaz/"); await quiet(p, 200);
    await p.tap("#zkNewBtn"); await quiet(p, 200);
    await p.fill("#newItemName", "болт"); await quiet(p, 100); await p.tap("#addSuggestBox .suggest-item"); await p.fill("#newItemQty", "2"); await p.tap("#addItemBtn"); await quiet(p, 150);
    const row = '#zkBody tr[data-i="0"]', qty = () => p.$eval(row + " .zk-qty", (i) => i.value);
    eq([await p.textContent(row + " td.name"), await p.textContent(row + " td.code")], ["Болт М6", "111"], "название и код под ним");
    await p.tap(row + ' .zk-step[data-d="1"]'); await quiet(p, 80);
    eq(await qty(), "3", "+");
    await p.tap(row + ' .zk-step[data-d="-1"]'); await p.tap(row + ' .zk-step[data-d="-1"]'); await quiet(p, 80);
    eq([await qty(), await p.$eval(row + ' .zk-step[data-d="-1"]', (b) => b.classList.contains("zk-del"))], ["1", true], "до 1 шт.; дальше «−» — убрать");
    await p.tap(row + ' .zk-step[data-d="-1"]'); await quiet(p, 150);
    await p.waitForTimeout(300);   // окно доезжает снизу
    const box = await p.$eval("#zkDelAsk .modal-box", (b) => { const r = b.getBoundingClientRect(); return Math.round(innerHeight - r.bottom); });
    eq(box, 0, "вопрос «убрать?» — окном снизу");
    await p.tap("#zkDelYes"); await quiet(p, 150);
    eq(await p.$$eval("#zkBody tr[data-i]", (a) => a.length), 0, "позиция убрана");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "ремонтник: тёмная тема — по умолчанию как в системе, переключатель в профиле запоминается"() {
    const s = seededServer();
    const d = await device(s, { login: "ivan", role: "repair", width: 390, touch: true });
    const p = await d.open("/zakaz/"); await p.emulateMedia({ colorScheme: "dark" }); await quiet(p, 200);
    const bg = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const dark0 = await bg();
    await p.tap("#profileBtn"); await quiet(p, 150);
    eq(await p.$eval("#zkAccountOverlay .theme-toggle", (c) => c.checked), true, "система тёмная — переключатель включён");
    await p.tap("#zkAccountOverlay .pf-switch .acc-knob"); await quiet(p, 100);
    eq([await p.evaluate(() => document.documentElement.dataset.theme), await p.evaluate(() => localStorage.getItem("sklad2_theme"))], ["light", "light"], "выбрана светлая");
    assert(await bg() !== dark0, "фон сменился на светлый");
    await p.reload(); await quiet(p, 200);
    eq(await p.evaluate(() => document.documentElement.dataset.theme), "light", "после перезагрузки — светлая");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "бригадир — как ремонтник: свой заказ, «Склад», «Номера»; учёт, чужие заказы и база знаний закрыты"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty })), consumables: [] });
    s.db.parts_orders.push({ id: "o1", author: "ivan", items: [{ code: "111", name: "Болт М6", qty: 2 }], status: "new", created_at: "2026-01-01T10:00:00Z", sent_at: "2026-01-01T10:01:00Z", accounted_at: null, updated_at: "2026-01-01T10:01:00Z" });
    const f = await device(s, { login: "brig", role: "foreman", width: 390, touch: true });
    const u = await f.open("/uchet/"); await quiet(u, 300);
    assert(u.url().includes("/zakaz/"), "учёт бригадиру закрыт — в его заявки");
    const k = await f.open("/baza/"); await quiet(k, 300);
    assert(k.url().includes("/zakaz/"), "база знаний закрыта");
    const p = await f.open("/zakaz/"); await quiet(p, 300);
    eq(await p.$$eval("#zkList .zk-card, #zkList [data-id]", (a) => a.length), 0, "чужой заказ ремонтника не виден");
    await p.tap("#zkNewBtn"); await quiet(p, 200);
    await p.fill("#newItemName", "болт"); await quiet(p, 100);
    await p.tap("#addSuggestBox .suggest-item"); await p.fill("#newItemQty", "3"); await p.tap("#addItemBtn");
    await p.waitForTimeout(800);
    const mine = s.db.parts_orders.find((o) => o.author === "brig");
    assert(mine, "бригадир создал свой заказ");
    eq(mine.items, [{ code: "111", name: "Болт М6", qty: 3 }], "позиции заказа");
    await p.tap("#zkSendBtn"); await quiet(p, 200);
    assert(s.db.parts_orders.find((o) => o.author === "brig").sent_at, "отправлен — hleb увидит в «Заказах»");
    eq(await p.$$eval("#crewTabbar [data-tab], #crewTabbar a", (a) => a.filter((x) => !x.hidden).length), 3, "внизу: Заявки, Склад, Номера");
    const n = await f.open("/nomera/"); await quiet(n, 300);
    await n.fill("#nmManualInput", "HC777B"); await n.click("#nmManualBtn"); await n.click('#nmOpts [data-p="front"]'); await n.click("#nmPickYes"); await quiet(n, 150);
    eq(s.db.plate_jobs.length, 1, "бригадир добавляет самокат в «Номерах»");
    eq(f.errors, [], "ошибки страницы"); await f.close();
  },

  async "заказы у hleb: группы по статусу, поиск, отмена через «⋯»"() {
    const s = seededServer(), T = (m) => new Date(Date.now() - m * 60000).toISOString();
    s.db.parts_orders.push(
      { id: "a1", author: "ivan", status: "new", created_at: T(40), sent_at: T(30), updated_at: T(30), items: [{ code: "111", name: "Болт М6", qty: 4 }] },
      { id: "a2", author: "petr", status: "ready", created_at: T(200), sent_at: T(190), updated_at: T(100), items: [{ code: "444", name: "Отвертка крестовая", qty: 1, done: true }] });
    const d = await device(s), p = await d.open("/uchet/#orders"); await sync(p); await p.evaluate(() => loadOrders()); await quiet(p, 200);
    eq(await p.$$eval("#ordCards .t-group", (a) => a.map((g) => g.textContent)), ["Новые · 1", "Готово · 1"], "группы по статусу");
    eq(await p.textContent('#ordCards [data-id="a2"] .ord-pill'), "Готово · не учтено", "статус плашкой");
    await p.fill("#ordSearchInput", "отвертка"); await quiet(p, 100);
    eq(await p.$$eval("#ordCards .t-card", (a) => a.map((c) => c.dataset.id)), ["a2"], "поиск по детали");
    await p.fill("#ordSearchInput", ""); await quiet(p, 100);
    await p.click('#ordCards [data-id="a1"]'); await quiet(p, 150);
    eq(await p.$eval('#ordStatusBtns [data-step="new"]', (e) => e.classList.contains("on")), true, "шаг «Новый» выделен");
    await p.click("#ordMoreBtn"); await p.click("#ordCancelBtn"); await quiet(p, 200);
    eq(s.db.parts_orders.find((o) => o.id === "a1").status, "cancel", "«⋯» → «Отменить заказ»");
    eq([await p.isVisible("#ordCancelled"), await p.isVisible("#ordStatusBtns")], [true, false], "вместо шагов — «Заказ отменён»");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },
};
