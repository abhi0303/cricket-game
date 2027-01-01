// P3D-D1: the physical launch with every P3D parameter at its default decides exactly as P3C did. The fixture holds an
// FNV-1a hash of every decision PhysicalLaunch.plan returned, and of every ball's record, on a small seeded grid (both
// bats, human and AI batting), written from the P3C code (commit dff6a15, before D1); a change meant to change
// nothing must leave every hash as it was. (scripts/verify/decisionDump.mjs does the same over the full grids.)
//
//   P3C_FIXTURE_WRITE=1 node --test tests/p3cEquivalence.test.js    rewrite the fixture (only from code known to be P3C)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { SHOT_INPUTS, runCpu, userBall } from '../scripts/battingBaseline.mjs';
import { PhysicalLaunch } from '../src/game/PhysicalLaunch.js';

globalThis.performance ??= { now: () => Date.now() };
const FIXTURE = new URL('./fixtures/p3c-decisions.json', import.meta.url);
const GRID = { seeds: [1001, 1002], kinds: ['pace', 'spin'], errs: [-0.05, 0, 0.05], guards: [0, 0.25], cpu: { name: 't20', format: 'limited', overs: 20, difficulty: 'normal', seeds: [1, 1], maxBalls: 60 } };

function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
function fnvBytes(b) {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
// as decisionDump: no timings, typed arrays (the shared clip path) as their length and hash
const replacer = (k, v) => (k === 'ms' ? undefined : ArrayBuffer.isView(v) ? { typed: v.constructor.name, length: v.length, fnv: fnvBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) } : v);

function hashes(makeLauncher) {
  const out = {};
  for (const shape of ['model', 'builtin']) {
    const launcher = makeLauncher(shape), plan = launcher.plan.bind(launcher), H = [];
    launcher.plan = sim => { const d = plan(sim); H.push(fnv(JSON.stringify(d, replacer))); return d; };
    for (const kind of GRID.kinds) for (const guard of GRID.guards) for (const input of SHOT_INPUTS) for (const err of GRID.errs) for (let seed = GRID.seeds[0]; seed <= GRID.seeds[1]; seed++) {
      userBall({ seed, kind, input, err, guard, launcher, inspect: (sim, r) => H.push('r' + fnv(JSON.stringify(r, replacer))) });
    }
    for (const r of runCpu(GRID.cpu, { launcher })) H.push('c' + fnv(JSON.stringify(r, replacer)));
    out[shape] = H;
  }
  return out;
}

test('P3D-D1: with the P3D parameters at their defaults the physical launch decides exactly as P3C', () => {
  const got = hashes(shape => new PhysicalLaunch({ shape }).warm());
  if (process.env.P3C_FIXTURE_WRITE) {
    writeFileSync(FIXTURE, JSON.stringify({ note: 'P3C decisions (commit dff6a15): tests/p3cEquivalence.test.js', grid: GRID, hashes: got }) + '\n');
    return;
  }
  const want = JSON.parse(readFileSync(FIXTURE, 'utf8')).hashes;
  for (const shape of Object.keys(want)) {
    assert.equal(got[shape].length, want[shape].length, `${shape}: as many decisions and records`);
    const bad = got[shape].map((h, i) => (h === want[shape][i] ? null : i)).filter(i => i != null);
    assert.deepEqual(bad.slice(0, 10), [], `${shape}: ${bad.length} of ${want[shape].length} differ`);
  }
});

test('P3D-D1: a launcher whose intent asks for nothing (none, empty, all zero) decides exactly as P3C too', () => {
  const NEUTRAL = [() => null, () => ({}), () => ({ phase: 0, speed: null, yaw: 0, pivot: [0.3, 0.1], twist: 0 })];
  let k = 0;
  const got = hashes(shape => new PhysicalLaunch({ shape, intent: (sim, P) => NEUTRAL[k++ % NEUTRAL.length](sim, P) }).warm());
  assert.ok(k > 100, `the intent was asked for (${k} times)`);
  const want = JSON.parse(readFileSync(FIXTURE, 'utf8')).hashes;
  for (const shape of Object.keys(want)) assert.deepEqual(got[shape], want[shape], shape);
});
