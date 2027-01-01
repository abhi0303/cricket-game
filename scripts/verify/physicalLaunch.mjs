// The experimental physical launch (P3B), headless, against the P0 baselines: every P0 set (AI v AI t20, odi and test
// matches; the human-batting grid and guard sweep) played twice, legacy (must still give the P0 fingerprints) and with
// the launcher (PhysicalLaunch: ?batcontact=physical's sim). Nothing here changes the game.
//
// Reports, legacy against physical: runs per ball, balls per wicket, clean / edge / miss, the launch speed (mean,
// median, p95, max: the speed each hit actually left the bat with), boundaries; by bowler kind, shot, timing class and
// the gate's decision (eligible, or why not). Checks: the same decisions at 30, 60 and 144 Hz; bat-first against
// pad-first order, and that the ball neither went through the bat before the contact nor meets bat or pads after the
// launch (brute force, a sample); the fastest impacts; no NaN or infinite values; plan()'s cost, the contact searches'
// steps, and the heap each sim step (the crease shuffle) and each plan take.
//
//   node --expose-gc scripts/verify/physicalLaunch.mjs [--quick] [--out file.json]
import { writeFileSync, readFileSync } from 'node:fs';
import { CONFIG, SHOT_INPUTS, runCpu, userBall, userMatch, fingerprint, BASELINE_PATH } from '../battingBaseline.mjs';
import { buildDeliverySim } from '../../src/game/MatchSim.js';
import { PhysicalLaunch, GATE } from '../../src/game/PhysicalLaunch.js';
import { IMPACT_LIMITS } from '../../src/game/BatImpact.js';

globalThis.performance ??= { now: () => Date.now() };
const QUICK = process.argv.includes('--quick'), OUT = (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf('--out'));
const range = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(1)), f2 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(2)), f3 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(3));
const pct = (a, b) => (b ? (100 * a) / b : NaN);
const q = (a, p) => { a = a.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN; };
const mean = a => { a = a.filter(Number.isFinite); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN; };
const max = a => a.filter(Number.isFinite).reduce((m, x) => Math.max(m, x), -Infinity);
const min = a => a.filter(Number.isFinite).reduce((m, x) => Math.min(m, x), Infinity);
const norm = v => Math.hypot(v[0], v[1], v[2]);
const finite = a => a.every(Number.isFinite);
const stored = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
const log = (...a) => console.error(...a);

// ------------------------------------------------------------------ the launcher, every decision collected
const launcher = new PhysicalLaunch().warm();
const plan = launcher.plan.bind(launcher);
let current = null, bruteLeft = { clean: QUICK ? 60 : 250, after: QUICK ? 40 : 150, order: QUICK ? 60 : 250 };
const decisions = [];   // { set, why, eligible, order, tie, padSide, steps, afterSteps, ms, batSpeed, ballSpeed, vn, speed, separation, e, mEff, residualMm, dtMs, zone, nonFinite }
const brute = { clean: [], after: [], order: [] };
launcher.plan = sim => {
  const d = plan(sim);
  if (current) decisions.push(collect(d, sim));
  return d;
};

function collect(d, sim) {
  const c = d.contact, L = d.launch;
  const o = {
    set: current, why: d.eligible ? 'eligible' : d.why, eligible: d.eligible, ms: d.ms, residualMm: d.residualMm ?? null,
    order: c ? c.order : null, tie: !!(c?.hit && c.pad && Math.abs(c.pad.t - c.t) * 1000 <= GATE.tieMs), padSide: c?.pad?.side ?? null,
    steps: c ? c.steps : null, afterSteps: d.after ? d.after.steps : null, dtMs: c?.dtMs ?? null, zone: c?.zone ?? null,
    batSpeed: c?.hit ? norm(c.batV) : null, ballSpeed: c?.hit ? norm(c.ballV) : null, vn: c?.hit ? c.vn : null,
    speed: L?.speed ?? null, separation: L?.separation ?? null, e: L?.e ?? null, mEff: L?.mEff ?? null, nonFinite: 0,
  };
  if (c?.hit && !finite([...c.p, ...c.n, ...c.ballV, ...c.batV, c.vn])) o.nonFinite++;
  if (L && !finite([...L.v, ...L.p, L.speed, L.dir, L.elev, L.e, L.mEff, L.vn, L.separation])) o.nonFinite++;
  if (!Number.isFinite(d.ms)) o.nonFinite++;
  // brute force (the launcher's swing, ball and post-impact path are still this plan's), timed apart from the run
  const t0 = performance.now(), C = launcher.contact[sim.physical.shape] || launcher.contact.model;
  if (d.eligible && bruteLeft.clean > 0) { bruteLeft.clean--; brute.clean.push(bruteClean(C, d)); }
  else if (L && (d.why === 'bat re-contact' || d.why === 'pad after impact') && bruteLeft.after > 0) { bruteLeft.after--; brute.after.push(bruteAfter(C, d)); }
  if (c && (c.hit || c.pad) && !c.initialOverlap && bruteLeft.order > 0) { bruteLeft.order--; brute.order.push(bruteOrder(C, d)); }
  bruteMs[current] = (bruteMs[current] || 0) + performance.now() - t0;
  return o;
}
const bruteMs = {};

