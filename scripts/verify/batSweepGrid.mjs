// BatSweep against the bat the game renders, in the character showcase: every bat-holding shot clip and beaten clip,
// sampled through the clip (STEP s), with 7 bat aims (none, on the line, offsets, wide, a miss, a high-ball block),
// batter scales 0.95 / 1.0 / 1.049 and guards -0.4 / 0 / +0.3, worn ('fielder') or built-in body. Rendered =
// PlayerModel.apply on the same steered pose, with its guards off (pads: false; what BatSweep models) and on (as played).
// It first measures the worn body's bone offsets again and checks them against Rig.js WORN_RIG.
// Residuals: the handle, the middle and the toe in the delivery frame (mm), and the angle between the bat frames (°).
//   npm start (or any static server), then: BASE=http://127.0.0.1:8000 node scripts/verify/batSweepGrid.mjs [fielder|builtin] [step] [clips]
import { launch, openShowcase } from './cdp.mjs';

const BODY = process.argv[2] === 'builtin' ? null : 'fielder';
const STEP = +(process.argv[3] || 0.005);
const CLIPS = process.argv[4] || '';
const c = await launch('batSweepGrid-' + (BODY || 'builtin'), { port: BODY ? 9431 : 9434, w: 500, h: 400 });
try {
  await openShowcase(c, BODY);
  if (BODY) {
    const rig = await c.eval(`(async () => {
      const R = await import('/src/scene/Rig.js');
      const m = __showcase.cast[0].m, w = R.WORN_RIG[${JSON.stringify(BODY)}], off = R.rigOffsets(${JSON.stringify(BODY)});
      let worst = 0;
      for (const b of R.BONES) if (b !== 'hips') worst = Math.max(worst, Math.hypot(...m.b[b].position.toArray().map((x, i) => x - off[b][i])));
      return { worst, sizeFix: m.body.sizeFix, recorded: w.sizeFix, scale: m.root.scale.x, expect: R.playerScale(m.player?.id || '', ${JSON.stringify(BODY)}) };
    })()`);
    console.log(`worn rig: bone offsets within ${(rig.worst * 1e9).toFixed(3)} nm of WORN_RIG; sizeFix ${rig.sizeFix} (recorded ${rig.recorded}); root scale ${rig.scale} (playerScale ${rig.expect})`);
    if (rig.worst > 1e-9 || Math.abs(rig.sizeFix - rig.recorded) > 1e-9) { console.log('WORN_RIG IS STALE: measure the model again'); process.exitCode = 1; }
  }
  const out = await c.eval(`(async () => {
    const A = await import('/src/scene/Animations.js');
    const BS = await import('/src/game/BatSweep.js');
    const SM = await import('/src/game/ShotModel.js');
    const m = __showcase.cast[0].m, T = __showcase.THREE;
    const sweep = new BS.BatSweep({ body: ${JSON.stringify(BODY)}, clip: 'shot_defend', t0: 0, rate: 1 });
    const beaten = [...new Set(Object.values(A.BEATEN_OF))];
    const clips = ${JSON.stringify(CLIPS)} ? ${JSON.stringify(CLIPS)}.split(',') : [...Object.keys(A.CLIPS).filter(k => k.startsWith('shot_')), ...beaten];
    const aims = [
      null,
      { d: [0, 0, 0] },
      { d: [0.1, -0.1, 0.15] },
      { d: [-0.06, 0.14, -0.22] },
      { d: [0.18, 0.05, 0.45] },                                       // wide of the line: the stretch term
      { d: [0.05, -0.04, 0.1], miss: [0, 0.13, -0.12], missT: 0.18 },  // beaten: pulled off the line after contact
      { d: [0.04, 0.2, 0.05], high: 0.7, footFix: [0.03, -0.05] },     // a block on a rising ball (defence clips)
    ];
    const M = new T.Matrix4(), v = new T.Vector3(), f = BS.newBatFrame();
    const stats = {};
    const rec = (clip, mode, ct, dp, da, info) => {
      const s = (stats[clip] ||= {})[mode] ||= { w012: 0, w03: 0, w10: 0, all: 0, a012: 0, a03: 0, a10: 0, aAll: 0, n: 0, worst: null };
      s.n++;
      const dc = beaten.includes(clip) ? Infinity : Math.abs(ct - A.CONTACT_T);
      if (dp > s.all) { s.all = dp; s.worst = info; }
      s.aAll = Math.max(s.aAll, da);
      if (dc <= 0.012 + 1e-9) { s.w012 = Math.max(s.w012, dp); s.a012 = Math.max(s.a012, da); }
      if (dc <= 0.03 + 1e-9) { s.w03 = Math.max(s.w03, dp); s.a03 = Math.max(s.a03, da); }
      if (dc <= 0.1 + 1e-9) { s.w10 = Math.max(s.w10, dp); s.a10 = Math.max(s.a10, da); }
    };
    let samples = 0, sweepMs = 0;
    const t0 = performance.now();
    for (const clip of clips) {
      const dur = A.getClip(clip).dur;
      const aimClip = beaten.includes(clip) ? Object.keys(A.BEATEN_OF).find(k => A.BEATEN_OF[k] === clip) : clip;
      for (const scale of [0.95, 1.0, 1.049]) for (const g of [-0.4, 0, 0.3]) for (const a0 of aims) {
        if (a0?.high && !A.DEFENCE_AIM[aimClip]?.high) continue;
        const aim = a0 ? { clip: aimClip, t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0, ...a0 } : null;
        const place = { x: SM.BATTER_X + g, z: SM.STANCE_Z, yaw: Math.PI / 2, scale };
        m.setPosition(place.x, place.z, place.yaw); m.root.scale.setScalar(scale);
        for (let i = 0; i * ${STEP} <= dur + 1e-9; i++) {
          const ct = i * ${STEP};
          for (const mode of ['noguard', 'guard']) {
            const p = A.emptyPose(); A.getClip(clip).sample(ct, p);
            if (!p.bat) continue;
            m.batAim = aim;
            if (aim && (aim.clip === clip || A.ATTACK_AIM[aim.clip]?.beaten === clip)) m.aimBat(p, ct, clip);
            m.bodyGuard = mode === 'guard';
            m.apply(p, mode === 'guard' ? { clip, t: ct } : { clip, t: ct, pads: false });
            m.root.updateMatrixWorld(true);
            M.multiplyMatrices(m.root.matrix, m.bat.matrix);
            const s0 = performance.now();
            const b = sweep.batAt(clip, ct, f, aim, place);
            sweepMs += performance.now() - s0;
            if (!b) continue;
            let dp = 0;
            for (const [along, P] of [[0, b.H], [A.SWEET, b.sweet], [A.BAT_LEN, b.T]]) {
              v.set(0, -along, 0).applyMatrix4(M);
              dp = Math.max(dp, Math.hypot(v.x - P[0], v.y - P[1], v.z - P[2]));
            }
            // the angle between the frames; for small angles from how far the unit axes moved (acos has a floor)
            const e = M.elements, n = k => Math.hypot(e[k], e[k + 1], e[k + 2]);
            let dax = 0;
            for (const [k, ax] of [[0, b.x], [4, b.y], [8, b.z]]) dax = Math.max(dax, Math.hypot(e[k] / n(k) - ax[0], e[k + 1] / n(k) - ax[1], e[k + 2] / n(k) - ax[2]));
            const da = 2 * Math.asin(Math.min(1, dax / 2)) * 180 / Math.PI;
            rec(clip, mode, ct, dp, da, { ct: +ct.toFixed(3), scale, g, aim: a0 ? JSON.stringify(a0) : null, dp: +dp.toFixed(6), da: +da.toFixed(4) });
            samples++;
          }
        }
      }
    }
    m.batAim = null; m.bodyGuard = true;
    return { body: m.body ? m.bodyName : null, samples, ms: Math.round(performance.now() - t0), sweepUs: +(sweepMs * 1000 / (samples / 2)).toFixed(2), stats };
  })()`);
  console.log('body', out.body, 'samples', out.samples, 'ms', out.ms, 'BatSweep µs/sample', out.sweepUs);
  const mm = x => (x * 1000).toFixed(3);
  console.log('clip'.padEnd(22), 'mode'.padEnd(8), '±0.012 mm/°'.padEnd(18), '±0.03 mm/°'.padEnd(18), '±0.1 mm/°'.padEnd(18), 'whole clip mm/°'.padEnd(18), 'worst');
  const max = { noguard: { p: 0, a: 0 }, guard012: { p: 0, a: 0 } };
  for (const [clip, modes] of Object.entries(out.stats)) for (const [mode, s] of Object.entries(modes)) {
    if (mode === 'noguard') { max.noguard.p = Math.max(max.noguard.p, s.all); max.noguard.a = Math.max(max.noguard.a, s.aAll); }
    else { max.guard012.p = Math.max(max.guard012.p, s.w012); max.guard012.a = Math.max(max.guard012.a, s.a012); }
    console.log(clip.padEnd(22), mode.padEnd(8), `${mm(s.w012)} / ${s.a012.toFixed(3)}`.padEnd(18), `${mm(s.w03)} / ${s.a03.toFixed(3)}`.padEnd(18), `${mm(s.w10)} / ${s.a10.toFixed(3)}`.padEnd(18), `${mm(s.all)} / ${s.aAll.toFixed(3)}`.padEnd(18), JSON.stringify(s.worst));
  }
  console.log(`MAX guards off, every clip time and configuration: ${(max.noguard.p * 1e6).toFixed(4)} µm, ${max.noguard.a.toExponential(3)}°`);
  console.log(`MAX guards on, within ±0.012 s (clip time) of contact: ${(max.guard012.p * 1e6).toFixed(4)} µm, ${max.guard012.a.toExponential(3)}°`);
  const errs = c.logs.filter(l => /EXC|rror/.test(l));
  console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 8).join('\n') : 'no console errors');
} finally { c.close(); }
