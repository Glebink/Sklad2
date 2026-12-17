#!/usr/bin/env node
/* Тесты приложения в браузере (Playwright) с поддельным сервером — см. fake-auth.js.
   Запуск из корня репозитория:  node tests/run.js  [часть названия теста]
   Нужен Playwright с Chromium (в облачной сессии уже стоит). Настоящий Supabase не трогается. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/* ---------- поддельный сервер: sklad_kv, kb_cells, файлы ---------- */
function makeServer() {
  let tick = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++tick * 1000).toISOString();
  const db = { sklad_kv: [], kb_cells: [], parts_orders: [], user_avatars: [], plate_jobs: [], files: {},
    profiles: [{ login: "hleb", name: "Заявитель", role: "requester" }, { login: "ivan", name: "Иван", role: "repair" }, { login: "petr", name: "Пётр", role: "repair" }, { login: "nikita", name: "Никита", role: "mover" }, { login: "ilya", name: "Илья", role: "mover" }, { login: "brig", name: "Борис", role: "foreman" }] };
  const match = (row, filters) => filters.every(([k, op, v]) => (op === "in" ? v.includes(row[k]) : op === "lt" ? row[k] < v : row[k] === v));
  // parts_orders — права как в RLS и триггере на сервере
  const ROLES = { hleb: "requester", sklad: "shift", nikita: "mover", ilya: "mover", brig: "foreman" };
  const roleOf = (l) => ROLES[l] || "repair";
  const isHleb = (l) => l === "hleb" || roleOf(l) === "foreman";   // бригадир — как hleb в заказах
  const ordSee = (r, login) => r.author === login || (isHleb(login) && !!r.sent_at);
  const ordEdit = (r, login) => roleOf(login) === "repair" ? r.author === login && (r.status === "new" || r.status === "picking") && !r.accounted_at : isHleb(login) && !!r.sent_at;
  function ordersQuery(q, login) {
    const rows = db.parts_orders, copy = (x) => JSON.parse(JSON.stringify(x));
    if (q.op === "insert") {
      if (roleOf(login) !== "repair") return { error: { message: "RLS: создаёт только ремонтник" } };
      const row = { id: "ord" + ++tick, author: login, items: [], status: "new", created_at: stamp(), sent_at: null, accounted_at: null, ...q.payload, updated_at: stamp() };
      rows.push(row);
      return { data: q.single ? copy(row) : [copy(row)] };
    }
    const hit = rows.filter((r) => match(r, q.filters) && ordSee(r, login));
    if (q.op === "update") {
      if (!isHleb(login) && ["status", "hleb_items", "base_items", "cell"].some((k) => k in q.payload)) return { error: { message: "Статус и сборку заказа меняет кладовщик." } };
      const ok = hit.filter((r) => ordEdit(r, login));
      ok.forEach((r) => {
        const p = copy(q.payload);
        if (p.sent_at) p.sent_at = r.sent_at || stamp();
        if (p.accounted_at) p.accounted_at = r.accounted_at || stamp();
        Object.assign(r, p, { updated_at: stamp() });
      });
      return { data: copy(ok) };
    }
    if (q.op === "delete") { const del = hit.filter((r) => (r.author === login && !r.sent_at) || (isHleb(login) && r.sent_at)); db.parts_orders = rows.filter((r) => !del.includes(r)); return { data: null }; }
    return { data: copy(hit) };
  }
  // user_avatars — читает свою и hleb все, пишет только ремонтник свою
  function avatarsQuery(q, login) {
    const mine = (r) => r.login === login && roleOf(login) === "repair";
    if (q.op === "upsert") {
      if (q.payload.login !== login || roleOf(login) !== "repair") return { error: { message: "RLS user_avatars" } };
      const r = db.user_avatars.find((x) => x.login === login);
      if (r) r.data = q.payload.data; else db.user_avatars.push({ login, data: q.payload.data });
      return { data: null };
    }
    if (q.op === "delete") { db.user_avatars = db.user_avatars.filter((r) => !(match(r, q.filters) && mine(r))); return { data: null }; }
    const out = db.user_avatars.filter((r) => match(r, q.filters) && (r.login === login || login === "hleb"));
    return { data: q.single ? out[0] || null : JSON.parse(JSON.stringify(out)) };
  }
  // plate_jobs — права как в RLS (мувер и hleb; менять и убирать — только сегодняшние) и триггер plate_jobs_guard
  const MSK_TODAY = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  function plateGuard(row, old, login) {
    row.code = String(row.code).trim().toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(row.code)) return "Номер самоката: латиница и цифры, от 3 до 20 знаков";
    if (!row.need.length || !row.need.every((x) => ["front", "left", "right", "rear"].includes(x))) return "Нужен хотя бы один номер";
    row.done = (row.done || []).filter((x) => row.need.includes(x));
    if (!old) { row.day = MSK_TODAY(); row.author = login; row.done = []; row.taken_by = null; }
    else { row.day = old.day; row.author = old.author; row.created_at = old.created_at; row.code = old.code; }
    row.status = row.done.length === row.need.length ? "done" : (row.taken_by || row.done.length ? "work" : "new");
    if (row.status === "work" && !row.taken_by) row.taken_by = login;
    row.updated_at = stamp();
    return "";
  }
  function platesQuery(q, login) {
    const copy = (x) => JSON.parse(JSON.stringify(x)), role = roleOf(login), ok = role === "mover" || role === "requester" || role === "foreman";
    if (!ok) return q.op === "select" ? { data: [] } : { error: { message: "RLS plate_jobs" } };
    const rows = db.plate_jobs;
    if (q.op === "insert") {
      const row = { id: "pj" + ++tick, created_at: stamp(), done: [], taken_by: null, ...copy(q.payload) };
      const err = plateGuard(row, null, login);
      if (err) return { error: { message: err } };
      if (rows.some((r) => r.day === row.day && r.code === row.code)) return { error: { code: "23505", message: "duplicate key" } };
      rows.push(row); return { data: [copy(row)] };
    }
    const hit = rows.filter((r) => match(r, q.filters));
    if (q.op === "update") {
      const out = [];
      hit.filter((r) => r.day === MSK_TODAY()).forEach((r) => { const n = { ...r, ...copy(q.payload) }, err = plateGuard(n, r, login); if (!err) { Object.assign(r, n); out.push(copy(r)); } });
      return { data: out };
    }
    if (q.op === "delete") { const del = hit.filter((r) => r.day === MSK_TODAY()); db.plate_jobs = rows.filter((r) => !del.includes(r)); return { data: copy(del) }; }
    return { data: copy(hit).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.created_at < b.created_at ? 1 : -1)) };
  }
  function query(q, login) {
    if (q.table === "plate_jobs") return platesQuery(q, login);
    if (q.table === "parts_orders") return ordersQuery(q, login);
    if (q.table === "user_avatars") return avatarsQuery(q, login);
    if (q.table === "profiles" && q.op !== "select") return { error: { message: "RLS profiles" } };
    const rows = db[q.table];
    if (!rows) return { error: { message: "нет таблицы " + q.table } };
    if (q.table === "kb_cells" && q.op !== "select" && login !== "hleb") return { error: { message: "RLS: менять может только hleb" } };
    if (q.op === "insert") {
      if (q.table === "sklad_kv" && rows.some((r) => r.key === q.payload.key)) return { error: { code: "23505", message: "duplicate" } };
      const row = { id: "id" + ++tick, files: [], created_at: stamp(), updated_at: stamp(), ...q.payload };
      rows.push(row);
      return { data: q.single ? row : [row] };
    }
    if (q.op === "update") {
      const hit = rows.filter((r) => match(r, q.filters));
      hit.forEach((r) => Object.assign(r, JSON.parse(JSON.stringify(q.payload)), { updated_at: stamp() }));
      return { data: hit.map((r) => ({ updated_at: r.updated_at })) };
    }
    if (q.op === "delete") { db[q.table] = rows.filter((r) => !match(r, q.filters)); return { data: null }; }
    let out = rows.filter((r) => match(r, q.filters));
    if (q.table === "kb_cells") out = out.slice().sort((a, b) => a.position - b.position);
    out = JSON.parse(JSON.stringify(out));
    return { data: q.single ? out[0] || null : out };
  }
  // функции сервера: «Аккаунты» (только hleb); остальные — «да»
  const passwords = { ivan: "ivan123", petr: "petr123" }, disabled = new Set();
  function rpc({ fn, args }, login) {
    if (!/^account/.test(fn)) return { data: true };
    if (login !== "hleb") return { error: { message: "Только hleb управляет аккаунтами" } };
    const prof = (l) => db.profiles.find((p) => p.login === l && (p.role === "repair" || p.role === "mover" || p.role === "foreman"));
    if (fn === "accounts_list") return { data: db.profiles.map((p) => ({ login: p.login, name: p.name, role: p.role, disabled: disabled.has(p.login), password: passwords[p.login] || null })) };
    if (fn === "account_create") {
      const l = args.p_login.toLowerCase();
      if (db.profiles.some((p) => p.login === l)) return { error: { message: "Логин " + l + " уже занят" } };
      if (args.p_password.length < 6) return { error: { message: "Пароль — не меньше 6 символов" } };
      db.profiles.push({ login: l, name: args.p_name || args.p_login, role: ({ "Мувер": "mover", "Бригадир": "foreman" })[args.p_title] || "repair", title: args.p_title || "Ремонтник" }); passwords[l] = args.p_password.toLowerCase();
      return { data: null };
    }
    const p = prof(args.p_login);
    if (!p) return { error: { message: "Нет аккаунта ремонтника" } };
    if (fn === "account_set_password") passwords[p.login] = args.p_password.toLowerCase();
    if (fn === "account_set_name") p.name = args.p_name;
    if (fn === "account_set_photos") p.photos = args.p_on;
    if (fn === "account_set_title") { p.title = args.p_title; p.role = ({ "Мувер": "mover", "Бригадир": "foreman" })[args.p_title] || "repair"; }
    if (fn === "account_set_disabled") { if (args.p_disabled) disabled.add(p.login); else disabled.delete(p.login); }
    return { data: null };
  }
  function handle({ op, login, args }) {
    if (op === "rpc") return rpc(args, login);
    if (op === "query") return query(args, login);
    if (op === "upload") {
      const me = db.profiles.find((x) => x.login === login) || {};
      const ok = args.bucket === "order_photos" ? roleOf(login) === "repair" && args.path.split("/")[0] === login && me.photos !== false : login === "hleb";
      if (!ok) return { error: { message: "denied" } };
      db.files[args.path] = args.data; return { data: {} };
    }
    if (op === "download") return db.files[args.path] ? { data: db.files[args.path] } : { error: { message: "not found" } };
    if (op === "remove") { args.paths.forEach((p) => delete db.files[p]); return { data: [] }; }
    return { error: { message: "неизвестная операция " + op } };
  }
  const kv = (key) => (db.sklad_kv.find((r) => r.key === key) || {}).value;
  const seed = (key, value) => db.sklad_kv.push({ key, value, updated_at: stamp() });
  return { handle, kv, seed, db };
}

/* ---------- раздача файлов репозитория ---------- */
function startStatic() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
      fs.createReadStream(file).pipe(res);
    }).listen(0, "127.0.0.1", () => resolve({ url: "http://127.0.0.1:" + s.address().port, close: () => s.close() }));
  });
}

/* ---------- «устройство»: отдельный контекст браузера со своим логином ---------- */
let browser, base;
const FAKE_AUTH = fs.readFileSync(path.join(__dirname, "fake-auth.js"), "utf8");
async function device(server, { login = "hleb", role = "requester", width = 1280, height = 800, touch = false, standalone = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  ctx.setDefaultTimeout(5000);
  const errors = [];
  await ctx.route(/\/auth\.js/, (r) => r.fulfill({ contentType: "application/javascript", body: FAKE_AUTH.replace("__LOGIN__", login).replace("__ROLE__", role) }));
  await ctx.route(/\/__srv$/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(server.handle(JSON.parse(r.request().postData()))) }));
  if (standalone) await ctx.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
  ctx.on("page", (pg) => {
    pg.on("pageerror", (e) => errors.push(e.message));
    pg.on("dialog", (d) => d.accept());
  });
  const open = async (url) => { const p = await ctx.newPage(); await p.goto(base + url); await p.waitForTimeout(350); return p; };
  return { ctx, open, errors, close: () => ctx.close() };
}
const sync = (p) => p.evaluate(() => syncNow("safe"));
// дождаться отрисовки (два кадра) — вместо фиксированных пауз
const tick = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
// карта: поставить ящик/коробку — кнопка видна сразу (панель ящика) или под «+ Ящик» / «+ Коробка» у стеллажа
async function addBox(p, t) {
  // выбран ящик — назад к его стеллажу (полка та же)
  await p.evaluate(() => { const b = mapSelBox(); if (b) { const q = mapBoxPos(mapLayout(), b); mapSel = q.rack; mapShelfSel = q.shelf; mapRender(); } });
  // цвет ящика — правило стеллажа
  if (t !== "carton" && !(await p.evaluate((t) => mapRackBin(mapFrontRack(mapLayout())) === t, t))) {
    const opened = !(await p.$(`#mapSide [data-rackcolor="${t}"]`));
    if (opened) { await p.click('#mapSide [data-rtab="dims"]'); await tick(p); }
    await p.click(`#mapSide [data-rackcolor="${t}"]`); await tick(p);
    if (opened) { await p.click('#mapSide [data-rtab="dims"]'); await tick(p); }
  }
  // добавление видно, только когда настройки стеллажа закрыты
  if (await p.evaluate(() => mapTab != null)) { await p.evaluate(() => { mapTab = null; mapRender(); }); await tick(p); }
  const sel = `#mapSide [data-addbox="${t}"]`;
  if (!(await p.$(sel))) { await p.click(`#mapSide [data-add="${t === "carton" ? "carton" : "bin"}"]`); await tick(p); }
  await p.click(sel);
}
const names = (p, key) => p.evaluate((k) => dataByDate[k].sections.parts.map((x) => x.name), key);
// позиция выбирается из подсказки — так она получает код склада
async function addItem(p, name, qty) {
  await p.fill("#newItemName", name);
  await p.click("#addSuggestBox .suggest-item");
  await p.fill("#newItemQty", String(qty));
  await p.click("#addItemBtn");
  await p.waitForTimeout(150);
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
// сравнение по значению; порядок ключей объекта не важен, порядок массива — важен
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
}
function eq(a, b, msg) { assert(JSON.stringify(canon(a)) === JSON.stringify(canon(b)), `${msg}: получено ${JSON.stringify(a)}, ожидалось ${JSON.stringify(b)}`); }

const STOCK = [
  { code: "111", name: "Болт М6", qty: 5 }, { code: "222", name: "Куртка рабочая", qty: 30 },
  { code: "333", name: "Мотор-колесо", qty: 12, model: "YGW 5.0" }, { code: "444", name: "Отвертка крестовая", qty: 2 }
];
function seededServer() {
  const s = makeServer();
  s.seed("potreblenie_onec_v1", { parts: STOCK.map((x) => ({ ...x })), consumables: [] });
  s.seed("potreblenie_warehouse_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", qty: 0 })), consumables: [] });
  s.seed("potreblenie_data_by_date_v3", {});
  return s;
}
const TODAY = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);   // по Москве, как в приложении

/* ---------- тесты ---------- */
// Маленький .xlsx (zip без сжатия, только лист 1 со строками inlineStr) — для теста импорта остатков
function makeXlsx(rows) {
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const col = (i) => String.fromCharCode(65 + i);
  const xml = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => typeof v === "number" ? `<c r="${col(ci)}${ri + 1}"><v>${v}</v></c>`
      : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join("") + "</row>").join("") + "</sheetData></worksheet>";
  const name = Buffer.from("xl/worksheets/sheet1.xml"), data = Buffer.from(xml, "utf8");
  const loc = Buffer.alloc(30); loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt32LE(data.length, 18); loc.writeUInt32LE(data.length, 22); loc.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
  const off = loc.length + name.length + data.length, cenLen = cen.length + name.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cenLen, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([loc, name, data, cen, name, end]);
}

