// Canvas-generated textures (no image assets needed).
import * as THREE from 'three';
import { drawEmblem } from '../ui/Emblem.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function tex(c, { repeat = null, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

/**
 * Pitch strip, 3.66 m wide by 24 m long: the prepared surface from assets/textures/pitch.jpg (made by
 * scripts/pitch-texture.html: dry khaki soil with a crack network, thin straw grass greener at the edges, worn
 * ends, the bowlers' footmarks, the rough and spike marks) with the creases painted on top. Until the image has
 * loaded a plain surface stands in.
 */
const PITCH_IMG = { W: 640, H: 4200, colour: 'assets/textures/pitch.jpg', bump: 'assets/textures/pitch_bump.jpg' };

function paintCreases(g, W, H) {
  const L = 24, Wm = 3.66;
  const X = m => ((m + Wm / 2) / Wm) * W;
  const Z = m => ((m + L / 2) / L) * H;
  g.fillStyle = 'rgba(252,252,246,0.94)';
  const line = (x0, z0, x1, z1, w = 0.05) => {
    if (z0 === z1) g.fillRect(X(x0), Z(z0) - (w / L) * H / 2, X(x1) - X(x0), Math.max(2, (w / L) * H));
    else g.fillRect(X(x0) - (w / Wm) * W / 2, Z(Math.min(z0, z1)), Math.max(2, (w / Wm) * W), Z(Math.max(z0, z1)) - Z(Math.min(z0, z1)));
  };
  for (const s of [-1, 1]) {
    line(-1.83, s * 8.84, 1.83, s * 8.84);            // popping crease
    line(-1.32, s * 10.06, 1.32, s * 10.06);          // bowling crease
    for (const x of [-1.32, 1.32]) line(x, s * 8.84, x, s * 11.3);   // return creases
    for (const x of [-0.89, 0.89]) line(x, s * 8.84, x, s * 8.2);    // wide guidelines
  }
}

/** The pitch photo texture; creases: false leaves the creases off (the pitch shader draws them). */
export function pitchTexture({ base = '#cdbb8e', creases = true } = {}) {
  const { W, H } = PITCH_IMG;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, 'rgba(140,150,92,0.6)'); grad.addColorStop(0.16, 'rgba(140,150,92,0)');
  grad.addColorStop(0.84, 'rgba(140,150,92,0)'); grad.addColorStop(1, 'rgba(140,150,92,0.6)');
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  if (creases) paintCreases(g, W, H);
  const t = tex(c, { aniso: 16 });
  const img = new Image();
  img.onload = () => { g.drawImage(img, 0, 0, W, H); if (creases) paintCreases(g, W, H); t.needsUpdate = true; };
  img.src = PITCH_IMG.colour;
  return t;
}

/** The pitch's relief (cracks, footmarks and spike marks sit lower) for the lighting. */
export function pitchBumpTexture() {
  const t = new THREE.TextureLoader().load(PITCH_IMG.bump);
  t.anisotropy = 8;
  return t;
}

/** Lit building windows for the city skyline. */
export function windowTexture(night = false) {
  const c = canvas(64, 128);
  const g = c.getContext('2d');
  g.fillStyle = night ? '#1b2233' : '#9aa7b8';
  g.fillRect(0, 0, 64, 128);
  for (let y = 4; y < 128; y += 10) for (let x = 4; x < 64; x += 10) {
    const lit = Math.random() < (night ? 0.55 : 0.0);
    g.fillStyle = lit ? `rgba(255,${200 + Math.random() * 50},${120 + Math.random() * 60},1)` : night ? '#2b3448' : '#c7d6e6';
    g.fillRect(x, y, 6, 6);
  }
  return tex(c, { repeat: [1, 1] });
}

/** Stadium scoreboard / big screen, redrawn when the score changes. */
export class ScoreboardTexture {
  constructor() {
    this.canvas = canvas(1024, 512);
    this.texture = tex(this.canvas);
    this.draw({ title: 'LOW-POLY CRICKET' });
  }

  draw(info) {
    const g = this.canvas.getContext('2d');
    const W = 1024, H = 512;
    g.fillStyle = '#05080f'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#1e2a44'; g.lineWidth = 8; g.strokeRect(4, 4, W - 8, H - 8);
    g.textBaseline = 'middle';
    if (!info.bat) {
      g.fillStyle = '#ffd166'; g.font = '800 92px "Rajdhani", sans-serif'; g.textAlign = 'center';
      g.fillText(info.title || 'WELCOME', W / 2, H / 2 - 30);
      g.fillStyle = '#8fb3ff'; g.font = '600 46px "Rajdhani", sans-serif';
      g.fillText(info.subtitle || 'Enjoy the match', W / 2, H / 2 + 60);
      this.texture.needsUpdate = true;
      return;
    }
    const t = info.bat;
    drawEmblem(g, t, 150);
    g.save(); g.translate(30, 30); g.restore();
    g.textAlign = 'left';
    g.fillStyle = '#ffffff'; g.font = '800 64px "Rajdhani", sans-serif';
    g.fillText(t.name.toUpperCase().slice(0, 18), 175, 60);
    g.fillStyle = '#ffd166'; g.font = '800 150px "Rajdhani", sans-serif';
    g.fillText(`${info.runs}/${info.wickets}`, 175, 190);
    g.fillStyle = '#cfe0ff'; g.font = '700 60px "Rajdhani", sans-serif';
    g.fillText(`OVERS ${info.overs}`, 640, 160);
    g.fillText(`RR ${info.crr}`, 640, 225);
    g.fillStyle = '#9fb4d8'; g.font = '600 44px "Rajdhani", sans-serif';
    g.fillText(info.line1 || '', 40, 330);
    g.fillText(info.line2 || '', 40, 390);
    g.fillStyle = info.highlight ? '#ff5d73' : '#7ee0a1';
    g.font = '800 52px "Rajdhani", sans-serif';
    g.fillText(info.footer || '', 40, 460);
    this.texture.needsUpdate = true;
  }
}

