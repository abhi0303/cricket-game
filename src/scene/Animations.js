// Procedural animation clips for the low-poly players.
// A pose is joint rotations in degrees ([x, y, z], Euler XYZ) plus optional root offset,
// bat keyframe (handle H, toe T, face direction F in the character's local space) and IK hand targets.
// Character local space: +z = facing direction, +x = character's left, y up.
// For a right-handed batter facing the off side, +x points at the bowler.
import { BAT_LEN, SWEET } from '../game/BatGeometry.js';

// Pose channels. 'torso' is shared by the spine and chest bones, 'head' by the neck and head.
const JOINTS = ['hips', 'torso', 'head', 'armL', 'foreL', 'armR', 'foreR', 'thighL', 'shinL', 'thighR', 'shinR', 'handL', 'handR', 'footL', 'footR'];
export { JOINTS };

const S = Math.sin, C = Math.cos;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

export function emptyPose() {
  // point: the umpire's index finger raised (the OUT signal; see PlayerModel). gaze: where the eyes are on the ball,
  // [yaw°, pitch°, weight] in root space (PlayerModel.aimHead turns the neck and head to it), or null
  const p = { root: [0, 0, 0], rootRot: [0, 0, 0], bat: null, ikL: null, ikR: null, ikLw: 1, ikRw: 1, ballHand: null, point: 0, legIK: 0, ftL: null, ftR: null, poleL: null, poleR: null, gaze: null };
  for (const j of JOINTS) p[j] = [0, 0, 0];
  return p;
}

function base(o = {}) {
  const p = emptyPose();
  p.armL = [0, 0, 7]; p.armR = [0, 0, -7]; p.foreL = [-8, 0, 0]; p.foreR = [-8, 0, 0];
  return Object.assign(p, o);
}

// Optional array channels: foot targets for leg IK ([x, z, yaw°, heel lift m] in root space)
// and elbow pole directions for the arm IK (root space).
const OPT = ['ftL', 'ftR', 'poleL', 'poleR'];

/** Copy/blend helpers */
export function copyPose(dst, src) {
  for (const j of JOINTS) { dst[j][0] = src[j][0]; dst[j][1] = src[j][1]; dst[j][2] = src[j][2]; }
  dst.root = src.root.slice(); dst.rootRot = src.rootRot.slice();
  dst.bat = src.bat ? { H: src.bat.H.slice(), T: src.bat.T.slice(), F: src.bat.F.slice() } : null;
  dst.ikL = src.ikL ? src.ikL.slice() : null; dst.ikR = src.ikR ? src.ikR.slice() : null;
  dst.ikLw = src.ikLw ?? 1; dst.ikRw = src.ikRw ?? 1;
  dst.ballHand = src.ballHand;
  dst.point = src.point || 0;
  dst.legIK = src.legIK || 0;
  for (const k of OPT) dst[k] = src[k] ? src[k].slice() : null;
  if (src.gaze) { const g = dst.gaze && dst.gaze !== src.gaze ? dst.gaze : (dst.gaze = [0, 0, 0]); g[0] = src.gaze[0]; g[1] = src.gaze[1]; g[2] = src.gaze[2]; }
  else dst.gaze = null;
  return dst;
}

const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const lerpN = (a, b, t) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => lerp(a[i] ?? 0, b[i] ?? 0, t));

export function blendPose(out, a, b, t) {
  for (const j of JOINTS) out[j] = lerp3(a[j], b[j], t);
  out.root = lerp3(a.root, b.root, t);
  out.rootRot = lerp3(a.rootRot, b.rootRot, t);
  if (a.bat && b.bat) out.bat = { H: lerp3(a.bat.H, b.bat.H, t), T: lerp3(a.bat.T, b.bat.T, t), F: lerp3(a.bat.F, b.bat.F, t) };
  else out.bat = t < 0.5 ? (a.bat && { ...a.bat }) : (b.bat && { ...b.bat });
  // Hand IK targets (ikL / ikR, root space) move between poses; one that only one pose has fades in or out with
  // its weight (ikLw / ikRw: 0 = the hand where the arm's own pose or the bat puts it, 1 = on the target).
  for (const [k, kw] of [['ikL', 'ikLw'], ['ikR', 'ikRw']]) {
    const wa = a[k] ? (a[kw] ?? 1) : 0, wb = b[k] ? (b[kw] ?? 1) : 0;
    out[k] = a[k] && b[k] ? lerp3(a[k], b[k], t) : (a[k] || b[k]) ? (a[k] || b[k]).slice() : null;
    out[kw] = lerp(wa, wb, t);
  }
  out.ballHand = t < 0.5 ? a.ballHand : b.ballHand;
  out.point = t < 0.5 ? a.point || 0 : b.point || 0;
  // IK fades in/out; targets are kept from whichever side has them
  out.legIK = lerp(a.legIK || 0, b.legIK || 0, t);
  for (const k of OPT) out[k] = a[k] && b[k] ? lerpN(a[k], b[k], t) : (a[k] || b[k]) ? (b[k] || a[k]).slice() : null;
  // the gaze fades in or out with its weight when only one side has it
  const ga = a.gaze, gb = b.gaze;
  out.gaze = ga && gb ? [lerp(ga[0], gb[0], t), lerp(ga[1], gb[1], t), lerp(ga[2], gb[2], t)]
    : ga ? [ga[0], ga[1], ga[2] * (1 - t)] : gb ? [gb[0], gb[1], gb[2] * t] : null;
  return out;
}

// A pose as one flat number vector (for spline interpolation). Foot targets carry a fifth value, the whole foot
// lifted off the grass (a step), when a clip authors one.
const FLAT_OPT = [['ftL', 5], ['ftR', 5], ['poleL', 3], ['poleR', 3]];
// where the foot targets are in the flat vector (after the joints, root, rootRot, legIK and the bat)
const FOOT_AT = JOINTS.length * 3 + 7 + 9;
const FOOT_FLAT = c => c >= FOOT_AT && c < FOOT_AT + 10;
const ZERO_BAT = { H: [0, 0, 0], T: [0, 0, 0], F: [0, 0, 1] };
function flatten(p) {
  const a = [];
  for (const j of JOINTS) a.push(p[j][0], p[j][1], p[j][2]);
  a.push(...p.root, ...p.rootRot, p.legIK || 0);
  const bat = p.bat || ZERO_BAT;
  a.push(...bat.H, ...bat.T, ...bat.F);
  for (const [k, n] of FLAT_OPT) for (let i = 0; i < n; i++) a.push(p[k] ? (p[k][i] ?? 0) : 0);
  return a;
}
// A spline clip's sample is written into arrays of out's own that the sampler made for it the first time and keeps
// while out still holds them (a pose that copyPose fills keeps them; one blendPose or another clip gave new arrays
// gets new ones), so sampling strokes again and again into the same pose (BatSweep, PlayerModel.play) allocates
// nothing. The values are those the sampler always gave, as fresh arrays.
const OWNED = new WeakMap();   // out -> { channel: the array (or bat) the sampler put there }
const FLAT_JOINTS = JOINTS.length;
function ownArray(o, out, k, n) {
  const a = o[k];
  if (a && out[k] === a) return a;
  return (out[k] = o[k] = n === 3 ? [0, 0, 0] : [0, 0, 0, 0, 0]);
}
function put(a, i, f, n) { for (let c = 0; c < n; c++) f[c] = a[i + c]; }
function unflatten(a, out, like) {
  let o = OWNED.get(out);
  if (!o) OWNED.set(out, (o = {}));
  let i = 0;
  for (let j = 0; j < FLAT_JOINTS; j++, i += 3) put(a, i, ownArray(o, out, JOINTS[j], 3), 3);
  put(a, i, ownArray(o, out, 'root', 3), 3); i += 3;
  put(a, i, ownArray(o, out, 'rootRot', 3), 3); i += 3;
  out.legIK = a[i++];
  if (like.bat) {
    const bat = o.bat && out.bat === o.bat ? o.bat : (out.bat = o.bat = { H: [0, 0, 0], T: [0, 0, 0], F: [0, 0, 0] });
    put(a, i, bat.H, 3); put(a, i + 3, bat.T, 3); put(a, i + 6, bat.F, 3);
  } else out.bat = null;
  i += 9;
  for (let q = 0; q < FLAT_OPT.length; q++) {
    const k = FLAT_OPT[q][0], n = FLAT_OPT[q][1];
    if (like[k]) {
      const f = ownArray(o, out, k, n);
      put(a, i, f, n);
      if (n === 5) {
        f[3] = Math.max(0, f[3]);   // spline overshoot: heels can't go below the sole, feet below the grass
        if (f[4] > 1e-4) f[4] = Math.max(0, f[4]); else f.length = 4;
      }
    } else out[k] = null;
    i += n;
  }
  out.legIK = Math.min(1, Math.max(0, out.legIK));
  out.ikL = like.ikL; out.ikR = like.ikR; out.ballHand = like.ballHand;
  return out;
}

/**
 * Keyframed clip: keys = [[time, partialPose], ...]; missing joints inherit from `basePose`.
 * spline: Catmull-Rom style (C1) interpolation through the keys instead of easing in and out of
 * every key, so a swing keeps its speed through contact and the bat follows a curved arc.
 */
function keyed(dur, keys, { loop = false, basePose = base(), spline = false } = {}) {
  const full = keys.map(([t, k]) => {
    const p = copyPose(emptyPose(), basePose);
    for (const [name, v] of Object.entries(k)) {
      if (name === 'bat') p.bat = v ? { H: v.H.slice(), T: v.T.slice(), F: (v.F || [1, 0, 0]).slice() } : null;
      else if (v == null || typeof v !== 'object') p[name] = v;
      else p[name] = v.slice();
    }
    return [t, p];
  });
  let flats = null, tans = null, vec = null;
  if (spline) {
    flats = full.map(([, p]) => flatten(p));
    tans = flats.map((f, k) => {
      if (k === 0 || k === flats.length - 1) return f.map(() => 0);
      const dt = full[k + 1][0] - full[k - 1][0];
      return f.map((_, c) => FOOT_FLAT(c)
        // foot targets: monotone (no overshoot), so a foot that is the same at two keys stays put between them
        ? monoTangent(flats[k - 1][c], flats[k][c], flats[k + 1][c], full[k][0] - full[k - 1][0], full[k + 1][0] - full[k][0])
        : (flats[k + 1][c] - flats[k - 1][c]) / dt);
    });
    vec = new Float64Array(flats[0].length);   // the sample, flat (unflatten writes it into the pose)
  }
  return {
    dur, loop,
    sample(t, out) {
      let tt = loop ? ((t % dur) + dur) % dur : Math.min(t, dur);
      if (tt <= full[0][0]) return copyPose(out, full[0][1]);
      for (let i = 0; i < full.length - 1; i++) {
        const k0 = full[i], k1 = full[i + 1], t0 = k0[0], t1 = k1[0];
        if (tt > t1) continue;
        const p0 = k0[1], p1 = k1[1], u = (tt - t0) / (t1 - t0);
        if (!spline) return blendPose(out, p0, p1, ease(u));
        const h = t1 - t0, u2 = u * u, u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1, h10 = (u3 - 2 * u2 + u) * h, h01 = -2 * u3 + 3 * u2, h11 = (u3 - u2) * h;
        const a = flats[i], b = flats[i + 1], ma = tans[i], mb = tans[i + 1];
        for (let c = 0; c < a.length; c++) vec[c] = h00 * a[c] + h10 * ma[c] + h01 * b[c] + h11 * mb[c];
        return unflatten(vec, out, u < 0.5 ? p0 : p1);
      }
      return copyPose(out, full[full.length - 1][1]);
    },
  };
}

/**
 * Tangent at the middle of three keys (values a, b, c; gaps h0, h1) that keeps a cubic from overshooting them
 * (Fritsch-Butland): flat at a turning point or a held value, a weighted harmonic mean of the two slopes otherwise.
 */
function monoTangent(a, b, c, h0, h1) {
  const d0 = (b - a) / h0, d1 = (c - b) / h1;
  if (d0 * d1 <= 0) return 0;
  return 3 * (h0 + h1) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
}

/**
 * Foot targets on their own clock: keys [time, ftL, ftR] (FT values). Each value moves on a monotone cubic between
 * keys, so a foot that is the same at two keys doesn't move at all between them (planted), and a step starts and ends
 * at rest. Steps are authored with the lift (5th value) up while the foot travels: a foot only moves over the grass
 * while it is off it. steps(side) gives each foot's steps as [start, end] (clip times).
 */
function footTrack(keys) {
  const T = keys.map(k => k[0]);
  const vals = [1, 2].map(i => keys.map(k => { const f = k[i]; return [f[0], f[1], f[2], f[3] || 0, f[4] || 0]; }));
  const tans = vals.map(v => v.map((_, k) => [0, 1, 2, 3, 4].map(c => (k === 0 || k === v.length - 1) ? 0
    : monoTangent(v[k - 1][c], v[k][c], v[k + 1][c], T[k] - T[k - 1], T[k + 1] - T[k]))));
  const write = (out, name, v, m, i, u, h) => {
    const f = out[name] && out[name] !== v[i] ? out[name] : (out[name] = [0, 0, 0, 0, 0]);
    if (u == null) { for (let c = 0; c < 5; c++) f[c] = v[i][c]; }
    else {
      const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = (u3 - 2 * u2 + u) * h, h01 = -2 * u3 + 3 * u2, h11 = (u3 - u2) * h;
      for (let c = 0; c < 5; c++) f[c] = h00 * v[i][c] + h10 * m[i][c] + h01 * v[i + 1][c] + h11 * m[i + 1][c];
    }
    f[3] = Math.max(0, f[3]);
    if (f[4] > 1e-4) { f.length = 5; } else f.length = 4;
  };
  return {
    keys,
    sample(t, out) {
      const n = T.length;
      let i = 0;
      if (t <= T[0]) i = -1; else if (t >= T[n - 1]) i = -2; else while (i < n - 2 && t > T[i + 1]) i++;
      for (let s = 0; s < 2; s++) {
        const name = s ? 'ftR' : 'ftL', v = vals[s], m = tans[s];
        if (i === -1) write(out, name, v, m, 0);
        else if (i === -2) write(out, name, v, m, n - 1);
        else { const h = T[i + 1] - T[i]; write(out, name, v, m, i, (t - T[i]) / h, h); }
      }
      out.legIK = 1;
      return out;
    },
    /** The foot's steps: from the last key it is still before it moves to the key where it is down again. */
    steps(side) {
      const v = vals[side === 'L' ? 0 : 1], out = [];
      let start = null;
      for (let k = 1; k < v.length; k++) {
        const moved = Math.hypot(v[k][0] - v[k - 1][0], v[k][1] - v[k - 1][1]) > 1e-6;
        if (moved && start == null) start = T[k - 1];
        if (!moved && start != null) { out.push([start, T[k - 1]]); start = null; }
      }
      if (start != null) out.push([start, T[v.length - 1]]);
      return out;
    },
  };
}

/** A monotone cubic through [time, value] keys (flat before the first and after the last): a function of time. */
function monoCurve(keys) {
  const T = keys.map(k => k[0]), V = keys.map(k => k[1]), n = keys.length;
  const M = V.map((_, k) => (k === 0 || k === n - 1) ? 0 : monoTangent(V[k - 1], V[k], V[k + 1], T[k] - T[k - 1], T[k + 1] - T[k]));
  return t => {
    if (t <= T[0]) return V[0];
    if (t >= T[n - 1]) return V[n - 1];
    let i = 0;
    while (t > T[i + 1]) i++;
    const h = T[i + 1] - T[i], u = (t - T[i]) / h, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * V[i] + (u3 - 2 * u2 + u) * h * M[i] + (-2 * u3 + 3 * u2) * V[i + 1] + (u3 - u2) * h * M[i + 1];
  };
}

/** A clip whose feet follow their own track (footTrack) instead of its keys. */
function withFeet(clip, feet) {
  return { dur: clip.dur, loop: false, feet, sample(t, out) { clip.sample(t, out); feet.sample(Math.min(t, clip.dur), out); return out; } };
}

/** Procedural clip from a function (t, out) */
function proc(dur, fn, loop = true) { return { dur, loop, sample(t, out) { const p = base(); fn(t, p); return copyPose(out, p); } }; }

