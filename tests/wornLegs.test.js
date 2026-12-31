// The worn body's legs, headless (P3A): WornLegs.wornShin against shins captured from the running game (RiggedBody
// posing the worn model from ours: scripts/verify/capturePads.mjs --check --fixture), so BatContact's pads are where
// the player's pads are drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wornShin } from '../src/game/WornLegs.js';
import { BatSweep, newBatFrame } from '../src/game/BatSweep.js';
import { CONTACT_T } from '../src/scene/Animations.js';
import { WORN_RIG } from '../src/scene/Rig.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/worn-shins.json', import.meta.url), 'utf8'));

test('the headless worn shins are the drawn ones: within 0.01 mm and 0.01 degrees over every stroke', () => {
  const legs = WORN_RIG[fixture.body].legs, f = newBatFrame(), out = { p: [0, 0, 0], q: [0, 0, 0, 1] };
  let dp = 0, dq = 0, ours = 0;
  const clips = new Set();
  for (const s of fixture.samples) {
    const aim = s.d ? { clip: s.clip, d: s.d, t: CONTACT_T, sigma: 0.085, miss: null, missT: 0 } : null;
    const sweep = new BatSweep({ clip: s.clip, t0: 0, rate: 1, aim, x: 0, z: 0, yaw: 0, scale: 1, missed: false, body: fixture.body });
    if (!sweep.batAt(s.clip, s.ct, f, aim)) continue;
    assert.equal(wornShin(legs, sweep.rig, s.side, out, 1), out, 'into the object given');
    dp = Math.max(dp, Math.hypot(out.p[0] - s.p[0], out.p[1] - s.p[1], out.p[2] - s.p[2]));
    const dot = Math.abs(out.q[0] * s.q[0] + out.q[1] * s.q[1] + out.q[2] * s.q[2] + out.q[3] * s.q[3]);
    dq = Math.max(dq, 2 * Math.acos(Math.min(1, dot)));
    // the shins P2 hung the pads on (ours): not where the worn ones are drawn
    const S = sweep.rig.shin[s.side].p;
    ours = Math.max(ours, Math.hypot(S[0] - s.p[0], S[1] - s.p[1], S[2] - s.p[2]));
    clips.add(s.clip);
  }
  assert.ok(fixture.samples.length > 200 && clips.size >= 10, `${fixture.samples.length} samples over ${clips.size} clips`);
  assert.ok(dp < 1e-5, `knee ${(dp * 1000).toFixed(4)} mm`);
  assert.ok(dq * 180 / Math.PI < 0.01, `shin ${(dq * 180 / Math.PI).toFixed(4)} deg`);
  assert.ok(ours > 0.005, `our own knees are ${(ours * 1000).toFixed(1)} mm from the worn ones at most`);
});

test('the fixture belongs to the worn model and pads in use', () => {
  assert.equal(WORN_RIG.fielder.sha256, '8ea10522edb1dc2d7c30e0e28a7fa58dd65005b2b0fc119009969aa6d23ac476', 'a new model: run capturePads.mjs again (and --check --fixture)');
  const L = WORN_RIG.fielder.legs;
  for (const side of ['L', 'R']) {
    assert.equal(L.thigh[side].knee.length, 3);
    assert.ok(Math.abs(L.thigh[side].scale[2] - 1) > 1e-5, 'the thighs\' own scale is not uniform (it shears the shin), and the solve keeps it');
  }
});
