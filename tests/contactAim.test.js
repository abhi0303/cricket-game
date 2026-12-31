// The calibrated aim (P3A, sync mode): its targets on both bats, the face's twist, what counts as a match, and the
// two strokes it was made for (the cut met clean where the legacy aim missed it, the flick on the middle where the
// legacy aim edged it), on P0 baseline balls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aimTarget, planAim, swingAim, expectedContact, contactMatches, contactLabel, EDGE_AIM, CALIBRATED } from '../src/game/ContactAim.js';
import { BatShape, BatContact, PathBall, BALL_RADIUS } from '../src/game/BatContact.js';
import { HULL_K } from '../src/game/BatHulls.js';
import { BatSweep } from '../src/game/BatSweep.js';
import { twistBat, batAcross, shotClipFor, shotRate } from '../src/game/SwingAim.js';
import { BATTER_X, STANCE_Z } from '../src/game/ShotModel.js';
import { playerScale } from '../src/scene/Rig.js';
import { SHOT_INPUTS } from '../scripts/battingBaseline.mjs';
import { shotBall } from '../scripts/verify/contactCalibration.mjs';

const shapes = { model: new BatShape('model'), builtin: new BatShape('builtin') };
const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };

test('what a contact must be to match the outcome the sim decided', () => {
  const hit = (zone, edgeSide = null, upSide = 'inside') => ({ hit: true, zone, edgeSide, upSide });
  const none = { hit: false };
  const clean = { result: 'clean' }, edge = t => ({ result: 'edge', edgeType: t });
  assert.deepEqual([clean, edge('inside'), edge('outside-thin'), edge('outside-thick'), edge('top'), edge('leading'), { result: 'miss' }, { result: 'leave' }].map(expectedContact),
    ['middle', 'edge-in', 'thin-out', 'thick-out', 'top', 'edge-out', 'none', 'none']);
  assert.ok(contactMatches(clean, hit('middle')) && contactMatches(clean, hit('face')));
  assert.ok(!contactMatches(clean, hit('thickEdge', 'inside')) && !contactMatches(clean, none) && !contactMatches(clean, hit('toe')));
  assert.ok(contactMatches(edge('inside'), hit('thinEdge', 'inside')) && contactMatches(edge('inside'), hit('thickEdge', 'inside')));
  assert.ok(!contactMatches(edge('inside'), hit('thickEdge', 'outside')));
  assert.ok(contactMatches(edge('outside-thin'), hit('thinEdge', 'outside')) && !contactMatches(edge('outside-thin'), hit('thickEdge', 'outside')));
  assert.ok(contactMatches(edge('outside-thick'), hit('thickEdge', 'outside')) && !contactMatches(edge('outside-thick'), hit('thinEdge', 'outside')));
  assert.ok(contactMatches(edge('leading'), hit('thinEdge', 'outside')) && contactMatches(edge('leading'), hit('thickEdge', 'outside')));
  assert.ok(contactMatches(edge('top'), hit('thickEdge', 'inside', 'inside')) && !contactMatches(edge('top'), hit('thickEdge', 'outside', 'inside')));
  assert.ok(contactMatches({ result: 'miss' }, none) && !contactMatches({ result: 'miss' }, hit('middle')));
  assert.deepEqual([contactLabel(none), contactLabel(hit('middle')), contactLabel(hit('thinEdge', 'outside'))], ['none', 'middle', 'thinEdge/outside']);
});

test('the twist turns the face about the bat\'s own axis, positive towards the inside edge', () => {
  const H = [0.1, 1.2, -0.3], T = [0.4, 0.4, 0.1], k = unit(H.map((v, i) => v - T[i]));
  // a face direction square to the bat
  const raw = [0.3, 0.2, 0.9], F0 = unit(raw.map((v, i) => v - k[i] * (raw[0] * k[0] + raw[1] * k[1] + raw[2] * k[2])));
  const x0 = batAcross(k, F0);
  for (const ang of [0.3, -0.7, 1.2]) {
    const bat = { H: H.slice(), T: T.slice(), F: F0.slice() };
    twistBat(bat, ang);
    assert.deepEqual([bat.H, bat.T], [H, T], 'the handle and toe stay');
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    assert.ok(Math.abs(Math.hypot(...bat.F) - 1) < 1e-12 && Math.abs(dot(bat.F, k)) < 1e-12, 'still square to the bat');
    assert.ok(Math.abs(dot(bat.F, F0) - Math.cos(ang)) < 1e-12 && Math.abs(dot(bat.F, x0) - Math.sin(ang)) < 1e-12, `turned ${ang} rad towards +x`);
  }
});

