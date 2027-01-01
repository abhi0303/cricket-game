// Old vs new: the same poses rendered by two builds of the game, compared bit for bit. Serve the build before a change
// on one port and the working tree on another (e.g. `git worktree add ../old <commit>` and `python3 -m http.server`
// in each), then:
//   OLD=http://127.0.0.1:8138 NEW=http://127.0.0.1:8137 node scripts/verify/comparePoses.mjs [out.json]
// Options (env): PARTS=geo,apply,play,live (default all), CLIPS=a,b (parts 1 and 2 only those clips), WARMUP=0 (see below),
// NEW_QUERY=batcontact=shadow (the live match on the new side with that query: a flag that must not change anything),
// OLD_QUERY (the same on the old side: both builds in one mode, e.g. both batcontact=sync).
// Three parts, each a digest (FNV-1a over the float64 bits) of every skeleton bone's, worn limb's, pad's and the bat's
// world matrix; on a mismatch both sides send their numbers and the largest difference is reported.
//   1. apply: every clip (shots and beaten clips at 0.01 s, the rest at 0.05 s), the strokes with and without bat aims
//      (an offset, a miss, a high-ball block), at three batter scales and guard positions, worn and built-in bodies;
//   2. play: each stroke through PlayerModel.play at 60 fps from the stance (cross-fade, crease shuffle, gaze, the
//      eased body guard), switching to the beaten clip after a miss;
//   3. a live match at 60 fps with Math.random and Date.now seeded and the same saved teams on both sides: the 13 shot
//      inputs at two guards, every frame of each delivery (striker, ball, sim time, shot result).
// Also the bat geometry (built-in blade, both qualities, and the loaded bat model) and every showcase player's scale.
// The showcase animates its cast until it is frozen, a different number of frames on each side, and a few things carry
// over from one frame to the next (the worn body's last pose, the arms' solve), so before the first comparison each side
// poses every clip once and discards it (WARMUP=0 skips that: the first clip then differs between any two pages, even
// two of the same build).
import { writeFileSync } from 'node:fs';
import { launch } from './cdp.mjs';

const OLD = process.env.OLD || 'http://127.0.0.1:8138', NEW = process.env.NEW || 'http://127.0.0.1:8137';
const OUT = process.argv[2] || null;
const PARTS = new Set((process.env.PARTS || 'geo,apply,play,live').split(','));
const ONLY = process.env.CLIPS ? process.env.CLIPS.split(',') : null;
const WARMUP = process.env.WARMUP !== '0';
const NEW_QUERY = process.env.NEW_QUERY || '', OLD_QUERY = process.env.OLD_QUERY || '';
const SEED = `(() => { let s = 20261231; Math.random = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  window.__reseed = v => { s = v >>> 0; }; Date.now = () => 1767225600000; })()`;

// in the page: digests of what a model shows
const HELPERS = `(() => {
  const f = new Float64Array(1), u = new Uint8Array(f.buffer);
  window.__D = (keep) => ({ h: 0x811c9dc5, n: 0, keep: keep ? [] : null });
  window.__add = (st, v) => { f[0] = v; for (let i = 0; i < 8; i++) { st.h ^= u[i]; st.h = Math.imul(st.h, 16777619) >>> 0; } st.n++; if (st.keep) st.keep.push(v); };
  window.__mat = (st, o) => { for (const e of o.matrixWorld.elements) __add(st, e); };
  window.__rec = (st, m) => {
    m.root.updateMatrixWorld(true);
    for (const k of Object.keys(m.b).sort()) __mat(st, m.b[k]);
    __add(st, m.bat?.visible ? 1 : 0); if (m.bat) __mat(st, m.bat);
    if (m.body?.limbs) for (const k of ['armL', 'armR', 'legL', 'legR']) for (const o of m.body.limbs[k]) __mat(st, o);
    if (m.body?.pads) for (const k of ['L', 'R']) if (m.body.pads[k]) __mat(st, m.body.pads[k]);
  };
  window.__geo = (st, obj) => obj.traverse(o => { const g = o.geometry; if (!g) return; for (const a of ['position', 'normal', 'uv']) { const at = g.attributes[a]; if (at) for (const v of at.array) __add(st, v); } if (g.index) for (const v of g.index.array) __add(st, v); });
  window.__out = st => ({ h: st.h.toString(16).padStart(8, '0'), n: st.n, keep: st.keep });
})()`;