const tests = {
  async "учёт: заявка, позиции, количество, отмена, обмен с сервером"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/");
    await sync(p);
    eq(await p.evaluate(() => warehouse.parts.length), 4, "склад пришёл с сервера");
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    const key = await p.evaluate(() => currentDate);
    eq(key, TODAY(), "заявка на сегодня по Москве");
    await addItem(p, "Болт М6", 3);
    await addItem(p, "Болт М6", 2);
    await addItem(p, "Мотор-колесо", 1);
    eq(await p.evaluate((k) => dataByDate[k].counts, key), { "code::111": 5, "code::333": 1 }, "повторный ввод прибавляет количество");
    await p.click("#undoBtn"); await p.waitForTimeout(100);
    eq(await names(p, key), ["Болт М6"], "отмена убирает последнюю позицию");
    await p.click("#redoBtn"); await p.waitForTimeout(100);
    await sync(p);
    eq(s.kv("potreblenie_data_by_date_v3")[key].sections.parts.length, 2, "заявка ушла на сервер");
    eq(await p.$$eval("#ticketCards .t-card", (a) => a.length), 1, "карточка в списке");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заявки: копировать / вырезать / вставить неотмеченные позиции"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    const a = await p.evaluate(() => currentDate);
    await addItem(p, "Болт М6", 3); await addItem(p, "Мотор-колесо", 2); await addItem(p, "Куртка рабочая", 1);
    await p.click('#body-parts tr[data-key="code::111"] .chk-toggle'); await p.waitForTimeout(100);   // болт уже учтён
    await p.evaluate(() => selectTicket(null));
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    const b = await p.evaluate(() => currentDate);
    await addItem(p, "Мотор-колесо", 1);
    const menu = async (key, act) => {
      await p.click(`#ticketCards .t-card[data-key="${key}"] .t-menu-btn`);
      await p.click(`#ticketCards .t-card[data-key="${key}"] .t-act[data-act="${act}"]`); await p.waitForTimeout(150);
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
    await p.click('#body-parts .code-text[data-code="333"]'); await p.waitForTimeout(100);
    eq(await mark(), ["333"], "подсветка после копирования");
    await p.waitForTimeout(700); eq(await mark(), ["333"], "подсветка не гаснет сама");
    await p.click('#body-parts .code-text[data-code="222"]'); await p.waitForTimeout(100);
    eq(await mark(), ["222"], "другой код — подсветка переходит");
    await p.click("#ticketList", { position: { x: 5, y: 5 } }).catch(() => p.mouse.click(5, 300)); await p.waitForTimeout(100);
    eq(await mark(), [], "нажатие в другом месте — подсветка снята");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заявки: номер и порядок — по дате (задним числом встаёт на своё место)"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    const today = await p.evaluate(() => currentDate);
    const y = await p.evaluate(() => { const t = new Date(todayStr() + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); });
    await p.evaluate(() => selectTicket(null));
    await p.click("#ticketNewBtn"); await p.fill("#newTicketDate", y); await p.waitForTimeout(100);
    assert((await p.textContent("#newTicketText")).includes("№ 1 "), "задним числом — № 1: " + await p.textContent("#newTicketText"));
    await p.click("#newTicketYes"); await p.waitForTimeout(200);
    eq(await p.evaluate(() => ticketNumberMap()), { [y]: 1, [today]: 2 }, "номера по дате");
    eq(await p.$$eval("#ticketCards .t-card", (a) => a.map((c) => c.dataset.key)), [today, y], "сверху — сегодняшняя");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "синхронизация: правки двух устройств сливаются по позициям"() {
    const s = seededServer();
    const d1 = await device(s), d2 = await device(s);
    const a = await d1.open("/uchet/"); await sync(a);
    await a.click("#ticketNewBtn"); await a.click("#newTicketYes"); await a.waitForTimeout(200);
    const key = await a.evaluate(() => currentDate);
    await addItem(a, "Болт М6", 1); await sync(a);
    const b = await d2.open("/uchet/"); await sync(b);
    await b.click("#ticketCards .t-card"); await b.waitForTimeout(200);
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

  async "две вкладки одного устройства видят правки друг друга"() {
    const s = seededServer(), d = await device(s);
    const a = await d.open("/uchet/"); await sync(a);
    await a.click("#ticketNewBtn"); await a.click("#newTicketYes"); await a.waitForTimeout(200);
    const key = await a.evaluate(() => currentDate);
    const b = await d.open("/uchet/"); await b.click("#ticketCards .t-card"); await b.waitForTimeout(200);
    await addItem(b, "Болт М6", 1); await addItem(a, "Куртка рабочая", 1); await addItem(b, "Мотор-колесо", 1);
    await a.waitForTimeout(200);
    eq(await names(a, key), ["Болт М6", "Куртка рабочая", "Мотор-колесо"], "вкладка А");
    eq(await a.$$eval("#body-parts tr[data-index]", (t) => t.length), 3, "строки на экране вкладки А");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "вкладки и фильтры «Склада» и «1С»"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    const rows = (id) => p.$$eval(`#${id} tr[data-index]`, (t) => t.length);
    const pick = async (panel, title, cat) => { await p.click("#" + title); await p.click(`#${panel} [data-cat="${cat}"][data-model="all"]`); await p.waitForTimeout(100); };
    await p.click("#tabWarehouseBtn"); await p.waitForTimeout(150);
    await pick("whFilterPanel", "whTitle", "all"); eq(await rows("wh-body-parts"), 4, "склад: все");
    await pick("whFilterPanel", "whTitle", "cloth"); eq(await rows("wh-body-parts"), 1, "склад: одежда");
    await pick("whFilterPanel", "whTitle", "tool"); eq(await rows("wh-body-parts"), 1, "склад: инструменты");
    await p.click("#tabOneCBtn"); await p.waitForTimeout(150);
    await pick("ocFilterPanel", "ocTitle", "all"); eq(await rows("oc-body-parts"), 4, "1С: все");
    await p.click("#ocTitle"); await p.click("#ocStockToggle"); await p.fill("#ocFilterQty", "10"); await p.waitForTimeout(150);
    eq(await rows("oc-body-parts"), 2, "1С: остаток < 10");
    eq(await p.evaluate(() => location.hash), "#onec", "вкладка в адресе");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "инвентаризация: создание, факт, сортировка, заявка на списание"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabInvBtn"); await p.waitForTimeout(150);
    await p.click("#invNewBtn"); await p.click("#invNewYes"); await p.waitForTimeout(200);
    const shown = () => p.$$eval("#inv-body-parts tr .main-name", (a) => a.map((x) => x.textContent));
    eq((await shown()).length, 4, "снимок 1С");
    const fact = async (i, v) => { const el = await p.$(`#inv-body-parts tr[data-index="${i}"] .inv-input`); await el.fill(String(v)); await el.press("Tab"); };
    await fact(0, 2); await fact(1, 40);   // болтов меньше, курток больше
    await p.click('th.inv-sort[data-col="fact"]'); await p.waitForTimeout(100);
    eq((await shown())[0], "Куртка рабочая", "сортировка по «Склад» по убыванию");
    await fact(2, 12);
    eq(await p.evaluate(() => invSelected().fact), { 0: 2, 1: 40, 2: 12 }, "ввод при сортировке попал в свою позицию");
    await p.fill("#invAddName", "Болт М6"); await p.waitForTimeout(100);
    eq(await p.$eval("#invAddSuggestBox .suggest-oc-qty", (e) => e.textContent), "5", "в подсказке — остаток 1С");
    await p.fill("#invAddQty", "1"); await p.click("#invAddBtn"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => invSelected().fact[0]), 3, "найденное прибавляется");
    await p.click("#invTotalBtn"); await p.click("#invToTicketBtn"); await p.waitForTimeout(200);
    const t = await p.evaluate(() => { const k = ticketKeys().pop(), e = dataByDate[k]; return { note: e.note, counts: e.counts }; });
    eq(t, { note: "Списание инвента", counts: { "code::111": 2 } }, "заявка на списание");
    await sync(p);
    eq(Object.keys(s.kv("potreblenie_inventory_v1")).length, 1, "инвентаризация на сервере");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "сменщик: только учёт, одна заявка в день"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name })), consumables: [] });
    const d = await device(s, { login: "sklad", role: "shift" }), p = await d.open("/uchet/#onec"); await sync(p);
    eq(await p.isVisible("#tabsStrip"), false, "строки вкладок нет");
    eq(await p.isVisible("#viewOneC"), false, "«1С» не открывается по адресу");
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    await addItem(p, "Болт М6", 2);
    await p.evaluate(() => selectTicket(null)); await p.click("#ticketNewBtn"); await p.waitForTimeout(200);
    eq(await p.evaluate(() => ticketKeys().length), 1, "вторая заявка за день не создаётся");
    eq(await p.$$eval(".t-menu-btn", (a) => a.length), 0, "меню «⋮» нет");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад (вариант Б): узлы у моделей, у позиции — свой узел в каждой модели"() {
    const s = seededServer();
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.push(
      { code: "804YX04-06-0", name: "Винт M4x11", model: "YGW 5.0", qty: 0, cat: "scooter", kind: "cons" },
      { code: "164ZD50-01-0", name: "Внешняя водонепроницаемая станция", model: "YGW 5.0", qty: 0, cat: "scooter", groups: { "YGW 5.0": "Контроллер" } },
      { code: "817YX12-01-0", name: "Гайка M12", model: "YGW 5.0", model2: "YGW 4.0", qty: 0, cat: "scooter", groups: { "YGW 5.0": "Ступица", "YGW 4.0": "Мотор" } });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.click("#whTitle"); await p.click('#whFilterPanel [data-cat="scooter"][data-model="YGW 5.0"]'); await p.waitForTimeout(150);
    eq(await p.isVisible("#whGroupBtn"), true, "у 5.0 — кнопка узлов");
    const names = () => p.$$eval("#wh-body-parts tr[data-index] .main-name", (a) => a.map((x) => x.textContent));
    await p.click("#whGroupBtn"); await p.click('#whGroupPanel [data-group="Контроллер"]'); await p.waitForTimeout(100);
    eq(await names(), ["Внешняя водонепроницаемая станция"], "узел «Контроллер»");
    eq(await p.textContent("#whGroupBtn"), "Контроллер", "название узла на кнопке");
    eq(await p.$$eval("#whKindSwitch", (a) => a.length), 0, "«Детали | Расходники» в варианте Б нет");
    await p.click("#whGroupBtn"); await p.waitForTimeout(100);
    eq(await p.$$eval('#whGroupPanel [data-group="Прочее"]', (a) => a.length), 1, "есть узел «Прочее»");
    await p.click('#whGroupPanel [data-group="none"]'); await p.waitForTimeout(100);
    eq(await names(), ["Мотор-колесо", "Винт M4x11"], "без узла (пока такие есть)");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333")));
    eq(await p.$$eval("#whEditGroups select", (a) => a.length), 1, "у позиции одной модели — один выбор узла");
    await p.selectOption('#whEditGroups select[data-model="YGW 5.0"]', "Мотор"); await p.click("#whEditSave"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").groups), { "YGW 5.0": "Мотор" }, "узел в окне правки");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "817YX12-01-0")));
    eq(await p.$$eval("#whEditGroups select", (a) => a.map((x) => x.dataset.model + ":" + x.value)), ["YGW 4.0:Мотор", "YGW 5.0:Ступица"], "у общей позиции — узел для каждой модели");
    await p.selectOption('#whEditGroups select[data-model="YGW 4.0"]', "Метизы"); await p.click("#whEditSave"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "817YX12-01-0").groups), { "YGW 5.0": "Ступица", "YGW 4.0": "Метизы" }, "узлы двух моделей сохранены");
    await p.click("#whTitle"); await p.click('#whFilterPanel [data-cat="scooter"][data-model="YGW 4.0"]'); await p.waitForTimeout(100);
    eq(await p.isVisible("#whGroupBtn"), true, "у 4.0 — свои узлы");
    await p.click("#whGroupBtn"); await p.click('#whGroupPanel [data-group="Метизы"]'); await p.waitForTimeout(100);
    eq(await names(), ["Гайка M12"], "в 4.0 позиция — в своём узле");
    // правка списка узлов (hleb): переименовать, порядок, добавить, удалить пустой
    await p.click("#whGroupEditBtn"); await p.waitForTimeout(100);
    const ge = () => p.$$eval("#whGroupEditPanel .wge-row[data-i] .wge-name", (a) => a.map((x) => x.value));
    eq((await ge()).slice(0, 3), ["АКБ", "Биты", "Задняя вилка"], "список узлов 4.0 в окне правки");
    eq(await p.$eval('#whGroupEditPanel .wge-row[data-i="3"] .wge-del', (b) => b.disabled), true, "узел с позициями удалить нельзя");
    await p.fill('#whGroupEditPanel .wge-row[data-i="3"] .wge-name', "Крепёж"); await p.press('#whGroupEditPanel .wge-row[data-i="3"] .wge-name', "Enter"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => [warehouse.parts.find((x) => x.code === "817YX12-01-0").groups["YGW 4.0"], whFilter.group, warehouse.groupLists["YGW 4.0"][3]]), ["Крепёж", "Крепёж", "Крепёж"], "переименование — у позиций и в фильтре");
    eq(await p.textContent("#whGroupBtn"), "Крепёж", "на кнопке — новое название");
    await p.click('#whGroupEditPanel .wge-move[data-i="3"][data-d="-1"]'); await p.waitForTimeout(100);
    eq((await ge()).slice(2, 4), ["Крепёж", "Задняя вилка"], "узел поднят выше");
    await p.fill("#wgeNew", "Колёса"); await p.click("#wgeAdd"); await p.waitForTimeout(100);
    eq((await ge()).slice(-2), ["Колёса", "Прочее"], "новый узел — перед «Прочее»");
    await p.fill("#wgeNew", "колёса"); await p.click("#wgeAdd"); await p.waitForTimeout(100);
    eq((await ge()).filter((x) => x === "Колёса").length, 1, "повтор не добавляется");
    const last = (await ge()).length - 2;
    eq(await p.$eval(`#whGroupEditPanel .wge-row[data-i="${last}"] .wge-del`, (b) => b.disabled), false, "пустой узел можно удалить");
    await p.click(`#whGroupEditPanel .wge-row[data-i="${last}"] .wge-del`); await p.waitForTimeout(100);
    eq((await ge()).includes("Колёса"), false, "узел удалён");
    await p.click("#whUndoBtn"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => warehouse.groupLists["YGW 4.0"].includes("Колёса")), true, "удаление узла отменяется");
    await p.click("#whGroupBtn"); await p.click("#whTitle"); await p.waitForTimeout(100);
    eq([await p.isVisible("#whGroupPanel"), await p.isVisible("#whFilterPanel")], [false, true], "открыли категории — список узлов закрылся");
    await p.click("#whGroupBtn"); await p.waitForTimeout(100);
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
    eq(await p.$$eval("#ocImportOverlay .field-label", (a) => a.map((e) => e.textContent)),
      ["Склад «Ферма» — мой (обновит остатки в 1С)", "Склад «Бестужевская» (сохранится отдельно)", "Склад «ЦС» — Центральный (сохранится отдельно)"], "три склада");
    eq(await p.isVisible("#ocImportHint"), false, "пояснений нет");
    // только Бестужевская — без «Фермы»
    await p.setInputFiles("#ocImportFileBest", file([["B1", "Болт", 5], ["B2", "Гайка", 0]]));
    await p.waitForFunction(() => /Файл прочитан/.test(document.getElementById("ocImportFileBestInfo").textContent));
    eq(await p.evaluate(() => bestStock), null, "при выборе файла ещё не сохранено");
    await p.click("#ocImportRun"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => bestStock.rows.map((r) => r.code + ":" + r.qty)), ["B1:5", "B2:0"], "Бестужевская сохранена отдельно");
    // только ЦС
    await p.click("#ocImportBtn");
    eq(await p.textContent("#ocImportFileBestInfo").then((t) => /Загружено 2 позиций/.test(t)), true, "видно, что Бестужевская загружена");
    await p.setInputFiles("#ocImportFileCs", file([["C1", "Шайба", 7]]));
    await p.waitForFunction(() => /Файл прочитан/.test(document.getElementById("ocImportFileCsInfo").textContent));
    await p.click("#ocImportRun"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => csStock.rows.map((r) => r.code + ":" + r.qty)), ["C1:7"], "ЦС сохранён");
    await sync(p);
    eq(kv("potreblenie_best_stock_v1").rows.length, 2, "Бестужевская на сервере");
    eq(kv("potreblenie_cs_stock_v1").rows.map((r) => r.code), ["C1"], "ЦС на сервере");
    eq(JSON.stringify(kv("potreblenie_onec_v1")), onec0, "1С («Ферма») не тронута");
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
    await p.click("#ocImportBtn"); await p.click("#ocCompareBtn"); await p.waitForTimeout(150);
    eq(await p.$$eval("#ocCompareOverlay .cmp-table th", (a) => a.map((e) => e.textContent)), ["Код", "Наименование", "Ферма ↑", "Бестуж", "ЦС", ""], "столбцы как в наброске");
    const row = (code) => p.$$eval("#ocCompareList tr", (a, c) => { const tr = a.find((t) => t.cells[0].textContent === c); return tr ? Array.from(tr.cells).slice(0, 5).map((td) => (td.firstChild ? td.firstChild.textContent : "").trim()) : null; }, code);
    eq(await row("763KG50-01-0"), ["763KG50-01-0", "Боковой светоотр. (оранжевый)", "907", "50", "5000"], "три склада в строке");
    eq(await row("T1"), ["T1", "Отвертка крестовая", "3", "—", "—"], "нет на других складах — прочерк");
    const firstCodes = () => p.$$eval("#ocCompareList tr", (a) => a.map((t) => t.cells[0].textContent));
    const asc = await firstCodes();
    eq(asc[asc.length - 1], "763KG50-01-0", "по умолчанию — от меньшего к большему, 907 внизу");
    await p.click("#ocCompareSortMine"); await p.waitForTimeout(100);
    eq((await firstCodes())[0], "763KG50-01-0", "нажатие на «Ферма» — от большего к меньшему");
    eq(await p.textContent("#ocCompareSortArrow"), "↓", "стрелка");
    await p.click("#ocCompareSortMine"); await p.waitForTimeout(100);
    eq(await firstCodes(), asc, "ещё раз — снова от меньшего");
    await p.fill("#ocCompareLimit", "10"); await p.waitForTimeout(100);
    eq(await row("763KG50-01-0"), null, "Остаток < 10 — 907 скрыта");
    eq(await row("S9") !== null && await row("T1") !== null, true, "3 и 5 — видны");
    await p.click("#ocCompareCatBtn"); await p.click('#ocCompareCatPanel [data-cat="scooter"][data-model=""]'); await p.click('#ocCompareCatPanel [data-cat="scooter"][data-model="9Bot"]'); await p.waitForTimeout(100);
    eq(await p.textContent("#ocCompareCatTitle"), "Самокаты · 9Bot", "кнопка показывает категорию");
    eq(await p.$$eval("#ocCompareList tr", (a) => a.map((t) => t.cells[0].textContent)), ["S9"], "только 9Bot с остатком < 10");
    eq(await p.$$eval("#ocCompareClose, #ocCompareCopy, #ocComparePrint", (a) => a.length), 0, "нет кнопок Закрыть/Копировать/Печать");
    p.removeAllListeners("dialog"); p.once("dialog", (dl) => dl.dismiss()); await p.mouse.click(3, 3); await p.waitForTimeout(100);
    eq(await p.isVisible("#ocCompareList"), true, "мимо окна + «Отмена» — окно остаётся");
    await p.click("#ocCompareList .cmp-add"); await p.waitForTimeout(100);
    eq(await p.evaluate(() => transferList.map((t) => t.code + ":" + t.other)), ["S9:12"], "«+» — в перемещение с остатком Бестужевской");
    eq(await p.evaluate(() => { renderTransferList(); return Array.from(document.querySelectorAll("#ocTransferList .cmp-cell")).map((c) => c.textContent.replace(/\s+/g, " ").trim()); }),
      await p.evaluate(() => ["Ферма " + transferList[0].mine, "Бестуж. 12", "ЦС —"]), "в перемещении — Ферма / Бестуж / ЦС (на ЦС нет — «—»)");
    eq(await p.evaluate(() => { transferList.push({ code: "763KG50-01-0", name: "x", model: "", mine: 0, other: 0 }); renderTransferList(); const t = transferList.pop(); renderTransferList(); return [t.other, t.cs]; }), [50, 5000], "остаток ЦС подставляется");
    await p.click("#ocCompareCatBtn"); await p.click('#ocCompareCatPanel [data-cat="all"]'); await p.fill("#ocCompareLimit", ""); await p.fill("#ocCompareSearch", "светоотр"); await p.waitForTimeout(100);
    eq(await p.$$eval("#ocCompareList tr", (a) => a.map((t) => t.cells[0].textContent)), ["763KG50-01-0"], "поиск");
    p.on("dialog", (dl) => dl.accept()); await p.mouse.click(3, 3); await p.waitForTimeout(100);
    eq(await p.isVisible("#ocCompareList"), false, "мимо окна + «ОК» — окно закрыто");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "подсказки: совпадение по коду выше совпадений по названию"() {
    const s = seededServer();
    // много деталей 9Bot с годами «21-25» в названии — запрос «25.21» совпадает с ними по словам
    const wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts;
    for (let i = 1; i <= 15; i++) wh.push({ code: "AB.16.02.00.39" + String(i).padStart(2, "0"), name: `Деталь ${i} 21-25`, model: "9Bot", qty: 0 });
    wh.push({ code: "AB.50.0025.21", name: "Втулка-коннектор тормоза(22)", model: "9Bot", qty: 0 });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    const first = async (q) => { await p.fill("#newItemName", q); await p.waitForTimeout(100); return p.$eval("#addSuggestBox .suggest-item .code", (e) => e.textContent); };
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
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    await p.fill("#newItemName", "ролик"); await p.waitForTimeout(100);
    eq(await p.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent)), ["R2", "R4", "R1", "R3"], "сначала с остатком и без пары в 1С, нулевые — в конце");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "🔧 модели в подсказках учёта: выключенная модель не подсказывается, настройка уходит на сервер"() {
    const s = seededServer();
    const wh = s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts;
    wh.push({ code: "M4", name: "Ролик А", model: "YGW 4.0", qty: 0 }, { code: "M9", name: "Ролик Б", model: "9Bot", qty: 0 },
      { code: "M49", name: "Ролик В", model: "YGW 4.0", model2: "9Bot", qty: 0 }, { code: "M0", name: "Ролик Г", model: "", qty: 0 });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    eq(await p.isVisible("#modelsBtn"), true, "у hleb кнопка есть");
    const codes = async () => { await p.fill("#newItemName", "ролик"); await p.waitForTimeout(100);
      return p.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent).sort()); };
    eq(await codes(), ["M0", "M4", "M49", "M9"], "все модели включены");
    await p.fill("#newItemName", ""); await p.waitForTimeout(100);
    await p.click("#modelsBtn");
    eq(await p.$$eval("#modelsPop .sw", (a) => a.map((e) => e.dataset.model + ":" + e.checked)), ["YGW 4.0:true", "YGW 5.0:true", "9Bot:true"], "три переключателя");
    await p.click('#modelsPop .sw[data-model="9Bot"]');
    await p.keyboard.press("Escape");
    eq(await codes(), ["M0", "M4", "M49"], "9Bot выключен: только у 9Bot пропала, у 4.0+9Bot и без модели — есть");
    await sync(p);
    eq(s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.offModels, ["9Bot"], "настройка на сервере");
    const d2 = await device(s, { login: "ivan", role: "user" }), p2 = await d2.open("/uchet/"); await sync(p2);
    eq(await p2.evaluate(() => document.getElementById("modelsWrap").hidden), true, "у других кнопки нет");
    eq(d.errors.concat(d2.errors), [], "ошибки страницы"); await d.close(); await d2.close();
    // сменщик: своя кнопка и своя настройка (на его устройстве), настройка hleb на него не действует
    const s3 = seededServer();
    s3.seed("potreblenie_catalog_v1", { parts: [{ code: "M4", name: "Ролик А", model: "YGW 4.0" }, { code: "M9", name: "Ролик Б", model: "9Bot" },
      { code: "M49", name: "Ролик В", model: "YGW 4.0", model2: "9Bot" }], consumables: [] });
    const d3 = await device(s3, { login: "sklad", role: "shift" });
    let p3 = await d3.open("/uchet/"); await sync(p3);
    await p3.click("#ticketNewBtn"); await p3.click("#newTicketYes"); await p3.waitForTimeout(200);
    const codes3 = async () => { await p3.fill("#newItemName", "ролик"); await p3.waitForTimeout(100);
      const r = await p3.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent).sort());
      await p3.fill("#newItemName", ""); await p3.waitForTimeout(100); return r; };
    eq(await codes3(), ["M4", "M49", "M9"], "у сменщика всё включено");
    eq(await p3.isVisible("#modelsBtn"), true, "у сменщика кнопка есть");
    await p3.click("#modelsBtn"); await p3.click('#modelsPop .sw[data-model="9Bot"]'); await p3.keyboard.press("Escape");
    eq(await codes3(), ["M4", "M49"], "сменщик выключил 9Bot");
    await p3.reload(); await p3.waitForTimeout(400);
    eq(await codes3(), ["M4", "M49"], "после перезагрузки настройка осталась");
    eq(d3.errors, [], "ошибки страницы у сменщика"); await d3.close();
  },

  async "фото деталей: строка в две строки у hleb и ремонтника, загрузка в окне правки"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    s.db.files["cat5/333.jpg"] = png; s.db.files["cat5/333b.jpg"] = png;
    Object.assign(s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.find((x) => x.code === "333"), { photo: "cat5/333.jpg", photo2: "cat5/333b.jpg" });
    const d = await device(s, { width: 390, height: 760, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.tap("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await p.waitForTimeout(300);
    eq(await p.$$eval("#viewWarehouse thead th", (a) => a.map((x) => x.textContent.trim())), ["", "1С ↕"], "шапка — только «1С»");
    eq(await p.$$eval("#wh-body-parts tr.has-photo", (a) => a.length), 1, "строка с фото одна");
    eq(await p.$$eval("#wh-body-parts tr:not(.wh-ph-row)", (a) => a.length), 0, "без фото — тоже карточки");
    eq(await p.$eval("tr.has-photo .wh-ph-code", (e) => e.textContent), "333", "код сверху");
    eq(await p.$eval("tr.has-photo .wh-ph-qty", (e) => e.textContent), "12", "остаток 1С сверху");
    eq(await p.$$eval("tr.has-photo .wh-ph-img img", (a) => a.map((i) => /^blob:/.test(i.src))), [true, true], "обе картинки загрузились");
    const h = await p.$eval("tr.has-photo", (e) => e.getBoundingClientRect().height), h0 = await p.$eval("#wh-body-parts tr:not(.has-photo)", (e) => e.getBoundingClientRect().height);
    assert(h > h0 * 1.3, `карточка с фото выше карточки без фото (${h} / ${h0})`);
    await p.tap("tr.has-photo .wh-ph-img"); await p.waitForTimeout(300);
    eq(await p.isVisible("#photoView img"), true, "фото на весь экран"); await p.tap("#photoView");
    eq(await p.evaluate(() => selectedWH.parts.size), 0, "нажатие на фото строку не отмечает");
    // окно правки: убрать фото, загрузить своё
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await p.waitForTimeout(200);
    eq(await p.isVisible('.wh-edit-photo[data-slot="0"] .wh-edit-photo-prev'), true, "в окне правки — фото 1");
    eq(await p.isVisible('.wh-edit-photo[data-slot="1"] .wh-edit-photo-prev'), true, "и фото 2");
    await p.tap('.wh-edit-photo[data-slot="0"] .wep-del'); await p.tap("#whEditSave"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => { const it = warehouse.parts.find((x) => x.code === "333"); return [it.photo, it.photo2]; }), ["cat5/333b.jpg", undefined], "убрали первое — второе стало первым");
    eq(await p.$$eval("tr.has-photo .wh-ph-img", (a) => a.length), 1, "в строке одно фото");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await p.waitForTimeout(150);
    await p.tap('.wh-edit-photo[data-slot="0"] .wep-del'); await p.tap("#whEditSave"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").photo), undefined, "фото убрано");
    eq(await p.$$eval("#wh-body-parts tr.has-photo", (a) => a.length), 0, "фото в карточке больше нет");
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "111"))); await p.waitForTimeout(150);
    await p.setInputFiles('.wh-edit-photo[data-slot="1"] input[type=file]', { name: "болт.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(ROOT, "icon-192.png")) });
    await p.waitForTimeout(600);
    eq(await p.textContent('.wh-edit-photo[data-slot="1"] .wep-add'), "Заменить", "загружено — «Заменить»");
    await p.tap("#whEditSave"); await p.waitForTimeout(150);
    const ph = await p.evaluate(() => warehouse.parts.find((x) => x.code === "111").photo);
    assert(/^wh\/.+\.jpg$/.test(ph || ""), "путь своего фото: " + ph);
    assert(/^data:image\/jpeg/.test(s.db.files[ph] || ""), "своё фото — JPEG в хранилище");
    // ремонтник: фото из каталога
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty, wh: true, ...(x.code === "333" ? { photo: "cat5/333.jpg", photo2: "cat5/333b.jpg" } : {}) })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true }), z = await r.open("/zakaz/");
    await z.waitForTimeout(300); await z.tap("#zkTabStock"); await z.waitForTimeout(400);
    eq(await z.$$eval("#zkStockBody tr.has-photo", (a) => a.length), 1, "у ремонтника строка с фото");
    eq(await z.$$eval("#zkStockBody tr:not(.zk-ph-row)", (a) => a.length), 0, "у ремонтника без фото — тоже карточки");
    eq(await z.$$eval("tr.has-photo .zk-ph-img img", (a) => a.map((i) => /^blob:/.test(i.src))), [true, true], "у ремонтника обе картинки загрузились");
    await z.tap("tr.has-photo .zk-ph-img"); await z.waitForTimeout(300);
    eq(await z.isVisible("#photoView img"), true, "у ремонтника фото на весь экран");
    eq(d.errors.concat(r.errors), [], "ошибки страницы"); await d.close(); await r.close();
  },

  async "ключевые слова позиции склада: правка hleb, поиск везде"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    await p.click("#tabWarehouseBtn"); await p.waitForTimeout(150);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333")));
    eq(await p.isVisible("#whEditKeys"), true, "поле видно hleb");
    await p.fill("#whEditKeys", " шина,покрышка ,, резина  передняя, Шина"); await p.click("#whEditSave"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").keys), "шина, покрышка, резина передняя", "слова сохранены без повторов");
    const first = async (input, box, q) => { await p.fill(input, q); await p.waitForTimeout(100); return p.$$eval(box + " .suggest-item .code", (a) => a.map((e) => e.textContent)); };
    await sync(p); await p.waitForTimeout(300);
    await p.click("#tabConsumptionBtn"); await p.waitForSelector("#newItemName", { state: "visible", timeout: 3000 });
    eq(await first("#newItemName", "#addSuggestBox", "покрыш"), ["333"], "подсказка «Учёта» по слову");
    eq(await first("#newItemName", "#addSuggestBox", "резина пер"), ["333"], "по фразе");
    eq(await first("#newItemName", "#addSuggestBox", "шина колесо"), ["333"], "слово + название");
    eq(await first("#newItemName", "#addSuggestBox", "резина болт"), [], "слова из разных позиций не смешиваются");
    await p.fill("#newItemName", "");
    await p.click("#tabOneCBtn"); await p.waitForTimeout(150);
    const ocHits = await p.evaluate(() => { const i = document.getElementById("ocSearchInput"); i.value = "шина"; i.dispatchEvent(new Event("input"));
      return Array.from(document.querySelectorAll("#oc-body-parts tr.row-match")).map((t) => onec.parts[+t.dataset.index].code); });
    eq(ocHits, ["333"], "поиск по «1С» — через позицию склада");
    await sync(p);
    eq(s.kv("potreblenie_warehouse_v1").parts.find((x) => x.code === "333").keys, "шина, покрышка, резина передняя", "на сервере");
    // каталог для сменщика и ремонтников собирает сервер — здесь подкладываем как он
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, ocqty: x.qty, ...(x.code === "333" ? { keys: "шина, покрышка" } : {}) })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair" }), z = await r.open("/zakaz/"); await z.waitForTimeout(200);
    await z.click("#zkNewBtn"); await z.waitForTimeout(200);
    await z.fill("#newItemName", "шина"); await z.waitForTimeout(100);
    eq(await z.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent)), ["333"], "подсказка ремонтника");
    const sh = await device(s, { login: "sklad", role: "shift" }), q = await sh.open("/uchet/"); await sync(q);
    await q.click("#ticketNewBtn"); await q.click("#newTicketYes"); await q.waitForTimeout(200);
    await q.fill("#newItemName", "покрышка"); await q.waitForTimeout(100);
    eq(await q.$$eval("#addSuggestBox .suggest-item .code", (a) => a.map((e) => e.textContent)), ["333"], "подсказка сменщика");
    eq(d.errors.concat(r.errors, sh.errors), [], "ошибки страницы"); await d.close(); await r.close(); await sh.close();
  },

  async "аккаунты: hleb создаёт ремонтника, меняет имя и пароль, отключает"() {
    const s = seededServer(), d = await device(s, { width: 390, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.tap("#profileBtn"); await p.waitForTimeout(100);
    await p.tap("#accountsOpenBtn"); await p.waitForTimeout(200);
    const creds = () => p.$$eval("#accList .acc-cred", (a) => a.map((x) => x.textContent));
    eq((await creds()).includes("ivan / ivan123"), true, "логин / пароль в списке");
    eq(await p.isVisible("#accNewForm"), false, "форма нового аккаунта свёрнута");
    await p.tap("#accNewToggle"); await p.waitForTimeout(100);
    await p.fill('#accNewForm [name="login"]', "Lev"); await p.fill('#accNewForm [name="password"]', "Lev123"); await p.fill('#accNewForm [name="name"]', "Лев");
    await p.tap('#accNewTitle [data-model="Электронщик"]');
    await p.tap('#accNewForm [type="submit"]'); await p.waitForTimeout(200);
    eq(s.db.profiles.find((x) => x.login === "lev").title, "Электронщик", "должность при создании");
    await p.selectOption('#accList .acc-row[data-login="lev"] [data-title]', "Мувер"); await p.waitForTimeout(200);
    eq(s.db.profiles.find((x) => x.login === "lev").title, "Мувер", "смена должности");
    eq((await creds()).includes("lev / lev123"), true, "создан, пароль строчными");
    eq(await p.isVisible("#accNewForm"), false, "после создания форма свёрнута");
    p.removeAllListeners("dialog");
    const row = '#accList .acc-row[data-login="lev"]';
    p.once("dialog", (dl) => dl.accept("Лев Толстой")); await p.tap(row + ' [data-act="name"]'); await p.waitForTimeout(200);
    p.once("dialog", (dl) => dl.accept("Новый1")); await p.tap(row + ' [data-act="pass"]'); await p.waitForTimeout(200);
    p.once("dialog", (dl) => dl.accept()); await p.tap(row + ' .acc-switch:has([data-enabled])'); await p.waitForTimeout(200);
    eq([await p.textContent(row + " b"), await p.textContent(row + " .acc-cred"), await p.textContent(row + " .acc-role")], ["Лев Толстой", "lev / новый1", "отключён"], "имя, пароль, отключение");
    eq(await p.$eval("#accList .acc-row:last-child", (r) => r.dataset.login), "lev", "выключенный — внизу списка");
    eq(await p.$$eval('#accList .acc-row[data-login="hleb"] [data-act]', (a) => a.length), 0, "свой и не ремонтников аккаунт не меняется");
    // «Фото»: запрет — у ремонтника пропадает камера
    await p.tap('#accList .acc-row[data-login="ivan"] .acc-switch'); await p.waitForTimeout(200);
    eq(s.db.profiles.find((x) => x.login === "ivan").photos, false, "фото запрещены");
    eq(await p.$eval('#accList .acc-row[data-login="ivan"] [data-photos]', (c) => c.checked), false, "переключатель выключен");
    const rv = await device(s, { login: "ivan", role: "repair" }), z = await rv.open("/zakaz/"); await z.waitForTimeout(300);
    await z.click("#zkNewBtn"); await z.waitForTimeout(300);
    eq(await z.$$eval("#zkCamBtn", (a) => a.length), 0, "у ремонтника нет кнопки фото");
    eq(await z.isVisible("#zkSendBtn"), true, "«отправить» на месте");
    await rv.close();
    eq(await p.evaluate(() => document.documentElement.classList.contains("modal-lock")), true, "фон под окном не прокручивается");
    eq(await p.$$eval("#accLinks .acc-link-u", (a) => a.map((x) => x.textContent.replace(/^https?:\/\/[^/]+/, ""))), ["/zakaz/", "/nomera/", "/"], "ссылки на приложения");
    await p.tap("#accLinks [data-copy]"); await p.waitForTimeout(200);
    eq(await p.textContent("#accLinks [data-copy]"), "✓ Скопировано", "копирование ссылки");
    await p.tap("#accCloseTop"); await p.waitForTimeout(100);
    eq(await p.isVisible("#accountsOverlay .modal-box"), false, "✕ вверху закрывает");
    const b = await device(s, { login: "boss", role: "boss" }), q = await b.open("/uchet/"); await q.click("#profileBtn");
    eq(await q.isVisible("#accountsOpenBtn"), false, "у других нет «Аккаунтов»");
    eq(d.errors.concat(b.errors), [], "ошибки страницы"); await d.close(); await b.close();
  },

  async "шапка помещается на телефоне и ПК"() {
    const s = seededServer();
    for (const width of [360, 390, 1280]) {
      const d = await device(s, { width, height: 700 }), p = await d.open("/uchet/");
      const r = await p.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect();
        return { over: document.documentElement.scrollWidth - innerWidth, gap: box("profileBtn").left - box("tabsStrip").right, ordShown: !document.getElementById("tabOrdersBtn").hidden,
          pairs: [box("tabConsumptionBtn").width + box("tabOrdersBtn").width, box("tabWarehouseBtn").width + box("tabOneCBtn").width], half: box("tabWarehouseBtn").width === box("tabOneCBtn").width };
      });
      assert(r.over <= 0, `ширина ${width}: страница шире экрана на ${r.over}`);
      assert(r.gap >= 0, `ширина ${width}: вкладки наезжают на профиль (${r.gap})`);
      assert(r.half, `ширина ${width}: половинки «Склад | 1С» разной ширины`);
      assert(r.ordShown, `ширина ${width}: у hleb нет вкладки «Заказы»`);
      assert(r.pairs[0] === r.pairs[1], `ширина ${width}: «Учёт | Заказы» и «Склад | 1С» разной ширины (${r.pairs})`);
      await d.close();
    }
  },

  async "заказы ремонтника: набор, отправка, сборка у hleb, перенос в учёт"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true });
    const u = await r.open("/uchet/"); await u.waitForTimeout(300);
    assert(u.url().includes("/zakaz/"), "ремонтника из учёта уводит в его заявки");
    const p = await r.open("/zakaz/"); await p.waitForTimeout(200);
    await p.tap("#zkNewBtn"); await p.waitForTimeout(200);
    await p.fill("#newItemName", "болт"); await p.waitForTimeout(100);
    eq(await p.$eval("#addSuggestBox .suggest-item .suggest-oc-qty", (e) => e.textContent), "5", "в подсказке остаток 1С");
    await p.tap("#addSuggestBox .suggest-item"); await p.fill("#newItemQty", "3"); await p.tap("#addItemBtn");
    await p.tap('#zkModel [data-model="YGW 4.0"]'); await p.fill("#newItemName", "колесо"); await p.waitForTimeout(100);
    eq(await p.$$eval("#addSuggestBox .suggest-item", (a) => a.length), 0, "фильтр 4.0: мотор-колеса 5.0 нет");
    await p.tap('#zkModel [data-model="YGW 5.0"]'); await p.waitForTimeout(100);
    await p.tap("#addSuggestBox .suggest-item"); await p.tap("#addItemBtn");
    await p.tap('#zkModel [data-model=""]');
    await p.fill("#newItemName", "Шайба 8"); await p.fill("#newItemQty", "2"); await p.tap("#addItemBtn");
    await p.waitForTimeout(800);
    eq(s.db.parts_orders[0].items, [{ code: "111", name: "Болт М6", qty: 3 }, { code: "333", name: "Мотор-колесо", qty: 1 }, { code: "", name: "Шайба 8", qty: 2 }], "черновик на сервере");
    eq(s.db.parts_orders[0].sent_at, null, "до «Отправить» hleb заявку не видит");
    await p.tap("#zkSendBtn"); await p.waitForTimeout(200);
    assert(s.db.parts_orders[0].sent_at, "отправлена");
    // после отправки, пока нет статуса, ещё можно поправить
    await p.fill("#zkBody tr[data-i=\"2\"] .zk-qty", "4"); await p.press("#zkBody tr[data-i=\"2\"] .zk-qty", "Tab"); await p.waitForTimeout(800);
    eq(s.db.parts_orders[0].items[2].qty, 4, "правка после отправки");
    // профиль: логин, имя (задаёт hleb), своё фото
    await p.tap("#profileBtn");
    eq([await p.textContent("#zkMeLogin"), await p.textContent("#zkMeName")], ["ivan", "Иван"], "логин и имя в профиле");
    await p.setInputFiles("#zkAvatarFile", { name: "я.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(ROOT, "icon-512.png")) });
    await p.waitForTimeout(400);
    assert(/^data:image\/jpeg/.test((s.db.user_avatars[0] || {}).data || ""), "фото сохранено на сервере");
    eq(await p.isVisible("#profileAvatar"), true, "фото на кнопке профиля");
    await p.tap("#zkAccountClose");

    const h = await device(s), q = await h.open("/uchet/"); await sync(q); await q.waitForTimeout(200);
    eq(await q.textContent("#ordBadge"), "1", "у hleb — 1 новый заказ");
    await q.click("#tabOrdersBtn"); await q.waitForTimeout(150);
    eq(await q.textContent("#ordCards .ord-author"), "Иван", "автор — имя ремонтника");
    eq(await q.$$eval("#ordCards img.ord-ava", (a) => a.length), 1, "фото ремонтника на карточке");
    await q.click("#ordCards .t-card"); await q.waitForTimeout(150);
    eq(await q.isDisabled("#ordToTicketBtn"), true, "без статуса в учёт не переносится");
    const iss = q.locator('#ordBody tr[data-i="0"] .ord-iss-input');
    await iss.fill("2"); await iss.press("Tab"); await q.waitForTimeout(150);
    eq(await q.textContent('#ordBody tr[data-i="0"] .ord-ask'), "из 3", "в «Шт» — сколько выдаём, в углу — сколько просили");
    await q.click('#ordBody tr[data-i="1"] .chk-toggle'); await q.waitForTimeout(150);
    eq(s.db.parts_orders[0].hleb_items[1].done, true, "галочка «собрано»");
    eq(s.db.parts_orders[0].status, "picking", "«выдано» у нового заказа — началась сборка");
    // ремонтник правит во время сборки: у hleb список не меняется сам, у ⟳ — «!»
    await p.evaluate(() => loadOrders()); await p.waitForTimeout(100);   // на устройстве статус приходит через Realtime
    eq((await p.textContent("#zkStatus")).trim(), "Собирается", "ремонтник видит сборку");
    const zq = '#zkBody tr[data-i="2"] .zk-qty';
    await p.fill(zq, "5"); await p.press(zq, "Tab"); await p.waitForTimeout(800);
    eq(s.db.parts_orders[0].items[2].qty, 5, "правка во время сборки ушла");
    assert((await p.textContent("#zkFoot")).includes("ждут подтверждения"), "ремонтник видит, что правка ждёт");
    await q.evaluate(() => loadOrders()); await q.waitForTimeout(100);
    eq(await q.inputValue('#ordBody tr[data-i="2"] .ord-iss-input'), "4", "список сборки сам не обновился");
    eq(await q.$eval("#ordRefreshBtn", (b) => b.classList.contains("pending")), true, "«!» у кнопки обновления");
    await q.click("#ordRefreshBtn"); await q.waitForTimeout(100);
    eq(await q.$$eval("#ordChList li", (a) => a.map((x) => x.textContent)), ["~ Шайба 8 — было 4, стало 5"], "окно с изменениями");
    await q.click("#ordChAccept"); await q.waitForTimeout(150);
    eq(s.db.parts_orders[0].hleb_items.map((it) => [it.qty, it.issued]), [[3, 2], [1, undefined], [5, undefined]], "принято, «выдано» сохранилось");
    // убрал деталь — hleb отказывает: список ремонтника возвращается
    await p.tap('#zkBody tr[data-i="1"] .zk-del'); await p.waitForTimeout(150);
    eq(await p.textContent("#zkDelName"), "333 — Мотор-колесо · 1 шт.", "подтверждение удаления: что удаляем");
    await p.mouse.click(5, 5); await p.tap("#zkDelNo"); await p.waitForTimeout(100);
    eq(await p.$$eval("#zkBody tr[data-i]", (a) => a.length), 3, "«Нет» — позиция на месте");
    await p.tap('#zkBody tr[data-i="1"] .zk-del'); await p.waitForTimeout(150); await p.tap("#zkDelYes"); await p.waitForTimeout(800);
    await q.evaluate(() => loadOrders()); await q.click("#ordRefreshBtn"); await q.waitForTimeout(100);
    eq(await q.$$eval("#ordChList li", (a) => a.map((x) => x.textContent)), ["− Мотор-колесо 333 — убрал"], "удаление в окне");
    await q.click("#ordChReject"); await q.waitForTimeout(150);
    eq(s.db.parts_orders[0].items.length, 3, "отказ — список ремонтника вернулся");
    await p.evaluate(() => loadOrders()); await p.waitForTimeout(100);
    eq(await p.$$eval("#zkBody tr[data-i]", (a) => a.length), 3, "ремонтник видит вернувшийся список");
    eq(await q.$$eval('#ordStatusBtns [data-st="partial"]', (a) => a.length), 0, "кнопки «Частично» нет");
    await q.click('#ordStatusBtns [data-st="ready"]'); await q.waitForTimeout(150);
    eq(s.db.parts_orders[0].status, "partial", "«Готово» при недовыдаче — «собрано частично»");
    eq(await q.$eval('#ordStatusBtns [data-st="ready"]', (b) => b.classList.contains("on")), true, "у hleb горит «Готово»");
    await q.fill("#ordCellInput", "7"); await q.press("#ordCellInput", "Enter"); await q.waitForTimeout(150);
    eq(s.db.parts_orders[0].cell, "7", "ячейка на сервере");
    eq(await q.textContent("#ordCards .ord-cell-tag"), "яч. 7", "ячейка на карточке");
    eq(await q.textContent("#ordAccState"), "Не учтено", "ещё не учтено");
    // ремонтник больше не может править
    await p.evaluate(() => { const o = orders[0]; o.status = "new"; o.items[0].qty = 9; saveItems(o); });
    await p.waitForTimeout(300);
    eq(s.db.parts_orders[0].items[0].qty, 3, "сервер не принял правку после статуса");
    await p.waitForTimeout(200);
    eq(await p.textContent("#zkStatus"), "~ Собрано частичноЯчейка 7", "ремонтник видит статус и ячейку");
    eq(await p.isVisible("#zkAddPanel"), false, "строки добавления нет");
    eq(await p.$$eval("#zkBody tr.zk-part", (a) => a.length), 1, "частично выданная деталь — жёлтая");

    // переносятся только отмеченные галочкой
    await q.evaluate(() => { const o = ordSelected(); o.items.forEach((it) => delete it.done); ordRender(); });
    await q.click("#ordCards .t-card"); await q.waitForTimeout(100);
    eq(await q.isDisabled("#ordToTicketBtn"), true, "без галочек перенести нельзя");
    eq(await q.textContent("#ordAccState"), "Отметьте галочкой ✓, что перенести в учёт.", "подсказка про галочки");
    await q.click('#ordBody tr[data-i="0"] .ord-chk'); await q.waitForTimeout(150);
    await q.click('#ordBody tr[data-i="2"] .ord-chk'); await q.waitForTimeout(150);
    await q.click("#ordToTicketBtn"); await q.waitForTimeout(300);
    const key = await q.evaluate(() => ticketKeys().pop());
    eq(key, TODAY(), "заявка на сегодня создана");
    eq(await q.evaluate((k) => dataByDate[k].counts, key), { "code::111": 2, "parts::Шайба 8": 5 }, "в учёте — только отмеченное");
    assert(s.db.parts_orders[0].accounted_at, "отметка «Учтено» на сервере");
    assert((await q.textContent("#ordAccState")).startsWith("✓ Учтено"), "рядом — «Учтено»");
    eq(await q.textContent("#ordToTicketBtn"), "Перенести ещё раз", "можно перенести повторно");
    await q.click("#ordToTicketBtn"); await q.waitForTimeout(300);   // диалог принимается сам
    eq(await q.evaluate((k) => dataByDate[k].counts, key), { "code::111": 4, "parts::Шайба 8": 10 }, "повторный перенос прибавил");
    eq(await q.isDisabled('#ordStatusBtns [data-st="ready"]'), true, "учтённый заказ не правится");
    // второй заказ за день идёт в ту же (последнюю сегодняшнюю) заявку
    s.db.parts_orders.push({ id: "ord2", author: "petr", author_name: "Пётр", items: [{ code: "111", name: "Болт М6", qty: 1, done: true }], status: "ready", created_at: "2026-01-01T00:00:00Z", sent_at: "2026-01-01T00:00:01Z", accounted_at: null, updated_at: "2026-01-01T00:00:01Z" });
    await q.evaluate(() => loadOrders()); await q.click('#ordCards .t-card[data-id="ord2"]'); await q.click("#ordToTicketBtn"); await q.waitForTimeout(300);
    eq(await q.evaluate(() => ticketKeys().length), 1, "новая заявка не создаётся");
    eq(await q.evaluate((k) => dataByDate[k].counts["code::111"], key), 5, "прибавилось в сегодняшнюю");
    await sync(q);
    eq(s.kv("potreblenie_data_by_date_v3")[key].counts["code::111"], 5, "учёт ушёл на сервер");
    await q.click('#ordCards .t-card[data-id="ord2"] .ord-del'); await q.waitForTimeout(150);
    eq(s.db.parts_orders.map((o) => o.id).includes("ord2"), false, "корзина удаляет заказ");
    eq(await q.$$eval("#ordCards .t-card", (a) => a.length), 1, "и из списка");
    eq(r.errors.concat(h.errors), [], "ошибки страницы"); await r.close(); await h.close();
  },

  async "заказы: фото детали — камера у ремонтника, «Изображение» у hleb"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, ocqty: x.qty })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true }), p = await r.open("/zakaz/");
    await p.tap("#zkNewBtn"); await p.waitForTimeout(200);
    await addItem(p, "Болт М6", 2);
    eq(await p.isVisible("#zkCamBtn"), true, "кнопка фото у черновика");
    await p.tap("#zkCamBtn"); await p.waitForTimeout(100);
    eq(await p.isVisible("#zkCamAsk .modal-box"), true, "перед камерой — вопрос Да / Нет");
    await p.tap("#zkCamNo"); await p.waitForTimeout(100);
    eq(await p.isVisible("#zkCamAsk .modal-box"), false, "«Нет» — закрыть");
    await p.setInputFiles("#zkPhotoFile", { name: "деталь.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(ROOT, "icon-512.png")) });
    await p.waitForTimeout(500);
    const ph = await p.evaluate(() => orders[0].items.find((it) => it.photo));
    assert(ph && /^ivan\/.+\.jpg$/.test(ph.photo) && ph.name === "Фото" && ph.qty === 1, "строка «Фото»: " + JSON.stringify(ph));
    assert(/^data:image\/jpeg/.test(s.db.files[ph.photo] || ""), "фото (JPEG) в хранилище");
    await p.waitForTimeout(300);
    eq(await p.$eval("#zkBody .zk-photo img", (i) => !!i.src), true, "миниатюра");
    await p.tap("#zkBody .zk-photo"); await p.waitForTimeout(200);
    eq(await p.isVisible("#photoView img"), true, "фото на весь экран"); await p.tap("#photoView");
    await p.waitForTimeout(700); await p.tap("#zkSendBtn"); await p.waitForTimeout(200);
    eq(s.db.parts_orders[0].items.length, 2, "заказ с фото отправлен");
    const h = await device(s), q = await h.open("/uchet/"); await sync(q);
    await q.click("#tabOrdersBtn"); await q.click("#ordCards .t-card"); await q.waitForTimeout(200);
    eq(await q.textContent("#ordBody .ord-photo-btn"), "Изображение", "у hleb — кнопка «Изображение»");
    await q.click("#ordBody .ord-photo-btn"); await q.waitForTimeout(300);
    eq(await q.isVisible("#photoView img"), true, "у hleb фото раскрывается"); await q.click("#photoView");
    await q.click('#ordStatusBtns [data-st="ready"]'); await q.waitForTimeout(150);
    await q.click('#ordBody tr[data-i="0"] .ord-chk'); await q.waitForTimeout(150);
    await q.click('#ordBody tr[data-i="1"] .ord-chk'); await q.waitForTimeout(150);
    await q.click("#ordToTicketBtn"); await q.waitForTimeout(300);
    eq(await q.evaluate(() => dataByDate[ticketKeys().pop()].counts), { "code::111": 2 }, "фото без уточнения в учёт не переносится");
    // «?» — указать деталь: код и название со «Склада», теперь уходит в учёт
    await q.click("#ordBody .ord-ident"); await q.waitForTimeout(100);
    await q.fill("#ordIdentName", "куртка"); await q.waitForTimeout(150);
    await q.click("#ordIdentSuggest .suggest-item"); await q.click("#ordIdentSave"); await q.waitForTimeout(200);
    const idt = s.db.parts_orders[0].items.find((it) => it.photo);
    eq([idt.code, idt.name], ["222", "Куртка рабочая"], "фото уточнено");
    eq(await q.textContent("#ordBody .ord-photo-stack span"), "Куртка рабочая", "название над «Изображением»");
    await q.click("#ordToTicketBtn"); await q.waitForTimeout(300);   // повторный перенос (диалог принимается сам)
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
    await p.waitForTimeout(300);
    await p.tap("#zkTabStock"); await p.waitForTimeout(200);
    const rows = () => p.$$eval("#zkStockBody tr", (a) => a.map((t) => t.querySelector(".zk-ph-code") ? t.querySelector(".zk-ph-code").textContent + "|" + t.querySelector(".zk-ph-qty").textContent : t.textContent));
    await p.tap("#zkStockSort"); await p.waitForTimeout(100);
    eq((await rows()).map((r) => r.split("|")[1]), ["1650", "466", "12", "5", "2"], "сортировка по остатку ↓");
    await p.tap("#zkStockSort"); await p.waitForTimeout(100);
    eq((await rows()).map((r) => r.split("|")[1]), ["2", "5", "12", "466", "1650"], "по остатку ↑");
    await p.tap("#zkStockSort"); await p.waitForTimeout(100);
    await p.tap('#zkStockBody .code-text[data-code="333"]'); await p.waitForTimeout(100);
    eq(await p.$$eval("#zkStockBody .code-copied", (a) => a.map((x) => x.dataset.code)), ["333"], "код скопирован и подсвечен");
    eq((await rows()).length, 5, "все позиции «Склада», кроме 1С-only и одежды");
    eq(await p.$eval('#zkStockBody .code-text[data-code="234JY35-01-0-02"]', (el) => el.getBoundingClientRect().right <= el.closest(".zk-ph-code").getBoundingClientRect().right - 8), true, "длинный код помещается в ячейку");
    eq((await rows()).length, 5, "одежды нет (куртка скрыта)");
    eq(await p.$$eval('#zkStockPanel [data-cat="cloth"], #zkStockPanel [data-cat="other"]', (a) => a.length), 0, "в списке нет «Одежды» и «Остального»");
    await p.tap("#zkStockTitle"); await p.tap('#zkStockPanel [data-cat="tool"]'); await p.waitForTimeout(100);
    eq(await rows(), ["444|2"], "фильтр «Инструменты» с остатком");
    await p.tap("#zkStockTitle"); await p.tap('#zkStockPanel [data-cat="scooter"][data-model=""]'); await p.tap('#zkStockPanel [data-model="YGW 5.0"]'); await p.waitForTimeout(100);
    eq(await p.textContent("#zkStockTitle"), "Самокаты · YGW 5.0", "заголовок списка");
    eq(await rows(), ["804YX04-06-0|1650", "333|12", "234JY35-01-0-02|466"], "самокаты 5.0");
    eq(await p.isVisible("#zkGroupBtn"), true, "у 5.0 — узлы");
    await p.tap("#zkGroupBtn"); await p.tap('#zkGroupPanel [data-group="Мотор"]'); await p.waitForTimeout(100);
    eq(await rows(), ["333|12"], "узел «Мотор»");
    await p.tap("#zkGroupBtn"); await p.waitForTimeout(100);
    eq(await p.$$eval("#zkGroupPanel [data-group]", (a) => a.map((x) => x.dataset.group)), ["", "Мотор", "Колёса", "none"], "узлы — из списка hleb в каталоге");
    await p.tap("#zkGroupBtn"); await p.waitForTimeout(100);
    await p.tap("#zkGroupBtn"); await p.tap('#zkGroupPanel [data-group=""]'); await p.waitForTimeout(100);
    await p.tap("#zkStockTitle"); await p.tap('#zkStockPanel [data-cat="all"]'); await p.fill("#zkStockSearch", "болт"); await p.waitForTimeout(100);
    eq(await rows(), ["111|5"], "поиск");
    eq(await p.$$eval("#zkStock input.zk-qty, #zkStock button.zk-del", (a) => a.length), 0, "без правки");
    await p.tap("#zkTabOrders"); await p.waitForTimeout(100);
    eq([await p.isVisible("#zkList"), await p.isVisible("#zkStock")], [true, false], "назад к заявкам");
    eq(r.errors, [], "ошибки страницы"); await r.close();
  },

  async "1С: «+ Позиция» — новая позиция вручную"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabOneCBtn"); await p.waitForTimeout(150);
    const n0 = await p.evaluate(() => onec.parts.length);
    await p.click("#ocAddBtn"); await p.waitForTimeout(100);
    eq(await p.textContent("#ocEditTitle"), "Новая позиция 1C:", "окно новой позиции");
    eq(await p.isVisible("#ocEditQty"), true, "поле остатка");
    await p.fill("#ocEditCode", "111"); await p.fill("#ocEditName", "Дубль");
    await p.click("#ocEditSave"); await p.waitForTimeout(100);   // alert «код уже есть» принимается сам
    eq(await p.evaluate(() => onec.parts.length), n0, "дубль кода не добавлен");
    await p.fill("#ocEditCode", "555"); await p.fill("#ocEditName", "Гайка М8"); await p.fill("#ocEditQty", "40");
    await p.click('#ocEditModel [data-model="YGW 5.0"]'); await p.click('#ocEditCat [data-model="scooter"]');
    await p.click("#ocEditSave"); await p.waitForTimeout(300);
    eq(await p.evaluate(() => onec.parts[onec.parts.length - 1]), { code: "555", name: "Гайка М8", qty: 40, model: "YGW 5.0", cat: "scooter" }, "позиция добавлена");
    eq(await p.isVisible("#ocEditOverlay"), false, "окно закрыто");
    eq(await p.$$eval("#oc-body-parts tr.row-flash", (a) => a.length), 1, "новая строка подсвечена");
    await sync(p);
    assert(s.kv("potreblenie_onec_v1").parts.some((x) => x.code === "555"), "сохранено на сервере");
    await p.click("#ocUndoBtn"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => onec.parts.length), n0, "↶ убирает добавленную");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: окно правки — компактно, мимо не закрывается, фон стоит"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 500, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.waitForTimeout(150);
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); document.body.style.minHeight = "3000px"; scrollTo(0, 400); });
    await p.waitForTimeout(100);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await p.waitForTimeout(200);
    eq(await p.$$eval("#whEditOverlay .wh-edit-row > .field-label", (a) => a.map((x) => x.textContent)), ["Категория", "Модель", "Узел 5.0", "В коробке", "Размер Д/Ш/В"], "категория, модель и узел — подпись слева");
    const [lab, sel] = await p.$$eval("#whEditGroups .wh-edit-row > *", (a) => a.map((x) => x.getBoundingClientRect()));
    assert(Math.abs(lab.top + lab.height / 2 - (sel.top + sel.height / 2)) < 4 && sel.left > lab.right, "поле узла — справа от подписи");
    await p.mouse.move(195, 250); await p.mouse.wheel(0, 500); await p.waitForTimeout(200);
    await p.mouse.click(5, 5); await p.waitForTimeout(100);
    eq(await p.isVisible("#whEditOverlay .modal-box"), true, "нажатие мимо окна его не закрывает");
    await p.click("#whEditCancel"); await p.waitForTimeout(150);
    eq(await p.isVisible("#whEditOverlay .modal-box"), false, "«Отмена» закрывает");
    eq(await p.evaluate(() => pageYOffset), 400, "страница под окном не прокрутилась");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: два кода в карточке — в строку через «/», копируются по отдельности"() {
    const s = seededServer();
    s.seed("potreblenie_warehouse_v1", { parts: [{ code: "531XX40-01-0 / 531SQ40-01-0", name: "Левый защитный кожух тормоза", model: "YGW 5.0", cat: "scooter", qty: 0 }], consumables: [] });
    s.seed("potreblenie_onec_v1", { parts: [{ code: "531XX40-01-0", name: "Левый защитный кожух тормоза", qty: 7 }], consumables: [] });
    const d = await device(s, { width: 390, height: 700, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.waitForTimeout(150);
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await p.waitForTimeout(150);
    eq(await p.textContent("#wh-body-parts .wh-ph-code"), "531XX40-01-0/531SQ40-01-0", "оба кода через «/»");
    const r = await p.$$eval("#wh-body-parts .wh-ph-code .code-text", (a) => a.map((e) => e.getBoundingClientRect()));
    const box = await p.$eval("#wh-body-parts .wh-ph-code", (e) => e.getBoundingClientRect());
    assert(Math.abs(r[0].top - r[1].top) < 2, "в одну строку");
    assert(r[1].right <= box.right, "влезают в ячейку");
    await p.tap('#wh-body-parts .code-text[data-code="531SQ40-01-0"]'); await p.waitForTimeout(100);
    eq(await p.$$eval("#wh-body-parts .code-copied", (a) => a.map((x) => x.dataset.code)), ["531SQ40-01-0"], "скопирован второй код");
    await p.tap('#wh-body-parts .code-text[data-code="531XX40-01-0"]'); await p.waitForTimeout(100);
    eq(await p.$$eval("#wh-body-parts .code-copied", (a) => a.map((x) => x.dataset.code)), ["531XX40-01-0"], "скопирован первый код");
    eq(await p.evaluate(() => selectedWH.parts.size), 0, "нажатие на код карточку не отмечает");
    eq(await p.$$eval("#wh-body-parts .alt-code", (a) => a.length), 0, "код 1С (один из двух) повторно не пишется");
    eq(await p.$eval("#wh-body-parts .wh-ph-qty", (e) => e.textContent), "7", "остаток 1С по одному из кодов");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: модель — раскрывающимся списком, можно все три"() {
    const s = seededServer(), d = await device(s, { width: 390, height: 700, touch: true }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.waitForTimeout(150);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await p.waitForTimeout(150);
    eq(await p.textContent("#whEditModelLabel"), "5.0", "на кнопке — модель позиции");
    eq(await p.isVisible("#whEditModel"), false, "список закрыт");
    await p.tap("#whEditModelBtn"); await p.waitForTimeout(100);
    await p.tap('#whEditModel [data-model="YGW 4.0"]'); await p.tap('#whEditModel [data-model="9Bot"]'); await p.waitForTimeout(100);
    eq(await p.isVisible("#whEditModel"), true, "список не закрывается при выборе");
    eq(await p.textContent("#whEditModelLabel"), "4.0 · 5.0 · 9Bot", "отмечены все три");
    eq(await p.$$eval("#whEditGroups select", (a) => a.map((x) => x.dataset.model)), ["YGW 4.0", "YGW 5.0"], "узлы — у 4.0 и 5.0");
    await p.tap("#whEditName"); await p.waitForTimeout(100);
    eq(await p.isVisible("#whEditModel"), false, "нажатие мимо списка закрывает его");
    await p.tap("#whEditSave"); await p.waitForTimeout(200);
    const it = await p.evaluate(() => warehouse.parts.find((x) => x.code === "333"));
    eq([it.model, it.model2, it.model3], ["YGW 4.0", "YGW 5.0", "9Bot"], "сохранены три модели");
    eq(await p.evaluate(() => modelsOf(onec.parts.find((x) => x.code === "333"))), ["YGW 4.0", "YGW 5.0", "9Bot"], "и у позиции 1С");
    eq(await p.$$eval('#wh-body-parts tr[data-index] .wh-ph-model span', (a) => a.map((x) => x.textContent).filter((t) => t === "9Bot").length), 1, "в карточке — 9Bot");
    // снять две — останется одна
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await p.waitForTimeout(150);
    await p.tap("#whEditModelBtn"); await p.tap('#whEditModel [data-model="YGW 4.0"]'); await p.tap('#whEditModel [data-model="9Bot"]');
    await p.tap("#whEditSave"); await p.waitForTimeout(200);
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
    await p.waitForTimeout(300);
    await p.evaluate(() => window.scrollTo(0, 400)); const y0 = await p.evaluate(() => window.scrollY);
    await p.evaluate(() => document.querySelector("tr.has-photo .wh-ph-img").click()); await p.waitForTimeout(300);
    eq(await p.isVisible("#photoView img"), true, "фото открылось");
    eq(await p.evaluate(() => document.documentElement.classList.contains("modal-lock")), true, "фон заперт");
    const sc = () => p.$eval("#photoView img", (i) => new DOMMatrix(getComputedStyle(i).transform).a);
    await p.mouse.move(500, 350); await p.mouse.wheel(0, -1200); await p.waitForTimeout(100);
    assert(await sc() > 1.5, "колесо вверх — фото крупнее");
    const tx0 = await p.$eval("#photoView img", (i) => new DOMMatrix(getComputedStyle(i).transform).e);
    await p.mouse.down(); await p.mouse.move(560, 350, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(100);
    eq(await p.isVisible("#photoView img"), true, "после перетаскивания фото не закрылось");
    assert(await p.$eval("#photoView img", (i) => new DOMMatrix(getComputedStyle(i).transform).e) !== tx0, "фото сдвинулось");
    await p.mouse.wheel(0, 3000); await p.waitForTimeout(100);
    eq(await sc(), 1, "колесо вниз — обратно до 1");
    await p.mouse.click(500, 350); await p.waitForTimeout(100);
    eq(await p.isVisible("#photoView"), false, "нажатие закрывает");
    eq(await p.evaluate(() => document.documentElement.classList.contains("modal-lock")), false, "замок снят");
    eq(await p.evaluate(() => window.scrollY), y0, "прокрутка страницы на месте");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: строка фильтров прилипает под поиском"() {
    for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 760, touch: true }]) {
      const s = seededServer(), d = await device(s, size), p = await d.open("/uchet/"); await sync(p);
      await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); document.querySelector("#viewWarehouse .table-scroll").style.minHeight = "4000px"; });
      await p.waitForTimeout(200);
      await p.evaluate(() => window.scrollTo(0, 1200)); await p.waitForTimeout(200);
      const r = await p.evaluate(() => ({ head: Math.round(document.querySelector("#viewWarehouse .section-head").getBoundingClientRect().top),
        search: Math.round(document.getElementById("stickyTop").getBoundingClientRect().bottom), y: window.scrollY }));
      assert(r.y > 1000, "страница прокрутилась");

      assert(Math.abs(r.head - r.search) <= 1, `${size.width}: фильтры сразу под поиском (${r.head} / ${r.search})`);
      eq(await p.evaluate(() => { const b = document.getElementById("whUndoBtn").getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === document.getElementById("whUndoBtn"); }), true, "↶ видна и нажимается");
      await p.click("#whTitle"); await p.waitForTimeout(150);
      eq(await p.isVisible("#whFilterPanel"), true, "список категорий открывается");
      eq(d.errors, [], "ошибки страницы"); await d.close();
    }
  },

  async "учёт: двойной код в таблице — каждый копируется отдельно"() {
    const s = seededServer();
    s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.find((x) => x.code === "333").code = "531XX40-01-0 / 531SQ40-01-0";
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await d.ctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    await p.click("#ticketNewBtn"); await p.click("#newTicketYes"); await p.waitForTimeout(200);
    await addItem(p, "Мотор-колесо", 1);
    eq(await p.$$eval("#body-parts .code-split .code-text", (a) => a.map((x) => x.dataset.code)), ["531XX40-01-0", "531SQ40-01-0"], "два отдельных кода");
    await p.click('#body-parts .code-text[data-code="531SQ40-01-0"]'); await p.waitForTimeout(150);
    eq(await p.$$eval("#body-parts .code-text.code-copied", (a) => a.map((x) => x.dataset.code)), ["531SQ40-01-0"], "подсвечен только нажатый");
    const clip = await p.evaluate(() => navigator.clipboard.readText().catch(() => null));
    if (clip !== null) eq(clip, "531SQ40-01-0", "в буфере — один код");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заказы: всплывающее «Новый заказ» у hleb"() {
    const s = seededServer(), t = new Date().toISOString();
    s.db.parts_orders.push({ id: "old1", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, items: [{ code: "111", name: "Болт М6", qty: 1 }] });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p); await p.waitForTimeout(300);
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 0, "первый запуск: старые заказы не всплывают");
    s.db.parts_orders.push({ id: "new1", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, cell: "7",
      items: [{ code: "111", name: "Болт М6", qty: 3 }, { code: "333", name: "Мотор-колесо", qty: 1 }] });
    s.db.parts_orders.push({ id: "draft", author: "ivan", status: "new", created_at: t, sent_at: null, updated_at: t, items: [] });
    await p.evaluate(() => loadOrders()); await p.waitForTimeout(700);
    eq(await p.$$eval("#ordNotes .ord-note.show", (a) => a.map((x) => x.dataset.id)), ["new1"], "всплыл только новый отправленный");
    const r = await p.$eval("#ordNotes .ord-note", (e) => { const b = e.getBoundingClientRect(); return { right: innerWidth - b.right, bottom: innerHeight - b.bottom }; });
    assert(r.right < 40 && r.bottom < 40, "в правом нижнем углу " + JSON.stringify(r));
    assert(/2 позиции/.test(await p.$eval("#ordNotes .ord-note", (e) => e.textContent)), "число позиций");
    await p.evaluate(() => loadOrders()); await p.waitForTimeout(200);
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 1, "повторная загрузка не дублирует");
    await p.click("#ordNotes .ord-note-open"); await p.waitForTimeout(500);
    eq(await p.evaluate(() => [currentTab, ordCurrent]), ["orders", "new1"], "«Открыть» — сразу этот заказ");
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 0, "окно ушло");
    await p.reload(); await sync(p); await p.waitForTimeout(400);
    eq(await p.$$eval("#ordNotes .ord-note", (a) => a.length), 0, "после перезагрузки не повторяется");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: «В коробке» — поле в окне правки, ячейка на ПК"() {
    const s = seededServer();
    const png = "data:image/png;base64," + fs.readFileSync(path.join(ROOT, "icon-192.png")).toString("base64");
    s.db.files["cat5/333.jpg"] = png;
    Object.assign(s.db.sklad_kv.find((r) => r.key === "potreblenie_warehouse_v1").value.parts.find((x) => x.code === "333"), { photo: "cat5/333.jpg" });
    const d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await p.waitForTimeout(200);
    for (const code of ["333", "111"]) {
      await p.evaluate((c) => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === c)), code); await p.waitForTimeout(150);
      eq(await p.isVisible("#whEditBox"), true, "поле «В коробке» есть");
      const lab = await p.$$eval("#whEditOverlay .field-label", (a) => a.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
      assert(lab.indexOf("В коробке") === lab.findIndex((x) => /^Ключевые/.test(x)) + 1, "сразу после ключевых слов: " + lab.join(" | "));
      await p.fill("#whEditBox", code === "333" ? "50" : "12"); await p.click("#whEditSave"); await p.waitForTimeout(200);
    }
    eq(await p.evaluate(() => ["333", "111"].map((c) => warehouse.parts.find((x) => x.code === c).box)), [50, 12], "сохранено числом");
    await sync(p); eq(s.kv("potreblenie_warehouse_v1").parts.find((x) => x.code === "333").box, 50, "ушло на сервер");
    const cell = (c) => p.$eval(`#wh-body-parts tr:has(.code-text[data-code="${c}"])`, (tr) => {
      const b = tr.querySelector(".wh-ph-box"), m = tr.querySelector(".wh-ph-model");
      return { text: b && b.textContent, left: b && b.getBoundingClientRect().right <= m.getBoundingClientRect().left + 1, vis: !!(b && b.offsetParent) };
    });
    eq(await cell("333"), { text: "В коробке: 50", left: true, vis: true }, "с фото: ячейка слева от модели");
    eq(await cell("111"), { text: "В коробке: 12", left: true, vis: true }, "без фото: тоже");
    const w = await p.$$eval('#wh-body-parts .wh-ph-photo', (a) => a.map((e) => Math.round(e.getBoundingClientRect().width)));
    eq(new Set(w).size, 1, "ширина фото у всех карточек одна");
    // пустое — поле убирается
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "111"))); await p.waitForTimeout(150);
    eq(await p.inputValue("#whEditBox"), "12", "в окне — сохранённое");
    await p.fill("#whEditBox", ""); await p.click("#whEditSave"); await p.waitForTimeout(200);
    eq(await p.evaluate(() => "box" in warehouse.parts.find((x) => x.code === "111")), false, "пусто — поля нет");
    await d.close();
    const m = await device(s, { width: 390, height: 760, touch: true }), q = await m.open("/uchet/"); await sync(q);
    await q.tap("#tabWarehouseBtn"); await q.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await q.waitForTimeout(200);
    eq(await q.$eval('#wh-body-parts tr:has(.code-text[data-code="333"]) .wh-ph-box', (b) => !!b.offsetParent), false, "на телефоне не показывается");
    eq(d.errors.concat(m.errors), [], "ошибки страницы"); await m.close();
  },

  async "карта склада: стеллажи, паллеты, дверь, черновики, 3D"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    eq(await p.isVisible("#tabMapBtn"), true, "у hleb есть вкладка «Карта»");
    await p.click("#tabMapBtn"); await tick(p);
    eq(await p.evaluate(() => [currentTab, location.hash]), ["map", "#map"], "вкладка открыта");
    await p.click("#mapAddRackBtn"); await p.click("#mapAddRackBtn"); await tick(p);
    const L = () => p.evaluate(() => JSON.parse(JSON.stringify(mapLayout())));
    let l = await L();
    eq(l.racks.map((r) => r.name), ["А", "Б"], "стеллажи по буквам");
    eq(l.racks[0].shelves.length, 5, "5 полок по умолчанию");
    // мышью: сдвиг, шаг 50 мм, внутри склада деталей
    const id = l.racks[0].id, box = await p.$eval(`.mp-item[data-id="${id}"] rect`, (r) => { const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await p.mouse.move(box.x, box.y); await p.mouse.down(); await p.mouse.move(box.x + 60, box.y + 150, { steps: 6 }); await p.mouse.up(); await tick(p);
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
    // ПК: «План» прячет план сверху, 3D — на всю высоту
    const h3 = await p.$eval("#map3d", (e) => e.getBoundingClientRect().height);
    await p.click("#mapPlanBtn"); await tick(p);
    eq(await p.isVisible("#mapPlan"), false, "план спрятан");
    assert(await p.$eval("#map3d", (e) => e.getBoundingClientRect().height) > h3 * 1.5, "3D стало выше");
    await p.click("#mapPlanBtn"); await tick(p);
    eq(await p.isVisible("#mapPlan"), true, "план снова виден");
    eq([l.hall.win.w, l.hall.door.w, l.hall.alarm.off], [1800, 800, 8600], "окно, дверь во внутренний склад, кнопка тревоги");
    eq(await p.$$eval("#mapPlan .mp-win, #mapPlan .mp-hdoor-arc", (a) => a.length), 2, "на плане — окно и дверь");
    await p.click("#mapAddHalfBtn"); await tick(p);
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
    await p.click("#mapNewDraftBtn"); await tick(p);
    eq(await p.evaluate(() => [mapData.layouts.length, mapViewId !== mapData.cur]), [2, true], "черновик создан и открыт");
    await p.evaluate(() => { mapSel = mapLayout().racks[1].id; }); await p.click("#mapPlan", { position: { x: 5, y: 5 } });
    await p.evaluate(() => { mapSel = mapLayout().racks[1].id; mapDelete(); }); await tick(p);
    eq(await p.evaluate(() => mapData.layouts.map((x) => x.racks.length)), [2, 1], "удалили в черновике — текущая цела");
    await p.click("#mapMakeCurBtn"); await tick(p);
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
    eq(await r.isVisible("#tabMapBtn"), true, "на телефоне есть (значком)");
    eq(await r.evaluate(() => { const b = document.getElementById("profileBtn").getBoundingClientRect(); return b.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; }), true, "вкладки помещаются в шапку");
    await r.tap("#tabMapBtn"); await r.waitForTimeout(400);
    eq(await r.evaluate(() => [currentTab, mapLayout().racks.length]), ["map", 1], "карта открылась на телефоне");
    eq(await r.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "без прокрутки вбок");
    eq([await r.$eval("#mapPlan", (g) => getComputedStyle(g).touchAction), await r.$eval("#mapPlan .mp-item", (g) => getComputedStyle(g).touchAction)], ["pan-y", "auto"], "пальцем стеллаж не тащится — листается страница");
    eq(await r.isVisible("#mapAddRackBtn"), false, "кнопки — в «Действия»");
    eq(await r.isVisible("#mapPlan"), false, "план — по кнопке");
    await r.tap("#mapPlanBtn"); await r.waitForTimeout(100);
    eq(await r.isVisible("#mapPlan"), true, "«План сверху» открывает план");
    await r.tap("#mapMenuBtn"); await r.waitForTimeout(100);
    await r.tap("#mapAddRackBtn"); await r.waitForTimeout(100);
    eq(await r.evaluate(() => mapLayout().racks.length), 2, "добавление с телефона");
    eq(await r.isVisible("#mapAddRackBtn"), false, "меню закрылось после действия");
    // стрелки для выбранного стеллажа
    eq(await r.isVisible("#mapPad"), true, "стрелки появились");
    const x0 = await r.evaluate(() => mapFind(mapSel).o.x);
    await r.tap('#mapPad [data-mv="r"]'); await r.waitForTimeout(80);
    await r.tap('#mapPad [data-mv="step"]'); await r.tap('#mapPad [data-mv="r"]'); await r.waitForTimeout(80);
    eq(await r.evaluate(() => mapFind(mapSel).o.x) - x0, 550, "▶ на 5 см, потом на 50 см");
    await r.tap('#mapPad [data-mv="rot"]'); await r.waitForTimeout(80);
    eq(await r.evaluate(() => mapFind(mapSel).o.rot), 90, "↻ поворот");
    await r.tap('#mapPad [data-mv="done"]'); await r.waitForTimeout(80);
    // пальцем в 3D стеллаж не тащится (двигают стрелками)
    await r.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 });
    const pl = await r.evaluate(() => { const o = mapLayout().racks[0]; return [o.id, o.x, o.y]; });
    await r.evaluate(() => document.getElementById("map3d").scrollIntoView({ block: "center" })); await r.waitForTimeout(150);
    const at = await r.evaluate((id) => map3d.screenOf(id), pl[0]);
    eq(await r.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return !!e && e.tagName === "CANVAS"; }, at), true, "стеллаж виден в 3D");
    const cdp = await r.context().newCDPSession(r);
    const touch = (type, dx) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: at.x + dx, y: at.y + dx }] });
    await touch("touchStart", 0); for (let i = 1; i <= 6; i++) await touch("touchMove", i * 10); await touch("touchEnd", 60); await r.waitForTimeout(150);
    eq(await r.evaluate((id) => { const o = mapLayout().racks.find((x) => x.id === id); return [o.id, o.x, o.y]; }, pl[0]), pl, "палец по стеллажу в 3D его не двигает");
    eq(await r.isVisible("#mapPad"), false, "✓ — стрелки убрались");
    eq(d.errors.concat(d2.errors, m.errors), [], "ошибки страницы"); await d.close(); await d2.close(); await m.close();
  },

  async "карта склада: паллету и стеллаж тащат мышью в 3D"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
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
    const box = await (await p.$("#map3d")).boundingBox();
    const L0 = await p.evaluate(() => JSON.stringify(mapLayout()));
    await p.mouse.move(box.x + 30, box.y + box.height - 30); await p.mouse.down(); await p.mouse.move(box.x + 120, box.y + box.height - 60, { steps: 5 }); await p.mouse.up();
    eq(await p.evaluate(() => JSON.stringify(mapLayout())), L0, "пустое место — расстановка не меняется");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: Ctrl+клик — несколько ящиков, Ctrl+C / Ctrl+V — такие же рядом, Delete — удалить выделенные"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
    // столбик из 3 коробок у левой стойки нижней полки
    await p.click('.map-tabs [data-pane="front"]'); await tick(p);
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
    // стеллажи порознь, сверху видны верхние полки — на них и переносим
    const [ra, rb] = await p.evaluate(() => { const [a, b] = mapLayout().racks; Object.assign(a, { x: 0, y: 0 }); Object.assign(b, { x: 2500, y: 3000 }); mapRender(); return [a.id, b.id]; });
    const top = await p.evaluate(() => mapLayout().racks[0].shelves.length - 1);
    // два ящика на верхней полке стеллажа А
    await p.evaluate((id) => { mapSel = id[0]; mapShelfSel = id[1]; mapRender(); }, [ra, top]);
    await addBox(p, "green"); await tick(p);
    await p.evaluate((id) => { mapSel = id[0]; mapShelfSel = id[1]; mapRender(); }, [ra, top]);
    await addBox(p, "red"); await tick(p);
    const [b1, b2] = await p.evaluate(() => mapLayout().boxes.map((b) => b.id));
    await p.evaluate(() => { mapSel = null; mapSetPane(false); mapRender(); });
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
    await p.click("#tabMapBtn"); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    for (let i = 0; i < 2; i++) { await p.click("#mapAddRackBtn"); await tick(p); }
    const [ra, rb] = await p.evaluate(() => { const [a, b] = mapLayout().racks;
      Object.assign(a, { x: 0, y: 0, w: 1840, d: 500, shelves: [120, 750, 1400] }); Object.assign(b, { x: 2500, y: 0, w: 1840, d: 500, shelves: [120, 750] });
      mapRender(); return [a.id, b.id]; });
    // по ящику на полки 1 и 2 стеллажа А
    for (const sh of [0, 1]) { await p.evaluate((q) => { mapSel = q[0]; mapShelfSel = q[1]; mapRender(); }, [ra, sh]); await addBox(p, "green"); await tick(p); }
    const [b1, b2] = await p.evaluate(() => mapLayout().boxes.map((b) => b.id));
    await p.evaluate(() => { mapSel = null; mapSetPane(false); mapRender(); }); await tick(p);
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
    await p.click("#tabMapBtn"); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    for (let i = 0; i < 2; i++) { await p.click("#mapAddRackBtn"); await tick(p); }
    // А и Б — рядом у стены
    const [ra, rb] = await p.evaluate(() => { const [a, b] = mapLayout().racks;
      Object.assign(a, { x: 0, y: 0, w: 1840, d: 500 }); Object.assign(b, { x: 2000, y: 0, w: 1000, d: 500 });
      mapSel = a.id; mapShelfSel = 0; mapRender(); return [a.id, b.id]; });
    await addBox(p, "carton"); await tick(p);
    const id = await p.evaluate(() => { const b = mapLayout().boxes[0]; b.size = { w: 440, d: 370, h: 415 }; mapSel = null; mapSetPane(false); mapRender(); return b.id; });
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
    const r = await p.evaluate(() => { const r = mapLayout().racks[0]; r.w = 1840; r.d = 500; mapSel = r.id; mapShelfSel = 0; mapRender(); return r.id; });
    for (let i = 0; i < 2; i++) { await p.evaluate((id) => { mapSel = id; mapShelfSel = 0; mapRender(); }, r); await addBox(p, "green"); await tick(p); }
    const [b1, b2] = await p.evaluate(() => { const [a, b] = mapLayout().boxes; a.x = 0; b.x = 1000; mapRender(); return [a.id, b.id]; });
    const X = (id) => p.evaluate((id) => mapLayout().boxes.find((x) => x.id === id).x, id);
    // вид спереди: тянем второй ящик влево на первый — встаёт вплотную справа от него
    await p.evaluate((id) => { mapSel = id; mapSetPane(true); mapRender(); }, b2);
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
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
    await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click("#tabMapBtn"); await tick(p);
    await p.click("#mapAddRackBtn"); await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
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
    await p.click("#tabWarehouseBtn"); await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); }); await p.waitForTimeout(200);
    await p.evaluate(() => openWhEdit("parts", warehouse.parts.findIndex((x) => x.code === "333"))); await p.waitForTimeout(150);
    const lab = await p.$$eval("#whEditOverlay .field-label", (a) => a.filter((e) => e.offsetParent).map((e) => e.textContent.trim()));
    eq(lab.indexOf("Размер Д/Ш/В"), lab.indexOf("В коробке") + 1, "сразу после «В коробке»");
    await p.fill("#whEditDims", "400/300"); await p.click("#whEditSave"); await p.waitForTimeout(150);
    eq(await p.evaluate(() => "dims" in warehouse.parts.find((x) => x.code === "333")), false, "два числа — не сохранилось");
    await p.fill("#whEditBox", "20"); await p.fill("#whEditDims", "400 / 300 / 250"); await p.click("#whEditSave"); await p.waitForTimeout(200);
    eq(await p.evaluate(() => warehouse.parts.find((x) => x.code === "333").dims), [400, 300, 250], "размер сохранён");
    await sync(p); eq(s.kv("potreblenie_warehouse_v1").parts.find((x) => x.code === "333").dims, [400, 300, 250], "ушло на сервер");
    // карта: коробка с деталью — размер Ш×Д×В и количество «В коробке»
    await p.click("#tabMapBtn"); await p.waitForTimeout(300);
    await p.click("#mapAddRackBtn"); await p.waitForTimeout(100);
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
    await p.waitForTimeout(100);
    eq(await p.evaluate(() => { const b = mapLayout().boxes[1]; return [b.y, mapBoxProblems(mapLayout()).has(b.id)]; }), [-50, false], "ящик глубже полки свисает вперёд");
    // обычная коробка + деталь в «Содержимое» — тоже подхватывает размер и количество
    await p.evaluate(() => { mapSel = mapLayout().racks[0].id; mapRender(); });
    await p.fill('#mapSide [data-k="add.part"]', ""); await p.press('#mapSide [data-k="add.part"]', "Enter"); await tick(p);
    await addBox(p, "carton"); await p.waitForTimeout(100);
    await p.fill('#mapSide [data-k="item.part"][data-i="0"]', lbl); await p.press('#mapSide [data-k="item.part"][data-i="0"]', "Enter"); await p.waitForTimeout(100);
    eq(await p.evaluate(() => { const b = mapLayout().boxes[2]; return [b.size, b.items[0].qty]; }), [{ w: 300, d: 400, h: 250 }, 20], "деталь в коробке — размер и количество со «Склада»");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "карта склада: ящик с деталями — куча внутри и название спереди, пустой — пустой"() {
    const s = seededServer(), d = await device(s, { width: 1440, height: 900 }), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabMapBtn"); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 }); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click("#tabMapBtn"); await tick(p);
    await p.click("#mapAddRackBtn"); await tick(p);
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
    await p.click('#viewMap [data-pane="3d"]'); await p.waitForFunction(() => typeof map3d !== "undefined" && map3d, null, { timeout: 8000 });
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "склад: поиск подсвечивает карточку"() {
    const s = seededServer(), d = await device(s), p = await d.open("/uchet/"); await sync(p);
    await p.click("#tabWarehouseBtn"); await p.waitForTimeout(150);
    await p.evaluate(() => { whFilter = { cat: "all", model: "all" }; renderWarehouseAll(); });
    const bg = (sel) => p.$eval(sel, (e) => getComputedStyle(e).backgroundColor);
    const plain = await bg('#wh-body-parts tr[data-index] td');
    await p.fill("#whSearchInput", "отвертка"); await p.waitForTimeout(200); await p.evaluate(() => goToMatch("wh", 1)); await p.waitForTimeout(200);
    eq(await p.$$eval("#wh-body-parts tr.row-current", (a) => a.length), 1, "найдена одна");
    assert(await bg("#wh-body-parts tr.row-current td") !== plain, "найденная карточка подсвечена");
    eq(d.errors, [], "ошибки страницы"); await d.close();
  },

  async "заказ у hleb: замена детали в строке"() {
    const s = seededServer(), t = new Date().toISOString();
    s.db.parts_orders.push({ id: "ord1", author: "ivan", status: "new", created_at: t, sent_at: t, updated_at: t, accounted_at: null,
      items: [{ code: "111", name: "Болт М6", qty: 3 }, { code: "", name: "Шайба 8", qty: 2 }] });
    const h = await device(s), q = await h.open("/uchet/"); await sync(q); await q.waitForTimeout(200);
    await q.click("#tabOrdersBtn"); await q.waitForTimeout(150); await q.click("#ordCards .t-card"); await q.waitForTimeout(150);
    await q.click('#ordBody tr[data-i="0"] .ord-name-edit'); await q.waitForTimeout(100);
    eq(await q.textContent("#ordIdentTitle"), "Заменить деталь", "окно замены");
    eq(await q.inputValue("#ordIdentName"), "Болт М6", "в поле — текущая деталь");
    await q.click("#ordIdentCancel");
    eq(s.db.parts_orders[0].items[0].code, "111", "«Отмена» — без изменений");
    await q.click('#ordBody tr[data-i="0"] .ord-name-edit'); await q.waitForTimeout(100);
    await q.fill("#ordIdentName", "отвертка"); await q.waitForTimeout(150);
    await q.click("#ordIdentSuggest .suggest-item"); await q.click("#ordIdentSave"); await q.waitForTimeout(200);
    eq(s.db.parts_orders[0].items[0], { code: "444", name: "Отвертка крестовая", qty: 3, was: { code: "111", name: "Болт М6" } }, "строка заменена, прежняя — в was");
    eq(s.db.parts_orders[0].status, "new", "замена сборку не начинает");
    eq(await q.textContent('#ordBody tr[data-i="0"] .ord-was'), "было: 111 — Болт М6", "у hleb — «было»");
    // ремонтник видит замену
    const r = await device(s, { login: "ivan", role: "repair", width: 390, touch: true }), p = await r.open("/zakaz/");
    await p.waitForTimeout(300); await p.evaluate(() => selectOrder("ord1")); await p.waitForTimeout(150);
    eq(await p.textContent('#zkBody tr[data-i="0"] td.name'), "Отвертка крестовая" + "вместо: 111 — Болт М6", "у ремонтника — новая и «вместо»");
    // сборка: правка ремонтника принимается — замена не теряется
    await q.click('#ordBody tr[data-i="1"] .chk-toggle'); await q.waitForTimeout(150);
    eq(s.db.parts_orders[0].status, "picking", "сборка");
    await p.evaluate(() => loadOrders()); await p.waitForTimeout(100);
    const zq = '#zkBody tr[data-i="1"] .zk-qty';
    await p.fill(zq, "4"); await p.press(zq, "Tab"); await p.waitForTimeout(800);
    await q.evaluate(() => loadOrders()); await q.click("#ordRefreshBtn"); await q.waitForTimeout(100);
    await q.click("#ordChAccept"); await q.waitForTimeout(150);
    eq(s.db.parts_orders[0].hleb_items.map((it) => [it.code, it.name, it.qty]), [["444", "Отвертка крестовая", 3], ["", "Шайба 8", 4]], "после «Принять» замена на месте");
    // во время сборки — снова заменить и вернуть как было
    await q.click('#ordBody tr[data-i="0"] .ord-name-edit'); await q.waitForTimeout(100);
    eq(await q.textContent("#ordIdentHelp"), "Ремонтник просил: 111 — Болт М6.", "в окне — что просил ремонтник");
    await q.fill("#ordIdentName", "болт"); await q.waitForTimeout(150);
    await q.click("#ordIdentSuggest .suggest-item"); await q.click("#ordIdentSave"); await q.waitForTimeout(200);
    eq(s.db.parts_orders[0].hleb_items[0], { code: "111", name: "Болт М6", qty: 3 }, "вернули как было — «было» убрано");
    eq(h.errors.concat(r.errors), [], "ошибки страницы"); await h.close(); await r.close();
  },

  async "ремонтник: «+» на «Складе» — деталь в сегодняшнюю заявку"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty, wh: true })), consumables: [] });
    const r = await device(s, { login: "ivan", role: "repair", width: 390, height: 700, touch: true }), p = await r.open("/zakaz/");
    await p.waitForTimeout(300); await p.tap("#zkTabStock"); await p.waitForTimeout(200);
    const now = () => { const t = new Date().toISOString(); s.db.parts_orders.forEach((o) => { o.created_at = t; }); return p.evaluate((t) => orders.forEach((o) => { o.created_at = t; }), t); };
    const add = async (code, qty) => {
      await p.tap(`#zkStockBody tr:has(.code-text[data-code="${code}"]) .zk-add`); await p.waitForTimeout(150);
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
    await p.tap("#zkStockBody .zk-add"); await p.waitForTimeout(150);
    await p.mouse.click(5, 5); await p.waitForTimeout(100);
    eq(await p.isVisible("#zkAddAsk .modal-box"), true, "нажатие мимо окна его не закрывает");
    await p.tap("#zkAddNo");
    eq(await p.isVisible("#zkAddAsk .modal-box"), false, "«Отмена» закрывает");
    eq(s.db.parts_orders.length, 2, "«Отмена» ничего не добавляет");
    eq(r.errors, [], "ошибки страницы"); await r.close();
  },

  async "база знаний: ячейки, файлы, просмотр Excel с картинками, роли"() {
    const s = makeServer(), d = await device(s), p = await d.open("/baza/");
    await p.click("#kbNewBtn"); await p.fill("#kbNameInput", "Каталог"); await p.click("#kbNameYes"); await p.waitForTimeout(300);
    await p.setInputFiles("#kbFileInput", [
      { name: "Каталог.xlsx", mimeType: XLSX_MIME, buffer: fs.readFileSync(path.join(__dirname, "fixtures", "pictures.xlsx")) },
      { name: "старый.doc", mimeType: "application/msword", buffer: Buffer.from("x") }]);
    await p.waitForSelector(".kb-row"); 
    eq(await p.$$eval(".kb-row-name", (a) => a.map((x) => x.textContent)), ["Каталог.xlsx"], ".doc отклонён, .xlsx загружен");
    const [v] = await Promise.all([d.ctx.waitForEvent("page"), p.click(".kb-row-name")]);
    await v.waitForSelector(".vw-grid"); await v.waitForTimeout(600);
    eq(await v.$$eval(".vw-sheet-tab", (a) => a.map((t) => t.textContent)), ["Каталог", "Схема"], "листы вкладками");
    eq(await v.$$eval(".vw-floatpic", (a) => a.filter((i) => i.naturalWidth > 0).length), 4, "картинки на листе");
    await v.click('.vw-sheet-tab[data-i="1"]'); await v.waitForTimeout(400);
    eq(await v.$$eval(".vw-floatpic", (a) => a.filter((i) => i.naturalWidth > 0).length), 1, "картинка на втором листе");
    await v.mouse.move(300, 300); await v.keyboard.down("Control"); await v.mouse.wheel(0, -200); await v.keyboard.up("Control"); await v.waitForTimeout(100);
    assert(parseInt(await v.textContent("#vwZoomReset"), 10) > 100, "Ctrl + колесо увеличивает");
    // сменщик на телефоне (приложение на главном экране): только просмотр, файл — в том же окне
    const d2 = await device(s, { login: "sklad", role: "shift", width: 390, touch: true, standalone: true }), q = await d2.open("/baza/");
    eq(await q.isVisible("#kbNewBtn"), false, "сменщик: нет «+»");
    await q.tap(".t-card"); await q.waitForTimeout(200);
    eq(await q.$$eval("[data-fact], .t-menu-btn", (a) => a.length), 0, "сменщик: нет кнопок правки");
    await q.tap(".kb-row"); await q.waitForSelector(".vw-grid");
    await q.tap("#vwBack"); await q.waitForTimeout(400);
    eq(await q.isVisible(".kb-row"), true, "«назад» возвращает в ячейку");
    eq(d.errors.concat(d2.errors), [], "ошибки страницы"); await d.close(); await d2.close();
  },
  async "номера: мувер сканирует, второй клеит, статусы, дубль, история"() {
    const s = seededServer();
    s.db.plate_jobs.push({ id: "old1", day: "2026-01-01", code: "HC001A", need: ["front"], done: ["front"], status: "done", author: "ilya", taken_by: "ilya", created_at: "2026-01-01T10:00:00Z", updated_at: "2026-01-01T10:00:00Z" });
    const a = await device(s, { login: "nikita", role: "mover", width: 390, touch: true }), p = await a.open("/nomera/");
    // разбор QR: в нём ссылка с номером
    eq(await p.evaluate(() => [parseCode("https://go.yandex/scooters?number=HC188A"), parseCode("hc188a"), parseCode("https://example.com/")]), ["HC188A", "HC188A", ""], "номер из QR");
    eq(await p.isVisible("#nmCaret"), false, "у мувера нет меню разделов");
    // ручной ввод → выбор номеров: передний и задний
    await p.fill("#nmManualInput", "hc188a"); await p.tap("#nmManualBtn"); await p.waitForTimeout(100);
    eq(await p.textContent("#nmPickCode"), "HC188A", "номер в окне");
    await p.tap("#nmPickYes"); await p.waitForTimeout(100);
    eq(await p.$$eval("#nmList .nm-card", (c) => c.length), 0, "без выбора номеров не отправляется");
    await p.tap('#nmOpts [data-p="front"]'); await p.tap('#nmOpts [data-p="rear"]'); await p.tap("#nmPickYes"); await p.waitForTimeout(200);
    eq(await p.$$eval("#nmList .nm-card .nm-plates .nm-pl.need", (c) => c.map((x) => x.textContent)), ["Пер", "Зад"], "в очереди: передний и задний");
    // второй мувер сидит за столом: видит самокат и берёт его
    const b = await device(s, { login: "ilya", role: "mover" }), q = await b.open("/nomera/");
    eq(await q.$$eval("#nmList .nm-num", (c) => c.map((x) => x.textContent)), ["HC188A"], "второй мувер видит самокат");
    eq(await q.textContent("#nmCntQueue"), "1", "счётчик очереди");
    await q.click('#nmList [data-act="take"]'); await q.waitForTimeout(150);
    eq(await q.$$eval("#nmList .nm-card", (c) => c.length), 0, "взятый уходит из очереди");
    await q.click('#nmFilter [data-f="work"]');
    eq(await q.textContent("#nmList .nm-st"), "В работе", "статус «В работе»");
    eq(s.db.plate_jobs.find((r) => r.code === "HC188A").taken_by, "ilya", "кто делает");
    await q.click('#nmList .nm-pl[data-p="front"]'); await q.waitForTimeout(150);
    eq(await q.$$eval("#nmList .nm-pl.done", (c) => c.length), 1, "передний отмечен");
    await q.click('#nmList [data-act="finish"]'); await q.waitForTimeout(150);
    eq(s.db.plate_jobs.find((r) => r.code === "HC188A").status, "done", "все отмечены — «Готово»");
    // повторный скан: «Уже в очереди», потом «Редактировать»
    await p.evaluate(() => refresh()); await p.waitForTimeout(150);
    await p.fill("#nmManualInput", "HC188A"); await p.tap("#nmManualBtn"); await p.waitForTimeout(100);
    eq(await p.textContent("#nmPickTitle"), "Уже в очереди", "дубль: сообщение");
    assert((await p.textContent("#nmPickExists")).includes("передний, задний"), "дубль: какие номера");
    await p.tap("#nmPickYes"); await p.waitForTimeout(80);
    eq(await p.textContent("#nmPickTitle"), "Изменить номера", "«Редактировать»");
    await p.tap('#nmOpts [data-p="left"]'); await p.tap("#nmPickYes"); await p.waitForTimeout(200);
    const job = s.db.plate_jobs.find((r) => r.code === "HC188A");
    eq([job.need, job.status], [["front", "rear", "left"], "work"], "добавили левый — снова в работе");
    // убрать из очереди может любой мувер
    await q.evaluate(() => refresh()); await q.waitForTimeout(150);
    await q.click('#nmFilter [data-f="all"]'); await q.click('#nmList [data-act="del"]'); await q.click("#nmDelYes"); await q.waitForTimeout(150);
    eq(s.db.plate_jobs.filter((r) => r.day === TODAY()).length, 0, "убрано из очереди");
    // история: прошлый день отдельным списком, только чтение
    await q.click("#nmTabHist"); await q.waitForTimeout(150);
    eq(await q.$$eval("#nmHistList .nm-day", (c) => c.length), 1, "в истории один день");
    await q.click("#nmHistList .nm-day"); await q.waitForTimeout(80);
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
    for (const url of ["/uchet/", "/baza/", "/zakaz/"]) { const x = await a.open(url); await x.waitForTimeout(300); assert(x.url().includes("/nomera/"), "мувера из " + url + " уводит в «Номера»"); }
    const r = await device(s, { login: "ivan", role: "repair" }), z = await r.open("/nomera/"); await z.waitForTimeout(300);
    assert(z.url().includes("/zakaz/"), "ремонтника из «Номеров» уводит в заявки");
    const h = await device(s, { login: "hleb", role: "requester" }), u = await h.open("/uchet/");
    eq(await u.isVisible("#modNomeraLink") || await u.evaluate(() => !document.getElementById("modNomeraLink").hidden), true, "у hleb в меню есть «Номера»");
    const n = await h.open("/nomera/"); eq(await n.isVisible("#nmCaret"), true, "у hleb есть меню разделов");
    eq(await n.$$eval("#modMenuPanel .mod-item", (c) => c.map((x) => x.textContent)), ["Учёт потребления", "База знаний", "Номера"], "пункты меню");
    // сервер не пускает посторонних: ремонтник не добавляет
    eq(s.handle({ op: "query", login: "ivan", args: { table: "plate_jobs", op: "insert", filters: [], payload: { code: "HC1", need: ["front"] } } }).error != null, true, "ремонтник не добавляет");
    eq(a.errors.concat(r.errors, h.errors), [], "ошибки страницы"); await a.close(); await r.close(); await h.close();
  },
  async "бригадир: учёт, «Заказы» и «Номера», доступ как у hleb к заказам"() {
    const s = seededServer();
    s.seed("potreblenie_catalog_v1", { parts: STOCK.map((x) => ({ code: x.code, name: x.name, model: x.model || "", ocqty: x.qty })), consumables: [] });
    s.db.parts_orders.push({ id: "o1", author: "ivan", items: [{ code: "111", name: "Болт М6", qty: 2 }], status: "new", created_at: "2026-01-01T10:00:00Z", sent_at: "2026-01-01T10:01:00Z", accounted_at: null, updated_at: "2026-01-01T10:01:00Z" });
    const f = await device(s, { login: "brig", role: "foreman" }), u = await f.open("/uchet/"); await u.waitForTimeout(300);
    assert(u.url().includes("/uchet/"), "бригадира не переадресует");
    eq(await u.evaluate(() => ["tabOrdersBtn", "tabWarehouseBtn", "tabOneCBtn", "tabInvBtn", "tabMapBtn"].map((id) => { const e = document.getElementById(id); return !e.hidden && getComputedStyle(e).display !== "none"; })), [true, true, false, false, false], "вкладки: «Заказы» и «Склад» есть, «1С», инвентаризации и карты нет");
    eq(await u.evaluate(() => !document.getElementById("modNomeraLink").hidden), true, "в меню есть «Номера»");
    // учёт как у сменщика: склад — каталог с сервера, правок нет
    await u.evaluate(() => document.getElementById("tabWarehouseBtn").click()); await u.waitForTimeout(300);
    eq(await u.$$eval("#wh-body-parts .wh-card, #wh-body-parts tr", (c) => c.length) > 0, true, "склад показан из каталога");
    eq(await u.$$eval(".wh-menu-btn", (b) => b.filter((x) => getComputedStyle(x).display !== "none").length), 0, "на «Складе» нет кнопок правки");
    eq(await u.evaluate(() => isShift() && warehouse.parts.length), 4, "данные склада — из каталога");
    await u.waitForTimeout(450); await u.evaluate(() => document.getElementById("tabOrdersBtn").click()); await u.waitForTimeout(400);
    eq(await u.$$eval("#ordCards .t-card", (c) => c.length), 1, "бригадир видит заказ ремонтника");
    const k = await f.open("/baza/"); eq(await k.evaluate(() => !document.getElementById("modNomeraLink").hidden), true, "в «Базе знаний» есть пункт «Номера»");
    const n = await f.open("/nomera/"); eq(await n.isVisible("#nmCaret"), true, "в «Номерах» есть меню разделов");
    await n.fill("#nmManualInput", "HC777B"); await n.click("#nmManualBtn"); await n.click('#nmOpts [data-p="front"]'); await n.click("#nmPickYes"); await n.waitForTimeout(150);
    eq(s.db.plate_jobs.length, 1, "бригадир добавляет самокат");
    const r = await device(s, { login: "ivan", role: "repair" }); const z = await r.open("/nomera/"); await z.waitForTimeout(300);
    assert(z.url().includes("/zakaz/"), "ремонтник по-прежнему в заявках");
    eq(f.errors, [], "ошибки страницы"); await f.close(); await r.close();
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
    await p.tap("#nmScanBtn"); await p.waitForTimeout(400);
    eq(await p.isVisible("#nmTorchBtn"), true, "кнопка фонарика есть, если камера умеет");
    await p.tap("#nmTorchBtn"); await p.waitForTimeout(100);
    eq([await p.textContent("#nmTorchBtn"), await p.evaluate(() => window.__torch)], ["Фонарик: вкл", [true]], "фонарик включён");
    await p.tap("#nmTorchBtn"); await p.waitForTimeout(100);
    eq(await p.textContent("#nmTorchBtn"), "Фонарик: выкл", "фонарик выключен");
    await p.tap("#nmTorchBtn"); await p.tap("#nmScanClose"); await p.waitForTimeout(150);
    eq((await p.evaluate(() => window.__torch)).slice(-1), [false], "при закрытии сканера фонарик гасится");
    await p.tap("#nmScanBtn"); await p.waitForTimeout(300); await p.tap("#nmScanClose"); await p.tap("#nmScanBtn"); await p.waitForTimeout(300);
    eq(await p.evaluate(() => window.__gum), 1, "камера запрошена один раз — разрешение не спрашивается заново");
    await p.tap("#nmScanClose");
    // «Уже в очереди» — крупная плашка
    await p.fill("#nmManualInput", "HC188A"); await p.tap("#nmManualBtn"); await p.waitForTimeout(150);
    eq(await p.$eval("#nmPick", (e) => e.classList.contains("nm-dupmode")), true, "режим «Уже в очереди»");
    eq(await p.$eval("#nmPickTitle", (e) => parseFloat(getComputedStyle(e).fontSize) >= 20), true, "заголовок крупный");
    await p.tap("#nmPickYes"); await p.waitForTimeout(80);
    eq(await p.$eval("#nmPick", (e) => e.classList.contains("nm-dupmode")), false, "в режиме правки плашки нет");
    eq(a.errors, [], "ошибки страницы"); await a.close();
  }
};

(async () => {
  const only = process.argv[2];
  const srv = await startStatic(); base = srv.url;
  browser = await chromium.launch();
  let failed = 0;
  // тесты независимы (у каждого свой поддельный сервер и свой контекст браузера) — гоняем по нескольку сразу
  const queue = Object.entries(tests).filter(([name]) => !only || name.includes(only));
  const jobs = Math.max(1, +process.env.JOBS || 3);
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    for (let q; (q = queue.shift());) {
      const [name, fn] = q, t0 = Date.now();
      try { await fn(); console.log("✓ " + name + (process.env.TIME ? `  (${((Date.now() - t0) / 1000).toFixed(1)} с)` : "")); }
      catch (e) { failed++; console.log("✗ " + name + "\n    " + String(e.message).split("\n")[0] + (process.env.DBG ? "\n" + e.stack : "")); }
    }
  }));
  await browser.close(); srv.close();
  console.log(failed ? `\nНе прошло: ${failed}` : "\nВсе тесты прошли");
  process.exit(failed ? 1 : 0);
})();
