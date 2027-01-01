// The experimental physical launch (P3B, PhysicalLaunch.js): the gate, the launch a clean hit leaves with, the
// fallbacks to the legacy launch, and that the sim is otherwise legacy's (outcomes, RNG) at any frame rate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhysicalLaunch, GATE } from '../src/game/PhysicalLaunch.js';
import { PHYSICAL_CLIPS } from '../src/scene/Animations.js';
import { SHOTS } from '../src/game/ShotModel.js';
import { launchVelocity } from '../src/game/BallPhysics.js';
import { IMPACT_LIMITS } from '../src/game/BatImpact.js';
import { DeliverySim } from '../src/game/DeliverySim.js';
import { BALL_R } from '../src/game/PhysicsConfig.js';
import { SHOT_INPUTS, userBall, runCpu, CONFIG } from '../scripts/battingBaseline.mjs';

const launcher = new PhysicalLaunch().warm();
// the P3B swing (the legacy clip at its clip rate) and the P3C-1 one (re-timed, the legacy clip): their own fallbacks
const launcherP3B = new PhysicalLaunch({ retime: false, faces: false }).warm();
const launcherP3C1 = new PhysicalLaunch({ faces: false }).warm();
// the built-in bat drawn (the model bat is the default)
const shapeBuiltin = new PhysicalLaunch({ shape: 'builtin' }).warm();
const input = name => SHOT_INPUTS.find(i => i.name === name);

/** One human-batted ball (battingBaseline.userBall), with the sim kept. */
function ball(kind, name, err, seed, { launcher: L = launcher, hz = 60, guard = 0 } = {}) {
  let sim = null;
  const record = userBall({ seed, kind, input: input(name), err, guard, launcher: L, hz, inspect: s => { sim = s; } });
  return { record, sim, d: sim?.physical?.decision ?? null };
}
const legacy = (kind, name, err, seed) => ball(kind, name, err, seed, { launcher: null });
const withoutPhysical = r => { const { phys, used, ...rest } = r; return rest; };
const PRE_LAUNCH = ['kind', 'kph', 'len', 'lengthClass', 'lineClass', 'shot', 'foot', 'stepOut', 'dir', 'res', 'edge', 'timing', 'terr', 'reason', 'quality', 'launch', 'dtContact'];
const pick = (r, keys) => Object.fromEntries(keys.map(k => [k, r[k]]));

const CLEAN = [['pace', 'straightDrive', 0, 1003], ['pace', 'coverDrive', -0.05, 1002]];
// each fallback with the P3B swing (launcherP3B); the re-timed swing's (P3C) differ where the swing's timing decides
const FALLBACK_P3B = [
  ['pad first (front)', 'pace', 'straightDrive', 0, 1002],
  ['pad first (back)', 'pace', 'cut', 0, 1003],
  ['bat-pad tie', 'pace', 'punch', -0.05, 1003],
  ['bat re-contact', 'pace', 'straightDrive', 0, 1001],
  ['pad after impact', 'pace', 'cut', -0.05, 1003],
  ['unreachable aim', 'pace', 'sweep', -0.05, 1001],
  ['zone toe', 'spin', 'stepOut', 0, 1003],
  ['edge', 'spin', 'straightDrive', -0.05, 1001],
  ['block', 'pace', 'defend-front', 0, 1001],
  ['miss', 'pace', 'cut', 0, 1001],
  ['leave', 'pace', 'leave', 0, 1001],
];
// (the legacy cut's face points down at contact: the ball is driven down along the swing and its edge catches it)
const FALLBACK_P3C1 = FALLBACK_P3B.filter(([why]) => !['bat-pad tie', 'bat re-contact', 'pad after impact'].includes(why))
  .concat([['bat re-contact', 'pace', 'cut', -0.025, 1003], ['pad after impact', 'pace', 'pull', 0.025, 1003]]);