async function openPage(name, port, url, ready) {
  const c = await launch(name, { port, w: 640, h: 400 });
  await c.call('Page.addScriptToEvaluateOnNewDocument', { source: SEED });
  await c.call('Page.navigate', { url });
  for (let i = 0; i < 150; i++) { await c.sleep(200); if (await c.eval(ready).catch(() => false)) break; }
  await c.sleep(600);
  await c.eval(HELPERS);
  return c;
}

const showcaseReady = body => `(() => { const m = window.__showcase?.cast[0].m; return !!(m && (${body ? 1 : 0} ? m.body?.pads : true) && m.bat?.children.length > 2); })()`;

// part 1 and 2, one clip (or stroke) per call: the same code runs in both builds
const APPLY = (clip, keep) => `(async () => {
  const A = await import('/src/scene/Animations.js');
  const m = __showcase.cast[0].m, st = __D(${keep});
  const clip = ${JSON.stringify(clip)}, c = A.getClip(clip);
  const beaten = [...new Set(Object.values(A.BEATEN_OF))];
  const stroke = beaten.includes(clip) ? Object.keys(A.BEATEN_OF).find(k => A.BEATEN_OF[k] === clip) : clip;
  const bat = clip.startsWith('shot_') || beaten.includes(clip);
  const aims = [null];
  if (bat && stroke !== 'shot_leave') {
    aims.push({ clip: stroke, d: [0.06, -0.05, 0.14], t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0 });
    aims.push({ clip: stroke, d: [-0.04, 0.03, -0.2], t: A.CONTACT_T, sigma: 0.085, miss: [0, 0.13, -0.12], missT: 0.18 });
    if (A.DEFENCE_AIM[stroke]?.high) aims.push({ clip: stroke, d: [0.02, 0.1, 0.05], t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0, high: 0.7, footFix: [0.03, -0.02] });
  }
  const builds = bat ? [[1, 0], [0.95, -0.4], [1.049, 0.3]] : [[1, 0]];
  const step = bat ? 0.01 : 0.05;
  for (const [scale, g] of builds) for (const aim of aims) for (let i = 0; i * step <= c.dur + 1e-9; i++) {
    const t = i * step;
    m.setPosition(-0.32 + g, 9.1, Math.PI / 2); m.root.scale.setScalar(scale);
    const p = A.emptyPose(); c.sample(t, p);
    m.batAim = aim;
    if (aim && (aim.clip === clip || A.ATTACK_AIM[aim.clip]?.beaten === clip)) m.aimBat(p, t, clip);
    m.apply(p, { clip, t });
    __add(st, t); __rec(st, m);
  }
  m.batAim = null;
  return __out(st);
})()`;

