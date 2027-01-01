// P3D-D0, the physical launch's decisions, dumped and compared bit for bit: every decision PhysicalLaunch.plan makes on
// the seeded grids (the human grid with its guard sweep, at 60 Hz and the quick grid at 30 and 144 Hz; the AI matches),
// with the ball's record, one JSON line each, in a fixed order. A later change that is meant to change nothing (a new
// parameter left at its default) is checked by dumping again and comparing: every line must be identical.
//
// A line is { set, shape, i, decision } (as plan() returned it, written at once) or { set, shape, i, record } (the ball
// played out: battingBaseline.ballRecord with the physical fields). The decision's `ms` (the time the plan took) is left
// out, as is the record's; typed arrays (the shared clip path the re-timing carries) are written as their length and an
// FNV-1a hash of their bytes. Numbers are written as JSON writes them (the shortest text that reads back to the same
// double), so equal lines mean equal bits. Compare dumps made on one machine: V8's transcendental Math functions differ
// in their last bits between architectures (arm64 macOS and x64 Linux), and so do the launch's numbers (by up to
// about 1e-10; every discrete result the same). tests/p3cEquivalence.test.js also checks a rounded hash for that.
//
//   node scripts/verify/decisionDump.mjs [--quick] [--shapes model,builtin] [--launcher '{}'] [--intent game|d2|none|speed=N] --out dump.jsonl
//   node scripts/verify/decisionDump.mjs --compare a.jsonl b.jsonl
import { createWriteStream, readFileSync } from 'node:fs';
import { CONFIG, SHOT_INPUTS, runCpu, userBall } from '../battingBaseline.mjs';
import { intentOption } from './lib/measure.mjs';
import { PhysicalLaunch } from '../../src/game/PhysicalLaunch.js';

globalThis.performance ??= { now: () => Date.now() };
const arg = k => (i => (i > 0 ? process.argv[i + 1] : null))(process.argv.indexOf(k));
const log = (...a) => console.error(...a);

function fnvBytes(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
/** JSON.stringify's replacer: no timings, typed arrays as their length and hash. */
function replacer(k, v) {
  if (k === 'ms') return undefined;
  if (ArrayBuffer.isView(v)) return { typed: v.constructor.name, length: v.length, fnv: fnvBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
  return v;
}

// ------------------------------------------------------------------ compare
if (process.argv.includes('--compare')) {
  const i = process.argv.indexOf('--compare'), A = readFileSync(process.argv[i + 1], 'utf8').split('\n').filter(Boolean), B = readFileSync(process.argv[i + 2], 'utf8').split('\n').filter(Boolean);
  const diffs = (a, b, path = '', out = []) => {
    if (out.length > 12) return out;
    if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || a === null || b === null || typeof a !== 'object') {
      if (!Object.is(a, b)) out.push(`${path || '.'}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
      return out;
    }
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffs(a[k], b[k], `${path}.${k}`, out);
    return out;
  };
  let same = 0, shown = 0;
  const n = Math.max(A.length, B.length), bySet = {};
  for (let j = 0; j < n; j++) {
    if (A[j] === B[j]) { same++; continue; }
    const a = A[j] ? JSON.parse(A[j]) : null, b = B[j] ? JSON.parse(B[j]) : null, s = `${a?.set ?? b?.set} ${a?.shape ?? b?.shape}`;
    bySet[s] = (bySet[s] || 0) + 1;
    if (shown++ < 5) log(`line ${j + 1} (${s}, #${a?.i ?? b?.i}) differs:\n  ` + diffs(a, b).join('\n  '));
  }
  console.log(JSON.stringify({ a: A.length, b: B.length, identical: same, different: n - same, bySet }));
  process.exit(n === same ? 0 : 1);
}

// ------------------------------------------------------------------ dump
const QUICK = process.argv.includes('--quick'), OUT = arg('--out');
if (!OUT) throw new Error('--out file.jsonl');
const OPTS = arg('--launcher') ? JSON.parse(arg('--launcher')) : {};
const INTENT = intentOption(arg('--intent') ?? undefined);   // game (default: D3, speed and stick turn), d2 (speed only), none (P3C) or speed=N
const SHAPES = (arg('--shapes') || 'model,builtin').split(',');
const range = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const out = createWriteStream(OUT);
let lines = 0;
const t0 = performance.now();
for (const shape of SHAPES) {
  const launcher = new PhysicalLaunch({ ...OPTS, shape, intent: INTENT.intent }).warm();
  // every decision as plan() returns it, in order; every ball's record after it is played out
  const plan = launcher.plan.bind(launcher);
  let set = null, di = 0;
  launcher.plan = sim => {
    const d = plan(sim);
    out.write(JSON.stringify({ set, shape, i: di++, decision: d }, replacer) + '\n'); lines++;
    return d;
  };
  const record = (i, r) => { out.write(JSON.stringify({ set, shape, i, record: r }, replacer) + '\n'); lines++; };
  // the human grid (and its guard sweep) at 60 Hz, the quick grid at 30 and 144 Hz
  const U = QUICK ? { ...CONFIG.user, seeds: [1001, 1004] } : CONFIG.user, G = U.guardSweep;
  const grids = [['user', U, 60], ['user.guards', { ...U, ...G }, 60], ['user.30', CONFIG.quick.user, 30], ['user.144', CONFIG.quick.user, 144]];
  for (const [name, spec, hz] of grids) {
    set = name; di = 0;
    let i = 0;
    for (const kind of spec.kinds) for (const guard of spec.guards) for (const input of SHOT_INPUTS) for (const err of spec.timingErrors) for (const seed of range(spec.seeds)) {
      userBall({ seed, kind, input, err, guard, launcher, hz, inspect: (sim, r) => record(i, r) });
      i++;
    }
  }
  // the AI matches
  const cpu = QUICK ? [{ ...CONFIG.cpu[0], seeds: [1, 2] }] : CONFIG.cpu;
  for (const spec of cpu) {
    set = `cpu.${spec.name}`; di = 0;
    runCpu(spec, { launcher }).forEach((r, i) => record(i, r));
  }
  log(`${shape}: ${Math.round(performance.now() - t0)} ms`);
}
out.end(() => log(`${lines} lines to ${OUT}`));
