// P3D-D0: the statistics and the impact-consistent target the physical-batting verify tools share (cleanHit,
// timingSweep, stickSweep). Headless, no three.js, nothing here changes the game.
//
// Statistics: quantiles, means, Spearman's rank correlation, a least-squares slope, histograms, and bootstrap
// confidence intervals (paired: the same balls played both ways, as the human grids are; unpaired: two independent
// samples, as the AI matches are once their RNG sequences part) drawn from a seeded stream, so a report is the same
// every run.
//
// The target normal: the physical launch is frictionless (BatImpact: the ball's velocity changes only along the
// contact normal n), so a wanted launch v* is reachable only if n is along v* - v_ball. v* has the wanted direction
// and elevation and the speed the impact itself would give (predicted at the contact's own normal, then once more at
// the target normal), not a fixed speed.
import { batImpact, newImpact } from '../../../src/game/BatImpact.js';
import { launchVelocity } from '../../../src/game/BallPhysics.js';
import { GAME_INTENT } from '../../../src/game/PhysicalLaunch.js';
import { nominalSpeedIntent } from '../../../src/game/ContactIntent.js';

export const DEG = 180 / Math.PI;
export const fin = a => a.filter(x => x != null && Number.isFinite(x));
export const mean = a => { a = fin(a); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN; };
/** The p-quantile (0..1) of the finite values, the lower of the two middle values for an even count (as cleanHit). */
export const q = (a, p) => { a = fin(a).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN; };
export const median = a => q(a, 0.5);
export const pct = (a, b) => (b ? (100 * a) / b : NaN);
/** An angle difference (deg) into -180..180. */
export const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** The angle (deg) between two unit vectors. */
export const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * DEG;
/** A direction (delivery frame) as the launch's dir (deg, 0 straight back, + off side) and elev (deg). */
export const angles = v => { const u = unit(v); return { dir: Math.atan2(u[0], -u[2]) * DEG, elev: Math.asin(Math.max(-1, Math.min(1, u[1]))) * DEG }; };
export const groupBy = (list, key) => { const o = {}; for (const x of list) (o[key(x)] ||= []).push(x); return o; };

