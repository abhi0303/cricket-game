import { test } from 'node:test';
import assert from 'node:assert/strict';
import { springStep, easeTo, lookAngles, angleDir, clampHead, headTarget, unwrapYaw, limitTurn, strikerGazeAt, gazeHold, GazeSpring, GAZE, HEAD_LIMITS } from '../src/scene/Gaze.js';

const FPS = [30, 60, 144];
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

test('the gaze spring is solved exactly: the same path at 30, 60 and 144 fps, and no overshoot', () => {
  const run = fps => { const s = { x: 0, v: 0 }, dt = 1 / fps, out = []; for (let i = 1; i <= fps; i++) { springStep(s, 40, GAZE.omega, dt); if (i % (fps / 6 | 0) === 0) out.push(s.x); } return { s, out }; };
  const ref = run(60).s;
  for (const fps of FPS) {
    const { s } = run(fps);
    near(s.x, ref.x, 1e-9, `${fps} fps position after 1 s`);
    near(s.v, ref.v, 1e-9, `${fps} fps velocity after 1 s`);
  }
  // from rest towards a fixed target it only ever closes in
  const s = { x: 0, v: 0 }; let last = 0;
  for (let i = 0; i < 200; i++) { springStep(s, 40, GAZE.omega, 1 / 144); assert.ok(s.x >= last - 1e-12 && s.x <= 40 + 1e-9, 'monotonic, never past'); last = s.x; }
  near(s.x, 40, 0.01, 'settled');
  assert.equal(springStep({ x: 3, v: 1 }, 0, 15, 0).x, 3, 'dt 0 changes nothing');
});

test('easing a weight is frame-rate independent', () => {
  const run = fps => { let w = 0; for (let i = 0; i < fps / 6; i++) w = easeTo(w, 1, 1 / fps, GAZE.ease); return w; };   // 1/6 s: 5, 10, 24 frames
  for (const fps of FPS) near(run(fps), run(60), 1e-9, `${fps} fps`);
});

test('the striker\'s gaze tracks a moving ball the same way at 30, 60 and 144 fps', () => {
  // the ball's direction sweeps 60° of yaw and 25° of pitch in 0.6 s (a delivery from release to the bat)
  const target = t => [20 + 100 * t, -5 + 42 * t];
  const run = fps => {
    const g = new GazeSpring(), dt = 1 / fps, at = {};
    for (let i = 0; i <= Math.round(0.6 * fps); i++) {
      const t = i * dt; g.step(target(t), 1, i ? dt : 0);
      for (const c of [0.2, 0.4, 0.6]) if (Math.abs(t - c) < dt / 2) at[c] = [g.yaw.x, g.pitch.x];
    }
    return at;
  };
  const ref = run(144);
  for (const fps of FPS) {
    const r = run(fps);
    for (const c of [0.2, 0.4, 0.6]) {
      // the ball is sampled once a frame, so a slower frame rate leads by up to half a frame of the ball's movement
      near(r[c][0], ref[c][0], 100 / fps, `${fps} fps yaw at ${c}s`);
      near(r[c][1], ref[c][1], 42 / fps, `${fps} fps pitch at ${c}s`);
    }
  }
  // and it keeps up: the lag behind a steadily moving target settles at the spring's 2/omega
  const lag = target(0.6)[0] - ref[0.6][0];
  near(lag, 100 * 2 / GAZE.omega, 1.5, 'lag behind the ball');
});

test('the gaze starts where it looks (no snap from straight ahead), wraps the short way and lets go smoothly', () => {
  const g = new GazeSpring();
  g.step([70, 10], 1, 1 / 60);
  assert.equal(g.yaw.x, 70, 'starts on the target');
  assert.ok(g.w > 0 && g.w < 0.3, 'weight eases in, not on at once');
  // a target just across ±180 is 4° away, not 356°
  const w = new GazeSpring(); w.step([178, 0], 1, 1 / 60);
  for (let i = 0; i < 60; i++) w.step([-178, 0], 1, 1 / 60);
  near(w.yaw.x, 182, 0.05, 'went the short way');
  // let go: the weight fades and the spring resets
  for (let i = 0; i < 30; i++) g.step([70, 10], 1, 1 / 60);
  let last = g.w;
  for (let i = 0; i < 90; i++) { g.step(null, 0, 1 / 60); assert.ok(g.w <= last + 1e-12, 'fades out'); last = g.w; }
  assert.equal(g.live, false, 'reset once it has faded');
});

test('look angles and directions round-trip; near keeps the yaw from jumping across ±180', () => {
  for (const [yaw, pitch] of [[0, 0], [35, 20], [-120, -30], [170, 50]]) {
    const d = angleDir(yaw, pitch), a = lookAngles([0, 0, 0], d, yaw);
    near(a[0], yaw, 1e-9, 'yaw'); near(a[1], pitch, 1e-9, 'pitch');
  }
  const a = lookAngles([0, 0, 0], angleDir(-175, 0), 170);
  near(a[0], 185, 1e-9, 'yaw kept within half a turn of near');
  const down = lookAngles([0, 1.6, 0], [0, 0, 1]);
  assert.ok(down[1] > 50 && down[1] < 60, 'pitch is positive looking down');
});

test('the head stays within what a neck can do', () => {
  assert.deepEqual(clampHead(120, -70), [HEAD_LIMITS.yaw, -HEAD_LIMITS.up]);
  assert.deepEqual(clampHead(-120, 90), [-HEAD_LIMITS.yaw, HEAD_LIMITS.down]);
  assert.deepEqual(clampHead(30, 10), [30, 10]);
  assert.ok(HEAD_LIMITS.neck > 0 && HEAD_LIMITS.neck < 1, 'neck and head share the turn');
});

