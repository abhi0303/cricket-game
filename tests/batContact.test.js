// BatContact (P2): the bats' collision shapes, continuous bat-ball collision (earliest touch, no tunnelling, grazing and
// separating touches), contact zones, the pads (pad before bat), the guards' contact window, and shadow predictions
// that do not depend on the frame rate. Browser checks: scripts/verify/guardStudy.mjs, shadowLive.mjs, batHullCheck.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BatShape, BatContact, PathBall, padBoxes, BALL_RADIUS, ZONES, THIN_DEG } from '../src/game/BatContact.js';
import { HULLS, MODEL_SHA256, PAD_SHA256 } from '../src/game/BatHulls.js';
import { BatSweep, newBatFrame, clipReach } from '../src/game/BatSweep.js';
import { ContactShadow, agreement } from '../src/game/ContactShadow.js';
import { contactMode } from '../src/game/ContactMode.js';
import { guardWeights, GUARD_WINDOW } from '../src/scene/BatGuard.js';
import { shotClipFor, shotRate } from '../src/game/SwingAim.js';
import { Path } from '../src/game/BallPhysics.js';
import { CONTACT_T, CLIPS } from '../src/scene/Animations.js';
import { wornShin } from '../src/game/WornLegs.js';
import { playerScale, WORN_RIG } from '../src/scene/Rig.js';
import { BATTER_X, STANCE_Z, shotFromInput, contactZ } from '../src/game/ShotModel.js';
import { SWING_LEAD } from '../src/game/DeliverySim.js';
import { MatchEngine } from '../src/game/MatchEngine.js';
import { generateCpuTeam, createDefaultUserTeam } from '../src/game/TeamManager.js';
import { buildDeliverySim, bowlerKind } from '../src/game/MatchSim.js';
import { RNG } from '../src/utils/Random.js';
import { generated, modelTriangles, builtinTriangles, padTriangles } from '../scripts/batHulls.mjs';

const R = BALL_RADIUS;
const shapes = { model: new BatShape('model'), builtin: new BatShape('builtin'), pad: new BatShape('pad') };
const meshes = { model: modelTriangles(), builtin: builtinTriangles(), pad: padTriangles() };
const sha = url => createHash('sha256').update(readFileSync(new URL(url, import.meta.url))).digest('hex');

