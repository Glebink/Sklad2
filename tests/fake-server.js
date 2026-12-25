/* Поддельный сервер для тестов: sklad_kv, kb_cells, заказы, номера, файлы — всё в памяти.
   Права ролей повторяют правила настоящего сервера (RLS и триггеры). */
const path = require("path"), fs = require("fs");
/* ---------- поддельный сервер: sklad_kv, kb_cells, файлы ---------- */
function makeServer() {
  let tick = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++tick * 1000).toISOString();
  const db = { sklad_kv: [], kb_cells: [], parts_orders: [], user_avatars: [], push_subs: [], plate_jobs: [], files: {},
    profiles: [{ login: "hleb", name: "Заявитель", role: "requester" }, { login: "ivan", name: "Иван", role: "repair" }, { login: "petr", name: "Пётр", role: "repair" }, { login: "nikita", name: "Никита", role: "mover" }, { login: "ilya", name: "Илья", role: "mover" }, { login: "brig", name: "Борис", role: "foreman" }, { login: "boss", name: "Начальник", role: "boss" }] };
  // доступ к разделам (profiles.nomera / zakaz / sklad) — стартовый набор по должности, как account_set_title на сервере
  const startFlags = (role) => ({ nomera: role === "mover" || role === "foreman", zakaz: role === "repair" || role === "foreman", sklad: role === "repair" || role === "foreman" || role === "boss" });
  db.profiles.forEach((p) => Object.assign(p, startFlags(p.role)));
  const match = (row, filters) => filters.every(([k, op, v]) => (op === "in" ? v.includes(row[k]) : op === "lt" ? row[k] < v : row[k] === v));
  // parts_orders — права как в RLS и триггере на сервере
  const ROLES = { hleb: "requester", sklad: "shift", boss: "boss" };
  const profOf = (l) => db.profiles.find((p) => p.login === l);
  const roleOf = (l) => (profOf(l) || {}).role || ROLES[l] || "repair";
  const isCrew = (l) => ["repair", "mover", "foreman"].includes(roleOf(l));   // бригадир — как ремонтник
  const flag = (l, k) => { const p = profOf(l); return p ? !!p[k] : !!startFlags(roleOf(l))[k]; };
  const crewZakaz = (l) => isCrew(l) && flag(l, "zakaz");
  const isHleb = (l) => l === "hleb" || (roleOf(l) === "boss" && flag(l, "zakaz"));   // начальник с «Заказами» — как hleb в заказах (app_orders_staff)
  const ordSee = (r, login) => r.author === login || (isHleb(login) && !!r.sent_at);
  const ordEdit = (r, login) => isCrew(login) ? r.author === login && (r.status === "new" || r.status === "picking") && !r.accounted_at : isHleb(login) && !!r.sent_at;
  function ordersQuery(q, login) {
    const rows = db.parts_orders, copy = (x) => JSON.parse(JSON.stringify(x));
    if (q.op === "insert") {
      if (!crewZakaz(login)) return { error: { message: "RLS: создаёт только ремонтник с включённым «Заказом»" } };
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
    const mine = (r) => r.login === login && crewZakaz(login);
    if (q.op === "upsert") {
      if (q.payload.login !== login || !crewZakaz(login)) return { error: { message: "RLS user_avatars" } };
      const r = db.user_avatars.find((x) => x.login === login);
      if (r) r.data = q.payload.data; else db.user_avatars.push({ login, data: q.payload.data });
      return { data: null };
    }
    if (q.op === "delete") { db.user_avatars = db.user_avatars.filter((r) => !(match(r, q.filters) && mine(r))); return { data: null }; }
    const out = db.user_avatars.filter((r) => match(r, q.filters) && (r.login === login || login === "hleb"));
    return { data: q.single ? out[0] || null : JSON.parse(JSON.stringify(out)) };
  }
  // plate_jobs — права как в RLS (hleb, бригадир и «парни» с «Номерами»; менять и убирать — только сегодняшние) и триггер plate_jobs_guard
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
    const copy = (x) => JSON.parse(JSON.stringify(x)), role = roleOf(login), ok = role === "requester" || (["repair", "mover", "foreman", "boss"].includes(role) && flag(login, "nomera"));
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
  // push_subs — адреса устройств для уведомлений: свои читает и удаляет каждый, писать (пока) может только hleb (политики push_subs_own_*)
  function pushSubsQuery(q, login) {
    if (q.op === "upsert" || q.op === "insert") {
      if (q.payload.login !== login || login !== "hleb") return { error: { message: "RLS push_subs" } };
      const r = db.push_subs.find((x) => x.endpoint === q.payload.endpoint);
      if (r) Object.assign(r, q.payload); else db.push_subs.push({ created_at: stamp(), ...q.payload });
      return { data: null };
    }
    if (q.op === "delete") { db.push_subs = db.push_subs.filter((r) => !(match(r, q.filters) && r.login === login)); return { data: null }; }
    return { data: JSON.parse(JSON.stringify(db.push_subs.filter((r) => match(r, q.filters) && r.login === login))) };
  }
  // Edge-функция order-push: key — открытый ключ, test — тестовое уведомление себе (только hleb)
  function fnCall({ fn, body }, login) {
    if (fn !== "order-push") return { error: { message: "нет функции " + fn } };
    if (body.action === "key") return { data: { key: "B" + "A".repeat(86) } };
    if (body.action === "test") return login === "hleb" ? { data: { sent: db.push_subs.filter((r) => r.login === login).length } } : { error: { message: "forbidden" } };
    return { error: { message: "unknown action" } };
  }
  function query(q, login) {
    if (q.table === "push_subs") return pushSubsQuery(q, login);
    if (q.table === "plate_jobs") return platesQuery(q, login);
    if (q.table === "parts_orders") return ordersQuery(q, login);
    if (q.table === "user_avatars") return avatarsQuery(q, login);
    if (q.table === "profiles" && q.op !== "select") return { error: { message: "RLS profiles" } };
    // sklad_kv: «парню» — только каталог и только с включённым «Заказом» (sklad_kv_repair)
    if (q.table === "sklad_kv" && isCrew(login)) {
      if (q.op !== "select") return { error: { message: "RLS sklad_kv" } };
      if (!crewZakaz(login)) return { data: q.single ? null : [] };
      if (!q.filters.some(([k, , v]) => k === "key" && v === "potreblenie_catalog_v1")) return { data: q.single ? null : [] };
    }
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
    const prof = (l) => db.profiles.find((p) => p.login === l && ["repair", "mover", "foreman", "boss"].includes(p.role));
    if (fn === "accounts_list") return { data: db.profiles.map((p) => ({ login: p.login, name: p.name, role: p.role, disabled: disabled.has(p.login), password: passwords[p.login] || null })) };
    if (fn === "account_create") {
      const l = args.p_login.toLowerCase();
      if (db.profiles.some((p) => p.login === l)) return { error: { message: "Логин " + l + " уже занят" } };
      if (args.p_password.length < 6) return { error: { message: "Пароль — не меньше 6 символов" } };
      const role = ({ "Мувер": "mover", "Бригадир": "foreman" })[args.p_title] || "repair";
      db.profiles.push({ login: l, name: args.p_name || args.p_login, role, title: args.p_title || "Ремонтник", ...startFlags(role) }); passwords[l] = args.p_password.toLowerCase();
      return { data: null };
    }
    const p = prof(args.p_login);
    if (!p) return { error: { message: "Нет аккаунта ремонтника" } };
    if (fn === "account_set_password") passwords[p.login] = args.p_password.toLowerCase();
    if (fn === "account_set_name") p.name = args.p_name;
    if (fn === "account_set_photos") p.photos = args.p_on;
    if (fn === "account_set_title" && p.role === "boss") return { error: { message: "Должность начальника не меняется" } };
    if (fn === "account_set_title") { p.title = args.p_title; p.role = ({ "Мувер": "mover", "Бригадир": "foreman" })[args.p_title] || "repair"; Object.assign(p, startFlags(p.role)); }
    if (fn === "account_set_access") {
      if (!["nomera", "zakaz", "sklad"].includes(args.p_flag)) return { error: { message: "Неизвестный доступ" } };
      p[args.p_flag] = !!args.p_on;
    }
    if (fn === "account_set_disabled") { if (args.p_disabled) disabled.add(p.login); else disabled.delete(p.login); }
    return { data: null };
  }
  function handle({ op, login, args }) {
    if (op === "rpc") return rpc(args, login);
    if (op === "fn") return fnCall(args, login);
    if (op === "me") return { data: { role: roleOf(login), login, nomera: flag(login, "nomera"), zakaz: flag(login, "zakaz"), sklad: flag(login, "sklad") } };   // для Auth.loadRole
    if (op === "query") return query(args, login);
    if (op === "upload") {
      const me = db.profiles.find((x) => x.login === login) || {};
      const ok = args.bucket === "order_photos" ? crewZakaz(login) && args.path.split("/")[0] === login && me.photos !== false : login === "hleb";
      if (!ok) return { error: { message: "denied" } };
      db.files[args.path] = args.data; return { data: {} };
    }
    if (op === "download") { (db.downloads = db.downloads || []).push(args.path); return db.files[args.path] ? { data: db.files[args.path] } : { error: { message: "not found" } }; }
    if (op === "remove") { args.paths.forEach((p) => delete db.files[p]); return { data: [] }; }
    return { error: { message: "неизвестная операция " + op } };
  }
  const kv = (key) => (db.sklad_kv.find((r) => r.key === key) || {}).value;
  const seed = (key, value) => db.sklad_kv.push({ key, value, updated_at: stamp() });
  return { handle, kv, seed, db };
}

/* ---------- раздача файлов репозитория ---------- */

module.exports = { makeServer };