test('the hull\'s corners and the aim\'s targets: a clean hit a ball\'s radius off the face, each edge on its own edge', () => {
  for (const [name, S] of Object.entries(shapes)) {
    // a corner between two facets is on both facets' lines and on the hull
    for (const y of [-0.4, -0.55, -0.62, -0.75]) for (const deg of [5, 40, 95, 140, 172, 200, 300]) {
      const [x, z] = S.supportPoint(y, deg), K = HULL_K, k0 = Math.floor(deg / 360 * K), t0 = 2 * Math.PI * k0 / K, t1 = 2 * Math.PI * (k0 + 1) / K;
      assert.ok(Math.abs(x * Math.cos(t0) + z * Math.sin(t0) - S.support(y, k0)) < 1e-9 && Math.abs(x * Math.cos(t1) + z * Math.sin(t1) - S.support(y, (k0 + 1) % K)) < 1e-9, `${name} ${y} ${deg}`);
      assert.ok(Math.abs(S.distance(x, y, z)) < 2e-4, `${name} corner on the hull: ${S.distance(x, y, z)}`);
    }
    for (const scale of [1, 1.06]) {
      const r = BALL_RADIUS / scale;
      // clean: on the bat's centre line, one radius out from the face's surface, wherever along the blade
      const clean = aimTarget({ result: 'clean' }, name, scale);
      for (const along of [0.4, 0.62, 0.75]) {
        const [x, z] = clean(along, [0, 1, 0], [0, 0, 1]);
        assert.equal(x, 0);
        assert.ok(Math.abs(S.distance(0, -along, z) - r) < 2e-4, `${name}: the ball touches the face at ${along}`);
      }
      // edges: the ball just touching the hull, on the right side, out on the edge
      for (const [type, side] of [['inside', 1], ['outside-thick', -1], ['outside-thin', -1], ['leading', -1]]) {
        const [x, z] = aimTarget({ result: 'edge', edgeType: type }, name, scale)(0.62, [0, 1, 0], [0, 0, 1]);
        assert.ok(Math.sign(x) === side, `${name} ${type}: x ${x}`);
        assert.ok(Math.abs(S.distance(x, -0.62, z) - r) < 2e-4, `${name} ${type}: touching (${S.distance(x, -0.62, z) - r})`);
        const w = S.halfWidth(-0.62), half = side > 0 ? w.plus : w.minus;
        assert.ok(Math.abs(x) >= 0.75 * half, `${name} ${type}: out on the edge`);
      }
    }
    // a thin edge with the ball's velocity known: met close to EDGE_AIM's glancing angle
    const u = unit([-0.25, 0.1, -1]);   // coming at the face, a little across towards the outside edge
    const [x, z] = aimTarget({ result: 'edge', edgeType: 'outside-thin' }, name, 1, u)(0.62, [0, 1, 0], [0, 0, 1]);
    const n = {}; S.distance(x, -0.62, z, n);
    const deg = Math.asin(-(u[0] * n.nx + u[1] * n.ny + u[2] * n.nz)) * 180 / Math.PI;
    assert.ok(Math.abs(deg - EDGE_AIM['outside-thin'].impact) < 2, `${name}: thin edge met ${deg.toFixed(1)} deg off its surface`);
  }
  assert.equal(aimTarget({ result: 'miss' }), null);
});

