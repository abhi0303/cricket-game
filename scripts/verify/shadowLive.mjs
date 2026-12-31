// BatContact shadow mode in a live seeded match: the human bats, each ball one of the 13 shot inputs at a timing error
// and a guard, pressed at an exact time after the release (so runs at different frame rates press at the same moment
// of the delivery). Per ball: the shadow's prediction next to the legacy result, the drawn bat against the physics bat
// (BatSweep from the shadow's own shot) at every frame near the predicted contact, and a digest of what the sim did
// (outcome, runs, the ball's path after the shot, the RNG) so a legacy run and a shadow run can be compared.
//   npm start, then: BASE=http://127.0.0.1:8000 MODE=shadow node scripts/verify/shadowLive.mjs [balls] [fps] [out.json]
// MODE: legacy (no flag), shadow, sync. FLIGHTGUARD=1 (P3A): the guard also moves while the ball is in the air, along a
// track of sim time (across at 0.8 of the guard's speed for a sixth of a second of delivery time, stopping two 30 fps
// frames or more before the press, its corners on sixths of a second after the release: on frames at 30, 60 and 144
// fps, as the sim releases on a frame and runs at the delivery's fixed time scale until the shot; the same motion
// after the release at any frame rate, though the release itself comes up to a frame apart), so the feet are still stepping
// when the shot is played; each ball then records the feet (sync: the shot's frozen shuffle track and the feet at
// contact from it, and the view's against it every frame; legacy: the view's feet at the frame nearest contact and
// once settled).
import { writeFileSync } from 'node:fs';
import { launch, BASE } from './cdp.mjs';

