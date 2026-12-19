/* Тесты: Синхронизация учёта между устройствами. Запуск — из tests/run.js. */
const { device, sync, quiet, addItem, eq, seededServer } = require("./helpers");

module.exports = {

  async "синхронизация: правки двух устройств сливаются по позициям"() {
    const s = seededServer();
    const d1 = await device(s), d2 = await device(s);
    const a = await d1.open("/uchet/"); await sync(a);
    await a.click("#ticketNewBtn"); await a.click("#newTicketYes"); await quiet(a, 200);
    const key = await a.evaluate(() => currentDate);
    await addItem(a, "Болт М6", 1); await sync(a);
    const b = await d2.open("/uchet/"); await sync(b);
    await b.click("#ticketCards .t-card"); await quiet(b, 200);
    // оба правят одну заявку, не видя друг друга
    await addItem(a, "Куртка рабочая", 2); await addItem(a, "Болт М6", 4);
    await addItem(b, "Отвертка крестовая", 1); await addItem(b, "Болт М6", 10);
    await sync(a); await sync(b); await sync(a);
    const want = { "code::111": 15, "code::222": 2, "code::444": 1 };
    eq(await a.evaluate((k) => dataByDate[k].counts, key), want, "устройство 1");
    eq(await b.evaluate((k) => dataByDate[k].counts, key), want, "устройство 2");
    eq(s.kv("potreblenie_data_by_date_v3")[key].counts, want, "сервер");
    eq(d1.errors.concat(d2.errors), [], "ошибки страницы"); await d1.close(); await d2.close();
  },

  async "синхронизация: коды-заглушки 1С не склеиваются"() {
    const s = seededServer();
    const stub = (n) => ({ code: "Б210426", name: n, qty: 1 });
    s.db.sklad_kv.find((r) => r.key === "potreblenie_onec_v1").value.parts.push(stub("Стелька"), stub("Костюм 56-58"));
    const d1 = await device(s), d2 = await device(s);
    const a = await d1.open("/uchet/#onec"), b = await d2.open("/uchet/#onec");
    await sync(a); await sync(b);
    const bump = (p, name, q) => p.evaluate(([n, q]) => { onec.parts.find((x) => x.name === n).qty = q; saveOneC(); }, [name, q]);
    await bump(a, "Стелька", 7); await bump(b, "Костюм 56-58", 9);
    await sync(a); await sync(b); await sync(a);
    const got = s.kv("potreblenie_onec_v1").parts.filter((x) => x.code === "Б210426").map((x) => x.name + ":" + x.qty);
    eq(got, ["Стелька:7", "Костюм 56-58:9"], "обе правки на месте, копий нет");
    await d1.close(); await d2.close();
  },
};
