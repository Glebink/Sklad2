'use strict';
/* Тема для всех разделов. По умолчанию — как в системе телефона; переключатель «Тёмная тема»
   (input.theme-toggle, в профиле «парней») запоминает выбор на устройстве: sklad2_theme = dark / light,
   html[data-theme]. До отрисовки тему ставит короткий скрипт в <head> каждой страницы. */
(function () {
  var THEME_KEY = 'sklad2_theme';
  function isDark() {
    var t = document.documentElement.dataset.theme;
    return t ? t === 'dark' : !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.theme-toggle'), function (c) {
      c.checked = isDark();
      c.addEventListener('change', function () {
        var t = c.checked ? 'dark' : 'light';
        document.documentElement.dataset.theme = t;
        try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
      });
    });
  }
  // система сменила тему (например, ночью), а вручную ничего не выбрано — переключатель следом
  try {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.theme-toggle'), function (c) { c.checked = isDark(); });
    });
  } catch (e) {}
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();
})();
