import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { CLIPS, getClip, emptyPose, CONTACT_T, BEATEN_AT, BEATEN_OF, SWEET, BAT_LEN } from '../src/scene/Animations.js';
import { shotClipTime } from '../src/scene/Motion.js';
import { BONES, PARENT, LIMB, HIP_HEIGHT, OFFSET, REST, WORN_RIG, rigOffsets, hashStr, heightScaleFor, heightScaleOf, playerScale } from '../src/scene/Rig.js';
import { BatSweep, BatRig, newBatFrame, rootToFrame } from '../src/game/BatSweep.js';
import { GRIP } from '../src/game/BatGeometry.js';
import { BATTER_X, STANCE_Z } from '../src/game/ShotModel.js';

const rendered = JSON.parse(readFileSync(new URL('./fixtures/rendered-bat.json', import.meta.url), 'utf8'));
const shotClips = Object.keys(CLIPS).filter(k => k.startsWith('shot_'));
const beatenClips = [...new Set(Object.values(BEATEN_OF))];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

test('BatSweep reproduces bats rendered by the running game (both bodies, all clips, aims, scales, guards, shuffles)', () => {
  const sweep = new BatSweep(), f = newBatFrame();
  let worstP = 0, worstA = 0;
  const bodies = new Set(), clips = new Set();
  for (const s of rendered.samples) {
    sweep.setShot({ clip: s.clip, t0: 0, rate: 1, aim: s.aim, body: s.body, feet: s.feet });
    const b = sweep.batAt(s.clip, s.ct, f, s.aim, s.place);
    assert.ok(b, `${s.clip} holds a bat at ${s.ct}`);
    worstP = Math.max(worstP, dist(b.H, s.H));
    // angle between the frames: for small angles, how far each unit axis has moved (rad)
    worstA = Math.max(worstA, Math.max(dist(b.x, s.x), dist(b.y, s.y), dist(b.z, s.z)) * 180 / Math.PI);
    bodies.add(s.body); clips.add(s.clip);
  }
  assert.ok(rendered.samples.length >= 250 && bodies.size === 2 && clips.size >= 24, 'the fixture covers both bodies and the clips');
  assert.ok(worstP < 2e-6, `handle within 2 µm of the rendered one (worst ${(worstP * 1e6).toFixed(3)} µm)`);
  assert.ok(worstA < 1e-5, `orientation within 0.00001° (worst ${worstA.toExponential(2)}°)`);
});

