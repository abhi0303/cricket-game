// The striker's bat through a shot, headless (no three.js): where the rendered bat is at any moment of the swing,
// worked out the way PlayerModel poses it, so the sim can know the bat's position and orientation without the view.
//
// For a shot (clip, when it was played and how fast it runs, the aim steering it onto the ball, and where the batter
// stands), at(t) gives the bat at sim time t: the clip is sampled at its clip time (Motion.shotClipTime; a miss
// switches to the beaten clip at BEATEN_AT), steered with the aim (SwingAim.aimBat), and the skeleton posed far enough
// to hold it: hips, spine and chest from the pose, the legs with the clip's foot targets (two-bone leg IK) so the
// feet can be grounded (PlayerModel.groundFeet) and the shoulders end up where the rendered ones are, then the bat
// is kept within arm's reach of them (PlayerModel.fitBat) and given its frame (PlayerModel.placeBat). Finally root
// space goes to the delivery frame (the batter's position, facing and height scale).
//
// Not modelled (the rendered bat can differ from this inside these): the cross-fade into the shot clip (over by
// about clip time 0.08-0.10), the guards that turn the bat out of the worn body and pads (PlayerModel.keepBatOffPads
// / keepBatOffBody / smoothGuard: off within 0.012 of contact for the body and 0.05 for the pads, in clip time), and
// the crease shuffle's foot offsets unless they are given (shot.feet, or in sync mode the shot's shuffle track).
import { getClip, emptyPose, CONTACT_T, BEATEN_AT, BEATEN_OF, DEFENCE_AIM } from '../scene/Animations.js';
import { shotClipTime, retimedClipTime, retimedAimTime } from '../scene/Motion.js';
import { LIMB, HIP_HEIGHT, rigOffsets } from '../scene/Rig.js';
import { BAT_LEN, SWEET, GRIP } from './BatGeometry.js';
import { aimBat, aimApplies, clamp01 } from './SwingAim.js';
import { feetAt } from './CreaseShuffle.js';

const DEG = Math.PI / 180;
const REACH = LIMB.upper + LIMB.fore + 0.075 - 0.012;   // shoulder to grip, as PlayerModel.fitBat

// ------------------------------------------------------------------ small vector / quaternion maths (three.js conventions)
const v3 = () => [0, 0, 0];
const q4 = () => [0, 0, 0, 1];
const set3 = (o, x, y, z) => { o[0] = x; o[1] = y; o[2] = z; return o; };
const copy3 = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.sqrt(dot(a, a));
const norm = (o, a) => { const l = len(a) || 1; o[0] = a[0] / l; o[1] = a[1] / l; o[2] = a[2] / l; return o; };
const cross = (o, a, b) => set3(o, a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);

