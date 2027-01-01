// P3D faces: the cover drive, the flick and the pull played in physical mode with their contact faces anchored
// (Animations.ANCHORED_CLIPS; PhysicalLaunch with faces: 'anchored', as the game's physical mode builds it). The
// faces themselves, where the unturned swing now sends the ball, D3's stick tracking and D2's speeds with them, that
// no turn is still D2's decision, that nothing else changes (the default launcher, the hook, every other stroke, the
// RNG), and frame rates. Human and AI batting, both bats. (The clips that were there before: legacyClips.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhysicalLaunch, GAME_INTENT, SPEED_FIT } from '../src/game/PhysicalLaunch.js';
import { nominalSpeed, nominalSpeedIntent, stickTurn } from '../src/game/ContactIntent.js';
import { RETIME } from '../src/game/SwingTiming.js';
import { BatSweep, newBatFrame } from '../src/game/BatSweep.js';
import { SHOTS } from '../src/game/ShotModel.js';
import { CLIPS, PHYSICAL_CLIPS, ANCHORED_CLIPS, CONTACT_T, emptyPose } from '../src/scene/Animations.js';
import { DeliverySim } from '../src/game/DeliverySim.js';
import { RNG } from '../src/utils/Random.js';
import { SHOT_INPUTS, userBall, runCpu } from '../scripts/battingBaseline.mjs';

globalThis.performance ??= { now: () => Date.now() };
const SHAPES = ['model', 'builtin'];
const THREE = ['coverDrive', 'flick', 'pull'];
const DEG = 180 / Math.PI;
const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
const median = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const withoutMs = v => (Array.isArray(v) ? v.map(withoutMs) : v && typeof v === 'object' && !ArrayBuffer.isView(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'ms').map(([k, x]) => [k, withoutMs(x)])) : v);
const withoutPhysical = r => { const { phys, used, ...rest } = r; return rest; };
const PRE_LAUNCH = ['kind', 'kph', 'len', 'lengthClass', 'lineClass', 'shot', 'foot', 'stepOut', 'dir', 'res', 'edge', 'timing', 'terr', 'reason', 'quality', 'launch', 'dtContact'];
const pick = (r, keys) => Object.fromEntries(keys.map(k => [k, r[k]]));

// the launchers: anchored (the game's physical mode) and P3C-2's faces (the default), each with D2's intent (no
// turn), the game's (D2's with D3's stick turn), and D2's with a turn of zero asked
const zeroTurn = sim => ({ ...nominalSpeedIntent(sim), turn: 0 });
const INTENTS = { none: null, d2: nominalSpeedIntent, game: GAME_INTENT, zero: zeroTurn };
const launchers = new Map();
function launcherOf(shape, intent, faces = 'anchored') {
  const key = `${shape}|${intent}|${faces}`;
  if (!launchers.has(key)) launchers.set(key, new PhysicalLaunch({ shape, intent: INTENTS[intent], faces }).warm());
  return launchers.get(key);
}
/** One human-batted ball with a stick of its own: [kind, button, sx, sy, err, seed]. */
function play([kind, button, sx, sy, err, seed], launcher, hz = 60) {
  let sim = null;
  const record = userBall({ seed, kind, input: { name: `${button} ${sx} ${sy}`, button, sx, sy }, err, guard: 0, launcher, hz, inspect: s => { sim = s; } });
  return { record, sim, d: sim?.physical?.decision ?? null };
}
const named = (kind, name, err, seed) => { const i = SHOT_INPUTS.find(x => x.name === name); return [kind, i.button, i.sx, i.sy, err, seed]; };
/** Every decision a launcher makes while fn runs, with the shot it was for. */
function decisions(launcher, fn) {
  const plan = launcher.plan.bind(launcher), out = [];
  launcher.plan = sim => { const d = plan(sim); out.push({ shot: sim.shot?.shotId, result: sim.shot?.outcome?.result, dirDeg: sim.shot?.dirDeg, d }); return d; };
  try { fn(); } finally { delete launcher.plan; }
  return out;
}

