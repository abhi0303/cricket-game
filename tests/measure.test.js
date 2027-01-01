// P3D-D0: the verify tools' shared statistics and the impact-consistent target normal (scripts/verify/lib/measure.mjs),
// and the human grid's assisted-running variant (battingBaseline.userBall).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spearman, slope, histogram, bootPaired, bootUnpaired, outcomeCI, meanOf, targetNormal, angles, wrap, q } from '../scripts/verify/lib/measure.mjs';
import { batImpact, launchAngles } from '../src/game/BatImpact.js';
import { userBall } from '../scripts/battingBaseline.mjs';

test('measure: Spearman, slope, quantiles and wrap', () => {
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  assert.ok(Math.abs(spearman([1, 2, 3, 4, 5], [1, 3, 2, 5, 4]) - 0.8) < 1e-12);
  assert.ok(Number.isNaN(spearman([1, 2, 3], [5, 5, 5])), 'a constant side has no rank correlation');
  assert.ok(Number.isNaN(spearman([1, 2], [1, 2])), 'fewer than 3 pairs');
  assert.equal(spearman([1, 2, 2, 3], [1, 2, 2, 3]), 1, 'ties share their mean rank');
  assert.ok(Math.abs(slope([0, 1, 2, 3], [1, 3, 5, 7]) - 2) < 1e-12);
  assert.ok(Number.isNaN(slope([2, 2, 2], [1, 2, 3])));
  assert.equal(q([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(wrap(190), -170);
  assert.equal(wrap(-190), 170);
  assert.equal(wrap(-730), -10);
});

test('measure: histogram bins and the overflow bin', () => {
  const h = histogram([0.5, 1.9, 2, 45.9, 60, NaN, null], { from: 0, to: 46, width: 2 });
  assert.equal(h.total, 5);
  assert.equal(h.counts[0], 2);
  assert.equal(h.counts[1], 1);
  assert.equal(h.counts[h.counts.length - 1], 2, 'above the last edge goes in the last bin');
  assert.ok(Math.abs(h.pct.reduce((s, x) => s + x, 0) - 100) < 1e-9);
});

test('measure: bootstrap intervals are seeded and bracket the value', () => {
  const L = Array.from({ length: 300 }, (_, i) => ({ runs: i % 7 === 0 ? 4 : i % 3, boundary: i % 7 === 0 }));
  const P = L.map((r, i) => ({ runs: r.runs + (i % 5 === 0 ? 1 : 0), boundary: r.boundary }));
  const a = outcomeCI(L, P, { paired: true, n: 500 }), b = outcomeCI(L, P, { paired: true, n: 500 });
  assert.deepEqual(a, b, 'the same seed gives the same intervals');
  assert.ok(a.runsDiff.lo <= a.runsDiff.value && a.runsDiff.value <= a.runsDiff.hi);
  assert.ok(Math.abs(a.runsDiff.value - 0.2) < 1e-12);
  assert.ok(a.runsDiff.lo > 0, 'a difference on every fifth ball is clearly positive');
  const same = outcomeCI(L, L, { paired: true, n: 200 });
  assert.deepEqual([same.runsDiff.lo, same.runsDiff.hi, same.runsRatio.value], [0, 0, 1], 'the same balls both ways differ by nothing');
  const u = outcomeCI(L, P, { paired: false, n: 300 });
  assert.ok(u.runsRatio.lo < u.runsRatio.value && u.runsRatio.value < u.runsRatio.hi);
  assert.ok(u.runsDiff.hi - u.runsDiff.lo > a.runsDiff.hi - a.runsDiff.lo, 'unpaired intervals are wider than paired ones on the same data');
  const m = bootUnpaired([1, 2, 3], [4, 5, 6], (x, y, ia, ib) => meanOf(y, v => v, ib) - meanOf(x, v => v, ia), { n: 100 });
  assert.equal(m.value, 3);
  assert.deepEqual(bootPaired([], [], () => 0), { value: NaN, lo: NaN, hi: NaN }, 'no balls: no interval');
});

test('measure: the target normal sends the ball where asked (frictionless impact, predicted speed)', () => {
  // a ball at 30 m/s into the face of a bat swung at 20 m/s along the ball's line (delivery frame: dir 0 is -z)
  const R = { n: [0, 0, -1], ballV: [0.4, -2, 30], batV: [0, 0.5, -20], local: [0, -0.62, 0], nLocal: [0, 0, 1] };
  for (const [dir, elev] of [[0, 0], [30, 10], [-45, 5], [70, -2]]) {
    const T = targetNormal(R, 1, dir, elev);
    const I = batImpact({ ...R, n: T.n }, 1);
    assert.ok(I.ok);
    const A = launchAngles(I.v);
    assert.ok(Math.abs(wrap(A.dir - dir)) < 1 && Math.abs(A.elev - elev) < 1, `${dir}/${elev}: launched ${A.dir.toFixed(2)}/${A.elev.toFixed(2)}`);
    assert.ok(Math.abs(T.speed - I.speed) / I.speed < 0.02, 'the speed the target was built with is the one the impact gives');
  }
  // the straight target is close to the bat's own line here
  assert.ok(Math.abs(angles(targetNormal(R, 1, 0, 0).n).dir) < 2);
});

test('battingBaseline.userBall: assisted running lets the AI run for the human batter (off by default)', () => {
  const input = { name: 'straightDrive', button: 'ground', sx: 0, sy: 1 };
  let plain = null, assisted = null;
  userBall({ seed: 1001, kind: 'pace', input, err: 0, guard: 0, inspect: sim => { plain = sim.control.running; } });
  userBall({ seed: 1001, kind: 'pace', input, err: 0, guard: 0, assistRunning: true, inspect: sim => { assisted = sim.control.running; } });
  assert.equal(plain, 'skip', 'without it fastForward runs nothing');
  assert.equal(assisted, 'ai');
});