// ---------------------------------------------------------------- locomotion
function runPose(t, p, { period = 0.62, amp = 1, carryBat = false, ball = false } = {}) {
  const ph = (t / period) * Math.PI * 2;
  const s = S(ph);
  p.thighL = [-42 * s * amp - 8, 0, 3]; p.thighR = [42 * s * amp - 8, 0, -3];
  p.shinL = [30 + 55 * Math.max(0, -S(ph - 0.6)) * amp, 0, 0];
  p.shinR = [30 + 55 * Math.max(0, S(ph - 0.6)) * amp, 0, 0];
  p.armL = [38 * s * amp, 0, 10]; p.armR = [-38 * s * amp, 0, -10];
  p.foreL = [-75, 0, 0]; p.foreR = [-75, 0, 0];
  p.torso = [12 * amp, 4 * s, 0]; p.head = [-6 * amp, -4 * s, 0];
  p.root = [0, Math.abs(C(ph)) * 0.05 * amp - 0.03 * amp, 0];
  if (carryBat) {
    p.armR = [-30, 0, -12]; p.foreR = [-50, 0, 0];
    p.bat = { H: [-0.22, 0.95, 0.42], T: [-0.25, 0.85, 1.25], F: [-1, 0, 0] };
  }
  if (ball) p.ballHand = 'R';
}

function walkPose(t, p, period = 1.0) {
  const ph = (t / period) * Math.PI * 2, s = S(ph);
  p.thighL = [-20 * s, 0, 2]; p.thighR = [20 * s, 0, -2];
  p.shinL = [10 + 20 * Math.max(0, -S(ph - 0.5)), 0, 0]; p.shinR = [10 + 20 * Math.max(0, S(ph - 0.5)), 0, 0];
  p.armL = [15 * s, 0, 8]; p.armR = [-15 * s, 0, -8];
  p.root = [0, Math.abs(C(ph)) * 0.02 - 0.01, 0];
}

// ---------------------------------------------------------------- batting
// Batter local space: +x points at the bowler, +z at the off side (the way the body faces), y up.
// Feet are planted with leg IK: FT(x, z, yaw°, heel, lift) — yaw > 0 opens the toes towards the bowler,
// heel lifts the heel (m) with the toes kept on the grass, lift raises the whole foot (m) as it steps.
// Bats are authored as BAT(top of the handle, handle direction (toe -> handle), face direction)
// or BATS(sweet spot, ...); the face defaults to "facing the way the swing travels".
const DEG = Math.PI / 180;
const FT = (x, z, yaw = 0, heel = 0, lift = 0) => (lift ? [x, z, yaw, heel, lift] : [x, z, yaw, heel]);
const nrm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
// the bat's length and middle (BatGeometry.js, shared with the headless bat model)
export { BAT_LEN, SWEET };
function BAT(H, axis, F) {
  const a = nrm(axis);
  return { H, T: [H[0] - a[0] * BAT_LEN, H[1] - a[1] * BAT_LEN, H[2] - a[2] * BAT_LEN], F: F || [a[1], -a[0], 0.12] };
}
function BATS(S, axis, F) { const a = nrm(axis); return BAT([S[0] + a[0] * SWEET, S[1] + a[1] * SWEET, S[2] + a[2] * SWEET], a, F); }
/** Middle of the bat (root space) for a bat keyframe. */
export function sweetSpot(bat) {
  const a = nrm([bat.H[0] - bat.T[0], bat.H[1] - bat.T[1], bat.H[2] - bat.T[2]]);
  return [bat.H[0] - a[0] * SWEET, bat.H[1] - a[1] * SWEET, bat.H[2] - a[2] * SWEET];
}
// Turn a swing towards the off side (deg > 0) or the leg side about a vertical axis through the chest.
const PIV = [0.3, 0.1];
const rotV = (v, deg) => { const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG); return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c]; };
const rotP = (p, deg) => { const r = rotV([p[0] - PIV[0], p[1], p[2] - PIV[1]], deg); return [r[0] + PIV[0], r[1], r[2] + PIV[1]]; };
const rotBat = (b, deg) => ({ H: rotP(b.H, deg), T: rotP(b.T, deg), F: rotV(b.F, deg) });

const STANCE = {
  legIK: 1, ftL: FT(0.2, 0.03, 12), ftR: FT(-0.2, 0, -3),
  root: [0, -0.09, -0.03], hips: [0, 4, 0], torso: [28, 8, -3], head: [-24, 70, -6],
  // FK fallback for blends with clips that don't plant the feet
  thighL: [-22, 0, 13], shinL: [36, 0, 0], thighR: [-20, 0, -13], shinR: [34, 0, 0],
  poleL: [0.9, -0.5, 0.2], poleR: [-0.4, -1, 0],
  bat: BAT([0.05, 0.8, 0.2], [0.12, 1, -0.14], [1, 0, 0.2]),
};
// Trigger + backlift: back foot back and across, bat up towards the slips with an open face (the toe above the
// helmet and out to the off side, so it shows over the shoulder from the bowler's end).
const BACKLIFT = {
  ...STANCE, ftL: FT(0.19, 0.05, 12, 0.015), ftR: FT(-0.25, 0.07, -3),
  root: [-0.03, -0.095, -0.01], torso: [24, 2, 0], head: [-20, 74, -4],
  poleL: [1, -0.3, 0.3], poleR: [-0.8, -0.6, 0],
  bat: BAT([-0.12, 1.12, 0.22], [0.49, -0.84, -0.23], [0.1, 0.25, 1]),
};

// Waiting at the crease: side-on, knees flexed and weight forward on the balls of the feet, a slight bend at
// the hips, head level and turned to the bowler; hands together in front of the front thigh, the bat grounded in
// front of the toes between the feet, face open towards the bowler. Out in front of the knees, not behind the
// front pad, so the bat is in sight from the bowler's end (the TV camera).
const GUARD = {
  ...STANCE,
  root: [-0.03, -0.17, -0.08], hips: [4, 6, 0], torso: [28, 10, -2], head: [-26, 72, -4],
  thighL: [-34, 0, 13], shinL: [52, 0, 0], thighR: [-32, 0, -13], shinR: [50, 0, 0],
  poleL: [0.9, -0.6, 0.25], poleR: [-0.4, -1, 0.15],
  bat: BAT([0.0, 0.84, 0.34], [0.14, 1, -0.12], [0.85, 0, 0.5]),
};
// The pick-up as the bowler reaches the crease (the "trigger"): hands up to the waist in front of the back hip,
// the bat raised up and back towards the slips, face open: it shows over the shoulder from the bowler's end
// (pointing straight back at the keeper it would be hidden behind the body).
const RAISED = {
  ...GUARD,
  root: [-0.03, -0.17, -0.08], torso: [31, 4, -2], head: [-30, 74, -4],
  poleL: [0.5, -0.85, 0.15], poleR: [-0.5, -0.9, -0.05],
  bat: BAT([-0.08, 0.98, 0.3], [0.45, -0.86, -0.24], [0.3, 0.2, 1]),
};
/** The waiting routine: tap the bat at the crease two or three times, then a pause (repeats every 2.4 s). */
const TAP = { period: 2.4, taps: [0, 0.5, 1.0], dur: 0.32, lift: 0.09 };
function tapLift(t) {
  const c = ((t % TAP.period) + TAP.period) % TAP.period;
  for (const t0 of TAP.taps) if (c >= t0 && c < t0 + TAP.dur) return Math.sin((c - t0) / TAP.dur * Math.PI);
  return 0;
}

/** Shot clips: contact always happens at t = CONTACT_T. */
export const CONTACT_T = 0.2;
/** How long before the release the batter starts picking the bat up (s). */
export const TRIGGER_LEAD = 0.75;

// ---- footwork and recovery for the strokes
// Every stroke's feet are a footTrack: a foot lifts, travels and lands (planted) before contact, stays planted
// through the follow-through, and after it the batter walks back into the guard (one foot, then the other) and
// settles: every shot clip ends in GUARD, the pose the waiting stance starts from.
const mix3 = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const SHOT_END = 2.0;   // when the attacking strokes are back in the guard (clip time)
// the bat carried back to the guard: up in front of the body, then down beside the front pad
const CARRY = [
  BAT([0.36, 1.06, 0.33], [0.28, 1, 0.02], [1, 0, 0.25]),
  BAT([0.18, 0.94, 0.34], [0.18, 1, -0.06], [0.95, 0, 0.4]),
  BAT([0.04, 0.86, 0.34], [0.15, 1, -0.1], [0.88, 0, 0.48]),
];
/**
 * Body keys from a stroke's finish `fin` (held until t0) back to GUARD at t0 + 1: the weight comes back and the body
 * comes up as the bat is carried down (while the feet step back: recoverFeet), then down into the guard. `at`: where
 * the guard is along +x (0, or further down the pitch after charging).
 */
function recoveryKeys(fin, t0, { at = 0, dur = 1 } = {}) {
  const g = { ...GUARD, root: [GUARD.root[0] + at, GUARD.root[1], GUARD.root[2]] };
  const shift = (b, d = at) => ({ H: [b.H[0] + d, b.H[1], b.H[2]], T: [b.T[0] + d, b.T[1], b.T[2]], F: b.F.slice() });
  // the carried bat goes with the body (authored for the body in the guard)
  const body = (u, k) => {
    const root = mix3(fin.root, g.root, u);
    return { ...fin, root, hips: mix3(fin.hips, g.hips, u), torso: mix3(fin.torso, g.torso, u), head: mix3(fin.head, g.head, u),
      bat: shift(CARRY[k], root[0] - GUARD.root[0]), poleL: [0.85, -0.45, 0.25], poleR: [-0.35, -1, 0.15] };
  };
  const k = dur;
  // a finish with the bat up over the shoulder (toe above the hands): first the bat comes forward over the top, toe up
  // in front of the face, not back down through the body; then it is carried down in front
  const over = fin.bat && fin.bat.T[1] > fin.bat.H[1] + 0.15;
  const r1 = mix3(fin.root, g.root, 0.2);
  const H1 = [r1[0] + 0.46, 1.2, 0.42];
  const lift = { ...body(0.2, 0), bat: BAT(H1, [-0.42, -0.9, -0.1], [0.2, -0.1, 1]), poleL: [0.9, 0.1, 0.4], poleR: [-0.2, -0.9, 0.5] };
  // then down in front through the horizontal, toe towards the bowler (a turn in steps, not a flip)
  const r2 = mix3(fin.root, g.root, 0.32);
  const level = { ...body(0.32, 0), bat: BAT([r2[0] + 0.44, 1.12, 0.4], [-1, -0.1, -0.12], [0.1, 1, 0.3]), poleL: [0.9, -0.2, 0.4], poleR: [-0.2, -1, 0.4] };
  // and on down, toe forward and down, before it hangs below the hands (no 100° turn in a tenth of a second)
  const r3 = mix3(fin.root, g.root, 0.37);
  const tilt = { ...body(0.37, 0), bat: BAT([r3[0] + 0.43, 1.09, 0.38], [-0.62, 0.78, -0.06], [0.75, 0.6, 0.3]), poleL: [0.88, -0.32, 0.33], poleR: [-0.28, -1, 0.28] };
  // a finish wrapped round the front shoulder (hands on the leg side of the face: flick, pull, hook): the hands lead,
  // out in front of the face on that side with the bat still leaning back, before it comes up and across (not up
  // under the chin with the blade through the visor)
  const wrap = over && fin.bat.H[2] < 0.15;
  let fwd = null;
  if (wrap) {
    const r0 = mix3(fin.root, g.root, 0.1), u = nrm([fin.bat.T[0] - fin.bat.H[0], fin.bat.T[1] - fin.bat.H[1], fin.bat.T[2] - fin.bat.H[2]]);
    const v = nrm([u[0], u[1] + 0.6, u[2]]);
    fwd = { ...body(0.1, 0), bat: BAT([r0[0] + 0.38, Math.min(fin.bat.H[1], 1.4), fin.bat.H[2] + 0.06], [-v[0], -v[1], -v[2]], fin.bat.F),
      poleL: fin.poleL || lift.poleL, poleR: fin.poleR || lift.poleR };
  }
  return [
    ...(wrap ? [[t0 + 0.13 * k, fwd], [t0 + 0.24 * k, lift], [t0 + 0.33 * k, level], [t0 + 0.41 * k, tilt]]
      : over ? [[t0 + 0.2 * k, lift], [t0 + 0.31 * k, level], [t0 + 0.39 * k, tilt]] : []),
    [t0 + (over ? 0.48 : 0.22) * k, body(0.42, 0)],
    [t0 + 0.56 * k, body(0.7, 1)],
    [t0 + 0.7 * k, body(0.9, 2)],
    [t0 + 0.86 * k, { ...g, root: [g.root[0], g.root[1] + 0.012, g.root[2]], bat: shift(GUARD.bat) }],
    [t0 + 1.0 * k, { ...g, bat: shift(GUARD.bat) }],
  ];
}
/**
 * Foot keys from where a stroke left the feet (L, R planted at t0) back to the guard: `first` foot lifts, travels and
 * lands on its mark, then the other; a foot already on its mark only settles its heel. Lift grows with the step.
 */
function recoverFeet(L, R, t0, { first = 'L', at = 0, dur = 1 } = {}) {
  const gL = FT(GUARD.ftL[0] + at, GUARD.ftL[1], GUARD.ftL[2]), gR = FT(GUARD.ftR[0] + at, GUARD.ftR[1], GUARD.ftR[2]);
  const cur = { L: L.slice(), R: R.slice() }, goal = { L: gL, R: gR };
  const keys = [];
  const push = t => keys.push([t, cur.L.slice(), cur.R.slice()]);
  const k = dur;
  const order = first === 'L' ? ['L', 'R'] : ['R', 'L'];
  let t = t0 + 0.12 * k;
  // weight off the first foot: its heel comes up
  cur[order[0]] = FT(cur[order[0]][0], cur[order[0]][1], cur[order[0]][2], Math.max(cur[order[0]][3] || 0, 0.025));
  push(t);
  for (const side of order) {
    const f = cur[side], g = goal[side], d = Math.hypot(g[0] - f[0], g[1] - f[1]);
    if (d < 0.01) { cur[side] = g.slice(); t += 0.1 * k; push(t); continue; }
    const len = Math.min(0.2, 0.09 + d * 0.16) * k;
    cur[side] = FT((f[0] + g[0]) / 2, (f[1] + g[1]) / 2, (f[2] + g[2]) / 2, 0.02, Math.min(0.085, 0.035 + d * 0.07));
    push(t + len * 0.5);
    cur[side] = g.slice();
    t += len;
    push(t);
    t += 0.04 * k;
  }
  push(Math.max(t, t0 + 0.8 * k));
  return keys;
}
/** A step for a footTrack: from `from` (planted) to `to`, lifted `lift` m half way; returns the in-air key. */
const midStep = (from, to, lift, yawK = 0.5) => FT(from[0] + (to[0] - from[0]) * 0.5, from[1] + (to[1] - from[1]) * 0.5,
  from[2] + (to[2] - from[2]) * yawK, 0.02, lift);
const L0 = BACKLIFT.ftL, R0 = BACKLIFT.ftR;

/**
 * Front-foot stroke: stride in, head over the ball, bat down in a vertical arc, through the line and up into a
 * high finish, then back into the guard. dir turns the swing plane towards the off side (+) or leg side (-).
 * The front foot lifts as the backlift peaks, goes out to the pitch of the ball and is down (planted) before the bat
 * arrives; the back foot stays where it is, its heel coming up and the foot turning on its toes as the weight goes
 * through. The weight comes forward onto a bent front knee, the hips and shoulders turn into the shot.
 */
