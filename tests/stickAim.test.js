// P3D-D3: the stick's direction on a physical launch. The yaw's sense (SwingAim.yawBat's), the impact law inverted
// (StickAim.solveStickYaw on BatImpact.batImpact), the stick's turn (ContactIntent.stickTurn, gameIntent); and the
// launcher: no turn is D2's decision bit for bit, the launch follows the stick, a turned swing the gate turns away keeps
// the legacy launch, nothing is drawn from the RNG, the frame rate does not matter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yawVector, turnedImpact, turnedDirection, solveStickYaw, hipsAt, STICK_FIT, STICK_REACHED_DEG } from '../src/game/StickAim.js';
import { stickTurn, gameIntent, nominalSpeedIntent, nominalSpeed, INTENT_LIMITS } from '../src/game/ContactIntent.js';
import { PhysicalLaunch, GAME_INTENT } from '../src/game/PhysicalLaunch.js';
import { batImpact, launchAngles } from '../src/game/BatImpact.js';
import { yawBat } from '../src/game/SwingAim.js';
import { SHOTS } from '../src/game/ShotModel.js';
import { getClip, emptyPose, CONTACT_T } from '../src/scene/Animations.js';
import { SHOT_INPUTS, userBall } from '../scripts/battingBaseline.mjs';

globalThis.performance ??= { now: () => Date.now() };
const SHAPES = ['model', 'builtin'];
const DEG = Math.PI / 180;
const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
const withoutMs = v => (Array.isArray(v) ? v.map(withoutMs) : v && typeof v === 'object' && !ArrayBuffer.isView(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'ms').map(([k, x]) => [k, withoutMs(x)])) : v);
const withoutPhysical = r => { const { phys, used, ...rest } = r; return rest; };
const launchers = new Map();
function launcherOf(shape, intent, name) {
  const key = `${shape}|${name}`;
  if (!launchers.has(key)) launchers.set(key, new PhysicalLaunch({ shape, intent }).warm());
  return launchers.get(key);
}
const game = shape => launcherOf(shape, GAME_INTENT, 'game');
const d2 = shape => launcherOf(shape, nominalSpeedIntent, 'd2');
/** One human-batted ball with a stick of its own: [kind, button, sx, sy, err, seed]. */
function play([kind, button, sx, sy, err, seed], launcher, hz = 60) {
  let sim = null;
  const record = userBall({ seed, kind, input: { name: `${button} ${sx} ${sy}`, button, sx, sy }, err, guard: 0, launcher, hz, inspect: s => { sim = s; } });
  return { record, sim, d: sim?.physical?.decision ?? null };
}
const named = ([kind, name, err, seed]) => { const i = SHOT_INPUTS.find(x => x.name === name); return [kind, i.button, i.sx, i.sy, err, seed]; };

// ----------------------------------------------------------------------------------------------- the yaw's sense

test('yawVector turns a vector as SwingAim.yawBat turns the bat: + towards the off side, the launch direction grows by it', () => {
  // the batter's root space (+x towards the bowler, +z off side) in the delivery frame (x off side, z towards the batter)
  const toDelivery = r => [r[2], r[1], -r[0]];
  for (const r of [[1, 0, 0], [0.3, 0.8, -0.5], [-0.2, -0.4, 0.9]]) for (const psi of [-0.7, -0.1, 0.25, 1.0]) {
    const bat = { H: r.slice(), T: [0, 0, 0], F: [0, 0, 1] };
    yawBat(bat, psi);
    const a = yawVector(toDelivery(r), psi), b = toDelivery(bat.H);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-12, `${r} ${psi}: ${a} vs ${b}`);
  }
  // straight back past the bowler, turned by psi: the launch direction is psi (degrees), off side for + psi
  for (const psi of [-0.6, 0.2, 0.9]) assert.ok(Math.abs(launchAngles(yawVector([0, 0, -1], psi)).dir - psi / DEG) < 1e-9);
});

