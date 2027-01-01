// P3D-D1: the contact intent (ContactIntent.js) and the optional parameters it reaches: SwingTiming.planTiming's
// phase and speed, SwingAim.yawBat and the aim's yaw, BatSweep.batAt's aim clock, solveAim's contact time and yaw,
// reachSphere, ContactAim.planAim's twist0, and PhysicalLaunch's intent. Nothing in the game makes an intent yet: at
// their defaults every one of them is P3C's, bit for bit (and tests/p3cEquivalence.test.js over a seeded grid).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeIntent, timingParams, aimParams, INTENT_LIMITS } from '../src/game/ContactIntent.js';
import { planTiming, RETIME } from '../src/game/SwingTiming.js';
import { retimedClipTime, retimedAimTime } from '../src/scene/Motion.js';
import { aimBat, yawBat } from '../src/game/SwingAim.js';
import { BatSweep, newBatFrame } from '../src/game/BatSweep.js';
import { planAim } from '../src/game/ContactAim.js';
import { PhysicalLaunch, GATE } from '../src/game/PhysicalLaunch.js';
import { CLIPS, getClip, emptyPose, CONTACT_T, BEATEN_OF } from '../src/scene/Animations.js';
import { SHOT_INPUTS, userBall } from '../scripts/battingBaseline.mjs';

globalThis.performance ??= { now: () => Date.now() };
const STROKES = Object.keys(RETIME.clips);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const input = name => SHOT_INPUTS.find(i => i.name === name);
// the plan's own timing (ms) taken out, anywhere in a decision or a record
const withoutMs = v => (Array.isArray(v) ? v.map(withoutMs) : v && typeof v === 'object' && !ArrayBuffer.isView(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'ms').map(([k, x]) => [k, withoutMs(x)])) : v);
const withoutPhysical = r => { const { phys, used, ...rest } = r; return rest; };
const cloneBat = b => ({ H: b.H.slice(), T: b.T.slice(), F: b.F.slice() });

// --------------------------------------------------------------------------------------------- the intent itself

test('an intent that asks for nothing is none; one that asks is checked and copied', () => {
  for (const i of [null, undefined, {}, { phase: 0, speed: null, yaw: 0, twist: 0 }, { yaw: 0, pivot: [0.3, 0.1] }]) assert.equal(normalizeIntent(i), null, JSON.stringify(i));
  const pivot = [0.3, -0.1], n = normalizeIntent({ phase: 0.004, speed: 18, yaw: 0.1, pivot, twist: -0.05 });
  assert.deepEqual(n, { phase: 0.004, speed: 18, yaw: 0.1, pivot: [0.3, -0.1], twist: -0.05 });
  assert.notEqual(n.pivot, pivot, 'the pivot is copied');
  assert.deepEqual(normalizeIntent({ phase: -0.01 }), { phase: -0.01, speed: null, yaw: 0, pivot: null, twist: 0 });
  // a pivot means nothing without a yaw
  assert.equal(normalizeIntent({ twist: 0.1, pivot: [1, 1] }).pivot, null);
});

test('an intent with a value that is not a finite number, or beyond its limit, is refused', () => {
  const L = INTENT_LIMITS;
  for (const i of [{ phase: NaN }, { phase: Infinity }, { yaw: '0.1' }, { twist: -Infinity }, { speed: NaN }, { speed: '20' },
    { phase: L.phase + 1e-6 }, { phase: -L.phase - 1e-6 }, { yaw: L.yaw * 1.01 }, { twist: -L.twist * 1.01 }, { speed: L.speed[0] - 0.1 }, { speed: L.speed[1] + 0.1 },
    { yaw: 0.1, pivot: [1] }, { yaw: 0.1, pivot: [0, NaN] }, { yaw: 0.1, pivot: { x: 0, z: 0 } }]) {
    assert.throws(() => normalizeIntent(i), /contact intent/, JSON.stringify(i) + ` (${String(i.phase ?? i.yaw ?? i.twist ?? i.speed)})`);
  }
  // at the limits themselves: allowed
  assert.ok(normalizeIntent({ phase: L.phase, yaw: -L.yaw, twist: L.twist, speed: L.speed[1] }));
});