// human batting: the three strokes as the baseline plays them (SHOT_INPUTS), on and off time, pace and spin
const HUMAN = [];
for (const kind of ['pace', 'spin']) for (const name of THREE) for (const err of [-0.05, -0.025, 0, 0.025, 0.05]) for (let seed = 1001; seed <= 1030; seed++) HUMAN.push(named(kind, name, err, seed));
// AI batting: three T20 innings
const AI = { name: 't20', format: 'limited', overs: 20, difficulty: 'normal', seeds: [1, 3] };
const cache = new Map();
const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };
const humanRun = (shape, intent, balls = HUMAN, tag = 'human') => once(`${tag}|${shape}|${intent}`, () => decisions(launcherOf(shape, intent), () => { for (const b of balls) play(b, launcherOf(shape, intent)); }));
const aiRun = (shape, intent, faces = 'anchored') => once(`ai|${shape}|${intent}|${faces}`, () => {
  let records;
  const ds = decisions(launcherOf(shape, intent, faces), () => { records = runCpu(AI, { launcher: launcherOf(shape, intent, faces) }); });
  return { ds, records };
});
const cleanOf = (list, shot) => list.filter(x => x.shot === shot && x.result === 'clean');

// the bat's face at a clip time, in the delivery frame (direction and elevation, degrees): the clip's face normal
// made square to the blade, as BatSweep.fitAndPlace draws it
function faceAt(clip, t) {
  const p = emptyPose();
  CLIPS[clip].sample(t, p);
  const { H, T, F } = p.bat, a = [T[0] - H[0], T[1] - H[1], T[2] - H[2]], la = Math.hypot(...a);
  for (let i = 0; i < 3; i++) a[i] /= la;
  const k = F[0] * a[0] + F[1] * a[1] + F[2] * a[2], f = F.map((x, i) => x - k * a[i]), lf = Math.hypot(...f);
  // root space (+x the bowler, +z the off side) to the delivery frame's direction (+ off side) and elevation
  return { dir: Math.atan2(f[2] / lf, f[0] / lf) * DEG, elev: Math.asin(f[1] / lf) * DEG, H: H.slice() };
}

// ------------------------------------------------------------------------------------------------- the faces

test('the anchored clips: the cover drive, the flick and the pull only; the hook and every other stroke keep theirs', () => {
  assert.deepEqual(ANCHORED_CLIPS, { ...PHYSICAL_CLIPS, shot_coverDrive: 'shot_coverDrivePhys', shot_flick: 'shot_flickPhys', shot_pull: 'shot_pullPhys' });
  assert.deepEqual(PHYSICAL_CLIPS, { shot_punch: 'shot_punchPhys', shot_cut: 'shot_cutPhys', shot_lofted: 'shot_loftedPhys', shot_sweep: 'shot_sweepPhys', shot_stepOut: 'shot_stepOutPhys' }, 'P3C-2\'s, as they were');
  assert.ok(!('shot_hook' in ANCHORED_CLIPS) && !('shot_hookPhys' in CLIPS) && !('shot_hookPhys' in RETIME.clips), 'no anchored hook');
  for (const s of THREE) assert.equal(RETIME.clips[`shot_${s}Phys`], s, `${s}: re-timed as its stroke`);
  // the launcher's default is P3C-2's faces; only 'anchored' plays the three
  assert.equal(new PhysicalLaunch().faces, true);
});