// ----------------------------------------------------------------------------------------- the impact law, inverted

/** A real clean hit's contact (D2's swing), with its scale and launch. */
function realContact([kind, name, err, seed], shape = 'model') {
  const { d } = play(named([kind, name, err, seed]), d2(shape));
  assert.ok(d?.eligible, `${name}: a clean launched hit`);
  const c = d.contact;
  return { R: { n: c.n, ballV: c.ballV, batV: c.batV, local: c.local, nLocal: c.nLocal }, scale: d.spec.scale, launch: d.launch };
}

test('turnedImpact at no turn is the contact\'s own impact; the solve finds the yaw that launches the ball where asked', () => {
  for (const b of [['pace', 'lofted', 0, 1001], ['spin', 'sweep', 0, 1002], ['pace', 'coverDrive', 0, 1003], ['pace', 'pull', -0.025, 1006], ['pace', 'hook', -0.05, 1008]]) {
    const { R, scale, launch } = realContact(b);
    const I0 = turnedImpact(R, scale, 0), I = batImpact(R, scale);
    assert.deepEqual([...I0.v], [...I.v], `${b[1]}: no turn, the same impact`);
    assert.ok(Math.abs(turnedDirection(R, scale, 0) - launch.dir) < 1e-6, `${b[1]}: the launch's direction (rounded to 1e-6)`);
    const D0 = launch.dir;
    const none = solveStickYaw(R, scale, D0, INTENT_LIMITS.yaw);
    assert.deepEqual([none.psi, none.steps, none.why], [0, 0, null], `${b[1]}: nothing to turn`);
    for (const turn of [-40, -20, -5, 5, 20, 40]) {
      const s = solveStickYaw(R, scale, D0 + turn, INTENT_LIMITS.yaw), label = `${b[1]} turn ${turn}`;
      assert.equal(s.why, null, label);
      assert.ok(Math.abs(wrap(turnedDirection(R, scale, s.psi) - (D0 + turn))) <= STICK_FIT.tol, `${label}: ${turnedDirection(R, scale, s.psi)}`);
      assert.ok(Math.abs(s.predicted - (D0 + turn)) <= STICK_FIT.tol, label);
      assert.equal(Math.sign(s.psi), Math.sign(turn), `${label}: the swing turns the way the ball is to go`);
      // the law's own gain: a glancing mirror's, between one and two (no gain is assumed)
      const gain = turn / (s.psi / DEG);
      assert.ok(gain > 1 && gain < 2.2, `${label}: gain ${gain}`);
      assert.ok(s.steps <= STICK_FIT.steps, label);
    }
  }
});