const PLAY = (clip, keep) => `(async () => {
  const A = await import('/src/scene/Animations.js');
  const T = __showcase.THREE, m = __showcase.cast[0].m, st = __D(${keep}), dt = 1 / 60;
  const clip = ${JSON.stringify(clip)};
  const variants = clip === 'shot_leave' ? [null] : [null, { clip, d: [0.05, -0.04, 0.12], t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0 },
    { clip, d: [0.03, 0.02, -0.15], t: A.CONTACT_T, sigma: 0.085, miss: [0, 0.13, -0.12], missT: 0.18 }];
  const target = new T.Vector3();
  for (const aim of variants) {
    m.setPosition(-0.32, 9.1, Math.PI / 2); m.root.scale.setScalar(1.02);
    m.batAim = null; m.setShuffle(null);
    // the stance, shuffling across to a guard, eyes on the bowler's hand, then on the ball coming in
    for (let k = 0; k < 40; k++) {
      m.setShuffle(Math.min(0.25, k * 0.012), k * dt);
      m.setGaze(target.set(-0.3, 2.1, -9), 1);
      m.play('stance', k * dt, dt);
      __rec(st, m);
    }
    m.batAim = aim;
    const rate = 1.3, missed = !!aim?.miss;
    for (let k = 0; k < 75; k++) {
      const ct = k * dt * rate;
      m.setShuffle(0.25, (40 + k) * dt);
      m.setGaze(target.set(-0.05 + 0.002 * k, 0.9 - 0.004 * k, 9.4 - 0.25 * (75 - k)), 1);
      if (missed && ct > A.BEATEN_AT) m.play(A.BEATEN_OF[clip], ct - A.BEATEN_AT, dt, 0.1);
      else m.play(clip, ct, dt, 0.12);
      __add(st, ct); __rec(st, m);
    }
  }
  m.batAim = null; m.setShuffle(null);
  return __out(st);
})()`;

const GEO = keep => `(async () => {
  const CG = await import('/src/scene/CharacterGeometry.js');
  const st = __D(${keep}), m = __showcase.cast[0].m;
  for (const q of ['high', 'low']) { const g = CG.buildBatBlade(q); for (const a of ['position', 'normal', 'uv']) { const at = g.attributes[a]; if (at) for (const v of at.array) __add(st, v); } if (g.index) for (const v of g.index.array) __add(st, v); }
  __geo(st, m.bat);
  for (const c of __showcase.cast) { __add(st, c.m.heightScale); __add(st, c.m.root.scale.x); }
  return __out(st);
})()`;

const diff = (a, b) => {
  if (!a || !b) return { maxAbs: null, n: [a?.length, b?.length] };
  let mx = 0, at = -1, cnt = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = Math.abs((a[i] ?? NaN) - (b[i] ?? NaN));
    if (!(d === 0)) { cnt++; if (!(d <= mx)) { mx = d; at = i; } }
  }
  return { maxAbs: mx, at, differing: cnt, n: [a.length, b.length] };
};

async function compare(label, pages, expr) {
  const [a, b] = await Promise.all(pages.map(c => c.eval(expr(false))));
  if (a.h === b.h && a.n === b.n) return { label, same: true, n: a.n, h: a.h };
  const [ka, kb] = await Promise.all(pages.map(c => c.eval(expr(true))));
  return { label, same: false, n: [a.n, b.n], h: [a.h, b.h], ...diff(ka.keep, kb.keep) };
}

const report = { old: OLD, new: NEW, newQuery: NEW_QUERY || null, oldQuery: OLD_QUERY || null, parts: {} };
const log = (part, r) => { (report.parts[part] ||= []).push(r); console.log(`${part.padEnd(6)} ${r.label.padEnd(34)} ${r.same ? 'identical' : 'DIFFERENT max ' + r.maxAbs + ' (' + r.differing + ' values)'}  ${JSON.stringify(r.n)} values`); };

// parts 1, 2 and the geometry, in the character showcase, worn and built-in bodies
for (const body of ['geo', 'apply', 'play'].some(p => PARTS.has(p)) ? ['fielder', null] : []) {
  const url = base => `${base}/?debug=characters&only=0${body ? '&body=' + body : ''}&view=bside`;
  const pages = await Promise.all([OLD, NEW].map((base, i) => openPage(`cmp-${i}-${body || 'builtin'}`, 9471 + i + (body ? 0 : 2), url(base), showcaseReady(body))));
  try {
    for (const c of pages) await c.eval('__game.frozen = true');
    const clips = (await pages[1].eval(`import('/src/scene/Animations.js').then(A => Object.keys(A.CLIPS))`)).filter(k => !ONLY || ONLY.includes(k));
    if (PARTS.has('geo')) log('geo', await compare(`${body || 'built-in'} bat + player scales`, pages, GEO));
    if (WARMUP) for (const c of pages) for (const clip of clips) await c.eval(APPLY(clip, false));
    if (PARTS.has('apply')) for (const clip of clips) log('apply', await compare(`${body || 'built-in'} ${clip}`, pages, k => APPLY(clip, k)));
    if (PARTS.has('play')) for (const clip of clips.filter(k => k.startsWith('shot_'))) log('play', await compare(`${body || 'built-in'} ${clip}`, pages, k => PLAY(clip, k)));
  } finally { pages.forEach(c => c.close()); }
}