/** mulberry32: a seeded stream in [0, 1) (the game's own generator, kept separate from it). */
export function stream(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ranks (1-based, ties share their mean rank). */
function ranks(a) {
  const idx = a.map((x, i) => i).sort((i, j) => a[i] - a[j]), r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && a[idx[j + 1]] === a[idx[i]]) j++;
    for (let k = i; k <= j; k++) r[idx[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function pearson(x, y) {
  const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
}
/** Spearman's rank correlation of paired values (NaN for fewer than 3 pairs or a constant side). */
export function spearman(x, y) {
  const P = x.map((v, i) => [v, y[i]]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (P.length < 3) return NaN;
  return pearson(ranks(P.map(p => p[0])), ranks(P.map(p => p[1])));
}
/** The least-squares slope of y on x (NaN when x does not vary). */
export function slope(x, y) {
  const P = x.map((v, i) => [v, y[i]]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (P.length < 2) return NaN;
  const mx = P.reduce((s, p) => s + p[0], 0) / P.length, my = P.reduce((s, p) => s + p[1], 0) / P.length;
  let sxy = 0, sxx = 0;
  for (const [a, b] of P) { sxy += (a - mx) * (b - my); sxx += (a - mx) ** 2; }
  return sxx > 1e-12 ? sxy / sxx : NaN;
}

/** Counts of the finite values in bins of `width` from `from` (the last bin takes everything above `to`). */
export function histogram(a, { from = 0, to = 46, width = 2 } = {}) {
  const n = Math.ceil((to - from) / width), counts = new Array(n).fill(0);
  let total = 0;
  for (const x of fin(a)) { counts[Math.max(0, Math.min(n - 1, Math.floor((x - from) / width)))]++; total++; }
  return { from, width, counts, total, pct: counts.map(c => pct(c, total)) };
}

/**
 * Bootstrap confidence interval of a statistic over paired samples (the same balls both ways): stat(a, b, idx) with
 * idx the resampled indices. Returns { value, lo, hi } at `level` (two-sided, percentile method).
 */
export function bootPaired(a, b, stat, { n = 2000, seed = 0x5eed, level = 0.95 } = {}) {
  const N = a.length, value = stat(a, b, null);
  if (!N) return { value: NaN, lo: NaN, hi: NaN };
  const r = stream(seed), idx = new Int32Array(N), out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < N; i++) idx[i] = Math.floor(r() * N);
    out[k] = stat(a, b, idx);
  }
  out.sort();
  const t = (1 - level) / 2;
  return { value, lo: out[Math.floor(t * (n - 1))], hi: out[Math.ceil((1 - t) * (n - 1))] };
}
/** As bootPaired for two independent samples: stat(a, b, ia, ib). */
export function bootUnpaired(a, b, stat, { n = 2000, seed = 0x5eed, level = 0.95 } = {}) {
  const value = stat(a, b, null, null);
  if (!a.length || !b.length) return { value: NaN, lo: NaN, hi: NaN };
  const r = stream(seed), ia = new Int32Array(a.length), ib = new Int32Array(b.length), out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < a.length; i++) ia[i] = Math.floor(r() * a.length);
    for (let i = 0; i < b.length; i++) ib[i] = Math.floor(r() * b.length);
    out[k] = stat(a, b, ia, ib);
  }
  out.sort();
  const t = (1 - level) / 2;
  return { value, lo: out[Math.floor(t * (n - 1))], hi: out[Math.ceil((1 - t) * (n - 1))] };
}
/** The mean of f over a (resampled by idx, or all of it). */
export function meanOf(a, f, idx = null) {
  let s = 0;
  const N = idx ? idx.length : a.length;
  for (let i = 0; i < N; i++) s += f(a[idx ? idx[i] : i]);
  return N ? s / N : NaN;
}

/**
 * Runs per ball and boundary %, physical against legacy, with 95 % bootstrap intervals. paired: the lists are the same
 * balls in the same order (the human grids), else independent samples (the AI matches). Each item: { runs, boundary }.
 */
export function outcomeCI(L, P, { paired, n = 2000, seed = 0x5eed } = {}) {
  const runs = r => r.runs || 0, four = r => (r.boundary ? 100 : 0);
  if (paired) {
    const d = f => bootPaired(L, P, (a, b, idx) => meanOf(b, f, idx) - meanOf(a, f, idx), { n, seed });
    const ratio = bootPaired(L, P, (a, b, idx) => meanOf(b, runs, idx) / meanOf(a, runs, idx), { n, seed });
    return { n: L.length, runsL: meanOf(L, runs), runsP: meanOf(P, runs), runsDiff: d(runs), runsRatio: ratio, boundaryL: meanOf(L, four), boundaryP: meanOf(P, four), boundaryDiff: d(four) };
  }
  const d = f => bootUnpaired(L, P, (a, b, ia, ib) => meanOf(b, f, ib) - meanOf(a, f, ia), { n, seed });
  const ratio = bootUnpaired(L, P, (a, b, ia, ib) => meanOf(b, runs, ib) / meanOf(a, runs, ia), { n, seed });
  return { nL: L.length, nP: P.length, runsL: meanOf(L, runs), runsP: meanOf(P, runs), runsDiff: d(runs), runsRatio: ratio, boundaryL: meanOf(L, four), boundaryP: meanOf(P, four), boundaryDiff: d(four) };
}

/**
 * The contact normal that would send the ball along (dir, elev) (deg, delivery frame), for a contact R as BatContact
 * reports it ({ n, ballV, batV, local, nLocal }) met by a bat at player scale `scale`: unit(v* - v_ball), v* at the
 * launch speed the impact predicts (at the contact's own normal, then again at the target normal: `passes` in all).
 * Returns { n, speed } (speed: the one v* was given; fallback when the impact has none: not approaching, too fast).
 */
export function targetNormal(R, scale, dir, elev, { passes = 2, fallback = 25 } = {}) {
  const imp = newImpact(), vb = R.ballV;
  let n = R.n, speed = fallback;
  for (let k = 0; k < passes; k++) {
    const I = batImpact({ n, ballV: vb, batV: R.batV, local: R.local, nLocal: R.nLocal }, scale, imp);
    if (I.ok) speed = I.speed;
    else if (k === 0) speed = fallback;
    const t = launchVelocity(speed, dir, elev);
    n = unit([t.x - vb[0], t.y - vb[1], t.z - vb[2]]);
  }
  return { n, speed };
}

/**
 * The launcher's contact intent from a tool's --intent (P3D-D2): game (the default: what the game's physical mode
 * plays, PhysicalLaunch.GAME_INTENT: since P3D-D3 every hit at its stroke's own speed and a clean hit turned where the
 * stick asks), d2 (P3D-D2's: the speed only, nominalSpeedIntent, no turn), none (no intent: P3C's swing), or speed=N
 * (every hit, clean or edged, asked for N m/s). Returns { label, intent }.
 */
export function intentOption(v) {
  if (v == null || v === 'game') return { label: 'game', intent: GAME_INTENT };
  if (v === 'd2') return { label: 'd2', intent: nominalSpeedIntent };
  if (v === 'none') return { label: 'none', intent: null };
  const m = /^speed=([0-9]+(?:\.[0-9]+)?)$/.exec(v);
  if (!m) throw new Error(`--intent ${v}: game, d2, none or speed=N (m/s)`);
  const speed = +m[1];
  return { label: v, intent: sim => { const r = sim?.shot?.outcome?.result; return r === 'clean' || r === 'edge' ? { speed } : null; } };
}
