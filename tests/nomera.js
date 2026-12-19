/* Тесты: Номера на самокаты (/nomera/). Запуск — из tests/run.js. */
const { path, device, quiet, assert, eq, seededServer, TODAY } = require("./helpers");

module.exports = {
  async "номера: мувер сканирует, второй клеит, статусы, дубль, история"() {
    const s = seededServer();
    s.db.plate_jobs.push({ id: "old1", day: "2026-01-01", code: "HC001A", need: ["front"], done: ["front"], status: "done", author: "ilya", taken_by: "ilya", created_at: "2026-01-01T10:00:00Z", updated_at: "2026-01-01T10:00:00Z" });
    const a = await device(s, { login: "nikita", role: "mover", width: 390, touch: true }), p = await a.open("/nomera/");
    // разбор QR: в нём ссылка с номером
    eq(await p.evaluate(() => [parseCode("https://go.yandex/scooters?number=HC188A"), parseCode("hc188a"), parseCode("https://example.com/")]), ["HC188A", "HC188A", ""], "номер из QR");
    eq(await p.isVisible("#nmCaret"), false, "у мувера нет меню разделов");
    // ручной ввод → выбор номеров: передний и задний
    await p.fill("#nmManualInput", "hc188a"); await p.tap("#nmManualBtn"); await quiet(p, 100);
    eq(await p.textContent("#nmPickCode"), "HC188A", "номер в окне");
    await p.tap("#nmPickYes"); await quiet(p, 100);
    eq(await p.$$eval("#nmList .nm-card", (c) => c.length), 0, "без выбора номеров не отправляется");
    await p.tap('#nmOpts [data-p="front"]'); await p.tap('#nmOpts [data-p="rear"]'); await p.tap("#nmPickYes"); await quiet(p, 200);
    eq(await p.$$eval("#nmList .nm-card .nm-plates .nm-pl.need", (c) => c.map((x) => x.textContent)), ["Передний", "Задний"], "в очереди: только нужные номера, полными словами");
    // второй мувер сидит за столом: видит самокат и берёт его
    const b = await device(s, { login: "ilya", role: "mover" }), q = await b.open("/nomera/");
    eq(await q.$$eval("#nmList .nm-num", (c) => c.map((x) => x.textContent)), ["HC188A"], "второй мувер видит самокат");
    eq(await q.textContent("#nmCntQueue"), "1", "счётчик очереди");
    await q.click('#nmList [data-act="take"]'); await quiet(q, 150);
    eq(await q.$$eval("#nmList .nm-card", (c) => c.length), 0, "взятый уходит из очереди");
    await q.click('#nmFilter [data-f="work"]');
    eq(await q.textContent("#nmList .nm-st"), "В работе", "статус «В работе»");
    eq(s.db.plate_jobs.find((r) => r.code === "HC188A").taken_by, "ilya", "кто делает");
    await q.click('#nmList .nm-pl[data-p="front"]'); await quiet(q, 150);
    eq(await q.$$eval("#nmList .nm-pl.done", (c) => c.length), 1, "передний отмечен");
    await q.click('#nmList [data-act="finish"]'); await quiet(q, 150);
    eq(s.db.plate_jobs.find((r) => r.code === "HC188A").status, "done", "все отмечены — «Готово»");
    // повторный скан: «Уже в очереди», потом «Редактировать»
    await p.evaluate(() => refresh()); await quiet(p, 150);
    await p.fill("#nmManualInput", "HC188A"); await p.tap("#nmManualBtn"); await quiet(p, 100);
    eq(await p.textContent("#nmPickTitle"), "Уже в очереди", "дубль: сообщение");
    assert((await p.textContent("#nmPickExists")).includes("передний, задний"), "дубль: какие номера");
    await p.tap("#nmPickYes"); await quiet(p, 80);
    eq(await p.textContent("#nmPickTitle"), "Изменить номера", "«Редактировать»");
    await p.tap('#nmOpts [data-p="left"]'); await p.tap("#nmPickYes"); await quiet(p, 200);
    const job = s.db.plate_jobs.find((r) => r.code === "HC188A");
    eq([job.need, job.status], [["front", "rear", "left"], "work"], "добавили левый — снова в работе");
    // убрать из очереди может любой мувер
    await q.evaluate(() => refresh()); await quiet(q, 150);
    await q.click('#nmFilter [data-f="all"]');
    eq(await q.isVisible('#nmList [data-act="del"]'), false, "«Убрать» спрятано под ⋯");
    await q.click('#nmList [data-act="more"]'); await q.click('#nmList [data-act="del"]'); await q.click("#nmDelYes"); await quiet(q, 150);
    eq(s.db.plate_jobs.filter((r) => r.day === TODAY()).length, 0, "убрано из очереди");
    // история: прошлый день отдельным списком, только чтение
    await q.click("#nmTabHist"); await quiet(q, 150);
    eq(await q.$$eval("#nmHistList .nm-day", (c) => c.length), 1, "в истории один день");
    await q.click("#nmHistList .nm-day"); await quiet(q, 80);
    eq([await q.textContent("#nmHistList .nm-num"), await q.$$eval("#nmHistList [data-act]", (c) => c.length)], ["HC001A", 0], "день в истории без кнопок");
    eq([a.errors, b.errors], [[], []], "ошибки страницы"); await a.close(); await b.close();
  },

  async "номера: QR со снимка, роли и переходы"() {
    const s = seededServer();
    const a = await device(s, { login: "nikita", role: "mover", width: 390, touch: true }), p = await a.open("/nomera/");
    await p.setInputFiles("#nmShotFile", path.join(__dirname, "fixtures", "qr-label.jpg")); await p.waitForTimeout(800);
    eq(await p.textContent("#nmPickCode"), "HC188A", "номер прочитан со снимка QR");
    await p.tap("#nmPickNo");
    // роли: мувер — только «Номера», ремонтник — только заявки, hleb — меню с «Номера»
    for (const url of ["/uchet/", "/baza/", "/zakaz/"]) { const x = await a.open(url); await quiet(x, 300); assert(x.url().includes("/nomera/"), "мувера из " + url + " уводит в «Номера»"); }
    const r = await device(s, { login: "ivan", role: "repair" }), z = await r.open("/nomera/"); await quiet(z, 300);
    assert(z.url().includes("/zakaz/"), "ремонтника из «Номеров» уводит в заявки");
    const h = await device(s, { login: "hleb", role: "requester" }), u = await h.open("/uchet/");
    eq(await u.isVisible("#modNomeraLink") || await u.evaluate(() => !document.getElementById("modNomeraLink").hidden), true, "у hleb в меню есть «Номера»");
    const n = await h.open("/nomera/"); eq(await n.isVisible("#nmCaret"), true, "у hleb есть меню разделов");
    eq(await n.$$eval("#modMenuPanel .mod-item", (c) => c.filter((x) => getComputedStyle(x).display !== "none").map((x) => x.textContent)), ["Учёт потребления", "База знаний", "Номера"], "пункты меню");
    // сервер не пускает посторонних: ремонтник не добавляет
    eq(s.handle({ op: "query", login: "ivan", args: { table: "plate_jobs", op: "insert", filters: [], payload: { code: "HC1", need: ["front"] } } }).error != null, true, "ремонтник не добавляет");
    eq(a.errors.concat(r.errors, h.errors), [], "ошибки страницы"); await a.close(); await r.close(); await h.close();
  },
  async "номера: камера открывается один раз, фонарик, заметная надпись «Уже в очереди»"() {
    const s = seededServer();
    s.db.plate_jobs.push({ id: "pj1", day: TODAY(), code: "HC188A", need: ["front", "rear"], done: [], status: "new", author: "ilya", taken_by: null, created_at: "2026-01-01T10:00:00Z", updated_at: "2026-01-01T10:00:00Z" });
    const a = await device(s, { login: "nikita", role: "mover", width: 390, touch: true });
    await a.ctx.addInitScript(() => {   // поддельная камера: настоящий MediaStream с «фонариком»
      window.__gum = 0; window.__torch = [];
      const gum = async () => {
        window.__gum++;
        const c = document.createElement("canvas"); c.width = 160; c.height = 120; c.getContext("2d").fillRect(0, 0, 160, 120);
        const st = c.captureStream(5), tr = st.getVideoTracks()[0];
        tr.getCapabilities = () => ({ torch: true });
        tr.applyConstraints = async (o) => { window.__torch.push(o.advanced[0].torch); };
        return st;
      };
      Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: gum }, configurable: true });
    });
    const p = await a.open("/nomera/");
    await p.tap("#nmScanBtn"); await quiet(p, 400);
    eq(await p.isVisible("#nmTorchBtn"), true, "кнопка фонарика есть, если камера умеет");
    await p.tap("#nmTorchBtn"); await quiet(p, 100);
    eq([await p.textContent("#nmTorchBtn"), await p.evaluate(() => window.__torch)], ["Фонарик: вкл", [true]], "фонарик включён");
    await p.tap("#nmTorchBtn"); await quiet(p, 100);
    eq(await p.textContent("#nmTorchBtn"), "Фонарик: выкл", "фонарик выключен");
    await p.tap("#nmTorchBtn"); await p.tap("#nmScanClose"); await quiet(p, 150);
    eq((await p.evaluate(() => window.__torch)).slice(-1), [false], "при закрытии сканера фонарик гасится");
    await p.tap("#nmScanBtn"); await quiet(p, 300); await p.tap("#nmScanClose"); await p.tap("#nmScanBtn"); await quiet(p, 300);
    eq(await p.evaluate(() => window.__gum), 1, "камера запрошена один раз — разрешение не спрашивается заново");
    await p.tap("#nmScanClose");
    // «Уже в очереди» — крупная плашка
    await p.fill("#nmManualInput", "HC188A"); await p.tap("#nmManualBtn"); await quiet(p, 150);
    eq(await p.$eval("#nmPick", (e) => e.classList.contains("nm-dupmode")), true, "режим «Уже в очереди»");
    eq(await p.$eval("#nmPickTitle", (e) => parseFloat(getComputedStyle(e).fontSize) >= 20), true, "заголовок крупный");
    await p.tap("#nmPickYes"); await quiet(p, 80);
    eq(await p.$eval("#nmPick", (e) => e.classList.contains("nm-dupmode")), false, "в режиме правки плашки нет");
    eq(a.errors, [], "ошибки страницы"); await a.close();
  }
};