test('P3D-D3, the turn: degrees either way round; kept only when asked (no turn is D2\'s intent, key for key); not with a yaw', () => {
  const L = INTENT_LIMITS;
  assert.equal(L.turn, 180);
  assert.equal(normalizeIntent({ turn: 0 }), null);
  assert.deepEqual(normalizeIntent({ speed: 20, turn: 0 }), { phase: 0, speed: 20, yaw: 0, pivot: null, twist: 0 });
  assert.ok(!('turn' in normalizeIntent({ speed: 20, turn: 0 })));
  assert.deepEqual(normalizeIntent({ turn: -35.5 }), { phase: 0, speed: null, yaw: 0, pivot: null, twist: 0, turn: -35.5 });
  assert.deepEqual(normalizeIntent({ speed: 20, turn: 12 }), { phase: 0, speed: 20, yaw: 0, pivot: null, twist: 0, turn: 12 });
  assert.ok(normalizeIntent({ turn: L.turn }) && normalizeIntent({ turn: -L.turn }), 'at the limit');
  for (const i of [{ turn: NaN }, { turn: '10' }, { turn: Infinity }, { turn: L.turn + 0.5 }, { turn: -L.turn - 0.5 }, { turn: 10, yaw: 0.1 }]) {
    assert.throws(() => normalizeIntent(i), /contact intent/, JSON.stringify(i));
  }
  // the turn is the launcher's own step (PhysicalLaunch.plan): the re-timing and the aim are not given it
  const i = normalizeIntent({ speed: 20, turn: 12 });
  assert.deepEqual(timingParams(i), { speed: 20 });
  assert.deepEqual(aimParams(i, null, 0, 0.14), {});
});

test('the options an intent passes on: only what it sets, the aim\'s contact time only off the contact key', () => {
  assert.deepEqual(timingParams(null), {});
  assert.deepEqual(aimParams(null, { phase: 0.004 }, 0, 0.14), {});
  const i = normalizeIntent({ yaw: 0.1, pivot: [0.2, 0.1], twist: 0.05 });
  assert.deepEqual(timingParams(i), {});
  assert.deepEqual(aimParams(i, null, 0, 0.14), { yaw: 0.1, pivot: [0.2, 0.1], twist0: 0.05 });
  assert.deepEqual(timingParams(normalizeIntent({ phase: 0.004, speed: 18 })), { phase: 0.004, speed: 18 });
  // a phase moves the contact off the key only for a swing re-timed with it (R.phase)
  const R = planTiming('shot_straightDrive', { t0: 0, tContact: 0.14, rate: CONTACT_T / 0.14, phase: 0.004 });
  const o = aimParams(normalizeIntent({ phase: 0.004 }), R, 0, 0.14);
  assert.deepEqual(Object.keys(o), ['ct', 'at']);
  assert.equal(o.ct, retimedClipTime(R, 0.14));
  assert.equal(o.at, retimedAimTime(R, 0.14));
  assert.ok(o.ct > CONTACT_T && o.at > CONTACT_T, 'played early: past the key at contact');
  assert.deepEqual(aimParams(normalizeIntent({ phase: 0.004 }), planTiming('shot_straightDrive', { t0: 0, tContact: 0.14, rate: 1.43 }), 0, 0.14), {});
});

// ------------------------------------------------------------------------------------------------- the re-timing

