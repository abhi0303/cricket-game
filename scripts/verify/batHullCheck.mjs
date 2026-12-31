// BatContact's collision shapes against what the game draws: every vertex of the drawn bats (the 3D model as the
// player holds it, and the built-in bat at both qualities, from CharacterGeometry's own builders) in the bat's frame,
// and of the worn leg pads in the pad's own frame, measured by BatContact.BatShape (> 0: outside the hull). Also how
// far inside the hull's box each mesh's box is. Serve the game first (npm start), then:
//   BASE=http://127.0.0.1:8000 node scripts/verify/batHullCheck.mjs
import { launch, openShowcase } from './cdp.mjs';

const c = await launch('bat-hull-check', { port: 9464 });
try {
  await openShowcase(c, 'fielder');
  for (let i = 0; i < 60; i++) { if (await c.eval('__showcase.cast[0].m.bat.children.length > 2').catch(() => false)) break; await c.sleep(200); }
  const r = await c.eval(`(async () => {
    const BC = await import('./src/game/BatContact.js'), H = await import('./src/game/BatHulls.js'), CG = await import('./src/scene/CharacterGeometry.js');
    const m = __showcase.cast[0].m, T = __showcase.THREE;
    m.root.updateMatrixWorld(true);
    const out = {};
    // vertices of these objects' meshes in frame's space (scaled per axis), against the hull
    const check = (name, objs, frame, shape, scale = [1, 1, 1]) => {
      const S = new BC.BatShape(shape), inv = frame ? new T.Matrix4().copy(frame.matrixWorld).invert() : new T.Matrix4(), v = new T.Vector3();
      let worst = -Infinity, n = 0, meshes = 0;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const obj of objs) obj.traverse(o => {
        if (!o.isMesh) return;
        meshes++;
        const M = frame ? new T.Matrix4().multiplyMatrices(inv, o.matrixWorld) : new T.Matrix4(), pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(M);
          const p = [v.x * scale[0], v.y * scale[1], v.z * scale[2]], d = S.distance(p[0], p[1], p[2]);
          if (d > worst) worst = d;
          for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
          n++;
        }
      });
      const b = S.box, gap = Math.max(lo[0] - b.x0, b.x1 - hi[0], lo[1] - b.y0, b.y1 - hi[1], lo[2] - b.z0, b.z1 - hi[2]);
      out[name] = { vertices: n, meshes, worstOutside_mm: +(worst * 1000).toFixed(5), boxSlack_mm: +(gap * 1000).toFixed(3) };
    };
    const kids = m.bat.children;
    check('bat model (as held)', [kids[2]], m.bat, 'model');
    for (const q of ['high', 'low']) check('built-in bat, ' + q, [new T.Mesh(CG.buildBatHandle('#222', q)), new T.Mesh(CG.buildBatBlade(q))], null, 'builtin');
    check('built-in bat (as held)', [kids[0], kids[1]], m.bat, 'builtin');
    // (the right pad is drawn mirrored in its own x: BatContact.padBoxes mx)
    for (const s of ['L', 'R']) check('pad ' + s + ' (worn)', [m.body.pads[s]], m.body.pads[s], 'pad', [H.PAD_SCALE[0] * BC.padBoxes('fielder')[s].mx, H.PAD_SCALE[1], H.PAD_SCALE[2]]);
    return out;
  })()`);
  for (const [k, v] of Object.entries(r)) console.log(k.padEnd(24), JSON.stringify(v));
  const bad = Object.entries(r).filter(([, v]) => !(v.worstOutside_mm <= 1e-4) || !v.vertices);
  console.log(bad.length ? 'FAIL: ' + bad.map(([k]) => k).join(', ') : 'every drawn vertex is inside its hull (to 0.1 µm)');
  const errs = c.logs.filter(l => /EXC|rror/.test(l)); if (errs.length) console.log('ERRORS:\n' + errs.slice(0, 5).join('\n'));
  process.exitCode = bad.length ? 1 : 0;
} finally { c.close(); }
