/* Учёт потребления — QR деталей (20.12).
   У детали «Склада» категории «Самокаты» — свой постоянный QR: «SK:» + код детали (например SK:423XH22-07-0).
   Номер коробки, дата и прочее в QR не входят — на всех коробках и ящиках одной детали QR одинаковый,
   при перепечатке тот же. Код-заглушка 1С (один код у разных товаров), код у двух позиций склада и код
   с русскими буквами (сканер-клавиатура их не передаст) — QR не даём, объясняем почему.
   Где виден: «Склад» → значок QR у кода детали и пункт меню строки → окно с QR (у hleb).
   Скан: Bluetooth / USB-сканер (работает как клавиатура: быстро «печатает» текст QR и Enter) и камера
   (кнопка у поля «Деталь»). В открытой заявке скан открывает окно количества этой детали; после «Готово»
   камера ждёт следующую деталь.
   Файлы — обычные скрипты с общей областью видимости, подключаются по порядку (см. index.html). */
const QR_PREFIX = "SK:";
function qrEligibility(item) {
  if (!item || whCatOf(item) !== "scooter") return { ok: false, why: "QR — только у деталей категории «Самокаты»." };
  const code = String(item.code || "").trim();
  if (!code) return { ok: false, why: "У детали нет кода." };
  if (!/^[\x21-\x7e ]+$/.test(code)) return { ok: false, why: "В коде есть русские буквы — сканер их не передаст." };
  if (isAmbiguousCode(code)) return { ok: false, why: "Код-заглушка 1С: под ним разные товары." };
  const same = (warehouse.parts || []).filter((w) => String(w.code || "").trim().toLowerCase() === code.toLowerCase()).length;
  if (same > 1) return { ok: false, why: "Этот код у нескольких позиций склада." };
  return { ok: true };
}
function qrText(item) { return QR_PREFIX + String(item.code).trim(); }
function qrSvg(text) {
  const q = qrcode(0, "M");   // размер — по длине текста; «M» — до 15 % повреждения
  q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 8, scalable: true, alt: text });
}
// Деталь склада по тексту QR («SK:код» или просто код — так его «напечатает» и сканер с ручным вводом)
function whItemByQr(text) {
  let t = String(text || "").trim();
  if (/^SK[:;]/i.test(t)) t = t.slice(3).trim();
  if (!t) return null;
  const v = t.toLowerCase();
  return (warehouse.parts || []).find((w) => String(w.code || "").trim().toLowerCase() === v)
    || (warehouse.parts || []).find((w) => codeVariants(w.code).includes(v)) || null;
}

/* ---------- окно «QR детали» (Склад) ---------- */
function openWhQr(section, index) {
  const item = warehouse[section] && warehouse[section][index];
  if (!item) return;
  const el = qrEligibility(item);
  document.getElementById("whQrName").textContent = item.name;
  document.getElementById("whQrCode").textContent = item.code || "—";
  document.getElementById("whQrModel").textContent = modelsOf(item).join(" · ");
  document.getElementById("whQrImg").innerHTML = el.ok ? qrSvg(qrText(item)) : "";
  document.getElementById("whQrImg").hidden = !el.ok;
  document.getElementById("whQrText").textContent = el.ok ? qrText(item) : "";
  document.getElementById("whQrWhy").textContent = el.ok ? "Одинаковый для всех коробок и ящиков этой детали." : el.why;
  document.getElementById("whQrWhy").classList.toggle("err", !el.ok);
  openModal("whQrOverlay");
}
document.getElementById("whQrClose").addEventListener("click", () => closeModal("whQrOverlay"));
document.getElementById("whQrOverlay").addEventListener("click", (e) => { if (e.target.id === "whQrOverlay") closeModal("whQrOverlay"); });

/* ---------- скан → выдача в открытой заявке ---------- */
function handleScan(text) {
  const item = whItemByQr(text);
  if (!item) { ticketToast("QR «" + String(text).slice(0, 40) + "» — такой детали нет на складе."); return false; }
  if (currentTab === "warehouse") { whScanShow(item); return true; }
  if (currentTab !== "consumption" || !currentDate || !canEditCurrent()) {
    ticketToast("«" + item.name + "»: откройте заявку на учёт, чтобы выдать.");
    return false;
  }
  openCaQtyForItem({ name: item.name, code: item.code || "" });
  return true;
}

