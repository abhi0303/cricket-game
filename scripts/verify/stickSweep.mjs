// P3D-D0, the stick sweep: each attacking shot played on the same ball at the same timing with the stick moved across
// the shot's range, legacy against the physical launch (one pass per bat shape), headless. Nothing here changes the game.
//
// The stick values are those that keep the shot (ShotModel.shotFromInput with the shot's button and forward/back
// stick) with |sx| >= 0.2: a neutral stick lets the aim assist pick a gap, which draws on the RNG, so only a held stick
// keeps the ball, the timing and the sim's outcome the same. A group is one ball, shot, timing error and guard with
// every stick value; isolation is checked, not assumed: across the group the legacy outcome (result, timing class,
// quality, launch speed, elevation, and a clean hit's direction less the stick's dirDeg, an edge's direction itself) must
// not change, and a group where it does is reported and left out. dirDeg is the sim's (the stick after the aim assist, as legacy launches along it).
//
// Per group (clean balls; physical: those it launched): Spearman's rank correlation and the least-squares slope of the
// launch direction on dirDeg, the spans of both and the physical span's share of the stick's (coverage), the direction
// error |launch - dirDeg|, how much the launch speed and elevation change across the range, and the physical
// eligibility across the range against the stick nearest the shot's nominal direction. Per shot, the dirDeg the physical
// launch reaches: 5° bins of dirDeg whose median error is within the tolerance (6° for vertical-bat shots, 10° for
// horizontal-bat shots), against the stick's whole range; the rest is reported as unreachable.
//
//   node scripts/verify/stickSweep.mjs [--quick] [--seeds 1001,1015] [--errs 0,-0.05,0.05] [--guards 0] [--shapes model,builtin]
//        [--launcher '{}'] [--intent game|none|speed=N] [--out file.json]
import { writeFileSync } from 'node:fs';
import { userBall } from '../battingBaseline.mjs';
import { PhysicalLaunch } from '../../src/game/PhysicalLaunch.js';
import { SHOTS, shotFromInput } from '../../src/game/ShotModel.js';
import { q, median, mean, pct, wrap, groupBy, spearman, slope, intentOption } from './lib/measure.mjs';

globalThis.performance ??= { now: () => Date.now() };
const arg = k => (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf(k));
const QUICK = process.argv.includes('--quick'), OUT = arg('--out');
const OPTS = arg('--launcher') ? JSON.parse(arg('--launcher')) : {};
const INTENT = intentOption(arg('--intent') ?? undefined);   // P3D-D2: game (default), none (P3C) or speed=N
const SHAPES = (arg('--shapes') || OPTS.shape || 'model').split(',');
const [S0, S1] = (arg('--seeds') || (QUICK ? '1001,1003' : '1001,1015')).split(',').map(Number);
const ERRS = (arg('--errs') || (QUICK ? '0' : '0,-0.05,0.05')).split(',').map(Number);
const GUARDS = (arg('--guards') || '0').split(',').map(Number);
const KINDS = ['pace', 'spin'];
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(1)), f2 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(2));
const log = (...a) => console.error(...a);

/** Each attacking shot's button and forward/back stick (battingBaseline.SHOT_INPUTS), and the sx values that keep it. */
const SHOT_STICK = [
  { shot: 'straightDrive', button: 'ground', sy: 1 }, { shot: 'coverDrive', button: 'ground', sy: 1 }, { shot: 'flick', button: 'ground', sy: 1 },
  { shot: 'punch', button: 'ground', sy: -1 }, { shot: 'cut', button: 'ground', sy: -1 }, { shot: 'pull', button: 'ground', sy: -1 },
  { shot: 'hook', button: 'lofted', sy: -1 }, { shot: 'lofted', button: 'lofted', sy: 0.5 }, { shot: 'sweep', button: 'advanced', sy: 0 },
];
for (const S of SHOT_STICK) {
  S.sx = [];
  for (let k = -10; k <= 10; k++) {
    const sx = k / 10;
    if (Math.abs(sx) < 0.2) continue;
    const s = shotFromInput(S.button, sx, S.sy, { bowlerKind: 'pace', lengthHint: null });
    if (s.shotId === S.shot && !s.stepOut) S.sx.push(sx);
  }
}
const horizontal = shot => SHOTS[shot]?.bat === 'horizontal';
const TOL = shot => (horizontal(shot) ? 10 : 6);