test('each anchored face at contact points where its stroke\'s line needs it (within 1.5 deg); the rest of the key is the stroke\'s own', () => {
  // the faces the stroke's own line needs at its contacts, median over human and AI batting, both bats (the
  // investigation): the cover drive 28.4 to 31.6 / -3.2, the flick -18.8 to -21.5 / -2.5, the pull -42.1 to -43.9 / 1.4 to 3.0
  for (const [shot, dir, elev, legacyDir] of [['coverDrive', 30, -3.2, 44.2], ['flick', -20, -2.5, -63.4], ['pull', -43, 2, -14.8]]) {
    const a = faceAt(`shot_${shot}Phys`, CONTACT_T), l = faceAt(`shot_${shot}`, CONTACT_T);
    assert.ok(Math.abs(a.dir - dir) <= 1.5 && Math.abs(a.elev - elev) <= 1.5, `${shot}: anchored face ${a.dir.toFixed(1)} / ${a.elev.toFixed(1)}`);
    assert.ok(Math.abs(l.dir - legacyDir) < 0.5, `${shot}: the legacy face ${l.dir.toFixed(1)}, as it was`);
    // the hands: the cover drive's and the flick's within 5 cm of the stroke's own (the middle kept), the pull's where
    // they were (to the millimetre its key is written to)
    const moved = Math.hypot(...a.H.map((x, i) => x - l.H[i]));
    assert.ok(shot === 'pull' ? moved < 0.001 : moved < 0.05, `${shot}: the hands moved ${moved.toFixed(4)} m`);
  }
  // the hook keeps the pull's old face (raised): not anchored in this phase
  assert.ok(Math.abs(faceAt('shot_hook', CONTACT_T).dir - faceAt('shot_pull', CONTACT_T).dir) < 1e-9);
  // the anchored pull's face turns one way through contact (no wobble), from 40 ms of clip time before it to 60 after
  let last = Infinity;
  for (let t = 0.16; t <= 0.26 + 1e-9; t += 0.005) {
    const f = faceAt('shot_pullPhys', t).dir;
    assert.ok(f < last, `pull: the face at ${t.toFixed(3)} ${f.toFixed(1)} after ${last.toFixed(1)}`);
    last = f;
  }
});

// ------------------------------------------------------------------------------------ 1. the unturned direction

test('1. unturned (D2): the cover drive, the flick and the pull leave within 6 deg of their line (p50), human and AI, both bats', t => {
  for (const shape of SHAPES) for (const [set, list] of [['human', humanRun(shape, 'd2')], ['AI', aiRun(shape, 'd2').ds]]) for (const shot of THREE) {
    const label = `${shape} ${set} ${shot}`, clean = cleanOf(list, shot), launched = clean.filter(x => x.d.eligible);
    for (const x of clean) assert.equal(x.d.spec.clip, `shot_${shot}Phys`, `${label}: the anchored clip`);
    assert.ok(launched.length >= 20, `${label}: ${launched.length} launched of ${clean.length} clean`);
    const err = launched.map(x => Math.abs(wrap(x.d.launch.dir - SHOTS[shot].dir)));
    const p50 = median(err);
    assert.ok(p50 <= 6, `${label}: |launch - ${SHOTS[shot].dir}| p50 ${p50.toFixed(2)} deg`);
    t.diagnostic(`${label}: p50 ${p50.toFixed(1)} deg over ${launched.length} launches`);
  }
});

// ------------------------------------------------------------------------------------------- 2. D3's stick

// the three strokes with the stick held across their range (ShotModel.shotDirection), pace and spin
const STICK = [];
for (const [sy, sxs] of [[1, [0.4, 0.55, 0.7, 0.85, 1]], [1, [-0.4, -0.55, -0.7, -0.85, -1]], [-1, [-0.4, -0.55, -0.7, -0.85, -1]]]) {
  for (const sx of sxs) for (const kind of ['pace', 'spin']) for (let seed = 1001; seed <= 1008; seed++) STICK.push([kind, 'ground', sx, sy, 0, seed]);
}
// the pull is met cleanly less often (a short ball, on time): more of them, against pace
for (const sx of [-0.4, -0.55, -0.7, -0.85, -1]) for (let seed = 1009; seed <= 1030; seed++) STICK.push(['pace', 'ground', sx, -1, 0, seed]);

