// P3D-D2: a speed intent is the speed of the bat's middle at contact on the swing as drawn (aimed), and D2's intent asks
// every hit for its stroke's own speed (nominalSpeedIntent; PhysicalLaunch.GAME_INTENT adds D3's stick turn to it). The
// minimum, the nominal, the maximum and speeds the swing cannot reach; that nothing but the swing's speed changes; the
// fallbacks; frame rates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nominalSpeed, nominalSpeedIntent, INTENT_LIMITS } from '../src/game/ContactIntent.js';
import { planTiming, RETIME } from '../src/game/SwingTiming.js';
import { PhysicalLaunch, GAME_INTENT, SPEED_FIT, GATE } from '../src/game/PhysicalLaunch.js';
import { BatSweep, newBatFrame } from '../src/game/BatSweep.js';
import { IMPACT_LIMITS } from '../src/game/BatImpact.js';
import { SHOTS } from '../src/game/ShotModel.js';
import { SHOT_INPUTS, userBall } from '../scripts/battingBaseline.mjs';

globalThis.performance ??= { now: () => Date.now() };
const SHAPES = ['model', 'builtin'];
const launchers = new Map();
/** A launcher, once per options: shape, retime and intent ('game': D2's, nominalSpeedIntent; none, or a speed in m/s for every hit). */
function launcherOf({ shape = 'model', retime = true, intent = 'game' } = {}) {
  const key = `${shape}|${retime}|${intent}`;
  if (!launchers.has(key)) {
    const fn = intent === 'game' ? nominalSpeedIntent : intent == null ? null : typeof intent === 'function' ? intent : speedFor(intent);
    launchers.set(key, new PhysicalLaunch({ shape, retime, intent: fn }).warm());
  }
  return launchers.get(key);
}
const speedFor = speed => sim => { const r = sim?.shot?.outcome?.result; return r === 'clean' || r === 'edge' ? { speed } : null; };
/** One human-batted ball (battingBaseline.userBall), with the sim kept. */
function ball([kind, name, err, seed], { hz = 60, launcher = launcherOf() } = {}) {
  let sim = null;
  const record = userBall({ seed, kind, input: SHOT_INPUTS.find(i => i.name === name), err, guard: 0, launcher, hz, inspect: s => { sim = s; } });
  return { record, sim, d: sim?.physical?.decision ?? null };
}
const withoutPhysical = r => { const { phys, used, ...rest } = r; return rest; };
const withoutMs = v => (Array.isArray(v) ? v.map(withoutMs) : v && typeof v === 'object' && !ArrayBuffer.isView(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'ms').map(([k, x]) => [k, withoutMs(x)])) : v);
// the bat's middle (SWEET) on a decision's swing (its spec, drawn with its aim), measured on a sweep of its own
const sweep = new BatSweep(), fa = newBatFrame(), fb = newBatFrame();
function middle(spec, t, h = SPEED_FIT.h) {
  sweep.setShot(spec);
  const a = sweep.at(t - h, fa), b = sweep.at(t + h, fb);
  return Math.hypot(b.sweet[0] - a.sweet[0], b.sweet[1] - a.sweet[1], b.sweet[2] - a.sweet[2]) / (2 * h);
}

// clean hits in every timing class (early, good, perfect, late), pace and spin, and an edge
const HITS = [
  ['pace', 'straightDrive', -0.09, 1001], ['pace', 'straightDrive', -0.05, 1001], ['pace', 'straightDrive', 0, 1003],
  ['pace', 'straightDrive', 0.09, 1003], ['pace', 'pull', -0.09, 1002], ['pace', 'coverDrive', 0.09, 1002],
  ['spin', 'coverDrive', -0.09, 1004], ['spin', 'stepOut', 0, 1003], ['spin', 'straightDrive', -0.05, 1001],
];
const PERFECT = ['pace', 'straightDrive', 0, 1003], EARLY = ['pace', 'straightDrive', -0.09, 1001], LATE = ['pace', 'straightDrive', 0.09, 1003];

// --------------------------------------------------------------------------------------------- the stroke's speed