test('the solve: held at the yaw limit when the ball cannot be turned that far; no solve without a launch; no RNG', () => {
  const { R, scale, launch } = realContact(['pace', 'lofted', 0, 1001]);
  const far = solveStickYaw(R, scale, launch.dir + 170, INTENT_LIMITS.yaw);
  assert.equal(far.why, 'limit');
  assert.equal(far.psi, INTENT_LIMITS.yaw);
  const farL = solveStickYaw(R, scale, launch.dir - 170, INTENT_LIMITS.yaw);
  assert.equal(farL.why, 'limit');
  assert.equal(farL.psi, -INTENT_LIMITS.yaw);
  // the bat going away from the ball: no impact, nothing to solve
  const away = { ...R, batV: R.ballV.map(x => x * 2) };
  assert.deepEqual(solveStickYaw(away, scale, launch.dir + 10, INTENT_LIMITS.yaw), { psi: 0, predicted: null, steps: 0, why: 'no solve' });
  // a big turn whose first step (a gain of one) lands where the law refuses the launch (too fast): halved back, then
  // solved. An AI lofted drive's contact (cpu.t20, model bat), its gain near two
  const L = { n: [-0.000333195, 0.308554014, -0.951206765], local: [-0.00060858, -0.62781889, -0.01072678], nLocal: [0, 0.008408794, 0.999964645], ballV: [0.409380348, -6.143040279, 37.146131003], batV: [-1.881708396, 6.779481715, -24.242417258] };
  const D0 = turnedDirection(L, 1.0229, 0);
  assert.equal(turnedDirection(L, 1.0229, -51 * DEG), null, 'the gain-of-one step: no launch there');
  const big = solveStickYaw(L, 1.0229, D0 - 51, INTENT_LIMITS.yaw);
  assert.equal(big.why, null);
  assert.ok(Math.abs(wrap(turnedDirection(L, 1.0229, big.psi) - (D0 - 51))) <= STICK_FIT.tol, `${big.psi / DEG}`);
  assert.ok(big.psi / DEG < -20 && big.psi / DEG > -30 && big.steps <= STICK_FIT.steps, `${big.psi / DEG} in ${big.steps}`);
  // deterministic, and Math.random is never called
  const random = Math.random;
  Math.random = () => { throw new Error('Math.random called'); };
  try {
    const a = solveStickYaw(R, scale, launch.dir + 23, INTENT_LIMITS.yaw), b = solveStickYaw(R, scale, launch.dir + 23, INTENT_LIMITS.yaw);
    assert.deepEqual(a, b);
  } finally { Math.random = random; }
});

test('the pivot: the clip\'s hips at the contact key, in root space', () => {
  const pose = emptyPose();
  for (const clip of ['shot_loftedPhys', 'shot_sweepPhys', 'shot_coverDrive', 'shot_pull']) {
    getClip(clip).sample(CONTACT_T, pose);
    assert.deepEqual(hipsAt(clip), [pose.root[0], pose.root[2]], clip);
    assert.ok(hipsAt(clip).every(Number.isFinite), clip);
  }
});

// ----------------------------------------------------------------------------------------------- the stick's turn

test('stickTurn: the sim\'s direction less the shot\'s own, wrapped; a clean hit on a re-timed stroke only', () => {
  const sim = (shotId, dirDeg, result = 'clean') => ({ shot: { shotId, dirDeg, outcome: { result } } });
  assert.equal(stickTurn(sim('lofted', 42)), 42);
  assert.equal(stickTurn(sim('sweep', -59)), 36);
  assert.equal(stickTurn(sim('coverDrive', 78.8)), 78.8 - 52);
  assert.equal(stickTurn(sim('sweep', 170)), wrap(170 + 95));   // across the back: the short way round
  assert.equal(stickTurn(sim('hook', -179)), -61);
  for (const s of [sim('lofted', 40, 'edge'), sim('lofted', 40, 'miss'), sim('leave', 0, 'leave'), sim('defend', 30), sim('lofted', NaN), sim('lofted', undefined), { shot: null }, null]) {
    assert.equal(stickTurn(s), null, JSON.stringify(s));
  }
  // the game's intent: D2's with the turn; no turn, D2's itself (the same object nominalSpeedIntent makes)
  assert.deepEqual(gameIntent(sim('lofted', 42)), { speed: nominalSpeed('lofted'), turn: 42 });
  for (const s of [sim('lofted', 0), sim('cut', 95), sim('lofted', 40, 'edge')]) {
    const g = gameIntent(s);
    assert.deepEqual(g, nominalSpeedIntent(s), JSON.stringify(s));
    assert.ok(!('turn' in g));
  }
  for (const s of [sim('lofted', 40, 'miss'), sim('defend', 0), null]) assert.equal(gameIntent(s), null);
  assert.equal(GAME_INTENT, gameIntent);
});

// ------------------------------------------------------------------------------------------------- the launcher