test('planTiming with phase 0 and no speed is P3C\'s plan, key for key; a phase puts the key that far before contact', () => {
  for (const clip of STROKES) for (const T of [0.094, 0.144, 0.25]) for (const scale of [1, 1.08]) {
    const base = { t0: 0.5, tContact: 0.5 + T, rate: CONTACT_T / T, scale };
    const R = planTiming(clip, base), R0 = planTiming(clip, { ...base, phase: 0, speed: null });
    assert.deepEqual(R0, R, `${clip} T ${T}`);
    assert.ok(!('phase' in R), 'no phase key');
    for (const phase of [-0.01, 0.004]) {
      const Rp = planTiming(clip, { ...base, phase });
      assert.equal(Rp.phase, phase);
      assert.ok(Math.abs(Rp.T - Math.max(0.03, T - phase)) < 1e-12, `${clip} T ${T} phase ${phase}: ${Rp.T}`);
      assert.ok(Math.abs(retimedClipTime(Rp, Rp.T) - CONTACT_T) < 1e-9, `${clip}: the key at tContact - phase`);
      assert.ok(Math.abs(retimedAimTime(Rp, Rp.T) - CONTACT_T) < 1e-12, `${clip}: the aim's clock reads the key there`);
      // met past the key (phase > 0) or short of it
      assert.ok(Math.sign(retimedClipTime(Rp, T) - CONTACT_T) === Math.sign(phase), `${clip} T ${T} phase ${phase}`);
    }
  }
});

test('planTiming\'s speed: the bat\'s middle at the key at that speed (m/s at the player\'s size) instead of the stroke\'s own', () => {
  const a = newBatFrame(), b = newBatFrame();
  for (const clip of STROKES) for (const [speed, scale] of [[14, 1], [24, 1.08]]) {
    const T = 0.2, rate = CONTACT_T / T, R = planTiming(clip, { t0: 0, tContact: T, rate, scale, speed });
    assert.equal(R.V, speed / scale);
    const s = new BatSweep({ clip, t0: 0, rate, aim: null, x: 0, z: 0, yaw: 0, scale, missed: false, body: 'fielder', retime: R });
    s.at(T - 1e-5, a); s.at(T + 1e-5, b);
    const v = dist(b.sweet, a.sweet) / 2e-5;
    // an early-enough swing (0.2 s) is at its planned speed at contact (vc = V), to the clip path's sampling
    assert.ok(Math.abs(R.vc - R.V) < 1e-9, `${clip}: ${R.vc}`);
    assert.ok(Math.abs(v - speed) < 0.04 * speed, `${clip} ${speed} m/s at scale ${scale}: ${v.toFixed(2)}`);
  }
});

// -------------------------------------------------------------------------------------------------------- the yaw

test('yawBat turns the bat about a vertical axis: + towards the off side, heights and lengths kept', () => {
  const bat = { H: [0.2, 1.1, 0.1], T: [1.0, 0.3, 0.4], F: [0.6, 0, 0.8] }, piv = [0.3, -0.2], ang = 0.3;
  const b = cloneBat(bat);
  yawBat(b, ang, piv);
  const c = Math.cos(ang), s = Math.sin(ang);
  for (const k of ['H', 'T']) {
    const x = bat[k][0] - piv[0], z = bat[k][2] - piv[1];
    assert.ok(Math.abs(b[k][0] - (piv[0] + x * c - z * s)) < 1e-15 && Math.abs(b[k][2] - (piv[1] + x * s + z * c)) < 1e-15, k);
    assert.equal(b[k][1], bat[k][1], `${k}: height kept`);
  }
  assert.ok(Math.abs(b.F[0] - (0.6 * c - 0.8 * s)) < 1e-15 && Math.abs(b.F[2] - (0.6 * s + 0.8 * c)) < 1e-15, 'the face turns, not about the pivot');
  assert.ok(Math.abs(dist(b.H, b.T) - dist(bat.H, bat.T)) < 1e-12, 'length kept');
  // + towards the off side: a bat pointing down the pitch (+x) turns towards +z
  const p = { H: [0, 1, 0], T: [1, 1, 0], F: [1, 0, 0] };
  yawBat(p, 0.1);
  assert.ok(p.T[2] > 0 && p.F[2] > 0);
  // about the root's origin by default
  const q = cloneBat(bat), r = cloneBat(bat);
  yawBat(q, ang); yawBat(r, ang, [0, 0]);
  assert.deepEqual(q, r);
});