/** Quaternion of an Euler XYZ rotation in degrees (scaled by k), as THREE.Quaternion.setFromEuler. */
function quatEuler(o, r, k = 1) {
  const x = r[0] * DEG * k, y = r[1] * DEG * k, z = r[2] * DEG * k;
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2), s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  o[0] = s1 * c2 * c3 + c1 * s2 * s3; o[1] = c1 * s2 * c3 - s1 * c2 * s3; o[2] = c1 * c2 * s3 + s1 * s2 * c3; o[3] = c1 * c2 * c3 - s1 * s2 * s3;
  return o;
}
/** Rotate v by unit quaternion q (THREE.Vector3.applyQuaternion). */
function rotate(o, q, v) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3], vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  return set3(o, vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx);
}
const conj = (o, q) => { o[0] = -q[0]; o[1] = -q[1]; o[2] = -q[2]; o[3] = q[3]; return o; };
function qmul(o, a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = ax * bw + aw * bx + ay * bz - az * by; o[1] = ay * bw + aw * by + az * bx - ax * bz;
  o[2] = az * bw + aw * bz + ax * by - ay * bx; o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
/** Quaternion of the rotation with columns x, y, z (THREE.Quaternion.setFromRotationMatrix of makeBasis). */
function quatBasis(o, x, y, z) {
  const m11 = x[0], m12 = y[0], m13 = z[0], m21 = x[1], m22 = y[1], m23 = z[1], m31 = x[2], m32 = y[2], m33 = z[2];
  const tr = m11 + m22 + m33;
  let s;
  if (tr > 0) { s = 0.5 / Math.sqrt(tr + 1); o[3] = 0.25 / s; o[0] = (m32 - m23) * s; o[1] = (m13 - m31) * s; o[2] = (m21 - m12) * s; }
  else if (m11 > m22 && m11 > m33) { s = 2 * Math.sqrt(1 + m11 - m22 - m33); o[3] = (m32 - m23) / s; o[0] = 0.25 * s; o[1] = (m12 + m21) / s; o[2] = (m13 + m31) / s; }
  else if (m22 > m33) { s = 2 * Math.sqrt(1 + m22 - m11 - m33); o[3] = (m13 - m31) / s; o[0] = (m12 + m21) / s; o[1] = 0.25 * s; o[2] = (m23 + m32) / s; }
  else { s = 2 * Math.sqrt(1 + m33 - m11 - m22); o[3] = (m21 - m12) / s; o[0] = (m13 + m31) / s; o[1] = (m23 + m32) / s; o[2] = 0.25 * s; }
  return o;
}
/** a slerped towards b by t, into a (THREE.Quaternion.slerp). */
function slerp(a, b, t) {
  if (t === 0) return a;
  if (t === 1) { a[0] = b[0]; a[1] = b[1]; a[2] = b[2]; a[3] = b[3]; return a; }
  const x = a[0], y = a[1], z = a[2], w = a[3];
  let c = w * b[3] + x * b[0] + y * b[1] + z * b[2];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (c < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; c = -c; }
  if (c >= 1) return a;
  const s2 = 1 - c * c;
  if (s2 <= Number.EPSILON) {
    const s = 1 - t;
    a[3] = s * w + t * bw; a[0] = s * x + t * bx; a[1] = s * y + t * by; a[2] = s * z + t * bz;
    const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
    for (let i = 0; i < 4; i++) a[i] /= l;
    return a;
  }
  const sn = Math.sqrt(s2), h = Math.atan2(sn, c), ra = Math.sin((1 - t) * h) / sn, rb = Math.sin(t * h) / sn;
  a[3] = w * ra + bw * rb; a[0] = x * ra + bx * rb; a[1] = y * ra + by * rb; a[2] = z * ra + bz * rb;
  return a;
}

// ------------------------------------------------------------------ the rig, posed as far as the bat needs
// each side's pose and bone keys, so posing builds no strings
const SIDES = ['L', 'R'].map(s => ({ s, thigh: 'thigh' + s, shin: 'shin' + s, foot: 'foot' + s, ft: 'ft' + s, arm: 'arm' + s }));
/**
 * The bones that decide where the hands can hold the bat, posed from a pose like PlayerModel.apply does: the hips,
 * spine and chest (for the shoulders) and the legs (for grounding the feet). Root space, unscaled. body: the worn
 * body model ('fielder', as batters wear in a match) or null for the built-in body (Rig.rigOffsets).
 */
export class BatRig {
  constructor(body = 'fielder') {
    this.setBody(body);
    this.hipsP = v3(); this.hipsQ = q4(); this.spineQ = q4(); this.chestQ = q4();
    this.shoulder = { L: v3(), R: v3() };
    this.ankle = { L: v3(), R: v3() };
    this.hipShift = 0;   // how far groundFeet moved the hips (m, + up)
    this.shin = { L: { p: v3(), q: q4(), tq: q4() }, R: { p: v3(), q: q4(), tq: q4() } };   // the shin bones (knee, rotation; tq: the thigh's), root space
    this._t = Array.from({ length: 12 }, v3);
    this._q = Array.from({ length: 6 }, q4);
  }

  setBody(body) { if (body !== this.body || !this.off) { this.body = body; this.off = rigOffsets(body); } return this; }

  pose(p) {
    const _t = this._t, _q = this._q, OFFSET = this.off;
    set3(this.hipsP, p.root[0], HIP_HEIGHT + p.root[1], p.root[2]);
    quatEuler(this.hipsQ, set3(_t[0], p.hips[0] + p.rootRot[0], p.hips[1] + p.rootRot[1], p.hips[2] + p.rootRot[2]));
    quatEuler(this.spineQ, p.torso, 0.45);
    quatEuler(this.chestQ, p.torso, 0.55);
    // legs: forward kinematics, then the foot targets (leg IK), then the feet onto the grass
    const ik = p.legIK > 0.001 && p.ftL && p.ftR;
    for (let i = 0; i < 2; i++) {
      const K = SIDES[i], s = K.s;
      const qt = quatEuler(_q[0], p[K.thigh]), qs = quatEuler(_q[1], p[K.shin]);
      if (ik) this.solveLeg(s, p[K.ft], Math.min(1, p.legIK), qt, qs);
      // ankle (the foot bone) in hips space: thigh offset + Rt (shin offset + Rs foot offset)
      const a = rotate(_t[1], qs, OFFSET[K.foot]), sh = OFFSET[K.shin], th = OFFSET[K.thigh];
      a[0] += sh[0]; a[1] += sh[1]; a[2] += sh[2];
      rotate(a, qt, a);
      a[0] += th[0]; a[1] += th[1]; a[2] += th[2];
      rotate(a, this.hipsQ, a);
      set3(this.ankle[s], this.hipsP[0] + a[0], this.hipsP[1] + a[1], this.hipsP[2] + a[2]);
      // the shin bone: at the knee (hips + Rh (thigh offset + Rt shin offset)), turned hips * thigh * shin
      const S = this.shin[s], k = rotate(S.p, qt, sh);
      k[0] += th[0]; k[1] += th[1]; k[2] += th[2];
      rotate(k, this.hipsQ, k);
      k[0] += this.hipsP[0]; k[1] += this.hipsP[1]; k[2] += this.hipsP[2];
      qmul(S.q, qmul(S.tq, this.hipsQ, qt), qs);
    }
    // groundFeet: small proportion errors are corrected so the soles stay on the grass (real jumps are kept)
    let minY = Infinity;
    for (let i = 0; i < 2; i++) {
      const K = SIDES[i];
      const lift = p.legIK > 0.001 ? (p[K.ft]?.[4] || 0) * Math.min(1, p.legIK) : 0;
      minY = Math.min(minY, this.ankle[K.s][1] - LIMB.ankle - lift);
    }
    this.hipShift = minY < 0.12 ? -minY : 0;
    this.hipsP[1] += this.hipShift;
    this.ankle.L[1] += this.hipShift; this.ankle.R[1] += this.hipShift;
    this.shin.L.p[1] += this.hipShift; this.shin.R.p[1] += this.hipShift;
    // the shoulders: hips -> spine -> chest -> arm
    for (let i = 0; i < 2; i++) {
      const K = SIDES[i];
      const a = rotate(_t[2], this.chestQ, OFFSET[K.arm]);
      a[0] += OFFSET.chest[0]; a[1] += OFFSET.chest[1]; a[2] += OFFSET.chest[2];
      rotate(a, this.spineQ, a);
      a[0] += OFFSET.spine[0]; a[1] += OFFSET.spine[1]; a[2] += OFFSET.spine[2];
      rotate(a, this.hipsQ, a);
      set3(this.shoulder[K.s], this.hipsP[0] + a[0], this.hipsP[1] + a[1], this.hipsP[2] + a[2]);
    }
    return this;
  }

  /** PlayerModel.solveLeg, for the thigh and shin rotations only (qt, qs: their FK rotations, turned w of the way). */
  solveLeg(side, ft, w, qt, qs) {
    const _t = this._t, _q = this._q, OFFSET = this.off;
    const qM = conj(_q[2], this.hipsQ);                                     // root -> hips space
    const heel = Math.max(0, ft[3] || 0), yaw = ft[2] * DEG;
    const T = set3(_t[3], ft[0] - this.hipsP[0], LIMB.ankle + heel + (ft[4] || 0) - this.hipsP[1], ft[1] - this.hipsP[2]);
    rotate(T, qM, T);
    const kneeYaw = yaw + (side === 'L' ? 0.14 : -0.14);
    const pole = rotate(_t[4], qM, set3(_t[4], Math.sin(kneeYaw), 0, Math.cos(kneeYaw)));
    const S = OFFSET[side === 'L' ? 'thighL' : 'thighR'], a = LIMB.thigh, b = LIMB.shin;
    const dir = set3(_t[5], T[0] - S[0], T[1] - S[1], T[2] - S[2]);
    const d = Math.min(a + b - 1e-4, Math.max(Math.abs(a - b) + 1e-3, len(dir)));
    norm(dir, dir);
    const pd = dot(pole, dir), perp = norm(_t[6], set3(_t[6], pole[0] - dir[0] * pd, pole[1] - dir[1] * pd, pole[2] - dir[2] * pd));
    const alpha = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    const u = set3(_t[7], dir[0] * ca + perp[0] * sa, dir[1] * ca + perp[1] * sa, dir[2] * ca + perp[2] * sa);   // hip -> knee
    const f = norm(_t[8], set3(_t[8], T[0] - (S[0] + u[0] * a), T[1] - (S[1] + u[1] * a), T[2] - (S[2] + u[2] * a)));   // knee -> ankle
    const yT = set3(u, -u[0], -u[1], -u[2]);
    const py = dot(pole, yT), zT = norm(_t[9], set3(_t[9], pole[0] - yT[0] * py, pole[1] - yT[1] * py, pole[2] - yT[2] * py));
    const xT = norm(_t[10], cross(_t[10], yT, zT));
    const QT = quatBasis(_q[3], xT, yT, zT);
    const yS = set3(f, -f[0], -f[1], -f[2]);
    const zS = norm(_t[11], cross(_t[11], xT, yS));
    const QS = quatBasis(_q[4], xT, yS, zS);
    qmul(QS, conj(_q[5], QT), QS);                                          // shin relative to the thigh
    slerp(qt, QT, w);
    slerp(qs, QS, w);
  }
}

// ------------------------------------------------------------------ the bat
/** A bat placement: handle top H and toe T (BAT_LEN down the axis), the bat frame's axes x (across), y (toe -> handle), z (face), sweet spot. */
export function newBatFrame() {
  return { H: v3(), T: v3(), x: v3(), y: v3(), z: v3(), sweet: v3(), clip: null, ct: 0, hipShift: 0, reachMove: 0 };
}

/**
 * PlayerModel.fitBat then placeBat: keep the grips within arm's reach of the shoulders (sliding the whole bat), keep
 * the toe out of the turf, then the bat's frame. Root space. out: a bat frame (newBatFrame).
 */
export function fitAndPlace(bat, rig, holdL, holdR, out, tmp = [v3(), v3(), v3(), v3()]) {
  const H = copy3(out.H, bat.H), T = copy3(out.T, bat.T);
  const a = norm(tmp[0], set3(tmp[0], H[0] - T[0], H[1] - T[1], H[2] - T[2]));
  const grip = tmp[1], dir = tmp[2];
  let moved = 0;
  for (let it = 0; it < 3; it++) {
    let worst = 0;
    for (let k = 0; k < 2; k++) {
      if (k === 0 ? !holdL : !holdR) continue;
      const off = k === 0 ? GRIP.top : GRIP.bottom, sh = k === 0 ? rig.shoulder.L : rig.shoulder.R;
      set3(grip, H[0] - a[0] * off, H[1] - a[1] * off, H[2] - a[2] * off);
      const d = Math.hypot(grip[0] - sh[0], grip[1] - sh[1], grip[2] - sh[2]) - REACH;
      if (d > worst) { worst = d; norm(dir, set3(dir, sh[0] - grip[0], sh[1] - grip[1], sh[2] - grip[2])); }
    }
    if (worst <= 1e-4) break;
    for (let i = 0; i < 3; i++) { H[i] += dir[i] * worst; T[i] += dir[i] * worst; }
    moved += worst;
  }
  const toeY = H[1] - a[1] * BAT_LEN;
  if (toeY < 0.012) { H[1] += 0.012 - toeY; T[1] += 0.012 - toeY; }
  out.reachMove = moved;
  // placeBat: y from the toe to the handle, the face square to it, x across
  norm(out.y, set3(out.y, H[0] - T[0], H[1] - T[1], H[2] - T[2]));
  const F = bat.F, fy = dot(F, out.y);
  set3(out.z, F[0] - out.y[0] * fy, F[1] - out.y[1] * fy, F[2] - out.y[2] * fy);
  if (dot(out.z, out.z) < 1e-6) set3(out.z, 0, 0, 1);
  norm(out.z, out.z);
  norm(out.x, cross(out.x, out.y, out.z));
  // the drawn bat is BAT_LEN long down its axis from the handle top (the pose's own T can be nearer: H and T are
  // interpolated separately between keys), so the toe and the middle are put on the axis
  set3(out.T, H[0] - out.y[0] * BAT_LEN, H[1] - out.y[1] * BAT_LEN, H[2] - out.y[2] * BAT_LEN);
  set3(out.sweet, H[0] - out.y[0] * SWEET, H[1] - out.y[1] * SWEET, H[2] - out.y[2] * SWEET);
  return out;
}

/** Root space to the delivery frame: the root at (x, 0, z) turned yaw about y and scaled by s (PlayerModel.setPosition). */
export function rootToFrame(f, place) {
  const { x, z, scale } = place, c = Math.cos(place.yaw), sn = Math.sin(place.yaw);
  for (let i = 0; i < 6; i++) {
    const v = i === 0 ? f.H : i === 1 ? f.T : i === 2 ? f.sweet : i === 3 ? f.x : i === 4 ? f.y : f.z;
    const v0 = v[0], v2 = v[2];
    if (i < 3) set3(v, x + scale * (v0 * c + v2 * sn), scale * v[1], z + scale * (-v0 * sn + v2 * c));
    else set3(v, v0 * c + v2 * sn, v[1], -v0 * sn + v2 * c);
  }
  return f;
}

// ------------------------------------------------------------------ how far the bat reaches
const CLIP_REACH = new Map();   // "body|clip" -> m
const REACH_DT = 0.004;
/**
 * The farthest either end of the bat gets from the hips' rest point (0, HIP_HEIGHT, 0) through clip `name`, unaimed,
 * in root space (m): sampled every 4 ms of clip time, plus half the most an end moves between samples. Worked out
 * once per clip and body. body: as BatSweep's shot.body ('fielder', or null for the built-in body).
 */
export function clipReach(name, body = 'fielder') {
  const key = (body || '-') + '|' + name;
  let r = CLIP_REACH.get(key);
  if (r !== undefined) return r;
  const s = new BatSweep({ clip: name, t0: 0, rate: 1, aim: null, x: 0, z: 0, yaw: 0, scale: 1, missed: false, body });
  const a = newBatFrame(), b = newBatFrame(), dur = getClip(name).dur;
  let far = 0, step = 0, prev = null;
  for (let i = 0; i * REACH_DT <= dur + 1e-9; i++) {
    const f = s.batAt(name, i * REACH_DT, i % 2 ? a : b, null, null);
    if (!f) { prev = null; continue; }
    far = Math.max(far, Math.hypot(f.H[0], f.H[1] - HIP_HEIGHT, f.H[2]), Math.hypot(f.T[0], f.T[1] - HIP_HEIGHT, f.T[2]));
    if (prev) step = Math.max(step, Math.hypot(f.H[0] - prev.H[0], f.H[1] - prev.H[1], f.H[2] - prev.H[2]), Math.hypot(f.T[0] - prev.T[0], f.T[1] - prev.T[1], f.T[2] - prev.T[2]));
    prev = f;
  }
  r = far + step / 2;
  CLIP_REACH.set(key, r);
  return r;
}

/**
 * The bat through one shot. shot: { clip, t0, rate, aim, x, z, yaw, scale, missed, body, feet }, as MatchView plays it:
 * clip (e.g. 'shot_pull'), t0 the sim time it was played, rate its clip rate, aim the PlayerModel bat aim (or null),
 * x/z/yaw where the striker's root stands, scale the whole model's scale (Rig.playerScale: height scale times the worn
 * body's size fix), missed whether it is played and missed (the beaten clip takes over after BEATEN_AT), body the worn
 * body ('fielder' by default, as in a match; null for the built-in one), feet the crease shuffle's foot offsets
 * ({ L: [dz, lift], R: [dz, lift] }, PlayerModel.shuf.applied; none when the feet are under the body), or in sync mode
 * shuffle, the shot's frozen shuffle track (CreaseShuffle.freeze: the feet's steps through the shot, by sim time);
 * retime (optional, the physical launch's: SwingTiming.planTiming), the clip played re-timed (Motion.retimedClipTime)
 * instead of at rate.
 */
export class BatSweep {
  constructor(shot = null) {
    this.rig = new BatRig();
    this.p = emptyPose();
    this.tmp = [v3(), v3(), v3(), v3()];
    this._ct = { clip: null, ct: 0 };
    this.setShot(shot);
  }

  setShot(shot) { this.shot = shot; this.rig.setBody(shot?.body === undefined ? 'fielder' : shot.body); return this; }

  /** The clip and clip time shown at sim time t. */
  clipAt(t, out = this._ct) {
    const s = this.shot;
    let clip = s.clip, ct = s.retime ? retimedClipTime(s.retime, t - s.t0) : shotClipTime(t - s.t0, s.rate, CONTACT_T);
    if (s.missed && clip !== 'shot_leave' && ct > BEATEN_AT) { clip = BEATEN_OF[clip] || 'beatenBack'; ct -= BEATEN_AT; }
    out.clip = clip; out.ct = ct;
    return out;
  }

  /**
   * The bat for clip `name` at clip time ct, steered by aim (default the shot's): root space, or the delivery frame
   * with `place` ({ x, z, yaw, scale }). Null if the clip holds no bat. ta: the aim's clock (SwingAim.aimBat's), for
   * a clip time off the contact key (P3D-D1: solveAim's at); null: aimTime's.
   */
  batAt(name, ct, out = newBatFrame(), aim = this.shot?.aim ?? null, place = null, ta = null) {
    const p = this.p;
    getClip(name).sample(ct, p);
    if (!p.bat) return null;
    if (aimApplies(aim, name)) aimBat(aim, p, ct, name, ta ?? this.aimTime(ct));
    // the crease shuffle's foot offsets (PlayerModel.shuffleFeet): a foot left a little past the body after moving
    // across keeps its offset through the shot; in sync mode they follow the shot's frozen track (CreaseShuffle), at
    // the sim time asked for (at), else the time this clip time is reached before contact
    const sh = this.shot, tr = sh?.shuffle;
    const feet = tr ? feetAt(tr, this._feetT ?? sh.t0 + Math.min(ct, CONTACT_T) / sh.rate, this._feet || (this._feet = { L: [0, 0], R: [0, 0] })) : sh?.feet;
    if (feet && p.legIK > 0.001 && p.ftL && p.ftR) {
      for (let k = 0; k < 2; k++) {
        const o = k === 0 ? feet.L : feet.R, ft = k === 0 ? p.ftL : p.ftR;
        if (!o) continue;
        ft[1] += o[0];
        ft[4] = (ft[4] || 0) + (o[1] || 0);
      }
    }
    this.rig.pose(p);
    const wL = p.ikL ? (p.ikLw ?? 1) : 0, wR = p.ikR ? (p.ikRw ?? 1) : 0;
    fitAndPlace(p.bat, this.rig, wL < 0.5, wR < 0.5, out, this.tmp);
    out.clip = name; out.ct = ct; out.hipShift = this.rig.hipShift;
    if (place) rootToFrame(out, place);
    return out;
  }

  /** The bat at sim time t, in the delivery frame. */
  at(t, out = newBatFrame()) {
    const c = this.clipAt(t);
    this._feetT = this._aimT = t;
    const r = this.batAt(c.clip, c.ct, out, this.shot.aim, this.shot);
    this._feetT = this._aimT = null;
    return r;
  }

  /** The bat at sim time t in root space, steered by aim (a trial one: ContactAim.planAim); the feet as batAt's. */
  rootAt(t, out, aim) {
    const c = this.clipAt(t);
    this._aimT = t;
    const r = this.batAt(c.clip, c.ct, out, aim, null);
    this._aimT = null;
    return r;
  }

  /**
   * The aim's clock (SwingAim.aimBat's ta) for clip time ct: a re-timed swing's (Motion.retimedAimTime) at the sim time
   * asked for (at, rootAt), else ct (at its contact key, CONTACT_T, both clocks agree).
   */
  aimTime(ct) {
    const s = this.shot, R = s?.retime;
    return R && this._aimT != null ? retimedAimTime(R, this._aimT - s.t0) : ct;
  }

  /**
   * A sphere (delivery frame) the whole bat stays inside through the shot: about the hips' rest point, the clip's
   * reach (and the beaten clip's after a miss) plus the most the aim moves the bat and the bat's own thickness, all
   * at the player's scale. out: { c: [x, y, z], r }.
   */
  reachSphere(out = { c: [0, 0, 0], r: 0 }) {
    const s = this.shot, body = s.body === undefined ? 'fielder' : s.body, a = s.aim;
    let r = clipReach(s.clip, body);
    if (s.missed && s.clip !== 'shot_leave') r = Math.max(r, clipReach(BEATEN_OF[s.clip] || 'beatenBack', body));
    if (a) r += Math.hypot(a.d[0], a.d[1], a.d[2]) + (a.miss ? Math.hypot(a.miss[0], a.miss[1], a.miss[2]) : 0) + (a.high ? 0.3 : 0);
    // a contact intent's turn about an axis off the hips (P3D-D1): the reach, turned, moves its centre by the chord
    if (a?.yaw && a.pivot) r += 2 * Math.hypot(a.pivot[0], a.pivot[1]) * Math.abs(Math.sin(a.yaw / 2));
    if (s.feet || s.shuffle) r += 0.05;   // the crease shuffle's feet move the hips a little
    out.c[0] = s.x; out.c[1] = HIP_HEIGHT * s.scale; out.c[2] = s.z;
    out.r = (r + 0.2) * s.scale;   // + the blade round its axis (under 9 cm) and the reach fit's slide
    return out;
  }

  /** Velocity (m per sim second, delivery frame) of the point `along` metres down the bat from the handle top at sim time t. */
  pointVelocity(t, along = SWEET, out = v3(), h = 1e-3) {
    const a = this.at(t - h, this._va || (this._va = newBatFrame())), b = this.at(t + h, this._vb || (this._vb = newBatFrame()));
    if (!a || !b) return null;
    for (let i = 0; i < 3; i++) out[i] = ((b.H[i] - b.y[i] * along) - (a.H[i] - a.y[i] * along)) / (2 * h);
    return out;
  }

  /**
   * PlayerModel.aimShot without the pads: the aim offset d (root space) that puts the middle of the bat on a ball
   * at `ball` (root space) at contact. Defensive blocks also move the dodging foot clear of its pad there (footFix,
   * from the worn body's pads): pass the view's footFix to reproduce it, else none is used. local: as aimShot's (the
   * ball's centre at a point of the bat's own frame, BatContact's calibrated aim); passes: aimShot makes 3; along and
   * twist: as aimShot's opts; measure: also how far the aimed point ends from the ball (aim.residual, root space).
   * P3D-D1 (a contact intent, ContactIntent.aimParams): ct, the clip time the ball is met at (default the contact
   * key), at, the aim's clock there (aim.t: the aim is at its full there), yaw and pivot, the swing turned
   * (SwingAim.yawBat).
   */
  solveAim(clip, ball, { maxShift = 0.95, footFix = null, local = null, passes = 3, measure = false, along: alongIn = null, twist = 0, ct = CONTACT_T, at = ct, yaw = 0, pivot = null } = {}) {
    const c = getClip(clip), p = this.p, f = newBatFrame();
    c.sample(ct, p);
    if (!p.bat) return null;
    const d = [0, 0, 0];
    const def = DEFENCE_AIM[clip];
    const high = def?.high ? clamp01((ball[1] - def.high.from) / def.high.span) : 0;
    const along = alongIn ?? SWEET - (high ? high * def.high.up : 0);
    for (let it = 0; it < passes; it++) {
      const aim = { clip, d: d.slice(), t: at, sigma: 0.085, miss: null, missT: 0, footFix: footFix || [0, 0], high };
      if (twist) aim.twist = twist;
      if (yaw) { aim.yaw = yaw; if (pivot) aim.pivot = pivot; }
      this.batAt(clip, ct, f, aim, null, at);
      if (local) {
        const [lx, lz] = local(along, f.y, f.z);
        for (let i = 0; i < 3; i++) d[i] += ball[i] - (f.H[i] - f.y[i] * along + f.x[i] * lx + f.z[i] * lz);
      } else for (let i = 0; i < 3; i++) d[i] += ball[i] - f.z[i] * 0.05 - (f.H[i] - f.y[i] * along);
      const l = Math.hypot(d[0], d[1], d[2]);
      if (l > maxShift) for (let i = 0; i < 3; i++) d[i] *= maxShift / l;
    }
    const aim = { clip, d, t: at, sigma: 0.085, miss: null, missT: 0 };
    if (def) { aim.footFix = footFix || [0, 0]; aim.high = high; }
    if (twist) aim.twist = twist;
    if (yaw) { aim.yaw = yaw; if (pivot) aim.pivot = pivot.slice(); }
    if (measure) {
      // how far the aimed point still is from the ball at contact (root space): what the passes left
      this.batAt(clip, ct, f, aim, null, at);
      const [lx, lz] = local ? local(along, f.y, f.z) : [0, 0.05];
      aim.residual = [0, 1, 2].map(i => ball[i] - (f.H[i] - f.y[i] * along + f.x[i] * lx + f.z[i] * lz));
      aim.along = along; aim.reachMove = f.reachMove; aim.shift = Math.hypot(d[0], d[1], d[2]);
    }
    return aim;
  }
}