// shots with the stick held across their range, pace and spin, on time and off it
const STICK_BALLS = [];
for (const [button, sy, sxs] of [['lofted', 0.5, [-1, -0.6, -0.3, 0.3, 0.6, 1]], ['advanced', 0, [-1, -0.5, 0.5, 1]], ['ground', 1, [0.4, 0.7, 1]], ['ground', -1, [-0.3, 0.3]]]) {
  for (const sx of sxs) for (const [kind, err, seed] of [['pace', 0, 1001], ['spin', 0, 1002], ['pace', 0.025, 1003]]) STICK_BALLS.push([kind, button, sx, sy, err, seed]);
}

test('no turn asked is D2\'s decision and ball, bit for bit, on both bats', () => {
  const zero = sim => ({ ...nominalSpeedIntent(sim), turn: 0 });
  const balls = [...STICK_BALLS.slice(0, 12), ...['straightDrive', 'coverDrive', 'flick', 'punch', 'cut', 'pull', 'hook', 'stepOut', 'defend-front', 'leave'].map(n => named(['pace', n, 0, 1001]))];
  for (const shape of SHAPES) for (const b of balls) {
    const a = play(b, launcherOf(shape, zero, 'zero')), r = play(b, d2(shape)), label = `${shape} ${b.join(' ')}`;
    assert.deepEqual(withoutMs(a.d), withoutMs(r.d), `${label}: the decision`);
    assert.ok(!('stick' in a.d), label);
    assert.deepEqual(withoutMs(a.record), withoutMs(r.record), `${label}: the record`);
  }
});

test('the launch follows the stick: a turned clean hit leaves where the stick asks, relative to its unturned swing', () => {
  for (const shape of SHAPES) {
    const rows = [];
    for (const b of STICK_BALLS) {
      const { d, sim } = play(b, game(shape)), label = `${shape} ${b.join(' ')}`;
      if (sim.shot.outcome.result !== 'clean') continue;
      const turn = stickTurn(sim);
      if (!turn) { assert.ok(!('stick' in d), label); continue; }
      const st = d.stick;
      assert.ok(st, label);
      assert.equal(st.turn, Math.round(turn * 1e6) / 1e6, label);
      assert.deepEqual(d.intent, { phase: 0, speed: nominalSpeed(sim.shot.shotId), yaw: 0, pivot: null, twist: 0, turn }, label);
      if (st.why === 'no base contact' || st.why === 'no base launch') { assert.equal(d.eligible, false, label); continue; }
      assert.ok(Math.abs(st.want - (st.D0 + turn)) < 1e-5, label);
      // the swing as drawn is the turned one: its yaw (radians) and the hips pivot
      if (st.psi) {
        assert.ok(Math.abs(d.aim.yaw / DEG - st.psi) < 1e-5, label);
        assert.ok(Math.abs(d.aim.pivot[0] - st.pivot[0]) < 1e-6 && Math.abs(d.aim.pivot[1] - st.pivot[1]) < 1e-6, label);
        assert.ok(Math.abs(st.psi * DEG) <= INTENT_LIMITS.yaw + 1e-12, label);
      }
      if (d.eligible) {
        // the launch is the turned swing's own (its contact and impact), within a few degrees of the stick's wish
        assert.equal(st.dir, d.launch.dir, label);
        assert.ok(Math.abs(wrap(d.launch.dir - st.want)) <= 3, `${label}: ${d.launch.dir} for ${st.want}`);
        assert.equal(st.reached, Math.abs(wrap(d.launch.dir - st.want)) <= STICK_REACHED_DEG, label);
        rows.push({ x: sim.shot.dirDeg, y: d.launch.dir, D0: st.D0, shot: sim.shot.shotId, key: b.filter((_, i) => i !== 2).join(' ') });
      } else assert.equal(st.reached, false, label);
    }
    // across the stick, the launch direction moves with it one for one (per ball and shot, relative to its D0)
    const groups = {};
    for (const r of rows) (groups[`${r.shot} ${r.key}`] ||= []).push(r);
    let checked = 0;
    for (const [k, g] of Object.entries(groups)) {
      if (g.length < 3) continue;
      const mx = g.reduce((s, r) => s + r.x, 0) / g.length, my = g.reduce((s, r) => s + r.y, 0) / g.length;
      let sxy = 0, sxx = 0;
      for (const r of g) { sxy += (r.x - mx) * (r.y - my); sxx += (r.x - mx) ** 2; }
      if (sxx < 1) continue;
      const slope = sxy / sxx;
      assert.ok(slope > 0.9 && slope < 1.1, `${shape} ${k}: slope ${slope}`);
      checked++;
    }
    assert.ok(checked >= 4, `${shape}: ${checked} groups with a stick range`);
  }
});

