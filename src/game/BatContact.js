// Bat on ball, headless (no three.js): when and where the ball first touches the bat, by continuous collision in sim
// time. The bat is a stack of convex cross-sections (BatHulls.js, generated from the drawn bats), moved through the
// swing by BatSweep; the ball is a sphere on its delivery path. Nothing here changes the game: BatContact only
// reports (shadow mode, debug views and tests read it).
//
// Distances: the hull's signed distance (exact on its faces, rounded across its 32 facets; between stations the
// facets are planes, so a tapering bat is measured square to its surface) gives, with the bat's pose and the ball's
// position, how far the ball's surface is from the bat. The search is conservative advancement: from the start of the
// window, step by that distance over a bound on how fast the two can close (the ball's speed on its path plus the
// fastest any point of the bat moves, from BatSweep sampled every BOUND_DT), so no step can pass a contact however fast
// the ball or the bat. A step that ends inside (the smallest steps can) is bisected back to the surface: the result is
// the earliest touch to within TOI_EPS. A touch where the ball is moving away from the bat (or along it) is not a
// contact: the search goes on past it. First, a broad phase: only while the ball is inside a sphere the whole bat stays
// in through the swing (BatSweep.reachSphere) can they touch, so the search runs over that stretch of the path alone.
//
// The contact window: the bat drawn is BatSweep's except where PlayerModel's guards turn or move it off the pads and
// the body, and they are off round contact (BatGuard.guardWeights). Each contact carries the guards' weights at its
// moment and `synced` (both 0: the drawn bat is exactly the one the ball met).
//
// The pads (pad before bat): a worn body's leg pads, each the pad model's own stack of convex sections (BatHulls.js
// HULLS.pad) placed on its shin bone as the worn pad is (Rig.js WORN_RIG[body].pads). The worn body's legs are its own
// length, posed from ours by RiggedBody's leg IK, which WornLegs.js does headlessly from BatSweep's legs (P3A: P2 hung
// the pads on our shins, up to 19 mm from where they are drawn; now within 0.06 mm, scripts/verify/capturePads.mjs); they
// are searched alongside the bat (their own speed bound in the same cells) and the first touch on either is reported:
// result.pad (when and which pad) and result.order ('pad' when the ball meets a pad first). The built-in body has none
// (nor do its guards).
//
// Zones (bat space; y down the bat from the handle top, x across, +z the face): handle, splice (the shoulders and the
// top of the blade), toe, and on the blade the middle (the face round the sweet spot), the face elsewhere, the edges
// and the back. An edge is thin when the ball only glances off it (met less than THIN_DEG off its surface: it keeps
// most of its speed and line, as a thin edge does) and thick otherwise (P3A; P2 told them apart by the normal's
// direction alone, which called a ball glancing off the edge's front corner thick). The edge's side: +x is the inside
// edge (the leg side of a right-hander's bat held face to the bowler), -x the outside.
import { HULLS, HULL_K, HULL_UNIT } from './BatHulls.js';
import { PHYSICS } from './PhysicsConfig.js';
import { SWEET } from './BatGeometry.js';
import { newBatFrame } from './BatSweep.js';
import { guardWeights } from '../scene/BatGuard.js';
import { WORN_RIG } from '../scene/Rig.js';
import { wornShin } from './WornLegs.js';

export const BALL_RADIUS = PHYSICS.ballRadius;
/** Zone boundaries (bat-space y, m) and the blade's middle band about the sweet spot. */
export const ZONES = { handleEnd: -0.25, spliceEnd: -0.34, toeFrom: -0.79, middle: [-SWEET - 0.1, -SWEET + 0.1], edgeFrac: 0.75 };
/** A touch counts as grazing when the ball meets the surface within this angle of tangent (deg). */
export const GRAZE_DEG = 10;
/** An edge is thin when the ball meets it less than this far off its surface (deg): a glancing touch. */
export const THIN_DEG = 20;
const TOI_EPS = 1e-4;          // m: the touch is found to within this
const MIN_STEP = 1e-5;         // s: the shortest step (at 100 m/s closing, 1 mm: a step can end inside, never pass through)
const BOUND_DT = 1e-3;         // s: the bat's speed bound is taken over steps this long
const FAR = 0.06;              // m: beyond this from the bat's box, the box's distance is enough to step by
const SOFT = 4e-4;             // m: the facets' normals are blended over this (smooth normal across the 32 facets)

