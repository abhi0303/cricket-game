// Batting baseline (Phase 2, P0): a reproducible record of what the current (legacy) batting produces, so later
// phases can show that anything they leave switched off changes nothing, and measure what they change when on.
//
//   node scripts/battingBaseline.mjs            run everything and print the summary
//   node scripts/battingBaseline.mjs --write    run everything and write baselines/batting-p0.json
//   node scripts/battingBaseline.mjs --check    run everything and compare the fingerprints with the stored file
//
// Two kinds of run, both fully seeded (the game's mulberry32 RNG; nothing here uses Math.random):
//  - cpu:  AI against AI, whole matches through simulateBallHeadless, as the quick-sim and skip paths play them.
//  - user: the human batting path. A fresh match per sample, a chosen bowler kind (pace or spin), the batter's
//          guard set with moveGuard, then the sim is stepped at 60 Hz to a press time that is a fixed timing error
//          from the shot's ideal press (tc - SWING_LEAD) and inputShot() is called with the stick for that shot,
//          exactly as the keyboard and pad do. The ball is then played out with fastForward().
// Every ball becomes a compact record; a fingerprint (FNV-1a over the records, numbers to 6 dp) catches any change
// in outcome or in the order the RNG is drawn, and the statistics describe the outcomes.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MatchEngine } from '../src/game/MatchEngine.js';
import { generateCpuTeam, createDefaultUserTeam } from '../src/game/TeamManager.js';
import { simulateBallHeadless, buildDeliverySim, bowlerKind } from '../src/game/MatchSim.js';
import { aiEnforceFollowOn, aiShouldDeclare } from '../src/ai/CaptainAI.js';
import { SWING_LEAD } from '../src/game/DeliverySim.js';
import { GUARD, contactZ, shotFromInput } from '../src/game/ShotModel.js';
import { RNG } from '../src/utils/Random.js';

globalThis.performance ??= { now: () => Date.now() };

/** The stick and button for each shot the batter can play (the keyboard/pad mapping in shotFromInput). */
export const SHOT_INPUTS = [
  { name: 'defend-front', button: 'defend', sx: 0, sy: 1 },
  { name: 'defend-back', button: 'defend', sx: 0, sy: -1 },
  { name: 'straightDrive', button: 'ground', sx: 0, sy: 1 },
  { name: 'coverDrive', button: 'ground', sx: 1, sy: 1 },
  { name: 'flick', button: 'ground', sx: -1, sy: 1 },
  { name: 'punch', button: 'ground', sx: 0, sy: -1 },
  { name: 'cut', button: 'ground', sx: 1, sy: -1 },
  { name: 'pull', button: 'ground', sx: -1, sy: -1 },
  { name: 'hook', button: 'lofted', sx: 0, sy: -1 },
  { name: 'lofted', button: 'lofted', sx: 0, sy: 0.5 },
  { name: 'stepOut', button: 'lofted', sx: 0, sy: 1 },   // a step-out against spin; a plain lofted drive against pace
  { name: 'sweep', button: 'advanced', sx: 0, sy: 0 },
  { name: 'leave', button: 'leave', sx: 0, sy: 0 },
];

export const CONFIG = {
  version: 1,
  rng: 'mulberry32 (src/utils/Random.js RNG)',
  cpu: [
    { name: 't20', format: 'limited', overs: 20, difficulty: 'normal', seeds: [1, 30] },
    { name: 'odi', format: 'limited', overs: 50, difficulty: 'normal', seeds: [101, 110] },
    { name: 'test', format: 'test', difficulty: 'normal', seeds: [201, 203] },
  ],
  user: {
    difficulty: 'normal', overs: 5,
    seeds: [1001, 1030],
    kinds: ['pace', 'spin'],
    timingErrors: [-0.15, -0.09, -0.05, -0.025, 0, 0.025, 0.05, 0.09, 0.15],   // s of delivery time, - = early
    guards: [0],
    // plus every shot on time with the batter shuffled across, both ways
    guardSweep: { guards: [-0.25, 0.25], timingErrors: [0], seeds: [1001, 1015] },
  },
  quick: {
    cpu: { name: 't20', format: 'limited', overs: 20, difficulty: 'normal', seeds: [1, 1], maxBalls: 120 },
    user: { seeds: [1001, 1002], kinds: ['pace', 'spin'], timingErrors: [-0.05, 0, 0.05], guards: [0, 0.25] },
  },
};

