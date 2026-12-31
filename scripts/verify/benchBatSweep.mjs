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
// garbage per call: the heap's growth over a short run (no collection in between), after a full collection
const s = new BatSweep({ clip: 'shot_coverDrive', t0: 0, rate: 1.2, aim, ...place, missed: false });
const f = newBatFrame();
for (let i = 0; i < 5000; i++) s.at((i % 200) * 0.003, f);
if (globalThis.gc) {
  globalThis.gc();
  const h0 = process.memoryUsage().heapUsed;
  for (let i = 0; i < 2000; i++) s.at((i % 200) * 0.003, f);
  console.log(`at(t): ${((process.memoryUsage().heapUsed - h0) / 2000).toFixed(0)} bytes allocated per call`);
} else console.log('run with node --expose-gc for the bytes allocated per call');
