// The bat guards against BatContact, in a live seeded match: how far each guard moves the rendered bat off BatSweep's
// (which has none), and whether that can matter for bat-on-ball contact, i.e. whether the ball is anywhere near the bat
// while a guard is turning or moving it.
//   M1 (every rendered frame at FPS): the striker's pose applied again four ways after the frame is drawn:
//      v0 no guards (pads: false; BatSweep's bat), v1 pads only (bodyGuard off), v2 pads + the body pass without arms,
//      v3 every guard without the easing (guardDt null), and v4 the bat as drawn (every guard, eased): the
//      differences v1-v0 (pads), v2-v1 (torso / helmet), v3-v2 (arms), v4-v3 (easing), and the ball's distance to
//      each bat. The pads' matrices against the striker's own shin bones too (are they a rigid offset?).
//   M2 (per ball, after it): the whole swing again every 0.5 ms of sim time while the ball is within reach, guarded
//      (v3) and not (BatSweep): first touch of each (BatShape distance <= 0), the guards' weights there, the nearest
//      the ball comes to a bat the guards have moved; and BatContact.find on BatSweep (exact first contact).
//   npm start (or any static server), then:
//   BASE=http://127.0.0.1:8000 node scripts/verify/guardStudy.mjs [balls] [fps] [out.json]
import { writeFileSync } from 'node:fs';
import { launch, BASE } from './cdp.mjs';

