// P3C, the clean hit: the physical launch's swing at the moment it meets the ball, headless, against legacy on the
// same balls (the same seeds and player ids: battingBaseline's stableTeams). Nothing here changes the game.
//
// For every shot the launcher plans (PhysicalLaunch.plan, wrapped): the bat-point velocity at the exact contact time
// (BatContact's result: the swing's own velocity at the contact point, a central difference 1e-5 s either side, never
// a rendered frame's) and its part along the face's normal; the face's normal at contact (yaw and pitch, as the
// launch's dir and elev) against the normal that would send the ball where the shot means to go (frictionless
// impact: the ball's velocity changes only along the normal, so that normal is along v_target - v_ball; P3D-D0: v_target
// at the speed the impact itself predicts, lib/measure.targetNormal, with P3C's fixed 25 m/s kept as faceErr25); the
// launch (speed, dir, elev) against the shot's intended direction and elevation (ShotModel.SHOTS, and the stick's
// dirDeg: the sim's, after the aim assist, as legacy launches along it); the search after the launch (a bat re-contact:
// when, how fast the bat was going then, and whether the ball was still touching the bat when the search began or met
// it again after leaving it); for an eligible launch, the rest of the swing (from the gate's window, afterS, to LATE_S
// after contact) searched against the ball's path for bat or pad contacts the gate does not look for, and the closest
// they came (the true gap, not the reach sphere's); the gate's decision.
//
// Reports, legacy against physical: runs per ball, boundary %, launch speed mean / median / p95 and its histogram,
// direction and elevation (and their errors) by shot; bat speed at contact; re-contact and front-pad fallback
// frequency; clean-hit eligibility and the fallback reasons; by shot, pace or spin, and timing class (early, good, late,
// perfect); 95 % bootstrap intervals of the runs and boundary differences (paired for the human grid, unpaired for the
// AI matches). P3D-D0: every physical pass once per bat shape (--shapes model,builtin: the GLB-derived bat and the
// built-in one, each reported on its own), and the human grid with the game's assisted running (--running assist: the
// AI runs for the human batter, so the runs are run as well as hit; without it only boundaries score). Plus 30 / 60 /
// 144 Hz agreement. P3D-D2: --intent (game, the default: the game's physical mode; none: P3C's swing; speed=N), and
// the speeds at the sim's contact: the aimed bat middle's (what a speed intent sets), the bat's at the contact point,
// the relative impact speed, with the speed intent's result (asked, reached, or why not). P3D-D3: the stick's turn
// (decision.stick) per set, bat and shot: the relative error (the launch against the unturned swing's launch plus the
// turn), the absolute error (against dirDeg) kept apart, eligibility kept and gained against the unturned swing, the
// elevation and speed the turn changes, the yaw, and why turned swings fell back to the legacy launch.
//
//   node scripts/verify/cleanHit.mjs [--quick] [--no-cpu] [--launcher '{"retime":false}'] [--intent game|d2|none|speed=N] [--shapes model,builtin]
//        [--running assist] [--boot 2000] [--out file.json]
import { writeFileSync } from 'node:fs';
import { CONFIG, SHOT_INPUTS, runCpu, userBall } from '../battingBaseline.mjs';
import { PhysicalLaunch, GATE } from '../../src/game/PhysicalLaunch.js';
import { PathBall } from '../../src/game/BatContact.js';
import { SHOTS } from '../../src/game/ShotModel.js';
import { nominalSpeed } from '../../src/game/ContactIntent.js';
import { launchVelocity, simulateBattedBall } from '../../src/game/BallPhysics.js';
import { fin, q, mean, pct, wrap, dot, len, unit, angles, angleBetween, groupBy, histogram, outcomeCI, targetNormal, DEG, intentOption } from './lib/measure.mjs';

globalThis.performance ??= { now: () => Date.now() };
const arg = k => (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf(k));
const QUICK = process.argv.includes('--quick'), NO_CPU = process.argv.includes('--no-cpu'), OUT = arg('--out');
const OPTS = arg('--launcher') ? JSON.parse(arg('--launcher')) : {};
const INTENT = intentOption(arg('--intent') ?? undefined);   // game (default: D3, speed and stick turn), d2 (speed only), none (P3C) or speed=N
const SHAPES = (arg('--shapes') || OPTS.shape || 'model').split(',');
const RUNNING = arg('--running') || 'none';
const BOOT = +(arg('--boot') || 2000);
if (!['none', 'assist'].includes(RUNNING)) throw new Error(`--running ${RUNNING}: none or assist`);
const range = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(1)), f2 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(2)), f3 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(3));
const log = (...a) => console.error(...a);

/** P3C's fixed speed for the intended-direction check (m/s: about legacy's mean clean drive), kept as faceErr25. */
const TARGET_SPEED = 25;
/** The elevation a shot means to go at: its own, plus legacy's step-out and power lifts (ShotModel.resolveShot). */
const elevIntended = (S, sh) => S.elev + (sh?.stepOut ? 3 : 0) + (sh?.power ? 3 : 0);

// ------------------------------------------------------------------ the launchers (one per bat), every decision collected
const LATE_S = 0.6;
let current = null;
const rows = [];
function makeLauncher(shape) {
  const launcher = new PhysicalLaunch({ ...OPTS, shape, intent: INTENT.intent }).warm();
  const plan = launcher.plan.bind(launcher);
  // the ball after an eligible launch, to LATE_S: its own track (the launcher's are left as the plan left them),
  // without the broad phase, so the search's minDistance is the gap to the bat and pads themselves
  const lateBall = new PathBall();
  lateBall.within = undefined;
  launcher.plan = sim => {
    const d = plan(sim);
    if (current) rows.push(collect(d, sim, launcher, lateBall));
    return d;
  };
  return launcher;
}
const launchers = Object.fromEntries(SHAPES.map(s => [s, makeLauncher(s)]));