function frontShot({ dir = 0, stride = FT(0.7, 0.15, 32), sweet = [0.8, 0.3, 0.38], axis = [0.02, 1, -0.05], face = [1, 0.05, 0.05],
  contactBody = {}, finishBody = {}, through = null, top = null }) {
  const R = b => rotBat(b, dir);
  const landing = {
    ...BACKLIFT, ftL: FT(stride[0], stride[1], stride[2]), ftR: R0,
    root: [0.16, -0.11, 0.03], hips: [0, 8, 0], torso: [25, 6, -10], head: [-8, 70, -10],
    // the downswing comes down outside the bottom arm, only starting to turn towards the shot's line
    // the bottom elbow drops down under the hands (not back along the blade)
    bat: rotBat(BAT([0.2, 1.1, 0.34], [0.78, -0.6, -0.14]), dir * 0.35), poleL: rotV([1, 0.1, 0.3], dir * 0.35), poleR: [-0.1, -1, 0.25],
  };
  const contact = {
    ...landing, root: [0.42, -0.18, 0.06], hips: [0, 14, 0], torso: [36, 4, -20], head: [16, 58, -14],
    bat: BATS(sweet, axis, face), poleL: [1, 0.6, 0.15], poleR: [-0.2, -1, 0.35], ...contactBody,
  };
  const thru = {
    ...contact, root: [0.44, -0.16, 0.06], torso: [30, 10, -18], head: [8, 54, -12],
    bat: through || R(BAT([0.88, 1.2, 0.33], [-0.6, -0.8, 0.02])), poleL: rotV([1, 0.4, 0.3], dir), poleR: rotV([0.3, -0.8, 0.5], dir),
  };
  const high = {
    ...thru, root: [0.42, -0.12, 0.05], hips: [0, 20, 0], torso: [16, 20, -12], head: [-6, 46, -6],
    bat: top || R(BAT([0.58, 1.58, 0.3], [0.68, -0.68, 0.22])), poleL: rotV([1, 0.2, 0.3], dir), poleR: rotV([0.6, -0.5, 0.6], dir), ...finishBody,
  };
  const t0 = 0.95;
  const body = keyed(SHOT_END, [[0, BACKLIFT], [0.1, landing], [CONTACT_T, contact], [0.3, thru], [0.48, high], [t0, high], ...recoveryKeys(high, t0)], { spline: true });
  const st = FT(stride[0], stride[1], stride[2]);
  const Rk = (yaw, heel) => FT(R0[0], R0[1], yaw, heel);
  const feet = footTrack([
    [0, L0, R0],
    [0.035, FT(L0[0], L0[1], L0[2], 0.03), R0],                                  // weight forward: the front heel comes up
    [0.075, midStep(L0, st, 0.075, 0.6), Rk(0, 0.01)],                             // the front foot in the air
    [0.135, st, Rk(4, 0.025)],                                                     // down, planted before contact
    [CONTACT_T, st, Rk(12, 0.05)],                                                 // the back heel up, turning on the toes
    [0.3, st, Rk(20, 0.07)],
    [0.48, st, Rk(28, 0.09)],
    [t0, st, Rk(26, 0.08)],
    ...recoverFeet(st, Rk(14, 0.03), t0 + 0.05),
  ]);
  return withFeet(body, feet);
}

// Back-foot base: the back foot goes back and across, the front foot comes back towards it.
const BACKFOOT = { ftR: FT(-0.32, 0.2, -2), ftL: FT(0.1, 0.08, 14, 0.03), root: [-0.13, -0.05, 0.1], hips: [0, 6, 0], torso: [12, 8, -2], head: [-4, 72, -4] };
/** Back-foot feet: the back foot steps back and across first (down by bDown), then the front foot comes back to it. */
function backFeet(R1, L1, { bDown = 0.1, fUp = 0.11, fDown = 0.18, t0 = 1.0, follow = null } = {}) {
  return footTrack([
    [0, L0, R0],
    [bDown * 0.45, L0, midStep(R0, R1, 0.065, 0.6)],
    [bDown, L0, R1],
    [fUp, L0, R1],
    [(fUp + fDown) / 2, midStep(L0, L1, 0.045, 0.6), R1],
    [fDown, L1, R1],
    ...(follow ? follow.map(([t, l, r]) => [t, l || L1, r || R1]) : []),
    [t0, follow?.length ? (follow[follow.length - 1][1] || L1) : L1, follow?.length ? (follow[follow.length - 1][2] || R1) : R1],
    ...recoverFeet(follow?.length ? (follow[follow.length - 1][1] || L1) : L1, follow?.length ? (follow[follow.length - 1][2] || R1) : R1, t0 + 0.05),
  ]);
}
function backShot({ sweet = [-0.06, 0.72, 0.42], axis = [0.14, 1, -0.02], face = [1, 0, 0.05], body = {}, follow, followBody = {} }) {
  const move = { ...BACKLIFT, ...BACKFOOT, root: [-0.1, -0.04, 0.07], bat: BAT([0.0, 1.25, 0.38], [0.6, -0.75, -0.1]), poleR: [-0.15, -1, 0.25] };
  const contact = { ...BACKLIFT, ...BACKFOOT, bat: BATS(sweet, axis, face), poleL: [1, 0.7, 0.1], poleR: [-0.3, -1, 0.3], ...body };
  const end = { ...contact, ...followBody, bat: follow };
  const t0 = 1.0;
  const clip = keyed(SHOT_END, [[0, BACKLIFT], [0.1, move], [CONTACT_T, contact],
    [0.34, { ...end, bat: { H: follow.H.map((v, i) => (v + contact.bat.H[i]) / 2), T: follow.T.map((v, i) => (v + contact.bat.T[i]) / 2), F: follow.F } }],
    [0.5, end], [t0, end], ...recoveryKeys(end, t0)], { spline: true });
  return withFeet(clip, backFeet(BACKFOOT.ftR, BACKFOOT.ftL, { t0 }));
}

/**
 * Pull/hook: back and across, turn the hips, roll the bat over the ball and finish over the front shoulder.
 * contactBat: the bat at the contact key (the P3D anchored pull, ANCHOR_FACES), else the stroke's own.
 */
function pullShot({ high = false, contactBat = null }) {
  const h = high ? 0.32 : 0;
  const feet = { ftR: FT(-0.42, 0.16, 30), ftL: FT(0.06, -0.04, 45, 0.05) };
  const move = { ...BACKLIFT, ...feet, root: [-0.2, -0.04, 0.06], hips: [0, 20, 0], torso: [10, 10, 0], head: [-8, 72, -4],
    bat: BAT([-0.18, 1.35 + h * 0.5, 0.28], [0.35, -0.75, -0.55]), poleL: [1, -0.2, 0.2], poleR: [-0.6, -0.6, -0.4] };
  const contact = { ...move, ...feet, root: [-0.3, -0.05, 0.06], hips: [0, 55, 0], torso: [high ? -2 : 6, 30, 6], head: [high ? -22 : -10, 22, 0],
    bat: contactBat || BATS([-0.06, 1.12 + h, 0.34], [-0.28, -0.12, -1], [0.8, -0.15, -0.55]), poleL: [0.2, -1, -0.4], poleR: [0.1, -1, 0.5] };
  const thru = { ...contact, root: [-0.3, -0.04, 0.04], hips: [0, 85, 0], torso: [high ? -4 : 4, 50, 6], head: [high ? -20 : -8, 0, 0],
    bat: BAT([-0.2, 1.2 + h, -0.22], [0.55, 0.05, 0.85]), poleL: [-0.4, -0.6, -0.6], poleR: [0.7, -0.6, 0.2] };
  // half way through: the bat sweeps across in front of the body, toe towards the bowler
  const across = { ...contact, root: [-0.3, -0.045, 0.05], hips: [0, 70, 0], torso: [high ? -3 : 5, 40, 6], head: [high ? -21 : -9, 11, 0],
    bat: BAT([-0.18, 1.14 + h, -0.12], [-0.92, 0.04, 0.38], [0.2, -0.1, -1]), poleL: [-0.1, -0.85, -0.5], poleR: [0.45, -0.85, 0.35] };
  const finish = { ...thru, hips: [0, 100, 0], torso: [high ? -6 : 2, 60, 6], head: [high ? -16 : -6, -10, 0],
    bat: BAT([-0.3, 1.45 + h * 0.6, -0.12], [0.45, -0.55, 0.7]), poleL: [-0.5, 0.2, -0.8], poleR: [0.8, -0.2, 0.4] };
  // the body unwinds from the pivot before the walk back (the hips can't come round 100 degrees in one step)
  const unwind = { ...finish, hips: [0, 62, 0], torso: [4, 38, 4], head: [-8, 30, -2] };
  const t0 = 1.1;
  const clip = keyed(SHOT_END + 0.1, [[0, BACKLIFT], [0.1, move], [CONTACT_T, contact], [0.25, across], [0.31, thru], [0.48, finish], [0.85, finish], [t0, unwind],
    ...recoveryKeys(unwind, t0)], { spline: true });
  // the back foot steps back and across and turns as the hips go round (on its toes), the front foot comes back to leg
  const R1 = feet.ftR, L1 = feet.ftL;
  return withFeet(clip, backFeet(R1, L1, { bDown: 0.09, fUp: 0.1, fDown: 0.17, t0,
    follow: [[0.3, null, FT(R1[0], R1[1], 45, 0.03)], [0.48, null, FT(R1[0], R1[1], 60, 0.06)], [0.85, null, FT(R1[0], R1[1], 60, 0.06)], [1.0, null, FT(R1[0], R1[1], 40, 0.03)]] }));
}

// ---------------------------------------------------------------- defence
// A defensive stroke is played with a still bat, not a swing. From the backlift the feet move first; the hands lead
// the bat down close to the body; it arrives just before the ball and stops (the ball is met with the bat at rest,
// the handle ahead of the blade so the ball goes down), gives a couple of centimetres as the ball hits it (soft
// hands), and the shape is held, head still, while the ball drops dead. Then the batter steps back into the stance.
// The bat is met in front of the pads: the front pad is just behind it and inside its line, never in its way, and
// the hands and elbows stay clear of the body. PlayerModel steers the bat, the body and the feet onto the ball's
// line together (DEFENCE_AIM), so the shape holds wherever the ball is.

// Forward defence: where the middle of the bat meets a full ball (root space), the handle's lean (toe -> handle)
// and the face (square to the bowler, angled down). The bat is beside the front pad on its off side and a little
// ahead of it; the forward lean comes from the hips (pelvis tilted towards the ball), not just the upper back.
const FD = { sweet: [0.745, 0.25, 0.37], axis: [0.18, 1, -0.03], face: [1, -0.18, 0.02] };
function forwardDefence() {
  // 1 ready: the backlift. 2 the front foot lifts and goes towards the pitch of the ball, head and front shoulder
  // leading; the bat starts down from the backlift
  const stride = {
    ...BACKLIFT, ftL: FT(0.3, 0.07, 36, 0.03, 0.06), ftR: FT(-0.25, 0.06, 4, 0.02),
    root: [0.1, -0.13, 0.01], hips: [6, 12, -6], torso: [22, 4, -6], head: [-2, 68, -6],
    bat: BAT([0.12, 1.2, 0.32], [0.62, -0.78, -0.08], [0.2, 0.3, 1]), poleL: [1, 0.1, 0.3], poleR: [-0.5, -0.85, 0.15],
  };
  // the hands lead the bat down past the back hip, the blade above the bottom forearm (the elbow kept low)
  const swing = {
    ...stride, ftL: FT(0.44, 0.08, 54, 0.02, 0.025), root: [0.2, -0.17, 0.03], hips: [11, 19, -11], torso: [23, 9, -6], head: [6, 64, -6],
    bat: BAT([0.36, 1.08, 0.37], [0.97, 0.12, -0.06], [0.3, -0.25, 1]), poleL: [1, 0.25, 0.3], poleR: [-0.3, -1, 0.25],
  };
  // 3 the foot lands toes to mid-off, the knee bends and the weight goes onto it; the hands bring the bat down
  const land = {
    ...stride, ftL: FT(0.49, 0.08, 62), ftR: FT(-0.25, 0.05, 12, 0.04),
    root: [0.28, -0.2, 0.04], hips: [17, 25, -16], torso: [24, 13, -6], head: [12, 62, -6],
    bat: BAT([0.66, 0.98, 0.37], [0.5, 0.72, -0.04], [1, -0.5, 0.05]), poleL: [1, 0.3, 0.25], poleR: [-0.2, -0.9, 0.45],
  };
  // 4 the bat comes to rest beside and just ahead of the front pad as the ball arrives: head over the front knee,
  // the front elbow up, the bottom hand loose, the back leg long with its heel up
  const contact = {
    ...land, ftR: FT(-0.26, 0.04, 20, 0.07),
    root: [0.34, -0.22, 0.05], hips: [22, 29, -21], torso: [25, 17, -6], head: [20, 58, -6],
    bat: BATS(FD.sweet, FD.axis, FD.face), poleL: [1, 0.35, 0.25], poleR: [-0.1, -0.85, 0.55],
  };
  const arrive = { ...contact, root: [0.33, -0.218, 0.05], bat: BATS([FD.sweet[0] - 0.012, FD.sweet[1] + 0.02, FD.sweet[2]], FD.axis, FD.face) };
  // 5 the give: the bat goes back a touch with the ball, then the shape is held
  const give = { ...contact, bat: BATS([FD.sweet[0] - 0.025, FD.sweet[1] - 0.008, FD.sweet[2]], [0.21, 1, -0.03], FD.face) };
  const hold = { ...give, root: [0.335, -0.218, 0.05], head: [18, 58, -6] };
  // 6 recovery: weight back and the bat up off the grass, the front foot steps back, settle into the stance
  const rise = {
    ...hold, ftR: FT(-0.25, 0.04, 10, 0.03), root: [0.27, -0.19, 0.04], hips: [12, 22, -12], torso: [24, 12, -5], head: [6, 64, -6],
    bat: BAT([0.84, 0.97, 0.37], [0.14, 1, -0.06], [1, -0.1, 0.1]),
  };
  const stepBack = {
    ...rise, ftL: FT(0.34, 0.07, 28, 0.02, 0.07), ftR: FT(-0.21, 0.02, 0),
    root: [0.1, -0.16, -0.03], hips: [5, 10, -4], torso: [26, 8, -4], head: [-10, 70, -5],
    bat: BAT([0.32, 0.92, 0.34], [0.1, 1, -0.12], [0.9, 0, 0.45]), poleL: [0.9, -0.4, 0.25], poleR: [-0.4, -1, 0.15],
  };
  const down = { ...GUARD, ftL: FT(0.21, 0.04, 14), root: [-0.01, -0.165, -0.07] };
  const clip = keyed(1.7, [[0, BACKLIFT], [0.06, stride], [0.1, swing], [0.14, land], [CONTACT_T - 0.03, arrive], [CONTACT_T, contact], [0.28, give],
    [0.95, hold], [1.08, rise], [1.22, stepBack], [1.36, down], [1.7, GUARD]], { spline: true });
  // the feet: the front foot steps out and is down before the bat arrives; the back foot stays where it is (its heel
  // up, turning on its toes) until the front foot is back, then steps up to its mark
  const Rk = (yaw, heel) => FT(R0[0], R0[1], yaw, heel), gL = GUARD.ftL, gR = GUARD.ftR;
  return withFeet(clip, footTrack([
    [0, L0, R0], [0.06, stride.ftL, Rk(4, 0.02)], [0.1, swing.ftL, Rk(8, 0.03)], [0.14, land.ftL, Rk(12, 0.04)], [CONTACT_T, land.ftL, Rk(20, 0.07)],
    [0.95, land.ftL, Rk(20, 0.07)], [1.08, land.ftL, Rk(10, 0.03)], [1.22, stepBack.ftL, Rk(4, 0.01)], [1.36, gL, R0],
    [1.44, gL, midStep(R0, gR, 0.035)], [1.54, gL, gR], [1.7, gL, gR],
  ]));
}