const range = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const r6 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);

// ------------------------------------------------------------------ records
function ballRecord(sim, result, extra = {}) {
  const sh = sim.shot, o = sh?.outcome || sim.shotResult || null, hit = sim.events.find(e => e.type === 'contact');
  const L = o?.launch;
  return {
    ...extra,
    kind: sim.plan?.kind || null,
    kph: r6(sim.plan?.speedKph),
    len: r6(sim.plan?.bounceLen),
    lengthClass: result.lengthClass || null,
    lineClass: result.lineClass || null,
    shot: sh?.shotId || null,
    foot: sh?.foot || null,
    stepOut: !!sh?.stepOut,
    dir: r6(sh?.dirDeg),
    res: o?.result || null,
    edge: o?.edgeType || null,
    timing: o?.timing || null,
    terr: r6(o?.timingError),
    reason: o?.reason || null,
    quality: r6(o?.quality),
    launch: L ? [r6(L.speed), r6(L.dir), r6(L.elev)] : null,
    dtContact: sh?.contact ? r6(sh.contact.t - sh.contact.tc) : null,
    at: hit?.p ? [r6(hit.p.x - (sim.guard || 0)), r6(hit.p.y), r6(hit.p.z)] : null,
    runs: result.runs,
    extraType: result.extra,
    out: result.dismissal?.type || null,
    boundary: result.boundary,
    // with the experimental physical launch only (legacy records are unchanged): the launch the hit left with
    ...(sim.physical ? physicalFields(sim) : {}),
  };
}

/** P3B: what the physical launch decided for this ball, and the launch the hit actually left with. */
function physicalFields(sim) {
  const D = sim.physical.decision, U = sim.launchUsed;
  return {
    phys: D ? { ok: !!D.eligible, why: D.why, dt: D.contact?.dtMs ?? null, zone: D.contact?.zone ?? null, ms: r6(D.ms) } : null,
    used: U ? [U.physical ? 1 : 0, r6(U.speed), r6(U.dir), r6(U.elev)] : null,
  };
}