test('2. D3 with the anchored faces: the launch follows the stick one for one (slope 0.9 to 1.1), within 3 deg of its wish, human and AI, both bats', t => {
  for (const shape of SHAPES) {
    // human: per ball, across the stick
    const groups = {};
    let turned = 0;
    for (const b of STICK) {
      const { sim, d } = play(b, launcherOf(shape, 'game')), shot = sim?.shot?.shotId, label = `${shape} ${b.join(' ')}`;
      if (!THREE.includes(shot) || sim.shot.outcome.result !== 'clean') continue;
      const st = d.stick, turn = stickTurn(sim);
      if (!turn) continue;
      assert.ok(st, `${label}: a turned swing`);
      assert.equal(d.spec.clip, `shot_${shot}Phys`, label);
      if (!d.eligible) continue;
      turned++;
      assert.ok(Math.abs(st.want - (st.D0 + turn)) < 1e-5 && st.dir === d.launch.dir, label);
      assert.ok(Math.abs(wrap(d.launch.dir - st.want)) <= 3, `${label}: ${d.launch.dir} for ${st.want}`);
      (groups[`${shot} ${b[0]} ${b[5]}`] ||= []).push({ x: sim.shot.dirDeg, y: d.launch.dir });
    }
    const checked = {};
    for (const [k, g] of Object.entries(groups)) {
      if (g.length < 3) continue;
      const mx = g.reduce((s, r) => s + r.x, 0) / g.length, my = g.reduce((s, r) => s + r.y, 0) / g.length;
      let sxy = 0, sxx = 0;
      for (const r of g) { sxy += (r.x - mx) * (r.y - my); sxx += (r.x - mx) ** 2; }
      if (sxx < 1) continue;
      assert.ok(sxy / sxx > 0.9 && sxy / sxx < 1.1, `${shape} human ${k}: slope ${sxy / sxx}`);
      checked[k.split(' ')[0]] = (checked[k.split(' ')[0]] || 0) + 1;
    }
    for (const shot of THREE) assert.ok((checked[shot] || 0) >= 2, `${shape} human ${shot}: ${checked[shot] || 0} balls with a stick range`);
    // AI: each turned hit within 3 deg of its wish, and the launch moved by the turn one for one across the hits
    const ai = aiRun(shape, 'game').ds;
    for (const shot of THREE) {
      const hits = cleanOf(ai, shot).filter(x => x.d.stick && x.d.eligible);
      for (const x of hits) assert.ok(Math.abs(wrap(x.d.launch.dir - x.d.stick.want)) <= 3, `${shape} AI ${shot}: ${x.d.launch.dir} for ${x.d.stick.want}`);
      const pts = hits.map(x => ({ x: x.d.stick.turn, y: wrap(x.d.launch.dir - x.d.stick.D0) }));
      const mx = pts.reduce((s, r) => s + r.x, 0) / pts.length, my = pts.reduce((s, r) => s + r.y, 0) / pts.length;
      let sxy = 0, sxx = 0;
      for (const r of pts) { sxy += (r.x - mx) * (r.y - my); sxx += (r.x - mx) ** 2; }
      assert.ok(pts.length >= 15 && sxx > 100, `${shape} AI ${shot}: ${pts.length} turned hits`);
      assert.ok(sxy / sxx > 0.9 && sxy / sxx < 1.1, `${shape} AI ${shot}: slope ${sxy / sxx}`);
      t.diagnostic(`${shape} AI ${shot}: slope ${(sxy / sxx).toFixed(3)} over ${pts.length} turned hits`);
    }
    t.diagnostic(`${shape} human: ${turned} turned launches, ${Object.values(checked).reduce((a, b) => a + b, 0)} stick ranges`);
  }
});

// --------------------------------------------------------------------------------------------- 3. D2's speed

const sweep = new BatSweep(), fa = newBatFrame(), fb = newBatFrame();
function middle(spec, t, h = SPEED_FIT.h) {
  sweep.setShot(spec);
  const a = sweep.at(t - h, fa), b = sweep.at(t + h, fb);
  return Math.hypot(b.sweet[0] - a.sweet[0], b.sweet[1] - a.sweet[1], b.sweet[2] - a.sweet[2]) / (2 * h);
}

// D2's own outcomes where a swing cannot meet the ball at the speed asked: too late to swing that slowly (time), the
// rescale past the limit (limit), still off after the one rescale (residual). Over ten AI T20 innings pairs they are
// about 0.1 % of hits with P3C-2's faces (cuts, a straight drive) and with the anchored ones (late flicks, a cut, a
// built-in bat's pull 1.2 % off, a cover drive): every human hit here reaches its speed; an AI hit of the three does
// at least 98 times in 100, and where not, for one of those reasons.
const D2_WHY = ['time', 'limit', 'residual'];