// and with the strokes' own faces (P3C-2, the default): a stroke with its own clip meets the ball elsewhere
const FALLBACK = [
  ['pad first (front)', 'pace', 'straightDrive', 0, 1002],
  ['pad first (back)', 'pace', 'cut', 0, 1003],
  // a low ball met near the toe with the toe held off the turf until contact: the face, let go, comes up into it again
  ['bat re-contact', 'spin', 'stepOut', 0, 1022],
  ['pad after impact', 'pace', 'pull', 0.025, 1003],
  ['zone toe', 'spin', 'stepOut', 0, 1003],
  ['edge', 'spin', 'straightDrive', -0.05, 1001],
  ['block', 'pace', 'defend-front', 0, 1001],
  ['miss', 'pace', 'cut', 0, 1001],
  ['leave', 'pace', 'leave', 0, 1001],
];
// balls the P3B swing turned back that the re-timed one launches: the bat met the ball slowly and caught it again
// after (bat re-contact), or the slow swing met bat and pad together (bat-pad tie)
const P3B_FIXED = [['bat re-contact', 'pace', 'straightDrive', 0, 1001], ['bat-pad tie', 'pace', 'punch', -0.05, 1003]];
// a ball the P3C-1 swing turned back that the sweep's own face launches (the bat within reach of the ball there)
const P3C2_FIXED = [['unreachable aim', 'pace', 'sweep', -0.05, 1001]];
// balls whose bat caught them again when the aim went off on the re-timed clip's clock (P3C-4): it goes off on the
// legacy swing's (Motion.retimedAimTime), the bat slows after contact, and the ball leaves it (the punch's then meets
// the front pad: kept, a fallback of its own)
const P3C4_FIXED = [['eligible', 'pace', 'cut', 0, 1011], ['pad after impact', 'pace', 'punch', 0.05, 1007]];

test('legacy stays the default: no launcher, no physical state, records as before', () => {
  const { record, sim } = legacy('pace', 'straightDrive', 0, 1003);
  assert.equal(sim.launcher, null);
  assert.equal(sim.physical, null);
  assert.equal(sim.launchUsed, null);
  assert.ok(!('phys' in record) && !('used' in record));
});

test('an eligible clean hit leaves the bat as BatImpact has it, from the contact itself', () => {
  for (const [kind, name, err, seed] of CLEAN) {
    const label = `${kind} ${name} ${err} ${seed}`;
    const { record, sim, d } = ball(kind, name, err, seed);
    const L = legacy(kind, name, err, seed);
    assert.ok(d.eligible, `${label}: ${d.why}`);
    assert.equal(d.why, null);
    assert.equal(record.res, 'clean');
    // the gate's own conditions, as recorded
    assert.ok(['middle', 'face'].includes(d.contact.zone), d.contact.zone);
    assert.equal(d.contact.order, 'bat');
    assert.ok(!d.contact.initialOverlap && !d.contact.grazing);
    assert.ok(Math.abs(d.contact.dtMs) <= GATE.dtMs, `contact ${d.contact.dtMs} ms from the sim's`);
    assert.ok(d.residualMm <= GATE.residualMm, `aim residual ${d.residualMm} mm`);
    assert.ok(!d.contact.pad || Math.abs(d.contact.pad.dtMs) > GATE.tieMs, 'no pad near the bat touch');
    assert.ok(d.launch.separation >= GATE.minSeparation, `separation ${d.launch.separation}`);
    assert.ok(!d.after.hit && !d.after.pad, 'leaves bat and pads cleanly');
    // what the sim used
    assert.deepEqual({ physical: sim.launchUsed.physical, why: sim.launchUsed.why }, { physical: true, why: 'physical' });
    assert.equal(record.used[0], 1);
    assert.equal(sim.launchUsed.speed, d.launch.speed);
    const P = sim.hitPath.path, v0 = P.v[0], p0 = P.p[0];
    assert.ok(Math.hypot(v0.x - d.launch.v[0], v0.y - d.launch.v[1], v0.z - d.launch.v[2]) < 1e-9, 'the ball flies from the physical velocity');
    assert.ok(Math.hypot(p0.x - d.launch.p[0], p0.y - Math.max(BALL_R, d.launch.p[1]), p0.z - d.launch.p[2]) < 1e-9, 'from the contact point');
    assert.ok(P.t[0] <= d.launch.t + 1e-12 && Math.abs(P.t[0] - d.launch.t) <= GATE.dtMs / 1000, 'from the contact time');
    const hit = sim.events.find(e => e.type === 'contact');
    assert.equal(hit.speed, d.launch.speed);
    // the outcome and the legacy launch drawn for it are legacy's: only the flight differs
    assert.deepEqual(pick(record, PRE_LAUNCH), pick(L.record, PRE_LAUNCH), `${label}: everything up to the launch`);
    assert.ok(Math.abs(d.launch.speed - record.launch[0]) > 0.01 || Math.abs(d.launch.dir - record.launch[1]) > 0.01, 'a different launch from legacy');
    assert.ok(d.launch.speed > 5 && d.launch.speed <= IMPACT_LIMITS.maxSpeed, `speed ${d.launch.speed}`);
  }
});

