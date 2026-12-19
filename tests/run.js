#!/usr/bin/env node
/* Тесты приложения в браузере (Playwright) с поддельным сервером — см. fake-server.js и fake-auth.js.
   Запуск из корня репозитория:  node tests/run.js  [часть названия теста]
   Нужен Playwright с Chromium (в облачной сессии уже стоит). Настоящий Supabase не трогается.
   Сценарии лежат по разделам: uchet.js, sklad.js, karta.js, zakazy.js, nomera.js, baza-akkaunty.js, sync.js.
   Общие инструменты — helpers.js. */
const { chromium } = require("playwright");
const { init, startStatic } = require("./helpers");

const tests = Object.assign({}, ...["uchet", "sklad", "karta", "zakazy", "nomera", "baza-akkaunty", "sync"].map((f) => require("./" + f)));

(async () => {
  const only = process.argv[2];
  const srv = await startStatic(), browser = await chromium.launch();
  init(browser, srv.url);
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