test('an aim\'s yaw: none or 0 changes nothing; at the aim\'s peak the bat is turned by it, its velocity with it', () => {
  const sigma = 0.085, base = { d: [0, 0, 0], t: CONTACT_T, sigma, miss: null, missT: 0 };
  for (const clip of STROKES) {
    const c = getClip(clip), p0 = emptyPose(), p1 = emptyPose(), p2 = emptyPose();
    for (const t of [0.15, CONTACT_T, 0.26]) {
      c.sample(t, p0); c.sample(t, p1);
      aimBat({ ...base, clip, d: [0.05, -0.02, 0.1], twist: 0.1 }, p0, t);
      aimBat({ ...base, clip, d: [0.05, -0.02, 0.1], twist: 0.1, yaw: 0, pivot: [1, 1] }, p1, t);
      assert.deepEqual(p1, p0, `${clip} ${t}: yaw 0`);
    }
    // at the peak (ta = aim.t), with no shift: exactly the unaimed bat turned by yaw about the pivot
    const yaw = 0.2, pivot = [0.1, -0.05];
    c.sample(CONTACT_T, p0); c.sample(CONTACT_T, p1);
    aimBat({ ...base, clip }, p0, CONTACT_T);
    aimBat({ ...base, clip, yaw, pivot }, p1, CONTACT_T);
    const want = cloneBat(p0.bat);
    yawBat(want, yaw, pivot);
    assert.deepEqual(cloneBat(p1.bat), want, `${clip}: turned at the peak`);
    // the velocity: the Gaussian is flat at its peak, so the turned bat moves as the unturned one, turned
    const h = 1e-5, vel = (yawed, k) => {
      c.sample(CONTACT_T - h, p1); c.sample(CONTACT_T + h, p2);
      const a = { ...base, clip, ...(yawed ? { yaw, pivot } : {}) };
      aimBat(a, p1, CONTACT_T - h); aimBat(a, p2, CONTACT_T + h);
      return [0, 1, 2].map(i => (p2.bat[k][i] - p1.bat[k][i]) / (2 * h));
    };
    for (const k of ['H', 'T']) {
      const v0 = vel(false, k), v1 = vel(true, k), turned = { H: v0.slice(), T: [0, 0, 0], F: [0, 0, 0] };
      yawBat(turned, yaw);   // a direction: about the origin
      assert.ok(dist(v1, turned.H) < 1e-6 * (1 + Math.hypot(...v0)), `${clip} ${k}: ${v1} vs ${turned.H}`);
      assert.ok(Math.abs(v1[1] - v0[1]) < 1e-6 * (1 + Math.abs(v0[1])), `${clip} ${k}: vertical speed kept`);
    }
    // faded with the aim: well off its peak, next to nothing; the beaten clip after a miss is not turned
    c.sample(0.8, p0); c.sample(0.8, p1);
    aimBat({ ...base, clip }, p0, 0.8); aimBat({ ...base, clip, yaw, pivot }, p1, 0.8);
    assert.ok(dist(p1.bat.T, p0.bat.T) < 1e-9, `${clip}: faded (${dist(p1.bat.T, p0.bat.T)})`);
    const beaten = BEATEN_OF[clip] || 'beatenBack', q0 = emptyPose(), q1 = emptyPose();
    getClip(beaten).sample(0.1, q0); getClip(beaten).sample(0.1, q1);
    aimBat({ ...base, clip }, q0, 0.1, beaten); aimBat({ ...base, clip, yaw, pivot }, q1, 0.1, beaten);
    assert.deepEqual(q1, q0, `${clip}: beaten`);
  }
});

