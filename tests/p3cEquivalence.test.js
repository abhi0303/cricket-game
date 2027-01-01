// P3D-D1: the physical launch with every P3D parameter at its default decides exactly as P3C did. The fixture holds,
// for every decision PhysicalLaunch.plan returned and every ball's record on a small seeded grid (both bats, human and
// AI batting), written from the P3C code (bf40980, before D1), two FNV-1a hashes:
// - exact: of the JSON as it is (every number to its last bit), checked only on the platform the fixture was written
//   on (exactOn, e.g. darwin-arm64). V8's transcendental Math functions (sin, cos, exp, pow, atan2, acos, ...) differ
//   in their last bits between architectures (measured: arm64 macOS against x64 Linux, where the deploy's tests run),
//   so the physical launch's numbers do too, by up to about 1e-10 m/s, with every discrete result the same;
// - r6: with every number rounded to 1e-6 first (as battingBaseline's records are, whose P0 fingerprints hold on every
//   platform), checked everywhere.
// A change meant to change nothing must leave every hash as it was. (scripts/verify/decisionDump.mjs does the exact
// comparison over the full grids, on one machine.)
//
//   P3C_FIXTURE_WRITE=1 node --test --test-name-pattern='defaults' tests/p3cEquivalence.test.js
//     rewrite the fixture (only from code known to be P3C's)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { SHOT_INPUTS, runCpu, userBall } from '../scripts/battingBaseline.mjs';
import { PhysicalLaunch } from '../src/game/PhysicalLaunch.js';

globalThis.performance ??= { now: () => Date.now() };
const FIXTURE = new URL('./fixtures/p3c-decisions.json', import.meta.url);
const GRID = { seeds: [1001, 1002], kinds: ['pace', 'spin'], errs: [-0.05, 0, 0.05], guards: [0, 0.25], cpu: { name: 't20', format: 'limited', overs: 20, difficulty: 'normal', seeds: [1, 1], maxBalls: 60 } };
const PLATFORM = `${process.platform}-${process.arch}`;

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
const r6 = v => Math.round(v * 1e6) / 1e6;
// as decisionDump: no timings, typed arrays (the shared clip path) as their length and hash
const exact = (k, v) => (k === 'ms' ? undefined : ArrayBuffer.isView(v) ? { typed: v.constructor.name, length: v.length, fnv: fnvBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) } : v);
// the same, every number to 1e-6 (a typed array's too: one clip path serves many decisions, so once each)
const typedR6 = new WeakMap();
const rounded = (k, v) => {
  if (k === 'ms') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? r6(v) : v;
  if (ArrayBuffer.isView(v)) {
    let h = typedR6.get(v);
    if (!h) { h = { typed: v.constructor.name, length: v.length, r6: fnv(JSON.stringify(Array.from(v, r6))) }; typedR6.set(v, h); }
    return h;
  }
  return v;
};

function hashes(makeLauncher) {
  const out = { exact: {}, r6: {} };
  for (const shape of ['model', 'builtin']) {
    const launcher = makeLauncher(shape), plan = launcher.plan.bind(launcher), E = [], R = [];
    const add = (p, x) => { E.push(p + fnv(JSON.stringify(x, exact))); R.push(p + fnv(JSON.stringify(x, rounded))); };
    launcher.plan = sim => { const d = plan(sim); add('', d); return d; };
    for (const kind of GRID.kinds) for (const guard of GRID.guards) for (const input of SHOT_INPUTS) for (const err of GRID.errs) for (let seed = GRID.seeds[0]; seed <= GRID.seeds[1]; seed++) {
      userBall({ seed, kind, input, err, guard, launcher, inspect: (sim, r) => add('r', r) });
    }
    for (const r of runCpu(GRID.cpu, { launcher })) add('c', r);
    out.exact[shape] = E; out.r6[shape] = R;
  }
  return out;
}

function check(got) {
  const F = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const kinds = F.exactOn === PLATFORM ? ['r6', 'exact'] : ['r6'];
  for (const kind of kinds) for (const shape of Object.keys(F[kind])) {
    const want = F[kind][shape], have = got[kind][shape];
    assert.equal(have.length, want.length, `${kind} ${shape}: as many decisions and records`);
    const bad = have.map((h, i) => (h === want[i] ? null : i)).filter(i => i != null);
    assert.deepEqual(bad.slice(0, 10), [], `${kind} ${shape}: ${bad.length} of ${want.length} differ`);
  }
  return kinds;
}

test('P3D-D1: with the P3D parameters at their defaults the physical launch decides exactly as P3C', t => {
  const got = hashes(shape => new PhysicalLaunch({ shape }).warm());
  if (process.env.P3C_FIXTURE_WRITE) {
    writeFileSync(FIXTURE, JSON.stringify({ note: 'P3C decisions (bf40980): tests/p3cEquivalence.test.js', grid: GRID, exactOn: PLATFORM, exact: got.exact, r6: got.r6 }) + '\n');
    return;
  }
  t.diagnostic(`checked: ${check(got).join(' and ')} (${PLATFORM})`);
});

test('P3D-D1: a launcher whose intent asks for nothing (none, empty, all zero) decides exactly as P3C too', t => {
  const NEUTRAL = [() => null, () => ({}), () => ({ phase: 0, speed: null, yaw: 0, pivot: [0.3, 0.1], twist: 0 })];
  let k = 0;
  const got = hashes(shape => new PhysicalLaunch({ shape, intent: (sim, P) => NEUTRAL[k++ % NEUTRAL.length](sim, P) }).warm());
  assert.ok(k > 100, `the intent was asked for (${k} times)`);
  t.diagnostic(`checked: ${check(got).join(' and ')} (${PLATFORM})`);
});