const BALLS = +(process.argv[2] || 39), FPS = +(process.argv[3] || 60), OUT = process.argv[4] || null;
// PROTO_A=1: also the approach-A prototype (guardProtoA.js: headless pads on our shins + the torso / helmet pass) each
// frame, against the same guards as drawn. BAKE=1: approach B, the guarded bat (no aim, every guard but the easing)
// baked into every stroke and beaten clip first (in this page only, every 2 ms of clip time), so BatSweep follows it.
const PROTO_A = process.env.PROTO_A === '1', BAKE = process.env.BAKE === '1';
const SEED = `(() => { let s = 20261231; Math.random = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  window.__reseed = v => { s = v >>> 0; }; Date.now = () => 1767225600000; })()`;
const c = await launch('guardStudy' + FPS, { port: 9460 + (FPS % 30), w: 640, h: 400 });
try {
  await c.call('Page.addScriptToEvaluateOnNewDocument', { source: SEED });
  await c.call('Page.navigate', { url: BASE + '/' });
  for (let i = 0; i < 100; i++) { await c.sleep(200); if (await c.eval('!!window.__game && !document.getElementById("boot")').catch(() => false)) break; }
  await c.eval(`localStorage.clear()`); await c.sleep(800);
  await c.eval(`(() => { const a = __game.app; a.settings.format = 'limited'; a.settings.overs = 20; a.settings.autoReplay = false; a.settings.cinematics = false; __game.frozen = true; __reseed(20261231); a.startMatch({ userWon: true, decision: 'bat' }); })()`);
  await c.eval(`(async () => {
    window.__BS = await import('/src/game/BatSweep.js');
    window.__BC = await import('/src/game/BatContact.js');
    window.__SM = await import('/src/game/ShotModel.js');
    window.__DS = await import('/src/game/DeliverySim.js');
    window.__A = await import('/src/scene/Animations.js');
    window.__PA = await import('/scripts/verify/guardProtoA.js');
    const T = await import('three');
    const SH = { model: new __BC.BatShape('model'), builtin: new __BC.BatShape('builtin') }, R = __BC.BALL_RADIUS;
    const M = new T.Matrix4(), Mi = new T.Matrix4(), V = new T.Vector3();
    const G = window.__G = {
      SH, R,
      // the drawn bat as a frame in the delivery frame (the root's parent): H, unit axes, scale
      frameOf(m, f = { H: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0], s: 1 }) {
        m.root.updateMatrix(); M.multiplyMatrices(m.root.matrix, m.bat.matrix); const e = M.elements;
        const s = Math.hypot(e[0], e[1], e[2]);
        for (let i = 0; i < 3; i++) { f.H[i] = e[12 + i]; f.x[i] = e[i] / s; f.y[i] = e[4 + i] / s; f.z[i] = e[8 + i] / s; }
        f.s = s; return f;
      },
      fromSweep(b, s, f = { H: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0], s: 1 }) { for (let i = 0; i < 3; i++) { f.H[i] = b.H[i]; f.x[i] = b.x[i]; f.y[i] = b.y[i]; f.z[i] = b.z[i]; } f.s = s; return f; },
      copy(a) { return { H: a.H.slice(), x: a.x.slice(), y: a.y.slice(), z: a.z.slice(), s: a.s }; },
      // ball surface to bat (m)
      gap(f, P, shape) {
        const d0 = P[0] - f.H[0], d1 = P[1] - f.H[1], d2 = P[2] - f.H[2];
        return shape.distance((d0 * f.x[0] + d1 * f.x[1] + d2 * f.x[2]) / f.s, (d0 * f.y[0] + d1 * f.y[1] + d2 * f.y[2]) / f.s, (d0 * f.z[0] + d1 * f.z[1] + d2 * f.z[2]) / f.s) * f.s - R;
      },
      // the largest point move (handle top, middle, toe) and the turn (deg) between two bat frames
      diff(a, b) {
        let dp = 0;
        for (const al of [0, __A.SWEET, __A.BAT_LEN]) dp = Math.max(dp, Math.hypot(a.H[0] - a.y[0] * al * a.s - b.H[0] + b.y[0] * al * b.s, a.H[1] - a.y[1] * al * a.s - b.H[1] + b.y[1] * al * b.s, a.H[2] - a.y[2] * al * a.s - b.H[2] + b.y[2] * al * b.s));
        let tr = 0; for (const k of ['x', 'y', 'z']) tr += a[k][0] * b[k][0] + a[k][1] * b[k][1] + a[k][2] * b[k][2];
        return [dp, Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180 / Math.PI];
      },
      weights(clip, ct) {
        const shot = clip && clip.startsWith('shot_'), o = Math.abs((ct ?? 1) - __A.CONTACT_T);
        return [shot ? Math.min(1, Math.max(0, (o - 0.05) / 0.1)) : 1, shot ? Math.min(1, Math.max(0, (o - 0.012) / 0.03)) : 1];
      },
      // re-apply the pose: mode 0 no guards, 1 pads only, 2 pads + body without arms, 3 all, no easing
      reapply(m, p, clip, ct, mode) {
        const keepYaw = m.headYaw, keepAim = m.headAim && m.headAim.slice(), keepDt = m.guardDt, keepBG = m.bodyGuard, keepKB = m.keepBatOffBody;
        m.guardDt = null;
        if (mode === 1) m.bodyGuard = false;
        const keepPS = m.padShape;
        if (mode === 2 || mode === 4) m.keepBatOffBody = function (fit, w, arms) { return arms ? false : keepKB.call(this, fit, w, arms); };
        if (mode === 4) m.padShape = null;
        m.apply(p, mode === 0 ? { clip, t: ct, pads: false } : { clip, t: ct });
        m.guardDt = keepDt; m.bodyGuard = keepBG; m.padShape = keepPS; if (mode === 2 || mode === 4) delete m.keepBatOffBody;
        m.headYaw = keepYaw; if (keepAim) m.headAim = keepAim;
      },
      // a pad's matrix in the striker's own shin bone's frame (12 numbers), and the ball surface's distance to the pad box
      padRel(m, side) { const pad = m.body?.pads?.[side]; if (!pad) return null; m.root.updateMatrixWorld(true); Mi.copy(m.b['shin' + side].matrixWorld).invert().multiply(pad.matrixWorld); return Array.from(Mi.elements); },
      padGap(m, side, P) {
        const pad = m.body?.pads?.[side], box = m.body?.padBox; if (!pad || !box) return Infinity;
        const par = m.root.parent; par.updateMatrixWorld(true);
        V.set(P[0], P[1], P[2]).applyMatrix4(par.matrixWorld).applyMatrix4(Mi.copy(pad.matrixWorld).invert());
        const e = pad.matrixWorld.elements, sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
        const dx = Math.max(box.min.x - V.x, V.x - box.max.x, 0) * sx, dy = Math.max(box.min.y - V.y, V.y - box.max.y, 0) * sy, dz = Math.max(box.min.z - V.z, V.z - box.max.z, 0) * sz;
        // inside: the box's depth (negative), roughly
        const inside = dx === 0 && dy === 0 && dz === 0 ? -Math.min((V.x - box.min.x) * sx, (box.max.x - V.x) * sx, (V.y - box.min.y) * sy, (box.max.y - V.y) * sy, (V.z - box.min.z) * sz, (box.max.z - V.z) * sz) : Math.hypot(dx, dy, dz);
        const parS = Math.hypot(...par.matrixWorld.elements.slice(0, 3));
        return inside / parS - R;
      },
      // approach B: bake the guarded bat into the clips (root space, every 2 ms of clip time)
      bake(m) {
        const names = Object.keys(__A.CLIPS).filter(n => n.startsWith('shot_') || n.startsWith('beaten'));
        const keepRoot = [m.root.position.x, m.root.position.z, m.root.rotation.y];
        let n = 0;
        for (const name of names) {
          const c = __A.getClip(name), orig = c.sample.bind(c), tab = [], DT = 0.002;
          for (let ct = 0; ct <= c.dur + 1e-9; ct += DT) {
            const p = __A.emptyPose(); orig(ct, p);
            if (!p.bat) { tab.push(null); continue; }
            G.reapply(m, p, name, ct, 3); n++;
            const e = m.bat.matrix.elements, y = [e[4], e[5], e[6]], H = [e[12], e[13], e[14]];
            tab.push({ H, T: [H[0] - y[0] * __A.BAT_LEN, H[1] - y[1] * __A.BAT_LEN, H[2] - y[2] * __A.BAT_LEN], F: [e[8], e[9], e[10]] });
          }
          c.sample = (t, out) => {
            orig(t, out);
            if (!out.bat) return out;
            const u = Math.max(0, Math.min(tab.length - 1, t / DT)), i = Math.min(tab.length - 2, Math.floor(u)), f = u - i, a = tab[i], b = tab[i + 1];
            if (!a || !b) return out;
            for (const k of ['H', 'T', 'F']) for (let j = 0; j < 3; j++) out.bat[k][j] = a[k][j] + (b[k][j] - a[k][j]) * f;
            return out;
          };
        }
        m.setPosition(keepRoot[0], keepRoot[1], keepRoot[2]);
        return n;
      },
      // a root-space bat (H, y, z) into the delivery frame for a shot placement
      place(g, spec) {
        const f = { H: g.H.slice(), T: [0, 0, 0], sweet: [0, 0, 0], x: g.x.slice(), y: g.y.slice(), z: g.z.slice() };
        __BS.rootToFrame(f, spec);
        return { H: f.H, x: f.x, y: f.y, z: f.z, s: spec.scale };
      },
      shapeOf(m) { let model = false; m.bat.traverse(o => { if (o.isMesh && o.visible && o.parent !== m.bat) model = true; }); return model ? 'model' : 'builtin'; },
    };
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
    if (ball === 0) {
      // the pads in our shins' frame at the stance (approach A's fixed offset) and their box; the baked clips (B)
      const info = await c.eval(`(() => { const m = __game.view.strikerModel(); if (!m?.body?.pads) return null;
        __G.padRel0 = { L: __G.padRel(m, 'L'), R: __G.padRel(m, 'R') };
        __G.padBox = { min: m.body.padBox.min.toArray(), max: m.body.padBox.max.toArray() };
        const n = ${BAKE ? '__G.bake(m)' : 0};
        return { box: __G.padBox, baked: n }; })()`);
      console.log('pads / bake:', JSON.stringify(info));
    }
    const r = await c.eval(`(() => {
      const g = __game, app = g.app, dt = ${1 / FPS}, G = __G;
      const frame = () => { g.input.update(); const cx = app.update(dt); g.stadium.update(dt, 0); g.cameras.update(dt, cx || {}); };
      const m0 = app.match, sim = m0.sim, view = g.view;
      for (let i = 0; i < 2000 && sim.phase !== 'flight'; i++) {
        if (Math.abs(sim.guard - ${guard}) > 1e-6 && (sim.phase === 'ready' || sim.phase === 'runup')) { const step = __SM.GUARD.speed * Math.min(0.05, dt) * sim.scale; sim.moveGuard(Math.max(-1, Math.min(1, (${guard} - sim.guard) / step)), dt); }
        frame();
      }
      if (sim.phase !== 'flight') return { skip: 'no flight', phase: sim.phase };
      const sh = __SM.shotFromInput('${button}', ${sx}, ${sy}, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
      const tc = sim.tRelease + sim.plan.path.timeAtZ(__SM.contactZ(sh.shotId, sh.foot, sh.stepOut));
      const pressT = tc - __DS.SWING_LEAD * sim.deliveryScale + ${err} * sim.deliveryScale;
      for (let i = 0; i < 2000 && sim.phase === 'flight' && sim.t + dt * sim.scale <= pressT; i++) frame();
      const ok = sim.phase === 'flight' && sim.inputShot({ button: '${button}', sx: ${sx}, sy: ${sy} });
      if (!ok) return { skip: 'shot not taken', phase: sim.phase };
      const path = sim.plan.path, tRel = sim.tRelease, tContact = sim.shot.contact.t;
      const ballAt = t => { const q = path.at(t - tRel).p; return [q.x, q.y, q.z]; };
      const sweep = new __BS.BatSweep(), bf = __BS.newBatFrame();
      const rows = [], padRel = { L: [], R: [] };
      let sv0 = null, m = null, shape = null, shotSpec = null;
      for (let i = 0; i < Math.round(2.6 / dt); i++) {
        frame();
        m = view.strikerModel(); const sv = view.shotView;
        if (!m || !sv || !m.bat?.visible) continue;
        sv0 = sv0 || sv;
        if (sv !== sv0) break;
        shape = shape || G.shapeOf(m);
        const missed = sim.shotResult?.result === 'miss' && sv.clip !== 'shot_leave';
        const spec = { clip: sv.clip, t0: sv.t0, rate: sv.rate, aim: m.batAim, x: m.root.position.x, z: m.root.position.z, yaw: m.root.rotation.y, scale: m.root.scale.x, missed, body: m.body ? m.bodyName : null, feet: m.shuf?.applied ? { L: m.shuf.applied.L?.slice(), R: m.shuf.applied.R?.slice() } : null };
        sweep.setShot(spec);
        const want = sweep.clipAt(sim.t);
        if (m.clip !== want.clip) { if (rows.length) break; else continue; }   // past the shot (running, walking off)
        shotSpec = spec;   // the shot as it was last played (the root moves once the batter sets off)
        const b = sweep.at(sim.t, bf);
        if (!b) continue;
        const s = m.root.scale.x, P = ballAt(sim.t), S = G.SH[shape];
        const v4 = G.copy(G.frameOf(m)), v0s = G.fromSweep(b, s);
        const pads = { L: G.padRel(m, 'L'), R: G.padRel(m, 'R') };
        const padGap = Math.min(G.padGap(m, 'L', P), G.padGap(m, 'R', P));
        const pose = m.pose, clip = m.clip, ct = m.clipT;
        G.reapply(m, pose, clip, ct, 0); const v0 = G.copy(G.frameOf(m));
        G.reapply(m, pose, clip, ct, 1); const v1 = G.copy(G.frameOf(m));
        G.reapply(m, pose, clip, ct, 2); const v2 = G.copy(G.frameOf(m));
        G.reapply(m, pose, clip, ct, 3); const v3 = G.copy(G.frameOf(m));
        let protoA = null;
        if (${PROTO_A ? 1 : 0}) {
          G.reapply(m, pose, clip, ct, 4); const vT = G.copy(G.frameOf(m));
          const t0a = performance.now();
          const br = sweep.batAt(want.clip, want.ct, __BS.newBatFrame(), spec.aim, null);
          const gA = __PA.guarded(sweep, br, want.clip, want.ct, { rel: G.padRel0, box: G.padBox });
          const usA = (performance.now() - t0a) * 1000;
          const br2 = sweep.batAt(want.clip, want.ct, __BS.newBatFrame(), spec.aim, null);
          const gT = __PA.guarded(sweep, br2, want.clip, want.ct, { pads: false });
          // the same with the drawn pose's torso and head (its look), and that pose with the gaze off in the page too
          const br3 = sweep.batAt(want.clip, want.ct, __BS.newBatFrame(), spec.aim, null);
          const gP = __PA.guarded(sweep, br3, want.clip, want.ct, { pads: false, pose });
          const keepGaze = pose.gaze; pose.gaze = null; G.reapply(m, pose, clip, ct, 4); const vTng = G.copy(G.frameOf(m)); pose.gaze = keepGaze;
          // the volumes' bones as drawn (that pose, gaze off) against the prototype's
          m.root.updateMatrixWorld(true);
          const vol = __PA.bodyVolumes(sweep, pose), Wv = new (m.root.position.constructor)(), toR = m.root.matrixWorld.clone().invert();
          const at = (o, v) => { const p = Wv.setFromMatrixPosition(o.matrixWorld).applyMatrix4(toR); return Math.hypot(p.x - v[0], p.y - v[1], p.z - v[2]); };
          const helm = Wv.clone().fromArray([-0.016, 0.108, 0.044]).applyMatrix4(m.b.head.matrixWorld).applyMatrix4(toR);
          const boneErr = [at(m.b.hips, vol.hips), at(m.b.neck, vol.neck), Math.hypot(helm.x - vol.helmet[0], helm.y - vol.helmet[1], helm.z - vol.helmet[2])].map(x => +x.toFixed(5));
          const br4 = sweep.batAt(want.clip, want.ct, __BS.newBatFrame(), spec.aim, null);
          const gPad = __PA.guarded(sweep, br4, want.clip, want.ct, { body: false, rel: G.padRel0, box: G.padBox });
          const aA = G.place(gA, spec), aT = G.place(gT, spec), aP = G.place(gP, spec), aPad = G.place(gPad, spec);
          const lookD = Math.max(...[0, 1, 2].map(i => Math.abs((pose.torso[i] || 0) - (sweep.p.torso[i] || 0)))), headD = Math.max(...[0, 1, 2].map(i => Math.abs((pose.head[i] || 0) - (sweep.p.head[i] || 0))));
          protoA = { vsV2: G.diff(aA, v2).map(x => +x.toFixed(6)), torsoVsBrowser: G.diff(aT, vT).map(x => +x.toFixed(6)), guardV2: G.diff(v2, v0).map(x => +x.toFixed(6)), guardT: G.diff(vT, v0).map(x => +x.toFixed(6)), vsDrawn: G.diff(aA, v4).map(x => +x.toFixed(6)), poseVsNoGaze: G.diff(aP, vTng).map(x => +x.toFixed(6)), padsVsV1: G.diff(aPad, v1).map(x => +x.toFixed(6)), padsV1: G.diff(v1, v0).map(x => +x.toFixed(6)), gazeEffect: G.diff(vT, vTng).map(x => +x.toFixed(6)), lookD: +lookD.toFixed(3), boneErr, headD: +headD.toFixed(3), gazeOn: !!(keepGaze && keepGaze[2] > 1e-3), us: +usA.toFixed(1), gapA: +G.gap(aA, P, S).toFixed(4) };
        }
        const [w, wb] = G.weights(clip, ct);
        const d = (a, b) => G.diff(a, b).map(x => +x.toFixed(6));
        if (m.blend >= 1) for (const k of ['L', 'R']) if (pads[k]) padRel[k].push(pads[k]);
        rows.push({ ct: +ct.toFixed(4), t: sim.t, clip, blend: m.blend, w: +w.toFixed(3), wb: +wb.toFixed(3),
          sweep: d(v0, v0s), pads: d(v1, v0), torso: d(v2, v1), arms: d(v3, v2), ease: d(v4, v3), total: d(v4, v0),
          protoA, gap0: +G.gap(v0, P, S).toFixed(4), gap3: +G.gap(v3, P, S).toFixed(4), gap4: +G.gap(v4, P, S).toFixed(4), padGap: +padGap.toFixed(4) });
      }
      if (!sv0 || !shotSpec) return { skip: 'no shot view' };
      // pads against the shins: the spread of each matrix element over the shot (a rigid offset has none)
      let padSpread = 0, padPos = 0;
      for (const k of ['L', 'R']) { const A = padRel[k]; if (A.length < 2) continue; for (let e = 0; e < 16; e++) { let lo = Infinity, hi = -Infinity; for (const a of A) { lo = Math.min(lo, a[e]); hi = Math.max(hi, a[e]); } if (e === 12 || e === 13 || e === 14) padPos = Math.max(padPos, hi - lo); else if (e % 4 !== 3) padSpread = Math.max(padSpread, hi - lo); } }
      // M2: the swing again every 0.5 ms while the ball is within reach (no cross-fade; the clip's own head)
      sweep.setShot(shotSpec);
      const S = G.SH[shape], s = shotSpec.scale;
      const keepRoot = [m.root.position.x, m.root.position.z, m.root.rotation.y];
      m.setPosition(shotSpec.x, shotSpec.z, shotSpec.yaw);   // where the shot was played (the batter may be running now)
      const tEnd = Math.min(tContact + 0.25, tRel + path.duration);   // well past the batter
      const scan = [];
      let first0 = null, first3 = null, minGuarded = Infinity, minGuardedAt = null;
      for (let t = sv0.t0; t <= tEnd; t += 5e-4) {
        const b = sweep.at(t, bf);
        if (!b) continue;
        const P = ballAt(t);
        if (Math.hypot(P[0] - b.H[0], P[1] - b.H[1], P[2] - b.H[2]) > 1.6 * s) continue;
        const v0 = G.fromSweep(b, s), c0 = sweep.clipAt(t);
        const p = sweep.p;   // the pose BatSweep sampled (clip + aim + feet)
        G.reapply(m, p, c0.clip, c0.ct, 3); const v3 = G.copy(G.frameOf(m));
        const g0 = G.gap(v0, P, S), g3 = G.gap(v3, P, S), [w, wb] = G.weights(c0.clip, c0.ct), dv = G.diff(v3, v0);
        if (g0 <= 0 && first0 == null) first0 = { t, ct: c0.ct, clip: c0.clip, w, wb, move: dv[0] };
        if (g3 <= 0 && first3 == null) first3 = { t, ct: c0.ct, clip: c0.clip, w, wb, move: dv[0] };
        if (dv[0] > 1e-3 && Math.min(g0, g3) < minGuarded) { minGuarded = Math.min(g0, g3); minGuardedAt = { t, ct: c0.ct, clip: c0.clip, w, wb, move: dv[0], g0, g3 }; }
        scan.push([+(t - tContact).toFixed(5), +c0.ct.toFixed(4), +g0.toFixed(4), +g3.toFixed(4), +dv[0].toFixed(5), w, wb]);
      }
      m.setPosition(keepRoot[0], keepRoot[1], keepRoot[2]);
      // BatContact on BatSweep: the exact first contact over the ball's flight past the batter
      const C = new __BC.BatContact({ shape: S }), ball = new __BC.PathBall(path, tRel);
      sweep.setShot(shotSpec);
      const t0 = performance.now();
      const res = C.find(sweep, ball, sv0.t0, tEnd);
      const ms = performance.now() - t0;
      const hit = res.hit ? { t: res.t, dt: res.t - tContact, ct: res.ct, clip: res.clip, zone: res.zone, edge: res.edgeSide, grazing: res.grazing, vn: +res.vn.toFixed(2), w: G.weights(res.clip, res.ct) } : null;
      const shot = sim.shot;
      return { shotId: shot?.shotId, clip: sv0.clip, rate: +sv0.rate.toFixed(3), result: sim.shotResult?.result, edge: sim.shotResult?.edgeType || null, reason: sim.shotResult?.reason || null,
        guard: +sim.guard.toFixed(3), scale: +s.toFixed(5), body: shotSpec.body, shape, kind: sim.kind, tContact, padSpread, padPos,
        rows, scan, first0, first3, minGuarded, minGuardedAt, hit, findMs: ms, findSteps: res.steps, minD: res.minDistance };
    })()`);
    if (r.skip) { console.log(ball, name, 'skip', r.skip, r.phase || ''); continue; }
    r.input = name; r.err = err;
    all.push(r);
    const mx = (rows, f) => rows.reduce((a, x) => Math.max(a, f(x)), 0);
    const R = r.rows;
    const mm = v => (v * 1000).toFixed(1);
    const near = R.filter(x => x.total[0] > 1e-3);
    const minGapGuarded = near.reduce((a, x) => Math.min(a, x.gap0, x.gap4), Infinity);
    console.log(`${String(ball).padStart(2)} ${name.padEnd(13)} err ${String(err).padStart(5)} ${r.clip} rate ${r.rate} ${r.result}${r.edge ? '/' + r.edge : ''}${r.reason ? ' (' + r.reason + ')' : ''} ${r.shape}`
      + ` | sweep ${(mx(R.filter(x => x.blend >= 1), x => x.sweep[0]) * 1e6).toFixed(2)}µm | pads ${mm(mx(R, x => x.pads[0]))} torso ${mm(mx(R, x => x.torso[0]))} arms ${mm(mx(R, x => x.arms[0]))} ease ${mm(mx(R, x => x.ease[0]))} total ${mm(mx(R, x => x.total[0]))}mm ${mx(R, x => x.total[1]).toFixed(1)}°`
      + ` | frames: min ball gap while guarded ${minGapGuarded === Infinity ? '-' : mm(minGapGuarded)}mm | scan: min ${r.minGuarded == null || r.minGuarded === Infinity ? '-' : mm(r.minGuarded)}mm` + (r.minGuardedAt ? ` @ct ${r.minGuardedAt.ct.toFixed(3)} w ${r.minGuardedAt.w.toFixed(2)}/${r.minGuardedAt.wb.toFixed(2)}` : '')
      + ` | first touch: sweep ${r.first0 ? (r.first0.t - r.tContact).toFixed(4) + '@' + r.first0.ct.toFixed(3) : '-'} guarded ${r.first3 ? (r.first3.t - r.tContact).toFixed(4) + '@' + r.first3.ct.toFixed(3) + ' w ' + r.first3.w.toFixed(2) + '/' + r.first3.wb.toFixed(2) : '-'}`
      + ` | find ${r.hit ? (r.hit.dt * 1000).toFixed(2) + 'ms ' + r.hit.zone + (r.hit.edge ? '/' + r.hit.edge : '') + (r.hit.grazing ? ' graze' : '') : 'none (min ' + mm(r.minD) + 'mm)'} ${r.findMs.toFixed(2)}ms ${r.findSteps} steps | pad rel spread ${r.padSpread.toExponential(1)} pos ${mm(r.padPos)}mm`);
  }
  // over every ball
  const rows = all.flatMap(r => r.rows), mxAll = (rs, f) => rs.reduce((a, x) => Math.max(a, f(x)), 0);
  console.log(`SUMMARY ${all.length} balls at ${FPS} fps${BAKE ? ' (B: baked clips)' : ''}, ${rows.length} frames`);
  for (const k of ['pads', 'torso', 'arms', 'ease', 'total']) console.log(`  ${k.padEnd(6)} max ${(mxAll(rows, x => x[k][0]) * 1000).toFixed(1)} mm ${mxAll(rows, x => x[k][1]).toFixed(1)}°; frames moved > 1 mm: ${rows.filter(x => x[k][0] > 1e-3).length}`);
  if (PROTO_A) {
    const A = rows.filter(x => x.protoA && x.blend >= 1), act = A.filter(x => x.protoA.guardV2[0] > 1e-3), actT = A.filter(x => x.protoA.guardT[0] > 1e-3);
    const pct = (arr, q) => { const s = arr.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
    console.log(`  A: (frames after the cross-fade into the shot: ${A.length})`);
    console.log(`  A: pads + torso vs the same guards drawn (no arms, no easing): max ${(mxAll(A, x => x.protoA.vsV2[0]) * 1000).toFixed(1)} mm ${mxAll(A, x => x.protoA.vsV2[1]).toFixed(1)}°, p95 ${(pct(act.map(x => x.protoA.vsV2[0]), 0.95) * 1000).toFixed(1)} mm over ${act.length} frames where they act`);
    console.log(`  A: torso / helmet only vs drawn: max ${(mxAll(A, x => x.protoA.torsoVsBrowser[0]) * 1000).toFixed(2)} mm ${mxAll(A, x => x.protoA.torsoVsBrowser[1]).toFixed(2)}° (${actT.length} frames where it acts)`);
    console.log(`  A: torso / helmet with the drawn pose (look) vs drawn with the gaze off: max ${(mxAll(A, x => x.protoA.poseVsNoGaze[0]) * 1000).toFixed(3)} mm; the gaze's own effect on the guard: max ${(mxAll(A, x => x.protoA.gazeEffect[0]) * 1000).toFixed(1)} mm; look turns the torso up to ${mxAll(A, x => x.protoA.lookD).toFixed(2)}°, head up to ${mxAll(A, x => x.protoA.headD).toFixed(2)}° (gaze on in ${A.filter(x => x.protoA.gazeOn).length} of ${A.length} frames)`);
    const actP = A.filter(x => x.protoA.padsV1[0] > 1e-3);
    console.log(`  A: pads only (our shins + the stance offset) vs the worn pads drawn: max ${(mxAll(A, x => x.protoA.padsVsV1[0]) * 1000).toFixed(1)} mm ${mxAll(A, x => x.protoA.padsVsV1[1]).toFixed(2)}°, p95 ${(pct(actP.map(x => x.protoA.padsVsV1[0]), 0.95) * 1000).toFixed(1)} mm, median ${(pct(actP.map(x => x.protoA.padsVsV1[0]), 0.5) * 1000).toFixed(1)} mm over ${actP.length} frames where they act (the pad guard itself moves the bat up to ${(mxAll(A, x => x.protoA.padsV1[0]) * 1000).toFixed(1)} mm)`);
    console.log(`  A: volume bones vs drawn (hips, neck, helmet): ${[0, 1, 2].map(i => (mxAll(A, x => x.protoA.boneErr[i]) * 1000).toFixed(3)).join(' / ')} mm`);
    console.log(`  A: vs the bat as drawn (every guard, eased): max ${(mxAll(A, x => x.protoA.vsDrawn[0]) * 1000).toFixed(1)} mm ${mxAll(A, x => x.protoA.vsDrawn[1]).toFixed(1)}° (BatSweep alone: ${(mxAll(rows, x => x.total[0]) * 1000).toFixed(1)} mm)`);
    console.log(`  A: cost ${(A.reduce((a, x) => a + x.protoA.us, 0) / Math.max(1, A.length)).toFixed(1)} µs mean per bat (BatSweep.batAt + guards, page), max ${mxAll(A, x => x.protoA.us).toFixed(1)} µs`);
  }
  if (OUT) writeFileSync(OUT, JSON.stringify(all));
  const errs = c.logs.filter(l => /EXC|rror/.test(l)); console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 8).join('\n') : 'no console errors');
} finally { c.close(); }
