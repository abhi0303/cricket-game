// P3D-D3, the stick's turn in a live seeded match (?batcontact=physical): is the bat drawn turned by the yaw the sim
// solved (decision.stick.psi), about the batter's hips? Human batting on Hard (no aim assist, so dirDeg is the stick's
// own direction), each case (a shot and a stick) tried at a few timing errors until a turned swing launches; then AI
// batting (auto-play, Normal), every ball. Every frame near contact (clip time within 0.06 s of the contact key):
//   - every aimed swing, turned or not: the drawn bat against the sim's (BatSweep on the decision's spec), mm, with the
//     guards' weight there (BatGuard.guardWeights: 0 is the contact window, where both must agree);
//   - a turned swing, besides: the turn θ of the drawn bat from the same swing with the yaw taken out (a rotation about
//     the vertical fitted to its three axes and its handle-middle-toe spans), against ψ·g (g the aim's ease there,
//     SwingAim.aimBat), and the sim's own swing's turn the same way; the pose's turn (SwingAim.aimBat, before the grip's
//     reach fit) against a turn of ψ·g about the pivot (the clip's hips at the contact clip time, PhysicalLaunch) moved
//     by the aim's shift; what that turn leaves of the drawn bat (the grip's reach fit, BatSweep.fitAndPlace, moves the
//     bat back into the hands), both bats' reach moves; the pivot against the drawn hips bone, mm (horizontal).
// SHOTS (a directory): the turned balls from above and side-on at the frame nearest contact, the bat with the yaw taken
// out drawn as a white line, the pivot as a red ball, the pivot moved by the aim's shift orange, the drawn hips blue.
// NO_STICK=1 (a build without the turn, D2): the human cases stop at the first launch, not the first turned one.
//   npm start, then: BASE=http://127.0.0.1:8000 SHOTS=dir node scripts/verify/stickLive.mjs [out.json] [aiBalls]
import { writeFileSync, mkdirSync } from 'node:fs';
import { launch, BASE } from './cdp.mjs';