function collect(d, sim, launcher, lateBall) {
  const sh = sim.shot, o = sh?.outcome, c = d.contact, L = d.launch, spec = d.spec;
  const r = {
    set: current, shape: launcher.shape, kind: sim.plan?.kind || null, shot: sh?.shotId || null, clip: spec?.clip || null, timing: o?.timing || null,
    terr: o?.timingError ?? null, res: o?.result || null, why: d.eligible ? 'eligible' : d.why, eligible: d.eligible,
    rate: spec?.rate ?? null, T: sh ? sh.contact.t - sh.pressT : null, twistDeg: d.aim ? (d.aim.twist || 0) * DEG : null, residualMm: d.residualMm ?? null,
    dirDeg: sh?.dirDeg ?? null, scale: spec?.scale ?? null, retime: spec?.retime ? 1 : 0,
    spReq: d.speed?.requested ?? null, spReached: d.speed ? d.speed.reached : null, spWhy: d.speed?.why ?? null, spAimed0: d.speed?.aimed0 ?? null,
    pDir: L?.dir ?? null, pElev: L?.elev ?? null, pSpeed: L?.speed ?? null,
    st: d.stick ? { turn: d.stick.turn, want: d.stick.want, psi: d.stick.psi, why: d.stick.why, reached: d.stick.reached, base: d.stick.base } : null,
  };
  // the aimed bat middle's speed at the sim's contact, on the swing as drawn (what a speed intent sets; P3D-D2), and
  // at the contact BatContact found (within GATE.dtMs of it), against the stroke's own speed (ContactIntent.nominalSpeed)
  if (d.aim && spec?.retime && sh) {
    r.mid = launcher.middleSpeed(spec, spec.aim, sh.contact.t);
    r.nom = nominalSpeed(r.shot);
    if (c?.hit) r.midC = launcher.middleSpeed(spec, spec.aim, c.t);
  }
  if (c?.hit) {
    const n = c.n, vb = c.batV, vball = c.ballV;
    const nA = angles(n);
    Object.assign(r, {
      zone: c.zone, dtMs: c.dtMs, along: -c.local[1], across: c.local[0],
      batSpeed: len(vb), batN: dot(vb, n), ballSpeed: len(vball), ballN: -dot(vball, n), vn: c.vn,
      rel: len([vball[0] - vb[0], vball[1] - vb[1], vball[2] - vb[2]]), approach: -c.vn,
      faceDir: nA.dir, faceElev: nA.elev,
    });
    const S = SHOTS[r.shot];
    if (S) {
      // the normal that would send the ball along the shot's intended line (and along the stick's), at the speed the
      // impact predicts for this contact (P3D-D0), and at P3C's fixed 25 m/s
      const E = elevIntended(S, sh), tI = targetNormal(c, spec.scale, S.dir, E), tS = targetNormal(c, spec.scale, r.dirDeg ?? S.dir, E), aI = angles(tI.n);
      const want25 = (dir, elev) => { const t = launchVelocity(TARGET_SPEED, dir, elev); return unit([t.x - vball[0], t.y - vball[1], t.z - vball[2]]); };
      Object.assign(r, {
        elevIntended: E, needDir: aI.dir, needElev: aI.elev, predSpeed: tI.speed,
        faceErr: angleBetween(n, tI.n), faceErrStick: angleBetween(n, tS.n), faceErr25: angleBetween(n, want25(S.dir, S.elev)),
      });
    }
  }
  if (L) Object.assign(r, { speed: L.speed, dir: L.dir, elev: L.elev, separation: L.separation });
  if (d.after) {
    r.afterHit = d.after.hit; r.afterPad = d.after.pad;
    if (d.after.hit || d.after.pad) {
      // the search again (the launcher still holds this swing and the ball's new path): when, and the bat's speed then
      const C = launcher.contact[sim.physical.shape] || launcher.contact.model;
      const R2 = C.find(launcher.sweep, launcher.after, L.t + 2e-4, L.t + GATE.afterS);
      if (R2.hit) { r.reMs = (R2.t - L.t) * 1000; r.reBatSpeed = len(R2.batV); r.reZone = R2.zone; r.reOverlap = R2.initialOverlap; }
      else if (R2.pad.hit) r.reMs = (R2.pad.t - L.t) * 1000;
    }
  }
  if (d.eligible) {
    const C = launcher.contact[sim.physical.shape] || launcher.contact.model;
    lateBall.set(simulateBattedBall({ x: L.p[0], y: L.p[1], z: L.p[2] }, { x: L.v[0], y: L.v[1], z: L.v[2] }, { dt: 1e-3, maxT: LATE_S, startT: L.t }).path, 0);
    const R3 = C.find(launcher.sweep, lateBall, L.t + GATE.afterS, L.t + LATE_S);
    r.late = R3.hit ? 'bat' : R3.pad.hit ? 'pad ' + R3.pad.side : null;
    r.lateGapMm = R3.minDistance * 1000;
  }
  return r;
}

// ------------------------------------------------------------------ the runs
const SETS = QUICK
  ? { cpu: NO_CPU ? [] : [{ ...CONFIG.cpu[0], seeds: [1, 3] }], user: { ...CONFIG.user, seeds: [1001, 1006] } }
  : { cpu: NO_CPU ? [] : CONFIG.cpu, user: CONFIG.user };

function userGrid(spec, L, hz = 60) {
  const out = [];
  for (const kind of spec.kinds) for (const guard of spec.guards) for (const input of SHOT_INPUTS) for (const err of spec.timingErrors) for (const seed of range(spec.seeds)) {
    const r = userBall({ seed, kind, input, err, guard, launcher: L, hz, assistRunning: RUNNING === 'assist' });
    if (r) out.push(r);
  }
  return out;
}
/** runs[name] = { legacy: records, physical: { shape: records } }; the legacy pass once (it draws no bat). */
const runs = {};
function run(name, fn) {
  const t0 = performance.now();
  current = null;
  const legacy = fn(null), physical = {};
  for (const shape of SHAPES) { current = name; physical[shape] = fn(launchers[shape]); }
  current = null;
  runs[name] = { legacy, physical };
  log(`${name}: ${legacy.length} balls, ${SHAPES.length} bat(s), ${Math.round(performance.now() - t0)} ms`);
}
run('user', L => userGrid(SETS.user, L));
for (const spec of SETS.cpu) run(`cpu.${spec.name}`, L => runCpu(spec, L ? { launcher: L } : {}));