const launchers = Object.fromEntries(SHAPES.map(s => [s, new PhysicalLaunch({ ...OPTS, shape: s, intent: INTENT.intent }).warm()]));

// ------------------------------------------------------------------ the balls
const t0 = performance.now();
const balls = [];
for (const S of SHOT_STICK) for (const kind of KINDS) for (let seed = S0; seed <= S1; seed++) for (const err of ERRS) for (const guard of GUARDS) for (const sx of S.sx) {
  const input = { name: S.shot, button: S.button, sx, sy: S.sy };
  let o = null, dirDeg = null;
  const legacy = userBall({ seed, kind, input, err, guard, inspect: sim => { o = sim.shot?.outcome || null; dirDeg = sim.shot?.dirDeg ?? null; } });
  if (!legacy || legacy.shot !== S.shot) continue;
  const b = {
    shot: S.shot, kind, seed, err, guard, sx, dirDeg, res: o?.result || null, timing: o?.timing || null, quality: o?.quality ?? null,
    legacy: { speed: o?.launch?.speed ?? null, dir: o?.launch?.dir ?? null, elev: o?.launch?.elev ?? null },
    phys: {},
  };
  for (const shape of SHAPES) {
    let d = null;
    const r = userBall({ seed, kind, input, err, guard, launcher: launchers[shape], inspect: sim => { d = sim.physical?.decision || null; } });
    b.phys[shape] = { eligible: !!d?.eligible, why: d ? (d.eligible ? 'eligible' : d.why) : 'no plan', speed: d?.launch?.speed ?? null, dir: d?.launch?.dir ?? null, elev: d?.launch?.elev ?? null };
  }
  balls.push(b);
}
log(`${balls.length} balls (${SHOT_STICK.map(S => `${S.shot} ${S.sx.length}`).join(', ')} stick values x ${KINDS.length} kinds x ${S1 - S0 + 1} seeds x ${ERRS.length} errors x ${GUARDS.length} guards), ${SHAPES.length} bat(s), ${Math.round(performance.now() - t0)} ms`);