const OUT = process.argv[2] || null, AI_BALLS = +(process.argv[3] || 60), SHOTS = process.env.SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const SEED = `(() => { let s = 20261231; Math.random = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  window.__reseed = v => { s = v >>> 0; }; Date.now = () => 1767225600000; })()`;
// [label, button, sx, sy]: lofted ±50° (sx × 70) and its extremes, the sweep's extremes, the cover drive's and the
// flick's furthest turn
const CASES = [
  ['lofted+50', 'lofted', 50 / 70, 0.5], ['lofted-50', 'lofted', -50 / 70, 0.5], ['lofted+70', 'lofted', 1, 0.5], ['lofted-70', 'lofted', -1, 0.5],
  ['sweep-fine', 'advanced', -1, 0], ['sweep-square', 'advanced', 1, 0], ['coverDrive-max', 'ground', 1, 1], ['flick-max', 'ground', -1, 1],
];
const ERRS = [0, 0.02, -0.02, 0.04, -0.04, 0.06];
const FPS = 60;
const c = await launch('stickLive' + (process.env.TAG || ''), { port: +(process.env.PORT || 9671), w: 900, h: 600 });
const all = [];
try {
  await c.call('Page.addScriptToEvaluateOnNewDocument', { source: SEED });
  await c.call('Page.navigate', { url: BASE + '/?batcontact=physical' });
  for (let i = 0; i < 100; i++) { await c.sleep(200); if (await c.eval('!!window.__game && !document.getElementById("boot")').catch(() => false)) break; }
  await c.eval(`__game.view.contactReady`);
  await c.eval(`localStorage.clear()`); await c.sleep(800);
  await c.eval(`(async () => {
    window.__BS = await import('./src/game/BatSweep.js');
    window.__SM = await import('./src/game/ShotModel.js');
    window.__DS = await import('./src/game/DeliverySim.js');
    window.__A = await import('./src/scene/Animations.js');
    window.__T = await import('three');
    window.__BG = await import('./src/scene/BatGuard.js');
    window.__SA = await import('./src/game/SwingAim.js');
  })()`);
  const start = diff => c.eval(`(() => { const a = __game.app; a.settings.format = 'limited'; a.settings.overs = 20; a.settings.difficulty = '${diff}'; a.settings.autoReplay = false; a.settings.cinematics = false; __game.frozen = true; __reseed(20261231); a.startMatch({ userWon: true, decision: 'bat' }); })()`);
  // to the next ball with the human's side batting (clicking through whatever is shown)
  const nextBall = () => c.eval(`(() => {
    for (let i = 0; i < 400; i++) {
      const b = document.querySelector('#overlay:not(.hidden) .bsel.sug, #overlay:not(.hidden) [data-ov="next"], #overlay:not(.hidden) [data-ov="second"], #overlay:not(.hidden) [data-ov="continue"], #overlay:not(.hidden) [data-ov="go"], #overlay:not(.hidden) [data-ov="start"], #overlay:not(.hidden) [data-ov="noreview"], #overlay:not(.hidden) .btn.primary'); b?.click();
      const m = __game.app.match, s = m?.sim;
      if (m?.state === 'ball' && s && (s.phase === 'ready' || s.phase === 'runup') && m.userBatting) return true;
      __game.step(0.25);
    }
    return false;
  })()`);
  const installFrame = () => c.eval(`(() => {
    const g = __game, app = g.app, dt = ${1 / FPS};
    window.__frame = () => { g.input.update(); const cx = app.update(dt); g.stadium.update(dt, 0); g.cameras.update(dt, cx || {}); };
    window.__cmp = { sweep: new __BS.BatSweep(), s0: new __BS.BatSweep(), sz: new __BS.BatSweep(), f: __BS.newBatFrame(), f0: __BS.newBatFrame(), fz: __BS.newBatFrame(), frames: [], any: [], anyNear: null, sv0: null, near: null };
  })()`);
  // one frame's measurements (see the header); the frame nearest contact is kept for the pictures
  const MEASURE = `
    const g = __game, sim = g.app.match.sim, view = g.view, C = __cmp, D = sim.physical?.decision, A = __A;
    const m = view.strikerModel(), sv = view.shotView;
    C.sv0 = C.sv0 || sv;
    const st = D?.stick;
    // every aimed swing, turned or not (and D2's, which has no turn): the drawn bat against the sim's, with the guards' weight
    if (D && D.aim && m && sv && sv === C.sv0 && m.bat?.visible) {
      C.sweep.setShot(D.spec);
      const want = C.sweep.clipAt(sim.t);
      if (m.clip === want.clip && Math.abs(want.ct - A.CONTACT_T) <= 0.06) {
        const b = C.sweep.at(sim.t, C.f), w = __BG.guardWeights(want.clip, want.ct, [0, 0], m.contactHold ?? null);
        m.root.updateMatrix();
        const M = m.root.matrix.clone().multiply(m.bat.matrix), e = M.elements, s = Math.hypot(e[0], e[1], e[2]);
        let dp = 0; for (const al of [0, A.SWEET, A.BAT_LEN]) dp = Math.max(dp, Math.hypot(e[12] - e[4] * al - b.H[0] + b.y[0] * al * s, e[13] - e[5] * al - b.H[1] + b.y[1] * al * s, e[14] - e[6] * al - b.H[2] + b.y[2] * al * s));
        const row = { dt: +(sim.t - sim.shot.contact.t).toFixed(5), guard: w[0] || w[1] ? +Math.max(w[0], w[1]).toFixed(3) : 0, simMm: +(dp * 1000).toFixed(3) };
        C.any.push(row);
        if (!C.anyNear || Math.abs(row.dt) < Math.abs(C.anyNear.dt)) C.anyNear = row;
      }
    }
    if (D && D.aim && st && st.psi && m && sv && sv === C.sv0 && m.bat?.visible) {
      C.sweep.setShot(D.spec);
      const want = C.sweep.clipAt(sim.t);
      if (m.clip === want.clip && Math.abs(want.ct - A.CONTACT_T) <= 0.06) {
        const clip = want.clip, ctc = want.ct;
        const b = C.sweep.at(sim.t, C.f);
        const a = D.spec.aim, a0 = { ...a }; delete a0.yaw; delete a0.pivot;
        const az = { ...a0, d: [0, 0, 0] };
        C.s0.setShot({ ...D.spec, aim: a0 }); C.sz.setShot({ ...D.spec, aim: az });
        const b0 = C.s0.at(sim.t, C.f0), bz = C.sz.at(sim.t, C.fz);
        C.sweep._aimT = sim.t; const ta = C.sweep.aimTime(ctc); C.sweep._aimT = null;
        const gEase = Math.exp(-0.5 * ((ta - a.t) / a.sigma) ** 2), psiG = a.yaw * gEase;
        const w = __BG.guardWeights(clip, ctc, [0, 0], m.contactHold ?? null);
        m.root.updateMatrix();
        const M = m.root.matrix.clone().multiply(m.bat.matrix), e = M.elements, s = Math.hypot(e[0], e[1], e[2]);
        const AL = [0, A.SWEET, A.BAT_LEN];
        const drawnAt = al => [e[12] - e[4] * al, e[13] - e[5] * al, e[14] - e[6] * al];
        const sweepAt = (f, al) => [f.H[0] - f.y[0] * al * s, f.H[1] - f.y[1] * al * s, f.H[2] - f.y[2] * al * s];
        const ax = k => [e[k] / s, e[k + 1] / s, e[k + 2] / s];
        let dSim = 0; for (const al of AL) { const p = drawnAt(al), q = sweepAt(b, al); dSim = Math.max(dSim, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])); }
        // a turn about the vertical, (p, q) = (x, -z) so that + goes from -z towards +x (the delivery direction's sense)
        const rotBy = th => { const c = Math.cos(th), n = Math.sin(th); return (x, z) => [x * c - z * n, z * c + x * n]; };
        // the turn taking bat u (frame or points) to bat d, fitted over its three axes and the handle-middle-toe spans
        const turnOf = (dAx, dAt, u) => {
          const pairs = [[dAx[0], u.x], [dAx[1], u.y], [dAx[2], u.z]];
          for (const al of AL) for (const al2 of AL) if (al2 > al) { const p1 = dAt(al), p2 = dAt(al2), q1 = sweepAt(u, al), q2 = sweepAt(u, al2); pairs.push([[p2[0] - p1[0], 0, p2[2] - p1[2]], [q2[0] - q1[0], 0, q2[2] - q1[2]]]); }
          let re = 0, im = 0;
          for (const [d, v] of pairs) { const bp = d[0], bq = -d[2], ap = v[0], aq = -v[2]; re += bq * aq + bp * ap; im += bp * aq - bq * ap; }
          return Math.atan2(im, re);
        };
        const th = turnOf([ax(0), ax(4), ax(8)], drawnAt, b0);
        const thSim = turnOf([b.x, b.y, b.z], al => sweepAt(b, al), b0);
        // the expected centre: the pivot (the clip's hips at the contact clip time, root space) in the delivery frame,
        // moved by the aim's shift of the bat (b0 against bz: the same swing with and without the aim's shift)
        const P = a.pivot || [0, 0], pl = D.spec, sc = pl.scale, cy = Math.cos(pl.yaw), sy = Math.sin(pl.yaw);
        const pivotDel = [pl.x + sc * (P[0] * cy + P[1] * sy), pl.z + sc * (-P[0] * sy + P[1] * cy)];
        const expC = [pivotDel[0] + b0.H[0] - bz.H[0], pivotDel[1] + b0.H[2] - bz.H[2]];
        // what the expected turn (psi g about expC) leaves of the drawn bat, and of the sim's own turned swing
        const R = rotBy(psiG);
        let expMm = 0, expSimMm = 0;
        for (const al of AL) {
          const u = sweepAt(b0, al), r = R(u[0] - expC[0], u[2] - expC[1]), x = expC[0] + r[0], z = expC[1] + r[1];
          const d = drawnAt(al), q = sweepAt(b, al);
          expMm = Math.max(expMm, Math.hypot(d[0] - x, d[1] - u[1], d[2] - z));
          expSimMm = Math.max(expSimMm, Math.hypot(q[0] - x, q[1] - u[1], q[2] - z));
        }
        // the pose itself (SwingAim.aimBat, before the grip's reach fit): the turned against the unturned, root space
        const pp = C.pose || (C.pose = A.emptyPose());
        A.getClip(clip).sample(ctc, pp); __SA.aimBat(a, pp, ctc, clip, ta); const Ht = pp.bat.H.slice(), Tt = pp.bat.T.slice(), hipsPose = [pp.root[0], pp.root[2]];
        A.getClip(clip).sample(ctc, pp); __SA.aimBat(a0, pp, ctc, clip, ta); const H0 = pp.bat.H.slice(), T0 = pp.bat.T.slice();
        const dg = [a.d[0] * gEase, a.d[2] * gEase], cR = [P[0] + dg[0], P[1] + dg[1]], cc = Math.cos(psiG), sn = Math.sin(psiG);
        // SwingAim.yawBat's sense in root space: x' = x c - z s, z' = x s + z c
        const yawR = (Q, Qt) => { const x = Q[0] - cR[0], z = Q[2] - cR[1]; return Math.hypot(cR[0] + x * cc - z * sn - Qt[0], Q[1] - Qt[1], cR[1] + x * sn + z * cc - Qt[2]); };
        const poseMm = Math.max(yawR(H0, Ht), yawR(T0, Tt)) * 1000;
        const hw = new __T.Vector3(); m.b.hips.getWorldPosition(hw); m.root.parent.worldToLocal(hw);
        const f1 = v => +(v * 1000).toFixed(1);
        const row = { dt: +(sim.t - sim.shot.contact.t).toFixed(5), ct: +ctc.toFixed(4), g: +gEase.toFixed(4), guard: w[0] || w[1] ? +Math.max(w[0], w[1]).toFixed(3) : 0,
          simMm: +(dSim * 1000).toFixed(3), thDeg: +(th * 180 / Math.PI).toFixed(3), thSimDeg: +(thSim * 180 / Math.PI).toFixed(3), wantDeg: +(psiG * 180 / Math.PI).toFixed(3),
          poseMm: +poseMm.toExponential(2), expMm: f1(expMm), expSimMm: f1(expSimMm), reachMm: [f1(b.reachMove * sc), f1(b0.reachMove * sc)],
          handleMovedMm: f1(Math.hypot(b.H[0] - b0.H[0], b.H[2] - b0.H[2])),
          pivotVsHipsMm: f1(Math.hypot(pivotDel[0] - hw.x, pivotDel[1] - hw.z)), pivotVsPoseHipsMm: f1(Math.hypot(P[0] - hipsPose[0], P[1] - hipsPose[1]) * sc),
          shiftMm: f1(Math.hypot(b0.H[0] - bz.H[0], b0.H[2] - bz.H[2])) };
        C.frames.push(row);
        const face = (p, z) => [p, [p[0] + 0.3 * z[0], p[1] + 0.3 * z[1], p[2] + 0.3 * z[2]]];
        if (!C.near || Math.abs(row.dt) < Math.abs(C.near.row.dt)) C.near = { row, b0: [sweepAt(b0, 0), sweepAt(b0, A.BAT_LEN)], b: [drawnAt(0), drawnAt(A.BAT_LEN)],
          f0: face(sweepAt(b0, A.SWEET), b0.z), f: face(drawnAt(A.SWEET), ax(8)), pivot: [pivotDel[0], hw.y, pivotDel[1]], centre: [expC[0], hw.y, expC[1]], hips: [hw.x, hw.y, hw.z],
          psi: a.yaw * 180 / Math.PI, turn: st.turn, want: st.want };
      }
    }`;
  // step to contact (the frame nearest it), picture it, then on to the end of the ball
  const toContact = () => c.eval(`(() => {
    const sim = __game.app.match.sim;
    for (let i = 0; i < 2000 && sim.phase !== 'dead'; i++) {
      const tc = sim.shot?.contact?.t;
      if (tc != null && sim.t + ${1 / FPS} * sim.scale / 2 >= tc) break;
      __frame(); { ${MEASURE} }
    }
    return { phase: sim.phase, shot: !!sim.shot };
  })()`);
  const toDead = () => c.eval(`(() => { const sim = __game.app.match.sim; for (let i = 0; i < 2400 && sim.phase !== 'dead'; i++) { __frame(); { ${MEASURE} } } return sim.phase; })()`);
  const picture = async name => {
    if (!SHOTS) return;
    for (const view of ['above', 'side']) {
      await c.eval(`(() => {
        const g = __game, m = g.view.strikerModel(), T = __T, N = __cmp.near, fr = m.root.parent, D = g.app.match.sim.physical?.decision;
        window.__hid = [];
        document.querySelectorAll('body *').forEach(e => { if (e.tagName !== 'CANVAS' && !e.querySelector('canvas')) { __hid.push([e, e.style.visibility]); e.style.visibility = 'hidden'; } });
        const grp = new T.Group(); grp.name = '__stickMarks';
        const line = (pts, col) => { const l = new T.Line(new T.BufferGeometry().setFromPoints(pts.map(p => new T.Vector3(...p))), new T.LineBasicMaterial({ color: col, depthTest: false })); l.renderOrder = 9; grp.add(l); };
        const ball = (p, col) => { const s = new T.Mesh(new T.SphereGeometry(0.03, 12, 8), new T.MeshBasicMaterial({ color: col, depthTest: false })); s.position.set(...p); s.renderOrder = 10; grp.add(s); };
        let mid = null;
        if (N) {
          line(N.b0, 0xffffff); line(N.f0, 0xffffff);     // the swing with the yaw taken out: blade and face normal
          line(N.b, 0xff30ff); line(N.f, 0xff30ff);       // the bat drawn: blade and face normal
          ball(N.pivot, 0xff2020); ball(N.centre, 0xffa000); ball(N.hips, 0x2060ff);
          mid = [(N.hips[0] + N.b[0][0]) / 2, (N.hips[2] + N.b[0][2]) / 2];
        }
        fr.add(grp);
        const w = new T.Vector3(); if (mid) fr.localToWorld(w.set(mid[0], 0.6, mid[1])); else m.root.getWorldPosition(w);
        if ('${view}' === 'above') { g.camera.up.set(-1, 0, 0); g.camera.position.set(w.x, 3.0, w.z); g.camera.fov = 40; g.camera.updateProjectionMatrix(); g.camera.lookAt(w.x, 0, w.z); }
        else { const r = new T.Vector3(); m.root.getWorldPosition(r); g.camera.up.set(0, 1, 0); g.camera.position.set(r.x + 3.4, 1.0, r.z - 0.6); g.camera.fov = 42; g.camera.updateProjectionMatrix(); g.camera.lookAt(r.x, 0.7, r.z - 0.5); }
        g.stadium.fitShadows(g.camera, g.cameras.target); g.renderer.render(g.stadium.scene, g.camera);
        const lab = document.createElement('div'); lab.id = '__stickLabel';
        lab.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99;font:13px/1.35 monospace;color:#fff;background:rgba(0,0,0,.62);padding:6px 9px;border-radius:4px;visibility:visible;white-space:pre';
        const r1 = v => v == null ? '–' : (+v).toFixed(1);
        lab.textContent = N ? '${name} (${view})  ' + D.spec.clip + '\\nturn asked ' + r1(N.turn) + '°  ψ ' + r1(N.psi) + '°  drawn bat turned θ ' + r1(N.row.thDeg) + '° (ψ·g ' + r1(N.row.wantDeg) + '°)\\nlaunch ' + r1(D.launch?.dir) + '° for ' + r1(N.want) + '°   drawn vs sim bat ' + N.row.simMm + ' mm   ' + (N.row.dt * 1000).toFixed(1) + ' ms from contact\\nwhite: yaw taken out  magenta: drawn  red: pivot (hips)  orange: pivot + aim shift  blue: drawn hips' : '${name}';
        document.body.appendChild(lab);
      })()`);
      await c.sleep(150);
      const r = await c.call('Page.captureScreenshot', { format: 'png' });
      writeFileSync(`${SHOTS}/${name}-${view}.png`, Buffer.from(r.data, 'base64'));
      await c.eval(`(() => { const g = __game; g.camera.up.set(0, 1, 0); const x = g.view.strikerModel().root.parent.getObjectByName('__stickMarks'); x?.parent.remove(x); document.getElementById('__stickLabel')?.remove(); (window.__hid || []).forEach(([e, v]) => { e.style.visibility = v; }); })()`);
    }
  };
  const summary = () => c.eval(`(() => {
    const sim = __game.app.match.sim, D = sim.physical?.decision, U = sim.launchUsed, res = sim.shotResult, C = __cmp, st = D?.stick;
    const r = v => v == null ? null : Math.round(v * 1000) / 1000;
    const F = C.frames, off = F.filter(x => !x.guard), mx = (L, f) => L.length ? Math.max(...L.map(f)) : null;
    return { shot: sim.shot?.shotId ?? null, dirDeg: r(sim.shot?.dirDeg), outcome: res ? res.result + (res.edgeType ? '/' + res.edgeType : '') + ' ' + res.timing : null,
      eligible: D?.eligible ?? null, why: D?.why ?? null, clip: D?.spec?.clip ?? null,
      stick: st ? { turn: st.turn, psi: st.psi, want: r(st.want), D0: r(st.D0), dir: r(st.dir), reached: st.reached, why: st.why, base: st.base } : null,
      used: U ? { physical: U.physical, dir: r(U.dir), elev: r(U.elev), speed: r(U.speed) } : null,
      frames: F.length, offFrames: off.length,
      simMmOff: mx(off, x => x.simMm), thErrOff: mx(off, x => Math.abs(x.thDeg - x.wantDeg)), thSimErr: mx(F, x => Math.abs(x.thSimDeg - x.wantDeg)),
      poseMm: mx(F, x => x.poseMm), expMmOff: mx(off, x => x.expMm), reachOff: mx(off, x => Math.max(...x.reachMm)),
      near: C.near?.row ?? null, frameRows: F, aimed: !!D?.aim, anyFrames: C.any.length, anyNear: C.anyNear, anyOffMax: mx(C.any.filter(x => !x.guard), x => x.simMm) };
  })()`);
  const report = (tag, r) => console.log(tag, r.shot, 'dir', r.dirDeg, '|', r.outcome, '|', r.eligible ? 'PHYSICAL' : r.why, '|',
    r.stick ? `turn ${r.stick.turn} psi ${r.stick.psi} want ${r.stick.want} got ${r.stick.dir} ${r.stick.reached ? 'reached' : ''} ${r.stick.why || ''}` : 'no turn',
    r.frames ? `\n    frames ${r.frames} (${r.offFrames} guards off): drawn vs sim ${r.simMmOff} mm; |θ − ψg| ${r.thErrOff?.toFixed(3)}° (sim's own ${r.thSimErr?.toFixed(3)}°); pose turn about the hips ${r.poseMm} mm; drawn about pivot+shift ${r.expMmOff} mm, reach fit ≤ ${r.reachOff} mm` +
      `\n    at contact (${(r.near.dt * 1000).toFixed(1)} ms, g ${r.near.g}, guard ${r.near.guard}): θ ${r.near.thDeg}° vs ψg ${r.near.wantDeg}°, drawn vs sim ${r.near.simMm} mm, about pivot+shift ${r.near.expMm} mm (sim ${r.near.expSimMm}), reach ${r.near.reachMm.join('/')} mm, handle moved ${r.near.handleMovedMm} mm, aim shift ${r.near.shiftMm} mm, pivot vs drawn hips ${r.near.pivotVsHipsMm} mm (vs pose hips ${r.near.pivotVsPoseHipsMm})` : '');

  // ---- human batting, Hard: every case until a turned swing launches
  await start('hard');
  console.log('view:', JSON.stringify(await c.eval(`(() => { const v = __game.view; return { mode: v.contactMode ?? null, launcher: !!v.launcher, D: __game.app.match?.sim?.D?.aimAssist ?? null }; })()`)));
  let over = false;
  for (const [label, button, sx, sy] of CASES) {
    if (over) break;
    for (const err of ERRS) {
      if (!(await nextBall())) { console.log('not batting any more'); over = true; break; }
      await installFrame();
      const a = await c.eval(`(() => {
        const sim = __game.app.match.sim;
        for (let i = 0; i < 4000 && sim.phase !== 'flight'; i++) __frame();
        if (sim.phase !== 'flight') return { skip: 'no flight' };
        const sh = __SM.shotFromInput('${button}', ${sx}, ${sy}, { bowlerKind: sim.kind, lengthHint: sim.plan.bounceLen });
        const tc = sim.tRelease + sim.plan.path.timeAtZ(__SM.contactZ(sh.shotId, sh.foot, sh.stepOut));
        const pressT = tc - __DS.SWING_LEAD * sim.deliveryScale + ${err} * sim.deliveryScale;
        for (let i = 0; i < 4000 && sim.phase === 'flight' && sim.t < pressT; i++) __frame();
        const age = Math.max(0, (sim.t - pressT) / sim.scale);
        if (!(sim.phase === 'flight' && sim.inputShot({ button: '${button}', sx: ${sx}, sy: ${sy}, age }))) return { skip: 'shot not taken' };
        return { ok: true, aimAssist: sim.D.aimAssist };
      })()`);
      if (a.skip) { console.log(label, err, 'skip', a.skip); continue; }
      await toContact();
      const r0 = await summary();
      const hit = r0.eligible && (r0.stick?.psi || process.env.NO_STICK);
      if (hit) await picture(`human-${label}`);
      await toDead();
      const r = await summary();
      all.push({ who: 'human', label, err, ...r });
      report(`human ${label} ${err}`, r);
      if (hit) break;
    }
  }

  // ---- AI batting (auto-play, Normal): every ball; pictures of sweeps turned 20° or more, and the largest turns
  await start('normal');
  await c.eval(`__game.app.match.setAutoPlay(true)`);
  let pics = 0;
  for (let ball = 0; ball < AI_BALLS; ball++) {
    if (!(await nextBall())) { console.log('not batting any more'); break; }
    await installFrame();
    await toContact();
    const r0 = await summary();
    const big = r0.eligible && r0.stick && Math.abs(r0.stick.psi) >= (r0.shot === 'sweep' ? 20 : 25);
    if (big && pics < 8) { pics++; await picture(`ai-${ball}-${r0.shot}`); }
    await toDead();
    const r = await summary();
    all.push({ who: 'ai', ball, ...r });
    report(`ai ${ball}`, r);
  }
  if (OUT) writeFileSync(OUT, JSON.stringify({ fps: FPS, balls: all }, null, 1));
  const turned = all.filter(x => x.frames), M = (f) => Math.max(...turned.map(f).filter(v => v != null));
  console.log(`\nturned balls measured: ${turned.length}. Guards off: drawn vs sim ≤ ${M(x => x.simMmOff)} mm, |θ − ψg| ≤ ${M(x => x.thErrOff).toFixed(3)}°; pose turn about the hips ≤ ${M(x => x.poseMm)} mm; at contact |θ − ψg| ≤ ${M(x => Math.abs(x.near.thDeg - x.near.wantDeg)).toFixed(3)}°, drawn vs sim ≤ ${M(x => x.near.simMm)} mm`);
  const errs = c.logs.filter(l => /EXC|rror/.test(l));
  console.log(errs.length ? 'CONSOLE ERRORS:\n' + errs.slice(0, 8).join('\n') : 'no console errors');
} finally { c.close(); }
