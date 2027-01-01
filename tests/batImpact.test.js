// BatImpact (P3B): the ball off a free rigid bat, an impulse along the normal with restitution, no friction, no spin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batImpact, effectiveMass, restitution, launchAngles, newImpact, BAT_BODY, BALL_MASS, RESTITUTION, IMPACT_LIMITS } from '../src/game/BatImpact.js';
import { launchVelocity } from '../src/game/BallPhysics.js';
import { BAT_LEN, SWEET } from '../src/game/BatGeometry.js';

const COM_Y = -(BAT_LEN - BAT_BODY.comFromToe);   // the centre of mass in bat space (the handle top at 0)
const FACE = [0, 0, 1];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** A contact like BatContact's: the face towards the bowler (n = -z), the ball coming on at ballV, the bat at batV. */
function contact({ ballV = [0, -2, 30], batV = [0, 1, -12], n = [0, 0, -1], local = [0, -SWEET, 0.02], nLocal = FACE } = {}) {
  return { n, ballV, batV, local, nLocal };
}

test('effective mass: the whole bat at its centre of mass, a little less at the middle, far less at the toe or an edge', () => {
  assert.ok(Math.abs(effectiveMass([0, COM_Y, 0], FACE) - BAT_BODY.mass) < 1e-12, 'at the centre of mass, along the face normal');
  const middle = effectiveMass([0, -SWEET, 0], FACE);
  assert.ok(middle > 0.9 && middle < 1.0, `the middle: ${middle.toFixed(3)} kg`);
  const toe = effectiveMass([0, -0.8, 0], FACE);
  assert.ok(toe < 0.5, `the toe: ${toe.toFixed(3)} kg`);
  // across the blade, toward an edge: the bat twists about its long axis (small inertia)
  let last = middle;
  for (const x of [0.01, 0.02, 0.03, 0.04, 0.05]) {
    const m = effectiveMass([x, -SWEET, 0], FACE);
    assert.ok(m < last, `falls off toward the edge (x ${x}: ${m.toFixed(3)})`);
    last = m;
  }
  assert.ok(last < 0.4, `near the edge: ${last.toFixed(3)} kg`);
  // the same point on a bigger (scaled) bat is further from the centre of mass: less effective mass
  assert.ok(effectiveMass([0, -SWEET, 0], FACE, 1.1) < middle);
  assert.ok(Math.abs(effectiveMass([0, COM_Y, 0], FACE, 1.1) - BAT_BODY.mass) < 1e-12, 'the centre of mass stays the whole bat at any scale');
  // a push along the blade's own length through its axis does not turn it
  assert.ok(Math.abs(effectiveMass([0, -SWEET, 0], [0, 1, 0]) - BAT_BODY.mass) < 1e-12);
});

test('restitution falls with the approach speed, within its limits, either sign', () => {
  assert.equal(restitution(0), RESTITUTION.max);
  assert.ok(Math.abs(restitution(-20) - (RESTITUTION.e0 - 20 * RESTITUTION.slope)) < 1e-12);
  assert.equal(restitution(-20), restitution(20));
  assert.equal(restitution(-200), RESTITUTION.min);
  for (let v = 0; v < 100; v += 5) assert.ok(restitution(-v - 5) <= restitution(-v));
});

test('the impulse: the ball leaves the recoiling bat at -e times its approach speed, momentum kept, no friction', () => {
  for (const c of [
    contact(),
    contact({ ballV: [1.5, -3, 38], batV: [4, 2, -18], n: [0.2, 0.1, -0.97], local: [0.01, -0.55, 0.02], nLocal: [0.05, 0.1, 0.99] }),
    contact({ ballV: [-0.5, 1, 22], batV: [-6, 0.5, -8], n: [-0.3, 0.05, -0.95], local: [-0.02, -0.7, 0.02], nLocal: [-0.1, 0, 0.99] }),
  ]) {
    const len = Math.hypot(...c.n); c.n = c.n.map(x => x / len);
    const ln = Math.hypot(...c.nLocal); c.nLocal = c.nLocal.map(x => x / ln);
    const out = batImpact(c, 1);
    assert.ok(out.ok, out.why);
    const m = BALL_MASS, M = out.mEff;
    const vn = dot(sub(c.ballV, c.batV), c.n);
    assert.ok(vn < 0, 'approaching');
    assert.ok(Math.abs(out.vn - vn) < 1e-12);
    assert.ok(Math.abs(out.e - restitution(vn)) < 1e-12);
    // the bat's contact point recoils by J / M_eff along n (what the effective mass means)
    const batAfter = c.batV.map((x, i) => x - (out.J / M) * c.n[i]);
    const sepRecoil = dot(sub(out.v, batAfter), c.n);
    assert.ok(Math.abs(sepRecoil + out.e * vn) < 1e-9, `relative normal velocity after = -e vn (${sepRecoil} vs ${-out.e * vn})`);
    // momentum along n: the ball gains J, the bat loses J
    const dpBall = m * (dot(out.v, c.n) - dot(c.ballV, c.n));
    assert.ok(Math.abs(dpBall - out.J) < 1e-9);
    // frictionless: the change is all along n
    const dv = sub(out.v, c.ballV), along = dot(dv, c.n);
    assert.ok(Math.hypot(...sub(dv, c.n.map(x => x * along))) < 1e-9, 'tangential velocity unchanged');
    // energy: the impact loses 1/2 mu vn^2 (1 - e^2), never gains (mu the reduced mass)
    const mu = 1 / (1 / m + 1 / M);
    const keBallBefore = 0.5 * m * dot(c.ballV, c.ballV), keBallAfter = 0.5 * m * dot(out.v, out.v);
    const keBatBefore = 0.5 * M * dot(c.batV, c.n) ** 2, keBatAfter = 0.5 * M * dot(batAfter, c.n) ** 2;
    const tangential = 0.5 * m * (dot(c.ballV, c.ballV) - dot(c.ballV, c.n) ** 2);
    const lost = (keBallBefore - tangential + keBatBefore) - (keBallAfter - tangential + keBatAfter);
    assert.ok(Math.abs(lost - 0.5 * mu * vn * vn * (1 - out.e * out.e)) < 1e-9, 'energy lost');
    assert.ok(lost >= 0);
    // and it leaves the drawn (non-recoiling) bat too: the separation reported
    assert.ok(Math.abs(out.separation - dot(sub(out.v, c.batV), c.n)) < 1e-12);
    assert.ok(out.separation > 0, `separates from the drawn bat (${out.separation.toFixed(2)} m/s)`);
    assert.ok(Math.abs(out.speed - Math.hypot(...out.v)) < 1e-12);
  }
});