test('a turned swing the gate turns away keeps the legacy launch, the ball as legacy plays it; its reason is kept', () => {
  let found = 0;
  for (const shape of SHAPES) for (const b of STICK_BALLS) {
    const { d, record, sim } = play(b, game(shape)), label = `${shape} ${b.join(' ')}`;
    if (!d.stick || d.eligible) continue;
    found++;
    assert.ok(d.why && !d.why.startsWith('stick:') || ['no solve'].includes(d.stick.why), `${label}: ${d.why}`);
    assert.equal(sim.launchUsed?.physical ?? false, false, label);
    assert.deepEqual(withoutPhysical(record), withoutPhysical(play(b, null).record), `${label}: the whole record`);
    assert.ok('eligible' in d.stick.base && 'why' in d.stick.base, label);
  }
  assert.ok(found >= 2, `${found} turned swings turned away`);
  // an intent asking a turn for a hit that is not clean, or that never reaches the contact: no turned swing
  const edgeTurn = sim => ({ ...nominalSpeedIntent(sim), turn: 20 });
  for (const b of [named(['spin', 'straightDrive', -0.05, 1001]), named(['pace', 'cut', 0, 1001])]) {
    const { d, record } = play(b, launcherOf('model', edgeTurn, 'edgeTurn'));
    if (!d.intent) continue;   // a miss asks nothing
    assert.equal(d.stick.why, 'no base contact', b.join(' '));
    assert.equal(d.eligible, false);
    assert.deepEqual(withoutPhysical(record), withoutPhysical(play(b, null).record), b.join(' '));
  }
});

test('planning draws nothing from the RNG, a centred stick included (its gap comes from pickGap, before the plan)', () => {
  for (const shape of SHAPES) {
    const L = new PhysicalLaunch({ shape, intent: GAME_INTENT }).warm(), plan = L.plan.bind(L);
    let calls = 0;
    L.plan = sim => { const s0 = sim.rng.state; const d = plan(sim); assert.equal(sim.rng.state, s0, 'the RNG state'); calls++; return d; };
    for (const sx of [0, 0.1, -0.15, 0.6]) for (const [button, sy] of [['lofted', 0.5], ['advanced', 0], ['ground', 1]]) play(['pace', button, sx, sy, 0, 1001], L);
    assert.ok(calls >= 10);
  }
});

test('the same decision and launch at 30, 60 and 144 Hz, turned, on both bats', () => {
  for (const shape of SHAPES) for (const b of STICK_BALLS.filter((_, i) => i % 3 === 0)) {
    const base = play(b, game(shape), 60);
    for (const hz of [30, 144]) {
      const o = play(b, game(shape), hz), label = `${shape} ${b.join(' ')} at ${hz} Hz`;
      assert.equal(o.d.why, base.d.why, label);
      assert.equal(o.d.eligible, base.d.eligible, label);
      assert.equal(o.record.res, base.record.res, label);
      assert.equal(!!o.d.stick, !!base.d.stick, label);
      if (base.d.stick) assert.ok(Math.abs(o.d.stick.psi - base.d.stick.psi) < 1e-6, `${label}: psi`);
      if (base.d.launch) assert.ok(Math.hypot(...base.d.launch.v.map((x, i) => x - o.d.launch.v[i])) < 1e-6, `${label}: launch velocity`);
    }
  }
});