// Back-foot defence: the ball is met level with the body, the bat straight and still under the eyes, on the line of
// off stump. The weight goes back over the back foot and the front foot comes back towards it, so the bat comes down
// in front of both pads and outside the front one; the top hand and front elbow are high, the bottom hand loose.
const BD = { sweet: [0.03, 0.68, 0.4], axis: [0.22, 1, -0.03], face: [1, -0.22, 0.02] };
function backDefence() {
  // 1 ready: the backlift. 2 the back foot lifts and goes back and across towards off stump; the hands start up
  const move = {
    ...BACKLIFT, ftR: FT(-0.32, 0.12, -2, 0.03, 0.07), ftL: FT(0.15, 0.06, 16, 0.05),
    root: [-0.1, -0.07, 0.04], hips: [2, 8, -2], torso: [18, 6, -4], head: [-6, 70, -4],
    bat: BAT([-0.06, 1.24, 0.3], [0.75, -0.62, -0.12], [0.2, 0.3, 1]), poleL: [1, 0.1, 0.3], poleR: [-0.7, -0.6, 0.15],
  };
  // 3 the back foot lands and takes the weight; the front foot comes back off the ground. The bat comes down past
  // the horizontal with the hands low and the bottom elbow tucked down, so the blade passes above it, not through it
  const swing = {
    ...move, ftR: FT(-0.37, 0.15, -1, 0.02, 0.03), ftL: FT(0.1, 0.06, 24, 0.05, 0.02), root: [-0.16, -0.05, 0.05], hips: [4, 10, -4],
    torso: [17, 8, -6], head: [0, 66, -4],
    bat: BAT([0.03, 1.12, 0.38], [0.75, 0.1, -0.6], [0.55, -0.25, 0.8]), poleL: [1, 0.25, 0.3], poleR: [-0.3, -1, 0.25],
  };
  const plant = {
    ...swing, ftR: FT(-0.4, 0.17, 0), ftL: FT(0.02, 0.06, 32, 0.05, 0.04), root: [-0.22, -0.03, 0.05], hips: [6, 12, -6],
    torso: [16, 9, -7], head: [6, 64, -4],
    bat: BAT([0.12, 1.22, 0.39], [0.48, 0.84, -0.2], [0.85, -0.4, 0.35]), poleL: [1, 0.45, 0.2], poleR: [-0.25, -0.9, 0.45],
  };
  // 4 contact: tall, weight back, the bat straight down in front of the pads and still, handle ahead of the blade
  const contact = {
    ...plant, ftL: FT(-0.06, 0.05, 40, 0.04), root: [-0.26, -0.02, 0.05], hips: [8, 14, -8], torso: [16, 10, -8], head: [12, 62, -4],
    bat: BATS(BD.sweet, BD.axis, BD.face), poleL: [1, 0.55, 0.15], poleR: [-0.2, -0.8, 0.6],
  };
  const arrive = { ...contact, root: [-0.25, -0.022, 0.05], bat: BATS([BD.sweet[0] - 0.01, BD.sweet[1] + 0.025, BD.sweet[2]], BD.axis, BD.face) };
  // 5 soft hands, then hold
  const give = { ...contact, bat: BATS([BD.sweet[0] - 0.02, BD.sweet[1] - 0.012, BD.sweet[2]], [0.24, 1, -0.03], BD.face) };
  const hold = { ...give, root: [-0.265, -0.02, 0.05], head: [10, 62, -4] };
  // 6 recovery: the front foot steps forward, the back foot comes back to its mark, and down into the stance
  const frontFwd = {
    ...hold, ftL: FT(0.1, 0.04, 18, 0.03, 0.06), root: [-0.14, -0.08, 0.01], hips: [4, 8, -3], torso: [20, 8, -4], head: [-6, 70, -4],
    bat: BAT([0.08, 0.98, 0.36], [0.15, 1, -0.1], [1, -0.1, 0.2]), poleL: [0.9, -0.2, 0.3], poleR: [-0.4, -0.9, 0.3],
  };
  const backBack = {
    ...frontFwd, ftL: FT(0.2, 0.03, 12), ftR: FT(-0.24, 0.06, -3, 0.02, 0.06), root: [-0.05, -0.14, -0.04],
    hips: [4, 6, 0], torso: [25, 9, -3], head: [-18, 72, -4], bat: BAT([0.02, 0.88, 0.34], [0.14, 1, -0.12], [0.85, 0, 0.5]),
    poleL: [0.9, -0.6, 0.25], poleR: [-0.4, -1, 0.15],
  };
  const clip = keyed(1.7, [[0, BACKLIFT], [0.07, move], [0.1, swing], [0.14, plant], [CONTACT_T - 0.03, arrive], [CONTACT_T, contact], [0.28, give],
    [0.95, hold], [1.1, frontFwd], [1.26, backBack], [1.42, { ...GUARD, root: [-0.03, -0.165, -0.07] }], [1.7, GUARD]], { spline: true });
  // the feet: back foot back and across (in the air), then the front foot comes back to it (in the air) and lands
  // before contact; to recover the front foot steps forward, then the back foot steps up to its mark
  const P = plant.ftR, C = contact.ftL;
  return withFeet(clip, footTrack([
    [0, L0, R0], [0.06, L0, move.ftR], [0.1, FT(L0[0], L0[1], 18, 0.05), swing.ftR], [0.14, FT(0.07, 0.06, 28, 0.05, 0.045), P],
    [CONTACT_T, C, P], [0.95, C, P], [1.1, frontFwd.ftL, P], [1.26, backBack.ftL, FT(-0.3, 0.1, -2, 0.02, 0.06)],
    [1.42, backBack.ftL, GUARD.ftR], [1.7, GUARD.ftL, GUARD.ftR],
  ]));
}

/**
 * How PlayerModel steers a defensive stroke onto the ball (clip times). The bat (and the body, `body`: the share of
 * the offset along the pitch and across it the hips take) goes to the ball from hold[0] and stays on it from contact
 * until the recovery (hold[2] .. hold[3]), instead of only around contact as a swing does. Each foot in `feet` goes
 * to the ball's line as it steps (in) and comes back as it steps back (out), taking shares x, z of the offset (at
 * most `max` m across); `dodge` is the foot that moves out of the bat's way if its pad would be in it (by at most
 * `dodgeMax` m: on the back foot the front foot can come right back beside the back one). `high`: from a ball height
 * `from` (root space) to `from + span` the bat lays back up to `tilt` degrees and meets the ball up to `up` m further
 * up the blade, and the heels come up to `toes` m, so a rising ball is played with the hands about face high.
 */
export const DEFENCE_AIM = {
  shot_defend: {
    hold: [0.04, CONTACT_T, 0.98, 1.3], body: [0.45, 0.6],
    feet: { L: { in: [0.02, 0.13], out: [1.12, 1.3], x: 0.75, z: 0.95 } }, max: 0.32, dodge: 'L', dodgeMax: 0.15,
  },
  shot_defendBack: {
    hold: [0.04, CONTACT_T, 0.98, 1.36], body: [0.5, 0.9],
    feet: { R: { in: [0.02, 0.12], out: [1.18, 1.36], x: 0.4, z: 0.9 }, L: { in: [0.06, 0.18], out: [1.02, 1.14], x: 0.3, z: 0.7 } },
    max: 0.45, dodge: 'L', dodgeMax: 0.25, high: { from: 0.85, span: 0.6, tilt: 8, up: 0.24, toes: 0.07 },
  },
};

// the punch and the lofted drive, as frontShot / backShot take them (PHYSICAL_CLIPS: the same with another face)
const PUNCH = { sweet: [0.0, 0.8, 0.52], axis: [0.22, 1, -0.1], face: [0.72, 0, 0.66],
  follow: BAT([0.3, 1.3, 0.52], [-0.45, 0.7, -0.4]), followBody: { torso: [14, 18, -6], poleL: [1, 0.6, 0.3], poleR: [0.2, -1, 0.5] } };
const LOFTED = { stride: FT(0.76, 0.14, 30), sweet: [0.84, 0.36, 0.38], axis: [0.05, 1, -0.04], face: [1, 0.22, 0.05],
  contactBody: { root: [0.46, -0.17, 0.06], torso: [30, 6, -20], head: [10, 58, -14] },
  through: BAT([0.9, 1.32, 0.32], [-0.75, -0.65, 0.02]), top: BAT([0.55, 1.72, 0.25], [0.5, -0.85, 0.18]),
  finishBody: { torso: [8, 28, -12], head: [-14, 40, -6] } };

/**
 * Keys with more bat keys added (near: [[t, bat], ...]), the body at each as the clip without them (clip) has it.
 */
function withBatKeys(keys, clip, near) {
  return [...keys, ...near.map(([t, bat]) => [t, { ...clip.sample(t, emptyPose()), bat }])].sort((a, b) => a[0] - b[0]);
}

/**
 * Cut: back and across to the line of a ball wide of off stump, the bat high and down onto it. bats: any of the keys'
 * bats in place of the cut's own ({ up, contact, thru, finish }); near: more bat keys (withBatKeys).
 */
function cutShot({ bats = {}, near = [] } = {}) {
  const feet = { ftR: FT(-0.26, 0.34, 20), ftL: FT(0.16, 0.2, 32, 0.05) };
  const up = { ...BACKLIFT, ...feet, root: [-0.06, -0.04, 0.14], torso: [12, 0, 4], head: [-6, 70, 0],
    bat: bats.up || BAT([-0.02, 1.52, 0.3], [0.25, -0.85, -0.45]), poleL: [0.6, 0.2, 0.8], poleR: [-0.8, -0.2, 0.3] };
  const contact = { ...up, ...feet, root: [-0.1, -0.1, 0.18], hips: [0, 0, 0], torso: [24, -12, 8], head: [6, 64, 4],
    bat: bats.contact || BATS([-0.1, 0.9, 0.86], [-0.62, 0.32, -0.72], [0.55, -0.45, 0.7]), poleL: [0.3, -0.6, 0.8], poleR: [-0.7, -0.7, 0.2] };
  const thru = { ...contact, torso: [22, -24, 8], bat: bats.thru || BAT([-0.3, 0.98, 0.42], [0.25, 0.2, -1]), poleL: [0, -0.5, 1], poleR: [-0.9, -0.4, 0] };
  const finish = { ...thru, torso: [16, -22, 6], head: [-4, 60, 0], bat: bats.finish || BAT([-0.25, 1.3, 0.35], [0.1, -0.7, -0.7]), poleL: [0.2, 0.2, 1], poleR: [-1, -0.2, 0.2] };
  const t0 = 1.0;
  const keys = [[0, BACKLIFT], [0.1, up], [CONTACT_T, contact], [0.3, thru], [0.48, finish], [t0, finish], ...recoveryKeys(finish, t0)];
  let clip = keyed(SHOT_END, keys, { spline: true });
  if (near.length) clip = keyed(SHOT_END, withBatKeys(keys, clip, near), { spline: true });
  // the back foot goes back and across to the line of the ball, the front foot follows it across
  return withFeet(clip, backFeet(FT(-0.26, 0.34, 20), FT(0.16, 0.2, 32, 0.05), { bDown: 0.1, fUp: 0.11, fDown: 0.18, t0 }));
}

/** Sweep: down on the back knee, front leg bent, bat swept horizontally across the line. bats: as cutShot's. */
function sweepShot({ bats = {} } = {}) {
  const legs = { ftL: FT(0.66, 0.22, 25), ftR: FT(R0[0], R0[1], -10, 0.12) };
  const down = { ...BACKLIFT, ...legs, root: [0.15, -0.3, 0.06], torso: [34, 10, -8], head: [8, 66, -6],
    bat: bats.down || BAT([0.2, 0.95, 0.4], [0.35, 0.1, -0.9]), poleL: [1, 0, 0.3], poleR: [-0.5, -0.5, 0.5] };
  const contact = { ...down, ...legs, root: [0.34, -0.5, 0.08], hips: [0, 10, 0], torso: [44, 20, -12], head: [18, 56, -10],
    bat: bats.contact || BATS([0.92, 0.18, 0.4], [-0.55, 0.3, -0.75], [0.85, 0.1, -0.5]), poleL: [0.6, 0.5, -0.3], poleR: [0, -1, 0.5] };
  const thru = { ...contact, torso: [38, 40, -6], head: [12, 30, -6], bat: bats.thru || BAT([0.45, 0.6, -0.15], [0.45, 0.2, 0.85]), poleL: [0.6, 0.5, -0.6], poleR: [0.6, -0.6, 0.4] };
  const finish = { ...thru, torso: [30, 50, -6], bat: bats.finish || BAT([0.25, 0.9, -0.3], [0.45, -0.5, 0.75]) };
  // up off the knee before walking back
  const rise = { ...finish, root: [0.3, -0.24, 0.06], torso: [26, 24, -6], head: [0, 50, -6] };
  const t0 = 1.15;
  const clip = keyed(SHOT_END + 0.15, [[0, BACKLIFT], [0.1, down], [CONTACT_T, contact], [0.3, thru], [0.5, finish], [0.95, finish], [t0, rise],
    ...recoveryKeys(rise, t0)], { spline: true });
  const st = legs.ftL, Rk = (yaw, heel) => FT(R0[0], R0[1], yaw, heel);
  return withFeet(clip, footTrack([
    [0, L0, R0],
    [0.03, FT(L0[0], L0[1], L0[2], 0.03), R0],
    [0.07, midStep(L0, st, 0.07, 0.6), Rk(-4, 0.04)],
    [0.13, st, Rk(-8, 0.09)],
    [CONTACT_T, st, Rk(-10, 0.12)],                 // down on the back knee, the back foot on its toes
    [0.95, st, Rk(-10, 0.12)],
    [t0, st, Rk(-4, 0.05)],
    ...recoverFeet(st, Rk(-4, 0.05), t0 + 0.05),
  ]));
}

// the cover drive and the flick, as frontShot takes them (ANCHORED_CLIPS: the same with another face)
const COVER = { dir: 28, stride: FT(0.66, 0.3, 42), sweet: [0.78, 0.3, 0.58], axis: [0.15, 1, -0.12], face: [0.72, 0.05, 0.68],
  contactBody: { torso: [38, 8, -18] }, finishBody: { torso: [16, 30, -10] } };
const FLICK = { dir: -42, stride: FT(0.68, 0.08, 22), sweet: [0.8, 0.32, 0.24], axis: [0.15, 1, 0.08], face: [0.45, 0, -0.9],
  contactBody: { torso: [34, 0, -20] }, finishBody: { torso: [14, 4, -10], head: [-4, 34, -4] },
  top: BAT([0.36, 1.48, -0.08], [0.55, -0.6, 0.55]) };
const SHOT_CLIPS = {
  defend: forwardDefence(),
  defendBack: backDefence(),
  straightDrive: frontShot({}),
  coverDrive: frontShot(COVER),
  flick: frontShot(FLICK),
  punch: backShot(PUNCH),
  cut: cutShot(),
  pull: pullShot({}),
  hook: pullShot({ high: true }),
  lofted: frontShot(LOFTED),
  sweep: sweepShot(),
  // The leave: back and across, bat up out of the way, head still and watching the ball through, then the head turns
  // to see it into the keeper's gloves and the batter walks back into the guard.
  leave: (() => {
    const bk = { ...BACKLIFT, ...BACKFOOT };
    // hands up in front of the off shoulder, the blade up and back over it, well clear of the line of the ball
    const up = { ...bk, root: [-0.12, -0.04, 0.06], torso: [8, 2, 0], head: [-8, 80, 0], bat: BAT([0.04, 1.42, 0.44], [0.12, -0.97, 0.2], [0.9, 0.1, 0.4]), poleL: [0.6, -0.2, 0.7], poleR: [-0.5, -0.4, 0.6] };
    const watch = { ...up, torso: [8, 0, 0], head: [-6, 110, 0], bat: BAT([0.04, 1.38, 0.44], [0.12, -0.97, 0.2], [0.9, 0.1, 0.4]) };
    const lower = { ...watch, torso: [16, 4, 0], head: [-10, 80, -4], bat: BAT([0.04, 0.98, 0.3], [0.1, 1, 0]), poleL: [0.8, -0.5, 0.2], poleR: [-0.3, -1, 0.2] };
    const t0 = 1.15;
    const clip = keyed(SHOT_END + 0.15, [[0, BACKLIFT], [0.12, { ...bk, root: [-0.1, -0.04, 0.06], bat: BAT([0.0, 1.36, 0.4], [0.3, -0.93, 0.15], [0.6, 0.1, 0.8]) }],
      [CONTACT_T, up], [0.85, watch],
      // the bat comes down in front through the horizontal (toe towards the bowler), not flipped through the body
      [1.0, { ...watch, torso: [12, 2, 0], head: [-8, 95, -2], bat: BAT([0.12, 1.2, 0.44], [-1, -0.1, -0.1], [0.1, 1, 0.3]), poleL: [0.8, -0.3, 0.4], poleR: [-0.3, -0.9, 0.4] }],
      [t0, lower], ...recoveryKeys(lower, t0)], { spline: true });
    return withFeet(clip, backFeet(BACKFOOT.ftR, BACKFOOT.ftL, { bDown: 0.1, fUp: 0.11, fDown: 0.19, t0 }));
  })(),
};

/**
 * The charge down the pitch to a spinner (a lofted drive "stepping out"): the root stays at the crease and the clip
 * carries the body STEP_OUT m down the pitch (+x) by contact: weight forward and the front foot out, the back foot
 * skipping up behind it, the front foot out again and planted, the swing of the lofted drive on top; then the batter
 * walks on to stand STEP_OUT_END m out, where the sim has him after the shot. The feet are planted between steps.
 */