/** FNV-1a (32 bit) of the records, numbers already rounded. */
export function fingerprint(records) {
  let h = 0x811c9dc5;
  for (const r of records) {
    const s = JSON.stringify(r);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    h ^= 10; h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * The teams for a seed, with the same player ids every run. The game's ids (utils/Random.js uid) come from Math.random
 * and the clock, and a player's height is a hash of the id (Rig.heightScaleOf): nothing legacy decides depends on it,
 * but the headless contact tools (contactCalibration.mjs, contactKinematics.mjs, the physical launch) pose the swing
 * at the batter's drawn size. So while the teams are made, Math.random is a seeded stream and the clock stands still;
 * both are put back at once. The game's RNG is not touched.
 */
export function stableTeams(seed, make) {
  const random = Math.random, now = Date.now, ids = new RNG((seed ^ 0x5eed1d5) >>> 0);
  Math.random = () => ids.next();
  Date.now = () => 0;
  try { return make(); } finally { Math.random = random; Date.now = now; }
}

// ------------------------------------------------------------------ AI v AI
export function runCpu(spec, { launcher = null } = {}) {
  const records = [];
  for (const seed of range(spec.seeds)) {
    const rng = new RNG(seed);
    const [a, b] = stableTeams(seed, () => [generateCpuTeam(rng, { difficulty: spec.difficulty }), generateCpuTeam(rng, { difficulty: spec.difficulty })]);
    const config = spec.format === 'test' ? { format: 'test', difficulty: spec.difficulty } : { overs: spec.overs, difficulty: spec.difficulty };
    const m = new MatchEngine({ teams: [a, b], config, toss: { winner: a.id, decision: 'bat' } });
    let n = 0, ball = 0;
    while (m.phase !== 'complete' && n++ < 6000 && (!spec.maxBalls || ball < spec.maxBalls)) {
      if (m.phase === 'break') { m.beginNextInnings({ followOn: aiEnforceFollowOn(m) }); continue; }
      const { result, sim } = simulateBallHeadless(m, rng, launcher ? { launcher } : {});
      records.push(ballRecord(sim, result, { seed, ball: ball++ }));
      if (aiShouldDeclare(m)) m.declare();
    }
  }
  return records;
}

// ------------------------------------------------------------------ human batting
export function userMatch(seed, kind) {
  const rng = new RNG(seed);
  const [a, b] = stableTeams(seed, () => [createDefaultUserTeam(rng), generateCpuTeam(rng, { difficulty: 'normal' })]);
  const m = new MatchEngine({ teams: [a, b], config: { overs: 5, difficulty: 'normal' }, toss: { winner: a.id, decision: 'bat' } });
  // the first bowler of the wanted kind (the AI's choice is skipped so pace and spin are both covered)
  const ids = m.eligibleBowlers();
  const id = ids.find(i => bowlerKind(m.player(i)) === kind) ?? null;
  if (!id) return null;
  m.setBowler(id);
  return { m, rng, user: a.id };
}

/** One human-batted ball: returns its record, or null if the shot could not be offered. inspect(sim, record), if
 * given, is called with the played-out sim (tests look at it); hz, the frame rate the sim is stepped at to the press;
 * assistRunning: the game's assisted running (the AI runs for the human batter, as the setting does), so the record's
 * runs are run as well as hit (without it fastForward runs nothing: only boundaries score). The P0 grids leave it off. */
export function userBall({ seed, kind, input, err, guard, launcher = null, inspect = null, hz = 60, assistRunning = false }) {
  const g = userMatch(seed, kind);
  if (!g) return null;
  const sim = buildDeliverySim(g.m, { rng: g.rng, userTeamId: g.user, launcher, ...(assistRunning ? { assistRunning: true } : {}) });
  // shuffle across the crease before the run-up, at the normal guard speed
  for (let i = 0; i < 200 && Math.abs(sim.guard - guard) > 1e-12; i++) {
    const step = GUARD.speed * 0.05 * sim.scale;
    sim.moveGuard(Math.max(-1, Math.min(1, (guard - sim.guard) / step)), 0.05);
  }
  for (let i = 0; i < 10000 && sim.phase !== 'flight'; i++) sim.update(1 / hz);
  if (sim.phase !== 'flight') return null;
  const sh = shotFromInput(input.button, input.sx, input.sy, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
  const tc = sim.tRelease + sim.plan.path.timeAtZ(contactZ(sh.shotId, sh.foot, sh.stepOut));
  const pressT = tc - SWING_LEAD * sim.deliveryScale + err * sim.deliveryScale;
  for (let i = 0; i < 10000 && sim.phase === 'flight' && sim.t < pressT - 1e-4; i++) {
    sim.update(Math.min(1 / hz, Math.max(1e-4, (pressT - sim.t) / sim.scale)));
  }
  const offered = sim.phase === 'flight' && sim.inputShot({ button: input.button, sx: input.sx, sy: input.sy });
  const result = sim.fastForward();
  const record = ballRecord(sim, result, { seed, input: input.name, err, guard: r6(sim.guard), offered });
  inspect?.(sim, record);
  return record;
}

export function runUser(spec, inputs = SHOT_INPUTS, { launcher = null } = {}) {
  const records = [];
  for (const kind of spec.kinds) {
    for (const guard of spec.guards) {
      for (const input of inputs) {
        for (const err of spec.timingErrors) {
          for (const seed of range(spec.seeds)) {
            const r = userBall({ seed, kind, input, err, guard, launcher });
            if (r) records.push(r);
          }
        }
      }
    }
  }
  return records;
}

// ------------------------------------------------------------------ statistics
function count(list, key) {
  const out = {};
  for (const r of list) { const k = String(typeof key === 'function' ? key(r) : r[key]); out[k] = (out[k] || 0) + 1; }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1]));
}
function moments(values) {
  const v = values.filter(x => x != null && Number.isFinite(x));
  if (!v.length) return null;
  const n = v.length, mean = v.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
  const s = v.slice().sort((a, b) => a - b), q = p => s[Math.min(n - 1, Math.floor(p * n))];
  const f = x => Math.round(x * 1000) / 1000;
  return { n, mean: f(mean), sd: f(sd), min: f(s[0]), p10: f(q(0.1)), p50: f(q(0.5)), p90: f(q(0.9)), max: f(s[n - 1]) };
}
export function summarize(list) {
  const legal = list.filter(r => r.extraType !== 'wide' && r.extraType !== 'noball');
  const played = list.filter(r => r.shot && r.shot !== 'leave');
  const runs = list.reduce((s, r) => s + (r.runs || 0), 0);
  const outs = list.filter(r => r.out).length;
  return {
    balls: list.length,
    legalBalls: legal.length,
    runs,
    wickets: outs,
    runsPerBall: Math.round((runs / Math.max(1, list.length)) * 1000) / 1000,
    ballsPerWicket: outs ? Math.round((list.length / outs) * 10) / 10 : null,
    result: count(list, r => r.res || 'none'),
    edgeType: count(list.filter(r => r.edge), 'edge'),
    timing: count(played, r => r.timing || 'none'),
    reason: count(list.filter(r => r.reason), 'reason'),
    dismissal: count(list.filter(r => r.out), 'out'),
    runsPerBallDist: count(list, r => (r.boundary ? `${r.boundary} (boundary)` : r.runs)),
    shot: count(list, r => r.shot || 'none'),
    launchSpeed: moments(list.map(r => r.launch?.[0])),
    launchDir: moments(list.map(r => r.launch?.[1])),
    launchElev: moments(list.map(r => r.launch?.[2])),
    contactMinusTc: moments(list.map(r => r.dtContact)),
    contactPoint: list.some(r => r.at) ? { x: moments(list.map(r => r.at?.[0])), y: moments(list.map(r => r.at?.[1])), z: moments(list.map(r => r.at?.[2])) } : null,
  };
}
const groupBy = (list, key) => {
  const out = {};
  for (const r of list) (out[typeof key === 'function' ? key(r) : r[key]] ||= []).push(r);
  return out;
};

