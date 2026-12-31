// Approach A prototype (P2 guard study, not used by the game): PlayerModel's pad guard and the first body pass (torso
// and helmet, no arms, no easing) as headless functions over BatSweep's rig, to measure how closely pure maths can
// follow the guards. Limits by construction: the pads go on the striker's own shin bones with a fixed offset (the
// worn body puts them on its own legs, solved to our feet), the head is the clip's (no gaze), no arms pass, no easing.
// guardStudy.mjs (PROTO_A=1) imports it in the page and compares it with the guards as drawn.
import { CONTACT_T } from '../../src/scene/Animations.js';
import { BAT_LEN } from '../../src/game/BatGeometry.js';
import { LIMB } from '../../src/scene/Rig.js';

const DEG = Math.PI / 180;
const V = { torsoX: 0.17, torsoZ: 0.13, helmet: 0.152, helmetAt: [-0.016, 0.108, 0.044], blade: 0.06, back: 0.024, pivot: 0.1, from: 0.29 };
const HEAD_SCALE = 1.02;
const WAYS = [[2, 1, 1], [0, 1, 1.25], [0, -1, 1.25], [2, -1, 2]];   // PlayerModel's pad ways out: axis, sign, cost

const qE = (r, k = 1) => {   // Euler XYZ (deg) -> quaternion
  const x = r[0] * DEG * k, y = r[1] * DEG * k, z = r[2] * DEG * k;
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2), s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
};
const qm = (a, b) => [a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1], a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2], a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const rot = (q, v) => {
  const [qx, qy, qz, qw] = q, [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  return [vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx];
};
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.sqrt(dot(a, a)), nrm = a => mul(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const axisAngle = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
const slerpId = (q, w) => {   // identity slerped towards q by w
  let [x, y, z, ww] = q; if (ww < 0) { x = -x; y = -y; z = -z; ww = -ww; }
  const h = Math.acos(Math.min(1, ww)); if (h < 1e-9) return [0, 0, 0, 1];
  const s = Math.sin(w * h) / Math.sin(h); return [x * s, y * s, z * s, Math.cos(w * h)];
};
// 4x4 column-major (three.js elements) helpers
const mMul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
const mTRS = (p, q) => { const [x, y, z, w] = q; const x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [1 - (yy + zz), xy + wz, xz - wy, 0, xy - wz, 1 - (xx + zz), yz + wx, 0, xz + wy, yz - wx, 1 - (xx + yy), 0, p[0], p[1], p[2], 1]; };
const mInv = m => {   // general affine inverse
  const [a, b, c, , d, e, f, , g, h, i, , tx, ty, tz] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  const inv = [A / det, (c * h - b * i) / det, (b * f - c * e) / det, 0, B / det, (a * i - c * g) / det, (c * d - a * f) / det, 0, C / det, (b * g - a * h) / det, (a * e - b * d) / det, 0, 0, 0, 0, 1];
  inv[12] = -(inv[0] * tx + inv[4] * ty + inv[8] * tz); inv[13] = -(inv[1] * tx + inv[5] * ty + inv[9] * tz); inv[14] = -(inv[2] * tx + inv[6] * ty + inv[10] * tz);
  return inv;
};
const mP = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]];
const mD = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]];

/** Our shin bones (root space, 4x4) for BatSweep's last pose: thigh and shin as PlayerModel / BatRig pose them. */
export function shins(sweep) {
  const rig = sweep.rig, p = sweep.p, O = rig.off, out = {};
  const ik = p.legIK > 0.001 && p.ftL && p.ftR;
  const hipsP0 = [rig.hipsP[0], rig.hipsP[1] - rig.hipShift, rig.hipsP[2]];
  for (const s of ['L', 'R']) {
    const qt = qE(p['thigh' + s]), qs = qE(p['shin' + s]);
    if (ik) {
      const keep = rig.hipsP.slice(); rig.hipsP[1] = hipsP0[1];
      rig.solveLeg(s, p['ft' + s], Math.min(1, p.legIK), qt, qs);
      rig.hipsP[0] = keep[0]; rig.hipsP[1] = keep[1]; rig.hipsP[2] = keep[2];
    }
    const Qt = qm(rig.hipsQ, qt), pos = add(rig.hipsP, rot(rig.hipsQ, add(O['thigh' + s], rot(qt, O['shin' + s]))));
    out[s] = mTRS(pos, qm(Qt, qs));
  }
  return out;
}

/**
 * keepBatOffPads on BatSweep's bat (root space): rel[side] the pad in our shin's frame (4x4), box the pad model's
 * box ({min, max}). fit { H, T, F } is moved in place; returns the move.
 */
