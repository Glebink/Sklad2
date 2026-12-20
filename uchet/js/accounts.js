/* Учёт потребления — «Аккаунты» в окне профиля (только hleb).
   Широкая таблица «парней» (ремонтники, электронщики, муверы, бригадиры), по группам должностей:
   имя, логин / пароль, должность и переключатели —
     «Номера» / «Заказ» / «Склад» — какие разделы открыты (profiles.nomera / zakaz / sklad). У ремонтника и мувера
       «Склад» — вкладка с остатками внутри «Заказа» (без «Заказа» не работает); у бригадира и начальника «Заказ» —
       вкладка «Заказы» учёта, «Склад» — вкладка «Склад», «Фото» не нужно. Должность задаёт стартовый набор, дальше — вручную;
     «Фото» — может фотографировать детали в заказах (profiles.photos);
     «Вкл» — может входить (выключенный не войдёт, его заказы остаются).
   hleb и сменщик — отдельным списком «Служебные», без переключателей.
   На телефоне строки таблицы — карточки.
   Работает через функции сервера (accounts_list, account_create, account_set_password, account_set_title,
   account_set_name, account_set_disabled, account_set_photos, account_set_access) — они же проверяют, что это hleb.
   Пароль хранится копией для hleb (account_passwords) — так решили 24.11; пароли — строчными.
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
const ACC_ROLE = { requester: "Заявитель", boss: "Начальник", shift: "Сменщик", repair: "Ремонтник", mover: "Мувер", foreman: "Бригадир" };
const ACC_TITLES = ["Ремонтник", "Электронщик", "Мувер", "Бригадир"];
const ACC_CREW = ["repair", "mover", "foreman", "boss"];   // в таблице с переключателями; hleb и сменщик — «Служебные»
const ACC_STAFF = ["boss"];   // начальнику «Заказ» — вкладка «Заказы» учёта, «Склад» — вкладка «Склад»; «Фото» не нужно. Бригадир — как ремонтник
// столбцы-переключатели: ключ, заголовок, подсказка
const ACC_SW = [
  ["nomera", "Номера", "Раздел «Номера» — номера на самокаты"],
  ["zakaz", "Заказ", "Раздел «Заказ» — заявки на детали"],
  ["sklad", "Склад", "Вкладка «Склад» и остатки в «Заказе»"],
  ["photos", "Фото", "Может фотографировать детали в заказах"],
  ["enabled", "Вкл", "Аккаунт включён — может входить"]
];
let accRows = [], accProf = {};   // accProf: логин → { photos, title, nomera, zakaz, sklad } из profiles
function accMsg(text, err) {
  const el = document.getElementById("accMsg");
  el.textContent = text || ""; el.classList.toggle("err", !!err);
}
async function accRpc(fn, args) {
  const r = await Auth.withTimeout(Auth.sb.rpc(fn, args || {}), 15000);
  if (r.error) throw r.error;
  return r.data;
}
async function accLoad() {
  try {
    const [rows, p] = await Promise.all([accRpc("accounts_list"), Auth.withTimeout(Auth.sb.from("profiles").select("login, photos, title, nomera, zakaz, sklad"), 15000)]);
    accRows = rows || [];
    accProf = {};
    ((p && p.data) || []).forEach((x) => { accProf[x.login] = x; });
    accRender();
  }
  catch (e) { document.getElementById("accList").innerHTML = `<div class="t-empty">Не загрузилось (нет связи?): ${escapeHtml(accErr(e))}</div>`; }
}
function accTitleOf(a) { if (a.role === "boss") return "Начальник"; const t = (accProf[a.login] || {}).title; return ACC_TITLES.includes(t) ? t : ({ mover: "Мувер", foreman: "Бригадир" })[a.role] || "Ремонтник"; }
// значение переключателя k у аккаунта a; off — нельзя менять (и почему)
function accSw(a, k) {
  const p = accProf[a.login] || {}, staff = ACC_STAFF.includes(a.role);
  if (k === "enabled") return { on: !a.disabled };
  if (k === "photos") return staff ? { none: true } : { on: p.photos !== false };
  if (k === "sklad" && !p.zakaz && !staff) return { on: !!p.sklad, lock: "Сначала включите «Заказ»", dim: true };
  return { on: !!p[k] };
}
function accSwitch(a, [k, label, tip]) {
  const v = accSw(a, k);
  if (v.none) return `<span class="acc-switch c-${k} acc-none" title="Не нужно этой должности">—</span>`;
  return `<label class="acc-switch c-${k}${v.lock ? " lock" : ""}${v.dim ? " dim" : ""}" title="${escapeHtml(v.lock || tip)}"><span class="acc-sw-label">${label}</span>`
    + `<input type="checkbox" data-sw="${k}"${v.on ? " checked" : ""}${v.lock ? " disabled" : ""}><span class="acc-knob"></span></label>`;
}
function accCrewRow(a) {
  const t = accTitleOf(a);
  return `<div class="acc-row${a.disabled ? " off" : ""}" data-login="${escapeHtml(a.login)}">`
    + `<div class="acc-who"><b>${escapeHtml(a.name || a.login)}</b>${a.disabled ? `<span class="acc-role">отключён</span>` : ""}`
    + `<div class="acc-cred mono">${escapeHtml(a.login)} / ${a.password ? escapeHtml(a.password) : "—"}</div></div>`
    + `<div class="acc-tcell">${a.role === "boss" ? `<span class="acc-title-fixed">Начальник</span>`
      : `<select class="acc-title-sel" data-title aria-label="Должность">${ACC_TITLES.map((x) => `<option${x === t ? " selected" : ""}>${x}</option>`).join("")}</select>`}</div>`
    + `<div class="acc-sws">${ACC_SW.map((c) => accSwitch(a, c)).join("")}</div>`
    + `<div class="acc-btns"><button class="util" data-act="name">Имя</button><button class="util" data-act="pass">Пароль</button></div>`
    + `</div>`;
}
function accRender() {
  const crew = accRows.filter((a) => ACC_CREW.includes(a.role));
  const on = crew.filter((a) => !a.disabled), byTitle = (ts) => on.filter((a) => ts.includes(accTitleOf(a)));
  const groups = [
    ["Ремонтники и электронщики", byTitle(["Ремонтник", "Электронщик"])],
    ["Муверы", byTitle(["Мувер"])],
    ["Бригадиры и начальник", byTitle(["Бригадир", "Начальник"])],
    ["Отключённые", crew.filter((a) => a.disabled)]
  ].filter((g) => g[1].length);
  // шапка таблицы: над «Номера / Заказ / Склад» — «Разделы», над «Фото / Вкл» — «Права»
  const head = `<div class="acc-head-row" aria-hidden="true"><div class="acc-who">Сотрудник</div><div class="acc-tcell">Должность</div>`
    + `<div class="acc-sws"><span class="acc-zone-cap z-sec">Разделы</span><span class="acc-zone-cap z-acc">Права</span>`
    + ACC_SW.map(([k, label]) => `<span class="acc-hcell c-${k}">${label}</span>`).join("") + `</div><div class="acc-btns"></div></div>`;
  const rest = accRows.filter((a) => !ACC_CREW.includes(a.role));
  document.getElementById("accList").innerHTML = (crew.length ? `<div class="acc-table">${head}`
      + groups.map(([name, list]) => `<div class="acc-group">${escapeHtml(name)} <span>${list.length}</span></div>` + list.map(accCrewRow).join("")).join("")
      + `</div>` : `<div class="t-empty">Аккаунтов сотрудников нет — создайте кнопкой «+».</div>`)
    + (rest.length ? `<div class="acc-group acc-group-plain">Служебные</div><div class="acc-plain">` + rest.map((a) =>
        `<div class="acc-prow" data-login="${escapeHtml(a.login)}"><b>${escapeHtml(a.name || a.login)}</b><span class="acc-role">${ACC_ROLE[a.role] || escapeHtml(a.role || "")}</span>`
        + `<span class="acc-cred mono">${escapeHtml(a.login)} / ${a.password ? escapeHtml(a.password) : "—"}</span></div>`).join("") + `</div>` : "");
}
function accErr(e) { return (e && (e.message || e.error_description)) || String(e); }
async function accDo(fn, args, done) {
  accMsg("Сохраняю…");
  try { await accRpc(fn, args); accMsg(done); await accLoad(); }
  catch (e) { accMsg(accErr(e), true); }
}
document.getElementById("accList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const a = accRows.find((x) => x.login === b.closest(".acc-row").dataset.login);   // кнопки есть только у «парней»
  if (!a) return;
  if (b.dataset.act === "name") {
    const v = prompt("Имя для " + a.login + " (видно в заказах):", a.name || "");
    if (v != null && v.trim() && v.trim() !== a.name) accDo("account_set_name", { p_login: a.login, p_name: v.trim() }, "Имя изменено.");
  } else if (b.dataset.act === "pass") {
    const v = prompt("Новый пароль для " + a.login + " (от 6 символов, регистр не важен):", "");
    if (v != null && v.trim()) accDo("account_set_password", { p_login: a.login, p_password: v.trim() }, "Пароль изменён.");
  }
});
document.getElementById("accList").addEventListener("change", (e) => {
  const c = e.target, row = c.closest(".acc-row");
  if (!row) return;
  const login = row.dataset.login, k = c.dataset.sw;
  if (c.matches("[data-title]")) {
    accDo("account_set_title", { p_login: login, p_title: c.value }, "Должность " + login + ": " + c.value + " — разделы выставлены по должности.");
  } else if (k === "photos") {
    accDo("account_set_photos", { p_login: login, p_on: c.checked }, c.checked ? "Фото разрешены: " + login + "." : "Фото запрещены: " + login + ".");
  } else if (k === "enabled") {
    if (!c.checked && !confirm("Выключить " + login + "? Войти он не сможет, заказы останутся.")) { c.checked = true; return; }
    accDo("account_set_disabled", { p_login: login, p_disabled: !c.checked }, c.checked ? "Аккаунт включён: " + login + "." : "Аккаунт выключен: " + login + ".");
  } else if (k) {
    accDo("account_set_access", { p_login: login, p_flag: k, p_on: c.checked }, login + ": «" + ACC_SW.find((x) => x[0] === k)[1] + "» — " + (c.checked ? "вкл." : "выкл."));
  }
});
// «+» вверху — показать / скрыть форму нового аккаунта
function accNewShow(on) {
  document.getElementById("accNewForm").hidden = !on;
  const b = document.getElementById("accNewToggle");
  b.textContent = on ? "−" : "+"; b.classList.toggle("on", on);
  if (on) setTimeout(() => document.querySelector('#accNewForm [name="login"]').focus(), 50);
}
document.getElementById("accNewToggle").addEventListener("click", () => accNewShow(document.getElementById("accNewForm").hidden));
document.getElementById("accNewForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target, login = f.login.value.trim();
  const title = document.getElementById("accNewTitle").dataset.value || "Ремонтник";
  accDo("account_create", { p_login: login, p_password: f.password.value.trim(), p_name: f.name.value.trim(), p_title: title }, "Создан: " + login.toLowerCase() + " (" + title + ").")
    .then(() => { if (!document.getElementById("accMsg").classList.contains("err")) { f.reset(); accNewShow(false); } });
});
/* ---------- ссылки: ремонтникам — /zakaz/, остальным — главная (учёт) ---------- */
function accBase() { const h = location.href.split("#")[0]; const i = h.indexOf("/uchet/"); return i >= 0 ? h.slice(0, i + 1) : location.origin + "/"; }
function accRenderLinks() {
  const base = accBase();
  const links = [["Ремонтникам — заявки на детали", base + "zakaz/"], ["Муверам — номера на самокаты", base + "nomera/"], ["Учёт и база знаний — остальным", base]];
  document.getElementById("accLinks").innerHTML = links.map(([t, u]) =>
    `<div class="acc-link"><div class="acc-link-t">${escapeHtml(t)}</div><div class="acc-link-u mono">${escapeHtml(u)}</div>`
    + `<div class="acc-link-btns"><button class="util" data-copy="${escapeHtml(u)}">Копировать</button>`
    + (navigator.share ? `<button class="util" data-share="${escapeHtml(u)}" data-title="${escapeHtml(t)}">Отправить</button>` : "") + `</div></div>`).join("");
}
function accCopy(text, btn) {
  // отметка прямо на кнопке — сообщение вверху окна отсюда не видно
  const done = () => { btn.textContent = "✓ Скопировано"; setTimeout(() => { btn.textContent = "Копировать"; }, 1500); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => { fallbackCopy(text); done(); });
  else { fallbackCopy(text); done(); }
}
document.getElementById("accNewTitle").addEventListener("click", (e) => {
  const b = e.target.closest(".ms-opt");
  if (!b) return;
  e.stopPropagation();
  setModelSwitch(e.currentTarget, b.dataset.model);
}, true);
document.getElementById("accLinks").addEventListener("click", (e) => {
  const c = e.target.closest("[data-copy]"), s = e.target.closest("[data-share]");
  if (c) accCopy(c.dataset.copy, c);
  if (s) navigator.share({ title: s.dataset.title, url: s.dataset.share }).catch(() => {});
});
document.getElementById("accountsOpenBtn").addEventListener("click", () => {
  setModelSwitch(document.getElementById("accNewTitle"), "Ремонтник");   // по умолчанию — ремонтник
  accNewShow(false);
  accRenderLinks();
  accMsg("");
  openModal("accountsOverlay");
  accLoad();
});
document.getElementById("accClose").addEventListener("click", () => closeModal("accountsOverlay"));
document.getElementById("accCloseTop").addEventListener("click", () => closeModal("accountsOverlay"));   // ✕ вверху справа
document.getElementById("accountsOverlay").addEventListener("click", (e) => { if (e.target.id === "accountsOverlay") closeModal("accountsOverlay"); });
