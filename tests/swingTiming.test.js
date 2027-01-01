// P3C: the physical launch's strokes re-timed (SwingTiming.planTiming, Motion.retimedClipTime): the same poses in the
// same order, the bat's middle fastest at contact (at the stroke's contact speed, early, on time or late) and slowing
// after it; the moment of contact unchanged; nothing re-timed outside the physical launch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTiming, clipPath, RETIME } from '../src/game/SwingTiming.js';
import { retimedClipTime, retimedAimTime, tauAtLength, shotClipTime } from '../src/scene/Motion.js';
import { BatSweep, newBatFrame } from '../src/game/BatSweep.js';
import { CONTACT_T } from '../src/scene/Animations.js';
import { SHOTS } from '../src/game/ShotModel.js';

const CLIPS = Object.keys(RETIME.clips);
// press to contact (sim s): a shot played very late, late, on time (the AI's 0.2 s lead at 0.72 and a human's at
// 0.6 .. 0.82), early and very early
const TS = [0.076, 0.094, 0.12, 0.144, 0.164, 0.186, 0.25];
const a = newBatFrame(), b = newBatFrame();
function sweepFor(clip, T, scale = 1) {
  const rate = CONTACT_T / T, retime = planTiming(clip, { t0: 0, tContact: T, rate, scale });
  return { retime, s: new BatSweep({ clip, t0: 0, rate, aim: null, x: 0, z: 0, yaw: 0, scale, missed: false, body: 'fielder', retime }) };
}
/** The bat's middle's speed (m/s, delivery frame) at sim time t: central difference 1e-5 s either side. */
function speed(s, t) {
  s.at(t - 1e-5, a); s.at(t + 1e-5, b);
  return Math.hypot(b.sweet[0] - a.sweet[0], b.sweet[1] - a.sweet[1], b.sweet[2] - a.sweet[2]) / 2e-5;
}

test('only the strokes are re-timed: blocks and the leave keep the clip rate', () => {
  for (const clip of ['shot_defend', 'shot_defendBack', 'shot_leave', 'idle']) assert.equal(planTiming(clip, { t0: 0, tContact: 0.14, rate: 1.43 }), null, clip);
  for (const clip of CLIPS) assert.ok(planTiming(clip, { t0: 0, tContact: 0.14, rate: 1.43 }), clip);
  // a swing without a re-timing is played exactly as before (the clip rate, Motion.shotClipTime)
  const s = new BatSweep({ clip: 'shot_pull', t0: 1, rate: 1.3, aim: null, x: 0, z: 0, yaw: 0, scale: 1, missed: false });
  for (const t of [1, 1.05, 1.1, 1.2, 1.6, 2.5]) assert.equal(s.clipAt(t).ct, shotClipTime(t - 1, 1.3, CONTACT_T));
});

test('each clip path is the bat middle\'s length so far, increasing, and ends its follow-through at rest', () => {
  for (const clip of CLIPS) {
    const P = clipPath(clip);
    for (let i = 1; i < P.n; i++) assert.ok(P.s[i] > P.s[i - 1], `${clip} at ${i}`);
    assert.ok(P.tauF >= 0.5 && P.tauF <= RETIME.tauMax, `${clip} tauF ${P.tauF}`);
    assert.ok(P.vF < RETIME.restSpeed, `${clip} speed at tauF ${P.vF}`);
    assert.ok(P.sC > 0.9 && P.sC < 3.5, `${clip} length to contact ${P.sC}`);
    // the inverse
    for (const t of [0.05, 0.13, 0.2, 0.31, P.tauF]) assert.ok(Math.abs(tauAtLength(P, P.s[Math.round(t / P.step)]) - t) < 1e-9, `${clip} at ${t}`);
  }
});

