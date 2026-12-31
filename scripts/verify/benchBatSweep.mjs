// BatSweep's cost per call in Node (no browser): at(t), batAt in the delivery frame, pointVelocity (two more
// evaluations) and solveAim (aimShot's three passes), worn and built-in bodies.
//   node scripts/verify/benchBatSweep.mjs
import { CONTACT_T } from '../../src/scene/Animations.js';
import { BatSweep, newBatFrame } from '../../src/game/BatSweep.js';

const aim = { clip: 'shot_coverDrive', d: [0.05, -0.05, 0.1], t: CONTACT_T, sigma: 0.085, miss: null, missT: 0 };
const place = { x: -0.32, z: 9.1, yaw: Math.PI / 2, scale: 1.02 };
const bench = (label, n, fn) => {
  for (let i = 0; i < Math.min(2000, n); i++) fn(i);
  const t = process.hrtime.bigint();
  for (let i = 0; i < n; i++) fn(i);
  const us = Number(process.hrtime.bigint() - t) / 1e3 / n;
  console.log(`${label.padEnd(44)} ${us.toFixed(2)} µs`);
};
for (const body of ['fielder', null]) {
  const s = new BatSweep({ clip: 'shot_coverDrive', t0: 0, rate: 1.2, aim, ...place, missed: false, body });
  const f = newBatFrame(), name = body || 'built-in';
  bench(`${name}: at(t)`, 50000, i => s.at((i % 200) * 0.003, f));
  bench(`${name}: batAt(clip, ct, aim, place)`, 50000, i => s.batAt('shot_pull', (i % 200) * 0.005, f, aim, place));
  bench(`${name}: pointVelocity(t, middle)`, 20000, i => s.pointVelocity((i % 200) * 0.003));
  const nat = s.batAt('shot_coverDrive', CONTACT_T, newBatFrame(), null, null);
  const ball = [nat.sweet[0] + 0.05, nat.sweet[1] - 0.04, nat.sweet[2] + 0.08];
  bench(`${name}: solveAim(clip, ball)`, 5000, () => s.solveAim('shot_coverDrive', ball));
}
// garbage per call: the heap's growth over a run with no collection in it (a PerformanceObserver watches; fewer calls
// till one fits). Before P2 this assumed there was none in 2000 calls, and so under-reported it (73 bytes).
const s = new BatSweep({ clip: 'shot_coverDrive', t0: 0, rate: 1.2, aim, ...place, missed: false });
const f = newBatFrame();
for (let i = 0; i < 5000; i++) s.at((i % 200) * 0.003, f);
if (globalThis.gc) {
  const { PerformanceObserver } = await import('node:perf_hooks');
  let gcs = 0;
  new PerformanceObserver(l => { gcs += l.getEntries().length; }).observe({ entryTypes: ['gc'] });
  const settle = () => new Promise(r => setTimeout(r, 30));
  let bytes = null, calls = 0;
  for (const n of [2000, 500, 100, 20]) {
    for (let tries = 0; tries < 3 && bytes == null; tries++) {
      globalThis.gc(); await settle();
      const g0 = gcs, h0 = process.memoryUsage().heapUsed;
      for (let i = 0; i < n; i++) s.at((i % 200) * 0.003, f);
      const h1 = process.memoryUsage().heapUsed;
      await settle();
      if (gcs === g0) { bytes = (h1 - h0) / n; calls = n; }
    }
    if (bytes != null) break;
  }
  console.log(bytes == null ? 'at(t): a collection fell in every run' : `at(t): ${bytes.toFixed(0)} bytes allocated per call (${calls} calls, no collection between), nearly all in the clip sampler (Animations.js) the drawn game also uses`);
} else console.log('run with node --expose-gc for the bytes allocated per call');