const BALLS = +(process.argv[2] || 52), FPS = +(process.argv[3] || 60), OUT = process.argv[4] || null, MODE = process.env.MODE || 'shadow';
const SEED = `(() => { let s = 20261231; Math.random = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  window.__reseed = v => { s = v >>> 0; }; Date.now = () => 1767225600000; })()`;
const c = await launch('shadowLive' + MODE + FPS, { port: 9500 + (FPS % 40) + (MODE === 'legacy' ? 50 : MODE === 'sync' ? 100 : 0), w: 640, h: 400 });
try {
  await c.call('Page.addScriptToEvaluateOnNewDocument', { source: SEED });
  await c.call('Page.navigate', { url: BASE + '/' + (MODE === 'legacy' ? '' : '?batcontact=' + MODE) });
  for (let i = 0; i < 100; i++) { await c.sleep(200); if (await c.eval('!!window.__game && !document.getElementById("boot")').catch(() => false)) break; }
  await c.eval(`__game.view.contactReady`);
  await c.eval(`localStorage.clear()`); await c.sleep(800);
  await c.eval(`(() => { const a = __game.app; a.settings.format = 'limited'; a.settings.overs = 20; a.settings.autoReplay = false; a.settings.cinematics = false; __game.frozen = true; __reseed(20261231); a.startMatch({ userWon: true, decision: 'bat' }); })()`);
  await c.eval(`(async () => {
    window.__BS = await import('./src/game/BatSweep.js');
    window.__SM = await import('./src/game/ShotModel.js');
    window.__DS = await import('./src/game/DeliverySim.js');
    window.__A = await import('./src/scene/Animations.js');
    window.__BG = await import('./src/scene/BatGuard.js');
    window.__CS = await import('./src/game/CreaseShuffle.js');
  })()`);
  const INPUTS = [
    ['defend-front', 'defend', 0, 1], ['defend-back', 'defend', 0, -1], ['straightDrive', 'ground', 0, 1], ['coverDrive', 'ground', 1, 1],
    ['flick', 'ground', -1, 1], ['punch', 'ground', 0, -1], ['cut', 'ground', 1, -1], ['pull', 'ground', -1, -1], ['hook', 'lofted', 0, -1],
    ['lofted', 'lofted', 0, 0.5], ['stepOut', 'lofted', 0, 1], ['sweep', 'advanced', 0, 0], ['leave', 'leave', 0, 0],
  ];
  const ERRS = [0, -0.05, 0.05, -0.1, 0.1, 0.02, -0.02, 0.15, -0.15, 0.08, -0.08];
  const GUARDS = [0, -0.3, 0.25];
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
    const r = await c.eval(`(() => {
      const g = __game, app = g.app, dt = ${1 / FPS};
      const frame = () => { g.input.update(); const cx = app.update(dt); g.stadium.update(dt, 0); g.cameras.update(dt, cx || {}); };
      const sim = app.match.sim, view = g.view, tBase = sim.t;   // (the frames from here are tBase + i dt, at any fps)
      for (let i = 0; i < 4000 && sim.phase !== 'flight'; i++) {
        if (Math.abs(sim.guard - ${guard}) > 1e-6 && (sim.phase === 'ready' || sim.phase === 'runup')) { const step = __SM.GUARD.speed * Math.min(0.05, dt) * sim.scale; sim.moveGuard(Math.max(-1, Math.min(1, (${guard} - sim.guard) / step)), dt); }
        frame();
      }
      if (sim.phase !== 'flight') return { skip: 'no flight', phase: sim.phase };
      const sh = __SM.shotFromInput('${button}', ${sx}, ${sy}, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
      const tc = sim.tRelease + sim.plan.path.timeAtZ(__SM.contactZ(sh.shotId, sh.foot, sh.stepOut));
      const pressT = tc - __DS.SWING_LEAD * sim.deliveryScale + ${err} * sim.deliveryScale;
      // to the first frame at or past pressT, then the press back-dated to exactly pressT (inputShot's age: how long ago
      // the key went down, real seconds; under a frame)
      // FLIGHTGUARD: the guard's track in the air (sim time), followed exactly frame by frame
      // (laid from the release, which the sim times to a frame, by the press's time after it, the same at any fps)
      const sc = sim.scale, unit = sc / 6, cStart = sim.tRelease + (Math.floor((pressT - sim.tRelease - 2 * sc / 30) / unit + 1e-9) - 1) * unit, cStop = cStart + unit;
      const onFrame = (sim.tRelease - tBase) / (Math.min(0.05, dt) * sc);
      const fg = ${process.env.FLIGHTGUARD === '1' ? 1 : 0} && cStart > sim.tRelease + 1e-9, g0 = sim.guard, way = g0 > 0 ? -1 : 1;
      const G = t => g0 + way * 0.8 * __SM.GUARD.speed * Math.min(Math.max(t - cStart, 0), unit);
      let scaleDrift = 0;
      for (let i = 0; i < 4000 && sim.phase === 'flight' && sim.t < pressT; i++) {
        if (fg) {
          const h = Math.min(0.05, dt) * sim.scale, want = G(sim.t + h);
          if (want !== sim.guard) sim.moveGuard((want - sim.guard) / (__SM.GUARD.speed * h), dt);
          scaleDrift = Math.max(scaleDrift, Math.abs(sim.scale - sc));
        }
        frame();
      }
      const age = Math.max(0, (sim.t - pressT) / sim.scale);
      const ok = sim.phase === 'flight' && sim.inputShot({ button: '${button}', sx: ${sx}, sy: ${sy}, age });
      if (!ok) return { skip: 'shot not taken', phase: sim.phase };
      const S = view.contactShadow, sweep = new __BS.BatSweep(), f = __BS.newBatFrame(), cmp = [];
      const tContact = sim.shot.contact.t, t0 = sim.shot.pressT;
      let frames = 0, sv0 = null;   // (the view hears of the shot on the next frame)
      const feet = { near: null, nearDt: Infinity, settled: null, viewVsTrack: 0, track: null };
      for (let i = 0; i < Math.round(3 / dt) && sim.phase !== 'dead'; i++) {
        frame(); frames++;
        sv0 = sv0 || view.shotView;
        const m = view.strikerModel(), sv = view.shotView, spec = S?.pending?.spec || (S?.last?.rec.t0 === sv?.t0 ? S.last.spec : null);
        // the feet: the view's (shuffleFeet's offsets) near contact and once settled, and in sync mode against the track
        const ap = m?.shuf?.applied;
        if (ap?.L && ap?.R && sv === sv0) {
          const v = [ap.L[0], ap.L[1], ap.R[0], ap.R[1]];
          if (Math.abs(sim.t - tContact) < Math.abs(feet.nearDt)) { feet.near = v; feet.nearDt = sim.t - tContact; }
          if (!feet.settled && sim.t >= t0 + 0.7) feet.settled = v;
          const tr = m.shuffleTrack;
          if (tr) {
            feet.track = feet.track || tr;
            const f = __CS.feetAt(tr, sim.t, undefined, m.shuf.g);
            feet.viewVsTrack = Math.max(feet.viewVsTrack, Math.abs(f.L[0] - v[0]), Math.abs(f.L[1] - v[1]), Math.abs(f.R[0] - v[2]), Math.abs(f.R[1] - v[3]));
          }
        }
        if (!S || !m || !sv || sv !== sv0 || !spec || !m.bat?.visible) continue;
        sweep.setShot(spec);
        const want = sweep.clipAt(sim.t);
        if (m.clip !== want.clip || Math.abs(want.ct - __A.CONTACT_T) > 0.06) continue;
        const b = sweep.at(sim.t, f);
        if (!b) continue;
        m.root.updateMatrix();
        const M = m.root.matrix.clone().multiply(m.bat.matrix), e = M.elements, s = Math.hypot(e[0], e[1], e[2]);
        let dp = 0;
        for (const al of [0, __A.SWEET, __A.BAT_LEN]) dp = Math.max(dp, Math.hypot(e[12] - e[4] * al - b.H[0] + b.y[0] * al * s, e[13] - e[5] * al - b.H[1] + b.y[1] * al * s, e[14] - e[6] * al - b.H[2] + b.y[2] * al * s));
        const w = __BG.guardWeights(want.clip, want.ct, [0, 0], m.contactHold ?? null);
        cmp.push([+(sim.t - tContact).toFixed(5), +want.ct.toFixed(4), +dp.toExponential(3), w[0], w[1], m.blend]);
      }
      const rec = S ? S.records[S.records.length - 1] : null;
      // PADCHECK: round a predicted pad touch, the ball against the headless pad (BatHulls' pad on BatSweep's shins), the worn pad's box as drawn
      // and the drawn pad mesh's triangles (the pose re-applied at each moment from BatSweep's)
      let padCheck = null;
      if (${process.env.PADCHECK === '1' ? 1 : 0} && rec && rec.t0 === t0 && rec.pad) {
        const m = view.strikerModel(), spec = S.last.spec, T = m.root.matrix.constructor, V3 = m.root.position.constructor;
        const keep = [m.root.position.x, m.root.position.z, m.root.rotation.y];
        m.setPosition(spec.x, spec.z, spec.yaw);
        sweep.setShot(spec);
        const tri = (p, a, b, c) => {   // point to triangle distance
          const ab = b.clone().sub(a), ac = c.clone().sub(a), ap = p.clone().sub(a);
          const d1 = ab.dot(ap), d2 = ac.dot(ap); if (d1 <= 0 && d2 <= 0) return ap.length();
          const bp = p.clone().sub(b), d3 = ab.dot(bp), d4 = ac.dot(bp); if (d3 >= 0 && d4 <= d3) return bp.length();
          const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return p.distanceTo(a.clone().addScaledVector(ab, d1 / (d1 - d3)));
          const cp = p.clone().sub(c), d5 = ab.dot(cp), d6 = ac.dot(cp); if (d6 >= 0 && d5 <= d6) return cp.length();
          const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return p.distanceTo(a.clone().addScaledVector(ac, d2 / (d2 - d6)));
          const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return p.distanceTo(b.clone().addScaledVector(c.clone().sub(b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
          const den = 1 / (va + vb + vc); return p.distanceTo(a.clone().addScaledVector(ab, vb * den).addScaledVector(ac, vc * den));
        };
        const rows = [], C = S.contact[S.last.shape], par = m.root.parent;
        for (let k = -8; k <= 8; k++) {
          const t = rec.pad.t + k * 5e-4, b = sweep.at(t, f), cc = sweep.clipAt(t);
          if (!b) continue;
          const q = sim.plan.path.at(t - sim.tRelease).p, P = [q.x, q.y, q.z];
          C.pads = C.pads || null;
          C.gap(sweep, S.ball.set(sim.plan.path, sim.tRelease), t); const headless = C.padGap;
          m.apply(sweep.p, { clip: cc.clip, t: cc.ct, pads: false }); m.root.updateMatrixWorld(true);
          const W = new V3(q.x, q.y, q.z).applyMatrix4(par.matrixWorld);
          let box = Infinity, mesh = Infinity;
          for (const side of ['L', 'R']) {
            const pad = m.body.pads[side], bx = m.body.padBox, inv = new T().copy(pad.matrixWorld).invert(), L = W.clone().applyMatrix4(inv), e = pad.matrixWorld.elements;
            const sc = [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])];
            const dx = Math.max(bx.min.x - L.x, L.x - bx.max.x, 0) * sc[0], dy = Math.max(bx.min.y - L.y, L.y - bx.max.y, 0) * sc[1], dz = Math.max(bx.min.z - L.z, L.z - bx.max.z, 0) * sc[2];
            const inside = dx === 0 && dy === 0 && dz === 0;
            box = Math.min(box, (inside ? -Math.min((L.x - bx.min.x) * sc[0], (bx.max.x - L.x) * sc[0], (L.y - bx.min.y) * sc[1], (bx.max.y - L.y) * sc[1], (L.z - bx.min.z) * sc[2], (bx.max.z - L.z) * sc[2]) : Math.hypot(dx, dy, dz)) - 0.036);
            pad.traverse(o => {
              if (!o.isMesh) return;
              const g = o.geometry, pos = g.attributes.position, idx = g.index, M = o.matrixWorld;
              const n = idx ? idx.count : pos.count, v = i => new V3().fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(M);
              for (let i = 0; i < n; i += 3) mesh = Math.min(mesh, tri(W, v(i), v(i + 1), v(i + 2)) - 0.036);
            });
          }
          rows.push([+(t - rec.pad.t).toFixed(4), +headless.toFixed(4), +box.toFixed(4), +mesh.toFixed(4)]);
        }
        m.setPosition(keep[0], keep[1], keep[2]);
        padCheck = rows;
      }
      const res = sim.shotResult;
      // what the sim did: the legacy outcome and the ball after it (rounded), the score, the RNG's next draws (copied)
      const rngState = JSON.stringify(sim.rng);
      const bat = sim.bat ? sim.bat.p?.slice?.(0, 1) : null;
      const digest = JSON.stringify({ res: res && { r: res.result, e: res.edgeType, why: res.reason, sid: res.shotId, l: res.launch }, t: +sim.t.toFixed(9), ball: sim.ball?.p, rng: rngState, desc: sim.desc, runs: sim.runs ?? null, out: sim.outInfo ?? null, contactAt: sim.contactAt ?? null, guard: sim.guard, pressT: sim.shot?.pressT, tc: tContact });
      if (feet.track) feet.atContact = __CS.feetAt(feet.track, tContact);
      feet.spec = !!(S?.last?.spec?.shuffle && JSON.stringify(S.last.spec.shuffle) === JSON.stringify(feet.track));
      return { flightGuard: fg ? { from: g0, start: cStart - sim.tRelease, stop: cStop - sim.tRelease, scaleDrift, releaseFrames: onFrame } : null, feet, input: '${name}', err: ${err}, guard: +sim.guard.toFixed(3), tRelease: sim.tRelease, pressRel: sim.shot.pressT - sim.tRelease, tContactRel: tContact - sim.tRelease,
        legacy: res && { result: res.result, edgeType: res.edgeType || null, reason: res.reason || null }, rec: rec && rec.t0 === t0 ? rec : null, cmp, digest, frames, padCheck,
        spec: S?.last?.rec?.t0 === t0 ? { feet: S.last.spec.feet, aim: S.last.spec.aim && { d: S.last.spec.aim.d, miss: S.last.spec.aim.miss, footFix: S.last.spec.aim.footFix }, x: S.last.spec.x, rate: S.last.spec.rate, t0: S.last.spec.t0 - sim.tRelease } : null };
    })()`);
    if (r.skip) { console.log(ball, name, 'skip', r.skip, r.phase || ''); continue; }
    all.push(r);
    if (r.padCheck) console.log('   pad check (t from the predicted touch; headless pad / worn box drawn / pad mesh drawn, m):', JSON.stringify(r.padCheck.filter((x, i) => i % 2 === 0)));
    const p = r.rec, mx = (rows, k) => rows.reduce((a, x) => Math.max(a, x[k]), 0);
    const syncedRows = r.cmp.filter(x => x[3] === 0 && x[4] === 0 && x[5] >= 1);
    console.log(`${String(ball).padStart(2)} ${r.input.padEnd(13)} err ${String(r.err).padStart(5)} g ${r.guard.toFixed(2)} ${r.legacy?.result}${r.legacy?.edgeType ? '/' + r.legacy.edgeType : ''}`
      + (p ? ` -> ${p.agree.physics}${p.grazing ? ' graze' : ''}${p.hit ? ` @${(p.dt * 1000).toFixed(2)}ms ct ${p.ct} ${p.synced ? 'synced' : 'GUARDED ' + p.guard}` : ` (min ${(p.minDistance * 1000).toFixed(1)}mm)`}${p.pad ? ` pad ${p.pad.side} @${(p.pad.dt * 1000).toFixed(1)}ms` : ''} order ${p.order} | ${p.ms.toFixed(2)}ms ${p.steps} steps | drawn vs physics bat, guards off: ${(mx(syncedRows, 2) * 1000).toFixed(4)}mm over ${syncedRows.length} frames` : (MODE === 'legacy' ? '' : ' NO RECORD')));
  }
  if (MODE !== 'legacy') {
    const st = await c.eval('__game.view.contactShadow.stats()');
    console.log('SHADOW', JSON.stringify(st));
  }
  if (OUT) writeFileSync(OUT, JSON.stringify(all));
  const errs = c.logs.filter(l => /EXC|rror/.test(l)); console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 8).join('\n') : 'no console errors');
} finally { c.close(); }
