// P3D-D0, the timing sweep: every attacking shot played on the same balls across a dense grid of timing errors, legacy
// against the physical launch (one pass per bat shape), headless. Nothing here changes the game.
//
// A group is one ball and one shot (seed, pace or spin, stick input) played at every timing error of the grid; its
// reference is the same ball played on time (error 0: the ideal press). For each ball: the sim's timing class (perfect,
// good, early, late, or missed), the legacy launch, and per bat the physical decision (eligible or the fallback's
// reason), the launch it used, and the bat's speed at the exact contact time (BatContact's, never a frame's). Against the
// group's reference (both clean and, for physical, eligible): the launch speed's ratio, and the change in elevation and
// direction. Reported by timing class and shot, by signed timing error, with the fallback reasons, and the proposed
// P3D acceptance measures (timing differentiation: T1, T2, T4, T5; measured here, not judged).
//
//   node scripts/verify/timingSweep.mjs [--quick] [--seeds 1001,1015] [--step 0.01] [--shapes model,builtin]
//        [--running assist] [--launcher '{}'] [--intent game|d2|none|speed=N] [--out file.json]
import { writeFileSync } from 'node:fs';
import { SHOT_INPUTS, userBall } from '../battingBaseline.mjs';
import { PhysicalLaunch } from '../../src/game/PhysicalLaunch.js';
import { SHOTS } from '../../src/game/ShotModel.js';
import { q, median, mean, pct, wrap, len, dot, groupBy, spearman, intentOption } from './lib/measure.mjs';

globalThis.performance ??= { now: () => Date.now() };
const arg = k => (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf(k));
const QUICK = process.argv.includes('--quick'), OUT = arg('--out');
const OPTS = arg('--launcher') ? JSON.parse(arg('--launcher')) : {};
const INTENT = intentOption(arg('--intent') ?? undefined);   // game (default: D3, speed and stick turn), d2 (speed only), none (P3C) or speed=N
const SHAPES = (arg('--shapes') || OPTS.shape || 'model').split(',');
const RUNNING = arg('--running') || 'none';
const [S0, S1] = (arg('--seeds') || (QUICK ? '1001,1003' : '1001,1015')).split(',').map(Number);
const STEP = +(arg('--step') || (QUICK ? 0.05 : 0.01));
const MAX_ERR = 0.15;
const ERRS = [];
for (let k = -Math.round(MAX_ERR / STEP); k <= Math.round(MAX_ERR / STEP); k++) ERRS.push(Math.round(k * STEP * 1e9) / 1e9);
const INPUTS = SHOT_INPUTS.filter(i => !i.name.startsWith('defend') && i.name !== 'leave');
const KINDS = ['pace', 'spin'];
const TIMINGS = ['perfect', 'good', 'early', 'late'];
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(1)), f2 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(2)), f3 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(3));
const log = (...a) => console.error(...a);

const launchers = Object.fromEntries(SHAPES.map(s => [s, new PhysicalLaunch({ ...OPTS, shape: s, intent: INTENT.intent }).warm()]));

