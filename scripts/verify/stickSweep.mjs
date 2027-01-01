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
// eligibility across the range against the stick nearest the shot's nominal direction (groups with a clean ball). Per
// shot, the dirDeg the physical launch reaches: 5° bins of dirDeg whose median error is within the tolerance (6° for
// vertical-bat shots, 10° for horizontal-bat shots), against the stick's whole range; the rest is reported as
// unreachable.
//
// P3D-D3, the stick's turn (decision.stick, PhysicalLaunch.plan): the relative tracking, the launch against the
// direction the turn asked for (the unturned swing's launch plus the stick's turn: |launch - want|), kept apart from
// the absolute error against dirDeg (what the shot's own anchor leaves: the faces, not the stick); the eligibility
// against the unturned swing's (kept: of the balls the unturned swing launched, the share the turned one still
// launches; gained: of those it did not, the share it does), the elevation and speed the turn changes (against the
// unturned swing's launch, where both launched), the yaw (|psi|), the turn's own outcome (limit, no solve, ...) and why
// turned swings fell back to the legacy launch. Per shot, every 10° bin of dirDeg: clean balls, the share launched, the
// share launched within STICK_REACHED_DEG of the wish (coverage), the errors and the yaw. --disc: the whole stick disc
// (horizontal, vertical, diagonal and neutral inputs, every button that can launch physically) per cell: the shot and
// foot it plays, how many were turned and launched, the errors and the fallbacks; a neutral stick's direction is
// pickGap's (the RNG: the outcome is its own, not the held stick's).
//
//   node scripts/verify/stickSweep.mjs [--quick] [--seeds 1001,1015] [--errs 0,-0.05,0.05] [--guards 0] [--shapes model,builtin]
//        [--launcher '{}'] [--intent game|d2|none|speed=N] [--disc] [--out file.json]
import { writeFileSync } from 'node:fs';
import { userBall } from '../battingBaseline.mjs';
import { PhysicalLaunch } from '../../src/game/PhysicalLaunch.js';
import { STICK_REACHED_DEG } from '../../src/game/StickAim.js';
import { SHOTS, shotFromInput } from '../../src/game/ShotModel.js';
import { q, median, mean, pct, wrap, groupBy, spearman, slope, intentOption } from './lib/measure.mjs';

