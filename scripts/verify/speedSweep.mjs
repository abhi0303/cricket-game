// P3D-D2, the speed intent across its range: the same balls (the human grid's attacking shots, pace and spin, every
// timing error) played with every hit asked for one speed after another (each stroke's own, then 1 to 45 m/s, the
// intent's limits), per bat. For each asked speed: how many hits reached it (the aimed bat middle within
// PhysicalLaunch.SPEED_FIT.tol of it at the sim's contact) and why the rest did not (time: too late to swing that
// slowly, the re-timing goes faster; limit: the rescale passed the intent's limits); the aimed middle, the bat at the
// contact point and the launch; eligibility and the impact's own cap (BatImpact.IMPACT_LIMITS: faster turns the ball
// back to legacy). Then each shot and timing class's reachable range of asked speeds. Headless; nothing here changes
// the game.
//
//   node scripts/verify/speedSweep.mjs [--quick] [--shapes model,builtin] [--seeds 1001,1005] [--out file.json]
import { writeFileSync } from 'node:fs';
import { CONFIG, SHOT_INPUTS, userBall } from '../battingBaseline.mjs';
import { PhysicalLaunch, SPEED_FIT } from '../../src/game/PhysicalLaunch.js';
import { INTENT_LIMITS, nominalSpeed } from '../../src/game/ContactIntent.js';
import { IMPACT_LIMITS } from '../../src/game/BatImpact.js';
import { q, pct, groupBy, len } from './lib/measure.mjs';

globalThis.performance ??= { now: () => Date.now() };
const arg = k => (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf(k));
const QUICK = process.argv.includes('--quick'), OUT = arg('--out');
const SHAPES = (arg('--shapes') || 'model,builtin').split(',');
const [S0, S1] = (arg('--seeds') || (QUICK ? '1001,1002' : '1001,1005')).split(',').map(Number);
const ERRS = QUICK ? [-0.05, 0, 0.05] : CONFIG.user.timingErrors;
const KINDS = ['pace', 'spin'];
const INPUTS = SHOT_INPUTS.filter(i => !i.name.startsWith('defend') && i.name !== 'leave');
const ASKED = ['nominal', INTENT_LIMITS.speed[0], 8, 12, 16, 20, 24, 28, 32, 38, INTENT_LIMITS.speed[1]];
const TIMINGS = ['early', 'good', 'perfect', 'late'];
const f1 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(1)), f3 = x => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(3));
const log = (...a) => console.error(...a);

const intentFor = asked => sim => {
  const sh = sim?.shot, r = sh?.outcome?.result;
  if (r !== 'clean' && r !== 'edge') return null;
  const speed = asked === 'nominal' ? nominalSpeed(sh.shotId) : asked;
  return speed == null ? null : { speed };
};

const t0 = performance.now();
const rows = [];
for (const shape of SHAPES) {
  for (const asked of ASKED) {
    const L = new PhysicalLaunch({ shape, intent: intentFor(asked) }).warm();
    for (const kind of KINDS) for (const input of INPUTS) for (const err of ERRS) for (let seed = S0; seed <= S1; seed++) {
      let d = null, o = null;
      const r = userBall({ seed, kind, input, err, guard: 0, launcher: L, inspect: sim => { d = sim.physical?.decision || null; o = sim.shot?.outcome || null; } });
      if (!d?.speed) continue;
      rows.push({
        shape, asked, ball: `${kind}|${input.name}|${err}|${seed}`, shot: r.shot, timing: TIMINGS.includes(o?.timing) ? o.timing : 'other', res: o?.result,
        req: d.speed.requested, reached: d.speed.reached, why: d.speed.why, aimed: d.speed.aimed, aimed0: d.speed.aimed0, planned: d.speed.planned,
        eligible: d.eligible, dWhy: d.eligible ? 'eligible' : d.why, bat: d.contact?.hit ? len(d.contact.batV) : null, launch: d.launch?.speed ?? null,
      });
    }
  }
  log(`${shape}: ${rows.filter(r => r.shape === shape).length} hits asked, ${Math.round(performance.now() - t0)} ms`);
}

