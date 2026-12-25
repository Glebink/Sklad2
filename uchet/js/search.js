/* Поиск деталей по складу / 1С / каталогу — общий для учёта (uchet/js/*) и заказов ремонтников (../zakaz/).
   Чистые функции без обращений к странице: хранилище — { parts: [{ code, name, model, model2, ... }] }. */
// Разбивает текст на «слова» по любым не-буквенно-цифровым разделителям
// (пробел, /, -, скобки и т.п.) — одинаково и для кириллицы, и для латиницы.
function splitWords(text) {
  return String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
// Поиск «по слову»: каждое слово запроса должно быть НАЧАЛОМ какого-то
// слова в названии — иначе короткий запрос («мк») находил бы буквы внутри
// чужого слова («каМКа»). Код по-прежнему ищется подстрокой в любом месте —
// так удобнее находить позицию по фрагменту кода.
function nameMatchesQuery(name, query) {
  const qWords = splitWords(query);
  if (qWords.length === 0) return false;
  const nWords = splitWords(name);
  return qWords.every((qw) => nWords.some((nw) => nw.startsWith(qw)));
}
// Ключевые слова позиции склада (поле `keys`, через запятую: «шина, покрышка, резина передняя»).
// Позиция находится, если все слова запроса есть в названии вместе с одной из фраз:
// «шина 10» найдёт «Покрышка 10"» с ключевым словом «шина». В учёте у позиций 1С, инвентаризации
// и заявок своих слов нет — берутся у связанной позиции склада (keysFor в onec.js).
function itemKeys(item) {
  if (item.keys) return item.keys;
  return typeof keysFor === "function" ? keysFor(item) : "";
}
function keysMatchQuery(item, q) {
  const keys = itemKeys(item);
  if (!keys) return false;
  const name = item.name || "";
  return keys.split(",").some((k) => k.trim() && nameMatchesQuery(name + " " + k, q));
}
// Насколько позиция подходит: 0 — код совпал целиком, 1 — набранное есть в коде, 2 — совпало название,
// 3 — нашлась по ключевым словам, -1 — нет.
// Код всегда выше названия: «25.21» ищет AB.50.0025.21, а не десятки деталей 9Bot с годами «21-25» в названии.
function matchRank(item, q) {
  const code = (item.code || "").toLowerCase();
  if (code && code === q) return 0;
  if (code.includes(q)) return 1;
  if (nameMatchesQuery((item.name || "").toLowerCase(), q) || (item.alt && nameMatchesQuery(item.alt.toLowerCase(), q))) return 2;
  if (keysMatchQuery(item, q)) return 3;
  return -1;
}
function searchStore(store, query, qtyOf) {   // qtyOf(r) — остаток: нулевые уходят в конец подсказок
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const results = [];
  store.parts.forEach((item) => {
    const match = matchRank(item, q);
    if (match >= 0) {
      const r = { section: "parts", code: item.code || "", name: item.name, model: item.model || "", model2: item.model2 || "", model3: item.model3 || "", match };
      if (item.idx !== undefined) r.idx = item.idx;         // инвентаризация: номер строки; alt — название из 1С
      if (item.ocqty !== undefined) r.ocqty = item.ocqty;   // у сменщика — остаток 1С из каталога
      if (item.ocName) r.ocName = item.ocName;              // название в 1С — для кодов-заглушек
      results.push(r);
    }
  });
  // Порядок в подсказках: сначала совпадения по коду, потом по названию, потом по ключевым словам; внутри — YGW 4.0 → YGW 5.0 → 9Bot →
  // остальные (без серии), дальше — как в списке. Позиции с нулевым остатком (qtyOf) — в самом конце. Показываются первые 12.
  const rank = (m) => { const i = SUGGEST_MODEL_ORDER.indexOf(String(m || "").trim()); return i === -1 ? SUGGEST_MODEL_ORDER.length : i; };
  const zero = (r) => { if (!qtyOf) return 0; const q = qtyOf(r); return q !== undefined && q !== null && Number(q) <= 0 ? 1 : 0; };
  return results.map((r, i) => ({ r, i, z: zero(r) }))
    .sort((a, b) => (a.z - b.z) || (a.r.match - b.r.match) || (rank(a.r.model) - rank(b.r.model)) || (a.i - b.i))
    .map((x) => x.r).slice(0, 12);
}
const SUGGEST_MODEL_ORDER = ["YGW 4.0", "YGW 5.0", "9Bot"];

/* ==================== Модели и категории позиции склада ====================
   Общие для «Склада» учёта (js/warehouse.js) и «Склада» ремонтника (../zakaz/). */
const MODEL_DISPLAY_ORDER = ["YGW 4.0", "YGW 5.0", "9Bot"];
function modelsOf(it) {
  const out = [];
  if (!it) return out;
  [it.model, it.model2, it.model3].forEach((m) => { if (m && out.indexOf(m) === -1) out.push(m); });
  const r = (m) => { const k = MODEL_DISPLAY_ORDER.indexOf(m); return k === -1 ? 99 : k; };
  return out.sort((a, b) => r(a) - r(b));
}
function hasModel(it, m) { return modelsOf(it).indexOf(m) !== -1; }
// модели позиции (сколько угодно из 4.0 / 5.0 / 9Bot) → поля model, model2, model3
function setItemModels(it, list) {
  const ms = modelsOf({ model: list[0], model2: list[1], model3: list[2] });
  it.model = ms[0] || "";
  ["model2", "model3"].forEach((f, k) => { if (ms[k + 1]) it[f] = ms[k + 1]; else delete it[f]; });
  return it;
}
const WH_CATS = { scooter: "Самокаты", tool: "Инструменты", cons: "Расходники", cloth: "Одежда", other: "Остальное" };
// Правила по порядку: первое сработавшее решает. [категория, поле, выражение]
const WH_CAT_RULES = [
  ["cons", "name", /^(винт|болт|гайка|шайба|саморез|шуруп|заклепка|стяжка|screw|flat gasket|disk-lock|nylon cable|stainless steel collar|стопорная шайба|плоская шайба)/i],
  ["tool", "name", /(^бита|бокорез|^головка семиуг)/i],
  ["cons", "name", /(лента на липучке|^коробка|упаковочн|наклейк|qr-код|жидкий ключ|пломб|лезви)/i],
  ["scooter", "model", /./],
  ["scooter", "code", /^(\d{3}[a-z]{2}\d{2}-|ab|14\.01\.|nbr|6001|6003|16004|e05|врем|00000775|00-00002861|796$|zu001|234jy)/i],
  ["cloth", "name", /(перчат|краги|рукавиц|варежк|куртк|плащ|дождевик|жилет|костюм|комбинезон|брюк|штаны|шорты|футболк|рубашк|свитер|толстовк|халат|фартук|сапог|ботин|кроссовк|обувь|стельк|чулок|носки|носок|шапк|кепк|бейсболк|балаклав|подшлемник|шарф|термобель|бахил)/i],
  ["cons", "name", /(pla-пластик|пластик для 3d|пластик в катушке|филамент|масло|шампун|щетка для мой|щетка для мыть)/i],
  ["other", "name", /(внешний аккумулятор|ящик|органайзер|3d принтер)/i],
  ["tool", "name", /(дрел|шуруповерт|винтоверт|перфоратор|гайковерт|пила|шлифмаш|углошлиф|углоглиф|угловая шлиф|ушм|аккумулятор|удлинитель для бит|лопатка монтаж)/i],
  ["other", "name", /(станок|мойк|пылесос|сварочн|обогреват|пушка тепл|принтер|верстак|стул|кресло|весы|сканер|мышь|светильник|удлинитель|сетевой фильтр|фильтр удлинитель|тройник|картридер|перфопанел|подвес|полк[аи]|система хранения|колесо поворот|кран шаров|шланг|доска магнит|ограждение|знак |лопат|ледоруб|швабр|сгон|аппарат высокого|фильтр для моек|фильтр тонкой|набор для полива|компрессор|соединени|соединител|муфта|поддон|тарелка магнит|держатель инструмента магнит|страховочная подставка)/i],
  ["tool", "name", /(отверт|головок|сверел|насад|бит |бит$|бита|биты|бит-головк|ключ|головк|трещ|вороток|пинцет|нож|кусачк|плоскогуб|пассатиж|длинногуб|клещ|молот|киянк|кувалд|зажим|струбцин|тиски|заклепочник|напильник|рулетк|отсос припоя|фен|полировальная машина|сверл|набор инструмент|инструмент для|экстрактор|плашк|переходник|адаптер|держател[ья]? для бит|держатель бит|редуктор|стаместк|лом|горелк|точильн|гравер|насадк|кордщетк|щетка для дрели|щетка концев|щетка круглая|щетка дисков|щетка металлическая для ушм|ракель|валик|пистолет|опрыскиват|пульверизат|распылит|воронк|набор ремонтника|реанимат|диагностическ|магнитный держатель|шестигранник|борфрез)/i],
  ["cons", "name", /(заклепк|болт м|респиратор|полумаск|очки|щиток|скотч|лент|изолен|этикетк|бумаг|блокнот|картон|пакет|пленк|стрейч|клей|склеиван|активатор|герметик|смазк|обезжир|растворит|уайт|очистит|граффити|удалител|паст|диск|круг|наждач|абразив|губка|микрофибр|вафельн|протирочн|батаре|крона|маркер|резинк|припой|трубк|термоус|эмаль|жидкое стекло|газ |проволок|фум|оргстекло|прокладка|кисть|щетк|щётк|сальник)/i]
];
function guessWhCat(item) {
  for (const [cat, field, re] of WH_CAT_RULES) {
    if (re.test(String(item[field] || ""))) return cat;
  }
  return "other";
}
function whCatOf(item) { return WH_CATS[item.cat] ? item.cat : guessWhCat(item); }

// ВАРИАНТ Б: узлы модели (как в 1С; списки ниже — начальные, hleb правит их на «Складе»). У позиции groups = { "YGW 5.0": "Мотор", "YGW 4.0": "Метизы" } — свой узел в каждой модели.
const WH_GROUPS = {
  "YGW 4.0": ["АКБ", "Биты", "Задняя вилка", "Метизы", "Мотор", "Наклейки", "Передняя ступица",
              "Рама", "Стойка", "Тормозная система", "Электрика", "Прочее"],
  "YGW 5.0": ["Батарейный отсек", "Держатель телефона", "Заднее крыло", "Зарядное устройство", "Контроллер", "Мотор",
              "Номерной знак", "Подножка", "Рама", "Стойка", "Ступица", "Прочее"]
};
// списки узлов, заданные hleb («Склад» → кнопка правки узлов): у учёта — warehouse.groupLists, у ремонтника — catalog.groupLists
let whGroupListsSrc = () => null;
function whGroupsFor(model) {
  const o = whGroupListsSrc(), l = o && o[model];
  return Array.isArray(l) ? l : (WH_GROUPS[model] || null);
}
function groupOf(item, model) { return (item.groups && item.groups[model]) || ""; }

/* ---------- фото деталей «Склада»: закрытый бакет part_photos, у позиции photo — путь (каталог 5.0 — «cat5/<код>.jpg»).
   Ссылки — временные (createSignedUrls, пачкой), кэш на 5 ч. <img data-part-photo="путь"> заполняет fillPartPhotos. ---------- */
const PART_PHOTOS = "part_photos";
const partPhotoUrls = {};   // путь → { url, until }
async function partPhotoUrlsFor(client, paths) {
  const now = Date.now(), need = [...new Set(paths)].filter((p) => p && !(partPhotoUrls[p] && partPhotoUrls[p].until > now));
  if (need.length && client) {
    const r = await client.storage.from(PART_PHOTOS).createSignedUrls(need, 6 * 3600);
    if (r.error) throw r.error;
    (r.data || []).forEach((x) => { if (x && x.signedUrl && x.path) partPhotoUrls[x.path] = { url: x.signedUrl, until: now + 5 * 3600e3 }; });
  }
  return paths.map((p) => (partPhotoUrls[p] || {}).url || "");
}
/* ---------- кэш фото на устройстве ----------
   Имена файлов уникальны (wh/<время>-<случайное>.jpg, не перезаписываются): байты по пути не меняются никогда, поэтому фото храним навсегда
   в Cache Storage браузера — оно переживает закрытие вкладки и перезапуск приложения — и отдаём как blob:-ссылки. Сеть нужна только для фото,
   которых на устройстве ещё нет (одно скачивание на фото); увиденные раз потом открываются мгновенно и без связи. Загружаются только фото
   у экрана (IntersectionObserver); остальные тихо докачиваются позже (photoWarmUp). Нет Cache Storage — работаем по-старому, по временным ссылкам. */
const PHOTO_CACHE = "sklad-part-photos-v1", PHOTO_KEY = "https://photo-cache.local/";
const photoObjUrl = {};      // путь → blob:-ссылка этой сессии (подставляется сразу, без ожидания)
const photoInflight = {};    // путь → Promise (одно скачивание на путь)
async function photoCacheOpen() { try { return window.caches ? await caches.open(PHOTO_CACHE) : null; } catch (e) { return null; } }
async function photoFromCache(path) {
  if (photoObjUrl[path]) return photoObjUrl[path];
  const c = await photoCacheOpen(); if (!c) return "";
  const r = await c.match(PHOTO_KEY + encodeURI(path)); if (!r) return "";
  return (photoObjUrl[path] = URL.createObjectURL(await r.blob()));
}
// временные ссылки запрашиваем пачкой: всё, что попросили в течение 40 мс, — одним запросом
let photoSignQ = null;
function photoSignedUrl(client, path) {
  const hit = partPhotoUrls[path]; if (hit && hit.until > Date.now()) return Promise.resolve(hit.url);
  if (!photoSignQ) {
    const q = photoSignQ = { paths: new Set(), done: [] };
    setTimeout(async () => { photoSignQ = null; try { await partPhotoUrlsFor(client, [...q.paths]); } catch (e) {} q.done.forEach((f) => f()); }, 40);
  }
  photoSignQ.paths.add(path);
  return new Promise((res) => photoSignQ.done.push(() => res((partPhotoUrls[path] || {}).url || "")));
}
let photoSlots = 0; const photoWait = [];   // не больше 4 скачиваний одновременно
const photoSlot = () => new Promise((res) => { const go = () => { photoSlots++; res(); }; photoSlots < 4 ? go() : photoWait.push(go); });
const photoFree = () => { photoSlots--; const n = photoWait.shift(); if (n) n(); };
async function photoDownload(path, client) {
  const u = await photoSignedUrl(client, path); if (!u) return "";
  await photoSlot();
  try {
    const resp = await fetch(u); if (!resp.ok) throw new Error("HTTP " + resp.status);
    const blob = await resp.blob(), c = await photoCacheOpen();
    if (c) { try { await c.put(PHOTO_KEY + encodeURI(path), new Response(blob, { headers: { "Content-Type": blob.type || "image/jpeg" } })); } catch (e) {} }
    return (photoObjUrl[path] = URL.createObjectURL(blob));
  } finally { photoFree(); }
}
function photoLoad(path, client) {   // путь → blob:-ссылка: из кэша устройства, иначе скачиваем и кладём в кэш
  return photoInflight[path] || (photoInflight[path] = (async () => { try { return (await photoFromCache(path)) || (await photoDownload(path, client)); } finally { delete photoInflight[path]; } })());
}
let photoClient = null;
function photoApply(img) {
  const path = img.dataset.partPhoto; if (!path) return;
  photoLoad(path, photoClient).then((u) => { if (u && img.dataset.partPhoto === path && img.getAttribute("src") !== u) img.src = u; }).catch(() => {});   // нет связи — без картинки, строка остаётся
}
const photoObserver = "IntersectionObserver" in window
  ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { photoObserver.unobserve(e.target); photoApply(e.target); } }), { rootMargin: "900px 0px" })
  : null;