// ------------------------------------------------------------------ the balls
const t0 = performance.now();
const balls = [];
for (const kind of KINDS) for (const input of INPUTS) for (let seed = S0; seed <= S1; seed++) for (const err of ERRS) {
  let L = null;
  const legacy = userBall({ seed, kind, input, err, guard: 0, assistRunning: RUNNING === 'assist', inspect: sim => { L = sim.shot?.outcome || null; } });
  if (!legacy) continue;
  const b = {
    kind, input: input.name, seed, err, shot: legacy.shot, res: legacy.res, timing: legacy.timing, terr: legacy.terr,
    legacy: { speed: legacy.launch?.[0] ?? null, dir: legacy.launch?.[1] ?? null, elev: legacy.launch?.[2] ?? null, runs: legacy.runs || 0, boundary: !!legacy.boundary },
    phys: {},
  };
  for (const shape of SHAPES) {
    let d = null, tc = null;
    const r = userBall({ seed, kind, input, err, guard: 0, launcher: launchers[shape], assistRunning: RUNNING === 'assist', inspect: sim => { d = sim.physical?.decision || null; tc = sim.shot?.contact?.t ?? null; } });
    const c = d?.contact;
    // P3D-D2: the aimed bat middle's speed at the sim's contact (what a speed intent sets)
    const mid = d?.aim && d.spec?.retime && tc != null ? launchers[shape].middleSpeed(d.spec, d.spec.aim, tc) : null;
    b.phys[shape] = {
      eligible: !!d?.eligible, why: d ? (d.eligible ? 'eligible' : d.why) : 'no plan', used: r.used?.[0] === 1,
      speed: r.used ? r.used[1] : r.launch?.[0] ?? null, dir: r.used ? r.used[2] : r.launch?.[1] ?? null, elev: r.used ? r.used[3] : r.launch?.[2] ?? null,
      batSpeed: c?.hit ? len(c.batV) : null, batN: c?.hit ? dot(c.batV, c.n) : null, mid, runs: r.runs || 0, boundary: !!r.boundary,
      spReached: d?.speed ? d.speed.reached : null,
    };
  }
  balls.push(b);
}
log(`${balls.length} balls (${KINDS.length} kinds x ${INPUTS.length} inputs x ${S1 - S0 + 1} seeds x ${ERRS.length} errors), ${SHAPES.length} bat(s), ${Math.round(performance.now() - t0)} ms`);

// ------------------------------------------------------------------ against the on-time reference of each group
const groups = groupBy(balls, b => `${b.kind}|${b.input}|${b.seed}`);
for (const g of Object.values(groups)) {
  const ref = g.find(b => b.err === 0);
  for (const b of g) {
    b.ref = null;
    if (!ref || ref.shot !== b.shot || b.res !== 'clean' || ref.res !== 'clean') continue;
    const R = { legacy: null, phys: {} };
    if (ref.legacy.speed && b.legacy.speed) R.legacy = { ratio: b.legacy.speed / ref.legacy.speed, dElev: b.legacy.elev - ref.legacy.elev, dDir: wrap(b.legacy.dir - ref.legacy.dir) };
    for (const s of SHAPES) {
      const p = b.phys[s], pr = ref.phys[s];
      if (p.eligible && pr.eligible) R.phys[s] = { ratio: p.speed / pr.speed, dElev: p.elev - pr.elev, dDir: wrap(p.dir - pr.dir), batRatio: p.batSpeed / pr.batSpeed, midRatio: p.mid / pr.mid };
    }
    b.ref = R;
  }
}