/** A touch, as BatContact finds one: the gap within its tolerance (TOI_EPS, 0.1 mm). */
const TOUCH = 1e-4;
/** Bat and pad gaps over [a, b] every h s on the launcher's current swing against `ball`: minima and first touches. */
function scan(C, ball, a, b, h) {
  let bat = Infinity, pad = Infinity, tBat = null, tPad = null, tBatMin = a, tPadMin = a;
  for (let t = a; t <= b + 1e-12; t += h) {
    const g = C.gap(launcher.sweep, ball, t), pg = C.padGap;
    if (g < bat) { bat = g; tBatMin = t; }
    if (pg < pad) { pad = pg; tPadMin = t; }
    if (tBat == null && g <= TOUCH) tBat = t;
    if (tPad == null && pg <= TOUCH) tPad = t;
  }
  return { bat, pad, tBat, tPad, tBatMin, tPadMin };
}

/** An eligible launch: nothing touched the ball before the contact, and nothing touches it for GATE.afterS after. */
function bruteClean(C, d) {
  const L = d.launch;
  const before = scan(C, launcher.ball, Math.max(d.spec.t0, L.t - 0.15), L.t - 5e-5, 1e-4);
  const after = scan(C, launcher.after, L.t + 2e-4, L.t + GATE.afterS, 1e-4);
  return { beforeBatMm: before.bat * 1000, beforePadMm: before.pad * 1000, afterBatMm: after.bat * 1000, afterPadMm: after.pad * 1000, searchMinMm: d.after.minDistanceMm };
}

/** A launch the search refused (bat re-contact, pad after impact): the brute force finds the touch too. */
function bruteAfter(C, d) {
  const L = d.launch;
  let after = scan(C, launcher.after, L.t + 2e-4, L.t + GATE.afterS, 5e-5), refined = false;
  const touched = a => (d.why === 'bat re-contact' ? a.bat <= TOUCH : a.pad <= TOUCH);
  if (!touched(after)) {   // a graze shorter than the grid: again round the closest moment at 1 us
    const tm = d.why === 'bat re-contact' ? after.tBatMin : after.tPadMin;
    after = scan(C, launcher.after, tm - 1e-4, tm + 1e-4, 1e-6); refined = true;
  }
  return { why: d.why, found: touched(after), refined, batMm: after.bat * 1000, padMm: after.pad * 1000 };
}

/** The order of the first bat and pad touches, brute force at 0.02 ms round the search's first touch (0.1 ms before). */
function bruteOrder(C, d) {
  const c = d.contact;
  const tFirst = Math.min(c.hit ? c.t : Infinity, c.pad ? c.pad.t : Infinity);
  const early = scan(C, launcher.ball, d.spec.t0, tFirst - 0.02, 1e-4);
  const fine = scan(C, launcher.ball, tFirst - 0.02, tFirst + 0.01, 2e-5);
  const tBat = early.tBat ?? fine.tBat, tPad = early.tPad ?? fine.tPad;
  const bruteOrder = tBat == null && tPad == null ? null : tPad == null || (tBat != null && tBat <= tPad) ? 'bat' : 'pad';
  const close = tBat != null && tPad != null && Math.abs(tBat - tPad) < 1e-4;   // within the grid's resolution
  return { search: c.order, brute: bruteOrder, close, agree: close || bruteOrder === c.order, dtMs: tBat != null && tPad != null ? (tPad - tBat) * 1000 : null };
}

