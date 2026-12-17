/* Учёт потребления — «Карта»: 3D-вид склада (three.js, модуль; грузится из map.js при первом открытии).
   Единицы на сцене — метры; в данных — миллиметры. План: x → X, y → Z, высота → Y.
   Рисуем только по запросу (после правки, поворота камеры, смены размера), без постоянного цикла. */
import * as THREE from "../../lib/three/three.module.min.js";
import { OrbitControls } from "../../lib/three/OrbitControls.js";

const S = 0.001;
const css = (name, def) => (getComputedStyle(document.documentElement).getPropertyValue(name) || "").trim() || def;

// Надпись-табличка: текстура на (текст, тема, вид) рисуется один раз и не удаляется
const labelTex = new Map();
function label(text, dark, opt) {
  const wide = !!(opt && opt.top), key = text + "|" + dark + "|" + wide;
  let tex = labelTex.get(key);
  if (!tex) { tex = labelTexture(text, dark, wide); labelTex.set(key, tex); }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, depthTest: !wide }));
  const k = (opt && opt.k) || 1;
  sp.scale.set(0.9 * k * (wide ? 2 : 1), 0.45 * k, 1);
  if (wide) sp.renderOrder = 10;
  return sp;
}
function labelTexture(text, dark, wide) {
  const c = document.createElement("canvas");
  c.width = wide ? 512 : 256; c.height = 128;
  const g = c.getContext("2d"), cx = c.width / 2;
  g.font = "600 72px 'IBM Plex Sans', system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 10; g.strokeStyle = dark ? "rgba(0,0,0,.75)" : "rgba(255,255,255,.9)";
  g.strokeText(text, cx, 66);
  g.fillStyle = wide ? (dark ? "#9db2e6" : "#2B4C9B") : (dark ? "#E8EBF1" : "#161A22");
  g.fillText(text, cx, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.userData.keep = true;
  return tex;
}
// Геометрия бруска и его рёбер — одна на размер (их много одинаковых: стойки, перекладины, ящики); не удаляется
const boxGeos = new Map();
function boxGeo(w, h, d) {
  const k = w.toFixed(4) + "|" + h.toFixed(4) + "|" + d.toFixed(4);
  let g = boxGeos.get(k);
  if (!g) {
    const geo = new THREE.BoxGeometry(w, h, d), eg = new THREE.EdgesGeometry(geo);
    geo.userData.keep = true; eg.userData.keep = true;
    g = { geo, eg }; boxGeos.set(k, g);
  }
  return g;
}
function box(w, h, d, mat, edgeMat) {
  const g = boxGeo(w, h, d);
  const m = new THREE.Mesh(g.geo, mat);
  if (edgeMat) m.add(new THREE.LineSegments(g.eg, edgeMat));
  return m;
}
// Пластиковый ящик с открытым передом: дно, задняя стенка, боковины скошены к переду, низкая передняя стенка
// с карманом под этикетку. Перед — к +Z. Размеры в метрах.
function bin(W, H, D, mat, edgeMat, lipMat) {
  const g = new THREE.Group(), t = 0.006;
  const add = (m, x, y, z) => { m.position.set(x, y, z); g.add(m); return m; };
  add(box(W, t, D, mat, edgeMat), 0, t / 2, 0);                                  // дно
  add(box(W, H, t, mat, edgeMat), 0, H / 2, -D / 2 + t / 2);                     // задняя стенка
  const sh = new THREE.Shape();                                                  // боковина: профиль в плоскости (глубина, высота)
  sh.moveTo(-D / 2, 0); sh.lineTo(-D / 2, H); sh.lineTo(D / 2 - D * 0.2, H); sh.lineTo(D / 2, H * 0.5); sh.lineTo(D / 2, 0); sh.closePath();
  const sg = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false });
  [-1, 1].forEach((sx) => {
    const m = new THREE.Mesh(sg, mat);
    if (edgeMat) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(sg), edgeMat));
    m.rotation.y = -Math.PI / 2;                                                 // x профиля → глубина (Z), выдавливание → −X
    m.position.set(sx < 0 ? -W / 2 + t : W / 2, 0, 0);
    g.add(m);
  });
  add(box(W, H * 0.5, t, mat, edgeMat), 0, H * 0.25, D / 2 - t / 2);            // передняя стенка
  add(box(W * 0.56, H * 0.28, 0.004, lipMat), 0, H * 0.27, D / 2 + 0.002);       // карман под этикетку
  return g;
}
// Куча деталей в ящике: «горка» и мелкие предметы сверху. Цвета — по деталям, раскладка — по id ящика (всегда одинаковая).
const pileGeo = { dome: null, cube: null, rod: null };
function rnd(seed) { let h = 2166136261; for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }
function pile(W, H, D, colors, seed, matOf) {
  if (!pileGeo.dome) {
    pileGeo.dome = new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    pileGeo.cube = new THREE.BoxGeometry(1, 1, 1);
    pileGeo.rod = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
    Object.values(pileGeo).forEach((g) => { g.userData.keep = true; });
  }
  const g = new THREE.Group(), r = rnd(seed);
  const rx = W * 0.42, rz = D * 0.36, cz = -D * 0.08, top = H * 0.5;          // горка выше к задней стенке, ниже переда
  const dome = new THREE.Mesh(pileGeo.dome, matOf(colors[0], 0.8));
  dome.scale.set(rx, top, rz); dome.position.set(0, 0.006, cz); g.add(dome);
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, k = Math.sqrt(r()) * 0.85;
    const x = Math.cos(a) * k * rx, z = cz + Math.sin(a) * k * rz;
    const y = top * Math.sqrt(Math.max(0, 1 - k * k));
    const sz = Math.min(W, D) * (0.12 + r() * 0.12), rod = r() < 0.4;
    const m = new THREE.Mesh(rod ? pileGeo.rod : pileGeo.cube, matOf(colors[i % colors.length], 1));
    if (rod) m.scale.set(sz * 0.35, sz * 1.4, sz * 0.35); else m.scale.set(sz, sz * (0.4 + r() * 0.5), sz * (0.6 + r() * 0.5));
    m.position.set(x, y + 0.006, z); m.rotation.set(r() * 3, r() * 3, r() * 3);
    g.add(m);
  }
  return g;
}
// Наклейка с названием: белая, тёмный текст, до 3 строк, шрифт подбирается под размер; кэш по тексту и пропорции
const tagTex = new Map();
function tagTexture(text, aspect) {
  const key = text + "|" + aspect.toFixed(2);
  if (tagTex.has(key)) return tagTex.get(key);
  const H = 160, W = Math.round(H * aspect), c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  g.fillStyle = "#f4f4f2"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#15181d"; g.textAlign = "center"; g.textBaseline = "middle";
  const words = String(text).split(/\s+/).filter(Boolean);
  let fs = 64, lines = [];
  for (; fs >= 18; fs -= 4) {
    g.font = `600 ${fs}px 'IBM Plex Sans', system-ui, sans-serif`;
    lines = []; let cur = "";
    for (const w of words) { const t = cur ? cur + " " + w : w; if (g.measureText(t).width <= W * 0.92) cur = t; else { if (cur) lines.push(cur); cur = w; } }
    if (cur) lines.push(cur);
    if (lines.length * fs * 1.1 <= H * 0.92 && lines.every((l) => g.measureText(l).width <= W * 0.92)) break;
  }
  const maxL = Math.max(1, Math.floor(H * 0.92 / (fs * 1.1)));
  if (lines.length > maxL) { lines = lines.slice(0, maxL); lines[maxL - 1] = lines[maxL - 1].replace(/.$/, "…"); }
  lines.forEach((l, i) => g.fillText(l, W / 2, H / 2 + (i - (lines.length - 1) / 2) * fs * 1.1, W * 0.94));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.userData.keep = true;
  tagTex.set(key, t);
  return t;
}
// Выделение: яркая жёлтая рамка из брусков (видна сквозь соседей) и лёгкая подсветка объёма
const SEL_COLOR = 0xFFC400;
function selFrame(w, h, d, t, fill) {
  const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: SEL_COLOR, depthTest: false, transparent: true, opacity: 0.95 });
  g.userData.selFrame = true;
  const bar = (bw, bh, bd, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), m); b.position.set(x, y, z); b.renderOrder = 8; g.add(b); };
  const X = w / 2, Y = h / 2, Z = d / 2;
  [-1, 1].forEach((a) => [-1, 1].forEach((c) => {
    bar(w + t, t, t, 0, a * Y, c * Z);      // вдоль X
    bar(t, h + t, t, a * X, 0, c * Z);      // вдоль Y
    bar(t, t, d + t, a * X, c * Y, 0);      // вдоль Z
  }));
  if (fill) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: SEL_COLOR, transparent: true, opacity: 0.22, depthTest: false, depthWrite: false }));
    f.renderOrder = 7; g.add(f);
  }
  return g;
}
function tag(text, w, h) {
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tagTexture(text, w / h) }));
}
// Сетка-ограждение: прутья 150 мм по вертикали и 300 мм по горизонтали; рамка и стойки (через ~1,5 м) — серые трубы 30 мм
function meshPanel(len, h, M) {
  const g = new THREE.Group(), pts = [], t = 0.03;
  for (let x = 0; x <= len + 1e-6; x += 0.15) pts.push(x, 0, 0, x, h, 0);
  for (let y = 0; y <= h + 1e-6; y += 0.3) pts.push(0, y, 0, len, y, 0);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(geo, M.line));
  if (len <= 0.01) return g;
  [t / 2, h - t / 2].forEach((y) => { const r = box(len, t, t, M.tube, null); r.position.set(len / 2, y, 0); g.add(r); });
  const n = Math.max(1, Math.ceil(len / 1.5));
  for (let i = 0; i <= n; i++) {
    const x = Math.min(len - t / 2, Math.max(t / 2, len * i / n));
    const p = box(t, h, t, M.tube, null); p.position.set(x, h / 2, 0); g.add(p);
  }
  return g;
}