// ------------------------------------------------------------------ per group
const key = b => `${b.shot}|${b.kind}|${b.seed}|${b.err}|${b.guard}`;
const groups = Object.values(groupBy(balls, key));
const same = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= 1e-9);
function isolated(g) {
  const a = g[0];
  return g.every(b => b.res === a.res && b.timing === a.timing && same(b.quality, a.quality) && same(b.legacy.speed, a.legacy.speed) && same(b.legacy.elev, a.legacy.elev)
    // a clean hit launches along dirDeg (plus the same offset and noise); an edge's direction is its own (edgeLaunch)
    && (a.legacy.dir == null || (a.res === 'clean' ? same(wrap(b.legacy.dir - b.dirDeg), wrap(a.legacy.dir - a.dirDeg)) : same(b.legacy.dir, a.legacy.dir))));
}
function groupStats(g, side, shape) {
  const clean = g.filter(b => b.res === 'clean');
  const pts = side === 'legacy' ? clean.filter(b => b.legacy.dir != null).map(b => ({ x: b.dirDeg, ...b.legacy }))
    : clean.filter(b => b.phys[shape].eligible).map(b => ({ x: b.dirDeg, ...b.phys[shape] }));
  const S = SHOTS[g[0].shot];
  const xs = clean.map(b => b.dirDeg), stickSpan = xs.length ? Math.max(...xs) - Math.min(...xs) : NaN;
  const nom = clean.length ? clean.reduce((m, b) => (Math.abs(wrap(b.dirDeg - S.dir)) < Math.abs(wrap(m.dirDeg - S.dir)) ? b : m)) : null;
  const out = { n: clean.length, points: pts.length, stickSpan, eligibleShare: side === 'legacy' ? 1 : pct(pts.length, clean.length) / 100, nominalEligible: side === 'legacy' ? true : !!nom?.phys[shape].eligible };
  if (pts.length >= 2) {
    // the launch direction unwrapped next to dirDeg (to 1e-6 deg, so an unchanged direction ranks as a tie, not as noise)
    const ys = pts.map(p => Math.round((p.x + wrap(p.dir - p.x)) * 1e6) / 1e6), span = Math.max(...ys) - Math.min(...ys), pspan = Math.max(...pts.map(p => p.x)) - Math.min(...pts.map(p => p.x));
    const sp = pts.map(p => p.speed);
    Object.assign(out, {
      spearman: spearman(pts.map(p => p.x), ys), slope: slope(pts.map(p => p.x), ys), span, coverage: pspan > 1e-9 ? span / pspan : NaN,
      errP50: median(pts.map(p => Math.abs(wrap(p.dir - p.x)))), errMax: Math.max(...pts.map(p => Math.abs(wrap(p.dir - p.x)))),
      speedVar: Math.max(...sp) / Math.min(...sp) - 1, elevVar: Math.max(...pts.map(p => p.elev)) - Math.min(...pts.map(p => p.elev)),
    });
  }
  out.errs = pts.map(p => ({ x: p.x, e: Math.abs(wrap(p.dir - p.x)) }));
  return out;
}
const result = {};
const iso = groups.map(g => ({ g, ok: isolated(g) }));
const shotsPlayed = SHOT_STICK.map(S => S.shot);
for (const side of ['legacy', ...SHAPES]) {
  const per = {};
  for (const shot of shotsPlayed) {
    const G = iso.filter(x => x.ok && x.g[0].shot === shot).map(x => groupStats(x.g, side === 'legacy' ? 'legacy' : 'physical', side));
    const by = k => G.filter(s => s.points >= 3).map(s => s[k]);
    // the reachable dirDeg: 5° bins with their median error within the tolerance
    const all = G.flatMap(s => s.errs), bins = groupBy(all, p => Math.floor(p.x / 5) * 5);
    const reach = Object.entries(bins).map(([b, ps]) => ({ bin: +b, n: ps.length, err: median(ps.map(p => p.e)), ok: median(ps.map(p => p.e)) <= TOL(shot) })).sort((a, b) => a.bin - b.bin);
    const sticks = iso.filter(x => x.ok && x.g[0].shot === shot).flatMap(x => x.g.filter(b => b.res === 'clean').map(b => b.dirDeg));
    per[shot] = {
      groups: G.length, withPoints: G.filter(s => s.points >= 3).length, stickSpanP50: median(G.map(s => s.stickSpan)), stickRange: sticks.length ? [Math.min(...sticks), Math.max(...sticks)] : null,
      spearmanP50: median(by('spearman')), monotonicShare: by('spearman').length ? by('spearman').filter(x => x >= 0.9).length / by('spearman').length : NaN,
      slopeP50: median(by('slope')), spanP50: median(by('span')), coverageP50: median(by('coverage')), errP50: median(G.flatMap(s => s.errs.map(p => p.e))), errP90: q(G.flatMap(s => s.errs.map(p => p.e)), 0.9),
      speedVarP50: median(by('speedVar')), elevVarP50: median(by('elevVar')),
      eligibleShare: mean(G.map(s => s.eligibleShare)), nominalEligible: mean(G.map(s => (s.nominalEligible ? 1 : 0))),
      reach, reachable: reach.filter(r => r.ok).map(r => [r.bin, r.bin + 5]), tolerance: TOL(shot),
    };
  }
  result[side] = per;
}
const violations = iso.filter(x => !x.ok).map(x => key(x.g[0]));