export function padGuard(fit, sh, rel, box, weight) {
  const r = 0.06;
  const H = fit.H, yAx = nrm(sub(H, fit.T)), T = sub(H, mul(yAx, BAT_LEN));
  const P = [];
  let inside = false;
  for (const s of ['L', 'R']) {
    if (!rel[s]) continue;
    const M = mMul(sh[s], rel[s]), inv = mInv(M);
    const sc = [0, 1, 2].map(i => Math.hypot(M[i * 4], M[i * 4 + 1], M[i * 4 + 2]));
    const lo = [box.min[0] - r / sc[0], box.min[1] - r / sc[1], box.min[2] - r / sc[2]], hi = [box.max[0] + r / sc[0], box.max[1] + r / sc[1], box.max[2] + r / sc[2]];
    const q = [];
    for (let i = 0; i <= 8; i++) { const v = mP(inv, add(T, mul(yAx, 0.56 * i / 8))); q.push(v); if (v[0] > lo[0] && v[0] < hi[0] && v[1] > lo[1] && v[1] < hi[1] && v[2] > lo[2] && v[2] < hi[2]) inside = true; }
    const ways = WAYS.map(([axis, sg]) => mul(nrm([M[axis * 4], M[axis * 4 + 1], M[axis * 4 + 2]]), sg));
    P.push({ inv, lo, hi, q, ways });
  }
  if (!inside) return [0, 0, 0];
  let best = null, bestT = 0, bestCost = Infinity;
  for (const A of P) for (let k = 0; k < 4; k++) {
    const dir = A.ways[k], iv = [];
    for (const B of P) {
      const D = mD(B.inv, dir);
      for (const q of B.q) {
        let t0 = -Infinity, t1 = Infinity;
        for (let c = 0; c < 3 && t0 < t1; c++) {
          if (Math.abs(D[c]) < 1e-9) { if (q[c] <= B.lo[c] || q[c] >= B.hi[c]) t1 = -Infinity; continue; }
          let ta = (B.lo[c] - q[c]) / D[c], tb = (B.hi[c] - q[c]) / D[c];
          if (ta > tb) { const x = ta; ta = tb; tb = x; }
          if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
        }
        if (t0 < t1 && t1 > 0) iv.push([t0, t1]);
      }
    }
    iv.sort((a, b) => a[0] - b[0]);
    let t = 0; for (const [a, b] of iv) if (a <= t + 1e-6 && b > t) t = b;
    const cost = t * WAYS[k][2];
    if (cost < bestCost) { bestCost = cost; best = dir; bestT = t; }
  }
  if (!best) return [0, 0, 0];
  const shift = mul(best, (bestT + 0.002) * weight);
  if (T[1] + shift[1] < 0.012) shift[1] += 0.012 - (T[1] + shift[1]);
  fit.H = add(fit.H, shift); fit.T = add(fit.T, shift);
  return shift;
}

/** The ellipse depth (BatGuard.ellipseDepth). */
function ellipseDepth(ox, oz, Rx, Rz) {
  const f = Math.hypot(ox / Rx, oz / Rz);
  if (f >= 1) return { depth: 0, nx: 0, nz: 1 };
  const gx = ox / (Rx * Rx), gz = oz / (Rz * Rz), gl = Math.hypot(gx, gz);
  if (gl < 1e-9) return { depth: Math.min(Rx, Rz), nx: 0, nz: 1 };
  return { depth: (1 - f) * f / gl, nx: gx / gl, nz: gz / gl };
}
const clearTurn = (depth, rn, max = 0.5, minArm = 0.04) => (!(depth > 0) || rn < minArm) ? 0 : Math.min(max, (depth * 1.05 + 0.004) / rn);
const segClosest = (q, A, B) => { const ab = sub(B, A), L2 = dot(ab, ab); let u = L2 > 1e-12 ? dot(sub(q, A), ab) / L2 : 0; u = Math.max(0, Math.min(1, u)); const c = add(A, mul(ab, u)); return { u, c, d: len(sub(q, c)) }; };

/** The torso and helmet (BatRig's hips / chest, the clip's head turn; root space). */
export function bodyVolumes(sweep, pose = null) {
  const rig = sweep.rig, p = pose || sweep.p, O = rig.off;
  let spineQ = rig.spineQ, chestQ = rig.chestQ;
  if (pose) { spineQ = qE(pose.torso, 0.45); chestQ = qE(pose.torso, 0.55); }
  const Qs = qm(rig.hipsQ, spineQ), Qc = qm(Qs, chestQ);
  const chestP = add(rig.hipsP, rot(rig.hipsQ, add(O.spine, rot(spineQ, O.chest))));
  const neckP = add(chestP, rot(Qc, O.neck));
  const Qn = qm(Qc, qE(p.head, 0.35)), headP = add(neckP, rot(Qn, O.head)), Qh = qm(Qn, qE(p.head, 0.65));
  return { hips: rig.hipsP.slice(), neck: neckP, bx: rot(Qc, [1, 0, 0]), bz: rot(Qc, [0, 0, 1]), helmet: add(headP, rot(Qh, mul(V.helmetAt, HEAD_SCALE))) };
}