// ------------------------------------------------------------------------------------------------------ the sweep

test('BatSweep: the new options at their defaults are the old calls; an aim solved turned, or off the key, still reaches the ball', () => {
  const sweep = new BatSweep(), f = newBatFrame(), g = newBatFrame();
  for (const clip of STROKES) {
    const nat = sweep.batAt(clip, CONTACT_T, f, null, null);
    const ball = [nat.sweet[0] + 0.05 + nat.z[0] * 0.05, nat.sweet[1] - 0.04 + nat.z[1] * 0.05, nat.sweet[2] + 0.08 + nat.z[2] * 0.05];
    for (const opts of [{}, { measure: true }, { measure: true, twist: 0.2, passes: 6 }]) {
      const a = sweep.solveAim(clip, ball, opts), b = sweep.solveAim(clip, ball, { ...opts, ct: CONTACT_T, at: CONTACT_T, yaw: 0, pivot: null });
      assert.deepEqual(b, a, `${clip} ${JSON.stringify(opts)}`);
      assert.deepEqual(sweep.batAt(clip, CONTACT_T, g, a, null, CONTACT_T), sweep.batAt(clip, CONTACT_T, f, a, null), `${clip}: batAt's ta`);
    }
    const plain = sweep.solveAim(clip, ball, { measure: true, passes: 6 });
    const yawed = sweep.solveAim(clip, ball, { measure: true, passes: 6, yaw: 0.1, pivot: [0.2, 0.1] });
    assert.equal(yawed.yaw, 0.1);
    assert.deepEqual(yawed.pivot, [0.2, 0.1]);
    const res = a => Math.hypot(...a.residual);
    assert.ok(res(yawed) < Math.max(0.02, 1.5 * res(plain)), `${clip}: turned ${(res(yawed) * 1000).toFixed(1)} mm (${(res(plain) * 1000).toFixed(1)} unturned)`);
    // off the key: the ball met at clip time ct, the aim full there (aim.t = at)
    const ct = CONTACT_T + 0.012, at = CONTACT_T + 0.006, off = sweep.solveAim(clip, ball, { measure: true, passes: 6, ct, at });
    assert.equal(off.t, at);
    assert.ok(res(off) < 0.03, `${clip}: off the key ${(res(off) * 1000).toFixed(1)} mm`);
  }
});

test('the reach sphere holds the bat through a swing turned about an axis off the hips', () => {
  const f = newBatFrame();
  for (const clip of STROKES) {
    const base = { clip, t0: 0, rate: 1.4, x: 21, z: 0.4, yaw: Math.PI / 2, scale: 1.05, missed: false, body: 'fielder' };
    const aim = { clip, d: [0.1, -0.05, 0.2], t: CONTACT_T, sigma: 0.085, miss: null, missT: 0 };
    const s0 = new BatSweep({ ...base, aim }), r0 = s0.reachSphere().r;
    const s = new BatSweep({ ...base, aim: { ...aim, yaw: 0.9, pivot: [0.5, -0.4] } }), S = s.reachSphere();
    assert.ok(Math.abs(S.r - r0 - 2 * Math.hypot(0.5, 0.4) * Math.sin(0.45) * 1.05) < 1e-12, `${clip}: the chord added`);
    // the turn is at its full at contact (the aim's peak), so a big one must stay inside too
    let worst = -Infinity;
    for (let t = 0; t < 1.6; t += 0.004) {
      const b = s.at(t, f);
      if (!b) continue;
      worst = Math.max(worst, dist(b.H, S.c) - S.r, dist(b.T, S.c) - S.r);
    }
    assert.ok(worst < 0, `${clip}: ${worst.toFixed(3)} m outside`);
    // about the hips' own axis (no pivot) nothing is added
    assert.equal(new BatSweep({ ...base, aim: { ...aim, yaw: 0.9 } }).reachSphere().r, r0);
  }
});