test('every fallback keeps the legacy launch, and the ball plays out exactly as legacy (re-timed and P3B swings)', () => {
  for (const [why, kind, name, err, seed, L3] of [...FALLBACK, ...FALLBACK_P3C1.map(f => [...f, launcherP3C1]), ...FALLBACK_P3B.map(f => [...f, launcherP3B])]) {
    const label = `${why}: ${kind} ${name} ${err} ${seed}${L3 === launcherP3B ? ' (P3B swing)' : L3 ? ' (P3C-1 swing)' : ''}`;
    const { record, sim, d } = ball(kind, name, err, seed, { launcher: L3 || launcher });
    const L = legacy(kind, name, err, seed);
    assert.equal(d.eligible, false, label);
    assert.equal(d.why, why, label);
    assert.deepEqual(withoutPhysical(record), L.record, `${label}: the whole record`);
    if (sim.launchUsed) {
      assert.equal(sim.launchUsed.physical, false);
      assert.equal(sim.launchUsed.why, why);
      assert.deepEqual(record.used.slice(1), record.launch, `${label}: the legacy launch`);
    } else {
      assert.ok(['miss', 'leave'].includes(why), `${label}: no hit, no launch`);
    }
    if (why.startsWith('pad first')) assert.equal(d.contact.order, 'pad');
    if (why === 'bat-pad tie') assert.ok(d.contact.hit && d.contact.pad && Math.abs(d.contact.pad.t - d.contact.t) * 1000 <= GATE.tieMs);
    if (why === 'bat re-contact') assert.ok(d.launch && d.after.hit, 'worked out, then refused: the bat meets it again');
    if (why === 'pad after impact') assert.ok(d.launch && d.after.pad);
    if (why === 'unreachable aim') assert.ok(d.residualMm > GATE.residualMm, `${d.residualMm} mm`);
    if (['pad first (front)', 'pad first (back)', 'bat-pad tie', 'unreachable aim', 'zone toe', 'edge'].includes(why)) assert.equal(d.launch, null, `${label}: no launch worked out`);
  }
});

test('the gate in order: contact time, reach, impact limits and separation each turn a clean hit back to legacy', () => {
  const [kind, name, err, seed] = CLEAN[0];
  const L = legacy(kind, name, err, seed);
  const cases = [
    ['off contact time', () => { const o = GATE.dtMs; GATE.dtMs = -1; return () => { GATE.dtMs = o; }; }],
    ['unreachable aim', () => { const o = GATE.residualMm; GATE.residualMm = -1; return () => { GATE.residualMm = o; }; }],
    ['impact: too fast', () => { const o = IMPACT_LIMITS.maxSpeed; IMPACT_LIMITS.maxSpeed = 1; return () => { IMPACT_LIMITS.maxSpeed = o; }; }],
    ['not separating', () => { const o = GATE.minSeparation; GATE.minSeparation = 1e3; return () => { GATE.minSeparation = o; }; }],
  ];
  for (const [why, set] of cases) {
    const undo = set();
    try {
      const { record, d } = ball(kind, name, err, seed);
      assert.equal(d.why, why);
      assert.equal(record.used[0], 0);
      assert.deepEqual(withoutPhysical(record), L.record, why);
    } finally { undo(); }
  }
  assert.ok(ball(kind, name, err, seed).d.eligible, 'the limits put back');
});