test('a target swinging round behind the body never flips the head from one shoulder to the other', () => {
  // the chest turns hard away from the ball (a pull): the target's yaw from where the chest faces goes on round past
  // 180, up to 180 + the limit (beyond that it has come into view on the other side)
  for (const dir of [1, -1]) {
    let prev = null, head = null;
    for (let k = 0; k <= 180 + HEAD_LIMITS.yaw - 41; k++) {
      const raw = ((dir * (40 + k) + 180) % 360 + 360) % 360 - 180;        // what atan2 gives: wraps at ±180
      const yT = unwrapYaw(raw, prev); prev = yT;
      const [y] = headTarget(10, yT, 20);
      if (head != null) assert.ok(Math.abs(y - head) <= 1 + 1e-9, `dir ${dir}: no jump at ${raw} (${head} -> ${y})`);
      if (k > 60) assert.equal(y, dir * HEAD_LIMITS.yaw, 'pinned at the shoulder it went round');
      head = y;
    }
  }
  assert.equal(unwrapYaw(-170, 175), 190, 'carries on past 180');
  assert.equal(unwrapYaw(-90, 260), -90, 'nearly all the way round: the short way again');
  assert.equal(unwrapYaw(-170, null), -170, 'a fresh start takes it as it is');
  assert.equal(unwrapYaw(-100, 85, HEAD_LIMITS, 80), -100, 'over the top (near straight down): taken as it is');
  // nearly straight down the target's yaw means little: the clip's yaw is kept, so its wobble cannot spin the head
  near(headTarget(30, -60, 89)[0], 30, 1e-9, 'straight down: clip yaw');
  near(headTarget(30, 60, 89)[0], 30, 1e-9, 'straight down: clip yaw');
  near(headTarget(30, -60, 50)[0], -60, 1e-9, 'well off the vertical: the target yaw');
  assert.deepEqual(headTarget(0, 200, 70), [HEAD_LIMITS.yaw, HEAD_LIMITS.down], 'within the neck');
});

test('the head turns no faster than a head can, whatever the target does', () => {
  // a target swinging 84° of yaw in one frame while looking well down (the ball dropping under the eyes)
  for (const fps of [30, 60, 144]) {
    const maxDeg = HEAD_LIMITS.rate / fps, cur = [85, 55];
    const out = limitTurn(cur, [1, 55], maxDeg);
    const turn = Math.hypot((out[0] - 85) * Math.cos(55 * Math.PI / 180), out[1] - 55);
    near(turn, maxDeg, 1e-9, `${fps} fps: one frame's turn at most`);
    assert.ok(out[0] < 85 && out[0] > 1, 'on its way');
    // and it gets there over a few frames, the same time whatever the frame rate
    let a = [85, 55], n = 0;
    while (Math.abs(a[0] - 1) > 1e-9 && n < 1000) { limitTurn(a, [1, 55], maxDeg, a); n++; }
    near(n / fps, (84 * Math.cos(55 * Math.PI / 180)) / HEAD_LIMITS.rate, 1 / fps + 1e-9, `${fps} fps: time to turn`);
  }
  assert.deepEqual(limitTurn([10, 5], [12, 6], 30), [12, 6], 'a small move is not slowed');
});

test('the striker watches the ball onto the bat, holds, then lets the clip have the head back', () => {
  const tEnd = 1.0, hold = 0.22;
  let lastW = 1, lastAt = -Infinity;
  for (let t = 0; t <= 2; t += 0.005) {
    const g = strikerGazeAt(t, tEnd, hold);
    assert.ok(g.at <= tEnd + 1e-12, 'never looks past the point of contact');
    assert.ok(g.at >= lastAt - 1e-12, 'path time never goes back');
    assert.ok(g.w <= lastW + 1e-12 && g.w >= 0 && g.w <= 1, 'weight only falls, within 0..1');
    if (t <= tEnd + hold) assert.equal(g.w, 1, 'full weight through the hold');
    if (t >= tEnd + hold + GAZE.release) assert.equal(g.w, 0, 'released');
    if (t + 2 / GAZE.omega < tEnd) near(g.at, t + 2 / GAZE.omega, 1e-12, 'eyes lead by the spring lag');
    lastW = g.w; lastAt = g.at;
  }
});

test('how long each kind of stroke keeps the eyes on the contact point', () => {
  assert.equal(gazeHold('shot_defend'), GAZE.holdDefend);
  assert.equal(gazeHold('shot_defendBack'), GAZE.holdDefend);
  assert.equal(gazeHold('shot_leave'), GAZE.holdLeave);
  assert.equal(gazeHold(null), GAZE.holdLeave);
  for (const s of ['shot_pull', 'shot_hook', 'shot_sweep', 'shot_sweepPhys']) assert.equal(gazeHold(s), GAZE.holdTurn);
  for (const s of ['shot_straightDrive', 'shot_coverDrive', 'shot_flick', 'shot_punch', 'shot_cut', 'shot_lofted', 'shot_stepOut',
    'shot_punchPhys', 'shot_cutPhys', 'shot_loftedPhys', 'shot_stepOutPhys']) assert.equal(gazeHold(s), GAZE.holdShot);
  assert.ok(GAZE.holdDefend > GAZE.holdShot && GAZE.holdShot > GAZE.holdTurn && GAZE.holdTurn > GAZE.holdLeave, 'a block longest, a leave shortest');
});
