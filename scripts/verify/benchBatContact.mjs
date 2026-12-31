// BatContact's cost, headless: BatContact.find over every stroke clip (worn body and built-in), a ball through the
// aimed bat's middle, square at the face and down the pitch, and one well clear of the swing (ruled out by the reach
// sphere alone); then the shadow's whole prediction for real deliveries (DeliverySim, the 13 shot inputs). Prints the
// time per search (mean / p95 / max) and its steps, and the heap each search leaves behind: measured between two
// garbage collections with none in the run (a PerformanceObserver watches for them), so it is what find allocates.
//   node --expose-gc scripts/verify/benchBatContact.mjs
import { PerformanceObserver } from 'node:perf_hooks';
import { BatContact, PathBall } from '../../src/game/BatContact.js';
import { BatSweep, newBatFrame, clipReach } from '../../src/game/BatSweep.js';
import { ContactShadow } from '../../src/game/ContactShadow.js';
import { Path } from '../../src/game/BallPhysics.js';
import { CONTACT_T, CLIPS } from '../../src/scene/Animations.js';
import { BATTER_X, STANCE_Z, shotFromInput, contactZ } from '../../src/game/ShotModel.js';
import { SWING_LEAD } from '../../src/game/DeliverySim.js';
import { shotClipFor, shotRate } from '../../src/game/SwingAim.js';
import { playerScale } from '../../src/scene/Rig.js';
import { MatchEngine } from '../../src/game/MatchEngine.js';
import { generateCpuTeam, createDefaultUserTeam } from '../../src/game/TeamManager.js';
import { buildDeliverySim, bowlerKind } from '../../src/game/MatchSim.js';
import { RNG } from '../../src/utils/Random.js';

if (!globalThis.gc) { console.log('run with node --expose-gc'); process.exit(1); }
let gcs = 0;
new PerformanceObserver(list => { gcs += list.getEntries().length; }).observe({ entryTypes: ['gc'] });
const settle = () => new Promise(r => setTimeout(r, 30));   // (lets the observer report a collection first)

const line = (p0, v, T = 2, dt = 1 / 720) => {
  const P = new Path(dt);
  for (let i = 0; i * dt <= T + 1e-12; i++) { const t = i * dt; P.push(t, { x: p0[0] + v[0] * t, y: p0[1] + v[1] * t, z: p0[2] + v[2] * t }, { x: v[0], y: v[1], z: v[2] }); }
  return new PathBall(P, 0);
};
function swing(clip, body, along, rate = 1, scale = 1.02, speed = 30) {
  const tContact = 1, t0 = tContact - CONTACT_T / rate, place = { x: BATTER_X, z: STANCE_Z, yaw: Math.PI / 2, scale };
  const sweep = new BatSweep({ clip, t0, rate, aim: null, ...place, missed: false, body });
  const nat = sweep.batAt(clip, CONTACT_T, newBatFrame(), null, null);
  if (!nat) return null;
  sweep.setShot({ ...sweep.shot, aim: sweep.solveAim(clip, [0, 1, 2].map(i => nat.sweet[i] + nat.z[i] * 0.05)) });
  const f = sweep.batAt(clip, CONTACT_T, newBatFrame());
  const L = [0, 1, 2].map(i => f.sweet[i] + f.z[i] * 0.02), c = Math.cos(place.yaw), s = Math.sin(place.yaw);
  const P = [place.x + scale * (L[0] * c + L[2] * s), scale * L[1], place.z + scale * (-L[0] * s + L[2] * c)];
  const dir = along === 'face' ? [-(f.z[0] * c + f.z[2] * s), -f.z[1], -(-f.z[0] * s + f.z[2] * c)] : along === 'pitch' ? [0, 0, 1] : null;
  const ball = dir ? line(P.map((v, i) => v - dir[i] * speed * tContact), dir.map(v => v * speed)) : line([BATTER_X + 4, 1, STANCE_Z - 30], [0, 0, 30]);
  return { sweep, ball, t0, t1: tContact + 0.25 };
}
/** Heap bytes per call of fn (each call does `per` searches): runs between two collections, fewer calls till one fits. */
async function heapPer(fn, per = 1) {
  for (const n of [200, 50, 10, 3, 1]) for (let tries = 0; tries < 3; tries++) {
    gc(); await settle();
    const g0 = gcs, h0 = process.memoryUsage().heapUsed;
    for (let i = 0; i < n; i++) fn();
    const h1 = process.memoryUsage().heapUsed;
    await settle();
    if (gcs === g0) return (h1 - h0) / (n * per);
  }
  return null;
}
const stats = a => { const s = [...a].sort((x, y) => x - y); return { mean: s.reduce((x, y) => x + y, 0) / s.length, p95: s[Math.floor(0.95 * (s.length - 1))], max: s[s.length - 1] }; };
const us = v => (v * 1000).toFixed(1).padStart(7) + ' µs';

