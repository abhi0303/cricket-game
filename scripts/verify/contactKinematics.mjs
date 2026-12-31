// Contact kinematics (P3A), headless: what BatContact reports at a contact against independent measures, for the
// contacts it finds on P0 baseline balls (scripts/battingBaseline.mjs seeds, both bowler kinds, every shot input, a
// spread of timing errors), the swing aimed the calibrated way (sync mode), for the worn body with the 3D bat and
// the built-in body with the built-in bat. Nothing here changes the sim.
//
//  - the bat's velocity at the contact point (result.batV: a central difference of the same bat-space point, h 0.01 ms)
//    against other steps (down to 2e-6 s, the reference), and against what one rendered frame's difference gives at
//    30, 60 and 144 fps (why a physical launch must take the bat's velocity at the contact's own time);
//  - the normal and the contact point against the bat's own mesh (the GLB's triangles, the built-in bat's rebuilt):
//    the ball's surface to the mesh at the contact (the hull contains the mesh: never negative), and the angle between
//    the hull's normal and the mesh's (from its nearest point to the ball's centre);
//  - the relative velocity and the normal together: the mesh's gap's rate of change at the contact against vRel . n
//    on the mesh's normal, and BatContact's approach speed (vn) against that;
//  - the bats' face profiles and handle axes (the conventions BatContact's frame assumes): face and back, both edges.
//   node scripts/verify/contactKinematics.mjs [--quick] [--out file.json]
import { writeFileSync } from 'node:fs';
import { SHOT_INPUTS } from '../battingBaseline.mjs';
import { shotBall } from './contactCalibration.mjs';
import { modelTriangles, builtinTriangles } from '../batHulls.mjs';
import { BatSweep, newBatFrame } from '../../src/game/BatSweep.js';
import { BatContact, BatShape, PathBall, BALL_RADIUS } from '../../src/game/BatContact.js';
import { HULLS, HULL_K } from '../../src/game/BatHulls.js';
import { swingAim } from '../../src/game/ContactAim.js';
import { shotClipFor, shotRate } from '../../src/game/SwingAim.js';
import { BATTER_X, STANCE_Z } from '../../src/game/ShotModel.js';
import { playerScale } from '../../src/scene/Rig.js';

globalThis.performance ??= { now: () => Date.now() };
const QUICK = process.argv.includes('--quick'), OUT = (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf('--out'));
const q = (a, p) => { a = a.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN; };
const stats = (a, k = 1, d = 3) => `p50 ${(q(a, 0.5) * k).toFixed(d)} p95 ${(q(a, 0.95) * k).toFixed(d)} max ${(q(a, 1) * k).toFixed(d)}`;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = v => Math.hypot(v[0], v[1], v[2]);

/** The closest point of triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5). */
function closest(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (o, u, s, v = [0, 0, 0], t = 0) => [o[0] + u[0] * s + v[0] * t, o[1] + u[1] * s + v[1] * t, o[2] + u[2] * s + v[2] * t];
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return at(b, sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6)));
  const den = 1 / (va + vb + vc);
  return at(a, ab, vb * den, ac, vc * den);
}

/** A mesh's triangles banded by height, for the nearest point to a bat-space point. */
function meshIndex(T) {
  const tris = T.map(t => ({ t, y0: Math.min(t[0][1], t[1][1], t[2][1]), y1: Math.max(t[0][1], t[1][1], t[2][1]) }));
  return p => {
    let best = Infinity, at = null;
    for (const r of tris) {
      if (r.y0 > p[1] + 0.12 || r.y1 < p[1] - 0.12) continue;
      const c = closest(p, ...r.t), d = len(sub(p, c));
      if (d < best) { best = d; at = c; }
    }
    return { d: best, at };
  };
}

const BODIES = [
  { name: 'worn, 3D bat', body: 'fielder', shape: 'model', mesh: meshIndex(modelTriangles()) },
  { name: 'built-in body and bat', body: null, shape: 'builtin', mesh: meshIndex(builtinTriangles()) },
];
const HS = [1e-2, 5e-3, 2e-3, 1e-3, 5e-4, 2.5e-4, 1e-4, 5e-5, 2e-5, 1e-5];
const FPS = [30, 60, 144];