// ------------------------------------------------------------------ the shape
/** A bat's collision shape (bat space, metres), from BatHulls: signed distance and outward normal. */
export class BatShape {
  constructor(name = 'model') {
    const H = HULLS[name];
    if (!H) throw new Error(`no bat hull '${name}'`);
    const n = H.y.length, K = HULL_K;
    this.name = name; this.n = n; this.K = K;
    this.ys = Float64Array.from(H.y, v => v * HULL_UNIT);
    this.h = new Float64Array(n * K);
    for (let i = 0; i < n * K; i++) this.h[i] = H.h[i] * HULL_UNIT;   // flat: station i, direction k at i * K + k
    this.c = new Float64Array(K); this.s = new Float64Array(K);
    for (let k = 0; k < K; k++) { this.c[k] = Math.cos(2 * Math.PI * k / K); this.s[k] = Math.sin(2 * Math.PI * k / K); }
    // per segment and facet: the support's slope dh/dy and the 3D plane's 1 / |(c, -slope, s)|
    this.g = new Float64Array((n - 1) * K); this.inv = new Float64Array((n - 1) * K);
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < K; k++) {
      const sl = (this.h[(i + 1) * K + k] - this.h[i * K + k]) / (this.ys[i + 1] - this.ys[i]);
      this.g[i * K + k] = sl; this.inv[i * K + k] = 1 / Math.sqrt(1 + sl * sl);
    }
    // the box round the whole bat
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) { x1 = Math.max(x1, this.h[i * K]); x0 = Math.min(x0, -this.h[i * K + K / 2]); z1 = Math.max(z1, this.h[i * K + K / 4]); z0 = Math.min(z0, -this.h[i * K + 3 * K / 4]); }
    this.box = { x0, x1, y0: this.ys[n - 1], y1: this.ys[0], z0, z1 };
    this._w = new Float64Array(K);
  }

  /** Half the blade's width at bat-space y (m): from its supports across the face (+x and -x). */
  halfWidth(y) {
    const j = this.segment(y), u = this.frac(j, y), K = this.K, h = this.h;
    const px = h[j * K] + (h[(j + 1) * K] - h[j * K]) * u, nx = h[j * K + K / 2] + (h[(j + 1) * K + K / 2] - h[j * K + K / 2]) * u;
    return { plus: px, minus: nx };
  }

  /** The segment (between stations j and j + 1) holding bat-space y, clamped to the bat. */
  segment(y) {
    const ys = this.ys;
    if (y >= ys[0]) return 0;
    if (y <= ys[this.n - 1]) return this.n - 2;
    let lo = 0, hi = this.n - 1;   // ys[lo] > y >= ys[hi]
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ys[m] > y) lo = m; else hi = m; }
    return lo;
  }

  frac(j, y) { const a = this.ys[j], b = this.ys[j + 1]; return Math.min(1, Math.max(0, (a - y) / (a - b))); }

  /** The section's support at bat-space y in facet direction k (0..K-1; angle 2πk/K in the x-z plane), metres. */
  support(y, k) {
    const j = this.segment(y), u = this.frac(j, y), K = this.K, h = this.h, i = ((k % K) + K) % K;
    return h[j * K + i] + (h[(j + 1) * K + i] - h[j * K + i]) * u;
  }

  /**
   * The point of the section at bat-space y that sticks out furthest in direction deg (degrees in the x-z plane:
   * 0 the inside edge (+x), 90 the face (+z), 180 the outside edge): the corner of the section's polygon between the
   * two facets either side of that direction. [x, z], metres. A ball whose centre is a radius out from it along deg
   * meets the bat there, square to deg.
   */
  supportPoint(y, deg) {
    const K = this.K, a = (((deg / 360) * K) % K + K) % K, k0 = Math.floor(a), k1 = k0 + 1;
    const t0 = 2 * Math.PI * k0 / K, t1 = 2 * Math.PI * k1 / K, h0 = this.support(y, k0), h1 = this.support(y, k1);
    // the facets' lines x cos t + z sin t = h, met
    const det = Math.sin(t1 - t0);
    return [(h0 * Math.sin(t1) - h1 * Math.sin(t0)) / det, (h1 * Math.cos(t0) - h0 * Math.cos(t1)) / det];
  }

  /**
   * Distance from bat-space point (x, y, z) to piece j (stations j..j+1), signed; with `out`, the outward unit normal
   * too (out.nx, out.ny, out.nz). Outside the piece, the largest of three distances it is at least: to the facets'
   * planes (the piece's true sides, tilted as the bat tapers), to its ends' planes, and to the upright prism holding it
   * (each facet at the larger of its two stations), the last combined with the ends exactly (they are square to each
   * other). Each is a lower bound, so their largest is, and it stays close where the bat flares sharply (the shoulders,
   * the handle's cap, the toe: there the tilted planes lie nearly flat). Inside, the depth below the sides, or below the
   * bat's own top or bottom (the only ends that are surfaces).
   */
  piece(j, x, y, z, out) {
    const K = this.K, h = this.h, ys = this.ys, top = ys[j], bot = ys[j + 1];
    const yc = y > top ? top : y < bot ? bot : y, u = (top - yc) / (top - bot), base = j * K;
    let side = -Infinity, kk = 0, prism = -Infinity, kp = 0;
    for (let k = 0; k < K; k++) {
      const h0 = h[base + k], h1 = h[base + K + k], r = this.c[k] * x + this.s[k] * z;
      const v = (r - (h0 + (h1 - h0) * u)) * this.inv[base + k];
      this._w[k] = v;
      if (v > side) { side = v; kk = k; }
      const pv = r - (h0 > h1 ? h0 : h1);
      if (pv > prism) { prism = pv; kp = k; }
    }
    const cap = Math.max(y - top, bot - y);   // > 0: beyond this piece's ends
    let d, mode, capN = y > top ? 1 : -1;     // mode 0: the sides, 1: an end, 2: the prism's side and end
    if (side <= 0 && cap <= 0) {
      const up = j === 0 ? y - top : -Infinity, down = j === this.n - 2 ? bot - y : -Infinity;
      d = side; mode = 0;
      if (up > d || down > d) { d = Math.max(up, down); mode = 1; capN = up >= down ? 1 : -1; }
    } else {
      const pr = prism > 0 ? prism : 0, cp = cap > 0 ? cap : 0, both = Math.hypot(pr, cp);
      d = side; mode = 0;
      if (cap > d) { d = cap; mode = 1; }
      if (both > d) { d = both; mode = 2; }
    }
    if (out) {
      let nx = 0, ny = 0, nz = 0;
      if (mode === 0) {
        // the side's normal: the facets near the closest one, blended (so it turns smoothly from facet to facet)
        for (let k = 0; k < K; k++) {
          const w = this._w[k] - side;
          if (w < -6 * SOFT) continue;
          const e = Math.exp(w / SOFT), inv = this.inv[base + k];
          nx += e * this.c[k] * inv; ny -= e * this.g[base + k] * inv; nz += e * this.s[k] * inv;
        }
      } else if (mode === 1 || !(prism > 0)) ny = capN;
      else { nx = prism * this.c[kp]; nz = prism * this.s[kp]; ny = cap > 0 ? capN * cap : 0; }
      const l = Math.hypot(nx, ny, nz) || 1;
      out.nx = nx / l; out.ny = ny / l; out.nz = nz / l; out.k = mode === 2 ? kp : kk;
    }
    return d;
  }

  /**
   * Signed distance (m) from bat-space point (x, y, z) to the bat: < 0 inside. With `out`, also the outward normal
   * (out.nx, out.ny, out.nz). Far from the bat (beyond FAR of its box) the box's distance is returned instead: never
   * more than the true distance, which is all the search needs.
   */
  distance(x, y, z, out = null) {
    const b = this.box;
    const ox = Math.max(b.x0 - x, x - b.x1, 0), oy = Math.max(b.y0 - y, y - b.y1, 0), oz = Math.max(b.z0 - z, z - b.z1, 0);
    const boxD = Math.hypot(ox, oy, oz);
    if (boxD > FAR) {
      if (out) { const l = boxD; out.nx = (x > b.x1 ? ox : -ox) / l; out.ny = (y > b.y1 ? oy : -oy) / l; out.nz = (z > b.z1 ? oz : -oz) / l; out.far = true; }
      return boxD;
    }
    if (out) out.far = false;
    const j = this.segment(y);
    let best = this.piece(j, x, y, z, null), bj = j;
    // other pieces can only be nearer if their height is within that distance
    const reach = Math.abs(best);
    for (let i = j - 1; i >= 0 && this.ys[i + 1] - y < reach; i--) { const d = this.piece(i, x, y, z, null); if (d < best) { best = d; bj = i; } }
    for (let i = j + 1; i < this.n - 1 && y - this.ys[i] < reach; i++) { const d = this.piece(i, x, y, z, null); if (d < best) { best = d; bj = i; } }
    if (out) { this.piece(bj, x, y, z, out); out.piece = bj; }
    return best;
  }
}

