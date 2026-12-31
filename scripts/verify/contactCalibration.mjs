// Contact calibration (P3A), headless: for every human-batted ball of the P0 baseline grid (scripts/battingBaseline.mjs,
// the same seeds, bowler kinds, shots, timing errors and guards), the sim's outcome and contact time next to what
// BatContact finds when the swing is aimed the legacy way (as legacy and shadow draw it) and the calibrated way (as
// sync mode draws it), for the worn body with the 3D bat and the built-in body with the built-in bat.
//
// Per ball: does the contact match the outcome (ContactAim.contactMatches: a clean hit on the middle or the face, each
// kind of edge on its edge, a miss on no bat), when the bat meets the ball against the sim's contact time, where the
// ball's centre is in the bat's frame against where the aim put it, how far the aim's passes left the bat from its
// target, a pad first, and the search's cost. Nothing here changes the sim: the outcome is read from its shotStart.
//
//   node scripts/verify/contactCalibration.mjs [--quick] [--passes N] [--out file.json]
// (The view's own aimShot also moves a defensive block's dodging foot clear of its pad, which this does not; the live
// check is scripts/verify/shadowLive.mjs with MODE=sync.)
import { writeFileSync } from 'node:fs';
import { CONFIG, SHOT_INPUTS, userMatch } from '../battingBaseline.mjs';
import { buildDeliverySim } from '../../src/game/MatchSim.js';
import { SWING_LEAD } from '../../src/game/DeliverySim.js';
import { GUARD, contactZ, shotFromInput, BATTER_X, STANCE_Z } from '../../src/game/ShotModel.js';
import { BatSweep } from '../../src/game/BatSweep.js';
import { BatContact, PathBall, BALL_RADIUS } from '../../src/game/BatContact.js';
import { swingAim, aimTarget, contactMatches, expectedContact, contactLabel, toRoot } from '../../src/game/ContactAim.js';
import { shotClipFor, shotRate } from '../../src/game/SwingAim.js';
import { playerScale } from '../../src/scene/Rig.js';

globalThis.performance ??= { now: () => Date.now() };
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const QUICK = process.argv.includes('--quick'), PASSES = +arg('--passes', 3), OUT = arg('--out', null);
const range = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const r6 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);

