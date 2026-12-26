/* Тесты: «Склад», «1С», инвентаризация, импорт и сравнение остатков, фото деталей. Запуск — из tests/run.js. */
const { openTab, ROOT, fs, path, device, sync, quiet, names, assert, eq, STOCK, seededServer, makeXlsx } = require("./helpers");

// Ждём условие опросом (page.waitForFunction не дожидается async-функции). Фото на «Складе» теперь грузятся асинхронно (кэш на устройстве).
async function until(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error("не дождались: " + what); }

module.exports = {

  async "печать этикеток: набор деталей и форматов, листы A4 с QR, на печати — только листы; меню «⋮» — список / окно снизу"() {
    const s = seededServer();
    const wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value;
    wh.parts.forEach((p) => { if (p.code === "333") { p.cat = "scooter"; p.box = 20; } });
    const d = await device(s, { width: 1280, height: 800 }), p = await d.open("/uchet/#warehouse"); await sync(p); await quiet(p, 200);
    eq(await p.$$eval("#wh-body-parts .wh-print", (a) => a.length), 0, "старой «🖨️» у деталей нет");
    // ПК: «⋮» — список с подписями, «В набор на печать»
    await p.click('#wh-body-parts tr[data-key="code::333"] .wh-menu-btn'); await quiet(p, 100);
    eq(await p.$$eval(".wh-menu-panel.open button", (a) => a.map((x) => x.lastChild.textContent.trim())), ["Изменить", "История выдачи", "QR детали", "В набор на печать", "Удалить со склада"], "меню — список с подписями");
    await p.click(".wh-menu-panel.open .wh-to-print"); await quiet(p, 100);
    await p.click("#whPrintBtn"); await quiet(p, 150);
    eq(await p.$$eval("#lblList .lbl-who b", (a) => a.map((x) => x.textContent)), ["Мотор-колесо"], "деталь из меню — в наборе");
    await p.fill("#lblSearch", "болт"); await quiet(p, 100); await p.click("#lblSuggest .lbl-sug"); await quiet(p, 100);
    const inc = (i, f, n) => p.evaluate(([i, f, n]) => { for (let k = 0; k < n; k++) document.querySelector(`#lblList .lbl-row[data-i="${i}"] [data-act="inc"][data-f="${f}"]`).click(); }, [i, f, n]);
    await inc(0, "w120", 9); await inc(0, "w55", 1); await inc(1, "w85", 1);
    eq(await p.textContent("#lblTotal"), "11 этикеток · 3 листа A4 · заполнено 41% (по одному размеру — 5)", "вперемешку: 11 этикеток на 3 листа вместо 5");
    eq(await p.$$eval("#lblPreview .lbl-pv", (a) => a.length), 3, "превью: три листа");
    eq(await p.$$eval("#lblPreview .lbl-pv i", (a) => a.length), 11, "в превью — все 11 этикеток");
    await p.click('#lblMode [data-m="grid"]'); await quiet(p, 100);
    eq((await p.textContent("#lblTotal")).startsWith("11 этикеток · 5 листов A4"), true, "один размер на лист — как раньше, 5 листов");
    eq(await p.$$eval("#lblPreview .lbl-pv", (a) => a.length), 0, "в этом режиме превью нет");
    await p.click('#lblMode [data-m="mixed"]'); await quiet(p, 100);
    await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await p.click("#lblPrint"); await p.waitForTimeout(150);
    const r = await p.evaluate(() => ({ printed: __printed, pages: document.querySelectorAll("#printArea .lbl-page").length, big: document.querySelectorAll("#printArea .lbl-w120").length,
      qr: document.querySelectorAll("#printArea .lbl-w120 .lbl-qrimg svg").length, noqr: document.querySelectorAll("#printArea .lbl.no-qr").length }));
    eq(r, { printed: 1, pages: 3, big: 9, qr: 9, noqr: 1 }, "листы: QR у «Самокатов», у болта (не самокат) — без QR");
    await p.emulateMedia({ media: "print" });
    eq(await p.evaluate(() => ["topbar", "printArea"].map((id) => getComputedStyle(document.getElementById(id)).display)), ["none", "block"], "на печати — только листы");
    await p.emulateMedia({ media: "screen" });
    await p.reload(); await sync(p); await quiet(p, 200);
    eq(await p.evaluate(() => labelList.map((x) => x.name + ":" + x.w120)), ["Мотор-колесо:9", "Болт М6:0"], "набор сохраняется на устройстве");
    eq(d.errors, [], "ошибки страницы"); await d.close();
    // телефон: «⋮» — окно снизу
    const m = await device(s, { width: 390, height: 760, touch: true }), q = await m.open("/uchet/#warehouse"); await sync(q); await quiet(q, 200);
    await q.tap('#wh-body-parts tr[data-key="code::333"] .wh-menu-btn'); await quiet(q, 150);
    eq([await q.isVisible("#whActSheet .modal-box"), await q.textContent("#whActTitle")], [true, "Мотор-колесо"], "телефон: меню — окно снизу");
    await q.tap("#whActSheet .wh-qr-menu"); await quiet(q, 200);
    eq(await q.textContent("#whQrText"), "SK:333", "из окна — QR детали");
    eq(m.errors, [], "ошибки на телефоне"); await m.close();
  },


  async "скан QR на «Складе»: кнопка камеры в строке поиска, деталь находится, в заявку ничего не идёт"() {
    const s = seededServer(), d = await device(s, { width: 390, touch: true });
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts[0].weight = 2.5;   // вес показываем только в окне правки и в карточке скана
    await d.ctx.addInitScript(() => {   // поддельная камера: настоящий MediaStream
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
        const c = document.createElement("canvas"); c.width = 160; c.height = 120; c.getContext("2d").fillRect(0, 0, 160, 120); return c.captureStream(5); } } });
    });
    const p = await d.open("/uchet/#warehouse"); await sync(p); await quiet(p, 200);
    eq(await p.evaluate(() => document.querySelectorAll(".whscan").length), 1, "кнопка камеры одна и только в поиске «Склада»");
    eq(await p.isVisible("#whScanBtn"), true, "кнопка видна");
    const code = await p.evaluate(() => warehouse.parts[0].code);
    // неизвестный QR: камера остаётся включённой, пишет причину
    await p.evaluate(() => { window.jsQR = () => ({ data: "SK:NOPE-0000" }); });
    await p.tap("#whScanBtn");
    await p.waitForFunction(() => /нет на складе/.test(document.getElementById("camScanMsg").textContent), null, { timeout: 5000 });
    eq(await p.$eval("#camScanOverlay", (e) => e.classList.contains("open")), true, "камера открыта и продолжает искать");
    // известный QR: камера закрывается, деталь в поиске, окна количества нет
    await p.evaluate((c) => { window.jsQR = () => ({ data: "SK:" + c }); }, code);
    await p.waitForFunction(() => !document.getElementById("camScanOverlay").classList.contains("open"), null, { timeout: 5000 });
    await quiet(p, 100);
    eq(await p.$eval("#camScanOverlay", (e) => e.classList.contains("open")), false, "камера закрылась");
    eq(await p.evaluate(() => [...document.querySelectorAll(".modal-overlay.open")].map((e) => e.id)), ["whItemCardOverlay"], "открыта только карточка детали (окно количества — только в «Учёте»)");
    eq(await p.textContent("#whCardCode"), code, "в карточке — отсканированная деталь");
    eq(await p.$$eval("#whCardDetails .wh-card-detail", (a) => a.map((x) => x.firstChild.textContent + "=" + x.lastChild.textContent).filter((x) => /^Вес/.test(x))), ["Вес шт=2,5 гр"], "в карточке скана — вес «2,5 гр»");
    eq(await p.evaluate(() => /гр/.test(document.getElementById("wh-body-parts").textContent)), false, "в строке «Склада» веса нет");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "печать этикеток: поле листа «Без полей» / «С полями» — страниц в PDF ровно столько же, сколько листов (iPhone: Letter и A4 с полями; ПК: A4 без полей)"() {
    const s = seededServer(), d = await device(s, { width: 1100, height: 900 }), p = await d.open("/uchet/#warehouse"); await sync(p); await quiet(p, 200);
    eq(await p.evaluate(() => labelPaper), "nomargin", "на ПК по умолчанию — без полей");
    // набор как в «поехавшей» печати: все пять размеров, много этикеток
    await p.evaluate(() => {
      const names = ["Подшипник вилки", "Подшипник колеса перед. 6001 2RS", "Защита кабеля МК", "Защита тормозного троса", "Фиксатор рулевой планки / зажим корпуса переднего фонаря", "Винт стойки крепления вилки", "Гайка M12 (пятиугольная, задняя ось)", "Дисплей / дашборд (Display)", "Передний держатель аккумулятора", "Рычаг тормоза прав."];
      labelList = names.map((n, i) => ({ code: "4" + String(50 + i) + "JY50-01-0", name: n, cat: "scooter", model: i % 2 ? "YGW 5.0" : "YGW 4.0", w55: i < 7 ? 1 : 0, w85: i < 7 ? 1 : 0, w97: i < 4 ? 1 : 0, w120: i < 2 ? 1 : 0, w143: 1 }));
      labelMode = "mixed";
    });
    const sheets = async (paper) => p.evaluate((k) => { labelSetPaper(k); const pg = packLabels(labelItems()); document.getElementById("printArea").innerHTML = buildLabelPages(pg); return pg.length; }, paper);
    const pdfPages = async (css) => {
      await p.emulateMedia({ media: "print" });
      const tag = css ? await p.addStyleTag({ content: css }) : null;
      const buf = await p.pdf({ preferCSSPageSize: true, printBackground: true });
      if (tag) await tag.evaluate((e) => e.remove());
      return (buf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
    };
    const IOS_LETTER = "@page { size: 216mm 279mm; margin: 14mm 15mm 19mm 15mm; }", IOS_A4 = "@page { size: 210mm 297mm; margin: 15mm 16mm 20mm 16mm; }";
    let n = await sheets("margin");
    eq(await pdfPages(IOS_LETTER), n, "iPhone, Letter, «С полями»: страниц = листов (" + n + ")");
    eq(await pdfPages(IOS_A4), n, "iPhone, A4, «С полями»: страниц = листов");
    n = await sheets("nomargin");
    eq(await pdfPages(""), n, "ПК, A4 без полей, «Без полей»: страниц = листов (" + n + ")");
    assert((await pdfPages(IOS_LETTER)) > n, "контроль: «Без полей» на iPhone-геометрии даёт лишние страницы — тест ловит ту самую поломку");
    await p.emulateMedia({ media: "screen" });
    // переключатель в окне: ПК — «Без полей», касание — «С полями»; выбор запоминается; сетка «один размер на лист» считается из поля
    await p.evaluate(() => { document.querySelector('#lblPaper [data-p="margin"]').click(); });
    eq(await p.evaluate(() => [labelPaper, SHEET_W, SHEET_H, localStorage.getItem("sklad2_labels_paper_v1")]), ["margin", 176, 240, "margin"], "«С полями»: поле 176×240, выбор сохранён");
    assert(/176×240/.test(await p.textContent("#lblPaperHint")), "подсказка про поле");
    eq(await p.evaluate(() => LABEL_FORMATS.map((f) => { const g = labelGrid(f); return g.cols + "x" + g.rows; })), ["3x12", "2x7", "1x6", "1x4", "1x3", "1x1"], "сетка «один размер на лист» из поля 176×240 (последний — «Лист A4»: один на лист)");
    await p.evaluate(() => { document.querySelector('#lblPaper [data-p="nomargin"]').click(); });
    eq(await p.evaluate(() => LABEL_FORMATS.map((f) => { const g = labelGrid(f); return g.cols + "x" + g.rows; })), ["3x14", "2x8", "2x7", "1x4", "1x4", "1x1"], "сетка из поля 200×281");
    eq(d.errors, [], "ошибки страницы"); await d.close();
    const t = await device(s, { width: 390, height: 800, touch: true }), q = await t.open("/uchet/#warehouse"); await sync(q);
    eq(await q.evaluate(() => labelPaper), "margin", "на телефоне по умолчанию — с полями");
    await t.close();
  },

  async "автоукладка этикеток: разные размеры на одном листе, в рамках листа, ничего не теряется"() {
    const s = seededServer();
    const d = await device(s), p = await d.open("/uchet/#warehouse"); await sync(p); await quiet(p, 200);
    const r = await p.evaluate(() => {
      const ids = LABEL_FORMATS.map((f) => f.id), cnt = [7, 3, 11, 5, 2];
      labelList = [{ code: "A", name: "Деталь А" }, { code: "B", name: "Деталь Б" }];
      labelList.forEach((x, k) => ids.forEach((id, j) => { x[id] = k ? cnt[j] : 5 - j; }));
      const items = labelItems(), pages = packLabels(items);
      let placed = 0, bad = [];
      pages.forEach((pg, n) => {
        const h = pg.rows.reduce((a, row) => a + row.h, 0);
        if (h > SHEET_H) bad.push("лист " + n + " выше поля: " + h);
        pg.rows.forEach((row) => {
          const w = row.items.reduce((a, it) => a + it.f.w, 0); placed += row.items.length;
          if (w > SHEET_W) bad.push("ряд шире поля: " + w);
          row.items.forEach((it) => { if (it.f.h > row.h) bad.push("этикетка выше ряда"); });
        });
      });
      return { total: items.length, placed, pages: pages.length, bad, fewer: pages.length < labelTotals().gridSheets };
    });
    eq(r.bad, [], "всё в рамках листа");
    eq(r.placed, r.total, "ничего не потеряно и не задвоено: " + r.total);
    eq(r.fewer, true, "вперемешку листов меньше, чем по одному размеру");
    eq(await p.evaluate(() => { labelList = []; return packLabels(labelItems()).length; }), 0, "пустой набор — ни одного листа");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "печать этикеток: в строке набора рядом с названием — версия самоката (4.0 | 5.0 | 9Bot), без неё — ничего"() {
    const s = seededServer(), wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value;
    wh.parts.unshift({ code: "V1", name: "Две версии", cat: "scooter", model: "YGW 4.0", model2: "YGW 5.0" }, { code: "V2", name: "Бот", cat: "scooter", model: "9Bot" }, { code: "V3", name: "Без версии", cat: "other" });
    const d = await device(s, { width: 1100, height: 900 }), p = await d.open("/uchet/"); await sync(p); await quiet(p, 300);
    await p.evaluate(() => { labelList = []; ["V1", "V2", "V3"].forEach((c) => labelAdd(warehouse.parts.find((x) => x.code === c))); saveLabelList(); openLabels(); });
    await quiet(p, 300);
    eq(await p.$$eval("#lblList .lbl-who", (a) => a.map((w) => { const m = w.querySelector(".lbl-mdl"), n = w.querySelector(".lbl-nm b"); return [m ? m.textContent : "", !!m && m.getBoundingClientRect().left >= n.getBoundingClientRect().right]; })), [["4.0 | 5.0", true], ["9Bot", true], ["", false]], "версия стоит сразу справа от названия");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "этикетка «Лист A4»: одна на лист, название сверху по центру (любое влезает), версия под ним, QR 10×10 см по центру ближе к низу"() {
    const s = seededServer(), wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value;
    const parts = [
      { code: "484RX40-01-0", name: "Крышка деки", cat: "scooter", model: "YGW 4.0" },
      { code: "456JY50-01-0", name: "Подшипник рулевой нижний усиленный универсальный для самоката с увеличенным ресурсом", cat: "scooter", model: "YGW 4.0", model2: "YGW 5.0" },
      { code: "999ZZ50-01-0", name: "Электромагнитоотключающийсяпереключательсверхдлинныйслитно Электромагнитоотключающийсяпереключательсверхдлинныйслитно", cat: "scooter", model: "9Bot" }];
    wh.parts.unshift(...parts);
    const d = await device(s, { width: 1100, height: 900 }), p = await d.open("/uchet/"); await sync(p); await quiet(p, 300);
    for (const paper of ["nomargin", "margin"]) {
      await p.emulateMedia({ media: "screen" });   // листы собираются на экране, как при нажатии «Печать»
      const pk = await p.evaluate(({ paper, codes }) => {
        labelSetPaper(paper); labelList = [];
        codes.forEach((c) => { labelAdd(warehouse.parts.find((x) => x.code === c)); labelList[labelList.length - 1].wA4 = 1; });
        labelContext = buildLabelContext(); const pages = packLabels(labelItems());
        document.getElementById("printArea").innerHTML = buildLabelPages(pages);
        return { sheets: pages.length, per: pages.map((pg) => pg.rows.reduce((n, r) => n + r.items.length, 0)), field: [SHEET_W, SHEET_H] };
      }, { paper, codes: parts.map((x) => x.code) });
      await p.emulateMedia({ media: "print" });   // измеряем так, как увидит принтер
      const r = await p.evaluate((pk) => {
        const mm = 96 / 25.4;
        return { ...pk, labels: [...document.querySelectorAll("#printArea .lbl-sheet")].map((l) => {
          const lr = l.getBoundingClientRect(), top = l.querySelector(".lbl-sh-top").getBoundingClientRect(), q = l.querySelector(".lbl-sh-qr").getBoundingClientRect(), n = l.querySelector(".lbl-sh-name");
          return { size: [Math.round(lr.width / mm), Math.round(lr.height / mm)], qr: [Math.round(q.width / mm), Math.round(q.height / mm)], qrCentered: Math.abs((q.left + q.right) / 2 - (lr.left + lr.right) / 2) < 1, qrLow: q.top - lr.top > lr.height / 2,
            fits: top.bottom <= q.top + 1 && n.scrollWidth <= n.clientWidth + 1, titleHigh: top.top - lr.top < 20 * mm, version: l.querySelector(".lbl-sh-model").textContent };
        }) };
      }, pk);
      eq([r.sheets, r.per], [3, [1, 1, 1]], paper + ": одна этикетка — один лист");
      eq(r.labels.map((l) => l.size), [r.field, r.field, r.field], paper + ": этикетка на всё рабочее поле листа");
      eq(r.labels.every((l) => l.qr[0] === 100 && l.qr[1] === 100 && l.qrCentered && l.qrLow), true, paper + ": QR 100×100 мм по центру, в нижней половине");
      eq(r.labels.every((l) => l.fits && l.titleHigh), true, paper + ": название (в том числе очень длинное) не заходит на QR и не вылезает по ширине, оно сверху");
      eq(r.labels.map((l) => l.version), ["4.0", "4.0 | 5.0", "9Bot"], paper + ": версия самоката под названием");
    }
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "QR деталей: у «Самокатов» — постоянный QR, заглушки — без; скан сканером (и в русской раскладке) открывает окно количества"() {
    const s = seededServer();
    const wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value;
    wh.parts.forEach((p) => { if (p.code === "333") p.cat = "scooter"; });
    const d = await device(s, { width: 1280, height: 800 }), p = await d.open("/uchet/#warehouse"); await sync(p); await quiet(p, 200);
    const row = '#wh-body-parts tr[data-key="code::333"]';
    eq(await p.$$eval("#wh-body-parts .wh-qr", (a) => a.length), 1, "значок QR — только у детали «Самокатов»");
    await p.click(row + " .wh-qr"); await quiet(p, 200);
    eq(await p.textContent("#whQrText"), "SK:333", "в QR — только код детали");
    // QR читается тем же jsQR, что и камера
    const read = await p.evaluate(() => new Promise((res) => {
      const svg = document.querySelector("#whQrImg svg").outerHTML, img = new Image();
      img.onload = () => { const c = document.createElement("canvas"); c.width = c.height = 300; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 300, 300); x.drawImage(img, 0, 0, 300, 300);
        const r = jsQR(x.getImageData(0, 0, 300, 300).data, 300, 300); res(r && r.data); };
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    }));
    eq(read, "SK:333", "QR читается");
    const first = await p.innerHTML("#whQrImg");
    await p.evaluate(() => closeModal("whQrOverlay")); await p.reload(); await sync(p); await quiet(p, 200);
    await p.click(row + " .wh-qr"); await quiet(p, 200);
    const again = (await p.innerHTML("#whQrImg")) === first;
    eq(again, true, "QR тот же и после перезагрузки");
    eq(await p.evaluate(() => { const w = { code: "Б210426", name: "x", cat: "scooter" }; return qrEligibility(w).ok; }), false, "русские буквы / заглушки — без QR");
    await p.evaluate(() => closeModal("whQrOverlay"));
    // заявка: сканер «печатает» быстро и жмёт Enter
    await p.evaluate(() => switchTab("consumption")); await quiet(p, 150);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await quiet(p, 200);
    await p.keyboard.type("SK:333", { delay: 5 }); await p.keyboard.press("Enter"); await quiet(p, 300);
    eq([await p.isVisible("#caQtySheet .modal-box"), await p.inputValue("#caqVal")], [true, "1"], "скан — окно количества новой детали");
    eq([await p.isVisible("#caqChipsSet"), await p.isVisible("#caqChipsAdd")], [true, false], "в скане кнопки 5/10/15/20/25 задают число, а не прибавляют");
    eq(await p.$$eval("#caqChipsSet button", (a) => a.map((b) => b.textContent)), ["5", "10", "15", "20", "25"], "пять вариантов");
    await p.click('#caqChipsSet [data-v="15"]'); eq(await p.inputValue("#caqVal"), "15", "кнопка 15 — именно 15, а не 1 + 15");
    await p.click('#caqChipsSet [data-v="5"]'); eq(await p.inputValue("#caqVal"), "5", "кнопка 5 — именно 5");
    await p.fill("#caqVal", "4"); await p.click("#caqDone"); await quiet(p, 200);
    eq(await p.evaluate(() => sections.parts.map((x) => x.code + ":" + counts[countKey("parts", x)])), ["333:4"], "деталь добавлена с количеством");
    // русская раскладка: те же клавиши дают кириллицу, читаем физические клавиши
    await p.evaluate(() => { const keys = [["KeyS", "Ы", true], ["KeyK", "Л", true], ["Semicolon", "Ж", true], ["Digit3", "3"], ["Digit3", "3"], ["Digit3", "3"]];
      keys.forEach(([code, key, shiftKey]) => document.dispatchEvent(new KeyboardEvent("keydown", { code, key, shiftKey: !!shiftKey, bubbles: true })));
      document.dispatchEvent(new KeyboardEvent("keydown", { code: "Enter", key: "Enter", bubbles: true })); });
    await quiet(p, 300);
    eq(await p.inputValue("#caqVal"), "1", "русская раскладка: та же деталь — окно «сколько берём сейчас»");
    assert(/в заявке уже 4/.test(await p.textContent("#caqSub")), "подпись: " + await p.textContent("#caqSub"));
    eq(await p.isVisible("#caqDel"), false, "из скан-окна позицию не убираем");
    await p.click('#caqChipsSet [data-v="10"]'); await p.click("#caqDone"); await quiet(p, 200);
    eq(await p.evaluate(() => sections.parts.map((x) => x.code + ":" + counts[countKey("parts", x)])), ["333:14"], "10 прибавилось к 4 в заявке");
    // человек печатает медленно — это не скан
    await p.click("#newItemName"); await p.keyboard.type("333", { delay: 140 }); await p.keyboard.press("Enter"); await quiet(p, 200);
    eq(await p.isVisible("#caQtySheet .modal-box"), false, "обычный ввод не считается сканом");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },


  async "инвентаризация: создание, факт, сортировка, заявка на списание"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await openTab(p, "#tabInvBtn"); await quiet(p, 150);
    await p.click("#invNewBtn"); await p.click("#invNewYes"); await quiet(p, 200);
    const shown = () => p.$$eval("#inv-body-parts tr .main-name", (a) => a.map((x) => x.textContent));
    eq((await shown()).length, 4, "снимок 1С");
    const fact = async (i, v) => { const el = await p.$(`#inv-body-parts tr[data-index="${i}"] .inv-input`); await el.fill(String(v)); await el.press("Tab"); };
    await fact(0, 2); await fact(1, 40);   // болтов меньше, курток больше
    await p.click('th.inv-sort[data-col="fact"]'); await quiet(p, 100);
    eq((await shown())[0], "Куртка рабочая", "сортировка по «Склад» по убыванию");
    await fact(2, 12);
    eq(await p.evaluate(() => invSelected().fact), { 0: 2, 1: 40, 2: 12 }, "ввод при сортировке попал в свою позицию");
    await p.fill("#invAddName", "Болт М6"); await quiet(p, 100);
    eq(await p.$eval("#invAddSuggestBox .suggest-oc-qty", (e) => e.textContent), "5", "в подсказке — остаток 1С");
    await p.fill("#invAddQty", "1"); await p.click("#invAddBtn"); await quiet(p, 150);
    eq(await p.evaluate(() => invSelected().fact[0]), 3, "найденное прибавляется");
    await p.click("#invTotalBtn"); await p.click("#invToTicketBtn"); await quiet(p, 200);
    const t = await p.evaluate(() => { const k = ticketKeys().pop(), e = dataByDate[k]; return { note: e.note, counts: e.counts }; });
    eq(t, { note: "Списание инвента", counts: { "code::111": 2 } }, "заявка на списание");
    await sync(p);
    eq(Object.keys(s.kv("potreblenie_inventory_v1")).length, 1, "инвентаризация на сервере");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад (вариант Б): узлы у моделей, у позиции — свой узел в каждой модели"() {
    const s = seededServer();
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.push(
      { code: "804YX04-06-0", name: "Винт M4x11", model: "YGW 5.0", qty: 0, cat: "scooter", kind: "cons" },
      { code: "164ZD50-01-0", name: "Внешняя водонепроницаемая станция", model: "YGW 5.0", qty: 0, cat: "scooter", groups: { "YGW 5.0": "Контроллер" } },
      { code: "817YX12-01-0", name: "Гайка M12", model: "YGW 5.0", model2: "YGW 4.0", qty: 0, cat: "scooter", groups: { "YGW 5.0": "Ступица", "YGW 4.0": "Мотор" } });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.click("#whTitle"); await p.click('#whFilterPanel [data-cat="scooter"][data-model="YGW 5.0"]'); await quiet(p, 150);
    eq(await p.isVisible("#whGroupBtn"), true, "у 5.0 — кнопка узлов");
    const names = () => p.$$eval("#wh-body-parts tr[data-index] .main-name", (a) => a.map((x) => x.textContent));
    await p.click("#whGroupBtn"); await p.click('#whGroupPanel [data-group="Контроллер"]'); await quiet(p, 100);
    eq(await names(), ["Внешняя водонепроницаемая станция"], "узел «Контроллер»");
    eq(await p.textContent("#whGroupBtn"), "Контроллер", "название узла на кнопке");
    eq(await p.$$eval("#whKindSwitch", (a) => a.length), 0, "«Детали | Расходники» в варианте Б нет");
    await p.click("#whGroupBtn"); await quiet(p, 100);
    eq(await p.$$eval('#whGroupPanel [data-group="Прочее"]', (a) => a.length), 1, "есть узел «Прочее»");
    await p.click('#whGroupPanel [data-group="none"]'); await quiet(p, 100);
    eq(await names(), ["Мотор-колесо", "Винт M4x11"], "без узла (пока такие есть)");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333")));
    eq(await p.$$eval("#whEditGroups select", (a) => a.length), 1, "у позиции одной модели — один выбор узла");
    await p.selectOption('#whEditGroups select[data-model="YGW 5.0"]', "Мотор"); await p.click("#whEditSave"); await quiet(p, 150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").groups), { "YGW 5.0": "Мотор" }, "узел в окне правки");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "817YX12-01-0")));
    eq(await p.$$eval("#whEditGroups select", (a) => a.map((x) => x.dataset.model + ":" + x.value)), ["YGW 4.0:Мотор", "YGW 5.0:Ступица"], "у общей позиции — узел для каждой модели");
    await p.selectOption('#whEditGroups select[data-model="YGW 4.0"]', "Метизы"); await p.click("#whEditSave"); await quiet(p, 150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "817YX12-01-0").groups), { "YGW 5.0": "Ступица", "YGW 4.0": "Метизы" }, "узлы двух моделей сохранены");
    await p.click("#whTitle"); await p.click('#whFilterPanel [data-cat="scooter"][data-model="YGW 4.0"]'); await quiet(p, 100);
    eq(await p.isVisible("#whGroupBtn"), true, "у 4.0 — свои узлы");
    await p.click("#whGroupBtn"); await p.click('#whGroupPanel [data-group="Метизы"]'); await quiet(p, 100);
    eq(await names(), ["Гайка M12"], "в 4.0 позиция — в своём узле");
    // правка списка узлов (hleb): переименовать, порядок, добавить, удалить пустой
    await p.click("#whGroupEditBtn"); await quiet(p, 100);
    const ge = () => p.$$eval("#whGroupEditPanel .wge-row[data-i] .wge-name", (a) => a.map((x) => x.value));
    eq((await ge()).slice(0, 3), ["АКБ", "Биты", "Задняя вилка"], "список узлов 4.0 в окне правки");
    eq(await p.$eval('#whGroupEditPanel .wge-row[data-i="3"] .wge-del', (b) => b.disabled), true, "узел с позициями удалить нельзя");
    await p.fill('#whGroupEditPanel .wge-row[data-i="3"] .wge-name', "Крепёж"); await p.press('#whGroupEditPanel .wge-row[data-i="3"] .wge-name', "Enter"); await quiet(p, 150);
    eq(await p.evaluate(() => [warehouse.parts.find((x) => x.code === "817YX12-01-0").groups["YGW 4.0"], whFilter.group, warehouse.groupLists["YGW 4.0"][3]]), ["Крепёж", "Крепёж", "Крепёж"], "переименование — у позиций и в фильтре");
    eq(await p.textContent("#whGroupBtn"), "Крепёж", "на кнопке — новое название");
    await p.click('#whGroupEditPanel .wge-move[data-i="3"][data-d="-1"]'); await quiet(p, 100);
    eq((await ge()).slice(2, 4), ["Крепёж", "Задняя вилка"], "узел поднят выше");
    await p.fill("#wgeNew", "Колёса"); await p.click("#wgeAdd"); await quiet(p, 100);
    eq((await ge()).slice(-2), ["Колёса", "Прочее"], "новый узел — перед «Прочее»");
    await p.fill("#wgeNew", "колёса"); await p.click("#wgeAdd"); await quiet(p, 100);
    eq((await ge()).filter((x) => x === "Колёса").length, 1, "повтор не добавляется");
    const last = (await ge()).length - 2;
    eq(await p.$eval(`#whGroupEditPanel .wge-row[data-i="${last}"] .wge-del`, (b) => b.disabled), false, "пустой узел можно удалить");
    await p.click(`#whGroupEditPanel .wge-row[data-i="${last}"] .wge-del`); await quiet(p, 100);
    eq((await ge()).includes("Колёса"), false, "узел удалён");
    await p.click("#whUndoBtn"); await quiet(p, 150);
    eq(await p.evaluate(() => warehouse.groupLists["YGW 4.0"].includes("Колёса")), true, "удаление узла отменяется");
    await p.click("#whGroupBtn"); await p.click("#whTitle"); await quiet(p, 100);
    eq([await p.isVisible("#whGroupPanel"), await p.isVisible("#whFilterPanel")], [false, true], "открыли категории — список узлов закрылся");
    await p.click("#whGroupBtn"); await quiet(p, 100);
    eq([await p.isVisible("#whGroupPanel"), await p.isVisible("#whFilterPanel")], [true, false], "открыли узлы — список категорий закрылся");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "импорт остатков: три склада, любой — отдельно, сохраняются только по «Импортировать»"() {
    const s = seededServer();
    const d = await device(s), p = await d.open("/uchet/#onec"); await sync(p);
    const file = (rows) => ({ name: "ост.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: makeXlsx([["Артикул", "Номенклатура", "В наличии"]].concat(rows)) });
    const kv = (k) => (s.db.sklad_kv.find((r) => r.key === k) || {}).value;
    const onec0 = JSON.stringify(kv("potreblenie_onec_v1"));
    await p.click("#ocImportBtn");
    eq(await p.$$eval("#ocImportOverlay .oi-card b", (a) => a.map((e) => e.textContent)), ["Ферма", "Бестужевская", "ЦС — Центральный"], "три склада карточками");
    eq(await p.textContent("#ocImportFileBestInfo"), "ещё не загружен", "Бестужевская ещё не загружена");
    eq(await p.isDisabled("#ocImportRun"), true, "без файла «Загрузить» неактивна");
    // только Бестужевская — без «Фермы»
    await p.setInputFiles("#ocImportFileBest", file([["B1", "Болт", 5], ["B2", "Гайка", 0]]));
    await p.waitForFunction(() => /Файл прочитан/.test(document.getElementById("ocImportFileBestInfo").textContent));
    eq(await p.evaluate(() => bestStock), null, "при выборе файла ещё не сохранено");
    await p.click("#ocImportRun"); await quiet(p, 150);
    eq(await p.evaluate(() => bestStock.rows.map((r) => r.code + ":" + r.qty)), ["B1:5", "B2:0"], "Бестужевская сохранена отдельно");
    // только ЦС
    await p.click("#ocImportBtn");
    assert(/^2 поз\. · \d\d\.\d\d \d\d:\d\d$/.test(await p.textContent("#ocImportFileBestInfo")), "видно, что Бестужевская загружена и когда");
    await p.setInputFiles("#ocImportFileCs", file([["C1", "Шайба", 7]]));
    await p.waitForFunction(() => /Файл прочитан/.test(document.getElementById("ocImportFileCsInfo").textContent));
    await p.click("#ocImportRun"); await quiet(p, 150);
    eq(await p.evaluate(() => csStock.rows.map((r) => r.code + ":" + r.qty)), ["C1:7"], "ЦС сохранён");
    await sync(p);
    eq(kv("potreblenie_best_stock_v1").rows.length, 2, "Бестужевская на сервере");
    eq(kv("potreblenie_cs_stock_v1").rows.map((r) => r.code), ["C1"], "ЦС на сервере");
    eq(JSON.stringify(kv("potreblenie_onec_v1")), onec0, "1С («Ферма») не тронута");
    // «Ферма»: после загрузки видно, когда; время уходит на сервер вместе с 1С
    await p.click("#ocImportBtn");
    eq(await p.textContent("#ocImportFileInfo"), "мой склад · в 1С " + await p.evaluate(() => onec.parts.length) + " поз.", "до импорта — без времени");
    await p.setInputFiles("#ocImportFile", file([["111", "Болт М6", 9]]));
    await p.waitForFunction(() => /Файл прочитан/.test(document.getElementById("ocImportFileInfo").textContent));
    await p.click("#ocImportRun"); await quiet(p, 150);
    await p.click("#ocImportBtn");
    assert(/^мой склад · \d+ поз\. · \d\d\.\d\d \d\d:\d\d$/.test(await p.textContent("#ocImportFileInfo")), "время загрузки «Фермы»: " + await p.textContent("#ocImportFileInfo"));
    await sync(p); assert(kv("potreblenie_onec_v1").importedAt > 0, "время — на сервере");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "сравнение остатков: таблица Ферма / Бестуж / ЦС, категория, «Остаток <», поиск, «+»"() {
    const s = seededServer();
    const oc = s.db.sklad_kv.find((r) => r.key === "potreblenie_onec_v1").value.parts;
    oc.push({ code: "763KG50-01-0", name: "Боковой светоотр. (оранжевый)", model: "YGW 5.0", qty: 907 },
      { code: "T1", name: "Отвертка крестовая", qty: 3 }, { code: "S9", name: "Ролик 9", model: "9Bot", qty: 5 });
    s.seed("potreblenie_best_stock_v1", { savedAt: Date.now(), rows: [{ code: "763KG50-01-0", name: "x", qty: 50 }, { code: "S9", name: "Ролик 9", qty: 12 }] });
    s.seed("potreblenie_cs_stock_v1", { savedAt: Date.now(), rows: [{ code: "763KG50-01-0", name: "x", qty: 5000 }] });
    const d = await device(s), p = await d.open("/uchet/#onec"); await sync(p);
    await p.click("#ocMoreBtn"); await p.click("#ocCompareBtn"); await quiet(p, 150);
    eq(await p.$$eval("#ocCompareOverlay .cmp-table th", (a) => a.map((e) => e.textContent)), ["Код", "Наименование", "Ферма ↑", "Бестуж", "ЦС", ""], "столбцы как в наброске");
    const row = (code) => p.$$eval("#ocCompareList tr", (a, c) => { const tr = a.find((t) => t.cells[0].textContent === c); return tr ? Array.from(tr.cells).slice(0, 5).map((td) => (td.firstChild ? td.firstChild.textContent : "").trim()) : null; }, code);
    eq(await row("763KG50-01-0"), ["763KG50-01-0", "Боковой светоотр. (оранжевый)", "907", "50", "5000"], "три склада в строке");
    eq(await row("T1"), ["T1", "Отвертка крестовая", "3", "—", "—"], "нет на других складах — прочерк");
    const firstCodes = () => p.$$eval("#ocCompareList tr", (a) => a.map((t) => t.cells[0].textContent));
    const asc = await firstCodes();
    eq(asc[asc.length - 1], "763KG50-01-0", "по умолчанию — от меньшего к большему, 907 внизу");
    await p.click("#ocCompareSortMine"); await quiet(p, 100);
    eq((await firstCodes())[0], "763KG50-01-0", "нажатие на «Ферма» — от большего к меньшему");
    eq(await p.textContent("#ocCompareSortArrow"), "↓", "стрелка");
    await p.click("#ocCompareSortMine"); await quiet(p, 100);
    eq(await firstCodes(), asc, "ещё раз — снова от меньшего");
    await p.fill("#ocCompareLimit", "10"); await quiet(p, 100);
    eq(await row("763KG50-01-0"), null, "Остаток < 10 — 907 скрыта");
    eq(await row("S9") !== null && await row("T1") !== null, true, "3 и 5 — видны");
    await p.click("#ocCompareCatBtn"); await p.click('#ocCompareCatPanel [data-cat="scooter"][data-model=""]'); await p.click('#ocCompareCatPanel [data-cat="scooter"][data-model="9Bot"]'); await quiet(p, 100);
    eq(await p.textContent("#ocCompareCatTitle"), "Самокаты · 9Bot", "кнопка показывает категорию");
    eq(await p.$$eval("#ocCompareList tr", (a) => a.map((t) => t.cells[0].textContent)), ["S9"], "только 9Bot с остатком < 10");
    eq(await p.$$eval("#ocCompareClose, #ocCompareCopy, #ocComparePrint", (a) => a.length), 0, "нет кнопок Закрыть/Копировать/Печать");
    p.removeAllListeners("dialog"); p.once("dialog", (dl) => dl.dismiss()); await p.mouse.click(3, 3); await quiet(p, 100);
    eq(await p.isVisible("#ocCompareList"), true, "мимо окна + «Отмена» — окно остаётся");
    await p.click("#ocCompareList .cmp-add"); await quiet(p, 100);
    eq(await p.evaluate(() => transferList.map((t) => t.code + ":" + t.other)), ["S9:12"], "«+» — в перемещение с остатком Бестужевской");
    eq(await p.evaluate(() => { renderTransferList(); return Array.from(document.querySelectorAll("#ocTransferList .cmp-cell")).map((c) => c.textContent.replace(/\s+/g, " ").trim()); }),
      await p.evaluate(() => ["Ферма " + transferList[0].mine, "Бестуж. 12", "ЦС —"]), "в перемещении — Ферма / Бестуж / ЦС (на ЦС нет — «—»)");
    eq(await p.evaluate(() => { transferList.push({ code: "763KG50-01-0", name: "x", model: "", mine: 0, other: 0 }); renderTransferList(); const t = transferList.pop(); renderTransferList(); return [t.other, t.cs]; }), [50, 5000], "остаток ЦС подставляется");
    await p.click("#ocCompareCatBtn"); await p.click('#ocCompareCatPanel [data-cat="all"]'); await p.fill("#ocCompareLimit", ""); await p.fill("#ocCompareSearch", "светоотр"); await quiet(p, 100);
    eq(await p.$$eval("#ocCompareList tr", (a) => a.map((t) => t.cells[0].textContent)), ["763KG50-01-0"], "поиск");
    p.on("dialog", (dl) => dl.accept()); await p.mouse.click(3, 3); await quiet(p, 100);
    eq(await p.isVisible("#ocCompareList"), false, "мимо окна + «ОК» — окно закрыто");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "фото деталей: строка в две строки у hleb и ремонтника, загрузка в окне правки"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    s.db.files["cat5/333.jpg"] = png; s.db.files["cat5/333b.jpg"] = png;
    Object.assign(s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.find((x) => x.code === "333"), { photo: "cat5/333.jpg", photo2: "cat5/333b.jpg" });
    const d = await device(s, { width: 390, height: 760, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.tap("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(p, 300);
    eq(await p.$$eval("#viewWarehouse thead th", (a) => a.map((x) => x.textContent.trim())), ["", "1С ↕"], "шапка — только «1С»");
    eq(await p.$$eval("#wh-body-parts tr.has-photo", (a) => a.length), 1, "строка с фото одна");
    eq(await p.$$eval("#wh-body-parts tr:not(.wh-ph-row)", (a) => a.length), 0, "без фото — тоже карточки");
    eq(await p.$eval("tr.has-photo .wh-ph-code", (e) => e.textContent), "333", "код сверху");
    eq(await p.$eval("tr.has-photo .wh-ph-qty", (e) => e.textContent), "12", "остаток 1С сверху");
    await until(() => p.$$eval("tr.has-photo .wh-ph-img img", (a) => a.length === 2 && a.every((i) => /^blob:/.test(i.src))), 6000, "обе картинки на экране");
    eq(await p.$$eval("tr.has-photo .wh-ph-img img", (a) => a.map((i) => /^blob:/.test(i.src))), [true, true], "обе картинки загрузились");
    const h = await p.$eval("tr.has-photo", (e) => e.getBoundingClientRect().height), h0 = await p.$eval("#wh-body-parts tr:not(.has-photo)", (e) => e.getBoundingClientRect().height);
    assert(h > h0 * 1.3, `карточка с фото выше карточки без фото (${h} / ${h0})`);
    await p.tap("tr.has-photo .wh-ph-img"); await quiet(p, 300);
    eq(await p.isVisible("#photoView img"), true, "фото на весь экран"); await p.tap("#photoView");
    eq(await p.evaluate(() => selectedWH.parts.size), 0, "нажатие на фото строку не отмечает");
    // окно правки: убрать фото, загрузить своё
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await quiet(p, 200);
    eq(await p.isVisible('.wh-edit-photo[data-slot="0"] .wh-edit-photo-prev'), true, "в окне правки — фото 1");
    eq(await p.isVisible('.wh-edit-photo[data-slot="1"] .wh-edit-photo-prev'), true, "и фото 2");
    await p.tap('.wh-edit-photo[data-slot="0"] .wep-del'); await p.tap("#whEditSave"); await quiet(p, 150);
    eq(await p.evaluate(() => { const it = warehouse.parts.find((x) => x.code === "333"); return [it.photo, it.photo2]; }), ["cat5/333b.jpg", undefined], "убрали первое — второе стало первым");
    eq(await p.$$eval("tr.has-photo .wh-ph-img", (a) => a.length), 1, "в строке одно фото");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await quiet(p, 150);
    await p.tap('.wh-edit-photo[data-slot="0"] .wep-del'); await p.tap("#whEditSave"); await quiet(p, 150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").photo), undefined, "фото убрано");
    eq(await p.$$eval("#wh-body-parts tr.has-photo", (a) => a.length), 0, "фото в карточке больше нет");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "111"))); await quiet(p, 150);
    await p.setInputFiles('.wh-edit-photo[data-slot="1"] input[type=file]', { name: "болт.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(ROOT, "icon-192.png")) });
    await p.waitForTimeout(600);
    eq(await p.textContent('.wh-edit-photo[data-slot="1"] .wep-add'), "Заменить", "загружено — «Заменить»");
    await p.tap("#whEditSave"); await quiet(p, 150);
    const ph = await p.evaluate(() => warehouse.parts.find((x) => x.code === "111").photo);
    assert(/^wh\/.+\.jpg$/.test(ph || ""), "путь своего фото: " + ph);
    assert(/^data:image\/jpeg/.test(s.db.files[ph] || ""), "своё фото — JPEG в хранилище");
    // ремонтник: фото из каталога
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty, wh: true, ...(x.code === "333" ? { photo: "cat5/333.jpg", photo2: "cat5/333b.jpg" } : {}) })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true }), z = await r.open("/zakaz/");
    await quiet(z, 300); await z.tap("#zkTabStock"); await quiet(z, 400);
    eq(await z.$$eval("#zkStockBody tr.has-photo", (a) => a.length), 1, "у ремонтника строка с фото");
    eq(await z.$$eval("#zkStockBody tr:not(.zk-ph-row)", (a) => a.length), 0, "у ремонтника без фото — тоже карточки");
    await until(() => z.$$eval("tr.has-photo .zk-ph-img img", (a) => a.length === 2 && a.every((i) => /^blob:/.test(i.src))), 6000, "у ремонтника обе картинки на экране");
    eq(await z.$$eval("tr.has-photo .zk-ph-img img", (a) => a.map((i) => /^blob:/.test(i.src))), [true, true], "у ремонтника обе картинки загрузились");
    await z.tap("tr.has-photo .zk-ph-img"); await quiet(z, 300);
    eq(await z.isVisible("#photoView img"), true, "у ремонтника фото на весь экран");
    eq(d.errors.concat(r.errors), [], "ошибки страницы"); await d.close(); await r.close();
  },

  async "1С: «+ Позиция» — новая позиция вручную"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabOneCBtn"); await quiet(p, 150);
    const n0 = await p.evaluate(() => onec.parts.length);
    await p.click("#ocAddBtn"); await quiet(p, 100);
    eq(await p.textContent("#ocEditTitle"), "Новая позиция 1С", "окно новой позиции");
    eq(await p.isVisible("#ocEditQty"), true, "поле остатка");
    await p.fill("#ocEditCode", "111"); await p.fill("#ocEditName", "Дубль");
    await p.click("#ocEditSave"); await quiet(p, 100);   // alert «код уже есть» принимается сам
    eq(await p.evaluate(() => onec.parts.length), n0, "дубль кода не добавлен");
    await p.fill("#ocEditCode", "555"); await p.fill("#ocEditName", "Гайка М8"); await p.fill("#ocEditQty", "40");
    await p.click('#ocEditModel [data-model="YGW 5.0"]'); await p.click('#ocEditCat [data-model="scooter"]');
    await p.click("#ocEditSave"); await quiet(p, 300);
    eq(await p.evaluate(() => onec.parts[onec.parts.length - 1]), { code: "555", name: "Гайка М8", qty: 40, model: "YGW 5.0", cat: "scooter" }, "позиция добавлена");
    eq(await p.isVisible("#ocEditOverlay"), false, "окно закрыто");
    eq(await p.$$eval("#oc-body-parts tr.row-flash", (a) => a.length), 1, "новая строка подсвечена");
    await sync(p);
    assert(s.kv("potreblenie_onec_v1").parts.some((x) => x.code === "555"), "сохранено на сервере");
    await p.click("#ocUndoBtn"); await quiet(p, 150);
    eq(await p.evaluate(() => onec.parts.length), n0, "↶ убирает добавленную");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: окно правки — компактно, мимо не закрывается, фон стоит"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 500, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await quiet(p, 150);
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); document.body.style.minHeight = "3000px"; scrollTo(0, 400); });
    await quiet(p, 100);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await quiet(p, 200);
    eq(await p.$$eval("#whEditOverlay .wh-edit-row > .field-label", (a) => a.map((x) => x.textContent)), ["Код", "Название", "Категория", "Модель", "Узел 5.0", "Слова поиска", "В коробке", "Размер, мм", "Вес шт", "Целевое значение"], "группы: подпись слева");
    const [lab, sel] = await p.$$eval("#whEditGroups .wh-edit-row > *", (a) => a.map((x) => x.getBoundingClientRect()));
    assert(Math.abs(lab.top + lab.height / 2 - (sel.top + sel.height / 2)) < 4 && sel.left > lab.right, "поле узла — справа от подписи");
    await p.mouse.move(195, 250); await p.mouse.wheel(0, 500); await quiet(p, 200);
    await p.mouse.click(5, 5); await quiet(p, 100);
    eq(await p.isVisible("#whEditOverlay .modal-box"), true, "нажатие мимо окна его не закрывает");
    await p.click("#whEditCancel"); await quiet(p, 150);
    eq(await p.isVisible("#whEditOverlay .modal-box"), false, "✕ закрывает");
    const y = await p.evaluate(() => Math.round(pageYOffset));   // ±3 px: строки вне экрана (content-visibility) получают настоящую высоту — страница может «осесть» на пару пикселей
    assert(Math.abs(y - 400) <= 3, "страница под окном не прокрутилась: " + y + " (ожидалось ~400)");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: два кода в карточке — в строку через «/», копируются по отдельности"() {
    const s = seededServer();
    s.seed("potreblenie_warehouse_v1", { parts: [{ code: "531XX40-01-0 / 531SQ40-01-0", name: "Левый защитный кожух тормоза", model: "YGW 5.0", cat: "scooter", qty: 0 }], consumables: [] });
    s.seed("potreblenie_onec_v1", { parts: [{ code: "531XX40-01-0", name: "Левый защитный кожух тормоза", qty: 7 }], consumables: [] });
    const d = await device(s, { width: 390, height: 700, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await quiet(p, 150);
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(p, 150);
    eq(await p.textContent("#wh-body-parts .wh-ph-code"), "531XX40-01-0/531SQ40-01-0", "оба кода через «/»");
    const r = await p.$$eval("#wh-body-parts .wh-ph-code .code-text", (a) => a.map((e) => e.getBoundingClientRect()));
    const box = await p.$eval("#wh-body-parts .wh-ph-code", (e) => e.getBoundingClientRect());
    assert(Math.abs(r[0].top - r[1].top) < 2, "в одну строку");
    assert(r[1].right <= box.right, "влезают в ячейку");
    await p.tap('#wh-body-parts .code-text[data-code="531SQ40-01-0"]'); await quiet(p, 100);
    eq(await p.$$eval("#wh-body-parts .code-copied", (a) => a.map((x) => x.dataset.code)), ["531SQ40-01-0"], "скопирован второй код");
    await p.tap('#wh-body-parts .code-text[data-code="531XX40-01-0"]'); await quiet(p, 100);
    eq(await p.$$eval("#wh-body-parts .code-copied", (a) => a.map((x) => x.dataset.code)), ["531XX40-01-0"], "скопирован первый код");
    eq(await p.evaluate(() => selectedWH.parts.size), 0, "нажатие на код карточку не отмечает");
    eq(await p.$$eval("#wh-body-parts .alt-code", (a) => a.length), 0, "код 1С (один из двух) повторно не пишется");
    eq(await p.$eval("#wh-body-parts .wh-ph-qty", (e) => e.textContent), "7", "остаток 1С по одному из кодов");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: модель — раскрывающимся списком, можно все три"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 700, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await quiet(p, 150);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await quiet(p, 150);
    eq(await p.textContent("#whEditModelLabel"), "5.0", "на кнопке — модель позиции");
    eq(await p.isVisible("#whEditModel"), false, "список закрыт");
    await p.tap("#whEditModelBtn"); await quiet(p, 100);
    await p.tap('#whEditModel [data-model="YGW 4.0"]'); await p.tap('#whEditModel [data-model="9Bot"]'); await quiet(p, 100);
    eq(await p.isVisible("#whEditModel"), true, "список не закрывается при выборе");
    eq(await p.textContent("#whEditModelLabel"), "4.0 · 5.0 · 9Bot", "отмечены все три");
    eq(await p.$$eval("#whEditGroups select", (a) => a.map((x) => x.dataset.model)), ["YGW 4.0", "YGW 5.0"], "узлы — у 4.0 и 5.0");
    await p.tap("#whEditName"); await quiet(p, 100);
    eq(await p.isVisible("#whEditModel"), false, "нажатие мимо списка закрывает его");
    await p.tap("#whEditSave"); await quiet(p, 200);
    const it = await p.evaluate(() => warehouse.parts.find((x) => x.code === "333"));
    eq([it.model, it.model2, it.model3], ["YGW 4.0", "YGW 5.0", "9Bot"], "сохранены три модели");
    eq(await p.evaluate(() => modelsOf(onec.parts.find((x) => x.code === "333"))), ["YGW 4.0", "YGW 5.0", "9Bot"], "и у позиции 1С");
    eq(await p.$$eval('#wh-body-parts tr[data-index] .wh-ph-model span', (a) => a.map((x) => x.textContent).filter((t) => t === "9Bot").length), 1, "в карточке — 9Bot");
    // снять две — останется одна
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await quiet(p, 150);
    await p.tap("#whEditModelBtn"); await p.tap('#whEditModel [data-model="YGW 4.0"]'); await p.tap('#whEditModel [data-model="9Bot"]');
    await p.tap("#whEditSave"); await quiet(p, 200);
    const it2 = await p.evaluate(() => warehouse.parts.find((x) => x.code === "333"));
    eq([it2.model, it2.model2, it2.model3], ["YGW 5.0", undefined, undefined], "лишние поля убраны");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "фото на весь экран: фон стоит, колесо — масштаб, тянется мышью"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    s.db.files["cat5/333.jpg"] = png;
    Object.assign(s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.find((x) => x.code === "333"), { photo: "cat5/333.jpg" });
    const d = await device(s, { width: 1000, height: 700 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); document.body.style.paddingBottom = "3000px"; });
    await quiet(p, 300);
    await p.evaluate(() => window.scrollTo(0, 400)); const y0 = await p.evaluate(() => window.scrollY);
    await p.evaluate(() => document.querySelector("tr.has-photo .wh-ph-img").click()); await quiet(p, 300);
    eq(await p.isVisible("#photoView img"), true, "фото открылось");
    eq(await p.evaluate(() => document.documentElement.classList.contains("modal-lock")), true, "фон заперт");
    const sc = () => p.$eval("#photoView img", (i) => new DOMMatrix(getComputedStyle(i).transform).a);
    await p.mouse.move(500, 350); await p.mouse.wheel(0, -1200); await quiet(p, 100);
    assert(await sc() > 1.5, "колесо вверх — фото крупнее");
    const tx0 = await p.$eval("#photoView img", (i) => new DOMMatrix(getComputedStyle(i).transform).e);
    await p.mouse.down(); await p.mouse.move(560, 350, { steps: 5 }); await p.mouse.up(); await quiet(p, 100);
    eq(await p.isVisible("#photoView img"), true, "после перетаскивания фото не закрылось");
    assert(await p.$eval("#photoView img", (i) => new DOMMatrix(getComputedStyle(i).transform).e) !== tx0, "фото сдвинулось");
    await p.mouse.wheel(0, 3000); await quiet(p, 100);
    eq(await sc(), 1, "колесо вниз — обратно до 1");
    await p.mouse.click(500, 350); await quiet(p, 100);
    eq(await p.isVisible("#photoView"), false, "нажатие закрывает");
    eq(await p.evaluate(() => document.documentElement.classList.contains("modal-lock")), false, "замок снят");
    eq(await p.evaluate(() => window.scrollY), y0, "прокрутка страницы на месте");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: строка фильтров прилипает под поиском"() {
    for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 760, touch: true }]) {
      const s = seededServer(), d = await device(s, size), p = await d.open("/uchet/"); await sync(p);
      await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); document.querySelector("#viewWarehouse .table-scroll").style.minHeight = "4000px"; });
      await quiet(p, 200);
      await p.evaluate(() => window.scrollTo(0, 1200)); await quiet(p, 200);
      const r = await p.evaluate(() => ({ head: Math.round(document.querySelector("#viewWarehouse .section-head").getBoundingClientRect().top),
        search: Math.round(document.getElementById("stickyTop").getBoundingClientRect().bottom), y: window.scrollY }));
      assert(r.y > 1000, "страница прокрутилась");

      assert(Math.abs(r.head - r.search) <= 1, `${size.width}: фильтры сразу под поиском (${r.head} / ${r.search})`);
      eq(await p.evaluate(() => { const b = document.getElementById("whUndoBtn").getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === document.getElementById("whUndoBtn"); }), true, "↶ видна и нажимается");
      await p.click("#whTitle"); await quiet(p, 150);
      eq(await p.isVisible("#whFilterPanel"), true, "список категорий открывается");
      eq(d.errors, [], "ошибки страницы"); await d.close();
    }
  },

  async "склад: «В коробке» — поле в окне правки, ячейка на ПК"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    s.db.files["cat5/333.jpg"] = png;
    Object.assign(s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.find((x) => x.code === "333"), { photo: "cat5/333.jpg" });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(p, 200);
    for (const code of ["333", "111"]) {
      await p.evaluate((c) => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === c)), code); await quiet(p, 150);
      eq(await p.isVisible("#whEditBox"), true, "поле «В коробке» есть");
      const lab = await p.$$eval("#whEditOverlay .field-label", (a) => a.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
      assert(lab.indexOf("В коробке") === lab.findIndex((x) => /^Слова поиска/.test(x)) + 1, "сразу после слов поиска: " + lab.join(" | "));
      await p.fill("#whEditBox", code === "333" ? "50" : "12"); await p.click("#whEditSave"); await quiet(p, 200);
    }
    eq(await p.evaluate(() => ["333", "111"].map((c) => warehouse.parts.find((x) => x.code === c).box)), [50, 12], "сохранено числом");
    await sync(p); eq(s.kv("potreblenie_warehouse_v1").parts.find((x) => x.code === "333").box, 50, "ушло на сервер");
    const cell = (c) => p.$eval(`#wh-body-parts tr:has(.code-text[data-code="${c}"])`, (tr) => {
      const b = tr.querySelector(".wh-ph-box"), q = tr.querySelector(".wh-ph-qty");
      return { text: b && b.textContent, left: b && b.getBoundingClientRect().right <= q.getBoundingClientRect().left + 1, vis: !!(b && b.offsetParent) };
    });
    eq(await cell("333"), { text: "коробка50", left: true, vis: true }, "с фото: ячейка слева от остатка");
    eq(await cell("111"), { text: "коробка12", left: true, vis: true }, "без фото: тоже");
    const w = await p.$$eval('#wh-body-parts .wh-ph-photo', (a) => a.map((e) => Math.round(e.getBoundingClientRect().width)));
    eq(new Set(w).size, 1, "ширина фото у всех карточек одна");
    // пустое — поле убирается
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "111"))); await quiet(p, 150);
    eq(await p.inputValue("#whEditBox"), "12", "в окне — сохранённое");
    await p.fill("#whEditBox", ""); await p.click("#whEditSave"); await quiet(p, 200);
    eq(await p.evaluate(() => "box" in warehouse.parts.find((x) => x.code === "111")), false, "пусто — поля нет");
    await d.close();
    const m = await device(s, { width: 390, height: 760, touch: true }), q = await m.open("/uchet/"); await sync(q);
    await q.tap("#tabWarehouseBtn"); await q.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(q, 200);
    eq(await q.$eval('#wh-body-parts tr:has(.code-text[data-code="333"]) .wh-ph-box', (b) => !!b.offsetParent), false, "на телефоне не показывается");
    eq(d.errors.concat(m.errors), [], "ошибки страницы"); await m.close();
  },

  async "склад: «О детали» — три отдельные зоны; вес шт: «гр» дописывается после числа сам и сохраняется"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 900, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await quiet(p, 150);
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333")); }); await quiet(p, 250);
    // заголовок и зоны: «Коробка» и «Мой ориентир» исчезли
    const heads = await p.$$eval("#whEditOverlay .we-gt", (a) => a.map((x) => x.textContent));
    assert(heads.includes("О детали") && !heads.includes("Коробка") && !heads.includes("Мой ориентир"), "заголовки: " + heads.join(" | "));
    const zones = await p.evaluate(() => {
      const z = [...document.querySelectorAll("#whEditOverlay .we-grp")].filter((g) => g.querySelector("#whEditBox, #whEditWeight, #whEditTarget"));
      return z.map((g) => { const r = g.getBoundingClientRect(); return { labels: [...g.querySelectorAll(".field-label")].map((x) => x.textContent), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    });
    eq(zones.map((x) => x.labels), [["В коробке", "Размер, мм"], ["Вес шт"], ["Целевое значение"]], "три зоны по порядку");
    eq([zones[1].top - zones[0].bottom, zones[2].top - zones[1].bottom], [10, 10], "между зонами одинаковый зазор");
    eq(await p.getAttribute("#whEditWeight", "placeholder"), "гр", "в пустом поле подсказка «гр»");
    // ввод: число — и «гр» следом сам
    await p.tap("#whEditWeight"); await p.keyboard.type("12"); eq(await p.inputValue("#whEditWeight"), "12 гр", "12 → «12 гр»");
    await p.keyboard.type("5"); eq(await p.inputValue("#whEditWeight"), "125 гр", "курсор остаётся перед «гр»");
    await p.keyboard.type(",5"); eq(await p.inputValue("#whEditWeight"), "125,5 гр", "запятая — десятичная часть");
    await p.keyboard.type("abc"); eq(await p.inputValue("#whEditWeight"), "125,5 гр", "буквы не вводятся");
    await p.keyboard.press("Backspace"); eq(await p.inputValue("#whEditWeight"), "125, гр", "Backspace стирает цифру, а не «гр»");
    await p.keyboard.press("Backspace"); await p.keyboard.press("Backspace"); await p.keyboard.press("Backspace"); await p.keyboard.press("Backspace");
    eq(await p.inputValue("#whEditWeight"), "", "все цифры стёрты — поле пустое, «гр» не остаётся");
    // сохранение и повторное открытие
    await p.keyboard.type("2,5"); await p.click("#whEditSave"); await quiet(p, 250);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").weight), 2.5, "в карточке детали — 2,5 г");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await quiet(p, 200);
    eq(await p.inputValue("#whEditWeight"), "2,5 гр", "при повторном открытии — «2,5 гр»");
    // очистили — вес убирается из карточки
    await p.fill("#whEditWeight", ""); await p.click("#whEditSave"); await quiet(p, 250);
    eq(await p.evaluate(() => "weight" in warehouse.parts.find((x) => x.code === "333")), false, "пустое поле — вес убран");
    eq(await p.evaluate(() => { const x = warehouse.parts.find((y) => y.code === "333"); return [x.box, x.targetQty, x.dims]; }), [undefined, undefined, undefined], "остальные поля «О детали» не тронуты");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад (ПК): карточка по эскизу — код | коробка | ЦЗ | остаток 1С | ⋮; внизу наименование | модель, вес, QR | фото; на телефоне прежняя"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    s.db.files["cat5/x.jpg"] = png;
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts = [
      { code: "A1", name: "Первая", cat: "scooter", model: "YGW 4.0", box: 100, targetQty: 500, weight: "113.7", photo: "cat5/x.jpg" },
      { code: "B2", name: "Вторая", cat: "scooter", model: "YGW 4.0", model2: "YGW 5.0", box: 25, photo: "cat5/x.jpg", photo2: "cat5/x.jpg" },
      { code: "C3", name: "Третья", cat: "scooter", model: "YGW 5.0", targetQty: 40, photo: "cat5/x.jpg" },
      { code: "D4", name: "Четвёртая", cat: "scooter", model: "9Bot", model2: "YGW 4.0", model3: "YGW 5.0" },
      { code: "E5", name: "Пятая", cat: "scooter", model: "YGW 5.0", photo: "cat5/x.jpg" },
    ];
    const geom = () => [...document.querySelectorAll("#wh-body-parts tr[data-index]")].map((tr) => {
      const r = (sel) => { const e = tr.querySelector(sel); return e && e.getBoundingClientRect(); };
      const b = r(".wh-ph-box"), t = r(".wh-ph-target"), q = r(".wh-ph-qty"), side = r(".wh-ph-side"), ph = r(".wh-ph-photo"), c = r(".wh-ph-code");
      const spans = [...tr.querySelectorAll(".wh-ph-side .wh-ph-model span")].map((e) => e.getBoundingClientRect());
      return { order: b.left < t.left && t.left < q.left, sameRow: Math.round(b.top) === Math.round(q.top) && Math.round(t.top) === Math.round(q.top) && Math.round(b.height) === Math.round(q.height),
        vis: !!(tr.querySelector(".wh-ph-box").offsetParent && tr.querySelector(".wh-ph-target").offsetParent),
        sideUnder: Math.round(side.left) === Math.round((ph ? b : q).left), photoW: ph && Math.round(ph.width), below: side.top >= c.bottom - 1,
        n: spans.length, inSide: spans.every((m) => m.left >= side.left - 1 && m.right <= side.right + 1),
        weight: tr.querySelector(".wh-ph-weight").textContent, qr: !!tr.querySelector(".wh-ph-qrcell .wh-qr"), boxTxt: tr.querySelector(".wh-ph-box").textContent, tgTxt: tr.querySelector(".wh-ph-target").textContent };
    });
    for (const [w, touch, nm] of [[1280, false, "ПК"]]) {
      const d = await device(s, { width: w, height: 900, touch }), p = await d.open("/uchet/"); await sync(p);
      await p.evaluate(() => { document.getElementById("tabWarehouseBtn").click(); }); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(p, 300);
      const g = await p.evaluate(geom);
      eq(g.length, 5, nm + ": пять карточек");
      eq(g.every((x) => x.order && x.sameRow && x.vis), true, nm + ": коробка | ЦЗ | остаток — слева направо, в одной строке");
      eq(g.every((x) => x.sideUnder && x.below), true, nm + ": столбик «модель / вес / QR» — под «коробкой» (с фото) или под остатком (без фото)");
      eq(new Set(g.filter((x) => x.photoW).map((x) => x.photoW)).size, 1, nm + ": ячейка фото одной ширины у карточек с одним и двумя фото");
      eq(g.map((x) => x.n), [1, 2, 1, 3, 1], nm + ": модели 1 / 2 / 1 / 3 / 1 в одной ячейке");
      eq(g.every((x) => x.inSide), true, nm + ": модели не вылезают из ячейки");
      eq(g.map((x) => x.weight), ["113,7 гр", "", "", "", ""], nm + ": вес — «113,7 гр» только там, где задан");
      eq(g.every((x) => x.qr), true, nm + ": QR в столбике у деталей «Самокатов»");
      eq(g.map((x) => [x.boxTxt, x.tgTxt]), [["коробка100", "ЦЗ500"], ["коробка25", ""], ["", "ЦЗ40"], ["", ""], ["", ""]], nm + ": значения");
      eq(d.errors, [], nm + ": ошибки страницы"); await d.close();
    }
    // телефон: прежняя карточка — без столбика, ЦЗ и «коробка» скрыты, модель внизу наименования
    const m = await device(s, { width: 390, height: 900, touch: true }), q = await m.open("/uchet/"); await sync(q);
    await q.tap("#tabWarehouseBtn"); await q.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(q, 300);
    eq(await q.$$eval("#wh-body-parts .wh-ph-side", (a) => a.length), 0, "телефон: столбика нет — карточка прежняя");
    eq(await q.$$eval("#wh-body-parts .wh-ph-name .wh-ph-model", (a) => a.length), 5, "телефон: модель — внутри наименования");
    eq(await q.$$eval("#wh-body-parts .wh-ph-box, #wh-body-parts .wh-ph-target", (a) => a.some((e) => e.offsetParent)), false, "телефон: ЦЗ и «В коробке» скрыты");
    eq(m.errors, [], "телефон: ошибки страницы"); await m.close();
  },

  async "склад: список не пересобирается без изменений (фото не перезагружаются), правка детали заменяет только её строку; строки вне экрана не раскладываются, меню «⋮» не обрезается"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    const parts = [];
    for (let i = 0; i < 60; i++) { parts.push({ code: "Q" + String(i).padStart(3, "0"), name: "Деталь " + i, cat: "scooter", model: i % 2 ? "YGW 4.0" : "YGW 5.0", ...(i % 3 === 0 ? { photo: "cat5/q" + i + ".jpg" } : {}) }); if (i % 3 === 0) s.db.files["cat5/q" + i + ".jpg"] = png; }
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts = parts;
    const d = await device(s, { width: 1280, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(p, 400);
    const st = () => p.evaluate(() => ({ rows: document.querySelectorAll("#wh-body-parts tr[data-index]").length, trKept: [...document.querySelectorAll("#wh-body-parts tr[data-index]")].filter((e) => e.__keep).length, imgKept: [...document.querySelectorAll("#wh-body-parts img")].filter((e) => e.__keep).length, imgs: document.querySelectorAll("#wh-body-parts img").length }));
    await p.evaluate(() => { document.querySelectorAll("#wh-body-parts tr[data-index], #wh-body-parts img").forEach((e) => { e.__keep = 1; }); });
    eq((await st()).rows, 60, "60 строк");
    // переключение вкладок туда-обратно — тот же список, те же элементы, фото не перезагружаются
    await p.evaluate(() => { switchTab("consumption"); switchTab("warehouse"); }); await quiet(p, 200);
    eq(await st(), { rows: 60, trKept: 60, imgKept: 20, imgs: 20 }, "после переключения вкладок все строки и фото те же");
    // правка одной детали: заменяется только её строка
    await p.evaluate(() => { warehouse.parts[7].box = 77; renderWarehouseAll(); }); await quiet(p, 200);
    const a = await st(); eq([a.rows, a.trKept, a.imgKept], [60, 59, 20], "заменена одна строка из 60, все фото на месте");
    eq(await p.evaluate(() => document.querySelector('#wh-body-parts tr[data-index="7"] .wh-ph-box b').textContent), "77", "в изменённой строке новое значение «в коробке»");
    // другой набор строк (фильтр по модели) — строим заново; вернули «все» — снова 60
    await p.evaluate(() => { whFilter = { cat: "scooter", model: "YGW 4.0", group: "" }; renderWarehouseAll(); }); await quiet(p, 200);
    eq((await st()).rows, 30, "фильтр «Самокаты · 4.0» — 30 строк");
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await quiet(p, 200);
    eq((await st()).rows, 60, "снова все 60");
    // content-visibility: строки вне экрана не раскладываются; меню «⋮» (оно выносится в <body>) рисуется целиком поверх строк
    eq(await p.evaluate(() => getComputedStyle(document.querySelector("#wh-body-parts .wh-ph-grid")).contentVisibility), "auto", "строки: content-visibility auto");
    await p.evaluate(() => document.querySelectorAll("#wh-body-parts .wh-menu-btn")[2].click()); await quiet(p, 150);
    const menu = await p.evaluate(() => {
      const panel = document.querySelector(".wh-menu-panel.open"); if (!panel) return null;
      const at = (b) => { const r = b.getBoundingClientRect(), el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!el && panel.contains(el); };
      const bs = [...panel.querySelectorAll("button")];
      return { buttons: bs.length, firstOnTop: at(bs[0]), lastOnTop: at(bs[bs.length - 1]) };
    });
    eq(menu, { buttons: 5, firstOnTop: true, lastOnTop: true }, "открытое меню рисуется целиком, не под строками");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "учёт: окно моделей в подсказках целиком на экране телефона, где бы ни стояла кнопка (слева или справа)"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 800, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.tap("#ticketNewBtn"); await p.tap("#newTicketYes"); await quiet(p, 250);
    const place = async (css) => {
      const tag = await p.addStyleTag({ content: css || "/* без изменений */" });
      await p.evaluate(() => { document.getElementById("modelsPop").hidden = true; });
      await p.evaluate(() => document.getElementById("modelsBtn").click()); await quiet(p, 120);
      const r = await p.evaluate(() => { const b = document.getElementById("modelsPop").getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), w: document.documentElement.clientWidth, vis: b.width > 0 }; });
      await p.evaluate(() => document.getElementById("modelsBtn").click()); await tag.evaluate((e) => e.remove());
      return r;
    };
    for (const [name, css] of [["как есть", ""], ["окно уехало влево (кнопка у левого края)", "#modelsPop { left: auto !important; right: 120px !important; }"], ["окно уехало вправо (кнопка у правого края)", "#modelsPop { left: 260px !important; right: auto !important; }"]]) {
      const r = await place(css);
      assert(r.vis && r.l >= 0 && r.r <= r.w, name + ": окно в границах экрана " + JSON.stringify(r));
    }
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "фото деталей: кэшируются на устройстве — после перезапуска берутся из кэша без обращений к хранилищу; недостающие докачиваются тихо, лишние убираются"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    const parts = [];
    for (let i = 0; i < 12; i++) { parts.push({ code: "R" + String(i).padStart(3, "0"), name: "Деталь " + i, cat: "scooter", model: "YGW 5.0", photo: "wh/r" + i + ".jpg" }); s.db.files["wh/r" + i + ".jpg"] = png; }
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts = parts;
    s.db.downloads = [];
    const d = await device(s, { width: 390, height: 800, touch: true });
    await d.ctx.addInitScript(() => { window.PHOTO_WARM_DELAY = 150; });   // докачка — почти сразу
    const p = await d.open("/uchet/"); await sync(p);
    await p.tap("#tabWarehouseBtn"); await quiet(p, 300);
    const until = async (fn, ms, what) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error("не дождались: " + what); };   // waitForFunction не ждёт async-функцию
    const cached = () => p.evaluate(async () => (await (await caches.open("sklad-part-photos-v1")).keys()).length);
    const shown = () => p.evaluate(() => [...document.querySelectorAll("#wh-body-parts img[data-part-photo]")].filter((i) => /^blob:/.test(i.getAttribute("src") || "")).length);
    await p.waitForFunction(() => [...document.querySelectorAll("#wh-body-parts img[data-part-photo]")].filter((i) => /^blob:/.test(i.getAttribute("src") || "")).length >= 3, null, { timeout: 8000 });
    // первый запуск: фото скачиваются; тихая докачка кладёт в кэш все 12
    await until(async () => (await cached()) === 12, 15000, "все 12 фото в кэше");
    eq(new Set(s.db.downloads).size, 12, "каждое фото скачано один раз: " + s.db.downloads.length + " запросов");
    eq(s.db.downloads.length, 12, "дублей запросов нет");
    // лишнее в кэше (фото, которого нет ни у одной детали) — убирается при следующей докачке
    await p.evaluate(async () => { await (await caches.open("sklad-part-photos-v1")).put("https://photo-cache.local/wh/old-orphan.jpg", new Response(new Blob(["x"]))); });
    // «перезапуск»: страница открывается заново, кэш на устройстве остаётся
    s.db.downloads.length = 0;
    await p.reload(); await sync(p); await p.tap("#tabWarehouseBtn"); await quiet(p, 300);
    await p.waitForFunction(() => [...document.querySelectorAll("#wh-body-parts img[data-part-photo]")].filter((i) => /^blob:/.test(i.getAttribute("src") || "")).length >= 3, null, { timeout: 8000 });
    await until(async () => (await cached()) === 12, 8000, "в кэше ровно 12: лишнее убрано");
    eq(s.db.downloads, [], "после перезапуска ни одного обращения к хранилищу: фото взяты с устройства");
    eq(await p.evaluate(async () => (await (await caches.open("sklad-part-photos-v1")).keys()).map((r) => r.url).includes("https://photo-cache.local/wh/old-orphan.jpg")), false, "лишнее фото убрано из кэша");
    eq(await shown() >= 3, true, "фото на экране — blob:-ссылки");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: поиск подсвечивает карточку"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await quiet(p, 150);
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); });
    const bg = (sel) => p.$eval(sel, (e) => getComputedStyle(e).backgroundColor);
    const plain = await bg('#wh-body-parts tr[data-index] td');
    await p.fill("#whSearchInput", "отвертка"); await quiet(p, 200); await p.evaluate(() => goToMatch("wh", 1)); await quiet(p, 200);
    eq(await p.$$eval("#wh-body-parts tr.row-current", (a) => a.length), 1, "найдена одна");
    assert(await bg("#wh-body-parts tr.row-current td") !== plain, "найденная карточка подсвечена");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад и 1С: поиск в строке управления, стрелки — только при поиске, остаток цветом"() {
    const s = seededServer();
    const wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value;
    wh.parts.forEach((x) => { if (x.code === "333") { x.box = 20; x.cat = "scooter"; } });   // в 1С 12 — меньше коробки
    const d = await device(s, { width: 1280, height: 800 }), p = await d.open("/uchet/#warehouse"); await sync(p); await quiet(p, 200);
    eq(await p.$eval("#whSearchBar", (e) => e.parentElement.matches("#viewWarehouse .section-head")), true, "поиск «Склада» — в строке управления");
    eq(await p.$eval("#ocSearchBar", (e) => e.parentElement.matches("#viewOneC .section-head")), true, "поиск «1С» — тоже");
    eq([await p.isVisible("#whSearchPrev"), await p.isVisible("#whSearchCount")], [false, false], "пустое поле — без стрелок и счётчика");
    await p.fill("#whSearchInput", "мотор"); await quiet(p, 150);
    eq([await p.isVisible("#whSearchPrev"), await p.isVisible("#whSearchNext"), await p.isVisible("#whSearchClear")], [true, true, true], "при поиске — ‹ › и ✕");
    // вернулись в поле с текстом — курсор в конце строки (не там, куда ткнули)
    await p.click("#whTitle"); await p.click("#whSearchInput", { position: { x: 14, y: 10 } }); await quiet(p, 50);
    eq(await p.$eval("#whSearchInput", (e) => [e.selectionStart, e.value.length]), [5, 5], "курсор — в конец");
    await p.keyboard.press("Escape");
    await p.fill("#whSearchInput", ""); await quiet(p, 100);
    const q333 = await p.$eval('#wh-body-parts tr[data-key="code::333"] .wh-ph-qty', (e) => e.className);
    assert(/\blow\b/.test(q333), "склад: 12 при коробке 20 — жёлтый: " + q333);
    await p.evaluate(() => switchTab("onec")); await quiet(p, 200);
    assert(/\blow\b/.test(await p.$eval('#oc-body-parts tr[data-key*="::333::"] .wh-oc-qty', (e) => e.className)), "1С: меньше коробки — жёлтый");
    await p.evaluate(() => { onec.parts.find((x) => x.code === "333").qty = 0; renderOneCAll(); }); await quiet(p, 150);
    assert(/\bzero\b/.test(await p.$eval('#oc-body-parts tr[data-key*="::333::"] .wh-oc-qty', (e) => e.className)), "1С: 0 — красный");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },
};