// ------------------------------------------------------------------ the ball on its path
/**
 * A ball moving along a BallPhysics Path (sampled, linear between samples) from release time tRelease: at(t) into
 * arrays, without allocating; the speed it moves at between samples.
 */
export class PathBall {
  constructor(path = null, tRelease = 0) { this.set(path, tRelease); }
  set(path, tRelease = 0) { this.path = path; this.t0 = tRelease; this._i = 0; return this; }
  /** Position and velocity (delivery frame) at sim time t. */
  at(t, p, v) {
    const P = this.path, T = P.t, n = T.length, time = t - this.t0;
    if (time <= T[0] || n < 2) { const a = P.p[0]; p[0] = a.x; p[1] = a.y; p[2] = a.z; if (v) { const w = P.v[0]; v[0] = w.x; v[1] = w.y; v[2] = w.z; } return; }
    if (time >= T[n - 1]) { const a = P.p[n - 1]; p[0] = a.x; p[1] = a.y; p[2] = a.z; if (v) { const w = P.v[n - 1]; v[0] = w.x; v[1] = w.y; v[2] = w.z; } return; }
    let i = Math.min(n - 2, Math.max(0, Math.floor((time - T[0]) / P.dt)));
    while (i > 0 && T[i] > time) i--;
    while (i < n - 2 && T[i + 1] < time) i++;
    const span = T[i + 1] - T[i], f = span > 0 ? Math.min(1, Math.max(0, (time - T[i]) / span)) : 0;
    const a = P.p[i], b = P.p[i + 1];
    p[0] = a.x + (b.x - a.x) * f; p[1] = a.y + (b.y - a.y) * f; p[2] = a.z + (b.z - a.z) * f;
    if (v) { const va = P.v[i], vb = P.v[i + 1]; v[0] = va.x + (vb.x - va.x) * f; v[1] = va.y + (vb.y - va.y) * f; v[2] = va.z + (vb.z - va.z) * f; }
  }
  /**
   * The stretch of sim time within [t0, t1] the ball's centre is within r of point c (first entry to last exit, from
   * the path's straight pieces: exact), into out [ta, tb]; null if it never is. out.minGap: the nearest it comes
   * to c, less r (> 0 when null).
   */
  within(c, r, t0, t1, out = [0, 0]) {
    const P = this.path, T = P.t, a = t0 - this.t0, b = t1 - this.t0, r2 = r * r;
    let ta = Infinity, tb = -Infinity, near = Infinity;
    for (let i = 0; i < T.length - 1; i++) {
      if (T[i + 1] < a || T[i] > b) continue;
      const p = P.p[i], q = P.p[i + 1];
      const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, ex = p.x - c[0], ey = p.y - c[1], ez = p.z - c[2];
      const L2 = dx * dx + dy * dy + dz * dz;
      const u = L2 > 1e-18 ? Math.min(1, Math.max(0, -(ex * dx + ey * dy + ez * dz) / L2)) : 0;
      const d2 = (ex + dx * u) ** 2 + (ey + dy * u) ** 2 + (ez + dz * u) ** 2;
      if (d2 < near) near = d2;
      if (d2 <= r2) { if (T[i] < ta) ta = T[i]; if (T[i + 1] > tb) tb = T[i + 1]; }
    }
    out.minGap = Math.sqrt(near) - r;
    if (ta > tb) return null;
    out[0] = Math.max(t0, ta + this.t0); out[1] = Math.min(t1, tb + this.t0);
    return out;
  }