// ------------------------------------------------------------------ outcomes, legacy against physical
const isHit = r => r.res === 'clean' || r.res === 'edge';
const speedOf = (r, physical) => (physical && r.used ? r.used[1] : r.launch?.[0]);
function outcome(list, physical) {
  const n = list.length, hits = list.filter(isHit), sp = hits.map(r => speedOf(r, physical));
  return {
    balls: n, runsPerBall: list.reduce((s, r) => s + (r.runs || 0), 0) / Math.max(1, n), boundary: pct(list.filter(r => r.boundary).length, n),
    speed: { n: fin(sp).length, mean: mean(sp), median: q(sp, 0.5), p10: q(sp, 0.1), p90: q(sp, 0.9), p95: q(sp, 0.95) },
    physicalHits: physical ? list.filter(r => r.used?.[0] === 1).length : 0, hits: hits.length,
  };
}
const TIMINGS = ['early', 'good', 'perfect', 'late'];
const timingOf = r => (TIMINGS.includes(r.timing) ? r.timing : 'other');
const cpuSets = Object.keys(runs).filter(k => k.startsWith('cpu.'));
const userL = runs.user.legacy;
const cpuL = cpuSets.flatMap(k => runs[k].legacy);
const hits = list => list.filter(isHit).map(r => speedOf(r, false));