test('the RNG and every outcome are legacy\'s up to the launch', () => {
  const seen = [];
  const resolve = DeliverySim.prototype.resolveShot;
  DeliverySim.prototype.resolveShot = function (...a) { seen.push({ rng: this.rng.state, t: this.t, o: this.shot?.outcome }); return resolve.apply(this, a); };
  try {
    let n = 0, physical = 0;
    for (const kind of ['pace', 'spin']) for (const inp of SHOT_INPUTS) for (const err of [-0.05, 0]) {
      seen.length = 0;
      const a = ball(kind, inp.name, err, 1003), A = seen.slice();
      seen.length = 0;
      const b = legacy(kind, inp.name, err, 1003), B = seen.slice();
      if (!a.record) continue;
      n++;
      if (a.record.used?.[0]) physical++;
      assert.equal(A.length, B.length);
      for (let i = 0; i < A.length; i++) {
        assert.equal(A[i].rng, B[i].rng, `${kind} ${inp.name} ${err}: the RNG state at the shot's resolution`);
        assert.equal(A[i].t, B[i].t);
        assert.deepEqual(A[i].o, B[i].o);
      }
      assert.deepEqual(pick(a.record, PRE_LAUNCH), pick(b.record, PRE_LAUNCH));
    }
    assert.ok(n > 40 && physical > 0, `${n} balls, ${physical} physical`);
  } finally { DeliverySim.prototype.resolveShot = resolve; }
});

test('the AI batting path plans at the press and is legacy\'s up to its first physical launch', () => {
  const spec = { ...CONFIG.quick.cpu, maxBalls: 60 };
  const a = runCpu(spec, { launcher }), b = runCpu(spec);
  const first = a.findIndex(r => r.used?.[0] === 1);
  assert.ok(first >= 0, 'some AI hit leaves physically');
  for (let i = 0; i < first; i++) assert.deepEqual(withoutPhysical(a[i]), b[i], `ball ${i}`);
  assert.deepEqual(pick(a[first], PRE_LAUNCH), pick(b[first], PRE_LAUNCH));
  const played = a.filter(r => r.shot && r.shot !== 'leave');
  assert.ok(played.every(r => r.phys), 'every shot the AI plays is planned');
});

test('the same decision and launch at 30, 60 and 144 Hz', () => {
  for (const [kind, name, err, seed] of [...CLEAN, ...FALLBACK.map(f => f.slice(1)), ...P3B_FIXED.map(f => f.slice(1)), ...P3C2_FIXED.map(f => f.slice(1)), ...P3C4_FIXED.map(f => f.slice(1))]) {
    const at = hz => ball(kind, name, err, seed, { hz });
    const base = at(60);
    for (const hz of [30, 144]) {
      const o = at(hz), label = `${kind} ${name} ${err} ${seed} at ${hz} Hz`;
      assert.equal(o.d.why, base.d.why, label);
      assert.equal(o.d.eligible, base.d.eligible, label);
      assert.equal(o.record.res, base.record.res, label);
      if (base.d.launch) {
        assert.ok(Math.hypot(...base.d.launch.v.map((x, i) => x - o.d.launch.v[i])) < 1e-9, `${label}: launch velocity`);
        assert.ok(Math.abs((base.d.launch.t - base.sim.tRelease) - (o.d.launch.t - o.sim.tRelease)) < 1e-9, `${label}: contact time from the release`);
      }
    }
  }
});

test('no NaN or infinite values, speeds within the limit, and plan() cost', () => {
  const finite = a => a.every(Number.isFinite);
  const ms = [];
  let launches = 0;
  for (const kind of ['pace', 'spin']) for (const inp of SHOT_INPUTS) for (const err of [-0.05, 0, 0.05]) for (const seed of [1001, 1002]) {
    const { sim, d } = ball(kind, inp.name, err, seed);
    if (!d) continue;
    if (d.why !== 'no shot') ms.push(d.ms);
    if (d.contact) assert.ok(finite([...d.contact.p, ...d.contact.n, ...d.contact.ballV, ...d.contact.batV, d.contact.vn]) || !d.contact.hit);
    if (d.launch) {
      launches++;
      assert.ok(finite([...d.launch.v, ...d.launch.p, d.launch.speed, d.launch.dir, d.launch.elev, d.launch.e, d.launch.mEff, d.launch.separation]));
      assert.ok(d.launch.speed <= IMPACT_LIMITS.maxSpeed);
    }
    if (sim.launchUsed) assert.ok(finite([sim.launchUsed.speed, sim.launchUsed.dir, sim.launchUsed.elev]));
    if (sim.hitPath) {
      const P = sim.hitPath.path;
      for (let i = 0; i < P.t.length; i++) assert.ok(finite([P.t[i], P.p[i].x, P.p[i].y, P.p[i].z, P.v[i].x, P.v[i].y, P.v[i].z]));
    }
  }
  assert.ok(launches > 10);
  const mean = ms.reduce((s, x) => s + x, 0) / ms.length;
  // loose (the deploy runs these on a shared machine): the measured figures are in scripts/verify/physicalLaunch.mjs
  assert.ok(mean < 25, `plan() ${mean.toFixed(2)} ms on average`);
});