  /** The fastest the ball moves between sim times t0 and t1 (m/s; the path is straight between samples). */
  maxSpeed(t0, t1) {
    const P = this.path, T = P.t, a = t0 - this.t0, b = t1 - this.t0;
    let m = 0;
    for (let i = 0; i < T.length - 1; i++) {
      if (T[i + 1] < a || T[i] > b) continue;
      const dt = T[i + 1] - T[i];
      // (sqrt, not Math.hypot: V8 boxes Math.hypot's arguments, and this runs over the whole path)
      if (dt > 1e-9) { const p = P.p[i], q = P.p[i + 1], x = q.x - p.x, y = q.y - p.y, z = q.z - p.z; m = Math.max(m, Math.sqrt(x * x + y * y + z * z) / dt); }
      else { const w = P.v[i]; m = Math.max(m, Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z)); }
    }
    return m;
  }
}

// ------------------------------------------------------------------ the pads
const PADS = new Map();
/**
 * A worn body's leg pads in its shin bones' frames (root units): per side the pad's own axes (a, three unit vectors)
 * and origin (o), in which BatHulls' pad stack is (mx -1: this pad is the model mirrored in its own x, as the right
 * one is drawn); and its box (centre c, half sizes h along a, diag) for the speed bound. Null for a body without pads
 * (the built-in one).
 */
export function padBoxes(body = 'fielder') {
  if (PADS.has(body)) return PADS.get(body);
  const P = body ? WORN_RIG[body]?.pads : null;
  let out = null;
  if (P) {
    out = {};
    const b = P.box, mid = [0, 1, 2].map(i => (b.min[i] + b.max[i]) / 2);
    for (const side of ['L', 'R']) {
      const M = P[side], c = [0, 1, 2].map(r => M[r] * mid[0] + M[4 + r] * mid[1] + M[8 + r] * mid[2] + M[12 + r]);
      const a = [], h = [];
      for (let i = 0; i < 3; i++) {
        const col = [M[i * 4], M[i * 4 + 1], M[i * 4 + 2]], l = Math.hypot(col[0], col[1], col[2]);
        a.push(col.map(v => v / l)); h.push(l * (b.max[i] - b.min[i]) / 2);
      }
      out[side] = { c, a, h, diag: Math.hypot(h[0], h[1], h[2]), o: [M[12], M[13], M[14]], mx: P.mirror === side ? -1 : 1 };
    }
  }
  PADS.set(body, out);
  return out;
}

