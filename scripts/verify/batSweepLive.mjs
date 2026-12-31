// BatSweep against the bat the game renders in a live match: the human bats; each ball the batter moves to a guard
// (0 / -0.3 / +0.25), then one of the 13 shot inputs is pressed through sim.inputShot with a timing error, and every
// frame of the game's own update loop (MatchController.update -> MatchView -> PlayerModel.play, at FPS) the rendered
// striker bat is compared with BatSweep.at(sim.t), built from what the view holds (its shotView, the model's bat aim,
// root, scale, worn body and crease-shuffle foot offsets). Each frame the striker's pose is also applied once more with
// the guards off (after the rendered bat has been measured) to split the residual into BatSweep's own and the guards'.
//   npm start (or any static server), then: BASE=http://127.0.0.1:8000 node scripts/verify/batSweepLive.mjs [balls] [fps] [out.json]
import { writeFileSync } from 'node:fs';
import { launch, BASE } from './cdp.mjs';

const BALLS = +(process.argv[2] || 26), FPS = +(process.argv[3] || 60), OUT = process.argv[4] || null;
const c = await launch('batSweepLive' + FPS, { port: 9440 + (FPS % 50), w: 640, h: 400 });
try {
  await c.call('Page.navigate', { url: BASE + '/' });
  for (let i = 0; i < 100; i++) { await c.sleep(200); if (await c.eval('!!window.__game && !document.getElementById("boot")').catch(() => false)) break; }
  await c.eval(`localStorage.clear()`); await c.sleep(800);
  await c.eval(`(() => { const a = __game.app; a.settings.format = 'limited'; a.settings.overs = 20; a.settings.autoReplay = false; a.settings.cinematics = false; a.startMatch({ userWon: true, decision: 'bat' }); __game.frozen = true; })()`);
  await c.eval(`(async () => {
    window.__BS = await import('/src/game/BatSweep.js');
    window.__SM = await import('/src/game/ShotModel.js');
    window.__DS = await import('/src/game/DeliverySim.js');
    window.__A = await import('/src/scene/Animations.js');
    window.__R = await import('/src/scene/Rig.js');
  })()`);
  const INPUTS = [
    ['defend-front', 'defend', 0, 1], ['defend-back', 'defend', 0, -1], ['straightDrive', 'ground', 0, 1], ['coverDrive', 'ground', 1, 1],
    ['flick', 'ground', -1, 1], ['punch', 'ground', 0, -1], ['cut', 'ground', 1, -1], ['pull', 'ground', -1, -1], ['hook', 'lofted', 0, -1],
    ['lofted', 'lofted', 0, 0.5], ['stepOut', 'lofted', 0, 1], ['sweep', 'advanced', 0, 0], ['leave', 'leave', 0, 0],
  ];
  const ERRS = [0, -0.05, 0.05, -0.1, 0.1, 0.02, -0.02];
  const GUARDS = [0, -0.3, 0.25];
  const all = [];
  for (let ball = 0; ball < BALLS; ball++) {
    const [name, button, sx, sy] = INPUTS[ball % INPUTS.length], err = ERRS[ball % ERRS.length], guard = GUARDS[Math.floor(ball / INPUTS.length) % GUARDS.length];
    // to the next ball
    let st = null;
    for (let i = 0; i < 400; i++) {
      st = await c.eval(`(() => { const b = document.querySelector('#overlay:not(.hidden) .bsel.sug, #overlay:not(.hidden) [data-ov="next"], #overlay:not(.hidden) [data-ov="second"], #overlay:not(.hidden) [data-ov="continue"], #overlay:not(.hidden) [data-ov="go"], #overlay:not(.hidden) [data-ov="start"], #overlay:not(.hidden) [data-ov="noreview"], #overlay:not(.hidden) .btn.primary'); b?.click();
        const m = __game.app.match; const s = m?.sim; return { state: m?.state, phase: s?.phase, user: !!m?.userBatting, human: !!m?.humanBall, inn: m?.engine?.innings?.index ?? null }; })()`);
      if (st.state === 'ball' && (st.phase === 'ready' || st.phase === 'runup') && st.user) break;
      await c.eval('__game.step(0.25)');
    }
    if (!(st.state === 'ball' && st.user)) { console.log('not batting any more', JSON.stringify(st)); break; }
    const r = await c.eval(`(() => {
      const g = __game, app = g.app, dt = ${1 / FPS};
      const frame = () => { g.input.update(); const cx = app.update(dt); g.stadium.update(dt, 0); g.cameras.update(dt, cx || {}); };
      const m0 = app.match, sim = m0.sim, view = g.view;
      // shuffle to the guard before the ball is bowled, then wait for the release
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
      const sweep = new __BS.BatSweep(), f = __BS.newBatFrame();
      const rows = [];
      let sv0 = null;
      for (let i = 0; i < Math.round(2.6 / dt); i++) {
        frame();
        const m = view.strikerModel(), sv = view.shotView;
        if (!m || !sv || !m.bat?.visible) continue;
        sv0 = sv0 || sv;
        if (sv !== sv0) break;
        const missed = sim.shotResult?.result === 'miss' && sv.clip !== 'shot_leave';
        const body = m.body ? m.bodyName : null;
        sweep.setShot({ clip: sv.clip, t0: sv.t0, rate: sv.rate, aim: m.batAim, x: m.root.position.x, z: m.root.position.z, yaw: m.root.rotation.y, scale: m.root.scale.x, missed, body, feet: m.shuf?.applied ? { L: m.shuf.applied.L, R: m.shuf.applied.R } : null });
        const want = sweep.clipAt(sim.t);
        if (m.clip !== want.clip) { if (rows.length) break; else continue; }   // past the shot (running, walking off)
        const b = sweep.at(sim.t, f);
        if (!b) continue;
        m.root.updateMatrixWorld(true);
        const M = m.root.matrix.clone().multiply(m.bat.matrix), e = M.elements;
        const pt = along => { const v = m.bat.position.clone().set(0, -along, 0).applyMatrix4(M); return v; };
        let dp = 0;
        for (const [along, P] of [[0, b.H], [__A.SWEET, b.sweet], [__A.BAT_LEN, b.T]]) { const v = pt(along); dp = Math.max(dp, Math.hypot(v.x - P[0], v.y - P[1], v.z - P[2])); }
        const n0 = Math.hypot(e[0], e[1], e[2]), n1 = Math.hypot(e[4], e[5], e[6]), n2 = Math.hypot(e[8], e[9], e[10]);
        const tr = (e[0] * b.x[0] + e[1] * b.x[1] + e[2] * b.x[2]) / n0 + (e[4] * b.y[0] + e[5] * b.y[1] + e[6] * b.y[2]) / n1 + (e[8] * b.z[0] + e[9] * b.z[1] + e[10] * b.z[2]) / n2;
        const da = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180 / Math.PI;
        // the same frame's pose again with the guards off (no smoothing state is touched; the head's is put back)
        const batW = m.batW ?? 0, keepYaw = m.headYaw, keepAim = m.headAim && m.headAim.slice();
        m.apply(m.pose, { clip: m.clip, t: m.clipT, pads: false });
        m.headYaw = keepYaw; if (keepAim) m.headAim = keepAim;
        m.root.updateMatrixWorld(true);
        const M0 = m.root.matrix.clone().multiply(m.bat.matrix), e0 = M0.elements;
        let dp0 = 0;
        for (const [along, P] of [[0, b.H], [__A.SWEET, b.sweet], [__A.BAT_LEN, b.T]]) { const v = m.bat.position.clone().set(0, -along, 0).applyMatrix4(M0); dp0 = Math.max(dp0, Math.hypot(v.x - P[0], v.y - P[1], v.z - P[2])); }
        const m0n = [Math.hypot(e0[0], e0[1], e0[2]), Math.hypot(e0[4], e0[5], e0[6]), Math.hypot(e0[8], e0[9], e0[10])];
        const tr0 = (e0[0] * b.x[0] + e0[1] * b.x[1] + e0[2] * b.x[2]) / m0n[0] + (e0[4] * b.y[0] + e0[5] * b.y[1] + e0[6] * b.y[2]) / m0n[1] + (e0[8] * b.z[0] + e0[9] * b.z[1] + e0[10] * b.z[2]) / m0n[2];
        const da0 = Math.acos(Math.max(-1, Math.min(1, (tr0 - 1) / 2))) * 180 / Math.PI;
        let diff = null;
        if (dp0 > 1e-6 && m.blend >= 1) {
          const q = sweep.p, mp = m.pose, D = {};
          const cmp = (k, a, c) => { if (!a && !c) return; if (!a || !c) { D[k] = [a, c]; return; } const n = Math.max(a.length, c.length); let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs((a[i] ?? 0) - (c[i] ?? 0))); if (mx > 1e-9) D[k] = [a.map(x => +(+x).toFixed(4)), c.map(x => +(+x).toFixed(4))]; };
          for (const k of ['root', 'rootRot', 'hips', 'torso', 'thighL', 'shinL', 'thighR', 'shinR', 'ftL', 'ftR', 'ikL', 'ikR']) cmp(k, mp[k], q[k]);
          cmp('batH', mp.bat?.H, q.bat?.H); cmp('batF', mp.bat?.F, q.bat?.F);
          if (Math.abs((mp.legIK || 0) - (q.legIK || 0)) > 1e-9) D.legIK = [mp.legIK, q.legIK];
          D.hipShift = [+(m.b.hips.position.y - (__R.HIP_HEIGHT + mp.root[1])).toFixed(5), +sweep.rig.hipShift.toFixed(5)];
          D.shuf = m.shuf ? { g: m.shuf.g, L: m.shuf.L, R: m.shuf.R, applied: m.shuf.applied } : null;
          diff = D;
        }
        rows.push([+m.clipT.toFixed(4), +(m.clipT - want.ct).toExponential(2), +dp.toExponential(3), +da.toFixed(4), m.blend, +(m.lookW || 0).toFixed(3), m.clip, +batW.toFixed(3), +dp0.toExponential(3), +da0.toFixed(4), diff]);
      }
      const shot = sim.shot;
      return { shotId: shot?.shotId, foot: shot?.foot, stepOut: !!shot?.stepOut, clip: sv0?.clip, rate: sv0 && +sv0.rate.toFixed(3), blend: sv0 && +sv0.blend.toFixed(3), result: sim.shotResult?.result, edge: sim.shotResult?.edgeType || null, reason: sim.shotResult?.reason || null, guard: +sim.guard.toFixed(3), scale: +view.strikerModel().root.scale.x.toFixed(5), body: view.strikerModel().bodyName || null, id: sim.strikerP.id, kind: sim.kind, rows };
    })()`);
    if (r.skip) { console.log(ball, name, 'skip', r.skip, r.phase); continue; }
    r.input = name; r.err = err;
    all.push(r);
    const win = (lo, hi) => r.rows.filter(x => !x[6].startsWith('beaten') && x[0] >= lo && x[0] <= hi);
    const mx = (rows, k) => rows.reduce((a, x) => Math.max(a, x[k]), 0);
    const w03 = win(0.17, 0.23), w10 = win(0.1, 0.3);
    const blendEnd = r.rows.find(x => x[4] >= 1)?.[0];
    const blended = rows => rows.filter(x => x[4] >= 1);
    console.log(`${String(ball).padStart(2)} ${name.padEnd(13)} err ${String(err).padStart(5)} g ${r.guard.toFixed(2)} s ${r.scale} ${r.kind} ${r.clip} rate ${r.rate} ${r.result}${r.edge ? '/' + r.edge : ''}${r.reason ? ' (' + r.reason + ')' : ''} | ±0.03 ${(mx(w03, 2) * 1000).toFixed(3)}mm ${mx(w03, 3).toFixed(3)}° | ±0.1 ${(mx(w10, 2) * 1000).toFixed(3)}mm ${mx(w10, 3).toFixed(3)}° (no guard ${(mx(w10, 8) * 1000).toFixed(4)}mm ${mx(w10, 9).toFixed(4)}°) | all ${(mx(r.rows, 2) * 1000).toFixed(1)}mm ${mx(r.rows, 3).toFixed(2)}° (no guard, blend done ${(mx(blended(r.rows), 8) * 1000).toFixed(4)}mm ${mx(blended(r.rows), 9).toFixed(4)}°; in blend ${(mx(r.rows.filter(x => x[4] < 1), 8) * 1000).toFixed(1)}mm) | blend done @ct ${blendEnd} | ct err ${mx(r.rows.map(x => [Math.abs(x[1])]), 0)} | frames ${r.rows.length}`);
  }
  // over every ball: what BatSweep itself leaves (guards off) once the cross-fade is done, clip time, and what the
  // guards add near contact
  const rows = all.flatMap(r => r.rows), strokes = rows.filter(x => !x[6].startsWith('beaten'));
  const mx = (rs, k) => rs.reduce((a, x) => Math.max(a, x[k]), 0);
  const near = w => strokes.filter(x => Math.abs(x[0] - 0.2) <= w + 1e-9);
  console.log(`SUMMARY ${all.length} balls at ${FPS} fps, ${rows.length} frames (${rows.filter(x => x[4] >= 1).length} after the cross-fade)`);
  console.log(`  clip time vs BatSweep.clipAt: max error ${mx(rows.map(x => [Math.abs(x[1])]), 0)}`);
  console.log(`  guards off, cross-fade done: ${(mx(rows.filter(x => x[4] >= 1), 8) * 1000).toFixed(6)} mm ${mx(rows.filter(x => x[4] >= 1), 9).toFixed(6)}°; during the cross-fade up to ${(mx(rows.filter(x => x[4] < 1), 8) * 1000).toFixed(1)} mm`);
  for (const w of [0.012, 0.03, 0.1]) console.log(`  as rendered (guards on), within ±${w} s of contact: ${(mx(near(w), 2) * 1000).toFixed(3)} mm ${mx(near(w), 3).toFixed(3)}° (${near(w).length} frames)`);
  if (OUT) writeFileSync(OUT, JSON.stringify(all));
  const errs = c.logs.filter(l => /EXC|rror/.test(l)); console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 8).join('\n') : 'no console errors');
} finally { c.close(); }
