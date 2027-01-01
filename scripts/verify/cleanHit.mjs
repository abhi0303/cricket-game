// P3C, the clean hit: the physical launch's swing at the moment it meets the ball, headless, against legacy on the
// same balls (the same seeds and player ids: battingBaseline's stableTeams). Nothing here changes the game.
//
// For every shot the launcher plans (PhysicalLaunch.plan, wrapped): the bat-point velocity at the exact contact time
// (BatContact's result: the swing's own velocity at the contact point, a central difference 1e-5 s either side, never
// a rendered frame's) and its part along the face's normal; the face's normal at contact (yaw and pitch, as the
// launch's dir and elev) against the normal that would send the ball where the shot means to go (frictionless
// impact: the ball's velocity changes only along the normal, so that normal is along v_target - v_ball); the launch
// (speed, dir, elev) against the shot's intended direction and elevation (ShotModel.SHOTS, and the stick's dirDeg);
// the search after the launch (a bat re-contact: when, how fast the bat was going then, and whether the ball was still
// touching the bat when the search began or met it again after leaving it); for an eligible launch, the rest of the
// swing (from the gate's window, afterS, to LATE_S after contact) searched against the ball's path for bat or pad
// contacts the gate does not look for, and the closest they came (the true gap, not the reach sphere's); the gate's
// decision.
//
// Reports, legacy against physical: runs per ball, boundary %, launch speed mean / median / p95, direction and
// elevation by shot; bat speed at contact; re-contact and front-pad fallback frequency; clean-hit eligibility and the
// fallback reasons; by shot, pace or spin, and timing class (early, good, late, perfect). Plus each stroke clip's bat
// speed through the swing as the launcher plays it (clip time and sim time), and 30 / 60 / 144 Hz agreement.
//
//   node scripts/verify/cleanHit.mjs [--quick] [--no-cpu] [--launcher '{"retime":false}'] [--out file.json]
import { writeFileSync } from 'node:fs';
import { CONFIG, SHOT_INPUTS, runCpu, userBall } from '../battingBaseline.mjs';
import { PhysicalLaunch, GATE } from '../../src/game/PhysicalLaunch.js';
import { PathBall } from '../../src/game/BatContact.js';
import { SHOTS } from '../../src/game/ShotModel.js';
import { launchVelocity, simulateBattedBall } from '../../src/game/BallPhysics.js';