export function create(el, opts) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  el.innerHTML = "";
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  controls.minDistance = 1; controls.maxDistance = 60;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9a9a, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(-6, 12, 8);
  scene.add(sun);
  let world = new THREE.Group();
  scene.add(world);
  let pickables = [], decks = [], boxMeshes = [], lastKey = "", framed = false, stat = null, lastStat = "", lastLayer = null;

  const render = () => renderer.render(scene, camera);
  controls.addEventListener("change", render);
  function resize() {
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%"; renderer.domElement.style.height = "100%";
    camera.aspect = w / h; camera.updateProjectionMatrix();
    render();
  }
  new ResizeObserver(resize).observe(el);

  function disposeAll(obj) {
    obj.traverse((o) => {
      if (o.geometry && !o.geometry.userData.keep) o.geometry.dispose();
      if (o.material) { if (o.material.map && !o.material.map.userData.keep) o.material.map.dispose(); o.material.dispose(); }
    });
  }

  function build(L, selArg, boxes, dims, layer) {
    const selSet = new Set([].concat(selArg || [])), sel = Array.isArray(selArg) ? selArg[0] : selArg;   // несколько выделенных ящиков (Ctrl+клик)
    const only = layer == null ? null : layer;   // слой: видна только эта полка на всех стеллажах
    lastLayer = only;
    disposeAll(world); scene.remove(world);
    world = new THREE.Group(); scene.add(world); pickables = []; decks = []; boxMeshes = [];
    const dark = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches;
    scene.background = new THREE.Color(css("--surface-2", "#F7F8FA"));
    const H = L.hall, C = L.cage;
    const floorMat = new THREE.MeshLambertMaterial({ color: dark ? 0x2a303b : 0xe9ebef });
    const cageFloorMat = new THREE.MeshLambertMaterial({ color: dark ? 0x313846 : 0xdfe2e8 });
    const wallMat = new THREE.MeshLambertMaterial({ color: dark ? 0x495265 : 0xc9ced8, transparent: true, opacity: 0.55 });
    const edge = new THREE.LineBasicMaterial({ color: dark ? 0x9aa3b5 : 0x5b6372 });
    const M = {
      line: new THREE.LineBasicMaterial({ color: dark ? 0xA7AEB8 : 0x7E858F, transparent: true, opacity: 0.55 }),
      tube: new THREE.MeshLambertMaterial({ color: dark ? 0xB4BAC2 : 0x9AA1AA })   // оцинковка, серая
    };
    const rackSelMat = new THREE.MeshLambertMaterial({ color: dark ? 0x9db2e6 : 0x6f86bd });
    const palMat = new THREE.MeshLambertMaterial({ color: dark ? 0x6e6657 : 0xcfc5b2 });

    // неподвижное (пол, стены, окно, дверь, сетка, калитка) строим заново, только если поменялось помещение —
    // так перенос мышью и щелчки не пересобирают всю сцену
    const statKey = JSON.stringify([H, C, dark]);
    if (statKey !== lastStat) {
    lastStat = statKey;
    if (stat) { disposeAll(stat); scene.remove(stat); }
    stat = new THREE.Group(); scene.add(stat);
    // пол помещения и склада деталей
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(H.w * S, H.d * S), floorMat);
    fl.rotation.x = -Math.PI / 2; fl.position.set(H.w * S / 2, 0, H.d * S / 2); stat.add(fl);
    const cf = new THREE.Mesh(new THREE.PlaneGeometry(C.w * S, C.d * S), cageFloorMat);
    cf.rotation.x = -Math.PI / 2; cf.position.set(C.w * S / 2, 0.002, C.d * S / 2); stat.add(cf);
    const grid = new THREE.GridHelper(Math.max(H.w, H.d) * S, Math.max(H.w, H.d) / 1000, dark ? 0x3b4454 : 0xc9ced8, dark ? 0x3b4454 : 0xc9ced8);
    grid.position.set(Math.max(H.w, H.d) * S / 2, 0.003, Math.max(H.w, H.d) * S / 2);
    stat.add(grid);
    // стены помещения: две у склада деталей — во всю высоту сетки, остальное — низкий бортик-контур
    const wallH = C.h * S, t = 0.1;
    // верхняя стена — кусками: окно (низ 0,9 м, верх 2,0 м) и дверь во внутренний склад (высота 2,0 м)
    const seg = (x0, x1, y0, y1) => {
      if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return;
      const b = box(x1 - x0, y1 - y0, t, wallMat, edge); b.position.set((x0 + x1) / 2, (y0 + y1) / 2, -t / 2); stat.add(b);
    };
    const span = (o) => { const w = Math.min(o.w, H.w) * S, x0 = Math.max(0, Math.min(o.off * S, H.w * S - w)); return [x0, x0 + w]; };
    const win = span(H.win || { off: 0, w: 0 }), hd = span(H.door || { off: 0, w: 0 });
    const holes = [[win[0], win[1], 0.9, 2.0], [hd[0], hd[1], 0, 2.0]].filter((h) => h[1] > h[0]).sort((p, q) => p[0] - q[0]);
    let cx = 0;
    holes.forEach(([x0, x1, y0, y1]) => {
      seg(cx, Math.max(cx, x0), 0, wallH);
      seg(x0, x1, 0, Math.min(y0, wallH)); seg(x0, x1, Math.min(y1, wallH), wallH);
      cx = Math.max(cx, x1);
    });
    seg(cx, H.w * S, 0, wallH);
    if (win[1] > win[0]) {   // стекло
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(win[1] - win[0], Math.min(2.0, wallH) - 0.9),
        new THREE.MeshLambertMaterial({ color: dark ? 0x9fb0c4 : 0xcdd8e4, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
      glass.position.set((win[0] + win[1]) / 2, (0.9 + Math.min(2.0, wallH)) / 2, -t / 2); stat.add(glass);
    }
    if (H.alarm) {           // кнопка пожарной тревоги — красная коробочка на стене, на высоте 1,5 м
      const al = box(0.1, 0.1, 0.04, new THREE.MeshLambertMaterial({ color: 0xD62B2B }), edge);
      al.position.set(Math.max(0, Math.min(H.alarm.off * S, H.w * S)), 1.5, 0.02); stat.add(al);
    }
    if (hd[1] > hd[0]) {     // дверь: петли справа, открыта в помещение на 60°
      const dl = hd[1] - hd[0], leaf = box(dl, Math.min(2.0, wallH), 0.04, new THREE.MeshLambertMaterial({ color: dark ? 0x8a919c : 0xb9bec6 }), edge);
      leaf.position.set(-dl / 2, Math.min(2.0, wallH) / 2, 0);
      const pivot = new THREE.Group(); pivot.add(leaf);
      pivot.position.set(hd[1], 0, 0.02); pivot.rotation.y = Math.PI / 3; stat.add(pivot);
    }
    const w2 = box(t, wallH, H.d * S, wallMat, edge); w2.position.set(-t / 2, wallH / 2, H.d * S / 2); stat.add(w2);
    const outline = new THREE.BufferGeometry();
    outline.setAttribute("position", new THREE.Float32BufferAttribute([H.w * S, 0.01, 0, H.w * S, 0.01, H.d * S, H.w * S, 0.01, H.d * S, 0, 0.01, H.d * S], 3));
    stat.add(new THREE.LineSegments(outline, edge));

    // сетка справа и снизу, проём под дверь
    const dr = C.door, dw = dr.w * S;
    if (dr.side === "s") {
      const off = Math.max(0, Math.min(dr.off, C.w - dr.w)) * S;
      if (off > 0) { const a = meshPanel(off, wallH, M); a.position.set(0, 0, C.d * S); stat.add(a); }
      const b = meshPanel(C.w * S - off - dw, wallH, M); b.position.set(off + dw, 0, C.d * S); stat.add(b);
      const e = meshPanel(C.d * S, wallH, M); e.rotation.y = Math.PI / 2; e.position.set(C.w * S, 0, C.d * S); stat.add(e);
      // калитка — тоже сетка; петли слева (если смотреть снаружи), приоткрыта наружу на 60°
      const door = meshPanel(dw, Math.min(wallH, 2.0), M);
      door.rotation.y = -Math.PI / 3; door.position.set(off, 0, C.d * S); stat.add(door);
    } else {
      const off = Math.max(0, Math.min(dr.off, C.d - dr.w)) * S;
      const s = meshPanel(C.w * S, wallH, M); s.position.set(0, 0, C.d * S); stat.add(s);
      if (off > 0) { const a = meshPanel(off, wallH, M); a.rotation.y = Math.PI / 2; a.position.set(C.w * S, 0, off); stat.add(a); }
      const b = meshPanel(C.d * S - off - dw, wallH, M); b.rotation.y = Math.PI / 2; b.position.set(C.w * S, 0, C.d * S); stat.add(b);
      const door = meshPanel(dw, Math.min(wallH, 2.0), M);
      door.rotation.y = Math.PI / 6; door.position.set(C.w * S, 0, off + dw); stat.add(door);
    }

    }

    // стеллажи как в жизни: синие стойки, оранжевые перекладины по периметру полки, сама полка — серый металл
    const postMat = new THREE.MeshLambertMaterial({ color: 0x1F3F8F });
    const beamMat = new THREE.MeshLambertMaterial({ color: 0xF2661C });
    const deckMat = new THREE.MeshLambertMaterial({ color: dark ? 0x8E949D : 0xA9AEB5 });
    const deckEdge = new THREE.LineBasicMaterial({ color: 0x6B7079 });
    const selLine = new THREE.LineBasicMaterial({ color: dark ? 0x9db2e6 : 0x2B4C9B });
    const pileMats = {};
    const matOf = (hex, k) => { const key = hex + k; if (!pileMats[key]) { const c = new THREE.Color(hex); c.multiplyScalar(k); pileMats[key] = new THREE.MeshLambertMaterial({ color: c }); } return pileMats[key]; };
    L.racks.forEach((r) => {
      const g = new THREE.Group(), w = r.w * S, d = r.d * S, h = r.h * S;
      const post = 0.04, bh = 0.05, bt = 0.02;   // стойка 40 мм, перекладина 50×20 мм
      // в слое стойки — только до следующей полки, чтобы верх не мешал
      const ph = only == null ? h : Math.max(0.1, Math.min(h, ((r.shelves || [])[only + 1] != null ? r.shelves[only + 1] : r.shelves[only] != null ? r.h : 100) * S));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
        const p = box(post, ph, post, postMat, null); p.position.set(sx * (w - post) / 2, ph / 2, sz * (d - post) / 2); g.add(p);
      });
      (r.shelves || []).forEach((z, si) => {
        if (only != null && si !== only) return;
        const top = Math.max(bh, Math.min(h, z * S));
        const inW = w - post * 2, inD = d - bt * 2;
        [-1, 1].forEach((sz) => {   // спереди и сзади
          const b = box(inW, bh, bt, beamMat, null); b.position.set(0, top - bh / 2, sz * (d - bt) / 2); g.add(b);
        });
        [-1, 1].forEach((sx) => {   // по бокам
          const b = box(bt, bh, d - post * 2, beamMat, null); b.position.set(sx * (w - post * 2 - bt) / 2, top - bh / 2, 0); g.add(b);
        });
        const deck = box(inW - bt * 2, 0.01, inD, deckMat, deckEdge); deck.position.set(0, top - 0.005, 0); g.add(deck);
        deck.userData.deck = { rack: r.id, shelf: si, w: r.w, d: r.d }; decks.push(deck);
      });
      // материалы кучи — общие на все ящики этого кадра
      // ящики на полках: x — от левой стойки, y — от переднего края (перед стеллажа — +Z)
      (boxes || []).filter((b) => b.rack === r.id && (only == null || b.shelf === only)).forEach((b) => {
        const bw = b.w * S, bd = b.d * S, bh = b.h * S, bm = new THREE.MeshLambertMaterial({ color: new THREE.Color(b.color) });
        let m;
        if (b.kind === "bin") {
          // ширина спереди и глубина — как у типа; повёрнутый ящик смотрит открытым боком
          const W = (b.rot % 2 ? bd : bw) - 0.004, D = (b.rot % 2 ? bw : bd) - 0.004;
          m = bin(W, bh - 0.004, D, bm, selSet.has(b.id) ? selLine : edge, new THREE.MeshLambertMaterial({ color: 0xf2f2f2 }));
          if (b.fill && b.fill.length) m.add(pile(W, bh - 0.004, D, b.fill, b.id, matOf));   // не пустой — внутри куча
          if (b.label) {   // название — на кармане спереди
            const lp = tag(b.label, W * 0.56, (bh - 0.004) * 0.28); lp.position.set(0, (bh - 0.004) * 0.27, D / 2 + 0.005); m.add(lp);
          }
          if (selSet.has(b.id)) { const f = selFrame(W + 0.01, bh + 0.01, D + 0.01, 0.012, true); f.position.y = bh / 2; m.add(f); }
          if (b.rot) m.rotation.y = -Math.PI / 2 * b.rot;
          m.position.set(-w / 2 + post + b.x * S + bw / 2, b.z * S, d / 2 - b.y * S - bd / 2);
        } else {
          // коробка строится в своём размере (base), наклейка — на её лицевой стороне, и поворачивается вместе с ней:
          // tilt 1 — на боку (вокруг оси «перёд-зад»), 2 — лёжа (наклейкой вверх), rot — на 90° вокруг вертикали
          const B = b.base || { w: b.w, d: b.d, h: b.h }, cw = B.w * S - 0.004, ch = B.h * S - 0.004, cd = B.d * S - 0.004;
          const c = box(cw, ch, cd, bm, selSet.has(b.id) ? selLine : edge);
          if (b.label) {
            const tw = cw * 0.8, th = Math.min(ch * 0.5, tw * 0.5);
            const lp = tag(b.label, tw, th); lp.position.set(0, 0, cd / 2 + 0.002); c.add(lp);
          }
          if (b.tilt === 1) c.rotation.z = Math.PI / 2; else if (b.tilt === 2) c.rotation.x = -Math.PI / 2;
          const turn = new THREE.Group(); turn.add(c); if (b.rot) turn.rotation.y = -Math.PI / 2 * b.rot;
          m = new THREE.Group(); m.add(turn);
          if (selSet.has(b.id)) m.add(selFrame(bw + 0.01, bh + 0.01, bd + 0.01, 0.012, true));
          m.position.set(-w / 2 + post + b.x * S + bw / 2, b.z * S + bh / 2, d / 2 - b.y * S - bd / 2);
        }
        m.userData.id = b.id; m.userData.box = true; boxMeshes.push(m);
        g.add(m);
      });
      if (r.id === sel) {   // выбранный — рамка вокруг, цвета стеллажа не меняются
        const frame = selFrame(w + 0.06, h + 0.06, d + 0.06, 0.03, false);
        frame.position.y = h / 2; g.add(frame);
      }
      const lb = label(r.name, dark); lb.position.set(0, h + 0.22, 0); g.add(lb);
      const foot = (r.rot || 0) % 180 !== 0 ? [r.d, r.w] : [r.w, r.d];
      g.position.set((r.x + foot[0] / 2) * S, 0, (r.y + foot[1] / 2) * S);
      g.rotation.y = -(r.rot || 0) * Math.PI / 180;
      g.userData.id = r.id; g.userData.rack = { w: r.w, d: r.d, h: r.h, back: r.back > 0 ? r.back : 0, shelves: r.shelves.slice() };
      world.add(g); pickables.push(g);
    });
    // паллеты: брусок высотой 144 мм
    L.pallets.forEach((p) => {
      const g = new THREE.Group(), w = p.w * S, d = p.d * S, h = 0.144;
      const m = box(w, h, d, p.id === sel ? rackSelMat : palMat, edge); m.position.y = h / 2; g.add(m);
      if (p.id === sel) { const f = selFrame(w + 0.04, h + 0.04, d + 0.04, 0.03, false); f.position.y = h / 2; g.add(f); }
      const lb = label(p.name, dark); lb.position.set(0, h + 0.25, 0); g.add(lb);
      const foot = (p.rot || 0) % 180 !== 0 ? [p.d, p.w] : [p.w, p.d];
      g.position.set((p.x + foot[0] / 2) * S, 0, (p.y + foot[1] / 2) * S);
      g.rotation.y = -(p.rot || 0) * Math.PI / 180;
      g.userData.id = p.id;
      world.add(g); pickables.push(g);
    });

    // расстояния от выбранного до соседей: линия по полу с засечками и подпись в см (поверх всего)
    if (dims && dims.length) {
      const dm = new THREE.LineBasicMaterial({ color: dark ? 0x9db2e6 : 0x2B4C9B, depthTest: false });
      const pts = [], y = 0.03, tk = 0.08;
      dims.forEach((g) => {
        const x1 = g.x1 * S, z1 = g.y1 * S, x2 = g.x2 * S, z2 = g.y2 * S, hz = z1 === z2;
        pts.push(x1, y, z1, x2, y, z2);
        if (hz) pts.push(x1, y, z1 - tk, x1, y, z1 + tk, x2, y, z2 - tk, x2, y, z2 + tk);
        else pts.push(x1 - tk, y, z1, x1 + tk, y, z1, x2 - tk, y, z2, x2 + tk, y, z2);
        const lb = label(g.text, dark, { k: 1, top: true });
        lb.position.set((x1 + x2) / 2, 0.22, (z1 + z2) / 2); world.add(lb);
      });
      const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const ln = new THREE.LineSegments(geo, dm); ln.renderOrder = 9; world.add(ln);
    }
    if (!framed) {
      framed = true;
      controls.target.set(C.w * S / 2, 0.6, C.d * S / 2);
      camera.position.set(C.w * S * 1.15, Math.max(C.w, C.d) * S * 1.45, C.d * S * 1.75);
      controls.update();
    }
  }

  // перетаскивание стеллажа или паллеты мышью/пальцем по полу (камера в это время не крутится)
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ray3 = new THREE.Raycaster(), tmp = new THREE.Vector3();
  const rayAt = (e) => { const r = renderer.domElement.getBoundingClientRect();
    ray3.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera); return ray3; };
  const floorAt = (e) => rayAt(e).ray.intersectPlane(floor, tmp) ? { x: tmp.x / S, y: tmp.z / S } : null;
  // Перенос ящика/коробки: копия плавно идёт за курсором по плоскости полки, жёлтая рамка — куда встанет.
  // Решается только при отпускании; простое нажатие ничего не двигает (порог 5 px).
  const rackGroup = (id) => pickables.find((g) => g.userData.id === id && g.userData.rack);
  const shelfHit = (e, g, si) => {   // точка на полке si: x — от левой стойки, depth — от переднего края (мм)
    const R = g.userData.rack; if (si == null || si >= R.shelves.length) return null;
    const ray = rayAt(e).ray.clone().applyMatrix4(new THREE.Matrix4().copy(g.matrixWorld).invert());
    const p = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -R.shelves[si] * S), new THREE.Vector3()); if (!p) return null;
    return { rack: g.userData.id, shelf: si, x: p.x / S + R.w / 2 - 40, depth: R.d / 2 - p.z / S, dist: ray.origin.distanceTo(p) };
  };
  const onDeck = (h, R, pad) => h && h.x > -pad && h.x < R.w - 80 + pad && h.depth > -pad && h.depth < R.d + pad;
  // своя полка держит курсор с запасом: вглубь до 30 см за кромку (иначе тянуть к стенке — значит прыгать на полку выше)
  const onOwn = (h, R) => h && h.x > -120 && h.x < R.w - 40 && h.depth > -150 && h.depth < R.d + 300;
  const boxTarget = (e) => {
    const racks = pickables.filter((g) => g.userData.rack), own = racks.find((g) => g.userData.id === drag.rack);
    if (own) { const h = shelfHit(e, own, drag.shelf); if (onOwn(h, own.userData.rack)) return h; }   // пока над своей полкой — по ней
    let best = null;   // иначе — ближайшая к камере полка под курсором (в слое — только она)
    racks.forEach((g) => { const R = g.userData.rack;
      (lastLayer != null ? [lastLayer] : R.shelves.map((z, i) => i)).forEach((si) => {
        const h = shelfHit(e, g, si); if (onDeck(h, R, 0) && (!best || h.dist < best.dist)) best = h; }); });
    return best;
  };
  const fadeMats = (o) => o.traverse((q) => { if (q.material) { q.material = q.material.clone(); q.material.transparent = true; q.material.opacity = Math.min(q.material.opacity, 0.45); q.material.depthWrite = false; } });
  const dropGhost = () => {
    if (!drag) return;
    [drag.ghost, drag.frame].forEach((o) => { if (o) { if (o.parent) o.parent.remove(o); o.traverse((q) => { if (q.material) q.material.dispose(); if (q.geometry && q.geometry.userData && !q.geometry.userData.keep && o === drag.frame) q.geometry.dispose(); }); } });
    drag.ghost = drag.frame = null;
  };
  const boxStart = () => {   // копия цепочки (ящик и всё, что на нём) — в координатах полки
    const root = boxMeshes.find((m) => m.userData.id === drag.id); if (!root) return false;
    const ghost = new THREE.Group(), y0 = root.position.y - drag.at.z * S;
    boxMeshes.filter((m) => drag.ex.has(m.userData.id)).forEach((m) => {
      const c = m.clone(true); c.position.sub(root.position); c.position.y += y0; ghost.add(c); m.visible = false;
    });
    const sf = []; ghost.traverse((q) => { if (q.userData.selFrame) sf.push(q); }); sf.forEach((q) => q.parent.remove(q));   // у копии — без рамки выделения
    fadeMats(ghost);
    const hgt = new THREE.Box3().setFromObject(ghost).max.y;
    // «призрак» места: толстая рамка с полупрозрачной заливкой (видна сквозь всё) и пятно на полке
    const W = drag.at.w * S, Dd = drag.at.d * S, fr = selFrame(W + 0.006, hgt + 0.006, Dd + 0.006, 0.012, true);
    const spot = new THREE.Mesh(new THREE.PlaneGeometry(W, Dd), new THREE.MeshBasicMaterial({ color: 0xFFC400, transparent: true, opacity: 0.5, depthTest: false, side: THREE.DoubleSide }));
    spot.rotation.x = -Math.PI / 2; spot.position.y = -hgt / 2 + 0.004; spot.renderOrder = 9; fr.add(spot);
    fr.userData.h = hgt;
    drag.ghost = ghost; drag.frame = fr; return true;
  };
  const putIn = (o, rackId, x, y, z, D) => {   // поставить копию/рамку в стеллаж rackId: x, y — угол (мм), z — высота низа
    const g = rackGroup(rackId); if (!g) return;
    const R = g.userData.rack;
    if (o.parent !== g) g.add(o);
    o.position.set((x + 40 - R.w / 2) * S + D.w * S / 2, z * S + (o === drag.frame ? o.userData.h / 2 : 0), (R.d / 2 - y - D.d / 2) * S);
  };
  let drag = null;
  el.addEventListener("pointerdown", (e) => {   // capture: раньше OrbitControls
    if (e.button !== 0 || !opts || !opts.drag || (e.pointerType === "touch" && !e.isPrimary)) return;
    const hit = rayAt(e).intersectObjects(pickables, true).find((h) => h.object.type === "Mesh");
    let o = hit && hit.object;
    while (o && !o.userData.id) o = o.parent;
    if (!o) return;
    const start = opts.drag.start(o.userData.id, e.pointerType === "touch", e.ctrlKey || e.metaKey); if (!start) return;
    if (start.box) {   // ящик/коробка: по полкам любых стеллажей или на другой ящик
      const at = opts.drag.boxAt(o.userData.id); if (!at) return;
      drag = { id: o.userData.id, box: true, ex: new Set(start.exclude || []), rack: at.rack, shelf: at.shelf, at, pid: e.pointerId,
        sx: e.clientX, sy: e.clientY, started: false, t: null };
      const h = shelfHit(e, rackGroup(at.rack), at.shelf);   // за какую точку взяли (на плоскости полки)
      drag.grab = h ? { dx: h.x - at.x, dy: h.depth - at.y } : { dx: at.w / 2, dy: at.d / 2 };
    } else {
      const f = floorAt(e); if (!f) return;
      drag = { id: o.userData.id, dx: f.x - start.x, dy: f.y - start.y, pid: e.pointerId };
    }
    controls.enabled = false;
    try { el.setPointerCapture(e.pointerId); } catch (err) {}
  }, true);
  el.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    if (drag.box) {
      if (!drag.started) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5 || !boxStart()) return; drag.started = true; }
      boxMeshes.forEach((m) => { if (drag.ex.has(m.userData.id)) m.visible = false; });   // сцену могли пересобрать
      const h = boxTarget(e); if (!h) return;
      const R = rackGroup(h.rack).userData.rack, D = drag.at;
      // копия — ровно под курсором, но в пределах полки (не за сетку и не за стойки)
      const x = Math.min(Math.max(h.x - drag.grab.dx, 0), Math.max(0, R.w - 80 - D.w));
      const y = Math.min(Math.max(h.depth - drag.grab.dy, -D.d * 0.2), Math.max(-D.d * 0.2, R.d - D.d + (R.back || 0)));
      drag.rack = h.rack; drag.shelf = h.shelf;
      drag.t = { rack: h.rack, shelf: h.shelf, x, y };
      const res = opts.drag.boxResolve(drag.id, drag.t), z0 = R.shelves[h.shelf];
      putIn(drag.ghost, h.rack, x, y, z0 + (res && res.on ? res.base : 0), D);
      if (res) { drag.frame.visible = true; putIn(drag.frame, res.rack, res.x, res.y, rackGroup(res.rack).userData.rack.shelves[res.shelf] + res.base, D); }
      else drag.frame.visible = false;
      render();   // сцена рисуется по требованию — без этого копия и рамка не видны, пока тащим
      return;
    }
    const f = floorAt(e); if (f) opts.drag.move(drag.id, f.x - drag.dx, f.y - drag.dy);
  });
  const dragEnd = (e) => {
    if (!drag || (e && e.pointerId !== drag.pid)) return;
    const id = drag.id, t = drag.box && drag.started ? drag.t : null;
    dropGhost(); drag = null; controls.enabled = true;
    if (t) opts.drag.boxDrop(id, t);
    opts.drag.end(id);
    render();
  };
  el.addEventListener("pointerup", dragEnd);
  el.addEventListener("pointercancel", dragEnd);

  // выбор щелчком (без сдвига камеры)
  let down = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) { down = null; return; }
    down = null;
    const r = renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObjects(pickables, true).find((h) => h.object.type === "Mesh");
    let o = hit && hit.object;
    while (o && !o.userData.id) o = o.parent;
    if (opts && opts.onPick) opts.onPick(o ? o.userData.id : null, e.ctrlKey || e.metaKey);
  });

  resize();
  return {
    update(L, sel, boxes, dims, layer) {
      const key = JSON.stringify(L) + "|" + JSON.stringify(sel) + "|" + JSON.stringify(boxes || []) + "|" + JSON.stringify(dims || []) + "|" + layer;
      if (key === lastKey) return;
      lastKey = key;
      build(L, sel, boxes, dims, layer);
      render();
    },
    // где на экране центр стеллажа/паллеты (для проверок)
    screenOf(id) {
      const o = pickables.find((x) => x.userData.id === id); if (!o) return null;
      const v = new THREE.Vector3(); o.getWorldPosition(v); v.y = 0.08; v.project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    },
    // где на экране точка полки (x, y в мм как у ящика) и центр ящика (для проверок)
    // точка полки под экранной точкой (для тестов): { x, depth } в мм
    shelfAt(x, y, rackId, shelf) { const g = rackGroup(rackId); return g ? shelfHit({ clientX: x, clientY: y }, g, shelf) : null; },
    screenOfShelf(rackId, shelf, x, y) {
      const dk = decks.find((o) => o.userData.deck.rack === rackId && o.userData.deck.shelf === shelf); if (!dk) return null;
      const D = dk.userData.deck, v = new THREE.Vector3((x + 40 - D.w / 2) * S, dk.position.y + 0.006, (D.d / 2 - y) * S);
      dk.parent.localToWorld(v); v.project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    },
    // где на экране точка лицевой плоскости стеллажа (x от левой стойки, z — высота, мм)
    screenOfFront(rackId, x, z) {
      const g = rackGroup(rackId); if (!g) return null;
      const R = g.userData.rack, v = new THREE.Vector3((x + 40 - R.w / 2) * S, z * S, R.d * S / 2);
      g.localToWorld(v); v.project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    },
    screenOfBox(id, fy) {
      const m = boxMeshes.find((o) => o.userData.id === id); if (!m) return null;
      const bb = new THREE.Box3().setFromObject(m), v = bb.getCenter(new THREE.Vector3());
      if (fy !== undefined) v.y = bb.min.y + (bb.max.y - bb.min.y) * fy;
      v.project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    },
    render
  };
}
