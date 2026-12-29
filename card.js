// La carte ange / diable : elle se retourne au toucher et affiche deux montants.
import { SCENE } from './dessin.js';

const STILL = matchMedia('(prefers-reduced-motion: reduce)');
const FRAME_MS = 30; // environ 30 images par seconde : fluide sans vider la batterie
const FLIP_MS = 1200;
const COIN_ORDER = [0, 5, 3, 4, 1, 7, 2, 6, 8, 9]; // les pièces qui restent le plus longtemps d'abord
const TILT_DEG = 22; // inclinaison pour aller au bout du reflet

const mix = (a, b, k) => a + (b - a) * k;
const wave = (t, d) => 0.5 - 0.5 * Math.cos((Math.PI * t) / d);
const clamp = (v) => Math.max(0, Math.min(100, v));
const keys = (k, pts) => {
  for (let i = 1; i < pts.length; i++) {
    if (k <= pts[i][0]) return mix(pts[i - 1][1], pts[i][1], wave(k - pts[i - 1][0], pts[i][0] - pts[i - 1][0]));
  }
  return pts.at(-1)[1];
};

// Chaque élément est redessiné en vectoriel, donc net à toutes les tailles.
const MOVES = {
  fl: (t, d, heat) => { const e = wave(t, d || 0.7); return `scale(${mix(0.85, 1.05, heat)} ${mix(0.88, 1.1, e) * mix(0.5, 1.2, heat)}) skewX(${mix(-4, 5, e)})`; },
  st: (t) => `scale(${mix(1.15, 0.6, wave(t, 1.4))})`,
  l: (t) => `rotate(${5 * wave(t, 1.8)} 130 200)`,
  sun: (t) => `rotate(${15 * wave(t, 9)} 150 166)`,
  co: (t) => `scale(${mix(1, 0.25, Math.max(0, (wave(t, 2.6) - 0.25) / 0.75))} 1)`,
  tw: (t) => {
    const k = (t % 3.2) / 3.2;
    return `scale(${keys(k, [[0, 0], [0.55, 0], [0.72, 1.15], [0.8, 0.7], [0.87, 1], [1, 0]])}) rotate(${60 * k})`;
  },
};