test('a stroke\'s own speed is the one P3C\'s re-timing plans for it, and only a re-timed stroke has one', () => {
  for (const [clip, shot] of Object.entries(RETIME.clips)) {
    assert.equal(nominalSpeed(shot), RETIME.speedPerPower * SHOTS[shot].power, clip);
    for (const T of [0.094, 0.144, 0.25]) for (const scale of [1, 1.08]) {
      const base = { t0: 0.5, tContact: 0.5 + T, rate: 0.2 / T, scale };
      assert.deepEqual(planTiming(clip, { ...base, speed: nominalSpeed(shot) }), planTiming(clip, base), `${clip} T ${T} scale ${scale}`);
    }
  }
  assert.ok(Math.abs(nominalSpeed('straightDrive') - 20.24) < 1e-9 && Math.abs(nominalSpeed('lofted') - 25.08) < 1e-9 && Math.abs(nominalSpeed('sweep') - 16.28) < 1e-9);
  for (const shot of ['defend', 'leave', 'nothing']) assert.equal(nominalSpeed(shot), null, shot);
});

test('the game\'s intent asks a hit, clean or edged, for its stroke\'s own speed, and for nothing else', () => {
  const sim = (shotId, result) => ({ shot: { shotId, outcome: { result } } });
  assert.deepEqual(nominalSpeedIntent(sim('cut', 'clean')), { speed: nominalSpeed('cut') });
  assert.deepEqual(nominalSpeedIntent(sim('lofted', 'edge')), { speed: nominalSpeed('lofted') });
  for (const s of [sim('cut', 'miss'), sim('leave', 'leave'), sim('defend', 'clean'), sim('defend', 'edge'), { shot: null }, null]) assert.equal(nominalSpeedIntent(s), null, JSON.stringify(s));
  // P3D-D3: the game's intent adds only the stick's turn; with the stick at the shot's own direction it is D2's, itself
  for (const shotId of ['cut', 'lofted']) for (const result of ['clean', 'edge']) { const s = { shot: { shotId, dirDeg: SHOTS[shotId].dir, outcome: { result } } }; assert.deepEqual(GAME_INTENT(s), nominalSpeedIntent(s)); }
  // what a hit's decision keeps of it: a speed and nothing else (no phase, turn, pivot or twist)
  const { d } = ball(PERFECT);
  assert.deepEqual(d.intent, { phase: 0, speed: nominalSpeed('straightDrive'), yaw: 0, pivot: null, twist: 0 });
  assert.ok(!('yaw' in d.aim) && !('pivot' in d.aim), 'no turn in the aim');
  assert.ok(!('phase' in d.spec.retime), 'no phase in the re-timing');
});

// --------------------------------------------------------------------------------------------------- the nominal

test('nominal: every hit meets the ball with its middle at the stroke\'s own speed, in every timing class, on both bats', () => {
  for (const shape of SHAPES) {
    const timings = new Set(), ratios0 = [];
    for (const b of HITS) {
      const label = `${shape} ${b.join(' ')}`;
      const { record, sim, d } = ball(b, { launcher: launcherOf({ shape }) });
      const p3c = ball(b, { launcher: launcherOf({ shape, intent: null }) });
      const want = nominalSpeed(sim.shot.shotId), tc = sim.shot.contact.t, sp = d.speed;
      timings.add(record.timing);
      assert.ok(sp, label);
      assert.equal(sp.requested, want, label);
      assert.deepEqual({ reached: sp.reached, why: sp.why }, { reached: true, why: null }, label);
      assert.ok(Math.abs(sp.aimed / want - 1) <= SPEED_FIT.tol, `${label}: aimed ${sp.aimed} for ${want}`);
      // measured on the swing as drawn, by a sweep of its own
      assert.ok(Math.abs(middle(d.spec, tc) - sp.aimed) < 1e-5, `${label}: the aimed middle, measured again`);
      // the first plan is P3C's swing: its aimed middle is what P3C's swing meets the ball with
      assert.ok(Math.abs(middle(p3c.d.spec, tc) - sp.aimed0) < 1e-5, `${label}: the first plan is P3C's`);
      ratios0.push(sp.aimed0 / want);
      // re-timed for the one rescale, speed x speed / aimed0
      assert.ok(Math.abs(sp.planned - want * want / sp.aimed0) < 1e-5, `${label}: planned ${sp.planned}`);
      assert.ok(Math.abs(d.spec.retime.V * d.spec.scale - sp.planned) < 1e-5, `${label}: the re-timing's speed`);
      // the contact BatContact finds is within GATE.dtMs of the sim's; the swing accelerates through it, so the middle
      // there is a little off the speed asked (a few per cent at most)
      if (d.contact?.t != null && d.contact.hit) {
        assert.ok(Math.abs(d.contact.dtMs) <= GATE.dtMs || d.why != null, label);
        assert.ok(Math.abs(middle(d.spec, d.contact.t) / want - 1) < 0.03, `${label}: the middle at the contact found, ${middle(d.spec, d.contact.t)}`);
      }
    }
    assert.deepEqual([...timings].sort(), ['early', 'good', 'late', 'perfect'], `${shape}: every timing class`);
    // what D2 takes out: P3C's swing met early hits slower than the stroke's speed and late ones faster
    assert.ok(Math.min(...ratios0) < 0.9 && Math.max(...ratios0) > 1.05, `${shape}: P3C's aimed speed / the stroke's, ${Math.min(...ratios0)} .. ${Math.max(...ratios0)}`);
  }
});