export const STEP_OUT = 1.15, STEP_OUT_END = 1.9;
function stepOutFrom(lofted) {
  // how far down the pitch the body has come (root x, added to the lofted drive's own weight transfer)
  const sh = [[0, 0], [0.035, 0.12], [0.07, 0.42], [0.125, 0.84], [0.175, 1.08], [CONTACT_T, STEP_OUT], [0.95, STEP_OUT]];
  const shiftAt = monoCurve(sh);
  const stride = FT(0.76 + STEP_OUT, 0.14, 30);
  const L1 = FT(1.0, 0.1, 24), R1 = FT(0.9, -0.04, 12);
  const t0 = 0.95, at = STEP_OUT_END;
  // after the follow-through: the lofted finish carried down the pitch, then the walk on and into the guard there
  const finKey = lofted.sample(t0, emptyPose());
  const fin = { ...finKey, root: [finKey.root[0] + STEP_OUT, finKey.root[1], finKey.root[2]],
    bat: { H: [finKey.bat.H[0] + STEP_OUT, finKey.bat.H[1], finKey.bat.H[2]], T: [finKey.bat.T[0] + STEP_OUT, finKey.bat.T[1], finKey.bat.T[2]], F: finKey.bat.F.slice() } };
  const rec = keyed(SHOT_END + 0.1, [[t0, fin], ...recoveryKeys(fin, t0, { at, dur: 1.1 })], { spline: true });
  const feet = footTrack([
    [0, L0, R0],
    [0.02, FT(L0[0], L0[1], L0[2], 0.03), R0],
    [0.045, midStep(L0, L1, 0.08), FT(R0[0], R0[1], R0[2], 0.02)],              // the front foot out
    [0.07, L1, FT(R0[0], R0[1], 4, 0.04)],                                         // down; the back heel up
    [0.092, L1, midStep(R0, R1, 0.09)],                                            // the back foot skips up behind it
    [0.125, FT(L1[0], L1[1], L1[2], 0.03), R1],
    [0.15, midStep(L1, stride, 0.08), R1],                                         // the front foot out again
    [0.175, stride, FT(R1[0], R1[1], 12, 0.03)],                                   // planted before contact
    [CONTACT_T, stride, FT(R1[0], R1[1], 12, 0.05)],
    [0.3, stride, FT(R1[0], R1[1], 20, 0.07)],
    [0.48, stride, FT(R1[0], R1[1], 28, 0.09)],
    [t0, stride, FT(R1[0], R1[1], 26, 0.08)],
    ...recoverFeet(stride, FT(R1[0], R1[1], 14, 0.03), t0 + 0.05, { first: 'R', at, dur: 1.1 }),
  ]);
  return {
    dur: SHOT_END + 0.1, loop: false, feet, shiftAt,
    sample(t, out) {
      if (t < t0) {
        lofted.sample(t, out);
        const d = shiftAt(t);
        out.root[0] += d;
        if (out.bat) { out.bat.H[0] += d; out.bat.T[0] += d; }
      } else rec.sample(t, out);
      feet.sample(Math.min(t, this.dur), out);
      return out;
    },
  };
}
SHOT_CLIPS.stepOut = stepOutFrom(SHOT_CLIPS.lofted);

/**
 * P3C-2: the strokes the physical launch plays (PhysicalLaunch, physical mode only), the clip each stroke is played
 * with there. The same strokes, the body and the feet as they are, with the face at contact re-authored: turned square
 * to where the stroke sends the ball. An impact keeps the ball's speed along the face (BatImpact), so the face has to
 * point along the change in the ball's velocity, from the one it arrives with to the one the stroke gives it
 * (ShotModel's direction and elevation): a sweep's face fine on the leg side, a punch's and a lofted drive's squarer
 * (the lofted drive's laid back, up at the loft, the hands a little behind the ball), a cut's facing point with the
 * toe down towards gully. The legacy clips stay as they are (the legacy launch, the shadow and the sync modes).
 */
const FACES = {
  punch: { axis: [0.081, 0.988, -0.132], face: [0.969, -0.047, 0.242] },
  lofted: { axis: [-0.3, 0.953, -0.043], face: [0.954, 0.301, 0] },
  sweep: BATS([0.92, 0.18, 0.4], [-0.771, 0.327, -0.547], [0.573, -0.017, -0.819]),
  // the cut: its own swing comes down onto the ball (the face would go across it, not through it), so the swing
  // is re-authored too: the blade comes down on the off side with the toe back towards gully (0.15), then is swept
  // round the hands, out towards point through the ball, the hands within reach (BatSweep.fitAndPlace) all the way
  cut: {
    pre: BAT([0.186, 1.46, 0.381], [0.92, 0.36, 0.157], [-0.024, -0.348, 0.937]),
    contact: BAT([0.206, 1.26, 0.441], [0.72, 0.499, -0.482], [0.573, -0.035, 0.819]),
    thru: BAT([0.166, 1.21, 0.421], [0.41, 0.467, -0.783], [0.823, 0.179, 0.538]),
  },
};
SHOT_CLIPS.punchPhys = backShot({ ...PUNCH, ...FACES.punch });
SHOT_CLIPS.cutPhys = cutShot({ bats: { contact: FACES.cut.contact, thru: FACES.cut.thru }, near: [[0.15, FACES.cut.pre]] });
SHOT_CLIPS.loftedPhys = frontShot({ ...LOFTED, ...FACES.lofted });
SHOT_CLIPS.sweepPhys = sweepShot({ bats: { contact: FACES.sweep } });
SHOT_CLIPS.stepOutPhys = stepOutFrom(SHOT_CLIPS.loftedPhys);
/** The clip a stroke is played with in physical mode (P3C-2), by its legacy clip. */
export const PHYSICAL_CLIPS = { shot_punch: 'shot_punchPhys', shot_cut: 'shot_cutPhys', shot_lofted: 'shot_loftedPhys', shot_sweep: 'shot_sweepPhys', shot_stepOut: 'shot_stepOutPhys' };

/**
 * P3D faces: the cover drive, the flick and the pull with their contact faces anchored, as P3C-2 did for its strokes
 * (PhysicalLaunch with faces: 'anchored', the game's physical mode only). Their legacy faces send the ball 19 to 71
 * degrees off the stroke's own line under BatImpact's law (a cover drive's face 13 degrees too square, a flick's 43 and a
 * pull's 28 too fine); each face here is the median of the faces the stroke's own line needs at its contacts (human and
 * AI batting, both bats): the cover drive's and the flick's with the middle where it was and the blade turned the least
 * about it (0.9 and 4.1 degrees), the pull's with the hands where they were and the blade swung round them, further
 * round towards square leg (the bat lies flat there: a turn about the blade would only tilt the face). The body, the
 * feet and every other key are the stroke's own. The hook keeps its own clip (to be reviewed in motion first).
 */
const ANCHOR_FACES = {
  coverDrive: { axis: [0.133, 0.983, -0.126], face: [0.872, -0.056, 0.487] },
  flick: { axis: [0.081, 0.991, 0.102], face: [0.944, -0.043, -0.327] },
  pull: BAT([-0.226, 1.049, -0.253], [-0.668, -0.115, -0.735], [0.738, 0.026, -0.675]),
};
SHOT_CLIPS.coverDrivePhys = frontShot({ ...COVER, ...ANCHOR_FACES.coverDrive });
SHOT_CLIPS.flickPhys = frontShot({ ...FLICK, ...ANCHOR_FACES.flick });
SHOT_CLIPS.pullPhys = pullShot({ contactBat: ANCHOR_FACES.pull });
/** The clip a stroke is played with in physical mode with its face anchored (P3D faces): P3C-2's, and these three. */
export const ANCHORED_CLIPS = { ...PHYSICAL_CLIPS, shot_coverDrive: 'shot_coverDrivePhys', shot_flick: 'shot_flickPhys', shot_pull: 'shot_pullPhys' };
const STEP_OUTS = ['stepOut', 'stepOutPhys'];

// Played and missed: the bat comes up out of the way (towards point, clear of the helmet), the head turns to look
// back at the keeper, then the batter walks back into the guard. One per stroke, starting from where that stroke is
// when the miss shows (BEATEN_AT clip time into it), on the same planted feet.
export const BEATEN_AT = 0.45;
function beatenFrom(shot) {
  const from = shot.sample(BEATEN_AT, emptyPose());
  const L = from.ftL.slice(), R = from.ftR.slice();
  const fwd = L[0] > 0.4;                       // a front-foot stroke (the front foot well out)
  // the bat comes up out of the way towards point; a stroke that has it over the shoulder already leaves it there
  const over = from.bat.T[1] > from.bat.H[1] + 0.15;
  const up = { ...from, torso: [10, -4, -4], head: [-4, 140, -4], hips: mix3(from.hips, [0, 6, 0], 0.6),
    ...(over ? {} : { bat: BAT([from.root[0] + 0.18, 1.28, 0.44], [-0.2, -0.85, -0.38]), poleL: [0.5, -0.4, 0.7], poleR: [-0.6, -0.6, 0.3] }) };
  const look = { ...up, torso: [12, 4, -4], head: [8, 100, -4] };
  const t0 = 1.05;
  const clip = keyed(SHOT_END + 0.1, [[0, from], [0.32, up], [0.8, look], [t0, look], ...recoveryKeys(look, t0)], { spline: true });
  const feet = footTrack([[0, L, R], [t0, L, R], ...recoverFeet(L, R, t0 + 0.05, { first: 'L' })]);
  return withFeet(clip, feet);
}
/** Which beaten clip follows each stroke. */
export const BEATEN_OF = {};
for (const k of Object.keys(SHOT_CLIPS)) if (k !== 'leave') BEATEN_OF['shot_' + k] = 'beaten_' + k;
// the charge: played and missed well down the pitch (the keeper may stump him): same, from where he got to
function beatenStepOutFrom(shot) {
  const from = shot.sample(BEATEN_AT, emptyPose());
  const L = from.ftL.slice(), R = from.ftR.slice(), at = STEP_OUT_END;
  const up = { ...from, torso: [10, -4, -4], head: [-4, 140, -4],
    bat: BAT([from.root[0] + 0.18, 1.28, 0.44], [-0.2, -0.85, -0.38]), poleL: [0.5, -0.4, 0.7], poleR: [-0.6, -0.6, 0.3] };
  const look = { ...up, torso: [12, 4, -4], head: [8, 100, -4], bat: BAT([from.root[0] + 0.12, 1.0, 0.36], [0.15, 1, 0]), poleL: [0.8, -0.5, 0.2], poleR: [-0.3, -1, 0.2] };
  const t0 = 1.05;
  const clip = keyed(SHOT_END + 0.2, [[0, from], [0.32, up], [0.8, look], [t0, look], ...recoveryKeys(look, t0, { at, dur: 1.1 })], { spline: true });
  return withFeet(clip, footTrack([[0, L, R], [t0, L, R], ...recoverFeet(L, R, t0 + 0.05, { first: 'R', at, dur: 1.1 })]));
}
const BEATEN_CLIPS = {};
for (const k of Object.keys(SHOT_CLIPS)) if (k !== 'leave') BEATEN_CLIPS['beaten_' + k] = STEP_OUTS.includes(k) ? beatenStepOutFrom(SHOT_CLIPS[k]) : beatenFrom(SHOT_CLIPS[k]);
// the generic ones (kept for anything that asks for them by name)
const BEATEN_FRONT = { ftL: FT(0.66, 0.15, 30), ftR: FT(-0.2, 0.05, 15, 0.05), root: [0.3, -0.14, 0.05] };
const BEATEN_BACK = { ...BACKFOOT };
function beatenClip(feet) { return beatenFrom(keyed(1, [[0, { ...STANCE, ...feet, bat: BAT([0.35, 1.0, 0.36], [0.2, 1, 0]) }]])); }

/**
 * How PlayerModel moves a stroke's feet and body onto the ball's line (like DEFENCE_AIM for the blocks): each stepping
 * foot takes shares x, z of the aim offset (at most `max` m), only while it is in the air: on the way out (its first
 * step, `in`) and back again (its recovery step, `out`), so a planted foot never slides; the body (hips) takes
 * `body` shares over the front foot's (or back foot's) window. Worked out from the clips' own foot tracks.
 */
export const ATTACK_AIM = {};
{
  const FRONT_SHOTS = ['straightDrive', 'coverDrive', 'flick', 'lofted', 'sweep', 'stepOut', 'loftedPhys', 'sweepPhys', 'stepOutPhys', 'coverDrivePhys', 'flickPhys'];
  const share = { L: FRONT_SHOTS, R: [] };
  const prof = (clip, front) => {
    const steps = { L: clip.feet.steps('L'), R: clip.feet.steps('R') };
    const feet = {};
    const pick = (side, x, z) => {
      const st = steps[side];
      if (st.length < 2) return;
      const first = st.find(s => s[1] <= CONTACT_T + 1e-6) || null, last = st[st.length - 1];
      if (!first || last === first) return;
      feet[side] = { in: first, out: last, x, z };
    };
    if (front) pick('L', 0.6, 0.8);
    else { pick('R', 0.45, 0.8); pick('L', 0.3, 0.55); }
    const lead = feet[front ? 'L' : 'R'] || Object.values(feet)[0];
    return { feet, max: 0.3, body: [0.35, 0.3], window: lead ? [lead.in[0], lead.in[1], lead.out[0], lead.out[1]] : null };
  };
  for (const [k, clip] of Object.entries(SHOT_CLIPS)) {
    if (k === 'defend' || k === 'defendBack' || k === 'leave' || !clip.feet) continue;
    const p = prof(clip, share.L.includes(k));
    ATTACK_AIM['shot_' + k] = p;
    // its beaten clip: on the same planted feet from the start, back with the recovery step
    const b = BEATEN_CLIPS['beaten_' + k];
    const bp = { feet: {}, max: p.max, body: p.body, window: null };
    for (const [side, f] of Object.entries(p.feet)) {
      const st = b.feet.steps(side), last = st[st.length - 1];
      if (last) bp.feet[side] = { in: [-1, -0.5], out: last, x: f.x, z: f.z };
    }
    const lead = Object.values(bp.feet)[0];
    bp.window = lead ? [-1, -0.5, lead.out[0], lead.out[1]] : null;
    p.beaten = 'beaten_' + k;
    ATTACK_AIM['beaten_' + k] = bp;
  }
}

// ---------------------------------------------------------------- bowling
/**
 * Bowling action, release at RELEASE_T. style: 'fast' | 'medium' | 'offspin' | 'legspin'.
 * Fast bowlers leap higher, arch the back and follow through hard; spinners stay upright
 * with a shorter gather and flick the wrist at release (opposite directions for off/leg spin).
 */
function deliverClip(style) {
  const fast = style === 'fast', spin = style === 'offspin' || style === 'legspin';
  const leap = fast ? 0.26 : spin ? 0.07 : 0.17;
  const arch = fast ? -22 : spin ? -4 : -12;
  const follow = fast ? 58 : spin ? 30 : 45;
  const wrist = style === 'offspin' ? 70 : style === 'legspin' ? -75 : 0;
  const armBack = spin ? 70 : 92;
  return keyed(1.15, [
    [0, { thighL: [-50, 0, 0], shinL: [70, 0, 0], thighR: [20, 0, 0], shinR: [60, 0, 0], armL: [-40, 0, 20], armR: [-30, 0, -15], foreR: [-60, 0, 0], torso: [10, 0, 0], root: [0, leap * 0.5, 0], ballHand: 'R' }],
    [0.18, { thighL: [-55, 0, 4], shinL: [80, 0, 0], thighR: [15, 0, -4], shinR: [45, 0, 0], armL: [-172, 0, 12], foreL: [-12, 0, 0], armR: [40, 0, -22], foreR: [-35, 0, 0], handR: [-30, 0, 0],
      torso: [arch * 0.5, 72, 0], head: [-4, -68, 0], root: [0, leap, 0], ballHand: 'R' }],
    [0.32, { thighL: [-46, 0, 2], shinL: [10, 0, 0], thighR: [24, 0, -6], shinR: [38, 0, 0], armL: [-128, 0, 30], foreL: [-22, 0, 0], armR: [armBack, 0, -12], foreR: [-6, 0, 0], handR: [-20, 0, 0],
      torso: [arch, 56, 0], head: [-8, -52, 0], root: [0, -0.02, 0], ballHand: 'R' }],
    [0.42, { thighL: [-42, 0, 0], shinL: [4, 0, 0], thighR: [36, 0, 0], shinR: [52, 0, 0], armL: [-22, 0, 42], foreL: [-65, 0, 0], armR: [190, 0, -5], foreR: [0, 0, 0], handR: [spin ? 25 : 40, wrist, 0],
      torso: [16, 6, 0], head: [6, 0, 0], root: [0, -0.05, 0] }],
    [0.64, { thighL: [-30, 0, 0], shinL: [22, 0, 0], thighR: [-34, 0, 0], shinR: [86, 0, 0], armL: [34, 0, 30], foreL: [-62, 0, 0], armR: [302, 0, 22], foreR: [-22, 0, 0], handR: [10, wrist * 0.5, 0],
      torso: [follow, -28, 0], head: [-24, 16, 0], root: [0, -0.11, 0] }],
    [1.15, { thighL: [-14, 0, 0], shinL: [22, 0, 0], thighR: [-8, 0, 0], shinR: [22, 0, 0], armL: [10, 0, 15], foreL: [-32, 0, 0], armR: [340, 0, -10], foreR: [-22, 0, 0],
      torso: [follow * 0.4, -10, 0], root: [0, -0.04, 0] }],
  ]);
}
export const RELEASE_T = 0.42;