// ------------------------------------------------------------------ print
const out = { node: process.version, quick: QUICK, launcherOpts: OPTS, intent: INTENT.label, shapes: SHAPES, seeds: [S0, S1], errs: ERRS, guards: GUARDS, sticks: Object.fromEntries(SHOT_STICK.map(S => [S.shot, S.sx])), balls: balls.length, groups: groups.length, isolationViolations: violations, result };
if (OUT) writeFileSync(OUT, JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1) + '\n');
const P = s => console.log(s);
const merge = iv => { const o = []; for (const [a, b] of iv) { if (o.length && a <= o[o.length - 1][1]) o[o.length - 1][1] = b; else o.push([a, b]); } return o; };
P(`# Stick sweep: legacy against physical (${QUICK ? 'quick' : 'full'}, node ${process.version}, launcher ${JSON.stringify(OPTS)}, intent ${INTENT.label}, bats ${SHAPES.join(' + ')}, seeds ${S0}..${S1}, errors ${ERRS.join(', ')}, guards ${GUARDS.join(', ')})\n`);
P(`${balls.length} balls in ${groups.length} groups (one ball, shot, timing and guard with every stick value). Isolation: the legacy outcome was the same across the stick in ${groups.length - violations.length} groups; ${violations.length} were left out${violations.length ? ` (${violations.slice(0, 8).join('; ')}${violations.length > 8 ? ' ...' : ''})` : ''}.\n`);
P('Per group medians over groups with at least 3 launched points. Slope: launch direction per degree of dirDeg (legacy launches along it: 1). Coverage: the launch direction\'s span as a share of dirDeg\'s. Error: |launch dir − dirDeg| over every point. Speed var: max / min − 1 across the range; elev var: max − min. Eligible: share of clean balls launched physically across the range, and the share of groups whose stick nearest the nominal direction was launched.\n');
for (const side of ['legacy', ...SHAPES]) {
  P(`\n## ${side === 'legacy' ? 'Legacy' : `Physical, bat ${side}`}\n\n| Shot | Bat | Groups (≥ 3 pts) | dirDeg range | span p50 | Spearman p50 | ≥ 0.9 share | Slope p50 | Launch span p50 | Coverage p50 | Error p50 / p90 | Speed var p50 | Elev var p50 | Eligible across / at nominal | Reachable dirDeg (tol.) |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const shot of shotsPlayed) {
    const v = result[side][shot];
    const reach = merge(v.reachable).map(([a, b]) => `${a}..${b}`).join(', ') || 'none';
    P(`| ${shot} | ${horizontal(shot) ? 'horizontal' : 'vertical'} | ${v.groups} (${v.withPoints}) | ${v.stickRange ? `${f1(v.stickRange[0])}..${f1(v.stickRange[1])}` : '–'} | ${f1(v.stickSpanP50)} | ${f2(v.spearmanP50)} | ${f2(v.monotonicShare)} | ${f2(v.slopeP50)} | ${f1(v.spanP50)} | ${f2(v.coverageP50)} | ${f1(v.errP50)} / ${f1(v.errP90)} | ${f2(v.speedVarP50)} | ${f1(v.elevVarP50)} | ${f2(v.eligibleShare)} / ${f2(v.nominalEligible)} | ${reach} (±${v.tolerance}°) |`);
  }
}
P('\n## Unreachable stick directions (physical): 5° bins of dirDeg whose median launch error is beyond the tolerance\n\n| Bat | Shot | Unreachable dirDeg bins (median error) |\n|---|---|---|');
for (const shape of SHAPES) for (const shot of shotsPlayed) {
  const R = result[shape][shot].reach, bad = R.filter(r => !r.ok);
  P(`| ${shape} | ${shot} | ${!R.length ? 'no physical launch in the range (nothing measured)' : bad.length ? bad.map(r => `${r.bin}..${r.bin + 5} (${f1(r.err)}°)`).join(', ') : 'none'} |`);
}