test('the rig data is what CharacterGeometry had, and the build of each player is unchanged', () => {
  assert.deepEqual(BONES, ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']);
  assert.equal(PARENT.armL, 'chest'); assert.equal(PARENT.footR, 'shinR'); assert.equal(PARENT.hips, null);
  assert.deepEqual(LIMB, { upper: 0.32, fore: 0.275, hand: 0.17, thigh: 0.44, shin: 0.41, ankle: 0.075 });
  assert.equal(HIP_HEIGHT, 0.98);
  assert.deepEqual(OFFSET.armL, [0.178, 0.215, 0]); assert.deepEqual(OFFSET.thighR, [-0.093, -0.055, 0]); assert.deepEqual(OFFSET.chest, [0, 0.20, 0]);
  assert.deepEqual(REST.armL, [0.178, 0.98 + 0.1 + 0.2 + 0.215, 0]);
  // PlayerModel's old inline formulas
  const oldHash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
  for (const id of ['a1', 'b7', 'cpu-team-3-11', 'ump1', 'Virat', '']) {
    assert.equal(hashStr(id), oldHash(id));
    const seed = oldHash(id);
    assert.equal(heightScaleFor(seed), 0.95 + ((seed >> 5) % 100) / 100 * 0.1);
    assert.equal(heightScaleFor(seed, true), 1);
    assert.equal(heightScaleOf(id), heightScaleFor(seed));
  }
  assert.equal(playerScale('a1', 'fielder'), heightScaleOf('a1') * WORN_RIG.fielder.sizeFix);
});

test('the worn body\'s recorded rig belongs to the model file in the repo (measure it again if the model changes)', () => {
  for (const [name, w] of Object.entries(WORN_RIG)) {
    const hash = createHash('sha256').update(readFileSync(new URL(`../${w.file}`, import.meta.url))).digest('hex');
    assert.equal(hash, w.sha256, `${name}: ${w.file} has changed; re-measure WORN_RIG (scripts/verify/batSweepGrid.mjs checks it)`);
    const off = rigOffsets(name);
    for (const b of ['spine', 'chest', 'neck', 'head', 'armL', 'armR']) assert.deepEqual(off[b], w.offset[b]);
    for (const b of ['thighL', 'thighR', 'shinL', 'footR']) assert.deepEqual(off[b], OFFSET[b], 'the legs stay ours');
  }
  assert.equal(rigOffsets(null), OFFSET);
  assert.throws(() => rigOffsets('nobody'));
});

test('the headless rig: rest pose shoulders where the skeleton has them; foot targets reached by the leg IK', () => {
  for (const body of [null, 'fielder']) {
    const rig = new BatRig(body), p = emptyPose(), off = rigOffsets(body);
    rig.pose(p);
    // standing straight: hips, spine, chest, arm offsets add up; the feet hang at the leg's length (lifted onto the grass)
    const hipY = HIP_HEIGHT + rig.hipShift;
    assert.ok(Math.abs(rig.shoulder.L[1] - (hipY + off.spine[1] + off.chest[1] + off.armL[1])) < 1e-12);
    assert.ok(Math.abs(rig.ankle.L[1] - LIMB.ankle) < 1e-12, 'grounded: the ankle an ankle height above the grass');
    // planted feet
    p.legIK = 1; p.ftL = [0.3, 0.12, 20, 0]; p.ftR = [-0.25, 0.05, -5, 0];
    p.root = [0.05, -0.08, 0.02]; p.hips = [0, 15, 0]; p.torso = [20, 5, -10];
    rig.pose(p);
    assert.ok(Math.abs(rig.hipShift) < 1e-12, 'nothing to ground: both feet are on their targets');
    assert.ok(dist(rig.ankle.L, [0.3, LIMB.ankle, 0.12]) < 1e-9 && dist(rig.ankle.R, [-0.25, LIMB.ankle, 0.05]) < 1e-9, 'ankles on the targets');
    // a target out of reach: the leg straightens, the foot hangs above it and the hips come down to it
    p.ftL = [1.4, 0.1, 0, 0];
    rig.pose(p);
    assert.ok(rig.hipShift < 0 && rig.ankle.L[1] >= LIMB.ankle - 1e-9, 'hips lowered so the stretched foot reaches the grass');
  }
});

test('through every shot the bat stays in the hands\' reach, square, BAT_LEN long, toe out of the turf', () => {
  const sweep = new BatSweep(), f = newBatFrame();
  const reach = LIMB.upper + LIMB.fore + 0.075 - 0.012;
  for (const body of ['fielder', null]) {
    sweep.setShot({ clip: 'shot_defend', t0: 0, rate: 1, aim: null, body });
    for (const clip of [...shotClips, ...beatenClips]) {
      const c = getClip(clip);
      for (let t = 0; t <= c.dur; t += 0.02) {
        const b = sweep.batAt(clip, t, f, null, null);
        if (!b) continue;
        for (const [side, off] of [['L', GRIP.top], ['R', GRIP.bottom]]) {
          const g = [b.H[0] - b.y[0] * off, b.H[1] - b.y[1] * off, b.H[2] - b.y[2] * off];
          assert.ok(dist(g, sweep.rig.shoulder[side]) <= reach + 2e-3, `${clip} ${t.toFixed(2)} ${side} grip in reach`);
        }
        assert.ok(Math.abs(dot(b.x, b.y)) < 1e-12 && Math.abs(dot(b.y, b.z)) < 1e-12 && Math.abs(dot(b.x, b.z)) < 1e-12, 'orthogonal');
        assert.ok(Math.abs(dist(b.H, b.T) - BAT_LEN) < 1e-12 && Math.abs(dist(b.H, b.sweet) - SWEET) < 1e-12, 'toe and middle on the axis');
        assert.ok(b.T[1] >= 0.012 - 1e-9, `${clip} ${t.toFixed(2)} toe above the turf`);
      }
    }
  }
});

test('shot time to clip time as MatchView plays it, and the beaten clip after a miss', () => {
  const sweep = new BatSweep({ clip: 'shot_pull', t0: 10, rate: 1.4, aim: null, x: BATTER_X, z: STANCE_Z, yaw: Math.PI / 2, scale: 1, missed: false });
  for (const t of [10, 10.05, 10.1428, 10.3, 11]) {
    const c = sweep.clipAt(t);
    assert.equal(c.clip, 'shot_pull');
    assert.equal(c.ct, shotClipTime(t - 10, 1.4, CONTACT_T));
  }
  sweep.setShot({ ...sweep.shot, missed: true });
  const late = sweep.clipAt(11);
  assert.equal(late.clip, BEATEN_OF.shot_pull);
  assert.ok(Math.abs(late.ct - (shotClipTime(1, 1.4, CONTACT_T) - BEATEN_AT)) < 1e-12);
  assert.equal(sweep.clipAt(10.1).clip, 'shot_pull', 'the stroke itself until BEATEN_AT');
  sweep.setShot({ ...sweep.shot, clip: 'shot_leave' });
  assert.equal(sweep.clipAt(11).clip, 'shot_leave', 'a leave is never "beaten"');
});

test('root space to the delivery frame: +x to the bowler (-z), +z to the off side (+x), scaled by the build', () => {
  const f = newBatFrame();
  f.H = [1, 0.5, 0]; f.T = [0, 0, 1]; f.sweet = [0, 0, 0]; f.x = [1, 0, 0]; f.y = [0, 1, 0]; f.z = [0, 0, 1];
  rootToFrame(f, { x: -0.32, z: 9.1, yaw: Math.PI / 2, scale: 1.05 });
  assert.ok(dist(f.H, [-0.32, 0.525, 9.1 - 1.05]) < 1e-12);
  assert.ok(dist(f.T, [-0.32 + 1.05, 0, 9.1]) < 1e-12);
  assert.ok(dist(f.x, [0, 0, -1]) < 1e-12 && dist(f.z, [1, 0, 0]) < 1e-12 && dist(f.y, [0, 1, 0]) < 1e-12);
});

test('an aim solved headlessly puts the middle of the bat on the ball (PlayerModel.aimShot, no pads)', () => {
  const sweep = new BatSweep(), f = newBatFrame();
  for (const clip of shotClips.filter(c => c !== 'shot_leave')) {
    const nat = sweep.batAt(clip, CONTACT_T, f, null, null);
    // a ball a little off the clip's own line, met a ball radius in front of the face
    const ball = [nat.sweet[0] + 0.05 + nat.z[0] * 0.05, nat.sweet[1] - 0.04 + nat.z[1] * 0.05, nat.sweet[2] + 0.08 + nat.z[2] * 0.05];
    const before = dist([nat.sweet[0] + nat.z[0] * 0.05, nat.sweet[1] + nat.z[1] * 0.05, nat.sweet[2] + nat.z[2] * 0.05], ball);
    const aim = sweep.solveAim(clip, ball);
    const b = sweep.batAt(clip, CONTACT_T, f, aim, null);
    const miss = dist([b.sweet[0] + b.z[0] * 0.05, b.sweet[1] + b.z[1] * 0.05, b.sweet[2] + b.z[2] * 0.05], ball);
    // aimShot's three fixed-point passes, as the game runs them: they converge fully for the cross-bat and back-foot
    // strokes and leave 5-15 mm on the front-foot drives (the arms' reach clamp moves the handle back each pass);
    // a block's hold is still fading in at contact, so it gets most of the way. Measured at P1, recorded in
    // baselines/README.md; BatContact (P2) is to measure the real contact instead of relying on this.
    if (clip === 'shot_defend' || clip === 'shot_defendBack') assert.ok(miss < before * 0.5, `${clip}: nearer the ball (${(before * 1000).toFixed(0)} -> ${(miss * 1000).toFixed(1)} mm)`);
    else assert.ok(miss < 0.02 && miss < before * 0.3, `${clip}: the middle is on the ball (${(before * 1000).toFixed(0)} -> ${(miss * 1000).toFixed(2)} mm)`);
  }
});

test('the bat moves smoothly through the swing (no jumps between frames) and its speed is finite', () => {
  const s = new BatSweep({ clip: 'shot_coverDrive', t0: 0, rate: 1.3, aim: { clip: 'shot_coverDrive', d: [0.05, -0.05, 0.1], t: CONTACT_T, sigma: 0.085, miss: null, missT: 0 }, x: BATTER_X, z: STANCE_Z, yaw: Math.PI / 2, scale: 1.02, missed: false });
  let prev = null, prevStep = null;
  const dt = 1 / 480;
  for (let t = 0; t < 0.6; t += dt) {
    const b = s.at(t, newBatFrame());
    if (prev) {
      const step = dist(b.sweet, prev.sweet);
      // the follow-through of a drive at rate 1.3 peaks near 50 m/s (clip time 0.25): a sanity bound, not realism
      assert.ok(step / dt < 80, `the middle of the bat under 80 m/s at ${t.toFixed(3)} (${(step / dt).toFixed(1)})`);
      if (prevStep != null && prevStep > 0.002) assert.ok(step < prevStep * 1.5 + 0.002, `no jump at ${t.toFixed(3)} (${step.toFixed(4)} after ${prevStep.toFixed(4)} m)`);
      prevStep = step;
    }
    prev = b;
  }
  const v = s.pointVelocity(CONTACT_T / 1.3);
  assert.ok(v.every(Number.isFinite) && Math.hypot(...v) > 3 && Math.hypot(...v) < 40, `bat speed at contact ${Math.hypot(...v).toFixed(1)} m/s`);
});