// ------------------------------------------------------------------ the runs
const SETS = QUICK
  ? { cpu: [{ ...CONFIG.cpu[0], seeds: [1, 3] }], user: { ...CONFIG.user, seeds: [1001, 1004] }, sweep: null }
  : { cpu: CONFIG.cpu, user: CONFIG.user, sweep: { ...CONFIG.user, ...CONFIG.user.guardSweep } };

function userGrid(spec, L) {
  const out = [];
  for (const kind of spec.kinds) for (const guard of spec.guards) for (const input of SHOT_INPUTS) for (const err of spec.timingErrors) for (const seed of range(spec.seeds)) {
    const r = userBall({ seed, kind, input, err, guard, launcher: L });
    if (r) out.push(r);
  }
  return out;
}

const runs = {}, timing = {}, fingerprints = {};
function run(name, fn) {
  const t0 = performance.now();
  current = null;
  const legacy = fn(null);
  const tL = performance.now() - t0;
  current = name;
  const t1 = performance.now();
  const physical = fn(launcher);
  const tP = performance.now() - t1 - (bruteMs[name] || 0);
  current = null;
  runs[name] = { legacy, physical };
  timing[name] = { balls: legacy.length, legacyMsPerBall: tL / legacy.length, physicalMsPerBall: tP / physical.length };
  fingerprints[name] = fingerprint(legacy);
  log(`${name}: ${legacy.length} balls, legacy ${Math.round(tL)} ms, physical ${Math.round(tP)} ms`);
}
for (const spec of SETS.cpu) run(`cpu.${spec.name}`, L => runCpu(spec, L ? { launcher: L } : {}));
run('user.grid', L => userGrid(SETS.user, L));
if (SETS.sweep) run('user.guardSweep', L => userGrid(SETS.sweep, L));

// ------------------------------------------------------------------ P0 fingerprints
const p0 = QUICK ? null : {
  'cpu.t20': [stored.cpu.t20.fingerprint, fingerprints['cpu.t20']],
  'cpu.odi': [stored.cpu.odi.fingerprint, fingerprints['cpu.odi']],
  'cpu.test': [stored.cpu.test.fingerprint, fingerprints['cpu.test']],
  'user.grid': [stored.user.fingerprint, fingerprints['user.grid']],
  'user.guardSweep': [stored.user.guardSweepFingerprint, fingerprints['user.guardSweep']],
};

// ------------------------------------------------------------------ statistics
const hitSpeed = (r, physical) => (physical && r.used ? r.used[1] : r.launch?.[0]);
const isHit = r => r.res === 'clean' || r.res === 'edge';
function stats(list, physical) {
  const n = list.length, runsTotal = list.reduce((s, r) => s + (r.runs || 0), 0), outs = list.filter(r => r.out).length;
  const hits = list.filter(isHit), sp = hits.map(r => hitSpeed(r, physical));
  const res = k => pct(list.filter(r => r.res === k).length, n);
  return {
    balls: n, runsPerBall: runsTotal / Math.max(1, n), ballsPerWicket: outs ? n / outs : null, wickets: outs,
    clean: res('clean'), edge: res('edge'), miss: res('miss'), leave: pct(list.filter(r => !r.res || r.res === 'leave').length, n),
    boundary: pct(list.filter(r => r.boundary).length, n), fours: pct(list.filter(r => r.boundary === 4).length, n), sixes: pct(list.filter(r => r.boundary === 6).length, n),
    speed: { n: sp.filter(Number.isFinite).length, mean: mean(sp), median: q(sp, 0.5), p95: q(sp, 0.95), max: max(sp) },
    physicalHits: physical ? list.filter(r => r.used?.[0] === 1).length : 0, hits: hits.length,
  };
}
const reasonOf = r => (!r.phys ? (r.shot && r.shot !== 'leave' ? 'no plan' : 'no shot') : r.phys.ok ? 'eligible' : r.phys.why);
const group = (list, key) => { const o = {}; list.forEach((r, i) => (o[key(r)] ||= []).push(i)); return o; };