// ---------------------------------------------------------------------------------------- the launch end to end

const CASES = [['pace', 'straightDrive', 0, 1003], ['pace', 'coverDrive', -0.05, 1002], ['pace', 'pull', 0, 1001], ['spin', 'sweep', 0, 1002], ['pace', 'flick', 0, 1001], ['spin', 'defend-front', 0, 1001]];
function play(L, [kind, name, err, seed]) {
  let sim = null;
  const record = userBall({ seed, kind, input: input(name), err, guard: 0, launcher: L, inspect: s => { sim = s; } });
  return { record, sim, d: sim.physical?.decision ?? null };
}
const none = new PhysicalLaunch().warm();

test('a launcher with no intent, one that gives none, and one that asks for nothing decide the same', () => {
  const others = [() => null, () => ({}), () => ({ phase: 0, speed: null, yaw: 0, pivot: [0.3, 0.1], twist: 0 })].map(intent => new PhysicalLaunch({ intent }).warm());
  for (const c of CASES) {
    const want = play(none, c);
    for (const L of others) {
      const got = play(L, c);
      assert.deepEqual(withoutMs(got.d), withoutMs(want.d), c.join(' '));
      assert.ok(!('intent' in got.d));
      assert.deepEqual(withoutMs(got.record), withoutMs(want.record), c.join(' '));
    }
  }
});

test('an intent reaches the swing: its phase, speed, yaw and twist each met at the sim\'s contact', () => {
  const c = CASES[0], base = play(none, c);
  assert.equal(base.d.eligible, true);
  const run = intent => play(new PhysicalLaunch({ intent: () => intent }).warm(), c);
  const ok = (r, label) => {
    assert.equal(r.d.eligible, true, `${label}: ${r.d.why}`);
    assert.ok(Math.abs(r.d.contact.dtMs) <= GATE.dtMs && r.d.residualMm <= GATE.residualMm, label);
    assert.equal(r.record.used?.[0], 1, `${label}: the physical launch used`);
  };
  // the phase: the key reached before (or after) the sim's contact, the aim full at contact, the moment unchanged
  for (const phase of [0.004, -0.004]) {
    const r = run({ phase }), R = r.d.spec.retime, tc = r.sim.shot.contact.t;
    ok(r, `phase ${phase}`);
    assert.deepEqual(r.d.intent, { phase, speed: null, yaw: 0, pivot: null, twist: 0 });
    assert.equal(R.phase, phase);
    assert.equal(r.d.aim.t, retimedAimTime(R, tc - r.d.spec.t0));
    assert.equal(r.sim.shot.contact.t, base.sim.shot.contact.t, 'the sim\'s contact time is its own');
  }
  // a straight bat met past the bottom of its arc sends the ball higher, short of it lower (E1)
  assert.ok(run({ phase: 0.004 }).d.launch.elev > base.d.launch.elev && run({ phase: -0.004 }).d.launch.elev < base.d.launch.elev);
  // the speed: slower bat, slower ball (P3D-D2: the aimed middle at contact at that speed; tests/aimedSpeed.test.js)
  const slow = run({ speed: 16 });
  ok(slow, 'speed');
  assert.equal(slow.d.speed.requested, 16);
  assert.ok(slow.d.speed.reached && Math.abs(slow.d.speed.aimed / 16 - 1) <= 0.01, JSON.stringify(slow.d.speed));
  assert.ok(slow.d.launch.speed < base.d.launch.speed);
  // the yaw, about the stance or an axis off it: drawn (the view's aim carries it), met, the ball sent further off
  for (const pivot of [null, [0.3, 0.1]]) {
    const r = run({ yaw: 0.05, pivot });
    ok(r, `yaw ${pivot}`);
    assert.equal(r.d.aim.yaw, 0.05);
    assert.deepEqual(r.d.aim.pivot, pivot ?? undefined);
    assert.equal(r.d.spec.aim, r.d.aim, 'the swing searched is the one the view draws');
    assert.ok(r.d.launch.dir > base.d.launch.dir, `${r.d.launch.dir} vs ${base.d.launch.dir}`);
  }
  // the twist: where the face correction starts
  const tw = run({ twist: 0.1 });
  ok(tw, 'twist');
  assert.equal(tw.d.aim.twist, 0.1);
  assert.notEqual(tw.d.launch.dir, base.d.launch.dir);
});