// ---------------------------------------------------------------- fielding / keeping
const READY = { thighL: [-35, 0, 12], shinL: [55, 0, 0], thighR: [-35, 0, -12], shinR: [55, 0, 0], torso: [35, 0, 0], head: [-30, 0, 0], armL: [-45, 0, 12], foreL: [-30, 0, 0], armR: [-45, 0, -12], foreR: [-30, 0, 0], root: [0, -0.18, 0] };
const CROUCH = { thighL: [-100, 0, 22], shinL: [125, 0, 0], thighR: [-100, 0, -22], shinR: [125, 0, 0], torso: [38, 0, 0], head: [-36, 0, 0], armL: [-55, 0, 8], foreL: [-25, 0, 0], armR: [-55, 0, -8], foreR: [-25, 0, 0], root: [0, -0.5, 0.05] };

/** Side dive: s = +1 to the character's left (+x), -1 to the right. The body rolls flat towards the ball. */
function diveClip(s) {
  return keyed(1.5, [
    [0, { ...READY }],
    [0.12, { rootRot: [0, 0, -s * 28], root: [s * 0.25, -0.2, 0], torso: [18, 0, 0], head: [-20, 0, 0],
      armL: [-140, 0, 12], armR: [-140, 0, -12], foreL: [-15, 0, 0], foreR: [-15, 0, 0],
      thighL: [-40, 0, 10], shinL: [50, 0, 0], thighR: [-10, 0, -10], shinR: [30, 0, 0] }],
    [0.32, { rootRot: [0, 0, -s * 82], root: [s * 0.85, -0.78, 0], torso: [4, 0, 0], head: [-12, 0, 0],
      armL: [-172, 0, 10], armR: [-172, 0, -10], foreL: [-5, 0, 0], foreR: [-5, 0, 0],
      thighL: [-6, 0, 8], shinL: [12, 0, 0], thighR: [8, 0, -8], shinR: [16, 0, 0] }],
    [0.62, { rootRot: [0, 0, -s * 84], root: [s * 0.95, -0.8, 0], torso: [6, 0, 0], head: [-15, 0, 0],
      armL: [-150, 0, 14], armR: [-160, 0, -10], foreL: [-30, 0, 0], foreR: [-20, 0, 0],
      thighL: [-12, 0, 8], shinL: [25, 0, 0], thighR: [4, 0, -8], shinR: [30, 0, 0], ballHand: 'R' }],
    [1.05, { rootRot: [0, 0, -s * 32], root: [s * 0.72, -0.46, 0], torso: [30, 0, 0], head: [-15, 0, 0],
      armL: [-40, 0, 14], armR: [-60, 0, -20], foreL: [-30, 0, 0], foreR: [-80, 0, 0],
      thighL: [-82, 0, 10], shinL: [100, 0, 0], thighR: [-20, 0, -10], shinR: [92, 0, 0], ballHand: 'R' }],
    [1.5, { root: [s * 0.6, -0.04, 0], torso: [10, 0, 0], armR: [15, 0, -40], foreR: [-95, 0, 0], armL: [-60, 0, 24], foreL: [-30, 0, 0], ballHand: 'R' }],
  ]);
}

/** When the hands meet the ball in each taking clip (s from the clip start). */
export const TAKE_CT = { takeHigh: 0.22, takeChest: 0.2, takeLow: 0.24, takePickup: 0.28, takeBarrier: 0.24, takeDiveL: 0.32, takeDiveR: 0.32 };

// The umpire's legs while signalling: knees a little bent, as he stands.
const UMP_LEGS = { thighL: [-6, 0, 6], thighR: [-6, 0, -6], shinL: [10, 0, 0], shinR: [10, 0, 0] };
const umpLegs = p => { for (const [k, v] of Object.entries(UMP_LEGS)) p[k] = v.slice(); };

