// The crease shuffle on a fixed clock (P3A, sync mode): the same feet at any frame rate for the same guard track, a
// frozen track at the shot that the view and BatSweep share, and the steps the legacy machine makes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CreaseShuffle, feetAt, STEP, SHUFFLE_TICK } from '../src/game/CreaseShuffle.js';
import { BatSweep, newBatFrame } from '../src/game/BatSweep.js';
import { shotRate } from '../src/game/SwingAim.js';
import { CONTACT_T } from '../src/scene/Animations.js';
import { GUARD, BATTER_X, STANCE_Z } from '../src/game/ShotModel.js';

// A guard track (root units): across to off at the guard's speed, a pause, back a little towards leg, a pause, then
// the shot at 1.5 s. Its corners are on sixths of a second, which 30, 60, 120, 144 and 240 fps all have a frame on.
const V = GUARD.speed, PRESS = 1.5;
const corners = [[0, 0], [0.5, 0], [5 / 6, V / 3], [1, V / 3], [7 / 6, V / 3 - V / 6], [PRESS, V / 6]];
function guardAt(t) {
  if (t >= corners[corners.length - 1][0]) return corners[corners.length - 1][1];
  for (let i = 1; i < corners.length; i++) {
    const [t1, g1] = corners[i], [t0, g0] = corners[i - 1];
    if (t <= t1) return g0 + (g1 - g0) * (t - t0) / (t1 - t0);
  }
  return 0;
}

/** The view at `fps`: one update a frame, the freeze at the press (before that frame's update, as MatchView.onEvent). */
function run(fps, until = 3, press = PRESS) {
  const cs = new CreaseShuffle(), at = new Map();
  let track = null;
  for (let i = 0; i <= until * fps; i++) {
    const t = i / fps;
    if (!track && t >= press) track = cs.freeze(guardAt(press), press);
    cs.update(guardAt(t), t);
    if ((i * 6) % fps === 0) { const f = cs.feet(); at.set(Math.round(t * 6), [f.L[0], f.L[1], f.R[0], f.R[1]]); }
  }
  return { at, track };
}

test('the fixed-clock shuffle: the same feet at 30, 60, 120, 144 and 240 fps for the same guard track', () => {
  for (const press of [PRESS, 1]) {   // played with the feet settled, and while they are still stepping
    const runs = [30, 60, 120, 144, 240].map(fps => ({ fps, ...run(fps, 3, press) }));
    const ref = runs[1];
    // it does step: the feet follow the guard across and back
    assert.ok(ref.at.get(4)[0] !== 0 || ref.at.get(4)[2] !== 0, 'a foot trails the body as it moves');
    if (press === 1) assert.ok(ref.track.L.steps.length + ref.track.R.steps.length > 0, 'played mid-step: the track has steps');
    let worst = 0;
    for (const r of runs) {
      assert.equal(r.at.size, ref.at.size);
      for (const [k, v] of ref.at) {
        const w = r.at.get(k);
        for (let i = 0; i < 4; i++) worst = Math.max(worst, Math.abs(w[i] - v[i]));
      }
      // the frozen track: the same steps (on the clock's ticks) from the same places
      for (const side of ['L', 'R']) {
        const a = r.track[side], b = ref.track[side];
        assert.equal(a.steps.length, b.steps.length, `${r.fps} fps ${side}: steps`);
        assert.ok(Math.abs(a.z - b.z) < 1e-12);
        a.steps.forEach((s, i) => {
          assert.equal(s.t0, b.steps[i].t0, `${r.fps} fps ${side}: step ${i} starts on the same tick`);
          assert.ok(Math.abs(s.from - b.steps[i].from) < 1e-12 && Math.abs(s.to - b.steps[i].to) < 1e-12);
        });
      }
    }
    assert.ok(worst < 1e-12, `feet apart by ${worst} m across frame rates (press ${press})`);
    for (const side of ['L', 'R']) for (const st of ref.track[side].steps) assert.ok(Math.abs(st.t0 / SHUFFLE_TICK - Math.round(st.t0 / SHUFFLE_TICK)) < 1e-6, 'steps start on the clock');
  }
});

test('the shuffle steps across with the body and settles: planted feet, lifted steps, never further than a step behind', () => {
  const { at, track } = run(60, 4);
  const all = [];
  for (const side of ['L', 'R']) for (const s of track[side].steps) all.push({ side, ...s });
  // before the shot: the moves across and back took steps (in the shuffle before the freeze), and the track settles
  const cs = new CreaseShuffle();
  let stepped = 0, maxTrail = 0;
  for (let i = 0; i <= 90; i++) {
    const t = i / 60, g = guardAt(t);
    cs.update(g, t);
    const f = cs.feet();
    if (f.L[1] > 0 || f.R[1] > 0) stepped++;
    maxTrail = Math.max(maxTrail, Math.abs(f.L[0]), Math.abs(f.R[0]));
  }
  assert.ok(stepped > 10, `feet lifted on ${stepped} frames`);
  assert.ok(maxTrail <= STEP.trail + STEP.maxLen, `trail ${maxTrail}`);
  // the track ends with both feet down near the body
  const end = feetAt(track, PRESS + 3);
  for (const side of ['L', 'R']) {
    assert.equal(end[side][1], 0);
    assert.ok(Math.abs(end[side][0]) <= STEP.over + 1e-9, `${side} ends ${end[side][0]} from the body`);
  }
  // continuous in time: no foot jumps between two instants 0.1 ms apart
  let jump = 0, prev = feetAt(track, PRESS - 0.2, { L: [0, 0], R: [0, 0] });
  for (let t = PRESS - 0.2; t < PRESS + 1; t += 1e-4) {
    const f = feetAt(track, t, { L: [0, 0], R: [0, 0] });
    jump = Math.max(jump, Math.abs(f.L[0] - prev.L[0]), Math.abs(f.R[0] - prev.R[0]), Math.abs(f.L[1] - prev.L[1]), Math.abs(f.R[1] - prev.R[1]));
    prev = f;
  }
  assert.ok(jump < 1e-3, `largest move in 0.1 ms: ${jump}`);
  assert.ok(all.every(s => Math.abs(s.to - s.from) <= STEP.maxLen + 1e-12));
  assert.ok(at.size > 0);
});