test('an intent that is not valid is turned away: the view aims itself and the ball is legacy\'s', () => {
  for (const intent of [() => ({ phase: NaN }), () => ({ yaw: 2 }), () => ({ speed: 'fast' })]) {
    const L = new PhysicalLaunch({ intent }).warm();
    for (const c of CASES) {
      const r = play(L, c), legacy = play(null, c);
      assert.match(r.d.why, /^bad intent: contact intent/, c.join(' '));
      assert.equal(r.d.eligible, false);
      assert.equal(r.d.aim, null);
      assert.ok(!('intent' in r.d));
      assert.equal(r.record.used?.[0] ?? 0, 0, 'the legacy launch');
      assert.deepEqual(withoutPhysical(r.record), withoutPhysical(legacy.record), c.join(' '));
    }
  }
});

test('planAim with the intent\'s options at their defaults is P3C\'s aim', () => {
  const sweep = new BatSweep();
  for (const c of CASES) {
    const { sim, d } = play(none, c);
    if (!d.aim || !d.spec) continue;
    const spec = { ...d.spec, aim: null }, o = sim.shot.outcome, args = { sweep, shot: spec, outcome: o, path: sim.plan.path, tRelease: sim.tRelease, tContact: sim.shot.contact.t, shape: 'model' };
    sweep.setShot(spec);
    const a = planAim(args);
    sweep.setShot(spec);
    const b = planAim({ ...args, ct: CONTACT_T, at: CONTACT_T, yaw: 0, pivot: null, twist0: 0 });
    // (the target, a closure, compared by what it gives)
    const { local: la, ...ra } = a, { local: lb, ...rb } = b;
    assert.deepEqual(rb, ra, c.join(' '));
    for (const along of [0.4, 0.62]) assert.deepEqual(lb(along, [0, -1, 0], [0, 0, 1]), la(along, [0, -1, 0], [0, 0, 1]));
  }
});

test('the game makes one intent only, in physical mode: the view\'s launcher asks for its strokes\' own speeds; legacy stays the default', () => {
  // P3D-D2: MatchView's physical launcher is built with GAME_INTENT (every hit at its stroke's own speed), nothing else;
  // P3D faces: with the cover drive's, flick's and pull's faces anchored (faces: 'anchored')
  const view = readFileSync(new URL('../src/scene/MatchView.js', import.meta.url), 'utf8');
  const built = view.match(/new PL\.PhysicalLaunch\(([^)]*)\)/g);
  assert.ok(built?.length === 1 && /intent: PL\.GAME_INTENT, faces: 'anchored' \}/.test(built[0]), String(built));
  assert.ok(/mode === 'physical' \? import\('\.\.\/game\/PhysicalLaunch\.js'\)/.test(view), 'the launcher is loaded in physical mode only');
  const src = ['DeliverySim', 'MatchSim', 'ContactMode', 'ContactShadow', 'GameManager', 'MatchController', 'NetsController'].map(n => readFileSync(new URL(`../src/game/${n}.js`, import.meta.url), 'utf8')).join('\n');
  assert.ok(!/ContactIntent|intent\s*:/.test(src), 'no intent anywhere the game builds or runs a launcher');
  // a delivery without a launcher has no physical state at all (legacy, the default)
  const r = play(null, CASES[0]);
  assert.equal(r.sim.physical ?? null, null);
});