// ------------------------------------------------------------------ helpers
/** A bat that does not move (or moves as `pose(t, f)` says): bat space = the frame with H at the origin, scale 1. */
function stub({ H = [0, 0, 0], x = [1, 0, 0], y = [0, 1, 0], z = [0, 0, 1], clip = 'shot_defend', ct = () => CONTACT_T, pose = null, scale = 1 } = {}) {
  return {
    shot: { scale },
    at(t, f = newBatFrame()) {
      for (let i = 0; i < 3; i++) { f.H[i] = H[i]; f.x[i] = x[i]; f.y[i] = y[i]; f.z[i] = z[i]; }
      if (pose) pose(t, f);
      f.clip = clip; f.ct = ct(t);
      return f;
    },
  };
}
/** A straight-line ball from p0 at velocity v (m/s), sampled like a delivery (1/720 s). */
function line(p0, v, T = 1, dt = 1 / 720) {
  const P = new Path(dt);
  for (let i = 0; i * dt <= T + 1e-12; i++) { const t = i * dt; P.push(t, { x: p0[0] + v[0] * t, y: p0[1] + v[1] * t, z: p0[2] + v[2] * t }, { x: v[0], y: v[1], z: v[2] }); }
  return new PathBall(P, 0);
}
/** The hull's support (m) in facet direction k at bat-space y, between its stations. */
function support(S, k, y) { const j = S.segment(y), u = S.frac(j, y); return S.h[j * S.K + k] + (S.h[(j + 1) * S.K + k] - S.h[j * S.K + k]) * u; }
const FACE = 8, BACK = 24, PLUS_X = 0, MINUS_X = 16;
/** The ball's surface to the bat (m) at sim time t, frame f and ball p reused. */
function gapAt(bat, ball, shape, t, f = newBatFrame(), p = [0, 0, 0]) {
  bat.at(t, f); ball.at(t, p, null);
  const s = bat.shot.scale, d = [p[0] - f.H[0], p[1] - f.H[1], p[2] - f.H[2]];
  const q = ['x', 'y', 'z'].map(k => (d[0] * f[k][0] + d[1] * f[k][1] + d[2] * f[k][2]) / s);
  return shape.distance(q[0], q[1], q[2]) * s - R;
}
/** Brute force: the first time (step dt) the ball's surface is inside the bat. */
function bruteFirst(bat, ball, shape, t0, t1, dt) {
  const f = newBatFrame(), p = [0, 0, 0];
  for (let i = 0, t = t0; t <= t1; t = t0 + ++i * dt) if (gapAt(bat, ball, shape, t, f, p) <= 0) return t;
  return null;
}
/** Distance from point p to triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
function triDist(p, a, b, c) {
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  const at = q => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), lerp = (u, v, w) => [u[0] + v[0] * w, u[1] + v[1] * w, u[2] + v[2] * w];
  const cx = ab[1] * ac[2] - ab[2] * ac[1], cy = ab[2] * ac[0] - ab[0] * ac[2], cz = ab[0] * ac[1] - ab[1] * ac[0];
  if (cx * cx + cy * cy + cz * cz < 1e-24) {   // a triangle with no area: its edges
    const seg = (u, w) => { const e = sub(w, u), L = dot(e, e), k = L > 0 ? Math.min(1, Math.max(0, dot(sub(p, u), e) / L)) : 0; return at(lerp(u, e, k)); };
    return Math.min(seg(a, b), seg(b, c), seg(a, c));
  }
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(lerp(a, ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(lerp(a, ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return at(lerp(b, sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return at([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}
function lcg(seed) { return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; }

// ------------------------------------------------------------------ the shapes
test('the collision hulls are what the generator makes from the bat model, the built-in bat and the leg pad', () => {
  assert.equal(readFileSync(new URL('../src/game/BatHulls.js', import.meta.url), 'utf8'), generated(), 'node scripts/batHulls.mjs regenerates it');
  assert.equal(MODEL_SHA256, sha('../assets/models/gear/bat.glb'), 'the model hull belongs to this bat.glb');
  assert.equal(PAD_SHA256, sha('../assets/models/gear/pad.glb'), 'the pad hull belongs to this pad.glb');
  assert.equal(WORN_RIG.fielder.pads.sha256, PAD_SHA256, 'and so does the pads\' placement on the shins');
  assert.ok(HULLS.model.y.length > 20 && HULLS.builtin.y.length > 20 && HULLS.pad.y.length > 20);
});

test('every vertex of both bats (3D model and built-in) and of the pad is inside its hull, and the hull\'s box is the mesh\'s', () => {
  for (const name of ['model', 'builtin', 'pad']) {
    const S = shapes[name];
    let worst = -Infinity;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const tri of meshes[name]) for (const p of tri) {
      worst = Math.max(worst, S.distance(p[0], p[1], p[2]));
      for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
    }
    assert.ok(worst <= 1e-7, `${name}: a vertex ${worst} m outside`);   // (float32 vertices: 0.1 µm)
    const b = S.box;
    for (const [got, want] of [[b.x0, lo[0]], [b.x1, hi[0]], [b.y0, lo[1]], [b.y1, hi[1]], [b.z0, lo[2]], [b.z1, hi[2]]]) assert.ok(Math.abs(got - want) < 5e-4, `${name}: box ${got} vs mesh ${want}`);
  }
});

test('the hull\'s distance never overstates the distance to the mesh, is 1-Lipschitz near it, normals unit and outward', () => {
  for (const name of ['model', 'builtin', 'pad']) {
    const S = shapes[name], T = meshes[name], rnd = lcg(7), o = {}, b = S.box;
    const around = () => [b.x0 - 0.08 + rnd() * (b.x1 - b.x0 + 0.16), b.y0 - 0.08 + rnd() * (b.y1 - b.y0 + 0.16), b.z0 - 0.08 + rnd() * (b.z1 - b.z0 + 0.16)];
    const slack = { all: 0, blade: 0, front: 0 };
    const near = (p, m, d, nz) => {
      if (!(d > 0 && d < 0.01)) return;
      slack.all = Math.max(slack.all, m - d);
      if (name !== 'pad' && p[1] < ZONES.spliceEnd && p[1] > ZONES.toeFrom) slack.blade = Math.max(slack.blade, m - d);
      if (name === 'pad' && nz > -0.5) slack.front = Math.max(slack.front, m - d);
    };
    for (let i = 0; i < 260; i++) {
      // points round it (out to 8 cm), and points just off its surface (a vertex, then up to 1 cm out)
      let p, nz = 0;
      if (i < 100) p = around();
      else {
        const v = T[Math.floor(rnd() * T.length)][0], o = {};
        S.distance(v[0], v[1], v[2], o);
        const e = rnd() * 0.01; p = [v[0] + o.nx * e, v[1] + o.ny * e, v[2] + o.nz * e]; nz = o.nz;
      }
      let m = Infinity;
      for (const [a, b, c] of T) m = Math.min(m, triDist(p, a, b, c));
      const d = S.distance(p[0], p[1], p[2]);
      assert.ok(d <= m + 1e-7, `${name}: hull ${d} > mesh ${m} at ${p}`);
      near(p, m, d, nz);
    }
    // how much bigger than the drawn mesh the hull is, within 1 cm of it. Measured: model 2.7 mm (the toe), blade 2.1;
    // built-in 4.6 mm (the splice's squared box), blade 1.3; pad 2.9 mm at the front and sides, 8 mm round the back
    // (where it wraps the shin: the convex sections fill it)
    const lim = { model: [0.005, 0.0025], builtin: [0.005, 0.0025], pad: [0.009, 0.0035] }[name];
    assert.ok(slack.all < lim[0] && (name === 'pad' ? slack.front : slack.blade) < lim[1], `${name}: hull over the mesh ${(slack.all * 1000).toFixed(2)} mm, blade / pad front ${(Math.max(slack.blade, slack.front) * 1000).toFixed(2)} mm`);
    for (let i = 0; i < 4000; i++) {
      const p = around(), e = 0.0005 + rnd() * 0.03;
      const dir = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], l = Math.hypot(...dir), q = p.map((v, k) => v + dir[k] / l * e);
      const a = S.distance(p[0], p[1], p[2], o), farA = o.far, b = S.distance(q[0], q[1], q[2], o);
      const deep = name === 'pad' && Math.min(a, b) < -0.001;   // (see below)
      if (!farA && !o.far && !deep) assert.ok(Math.abs(a - b) <= e * (1 + 1e-9) + 1e-9, `${name} Lipschitz: |${a} - ${b}| > ${e}`);
      // (deeper inside than 1 mm the depth is rough where the pad's sections change fast: contacts never use it)
      const d = S.distance(p[0], p[1], p[2], o);
      if (d < 0.05 && d > (name === 'pad' ? -0.001 : -0.05) && !o.far) {
        assert.ok(Math.abs(Math.hypot(o.nx, o.ny, o.nz) - 1) < 1e-9, 'unit normal');
        assert.ok(S.distance(p[0] + o.nx * 1e-3, p[1] + o.ny * 1e-3, p[2] + o.nz * 1e-3) > d, 'outward');
      }
    }
    if (name === 'pad') continue;
    const y = -0.6, zf = support(S, FACE, y);
    assert.ok(S.distance(0, y, zf - 0.005) < 0, 'inside, behind the face');
    assert.ok(Math.abs(S.distance(0, y, zf + 0.02) - 0.02) < 2e-4, 'straight out of the face: the distance');
  }
});

// ------------------------------------------------------------------ collision
test('a ball onto a still bat: the earliest touch, at any speed from 10 to 250 m/s', () => {
  for (const name of ['model', 'builtin']) {
    const S = shapes[name], C = new BatContact({ shape: name }), y = -0.6;
    for (const v of [10, 40, 100, 250]) {
      const ball = line([0, y, 2], [0, 0, -v], 3 / v), r = C.find(stub(), ball, 0, 3 / v);
      assert.ok(r.hit, `${name} ${v} m/s`);
      // nothing before (the ball 1 mm at a time), and touching to within TOI_EPS (0.1 mm) at the time found
      assert.equal(bruteFirst(stub(), ball, S, 0, r.t - 1e-4 / v, 1e-3 / v), null, `${name} ${v} m/s: an earlier touch`);
      const g = gapAt(stub(), ball, S, r.t);
      assert.ok(g <= 1e-4 && g > -1e-4, `${name} ${v} m/s: the gap at the touch ${g}`);
      assert.equal(r.zone, 'middle');
      assert.ok(-r.vn > 0.99 * v && !r.grazing, `square on: vn ${r.vn}`);
      assert.ok(r.steps < 40, `steps ${r.steps}`);
    }
  }
});

test('no tunnelling: a fast ball square into the edge, and a fast-turning bat onto a ball standing still', () => {
  const S = shapes.model, C = new BatContact({ shape: 'model' });
  // 300 m/s side-on: 10 m a frame at 30 fps, the blade is 11 cm wide: frame-by-frame sampling misses it, CCD does not
  const ball = line([-3, -0.6, -0.03], [300, 0, 0], 0.02);
  for (const fps of [30, 60, 144]) assert.equal(bruteFirst(stub(), ball, S, 0, 0.02, 1 / fps), null, `sampling at ${fps} fps misses it`);
  const r = C.find(stub(), ball, 0, 0.02);
  // (met square on, so a thick edge: a thin one only glances off the edge, P3A)
  assert.ok(r.hit && r.zone === 'thickEdge' && r.edgeSide === 'outside', `${r.hit} ${r.zone} ${r.edgeSide}`);
  assert.ok(Math.abs(r.t - bruteFirst(stub(), ball, S, 0, 0.02, 1e-8)) < 1e-6);
  // a bat turning 150 rad/s about its handle top (its toe at about 125 m/s), a ball standing in its way
  const w = 150, spin = (t, f) => { const a = w * t, c = Math.cos(a), s = Math.sin(a); f.y[0] = 0; f.y[1] = c; f.y[2] = s; f.z[0] = 0; f.z[1] = -s; f.z[2] = c; };
  const still = line([0, -0.7 * Math.cos(0.9), -0.7 * Math.sin(0.9) - 0.05], [0, 0, 0], 0.05);
  for (const fps of [30, 60, 144]) assert.equal(bruteFirst(stub({ pose: spin }), still, S, 1 / fps, 0.05, 1 / fps), null, `sampling at ${fps} fps misses it`);
  const rr = C.find(stub({ pose: spin }), still, 0, 0.02);
  const brute = bruteFirst(stub({ pose: spin }), still, S, 0, 0.02, 1e-6);
  assert.ok(rr.hit && brute != null && Math.abs(rr.t - brute) < 2e-6, `CCD ${rr.t} vs brute force ${brute}`);
  assert.equal(rr.zone, 'back', 'the bat turning onto it meets it with its back');
  assert.ok(Math.hypot(...rr.batV) > 50, 'a fast-moving point of the bat');
});

test('separating touches are not contacts, and the next real one is found', () => {
  const S = shapes.builtin, C = new BatContact({ shape: 'builtin' }), y = -0.6, zf = support(S, FACE, y);
  // starts touching the face, moving away: nothing
  let r = C.find(stub(), line([0, y, zf + R], [0, 0, 20], 0.1), 0, 0.1);
  assert.ok(!r.hit, 'moving away');
  // starts overlapping, moving away: nothing either
  r = C.find(stub(), line([0, y, zf + R - 0.01], [0, 0, 20], 0.1), 0, 0.1);
  assert.ok(!r.hit && r.initialOverlap);
  // drifting off the face, then the bat comes after it and meets it: that one, later
  const chase = (t, f) => { f.H[2] = t < 0.05 ? 0 : (t - 0.05) * 4; };
  r = C.find(stub({ pose: chase }), line([0, y, zf + R], [0, 0, 0.5], 0.2), 0, 0.2);
  assert.ok(r.hit && r.t > 0.05 && r.vn < 0 && r.rejected >= 1, `the later approach: ${r.t} (${r.rejected} rejected)`);
});

test('a grazing contact is found and flagged; a square one is not grazing', () => {
  for (const name of ['model', 'builtin']) {
    const S = shapes[name], C = new BatContact({ shape: name }), zf = support(S, FACE, -0.6);
    for (const [deg, grazing] of [[4, true], [30, false]]) {
      const a = deg * Math.PI / 180, v = 30, d = 0.01;
      // down the face, closing on it at `deg`, to meet it about 0.6 m from the handle top
      const r = C.find(stub(), line([0, -0.6 + d / Math.tan(a), zf + R + d], [0, -v * Math.cos(a), -v * Math.sin(a)], 0.2), 0, 0.2);
      assert.ok(r.hit && r.local[1] < -0.4, `${name} ${deg}°`);
      assert.equal(r.grazing, grazing, `${name} ${deg}°: vn ${r.vn} of ${r.speed}`);
    }
  }
});

test('contact zones on both bats: middle, face, toe, splice, handle, thick and thin edges (inside / outside), back', () => {
  for (const name of ['model', 'builtin']) {
    const S = shapes[name], C = new BatContact({ shape: name });
    const hit = (p, v) => { const r = C.find(stub(), line(p, v, 0.2), 0, 0.2); assert.ok(r.hit, `${name}: no contact from ${p}`); return { zone: r.zone, side: r.edgeSide, x: r.local[0], deg: Math.asin(-r.vn / r.speed) * 180 / Math.PI }; };
    const front = y => hit([0, y, support(S, FACE, y) + R + 0.3], [0, 0, -20]);
    assert.equal(front(-0.6).zone, 'middle', name);
    assert.equal(front(-0.42).zone, 'face', name);
    assert.equal(front(-0.3).zone, 'splice', name);
    assert.equal(front(-0.12).zone, 'handle', name);
    const mid = (support(S, FACE, -0.75) - support(S, BACK, -0.75)) / 2;
    assert.equal(hit([0, -1.2, mid], [0, 20, 0]).zone, 'toe', `${name}: from below`);
    assert.equal(hit([0, -0.6, -0.4], [0, 0, 20]).zone, 'back', name);
    const midZ = (support(S, FACE, -0.6) - support(S, BACK, -0.6)) / 2;
    for (const [k, side, sgn] of [[PLUS_X, 'inside', 1], [MINUS_X, 'outside', -1]]) {
      const edge = support(S, k, -0.6);
      // square into the edge, side on: thick (P2 called it thin, from the normal alone)
      const square = hit([sgn * (edge + R + 0.3), -0.6, midZ], [-sgn * 20, 0, 0]);
      assert.deepEqual([square.zone, square.side], ['thickEdge', side], `${name} ${side}: side on`);
      // from in front, its path half a millimetre inside the edge: it only glances off it, a thin edge
      const thin = hit([sgn * (edge + R - 0.0005), -0.6, support(S, FACE, -0.6) + R + 0.3], [0, 0, -20]);
      assert.deepEqual([thin.zone, thin.side], ['thinEdge', side], `${name} ${side}: glancing (${thin.deg.toFixed(1)} deg)`);
      assert.ok(thin.deg > 0 && thin.deg < THIN_DEG, `${name} ${side}: ${thin.deg}`);
      // 5 mm inside: met more squarely, thick
      const fuller = hit([sgn * (edge + R - 0.005), -0.6, support(S, FACE, -0.6) + R + 0.3], [0, 0, -20]);
      assert.ok(fuller.zone === 'thickEdge' && fuller.deg > THIN_DEG, `${name} ${side}: 5 mm in, ${fuller.zone} at ${fuller.deg.toFixed(1)} deg`);
      const thick = hit([sgn * (edge - 0.004), -0.6, support(S, FACE, -0.6) + R + 0.3], [0, 0, -20]);
      assert.deepEqual([thick.zone, thick.side], ['thickEdge', side], `${name} ${side}: from in front at x ${thick.x}`);
    }
  }
  assert.ok(ZONES.middle[0] < ZONES.middle[1] && ZONES.toeFrom < ZONES.spliceEnd && ZONES.spliceEnd < ZONES.handleEnd);
});

// ------------------------------------------------------------------ a real swing
/**
 * A real stroke (BatSweep, aimed with solveAim as the view aims it) and a ball through the middle of the aimed bat:
 * at the legacy contact its centre is `into` in front of the bat's axis at the sweet spot. Contact at sim time 1.
 * (Down the pitch, a ball meets some strokes edge first: the cut's face is turned along the line of the ball.)
 */