export function createCard() {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'flip';
  el.setAttribute('aria-pressed', 'false');
  const face = document.createElement('div');
  face.className = 'face';
  el.append(face);
  const layer = {};
  for (const name of ['silver', 'pastel', 'black', 'ruby', 'art', 'gloss', 'shine', 'glow']) {
    layer[name] = document.createElement('div');
    layer[name].className = `layer ${name}`;
    face.append(layer[name]);
  }
  // SCENE est un dessin fixe écrit dans l'app : aucune donnée n'y passe.
  const svg = document.importNode(new DOMParser().parseFromString(SCENE, 'image/svg+xml').documentElement, true);
  layer.art.append(svg);
  const q = (s) => svg.querySelector(s);
  const angelBox = q('#clip-ange rect'), demonBox = q('#clip-diable rect');
  const angel = q('.angel'), demon = q('.demon'), divider = q('.divider');

  let p = 0, x = 0, y = 0, flipping = 0, looping = false;
  let heat = 0, heatGoal = 0; // hauteur des flammes, de 0 à 1
  let tilting = false, rest = null, aim = null;

  function draw() {
    const w = Math.sin(Math.PI * p), f = p < 0.5 ? 1 : -1;
    const n = Math.max(0, Math.min(1, (p - 0.25) * 2)), line = Math.round(255 * (1 - n)), d = 289 - 108 * p;
    angelBox.setAttribute('height', d - 104);
    demonBox.setAttribute('height', 366 - d);
    divider.setAttribute('transform', `translate(0 ${d})`);
    angel.setAttribute('transform', `translate(150 ${d}) scale(${0.62 + 0.68 * (1 - p)}) translate(-150 -244)`);
    demon.setAttribute('transform', `translate(150 ${470 - d}) scale(${0.62 + 0.68 * p}) translate(-150 -244)`);
    face.style.transform = `rotateX(${-y * 9}deg) rotateY(${x * 11 + w * 28}deg) rotate(${p * 180}deg) scale(${1 - w * 0.08})`;
    face.style.setProperty('--line', `rgb(${line},${line},${line})`);
    face.style.setProperty('--text', `rgb(${Math.round(22 + 172 * n)},${Math.round(22 - 4 * n)},${Math.round(22 + 6 * n)})`);
    layer.black.style.opacity = layer.ruby.style.opacity = n;
    layer.glow.style.opacity = n * (0.25 + w * 0.55);
    layer.shine.style.opacity = 1 - n;
    layer.gloss.style.opacity = 0.55 - n * 0.5;
    const metal = clamp(15 + p * 70 + x * f * 28);
    for (const k of ['silver', 'black', 'ruby']) layer[k].style.backgroundPosition = `${metal}% ${metal}%`;
    const a = clamp(20 + p * 60 + x * f * 20), b = clamp(20 + p * 60 + y * f * 20);
    layer.pastel.style.backgroundPosition = `${a}% ${b}%`;
    layer.gloss.style.backgroundPosition = `${100 - a}% ${100 - b}%`;
    const s = 100 - clamp(p * 100 + (x + y) * f * 22 + (p < 0.5 ? 14 : -14) * (1 - w));
    layer.shine.style.backgroundPosition = layer.glow.style.backgroundPosition = `${s}% ${s}%`;
  }

  function flipTo(target) {
    cancelAnimationFrame(flipping);
    el.setAttribute('aria-pressed', String(target === 1));
    if (STILL.matches) { p = target; draw(); return; }
    const from = p, start = performance.now();
    const step = (now) => {
      const u = Math.min(1, Math.max(0, (now - start) / FLIP_MS));
      p = mix(from, target, u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
      draw();
      if (u < 1) flipping = requestAnimationFrame(step);
    };
    step(start);
  }
  el.addEventListener('click', () => flipTo(el.getAttribute('aria-pressed') === 'true' ? 0 : 1));
  el.addEventListener('pointermove', (e) => {
    if (STILL.matches) return;
    const r = el.getBoundingClientRect();
    x = ((e.clientX - r.left) / r.width) * 2 - 1;
    y = ((e.clientY - r.top) / r.height) * 2 - 1;
    draw();
  });
  for (const ev of ['pointerleave', 'pointercancel']) el.addEventListener(ev, () => { x = y = 0; draw(); });

  const live = Object.keys(MOVES).flatMap((c) => [...svg.querySelectorAll(`.${c}`)].map((node) => {
    const offset = Number(node.dataset.o) || 0, length = Number(node.dataset.d) || 0;
    return (t) => node.setAttribute('transform', MOVES[c](t + offset, length, heat));
  }));
  const tick = (t) => {
    heat = STILL.matches || Math.abs(heatGoal - heat) < 0.002 ? heatGoal : mix(heat, heatGoal, 0.06);
    live.forEach((move) => move(t));
  };
  const coins = [...svg.querySelectorAll('.coin')];

  // Reflet selon l'inclinaison : la position de départ suit doucement la façon de tenir le téléphone.
  function onTilt(e) {
    if (e.beta === null || e.gamma === null) return;
    if (!rest || Math.abs(e.beta - rest.b) > 60 || Math.abs(e.gamma - rest.g) > 60) rest = { b: e.beta, g: e.gamma };
    const side = (v) => Math.max(-1, Math.min(1, v / TILT_DEG));
    aim = { x: side(e.gamma - rest.g), y: side(e.beta - rest.b) };
    rest.b = mix(rest.b, e.beta, 0.01); rest.g = mix(rest.g, e.gamma, 0.01);
  }
  function followTilt() {
    if (!aim || (Math.abs(aim.x - x) < 0.01 && Math.abs(aim.y - y) < 0.01)) return;
    x = mix(x, aim.x, 0.2); y = mix(y, aim.y, 0.2);
    draw();
  }
  function listenTilt(on) {
    window[on ? 'addEventListener' : 'removeEventListener']('deviceorientation', onTilt);
    if (!on) rest = aim = null;
  }

  /** Anime la carte tant qu'elle est affichée ; s'arrête seule quand elle quitte l'écran. */
  function play() {
    if (STILL.matches) { tick(2.4); return; }
    if (looping) return;
    looping = true;
    if (tilting) listenTilt(true);
    let last = 0;
    const loop = (now) => {
      if (!el.isConnected || STILL.matches) { looping = false; listenTilt(false); return; }
      if (now - last >= FRAME_MS) { last = now; tick(now / 1000); followTilt(); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  function write(side, amount, label) {
    const number = q(`.number.${side}`);
    number.textContent = amount;
    number.setAttribute('font-size', Math.min(60, Math.floor(430 / Math.max(1, amount.length))));
    q(`.label.${side}`).textContent = label;
  }

  tick(2.4);
  draw();
  return {
    el, play,
    /** Le reflet suit le téléphone (l'autorisation de l'iPhone est demandée par l'app). */
    tilt(on) {
      if (tilting === on) return;
      tilting = on; listenTilt(on && looping);
      if (!on) { x = y = 0; draw(); }
    },
    update({ left, leftLabel, spent, spentLabel, share }) {
      heatGoal = share;
      const shown = share >= 1 ? 0 : Math.max(1, Math.ceil(coins.length * (1 - share)));
      COIN_ORDER.forEach((n, rank) => { coins[n].style.opacity = rank < shown ? 1 : 0; });
      if (!looping) tick(2.4);
      write('ange', left, leftLabel);
      write('diable', spent, spentLabel);
      el.setAttribute('aria-label', `${left} ${leftLabel}, ${spent} ${spentLabel}. Retourner la carte`);
    },
    clear() {
      write('ange', '', ''); write('diable', '', '');
      el.removeAttribute('aria-label');
      cancelAnimationFrame(flipping);
      heat = heatGoal = 0;
      p = x = y = 0; el.setAttribute('aria-pressed', 'false'); draw();
    },
  };
}