test('3. D2 with the anchored faces: every hit of the three meets the ball with its middle at the stroke\'s own speed, human and AI, both bats', t => {
  const timings = ['pace', 'spin'].flatMap(kind => THREE.flatMap(name => [-0.09, -0.05, 0, 0.05, 0.09].flatMap(err => [1001, 1002, 1003, 1004].map(seed => named(kind, name, err, seed)))));
  // (more pulls: a short ball met cleanly, against pace)
  for (const err of [-0.05, -0.025, 0, 0.025, 0.05]) for (let seed = 1005; seed <= 1020; seed++) timings.push(named('pace', 'pull', err, seed));
  for (const shape of SHAPES) {
    const human = humanRun(shape, 'd2', timings, 'timing'), ai = aiRun(shape, 'd2').ds, seen = new Set(), tally = {};
    for (const [set, list] of [['human', human], ['AI', ai]]) for (const x of list) {
      if (!THREE.includes(x.shot) || !x.d.speed) continue;
      const sp = x.d.speed, want = nominalSpeed(x.shot), label = `${shape} ${set} ${x.shot} ${x.result}`, k = `${set} ${x.shot}`;
      seen.add(`${set} ${x.shot} ${x.result}`);
      assert.equal(sp.requested, want, label);
      tally[k] ||= { n: 0, reached: 0, off: [] };
      tally[k].n++;
      if (set === 'human' || sp.reached) {
        assert.deepEqual({ reached: sp.reached, why: sp.why }, { reached: true, why: null }, label);
        assert.ok(Math.abs(sp.aimed / want - 1) <= SPEED_FIT.tol, `${label}: aimed ${sp.aimed} for ${want}`);
        tally[k].reached++;
      } else {
        assert.ok(D2_WHY.includes(sp.why), `${label}: ${sp.why}`);
        tally[k].off.push(`${sp.why} ${(100 * (sp.aimed / want - 1)).toFixed(2)}%`);
      }
      assert.equal(x.d.spec.clip, x.result === 'clean' ? `shot_${x.shot}Phys` : `shot_${x.shot}`, `${label}: the clip`);
    }
    for (const shot of THREE) for (const set of ['human', 'AI']) assert.ok(seen.has(`${set} ${shot} clean`), `${shape} ${set} ${shot}: clean hits measured`);
    for (const [k, v] of Object.entries(tally)) {
      assert.ok(v.reached / v.n >= 0.98, `${shape} ${k}: ${v.reached} of ${v.n} reached (${v.off.join(', ')})`);
      t.diagnostic(`${shape} ${k}: ${v.reached} of ${v.n} hits at the stroke's speed${v.off.length ? ` (not: ${v.off.join(', ')})` : ''}`);
    }
    // the aimed middle, measured again on the swing as drawn, at the sim's contact time
    for (const b of timings.slice(0, 40)) {
      const { d, sim } = play(b, launcherOf(shape, 'd2'));
      if (!d?.speed || !d.spec.retime) continue;
      assert.ok(Math.abs(middle(d.spec, sim.shot.contact.t) - d.speed.aimed) < 1e-5, `${shape} ${b.join(' ')}: the aimed middle, measured again`);
    }
  }
});

// -------------------------------------------------------------------------------- 4. no turn: D2's decision

test('4. no turn asked is D2\'s decision and ball with the anchored faces, bit for bit: human and AI, both bats', () => {
  const balls = [...HUMAN.filter((_, i) => i % 9 === 0), ...STICK.filter((_, i) => i % 4 === 0),
    ...['straightDrive', 'punch', 'cut', 'hook', 'lofted', 'stepOut', 'sweep', 'defend-front', 'leave'].map(n => named('spin', n, 0, 1001))];
  for (const shape of SHAPES) {
    for (const b of balls) {
      const a = play(b, launcherOf(shape, 'zero')), r = play(b, launcherOf(shape, 'd2')), label = `${shape} ${b.join(' ')}`;
      assert.deepEqual(withoutMs(a.d), withoutMs(r.d), `${label}: the decision`);
      assert.ok(!a.d || !('stick' in a.d), label);
      assert.deepEqual(withoutMs(a.record), withoutMs(r.record), `${label}: the record`);
    }
    const z = aiRun(shape, 'zero'), n = aiRun(shape, 'd2');
    assert.deepEqual(withoutMs(z.records), withoutMs(n.records), `${shape} AI: every record`);
    assert.equal(z.ds.length, n.ds.length);
    for (let i = 0; i < z.ds.length; i++) assert.deepEqual(withoutMs(z.ds[i].d), withoutMs(n.ds[i].d), `${shape} AI decision ${i}`);
  }
});