// ------------------------------------------------------------------ runs
export function runQuick() {
  const q = CONFIG.quick;
  const cpu = runCpu(q.cpu);
  const user = runUser({ ...q.user, kinds: q.user.kinds }, SHOT_INPUTS);
  return { cpu: { n: cpu.length, fingerprint: fingerprint(cpu) }, user: { n: user.length, fingerprint: fingerprint(user) }, records: { cpu, user } };
}

export function runAll(log = () => {}) {
  const out = { config: CONFIG, node: process.version, cpu: {}, user: {}, timing: {} };
  for (const spec of CONFIG.cpu) {
    const t0 = performance.now();
    const rec = runCpu(spec);
    const ms = performance.now() - t0;
    out.timing[`cpu.${spec.name}`] = { balls: rec.length, ms: Math.round(ms), msPerBall: Math.round((ms / rec.length) * 1000) / 1000 };
    out.cpu[spec.name] = { fingerprint: fingerprint(rec), summary: summarize(rec), byKind: Object.fromEntries(Object.entries(groupBy(rec, 'kind')).map(([k, v]) => [k, summarize(v)])) };
    log(`cpu ${spec.name}: ${rec.length} balls in ${Math.round(ms)} ms`);
  }
  const U = CONFIG.user;
  let t0 = performance.now();
  const main = runUser(U);
  out.timing['user.grid'] = { balls: main.length, ms: Math.round(performance.now() - t0) };
  log(`user grid: ${main.length} balls in ${out.timing['user.grid'].ms} ms`);
  t0 = performance.now();
  const sweep = runUser({ ...U, ...U.guardSweep });
  out.timing['user.guardSweep'] = { balls: sweep.length, ms: Math.round(performance.now() - t0) };
  log(`user guard sweep: ${sweep.length} balls in ${out.timing['user.guardSweep'].ms} ms`);
  out.user = {
    fingerprint: fingerprint(main),
    guardSweepFingerprint: fingerprint(sweep),
    summary: summarize(main),
    byKindShot: {},
    byShotTiming: {},
    guardSweep: {},
  };
  for (const [kind, list] of Object.entries(groupBy(main, 'kind'))) {
    out.user.byKindShot[kind] = Object.fromEntries(Object.entries(groupBy(list, 'input')).map(([k, v]) => [k, summarize(v)]));
  }
  for (const [input, list] of Object.entries(groupBy(main, 'input'))) {
    out.user.byShotTiming[input] = Object.fromEntries(Object.entries(groupBy(list, r => r.err)).map(([e, v]) => [e, { n: v.length, result: count(v, r => r.res || 'none'), timing: count(v, r => r.timing || 'none'), runs: v.reduce((s, r) => s + (r.runs || 0), 0), wickets: v.filter(r => r.out).length }]));
  }
  for (const [g, list] of Object.entries(groupBy(sweep, 'guard'))) {
    out.user.guardSweep[g] = Object.fromEntries(Object.entries(groupBy(list, 'input')).map(([k, v]) => [k, { n: v.length, result: count(v, r => r.res || 'none'), reason: count(v.filter(r => r.reason), 'reason'), runs: v.reduce((s, r) => s + (r.runs || 0), 0), wickets: v.filter(r => r.out).length }]));
  }
  const quick = runQuick();
  out.quick = { cpu: quick.cpu, user: quick.user };
  return out;
}

