// Capture rendered bats from the running game for tests/fixtures/rendered-bat.json: for every bat-holding shot clip
// and beaten clip, seeded random clip times, aims, batter scales, guard positions and crease-shuffle foot offsets, the
// pose is steered (PlayerModel.aimBat) and applied (PlayerModel.apply, guards off) and the bat's placement in the
// delivery frame is recorded, with the worn 'fielder' body and the built-in one. tests/batSweep.test.js checks that
// BatSweep reproduces every one. Serve the game first (npm start), then: node scripts/verify/captureRenderedBat.mjs
import { writeFileSync } from 'node:fs';
import { launch, openShowcase } from './cdp.mjs';

const out = { note: 'Rendered bats (PlayerModel.apply with the guards off) captured by scripts/verify/captureRenderedBat.mjs', samples: [] };
for (const body of ['fielder', null]) {
  const c = await launch('capture-' + (body || 'builtin'), { port: body ? 9461 : 9462 });
  try {
    await openShowcase(c, body);
    const s = await c.eval(`(async () => {
      const A = await import('/src/scene/Animations.js');
      const SM = await import('/src/game/ShotModel.js');
      const m = __showcase.cast[0].m, T = __showcase.THREE;
      let seed = ${body ? 11 : 23};
      const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      const pick = a => a[Math.floor(rnd() * a.length)];
      const beaten = [...new Set(Object.values(A.BEATEN_OF))];
      const clips = [...Object.keys(A.CLIPS).filter(k => k.startsWith('shot_')), ...beaten];
      const r6 = v => Math.round(v * 1e9) / 1e9;
      const M = new T.Matrix4(), list = [];
      for (const clip of clips) {
        const stroke = beaten.includes(clip) ? Object.keys(A.BEATEN_OF).find(k => A.BEATEN_OF[k] === clip) : clip;
        const dur = A.getClip(clip).dur;
        for (let i = 0; i < 6; i++) {
          const ct = beaten.includes(clip) ? rnd() * dur : pick([0.1, 0.15, 0.18, 0.2, 0.22, 0.25, 0.3, 0.45, rnd() * dur]);
          const scale = r6(0.95 + rnd() * 0.11), g = r6(-0.6 + rnd() * 1.1);
          const kind = pick(['none', 'd', 'd', 'miss', 'high']);
          let aim = null;
          const d = [r6((rnd() - 0.5) * 0.4), r6((rnd() - 0.5) * 0.3), r6((rnd() - 0.5) * 0.9)];
          if (kind === 'd') aim = { clip: stroke, d, t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0 };
          if (kind === 'miss') aim = { clip: stroke, d, t: A.CONTACT_T, sigma: 0.085, miss: [0, 0.13, -0.12], missT: 0.18 };
          if (kind === 'high' && A.DEFENCE_AIM[stroke]?.high) aim = { clip: stroke, d, t: A.CONTACT_T, sigma: 0.085, miss: null, missT: 0, high: r6(rnd()), footFix: [r6((rnd() - 0.5) * 0.1), r6((rnd() - 0.5) * 0.1)] };
          const feet = rnd() < 0.4 ? { L: [r6((rnd() - 0.5) * 0.3), 0], R: [r6((rnd() - 0.5) * 0.3), rnd() < 0.3 ? r6(rnd() * 0.05) : 0] } : null;
          const place = { x: r6(SM.BATTER_X + g), z: SM.STANCE_Z, yaw: Math.PI / 2, scale };
          m.setPosition(place.x, place.z, place.yaw); m.root.scale.setScalar(scale);
          const p = A.emptyPose(); A.getClip(clip).sample(ct, p);
          if (!p.bat) continue;
          m.batAim = aim;
          if (aim && (aim.clip === clip || A.ATTACK_AIM[aim.clip]?.beaten === clip)) m.aimBat(p, ct, clip);
          if (feet && p.legIK > 0.001 && p.ftL && p.ftR) for (const side of ['L', 'R']) { const ft = p['ft' + side]; ft[1] += feet[side][0]; ft[4] = (ft[4] || 0) + feet[side][1]; }
          m.bodyGuard = false;
          m.apply(p, { clip, t: ct, pads: false });
          m.root.updateMatrixWorld(true);
          M.multiplyMatrices(m.root.matrix, m.bat.matrix);
          const e = M.elements, n = k => Math.hypot(e[k], e[k + 1], e[k + 2]);
          list.push({ body: ${JSON.stringify(body)}, clip, ct: r6(ct), aim, feet, place,
            H: [e[12], e[13], e[14]].map(r6), x: [e[0] / n(0), e[1] / n(0), e[2] / n(0)].map(r6), y: [e[4] / n(4), e[5] / n(4), e[6] / n(4)].map(r6), z: [e[8] / n(8), e[9] / n(8), e[10] / n(8)].map(r6) });
        }
      }
      m.batAim = null; m.bodyGuard = true;
      return list;
    })()`);
    out.samples.push(...s);
    console.log(body || 'built-in', s.length, 'samples');
  } finally { c.close(); }
}
const path = new URL('../../tests/fixtures/rendered-bat.json', import.meta.url);
writeFileSync(path, JSON.stringify(out) + '\n');
console.log('wrote', path.pathname, out.samples.length, 'samples');