test('a light contact point (the edge of the toe) at speed may not separate from the drawn bat: reported, not hidden', () => {
  const out = batImpact(contact({ ballV: [0, 0, 20], batV: [0, 0, -30], local: [0.055, -0.83, 0.02] }), 1.05);
  assert.ok(out.ok);
  assert.ok(out.mEff < 0.3, `mEff ${out.mEff}`);
  assert.ok(out.separation < 0.5, `separation ${out.separation.toFixed(3)} m/s (the gate refuses this)`);
});

test('high-speed impacts stay finite and are refused past the limit', () => {
  // 45 m/s ball into a 40 m/s bat at the middle: about 57 m/s out, over the limit (45 m/s)
  const fast = batImpact(contact({ ballV: [0, 0, 45], batV: [0, 0, -40], local: [0, -SWEET, 0.02] }), 1);
  assert.equal(fast.ok, false);
  assert.equal(fast.why, 'too fast');
  assert.ok(fast.v.every(Number.isFinite) && fast.speed > IMPACT_LIMITS.maxSpeed);
  assert.equal(IMPACT_LIMITS.maxSpeed, 45);
  for (let s = 10; s <= 300; s += 10) {
    const o = batImpact(contact({ ballV: [0, 0, s], batV: [0, 0, -s / 2] }), 1);
    assert.ok(o.v.every(Number.isFinite) && Number.isFinite(o.speed) && Number.isFinite(o.e) && Number.isFinite(o.mEff));
    assert.ok(o.ok === o.speed <= IMPACT_LIMITS.maxSpeed, `${s} m/s: ${o.why}`);
    assert.ok(o.e >= RESTITUTION.min && o.e <= RESTITUTION.max);
  }
});

test('not finite and not approaching are refused', () => {
  for (const bad of [
    contact({ ballV: [NaN, 0, 30] }), contact({ batV: [0, Infinity, -10] }), contact({ n: [0, NaN, -1] }),
    contact({ local: [NaN, -0.6, 0] }), contact({ nLocal: [0, 0, Infinity] }),
  ]) {
    const o = batImpact(bad, 1);
    assert.equal(o.ok, false);
    assert.equal(o.why, 'not finite', JSON.stringify(bad));
  }
  const away = batImpact(contact({ ballV: [0, 0, -5], batV: [0, 0, 0] }), 1);
  assert.equal(away.ok, false);
  assert.equal(away.why, 'not approaching');
  const brush = batImpact(contact({ ballV: [0, 0, 10], batV: [0, 0, 9.5] }), 1);
  assert.equal(brush.why, 'not approaching', 'under 1 m/s along the normal is not an impact');
});

test('the result object is reused (no allocation per impact)', () => {
  const out = newImpact(), v = out.v;
  assert.equal(batImpact(contact(), 1, out), out);
  assert.equal(out.v, v);
  const first = out.v.slice();
  batImpact(contact({ ballV: [0, 0, 25] }), 1, out);
  assert.equal(out.v, v);
  assert.notDeepEqual(out.v, first);
  // a refusal clears ok and why from the last call
  batImpact(contact({ ballV: [0, 0, -5], batV: [0, 0, 0] }), 1, out);
  assert.equal(out.ok, false);
  batImpact(contact(), 1, out);
  assert.equal(out.ok, true);
  assert.equal(out.why, null);
});

test('launchAngles inverts the legacy launch convention', () => {
  for (const [speed, dir, elev] of [[20, 0, 5], [25, 100, 12], [18, -135, -4], [30, 179, 40], [12, -60, 0]]) {
    const v = launchVelocity(speed, dir, elev), a = launchAngles([v.x, v.y, v.z]);
    assert.ok(Math.abs(a.speed - speed) < 1e-9 && Math.abs(a.dir - dir) < 1e-9 && Math.abs(a.elev - elev) < 1e-9, `${speed} ${dir} ${elev}`);
  }
  assert.deepEqual(launchAngles([0, 0, 0]), { speed: 0, dir: 0, elev: 0 });
});
