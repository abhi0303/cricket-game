import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runQuick, BASELINE_PATH, SHOT_INPUTS, userBall } from '../scripts/battingBaseline.mjs';

const stored = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));

test('legacy batting still produces the P0 baseline exactly (outcomes and RNG draw order)', () => {
  const q = runQuick();
  assert.equal(q.cpu.n, stored.quick.cpu.n, 'AI v AI balls');
  assert.equal(q.user.n, stored.quick.user.n, 'human-batted balls');
  assert.equal(q.cpu.fingerprint, stored.quick.cpu.fingerprint, 'AI v AI fingerprint (node scripts/battingBaseline.mjs --check for the full set)');
  assert.equal(q.user.fingerprint, stored.quick.user.fingerprint, 'human batting fingerprint');
});

test('the baseline harness plays every shot input it says it does', () => {
  const want = {
    'defend-front': ['defend', 'front'], 'defend-back': ['defend', 'back'], straightDrive: ['straightDrive', 'front'],
    coverDrive: ['coverDrive', 'front'], flick: ['flick', 'front'], punch: ['punch', 'back'], cut: ['cut', 'back'],
    pull: ['pull', 'back'], hook: ['hook', 'back'], lofted: ['lofted', 'front'], stepOut: ['lofted', 'front'],
    sweep: ['sweep', 'front'], leave: ['leave', 'back'],
  };
  for (const input of SHOT_INPUTS) {
    const r = userBall({ seed: 1001, kind: 'spin', input, err: 0, guard: 0.25 });
    assert.ok(r && r.offered, `${input.name} offered`);
    assert.deepEqual([r.shot, r.foot], want[input.name], input.name);
    assert.equal(r.stepOut, input.name === 'stepOut', `${input.name} step-out`);
    assert.equal(r.guard, 0.25, 'guard moved before the run-up');
  }
});
