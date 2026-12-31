// Capture the worn body's leg pads for headless use (Rig.js WORN_RIG.fielder.pads): each pad's placement in the
// striker's own shin bone's frame with the batting stance applied (the worn legs are solved to our feet, so over a
// swing it drifts a little from this: see baselines/README.md, P2), and the pad model's box. Prints the numbers to
// paste into Rig.js, with the pad file's sha256. Serve the game first (npm start), then:
//   node scripts/verify/capturePads.mjs
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { launch, openShowcase } from './cdp.mjs';

const c = await launch('capture-pads', { port: 9463 });
try {
  await openShowcase(c, 'fielder');
  const r = await c.eval(`(async () => {
    const A = await import('/src/scene/Animations.js');
    const m = __showcase.cast[0].m, T = __showcase.THREE;
    m.setPosition(0, 0, 0); m.root.scale.setScalar(1);
    const p = A.emptyPose(); A.getClip('stance').sample(0, p);
    m.apply(p, { clip: 'stance', t: 0 });
    m.root.updateMatrixWorld(true);
    const out = {};
    for (const s of ['L', 'R']) out[s] = Array.from(new T.Matrix4().copy(m.b['shin' + s].matrixWorld).invert().multiply(m.body.pads[s].matrixWorld).elements);
    out.box = { min: m.body.padBox.min.toArray(), max: m.body.padBox.max.toArray() };
    return out;
  })()`);
  const f = v => +v.toPrecision(12);
  const sha = createHash('sha256').update(readFileSync(new URL('../../assets/models/gear/pad.glb', import.meta.url))).digest('hex');
  console.log(`    pads: {\n      file: 'assets/models/gear/pad.glb',\n      sha256: '${sha}',`);
  for (const s of ['L', 'R']) console.log(`      ${s}: [${r[s].map(f).join(', ')}],`);
  console.log(`      box: { min: [${r.box.min.map(f).join(', ')}], max: [${r.box.max.map(f).join(', ')}] },`);
  console.log(`      mirror: 'R',   // the right pad is the model mirrored in its own x (RiggedBody: GearModels.mirrored)\n    },`);
  const errs = c.logs.filter(l => /EXC|rror/.test(l)); if (errs.length) console.log('ERRORS:\n' + errs.slice(0, 5).join('\n'));
} finally { c.close(); }