globalThis.performance ??= { now: () => Date.now() };
const arg = k => (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf(k));
const QUICK = process.argv.includes('--quick'), OUT = arg('--out'), DISC = process.argv.includes('--disc');
const OPTS = arg('--launcher') ? JSON.parse(arg('--launcher')) : {};
const INTENT = intentOption(arg('--intent') ?? undefined);   // game (default: D3, speed and stick turn), d2 (speed only), none (P3C) or speed=N
const SHAPES = (arg('--shapes') || OPTS.shape || 'model').split(',');
const [S0, S1] = (arg('--seeds') || (QUICK ? '1001,1003' : '1001,1015')).split(',').map(Number);
const ERRS = (arg('--errs') || (QUICK ? '0' : '0,-0.05,0.05')).split(',').map(Number);
const GUARDS = (arg('--guards') || '0').split(',').map(Number);
const KINDS = ['pace', 'spin'];
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(1)), f2 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(2));
const log = (...a) => console.error(...a);
const top = (list, n = 3) => { const o = {}; for (const x of list) o[x] = (o[x] || 0) + 1; return Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(', '); };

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
/** A decision as the sweep keeps it (the stick's turn, P3D-D3, when there was one). */
function physOf(d) {
  const st = d?.stick;
  return {
    eligible: !!d?.eligible, why: d ? (d.eligible ? 'eligible' : d.why) : 'no plan', speed: d?.launch?.speed ?? null, dir: d?.launch?.dir ?? null, elev: d?.launch?.elev ?? null, ms: d?.ms ?? null,
    stick: st ? { turn: st.turn, D0: st.D0, want: st.want, psi: st.psi, why: st.why, reached: st.reached, base: st.base } : null,
  };
}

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
    userBall({ seed, kind, input, err, guard, launcher: launchers[shape], inspect: sim => { d = sim.physical?.decision || null; } });
    b.phys[shape] = physOf(d);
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
  const out = { n: clean.length, points: pts.length, stickSpan, eligibleShare: side === 'legacy' ? 1 : pct(pts.length, clean.length) / 100, nominalEligible: !nom ? null : side === 'legacy' ? true : !!nom.phys[shape].eligible };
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
  // P3D-D3: the turn's own measures (physical only)
  if (side !== 'legacy') {
    const turned = clean.map(b => b.phys[shape]).filter(p => p.stick);
    out.rel = turned.filter(p => p.eligible && p.stick.want != null).map(p => Math.abs(wrap(p.dir - p.stick.want)));
    out.baseOk = turned.filter(p => p.stick.base.eligible).length;
    out.kept = turned.filter(p => p.stick.base.eligible && p.eligible).length;
    out.baseNo = turned.filter(p => !p.stick.base.eligible).length;
    out.gained = turned.filter(p => !p.stick.base.eligible && p.eligible).length;
    const both = turned.filter(p => p.eligible && p.stick.base.eligible);
    out.dElev = both.map(p => Math.abs(p.elev - p.stick.base.elev));
    out.dSpeed = both.map(p => 100 * Math.abs(p.speed / p.stick.base.speed - 1));
    out.psi = turned.map(p => Math.abs(p.stick.psi));
    out.stickWhy = turned.filter(p => p.stick.why).map(p => p.stick.why);
    out.lost = turned.filter(p => p.stick.base.eligible && !p.eligible).map(p => p.why);
    out.turned = turned.length;
  }
  return out;
}
const result = {};
const iso = groups.map(g => ({ g, ok: isolated(g) }));
const shotsPlayed = SHOT_STICK.map(S => S.shot);
const BIN = 10;
for (const side of ['legacy', ...SHAPES]) {
  const per = {};
  for (const shot of shotsPlayed) {
    const G = iso.filter(x => x.ok && x.g[0].shot === shot).map(x => groupStats(x.g, side === 'legacy' ? 'legacy' : 'physical', side));
    const by = k => G.filter(s => s.points >= 3).map(s => s[k]);
    // the reachable dirDeg: 5° bins with their median error within the tolerance
    const all = G.flatMap(s => s.errs), bins = groupBy(all, p => Math.floor(p.x / 5) * 5);
    const reach = Object.entries(bins).map(([b, ps]) => ({ bin: +b, n: ps.length, err: median(ps.map(p => p.e)), ok: median(ps.map(p => p.e)) <= TOL(shot) })).sort((a, b) => a.bin - b.bin);
    const sticks = iso.filter(x => x.ok && x.g[0].shot === shot).flatMap(x => x.g.filter(b => b.res === 'clean').map(b => b.dirDeg));
    const withClean = G.filter(s => s.nominalEligible != null);
    per[shot] = {
      groups: G.length, withPoints: G.filter(s => s.points >= 3).length, stickSpanP50: median(G.map(s => s.stickSpan)), stickRange: sticks.length ? [Math.min(...sticks), Math.max(...sticks)] : null,
      spearmanP50: median(by('spearman')), monotonicShare: by('spearman').length ? by('spearman').filter(x => x >= 0.9).length / by('spearman').length : NaN,
      slopeP50: median(by('slope')), spanP50: median(by('span')), coverageP50: median(by('coverage')), errP50: median(G.flatMap(s => s.errs.map(p => p.e))), errP90: q(G.flatMap(s => s.errs.map(p => p.e)), 0.9),
      speedVarP50: median(by('speedVar')), elevVarP50: median(by('elevVar')),
      eligibleShare: mean(G.map(s => s.eligibleShare)), nominalEligible: mean(withClean.map(s => (s.nominalEligible ? 1 : 0))),
      reach, reachable: reach.filter(r => r.ok).map(r => [r.bin, r.bin + 5]), tolerance: TOL(shot),
    };
    if (side !== 'legacy') {
      const sum = k => G.reduce((s, x) => s + (x[k] || 0), 0), cat = k => G.flatMap(x => x[k] || []);
      const rel = cat('rel'), dE = cat('dElev'), dS = cat('dSpeed'), psi = cat('psi');
      Object.assign(per[shot], {
        turned: sum('turned'), relP50: median(rel), relP90: q(rel, 0.9), relN: rel.length,
        kept: sum('kept'), baseOk: sum('baseOk'), gained: sum('gained'), baseNo: sum('baseNo'),
        dElevP50: median(dE), dElevP90: q(dE, 0.9), dElevMax: dE.length ? Math.max(...dE) : NaN, dSpeedP50: median(dS), dSpeedP90: q(dS, 0.9), dSpeedMax: dS.length ? Math.max(...dS) : NaN,
        psiP50: median(psi), psiMax: psi.length ? Math.max(...psi) : NaN, stickWhy: top(cat('stickWhy')), lost: top(cat('lost')),
      });
      // every 10° bin of dirDeg (clean balls of the isolated groups)
      const cb = iso.filter(x => x.ok && x.g[0].shot === shot).flatMap(x => x.g.filter(b => b.res === 'clean'));
      per[shot].bins = Object.entries(groupBy(cb, b => Math.floor(b.dirDeg / BIN) * BIN)).map(([k, list]) => {
        const ok = list.filter(b => b.phys[side].eligible), P = list.map(b => b.phys[side]);
        return {
          bin: +k, n: list.length, eligible: ok.length / list.length, reached: P.filter(p => p.stick?.reached).length / list.length,
          rel: median(ok.filter(b => b.phys[side].stick?.want != null).map(b => Math.abs(wrap(b.phys[side].dir - b.phys[side].stick.want)))),
          abs: median(ok.map(b => Math.abs(wrap(b.phys[side].dir - b.dirDeg)))),
          psi: median(P.filter(p => p.stick).map(p => Math.abs(p.stick.psi))), fails: top(P.filter(p => !p.eligible).map(p => p.why), 2),
        };
      }).sort((a, b) => a.bin - b.bin);
    }
  }
  result[side] = per;
}
const violations = iso.filter(x => !x.ok).map(x => key(x.g[0]));