function analyse(shape) {
  const userP = runs.user.physical[shape], cpuP = cpuSets.flatMap(k => runs[k].physical[shape]);
  const summary = {
    user: { legacy: outcome(userL, false), physical: outcome(userP, true) },
    cpu: cpuL.length ? { legacy: outcome(cpuL, false), physical: outcome(cpuP, true) } : null,
  };
  // the human grid's balls are paired (the same ball both ways): by shot, kind and timing class
  const pairedBy = key => {
    const out = {};
    const idx = groupBy(userP.map((r, i) => i), i => key(userP[i]));
    for (const [k, is] of Object.entries(idx)) out[k] = { legacy: outcome(is.map(i => userL[i]), false), physical: outcome(is.map(i => userP[i]), true) };
    return out;
  };
  const outcomes = { shot: pairedBy(r => r.shot || 'none'), kind: pairedBy(r => r.kind || 'none'), timing: pairedBy(timingOf) };

  // 95 % intervals: the human grid paired, the AI matches as independent samples (their sequences part)
  const ciBy = (key, n = BOOT) => {
    const out = {};
    const idx = groupBy(userP.map((r, i) => i), i => key(userP[i]));
    for (const [k, is] of Object.entries(idx)) out[k] = outcomeCI(is.map(i => userL[i]), is.map(i => userP[i]), { paired: true, n });
    return out;
  };
  const cpuCiBy = key => {
    const out = {}, gl = groupBy(cpuL, key), gp = groupBy(cpuP, key);
    for (const k of new Set([...Object.keys(gl), ...Object.keys(gp)])) out[k] = outcomeCI(gl[k] || [], gp[k] || [], { paired: false, n: Math.min(BOOT, 1000) });
    return out;
  };
  const ci = {
    user: { all: outcomeCI(userL, userP, { paired: true, n: BOOT }), kind: ciBy(r => r.kind || 'none'), timing: ciBy(timingOf), shot: ciBy(r => r.shot || 'none', Math.min(BOOT, 1000)) },
    cpu: cpuL.length ? {
      all: outcomeCI(cpuL, cpuP, { paired: false, n: BOOT }),
      format: Object.fromEntries(cpuSets.map(k => [k.slice(4), outcomeCI(runs[k].legacy, runs[k].physical[shape], { paired: false, n: Math.min(BOOT, 1000) })])),
      kind: cpuCiBy(r => r.kind || 'none'), timing: cpuCiBy(timingOf),
    } : null,
  };

  // launch speed: histograms (2 m/s bins) and quantiles by timing class, every hit (clean or edged)
  const speeds = (list, physical) => list.filter(isHit).map(r => speedOf(r, physical));
  const quant = a => ({ n: fin(a).length, p10: q(a, 0.1), median: q(a, 0.5), p90: q(a, 0.9), p95: q(a, 0.95), mean: mean(a) });
  const byTiming = (list, physical) => Object.fromEntries(TIMINGS.map(t => [t, quant(speeds(list.filter(r => r.timing === t), physical))]));
  const hist = {
    user: { legacy: histogram(speeds(userL, false)), physical: histogram(speeds(userP, true)), timing: { legacy: byTiming(userL, false), physical: byTiming(userP, true) } },
    cpu: cpuL.length ? { legacy: histogram(speeds(cpuL, false)), physical: histogram(speeds(cpuP, true)), timing: { legacy: byTiming(cpuL, false), physical: byTiming(cpuP, true) } } : null,
  };

  // launch direction and elevation by shot: legacy against physical, on the balls physical launched (the same balls)
  const pairs = userP.map((r, i) => [userL[i], r]).filter(([, r]) => r.used?.[0] === 1);
  const launchTable = list => {
    const out = {};
    for (const [k, g] of Object.entries(groupBy(list, ([, p]) => p.shot))) {
      const S = SHOTS[k];
      const eI = g.map(([, p]) => Math.abs(wrap(p.used[2] - (S?.dir ?? 0)))), eS = g.map(([, p]) => Math.abs(wrap(p.used[2] - (p.dir ?? S?.dir ?? 0))));
      const eE = g.map(([, p]) => p.used[3] - ((S?.elev ?? 0) + (p.stepOut ? 3 : 0)));
      out[k] = {
        n: g.length, intended: S ? [S.dir, S.elev] : null,
        legacy: { speed: mean(g.map(([l]) => l.launch[0])), dir: mean(g.map(([l]) => l.launch[1])), elev: mean(g.map(([l]) => l.launch[2])), runs: mean(g.map(([l]) => l.runs || 0)), boundary: pct(g.filter(([l]) => l.boundary).length, g.length) },
        physical: { speed: mean(g.map(([, p]) => p.used[1])), speedMedian: q(g.map(([, p]) => p.used[1]), 0.5), speedP95: q(g.map(([, p]) => p.used[1]), 0.95), dir: mean(g.map(([, p]) => p.used[2])), elev: mean(g.map(([, p]) => p.used[3])), runs: mean(g.map(([, p]) => p.runs || 0)), boundary: pct(g.filter(([, p]) => p.boundary).length, g.length) },
        dirErrIntended: mean(eI), dirErrIntendedP50: q(eI, 0.5), dirErrIntendedP90: q(eI, 0.9),
        dirErrStick: mean(eS), dirErrStickP50: q(eS, 0.5), dirErrStickP90: q(eS, 0.9),
        elevErr: mean(eE), elevErrP50: q(eE, 0.5), elevErrAbsP90: q(eE.map(Math.abs), 0.9),
      };
    }
    return out;
  };
  const launches = { all: launchTable(pairs), pace: launchTable(pairs.filter(([, p]) => p.kind === 'pace')), spin: launchTable(pairs.filter(([, p]) => p.kind === 'spin')) };

  // the decisions: contact, face, fallbacks
  const planned = rows.filter(r => r.shape === shape && r.res === 'clean' && r.why !== 'block' && r.why !== 'leave' && r.why !== 'no shot');
  const by = (list, key) => Object.fromEntries(Object.entries(groupBy(list, key)).map(([k, g]) => [k, decisionStats(g)]).sort((a, b) => b[1].clean - a[1].clean));
  const userRows = planned.filter(r => r.set === 'user'), cpuRows = planned.filter(r => r.set !== 'user');
  const decisions = {
    user: { all: decisionStats(userRows), shot: by(userRows, r => r.shot), kind: by(userRows, r => r.kind), timing: by(userRows, timingOf), shotTiming: by(userRows, r => `${r.shot} ${timingOf(r)}`), shotKind: by(userRows, r => `${r.shot} ${r.kind}`) },
    cpu: cpuRows.length ? { all: decisionStats(cpuRows), shot: by(cpuRows, r => r.shot), kind: by(cpuRows, r => r.kind), timing: by(cpuRows, timingOf), shotTiming: by(cpuRows, r => `${r.shot} ${timingOf(r)}`) } : null,
  };
  // P3D-D2: the speed intent over every planned hit (clean and edged): where it was not reached, and why
  const asked = rows.filter(r => r.shape === shape && r.spReq != null);
  const reach = list => ({ asked: list.length, reached: list.filter(r => r.spReached).length, why: Object.fromEntries(Object.entries(groupBy(list.filter(r => !r.spReached), r => r.spWhy || '?')).map(([k, g]) => [k, g.length])), before: tri3(list.map(r => r.spAimed0 / r.spReq)), after: tri3(list.filter(r => r.spReached).map(r => r.mid / r.spReq)) });
  const speedIntent = {
    user: { all: reach(asked.filter(r => r.set === 'user')), shotTiming: Object.fromEntries(Object.entries(groupBy(asked.filter(r => r.set === 'user'), r => `${r.shot} ${timingOf(r)}`)).map(([k, g]) => [k, reach(g)])) },
    cpu: { all: reach(asked.filter(r => r.set !== 'user')), shotTiming: Object.fromEntries(Object.entries(groupBy(asked.filter(r => r.set !== 'user'), r => `${r.shot} ${timingOf(r)}`)).map(([k, g]) => [k, reach(g)])) },
  };
  // P3D-D3: the stick's turn, per set and shot (clean hits with a turn)
  const stickOf = list => {
    const T = list.filter(r => r.st), ok = T.filter(r => r.eligible), both = ok.filter(r => r.st.base.eligible);
    const rel = ok.filter(r => r.st.want != null).map(r => Math.abs(wrap(r.pDir - r.st.want))), abs = list.filter(r => r.eligible).map(r => Math.abs(wrap(r.pDir - r.dirDeg)));
    const cnt = a => Object.fromEntries(Object.entries(groupBy(a, x => x)).map(([k, g]) => [k, g.length]).sort((a, b) => b[1] - a[1]));
    return {
      clean: list.length, turned: T.length, launched: ok.length, rel: tri3(rel), relN: rel.length, abs: tri3(abs),
      baseOk: T.filter(r => r.st.base.eligible).length, kept: both.length, baseNo: T.filter(r => !r.st.base.eligible).length, gained: ok.filter(r => !r.st.base.eligible).length,
      dElev: tri3(both.map(r => Math.abs(r.pElev - r.st.base.elev))), dSpeed: tri3(both.map(r => 100 * Math.abs(r.pSpeed / r.st.base.speed - 1))),
      psi: tri3(T.map(r => Math.abs(r.st.psi))), psiMax: T.length ? Math.max(...T.map(r => Math.abs(r.st.psi))) : null,
      why: cnt(T.filter(r => r.st.why).map(r => r.st.why)), lost: cnt(T.filter(r => r.st.base.eligible && !r.eligible).map(r => r.why)),
    };
  };
  const cleanRows = rows.filter(r => r.shape === shape && r.res === 'clean');
  const stick = Object.fromEntries(['user', 'cpu'].map(set => {
    const L = cleanRows.filter(r => (set === 'user' ? r.set === 'user' : r.set !== 'user'));
    return [set, { all: stickOf(L), shot: Object.fromEntries(Object.entries(groupBy(L, r => r.shot)).map(([k, g]) => [k, stickOf(g)])) }];
  }));
  return { summary, outcomes, ci, hist, launches, decisions, speedIntent, stick, fps: fpsCheck(launchers[shape]) };
}