test('nothing but the swing\'s speed changes: the outcome, the ball, the swing\'s clip, start and size are P3C\'s', () => {
  for (const shape of SHAPES) for (const b of HITS) {
    const label = `${shape} ${b.join(' ')}`;
    const g = ball(b, { launcher: launcherOf({ shape }) }), n = ball(b, { launcher: launcherOf({ shape, intent: null }) });
    const L = ball(b, { launcher: null });
    const keys = ['kind', 'kph', 'len', 'lengthClass', 'lineClass', 'shot', 'foot', 'stepOut', 'dir', 'res', 'edge', 'timing', 'terr', 'reason', 'quality', 'launch', 'dtContact'];
    for (const k of keys) assert.deepEqual(g.record[k], L.record[k], `${label}: ${k}`);
    const { retime: rg, aim: ag, ...sg } = g.d.spec, { retime: rn, aim: an, ...sn } = n.d.spec;
    assert.deepEqual(sg, sn, `${label}: the swing but its timing and aim`);
    assert.equal(g.sim.shot.contact.t, n.sim.shot.contact.t, `${label}: the sim's contact time`);
  }
});

// ---------------------------------------------------------------------------------------------- minimum, maximum

test('minimum (1 m/s): the swing cannot be that slow in the time left; it goes as slowly as it can, not reached', () => {
  for (const shape of SHAPES) for (const b of [PERFECT, EARLY, LATE]) {
    const label = `${shape} ${b.join(' ')}`;
    const { d } = ball(b, { launcher: launcherOf({ shape, intent: INTENT_LIMITS.speed[0] }) });
    const sp = d.speed, R = d.spec.retime;
    assert.deepEqual({ requested: sp.requested, reached: sp.reached, why: sp.why, planned: sp.planned }, { requested: 1, reached: false, why: 'time', planned: 1 }, label);
    assert.ok(R.vc > R.V, `${label}: time-limited`);
    assert.equal(sp.aimed, sp.aimed0, `${label}: not re-timed again`);
    assert.ok(sp.aimed > 3, `${label}: aimed ${sp.aimed}, faster than asked`);
    const nominal = ball(b, { launcher: launcherOf({ shape }) }).d;
    assert.ok(sp.aimed < 0.6 * nominal.speed.aimed, `${label}: ${sp.aimed}, slower than the stroke's own`);
    if (d.launch && nominal.launch) assert.ok(d.launch.speed < nominal.launch.speed, `${label}: a slower launch`);
    // as slowly as the time left allows: any speed below that swings the same
    const late8 = ball(b, { launcher: launcherOf({ shape, intent: 8 }) }).d.speed;
    if (late8.why === 'time') assert.equal(late8.aimed, sp.aimed, `${label}: 8 m/s swings as 1 does`);
  }
});