const CLIPS = {
  idle: proc(3, (t, p) => {
    p.torso = [2 + S(t * 2) * 1.2, 0, 0];
    p.armL = [4, 0, 8 + S(t * 2) * 1.5]; p.armR = [4, 0, -8 - S(t * 2) * 1.5];
    p.thighL = [0, 0, 4]; p.thighR = [0, 0, -4];
  }),
  // Waiting: taps the bat on the crease (the toe comes up off the grass and back down, the hands barely move),
  // breathes and settles the weight; head still, eyes on the bowler.
  stance: proc(TAP.period, (t, p) => {
    const k = copyPose(emptyPose(), Object.assign(base(), GUARD));
    Object.assign(p, k);
    const u = tapLift(t), lift = u * TAP.lift;
    const B = GUARD.bat;
    p.bat = {
      H: [B.H[0] + u * 0.01, B.H[1] + lift * 0.3, B.H[2]],
      T: [B.T[0] - lift * 0.35, B.T[1] + lift, B.T[2] - lift * 0.1],
      F: B.F.slice(),
    };
    p.root = [GUARD.root[0] + S(t * 1.3) * 0.008, GUARD.root[1] + S(t * 2.6) * 0.004 - u * 0.006, GUARD.root[2]];
    p.torso = [GUARD.torso[0] + S(t * 2.6) * 0.8 + u * 1.5, GUARD.torso[1], GUARD.torso[2]];
  }),
  // The pick-up as the bowler arrives: from the tapping stance up to the raised bat (held until release).
  trigger: keyed(0.75, [[0, GUARD], [0.42, RAISED], [0.75, RAISED]]),
  // After release: from the raised bat up into the backlift for the shot.
  backlift: keyed(0.4, [[0, RAISED], [0.35, BACKLIFT]]),
  waitBat: proc(3, (t, p) => {
    p.armR = [-20, 0, -10]; p.foreR = [-40, 0, 0];
    p.bat = { H: [-0.25, 0.8, 0.3], T: [-0.3, 0.05, 0.42], F: [0, 0, 1] };
    p.torso = [4, 0, 0]; p.head = [0, S(t) * 10, 0];
    p.thighL = [0, 0, 5]; p.thighR = [0, 0, -5];
  }),
  backUp: proc(1, (t, p) => {
    walkPose(t, p, 0.9);
    p.bat = { H: [-0.25, 0.85, 0.3], T: [-0.3, 0.1, 0.5], F: [0, 0, 1] };
  }),
  runBat: proc(0.6, (t, p) => runPose(t, p, { period: 0.6, carryBat: true })),
  run: proc(0.62, (t, p) => runPose(t, p, { period: 0.62 })),
  runBall: proc(0.6, (t, p) => runPose(t, p, { period: 0.6, ball: true })),
  jog: proc(0.8, (t, p) => runPose(t, p, { period: 0.8, amp: 0.55 })),
  walk: proc(1, (t, p) => walkPose(t, p)),
  walkOff: proc(1.3, (t, p) => {
    walkPose(t, p, 1.3); p.head = [25, 0, 0]; p.torso = [8, 0, 0];
    p.armR = [-10, 0, -10]; p.foreR = [-20, 0, 0];
    p.bat = { H: [-0.25, 0.75, 0.15], T: [-0.3, 0.02, 0.2], F: [0, 0, 1] };
  }),
  // Batter diving for the crease: launch, full-length slide with the bat stretched out and grounded ahead,
  // then back up. (Character space: +z is the way they run; the bat isn't turned by the body roll.)
  diveBat: keyed(1.35, [
    [0, { thighL: [-40, 0, 3], thighR: [30, 0, -3], shinL: [40, 0, 0], shinR: [60, 0, 0], torso: [16, 0, 0], armR: [-60, 0, -12], foreR: [-40, 0, 0],
      bat: { H: [-0.2, 0.95, 0.5], T: [-0.22, 0.75, 1.3], F: [-1, 0, 0] } }],
    [0.16, { rootRot: [42, 0, 0], root: [0, -0.3, 0.3], torso: [14, 0, 0], head: [-30, 0, 0], armR: [-120, 0, -12], armL: [-110, 0, 14], foreR: [-15, 0, 0], foreL: [-20, 0, 0],
      thighL: [10, 0, 4], thighR: [24, 0, -4], shinL: [30, 0, 0], shinR: [40, 0, 0], bat: { H: [-0.15, 0.6, 1.0], T: [-0.12, 0.3, 1.8], F: [0, 1, 0] } }],
    [0.34, { rootRot: [80, 0, 0], root: [0, -0.74, 0.45], torso: [4, 0, 0], head: [-58, 0, 0], armR: [-168, 0, -10], armL: [-162, 0, 14], foreR: [-4, 0, 0], foreL: [-6, 0, 0],
      thighL: [8, 0, 5], thighR: [16, 0, -5], shinL: [18, 0, 0], shinR: [26, 0, 0], bat: { H: [-0.12, 0.26, 1.2], T: [-0.08, 0.04, 2.02], F: [0, 1, 0] } }],
    [0.85, { rootRot: [82, 0, 0], root: [0, -0.76, 0.45], torso: [2, 0, 0], head: [-50, 0, 0], armR: [-170, 0, -10], armL: [-165, 0, 14], foreR: [-4, 0, 0], foreL: [-6, 0, 0],
      thighL: [6, 0, 5], thighR: [12, 0, -5], shinL: [14, 0, 0], shinR: [20, 0, 0], bat: { H: [-0.12, 0.24, 1.22], T: [-0.08, 0.03, 2.04], F: [0, 1, 0] } }],
    [1.1, { rootRot: [35, 0, 0], root: [0, -0.48, 0.5], torso: [10, 0, 0], head: [-20, 0, 0], armR: [-60, 0, -14], armL: [-50, 0, 18], foreR: [-30, 0, 0], foreL: [-40, 0, 0],
      thighL: [-85, 0, 8], shinL: [100, 0, 0], thighR: [-5, 0, -8], shinR: [95, 0, 0], bat: { H: [-0.2, 0.6, 0.7], T: [-0.15, 0.08, 1.4], F: [-1, 0, 0] } }],
    [1.35, { torso: [4, 0, 0], armR: [-20, 0, -10], foreR: [-40, 0, 0], thighL: [-6, 0, 4], thighR: [-6, 0, -4], shinL: [10, 0, 0], shinR: [10, 0, 0],
      bat: { H: [-0.25, 0.8, 0.3], T: [-0.3, 0.05, 0.42], F: [0, 0, 1] } }],
  ]),
  celebrateBat: proc(1, (t, p) => {
    p.armR = [-170, 0, -15]; p.foreR = [-5, 0, 0]; p.armL = [-150 + S(t * 6) * 10, 0, 20];
    p.bat = { H: [-0.2, 2.0, 0.1], T: [-0.25, 2.85, 0.1], F: [0, 0, 1] };
    p.root = [0, Math.max(0, S(t * 5)) * 0.08, 0];
  }),
  deliverFast: deliverClip('fast'),
  deliverMedium: deliverClip('medium'),
  deliverPace: deliverClip('medium'),
  deliverOffSpin: deliverClip('offspin'),
  deliverLegSpin: deliverClip('legspin'),
  deliverSpin: deliverClip('offspin'),
  // batter after playing and missing: bat up, looks back at the keeper
  beaten: beatenClip(BEATEN_BACK),
  beatenFront: beatenClip(BEATEN_FRONT),
  beatenBack: beatenClip(BEATEN_BACK),
  // keeper whips the bails off
  stump: keyed(1.4, [
    [0, { ...CROUCH, armL: [-70, 0, 10], armR: [-70, 0, -10], foreL: [-50, 0, 0], foreR: [-50, 0, 0] }],
    [0.16, { thighL: [-70, 0, 14], shinL: [80, 0, 0], thighR: [-10, 0, -14], shinR: [60, 0, 0], torso: [52, 0, 0], head: [-34, 0, 0], armL: [-95, 0, 6], armR: [-95, 0, -6], foreL: [-10, 0, 0], foreR: [-10, 0, 0], handL: [30, 0, 0], handR: [30, 0, 0], root: [0, -0.32, 0.3] }],
    [0.4, { thighL: [-60, 0, 14], shinL: [70, 0, 0], thighR: [-10, 0, -14], shinR: [55, 0, 0], torso: [40, 0, 0], head: [-20, 0, 0], armL: [-150, 0, 20], armR: [-150, 0, -20], foreL: [-10, 0, 0], foreR: [-10, 0, 0], root: [0, -0.22, 0.25] }],
    [1.4, { torso: [8, 0, 0], armL: [-160, 0, 24], armR: [-160, 0, -24], root: [0, 0, 0.2] }],
  ]),
  // ground fielding: long barrier on one knee
  stop: keyed(0.8, [
    [0, { ...READY }],
    [0.22, { thighL: [-85, 0, 10], shinL: [88, 0, 0], thighR: [30, 0, -18], shinR: [112, 0, 0], torso: [55, 0, 0], head: [-40, 0, 0], armL: [-60, 0, 10], armR: [-60, 0, -10], foreL: [-10, 0, 0], foreR: [-10, 0, 0], root: [0, -0.42, 0] }],
    [0.8, { thighL: [-60, 0, 10], shinL: [70, 0, 0], thighR: [-10, 0, -10], shinR: [50, 0, 0], torso: [25, 0, 0], armR: [-40, 0, -20], foreR: [-60, 0, 0], root: [0, -0.15, 0], ballHand: 'R' }],
  ]),
  ready: proc(1.6, (t, p) => { Object.assign(p, copyPose(emptyPose(), Object.assign(base(), READY))); p.root = [0, -0.18 + S(t * 4) * 0.01, 0]; }),
  standField: proc(3, (t, p) => { p.armL = [-10, 0, 12]; p.armR = [-10, 0, -12]; p.foreL = [-40, 0, 0]; p.foreR = [-40, 0, 0]; p.torso = [6, 0, 0]; }),
  crouch: keyed(1, [[0, CROUCH], [1, CROUCH]], { loop: true }),
  collect: keyed(0.6, [[0, { ...READY, armL: [-70, 0, 10], armR: [-70, 0, -10], foreL: [-60, 0, 0], foreR: [-60, 0, 0], root: [0, -0.12, 0] }], [0.6, { armL: [-60, 0, 10], armR: [-60, 0, -10], foreL: [-70, 0, 0], foreR: [-70, 0, 0], torso: [10, 0, 0], ballHand: 'R' }]]),
  catch: keyed(1.2, [
    [0, { ...READY }],
    [0.2, { armL: [-150, 0, 12], armR: [-150, 0, -12], foreL: [-20, 0, 0], foreR: [-20, 0, 0], torso: [-6, 0, 0], head: [-20, 0, 0] }],
    [0.5, { armL: [-90, 0, 10], armR: [-90, 0, -10], foreL: [-80, 0, 0], foreR: [-80, 0, 0], torso: [14, 0, 0], ballHand: 'R' }],
    [1.2, { armL: [-30, 0, 10], armR: [-30, 0, -10], foreL: [-60, 0, 0], foreR: [-60, 0, 0], ballHand: 'R' }],
  ]),
  dive: keyed(1.4, [
    [0, { ...READY }],
    [0.25, { rootRot: [0, 0, 70], root: [0.6, -0.5, 0], armL: [-160, 0, 20], armR: [-160, 0, -20], thighL: [-10, 0, 10], thighR: [20, 0, -10], torso: [10, 0, 0] }],
    [0.6, { rootRot: [0, 0, 84], root: [0.9, -0.82, 0], armL: [-175, 0, 15], armR: [-170, 0, -15], thighL: [-10, 0, 10], thighR: [10, 0, -10], ballHand: 'R' }],
    [1.4, { rootRot: [0, 0, 40], root: [0.6, -0.45, 0], armL: [-60, 0, 30], armR: [-60, 0, -30], thighL: [-50, 0, 10], shinL: [80, 0, 0], ballHand: 'R' }],
  ]),
  // ---- taking the ball. Each starts a moment before the ball arrives; the hands meet it at TAKE_CT[clip].
  // high catch: up on the toes, hands together above the head, then brought down into the chest
  takeHigh: keyed(1.3, [
    [0, { ...READY }],
    [0.22, { thighL: [-12, 0, 8], shinL: [20, 0, 0], thighR: [-12, 0, -8], shinR: [20, 0, 0], torso: [-4, 0, 0], head: [-38, 0, 0],
      armL: [-168, 0, 14], armR: [-168, 0, -14], foreL: [-18, 0, 0], foreR: [-18, 0, 0], handL: [20, 0, 0], handR: [20, 0, 0], root: [0, 0.03, 0] }],
    [0.45, { thighL: [-25, 0, 8], shinL: [40, 0, 0], thighR: [-25, 0, -8], shinR: [40, 0, 0], torso: [10, 0, 0], head: [-10, 0, 0],
      armL: [-95, 0, 18], armR: [-95, 0, -18], foreL: [-85, 0, 0], foreR: [-85, 0, 0], root: [0, -0.08, 0], ballHand: 'R' }],
    [1.3, { torso: [6, 0, 0], armL: [-40, 0, 14], foreL: [-60, 0, 0], armR: [-60, 0, -18], foreR: [-75, 0, 0], ballHand: 'R' }],
  ]),
  // chest-high catch: hands cupped together in front of the chest, then cradled into the body
  takeChest: keyed(1.2, [
    [0, { ...READY }],
    [0.2, { thighL: [-30, 0, 10], shinL: [45, 0, 0], thighR: [-30, 0, -10], shinR: [45, 0, 0], torso: [18, 0, 0], head: [-22, 0, 0],
      armL: [-72, 0, -8], armR: [-72, 0, 8], foreL: [-38, 0, 0], foreR: [-38, 0, 0], handL: [-20, 0, 0], handR: [-20, 0, 0], root: [0, -0.12, 0] }],
    [0.42, { thighL: [-22, 0, 8], shinL: [35, 0, 0], thighR: [-22, 0, -8], shinR: [35, 0, 0], torso: [12, 0, 0], head: [-12, 0, 0],
      armL: [-40, 0, 10], armR: [-40, 0, -10], foreL: [-105, 0, 0], foreR: [-105, 0, 0], root: [0, -0.08, 0], ballHand: 'R' }],
    [1.2, { torso: [6, 0, 0], armL: [-35, 0, 12], foreL: [-70, 0, 0], armR: [-55, 0, -16], foreR: [-80, 0, 0], ballHand: 'R' }],
  ]),
  // low catch: down on bent knees, fingers pointing at the grass, then up with the ball
  takeLow: keyed(1.3, [
    [0, { ...READY }],
    [0.24, { thighL: [-82, 0, 14], shinL: [108, 0, 0], thighR: [-58, 0, -14], shinR: [98, 0, 0], torso: [55, 0, 0], head: [-48, 0, 0],
      armL: [-58, 0, 6], armR: [-58, 0, -6], foreL: [-6, 0, 0], foreR: [-6, 0, 0], handL: [-25, 0, 0], handR: [-25, 0, 0], root: [0, -0.42, 0.05] }],
    [0.62, { thighL: [-40, 0, 10], shinL: [60, 0, 0], thighR: [-30, 0, -10], shinR: [45, 0, 0], torso: [25, 0, 0], head: [-20, 0, 0],
      armL: [-40, 0, 10], armR: [-45, 0, -10], foreL: [-75, 0, 0], foreR: [-85, 0, 0], root: [0, -0.16, 0], ballHand: 'R' }],
    [1.3, { torso: [6, 0, 0], armL: [-35, 0, 12], foreL: [-70, 0, 0], armR: [-55, 0, -16], foreR: [-80, 0, 0], ballHand: 'R' }],
  ]),
  // ground ball: bend low over it with both hands down, gather, straighten and bring it up by the ear to throw
  takePickup: keyed(0.95, [
    [0, { thighL: [-30, 0, 6], shinL: [50, 0, 0], thighR: [20, 0, -6], shinR: [40, 0, 0], torso: [25, 0, 0], head: [-20, 0, 0],
      armL: [20, 0, 10], foreL: [-70, 0, 0], armR: [-30, 0, -10], foreR: [-70, 0, 0] }],
    [0.28, { thighL: [-88, 0, 10], shinL: [100, 0, 0], thighR: [-22, 0, -12], shinR: [78, 0, 0], torso: [72, 0, 0], head: [-52, 0, 0],
      armR: [-78, 0, -8], foreR: [-4, 0, 0], armL: [-66, 0, 10], foreL: [-10, 0, 0], handR: [-30, 0, 0], handL: [-30, 0, 0], root: [0, -0.4, 0.1] }],
    [0.55, { thighL: [-45, 0, 8], shinL: [62, 0, 0], thighR: [-15, 0, -8], shinR: [36, 0, 0], torso: [36, 0, 0], head: [-22, 0, 0],
      armR: [-30, 0, -30], foreR: [-75, 0, 0], armL: [-35, 0, 15], foreL: [-45, 0, 0], root: [0, -0.15, 0], ballHand: 'R' }],
    [0.95, { torso: [12, 0, 0], thighL: [-14, 0, 6], shinL: [20, 0, 0], thighR: [-10, 0, -6], shinR: [16, 0, 0],
      armR: [20, 0, -42], foreR: [-95, 0, 0], armL: [-62, 0, 24], foreL: [-30, 0, 0], ballHand: 'R' }],
  ]),
  // a hard ball straight at the fielder: long barrier (down on one knee behind the hands), then up to throw
  takeBarrier: keyed(1.1, [
    [0, { ...READY }],
    [0.24, { thighL: [-86, 0, 10], shinL: [90, 0, 0], thighR: [28, 0, -18], shinR: [112, 0, 0], torso: [52, 0, 0], head: [-42, 0, 0],
      armL: [-64, 0, 8], armR: [-64, 0, -8], foreL: [-12, 0, 0], foreR: [-12, 0, 0], handL: [-20, 0, 0], handR: [-20, 0, 0], root: [0, -0.44, 0] }],
    [0.62, { thighL: [-60, 0, 10], shinL: [72, 0, 0], thighR: [-10, 0, -10], shinR: [52, 0, 0], torso: [26, 0, 0], head: [-15, 0, 0],
      armR: [-38, 0, -22], foreR: [-70, 0, 0], armL: [-40, 0, 12], foreL: [-45, 0, 0], root: [0, -0.16, 0], ballHand: 'R' }],
    [1.1, { torso: [10, 0, 0], armR: [15, 0, -40], foreR: [-95, 0, 0], armL: [-60, 0, 24], foreL: [-30, 0, 0], ballHand: 'R' }],
  ]),
  // full-length dive to the fielder's left / right (s), arms stretched to the ball, then up onto a knee and on their feet
  takeDiveL: diveClip(1),
  takeDiveR: diveClip(-1),
  pickup: keyed(0.7, [
    [0, { ...READY }],
    [0.25, { torso: [70, 0, 0], head: [-40, 0, 0], armR: [-80, 0, -10], foreR: [-10, 0, 0], armL: [-60, 0, 10], thighL: [-60, 0, 10], shinL: [80, 0, 0], thighR: [-20, 0, -10], shinR: [40, 0, 0], root: [0, -0.3, 0] }],
    [0.7, { torso: [20, 0, 0], armR: [-40, 0, -20], foreR: [-60, 0, 0], ballHand: 'R' }],
  ]),
  throw: keyed(0.9, [
    [0, { armR: [-40, 0, -20], foreR: [-60, 0, 0], ballHand: 'R' }],
    [0.15, { armR: [60, 0, -70], foreR: [-80, 0, 0], armL: [-80, 0, 40], torso: [-10, 70, 0], head: [0, -60, 0], thighL: [-30, 0, 0], ballHand: 'R' }],
    [0.3, { armR: [-140, 0, -40], foreR: [-10, 0, 0], armL: [20, 0, 20], torso: [25, -20, 0], head: [0, 0, 0], thighL: [-30, 0, 0], thighR: [20, 0, 0] }],
    [0.9, { armR: [-30, 0, -10], foreR: [-30, 0, 0], torso: [10, 0, 0] }],
  ]),
  // bowler after a wicket: arms out wide, running off ("aeroplane")
  celebrateBowler: proc(0.62, (t, p) => {
    runPose(t, p, { period: 0.62, amp: 0.7 });
    p.armL = [-10, 0, 95 + Math.sin(t * 5) * 6]; p.armR = [-10, 0, -95 - Math.sin(t * 5) * 6];
    p.foreL = [-8, 0, 0]; p.foreR = [-8, 0, 0];
    p.torso = [14, 0, Math.sin(t * 2.4) * 12]; p.head = [-12, 0, 0];
  }),
  celebrate: proc(1, (t, p) => {
    const j = Math.max(0, S(t * 6));
    p.armL = [-165, 0, 25 + S(t * 6) * 8]; p.armR = [-165, 0, -25 - S(t * 6) * 8];
    p.foreL = [-10, 0, 0]; p.foreR = [-10, 0, 0];
    p.root = [0, j * 0.18, 0];
    p.thighL = [-20 * j, 0, 5]; p.thighR = [-20 * j, 0, -5]; p.shinL = [35 * j, 0, 0]; p.shinR = [35 * j, 0, 0];
  }),
  // an appeal to the umpire (bowler, keeper): arms flung up, leaning in, head up; lowered again by the end
  appeal: keyed(1.6, [
    [0, { armL: [-60, 0, 20], armR: [-70, 0, -20], foreL: [-40, 0, 0], foreR: [-40, 0, 0] }],
    [0.18, { armL: [-150, 0, 30], armR: [-163, 0, -20], foreL: [-22, 0, 0], foreR: [-10, 0, 0], torso: [-6, 0, 0], head: [-22, 0, 0], thighL: [-18, 0, 10], shinL: [24, 0, 0], thighR: [-8, 0, -10], shinR: [12, 0, 0], root: [0, -0.04, 0] }],
    [0.95, { armL: [-140, 0, 34], armR: [-170, 0, -16], foreL: [-30, 0, 0], foreR: [-6, 0, 0], torso: [-2, 0, 0], head: [-18, 0, 0], thighL: [-14, 0, 10], shinL: [18, 0, 0], thighR: [-6, 0, -10], shinR: [10, 0, 0], root: [0, -0.03, 0] }],
    [1.6, { armL: [-25, 0, 14], armR: [-35, 0, -14], foreL: [-45, 0, 0], foreR: [-45, 0, 0], torso: [8, 0, 0], head: [-4, 0, 0] }],
  ]),
  dejected: proc(2, (t, p) => { p.head = [30, 0, 0]; p.torso = [10, 0, 0]; p.armL = [-20, 0, 30]; p.armR = [-20, 0, -30]; p.foreL = [-120, 0, 0]; p.foreR = [-120, 0, 0]; }),
  // Umpire
  umpire: proc(4, (t, p) => {
    p.armL = [20, 0, 6]; p.armR = [20, 0, -6]; p.foreL = [-80, 0, -30]; p.foreR = [-80, 0, 30];
    p.torso = [12 + S(t) * 1, 0, 0]; p.head = [-10, 0, 0];
    p.thighL = [-12, 0, 8]; p.thighR = [-12, 0, -8]; p.shinL = [22, 0, 0]; p.shinR = [22, 0, 0]; p.root = [0, -0.04, 0];
  }),
  // Signals: legs a touch bent like the stance, the arm up in 0.3 s and held. Each lasts at least as long as
  // UmpireSignals.SIGNAL_DUR gives it.
  // OUT: the forearm raised in front of the face, finger up (the arm bent, unlike a bye's straight arm)
  sig_out: keyed(2.5, [
    [0, { ...UMP_LEGS }],
    [0.32, { ...UMP_LEGS, armR: [-140, 0, -12], foreR: [-34, 0, 0], head: [-6, 0, 0], torso: [-2, 0, 0], point: 1 }],
    [2.5, { ...UMP_LEGS, armR: [-143, 0, -12], foreR: [-30, 0, 0], head: [-6, 0, 0], torso: [-2, 0, 0], point: 1 }],
  ]),
  // FOUR: the arm waved to and fro across the chest
  sig_four: proc(2.5, (t, p) => {
    umpLegs(p);
    const up = Math.min(1, t / 0.25);
    p.armR = [-88 * up, S(t * 7.5) * 48 * up, -8]; p.foreR = [-8, 0, 0];
    p.torso = [2, S(t * 7.5) * 6 * up, 0];
  }, false),
  sig_six: keyed(2.5, [[0, { ...UMP_LEGS }], [0.3, { ...UMP_LEGS, armL: [-176, 0, 9], armR: [-176, 0, -9], foreL: [0, 0, 0], foreR: [0, 0, 0], head: [-8, 0, 0] }], [2.5, { ...UMP_LEGS, armL: [-176, 0, 9], armR: [-176, 0, -9], head: [-8, 0, 0] }]]),
  sig_wide: keyed(2.5, [[0, { ...UMP_LEGS }], [0.3, { ...UMP_LEGS, armL: [0, 0, 90], armR: [0, 0, -90], foreL: [0, 0, 0], foreR: [0, 0, 0] }], [2.5, { ...UMP_LEGS, armL: [0, 0, 90], armR: [0, 0, -90] }]]),
  sig_noball: keyed(2.5, [[0, { ...UMP_LEGS }], [0.3, { ...UMP_LEGS, armR: [0, 0, -90], foreR: [0, 0, 0], head: [0, -14, 0] }], [2.5, { ...UMP_LEGS, armR: [0, 0, -90], head: [0, -14, 0] }]]),
  // NOT OUT: a shake of the head, hands folded in front
  sig_notout: proc(2.5, (t, p) => {
    p.armL = [-30, 0, 8]; p.armR = [-30, 0, -8]; p.foreL = [-75, 0, -25]; p.foreR = [-75, 0, 25];
    p.torso = [8, 0, 0];
    p.head = [-6, t < 1.4 ? Math.sin(t * 13) * 28 * (1 - t / 1.4) : 0, 0];
    p.thighL = [-10, 0, 8]; p.thighR = [-10, 0, -8]; p.shinL = [18, 0, 0]; p.shinR = [18, 0, 0];
  }, false),
  // BYE: an open hand raised straight above the head
  sig_bye: keyed(2.5, [[0, { ...UMP_LEGS }], [0.3, { ...UMP_LEGS, armR: [-168, 0, -4], foreR: [0, 0, 0] }], [2.5, { ...UMP_LEGS, armR: [-168, 0, -4] }]]),
  // LEG BYE: the right knee raised and touched with the right hand
  sig_legbye: keyed(2.5, [
    [0, { ...UMP_LEGS }],
    [0.35, { thighL: [-6, 0, 6], shinL: [10, 0, 0], thighR: [-72, 0, -6], shinR: [78, 0, 0], footR: [10, 0, 0], armR: [-22, 0, -8], foreR: [-48, 0, 0], torso: [14, 0, 0], head: [-6, 0, 0], armL: [-12, 0, 16] }],
    [1.5, { thighL: [-6, 0, 6], shinL: [10, 0, 0], thighR: [-70, 0, -6], shinR: [76, 0, 0], footR: [10, 0, 0], armR: [-20, 0, -8], foreR: [-46, 0, 0], torso: [14, 0, 0], head: [-6, 0, 0], armL: [-12, 0, 16] }],
    [1.85, { ...UMP_LEGS }],
    [2.5, { ...UMP_LEGS }],
  ]),
  // FREE HIT: a raised hand circled above the head
  sig_freehit: proc(2.5, (t, p) => {
    umpLegs(p);
    const up = Math.min(1, t / 0.3), w = t * 8;
    p.armR = [-150 * up + S(w) * 14 * up, C(w) * 16 * up, -12]; p.foreR = [-28 * up, 0, 0];
    p.head = [-8, 0, 0];
  }, false),
};
for (const [k, v] of Object.entries(SHOT_CLIPS)) CLIPS['shot_' + k] = v;
Object.assign(CLIPS, BEATEN_CLIPS);

// ---------------------------------------------------------------- between deliveries
// Small routines for the gap between balls (see BreakDirector). Hands that come off the bat or go to the helmet,
// the gloves or the hips use hand IK targets (root space: +x the player's left, +z forward), weighted so they
// travel smoothly to and from where the arm or the bat would put them.