const tri3 = a => ({ n: fin(a).length, p10: q(a, 0.1), p50: q(a, 0.5), p90: q(a, 0.9) });
function decisionStats(list) {
  const n = list.length, hit = list.filter(r => r.batSpeed != null), el = list.filter(r => r.eligible), launched = list.filter(r => r.speed != null);
  const why = {};
  for (const r of list) why[r.why] = (why[r.why] || 0) + 1;
  return {
    clean: n, eligible: el.length, eligiblePct: pct(el.length, n),
    frontPad: list.filter(r => r.why === 'pad first (front)').length, frontPadPct: pct(list.filter(r => r.why === 'pad first (front)').length, n),
    reContact: list.filter(r => r.why === 'bat re-contact').length, launched: launched.length, reContactPct: pct(list.filter(r => r.why === 'bat re-contact').length, launched.length),
    reMs: { p50: q(list.map(r => r.reMs), 0.5), min: q(list.map(r => r.reMs), 0) },
    reOverlap: list.filter(r => r.why === 'bat re-contact' && r.reOverlap).length,
    late: el.filter(r => r.late).length, lateGapMin: q(el.map(r => r.lateGapMm), 0), lateGapP5: q(el.map(r => r.lateGapMm), 0.05), reBatSpeed: { p50: q(list.map(r => r.reBatSpeed), 0.5), max: q(list.map(r => r.reBatSpeed), 1) },
    bat: { n: hit.length, mean: mean(hit.map(r => r.batSpeed)), p50: q(hit.map(r => r.batSpeed), 0.5), p95: q(hit.map(r => r.batSpeed), 0.95), normalMean: mean(hit.map(r => r.batN)), normalP50: q(hit.map(r => r.batN), 0.5) },
    batEligible: { n: el.length, mean: mean(el.map(r => r.batSpeed)), p50: q(el.map(r => r.batSpeed), 0.5), p95: q(el.map(r => r.batSpeed), 0.95), normalP50: q(el.map(r => r.batN), 0.5) },
    face: {
      dir: mean(hit.map(r => r.faceDir)), elev: mean(hit.map(r => r.faceElev)), needDir: mean(hit.map(r => r.needDir)), needElev: mean(hit.map(r => r.needElev)),
      errP50: q(hit.map(r => r.faceErr), 0.5), errP90: q(hit.map(r => r.faceErr), 0.9), errStickP50: q(hit.map(r => r.faceErrStick), 0.5), err25P50: q(hit.map(r => r.faceErr25), 0.5), predSpeedP50: q(hit.map(r => r.predSpeed), 0.5),
    },
    launch: { n: launched.length, speed: mean(launched.map(r => r.speed)), median: q(launched.map(r => r.speed), 0.5), p95: q(launched.map(r => r.speed), 0.95), dir: mean(launched.map(r => r.dir)), elev: mean(launched.map(r => r.elev)) },
    twistP50: q(list.map(r => Math.abs(r.twistDeg ?? NaN)), 0.5), rateP50: q(list.map(r => r.rate), 0.5), TmsP50: q(list.map(r => r.T * 1000), 0.5),
    // P3D-D2: speeds at the sim's contact on eligible hits (m/s): the aimed middle, the contact point, its normal part,
    // the ball relative to the bat and its normal approach; the launch; and the speed intent over every planned clean hit
    speeds: {
      mid: tri3(el.map(r => r.mid)), midC: tri3(el.map(r => r.midC)), midRatio: tri3(el.map(r => r.mid / r.nom)), midCRatio: tri3(el.map(r => r.midC / r.nom)), bat: tri3(el.map(r => r.batSpeed)), batN: q(el.map(r => r.batN), 0.5), rel: q(el.map(r => r.rel), 0.5), approach: q(el.map(r => r.approach), 0.5),
      launch: tri3(launched.map(r => r.speed)), elev: q(launched.map(r => r.elev), 0.5), dir: q(launched.map(r => r.dir), 0.5),
      intent: { asked: list.filter(r => r.spReq != null).length, reached: list.filter(r => r.spReached === true).length },
    },
    why: Object.fromEntries(Object.entries(why).sort((a, b) => b[1] - a[1])),
  };
}

// ------------------------------------------------------------------ 30 / 60 / 144 Hz (the quick human grid, both guards)
function fpsCheck(launcher) {
  const fps = {}, Qs = CONFIG.quick.user, at = {};
  for (const hz of [30, 60, 144]) {
    at[hz] = [];
    for (const kind of Qs.kinds) for (const guard of Qs.guards) for (const input of SHOT_INPUTS) for (const err of Qs.timingErrors) for (const seed of range(Qs.seeds)) {
      userBall({ seed, kind, input, err, guard, launcher, hz, inspect: s => { const d = s.physical.decision; at[hz].push({ why: d.eligible ? 'eligible' : d.why, v: d.launch?.v ?? null, bat: d.contact?.hit ? d.contact.batV : null }); } });
    }
  }
  for (const hz of [30, 144]) {
    let why = 0, dv = 0, db = 0;
    at[60].forEach((a, i) => {
      const b = at[hz][i];
      if (!b || a.why !== b.why) why++;
      if (a.v && b?.v) dv = Math.max(dv, len([a.v[0] - b.v[0], a.v[1] - b.v[1], a.v[2] - b.v[2]]));
      if (a.bat && b?.bat) db = Math.max(db, len([a.bat[0] - b.bat[0], a.bat[1] - b.bat[1], a.bat[2] - b.bat[2]]));
    });
    fps[hz] = { balls: at[60].length, decisionDiffs: why, maxLaunchDv: dv, maxBatVDiff: db, eligible: at[60].filter(a => a.why === 'eligible').length };
  }
  return fps;
}

const A = Object.fromEntries(SHAPES.map(s => [s, analyse(s)]));

// ------------------------------------------------------------------ print
const out = { node: process.version, quick: QUICK, launcherOpts: OPTS, intent: INTENT.label, shapes: SHAPES, running: RUNNING, boot: BOOT, targetSpeed: TARGET_SPEED, legacyHits: { user: hits(userL).length, cpu: hits(cpuL).length }, byShape: A };
if (OUT) writeFileSync(OUT, JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1) + '\n');