/** keepBatOffBody without arms on fit { H, T, F } (root space), turned w of the way. Returns whether it turned. */
export function bodyGuard(fit, vol, w) {
  let H = fit.H.slice(), a = nrm(sub(fit.H, fit.T)), F = fit.F.slice();
  const piv = add(H, mul(a, -V.pivot)), br = V.blade;
  let Q = [0, 0, 0, 1], turned = false;
  for (let it = 0; it < 5; it++) {
    let worst = 1e-3, n = null, wpt = null;
    let zf = sub(F, mul(a, dot(F, a))); zf = dot(zf, zf) > 1e-8 ? nrm(zf) : [0, 0, 0];
    for (let i = 0; i <= 11; i++) {
      const q = add(add(H, mul(a, -BAT_LEN + (BAT_LEN - V.from) * i / 11)), mul(zf, -V.back));
      const s = segClosest(q, vol.hips, vol.neck), off = sub(q, s.c);
      if (s.u > 0 && s.u < 1) {
        const e = ellipseDepth(dot(off, vol.bx), dot(off, vol.bz), V.torsoX + br, V.torsoZ + br);
        if (e.depth > worst) { worst = e.depth; n = add(mul(vol.bx, e.nx), mul(vol.bz, e.nz)); wpt = q; }
      } else {
        const r = (V.torsoX + V.torsoZ) / 2 + br, l = len(off);
        if (l < r && r - l > worst) { worst = r - l; n = l > 1e-6 ? mul(off, 1 / l) : vol.bz; wpt = q; }
      }
      const hr = V.helmet + br, hd = len(sub(q, vol.helmet));
      if (hd < hr && hr - hd > worst) { worst = hr - hd; n = mul(sub(q, vol.helmet), 1 / Math.max(1e-6, hd)); wpt = q; }
    }
    if (worst <= 1e-3) break;
    const rr = sub(wpt, piv), k = cross(rr, n), rn = len(k), ang = clearTurn(worst, rn);
    if (!ang) break;
    const dq = axisAngle(mul(k, 1 / rn), ang);
    H = add(rot(dq, sub(H, piv)), piv); a = rot(dq, a); F = rot(dq, F); Q = qm(dq, Q); turned = true;
  }
  if (!turned) return false;
  const q = w < 0.999 ? slerpId(Q, w) : Q;
  // turnBat
  let h = add(rot(q, sub(fit.H, piv)), piv); const ax = rot(q, nrm(sub(fit.H, fit.T)));
  const toeY = h[1] - ax[1] * BAT_LEN; if (toeY < 0.012) h = [h[0], h[1] + 0.012 - toeY, h[2]];
  fit.H = h; fit.T = sub(h, mul(ax, BAT_LEN)); fit.F = rot(q, fit.F);
  return true;
}

/** The guard weights (PlayerModel.apply): [pads, body]. */
export function weights(clip, ct) {
  const shot = clip && clip.startsWith('shot_'), o = Math.abs((ct ?? 1) - CONTACT_T);
  return [shot ? Math.min(1, Math.max(0, (o - 0.05) / 0.1)) : 1, shot ? Math.min(1, Math.max(0, (o - 0.012) / 0.03)) : 1];
}

/**
 * The guarded bat for BatSweep's last batAt (root-space frame b: H, T, y, z): pads (if rel / box) then the body pass;
 * returns { H, y, z } root space.
 */
export function guarded(sweep, b, clip, ct, { rel = null, box = null, pads = true, body = true, pose = null } = {}) {
  const [w, wb] = weights(clip, ct);
  const fit = { H: b.H.slice(), T: b.T.slice(), F: b.z.slice() };
  if (pads && w > 0 && rel && box) padGuard(fit, shins(sweep), rel, box, w);
  if (body && wb > 0) bodyGuard(fit, bodyVolumes(sweep, pose), wb);
  const y = nrm(sub(fit.H, fit.T)), z0 = sub(fit.F, mul(y, dot(fit.F, y)));
  const z = dot(z0, z0) < 1e-6 ? [0, 0, 1] : nrm(z0);
  return { H: fit.H, y, z, x: nrm(cross(y, z)) };
}
export { LIMB };