// ----------------------------------------------- 5 and 7. the default faces, the hook and every other stroke

test('5. the default launcher (P3C-2\'s faces, no intent) plays the three with their legacy clips, as P3C did (p3cEquivalence: the fixture)', () => {
  for (const shape of SHAPES) {
    let clean = 0;
    for (const b of HUMAN.filter((_, i) => i % 6 === 0)) {
      const { sim, d } = play(b, launcherOf(shape, 'none', true)), label = `${shape} ${b.join(' ')}`;
      if (!d?.spec) continue;
      assert.equal(d.spec.clip, `shot_${sim.shot.shotId}`, label);
      assert.ok(!('intent' in d) && !('speed' in d) && !('stick' in d), label);
      if (sim.shot.outcome.result === 'clean') clean++;
    }
    assert.ok(clean > 30, `${shape}: ${clean} clean hits`);
  }
});

test('7. the anchored faces change only clean cover drives, flicks and pulls: the hook and every other ball decide and play out as before', () => {
  const others = [];
  for (const kind of ['pace', 'spin']) for (const inp of SHOT_INPUTS) for (const err of [-0.05, 0, 0.05]) for (const seed of [1001, 1002, 1003]) others.push(named(kind, inp.name, err, seed));
  for (let seed = 1001; seed <= 1012; seed++) for (const err of [-0.05, -0.025, 0, 0.025]) { others.push(named('pace', 'hook', err, seed)); others.push(['pace', 'lofted', -0.6, -1, err, seed]); }
  for (const shape of SHAPES) for (const intent of ['d2', 'game']) {
    let hooks = 0, same = 0;
    for (const b of others) {
      const a = play(b, launcherOf(shape, intent)), p = play(b, launcherOf(shape, intent, true)), label = `${shape} ${intent} ${b.join(' ')}`;
      if (!a.sim || !a.d) { assert.deepEqual(a.record, p.record, label); continue; }
      const anchored = THREE.includes(a.sim.shot.shotId) && a.sim.shot.outcome?.result === 'clean';
      if (anchored) { assert.equal(a.d.spec.clip, `shot_${a.sim.shot.shotId}Phys`, label); continue; }
      assert.deepEqual(withoutMs(a.d), withoutMs(p.d), `${label}: the decision`);
      assert.deepEqual(withoutMs(a.record), withoutMs(p.record), `${label}: the record`);
      same++;
      if (a.sim.shot.shotId === 'hook') { hooks++; assert.equal(a.d.spec?.clip ?? 'shot_hook', 'shot_hook', label); }
    }
    assert.ok(hooks >= 40 && same > 200, `${shape} ${intent}: ${hooks} hooks, ${same} balls the same`);
  }
  // AI batting: as P3C-2's faces up to the first ball whose decision differs, a clean one of the three
  for (const shape of SHAPES) {
    const a = aiRun(shape, 'game'), p = aiRun(shape, 'game', true);
    const first = a.ds.findIndex((x, i) => JSON.stringify(withoutMs(x.d)) !== JSON.stringify(withoutMs(p.ds[i]?.d)));
    assert.ok(first > 0, `${shape}: some AI decision differs`);
    // and an AI hook is never played with an anchored clip, all innings long
    for (const x of a.ds) if (x.shot === 'hook' && x.d.spec) assert.equal(x.d.spec.clip, 'shot_hook', `${shape} AI hook`);
    assert.ok(THREE.includes(a.ds[first].shot) && a.ds[first].result === 'clean', `${shape}: the first difference is a ${a.ds[first].shot} (${a.ds[first].result})`);
    const ra = withoutMs(a.records), rp = withoutMs(p.records);
    const at = ra.findIndex((r, i) => JSON.stringify(r) !== JSON.stringify(rp[i]));
    assert.ok(at > 0, `${shape}: some AI ball differs`);
    assert.deepEqual(pick(ra[at], PRE_LAUNCH), pick(rp[at], PRE_LAUNCH), `${shape}: ball ${at}, the same up to its launch`);
    assert.ok(THREE.includes(ra[at].shot) && ra[at].res === 'clean', `${shape}: the first ball to differ is a ${ra[at].shot} (${ra[at].res})`);
  }
});