/** The P0 user ball up to the shot: the sim at the press, and its shotStart event (null if no shot was offered). */
export function shotBall({ seed, kind, input, err, guard }) {
  const g = userMatch(seed, kind);
  if (!g) return null;
  const sim = buildDeliverySim(g.m, { rng: g.rng, userTeamId: g.user });
  for (let i = 0; i < 200 && Math.abs(sim.guard - guard) > 1e-12; i++) {
    const step = GUARD.speed * 0.05 * sim.scale;
    sim.moveGuard(Math.max(-1, Math.min(1, (guard - sim.guard) / step)), 0.05);
  }
  for (let i = 0; i < 4000 && sim.phase !== 'flight'; i++) sim.update(1 / 60);
  if (sim.phase !== 'flight') return null;
  const sh = shotFromInput(input.button, input.sx, input.sy, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
  const tc = sim.tRelease + sim.plan.path.timeAtZ(contactZ(sh.shotId, sh.foot, sh.stepOut));
  const pressT = tc - SWING_LEAD * sim.deliveryScale + err * sim.deliveryScale;
  for (let i = 0; i < 4000 && sim.phase === 'flight' && sim.t < pressT - 1e-4; i++) {
    sim.update(Math.min(1 / 60, Math.max(1e-4, (pressT - sim.t) / sim.scale)));
  }
  sim.drainEvents();
  if (!(sim.phase === 'flight' && sim.inputShot({ button: input.button, sx: input.sx, sy: input.sy }))) return null;
  const ev = sim.drainEvents().find(e => e.type === 'shotStart');
  return ev ? { sim, ev } : null;
}

const BODIES = [{ name: 'worn', body: 'fielder', shape: 'model' }, { name: 'builtin', body: null, shape: 'builtin' }];
const sweep = new BatSweep(), ball = new PathBall();
const contact = { model: new BatContact({ shape: 'model' }), builtin: new BatContact({ shape: 'builtin' }) };

/** One ball, every body and aim. */
function measure(b, meta) {
  const { sim, ev } = b, leave = ev.shotId === 'leave';
  const tContact = leave ? (sim.tBallAtBatter ?? ev.t + 0.4) : ev.tContact;
  const legacy = leave ? { result: 'leave' } : ev.outcome;
  const clip = shotClipFor(ev.shotId, ev.foot, ev.stepOut), rate = shotRate(ev.shotId, ev.t, tContact);
  const out = { ...meta, shot: ev.shotId, clip, kind: sim.plan.kind, timing: legacy.timing ?? sim.shot?.outcome?.timing ?? null,
    legacy: legacy.result, edgeType: legacy.edgeType || null, reason: legacy.reason || null, want: expectedContact(legacy), v: {} };
  for (const B of BODIES) for (const aimKind of ['legacy', 'calibrated']) {
    const scale = playerScale('p_fixed', B.body);
    const spec = { clip, t0: ev.t, rate, aim: null, x: BATTER_X + (sim.guard || 0), z: STANCE_Z, yaw: Math.PI / 2, scale,
      missed: legacy.result === 'miss', body: B.body };
    sweep.setShot(spec);
    spec.aim = swingAim(aimKind, { sweep, shot: spec, outcome: legacy, path: sim.plan.path, tRelease: sim.tRelease, tContact, shape: B.shape, passes: PASSES, measure: true });
    sweep.setShot(spec);
    ball.set(sim.plan.path, sim.tRelease);
    const C = contact[B.shape], t0 = performance.now();
    const end = Math.min(sim.tRelease + sim.plan.path.duration, tContact + 0.25);
    const R = C.find(sweep, ball, spec.t0, end);
    const ms = performance.now() - t0;
    const rec = { hit: R.hit, zone: R.zone, edgeSide: R.edgeSide, upSide: R.upSide };
    const v = { match: contactMatches(legacy, rec), got: contactLabel(rec), ms: r6(ms), steps: R.steps, pad: R.pad.hit ? R.pad.side : null,
      order: R.order, minDistance: r6(R.minDistance), residual: spec.aim?.residual ? r6(Math.hypot(...spec.aim.residual)) : null,
      resVec: spec.aim?.residual ? spec.aim.residual.map(r6) : null, reachMove: r6(spec.aim?.reachMove), shift: r6(spec.aim?.shift),
      along: r6(spec.aim?.along), twist: spec.aim?.plan ? r6(spec.aim.plan.twist * 180 / Math.PI) : null,
      // the pad touch: how long before the bat's (s), how high (m), and the sim's contact time against it (s)
      padLead: R.pad.hit && R.hit ? r6(R.t - R.pad.t) : null, padY: R.pad.hit ? r6(R.pad.p[1]) : null,
      padDt: R.pad.hit ? r6(R.pad.t - tContact) : null };
    // how deep the ball goes into the pads (m; negative inside) from the pad touch to the bat's, sampled every 0.5 ms
    if (R.pad.hit) {
      const f = C.frame, P = [0, 0, 0], tEnd = R.hit ? R.t : Math.min(end, R.pad.t + 0.03);
      let deep = Infinity;
      for (let t = R.pad.t; t <= tEnd + 1e-9; t += 5e-4) {
        if (!sweep.at(t, f) || !C.posePads(sweep, f)) continue;
        ball.at(t, P);
        deep = Math.min(deep, C.padDistance(sweep, f, P, null));
      }
      v.padDepth = Number.isFinite(deep) ? r6(deep) : null;
    }
    // where the ball is against the front pad when the bat meets it (root space): the ball, the front pad's box centre,
    // the ball's direction
    if (R.hit && C.pads && sweep.at(R.t, C.frame) && C.posePads(sweep, C.frame)) {
      const P = [0, 0, 0], V = [0, 0, 0], L = C.frame.pads.L, c = C.pads.L.c, q = L.q;
      ball.at(R.t, P, V);
      const b = toRoot({ x: P[0], y: P[1], z: P[2] }, spec), w = toRoot({ x: V[0] + spec.x, y: V[1], z: V[2] + spec.z }, spec);
      const tx = 2 * (q[1] * c[2] - q[2] * c[1]), ty = 2 * (q[2] * c[0] - q[0] * c[2]), tz = 2 * (q[0] * c[1] - q[1] * c[0]);
      const pc = [L.p[0] + c[0] + q[3] * tx + q[1] * tz - q[2] * ty, L.p[1] + c[1] + q[3] * ty + q[2] * tx - q[0] * tz, L.p[2] + c[2] + q[3] * tz + q[0] * ty - q[1] * tx];
      v.atBat = { ball: b.map(r6), pad: pc.map(r6), dir: w.map(r6) };
    }
    if (R.hit) {
      v.dt = r6(R.t - tContact); v.vn = r6(R.vn); v.grazing = R.grazing; v.synced = R.synced;
      v.angle = r6(Math.asin(Math.min(1, -R.vn / R.speed)) * 180 / Math.PI); v.n = R.nLocal.map(r6); v.speed = r6(R.speed);
      // the ball's centre in the bat's frame at contact against where the aim put it (calibrated target, or the legacy
      // 5 cm in front of the axis at the middle)
      const r = BALL_RADIUS / scale, c = [0, 1, 2].map(i => R.local[i] + R.nLocal[i] * r);
      const along = spec.aim?.along ?? 0.62, tgt = aimTarget(legacy, B.shape, scale);
      const [lx, lz] = tgt ? tgt(along, C.frame.y, C.frame.z) : [0, 0.05];   // (the frame is left at the contact)
      v.centreErr = r6(Math.hypot(c[0] - lx, c[1] + along, c[2] - lz));
      v.local = c.map(r6);
    }
    out.v[`${B.name}.${aimKind}`] = v;
  }
  return out;
}

function main() {
  // ------------------------------------------------------------------ the grid
  const U = CONFIG.user, Q = CONFIG.quick.user;
  const grid = [];
  const spec = QUICK ? Q : U;
  for (const kind of spec.kinds) for (const guard of spec.guards || [0]) for (const input of SHOT_INPUTS) for (const err of spec.timingErrors) for (const seed of range(spec.seeds)) grid.push({ seed, kind, input, err, guard });
  if (!QUICK) for (const guard of U.guardSweep.guards) for (const input of SHOT_INPUTS) for (const err of U.guardSweep.timingErrors) for (const seed of range(U.guardSweep.seeds)) for (const kind of U.kinds) grid.push({ seed, kind, input, err, guard });
  
  const t0 = performance.now(), rows = [];
  for (const g of grid) {
    const b = shotBall(g);
    if (!b) continue;
    rows.push(measure(b, { seed: g.seed, input: g.input.name, err: g.err, guard: g.guard }));
  }
  console.log(`${rows.length} balls in ${Math.round(performance.now() - t0)} ms (passes ${PASSES})`);
  
  // ------------------------------------------------------------------ tables
  const pct = (a, n) => (n ? (100 * a / n).toFixed(1) + '%' : '-');
  const q = (vals, p) => { const s = vals.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };
  const ms3 = v => (v == null ? '-' : (v * 1000).toFixed(2));
  const mm = v => (v == null ? '-' : (v * 1000).toFixed(1));
  const VARIANTS = ['worn.legacy', 'worn.calibrated', 'builtin.legacy', 'builtin.calibrated'];
  function table(title, key) {
    const groups = {};
    for (const r of rows) (groups[key(r)] ||= []).push(r);
    console.log(`\n${title}`);
    console.log(['group'.padEnd(26), 'n'.padStart(5), ...VARIANTS.map(v => v.padStart(19))].join(''));
    for (const [k, list] of Object.entries(groups).sort()) {
      console.log([k.padEnd(26), String(list.length).padStart(5), ...VARIANTS.map(v => pct(list.filter(r => r.v[v].match).length, list.length).padStart(19))].join(''));
    }
  }
  table('Contact matches the outcome, by expected contact', r => r.want);
  table('... by legacy outcome', r => r.legacy + (r.edgeType ? '/' + r.edgeType : ''));
  table('... by shot', r => r.input);
  table('... by bowler kind', r => r.kind);
  table('... by timing class', r => r.timing || 'none');
  
  console.log('\nWhen the bat meets the ball against the sim\'s contact (ms; contacts that match), and where (mm: the ball\'s centre in the bat\'s frame against the aim\'s target)');
  for (const v of VARIANTS) {
    const hits = rows.filter(r => r.v[v].match && r.v[v].dt != null);
    const dt = hits.map(r => r.v[v].dt), err = hits.map(r => r.v[v].centreErr), res = rows.map(r => r.v[v].residual).filter(x => x != null);
    const adt = dt.map(Math.abs);
    console.log(`${v.padEnd(20)} n ${String(hits.length).padStart(5)}  dt p5 ${ms3(q(dt, 0.05))} p50 ${ms3(q(dt, 0.5))} p95 ${ms3(q(dt, 0.95))} |dt| p95 ${ms3(q(adt, 0.95))} max ${ms3(q(adt, 1))}  centre p50 ${mm(q(err, 0.5))} p95 ${mm(q(err, 0.95))} max ${mm(q(err, 1))}  aim residual p50 ${mm(q(res, 0.5))} p95 ${mm(q(res, 0.95))} max ${mm(q(res, 1))}`);
  }
  console.log('\nWhat the bat meets, by expected contact (worn body, 3D bat)');
  for (const v of ['worn.legacy', 'worn.calibrated']) {
    const groups = {};
    for (const r of rows) { const g = (groups[r.want] ||= {}); g[r.v[v].got] = (g[r.v[v].got] || 0) + 1; }
    console.log(`  ${v}`);
    for (const [w, g] of Object.entries(groups)) console.log(`    ${w.padEnd(9)} ${Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  }
  console.log('\nPad first, and the search');
  for (const v of VARIANTS) {
    const padFirst = rows.filter(r => r.v[v].order === 'pad').length, msv = rows.map(r => r.v[v].ms), st = rows.map(r => r.v[v].steps);
    console.log(`${v.padEnd(20)} pad first ${String(padFirst).padStart(4)} (${pct(padFirst, rows.length)})  search ms p50 ${q(msv, 0.5)?.toFixed(3)} p95 ${q(msv, 0.95)?.toFixed(3)} max ${q(msv, 1)?.toFixed(3)}  steps p95 ${q(st, 0.95)} max ${q(st, 1)}`);
  }
  const bad = rows.filter(r => !r.v['worn.calibrated'].match);
  console.log(`\nworn.calibrated mismatches: ${bad.length}`);
  for (const r of bad.slice(0, 40)) {
    const v = r.v['worn.calibrated'];
    console.log(`  ${r.kind} s${r.seed} ${r.input} err ${r.err} g ${r.guard} ${r.legacy}${r.edgeType ? '/' + r.edgeType : ''}${r.reason ? ' (' + r.reason + ')' : ''} -> ${v.got} dt ${ms3(v.dt)} min ${mm(v.minDistance)} res ${mm(v.residual)} order ${v.order}`);
  }
  if (OUT) { writeFileSync(OUT, JSON.stringify(rows)); console.log('wrote', OUT); }
}

if (process.argv[1] && process.argv[1].endsWith('contactCalibration.mjs')) main();
