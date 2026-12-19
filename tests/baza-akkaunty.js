/* Тесты: База знаний и «Аккаунты». Запуск — из tests/run.js. */
const { XLSX_MIME, makeServer, fs, path, device, sync, quiet, assert, eq, seededServer } = require("./helpers");

module.exports = {

  async "аккаунты: hleb создаёт ремонтника, меняет имя и пароль, отключает"() {
    const s = seededServer(), d = await device(s, { width: 390, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.tap("#profileBtn"); await quiet(p, 100);
    await p.tap("#accountsOpenBtn"); await quiet(p, 200);
    const creds = () => p.$$eval("#accList .acc-cred", (a) => a.map((x) => x.textContent));
    eq((await creds()).includes("ivan / ivan123"), true, "логин / пароль в списке");
    eq(await p.isVisible("#accNewForm"), false, "форма нового аккаунта свёрнута");
    await p.tap("#accNewToggle"); await quiet(p, 100);
    await p.fill('#accNewForm [name="login"]', "Lev"); await p.fill('#accNewForm [name="password"]', "Lev123"); await p.fill('#accNewForm [name="name"]', "Лев");
    await p.tap('#accNewTitle [data-model="Электронщик"]');
    await p.tap('#accNewForm [type="submit"]'); await quiet(p, 200);
    eq(s.db.profiles.find((x) => x.login === "lev").title, "Электронщик", "должность при создании");
    await p.selectOption('#accList .acc-row[data-login="lev"] [data-title]', "Мувер"); await quiet(p, 200);
    eq(s.db.profiles.find((x) => x.login === "lev").title, "Мувер", "смена должности");
    eq((await creds()).includes("lev / lev123"), true, "создан, пароль строчными");
    eq(await p.isVisible("#accNewForm"), false, "после создания форма свёрнута");
    p.removeAllListeners("dialog");
    const row = '#accList .acc-row[data-login="lev"]';
    p.once("dialog", (dl) => dl.accept("Лев Толстой")); await p.tap(row + ' [data-act="name"]'); await quiet(p, 200);
    p.once("dialog", (dl) => dl.accept("Новый1")); await p.tap(row + ' [data-act="pass"]'); await quiet(p, 200);
    p.once("dialog", (dl) => dl.accept()); await p.tap(row + ' .acc-switch:has([data-enabled])'); await quiet(p, 200);
    eq([await p.textContent(row + " b"), await p.textContent(row + " .acc-cred"), await p.textContent(row + " .acc-role")], ["Лев Толстой", "lev / новый1", "отключён"], "имя, пароль, отключение");
    eq(await p.$eval("#accList .acc-row:last-child", (r) => r.dataset.login), "lev", "выключенный — внизу списка");
    eq(await p.$$eval('#accList .acc-row[data-login="hleb"] [data-act]', (a) => a.length), 0, "свой и не ремонтников аккаунт не меняется");
    // «Фото»: запрет — у ремонтника пропадает камера
    await p.tap('#accList .acc-row[data-login="ivan"] .acc-switch'); await quiet(p, 200);
    eq(s.db.profiles.find((x) => x.login === "ivan").photos, false, "фото запрещены");
    eq(await p.$eval('#accList .acc-row[data-login="ivan"] [data-photos]', (c) => c.checked), false, "переключатель выключен");
    const rv = await device(s, { login: "ivan", role: "repair" }), z = await rv.open("/zakaz/"); await quiet(z, 300);
    await z.click("#zkNewBtn"); await quiet(z, 300);
    eq(await z.$$eval("#zkCamBtn", (a) => a.length), 0, "у ремонтника нет кнопки фото");
    eq(await z.isVisible("#zkSendBtn"), true, "«отправить» на месте");
    await rv.close();
    eq(await p.evaluate(() => document.documentElement.classList.contains("modal-lock")), true, "фон под окном не прокручивается");
    eq(await p.$$eval("#accLinks .acc-link-u", (a) => a.map((x) => x.textContent.replace(/^https?:\/\/[^/]+/, ""))), ["/zakaz/", "/nomera/", "/"], "ссылки на приложения");
    await p.tap("#accLinks [data-copy]"); await quiet(p, 200);
    eq(await p.textContent("#accLinks [data-copy]"), "✓ Скопировано", "копирование ссылки");
    await p.tap("#accCloseTop"); await quiet(p, 100);
    eq(await p.isVisible("#accountsOverlay .modal-box"), false, "✕ вверху закрывает");
    const b = await device(s, { login: "boss", role: "boss" }), q = await b.open("/uchet/"); await q.click("#profileBtn");
    eq(await q.isVisible("#accountsOpenBtn"), false, "у других нет «Аккаунтов»");
    eq(d.errors.concat(b.errors), [], "ошибки страницы"); await d.close(); await b.close();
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
