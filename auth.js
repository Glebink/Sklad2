'use strict';
/* Общий вход для всех сервисов «Склада» (Учёт потребления, База знаний).
   Один клиент Supabase и одна сессия на все сервисы: вошли в одном — открыты и другие.
   Подключается после библиотеки supabase-js и до кода модуля (uchet/js/*, baza/*.js). */
(function () {
  if (!window.supabase) return;   // библиотека не загрузилась: приложение работает локально
  // На своём сервере в России (не github.io / pages.dev) — через посредника /sb/ на том же сервере
  // (nginx пересылает в Supabase: из России напрямую он без VPN не открывается). См. server/setup.sh.
  var SUPABASE_DIRECT = 'https://okgzagezzeeglkyrwbzv.supabase.co';
  var VIA_PROXY = location.protocol === 'https:' && !/(^|\.)(github\.io|pages\.dev)$/.test(location.hostname);
  var SUPABASE_URL = VIA_PROXY ? location.origin + '/sb' : SUPABASE_DIRECT;
  // Публичный (anon) ключ: его безопасно хранить в коде, доступ ограничивают правила RLS на сервере.
  var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9rZ3phZ2V6emVlZ2xreXJ3Ynp2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE3MzkyNjksImV4cCI6MjEwNzMxNTI2OX0.aVPwcJI4dtXEDhfy9pLXKH_nVVcsNgg69vC9mRqrPGU';
  var LOGIN_DOMAIN = 'zayavki.app';   // домен почты аккаунтов (исторический, от убранных «Заявок на закупку») — не менять
  var ROLE_KEY = 'sklad2_role_v1';   // кэш роли для работы без связи: { uid, login, role, nomera, zakaz, sklad }

  // Хранилище сессии: «только это окно» (sessionStorage) или «запомнить на устройстве» (localStorage).
  var authStore = {
    mode: 'local',
    getItem: function (k) { try { var a = sessionStorage.getItem(k); return a !== null ? a : localStorage.getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) { try { if (authStore.mode === 'session' || sessionStorage.getItem(k) !== null) sessionStorage.setItem(k, v); else localStorage.setItem(k, v); } catch (e) {} },
    removeItem: function (k) { try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch (e) {} }
  };
  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    // lock: свой «замок» вместо navigator.locks. Общая блокировка между окнами/страницами могла
    // оставаться занятой предыдущей страницей (учёт → заявки) и вешать вход в соседнем сервисе.
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage: authStore,
            lock: function (name, acquireTimeout, fn) { return fn(); } }
  });

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function emailOf(login) { var l = String(login || '').trim().toLowerCase(); return l.indexOf('@') >= 0 ? l : l + '@' + LOGIN_DOMAIN; }
  function sbKeys(store) { try { return Object.keys(store).filter(function (k) { return k.indexOf('sb-') === 0; }); } catch (e) { return []; } }
  function clearTabSession() { sbKeys(sessionStorage).forEach(function (k) { try { sessionStorage.removeItem(k); } catch (e) {} }); }
  function hasStoredSession() { return sbKeys(localStorage).length > 0 || sbKeys(sessionStorage).length > 0; }
  function errText(e) {
    var m = String((e && e.message) || e || '');
    if (/failed to fetch|network|load failed/i.test(m)) return 'Нет связи с сервером. Проверьте интернет.';
    return 'Не удалось войти' + (m ? ' (' + m + ')' : '');
  }

  async function doLogin(login, password, remember) {
    if (!String(login || '').trim() || !password) return 'Введите логин и пароль.';
    if (remember) { authStore.mode = 'local'; clearTabSession(); } else authStore.mode = 'session';
    try {
      // Регистр не важен: пароли на сервере — строчными буквами (логин приводится к строчным в emailOf).
      // Старый пароль с заглавными, заданный раньше, — второй попыткой как набран.
      var email = emailOf(login), low = String(password).toLowerCase();
      var r = await sb.auth.signInWithPassword({ email: email, password: low });
      if (r.error && /invalid/i.test(r.error.message) && low !== password) r = await sb.auth.signInWithPassword({ email: email, password: password });
      if (r.error && /banned/i.test(r.error.message || r.error.code || '')) return 'Аккаунт отключён.';
      if (r.error) return /invalid/i.test(r.error.message) ? false : errText(r.error);
      return true;
    } catch (e) { return errText(e); }
  }
  // Выходим сразу, не дожидаясь сервера: при плохой связи запрос на выход может висеть долго.
  function clearSession() {
    try { localStorage.removeItem(ROLE_KEY); } catch (e) {}
    sbKeys(localStorage).concat(sbKeys(sessionStorage)).forEach(function (k) { authStore.removeItem(k); });
    try { sb.removeAllChannels(); } catch (e) {}
    Promise.resolve().then(function () { return sb.auth.signOut({ scope: 'local' }); }).catch(function () {});
  }

  var MARK = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/></svg>';
  var EYE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var LOCK = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  function loginHTML(msg) {
    return '<div class="auth-wrap"><form class="auth-card" id="authform" autocomplete="on">'
      + '<div class="auth-mark">' + MARK + '</div>'
      + '<h1>Склад</h1>'
      + '<p class="auth-sub">Вход для сотрудников</p>'
      + (msg ? '<p class="auth-msg">' + esc(msg) + '</p>' : '')
      // логин и пароль — одна карточка из двух строк; «глаз» — показать пароль
      + '<div class="auth-grp">'
      + '<label class="auth-row"><span>Логин</span><input class="auth-input" name="login" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required></label>'
      + '<label class="auth-row"><span>Пароль</span><input class="auth-input" name="password" type="password" autocomplete="current-password" required>'
      + '<button type="button" class="auth-eye" id="authEye" aria-label="Показать пароль" title="Показать пароль">' + EYE + '</button></label>'
      + '</div>'
      // выключено — вход только в этом окне (для общего телефона)
      + '<label class="auth-sw"><span>Запомнить на этом телефоне</span><input type="checkbox" name="remember" checked><i aria-hidden="true"></i></label>'
      + '<div class="auth-err" id="authErr" role="alert"></div>'
      + '<button class="auth-btn" type="submit" id="authBtn">Войти</button>'
      + '</form></div>';
  }
  // Рисует форму входа в контейнер; после успешного входа вызывает opts.onSuccess().
  function renderLogin(box, opts) {
    opts = opts || {};
    box.innerHTML = loginHTML(opts.msg);
    var f = box.querySelector('#authform');
    box.querySelector('#authEye').addEventListener('click', function () {
      var show = f.password.type === 'password';
      f.password.type = show ? 'text' : 'password';
      this.classList.toggle('on', show); this.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    });
    f.addEventListener('submit', async function (e) {
      e.preventDefault();
      var err = box.querySelector('#authErr'), btn = box.querySelector('#authBtn');
      err.textContent = ''; btn.disabled = true; btn.textContent = 'Вход…';
      var ok = await doLogin(f.login.value, f.password.value, f.remember.checked);
      if (ok === true) { if (opts.onSuccess) opts.onSuccess(); return; }
      btn.disabled = false; btn.textContent = 'Войти';
      err.textContent = ok === false ? 'Неверный логин или пароль.' : ok;
    });
    var first = f.login; if (first && !opts.noFocus) { try { first.focus(); } catch (e) {} }
  }

  // Ответ дольше timeoutMs считаем зависанием (например, блокировка входа занята другим окном).
  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('network timeout')); }, ms); })]);
  }
  async function getUser() {
    try {
      var r = await sb.auth.getSession();
      return r && r.data && r.data.session ? r.data.session.user : null;
    } catch (e) { return null; }
  }

  // Роль текущего пользователя из таблицы profiles. Кэшируется на устройстве, чтобы интерфейс
  // сразу открывался в нужном режиме и без связи. Права всё равно проверяет сервер.
  async function loadRole() {
    var u = await getUser();
    if (!u) return null;
    var login = String(u.email || '').split('@')[0].toLowerCase();
    try {
      var r = await sb.from('profiles').select('role, nomera, zakaz, sklad').eq('user_id', u.id).maybeSingle();
      if (r.error) throw r.error;
      var d = r.data || {};
      var c = { uid: u.id, login: login, role: d.role || null, nomera: !!d.nomera, zakaz: !!d.zakaz, sklad: !!d.sklad };
      try { localStorage.setItem(ROLE_KEY, JSON.stringify(c)); } catch (e) {}
      return c;
    } catch (e) { return null; }
  }
  function cachedRole() {
    try { var c = JSON.parse(localStorage.getItem(ROLE_KEY) || 'null'); return c && c.role ? c : null; } catch (e) { return null; }
  }
  /* Доступ к разделам — переключатели в «Аккаунтах» у hleb (profiles.nomera / zakaz / sklad; сервер проверяет те же флаги).
     «Парни» (ремонтник, мувер): «Номера», «Заказ» (свои заявки), «Склад» (вкладка в «Заказе»).
     Бригадир и начальник (staff): «Номера», «Заказы» (вкладка учёта — сборка заказов), «Склад» (вкладка учёта).
     Старый кэш без флагов — по роли. hleb видит всё всегда. */
  var ACCESS_DEF = { repair: { zakaz: true, sklad: true }, mover: { nomera: true }, foreman: { nomera: true, zakaz: true, sklad: true }, boss: { sklad: true } };
  function access(c) {
    if (!c) return { crew: false, staff: false, nomera: false, zakaz: false, sklad: false };
    var crew = c.role === 'repair' || c.role === 'mover' || c.role === 'foreman', staff = c.role === 'boss';   // бригадир — как ремонтник (свои заказы, склад, номера)
    var def = ACCESS_DEF[c.role] || {};
    var f = function (k) { return (crew || staff) && (typeof c[k] === 'boolean' ? c[k] : !!def[k]); };
    return { crew: crew, staff: staff, nomera: c.role === 'requester' || f('nomera'), zakaz: f('zakaz'), sklad: crew ? f('zakaz') && f('sklad') : f('sklad') };
  }
  // Куда отправить «парня» из чужого раздела: «Заказ», иначе «Номера». Ничего не включено — тоже «Заказ»
  // (там экран «Доступ не включён»).
  function crewHome(c) { var a = access(c); return !a.zakaz && a.nomera ? '../nomera/' : '../zakaz/'; }
  // Экран вместо приложения, когда кладовщик не включил ни одного раздела.
  function showNoAccess() {
    var el = document.createElement('div');
    el.className = 'auth-gate';
    el.id = 'noAccess';
    var c = cachedRole() || {};
    el.innerHTML = '<div class="auth-wrap"><div class="auth-card">'
      + '<div class="auth-mark auth-mark-off">' + LOCK + '</div>'
      + '<h1>Доступ не включён</h1>'
      + '<p class="auth-sub">Попросите кладовщика включить вам разделы.</p>'
      + (c.login ? '<p class="auth-msg">Вы вошли как <b>' + esc(c.login) + '</b></p>' : '')
      + '<button class="auth-btn" type="button" id="noAccessReload">Проверить снова</button>'
      + '<button class="auth-link" type="button" id="noAccessOut">Выйти из аккаунта</button>'
      + '</div></div>';
    document.body.appendChild(el);
    el.querySelector('#noAccessReload').onclick = function () { location.reload(); };
    el.querySelector('#noAccessOut').onclick = function () { el.remove(); logout(); };
  }

  /* Экран-«шлюз» поверх страницы для модулей без собственного входа (Учёт).
     Если сессия есть — сразу пропускает. Если нет связи и сессия сохранена на устройстве —
     тоже пропускает (работа офлайн), синхронизация сама скажет, что связи нет.
     Если сессия закончилась или вышли в другом окне — показывает вход снова. */
  var gateEl = null, gateOpts = null;
  function showGate(msg) {
    if (!gateEl) {
      gateEl = document.createElement('div');
      gateEl.className = 'auth-gate';
      document.body.appendChild(gateEl);
    }
    gateEl.hidden = false;
    renderLogin(gateEl, { msg: msg, onSuccess: function () { hideGate(); if (gateOpts && gateOpts.onLogin) gateOpts.onLogin(); } });
  }
  function hideGate() { if (gateEl) { gateEl.hidden = true; gateEl.innerHTML = ''; } }
  async function gate(opts) {
    gateOpts = opts || {};
    var r;
    try { r = await withTimeout(sb.auth.getSession(), 10000); } catch (e) { r = { data: { session: null }, error: e }; }
    var session = r && r.data && r.data.session;
    var offlineOk = !session && hasStoredSession() && (!navigator.onLine || (r.error && /fetch|network/i.test(r.error.message || '')));
    if (!session && !offlineOk) showGate();
    else if (gateOpts.onLogin) gateOpts.onLogin();
    // ВАЖНО: внутри обработчика нельзя ждать другие вызовы supabase.auth (getSession и т.п.):
    // библиотека держит блокировку, пока обработчик не вернётся, и всё зависает навсегда
    // (в том числе вход в соседнем сервисе). Поэтому работу уносим в setTimeout.
    sb.auth.onAuthStateChange(function (event) {
      if (event !== 'SIGNED_OUT') return;
      setTimeout(async function () {
        var c = await getUser();
        if (!c) { if (gateOpts.onLogout) gateOpts.onLogout(); showGate('Сессия закончилась. Войдите снова.'); }
      }, 0);
    });
  }
  function logout(msg) { clearSession(); if (gateOpts) { if (gateOpts.onLogout) gateOpts.onLogout(); showGate(msg); } }

  window.Auth = {
    sb: sb, authStore: authStore, emailOf: emailOf, doLogin: doLogin, renderLogin: renderLogin,
    getUser: getUser, loadRole: loadRole, cachedRole: cachedRole, access: access, crewHome: crewHome, showNoAccess: showNoAccess, withTimeout: withTimeout, gate: gate, logout: logout, clearSession: clearSession, hasStoredSession: hasStoredSession
  };
})();