const summary = {};
for (const [name, R] of Object.entries(runs)) summary[name] = { legacy: stats(R.legacy, false), physical: stats(R.physical, true) };
const cpuL = Object.entries(runs).filter(([k]) => k.startsWith('cpu.')).flatMap(([, R]) => R.legacy);
const cpuP = Object.entries(runs).filter(([k]) => k.startsWith('cpu.')).flatMap(([, R]) => R.physical);
const userL = Object.entries(runs).filter(([k]) => k.startsWith('user.')).flatMap(([, R]) => R.legacy);
const userP = Object.entries(runs).filter(([k]) => k.startsWith('user.')).flatMap(([, R]) => R.physical);
summary['cpu (all)'] = { legacy: stats(cpuL, false), physical: stats(cpuP, true) };
summary['user (all)'] = { legacy: stats(userL, false), physical: stats(userP, true) };

/** Breakdown: the user balls are paired (the same ball both ways); the AI's are not (its matches part at the first physical launch). */
function breakdown(L, P, key, paired) {
  const out = {};
  const gp = group(P, key), gl = paired ? gp : group(L, key);
  for (const k of new Set([...Object.keys(gp), ...Object.keys(gl)])) {
    const p = (gp[k] || []).map(i => P[i]), l = (gl[k] || []).map(i => L[i]);
    out[k] = { legacy: stats(l, false), physical: stats(p, true) };
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1].physical.balls - a[1].physical.balls));
}
const kindKey = r => r.kind || 'none', shotKey = r => r.shot || 'none', timingKey = r => r.timing || 'none';
const breakdowns = {
  user: { kind: breakdown(userL, userP, kindKey, true), shot: breakdown(userL, userP, shotKey, true), timing: breakdown(userL, userP, timingKey, true), reason: breakdown(userL, userP, reasonOf, true) },
  // (the AI's legacy balls have no decision to group by: that table is the physical run's alone)
  cpu: { kind: breakdown(cpuL, cpuP, kindKey, false), shot: breakdown(cpuL, cpuP, shotKey, false), timing: breakdown(cpuL, cpuP, timingKey, false), reason: breakdown([], cpuP, reasonOf, false) },
};

// the eligible user balls, the same ball both ways
const pairs = userP.map((r, i) => [userL[i], r]).filter(([, r]) => r.used?.[0] === 1);
const eligiblePaired = {
  n: pairs.length,
  legacy: { speed: mean(pairs.map(([l]) => l.launch[0])), dir: mean(pairs.map(([l]) => l.launch[1])), elev: mean(pairs.map(([l]) => l.launch[2])), runsPerBall: mean(pairs.map(([l]) => l.runs || 0)), boundary: pct(pairs.filter(([l]) => l.boundary).length, pairs.length), outs: pairs.filter(([l]) => l.out).length },
  physical: { speed: mean(pairs.map(([, p]) => p.used[1])), dir: mean(pairs.map(([, p]) => p.used[2])), elev: mean(pairs.map(([, p]) => p.used[3])), runsPerBall: mean(pairs.map(([, p]) => p.runs || 0)), boundary: pct(pairs.filter(([, p]) => p.boundary).length, pairs.length), outs: pairs.filter(([, p]) => p.out).length },
  byShot: {},
};
for (const [shot, idx] of Object.entries(group(pairs, ([, p]) => p.shot))) {
  const g = idx.map(i => pairs[i]), wrap = a => ((a + 540) % 360) - 180;
  eligiblePaired.byShot[shot] = {
    n: g.length,
    speed: [mean(g.map(([l]) => l.launch[0])), mean(g.map(([, p]) => p.used[1]))],
    dir: [mean(g.map(([l]) => l.launch[1])), mean(g.map(([, p]) => p.used[2]))],
    dirDiff: mean(g.map(([l, p]) => Math.abs(wrap(p.used[2] - l.launch[1])))),
    elev: [mean(g.map(([l]) => l.launch[2])), mean(g.map(([, p]) => p.used[3]))],
    runs: [mean(g.map(([l]) => l.runs || 0)), mean(g.map(([, p]) => p.runs || 0))],
  };
}