/* Сканер-клавиатура (Bluetooth / USB): весь текст QR приходит за доли секунды и заканчивается Enter.
   Человек так быстро не печатает — по этому и отличаем. Читаем клавиши (e.code), а не буквы:
   при русской раскладке сканер иначе «печатает» кракозябры. Если курсор стоял в поле — убираем из него
   то, что успел набрать сканер. */
const SCAN_KEY = { Minus: ["-", "_"], Period: [".", ">"], Slash: ["/", "?"], Semicolon: [";", ":"], Comma: [",", "<"], Equal: ["=", "+"], Space: [" ", " "],
  BracketLeft: ["[", "{"], BracketRight: ["]", "}"], Backquote: ["`", "~"], Quote: ["'", "\""], Backslash: ["\\", "|"] };
const SCAN_SHIFT_DIGITS = ")!@#$%^&*(";
function scanCharOf(e) {
  if (e.key && e.key.length === 1 && e.key.charCodeAt(0) > 32 && e.key.charCodeAt(0) < 127) return e.key;   // латиница — как есть
  const c = e.code || "";   // русская раскладка и пр. — по физической клавише
  if (/^Key[A-Z]$/.test(c)) return e.shiftKey ? c.slice(3) : c.slice(3).toLowerCase();
  if (/^Digit\d$/.test(c)) return e.shiftKey ? SCAN_SHIFT_DIGITS[+c.slice(5)] : c.slice(5);
  if (/^Numpad\d$/.test(c)) return c.slice(6);
  if (c === "NumpadSubtract") return "-";
  if (c === "NumpadDecimal") return ".";
  if (SCAN_KEY[c]) return SCAN_KEY[c][e.shiftKey ? 1 : 0];
  return null;
}
const SCAN_GAP_MS = 50;      // между символами сканера — единицы миллисекунд; у человека — 100+
const SCAN_MIN_LEN = 4;
let scanBuf = [];             // [{ ch, key, t }]
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const now = performance.now();
  if (e.key === "Enter") {
    const b = scanBuf; scanBuf = [];
    if (b.length < SCAN_MIN_LEN || now - b[b.length - 1].t > SCAN_GAP_MS * 2) return;
    if ((b[b.length - 1].t - b[0].t) / (b.length - 1) > SCAN_GAP_MS * 0.7) return;   // в среднем медленно — человек
    e.preventDefault(); e.stopPropagation();
    const inp = document.activeElement;
    if (inp && (inp.tagName === "INPUT" || inp.tagName === "TEXTAREA")) {
      const typed = b.map((x) => x.key).join("");
      if (inp.value.endsWith(typed)) { inp.value = inp.value.slice(0, -typed.length); inp.dispatchEvent(new Event("input", { bubbles: true })); }
      inp.blur();
    }
    handleScan(b.map((x) => x.ch).join(""));
    return;
  }
  const ch = scanCharOf(e);
  if (ch === null) { if (e.key !== "Shift") scanBuf = []; return; }
  if (scanBuf.length && now - scanBuf[scanBuf.length - 1].t > SCAN_GAP_MS) scanBuf = [];
  scanBuf.push({ ch, key: e.key.length === 1 ? e.key : "", t: now });
}, true);

/* Камера телефона: кнопка у поля «Деталь». jsQR из lib/ — как в «Номерах». Нашли QR — окно количества;
   после «Готово» камера включается снова (следующая деталь), «Закрыть» — выход. */
let camStream = null, camTimer = 0, camAgain = false;
/* Режимы камеры: "ticket" — выдача в открытой заявке «Учёта» (окно количества); "wh" — на «Складе»: найденная деталь
   показывается как карточка, в заявку ничего не попадает. */