// ------------------------------------------------------------------ the whole disc (--disc)
let disc = null;
if (DISC) {
  const t1 = performance.now(), GX = [-1, -0.6, -0.3, -0.15, 0, 0.15, 0.3, 0.6, 1], GY = [1, 0.6, 0.3, 0, -0.3, -0.6, -1];
  disc = [];
  for (const button of ['ground', 'lofted', 'advanced']) for (const sy of GY) for (const sx of GX) {
    const cell = { button, sx, sy, neutral: Math.abs(sx) < 0.2, shots: {}, n: 0, clean: 0, phys: Object.fromEntries(SHAPES.map(s => [s, []])) };
    for (const kind of KINDS) for (let seed = S0; seed <= S1; seed++) for (const err of ERRS) {
      const input = { name: 'disc', button, sx, sy };
      for (const shape of SHAPES) {
        let d = null, s = null;
        const r = userBall({ seed, kind, input, err, guard: 0, launcher: launchers[shape], inspect: sim => { d = sim.physical?.decision || null; s = sim.shot; } });
        if (!r || !s) continue;
        if (shape === SHAPES[0]) {
          cell.n++;
          const k = `${s.stepOut ? 'stepOut' : s.shotId}${s.foot === 'back' ? ' (back)' : ''}`;
          cell.shots[k] = (cell.shots[k] || 0) + 1;
          if (s.outcome?.result === 'clean') cell.clean++;
        }
        if (s.outcome?.result === 'clean') cell.phys[shape].push({ dirDeg: s.dirDeg, ...physOf(d) });
      }
    }
    disc.push(cell);
  }
  log(`disc: ${disc.length} cells, ${Math.round(performance.now() - t1)} ms`);
}

