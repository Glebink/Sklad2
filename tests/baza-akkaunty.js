/* Тесты: База знаний и «Аккаунты». Запуск — из tests/run.js. */
const { XLSX_MIME, makeServer, fs, path, device, sync, quiet, assert, eq, seededServer, STOCK } = require("./helpers");

module.exports = {

  async "аккаунты: таблица, должность задаёт разделы, переключатели, имя, пароль, отключение"() {
    const s = seededServer(), d = await device(s, { width: 1280, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#profileBtn"); await quiet(p, 100);
    await p.click("#accountsOpenBtn"); await quiet(p, 200);
    const creds = () => p.$$eval("#accList .acc-cred", (a) => a.map((x) => x.textContent));
    const prof = (l) => s.db.profiles.find((x) => x.login === l);
    const flags = (l) => ["nomera", "zakaz", "sklad"].map((k) => !!prof(l)[k]);
    const row = (l) => `#accList .acc-row[data-login="${l}"]`;
    const sw = (l, k) => p.$eval(`${row(l)} [data-sw="${k}"]`, (c) => (c.checked ? "on" : "off") + (c.disabled ? "-lock" : ""));
    eq((await creds()).includes("ivan / ivan123"), true, "логин / пароль в списке");
    eq(await p.$$eval("#accList .acc-group", (a) => a.map((x) => x.firstChild.textContent.trim())), ["Ремонтники и электронщики", "Муверы", "Бригадиры и начальник", "Служебные"], "группы по должностям");
    eq(await p.$$eval("#accList .acc-head-row .acc-hcell", (a) => a.map((x) => x.textContent)), ["Номера", "Заказ", "Склад", "Фото", "Вкл"], "столбцы-переключатели");
    eq(await p.evaluate(() => { const r = document.querySelector('#accList .acc-row[data-login="ivan"]').getBoundingClientRect(); return r.height < 80 && document.querySelector("#accountsOverlay .modal-box").getBoundingClientRect().width > 900; }), true, "на компьютере — широкая таблица в одну строку");
    eq([await sw("ivan", "nomera"), await sw("ivan", "zakaz"), await sw("ivan", "sklad")], ["off", "on", "on"], "ремонтник: «Заказ» и «Склад»");
    eq([await sw("brig", "nomera"), await sw("brig", "zakaz"), await sw("brig", "sklad")], ["on", "on", "on"], "бригадир: всё включено, можно менять");
    eq([await sw("boss", "nomera"), await sw("boss", "zakaz"), await sw("boss", "sklad"), await p.textContent(row("boss") + " .acc-tcell")], ["off", "off", "on", "Начальник"], "начальник: только «Склад», должность не меняется");
    eq([await p.$$eval(`${row("brig")} [data-sw="photos"]`, (a) => a.length), await p.$$eval(`${row("boss")} [data-sw="photos"]`, (a) => a.length)], [1, 0], "бригадиру «Фото» есть (заказы как у ремонтника), начальнику не нужно");
    eq(await p.$$eval('#accList .acc-prow[data-login="hleb"] [data-sw], #accList .acc-prow[data-login="hleb"] [data-act]', (a) => a.length), 0, "служебные — без переключателей");
    // новый электронщик: стартовый набор по должности
    eq(await p.isVisible("#accNewForm"), false, "форма нового аккаунта свёрнута");
    await p.click("#accNewToggle"); await quiet(p, 100);
    await p.fill('#accNewForm [name="login"]', "Lev"); await p.fill('#accNewForm [name="password"]', "Lev123"); await p.fill('#accNewForm [name="name"]', "Лев");
    await p.click('#accNewTitle [data-model="Электронщик"]');
    await p.click('#accNewForm [type="submit"]'); await quiet(p, 200);
    eq([prof("lev").title, ...flags("lev")], ["Электронщик", false, true, true], "создан электронщик: «Заказ» и «Склад»");
    eq((await creds()).includes("lev / lev123"), true, "пароль строчными");
    eq(await p.isVisible("#accNewForm"), false, "после создания форма свёрнута");
    // смена должности — новый стартовый набор
    await p.selectOption(row("lev") + " [data-title]", "Мувер"); await quiet(p, 200);
    eq([prof("lev").title, ...flags("lev")], ["Мувер", true, false, false], "мувер: только «Номера»");
    eq(await sw("lev", "sklad"), "off-lock", "«Склад» без «Заказа» не включить");
    const groupOf = (l) => p.$eval(row(l), (r) => { let g = r; while ((g = g.previousElementSibling) && !g.classList.contains("acc-group")); return g ? g.firstChild.textContent.trim() : ""; });
    eq(await groupOf("lev"), "Муверы", "переехал в группу «Муверы»");
    // ручные переключатели
    await p.click(row("lev") + ' .acc-switch.c-zakaz'); await quiet(p, 200);
    await p.click(row("lev") + ' .acc-switch.c-sklad'); await quiet(p, 200);
    eq(flags("lev"), [true, true, true], "мувер с «Заказом» и «Складом»");
    await p.click(row("ivan") + ' .acc-switch.c-sklad'); await quiet(p, 200);
    eq(flags("ivan"), [false, true, false], "ремонтнику выключен «Склад»");
    await p.click(row("ivan") + ' .acc-switch.c-photos'); await quiet(p, 200);
    eq(prof("ivan").photos, false, "фото запрещены");
    eq(await sw("ivan", "photos"), "off", "переключатель «Фото» выключен");
    p.removeAllListeners("dialog");
    p.once("dialog", (dl) => dl.accept("Лев Толстой")); await p.click(row("lev") + ' [data-act="name"]'); await quiet(p, 200);
    p.once("dialog", (dl) => dl.accept("Новый1")); await p.click(row("lev") + ' [data-act="pass"]'); await quiet(p, 200);
    p.once("dialog", (dl) => dl.accept()); await p.click(row("lev") + ' .acc-switch.c-enabled'); await quiet(p, 200);
    eq([await p.textContent(row("lev") + " b"), await p.textContent(row("lev") + " .acc-cred"), await p.textContent(row("lev") + " .acc-role")], ["Лев Толстой", "lev / новый1", "отключён"], "имя, пароль, отключение");
    eq(await p.$$eval("#accList .acc-table .acc-group", (a) => a.pop().firstChild.textContent.trim()), "Отключённые", "выключенные — отдельной группой внизу");
    // у ремонтника без «Фото» нет камеры, без «Склада» — нет вкладки «Склад» и остатков в подсказках
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty })), consumables: [] });
    const rv = await device(s, { login: "ivan", role: "repair" }), z = await rv.open("/zakaz/"); await quiet(z, 300);
    await z.click("#zkNewBtn"); await quiet(z, 300);
    eq(await z.$$eval("#zkCamBtn", (a) => a.length), 0, "у ремонтника нет кнопки фото");
    eq(await z.isVisible("#zkTabStock"), false, "нет вкладки «Склад»");
    await z.fill("#newItemName", "болт"); await quiet(z, 100);
    eq(await z.$$eval("#addSuggestBox .suggest-item", (a) => a.length > 0), true, "подсказки есть");
    eq(await z.isVisible("#addSuggestBox .suggest-oc-qty"), false, "остатков в подсказках нет");
    eq(rv.errors, [], "ошибки у ремонтника"); await rv.close();
    eq(await p.evaluate(() => document.documentElement.classList.contains("modal-lock")), true, "фон под окном не прокручивается");
    eq(await p.$$eval("#accLinks .acc-link-u", (a) => a.map((x) => x.textContent.replace(/^https?:\/\/[^/]+/, ""))), ["/zakaz/", "/nomera/", "/"], "ссылки на приложения");
    await p.click("#accLinks [data-copy]"); await quiet(p, 200);
    eq(await p.textContent("#accLinks [data-copy]"), "✓ Скопировано", "копирование ссылки");
    await p.click("#accCloseTop"); await quiet(p, 100);
    eq(await p.isVisible("#accountsOverlay .modal-box"), false, "✕ вверху закрывает");
    const b = await device(s, { login: "boss", role: "boss" }), q = await b.open("/uchet/"); await q.click("#profileBtn");
    eq(await q.isVisible("#accountsOpenBtn"), false, "у других нет «Аккаунтов»");
    eq(d.errors.concat(b.errors), [], "ошибки страницы"); await d.close(); await b.close();
  },

  async "аккаунты: доступ к разделам — переходы, меню, экран «Доступ не включён», права сервера"() {
    const s = seededServer(), prof = (l) => s.db.profiles.find((x) => x.login === l);
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty })), consumables: [] });
    // мувер с включённым «Заказом»: внизу панель «Заявки · Склад · Номера», меню у названия нет
    Object.assign(prof("nikita"), { zakaz: true, sklad: true });
    const m = await device(s, { login: "nikita", role: "mover", width: 390, touch: true });
    const bar = (p) => p.evaluate(() => { const b = document.getElementById("crewTabbar"); return b.hidden ? null : [...b.querySelectorAll(".tb-item")].filter((x) => !x.hidden).map((x) => x.textContent.trim() + (x.classList.contains("active") ? "*" : "")); });
    const z = await m.open("/zakaz/"); await quiet(z, 300);
    assert(z.url().includes("/zakaz/"), "мувера с «Заказом» пускает в заявки");
    eq(await bar(z), ["Заявки*", "Склад", "Номера"], "нижняя панель в заявках");
    eq(await z.$$eval("#modMenuBtn", (a) => a.length), 0, "меню у названия нет");
    await z.tap("#zkTabStock"); await quiet(z, 150);
    eq([await z.textContent("#zkTitle"), await bar(z)], ["Склад", ["Заявки", "Склад*", "Номера"]], "вкладка «Склад»");
    await z.tap("#tbNomera"); await z.waitForURL(/\/nomera\//); await quiet(z, 300);
    eq(await bar(z), ["Заявки", "Склад", "Номера*"], "та же панель в «Номерах»");
    eq(await z.isVisible("#nmCaret"), false, "в «Номерах» у «парня» меню нет");
    eq(m.errors, [], "ошибки у мувера"); await m.close();
    // без «Склада»: панель «Заявки · Номера»
    Object.assign(prof("nikita"), { sklad: false });
    const m2 = await device(s, { login: "nikita", role: "mover", width: 390, touch: true }), z3 = await m2.open("/zakaz/"); await quiet(z3, 300);
    eq(await bar(z3), ["Заявки*", "Номера"], "без «Склада» — две вкладки");
    await m2.close();
    // ремонтник с одними «Номерами»: из учёта и «Заказа» уводит в «Номера», меню нет
    Object.assign(prof("ivan"), { nomera: true, zakaz: false, sklad: false });
    const r = await device(s, { login: "ivan", role: "repair" }), u = await r.open("/uchet/"); await quiet(u, 300);
    assert(u.url().includes("/nomera/"), "из учёта — в «Номера»");
    const z2 = await r.open("/zakaz/"); await quiet(z2, 300);
    assert(z2.url().includes("/nomera/"), "из «Заказа» — в «Номера»");
    eq([await z2.isVisible("#nmCaret"), await z2.isVisible("#crewTabbar")], [false, false], "без «Заказа» — ни меню, ни нижней панели");
    const ins = s.handle({ op: "query", login: "ivan", args: { table: "parts_orders", op: "insert", payload: { items: [] }, filters: [] } });
    eq(!!ins.error, true, "сервер: без «Заказа» заявку не создать");
    eq(r.errors, [], "ошибки у ремонтника"); await r.close();
    // ничего не включено — экран «Доступ не включён»
    Object.assign(prof("ivan"), { nomera: false });
    const r2 = await device(s, { login: "ivan", role: "repair" }), n2 = await r2.open("/nomera/"); await quiet(n2, 300);
    assert(n2.url().includes("/zakaz/"), "из «Номеров» — в «Заказ»");
    eq(await n2.isVisible("#noAccess"), true, "экран «Доступ не включён»");
    eq(s.handle({ op: "query", login: "ivan", args: { table: "plate_jobs", op: "select", filters: [] } }).data, [], "сервер: номера не видны");
    eq(r2.errors, [], "ошибки"); await r2.close();
  },

  async "окно профиля: аккаунт, одна строка обмена, расхождение, копия, история, без автосинхронизации"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 760, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.evaluate(() => localStorage.setItem("sklad2_sync_auto_v1", "0"));
    await p.reload(); await quiet(p, 300);
    eq(await p.evaluate(() => localStorage.getItem("sklad2_sync_auto_v1")), null, "старая отметка «автосинхронизация выключена» стёрта");
    await p.tap("#profileBtn"); await quiet(p, 150);
    eq([await p.textContent("#syncAccountLine"), await p.textContent("#pfRole"), await p.textContent("#pfAva")], ["hleb", "Кладовщик", "H"], "шапка: логин и должность");
    eq(await p.$$eval("#syncAutoToggle", (a) => a.length), 0, "переключателя автосинхронизации нет");
    eq([await p.isVisible("#pfConflict"), await p.isVisible("#pfBackup")], [false, false], "расхождения нет — кнопок «чьи данные» нет, копия свёрнута");
    assert(/^Синхронизировано: \d\d:\d\d$/.test(await p.textContent("#syncStatusLine")), "статус: время ЧЧ:ММ");
    await p.tap("#pfBackupBtn"); await quiet(p, 100);
    eq(await p.isVisible("#backupSaveBtn"), true, "«Резервная копия» раскрывается");
    // расхождение: обмен сообщает, что «1С» здесь и на сервере разные и само не сливается
    await p.evaluate(() => { window.__run = runSync; window.runSync = async () => ({ pushed: [], pulled: [], merged: [], skipped: [], conflicts: ["potreblenie_onec_v1"], raced: false }); });
    await p.tap("#manualSyncBtn"); await quiet(p, 300);
    eq(await p.isVisible("#pfConflict"), true, "расхождение — видны «Взять с сервера / Оставить мои»");
    await p.evaluate(() => { window.runSync = window.__run; });
    await p.tap("#manualPullBtn"); await quiet(p, 300);
    eq(await p.isVisible("#pfConflict"), false, "после выбора — скрыты");
    await p.tap("#pfHistoryBtn"); await quiet(p, 150);
    eq([await p.isVisible("#syncOverlay .modal-box"), await p.isVisible("#syncHistoryOverlay .modal-box")], [false, true], "«История сохранений» открывается");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "аккаунты: бригадиру и начальнику hleb включает разделы; бригадир — как ремонтник"() {
    const s = seededServer(), d = await device(s, { width: 1280, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#profileBtn"); await quiet(p, 100); await p.click("#accountsOpenBtn"); await quiet(p, 200);
    const tg = async (l, k) => { await p.click(`#accList .acc-row[data-login="${l}"] .acc-switch.c-${k}`); await quiet(p, 150); await p.waitForFunction(() => !document.querySelector("#accList .busy"), null, { timeout: 3000 }).catch(() => {}); await p.waitForTimeout(200); };
    await tg("brig", "sklad"); await tg("brig", "zakaz"); await tg("boss", "nomera"); await tg("boss", "zakaz");   // у бригадира, как у ремонтника, «Склад» — только при «Заказе»
    const prof = (l) => s.db.profiles.find((x) => x.login === l);
    eq([prof("brig").zakaz, prof("brig").sklad, prof("boss").nomera, prof("boss").zakaz], [false, false, true, true], "переключатели сохранены");
    s.db.parts_orders.push({ id: "o1", author: "ivan", items: [{ code: "111", name: "Болт М6", qty: 1 }], status: "new", created_at: "2026-01-01T10:00:00Z", sent_at: "2026-01-01T10:01:00Z", accounted_at: null, updated_at: "2026-01-01T10:01:00Z" });
    const tabs = (q) => q.evaluate(() => ["tabOrdersBtn", "tabWarehouseBtn", "modNomeraLink"].map((id) => !document.getElementById(id).hidden));
    const f = await device(s, { login: "brig", role: "foreman", width: 390, touch: true }), u = await f.open("/uchet/"); await quiet(u, 300);
    assert(u.url().includes("/nomera/"), "бригадир без «Заказа» — из учёта в «Номера»");
    eq(s.handle({ op: "query", login: "brig", args: { table: "parts_orders", op: "select", filters: [] } }).data, [], "сервер: чужие заказы бригадиру не видны");
    const z = await f.open("/zakaz/"); await quiet(z, 300);
    assert(z.url().includes("/nomera/"), "«Заказ» выключен — из приложения ремонтника тоже в «Номера»");
    eq(f.errors, [], "ошибки у бригадира"); await f.close();
    const b = await device(s, { login: "boss", role: "boss", width: 390, touch: true }), v = await b.open("/uchet/"); await quiet(v, 300);
    eq(await tabs(v), [true, true, true], "начальник: «Заказы», «Склад», «Номера»");
    eq(s.handle({ op: "query", login: "boss", args: { table: "parts_orders", op: "select", filters: [] } }).data.length, 1, "сервер: заказы начальнику видны");
    const n = await b.open("/nomera/"); await quiet(n, 300);
    assert(n.url().includes("/nomera/"), "начальника пускает в «Номера»");
    eq(await n.isVisible("#nmCaret"), true, "в «Номерах» у начальника — меню разделов");
    eq(b.errors.concat(d.errors), [], "ошибки"); await b.close(); await d.close();
  },

  async "база знаний: ячейки, файлы, просмотр Excel с картинками, роли"() {
    const s = makeServer(), d = await device(s), p = await d.open("/baza/");
    await p.click("#kbNewBtn"); await p.fill("#kbNameInput", "Каталог"); await p.click("#kbNameYes"); await quiet(p, 300);
    await p.setInputFiles("#kbFileInput", [
      { name: "Каталог.xlsx", mimeType: XLSX_MIME, buffer: fs.readFileSync(path.join(__dirname, "fixtures", "pictures.xlsx")) },
      { name: "старый.doc", mimeType: "application/msword", buffer: Buffer.from("x") }]);
    await p.waitForSelector(".kb-row"); 
    eq(await p.$$eval(".kb-row-name", (a) => a.map((x) => x.textContent)), ["Каталог.xlsx"], ".doc отклонён, .xlsx загружен");
    const [v] = await Promise.all([d.ctx.waitForEvent("page"), p.click(".kb-row-name")]);
    await v.waitForSelector(".vw-grid"); await v.waitForTimeout(600);
    eq(await v.$$eval(".vw-sheet-tab", (a) => a.map((t) => t.textContent)), ["Каталог", "Схема"], "листы вкладками");
    eq(await v.$$eval(".vw-floatpic", (a) => a.filter((i) => i.naturalWidth > 0).length), 4, "картинки на листе");
    await v.click('.vw-sheet-tab[data-i="1"]'); await quiet(v, 400);
    eq(await v.$$eval(".vw-floatpic", (a) => a.filter((i) => i.naturalWidth > 0).length), 1, "картинка на втором листе");
    await v.mouse.move(300, 300); await v.keyboard.down("Control"); await v.mouse.wheel(0, -200); await v.keyboard.up("Control"); await quiet(v, 100);
    assert(parseInt(await v.textContent("#vwZoomReset"), 10) > 100, "Ctrl + колесо увеличивает");
    // сменщик на телефоне (приложение на главном экране): только просмотр, файл — в том же окне
    const d2 = await device(s, { login: "sklad", role: "shift", width: 390, touch: true, standalone: true }), q = await d2.open("/baza/");
    eq(await q.isVisible("#kbNewBtn"), false, "сменщик: нет «+»");
    await q.tap(".t-card"); await quiet(q, 200);
    eq(await q.$$eval("[data-fact], .t-menu-btn", (a) => a.length), 0, "сменщик: нет кнопок правки");
    await q.tap(".kb-row"); await q.waitForSelector(".vw-grid");
    await q.tap("#vwBack"); await quiet(q, 400);
    eq(await q.isVisible(".kb-row"), true, "«назад» возвращает в ячейку");
    eq(d.errors.concat(d2.errors), [], "ошибки страницы"); await d.close(); await d2.close();
  },
};