// ------------------------------------------------------------------ statistics
function stats(g) {
  const clean = g.filter(r => r.res === 'clean'), el = clean.filter(r => r.eligible), reached = g.filter(r => r.reached);
  const why = {};
  for (const r of g) if (!r.reached) why[r.why] = (why[r.why] || 0) + 1;
  const tooFast = clean.filter(r => r.dWhy === 'impact: too fast').length;
  return {
    asked: g.length, reached: reached.length, reachedPct: pct(reached.length, g.length), why,
    aimedP50: q(g.map(r => r.aimed), 0.5), ratioReached: { p50: q(reached.map(r => r.aimed / r.req), 0.5), max: Math.max(0, ...reached.map(r => Math.abs(r.aimed / r.req - 1))) },
    ratioNotReached: q(g.filter(r => !r.reached).map(r => r.aimed / r.req), 0.5),
    clean: clean.length, eligiblePct: pct(el.length, clean.length), tooFast,
    bat: q(el.map(r => r.bat), 0.5), launch: { p10: q(el.map(r => r.launch), 0.1), p50: q(el.map(r => r.launch), 0.5), p90: q(el.map(r => r.launch), 0.9), max: el.length ? Math.max(...el.map(r => r.launch)) : NaN },
  };
}
const result = {};
for (const shape of SHAPES) {
  const mine = rows.filter(r => r.shape === shape);
  const byAsked = Object.fromEntries(ASKED.map(a => [a, stats(mine.filter(r => r.asked === a))]));
  const byAskedTiming = Object.fromEntries(ASKED.map(a => [a, Object.fromEntries(TIMINGS.map(t => [t, stats(mine.filter(r => r.asked === a && r.timing === t))]))]));
  // each ball's reachable range of the absolute speeds asked, then per shot and timing class
  const range = {};
  for (const [k, g] of Object.entries(groupBy(mine.filter(r => r.asked !== 'nominal'), r => `${r.shot}|${r.timing}`))) {
    const balls = Object.values(groupBy(g, r => r.ball)).map(b => {
      const ok = b.filter(r => r.reached).map(r => r.asked);
      return { lo: ok.length ? Math.min(...ok) : NaN, hi: ok.length ? Math.max(...ok) : NaN, none: !ok.length };
    });
    const nom = mine.filter(r => r.asked === 'nominal' && `${r.shot}|${r.timing}` === k);
    range[k] = { balls: balls.length, loP50: q(balls.map(b => b.lo), 0.5), loMax: Math.max(...balls.map(b => b.lo).filter(Number.isFinite)), hiP50: q(balls.map(b => b.hi), 0.5), hiMin: Math.min(...balls.map(b => b.hi).filter(Number.isFinite)), none: balls.filter(b => b.none).length, nominal: nom.length, nominalReached: nom.filter(r => r.reached).length, nominalSpeed: nom[0]?.req ?? null };
  }
  result[shape] = { byAsked, byAskedTiming, range };
}

// ------------------------------------------------------------------ print
const out = { node: process.version, quick: QUICK, shapes: SHAPES, seeds: [S0, S1], errors: ERRS, asked: ASKED, tol: SPEED_FIT.tol, impactMax: IMPACT_LIMITS.maxSpeed, result };
if (OUT) writeFileSync(OUT, JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1) + '\n');
const P = s => console.log(s);
const whyTxt = w => Object.entries(w).map(([k, n]) => `${k} ${n}`).join(', ') || '–';
P(`# Speed sweep: the speed intent asked from ${INTENT_LIMITS.speed[0]} to ${INTENT_LIMITS.speed[1]} m/s (${QUICK ? 'quick' : 'full'}, node ${process.version}, bats ${SHAPES.join(' + ')}, seeds ${S0}..${S1}, errors ${ERRS.join(', ')})\n`);
P(`The human grid's attacking shots (${INPUTS.map(i => i.name).join(', ')}), pace and spin, guard 0. Every clean or edged hit is asked for the speed (nominal: each stroke's own, ${RETIME_NOTE()}). Reached: the aimed bat middle within ${SPEED_FIT.tol * 100} % of it at the sim's contact. Launch and the bat at the contact point over eligible clean hits; too fast: launches over the impact's ${IMPACT_LIMITS.maxSpeed} m/s cap, turned back to legacy.\n`);
function RETIME_NOTE() { return ['straightDrive', 'lofted', 'sweep'].map(s => `${s} ${f1(nominalSpeed(s))}`).join(', ') + ' …'; }
for (const shape of SHAPES) {
  const R = result[shape];
  P(`\n# Bat: ${shape}\n\n## By speed asked\n\n| Asked (m/s) | Hits asked | Reached % | Not reached (why) | Aimed middle p50 | Aimed ÷ asked p50, reached (max off) | Aimed ÷ asked p50, not reached | Eligible % of clean | Bat at contact p50 | Launch p10 / p50 / p90 (max) | Too fast |\n|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const a of ASKED) {
    const x = R.byAsked[a];
    P(`| ${a} | ${x.asked} | ${f1(x.reachedPct)} | ${whyTxt(x.why)} | ${f1(x.aimedP50)} | ${f3(x.ratioReached.p50)} (${f3(x.ratioReached.max)}) | ${f3(x.ratioNotReached)} | ${f1(x.eligiblePct)} | ${f1(x.bat)} | ${f1(x.launch.p10)} / ${f1(x.launch.p50)} / ${f1(x.launch.p90)} (${f1(x.launch.max)}) | ${x.tooFast} |`);
  }
  P(`\n## Reached % by speed asked and timing class (${shape})\n\n| Asked (m/s) | ${TIMINGS.join(' | ')} |\n|---|${TIMINGS.map(() => '---').join('|')}|`);
  for (const a of ASKED) P(`| ${a} | ${TIMINGS.map(t => { const x = R.byAskedTiming[a][t]; return x.asked ? `${f1(x.reachedPct)} (${x.asked})` : '–'; }).join(' | ')} |`);
  P(`\n## Reachable speeds by shot and timing class (${shape})\n\nOver each ball, the lowest and highest of the absolute speeds asked (${ASKED.filter(a => a !== 'nominal').join(', ')}) that it reached: the median, and the worst ball (the highest lowest, the lowest highest). Nominal: its own speed reached.\n\n| Shot | Timing | Balls | Lowest reached p50 (worst) | Highest reached p50 (worst) | None reached | Nominal (m/s) reached |\n|---|---|---|---|---|---|---|`);
  for (const k of Object.keys(R.range).sort()) {
    const x = R.range[k], [shot, t] = k.split('|');
    P(`| ${shot} | ${t} | ${x.balls} | ${f1(x.loP50)} (${f1(x.loMax)}) | ${f1(x.hiP50)} (${f1(x.hiMin)}) | ${x.none} | ${f1(x.nominalSpeed)}: ${x.nominalReached} of ${x.nominal} |`);
  }
}