// ------------------------------------------------------------------ statistics
function stats(list, shape) {
  const clean = list.filter(b => b.res === 'clean'), el = clean.filter(b => b.phys[shape].eligible);
  const why = {};
  for (const b of clean) { const w = b.phys[shape].why; why[w] = (why[w] || 0) + 1; }
  const refL = clean.map(b => b.ref?.legacy).filter(Boolean), refP = clean.map(b => b.ref?.phys[shape]).filter(Boolean);
  return {
    balls: list.length, clean: clean.length, eligible: el.length, eligiblePct: pct(el.length, clean.length),
    legacy: { speedP50: median(clean.map(b => b.legacy.speed)), runs: mean(list.map(b => b.legacy.runs)), boundary: pct(list.filter(b => b.legacy.boundary).length, list.length), ratioP50: median(refL.map(r => r.ratio)), dElevP50: median(refL.map(r => r.dElev)), dDirP50: median(refL.map(r => r.dDir)) },
    physical: {
      speedP50: median(el.map(b => b.phys[shape].speed)), usedSpeedP50: median(clean.map(b => b.phys[shape].speed)), batP50: median(el.map(b => b.phys[shape].batSpeed)), batNP50: median(el.map(b => b.phys[shape].batN)),
      runs: mean(list.map(b => b.phys[shape].runs)), boundary: pct(list.filter(b => b.phys[shape].boundary).length, list.length),
      ratioP50: median(refP.map(r => r.ratio)), batRatioP50: median(refP.map(r => r.batRatio)), dElevP50: median(refP.map(r => r.dElev)), dDirP50: median(refP.map(r => r.dDir)), nRef: refP.length,
      midP50: median(el.map(b => b.phys[shape].mid)), midRatioP50: median(refP.map(r => r.midRatio)),
      speedAsked: clean.filter(b => b.phys[shape].spReached != null).length, speedReached: clean.filter(b => b.phys[shape].spReached === true).length,
    },
    why: Object.fromEntries(Object.entries(why).sort((a, b) => b[1] - a[1])),
  };
}
const timingOf = b => (TIMINGS.includes(b.timing) ? b.timing : b.timing || 'none');
const shotsPlayed = [...new Set(balls.map(b => b.shot))].filter(s => SHOTS[s]);
const result = {};
for (const shape of SHAPES) {
  const byTiming = Object.fromEntries(Object.entries(groupBy(balls, timingOf)).map(([k, g]) => [k, stats(g, shape)]));
  const byShotTiming = {};
  for (const s of shotsPlayed) byShotTiming[s] = Object.fromEntries(Object.entries(groupBy(balls.filter(b => b.shot === s), timingOf)).map(([k, g]) => [k, stats(g, shape)]));
  const byErr = Object.fromEntries(ERRS.map(e => [e, stats(balls.filter(b => b.err === e), shape)]));
  // the proposed timing measures (P3D section 8), per shot: launch and bat speed against perfect, elevation and direction
  // shifts, runs against perfect, and how runs fall with the size of the error (Spearman over |error|, both signs)
  const measures = {};
  for (const s of shotsPlayed) {
    const T = byShotTiming[s], P = T.perfect?.physical, Lg = T.perfect?.legacy;
    const rel = (t, side, k) => (T[t] && (side === 'physical' ? P : Lg)?.[k] ? T[t][side][k] / (side === 'physical' ? P : Lg)[k] : NaN);
    const absErr = [...new Set(ERRS.map(Math.abs))].sort((a, b) => a - b);
    const runsAt = side => absErr.map(e => mean(balls.filter(b => b.shot === s && Math.abs(b.err) === e).map(b => (side === 'legacy' ? b.legacy.runs : b.phys[shape].runs))));
    measures[s] = {
      launchVsPerfect: Object.fromEntries(['good', 'early', 'late'].map(t => [t, { physical: rel(t, 'physical', 'speedP50'), legacy: rel(t, 'legacy', 'speedP50') }])),
      batVsPerfect: Object.fromEntries(['good', 'early', 'late'].map(t => [t, rel(t, 'physical', 'batP50')])),
      runsVsPerfect: Object.fromEntries(['good', 'early', 'late'].map(t => [t, { physical: rel(t, 'physical', 'runs'), legacy: rel(t, 'legacy', 'runs') }])),
      dElev: Object.fromEntries(['good', 'early', 'late'].map(t => [t, { physical: T[t]?.physical.dElevP50 ?? NaN, legacy: T[t]?.legacy.dElevP50 ?? NaN }])),
      dDir: Object.fromEntries(['good', 'early', 'late'].map(t => [t, { physical: T[t]?.physical.dDirP50 ?? NaN, legacy: T[t]?.legacy.dDirP50 ?? NaN }])),
      runsSpearman: { physical: spearman(absErr, runsAt('physical')), legacy: spearman(absErr, runsAt('legacy')) },
    };
  }
  result[shape] = { byTiming, byShotTiming, byErr, measures };
}

