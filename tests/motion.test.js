import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnToward, shotClipTime } from '../src/scene/Motion.js';
import { ellipseDepth, clearTurn } from '../src/scene/BatGuard.js';
import { CONTACT_T } from '../src/scene/Animations.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

test('a batter turns the short way round, the same at 30, 60 and 144 fps', () => {
  // 1/6 s is a whole number of frames at each rate (5, 10, 24)
  const run = (fps, from, to) => { let a = from; for (let i = 0; i < fps / 6; i++) a = turnToward(a, to, 1 / fps, 0.07); return a; };
  for (const fps of [30, 60, 144]) near(run(fps, 0.3, 2.4), run(60, 0.3, 2.4), 1e-9, `${fps} fps`);
  // from just short of +pi to just past -pi: a small turn up through pi, not most of a circle back
  let a = 3.0, max = 3.0;
  const wrap = x => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  for (let i = 0; i < 120; i++) {
    a = turnToward(a, -3.0, 1 / 60, 0.07);
    if (a !== -3.0) { assert.ok(a >= 3.0, `turns up through pi (${a})`); max = Math.max(max, a); }
  }
  assert.ok(max > Math.PI && max < 2 * Math.PI - 3.0 + 1e-6, `went the short way (${max})`);
  assert.ok(Math.abs(wrap(a) - wrap(-3.0)) < 1e-9, 'ends facing the target');
  assert.equal(turnToward(1, 1 + 1e-7, 1 / 60, 0.07), 1 + 1e-7, 'snaps the last hair');
  assert.equal(turnToward(1, 2, 0, 0.07), 1, 'dt 0 changes nothing');
});

test('shot clip time: exact up to contact, then a natural pace, continuous and never backwards', () => {
  for (const rate of [0.4, 0.9, 1, 1.6, 3.2]) {
    const e0 = CONTACT_T / rate;
    for (let e = 0; e <= e0; e += e0 / 20) near(shotClipTime(e, rate, CONTACT_T), e * rate, 1e-12, `rate ${rate} before contact`);
    let last = -1, lastE = 0;
    for (let e = 0; e <= e0 + 3; e += 0.002) {
      const ct = shotClipTime(e, rate, CONTACT_T);
      assert.ok(ct >= last, `rate ${rate}: never runs backwards`);
      if (last >= 0) assert.ok(ct - last <= Math.max(rate, 1.5) * (e - lastE) + 1e-9, `rate ${rate}: no jump`);
      last = ct; lastE = e;
    }
    // well after contact it runs at the rate clamped into [0.9, 1.5]
    const pace = Math.min(1.5, Math.max(0.9, rate));
    const slope = (shotClipTime(e0 + 2.01, rate, CONTACT_T) - shotClipTime(e0 + 2, rate, CONTACT_T)) / 0.01;
    near(slope, pace, 1e-6, `rate ${rate}: follow-through pace`);
  }
});

test('the bat guard: how deep a point is in an ellipse, and which way is out', () => {
  assert.equal(ellipseDepth(0.3, 0, 0.17, 0.13).depth, 0, 'outside');
  assert.equal(ellipseDepth(0.17, 0, 0.17, 0.13).depth, 0, 'on the edge');
  // a circle: exactly the distance to the edge, straight out from the centre
  const c = ellipseDepth(0.06, 0.08, 0.2, 0.2);
  near(c.depth, 0.1, 1e-12, 'circle depth');
  near(c.nx, 0.6, 1e-12, 'circle normal x'); near(c.nz, 0.8, 1e-12, 'circle normal z');
  // the centre line: out the front by the smaller half-axis
  const z = ellipseDepth(0, 0, 0.17, 0.13);
  assert.deepEqual([z.depth, z.nx, z.nz], [0.13, 0, 1]);
  // an ellipse, near its edge: stepping out by the depth along the normal lands on the edge (first order)
  for (const [ox, oz] of [[0.15, 0.02], [0.05, 0.11], [-0.12, -0.06]]) {
    const e = ellipseDepth(ox, oz, 0.17, 0.13);
    assert.ok(e.depth > 0, 'inside');
    assert.ok(e.nx * ox + e.nz * oz > 0, 'normal points outwards');
    const f = Math.hypot((ox + e.nx * e.depth) / 0.17, (oz + e.nz * e.depth) / 0.13);
    near(f, 1, 0.03, `(${ox}, ${oz}) stepped out onto the edge`);
  }
});

test('the bat guard turns just enough to clear, never along the bat, never too far at once', () => {
  assert.equal(clearTurn(0, 0.5), 0, 'nothing to clear');
  assert.equal(clearTurn(0.05, 0.01), 0, 'the way out is along the bat: turning cannot help');
  for (const [depth, rn] of [[0.02, 0.4], [0.05, 0.6], [0.1, 0.3]]) {
    const ang = clearTurn(depth, rn);
    assert.ok(ang * rn >= depth, 'the point moves out at least the depth');
    assert.ok(ang * rn <= depth * 1.05 + 0.0041, 'and hardly more');
  }
  assert.equal(clearTurn(1, 0.5), 0.5, 'capped per step');
});