// ------------------------------------------------------------------ checks
const D = decisions, planned = D.filter(d => d.why !== 'no shot');
const checks = {
  decisions: D.length,
  order: { bat: D.filter(d => d.order === 'bat').length, pad: D.filter(d => d.order === 'pad').length, noContact: D.filter(d => d.steps != null && d.order == null).length, ties: D.filter(d => d.tie).length, padFirstFront: D.filter(d => d.why === 'pad first (front)').length, padFirstBack: D.filter(d => d.why === 'pad first (back)').length },
  highSpeed: {
    tooFast: D.filter(d => d.why === 'impact: too fast').length, maxLaunch: max(D.map(d => d.speed)), maxEligible: max(D.filter(d => d.eligible).map(d => d.speed)),
    eligibleP99: q(D.filter(d => d.eligible).map(d => d.speed), 0.99), eligibleOver40: D.filter(d => d.eligible && d.speed > 40).length,
    batAtContactEligible: (a => ({ p50: q(a, 0.5), p99: q(a, 0.99), max: max(a) }))(D.filter(d => d.eligible).map(d => d.batSpeed)),
    maxBatAtContact: max(D.map(d => d.batSpeed)), maxBallAtContact: max(D.map(d => d.ballSpeed)), maxApproach: max(D.map(d => (d.vn == null ? NaN : -d.vn))), limit: IMPACT_LIMITS.maxSpeed,
  },
  separation: { eligibleMin: min(D.filter(d => d.eligible).map(d => d.separation)), eligibleP5: q(D.filter(d => d.eligible).map(d => d.separation), 0.05), notSeparating: D.filter(d => d.why === 'not separating').length, gate: GATE.minSeparation },
  nonFinite: D.reduce((s, d) => s + d.nonFinite, 0) + [...cpuP, ...userP].filter(r => r.used && !finite(r.used)).length,
  brute: {
    clean: { n: brute.clean.length, minBeforeBatMm: min(brute.clean.map(b => b.beforeBatMm)), minBeforePadMm: min(brute.clean.map(b => b.beforePadMm)), minAfterBatMm: min(brute.clean.map(b => b.afterBatMm)), minAfterPadMm: min(brute.clean.map(b => b.afterPadMm)), touches: brute.clean.filter(b => Math.min(b.beforeBatMm, b.beforePadMm, b.afterBatMm, b.afterPadMm) <= TOUCH * 1000).length },
    after: { n: brute.after.length, found: brute.after.filter(b => b.found).length, foundOnRefine: brute.after.filter(b => b.found && b.refined).length, missed: brute.after.filter(b => !b.found) },
    order: { n: brute.order.length, agree: brute.order.filter(b => b.agree).length, close: brute.order.filter(b => b.close).length, disagree: brute.order.filter(b => !b.agree) },
  },
  perf: {
    planMs: { n: planned.length, mean: mean(planned.map(d => d.ms)), p50: q(planned.map(d => d.ms), 0.5), p95: q(planned.map(d => d.ms), 0.95), p99: q(planned.map(d => d.ms), 0.99), p999: q(planned.map(d => d.ms), 0.999), max: max(planned.map(d => d.ms)), over8: planned.filter(d => d.ms > 8).length },
    planMsSearched: (a => ({ n: a.length, mean: mean(a), p95: q(a, 0.95), max: max(a) }))(D.filter(d => d.steps != null).map(d => d.ms)),
    contactSteps: { mean: mean(D.map(d => d.steps ?? NaN)), p95: q(D.map(d => d.steps ?? NaN), 0.95), max: max(D.map(d => d.steps ?? NaN)) },
    afterSteps: { mean: mean(D.map(d => d.afterSteps ?? NaN)), p95: q(D.map(d => d.afterSteps ?? NaN), 0.95), max: max(D.map(d => d.afterSteps ?? NaN)) },
    timing,
  },
};