// ---------------------------------------------------------------------------------------------------- 8. the RNG

test('8. the RNG: planning draws nothing; every draw, in number and order, is legacy\'s up to the shot\'s resolution', () => {
  const log = [], next = RNG.prototype.next, resolve = DeliverySim.prototype.resolveShot;
  let marks = [];
  RNG.prototype.next = function () { log.push(this.state); return next.call(this); };
  DeliverySim.prototype.resolveShot = function (...a) { marks.push(log.length); return resolve.apply(this, a); };
  try {
    for (const shape of SHAPES) {
      const L = launcherOf(shape, 'game'), plan = L.plan.bind(L);
      let plans = 0;
      L.plan = sim => { const n = log.length, s = sim.rng.state, d = plan(sim); assert.equal(log.length, n, 'no draw while planning'); assert.equal(sim.rng.state, s); plans++; return d; };
      try {
        let launched = 0;
        for (const b of [...HUMAN.filter((_, i) => i % 5 === 0), ...STICK.filter((_, i) => i % 5 === 0)]) {
          log.length = 0; marks = [];
          const a = play(b, L), A = log.slice(), mA = marks.slice();
          log.length = 0; marks = [];
          play(b, null);
          const B = log.slice(), mB = marks.slice();
          if (!a.record) continue;
          const label = `${shape} ${b.join(' ')}`;
          assert.deepEqual(mA, mB, `${label}: as many draws before each resolution`);
          const upTo = mA.length ? mA[mA.length - 1] : 0;
          assert.deepEqual(A.slice(0, upTo), B.slice(0, upTo), `${label}: the same draws, in order, to the resolution`);
          // a ball left to the legacy launch draws exactly as legacy throughout
          if (!a.record.used?.[0]) assert.deepEqual(A, B, `${label}: every draw`);
          else launched++;
        }
        assert.ok(plans > 100 && launched > 20, `${shape}: ${plans} plans, ${launched} launched`);
      } finally { delete L.plan; }
    }
  } finally { RNG.prototype.next = next; DeliverySim.prototype.resolveShot = resolve; }
});

// -------------------------------------------------------------------------------------------- 9. frame rates

test('9. the same decision and launch at 30, 60 and 144 Hz with the anchored faces, turned and not, on both bats', () => {
  const balls = [...STICK.filter((_, i) => i % 7 === 0), ...HUMAN.filter((_, i) => i % 37 === 0)];
  for (const shape of SHAPES) for (const intent of ['game', 'd2']) for (const b of balls) {
    const base = play(b, launcherOf(shape, intent), 60);
    if (!base.d) continue;
    for (const hz of [30, 144]) {
      const o = play(b, launcherOf(shape, intent), hz), label = `${shape} ${intent} ${b.join(' ')} at ${hz} Hz`;
      assert.equal(o.d.why, base.d.why, label);
      assert.equal(o.d.eligible, base.d.eligible, label);
      assert.equal(o.d.spec?.clip, base.d.spec?.clip, label);
      assert.equal(o.record.res, base.record.res, label);
      assert.equal(!!o.d.stick, !!base.d.stick, label);
      if (base.d.stick) assert.ok(Math.abs(o.d.stick.psi - base.d.stick.psi) < 1e-6, `${label}: psi`);
      // (kept to 1e-6: one step of it either way, as D2's own swing at 144 Hz with P3C-2's faces)
      if (base.d.speed) assert.ok(Math.abs(o.d.speed.aimed - base.d.speed.aimed) < 1.5e-6, `${label}: the aimed speed ${o.d.speed.aimed} for ${base.d.speed.aimed}`);
      if (base.d.launch) assert.ok(Math.hypot(...base.d.launch.v.map((x, i) => x - o.d.launch.v[i])) < 1e-6, `${label}: launch velocity`);
    }
  }
});