const here = dirname(fileURLToPath(import.meta.url));
export const BASELINE_PATH = join(here, '..', 'baselines', 'batting-p0.json');

if (process.argv[1] && process.argv[1].endsWith('battingBaseline.mjs')) {
  const t0 = performance.now();
  const out = runAll(s => console.log(s));
  console.log(`total ${Math.round(performance.now() - t0)} ms`);
  const fp = o => ({ ...Object.fromEntries(Object.entries(o.cpu).map(([k, v]) => [`cpu.${k}`, v.fingerprint])), 'user.grid': o.user.fingerprint, 'user.guardSweep': o.user.guardSweepFingerprint, 'quick.cpu': o.quick.cpu.fingerprint, 'quick.user': o.quick.user.fingerprint });
  console.log(fp(out));
  if (process.argv.includes('--write')) {
    mkdirSync(dirname(BASELINE_PATH), { recursive: true });
    writeFileSync(BASELINE_PATH, JSON.stringify(out, null, 1) + '\n');
    console.log('wrote', BASELINE_PATH);
  }
  if (process.argv.includes('--check')) {
    if (!existsSync(BASELINE_PATH)) { console.error('no baseline at', BASELINE_PATH); process.exit(2); }
    const old = fp(JSON.parse(readFileSync(BASELINE_PATH, 'utf8')));
    const now = fp(out);
    let bad = 0;
    for (const k of Object.keys(old)) { const ok = old[k] === now[k]; if (!ok) bad++; console.log(`${ok ? 'same   ' : 'CHANGED'} ${k} ${old[k]} ${ok ? '' : '-> ' + now[k]}`); }
    process.exit(bad ? 1 : 0);
  }
}