// ------------------------------------------------------------------ P3C: the re-timed swing

test('P3C: a hit is swung re-timed (fastest at contact), a miss, a leave and a block at the clip rate', () => {
  const clean = ball('pace', 'straightDrive', 0, 1003).d;
  assert.ok(clean.spec.retime && clean.spec.retime.clip === 'shot_straightDrive', 'a clean hit');
  assert.ok(ball('spin', 'straightDrive', -0.05, 1001).d.spec.retime, 'an edge: the same swing');
  for (const [why, kind, name, err, seed] of [['miss', 'pace', 'cut', 0, 1001], ['block', 'pace', 'defend-front', 0, 1001], ['leave', 'pace', 'leave', 0, 1001]]) {
    const { d } = ball(kind, name, err, seed);
    assert.equal(d.why, why);
    assert.equal(d.spec.retime, null, why);
  }
  assert.equal(ball('pace', 'straightDrive', 0, 1003, { launcher: launcherP3B }).d.spec.retime, null, 'retime: false');
  // the bat at contact: the stroke's contact speed, the contact at the sim's moment as before
  assert.ok(Math.hypot(...clean.contact.batV) > 15, `bat ${Math.hypot(...clean.contact.batV).toFixed(1)} m/s at contact`);
  assert.ok(Math.abs(clean.contact.dtMs) <= GATE.dtMs);
});

test('P3C: balls the P3B swing turned back now leave the bat cleanly, no second bat contact', () => {
  for (const [why, kind, name, err, seed] of P3B_FIXED) {
    const label = `${kind} ${name} ${err} ${seed}`;
    const old = ball(kind, name, err, seed, { launcher: launcherP3B }).d, { d, record } = ball(kind, name, err, seed, { launcher: launcherP3C1 });
    assert.equal(old.why, why, `${label}: P3B`);
    assert.ok(d.eligible, `${label}: ${d.why}`);
    assert.ok(!d.after.hit && !d.after.pad, `${label}: leaves bat and pads cleanly`);
    assert.ok(Math.hypot(...d.contact.batV) > 1.5 * Math.hypot(...(old.contact?.batV || [0, 0, 0])), `${label}: a faster bat at contact`);
    assert.equal(record.used[0], 1);
  }
});

// ------------------------------------------------------------------ P3C-2: the strokes' own faces

test('P3C-2: a clean hit is played with its stroke\'s physical clip; an edge, a miss, a block and a leave with the legacy one', () => {
  const clip = (kind, name, err, seed, L = launcher) => ball(kind, name, err, seed, { launcher: L }).d.spec.clip;
  assert.equal(PHYSICAL_CLIPS.shot_punch, 'shot_punchPhys');
  for (const [kind, name, err, seed, want] of [['pace', 'punch', 0, 1003, 'shot_punchPhys'], ['pace', 'sweep', 0, 1001, 'shot_sweepPhys'],
    ['spin', 'lofted', 0, 1001, 'shot_loftedPhys'], ['spin', 'stepOut', -0.025, 1002, 'shot_stepOutPhys'], ['pace', 'cut', 0, 1003, 'shot_cutPhys'],
    ['pace', 'straightDrive', 0, 1003, 'shot_straightDrive']]) {
    assert.equal(clip(kind, name, err, seed), want, `${kind} ${name} ${err} ${seed}`);
    assert.equal(clip(kind, name, err, seed, launcherP3C1), want.replace('Phys', ''), `${kind} ${name} ${err} ${seed}: faces off`);
  }
  // an edge, a miss (beaten: the legacy beaten clip follows), a block and a leave
  for (const [kind, name, err, seed, want] of [['pace', 'punch', 0, 1004, 'shot_punch'], ['spin', 'sweep', 0, 1001, 'shot_sweep'], ['pace', 'cut', 0, 1001, 'shot_cut'],
    ['pace', 'defend-front', 0, 1001, 'shot_defend'], ['pace', 'leave', 0, 1001, 'shot_leave']]) assert.equal(clip(kind, name, err, seed), want, `${kind} ${name} ${err} ${seed}`);
  // the swing drawn is the one the ball met (the view draws the sim's spec and aim)
  const { d } = ball('pace', 'punch', 0, 1003);
  assert.equal(d.aim.clip, 'shot_punchPhys');
  assert.ok(d.spec.retime && d.spec.retime.clip === 'shot_punchPhys');
});