/** A P0 user ball, its swing aimed one way, and what BatContact finds (worn body, 3D bat). */
function play(seed, kind, inputName, err, aimKind) {
  const input = SHOT_INPUTS.find(i => i.name === inputName), b = shotBall({ seed, kind, input, err, guard: 0 });
  const { sim, ev } = b, scale = playerScale('p_fixed', 'fielder'), sweep = new BatSweep();
  const spec = { clip: shotClipFor(ev.shotId, ev.foot, ev.stepOut), t0: ev.t, rate: shotRate(ev.shotId, ev.t, ev.tContact), aim: null,
    x: BATTER_X + sim.guard, z: STANCE_Z, yaw: Math.PI / 2, scale, missed: false, body: 'fielder' };
  sweep.setShot(spec);
  const plan = aimKind === 'calibrated' ? planAim({ sweep, shot: spec, outcome: ev.outcome, path: sim.plan.path, tRelease: sim.tRelease, tContact: ev.tContact }) : null;
  sweep.setShot(spec);
  spec.aim = swingAim(aimKind, { sweep, shot: spec, outcome: ev.outcome, path: sim.plan.path, tRelease: sim.tRelease, tContact: ev.tContact, passes: 3 });   // (the view's legacy aimShot: 3 passes)
  sweep.setShot(spec);
  const R = new BatContact({ shape: 'model' }).find(sweep, new PathBall(sim.plan.path, sim.tRelease), spec.t0, ev.tContact + 0.25);
  return { outcome: ev.outcome, R, plan, tContact: ev.tContact };
}

test('the cut: a clean hit the legacy aim misses is met on the middle, the face turned to the ball', () => {
  for (const [seed, err] of [[1026, -0.09], [1020, -0.05]]) {
    const legacy = play(seed, 'pace', 'cut', err, 'legacy'), cal = play(seed, 'pace', 'cut', err, 'calibrated');
    assert.equal(legacy.outcome.result, 'clean');
    assert.ok(!contactMatches(legacy.outcome, legacy.R), `legacy: ${contactLabel(legacy.R)}`);
    assert.ok(contactMatches(cal.outcome, cal.R) && cal.R.order === 'bat', `calibrated: ${contactLabel(cal.R)} ${cal.R.order}`);
    assert.ok(Math.abs(cal.R.t - cal.tContact) < 1e-3, `at the sim's contact: ${cal.R.t - cal.tContact}`);
    assert.ok(Math.abs(cal.plan.twist) > 0.5 && Math.abs(cal.plan.twist) <= CALIBRATED.twistMax + 1e-12, `face turned ${cal.plan.twist}`);
  }
});

test('the flick: a clean hit the legacy aim edges is met on the middle, the face square to the ball\'s line', () => {
  for (const [seed, err] of [[1007, -0.09], [1029, -0.05]]) {
    const legacy = play(seed, 'pace', 'flick', err, 'legacy'), cal = play(seed, 'pace', 'flick', err, 'calibrated');
    assert.equal(legacy.outcome.result, 'clean');
    assert.ok(legacy.R.hit && legacy.R.zone === 'thickEdge' && legacy.R.edgeSide === 'inside', `legacy: ${contactLabel(legacy.R)}`);
    assert.ok(contactMatches(cal.outcome, cal.R), `calibrated: ${contactLabel(cal.R)}`);
    assert.ok(cal.plan.along >= CALIBRATED.along[0] && cal.plan.along <= CALIBRATED.along[1]);
  }
});

test('over P0 balls the calibrated aim meets the outcome the sim decided far more often than the legacy aim', () => {
  let n = 0, legacyOk = 0, calOk = 0;
  for (const kind of ['pace', 'spin']) for (const input of SHOT_INPUTS) for (const seed of [1001, 1002, 1003]) {
    if (input.name === 'leave') continue;
    const b = shotBall({ seed, kind, input, err: 0, guard: 0 });
    if (!b || !b.ev.outcome || b.ev.outcome.result === 'miss') continue;
    n++;
    legacyOk += contactMatches(b.ev.outcome, play(seed, kind, input.name, 0, 'legacy').R);
    calOk += contactMatches(b.ev.outcome, play(seed, kind, input.name, 0, 'calibrated').R);
  }
  assert.ok(n >= 40, `${n} balls`);
  assert.ok(calOk / n >= 0.93, `calibrated ${calOk}/${n}`);
  assert.ok(calOk > legacyOk, `calibrated ${calOk} vs legacy ${legacyOk} of ${n}`);
});