test('maximum (45 m/s): re-timed at most for 45; where the rescale would pass it, not reached; too fast a launch is legacy\'s', () => {
  const L45 = launcherOf({ intent: INTENT_LIMITS.speed[1] });
  // the aim slows this swing at contact: the rescale would plan for more than 45, so it plans for 45 and falls short
  const lim = ball(EARLY, { launcher: L45 });
  assert.deepEqual({ reached: lim.d.speed.reached, why: lim.d.speed.why, planned: lim.d.speed.planned }, { reached: false, why: 'limit', planned: 45 });
  assert.ok(lim.d.speed.aimed < 45 * (1 - SPEED_FIT.tol), `aimed ${lim.d.speed.aimed}`);
  // here the aim speeds it up: re-timed for less than 45, the middle meets the ball at 45
  const FAST = ['pace', 'coverDrive', 0, 1002], hit = ball(FAST, { launcher: L45 });
  assert.equal(hit.d.speed.reached, true);
  assert.ok(hit.d.speed.planned < 45 && Math.abs(hit.d.speed.aimed / 45 - 1) <= SPEED_FIT.tol, JSON.stringify(hit.d.speed));
  // and the launch is too fast for BatImpact: the legacy launch stands, the ball plays out exactly as legacy
  for (const [x, b] of [[lim, EARLY], [hit, FAST]]) {
    assert.equal(x.d.why, 'impact: too fast', b.join(' '));
    assert.equal(x.d.launch, null);
    assert.deepEqual(withoutPhysical(x.record), ball(b, { launcher: null }).record, `${b.join(' ')}: the whole record`);
  }
  // never re-timed past the limit, and no launch past BatImpact's cap, over every hit
  for (const shape of SHAPES) for (const b of HITS) {
    const { d } = ball(b, { launcher: launcherOf({ shape, intent: 45 }) });
    assert.ok(d.speed.planned <= INTENT_LIMITS.speed[1], `${b.join(' ')}: planned ${d.speed.planned}`);
    if (d.launch) assert.ok(d.launch.speed <= IMPACT_LIMITS.maxSpeed, `${b.join(' ')}: launch ${d.launch.speed}`);
  }
});

test('unreachable: a slow swing played late has no time to be slow (8 m/s); reached once there is time (early) or at 12', () => {
  for (const shape of SHAPES) {
    const late8 = ball(LATE, { launcher: launcherOf({ shape, intent: 8 }) }).d.speed;
    assert.deepEqual({ reached: late8.reached, why: late8.why }, { reached: false, why: 'time' }, shape);
    assert.ok(late8.aimed > 8 * (1 + SPEED_FIT.tol), `${shape}: late, aimed ${late8.aimed}`);
    for (const [b, speed] of [[EARLY, 8], [LATE, 12]]) {
      const sp = ball(b, { launcher: launcherOf({ shape, intent: speed }) }).d.speed;
      assert.equal(sp.reached, true, `${shape} ${b.join(' ')} at ${speed}: ${sp.why}`);
      assert.ok(Math.abs(sp.aimed / speed - 1) <= SPEED_FIT.tol, `${shape} ${b.join(' ')} at ${speed}: ${sp.aimed}`);
    }
  }
});

test('in between (12 to 28 m/s): reached within SPEED_FIT.tol, and the ball leaves faster the faster the bat', () => {
  for (const shape of SHAPES) {
    let last = 0;
    for (const speed of [12, 16, 20, 24, 28]) {
      const { d } = ball(PERFECT, { launcher: launcherOf({ shape, intent: speed }) });
      const label = `${shape} at ${speed}`;
      assert.equal(d.speed.reached, true, `${label}: ${d.speed.why}`);
      assert.ok(Math.abs(d.speed.aimed / speed - 1) <= SPEED_FIT.tol, `${label}: ${d.speed.aimed}`);
      assert.ok(d.eligible, `${label}: ${d.why}`);
      assert.ok(d.launch.speed > last, `${label}: launch ${d.launch.speed} after ${last}`);
      last = d.launch.speed;
    }
  }
});

test('where the rescaled swing would end further from the speed asked, the first swing is kept', () => {
  // a cut whose aim slows it at contact far more than a share of the speed: met at 16 of the 28 asked, the rescale asks
  // 49, past the limit; the swing re-timed for 45 meets the ball further still from 28, so the first stays
  const CUT = ['spin', 'cut', -0.09, 1012];
  const { d } = ball(CUT, { launcher: launcherOf({ intent: 28 }) }), sp = d.speed;
  assert.deepEqual({ planned: sp.planned, aimed: sp.aimed, reached: sp.reached, why: sp.why }, { planned: 28, aimed: sp.aimed0, reached: false, why: 'limit' });
  assert.ok(28 * 28 / sp.aimed0 > INTENT_LIMITS.speed[1], `the rescale would ask ${28 * 28 / sp.aimed0}`);
  assert.ok(Math.abs(d.spec.retime.V * d.spec.scale - 28) < 1e-9, 'the swing is the one re-timed for 28');
  // the swing re-timed for 45 is the first swing of a 45 m/s intent
  const at45 = ball(CUT, { launcher: launcherOf({ intent: 45 }) }).d.speed.aimed0;
  assert.ok(Math.abs(at45 - 28) > Math.abs(sp.aimed0 - 28), `re-timed for 45 it meets the ball at ${at45}`);
});