/** Name + number printed on the back of a shirt. */
export function jerseyBackTexture(name, number, color) {
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = color;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '800 22px "Rajdhani", "Arial Narrow", sans-serif';
  const surname = (name.split(' ').slice(-1)[0] || name).toUpperCase().slice(0, 10);
  g.fillText(surname, 64, 22);
  g.font = '800 72px "Rajdhani", "Arial Narrow", sans-serif';
  g.fillText(String(number), 64, 80);
  return tex(c, { aniso: 4 });
}

export function emblemTexture(team, s = 256) {
  const c = canvas(s, s);
  drawEmblem(c.getContext('2d'), team, s);
  return tex(c);
}

export function glowTexture() {
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.2, 'rgba(255,250,230,0.8)');
  grad.addColorStop(1, 'rgba(255,250,230,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return tex(c);
}

const chestCache = new Map();
/** Team short name printed on the front of the shirt (shared per team). */
export function chestTexture(short, color) {
  const key = short + color;
  if (chestCache.has(key)) return chestCache.get(key);
  const c = canvas(128, 64);
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '800 40px "Rajdhani", "Arial Narrow", sans-serif';
  g.fillText(String(short).toUpperCase().slice(0, 4), 64, 34);
  const t = tex(c, { aniso: 4 });
  chestCache.set(key, t);
  return t;
}

/**
 * The sky dome's picture (equirectangular: the top row is straight up, the middle row the horizon): the gradient from
 * `top` to `horizon`, and soft clouds made of many overlapping round puffs, brighter on top and shaded underneath,
 * mostly between 12° and 40° up where they show over the stands. clouds = { lit, shade, alpha } (CSS colours, 0..1).
 * Seeded, so every stadium and time of day has the same sky. Repaints into `c` when given (a time-of-day change).
 */
export function skyTexture({ top, horizon, clouds }, c = null) {
  const W = 2048, H = 1024;
  c = c || canvas(W, H);
  const g = c.getContext('2d');
  const tc = new THREE.Color(top), hc = new THREE.Color(horizon), tmp = new THREE.Color();
  const grd = g.createLinearGradient(0, 0, 0, H);
  for (let i = 0; i <= 16; i++) {
    const r = i / 16, elev = (0.5 - r) * Math.PI, y = Math.sin(elev);
    tmp.copy(hc).lerp(tc, Math.pow(Math.max(0, y), 0.55));
    if (y < 0) tmp.copy(hc).multiplyScalar(0.85);
    grd.addColorStop(r, `#${tmp.getHexString(THREE.SRGBColorSpace)}`);
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  if (clouds && clouds.alpha > 0) {
    let s = 20240611;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const rowFor = deg => (0.5 - deg / 180) * H;
    const puff = (x, y, r, col, a) => {
      for (const dx of [0, -W, W]) {                     // wrap round
        if (x + dx + r < 0 || x + dx - r > W) continue;
        const rg = g.createRadialGradient(x + dx, y, 0, x + dx, y, r);
        rg.addColorStop(0, `rgba(${col},${a})`); rg.addColorStop(0.55, `rgba(${col},${a * 0.6})`); rg.addColorStop(1, `rgba(${col},0)`);
        g.fillStyle = rg;
        g.beginPath(); g.ellipse(x + dx, y, r, r * 0.62, 0, 0, Math.PI * 2); g.fill();
      }
    };
    const toRGB = css => { const k = new THREE.Color(css); return [k.r, k.g, k.b].map(v => Math.round(THREE.MathUtils.clamp(v, 0, 1) ** (1 / 2.2) * 255)).join(','); };
    const lit = toRGB(clouds.lit), shade = toRGB(clouds.shade);
    // cumulus: a flat, shaded base and a billowing, lit top
    for (let n = 0; n < 16; n++) {
      const cx = rnd() * W, elev = 12 + Math.pow(rnd(), 1.4) * 26, cy = rowFor(elev);
      const size = (60 + rnd() * 90) * (1.15 - elev / 60);
      const parts = 10 + Math.floor(rnd() * 10);
      for (let i = 0; i < parts; i++) {
        const ox = (rnd() - 0.5) * size * 2.4, oy = -Math.abs(rnd() - 0.3) * size * 0.75;
        const r = size * (0.35 + rnd() * 0.45) * (1 - Math.abs(ox) / (size * 2.6));
        puff(cx + ox, cy + oy + size * 0.18, r * 1.05, shade, 0.5 * clouds.alpha);   // underside
        puff(cx + ox, cy + oy - r * 0.18, r, lit, 0.55 * clouds.alpha);              // top
      }
    }
    // thin high streaks
    for (let n = 0; n < 10; n++) {
      const cx = rnd() * W, cy = rowFor(30 + rnd() * 35), len = 120 + rnd() * 260;
      for (let i = 0; i < 9; i++) puff(cx + (i / 8 - 0.5) * len, cy + (rnd() - 0.5) * 8, 26 + rnd() * 30, lit, 0.16 * clouds.alpha);
    }
  }
  return c;
}