globalThis.performance ??= { now: () => Date.now() };
const arg = k => (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf(k));
const QUICK = process.argv.includes('--quick'), NO_CPU = process.argv.includes('--no-cpu'), OUT = arg('--out');
const OPTS = arg('--launcher') ? JSON.parse(arg('--launcher')) : {};
const range = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(1)), f2 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(2)), f3 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(3));
const pct = (a, b) => (b ? (100 * a) / b : NaN);
const fin = a => a.filter(x => x != null && Number.isFinite(x));
const q = (a, p) => { a = fin(a).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN; };
const mean = a => { a = fin(a); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const DEG = 180 / Math.PI;
const wrap = a => ((a + 540) % 360) - 180;
/** A direction (delivery frame) as the launch's dir (deg, 0 straight back, + off side) and elev (deg). */
const angles = v => { const u = unit(v); return { dir: Math.atan2(u[0], -u[2]) * DEG, elev: Math.asin(Math.max(-1, Math.min(1, u[1]))) * DEG }; };
const log = (...a) => console.error(...a);

/** The speed the intended-direction check assumes for the ball off the bat (m/s): about legacy's mean clean drive. */
const TARGET_SPEED = 25;

// ------------------------------------------------------------------ the launcher, every decision collected
const launcher = new PhysicalLaunch(OPTS).warm();
const plan = launcher.plan.bind(launcher);
// the ball after an eligible launch, to LATE_S: its own track (the launcher's are left as the plan left them), without
// the broad phase, so the search's minDistance is the gap to the bat and pads themselves
const LATE_S = 0.6, lateBall = new PathBall();
lateBall.within = undefined;
let current = null;
const rows = [];
launcher.plan = sim => {
  const d = plan(sim);
  if (current) rows.push(collect(d, sim));
  return d;
};

function collect(d, sim) {
  const sh = sim.shot, o = sh?.outcome, c = d.contact, L = d.launch, spec = d.spec;
  const r = {
    set: current, kind: sim.plan?.kind || null, shot: sh?.shotId || null, clip: spec?.clip || null, timing: o?.timing || null,
    terr: o?.timingError ?? null, res: o?.result || null, why: d.eligible ? 'eligible' : d.why, eligible: d.eligible,
    rate: spec?.rate ?? null, T: sh ? sh.contact.t - sh.pressT : null, twistDeg: d.aim ? (d.aim.twist || 0) * DEG : null, residualMm: d.residualMm ?? null,
    dirDeg: sh?.dirDeg ?? null, scale: spec?.scale ?? null, retime: spec?.retime ? 1 : 0,
  };
  if (c?.hit) {
    const n = c.n, vb = c.batV, vball = c.ballV;
    const nA = angles(n);
    Object.assign(r, {
      zone: c.zone, dtMs: c.dtMs, along: -c.local[1], across: c.local[0],
      batSpeed: len(vb), batN: dot(vb, n), ballSpeed: len(vball), ballN: -dot(vball, n), vn: c.vn,
      faceDir: nA.dir, faceElev: nA.elev,
    });
    // the normal that would send the ball along the shot's intended line (and along the stick's) at TARGET_SPEED
    const want = (dir, elev) => { const t = launchVelocity(TARGET_SPEED, dir, elev); return unit([t.x - vball[0], t.y - vball[1], t.z - vball[2]]); };
    const S = SHOTS[r.shot];
    if (S) {
      const nI = want(S.dir, S.elev), nS = want(r.dirDeg ?? S.dir, S.elev), aI = angles(nI);
      Object.assign(r, { needDir: aI.dir, needElev: aI.elev, faceErr: Math.acos(Math.max(-1, Math.min(1, dot(n, nI)))) * DEG, faceErrStick: Math.acos(Math.max(-1, Math.min(1, dot(n, nS)))) * DEG });
    }
  }
  if (L) Object.assign(r, { speed: L.speed, dir: L.dir, elev: L.elev, separation: L.separation });
  if (d.after) {
    r.afterHit = d.after.hit; r.afterPad = d.after.pad;
    if (d.after.hit || d.after.pad) {
      // the search again (the launcher still holds this swing and the ball's new path): when, and the bat's speed then
      const C = launcher.contact[sim.physical.shape] || launcher.contact.model;
      const R2 = C.find(launcher.sweep, launcher.after, L.t + 2e-4, L.t + (launcher.gate?.afterS ?? 0.08));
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
    const r = userBall({ seed, kind, input, err, guard, launcher: L, hz });
    if (r) out.push(r);
  }
  return out;
}
const runs = {};
function run(name, fn) {
  const t0 = performance.now();
  current = null;
  const legacy = fn(null);
  current = name;
  const physical = fn(launcher);
  current = null;
  runs[name] = { legacy, physical };
  log(`${name}: ${legacy.length} balls, ${Math.round(performance.now() - t0)} ms`);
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
    speed: { n: fin(sp).length, mean: mean(sp), median: q(sp, 0.5), p95: q(sp, 0.95) },
    physicalHits: physical ? list.filter(r => r.used?.[0] === 1).length : 0, hits: hits.length,
  };
}
const groupBy = (list, key) => { const o = {}; for (const x of list) (o[key(x)] ||= []).push(x); return o; };
const userL = runs.user.legacy, userP = runs.user.physical;
const cpuL = Object.entries(runs).filter(([k]) => k.startsWith('cpu.')).flatMap(([, R]) => R.legacy);
const cpuP = Object.entries(runs).filter(([k]) => k.startsWith('cpu.')).flatMap(([, R]) => R.physical);
const TIMINGS = ['early', 'good', 'perfect', 'late'];
const timingOf = r => (TIMINGS.includes(r.timing) ? r.timing : 'other');
const summary = {
  user: { legacy: outcome(userL, false), physical: outcome(userP, true) },
  cpu: cpuL.length ? { legacy: outcome(cpuL, false), physical: outcome(cpuP, true) } : null,
};
/** The human grid's balls are paired (the same ball both ways): by shot, kind and timing class. */
function pairedBy(key) {
  const out = {};
  const idx = groupBy(userP.map((r, i) => i), i => key(userP[i]));
  for (const [k, is] of Object.entries(idx)) out[k] = { legacy: outcome(is.map(i => userL[i]), false), physical: outcome(is.map(i => userP[i]), true) };
  return out;
}
const outcomes = { shot: pairedBy(r => r.shot || 'none'), kind: pairedBy(r => r.kind || 'none'), timing: pairedBy(timingOf) };

// launch direction and elevation by shot: legacy against physical, on the balls physical launched (the same balls)
const pairs = userP.map((r, i) => [userL[i], r]).filter(([, r]) => r.used?.[0] === 1);
function launchTable(list) {
  const out = {};
  for (const [k, g] of Object.entries(groupBy(list, ([, p]) => p.shot))) {
    const S = SHOTS[k];
    out[k] = {
      n: g.length, intended: S ? [S.dir, S.elev] : null,
      legacy: { speed: mean(g.map(([l]) => l.launch[0])), dir: mean(g.map(([l]) => l.launch[1])), elev: mean(g.map(([l]) => l.launch[2])), runs: mean(g.map(([l]) => l.runs || 0)), boundary: pct(g.filter(([l]) => l.boundary).length, g.length) },
      physical: { speed: mean(g.map(([, p]) => p.used[1])), speedMedian: q(g.map(([, p]) => p.used[1]), 0.5), speedP95: q(g.map(([, p]) => p.used[1]), 0.95), dir: mean(g.map(([, p]) => p.used[2])), elev: mean(g.map(([, p]) => p.used[3])), runs: mean(g.map(([, p]) => p.runs || 0)), boundary: pct(g.filter(([, p]) => p.boundary).length, g.length) },
      dirErrIntended: mean(g.map(([, p]) => Math.abs(wrap(p.used[2] - (S?.dir ?? 0))))),
      dirErrStick: mean(g.map(([, p]) => Math.abs(wrap(p.used[2] - (p.dir ?? S?.dir ?? 0))))),
      elevErr: mean(g.map(([, p]) => p.used[3] - (S?.elev ?? 0))),
    };
  }
  return out;
}
const launches = { all: launchTable(pairs), pace: launchTable(pairs.filter(([, p]) => p.kind === 'pace')), spin: launchTable(pairs.filter(([, p]) => p.kind === 'spin')) };

// ------------------------------------------------------------------ the decisions: contact, face, fallbacks
const planned = rows.filter(r => r.res === 'clean' && r.why !== 'block' && r.why !== 'leave' && r.why !== 'no shot');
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
    face: { dir: mean(hit.map(r => r.faceDir)), elev: mean(hit.map(r => r.faceElev)), needDir: mean(hit.map(r => r.needDir)), needElev: mean(hit.map(r => r.needElev)), errP50: q(hit.map(r => r.faceErr), 0.5), errStickP50: q(hit.map(r => r.faceErrStick), 0.5) },
    launch: { n: launched.length, speed: mean(launched.map(r => r.speed)), median: q(launched.map(r => r.speed), 0.5), p95: q(launched.map(r => r.speed), 0.95), dir: mean(launched.map(r => r.dir)), elev: mean(launched.map(r => r.elev)) },
    twistP50: q(list.map(r => Math.abs(r.twistDeg ?? NaN)), 0.5), rateP50: q(list.map(r => r.rate), 0.5), TmsP50: q(list.map(r => r.T * 1000), 0.5),
    why: Object.fromEntries(Object.entries(why).sort((a, b) => b[1] - a[1])),
  };
}
const by = (list, key) => Object.fromEntries(Object.entries(groupBy(list, key)).map(([k, g]) => [k, decisionStats(g)]).sort((a, b) => b[1].clean - a[1].clean));
const userRows = planned.filter(r => r.set === 'user'), cpuRows = planned.filter(r => r.set !== 'user');
const decisions = {
  user: { all: decisionStats(userRows), shot: by(userRows, r => r.shot), kind: by(userRows, r => r.kind), timing: by(userRows, timingOf), shotTiming: by(userRows, r => `${r.shot} ${timingOf(r)}`), shotKind: by(userRows, r => `${r.shot} ${r.kind}`) },
  cpu: cpuRows.length ? { all: decisionStats(cpuRows), shot: by(cpuRows, r => r.shot), kind: by(cpuRows, r => r.kind), timing: by(cpuRows, timingOf) } : null,
};