test('P3C-2: the face at contact points along the change the stroke makes to the ball (both bats), the ball goes where the stroke sends it', () => {
  const D = 180 / Math.PI, unit = v => { const l = Math.hypot(v[0], v[1], v[2]); return v.map(x => x / l); };
  const cases = [['pace', 'punch', 0, 1003, 4, 5], ['spin', 'punch', 0, 1003, 4, 5], ['pace', 'sweep', 0, 1002, 14, 6], ['pace', 'sweep', 0, 1001, 14, 10],
    ['spin', 'lofted', 0, 1001, 5, 5], ['spin', 'lofted', 0, 1003, 5, 5], ['spin', 'stepOut', -0.025, 1002, 5, 5], ['pace', 'cut', 0, 1003, 12, null]];
  for (const L of [launcher, shapeBuiltin]) for (const [kind, name, err, seed, faceMax, dirMax] of cases) {
    const label = `${kind} ${name} ${err} ${seed} (${L === launcher ? 'model' : 'built-in'} bat)`;
    const { d, sim } = ball(kind, name, err, seed, { launcher: L });
    const S = SHOTS[sim.shot.shotId], t = launchVelocity(25, S.dir, S.elev), v = d.contact.ballV;
    const need = unit([t.x - v[0], t.y - v[1], t.z - v[2]]), n = d.contact.n;
    const off = Math.acos(Math.min(1, need[0] * n[0] + need[1] * n[1] + need[2] * n[2])) * D;
    assert.ok(off <= faceMax, `${label}: the face ${off.toFixed(1)} deg off`);
    assert.ok(Math.abs(d.aim.twist) < 1e-9, `${label}: no twist needed`);
    if (dirMax == null) continue;   // the cut: met after the pad (legacy launch), the face checked at the bat's contact
    assert.ok(d.eligible, `${label}: ${d.why}`);
    assert.ok(Math.abs(d.launch.dir - S.dir) <= dirMax && Math.abs(d.launch.elev - S.elev) <= 12, `${label}: launched ${d.launch.dir.toFixed(0)} / ${d.launch.elev.toFixed(0)} deg (the stroke ${S.dir} / ${S.elev})`);
  }
});

test('P3C-2: a ball the P3C-1 swing could not reach is met with the sweep\'s own face', () => {
  for (const [why, kind, name, err, seed] of P3C2_FIXED) {
    const label = `${kind} ${name} ${err} ${seed}`;
    assert.equal(ball(kind, name, err, seed, { launcher: launcherP3C1 }).d.why, why, `${label}: P3C-1`);
    const { d } = ball(kind, name, err, seed);
    assert.ok(d.eligible, `${label}: ${d.why}`);
    assert.ok(!d.after.hit && !d.after.pad, `${label}: leaves bat and pads cleanly`);
  }
});

test('P3C-4: the aim goes off at the legacy swing\'s pace, so the bat slows after contact and does not catch the ball again', () => {
  for (const [why, kind, name, err, seed] of P3C4_FIXED) {
    const label = `${kind} ${name} ${err} ${seed}`;
    const { d } = ball(kind, name, err, seed);
    assert.equal(d.eligible ? 'eligible' : d.why, why, label);
    assert.ok(d.launch && !d.after.hit, `${label}: the bat does not meet it again`);
    // the bat's middle (the swing as aimed) at contact and over the next 30 ms: it had reached 2.5 to 3 times its
    // contact speed within 10 ms, the aim going back to the clip's own path behind the ball
    launcher.sweep.setShot(d.spec);
    const v = t => Math.hypot(...launcher.sweep.pointVelocity(t, 0.62)), vc = v(d.contact.t);
    for (let dt = 0.001; dt <= 0.0301; dt += 0.001) assert.ok(v(d.contact.t + dt) <= vc * 1.05, `${label}: ${v(d.contact.t + dt).toFixed(1)} m/s ${(dt * 1000).toFixed(0)} ms after contact (${vc.toFixed(1)} at it)`);
  }
});