// The batter at ease: the bat in the bottom (right) hand in front of him, blade down and the toe just off the grass,
// the top hand on the handle (ikLw 0) until it's needed.
const EASE_BAT = BAT([-0.12, 1.01, 0.1], [0.02, 0.97, -0.24], [0, 0.25, 1]);
const EASE_BAT_UP = BAT([-0.13, 1.1, 0.17], [0.05, 0.9, -0.42], [0, 0.4, 1]);
const EASE = { bat: EASE_BAT, ikL: [0.2, 0.92, 0.08], ikLw: 0, torso: [5, 0, 0], head: [0, 0, 0], thighL: [-3, 0, 4], thighR: [3, 0, -4] };
const GLOVE = (x, y, z, o = {}) => ({ ...EASE, bat: EASE_BAT_UP, ikL: [x, y, z], ikLw: 1, torso: [10, -8, 0], head: [34, -14, 0], ...o });
const HELMET = (x, y, z, o = {}) => ({ ...EASE, ikL: [x, y, z], ikLw: 1, poleL: [0.9, -0.4, 0.5], torso: [3, 4, 0], head: [-6, 6, 0], ...o });
// Gardening: bent over the bat, tapping down a spot on the pitch in front of him with the toe of the blade.
const TAP_BAT = (lift = 0) => BAT([-0.02, 0.86 + lift, 0.36], [0.0, 0.88, -0.47], [0, 0.47, 0.88]);
const TAP_DOWN = { legIK: 1, ftL: FT(0.13, 0.02, 10), ftR: FT(-0.13, -0.02, -10), root: [0, -0.15, -0.04], torso: [40, 0, 0], head: [30, 0, 0], bat: TAP_BAT() };
const TAP_UP = { ...TAP_DOWN, bat: TAP_BAT(0.07), torso: [38, 0, 0] };
// Talking: an open right hand moving with the words, the left hand on the hip.
const HIP_L = { ikL: [0.21, 0.99, -0.02], poleL: [1, 0.1, -0.6] };
const HIP_R = { ikR: [-0.21, 0.99, -0.02], poleR: [-1, 0.1, -0.6] };
const TALK = { ...HIP_L, armR: [-36, 0, -16], foreR: [-64, 0, 0], handR: [0, 0, -18], torso: [6, 0, 0], head: [2, 0, 0] };
const LISTEN = { armL: [-26, 0, -8], foreL: [-50, 0, 0], armR: [-26, 0, 8], foreR: [-50, 0, 0], torso: [4, 0, 0], head: [6, 0, 0], thighL: [-4, 0, 5], thighR: [2, 0, -3] };
const CLAP_APART = { ikL: [0.17, 1.12, 0.28], ikR: [-0.17, 1.12, 0.28], ikLw: 1, ikRw: 1, poleL: [1, -0.6, -0.2], poleR: [-1, -0.6, -0.2], torso: [6, 0, 0], head: [10, 0, 0] };
const CLAP_TOGETHER = { ...CLAP_APART, ikL: [0.025, 1.14, 0.33], ikR: [-0.025, 1.14, 0.33] };
const BALL_UP = { ikR: [-0.05, 1.14, 0.3], ikL: [0.07, 1.12, 0.31], ikRw: 1, ikLw: 1, poleL: [1, -0.6, 0], poleR: [-1, -0.6, 0], head: [30, 0, 0], torso: [8, 0, 0], ballHand: 'R' };

Object.assign(CLIPS, {
  // batter: the top hand comes off the handle and tugs at the bottom glove's strap, head down, then back on the bat
  b_gloves: keyed(2.0, [
    [0, EASE],
    [0.4, GLOVE(-0.115, 0.99, 0.22)],
    [0.6, GLOVE(-0.075, 1.02, 0.2)],
    [0.8, GLOVE(-0.115, 0.99, 0.22)],
    [1.0, GLOVE(-0.075, 1.02, 0.2)],
    [1.25, GLOVE(-0.11, 0.99, 0.22, { head: [26, -10, 0] })],
    [1.6, { ...EASE, ikL: [0.12, 0.97, 0.2], ikLw: 1, head: [2, 0, 0] }],
    [2.0, EASE],
  ]),
  // batter: settles the helmet (a hand on the side of the grille, a push up, again), then the hand back on the bat
  b_helmet: keyed(1.7, [
    [0, EASE],
    [0.4, HELMET(0.075, 1.63, 0.19)],
    [0.62, HELMET(0.065, 1.69, 0.17, { head: [-10, 4, 3] })],
    [0.84, HELMET(0.075, 1.64, 0.19)],
    [1.05, HELMET(0.065, 1.69, 0.17, { head: [-8, 4, 2] })],
    [1.32, { ...EASE, ikL: [0.17, 1.18, 0.18], ikLw: 1, head: [0, 0, 0] }],
    [1.7, EASE],
  ]),
  // batter: gardening, three taps of the bat on the pitch
  b_tap: keyed(1.9, [
    [0, EASE], [0.42, TAP_DOWN], [0.56, TAP_UP], [0.7, TAP_DOWN], [0.84, TAP_UP], [0.98, TAP_DOWN],
    [1.4, { ...TAP_DOWN, head: [14, 0, 0], torso: [34, 0, 0] }], [1.9, EASE],
  ]),
  // the batter at ease between balls, the bat in the bottom hand, breathing, glancing round
  b_ease: proc(4, (t, p) => {
    Object.assign(p, copyPose(emptyPose(), Object.assign(base(), EASE)));
    p.torso = [5 + S(t * 2.2) * 0.8, 0, 0]; p.head = [2, 7 * S(t * 0.6), 0];
  }),
  // a batter walking with the bat in the bottom hand, blade down, the other arm swinging free
  walkBat: proc(1.05, (t, p) => {
    walkPose(t, p, 1.05);
    const s = S(t / 1.05 * Math.PI * 2);
    p.torso = [3, 0, 0];
    p.armR = [-10, 0, -10]; p.foreR = [-20, 0, 0];
    p.bat = { H: [-0.25, 0.78, 0.16 + 0.03 * s], T: [-0.3, 0.05, 0.24 + 0.05 * s], F: [0, 0, 1] };
    p.ikL = [0.22, 0.84, 0.02 - 0.12 * s]; p.ikLw = 1; p.poleL = [0.4, 0, -1];
  }),
  // walking with the ball in the hand
  walkBall: proc(1, (t, p) => { walkPose(t, p); p.armR = [-8 * S(t * Math.PI * 2), 0, -8]; p.foreR = [-38, 0, 0]; p.ballHand = 'R'; }),
  // the bowler walking back to his mark, polishing the ball on his trousers
  walkPolish: proc(1, (t, p) => {
    walkPose(t, p);
    p.ikR = [-0.13, 0.9 + S(t * Math.PI * 4.4) * 0.06, 0.13]; p.poleR = [-1, -0.4, -0.4];
    p.torso = [7, 0, 0]; p.head = [14, 0, 0]; p.ballHand = 'R';
  }),
  // standing, polishing it
  polish: proc(1.2, (t, p) => {
    p.ikR = [-0.13, 0.9 + S(t * Math.PI * 4.4) * 0.06, 0.13]; p.poleR = [-1, -0.4, -0.4];
    p.torso = [6, 0, 0]; p.head = [16, 0, 0]; p.thighL = [-4, 0, 5]; p.thighR = [3, 0, -4]; p.ballHand = 'R';
  }),
  // the bowler looks over the ball: both hands up in front, turning it to the seam
  bw_inspect: keyed(1.8, [
    [0, { ballHand: 'R' }],
    [0.4, BALL_UP],
    [0.75, { ...BALL_UP, handR: [0, 35, 0], handL: [0, -20, 0] }],
    [1.1, { ...BALL_UP, handR: [0, -28, 0], handL: [0, 15, 0] }],
    [1.4, { ...BALL_UP, head: [14, 0, 0] }],
    [1.8, { ...BALL_UP, ikLw: 0, ikRw: 0, head: [0, 0, 0], torso: [2, 0, 0] }],
  ]),
  // the bowler rehearses his action, slowly: gather side-on, the arm over the top, through, and relax
  bw_shadow: keyed(1.8, [
    [0, { ballHand: 'R' }],
    [0.45, { armL: [-158, 0, 16], foreL: [-15, 0, 0], armR: [55, 0, -14], foreR: [-20, 0, 0], handR: [-20, 0, 0], torso: [-6, 55, 0], head: [-4, -50, 0],
      hips: [0, 12, 0], thighL: [-28, 0, 4], shinL: [34, 0, 0], ballHand: 'R' }],
    [0.9, { armL: [-40, 0, 36], foreL: [-60, 0, 0], armR: [180, 0, -6], foreR: [-2, 0, 0], torso: [6, 12, 0], head: [0, -8, 0], ballHand: 'R' }],
    [1.2, { armL: [8, 0, 22], foreL: [-40, 0, 0], armR: [292, 0, 6], foreR: [-14, 0, 0], torso: [22, -12, 0], head: [4, 10, 0], ballHand: 'R' }],
    [1.8, { armR: [353, 0, -7], foreR: [-8, 0, 0], torso: [3, 0, 0], ballHand: 'R' }],
  ]),
  // the bowler or captain waves a fielder into place: arm out towards him, a beckon or two
  bw_signal: keyed(1.7, [
    [0, { ballHand: 'R' }],
    [0.32, { armR: [-92, 0, -24], foreR: [-4, 0, 0], torso: [2, -6, 0], head: [-6, -8, 0], ballHand: 'R' }],
    [0.55, { armR: [-96, 0, -26], foreR: [-38, 0, 0], handR: [25, 0, 0], ballHand: 'R' }],
    [0.78, { armR: [-92, 0, -24], foreR: [-4, 0, 0], handR: [0, 0, 0], ballHand: 'R' }],
    [1.0, { armR: [-96, 0, -26], foreR: [-38, 0, 0], handR: [25, 0, 0], ballHand: 'R' }],
    [1.25, { armR: [-90, 0, -24], foreR: [-6, 0, 0], ballHand: 'R' }],
    [1.7, { ballHand: 'R' }],
  ]),
  // conversation: the talker (an open hand with the words, the other on the hip) ...
  talk: proc(2.4, (t, p) => {
    Object.assign(p, copyPose(emptyPose(), Object.assign(base(), TALK)));
    const beat = S(t * 5.4) * Math.max(0, S(t * 1.4 + 0.4));
    p.armR = [-36 - 9 * beat, 4 * S(t * 2.2), -16]; p.foreR = [-64 + 12 * beat, 0, 0];
    p.torso = [6, 5 * S(t * 0.9), 0]; p.head = [2 + 3 * S(t * 2.3), 4 * S(t * 0.7), 0];
    p.ballHand = 'R';
  }),
  // ... pointing at a spot on the pitch as he explains
  point: keyed(1.5, [
    [0, { ...TALK, ballHand: 'R' }],
    [0.35, { ...HIP_L, armR: [-58, 0, -10], foreR: [-4, 0, 0], handR: [-12, 0, 0], torso: [12, -4, 0], head: [20, -4, 0], ballHand: 'R' }],
    [1.0, { ...HIP_L, armR: [-54, 0, -12], foreR: [-8, 0, 0], handR: [-12, 0, 0], torso: [12, -4, 0], head: [18, -4, 0], ballHand: 'R' }],
    [1.5, { ...TALK, ballHand: 'R' }],
  ]),
  // ... the listener: hands together in front, weight on one leg, nodding along
  listen: proc(2.4, (t, p) => {
    Object.assign(p, copyPose(emptyPose(), Object.assign(base(), LISTEN)));
    const nod = Math.max(0, S(t * 3.4)) * Math.min(1, Math.max(0, (t - 0.4) * 2));
    p.head = [6 + 10 * nod, 3 * S(t * 0.8), 0];
    p.torso = [4, 2 * S(t * 0.6), 0];
  }),
  // ... and replies with a small gesture of the right hand
  reply: keyed(1.4, [
    [0, LISTEN],
    [0.35, { ...LISTEN, armR: [-66, 0, -20], foreR: [-70, 0, 0], handR: [-18, 0, 0], head: [0, 0, 0] }],
    [0.6, { ...LISTEN, armR: [-70, 0, -24], foreR: [-62, 0, 0], handR: [-10, 0, 0], head: [8, 0, 0] }],
    [0.9, { ...LISTEN, armR: [-66, 0, -20], foreR: [-70, 0, 0], handR: [-18, 0, 0], head: [2, 0, 0] }],
    [1.4, LISTEN],
  ]),
  // two clap of the hands (fielders geeing each other up; the keeper banging his gloves together)
  clap: keyed(1.5, [
    [0, {}], [0.3, CLAP_APART], [0.44, CLAP_TOGETHER], [0.62, CLAP_APART], [0.76, CLAP_TOGETHER], [1.0, { ...CLAP_TOGETHER, head: [4, 0, 0] }],
    [1.5, { ...CLAP_TOGETHER, ikLw: 0, ikRw: 0, head: [0, 0, 0], torso: [2, 0, 0] }],
  ]),
  // a fist bump with a team-mate standing in front
  bump: keyed(1.3, [
    [0, {}],
    [0.42, { armR: [-80, 0, 4], foreR: [-12, 0, 0], torso: [6, 8, 0], head: [-4, 0, 0] }],
    [0.58, { armR: [-76, 0, 4], foreR: [-18, 0, 0], torso: [6, 8, 0], head: [-4, 0, 0] }],
    [1.3, {}],
  ]),
  // stretches: arms above the head, leaning one way then the other ...
  stretchUp: keyed(2.4, [
    [0, {}],
    [0.5, { armL: [-172, 0, 8], armR: [-172, 0, -8], foreL: [-30, 0, 0], foreR: [-30, 0, 0], torso: [-4, 0, 0], head: [-10, 0, 0] }],
    [1.1, { armL: [-168, 0, 16], armR: [-176, 0, -2], foreL: [-36, 0, 0], foreR: [-22, 0, 0], torso: [-2, 0, 11], head: [-8, 0, 6] }],
    [1.7, { armL: [-176, 0, 2], armR: [-168, 0, -16], foreL: [-22, 0, 0], foreR: [-36, 0, 0], torso: [-2, 0, -11], head: [-8, 0, -6] }],
    [2.4, {}],
  ]),
  // ... and a side lunge, one leg then the other
  stretchSide: keyed(2.6, [
    [0, { legIK: 1, ftL: FT(0.13, 0, 6), ftR: FT(-0.13, 0, -6) }],
    [0.5, { legIK: 1, ftL: FT(0.46, 0.02, 24), ftR: FT(-0.42, 0, -18), root: [0.17, -0.21, 0], torso: [18, 0, 8], head: [4, 0, -4],
      armL: [-26, 0, 6], foreL: [-44, 0, 0], armR: [-34, 0, -12], foreR: [-52, 0, 0] }],
    [1.15, { legIK: 1, ftL: FT(0.46, 0.02, 24), ftR: FT(-0.42, 0, -18), root: [0.2, -0.25, 0], torso: [20, 0, 9], head: [4, 0, -4],
      armL: [-26, 0, 6], foreL: [-44, 0, 0], armR: [-34, 0, -12], foreR: [-52, 0, 0] }],
    [1.7, { legIK: 1, ftL: FT(0.46, 0.02, 24), ftR: FT(-0.42, 0, -18), root: [-0.18, -0.22, 0], torso: [18, 0, -8], head: [4, 0, 4],
      armL: [-34, 0, 12], foreL: [-52, 0, 0], armR: [-26, 0, -6], foreR: [-44, 0, 0] }],
    [2.15, { legIK: 1, ftL: FT(0.46, 0.02, 24), ftR: FT(-0.42, 0, -18), root: [-0.2, -0.24, 0], torso: [20, 0, -9], head: [4, 0, 4],
      armL: [-34, 0, 12], foreL: [-52, 0, 0], armR: [-26, 0, -6], foreR: [-44, 0, 0] }],
    [2.6, { legIK: 1, ftL: FT(0.13, 0, 6), ftR: FT(-0.13, 0, -6) }],
  ]),
  // standing about: hands on the hips
  akimbo: proc(3, (t, p) => {
    Object.assign(p, copyPose(emptyPose(), Object.assign(base(), HIP_L, HIP_R)));
    p.torso = [2 + S(t * 2) * 1, 2 * S(t * 0.7), 0]; p.thighL = [-2, 0, 6]; p.thighR = [2, 0, -6];
  }),
});

export function getClip(name) { return CLIPS[name] || CLIPS.idle; }
export { CLIPS };