let camMode = "ticket";
async function openCamScan(mode) {
  camMode = mode === "wh" ? "wh" : "ticket";
  if (camMode === "ticket" && (!currentDate || !canEditCurrent())) { ticketToast("Откройте заявку на учёт, чтобы выдавать по скану."); return; }
  openModal("camScanOverlay");
  document.getElementById("camScanMsg").textContent = "Наведите камеру на QR детали";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { document.getElementById("camScanMsg").textContent = "Камера недоступна в этом браузере."; return; }
  try {
    if (!camStream) camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) { document.getElementById("camScanMsg").textContent = "Нет доступа к камере — разрешите его в настройках браузера."; return; }
  const v = document.getElementById("camScanVideo");
  v.srcObject = camStream; v.setAttribute("playsinline", ""); try { await v.play(); } catch (e) {}
  camLoop();
}
function camLoop() {
  clearTimeout(camTimer);
  const v = document.getElementById("camScanVideo");
  if (!document.getElementById("camScanOverlay").classList.contains("open")) return;
  if (v.videoWidth && window.jsQR) {
    const w = 640, h = Math.round(v.videoHeight * w / v.videoWidth);
    const c = camLoop._c || (camLoop._c = document.createElement("canvas"));
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(v, 0, 0, w, h);
    const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
    if (r && r.data) {
      const item = whItemByQr(r.data);
      if (item) {
        try { if (navigator.vibrate) navigator.vibrate(40); } catch (e) {}
        if (camMode === "wh") { camAgain = false; closeCamScan(false); whScanShow(item); return; }
        closeCamScan(true);
        camAgain = true;
        openCaQtyForItem({ name: item.name, code: item.code || "" });
        return;
      }
      document.getElementById("camScanMsg").textContent = "Такой детали нет на складе: " + r.data.slice(0, 40);
    }
  }
  camTimer = setTimeout(camLoop, 150);
}
function closeCamScan(keepStream) {
  clearTimeout(camTimer);
  closeModal("camScanOverlay");
  if (!keepStream && camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
}
document.getElementById("caScanBtn").addEventListener("click", () => { camAgain = false; openCamScan("ticket"); });
document.getElementById("whScanBtn").addEventListener("click", () => { camAgain = false; openCamScan("wh"); });

/* Результат скана на «Складе». Мини-карточка детали (остаток, фото, «В коробке», размеры и т.д.) — следующий шаг;
   пока деталь находится в списке: её код подставляется в поиск. */
let whCardReturnToAfterEdit = false;
function whScanShow(item) {
  if (!item) return;
  const photos = [item.photo, item.photo2].filter(Boolean);
  const oc = oneCInfoFor(item.code, item);
  const models = modelsOf(item);
  const details = [
    ["Код", item.code || "—"],
    ["Модель", models.length ? models.join(" · ") : "—"],
    ["Остаток 1С", oc ? String(oc.qty) : "—"],
    ["В коробке", item.box ? String(item.box) + " шт." : "—"],
    ["Вес шт", item.weight ? whUnitText(String(item.weight).replace(".", ","), "гр") : "—"],
    ["Целевое значение", item.targetQty !== undefined && item.targetQty !== null && item.targetQty !== "" ? String(item.targetQty) : "—"]
  ];
  document.getElementById("whCardName").textContent = item.name || "Деталь";
  document.getElementById("whCardCode").textContent = item.code || "—";
  document.getElementById("whCardDetails").innerHTML = details.map(([label, value]) =>
    `<div class="wh-card-detail"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join("");
  const photoBox = document.getElementById("whCardPhotos");
  photoBox.innerHTML = photos.map((ph) => `<div class="wh-card-photo"><img data-part-photo="${escapeHtml(ph)}" alt="" loading="lazy"></div>`).join("");
  photoBox.hidden = !photos.length;
  const index = (warehouse.parts || []).indexOf(item);
  const edit = document.getElementById("whCardEdit");
  edit.hidden = index < 0;
  edit.onclick = () => {
    if (index < 0) return;
    whCardReturnToAfterEdit = true;
    closeModal("whItemCardOverlay");
    openWhEdit("parts", index);
  };
  fillPartPhotos(photoBox, window.Auth && Auth.sb);
  openModal("whItemCardOverlay");
}
document.getElementById("whCardClose").addEventListener("click", () => closeModal("whItemCardOverlay"));
document.getElementById("whItemCardOverlay").addEventListener("click", (e) => {
  if (e.target.id === "whItemCardOverlay") closeModal("whItemCardOverlay");
});
document.getElementById("whEditCancel").addEventListener("click", () => { whCardReturnToAfterEdit = false; });

document.getElementById("camScanClose").addEventListener("click", () => { camAgain = false; closeCamScan(false); });
// окно количества закрыто после скана камерой — снова камера (если «Отмена» — выходим)
function afterCaQtyClosed(saved) {
  if (camAgain && saved) setTimeout(openCamScan, 200);
  else if (camAgain) { camAgain = false; closeCamScan(false); }
}
