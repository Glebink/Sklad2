/* Общие инструменты тестов: статический сервер, «устройство» (контекст браузера), ожидание, проверки, начальные данные. */
const http = require("http"), fs = require("fs"), path = require("path");
const { makeServer } = require("./fake-server");
const ROOT = path.resolve(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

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
// В подделку входа — настоящие правила доступа к разделам (Auth.access, Auth.crewHome) из auth.js
const AUTH_SRC = fs.readFileSync(path.join(__dirname, "..", "auth.js"), "utf8");
const ACCESS_SRC = AUTH_SRC.slice(AUTH_SRC.indexOf("  var ACCESS_DEF"), AUTH_SRC.indexOf("\n", AUTH_SRC.indexOf("  function crewHome(c)")));
const FAKE_AUTH = fs.readFileSync(path.join(__dirname, "fake-auth.js"), "utf8").replace("/*__ACCESS__*/", () => ACCESS_SRC);
async function device(server, { login = "hleb", role = "requester", width = 1280, height = 800, touch = false, standalone = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  ctx.setDefaultTimeout(5000);
  const errors = [];
  await ctx.route(/\/auth\.js/, (r) => r.fulfill({ contentType: "application/javascript", body: FAKE_AUTH.replace("__LOGIN__", login).replace("__ROLE__", role).replace("__FLAGS__", JSON.stringify(server.handle({ op: "me", login }).data)) }));
  await ctx.route(/\/__srv$/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(server.handle(JSON.parse(r.request().postData()))) }));
  if (standalone) await ctx.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
  ctx.on("page", (pg) => {
    pg.on("pageerror", (e) => errors.push(e.message));
    pg.on("dialog", (d) => d.accept());
  });
  const open = async (url) => { const p = await ctx.newPage(); await p.goto(base + url); await quiet(p, 350); return p; };
  return { ctx, open, errors, close: () => ctx.close() };
}
const sync = (p) => p.evaluate(() => syncNow("safe"));
// Вкладка из «Ещё» (Карта, Инвентаризация): раскрыть «Ещё» и нажать пункт
async function openTab(p, sel, tap) {
  if (!(await p.isVisible(sel))) { await (tap ? p.tap("#tabMoreBtn") : p.click("#tabMoreBtn")); await quiet(p, 60); }
  await (tap ? p.tap(sel) : p.click(sel));
}
// Карта: кнопка из меню «+ Добавить ▾» или «⋯» — сначала раскрыть меню; вид — «План» / «3D» / «Спереди»
async function mapBtn(p, sel, tap) {
  if (!(await p.isVisible(sel))) {
    const opener = await p.$eval(sel, (e) => e.closest("#mapAddPanel") ? "#mapAddBtn" : e.closest("#mapMorePanel") ? "#mapMoreBtn" : null);
    if (opener) await (tap ? p.tap(opener) : p.click(opener));
  }
  await (tap ? p.tap(sel) : p.click(sel));
}
async function mapView(p, v) { await p.evaluate((v) => mapSetView(v), v); await quiet(p, 120); }
// Вместо «подожди N мс»: ждём, пока страница перестанет меняться (60 мс без изменений и два кадра).
// Запасной вариант: если страница не успокаивается 3 с — идём дальше, и проверка покажет настоящую ошибку.
// Страница перезагрузилась во время ожидания — обычная пауза на N мс.
// Ещё ждём конец «защиты» вкладок: приложение игнорирует второе нажатие на вкладку раньше чем через 400 мс (lastTabSwitch).
async function quiet(page, ms = 100) {
  try {
    await page.waitForFunction(() => typeof lastTabSwitch === "undefined" || Date.now() - lastTabSwitch >= 400, null, { timeout: 3000 });
    await page.evaluate(([calm, cap]) => new Promise((resolve) => {
      let t, capT, done = false;
      const fin = () => { if (done) return; done = true; mo.disconnect(); clearTimeout(t); clearTimeout(capT); resolve(); };
      const arm = () => { clearTimeout(t); t = setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(fin)), calm); };
      const mo = new MutationObserver(arm);
      mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      capT = setTimeout(fin, cap);
      arm();
    }), [Math.min(ms, 60), 3000]);
  } catch (e) { await page.waitForTimeout(ms); }
}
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
  await quiet(p, 150);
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

// Браузер и адрес статического сервера задаёт run.js перед запуском сценариев.
function init(b, url) { browser = b; base = url; }

module.exports = { mapBtn, mapView, openTab, init, startStatic, ROOT, XLSX_MIME, makeServer, fs, path, device, sync, quiet, tick, addBox, names, addItem, assert, eq, STOCK, seededServer, TODAY, makeXlsx };