// -------------------------------------------------------------------------------------------------- the fallbacks

test('the fallbacks with the game\'s intent: each keeps the legacy launch and the ball plays out exactly as legacy', () => {
  const FALLBACK = [
    ['pad first', 'pace', 'straightDrive', 0, 1002], ['pad first', 'pace', 'cut', 0, 1003],
    ['bat re-contact', 'spin', 'stepOut', 0, 1022], ['pad after impact', 'pace', 'pull', 0.025, 1003],
    ['zone toe', 'spin', 'stepOut', 0, 1003], ['edge', 'spin', 'straightDrive', -0.05, 1001],
    ['block', 'pace', 'defend-front', 0, 1001], ['miss', 'pace', 'cut', 0, 1001], ['leave', 'pace', 'leave', 0, 1001],
  ];
  for (const shape of SHAPES) for (const [why, ...b] of FALLBACK) {
    const label = `${shape} ${why}: ${b.join(' ')}`;
    const { record, sim, d } = ball(b, { launcher: launcherOf({ shape }) });
    assert.equal(d.eligible, false, label);
    assert.ok(d.why.startsWith(why), `${label}: ${d.why}`);
    assert.deepEqual(withoutPhysical(record), ball(b, { launcher: null }).record, `${label}: the whole record`);
    if (sim.launchUsed) assert.equal(sim.launchUsed.physical, false, label);
    // a miss, a leave or a block asks for nothing
    if (['block', 'miss', 'leave'].includes(why)) assert.ok(!('speed' in d) && !('intent' in d), label);
  }
  // an intent that is not valid is turned away before any swing is planned
  for (const bad of [{ speed: INTENT_LIMITS.speed[1] + 1 }, { speed: 0 }, { speed: NaN }]) {
    const { record, d } = ball(PERFECT, { launcher: launcherOf({ intent: () => bad }) });
    assert.ok(d.why.startsWith('bad intent'), `${JSON.stringify(bad)}: ${d.why}`);
    assert.ok(!('speed' in d), 'no speed measured');
    assert.deepEqual(withoutPhysical(record), ball(PERFECT, { launcher: null }).record, `${bad.speed}: the whole record`);
  }
});

test('a swing that is not re-timed (the P3B swing) has no speed to set: the intent changes nothing there', () => {
  for (const b of HITS) {
    const g = ball(b, { launcher: launcherOf({ retime: false }) }), n = ball(b, { launcher: launcherOf({ retime: false, intent: null }) });
    assert.ok(!('speed' in g.d), b.join(' '));
    const { intent, ...dg } = withoutMs(g.d);
    assert.deepEqual(dg, withoutMs(n.d), `${b.join(' ')}: the decision`);
    assert.deepEqual(withoutMs(g.record), withoutMs(n.record), `${b.join(' ')}: the record`);
  }
});

test('an intent without a speed (a phase, a turn, a twist) measures none: D1\'s decision', () => {
  for (const intent of [{ phase: 0.004 }, { yaw: 0.05 }, { twist: 0.03 }]) {
    const { d } = ball(PERFECT, { launcher: launcherOf({ intent: () => intent }) });
    assert.ok(d.intent && !('speed' in d), JSON.stringify(intent));
  }
});

// ------------------------------------------------------------------------------------------------- frame rates

test('the same decision, speed and launch with the game\'s intent at 30, 60 and 144 Hz, on both bats', () => {
  for (const shape of SHAPES) for (const b of [...HITS, ['pace', 'pull', 0.025, 1003], ['spin', 'stepOut', 0, 1022]]) {
    const at = hz => ball(b, { hz, launcher: launcherOf({ shape }) });
    const base = at(60);
    for (const hz of [30, 144]) {
      const o = at(hz), label = `${shape} ${b.join(' ')} at ${hz} Hz`;
      assert.equal(o.d.why, base.d.why, label);
      assert.equal(o.d.eligible, base.d.eligible, label);
      assert.equal(o.record.res, base.record.res, label);
      assert.deepEqual(o.d.speed, base.d.speed, `${label}: the speed`);
      if (base.d.launch) assert.ok(Math.hypot(...base.d.launch.v.map((x, i) => x - o.d.launch.v[i])) < 1e-9, `${label}: launch velocity`);
    }
  }
});