// ------------------------------------------------------------------ contact
/** A contact report (reused by BatContact.find). */
export function newContact() {
  return {
    hit: false, t: 0, p: [0, 0, 0], n: [0, 0, 0], local: [0, 0, 0], nLocal: [0, 0, 0], ball: [0, 0, 0], ballV: [0, 0, 0],
    batV: [0, 0, 0], vRel: [0, 0, 0], vn: 0, speed: 0, grazing: false, zone: null, edgeSide: null, upSide: null, clip: null, ct: 0,
    guard: [0, 0], synced: false, steps: 0, rejected: 0, initialOverlap: false, minDistance: Infinity, tMin: 0,
    window: [0, 0], broad: false,
    pad: { hit: false, t: 0, side: null, p: [0, 0, 0], n: [0, 0, 0] }, order: null,
  };
}

const ZERO3 = () => [0, 0, 0];
const padState = () => ({ L: { p: [0, 0, 0], q: [0, 0, 0, 1] }, R: { p: [0, 0, 0], q: [0, 0, 0, 1] } });
const qrot = (o, q, v) => {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3], vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  o[0] = vx + qw * tx + qy * tz - qz * ty; o[1] = vy + qw * ty + qz * tx - qx * tz; o[2] = vz + qw * tz + qx * ty - qy * tx;
  return o;
};

/**
 * Bat-ball contact for one swing. bat: a BatSweep with its shot set (at(t, frame) in the delivery frame; shot.scale the
 * player's scale, which the drawn bat has too; its rig's shins for the pads), or any object with at(t, frame) and
 * shot.scale; ball: anything with at(t, p, v) and maxSpeed(t0, t1) (PathBall). pads: also search the worn body's pads.
 */
export class BatContact {
  constructor({ shape = 'model', radius = BALL_RADIUS, pads = true } = {}) {
    this.shape = shape instanceof BatShape ? shape : new BatShape(shape);
    this.radius = radius;
    this.usePads = pads; this.pads = null; this.padGap = Infinity; this.padSide = null;
    this.padShape = pads ? new BatShape('pad') : null;
    this._pc = [0, 0, 0]; this._pa = [0, 0, 0]; this._pq = [0, 0, 0, 1]; this._pn = { nx: 0, ny: 0, nz: 1, far: false, piece: 0, k: 0 };
    this.frame = newBatFrame();
    this._p = ZERO3(); this._v = ZERO3(); this._q = ZERO3(); this._n = { nx: 0, ny: 0, nz: 1, far: false, piece: 0, k: 0 };
    this._fa = newBatFrame(); this._fb = newBatFrame();
    for (const f of [this.frame, this._fa, this._fb]) f.pads = padState();
    this.boundT0 = 0; this.bound = new Float64Array(4096); this._cell = -1;   // _cell: the cell whose end _fb holds
    this.result = newContact();
    this._sphere = { c: [0, 0, 0], r: 0 }; this._win = [0, 0];
  }

  /** Distance (m) from the ball's surface to the bat at sim time t (bat pose and ball position into this.frame / this._p). */
  gap(bat, ball, t, normal = null) {
    const f = this.frame;
    const ok = bat.at(t, f);
    ball.at(t, this._p, null);
    this.padGap = Infinity;
    if (this.pads && this.posePads(bat, f)) this.padGap = this.padDistance(bat, f, this._p, null);
    if (!ok) return Infinity;   // no bat in the clip at t
    const s = bat.shot?.scale ?? 1, q = this._q, p = this._p;
    const dx = p[0] - f.H[0], dy = p[1] - f.H[1], dz = p[2] - f.H[2];
    q[0] = (dx * f.x[0] + dy * f.x[1] + dz * f.x[2]) / s;
    q[1] = (dx * f.y[0] + dy * f.y[1] + dz * f.y[2]) / s;
    q[2] = (dx * f.z[0] + dy * f.z[1] + dz * f.z[2]) / s;
    return this.shape.distance(q[0], q[1], q[2], normal) * s - this.radius;
  }

  /**
   * The worn body's shins (what its pads hang on) for the legs BatSweep's rig has just posed, into frame f's pad state
   * (root space): RiggedBody's leg solve, headless (WornLegs.js). False without a rig or a worn body.
   */
  posePads(bat, f) {
    const legs = bat.rig?.shin && WORN_RIG[bat.shot?.body]?.legs;
    if (!legs) return false;
    wornShin(legs, bat.rig, 'L', f.pads.L, bat.shot.scale);
    wornShin(legs, bat.rig, 'R', f.pads.R, bat.shot.scale);
    return true;
  }