test('the clip time runs forward, continuously, and reaches the contact key at the sim\'s contact', () => {
  for (const clip of CLIPS) for (const T of TS) {
    const { retime: R, s } = sweepFor(clip, T), label = `${clip} T ${T}`;
    assert.ok(Math.abs(s.clipAt(T).ct - CONTACT_T) < 1e-9, `${label}: ct at contact ${s.clipAt(T).ct}`);
    assert.equal(s.clipAt(0).ct, R.tau0, `${label}: from the start (or where a late shot starts)`);
    assert.ok(R.tau0 <= RETIME.tau0Max + 1e-9, `${label}: tau0 ${R.tau0}`);
    let prev = s.clipAt(0).ct;
    for (let t = 0.001; t <= T + 2.2; t += 0.001) {
      const ct = s.clipAt(t).ct;
      assert.ok(ct >= prev - 1e-12, `${label}: backwards at ${t}`);
      // the most it moves in a ms is at the swing's start: the backlift all but still in the clip (a few mm in its
      // first 10 ms) while the bat starts at alpha of its contact speed (the lofted drive: 0.019, its own face 0.020)
      assert.ok(ct - prev < 0.025, `${label}: a jump of ${ct - prev} at ${t}`);
      prev = ct;
    }
    assert.ok(prev > 2, `${label}: on to the end of the clip (${prev})`);
  }
});

test('the bat\'s middle is at the stroke\'s contact speed when it meets the ball, early, on time or late', () => {
  for (const clip of CLIPS) {
    const V = RETIME.speedPerPower * SHOTS[RETIME.clips[clip]].power;
    for (const T of TS) {
      const { retime: R, s } = sweepFor(clip, T), label = `${clip} T ${T}`, v = speed(s, T);
      assert.ok(Math.abs(v - R.vc) < 0.04 * R.vc, `${label}: ${v.toFixed(2)} m/s at contact, planned ${R.vc.toFixed(2)}`);
      // at the stroke's own speed unless the shot left too little time even for a cut-short backswing
      if (R.tau0 < RETIME.tau0Max - 1e-9) assert.ok(Math.abs(R.vc - V) < 1e-9, `${label}: ${R.vc} against ${V}`);
      assert.ok(R.vc <= 1.35 * V, `${label}: ${R.vc.toFixed(1)} against ${V.toFixed(1)}`);
    }
    // the player's scale: the same speed in metres per second
    const big = sweepFor(clip, 0.144, 1.1);
    assert.ok(Math.abs(speed(big.s, 0.144) - V) < 0.04 * V, `${clip} at scale 1.1`);
  }
});

test('the bat is fastest at contact and slows through the follow-through (it does not catch the ball up)', () => {
  for (const clip of CLIPS) for (const T of TS) {
    const { retime: R, s } = sweepFor(clip, T), label = `${clip} T ${T}`, vc = speed(s, T);
    let before = 0;
    for (let t = Math.max(0.002, T - 0.08); t < T - 0.001; t += 0.002) before = Math.max(before, speed(s, t));
    assert.ok(before <= vc * 1.03, `${label}: ${before.toFixed(1)} m/s before contact against ${vc.toFixed(1)} at it`);
    let prev = vc;
    for (const dt of [0.01, 0.02, 0.04, 0.08]) {
      const v = speed(s, T + dt);
      assert.ok(v < prev * 1.01 && v <= vc, `${label}: ${v.toFixed(1)} m/s ${dt * 1000} ms after contact (${prev.toFixed(1)} before)`);
      prev = v;
    }
    assert.ok(speed(s, T + R.F - 0.005) < 0.5 * vc, `${label}: still at ${speed(s, T + R.F - 0.005).toFixed(1)} m/s at the end of the follow-through`);
  }
});