function swing(clip, { rate = 1, body = 'fielder', speed = 30, scale = 1.02, into = 0.02, along = 'face' } = {}) {
  const tContact = 1, t0 = tContact - CONTACT_T / rate, place = { x: BATTER_X, z: STANCE_Z, yaw: Math.PI / 2, scale };
  const sweep = new BatSweep({ clip, t0, rate, aim: null, ...place, missed: false, body });
  const nat = sweep.batAt(clip, CONTACT_T, newBatFrame(), null, null);
  sweep.setShot({ ...sweep.shot, aim: sweep.solveAim(clip, [0, 1, 2].map(i => nat.sweet[i] + nat.z[i] * 0.05)) });
  const f = sweep.batAt(clip, CONTACT_T, newBatFrame());
  const L = [0, 1, 2].map(i => f.sweet[i] + f.z[i] * into), c = Math.cos(place.yaw), s = Math.sin(place.yaw);
  const P = [place.x + scale * (L[0] * c + L[2] * s), scale * L[1], place.z + scale * (-L[0] * s + L[2] * c)];
  // the ball comes square at the face (along: 'face') or down the pitch ('pitch')
  const dir = along === 'face' ? [-(f.z[0] * c + f.z[2] * s), -f.z[1], -(-f.z[0] * s + f.z[2] * c)] : [0, 0, 1];
  const ball = line(P.map((v, i) => v - dir[i] * speed * tContact), dir.map(v => v * speed), 2 * tContact);
  return { sweep, ball, tContact, t0, P };
}