const P = s => console.log(s);
const ciTxt = c => (c && Number.isFinite(c.value) ? `${f3(c.value)} [${f3(c.lo)}, ${f3(c.hi)}]` : '–');
const ci1 = c => (c && Number.isFinite(c.value) ? `${f1(c.value)} [${f1(c.lo)}, ${f1(c.hi)}]` : '–');
P(`# Clean hit against legacy (${QUICK ? 'quick' : 'full'}, node ${process.version}, launcher ${JSON.stringify(OPTS)}, intent ${INTENT.label}, bats ${SHAPES.join(' + ')}, human running: ${RUNNING === 'assist' ? 'assisted (AI runs)' : 'none (boundaries only)'})\n`);
P('## Outcomes by bat, legacy → physical (95 % bootstrap intervals: human paired, AI unpaired)\n\n| Set | Bat | Balls | Runs/ball L → P | P − L [95 %] | P / L [95 %] | Boundary % L → P | P − L [95 %] | Launch speed mean L → P | median | p95 | Physical hits |\n|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const shape of SHAPES) for (const set of ['user', 'cpu']) {
  const v = A[shape].summary[set], c = A[shape].ci[set]?.all;
  if (v) P(`| ${set === 'user' ? 'human' : 'AI'} | ${shape} | ${v.legacy.balls} | ${f3(v.legacy.runsPerBall)} → ${f3(v.physical.runsPerBall)} | ${ciTxt(c?.runsDiff)} | ${ciTxt(c?.runsRatio)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} | ${ci1(c?.boundaryDiff)} | ${f1(v.legacy.speed.mean)} → ${f1(v.physical.speed.mean)} | ${f1(v.legacy.speed.median)} → ${f1(v.physical.speed.median)} | ${f1(v.legacy.speed.p95)} → ${f1(v.physical.speed.p95)} | ${v.physical.physicalHits} of ${v.physical.hits} |`);
}
{
  const H = A[SHAPES[0]].hist, cols = [['human L', H.user.legacy], ...SHAPES.map(s => [`human P ${s}`, A[s].hist.user.physical])];
  if (H.cpu) cols.push(['AI L', H.cpu.legacy], ...SHAPES.map(s => [`AI P ${s}`, A[s].hist.cpu.physical]));
  P(`\n## Launch speed histogram, every hit (% of hits per 2 m/s bin)\n\n| m/s | ${cols.map(c => c[0]).join(' | ')} |\n|---|${cols.map(() => '---').join('|')}|`);
  const h0 = H.user.legacy;
  for (let i = 0; i < h0.counts.length; i++) {
    if (cols.every(([, h]) => !h.counts[i])) continue;
    const lo = h0.from + i * h0.width;
    P(`| ${lo}${i === h0.counts.length - 1 ? '+' : '–' + (lo + h0.width)} | ${cols.map(([, h]) => f1(h.pct[i])).join(' | ')} |`);
  }
  P(`| hits | ${cols.map(([, h]) => h.total).join(' | ')} |`);
  P('\n### Launch speed by timing class (every hit): p10 / median / p90 (hits)\n\n| Set | Bat | ' + TIMINGS.join(' | ') + ' |\n|---|---|' + TIMINGS.map(() => '---').join('|') + '|');
  const qt = x => `${f1(x.p10)} / ${f1(x.median)} / ${f1(x.p90)} (${x.n})`;
  for (const set of ['user', 'cpu']) {
    if (!H[set]) continue;
    P(`| ${set === 'user' ? 'human' : 'AI'} legacy | – | ${TIMINGS.map(t => qt(H[set].timing.legacy[t])).join(' | ')} |`);
    for (const s of SHAPES) P(`| ${set === 'user' ? 'human' : 'AI'} physical | ${s} | ${TIMINGS.map(t => qt(A[s].hist[set].timing.physical[t])).join(' | ')} |`);
  }
}
for (const shape of SHAPES) {
  const { summary, outcomes, ci, launches, decisions, fps } = A[shape];
  P(`\n# Bat: ${shape}\n`);
  P('## Outcomes, legacy → physical\n\n| Set | Balls | Runs/ball | Boundary % | Launch speed mean | median | p95 | Physical hits |\n|---|---|---|---|---|---|---|---|');
  for (const [k, v] of Object.entries(summary)) if (v) P(`| ${k} | ${v.legacy.balls} | ${f3(v.legacy.runsPerBall)} → ${f3(v.physical.runsPerBall)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} | ${f1(v.legacy.speed.mean)} → ${f1(v.physical.speed.mean)} | ${f1(v.legacy.speed.median)} → ${f1(v.physical.speed.median)} | ${f1(v.legacy.speed.p95)} → ${f1(v.physical.speed.p95)} | ${v.physical.physicalHits} of ${v.physical.hits} |`);
  for (const [byk, B] of Object.entries(outcomes)) {
    P(`\n### Human batting (paired) by ${byk} (${shape})\n\n| ${byk} | Balls | Runs/ball L → P | P − L [95 %] | Boundary % L → P | P − L [95 %] | Speed mean L → P | median L → P | p95 L → P | Physical hits |\n|---|---|---|---|---|---|---|---|---|---|`);
    for (const [k, v] of Object.entries(B).sort((a, b) => b[1].legacy.balls - a[1].legacy.balls)) {
      const c = ci.user[byk]?.[k];
      P(`| ${k} | ${v.legacy.balls} | ${f3(v.legacy.runsPerBall)} → ${f3(v.physical.runsPerBall)} | ${ciTxt(c?.runsDiff)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} | ${ci1(c?.boundaryDiff)} | ${f1(v.legacy.speed.mean)} → ${f1(v.physical.speed.mean)} | ${f1(v.legacy.speed.median)} → ${f1(v.physical.speed.median)} | ${f1(v.legacy.speed.p95)} → ${f1(v.physical.speed.p95)} | ${v.physical.physicalHits} of ${v.physical.hits} |`);
    }
  }
  if (ci.cpu) {
    P(`\n### AI batting (unpaired) (${shape})\n\n| Group | Balls L / P | Runs/ball L → P | P / L [95 %] | Boundary % L → P | P − L [95 %] |\n|---|---|---|---|---|---|`);
    const row = (k, c) => P(`| ${k} | ${c.nL} / ${c.nP} | ${f3(c.runsL)} → ${f3(c.runsP)} | ${ciTxt(c.runsRatio)} | ${f1(c.boundaryL)} → ${f1(c.boundaryP)} | ${ci1(c.boundaryDiff)} |`);
    row('all', ci.cpu.all);
    for (const [k, c] of Object.entries(ci.cpu.format)) row(`format ${k}`, c);
    for (const [k, c] of Object.entries(ci.cpu.kind)) row(`kind ${k}`, c);
    for (const [k, c] of Object.entries(ci.cpu.timing)) row(`timing ${k}`, c);
  }
  for (const [k, T] of Object.entries(launches)) {
    P(`\n## Launch by shot, physically launched balls (${k}, ${shape}): legacy → physical, against the intended [dir, elev] and the stick's dirDeg\n\n| Shot | n | Intended | Speed L → P (median, p95) | Dir L → P | abs dir err vs intended: mean / p50 / p90 | vs stick: mean / p50 / p90 | Elev L → P | elev err mean / p50 / abs p90 | Runs L → P | Boundary % L → P |\n|---|---|---|---|---|---|---|---|---|---|---|`);
    for (const [s, v] of Object.entries(T).sort((a, b) => b[1].n - a[1].n)) P(`| ${s} | ${v.n} | ${v.intended ? v.intended.join(', ') : '–'} | ${f1(v.legacy.speed)} → ${f1(v.physical.speed)} (${f1(v.physical.speedMedian)}, ${f1(v.physical.speedP95)}) | ${f1(v.legacy.dir)} → ${f1(v.physical.dir)} | ${f1(v.dirErrIntended)} / ${f1(v.dirErrIntendedP50)} / ${f1(v.dirErrIntendedP90)} | ${f1(v.dirErrStick)} / ${f1(v.dirErrStickP50)} / ${f1(v.dirErrStickP90)} | ${f1(v.legacy.elev)} → ${f1(v.physical.elev)} | ${f1(v.elevErr)} / ${f1(v.elevErrP50)} / ${f1(v.elevErrAbsP90)} | ${f2(v.legacy.runs)} → ${f2(v.physical.runs)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} |`);
  }
  const dTable = (title, B) => {
    P(`\n## ${title} (${shape})\n\n| Group | Clean | Eligible % | Front pad % | Re-contact % (of launched) | re ms p50 | Bat |v| p50 (eligible) | p95 | Bat normal p50 | Face dir / need | Face elev / need | Face err p50 / p90 (25 m/s) | Launch speed / median / p95 | Dir | Elev | twist p50 | rate p50 | T ms p50 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
    for (const [k, v] of Object.entries(B)) P(`| ${k} | ${v.clean} | ${f1(v.eligiblePct)} | ${f1(v.frontPadPct)} | ${f1(v.reContactPct)} (${v.reContact}/${v.launched}) | ${f1(v.reMs.p50)} | ${f1(v.bat.p50)} (${f1(v.batEligible.p50)}) | ${f1(v.bat.p95)} | ${f1(v.bat.normalP50)} | ${f1(v.face.dir)} / ${f1(v.face.needDir)} | ${f1(v.face.elev)} / ${f1(v.face.needElev)} | ${f1(v.face.errP50)} / ${f1(v.face.errP90)} (${f1(v.face.err25P50)}) | ${f1(v.launch.speed)} / ${f1(v.launch.median)} / ${f1(v.launch.p95)} | ${f1(v.launch.dir)} | ${f1(v.launch.elev)} | ${f1(v.twistP50)} | ${f2(v.rateP50)} | ${f1(v.TmsP50)} |`);
  };
  dTable('Human batting, clean outcomes: all', { all: decisions.user.all });
  dTable('Human batting by shot', decisions.user.shot);
  dTable('Human batting by pace / spin', decisions.user.kind);
  dTable('Human batting by timing', decisions.user.timing);
  dTable('Human batting by shot and timing', Object.fromEntries(Object.entries(decisions.user.shotTiming).sort((a, b) => a[0].localeCompare(b[0]))));
  dTable('Human batting by shot and pace / spin', Object.fromEntries(Object.entries(decisions.user.shotKind).sort((a, b) => a[0].localeCompare(b[0]))));
  if (decisions.cpu) { dTable('AI batting, clean outcomes: all', { all: decisions.cpu.all }); dTable('AI batting by shot', decisions.cpu.shot); dTable('AI batting by pace / spin', decisions.cpu.kind); dTable('AI batting by timing', decisions.cpu.timing); }
  P(`\n## Fallback reasons (clean outcomes, ${shape})\n\n| Reason | Human | AI |\n|---|---|---|`);
  for (const k of new Set([...Object.keys(decisions.user.all.why), ...Object.keys(decisions.cpu?.all.why || {})])) P(`| ${k} | ${decisions.user.all.why[k] || 0} | ${decisions.cpu?.all.why[k] || 0} |`);
  P(`\n## After the launch (${shape})\n\nRe-contacts: the gate's search (${GATE.afterS * 1000} ms) met the bat, either with the ball still touching it where the search began (0.2 ms after contact) or again after leaving it. Later: eligible launches searched on from ${GATE.afterS * 1000} to ${LATE_S * 1000} ms.\n\n| Set | Launched | Re-contact | still touching | met again | Eligible | Bat/pad ${GATE.afterS * 1000}..${LATE_S * 1000} ms | closest (mm) min / p5 |\n|---|---|---|---|---|---|---|---|`);
  for (const [k, v] of [['human', decisions.user.all], ['AI', decisions.cpu?.all]]) if (v) P(`| ${k} | ${v.launched} | ${v.reContact} | ${v.reOverlap} | ${v.reContact - v.reOverlap} | ${v.eligible} | ${v.late} | ${f1(v.lateGapMin)} / ${f1(v.lateGapP5)} |`);
  P(`\n## Front-pad fallback by shot (human / AI, ${shape})\n\n| Shot | Human: front pad of clean | AI |\n|---|---|---|`);
  for (const k of Object.keys(decisions.user.shot)) P(`| ${k} | ${decisions.user.shot[k].frontPad} of ${decisions.user.shot[k].clean} (${f1(decisions.user.shot[k].frontPadPct)} %) | ${decisions.cpu?.shot[k] ? `${decisions.cpu.shot[k].frontPad} of ${decisions.cpu.shot[k].clean} (${f1(decisions.cpu.shot[k].frontPadPct)} %)` : '–'} |`);
  // P3D-D2: the speeds at the sim's contact, eligible physical hits
  const t3 = x => `${f1(x.p10)} / ${f1(x.p50)} / ${f1(x.p90)}`, r3 = x => `${f3(x.p10)} / ${f3(x.p50)} / ${f3(x.p90)}`;
  P(`\n## Speeds at contact (${shape}, eligible physical hits, m/s)\n\nMiddle: the aimed bat middle at the sim's contact (what a speed intent sets); ÷ own: that over the stroke's own speed (ContactIntent.nominalSpeed); at found: the middle at the contact BatContact found (within GATE.dtMs), ÷ own. Contact: the bat at the contact point, and its normal part. Relative: the ball against the bat there; approach: its normal part (−vn). p10 / p50 / p90 where three.\n\n| Set | Timing | Eligible | Middle | ÷ own | At found ÷ own | Contact | Contact normal p50 | Relative p50 | Approach p50 | Launch | Elevation p50 | Direction p50 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const [set, D] of [['human', decisions.user], ['AI', decisions.cpu]]) {
    if (!D) continue;
    for (const k of [...TIMINGS, 'all']) {
      const x = k === 'all' ? D.all : D.timing[k];
      if (!x) continue;
      const v = x.speeds;
      P(`| ${set} | ${k} | ${x.eligible} | ${t3(v.mid)} | ${r3(v.midRatio)} | ${r3(v.midCRatio)} | ${t3(v.bat)} | ${f1(v.batN)} | ${f1(v.rel)} | ${f1(v.approach)} | ${t3(v.launch)} | ${f1(v.elev)} | ${f1(v.dir)} |`);
    }
  }
  P(`\n### By shot and timing (${shape}, human, eligible): middle p50 / launch p50 (m/s)\n\n| Shot | ${TIMINGS.join(' | ')} |\n|---|${TIMINGS.map(() => '---').join('|')}|`);
  for (const shot of Object.keys(decisions.user.shot)) {
    const cell = t => { const x = decisions.user.shotTiming[`${shot} ${t}`]; return x && x.speeds.mid.n ? `${f1(x.speeds.mid.p50)} / ${f1(x.speeds.launch.p50)} (${x.eligible})` : '–'; };
    P(`| ${shot} | ${TIMINGS.map(cell).join(' | ')} |`);
  }
  if (decisions.cpu) {
    P(`\n### By shot and timing (${shape}, AI, eligible): middle p50 / launch p50 (m/s)\n\n| Shot | ${TIMINGS.join(' | ')} |\n|---|${TIMINGS.map(() => '---').join('|')}|`);
    const st = decisions.cpu.shotTiming;
    for (const shot of Object.keys(decisions.cpu.shot)) {
      const cell = t => { const x = st[`${shot} ${t}`]; return x && x.speeds.mid.n ? `${f1(x.speeds.mid.p50)} / ${f1(x.speeds.launch.p50)} (${x.eligible})` : '–'; };
      P(`| ${shot} | ${TIMINGS.map(cell).join(' | ')} |`);
    }
  }
  const SI = A[shape].speedIntent;
  if (SI.user.all.asked || SI.cpu.all.asked) {
    const whyTxt = w => Object.entries(w).map(([k, n]) => `${k} ${n}`).join(', ') || '–';
    P(`\n### The speed intent (${shape}, every planned hit, clean or edged)\n\nAimed middle ÷ asked at contact: before the rescale (the aim's own effect) and after it (reached ones), p10 / p50 / p90.\n\n| Set | Asked | Reached | Not reached (why) | Before | After |\n|---|---|---|---|---|---|`);
    const t3r = x => `${f3(x.p10)} / ${f3(x.p50)} / ${f3(x.p90)}`;
    for (const [set, R] of [['human', SI.user.all], ['AI', SI.cpu.all]]) if (R.asked) P(`| ${set} | ${R.asked} | ${R.reached} | ${whyTxt(R.why)} | ${t3r(R.before)} | ${t3r(R.after)} |`);
    const miss = [...Object.entries(SI.user.shotTiming).map(([k, R]) => ['human', k, R]), ...Object.entries(SI.cpu.shotTiming).map(([k, R]) => ['AI', k, R])].filter(([, , R]) => R.reached < R.asked);
    P(`\nShot and timing groups with a speed not reached: ${miss.length ? miss.map(([set, k, R]) => `${set} ${k} ${R.asked - R.reached} of ${R.asked} (${whyTxt(R.why)})`).join('; ') : 'none'}.`);
  }
  const ST = A[shape].stick;
  if (ST.user.all.turned || ST.cpu.all.turned) {
    const t3r = x => `${f1(x.p10)} / ${f1(x.p50)} / ${f1(x.p90)}`, t2 = x => `${f2(x.p50)} / ${f2(x.p90)}`, w = o => Object.entries(o).slice(0, 3).map(([k, n]) => `${k} ${n}`).join(', ') || '–';
    P(`\n### The stick's turn (${shape}, clean hits; P3D-D3)\n\nRelative: |launch − want| (want: the unturned swing's launch plus the turn), p50 / p90 of the launched turned hits. Absolute: |launch − dirDeg| of every launched clean hit (the shot's anchor, not the stick). Kept / gained: against the unturned swing (launched by both / launched only turned). Δelev, Δspeed %, |ψ|: p10 / p50 / p90. Stick: the turn's outcome where not solved; lost to: the turned swing's fallback where the unturned one launched.\n\n| Set | Shot | Clean | Turned | Launched | Rel. p50 / p90 | Abs. p50 / p90 | Kept | Gained | \\|Δelev\\| | \\|Δspeed\\| % | \\|ψ\\| (max) | Stick | Lost to |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
    for (const [set, S] of [['human', ST.user], ['AI', ST.cpu]]) for (const [k, x] of [['all', S.all], ...Object.entries(S.shot).sort((a, b) => b[1].clean - a[1].clean)]) {
      if (!x.clean) continue;
      P(`| ${set} | ${k} | ${x.clean} | ${x.turned} | ${x.launched} | ${t2(x.rel)} | ${t2(x.abs)} | ${x.kept}/${x.baseOk} | ${x.gained}/${x.baseNo} | ${t3r(x.dElev)} | ${t3r(x.dSpeed)} | ${t3r(x.psi)} (${f1(x.psiMax)}) | ${w(x.why)} | ${w(x.lost)} |`);
    }
  }
  P(`\n## 30 / 144 Hz against 60 Hz (${shape})\n\n\`\`\`json\n` + JSON.stringify(fps) + '\n```');
}