test('the plan\'s numbers hold together', () => {
  for (const clip of CLIPS) for (const T of TS) {
    const R = planTiming(clip, { t0: 2, tContact: 2 + T, rate: CONTACT_T / T }), label = `${clip} T ${T}`;
    assert.ok(R.hold >= 0 && R.Tsw > 0 && Math.abs(R.hold + R.Tsw - T) < 1e-12, label);
    assert.ok(R.alpha >= RETIME.alpha - 1e-12 && R.alpha <= 1, `${label}: alpha ${R.alpha}`);
    assert.ok(R.hold === 0 || R.tau0 === 0, `${label}: an early shot holds, a late one cuts its backswing, never both`);
    // the swing covers the path to contact, the follow-through the path to its end
    const u1 = R.Tsw * R.vc * (R.alpha + (1 - R.alpha) / 2);
    assert.ok(Math.abs(R.s0 + u1 - R.sC) < 1e-9, `${label}: ${R.s0 + u1} against ${R.sC}`);
    assert.ok(Math.abs(retimedClipTime(R, T + R.F) - R.tauF) < 1e-6, `${label}: at the follow-through's end`);
    assert.ok(R.F >= RETIME.minFollow - 1e-12 && R.p >= 0 && R.p <= 12, `${label}: F ${R.F} p ${R.p}`);
    assert.ok(Math.abs(retimedClipTime(R, T + R.F + 0.3) - (R.tauF + 0.3 * R.pace)) < 1e-9, `${label}: then at pace`);
  }
});

test('the aim\'s clock: the legacy swing\'s from the end of the hold, reading the contact key at contact', () => {
  for (const clip of CLIPS) for (const T of TS) {
    const R = planTiming(clip, { t0: 0, tContact: T, rate: CONTACT_T / T }), label = `${clip} T ${T}`;
    assert.ok(Math.abs(retimedAimTime(R, T) - CONTACT_T) < 1e-12, `${label}: at contact`);
    let prev = -Infinity;
    for (let e = 0; e <= T + 0.5; e += 0.001) {
      const ta = retimedAimTime(R, e);
      assert.ok(ta >= prev, `${label}: runs forward`);
      if (e <= R.hold) assert.ok(ta <= 1e-12, `${label}: held, the aim waits (no more of it than at the legacy swing's start)`);
      // no hold: exactly the legacy clip time (SwingAim.shotRate's rate)
      if (R.hold === 0) assert.ok(Math.abs(ta - shotClipTime(e, CONTACT_T / T, CONTACT_T)) < 1e-12, `${label}: the legacy clock at ${e}`);
      prev = ta;
    }
  }
});

test('an aimed re-timed swing is aimed on that clock in the sweep, and at contact is the aimed contact key', () => {
  const aimFor = clip => ({ clip, d: [0.05, -0.08, 0.06], t: CONTACT_T, sigma: 0.085, miss: null, missT: 0 });
  for (const clip of CLIPS) for (const T of [0.094, 0.144, 0.25]) {
    const rate = CONTACT_T / T, aim = aimFor(clip), label = `${clip} T ${T}`;
    const retime = planTiming(clip, { t0: 0, tContact: T, rate });
    const s = new BatSweep({ clip, t0: 0, rate, aim, x: 0, z: 0, yaw: 0, scale: 1, missed: false, body: 'fielder', retime });
    s.at(T, a);
    s.batAt(clip, CONTACT_T, b, aim, s.shot);
    assert.ok(Math.hypot(a.H[0] - b.H[0], a.H[1] - b.H[1], a.H[2] - b.H[2]) < 1e-4, `${label}: the aimed key at contact`);
    // asked by clip time alone (no sim time), the clock is the clip's: the legacy aim
    assert.equal(s.aimTime(0.13), 0.13);
    // a swing played at its clip rate (legacy, P3B) keeps the clip's clock
    const legacy = new BatSweep({ clip, t0: 0, rate, aim, x: 0, z: 0, yaw: 0, scale: 1, missed: false, body: 'fielder' });
    for (const t of [0.5 * T, T, T + 0.03]) {
      legacy.at(t, a);
      const c = legacy.clipAt(t);
      legacy.batAt(c.clip, c.ct, b, aim, legacy.shot);
      assert.deepEqual(Array.from(a.H), Array.from(b.H), `${label}: legacy at ${t}`);
    }
  }
});