test('a real swing meets a ball through its middle round the legacy contact, inside the guards\' window, as brute force has it', () => {
  for (const [clip, rate] of [['shot_coverDrive', 1], ['shot_straightDrive', 1.4], ['shot_pull', 0.8], ['shot_defend', 1], ['shot_cut', 1.2]]) {
    for (const body of ['fielder', null]) {
      const { sweep, ball, tContact, t0 } = swing(clip, { rate, body });
      const C = new BatContact({ shape: body ? 'model' : 'builtin', pads: false });
      const r = C.find(sweep, ball, t0, tContact + 0.25);
      assert.ok(r.hit, `${clip} ×${rate} ${body}: no contact (closest ${r.minDistance})`);
      assert.ok(r.t <= tContact + 1e-9 && tContact - r.t < 0.02, `${clip}: ${r.t - tContact} s from the legacy contact`);
      assert.ok(['middle', 'face'].includes(r.zone), `${clip} ${body}: ${r.zone}`);
      assert.ok(r.synced && r.guard[0] === 0 && r.guard[1] === 0, `${clip}: guards ${r.guard} at ct ${r.ct}`);
      assert.ok(r.broad && r.window[1] - r.window[0] < 0.4, 'searched only while the ball is within reach');
      assert.equal(r.rejected, 0);
      const brute = bruteFirst(sweep, ball, C.shape, r.window[0], r.t + 1e-4, 1e-5);
      assert.ok(brute != null && Math.abs(r.t - brute) < 2e-5, `${clip}: CCD ${r.t} vs brute force ${brute}`);
    }
  }
});

