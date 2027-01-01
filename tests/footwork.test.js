import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIPS, getClip, emptyPose, blendPose, copyPose, CONTACT_T, ATTACK_AIM, BEATEN_OF, BEATEN_AT, STEP_OUT, STEP_OUT_END, JOINTS } from '../src/scene/Animations.js';

const sample = (name, t) => getClip(name).sample(t, emptyPose());
const SHOTS = Object.keys(CLIPS).filter(k => k.startsWith('shot_'));
const BEATEN = Object.keys(CLIPS).filter(k => k.startsWith('beaten_') && k !== 'beaten_');
const DT = 1 / 240;
const lifted = f => (f[4] || 0) > 1e-4;

test('a foot only moves while it is off the ground: no sliding on a planted foot', () => {
  for (const name of [...SHOTS, ...BEATEN]) {
    const dur = getClip(name).dur;
    let prev = null; const slide = { ftL: 0, ftR: 0 };
    for (let t = 0; t <= dur + 1e-9; t += DT) {
      const p = sample(name, t);
      if (prev) for (const k of ['ftL', 'ftR']) if (!lifted(prev[k]) && !lifted(p[k])) slide[k] += Math.hypot(p[k][0] - prev[k][0], p[k][1] - prev[k][1]);
      prev = p;
    }
    for (const k of ['ftL', 'ftR']) assert.ok(slide[k] < 0.002, `${name} ${k} slides ${(slide[k] * 1000).toFixed(1)} mm while planted`);
  }
});

test('every stroke, leave and miss walks back into the guard and ends in it (down the pitch after a charge)', () => {
  const guard = sample('stance', 0);
  for (const name of [...SHOTS, ...BEATEN]) {
    const end = sample(name, getClip(name).dur), at = /stepOut(Phys)?$/.test(name) ? STEP_OUT_END : 0;
    for (const k of ['ftL', 'ftR']) {
      assert.ok(Math.abs(end[k][0] - at - guard[k][0]) < 0.01 && Math.abs(end[k][1] - guard[k][1]) < 0.01, `${name} ${k} on its mark`);
      assert.ok(!lifted(end[k]), `${name} ${k} down`);
    }
    assert.ok(Math.hypot(end.root[0] - at - guard.root[0], end.root[1] - guard.root[1], end.root[2] - guard.root[2]) < 0.01, `${name} body in the guard`);
    assert.ok(Math.hypot(end.bat.H[0] - at - guard.bat.H[0], end.bat.H[1] - guard.bat.H[1], end.bat.H[2] - guard.bat.H[2]) < 0.01, `${name} bat grounded in the guard`);
    for (const j of JOINTS) for (let i = 0; i < 3; i++) assert.ok(Math.abs(end[j][i] - guard[j][i]) < 0.5, `${name} ${j} back in the guard`);
  }
});

test('the recovery carries the bat down without flipping it over', () => {
  const dir = p => { const d = [0, 1, 2].map(i => p.bat.T[i] - p.bat.H[i]), l = Math.hypot(...d); return d.map(v => v / l); };
  for (const name of [...SHOTS, ...BEATEN]) {
    const clip = getClip(name), from = 0.6;   // after the follow-through (a stroke) or the startled lift out of the way (a miss)
    let prev = null, peak = 0, at = 0;
    for (let t = from; t <= clip.dur; t += DT) {
      const u = dir(clip.sample(t, emptyPose()));
      if (prev) { const w = Math.acos(Math.min(1, u[0] * prev[0] + u[1] * prev[1] + u[2] * prev[2])) / DT * 180 / Math.PI; if (w > peak) { peak = w; at = t; } }
      prev = u;
    }
    assert.ok(peak < 1200, `${name} bat turns at ${peak.toFixed(0)}°/s at ${at.toFixed(2)} (clip time)`);
  }
});

test('attacking strokes transfer the weight: onto the front foot forward, the back heel up and pivoting', () => {
  const stance = sample('stance', 0);
  for (const s of ['straightDrive', 'coverDrive', 'flick', 'lofted']) {
    const back = sample('shot_' + s, 0), c = sample('shot_' + s, CONTACT_T), f = sample('shot_' + s, 0.48);
    assert.ok(c.root[0] > stance.root[0] + 0.2, `${s}: hips forward over the front foot`);
    assert.ok(c.ftL[0] > back.ftL[0] + 0.3, `${s}: front foot strides out`);
    assert.ok(c.shinL[0] > 25, `${s}: front knee bent at contact`);
    assert.ok(f.ftR[3] > c.ftR[3] && f.ftR[2] > back.ftR[2] + 10, `${s}: back heel up and the foot turning through`);
    assert.ok(Math.hypot(f.ftR[0] - back.ftR[0], f.ftR[1] - back.ftR[1]) < 1e-3, `${s}: on the same spot (a pivot, not a slide)`);
  }
  for (const s of ['punch', 'cut', 'pull', 'hook']) {
    const c = sample('shot_' + s, CONTACT_T);
    assert.ok(c.ftR[0] < stance.ftR[0] - 0.04 && c.ftR[1] > stance.ftR[1] + 0.1, `${s}: back foot back and across`);
    assert.ok(c.root[0] < stance.root[0], `${s}: weight back`);
    assert.ok(!lifted(c.ftR) && !lifted(c.ftL), `${s}: both feet down at contact`);
  }
});