  /**
   * The ball's surface to the nearer pad (m) for frame f's pad state, point p (delivery frame); sets padSide, and with
   * n the outward normal at the nearest point (delivery frame).
   */
  padDistance(bat, f, p, n) {
    const sh = bat.shot, s = sh.scale, c = Math.cos(sh.yaw), sn = Math.sin(sh.yaw), L = this._pc, V = this._pa, Q = this._pq, o = this._pn;
    // p in root space (the player's place, turn and scale undone)
    const dx = p[0] - sh.x, dz = p[2] - sh.z, lx = (dx * c - dz * sn) / s, ly = p[1] / s, lz = (dx * sn + dz * c) / s;
    let best = Infinity;
    for (let k = 0; k < 2; k++) {
      const side = k ? 'R' : 'L', box = this.pads[side], P = f.pads[side], A = box.a;
      // into the shin's frame (its turn undone), then the pad's own axes
      L[0] = lx - P.p[0]; L[1] = ly - P.p[1]; L[2] = lz - P.p[2];
      Q[0] = -P.q[0]; Q[1] = -P.q[1]; Q[2] = -P.q[2]; Q[3] = P.q[3];
      qrot(V, Q, L);
      V[0] -= box.o[0]; V[1] -= box.o[1]; V[2] -= box.o[2];
      const ux = (V[0] * A[0][0] + V[1] * A[0][1] + V[2] * A[0][2]) * box.mx, uy = V[0] * A[1][0] + V[1] * A[1][1] + V[2] * A[1][2], uz = V[0] * A[2][0] + V[1] * A[2][1] + V[2] * A[2][2];
      const d = this.padShape.distance(ux, uy, uz, n ? o : null) * s - this.radius;
      if (d < best) {
        best = d; this.padSide = side;
        if (n) {
          // the pad's normal back out: its axes, the shin's turn, the player's turn
          for (let i = 0; i < 3; i++) L[i] = A[0][i] * o.nx * box.mx + A[1][i] * o.ny + A[2][i] * o.nz;
          qrot(V, P.q, L);
          n[0] = V[0] * c + V[2] * sn; n[1] = V[1]; n[2] = -V[0] * sn + V[2] * c;
        }
      }
    }
    return best;
  }

  /** The fastest any point of the pads moves (m/s) between frames a and b, BOUND_DT apart. */
  padSpeed(bat, a, b) {
    const s = bat.shot.scale;
    let m = 0;
    for (let k = 0; k < 2; k++) {
      const side = k ? 'R' : 'L', box = this.pads[side], A = a.pads[side], B = b.pads[side];
      const ca = qrot(this._pc, A.q, box.c), cb = qrot(this._pa, B.q, box.c);
      const dc = Math.hypot(cb[0] + B.p[0] - ca[0] - A.p[0], cb[1] + B.p[1] - ca[1] - A.p[1], cb[2] + B.p[2] - ca[2] - A.p[2]);
      const dq = Math.min(1, Math.abs(A.q[0] * B.q[0] + A.q[1] * B.q[1] + A.q[2] * B.q[2] + A.q[3] * B.q[3])), ang = 2 * Math.acos(dq);
      m = Math.max(m, s * (dc + 2 * Math.sin(ang / 2) * box.diag));
    }
    return (m / BOUND_DT) * 1.35 + 0.5;
  }

  /**
   * The fastest any point of the bat moves (m/s) between t and t + dt: the handle top's speed plus the turn's, over
   * cells BOUND_DT long sampled from the swing, with a margin for what happens inside a cell.
   */
  batSpeed(bat, t, dt) {
    const i0 = Math.floor((t - this.boundT0) / BOUND_DT), i1 = Math.floor((t + dt - this.boundT0) / BOUND_DT);
    let m = 0;
    for (let i = Math.max(0, i0); i <= i1; i++) {
      if (i >= this.bound.length) { m = Math.max(m, 200); continue; }
      if (!(this.bound[i] > 0)) this.bound[i] = this.cellSpeed(bat, this.boundT0 + i * BOUND_DT, i);
      if (this.bound[i] > m) m = this.bound[i];
    }
    return m;
  }

