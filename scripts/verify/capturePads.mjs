// Capture the worn body's legs and leg pads for headless use (Rig.js WORN_RIG.fielder.legs and .pads): what
// RiggedBody.update needs to pose its legs from ours (its hip joints off its hips, each thigh's knee joint and own
// scale, each shin's foot joint, the calibration K that turns our bones' rotations into its own) and each pad's placement on its shin
// bone (pad model space to the shin's frame, RiggedBody.addPads), with the pad model's box and the files' sha256.
// Prints the numbers to paste into Rig.js. Serve the game first (npm start), then:
//   node scripts/verify/capturePads.mjs           print WORN_RIG.fielder.legs / .pads
//   node scripts/verify/capturePads.mjs --check   the headless legs (WornLegs.js) and pads against the drawn ones,
//                                                 every stroke clip, 0.01 s apart, 3 aims (worn shins and pad corners)
//   ... --check --fixture   also write tests/fixtures/worn-shins.json: every 37th of those drawn shins, for
//                           tests/wornLegs.test.js
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { launch, openShowcase } from './cdp.mjs';

const CHECK = process.argv.includes('--check');
const c = await launch('capture-pads', { port: 9463 });
try {
  await openShowcase(c, 'fielder');
  if (!CHECK) {
    const r = await c.eval(`(async () => {
      const A = await import('./src/scene/Animations.js');
      const m = __showcase.cast[0].m, T = __showcase.THREE, W = m.body, B = W.bones;
      m.setPosition(0, 0, 0); m.root.scale.setScalar(1);
      const p = A.emptyPose(); A.getClip('stance').sample(0, p);
      m.apply(p, { clip: 'stance', t: 0 });
      m.root.updateMatrixWorld(true);
      const inv = new T.Matrix4().copy(m.root.matrixWorld).invert(), rq = m.root.getWorldQuaternion(new T.Quaternion()).invert();
      const P = o => o.getWorldPosition(new T.Vector3()).applyMatrix4(inv), Q = o => rq.clone().multiply(o.getWorldQuaternion(new T.Quaternion()));
      const hipsQ = Q(B.hips), hipsP = P(B.hips), out = { K: {}, hip: {}, thigh: {}, shin: {}, pad: {} };
      for (const b of ['hips', 'thighL', 'shinL', 'thighR', 'shinR']) out.K[b] = W.K[b].toArray();
      // its scale in root units (the body's container scale: everything between root and its hips is 1 but that)
      const ws = o => o.getWorldScale(new T.Vector3()), c = ws(B.hips).x / ws(m.root).x;
      const uniform = v => Math.abs(v.x - v.y) < 1e-6 && Math.abs(v.y - v.z) < 1e-6;   // (float32 model matrices)
      if (!uniform(ws(B.hips)) || !uniform(ws(m.root))) throw new Error('hips scale not uniform');
      for (const s of ['L', 'R']) {
        const th = B['thigh' + s], sh = B['shin' + s], ft = B['foot' + s];
        if (sh.parent !== th || ft.parent !== sh || th.parent !== B.hips) throw new Error('leg bones not a chain off the hips');
        const a = P(th);
        out.hip[s] = a.clone().sub(hipsP).applyQuaternion(hipsQ.clone().invert()).toArray();
        out.thigh[s] = { knee: sh.position.clone().multiply(th.scale).multiplyScalar(c).toArray(), scale: th.scale.toArray() };
        out.shin[s] = { foot: ft.position.clone().multiply(sh.scale).multiplyScalar(c).toArray() };   // (its own scale: 1 within 2e-7)
        const k = P(sh);
        const shin = new T.Matrix4().compose(k, Q(B['shin' + s]), new T.Vector3(1, 1, 1));
        out.pad[s] = Array.from(shin.invert().multiply(inv.clone().multiply(W.pads[s].matrixWorld)).elements);
      }
      out.box = { min: W.padBox.min.toArray(), max: W.padBox.max.toArray() };
      return out;
    })()`);
    const f = v => +v.toPrecision(12), A = a => `[${a.map(f).join(', ')}]`;
    const sha = createHash('sha256').update(readFileSync(new URL('../../assets/models/gear/pad.glb', import.meta.url))).digest('hex');
    console.log(`    legs: {`);
    console.log(`      K: { ${Object.entries(r.K).map(([k, v]) => `${k}: ${A(v)}`).join(', ')} },`);
    console.log(`      hip: { L: ${A(r.hip.L)}, R: ${A(r.hip.R)} },`);
    console.log(`      thigh: { L: { knee: ${A(r.thigh.L.knee)}, scale: ${A(r.thigh.L.scale)} }, R: { knee: ${A(r.thigh.R.knee)}, scale: ${A(r.thigh.R.scale)} } },`);
    console.log(`      shin: { L: { foot: ${A(r.shin.L.foot)} }, R: { foot: ${A(r.shin.R.foot)} } },`);
    console.log(`    },`);
    console.log(`    pads: {\n      file: 'assets/models/gear/pad.glb',\n      sha256: '${sha}',`);
    for (const s of ['L', 'R']) console.log(`      ${s}: ${A(r.pad[s])},`);
    console.log(`      box: { min: ${A(r.box.min)}, max: ${A(r.box.max)} },`);
    console.log(`      mirror: 'R',   // the right pad is the model mirrored in its own x (RiggedBody: GearModels.mirrored)\n    },`);
  } else {
    const r = await c.eval(`(async () => {
      const A = await import('./src/scene/Animations.js'), BS = await import('./src/game/BatSweep.js'), WL = await import('./src/game/WornLegs.js'), R = await import('./src/scene/Rig.js');
      const m = __showcase.cast[0].m, T = __showcase.THREE, W = m.body, B = W.bones, legs = R.WORN_RIG.fielder.legs, pads = R.WORN_RIG.fielder.pads;
      m.setPosition(0, 0, 0); m.root.scale.setScalar(1);
      const sweep = new BS.BatSweep({ clip: 'shot_defend', t0: 0, rate: 1, aim: null, x: 0, z: 0, yaw: 0, scale: 1, missed: false, body: 'fielder' });
      const f = BS.newBatFrame(), out = { n: 0, shinP: 0, shinQ: 0, pad: 0, worstAt: null, ourKnee: 0, ourAnkle: 0, ourThigh: 0, ourShin: 0, ourWorst: null };
      const corners = []; for (const x of [pads.box.min[0], pads.box.max[0]]) for (const y of [pads.box.min[1], pads.box.max[1]]) for (const z of [pads.box.min[2], pads.box.max[2]]) corners.push(new T.Vector3(x, y, z));
      const ws = { p: [0, 0, 0], q: [0, 0, 0, 1] }, fixture = [];
      for (const clip of Object.keys(A.CLIPS).filter(n => n.startsWith('shot_'))) {
        for (const d of [null, [0.05, -0.08, 0.12], [-0.06, 0.1, -0.15]]) {
          const aim = d ? { clip, d, t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0 } : null;
          m.setBatAim(aim ? clip : null, d, {});
          for (let ct = 0; ct <= Math.min(1.4, A.getClip(clip).dur); ct += 0.01) {
            const p = A.emptyPose(); A.getClip(clip).sample(ct, p);
            if (aim) m.aimBat(p, ct);
            m.apply(p, { clip, t: ct });
            m.root.updateMatrixWorld(true);
            if (!sweep.batAt(clip, ct, f, aim)) continue;
            const inv = new T.Matrix4().copy(m.root.matrixWorld).invert(), rq = m.root.getWorldQuaternion(new T.Quaternion()).invert();
            for (const s of ['L', 'R']) {
              // our own legs (BatSweep's rig) against the drawn skeleton's: what the worn legs are solved from
              const S = sweep.rig.shin[s], P = o => o.getWorldPosition(new T.Vector3()).applyMatrix4(inv), Qr = o => rq.clone().multiply(o.getWorldQuaternion(new T.Quaternion()));
              const ek = P(m.b['shin' + s]).distanceTo(new T.Vector3(...S.p)), ea = P(m.b['foot' + s]).distanceTo(new T.Vector3(...sweep.rig.ankle[s]));
              const et = Qr(m.b['thigh' + s]).angleTo(new T.Quaternion(...S.tq)), es = Qr(m.b['shin' + s]).angleTo(new T.Quaternion(...S.q));
              if (Math.max(ek, ea) > Math.max(out.ourKnee, out.ourAnkle)) out.ourWorst = { clip, ct: +ct.toFixed(3), side: s, aim: !!d, ek, ea };
              out.ourKnee = Math.max(out.ourKnee, ek); out.ourAnkle = Math.max(out.ourAnkle, ea); out.ourThigh = Math.max(out.ourThigh, et); out.ourShin = Math.max(out.ourShin, es);
              WL.wornShin(legs, sweep.rig, s, ws, 1);
              const dp = B['shin' + s].getWorldPosition(new T.Vector3()).applyMatrix4(inv).distanceTo(new T.Vector3(...ws.p));
              // (normalized: the thigh's scale shears the drawn shin a little, and the rotation decomposed from a sheared
              // matrix is off unit length by ~1e-6, which angleTo's acos would turn into a false 0.2 deg)
              const dq = rq.clone().multiply(B['shin' + s].getWorldQuaternion(new T.Quaternion())).normalize().angleTo(new T.Quaternion(...ws.q));
              const drawn = inv.clone().multiply(W.pads[s].matrixWorld), mine = new T.Matrix4().compose(new T.Vector3(...ws.p), new T.Quaternion(...ws.q), new T.Vector3(1, 1, 1)).multiply(new T.Matrix4().fromArray(pads[s]));
              let dc = 0; for (const v of corners) dc = Math.max(dc, v.clone().applyMatrix4(drawn).distanceTo(v.clone().applyMatrix4(mine)));
              if (out.n % 37 === 0) {
                const dq = rq.clone().multiply(B['shin' + s].getWorldQuaternion(new T.Quaternion())).normalize();
                fixture.push({ clip, ct: +ct.toFixed(3), d, side: s, p: B['shin' + s].getWorldPosition(new T.Vector3()).applyMatrix4(inv).toArray(), q: dq.toArray() });
              }
              out.n++;
              if (dc > out.pad) out.worstAt = { clip, ct: +ct.toFixed(3), side: s, aim: !!d };
              if (dq > out.shinQ) out.worstQ = { clip, ct: +ct.toFixed(3), side: s, aim: !!d, padErrMm: +(dc * 1000).toFixed(4) };
              out.shinP = Math.max(out.shinP, dp); out.shinQ = Math.max(out.shinQ, dq); out.pad = Math.max(out.pad, dc);
            }
          }
        }
      }
      m.setBatAim(null);
      out.fixture = fixture;
      return out;
    })()`);
    console.log(`headless worn legs and pads against the drawn ones: ${r.n} shins (every stroke clip, 0.01 s apart, 3 aims)`);
    console.log(`  shin bone: position ${(r.shinP * 1000).toFixed(6)} mm, turn ${(r.shinQ * 180 / Math.PI).toExponential(2)} deg (worst ${JSON.stringify(r.worstQ)})`);
    console.log(`  pad box corners: ${(r.pad * 1000).toFixed(6)} mm (worst ${JSON.stringify(r.worstAt)})`);
    console.log(`  our legs (BatSweep's rig): knee ${(r.ourKnee * 1000).toFixed(6)} mm, ankle ${(r.ourAnkle * 1000).toFixed(6)} mm, thigh ${(r.ourThigh * 180 / Math.PI).toExponential(2)} deg, shin ${(r.ourShin * 180 / Math.PI).toExponential(2)} deg (worst ${JSON.stringify(r.ourWorst)})`);
    if (process.argv.includes('--fixture')) {
      const file = new URL('../../tests/fixtures/worn-shins.json', import.meta.url);
      writeFileSync(file, JSON.stringify({ note: 'drawn worn shins (RiggedBody, root space, unscaled root) by scripts/verify/capturePads.mjs --check --fixture', body: 'fielder', samples: r.fixture }));
      console.log(`  wrote ${r.fixture.length} drawn shins to tests/fixtures/worn-shins.json`);
    }
  }
  const errs = c.logs.filter(l => /EXC|rror/.test(l)); if (errs.length) console.log('ERRORS:\n' + errs.slice(0, 5).join('\n'));
} finally { c.close(); }
