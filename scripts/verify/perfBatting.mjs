// Frame cost of the batting animation in a live match: PlayerModel.apply time per frame (every model on the field),
// MatchView.aimStrikerShot per shot and the whole simulated frame, over FRAMES frames of deliveries and play (AI v AI
// autoplay, 60 Hz). The page code is wrapped at run time; no file is changed. With BatSweep in the build, also its cost
// per call in the page.
//   BASE=http://127.0.0.1:8000 node scripts/verify/perfBatting.mjs [frames]
import { launch, BASE } from './cdp.mjs';

const FRAMES = +(process.argv[2] || 1500);
const c = await launch('perfBatting', { port: 9391, w: 1280, h: 720 });
try {
  await c.call('Page.navigate', { url: BASE + '/' });
  for (let i = 0; i < 100; i++) { await c.sleep(200); if (await c.eval('!!window.__game && !document.getElementById("boot")').catch(() => false)) break; }
  await c.eval('localStorage.clear()'); await c.sleep(1000);
  await c.eval(`(() => { const a = __game.app; a.settings.format = 'limited'; a.settings.overs = 20; a.settings.autoReplay = false; a.settings.cinematics = false; a.startMatch({ userWon: true, decision: 'bat' }); __game.frozen = true; })()`);
  await c.eval('__game.step(1)');
  await c.eval(`(() => { const v = __game.view; window.__P = { apply: 0, calls: 0, aim: [] };
    const proto = Object.getPrototypeOf(v.strikerModel());
    const ap = proto.apply; proto.apply = function (...a) { const t = performance.now(); const r = ap.apply(this, a); __P.apply += performance.now() - t; __P.calls++; return r; };
    const as = v.aimStrikerShot; v.aimStrikerShot = function (...a) { const t = performance.now(); const r = as.apply(this, a); __P.aim.push(performance.now() - t); return r; };
  })()`);
  let frames = 0, applyMs = 0, calls = 0, frameMs = 0;
  for (let i = 0; i < 8000 && frames < FRAMES; i++) {
    await c.eval(`(() => { const b = document.querySelector('#overlay:not(.hidden) .btn.primary, #overlay:not(.hidden) [data-ov="next"]'); b?.click(); const m = __game.app.match; if (m && !m.auto) m.setAutoPlay?.(true); })()`);
    const ph = await c.eval('__game.app.match?.sim?.phase');
    if (ph === 'flight' || ph === 'inplay') {
      const r = await c.eval('(() => { __P.apply = 0; __P.calls = 0; const t = performance.now(); __game.step(1 / 60); return [__P.apply, __P.calls, performance.now() - t]; })()');
      applyMs += r[0]; calls += r[1]; frameMs += r[2]; frames++;
    } else await c.eval('__game.step(0.25)');
  }
  const aim = await c.eval('__P.aim');
  const sweep = await c.eval(`(async () => {
    let BS; try { BS = await import('/src/game/BatSweep.js'); } catch { return null; }
    const A = await import('/src/scene/Animations.js');
    const s = new BS.BatSweep({ clip: 'shot_coverDrive', t0: 0, rate: 1.2, aim: { clip: 'shot_coverDrive', d: [0.05, -0.05, 0.1], t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0 }, x: -0.32, z: 9.1, yaw: Math.PI / 2, scale: 1.02, missed: false });
    const f = BS.newBatFrame(), N = 20000;
    for (let i = 0; i < 2000; i++) s.at((i % 200) * 0.003, f);
    const t = performance.now();
    for (let i = 0; i < N; i++) s.at((i % 200) * 0.003, f);
    return (performance.now() - t) * 1000 / N;
  })()`);
  const mean = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  console.log(`${BASE}: ${frames} frames of play; apply ${(applyMs / frames).toFixed(3)} ms/frame over ${(calls / frames).toFixed(1)} calls; whole frame ${(frameMs / frames).toFixed(2)} ms`);
  console.log(`aimStrikerShot: ${aim.length} shots, mean ${mean(aim).toFixed(2)} ms, max ${Math.max(0, ...aim).toFixed(2)} ms`);
  if (sweep != null) console.log(`BatSweep.at in the page: ${sweep.toFixed(2)} µs per call`);
} finally { c.close(); }