// 30 / 60 / 144 Hz: the quick human grid (both guards), every decision and launch
{
  const Q = CONFIG.quick.user, at = {};
  for (const hz of [30, 60, 144]) {
    at[hz] = [];
    for (const kind of Q.kinds) for (const guard of Q.guards) for (const input of SHOT_INPUTS) for (const err of Q.timingErrors) for (const seed of range(Q.seeds)) {
      userBall({ seed, kind, input, err, guard, launcher, hz, inspect: s => { const d = s.physical.decision; at[hz].push({ why: d.eligible ? 'eligible' : d.why, v: d.launch?.v ?? null, t: d.launch ? d.launch.t - s.tRelease : null, res: s.shotResult?.result ?? null }); } });
    }
  }
  const cmp = hz => {
    let why = 0, res = 0, dv = 0, dt = 0;
    at[60].forEach((a, i) => {
      const b = at[hz][i];
      if (!b || a.why !== b.why) why++;
      if (!b || a.res !== b.res) res++;
      if (a.v && b?.v) { dv = Math.max(dv, Math.hypot(a.v[0] - b.v[0], a.v[1] - b.v[1], a.v[2] - b.v[2])); dt = Math.max(dt, Math.abs(a.t - b.t)); }
    });
    return { balls: at[60].length, decisionDiffs: why, outcomeDiffs: res, maxLaunchDv: dv, maxContactDt: dt, launches: at[60].filter(a => a.v).length };
  };
  checks.fps = { 30: cmp(30), 144: cmp(144) };
}

// heap and time: each sim step, legacy against physical (the run-up and the ball in the air to the press: the
// launcher's crease shuffle runs every step), and each plan (gc first, so a collection does not hide what it took)
if (globalThis.gc) {
  const steps = (L) => {
    let bytes = 0, n = 0, ms = 0;
    for (const kind of ['pace', 'spin']) for (const seed of range([1001, 1010])) {
      const g = userMatch(seed, kind), sim = buildDeliverySim(g.m, { rng: g.rng, userTeamId: g.user, launcher: L });
      for (let i = 0; i < 30; i++) sim.update(1 / 60);
      gc();
      const h0 = process.memoryUsage().heapUsed, t0 = performance.now();
      let k = 0;
      for (; k < 400 && !(sim.phase === 'flight' && sim.t > sim.tRelease + 0.3); k++) sim.update(1 / 60);
      ms += performance.now() - t0; bytes += process.memoryUsage().heapUsed - h0; n += k;
    }
    return { steps: n, bytesPerStep: bytes / n, usPerStep: (ms * 1000) / n };
  };
  steps(null); steps(launcher);   // warm
  const stepLegacy = steps(null), stepPhysical = steps(launcher);
  const perPlan = [];
  const inner = launcher.plan;
  launcher.plan = s => { gc(); const a = process.memoryUsage().heapUsed; const d = plan(s); perPlan.push(process.memoryUsage().heapUsed - a); return d; };
  const Q = CONFIG.quick.user;
  for (const kind of Q.kinds) for (const input of SHOT_INPUTS) for (const seed of range(Q.seeds)) userBall({ seed, kind, input, err: 0, guard: 0, launcher });
  launcher.plan = inner;
  checks.heap = { step: { legacy: stepLegacy, physical: stepPhysical }, plan: { n: perPlan.length, meanKB: mean(perPlan) / 1024, p95KB: q(perPlan, 0.95) / 1024, maxKB: max(perPlan) / 1024 } };
} else checks.heap = null;

// ------------------------------------------------------------------ representative cases (user grid)
const cases = [];
{
  const want = ['eligible', 'eligible', 'eligible', 'pad first (front)', 'bat re-contact', 'bat-pad tie', 'edge', 'block', 'unreachable aim', 'pad after impact'];
  const L = runs['user.grid'].legacy, P = runs['user.grid'].physical, taken = new Set();
  const shotsSeen = new Set();
  for (const w of want) {
    const i = P.findIndex((r, j) => !taken.has(j) && reasonOf(r) === w && (w !== 'eligible' || !shotsSeen.has(r.shot)));
    if (i < 0) continue;
    taken.add(i); if (w === 'eligible') shotsSeen.add(P[i].shot);
    const r = P[i], l = L[i];
    cases.push({ why: w, ball: `${r.kind} ${r.input} err ${r.err} seed ${r.seed}`, res: r.res, timing: r.timing, legacy: l.launch, used: r.used, runs: [l.runs, r.runs], dtMs: r.phys?.dt ?? null, zone: r.phys?.zone ?? null });
  }
}

// ------------------------------------------------------------------ print
const out = { node: process.version, quick: QUICK, gate: GATE, limits: IMPACT_LIMITS, p0, summary, breakdowns, eligiblePaired, checks, cases };
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');