// ------------------------------------------------------------------ 30 / 60 / 144 Hz (the quick human grid, both guards)
const fps = {};
{
  const Qs = CONFIG.quick.user, at = {};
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
}

// ------------------------------------------------------------------ print
const out = { node: process.version, quick: QUICK, launcherOpts: OPTS, targetSpeed: TARGET_SPEED, summary, outcomes, launches, decisions, fps };
if (OUT) writeFileSync(OUT, JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1) + '\n');

const P = s => console.log(s);
P(`# Clean hit (P3C) against legacy (${QUICK ? 'quick' : 'full'}, node ${process.version}, launcher ${JSON.stringify(OPTS)})\n`);
P('## Outcomes, legacy → physical\n\n| Set | Balls | Runs/ball | Boundary % | Launch speed mean | median | p95 | Physical hits |\n|---|---|---|---|---|---|---|---|');
for (const [k, v] of Object.entries(summary)) if (v) P(`| ${k} | ${v.legacy.balls} | ${f3(v.legacy.runsPerBall)} → ${f3(v.physical.runsPerBall)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} | ${f1(v.legacy.speed.mean)} → ${f1(v.physical.speed.mean)} | ${f1(v.legacy.speed.median)} → ${f1(v.physical.speed.median)} | ${f1(v.legacy.speed.p95)} → ${f1(v.physical.speed.p95)} | ${v.physical.physicalHits} of ${v.physical.hits} |`);
for (const [byk, B] of Object.entries(outcomes)) {
  P(`\n### Human batting (paired) by ${byk}\n\n| ${byk} | Balls | Runs/ball L → P | Boundary % L → P | Speed mean L → P | median L → P | p95 L → P | Physical hits |\n|---|---|---|---|---|---|---|---|`);
  for (const [k, v] of Object.entries(B).sort((a, b) => b[1].legacy.balls - a[1].legacy.balls)) P(`| ${k} | ${v.legacy.balls} | ${f3(v.legacy.runsPerBall)} → ${f3(v.physical.runsPerBall)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} | ${f1(v.legacy.speed.mean)} → ${f1(v.physical.speed.mean)} | ${f1(v.legacy.speed.median)} → ${f1(v.physical.speed.median)} | ${f1(v.legacy.speed.p95)} → ${f1(v.physical.speed.p95)} | ${v.physical.physicalHits} of ${v.physical.hits} |`);
}
for (const [k, T] of Object.entries(launches)) {
  P(`\n## Launch by shot, physically launched balls (${k}): legacy → physical, against the intended [dir, elev]\n\n| Shot | n | Intended | Speed L → P (median, p95) | Dir L → P | abs dir err (intended / stick) | Elev L → P | elev err | Runs L → P | Boundary % L → P |\n|---|---|---|---|---|---|---|---|---|---|`);
  for (const [s, v] of Object.entries(T).sort((a, b) => b[1].n - a[1].n)) P(`| ${s} | ${v.n} | ${v.intended ? v.intended.join(', ') : '–'} | ${f1(v.legacy.speed)} → ${f1(v.physical.speed)} (${f1(v.physical.speedMedian)}, ${f1(v.physical.speedP95)}) | ${f1(v.legacy.dir)} → ${f1(v.physical.dir)} | ${f1(v.dirErrIntended)} / ${f1(v.dirErrStick)} | ${f1(v.legacy.elev)} → ${f1(v.physical.elev)} | ${f1(v.elevErr)} | ${f2(v.legacy.runs)} → ${f2(v.physical.runs)} | ${f1(v.legacy.boundary)} → ${f1(v.physical.boundary)} |`);
}
const dTable = (title, B) => {
  P(`\n## ${title}\n\n| Group | Clean | Eligible % | Front pad % | Re-contact % (of launched) | re ms p50 | Bat |v| p50 (eligible) | p95 | Bat normal p50 | Face dir / need | Face elev / need | Face err p50 | Launch speed / median / p95 | Dir | Elev | twist p50 | rate p50 | T ms p50 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const [k, v] of Object.entries(B)) P(`| ${k} | ${v.clean} | ${f1(v.eligiblePct)} | ${f1(v.frontPadPct)} | ${f1(v.reContactPct)} (${v.reContact}/${v.launched}) | ${f1(v.reMs.p50)} | ${f1(v.bat.p50)} (${f1(v.batEligible.p50)}) | ${f1(v.bat.p95)} | ${f1(v.bat.normalP50)} | ${f1(v.face.dir)} / ${f1(v.face.needDir)} | ${f1(v.face.elev)} / ${f1(v.face.needElev)} | ${f1(v.face.errP50)} | ${f1(v.launch.speed)} / ${f1(v.launch.median)} / ${f1(v.launch.p95)} | ${f1(v.launch.dir)} | ${f1(v.launch.elev)} | ${f1(v.twistP50)} | ${f2(v.rateP50)} | ${f1(v.TmsP50)} |`);
};
dTable('Human batting, clean outcomes: all', { all: decisions.user.all });
dTable('Human batting by shot', decisions.user.shot);
dTable('Human batting by pace / spin', decisions.user.kind);
dTable('Human batting by timing', decisions.user.timing);
dTable('Human batting by shot and timing', Object.fromEntries(Object.entries(decisions.user.shotTiming).sort((a, b) => a[0].localeCompare(b[0]))));
dTable('Human batting by shot and pace / spin', Object.fromEntries(Object.entries(decisions.user.shotKind).sort((a, b) => a[0].localeCompare(b[0]))));
if (decisions.cpu) { dTable('AI batting, clean outcomes: all', { all: decisions.cpu.all }); dTable('AI batting by shot', decisions.cpu.shot); dTable('AI batting by pace / spin', decisions.cpu.kind); dTable('AI batting by timing', decisions.cpu.timing); }
P('\n## Fallback reasons (clean outcomes)\n\n| Reason | Human | AI |\n|---|---|---|');
for (const k of new Set([...Object.keys(decisions.user.all.why), ...Object.keys(decisions.cpu?.all.why || {})])) P(`| ${k} | ${decisions.user.all.why[k] || 0} | ${decisions.cpu?.all.why[k] || 0} |`);
P(`\n## After the launch\n\nRe-contacts: the gate's search (${GATE.afterS * 1000} ms) met the bat, either with the ball still touching it where the search began (0.2 ms after contact) or again after leaving it. Later: eligible launches searched on from ${GATE.afterS * 1000} to ${LATE_S * 1000} ms.\n\n| Set | Launched | Re-contact | still touching | met again | Eligible | Bat/pad ${GATE.afterS * 1000}..${LATE_S * 1000} ms | closest (mm) min / p5 |\n|---|---|---|---|---|---|---|---|`);
for (const [k, v] of [['human', decisions.user.all], ['AI', decisions.cpu?.all]]) if (v) P(`| ${k} | ${v.launched} | ${v.reContact} | ${v.reOverlap} | ${v.reContact - v.reOverlap} | ${v.eligible} | ${v.late} | ${f1(v.lateGapMin)} / ${f1(v.lateGapP5)} |`);
P('\n## Front-pad fallback by shot (human / AI)\n\n| Shot | Human: front pad of clean | AI |\n|---|---|---|');
for (const k of Object.keys(decisions.user.shot)) P(`| ${k} | ${decisions.user.shot[k].frontPad} of ${decisions.user.shot[k].clean} (${f1(decisions.user.shot[k].frontPadPct)} %) | ${decisions.cpu?.shot[k] ? `${decisions.cpu.shot[k].frontPad} of ${decisions.cpu.shot[k].clean} (${f1(decisions.cpu.shot[k].frontPadPct)} %)` : '–'} |`);
P('\n## 30 / 144 Hz against 60 Hz\n\n```json\n' + JSON.stringify(fps) + '\n```');