// ------------------------------------------------------------------ print
const out = { node: process.version, quick: QUICK, launcherOpts: OPTS, intent: INTENT.label, shapes: SHAPES, running: RUNNING, seeds: [S0, S1], errors: ERRS, inputs: INPUTS.map(i => i.name), balls: balls.length, result };
if (OUT) writeFileSync(OUT, JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1) + '\n');
const P = s => console.log(s);
P(`# Timing sweep: legacy against physical (${QUICK ? 'quick' : 'full'}, node ${process.version}, launcher ${JSON.stringify(OPTS)}, intent ${INTENT.label}, bats ${SHAPES.join(' + ')}, seeds ${S0}..${S1}, errors ${ERRS[0]}..${ERRS[ERRS.length - 1]} step ${STEP}, human running: ${RUNNING})\n`);
P('Ratios and shifts are against the same ball and shot played on time (error 0), both clean (and for physical, both launched physically); medians. Middle: the aimed bat middle at the sim\'s contact (what a speed intent sets); bat: at the contact point.\n');
const row = (k, v) => `| ${k} | ${v.balls} | ${v.clean} | ${f1(v.eligiblePct)} | ${f1(v.legacy.speedP50)} → ${f1(v.physical.speedP50)} (${f1(v.physical.usedSpeedP50)}) | ${f2(v.legacy.ratioP50)} → ${f2(v.physical.ratioP50)} | ${f1(v.physical.midP50)} (${f2(v.physical.midRatioP50)}) | ${f1(v.physical.batP50)} (${f2(v.physical.batRatioP50)}) | ${f1(v.legacy.dElevP50)} → ${f1(v.physical.dElevP50)} | ${f1(v.legacy.dDirP50)} → ${f1(v.physical.dDirP50)} | ${f3(v.legacy.runs)} → ${f3(v.physical.runs)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} |`;
const head = first => `| ${first} | Balls | Clean | Eligible % | Launch p50 L → P (all clean, used) | Speed / on-time L → P | Middle p50 (/ on-time) | Bat p50 (/ on-time) | Δ elev L → P | Δ dir L → P | Runs/ball L → P | Boundary % L → P |\n|---|---|---|---|---|---|---|---|---|---|---|---|`;
for (const shape of SHAPES) {
  const R = result[shape];
  P(`\n# Bat: ${shape}\n\n## By timing class\n\n${head('Timing')}`);
  for (const t of [...TIMINGS, ...Object.keys(R.byTiming).filter(k => !TIMINGS.includes(k))]) if (R.byTiming[t]) P(row(t, R.byTiming[t]));
  P(`\n## By shot and timing class (${shape})\n\n${head('Shot / timing')}`);
  for (const s of shotsPlayed) for (const t of TIMINGS) if (R.byShotTiming[s][t]) P(row(`${s} ${t}`, R.byShotTiming[s][t]));
  P(`\n## By timing error (s of delivery time, − early) (${shape})\n\n${head('Error')}`);
  for (const e of ERRS) P(row(e, R.byErr[e]));
  P(`\n## Fallback reasons by timing class (clean outcomes, ${shape})\n\n| Reason | ${TIMINGS.join(' | ')} |\n|---|${TIMINGS.map(() => '---').join('|')}|`);
  for (const w of new Set(TIMINGS.flatMap(t => Object.keys(R.byTiming[t]?.why || {})))) P(`| ${w} | ${TIMINGS.map(t => R.byTiming[t]?.why[w] || 0).join(' | ')} |`);
  P(`\n## Proposed timing measures, per shot (${shape}): physical (legacy)\n\nLaunch and bat speed, and runs per ball, as a share of the shot's perfect-timing median (T1, T2, T4); the elevation and direction shifts against on time (T5); Spearman of runs per ball against |error| (T4: negative when runs fall as the error grows). Proposed bounds, not yet approved: good launch 0.85..0.94, early and late 0.62..0.80; bat good ≤ 0.95, early and late ≤ 0.82; runs good ≤ 0.75, early and late ≤ 0.40; ground drives early Δ elev ≥ +6°, late ≤ −4°.\n\n| Shot | Launch good / early / late | Bat good / early / late | Runs good / early / late | Δ elev good / early / late | Δ dir good / early / late | Runs vs abs err (Spearman) |\n|---|---|---|---|---|---|---|`);
  const tri = (o, k) => ['good', 'early', 'late'].map(t => `${f2(o[t].physical)} (${f2(o[t].legacy)})`).join(' / ');
  const tri1 = o => ['good', 'early', 'late'].map(t => `${f1(o[t].physical)} (${f1(o[t].legacy)})`).join(' / ');
  for (const [s, M] of Object.entries(R.measures)) P(`| ${s} | ${tri(M.launchVsPerfect)} | ${['good', 'early', 'late'].map(t => f2(M.batVsPerfect[t])).join(' / ')} | ${tri(M.runsVsPerfect)} | ${tri1(M.dElev)} | ${tri1(M.dDir)} | ${f2(M.runsSpearman.physical)} (${f2(M.runsSpearman.legacy)}) |`);
}
