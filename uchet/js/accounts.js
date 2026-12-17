/* Учёт потребления — «Аккаунты» в окне профиля (только hleb).
   Список всех аккаунтов: имя, логин / пароль. Ремонтников hleb создаёт, меняет им имя и пароль,
   разрешает / запрещает фото деталей (переключатель «Фото», profiles.photos), выключает и включает аккаунт
   (переключатель «Вкл / Выкл»; выключенный не войдёт, его заказы остаются). Остальные роли — только в списке.
   Должность (Ремонтник / Электронщик / Мувер, profiles.title) — при создании и списком в карточке; права одинаковые.
   Работает через функции сервера (accounts_list, account_create, account_set_password, account_set_title,
   account_set_name, account_set_disabled, account_set_photos) — они же проверяют, что это hleb.
   Пароль хранится копией для hleb (account_passwords) — так решили 24.11; пароли — строчными.
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
const ACC_ROLE = { requester: "Заявитель", boss: "Начальник", shift: "Сменщик", repair: "Ремонтник", mover: "Мувер", foreman: "Бригадир" };
let accRows = [];
function accMsg(text, err) {
  const el = document.getElementById("accMsg");
  el.textContent = text || ""; el.classList.toggle("err", !!err);
}
async function accRpc(fn, args) {
  const r = await Auth.withTimeout(Auth.sb.rpc(fn, args || {}), 15000);
  if (r.error) throw r.error;
  return r.data;
}
let accPhotos = {}, accTitles = {};   // + должность: Ремонтник / Электронщик / Мувер (права одинаковые)
const ACC_TITLES = ["Ремонтник", "Электронщик", "Мувер", "Бригадир"];   // логин → можно ли фотографировать детали (profiles.photos)
async function accLoad() {
  try {
    const [rows, p] = await Promise.all([accRpc("accounts_list"), Auth.withTimeout(Auth.sb.from("profiles").select("login, photos, title"), 15000)]);
    accRows = rows || [];
    accPhotos = {}; accTitles = {};
    ((p && p.data) || []).forEach((x) => { accPhotos[x.login] = x.photos !== false; accTitles[x.login] = x.title || "Ремонтник"; });
    accRender();
  }
  catch (e) { document.getElementById("accList").innerHTML = `<div class="t-empty">Не загрузилось (нет связи?): ${escapeHtml(accErr(e))}</div>`; }
}
function accRender() {
  // выключенные — в самый низ (порядок остальных — как отдаёт сервер: ремонтники, потом остальные)
  const list = accRows.filter((a) => !a.disabled).concat(accRows.filter((a) => a.disabled));
  document.getElementById("accList").innerHTML = list.map((a) => {
    const repair = a.role === "repair" || a.role === "mover" || a.role === "foreman";   // права ремонтника — только /zakaz/, мувера — только /nomera/; роль задаёт должность
    return `<div class="acc-row${a.disabled ? " off" : ""}" data-login="${escapeHtml(a.login)}">`
      + `<div class="acc-top"><b>${escapeHtml(a.name || a.login)}</b>${a.disabled ? `<span class="acc-role">отключён</span>`
        : repair ? `<select class="acc-title-sel" data-title aria-label="Должность">${ACC_TITLES.map((t) => `<option${t === accTitles[a.login] ? " selected" : ""}>${t}</option>`).join("")}</select>`
        : `<span class="acc-role">${ACC_ROLE[a.role] || a.role}</span>`}</div>`
      + `<div class="acc-cred mono">${escapeHtml(a.login)} / ${a.password ? escapeHtml(a.password) : "—"}</div>`
      // ряд: Имя · Пароль · справа два переключателя с подписью сверху: «Фото» и «Вкл» / «Выкл» (вход в аккаунт)
      + (repair ? `<div class="acc-btns"><button class="util" data-act="name">Имя</button><button class="util" data-act="pass">Пароль</button>`
        + `<label class="acc-switch acc-first" title="Может фотографировать детали в заказах"><span class="acc-sw-label">Фото</span>`
        + `<input type="checkbox" data-photos${accPhotos[a.login] !== false ? " checked" : ""}><span class="acc-knob"></span></label>`
        + `<label class="acc-switch" title="Аккаунт включён — может входить"><span class="acc-sw-label">${a.disabled ? "Выкл" : "Вкл"}</span>`
        + `<input type="checkbox" data-enabled${a.disabled ? "" : " checked"}><span class="acc-knob"></span></label></div>` : "")
      + `</div>`;
  }).join("") || `<div class="t-empty">Аккаунтов нет.</div>`;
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
  const a = accRows.find((x) => x.login === b.closest(".acc-row").dataset.login);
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
  const login = row.dataset.login;
  if (c.matches("[data-title]")) {
    accDo("account_set_title", { p_login: login, p_title: c.value }, "Должность " + login + ": " + c.value + ".");
  } else if (c.matches("[data-photos]")) {
    accDo("account_set_photos", { p_login: login, p_on: c.checked }, c.checked ? "Фото разрешены: " + login + "." : "Фото запрещены: " + login + ".");
  } else if (c.matches("[data-enabled]")) {
    if (!c.checked && !confirm("Выключить " + login + "? Войти он не сможет, заказы останутся.")) { c.checked = true; return; }
    c.parentElement.querySelector(".acc-sw-label").textContent = c.checked ? "Вкл" : "Выкл";
    accDo("account_set_disabled", { p_login: login, p_disabled: !c.checked }, c.checked ? "Аккаунт включён: " + login + "." : "Аккаунт выключен: " + login + ".");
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