test('after the freeze the view\'s feet are the track\'s; a jump or a new ball plants both feet again', () => {
  const cs = new CreaseShuffle();
  for (let i = 0; i <= 80; i++) cs.update(guardAt(i / 60), i / 60);
  const track = cs.freeze(guardAt(PRESS), PRESS);
  assert.equal(cs.freeze(guardAt(PRESS), PRESS), track, 'freezing again at the same press gives the same track');
  // a press back-dated to before the last frame (DeliverySim.inputShot's age): no fresh start, the track goes on
  const late = new CreaseShuffle();
  for (let i = 0; i <= 60; i++) late.update(guardAt(i / 60), i / 60);
  const mid = late.feet(), back = late.freeze(guardAt(1), 1 - 0.03), now = feetAt(back, 1);
  assert.ok(Math.abs(now.L[0] - mid.L[0]) < 1e-12 && Math.abs(now.R[0] - mid.R[0]) < 1e-12, 'the feet stay where they were');
  assert.ok(mid.L[0] !== 0 || mid.R[0] !== 0, '(they were off the body)');
  for (let t = PRESS; t < PRESS + 1; t += 1 / 60) {
    cs.update(guardAt(PRESS), t);
    const f = cs.feet(), g = feetAt(track, t);
    assert.deepEqual([f.L, f.R], [g.L, g.R]);
  }
  cs.update(guardAt(PRESS) + 0.5, PRESS + 1.1);
  assert.equal(cs.track, null);
  assert.deepEqual([cs.feet().L, cs.feet().R], [[0, 0], [0, 0]], 'a jump: both feet under the body');
  cs.update(0.1, 0.2);
  assert.deepEqual([cs.feet().L, cs.feet().R], [[0, 0], [0, 0]], 'a new ball (the clock went back): planted');
});

test('BatSweep follows the shot\'s shuffle track: at any sim time the feet the view has then', () => {
  const cs = new CreaseShuffle();
  // the press while a foot is still stepping after the body's move across (so the track moves through the swing)
  const press = 0.95;
  for (let i = 0; i < press * 60; i++) cs.update(guardAt(i / 60), i / 60);
  const g = guardAt(press), track = cs.freeze(g, press);
  assert.ok(track.L.steps.length + track.R.steps.length > 0, 'a step under way or to come');
  const tContact = press + 0.45, rate = shotRate('defend', press, tContact);
  const shot = { clip: 'shot_defend', t0: press, rate, aim: null, x: BATTER_X + g, z: STANCE_Z, yaw: Math.PI / 2, scale: 1.02, missed: false, body: 'fielder', shuffle: track };
  const a = new BatSweep(shot), b = new BatSweep();
  let worst = 0, moved = 0, last = null;
  for (let t = press + 0.02; t < tContact + 0.3; t += 0.01) {
    const fa = a.at(t, newBatFrame());
    const feet = feetAt(track, t, { L: [0, 0], R: [0, 0] });
    b.setShot({ ...shot, shuffle: null, feet: { L: feet.L.slice(), R: feet.R.slice() } });
    const fb = b.at(t, newBatFrame());
    for (let i = 0; i < 3; i++) worst = Math.max(worst, Math.abs(fa.H[i] - fb.H[i]), Math.abs(fa.T[i] - fb.T[i]), Math.abs(a.rig.ankle.L[i] - b.rig.ankle.L[i]), Math.abs(a.rig.ankle.R[i] - b.rig.ankle.R[i]));
    if (last) moved = Math.max(moved, Math.abs(a.rig.ankle.L[2] - last[0]), Math.abs(a.rig.ankle.R[2] - last[1]));
    last = [a.rig.ankle.L[2], a.rig.ankle.R[2]];
  }
  assert.equal(worst, 0, 'the same bat and feet as with the track\'s offsets given');
  // solveAim's bat at contact (clip time CONTACT_T) has the feet of the contact time
  const f1 = a.batAt('shot_defend', CONTACT_T, newBatFrame()), feet = feetAt(track, press + CONTACT_T / rate, { L: [0, 0], R: [0, 0] });
  b.setShot({ ...shot, shuffle: null, feet });
  const f2 = b.batAt('shot_defend', CONTACT_T, newBatFrame());
  assert.deepEqual(f1.H, f2.H);
  assert.ok(Number.isFinite(moved));
});