const P = s => console.log(s);
P(`# Physical launch against P0 (${QUICK ? 'quick' : 'full'}, node ${process.version})\n`);
if (p0) { P('## P0 fingerprints (legacy, no launcher)\n\n| Set | P0 | Now | |\n|---|---|---|---|'); for (const [k, [a, b]] of Object.entries(p0)) P(`| ${k} | ${a} | ${b} | ${a === b ? 'same' : 'CHANGED'} |`); P(''); }
P('## Legacy against physical\n\n| Set | Mode | Balls | Runs/ball | Balls/wkt | Clean % | Edge % | Miss % | Boundary % (4s/6s) | Speed mean | median | p95 | max | Physical hits |');
P('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const [k, v] of Object.entries(summary)) for (const m of ['legacy', 'physical']) {
  const s = v[m];
  P(`| ${k} | ${m} | ${s.balls} | ${f3(s.runsPerBall)} | ${f1(s.ballsPerWicket)} | ${f1(s.clean)} | ${f1(s.edge)} | ${f1(s.miss)} | ${f1(s.boundary)} (${f1(s.fours)}/${f1(s.sixes)}) | ${f1(s.speed.mean)} | ${f1(s.speed.median)} | ${f1(s.speed.p95)} | ${f1(s.speed.max)} | ${m === 'physical' ? `${s.physicalHits} of ${s.hits}` : ''} |`);
}
for (const who of ['user', 'cpu']) for (const [by, B] of Object.entries(breakdowns[who])) {
  P(`\n## ${who === 'user' ? 'Human batting (paired balls)' : 'AI batting (all matches)'} by ${by}\n\n| ${by} | Balls | Physical hits | Runs/ball L → P | Boundary % L → P | Speed mean L → P | p95 L → P |\n|---|---|---|---|---|---|---|`);
  for (const [k, v] of Object.entries(B)) {
    const l = v.legacy, p = v.physical;
    P(`| ${k} | ${p.balls}${who === 'cpu' ? ` (L ${l.balls})` : ''} | ${p.physicalHits} of ${p.hits} | ${f3(l.runsPerBall)} → ${f3(p.runsPerBall)} | ${f1(l.boundary)} → ${f1(p.boundary)} | ${f1(l.speed.mean)} → ${f1(p.speed.mean)} | ${f1(l.speed.p95)} → ${f1(p.speed.p95)} |`);
  }
}
P(`\n## Eligible human-batted balls, the same ball both ways (${eligiblePaired.n})\n\n| | Speed | Dir | Elev | Runs/ball | Boundary % | Outs |\n|---|---|---|---|---|---|---|`);
for (const m of ['legacy', 'physical']) { const e = eligiblePaired[m]; P(`| ${m} | ${f1(e.speed)} | ${f1(e.dir)} | ${f1(e.elev)} | ${f3(e.runsPerBall)} | ${f1(e.boundary)} | ${e.outs} |`); }
P('\n| Shot | n | Speed L → P | Dir L → P | mean abs dir diff | Elev L → P | Runs L → P |\n|---|---|---|---|---|---|---|');
for (const [k, v] of Object.entries(eligiblePaired.byShot).sort((a, b) => b[1].n - a[1].n)) P(`| ${k} | ${v.n} | ${f1(v.speed[0])} → ${f1(v.speed[1])} | ${f1(v.dir[0])} → ${f1(v.dir[1])} | ${f1(v.dirDiff)} | ${f1(v.elev[0])} → ${f1(v.elev[1])} | ${f2(v.runs[0])} → ${f2(v.runs[1])} |`);
P('\n## Checks\n');
P('```json\n' + JSON.stringify(checks, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1) + '\n```');
P('\n## Representative cases\n\n| Decision | Ball | Result | Timing | Legacy launch | Used [physical, speed, dir, elev] | Runs L → P | Contact dt ms | Zone |\n|---|---|---|---|---|---|---|---|---|');
for (const c of cases) P(`| ${c.why} | ${c.ball} | ${c.res} | ${c.timing} | ${c.legacy ? c.legacy.map(f1).join(', ') : '–'} | ${c.used ? `${c.used[0]}, ${c.used.slice(1).map(f1).join(', ')}` : '–'} | ${c.runs.join(' → ')} | ${c.dtMs ?? '–'} | ${c.zone ?? '–'} |`);