test('the contact\'s velocities: the bat point\'s at the contact\'s own time, the relative velocity and the approach speed', () => {
  // (contacts sit on the stroke's contact key, where the bat's acceleration jumps: the difference is first order there)
  for (const clip of ['shot_straightDrive', 'shot_pull', 'shot_coverDrive', 'shot_defend', 'shot_sweep', 'shot_lofted']) {
    const { sweep, ball, t0, tContact } = swing(clip, { body: 'fielder' });
    const R = new BatContact({ shape: 'model' }).find(sweep, ball, t0, tContact + 0.25);
    assert.ok(R.hit, clip);
    const s = sweep.shot.scale, [lx, ly, lz] = R.local, P = t => { const F = sweep.at(t, newBatFrame()); return [0, 1, 2].map(i => F.H[i] + s * (F.x[i] * lx + F.y[i] * ly + F.z[i] * lz)); };
    const h = 2e-6, a = P(R.t - h), b = P(R.t + h), v = [0, 1, 2].map(i => (b[i] - a[i]) / (2 * h));
    const err = Math.hypot(...v.map((x, i) => x - R.batV[i]));
    assert.ok(err < 0.02, `${clip}: bat point velocity off by ${err} m/s`);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(R.vRel[i] - (R.ballV[i] - R.batV[i])) < 1e-12);
    assert.ok(Math.abs(R.vn - (R.vRel[0] * R.n[0] + R.vRel[1] * R.n[1] + R.vRel[2] * R.n[2])) < 1e-12 && R.vn < 0, 'approaching along the normal');
    // the gap closes at vn (the hull's distance is a bound, not exact, away from the surface: loosely)
    const C = new BatContact({ shape: 'model' }), dg = (C.gap(sweep, ball, R.t + 1e-5) - C.gap(sweep, ball, R.t - 1e-5)) / 2e-5;
    assert.ok(Math.abs(dg - R.vn) < 0.1 * Math.abs(R.vn) + 0.5, `${clip}: gap rate ${dg} vs vn ${R.vn}`);
    // one rendered frame's difference is far off (why a launch takes the velocity at the contact's own time)
    const fr = 0.72 / 60, w = [0, 1, 2].map(i => (P(R.t)[i] - P(R.t - fr)[i]) / fr);
    assert.ok(Math.hypot(...w.map((x, i) => x - v[i])) > 10 * err, `${clip}: a frame's difference is no better`);
  }
});

