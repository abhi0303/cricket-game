// The experimental physical launch (P3B) in a live seeded match (?batcontact=physical): the human bats, each ball one
// of the 13 shot inputs at a timing error and a guard, pressed at an exact time after the release (as shadowLive.mjs).
// Per ball: the sim's decision (PhysicalLaunch: eligible, or why not) and the launch the hit left with; the drawn bat
// against the sim's own swing for the shot (the decision's spec: BatSweep) at every frame near contact, and the drawn
// feet against the decision's frozen shuffle track; a digest of what the sim did (outcome, timing, the legacy launch
// drawn, the RNG at the shot's resolution, runs) so a legacy run, and runs at other frame rates, can be compared.
//   npm start, then: BASE=http://127.0.0.1:8000 MODE=physical node scripts/verify/physicalLive.mjs [balls] [fps] [out.json]
// MODE: physical or legacy (no flag). SHOOT='[i, ...]': screenshots of those balls side-on at the contact frame and a
// tenth of a second after, into SHOTS (a directory).
import { writeFileSync, mkdirSync } from 'node:fs';
import { launch, BASE } from './cdp.mjs';

const BALLS = +(process.argv[2] || 26), FPS = +(process.argv[3] || 60), OUT = process.argv[4] || null, MODE = process.env.MODE || 'physical';
const SHOOT = process.env.SHOOT ? JSON.parse(process.env.SHOOT) : [], SHOTS = process.env.SHOTS || null;
if (SHOOT.length && SHOTS) mkdirSync(SHOTS, { recursive: true });
const SEED = `(() => { let s = 20261231; Math.random = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  window.__reseed = v => { s = v >>> 0; }; Date.now = () => 1767225600000; })()`;
const c = await launch('physicalLive' + MODE + FPS, { port: 9600 + (FPS % 40) + (MODE === 'legacy' ? 50 : 0), w: 800, h: 500 });
try {
  await c.call('Page.addScriptToEvaluateOnNewDocument', { source: SEED });
  await c.call('Page.navigate', { url: BASE + '/' + (MODE === 'legacy' ? '' : '?batcontact=' + MODE) });
  for (let i = 0; i < 100; i++) { await c.sleep(200); if (await c.eval('!!window.__game && !document.getElementById("boot")').catch(() => false)) break; }
  await c.eval(`__game.view.contactReady`);
  const setup = await c.eval(`(() => { const v = __game.view; return { mode: v.contactMode ?? null, launcher: !!v.launcher, shadow: !!v.contactShadow }; })()`);
  console.log('view:', JSON.stringify(setup));
  await c.eval(`localStorage.clear()`); await c.sleep(800);
  await c.eval(`(() => { const a = __game.app; a.settings.format = 'limited'; a.settings.overs = 20; a.settings.autoReplay = false; a.settings.cinematics = false; __game.frozen = true; __reseed(20261231); a.startMatch({ userWon: true, decision: 'bat' }); })()`);
  await c.eval(`(async () => {
    window.__BS = await import('./src/game/BatSweep.js');
    window.__SM = await import('./src/game/ShotModel.js');
    window.__DS = await import('./src/game/DeliverySim.js');
    window.__A = await import('./src/scene/Animations.js');
    window.__CS = await import('./src/game/CreaseShuffle.js');
    window.__BG = await import('./src/scene/BatGuard.js');
  })()`);
  const INPUTS = [
    ['defend-front', 'defend', 0, 1], ['defend-back', 'defend', 0, -1], ['straightDrive', 'ground', 0, 1], ['coverDrive', 'ground', 1, 1],
    ['flick', 'ground', -1, 1], ['punch', 'ground', 0, -1], ['cut', 'ground', 1, -1], ['pull', 'ground', -1, -1], ['hook', 'lofted', 0, -1],
    ['lofted', 'lofted', 0, 0.5], ['stepOut', 'lofted', 0, 1], ['sweep', 'advanced', 0, 0], ['leave', 'leave', 0, 0],
  ];
  const ERRS = [0, -0.05, 0.05, -0.1, 0.1, 0.02, -0.02, 0.15, -0.15, 0.08, -0.08];
  const GUARDS = [0, -0.3, 0.25];
  const shoot = async name => { const r = await c.call('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(r.data, 'base64')); };
  const sideOn = async (name) => {
    await c.eval(`(() => { const g = __game, m = g.view.strikerModel(), w = new m.root.position.constructor(); m.root.getWorldPosition(w);
      [...document.body.children].forEach(e => { if (e.tagName !== 'CANVAS' && !e.querySelector('canvas') && e.tagName !== 'SCRIPT') e.style.visibility = 'hidden'; });
      g.camera.position.set(w.x + 3.4, 1.0, w.z - 0.6); g.camera.fov = 42; g.camera.updateProjectionMatrix(); g.camera.lookAt(w.x, 0.7, w.z - 0.5);
      g.stadium.fitShadows(g.camera, g.cameras.target); g.renderer.render(g.stadium.scene, g.camera); })()`);
    await c.sleep(150);
    await shoot(name);
    await c.eval(`[...document.body.children].forEach(e => { e.style.visibility = ''; })`);
  };
  const all = [];
  for (let ball = 0; ball < BALLS; ball++) {
    const [name, button, sx, sy] = INPUTS[ball % INPUTS.length], err = ERRS[ball % ERRS.length], guard = GUARDS[Math.floor(ball / INPUTS.length) % GUARDS.length];
    let st = null;
    for (let i = 0; i < 400; i++) {
      st = await c.eval(`(() => { const b = document.querySelector('#overlay:not(.hidden) .bsel.sug, #overlay:not(.hidden) [data-ov="next"], #overlay:not(.hidden) [data-ov="second"], #overlay:not(.hidden) [data-ov="continue"], #overlay:not(.hidden) [data-ov="go"], #overlay:not(.hidden) [data-ov="start"], #overlay:not(.hidden) [data-ov="noreview"], #overlay:not(.hidden) .btn.primary'); b?.click();
        const m = __game.app.match; const s = m?.sim; return { state: m?.state, phase: s?.phase, user: !!m?.userBatting }; })()`);
      if (st.state === 'ball' && (st.phase === 'ready' || st.phase === 'runup') && st.user) break;
      await c.eval('__game.step(0.25)');
    }
    if (!(st.state === 'ball' && st.user)) { console.log('not batting any more', JSON.stringify(st)); break; }
    // to the press, exactly pressT (back-dated by inputShot's age)
    const a = await c.eval(`(() => {
      const g = __game, app = g.app, dt = ${1 / FPS};
      window.__frame = () => { g.input.update(); const cx = app.update(dt); g.stadium.update(dt, 0); g.cameras.update(dt, cx || {}); };
      const sim = app.match.sim, frame = __frame;
      const rs = sim.resolveShot.bind(sim); window.__rng = null; sim.resolveShot = (...x) => { window.__rng = sim.rng.state; return rs(...x); };
      for (let i = 0; i < 4000 && sim.phase !== 'flight'; i++) {
        if (Math.abs(sim.guard - ${guard}) > 1e-6 && (sim.phase === 'ready' || sim.phase === 'runup')) { const step = __SM.GUARD.speed * Math.min(0.05, dt) * sim.scale; sim.moveGuard(Math.max(-1, Math.min(1, (${guard} - sim.guard) / step)), dt); }
        frame();
      }
      if (sim.phase !== 'flight') return { skip: 'no flight' };
      const sh = __SM.shotFromInput('${button}', ${sx}, ${sy}, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
      const tc = sim.tRelease + sim.plan.path.timeAtZ(__SM.contactZ(sh.shotId, sh.foot, sh.stepOut));
      const pressT = tc - __DS.SWING_LEAD * sim.deliveryScale + ${err} * sim.deliveryScale;
      for (let i = 0; i < 4000 && sim.phase === 'flight' && sim.t < pressT; i++) frame();
      const age = Math.max(0, (sim.t - pressT) / sim.scale);
      if (!(sim.phase === 'flight' && sim.inputShot({ button: '${button}', sx: ${sx}, sy: ${sy}, age }))) return { skip: 'shot not taken' };
      window.__cmp = { sweep: new __BS.BatSweep(), f: __BS.newBatFrame(), bat: [], feet: 0, feetFrames: 0, sv0: null };
      return { ok: true };
    })()`);
    if (a.skip) { console.log(ball, name, 'skip', a.skip); continue; }
    // the frames: the drawn bat against the decision's swing, the drawn feet against its track
    const stepFrames = until => c.eval(`(() => {
      const g = __game, sim = g.app.match.sim, view = g.view, C = __cmp, D = sim.physical?.decision, dt = ${1 / FPS};
      const tContact = sim.shot.contact.t;
      for (let i = 0; i < 2000 && sim.phase !== 'dead'; i++) {
        ${'/* until */'}
        if (${until === 'contact' ? 'sim.t + Math.min(0.05, dt) * sim.scale / 2 >= tContact' : until === 'after' ? 'sim.t >= tContact + 0.1' : 'false'}) break;
        __frame();
        const m = view.strikerModel(), sv = view.shotView;
        C.sv0 = C.sv0 || sv;
        if (!D || !D.aim || !m || !sv || sv !== C.sv0 || !m.bat?.visible) continue;
        // feet: the view's against the decision's frozen track (the sim's own shuffle, shared with the view)
        const ap = m.shuf?.applied;
        if (ap?.L && ap?.R && D.spec.shuffle) {
          const f = __CS.feetAt(D.spec.shuffle, sim.t, undefined, m.shuf.g);
          C.feet = Math.max(C.feet, Math.abs(f.L[0] - ap.L[0]), Math.abs(f.L[1] - ap.L[1]), Math.abs(f.R[0] - ap.R[0]), Math.abs(f.R[1] - ap.R[1])); C.feetFrames++;
        }
        C.sweep.setShot(D.spec);
        const want = C.sweep.clipAt(sim.t);
        if (m.clip !== want.clip || Math.abs(want.ct - __A.CONTACT_T) > 0.06) continue;
        const b = C.sweep.at(sim.t, C.f);
        if (!b) continue;
        m.root.updateMatrix();
        const M = m.root.matrix.clone().multiply(m.bat.matrix), e = M.elements, s = Math.hypot(e[0], e[1], e[2]);
        let dp = 0;
        for (const al of [0, __A.SWEET, __A.BAT_LEN]) dp = Math.max(dp, Math.hypot(e[12] - e[4] * al - b.H[0] + b.y[0] * al * s, e[13] - e[5] * al - b.H[1] + b.y[1] * al * s, e[14] - e[6] * al - b.H[2] + b.y[2] * al * s));
        const w = __BG.guardWeights(want.clip, want.ct, [0, 0], m.contactHold ?? null);
        C.bat.push([+(sim.t - tContact).toFixed(5), +(dp * 1000).toFixed(4), +want.ct.toFixed(4), w[0], w[1], m.blend ?? null]);
      }
      return { phase: sim.phase, dt: sim.t - tContact };
    })()`);
    const shootThis = SHOOT.includes(ball) && SHOTS;
    if (shootThis) { await stepFrames('contact'); await sideOn(`${MODE}-${ball}-${name}-contact`); await stepFrames('after'); await sideOn(`${MODE}-${ball}-${name}-after`); }
    await stepFrames('dead');
    const r = await c.eval(`(() => {
      const sim = __game.app.match.sim, D = sim.physical?.decision, U = sim.launchUsed, res = sim.shotResult, C = __cmp, P = sim.hitPath?.path;
      const r6 = v => v == null ? null : Math.round(v * 1e6) / 1e6;
      return {
        input: '${name}', err: ${err}, guard: +sim.guard.toFixed(3), tRelease: r6(sim.tRelease), pressRel: r6(sim.shot.pressT - sim.tRelease),
        outcome: res ? { r: res.result, e: res.edgeType || null, timing: res.timing, q: r6(res.quality), launch: res.launch ? [r6(res.launch.speed), r6(res.launch.dir), r6(res.launch.elev)] : null } : null,
        rng: window.__rng, runs: (() => { try { const x = sim.result(); return { runs: x.runs, extra: x.extra || null, out: x.dismissal?.type || null, boundary: x.boundary || null }; } catch { return null; } })(), desc: sim.desc || null,
        decision: D ? { eligible: D.eligible, why: D.why, clip: D.spec?.clip ?? null, drawn: C.sv0?.clip ?? null, aim: !!D.aim, residualMm: D.residualMm ?? null, dtMs: D.contact?.dtMs ?? null, zone: D.contact?.zone ?? null, order: D.contact?.order ?? null, ms: r6(D.ms),
          launch: D.launch ? { v: D.launch.v.map(r6), speed: r6(D.launch.speed), dir: r6(D.launch.dir), elev: r6(D.launch.elev), tRel: r6(D.launch.t - sim.tRelease), e: r6(D.launch.e), mEff: r6(D.launch.mEff), sep: r6(D.launch.separation) } : null } : null,
        used: U ? { physical: U.physical, why: U.why, speed: r6(U.speed), dir: r6(U.dir), elev: r6(U.elev) } : null,
        v0: P ? [r6(P.v[0].x), r6(P.v[0].y), r6(P.v[0].z)] : null,
        // the drawn bat against the sim's swing (mm): guards off (both weights 0, as shadowLive.mjs), and at the frame nearest contact
        batFrames: C.bat.length, bat: C.bat,
        batOffMm: (o => o.length ? Math.max(...o.map(x => x[1])) : null)(C.bat.filter(x => x[3] === 0 && x[4] === 0)), offFrames: C.bat.filter(x => x[3] === 0 && x[4] === 0).length,
        batAtContact: C.bat.length ? C.bat.reduce((b, x) => (Math.abs(x[0]) < Math.abs(b[0]) ? x : b)) : null,
        feetMaxMm: C.feetFrames ? C.feet * 1000 : null, feetFrames: C.feetFrames,
      };
    })()`);
    all.push({ ball, ...r });
    const d = r.decision;
    console.log(ball, name, err, r.guard, '|', r.outcome ? `${r.outcome.r}${r.outcome.e ? '/' + r.outcome.e : ''} ${r.outcome.timing}` : 'no outcome', '|',
      d ? (d.eligible ? `PHYSICAL ${r.used?.speed?.toFixed(1)} m/s dir ${r.used?.dir?.toFixed(0)} elev ${r.used?.elev?.toFixed(0)}` : d.why) : (MODE === 'legacy' ? 'legacy' : 'NO DECISION'), '|',
      r.used ? `used ${r.used.physical ? 'physical' : 'legacy'} (${r.used.why})` : '', `runs ${r.runs?.runs}${r.runs?.boundary ? ' (boundary)' : ''}${r.runs?.out ? ' OUT ' + r.runs.out : ''}`,
      d?.aim ? `| drawn vs sim bat, guards off: ${r.batOffMm?.toFixed(4)} mm (${r.offFrames} of ${r.batFrames} frames); nearest contact (${(r.batAtContact?.[0] * 1000).toFixed(1)} ms): ${r.batAtContact?.[1]} mm; feet ${r.feetMaxMm?.toFixed(4)} mm` : '');
  }
  if (OUT) writeFileSync(OUT, JSON.stringify({ mode: MODE, fps: FPS, setup, balls: all }, null, 1));
  const errs = c.logs.filter(l => /EXC|rror/.test(l));
  console.log(errs.length ? 'CONSOLE ERRORS:\n' + errs.slice(0, 8).join('\n') : 'no console errors');
} finally { c.close(); }