function fillPartPhotos(root, client) {
  photoClient = client || photoClient;
  Array.from((root || document).querySelectorAll("img[data-part-photo]")).forEach((img) => {
    const have = photoObjUrl[img.dataset.partPhoto];
    if (have) { if (img.getAttribute("src") !== have) img.src = have; return; }   // уже есть в этой сессии — сразу
    if (photoObserver) photoObserver.observe(img); else photoApply(img);
  });
  photoWarmUp();
}
// После первой отрисовки тихо докачиваем фото, которых ещё нет на устройстве (по 2 штуки; не на «экономии трафика» и не на медленной сети),
// и убираем из кэша фото, которых больше нет ни у одной детали.
let photoWarmed = false;
function photoWarmUp() {
  if (photoWarmed || !window.caches || typeof warehouse === "undefined" || !warehouse.parts || !warehouse.parts.length) return;
  const conn = navigator.connection; if (conn && (conn.saveData || /(^|-)(2g|3g)$/.test(conn.effectiveType || ""))) return;
  photoWarmed = true;
  setTimeout(async () => {
    try {
      const c = await photoCacheOpen(); if (!c) return;
      const want = new Set(warehouse.parts.flatMap((p) => [p.photo, p.photo2]).filter(Boolean));
      const have = new Set();
      for (const rq of await c.keys()) {
        const path = decodeURI(rq.url.slice(PHOTO_KEY.length));
        if (want.has(path)) have.add(path); else await c.delete(rq);   // фото больше нигде не нужно
      }
      const todo = [...want].filter((p) => !have.has(p));
      let next = 0;
      const worker = async () => {
        while (next < todo.length) {
          if (document.hidden) { await new Promise((r) => setTimeout(r, 2000)); continue; }
          const path = todo[next++];
          try { await photoLoad(path, photoClient); } catch (e) {}
        }
      };
      await Promise.all([worker(), worker()]);
    } catch (e) {}
  }, window.PHOTO_WARM_DELAY ?? 4000);
}
// код в карточке «Склада»: несколько кодов («A / B») — в строку через «/», каждый копируется своим нажатием
function cardCodeHtml(code) {
  const e = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const parts = String(code || "").split("/").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return "—";
  const n = parts.join("").length + (parts.length - 1) * 1.6;   // ширина в знаках: по ней CSS уменьшает шрифт, чтобы код влез
  return `<span class="code-multi" style="--n:${n}">${parts.map((p) => `<span class="code-text" data-code="${e(p)}">${e(p)}</span>`).join(`<span class="code-sep">/</span>`)}</span>`;
}
// фото на весь экран (#photoView — общий с фото заказов)
async function openPartPhoto(path, client) {
  const img = photoViewOpen();
  try { const u = await photoLoad(path, client); if (!u) throw new Error("нет ссылки"); img.src = u; }
  catch (e) { photoViewClose(); alert("Фото не загрузилось (нет связи?): " + ((e && e.message) || e)); }
}
// Просмотр фото: фон не прокручивается (тот же замок, что у окон), колесо мыши — масштаб к курсору,
// увеличенное фото тянется мышью или пальцем, два пальца — масштаб; нажатие без сдвига или Esc — закрыть.
const PV = { s: 1, x: 0, y: 0, ready: false };
function pvApply() {
  const v = document.getElementById("photoView"), img = v.querySelector("img");
  const mx = Math.max(0, (img.offsetWidth * PV.s - v.clientWidth) / 2), my = Math.max(0, (img.offsetHeight * PV.s - v.clientHeight) / 2);
  PV.x = Math.min(mx, Math.max(-mx, PV.x)); PV.y = Math.min(my, Math.max(-my, PV.y));
  img.style.transform = PV.s === 1 ? "" : `translate(${PV.x}px, ${PV.y}px) scale(${PV.s})`;
  v.classList.toggle("pv-zoomed", PV.s > 1);
}
// масштаб s вокруг точки экрана (cx, cy): точка под курсором остаётся на месте
function pvZoom(s, cx, cy) {
  const v = document.getElementById("photoView"), r = v.getBoundingClientRect();
  s = Math.min(8, Math.max(1, s));
  const px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2;
  PV.x = px - (px - PV.x) * s / PV.s; PV.y = py - (py - PV.y) * s / PV.s; PV.s = s;
  if (s === 1) PV.x = PV.y = 0;
  pvApply();
}
function pvInit() {
  if (PV.ready) return; PV.ready = true;
  const v = document.getElementById("photoView"), pts = new Map();
  let drag = null, pinch = null, moved = false;
  v.addEventListener("wheel", (e) => {
    e.preventDefault();
    pvZoom(PV.s * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025)), e.clientX, e.clientY);
  }, { passive: false });
  v.addEventListener("pointerdown", (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved = false; drag = { x: e.clientX, y: e.clientY, tx: PV.x, ty: PV.y }; }
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: PV.s }; drag = null; moved = true; }
  });
  v.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      pvZoom(pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      if (PV.s > 1) { PV.x = drag.tx + dx; PV.y = drag.ty + dy; pvApply(); }
    }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) drag = null; };
  v.addEventListener("pointerup", up); v.addEventListener("pointercancel", up);
  v.addEventListener("click", () => { if (!moved) photoViewClose(); moved = false; });
  v.addEventListener("dblclick", (e) => pvZoom(PV.s > 1 ? 1 : 2.5, e.clientX, e.clientY));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !v.hidden) photoViewClose(); });
}
function photoViewOpen() {
  pvInit();
  const v = document.getElementById("photoView"), img = v.querySelector("img");
  PV.s = 1; PV.x = PV.y = 0; img.style.transform = ""; v.classList.remove("pv-zoomed");
  img.removeAttribute("src"); v.hidden = false;
  if (typeof syncModalLock === "function") syncModalLock();
  return img;
}
function photoViewClose() {
  document.getElementById("photoView").hidden = true;
  if (typeof syncModalLock === "function") syncModalLock();
}
// картинка из файла → JPEG не больше max px по большей стороне
function shrinkImage(file, max) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("не удалось сжать фото"))), "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("не удалось прочитать фото")); };
    img.src = url;
  });
}