// ------------------------------------------------------------------ print
const out = { node: process.version, quick: QUICK, launcherOpts: OPTS, intent: INTENT.label, shapes: SHAPES, seeds: [S0, S1], errs: ERRS, guards: GUARDS, sticks: Object.fromEntries(SHOT_STICK.map(S => [S.shot, S.sx])), balls: balls.length, groups: groups.length, isolationViolations: violations, result, disc };
if (OUT) writeFileSync(OUT, JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1) + '\n');
const P = s => console.log(s);
const merge = iv => { const o = []; for (const [a, b] of iv) { if (o.length && a <= o[o.length - 1][1]) o[o.length - 1][1] = b; else o.push([a, b]); } return o; };
P(`# Stick sweep: legacy against physical (${QUICK ? 'quick' : 'full'}, node ${process.version}, launcher ${JSON.stringify(OPTS)}, intent ${INTENT.label}, bats ${SHAPES.join(' + ')}, seeds ${S0}..${S1}, errors ${ERRS.join(', ')}, guards ${GUARDS.join(', ')})\n`);
P(`${balls.length} balls in ${groups.length} groups (one ball, shot, timing and guard with every stick value). Isolation: the legacy outcome was the same across the stick in ${groups.length - violations.length} groups; ${violations.length} were left out${violations.length ? ` (${violations.slice(0, 8).join('; ')}${violations.length > 8 ? ' ...' : ''})` : ''}.\n`);
P('Per group medians over groups with at least 3 launched points. Slope: launch direction per degree of dirDeg (legacy launches along it: 1). Coverage: the launch direction\'s span as a share of dirDeg\'s. Error: |launch dir − dirDeg| over every point (the absolute error). Speed var: max / min − 1 across the range; elev var: max − min. Eligible: share of clean balls launched physically across the range, and the share of groups (with a clean ball) whose stick nearest the nominal direction was launched.\n');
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
P(`\n## P3D-D3, the stick's turn (physical): relative tracking, eligibility against the unturned swing, what the turn changes\n\nRelative error: |launch − want| (want: the unturned swing's launch plus the stick's turn), launched turned balls. Kept: of the clean balls the unturned swing launched, those the turned one still launches; gained: of those it did not, those the turned one does. Δelev / Δspeed: against the unturned swing's launch, where both launched. ψ: the yaw (degrees). Stick: the turn's own outcome (none listed: solved). Lost to: why the turned swing fell back to the legacy launch where the unturned one launched.\n`);
P('| Bat | Shot | Turned | Rel. error p50 / p90 (n) | Kept | Gained | \\|Δelev\\| p50 / p90 / max | \\|Δspeed\\| % p50 / p90 / max | \\|ψ\\| p50 / max | Stick | Lost to |\n|---|---|---|---|---|---|---|---|---|---|---|');
for (const shape of SHAPES) for (const shot of shotsPlayed) {
  const v = result[shape][shot];
  if (v.turned == null) continue;
  P(`| ${shape} | ${shot} | ${v.turned} | ${f2(v.relP50)} / ${f2(v.relP90)} (${v.relN}) | ${v.kept}/${v.baseOk} (${f2(v.kept / v.baseOk)}) | ${v.gained}/${v.baseNo} | ${f1(v.dElevP50)} / ${f1(v.dElevP90)} / ${f1(v.dElevMax)} | ${f1(v.dSpeedP50)} / ${f1(v.dSpeedP90)} / ${f1(v.dSpeedMax)} | ${f1(v.psiP50)} / ${f1(v.psiMax)} | ${v.stickWhy || '–'} | ${v.lost || '–'} |`);
}
P(`\n## P3D-D3, every ${BIN}° bin of dirDeg (physical, clean balls): launched, coverage (launched within ${STICK_REACHED_DEG}° of the wish), errors, yaw\n`);
for (const shape of SHAPES) for (const shot of shotsPlayed) {
  const B = result[shape][shot].bins;
  if (!B?.length) continue;
  P(`\n### ${shape}, ${shot}\n\n| dirDeg | clean | launched | coverage | rel. err p50 | abs. err p50 | \\|ψ\\| p50 | fallbacks |\n|---|---|---|---|---|---|---|---|`);
  for (const b of B) P(`| ${b.bin}..${b.bin + BIN} | ${b.n} | ${f2(b.eligible)} | ${f2(b.reached)} | ${f2(b.rel)} | ${f1(b.abs)} | ${f1(b.psi)} | ${b.fails || '–'} |`);
}
if (disc) {
  P(`\n## The whole stick disc (--disc): per button, sy and sx (pace and spin, seeds ${S0}..${S1}, errors ${ERRS.join(', ')}); * a neutral stick (pickGap's gap)\n\nShot: what the cell plays (most often first); per bat: launched of the clean balls, the relative / absolute error p50, the most common fallback.\n`);
  P(`| Button | sy | sx | Shot | Clean | ${SHAPES.map(s => `${s}: launched · rel / abs p50 · fallback`).join(' | ')} |\n|---|---|---|---|---|${SHAPES.map(() => '---').join('|')}|`);
  for (const c of disc) {
    const shots = Object.entries(c.shots).sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 2).join(' / ');
    const cells = SHAPES.map(s => {
      const P2 = c.phys[s], ok = P2.filter(p => p.eligible);
      const rel = median(ok.filter(p => p.stick?.want != null).map(p => Math.abs(wrap(p.dir - p.stick.want)))), abs = median(ok.map(p => Math.abs(wrap(p.dir - p.dirDeg))));
      return `${P2.length ? f2(ok.length / P2.length) : '–'} · ${f1(rel)} / ${f1(abs)} · ${top(P2.filter(p => !p.eligible).map(p => p.why), 1) || '–'}`;
    });
    P(`| ${c.button} | ${c.sy} | ${c.sx}${c.neutral ? '*' : ''} | ${shots} | ${c.clean} | ${cells.join(' | ')} |`);
  }
}