const clips = Object.keys(CLIPS).filter(k => k.startsWith('shot_') && k !== 'shot_leave');
for (const body of ['fielder', null]) clips.forEach(k => clipReach(k, body));   // (worked out once, ahead of play)
console.log(`BatContact.find, ${clips.length} strokes (warm: reach worked out, the code compiled)`);
for (const body of ['fielder', null]) {
  const C = new BatContact({ shape: body ? 'model' : 'builtin' });
  for (const along of ['face', 'pitch', 'clear']) {
    const cases = clips.map(k => swing(k, body, along)).filter(Boolean);
    for (let w = 0; w < 3; w++) for (const x of cases) C.find(x.sweep, x.ball, x.t0, x.t1);
    const ms = [], steps = [];
    let hits = 0;
    for (let rep = 0; rep < 20; rep++) for (const x of cases) {
      const a = performance.now(), r = C.find(x.sweep, x.ball, x.t0, x.t1);
      ms.push(performance.now() - a); steps.push(r.steps); hits += r.hit ? 1 : 0;
    }
    const bytes = await heapPer(() => { for (const x of cases) C.find(x.sweep, x.ball, x.t0, x.t1); }, cases.length);
    const t = stats(ms), st = stats(steps);
    console.log(`  ${(body ? 'worn, model bat' : 'built-in bat').padEnd(16)} ball ${along.padEnd(5)}: ${us(t.mean)} mean, ${us(t.p95)} p95, ${us(t.max)} max | steps ${st.mean.toFixed(1)} mean, ${st.max} max | hits ${hits / 20}/${cases.length} | heap ${bytes == null ? 'n/a' : (bytes / 1024).toFixed(1) + ' KB a search'}`);
  }
}

// the shadow's whole prediction (begin + settle), real deliveries
const S = new ContactShadow();
S.warm('fielder');
const INPUTS = [['defend', 0, 1], ['defend', 0, -1], ['ground', 0, 1], ['ground', 1, 1], ['ground', -1, 1], ['ground', 0, -1], ['ground', 1, -1], ['ground', -1, -1], ['lofted', 0, -1], ['lofted', 0, 0.5], ['lofted', 0, 1], ['advanced', 0, 0], ['leave', 0, 0]];
const runs = [];
for (let seed = 1; seed <= 4; seed++) for (const [button, sx, sy] of INPUTS) {
  const rng = new RNG(1000 + seed), a = createDefaultUserTeam(rng), b = generateCpuTeam(rng, { difficulty: 'normal' });
  const m = new MatchEngine({ teams: [a, b], config: { overs: 5, difficulty: 'normal' }, toss: { winner: a.id, decision: 'bat' } });
  m.setBowler(m.eligibleBowlers().find(i => bowlerKind(m.player(i)) === (seed % 2 ? 'pace' : 'spin')) ?? m.eligibleBowlers()[0]);
  const sim = buildDeliverySim(m, { rng, userTeamId: a.id }), dt = 1 / 60;
  for (let i = 0; i < 20000 && sim.phase !== 'flight'; i++) sim.update(dt);
  const sh = shotFromInput(button, sx, sy, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
  const tz = sim.plan.path.timeAtZ(contactZ(sh.shotId, sh.foot, sh.stepOut));
  if (tz == null) continue;
  const pressT = sim.tRelease + tz - SWING_LEAD * sim.deliveryScale;
  for (let i = 0; i < 20000 && sim.t < pressT; i++) sim.update(dt);
  if (!sim.inputShot({ button, sx, sy, age: (sim.t - pressT) / sim.scale })) continue;
  const ev = sim.drainEvents().find(e => e.type === 'shotStart');
  if (!ev) continue;
  const spec = { clip: shotClipFor(ev.shotId, ev.foot, ev.stepOut), t0: ev.t, rate: shotRate(ev.shotId, ev.t, ev.tContact ?? ev.t + 0.3), aim: null,
    x: BATTER_X + (sim.guard || 0), z: STANCE_Z, yaw: Math.PI / 2, scale: playerScale('p_fixed', 'fielder'), missed: ev.outcome?.result === 'miss', body: 'fielder' };
  const bp = sim.plan.path.at((ev.tContact ?? ev.t + 0.3) - sim.tRelease).p, c = Math.cos(spec.yaw), s = Math.sin(spec.yaw), dx = bp.x - spec.x, dz = bp.z - spec.z;
  if (ev.shotId !== 'leave') spec.aim = new BatSweep(spec).solveAim(spec.clip, [(dx * c - dz * s) / spec.scale, bp.y / spec.scale, (dx * s + dz * c) / spec.scale]);
  runs.push({ spec, path: sim.plan.path, tRelease: sim.tRelease, tContact: ev.tContact ?? ev.t + 0.3, legacy: ev.outcome || { result: ev.shotId === 'leave' ? 'leave' : 'none' } });
}
for (let w = 0; w < 3; w++) for (const r of runs) S.predict(r);
// where the heap goes: one pose of a stroke from the clip sampler the drawn game also uses (Animations.js), and BatSweep's whole bat
const sampler = (await import('../../src/scene/Animations.js')).getClip('shot_coverDrive'), pose = (await import('../../src/scene/Animations.js')).emptyPose();
const sw = swing('shot_coverDrive', 'fielder', 'face'), fr = newBatFrame();
let k = 0;
const perSample = await heapPer(() => { for (let i = 0; i < 100; i++) sampler.sample(0.1 + (k++ % 200) * 1e-3, pose); }, 100);
const perAt = await heapPer(() => { for (let i = 0; i < 100; i++) sw.sweep.at(0.85 + (k++ % 300) * 1e-3, fr); }, 100);
console.log(`heap per pose: the clip sampler ${(perSample / 1024).toFixed(2)} KB, BatSweep.at (sampler, aim, rig, bat) ${(perAt / 1024).toFixed(2)} KB; a search samples the swing about once a millisecond of the window`);
const ms = [];
for (let rep = 0; rep < 10; rep++) for (const r of runs) { const a = performance.now(); S.predict(r); ms.push(performance.now() - a); }
const t = stats(ms);
console.log(`ContactShadow.predict, ${runs.length} real deliveries: ${us(t.mean)} mean, ${us(t.p95)} p95, ${us(t.max)} max (a frame at 60 fps: 16 667 µs)`);
console.log(`(the first shot of a match also works out every stroke's reach once, ahead of play: ContactShadow.warm)`);