function main() {
  const sweep = new BatSweep(), ball = new PathBall(), fa = newBatFrame(), fb = newBatFrame();
  const contact = { model: new BatContact({ shape: 'model' }), builtin: new BatContact({ shape: 'builtin' }) };
  const rows = { model: [], builtin: [] };
  const seeds = QUICK ? [1001, 1002, 1003] : [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008];
  const errs = QUICK ? [-0.05, 0, 0.05] : [-0.1, -0.05, -0.025, 0, 0.025, 0.05, 0.1];
  for (const kind of ['pace', 'spin']) for (const input of SHOT_INPUTS) for (const err of errs) for (const seed of seeds) {
    const b = shotBall({ seed, kind, input, err, guard: 0 });
    if (!b || b.ev.shotId === 'leave' || !b.ev.outcome || b.ev.outcome.result === 'miss') continue;
    const { sim, ev } = b, tContact = ev.tContact;
    for (const B of BODIES) {
      const scale = playerScale('p_fixed', B.body);
      const spec = { clip: shotClipFor(ev.shotId, ev.foot, ev.stepOut), t0: ev.t, rate: shotRate(ev.shotId, ev.t, tContact), aim: null,
        x: BATTER_X + (sim.guard || 0), z: STANCE_Z, yaw: Math.PI / 2, scale, missed: false, body: B.body };
      sweep.setShot(spec);
      spec.aim = swingAim('calibrated', { sweep, shot: spec, outcome: ev.outcome, path: sim.plan.path, tRelease: sim.tRelease, tContact, shape: B.shape, passes: 8 });
      sweep.setShot(spec);
      ball.set(sim.plan.path, sim.tRelease);
      const C = contact[B.shape], R = C.find(sweep, ball, spec.t0, Math.min(sim.tRelease + sim.plan.path.duration, tContact + 0.25));
      if (!R.hit) continue;
      const t = R.t, [lx, ly, lz] = R.local, s = scale;
      const P = (tt, f) => { const F = sweep.at(tt, f); return F ? [0, 1, 2].map(i => F.H[i] + s * (F.x[i] * lx + F.y[i] * ly + F.z[i] * lz)) : null; };
      const D = h => { const a = P(t - h, fa), c = P(t + h, fb); return a && c ? sub(c, a).map(v => v / (2 * h)) : null; };
      // the reference: a central difference 2 microseconds either side (first order at the contact key, where the bat's
      // acceleration jumps, so Richardson's extrapolation does not apply; round-off here is about 1e-8 m/s)
      const ref = D(2e-6);
      if (!ref) continue;
      const row = { shot: ev.shotId, kind, zone: R.zone, speed: len(ref), relSpeed: R.speed };
      row.batV = len(sub(R.batV, ref));                          // BatContact's own (h 5e-4)
      row.h = HS.map(h => { const v = D(h); return v ? len(sub(v, ref)) : null; });
      // one rendered frame, back from the contact (the best a frame difference can do: a frame ending at the contact)
      const p0 = P(t, fa);
      row.frame = FPS.map(fps => {
        const dt = sim.deliveryScale / fps, a = P(t - dt, fb);
        return a ? len(sub(sub(p0, a).map(v => v / dt), ref)) : null;
      });
      const hg = 1e-5;
      row.vn = R.vn;
      // the mesh: the ball's centre (bat space, nominal size) to its nearest point, and the normal there
      const r = BALL_RADIUS / s, c = [lx + R.nLocal[0] * r, ly + R.nLocal[1] * r, lz + R.nLocal[2] * r], m = B.mesh(c);
      const mn = sub(c, m.at).map(v => v / m.d);
      row.meshGap = (m.d - r) * s;                                 // the ball's surface to the mesh, m (>= 0: hull contains mesh)
      row.normalDeg = Math.acos(Math.min(1, mn[0] * R.nLocal[0] + mn[1] * R.nLocal[1] + mn[2] * R.nLocal[2])) * 180 / Math.PI;
      // the approach speed on the mesh: the mesh's gap's rate of change (the ball's centre to the mesh, the bat posed a
      // moment either side) against vRel . n_mesh (the bat point's velocity from Richardson, the ball's from its path's
      // slope), and against what BatContact reports (vn: its velocities and its hull's normal)
      const pa = [0, 0, 0], pb = [0, 0, 0]; ball.at(t - hg, pa); ball.at(t + hg, pb);
      const slope = sub(pb, pa).map(v => v / (2 * hg)), vr = sub(slope, ref);
      const F = sweep.at(t, fa), N = [0, 1, 2].map(i => F.x[i] * mn[0] + F.y[i] * mn[1] + F.z[i] * mn[2]);
      row.vnMesh = vr[0] * N[0] + vr[1] * N[1] + vr[2] * N[2];
      const meshGapAt = tt => {
        const G = sweep.at(tt, fb), p = [0, 0, 0]; ball.at(tt, p);
        const d = sub(p, G.H), cc = [0, 1, 2].map(k => { const A = [G.x, G.y, G.z][k]; return (d[0] * A[0] + d[1] * A[1] + d[2] * A[2]) / s; });
        return B.mesh(cc).d * s - BALL_RADIUS;
      };
      row.meshRateErr = Math.abs((meshGapAt(t + hg) - meshGapAt(t - hg)) / (2 * hg) - row.vnMesh);
      row.vnErr = Math.abs(R.vn - row.vnMesh);
      row.ballVErr = len(sub(R.ballV, slope));
      // diagnostics: the hull's normal against its own distance's gradient (a conservative bound, not the exact
      // distance this far out, so its gradient need not be the normal); where on the clip the contact is
      const e = 1e-6, Sh = C.shape, gd = [0, 1, 2].map(i => { const a = c.slice(), b = c.slice(); a[i] -= e; b[i] += e; return (Sh.distance(...b) - Sh.distance(...a)) / (2 * e); });
      row.gradDeg = Math.acos(Math.min(1, (gd[0] * R.nLocal[0] + gd[1] * R.nLocal[1] + gd[2] * R.nLocal[2]) / len(gd))) * 180 / Math.PI;
      row.ct = R.ct; row.clip = R.clip; row.local = R.local.slice(); row.nLocal = R.nLocal.slice();
      rows[B.shape].push(row);
    }
  }

  for (const B of BODIES) {
    const R = rows[B.shape];
    console.log(`\n${B.name}: ${R.length} contacts (calibrated aim)`);
    console.log(`  bat speed at the contact point ${stats(R.map(r => r.speed), 1, 2)} m/s; ball relative to bat ${stats(R.map(r => r.relSpeed), 1, 2)} m/s`);
    console.log(`  bat-point velocity, error against a central difference at h 2e-6 s, m/s:`);
    console.log(`    BatContact (central, h 1e-5)  ${stats(R.map(r => r.batV), 1, 6)}`);
    HS.forEach((h, i) => console.log(`    central h ${String(h).padEnd(7)}           ${stats(R.map(r => r.h[i]), 1, 6)}`));
    FPS.forEach((f, i) => console.log(`    one rendered frame at ${String(f).padStart(3)} fps  ${stats(R.map(r => r.frame[i]), 1, 3)}   (relative ${stats(R.map(r => r.frame[i] / r.speed), 100, 1)} %)`));
    console.log(`  approach speed (vn ${stats(R.map(r => -r.vn), 1, 2)} m/s): the mesh's gap rate vs vRel.n_mesh ${stats(R.map(r => r.meshRateErr), 1, 5)} m/s; BatContact's vn vs vRel.n_mesh ${stats(R.map(r => r.vnErr), 1, 4)} m/s`);
    console.log(`  ball velocity (the path's samples) vs its position's slope ${stats(R.map(r => r.ballVErr), 1, 4)} m/s; hull normal vs its distance's gradient ${stats(R.map(r => r.gradDeg), 1, 2)} deg`);
    console.log(`  ball surface to the mesh at the contact ${stats(R.map(r => r.meshGap), 1000, 3)} mm (min ${(Math.min(...R.map(r => r.meshGap)) * 1000).toFixed(3)} mm)`);
    const zones = [...new Set(R.map(r => r.zone))];
    for (const z of zones) {
      const Z = R.filter(r => r.zone === z);
      console.log(`  normal vs the mesh's, ${z.padEnd(10)} n ${String(Z.length).padStart(4)}  ${stats(Z.map(r => r.normalDeg), 1, 2)} deg   gap to mesh ${stats(Z.map(r => r.meshGap), 1000, 2)} mm`);
    }
  }

  // the bats' frames: the face (+z) and back, the edges (+x the inside edge), and the handle's line
  console.log('\nbat frames (bat space, mm; y down the bat from the handle top; the hull\'s supports):');
  for (const name of ['model', 'builtin']) {
    const S = new BatShape(name), K = HULL_K;
    const at = y => [S.support(y, K / 4), -S.support(y, (3 * K) / 4), S.support(y, 0), -S.support(y, K / 2)].map(v => (v * 1000).toFixed(1));
    console.log(`  ${name}:  y      face(+z)  back(-z)  inside(+x) outside(-x)`);
    for (const y of [-0.05, -0.15, -0.25, -0.3, -0.4, -0.5, -0.6, -0.7, -0.8]) console.log(`         ${y.toFixed(2).padStart(5)}  ${at(y).map(v => v.padStart(8)).join('  ')}`);
  }
  const T = modelTriangles(), cen = (a, b) => { const V = T.flat().filter(v => v[1] <= a && v[1] >= b); return [0, 2].map(i => V.reduce((s, v) => s + v[i], 0) / V.length); };
  const top = cen(-0.02, -0.06), low = cen(-0.2, -0.24), dy = 0.18;
  console.log(`  model handle line (vertex centroids at y -0.04 and -0.22): x ${(top[0] * 1000).toFixed(1)} -> ${(low[0] * 1000).toFixed(1)} mm, z ${(top[1] * 1000).toFixed(1)} -> ${(low[1] * 1000).toFixed(1)} mm: leans ${(Math.atan2(Math.hypot(low[0] - top[0], low[1] - top[1]), dy) * 180 / Math.PI).toFixed(2)} deg off the bat's y`);
  if (OUT) writeFileSync(OUT, JSON.stringify(rows));
}

main();