test('the charge: three steps down the pitch, planted at contact, body and bat carried with it', () => {
  for (const [name, of] of [['shot_stepOut', 'shot_lofted'], ['shot_stepOutPhys', 'shot_loftedPhys']]) charge(getClip(name), getClip(of));
});
function charge(clip, lofted) {
  const L = clip.feet.steps('L').filter(s => s[1] <= CONTACT_T + 1e-9), R = clip.feet.steps('R').filter(s => s[1] <= CONTACT_T + 1e-9);
  assert.equal(L.length, 2, 'front foot out twice');
  assert.equal(R.length, 1, 'back foot skips up once');
  assert.ok(L[0][1] <= R[0][0] + 1e-9 && R[0][1] <= L[1][0] + 1e-9, 'one foot at a time: front, back, front');
  const c = clip.sample(CONTACT_T, emptyPose()), lc = lofted.sample(CONTACT_T, emptyPose());
  assert.ok(!lifted(c.ftL) && !lifted(c.ftR), 'planted at contact');
  assert.ok(Math.abs(c.root[0] - lc.root[0] - STEP_OUT) < 1e-6, 'body carried STEP_OUT down the pitch');
  assert.ok(Math.abs(c.bat.H[0] - lc.bat.H[0] - STEP_OUT) < 1e-6, 'bat carried with it (same swing)');
  let last = -Infinity;
  for (let t = 0; t <= CONTACT_T; t += DT) { const x = clip.shiftAt(t); assert.ok(x >= last - 1e-12, 'never back up the pitch'); last = x; }
  // each foot stays ahead of where it was: no foot steps backwards during the charge
  for (const k of ['ftL', 'ftR']) { let x = -Infinity; for (let t = 0; t <= CONTACT_T; t += DT) { const f = clip.sample(t, emptyPose())[k]; assert.ok(f[0] >= x - 1e-6, `${k} forward only`); x = f[0]; } }
}

test('aim offsets move a foot only while it is in the air, out before contact and back in the recovery', () => {
  for (const [name, a] of Object.entries(ATTACK_AIM)) {
    const clip = getClip(name), dur = clip.dur;
    assert.ok(a.max > 0 && a.max <= 0.3, `${name} limit`);
    for (const [side, f] of Object.entries(a.feet)) {
      const steps = clip.feet.steps(side).map(s => s.join());
      const lift = ([t0, t1]) => { let m = 0; for (let t = t0; t <= t1; t += DT) m = Math.max(m, clip.sample(t, emptyPose())['ft' + side][4] || 0); return m; };
      if (name.startsWith('beaten_')) assert.deepEqual(f.in, [-1, -0.5], `${name}: planted from the start`);
      else {
        assert.ok(f.in[1] <= CONTACT_T + 1e-9, `${name} ${side}: in by contact`);
        assert.ok(steps.includes(f.in.join()), `${name} ${side}: the in window is one of its steps`);
        assert.ok(lift(f.in) > 0.02, `${name} ${side}: lifted on the way in`);
      }
      assert.ok(f.out[0] > CONTACT_T && f.out[1] <= dur, `${name} ${side}: out window in the recovery`);
      assert.ok(steps.includes(f.out.join()), `${name} ${side}: the out window is one of its steps`);
      assert.ok(lift(f.out) > 0.02, `${name} ${side}: lifted on the way back`);
    }
    if (a.window) assert.ok(a.window[0] < a.window[1] && a.window[1] <= a.window[2] && a.window[2] < a.window[3], `${name} window order`);
    if (!name.startsWith('beaten_')) assert.equal(ATTACK_AIM[a.beaten] && a.beaten, BEATEN_OF[name], `${name} beaten profile`);
  }
});

test('a miss carries on from where the stroke was (no jump when the beaten clip takes over)', () => {
  for (const shot of SHOTS) {
    if (shot === 'shot_leave') { assert.equal(BEATEN_OF[shot], undefined, 'a leave is never beaten'); continue; }
    const b = BEATEN_OF[shot];
    assert.ok(CLIPS[b], `${shot} has ${b}`);
    const s = sample(shot, BEATEN_AT), p = sample(b, 0);
    for (const k of ['root', 'ftL', 'ftR']) for (let i = 0; i < 2; i++) assert.ok(Math.abs(s[k][i] - p[k][i]) < 1e-6, `${b} ${k} matches`);
    for (const k of ['H', 'T']) for (let i = 0; i < 3; i++) assert.ok(Math.abs(s.bat[k][i] - p.bat[k][i]) < 1e-6, `${b} bat ${k} matches`);
    for (const j of JOINTS) for (let i = 0; i < 3; i++) assert.ok(Math.abs(s[j][i] - p[j][i]) < 1e-6, `${b} ${j} matches`);
  }
});

test('the gaze channel copies by value and fades in or out when a blend has it on one side only', () => {
  const a = emptyPose(), b = emptyPose();
  a.gaze = [40, 10, 1];
  const c = copyPose(emptyPose(), a);
  assert.deepEqual(c.gaze, [40, 10, 1]);
  assert.notEqual(c.gaze, a.gaze, 'a copy, not the same array');
  const keep = c.gaze; copyPose(c, a); assert.equal(c.gaze, keep, 'copied into the array it has (no allocation)');
  copyPose(c, b); assert.equal(c.gaze, null, 'cleared');
  assert.deepEqual(blendPose(emptyPose(), a, b, 0.25).gaze, [40, 10, 0.75], 'fades out');
  assert.deepEqual(blendPose(emptyPose(), b, a, 0.25).gaze, [40, 10, 0.25], 'fades in');
  b.gaze = [60, 30, 0];
  assert.deepEqual(blendPose(emptyPose(), a, b, 0.5).gaze, [50, 20, 0.5], 'lerps');
  assert.equal(blendPose(emptyPose(), emptyPose(), emptyPose(), 0.5).gaze, null);
});