  cellSpeed(bat, t, i = -2) {
    // the cells are mostly worked out in order: the last one's end is this one's start
    let a;
    if (i === this._cell + 1 && this._cell >= 0) { const x = this._fa; this._fa = this._fb; this._fb = x; a = this._fa.ok ? this._fa : null; }
    else { a = bat.at(t, this._fa); this._fa.ok = !!a; if (this.pads) this.posePads(bat, this._fa); }
    const b = bat.at(t + BOUND_DT, this._fb);
    this._fb.ok = !!b; this._cell = i;
    if (this.pads) this.posePads(bat, this._fb);
    const vp = this.pads ? this.padSpeed(bat, this._fa, this._fb) : 0;
    if (!a || !b) return Math.max(200, vp);
    const s = bat.shot?.scale ?? 1;
    const dH = Math.hypot(b.H[0] - a.H[0], b.H[1] - a.H[1], b.H[2] - a.H[2]);
    const tr = a.x[0] * b.x[0] + a.x[1] * b.x[1] + a.x[2] * b.x[2] + a.y[0] * b.y[0] + a.y[1] * b.y[1] + a.y[2] * b.y[2] + a.z[0] * b.z[0] + a.z[1] * b.z[1] + a.z[2] * b.z[2];
    const ang = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));
    const reach = 0.87 * s;   // the farthest point of the bat from the handle top
    return Math.max(vp, ((dH + 2 * Math.sin(ang / 2) * reach) / BOUND_DT) * 1.35 + 0.5);
  }

  /**
   * The first contact between sim times t0 and t1 (earliest touch with the ball moving onto the bat). Fills and returns
   * this.result (result.hit false when there is none; minDistance / tMin: the closest the ball came).
   */
  find(bat, ball, t0, t1) {
    const R = this.result;
    R.hit = false; R.steps = 0; R.rejected = 0; R.initialOverlap = false; R.minDistance = Infinity; R.tMin = t0; R.zone = null; R.edgeSide = null; R.grazing = false;
    R.guard[0] = R.guard[1] = 0; R.synced = false; R.broad = false; R.window[0] = t0; R.window[1] = t1;
    R.pad.hit = false; R.pad.side = null; R.order = null;
    this.pads = this.usePads && bat.rig && bat.shot?.body ? padBoxes(bat.shot.body) : null;
    // broad phase: only while the ball is inside the sphere the bat never leaves
    if (bat.reachSphere && ball.within) {
      const S = bat.reachSphere(this._sphere), w = ball.within(S.c, S.r + this.radius, t0, t1, this._win);
      R.broad = true;
      if (!w) { R.minDistance = this._win.minGap; return R; }   // never near: the gap to the sphere is less than the gap to the bat
      t0 = w[0]; t1 = w[1]; R.window[0] = t0; R.window[1] = t1; R.tMin = t0;
    }
    this.boundT0 = t0; this._cell = -1; this.bound.fill(0, 0, Math.min(this.bound.length, Math.ceil((t1 - t0) / BOUND_DT) + 2));
    const vBall = ball.maxSpeed(t0, t1) * 1.02 + 0.2;
    let t = t0, d = this.gap(bat, ball, t), prevT = t, skipping = false, pd = this.padGap, padSkip = pd < 0;
    if (d < 0) R.initialOverlap = true;
    for (let it = 0; it < 4000 && t <= t1; it++) {
      R.steps++;
      if (d < R.minDistance) { R.minDistance = d; R.tMin = t; }
      if (this.pads && !R.pad.hit && !padSkip && pd <= TOI_EPS) {
        // a pad first: back to its surface, and is the ball moving into it?
        let tc = t;
        if (pd < 0 && t > prevT) {
          let lo = prevT, hi = t;
          for (let k = 0; k < 40 && hi - lo > 1e-9; k++) { const m = (lo + hi) / 2; this.gap(bat, ball, m); if (this.padGap > 0) lo = m; else hi = m; }
          tc = hi;
        }
        this.gap(bat, ball, tc);
        ball.at(tc, this._p, this._v);
        const N = R.pad.n;
        this.padDistance(bat, this.frame, this._p, N);
        if (this._v[0] * N[0] + this._v[1] * N[1] + this._v[2] * N[2] < 0) {
          R.pad.hit = true; R.pad.t = tc; R.pad.side = this.padSide;
          for (let i = 0; i < 3; i++) R.pad.p[i] = this._p[i] - N[i] * this.radius;
        } else padSkip = true;
        d = this.gap(bat, ball, t); pd = this.padGap;
      }
      if (padSkip && pd > 2 * TOI_EPS) padSkip = false;
      if (d <= TOI_EPS && !skipping) {
        // a touch: back to the surface if the step went in, then is the ball moving onto the bat?
        let tc = t;
        if (d < 0 && t > prevT) {
          let lo = prevT, hi = t;
          for (let k = 0; k < 40 && hi - lo > 1e-9; k++) { const m = (lo + hi) / 2; if (this.gap(bat, ball, m) > 0) lo = m; else hi = m; }
          tc = hi;
        }
        if (this.describe(bat, ball, tc)) { R.order = R.pad.hit && R.pad.t < R.t ? 'pad' : 'bat'; return R; }
        R.rejected++;
        skipping = true;                       // moving apart (or along): go on until it is clear again
      }
      if (skipping && d > 2 * TOI_EPS) skipping = false;
      // the bat's bound over the longest this step can be (d over the ball's speed alone), then the step
      // step by the nearer of the bat and (until one is met) the pads
      const dd = this.pads && !R.pad.hit && !padSkip ? Math.min(d, pd) : d;
      const v = vBall + this.batSpeed(bat, t, Math.min(t1 - t, Math.max(MIN_STEP, Math.abs(dd) / vBall)));
      let step = skipping ? MIN_STEP * 4 : Math.max(MIN_STEP, dd / v);
      if (padSkip) step = Math.min(step, MIN_STEP * 4);   // leaving a pad it touched moving away: small steps till clear
      prevT = t;
      t = Math.min(t1 + 1e-12, t + step);
      if (t > t1) break;
      d = this.gap(bat, ball, t); pd = this.padGap;
    }
    R.order = R.pad.hit ? 'pad' : null;
    return R;
  }

  /** Fill the result for a touch at tc; false (no contact) if the ball is moving away from the bat or along it. */
  describe(bat, ball, tc) {
    const R = this.result, n = this._n, s = bat.shot?.scale ?? 1;
    this.gap(bat, ball, tc, n);
    const f = this.frame, q = this._q;
    // the normal and the contact point (on the bat's surface, under the ball's centre) in the delivery frame
    const N = R.n;
    for (let i = 0; i < 3; i++) N[i] = f.x[i] * n.nx + f.y[i] * n.ny + f.z[i] * n.nz;
    ball.at(tc, R.ball, R.ballV);
    for (let i = 0; i < 3; i++) R.p[i] = R.ball[i] - N[i] * this.radius;
    // the bat's velocity at that point: the same bat-space point a moment either side
    const lx = q[0] - n.nx * this.radius / s, ly = q[1] - n.ny * this.radius / s, lz = q[2] - n.nz * this.radius / s;
    R.local[0] = lx; R.local[1] = ly; R.local[2] = lz;
    R.nLocal[0] = n.nx; R.nLocal[1] = n.ny; R.nLocal[2] = n.nz;
    // (one-sided where the clip has no bat a moment before or after). A short step: contacts sit on the stroke's
    // contact key, where the bat's acceleration jumps (the clips are C1 splines, and the clip rate eases after it), so
    // the difference is only first order there: 0.01 ms is within about 0.002 m/s (0.5 ms was up to 0.65 m/s off;
    // scripts/verify/contactKinematics.mjs)
    const h = 1e-5;
    let span = 2 * h, a = bat.at(tc - h, this._fa), b = bat.at(tc + h, this._fb);
    this._cell = -1;   // the cells' frames are spent
    if (!a) { a = bat.at(tc, this._fa); span = h; }
    if (!b) { b = bat.at(tc, this._fb); span = a && span === h ? 1 : h; }
    for (let i = 0; i < 3; i++) {
      const pa = a.H[i] + s * (a.x[i] * lx + a.y[i] * ly + a.z[i] * lz), pb = b.H[i] + s * (b.x[i] * lx + b.y[i] * ly + b.z[i] * lz);
      R.batV[i] = (pb - pa) / span;
      R.vRel[i] = R.ballV[i] - R.batV[i];
    }
    bat.at(tc, f);   // leave the frame at the contact
    R.upSide = f.x[1] >= 0 ? 'inside' : 'outside';   // the edge facing up (a top edge is on it)
    R.vn = R.vRel[0] * N[0] + R.vRel[1] * N[1] + R.vRel[2] * N[2];
    R.speed = Math.hypot(R.vRel[0], R.vRel[1], R.vRel[2]);
    if (!(R.vn < 0)) return false;                       // separating (or exactly along the surface): not a contact
    R.hit = true; R.t = tc;
    R.grazing = -R.vn < Math.sin(GRAZE_DEG * Math.PI / 180) * R.speed;
    R.clip = f.clip; R.ct = f.ct;
    guardWeights(R.clip, R.ct, R.guard);
    R.synced = R.guard[0] === 0 && R.guard[1] === 0;
    this.zone(R);
    return true;
  }

  /** The zone the contact is in (result.zone, result.edgeSide), from its bat-space point and normal. */
  zone(R) {
    const [lx, ly] = R.local, [nx, ny, nz] = R.nLocal, Z = ZONES;
    R.edgeSide = null;
    if (ly > Z.handleEnd) { R.zone = 'handle'; return; }
    if (ly > Z.spliceEnd) { R.zone = 'splice'; return; }
    if (ly < Z.toeFrom || ny < -0.6) { R.zone = 'toe'; return; }
    const w = this.shape.halfWidth(ly), half = lx >= 0 ? w.plus : w.minus;
    const across = Math.abs(lx) / Math.max(1e-3, half);
    if (across >= Z.edgeFrac || Math.abs(nx) >= 0.5) {
      if (nz < -0.5) { R.zone = 'back'; return; }
      R.edgeSide = lx >= 0 ? 'inside' : 'outside';
      R.zone = -R.vn < Math.sin(THIN_DEG * Math.PI / 180) * R.speed ? 'thinEdge' : 'thickEdge';
      return;
    }
    if (nz < -0.5) { R.zone = 'back'; return; }
    R.zone = ly >= Z.middle[0] && ly <= Z.middle[1] ? 'middle' : 'face';
  }
}