test('a ball well clear of the swing: no contact, ruled out by the reach sphere alone', () => {
  const { sweep, t0, tContact } = swing('shot_coverDrive');
  const far = line([BATTER_X + 4, 1, STANCE_Z - 30], [0, 0, 30], 2);
  const r = new BatContact({ shape: 'model' }).find(sweep, far, t0, tContact + 0.25);
  assert.ok(!r.hit && r.broad && r.steps === 0 && r.minDistance > 1);
  for (const clip of Object.keys(CLIPS).filter(k => k.startsWith('shot_'))) assert.ok(clipReach(clip) > 1 && clipReach(clip) < 3.6, clip);
});

// ------------------------------------------------------------------ the pads
test('pad before bat: a ball onto the front pad is a pad first; onto the middle, the bat; no pads on the built-in body', () => {
  const { sweep, t0, tContact } = swing('shot_defend', { body: 'fielder' });
  // where the front (left) pad's box is at contact: on the worn body's shin, solved from BatSweep's legs
  sweep.at(tContact, newBatFrame());
  const box = padBoxes('fielder').L, sh = wornShin(WORN_RIG.fielder.legs, sweep.rig, 'L', undefined, sweep.shot.scale), sp = sweep.shot;
  const rot = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
  const cr = rot(sh.q, box.c).map((v, i) => v + sh.p[i]), c = Math.cos(sp.yaw), s = Math.sin(sp.yaw);
  const P = [sp.x + sp.scale * (cr[0] * c + cr[2] * s), sp.scale * cr[1], sp.z + sp.scale * (-cr[0] * s + cr[2] * c)];
  const r = new BatContact({ shape: 'model' }).find(sweep, line([P[0], P[1], P[2] - 30], [0, 0, 30], 2), t0, tContact + 0.25);
  assert.ok(r.pad.hit && r.pad.side === 'L' && r.order === 'pad', `pad first: ${r.pad.hit} ${r.pad.side} ${r.order}`);
  assert.ok(Math.abs(r.pad.t - tContact) < 0.01, `round contact: ${r.pad.t - tContact}`);
  assert.ok(!r.hit || r.t > r.pad.t);
  const mid = swing('shot_defend', { body: 'fielder' });
  const r2 = new BatContact({ shape: 'model' }).find(mid.sweep, mid.ball, mid.t0, mid.tContact + 0.25);
  assert.ok(r2.hit && r2.order === 'bat' && !r2.pad.hit, `bat first: ${r2.order}`);
  const bi = swing('shot_defend', { body: null });
  const r3 = new BatContact({ shape: 'builtin' }).find(bi.sweep, line([P[0], P[1], P[2] - 30], [0, 0, 30], 2), bi.t0, bi.tContact + 0.25);
  assert.ok(!r3.pad.hit && r3.order !== 'pad', 'the built-in body wears no pads');
  assert.equal(padBoxes(null), null);
  // the right pad is drawn as the model mirrored in its own x (RiggedBody), and so it is searched
  assert.match(readFileSync(new URL('../src/scene/RiggedBody.js', import.meta.url), 'utf8'), /side === 'L' \? scene\.clone\(\) : mirrored\(scene\)/);
  assert.deepEqual([padBoxes('fielder').L.mx, padBoxes('fielder').R.mx], [1, -1]);
});

// ------------------------------------------------------------------ the guards' contact window
test('the guards\' weights are exactly PlayerModel\'s: off round contact (body 0.012, pads 0.05 of clip time), full in other clips', () => {
  // PlayerModel.apply's expressions before they moved into BatGuard.guardWeights (d985cd3)
  const old = (clip, ct) => {
    const shot = clip && clip.startsWith('shot_');
    return [shot ? Math.min(1, Math.max(0, (Math.abs((ct ?? 1) - CONTACT_T) - 0.05) / 0.1)) : 1, shot ? Math.min(1, Math.max(0, (Math.abs((ct ?? 1) - CONTACT_T) - 0.012) / 0.03)) : 1];
  };
  for (const clip of ['shot_pull', 'shot_defend', 'beaten_pull', 'stance', null]) {
    for (let i = 0; i <= 3000; i++) { const ct = i * 0.0005; assert.deepEqual(guardWeights(clip, ct), old(clip, ct), `${clip} ${ct}`); }
    assert.deepEqual(guardWeights(clip, undefined), old(clip, undefined));
  }
  assert.deepEqual(guardWeights('shot_pull', CONTACT_T), [0, 0]);
  assert.deepEqual(guardWeights('shot_pull', CONTACT_T + 0.0119), [0, 0]);
  assert.equal(guardWeights('shot_pull', CONTACT_T + 0.043)[1], 1);
  assert.equal(guardWeights('shot_pull', CONTACT_T - 0.0499)[0], 0);
  assert.equal(guardWeights('shot_pull', CONTACT_T + 0.151)[0], 1);
  assert.equal(GUARD_WINDOW.body.off, 0.012);
  // the hold (sync mode): off round the held moment of that clip as well, nowhere else
  assert.deepEqual(guardWeights('shot_pull', 0.3, [0, 0], { clip: 'shot_pull', ct: 0.3 }), [0, 0]);
  assert.deepEqual(guardWeights('shot_pull', 0.3, [0, 0], { clip: 'shot_cut', ct: 0.3 }), guardWeights('shot_pull', 0.3));
  assert.deepEqual(guardWeights('shot_pull', 0.6, [0, 0], { clip: 'shot_pull', ct: 0.3 }), guardWeights('shot_pull', 0.6));
});