// part 3: a live match, the same teams and seeds on both sides
if (PARTS.has('live')) {
  const ready = '!!window.__game && !document.getElementById("boot")';
  const pages = await Promise.all([OLD, NEW].map((base, i) => openPage(`cmp-live-${i}`, 9481 + i, base + '/' + ((i ? NEW_QUERY : OLD_QUERY) ? '?' + (i ? NEW_QUERY : OLD_QUERY) : ''), ready)));
  try {
    // the same saved state on both sides (the new build's first boot), then a reload so both start from it
    await pages[1].eval('localStorage.clear()');
    await pages[1].call('Page.reload', { ignoreCache: true });
    for (let i = 0; i < 150; i++) { await pages[1].sleep(200); if (await pages[1].eval(ready).catch(() => false)) break; }
    await pages[1].sleep(600);
    const saved = await pages[1].eval('JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])))');
    for (const c of pages) {
      await c.eval(`(() => { localStorage.clear(); const s = ${JSON.stringify(saved)}; for (const [k, v] of Object.entries(JSON.parse(s))) localStorage.setItem(k, v); })()`);
      await c.call('Page.reload', { ignoreCache: true });
      for (let i = 0; i < 150; i++) { await c.sleep(200); if (await c.eval(ready).catch(() => false)) break; }
      await c.sleep(1500);
      await c.eval(HELPERS);
      await c.eval(`(() => { __game.frozen = true; __reseed(777); const a = __game.app; a.settings.format = 'limited'; a.settings.overs = 20; a.settings.autoReplay = false; a.settings.cinematics = false; a.startMatch({ userWon: true, decision: 'bat' }); })()`);
      await c.eval(`(async () => { window.__SM = await import('/src/game/ShotModel.js'); window.__DS = await import('/src/game/DeliverySim.js'); })()`);
    }
    await Promise.all(pages.map(c => c.sleep(1500)));   // let the match's models load before any frame
    const INPUTS = [['defend-front', 'defend', 0, 1], ['defend-back', 'defend', 0, -1], ['straightDrive', 'ground', 0, 1], ['coverDrive', 'ground', 1, 1],
      ['flick', 'ground', -1, 1], ['punch', 'ground', 0, -1], ['cut', 'ground', 1, -1], ['pull', 'ground', -1, -1], ['hook', 'lofted', 0, -1],
      ['lofted', 'lofted', 0, 0.5], ['stepOut', 'lofted', 0, 1], ['sweep', 'advanced', 0, 0], ['leave', 'leave', 0, 0]];
    const ERRS = [0, -0.05, 0.05, -0.1, 0.1, 0.02, -0.02], GUARDS = [0, -0.3];
    const NEXT = `(() => { const b = document.querySelector('#overlay:not(.hidden) .bsel.sug, #overlay:not(.hidden) [data-ov="next"], #overlay:not(.hidden) [data-ov="second"], #overlay:not(.hidden) [data-ov="continue"], #overlay:not(.hidden) [data-ov="go"], #overlay:not(.hidden) [data-ov="start"], #overlay:not(.hidden) [data-ov="noreview"], #overlay:not(.hidden) .btn.primary'); b?.click();
      const m = __game.app.match, s = m?.sim; return { state: m?.state, phase: s?.phase, user: !!m?.userBatting }; })()`;
    for (let ball = 0; ball < INPUTS.length * GUARDS.length; ball++) {
      const [name, button, sx, sy] = INPUTS[ball % INPUTS.length], err = ERRS[ball % ERRS.length], guard = GUARDS[Math.floor(ball / INPUTS.length)];
      const states = [];
      for (const c of pages) {
        let st = null;
        for (let i = 0; i < 400; i++) { st = await c.eval(NEXT); if (st.state === 'ball' && (st.phase === 'ready' || st.phase === 'runup') && st.user) break; await c.eval('__game.step(0.25)'); }
        states.push(st);
      }
      if (!states.every(s => s.state === 'ball' && s.user)) { console.log('not batting any more', JSON.stringify(states)); break; }
      const BALL = keep => `(() => {
        const g = __game, app = g.app, dt = 1 / 60, st = __D(${keep});
        const frame = () => { g.input.update(); const cx = app.update(dt); g.stadium.update(dt, 0); g.cameras.update(dt, cx || {}); };
        const sim = app.match.sim, view = g.view;
        for (let i = 0; i < 2000 && sim.phase !== 'flight'; i++) {
          if (Math.abs(sim.guard - ${guard}) > 1e-6 && (sim.phase === 'ready' || sim.phase === 'runup')) { const step = __SM.GUARD.speed * Math.min(0.05, dt) * sim.scale; sim.moveGuard(Math.max(-1, Math.min(1, (${guard} - sim.guard) / step)), dt); }
          frame(); __add(st, sim.t); __rec(st, view.strikerModel());
        }
        if (sim.phase !== 'flight') return { ...__out(st), skip: sim.phase };
        const sh = __SM.shotFromInput('${button}', ${sx}, ${sy}, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
        const tc = sim.tRelease + sim.plan.path.timeAtZ(__SM.contactZ(sh.shotId, sh.foot, sh.stepOut));
        const pressT = tc - __DS.SWING_LEAD * sim.deliveryScale + ${err} * sim.deliveryScale;
        for (let i = 0; i < 2000 && sim.phase === 'flight' && sim.t + dt * sim.scale <= pressT; i++) { frame(); __add(st, sim.t); __rec(st, view.strikerModel()); }
        const ok = sim.phase === 'flight' && sim.inputShot({ button: '${button}', sx: ${sx}, sy: ${sy} });
        __add(st, ok ? 1 : 0);
        for (let i = 0; i < 156; i++) {
          frame(); __add(st, sim.t); __rec(st, view.strikerModel());
          const b = sim.ball?.p; if (b) { __add(st, b.x); __add(st, b.y); __add(st, b.z); }
        }
        const r = sim.shotResult;
        return { ...__out(st), result: r ? [r.result, r.edgeType || null, r.reason || null, r.runs ?? null].join('/') : null, clip: view.shotView?.clip };
      })()`;
      // a ball can't be replayed, so both sides keep their numbers on every ball
      const [a, b] = await Promise.all(pages.map(c => c.eval(BALL(true))));
      const r = { label: `ball ${ball} ${name} g ${guard} err ${err}`, same: a.h === b.h && a.n === b.n, n: a.n, result: [a.result, b.result], clip: [a.clip, b.clip] };
      if (!r.same) Object.assign(r, diff(a.keep, b.keep));
      log('live', r);
      console.log('       ', a.result, '|', b.result, '|', a.clip);
    }
    if (NEW_QUERY) {
      // the flag was on: what the new side's BatContact shadow recorded meanwhile
      report.shadow = await pages[1].eval(`(() => { const S = __game.view.contactShadow; return S ? { mode: S.mode, records: S.records.length, holds: S.records.filter(r => r.hit && !r.synced).length, stats: S.stats() } : null; })()`);
      console.log('new side BatContact:', JSON.stringify(report.shadow && { mode: report.shadow.mode, records: report.shadow.records, unsynced: report.shadow.holds }));
    }
  } finally { pages.forEach(c => c.close()); }
}

const all = Object.values(report.parts).flat();
report.summary = { comparisons: all.length, identical: all.filter(r => r.same).length, values: all.reduce((s, r) => s + (Array.isArray(r.n) ? r.n[0] : r.n), 0) };
console.log(JSON.stringify(report.summary));
if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 1));