test('a contact outside the guards\' window is reported as not synced, with the guards\' weights there', () => {
  const zf = support(shapes.model, FACE, -0.6), C = new BatContact({ shape: 'model' });
  for (const [ct, synced] of [[CONTACT_T, true], [CONTACT_T + 0.011, true], [CONTACT_T + 0.03, false], [0.6, false]]) {
    const r = C.find(stub({ clip: 'shot_cut', ct: () => ct }), line([0, -0.6, zf + R + 0.3], [0, 0, -20], 0.1), 0, 0.1);
    assert.ok(r.hit);
    assert.equal(r.synced, synced, `ct ${ct}: guards ${r.guard}`);
    assert.deepEqual(r.guard, guardWeights('shot_cut', ct));
  }
});

// ------------------------------------------------------------------ shadow mode, 30 / 60 / 144 fps
const FIXED_SCALE = playerScale('p_fixed', 'fielder');   // (player ids are random: the striker's height is not part of this)
/** A user delivery played at `fps`, the shot pressed at the same moment of it whatever the frame rate. */
function userDelivery(fps, { seed = 1001, input = ['ground', 0, 1] } = {}) {
  const dt = 1 / fps, rng = new RNG(seed);
  const a = createDefaultUserTeam(rng), b = generateCpuTeam(rng, { difficulty: 'normal' });
  const m = new MatchEngine({ teams: [a, b], config: { overs: 5, difficulty: 'normal' }, toss: { winner: a.id, decision: 'bat' } });
  m.setBowler(m.eligibleBowlers().find(i => bowlerKind(m.player(i)) === 'pace'));
  const sim = buildDeliverySim(m, { rng, userTeamId: a.id });
  for (let i = 0; i < 20000 && sim.phase !== 'flight'; i++) sim.update(dt);
  const [button, sx, sy] = input, sh = shotFromInput(button, sx, sy, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
  const pressT = sim.tRelease + sim.plan.path.timeAtZ(contactZ(sh.shotId, sh.foot, sh.stepOut)) - SWING_LEAD * sim.deliveryScale;
  for (let i = 0; i < 20000 && sim.t < pressT; i++) sim.update(dt);
  // the key press back-dated to its moment (as the controller does with the event's age)
  assert.ok(sim.inputShot({ button, sx, sy, age: (sim.t - pressT) / sim.scale }));
  const ev = sim.drainEvents().find(e => e.type === 'shotStart');
  const spec = { clip: shotClipFor(ev.shotId, ev.foot, ev.stepOut), t0: ev.t, rate: shotRate(ev.shotId, ev.t, ev.tContact), aim: null,
    x: BATTER_X + (sim.guard || 0), z: STANCE_Z, yaw: Math.PI / 2, scale: FIXED_SCALE, missed: ev.outcome?.result === 'miss', body: 'fielder' };
  // aimed as MatchView.aimStrikerShot aims a clean hit: the bat's middle onto the ball where it is at the legacy contact
  const bp = sim.plan.path.at(ev.tContact - sim.tRelease).p, c = Math.cos(spec.yaw), s = Math.sin(spec.yaw), dx = bp.x - spec.x, dz = bp.z - spec.z;
  spec.aim = new BatSweep(spec).solveAim(spec.clip, [(dx * c - dz * s) / spec.scale, bp.y / spec.scale, (dx * s + dz * c) / spec.scale]);
  return { sim, ev, spec, dt };
}

test('shadow predictions are the same at 30, 60 and 144 fps (they are in sim time, not frames) and leave the sim untouched', (t) => {
  const out = [];
  for (const fps of [30, 60, 144]) {
    const { sim, ev, spec, dt } = userDelivery(fps);
    assert.equal(ev.outcome?.result, 'clean');
    const snapshot = () => JSON.stringify([sim.rng, sim.t, sim.phase, sim.shot, sim.shotResult ?? null, sim.plan.path.t.length, sim.events.length]);
    const before = snapshot();
    const S = new ContactShadow();
    const rec = S.predict({ spec, path: sim.plan.path, tRelease: sim.tRelease, tContact: ev.tContact, legacy: ev.outcome });
    assert.equal(snapshot(), before, 'the sim is untouched by a prediction');
    // what a frame-by-frame overlap test would see at this frame rate: the first frame the ball is in the bat
    const sweep = new BatSweep(spec), ball = new PathBall(sim.plan.path, sim.tRelease), shape = shapes.model;
    let framed = null;
    for (let i = 0; i < 400 && sim.t < ev.tContact + 0.1; i++) { sim.update(dt); if (framed == null && gapAt(sweep, ball, shape, sim.t) <= 0) framed = sim.t; }
    const rel = t => (t == null ? null : t - sim.tRelease);
    out.push({ fps, frameDt: dt * sim.scale, rel: { press: rel(ev.t), tc: rel(ev.tContact), t: rel(rec.hit ? rec.t : null), pad: rel(rec.pad?.t ?? null), framed: rel(framed) }, rec });
  }
  const [base] = out;
  assert.ok(base.rec.hit && ['middle', 'face'].includes(base.rec.zone) && base.rec.agree.contact, `the clean hit is met: ${base.rec.zone}`);
  for (const o of out.slice(1)) {
    for (const k of ['press', 'tc', 't', 'pad']) assert.ok(o.rel[k] === base.rel[k] || Math.abs(o.rel[k] - base.rel[k]) < 1e-9, `${o.fps} fps ${k}: ${o.rel[k]} vs ${base.rel[k]}`);
    for (const k of ['hit', 'zone', 'edgeSide', 'order', 'synced', 'grazing', 'steps']) assert.equal(o.rec[k], base.rec[k], `${o.fps} fps ${k}`);
    assert.ok(Math.abs(o.rec.ct - base.rec.ct) < 1e-6 && o.rec.p.every((v, i) => Math.abs(v - base.rec.p[i]) < 1e-6));
  }
  // frame sampling sees the overlap up to a frame late, and when depends on the frame rate; CCD's earliest touch does not
  for (const o of out) assert.ok(o.rel.framed == null || (o.rel.framed >= o.rel.t - 1e-9 && o.rel.framed - o.rel.t < o.frameDt + 1e-9), `${o.fps} fps: framed ${o.rel.framed} vs ${o.rel.t}`);
  assert.ok(new Set(out.map(o => o.rel.framed)).size > 1, 'frame sampling depends on the frame rate');
  const ms = v => (v == null ? '-' : (v * 1000).toFixed(3));
  for (const o of out) t.diagnostic(`${o.fps} fps: press ${ms(o.rel.press)} contact (legacy) ${ms(o.rel.tc)} CCD ${ms(o.rel.t)} ${o.rec.zone} pad ${ms(o.rel.pad)} framed ${ms(o.rel.framed)} ms after release`);
});

test('the flag: legacy unless ?batcontact=shadow, sync or physical (or ?debug=batcontact); agreement is worked out from both', () => {
  assert.equal(contactMode(''), 'legacy');
  assert.equal(contactMode('?batcontact=shadow'), 'shadow');
  assert.equal(contactMode('?batcontact=sync&x=1'), 'sync');
  assert.equal(contactMode('?batcontact=physical'), 'physical');   // P3B, experimental
  assert.equal(contactMode('?batcontact=on'), 'legacy');
  assert.equal(contactMode('?debug=batcontact'), 'shadow');
  const a = agreement({ result: 'clean' }, { hit: true, zone: 'middle', order: 'bat' });
  assert.ok(a.contact && a.kind && !a.padFirst);
  const b = agreement({ result: 'edge', edgeType: 'inside' }, { hit: true, zone: 'middle', order: 'pad' });
  assert.ok(b.contact && !b.kind && b.padFirst && b.legacy === 'edge/inside');
  assert.ok(!agreement({ result: 'miss' }, { hit: true, zone: 'toe' }).contact);
  assert.ok(agreement({ result: 'miss' }, { hit: false }).contact);
});

test('the shot clips and rates are the ones the view plays', () => {
  assert.equal(shotClipFor('defend', 'back', false), 'shot_defendBack');
  assert.equal(shotClipFor('lofted', 'front', true), 'shot_stepOut');
  assert.equal(shotClipFor('nonsense', 'front', false), 'shot_defend');
  assert.equal(shotRate('leave', 0, 1), 1.6);
  assert.equal(shotRate('pull', 1, 1.25), CONTACT_T / 0.25);
  assert.equal(shotRate('pull', 1, 1.01), CONTACT_T / 0.03);
});

test('BatContact.find works in place: the same result and frames every call, none made', () => {
  const { sweep, ball, t0, tContact } = swing('shot_coverDrive');
  const C = new BatContact({ shape: 'model' });
  const R0 = C.find(sweep, ball, t0, tContact + 0.25), keep = [C.result, C.frame, C._fa, C._fb, C.bound], t = R0.t;
  for (let i = 0; i < 20; i++) assert.equal(C.find(sweep, ball, t0, tContact + 0.25).t, t);
  assert.deepEqual([C.result, C.frame, C.bound], [keep[0], keep[1], keep[4]]);
  assert.ok([C._fa, C._fb].every(f => keep.includes(f)), 'the two cell frames are swapped, never made');
});

test('a contact search costs well under a frame', (t) => {
  const { sweep, ball, t0, tContact } = swing('shot_coverDrive');
  const C = new BatContact({ shape: 'model' });
  C.find(sweep, ball, t0, tContact + 0.25);
  const n = 40, s = performance.now();
  for (let i = 0; i < n; i++) C.find(sweep, ball, t0, tContact + 0.25);
  const ms = (performance.now() - s) / n;
  assert.ok(ms < 8, `${ms.toFixed(2)} ms a search`);
  t.diagnostic(`${ms.toFixed(3)} ms a search (${C.result.steps} steps)`);
});
