import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIPS, getClip, emptyPose, CONTACT_T, SWEET, DEFENCE_AIM, ATTACK_AIM, BEATEN_OF } from '../src/scene/Animations.js';
import { aimBat, aimApplies, window01, layBack } from '../src/game/SwingAim.js';

// ------------------------------------------------------------------ the code as it was before P1 (PlayerModel.aimBat,
// commit 8c00b32), kept verbatim apart from `this.batAim` becoming the argument `a`, to show the move changed nothing.
const smoothOld = u => u * u * (3 - 2 * u);
const clamp01Old = u => Math.min(1, Math.max(0, u));
const window01Old = (t, [a, b, c, d]) => smoothOld(clamp01Old((t - a) / (b - a))) * (1 - smoothOld(clamp01Old((t - c) / (d - c))));
function layBackOld(bat, k, { tilt, up }) {
  const { H, T, F } = bat;
  const L = Math.hypot(H[0] - T[0], H[1] - T[1], H[2] - T[2]) || 1;
  const u = [(H[0] - T[0]) / L, (H[1] - T[1]) / L, (H[2] - T[2]) / L];
  const P = [H[0] - u[0] * SWEET, H[1] - u[1] * SWEET, H[2] - u[2] * SWEET];
  const a = k * tilt * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const rot = v => [v[0] * c + v[1] * s, v[1] * c - v[0] * s, v[2]];
  for (const Q of [H, T]) { const r = rot([Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]]); for (let i = 0; i < 3; i++) Q[i] = P[i] + r[i]; }
  const f = rot(F), u2 = rot(u), sh = k * up;
  for (let i = 0; i < 3; i++) { F[i] = f[i]; H[i] -= u2[i] * sh; T[i] -= u2[i] * sh; }
}
function aimBatOld(a, p, t, name = a.clip) {
  if (!p.bat) return;
  const def = DEFENCE_AIM[a.clip], atk = ATTACK_AIM[name];
  const after = name !== a.clip;
  const g = after ? 0 : def ? window01Old(t, def.hold) : Math.exp(-0.5 * ((t - a.t) / a.sigma) ** 2);
  if (def && a.high) {
    const k = a.high * g;
    layBackOld(p.bat, k, def.high);
    const e = a.high * window01Old(t, [0.02, 0.1, def.hold[2], def.hold[3]]);
    if (p.poleR) p.poleR = [p.poleR[0] * (1 - e), p.poleR[1] * (1 - e) - 0.2 * e, p.poleR[2] * (1 - e) + e];
  }
  let dx = a.d[0] * g, dy = a.d[1] * g, dz = a.d[2] * g;
  if (a.miss && t > a.missT && !after) {
    const k = Math.min(1, (t - a.missT) / 0.05) * Math.exp(-0.5 * ((t - a.t) / (a.sigma * 1.6)) ** 2);
    dx += a.miss[0] * k; dy += a.miss[1] * k; dz += a.miss[2] * k;
  }
  for (const k of ['H', 'T']) { p.bat[k][0] += dx; p.bat[k][1] += dy; p.bat[k][2] += dz; }
  const wide = Math.max(0, Math.abs(dz) - 0.35) * Math.sign(dz);
  if (def) {
    const lim = v => Math.max(-def.max, Math.min(def.max, v));
    p.root[0] += dx * def.body[0]; p.root[1] += Math.max(-0.07, Math.min(0.03, dy * 0.45)); p.root[2] += lim(dz * def.body[1]);
    if (p.legIK > 0.001) {
      for (const [side, f] of Object.entries(def.feet)) {
        const ft = p['ft' + side];
        if (!ft) continue;
        const w = window01Old(t, [...f.in, ...f.out]);
        const fix = side === def.dodge && a.footFix ? a.footFix : [0, 0];
        ft[0] += (lim(a.d[0] * f.x) + fix[0]) * w;
        ft[1] += (lim(a.d[2] * f.z) + fix[1]) * w;
        if (a.high) ft[3] = Math.max(ft[3], a.high * def.high.toes * w);
      }
    }
  } else if (atk?.window) {
    const lim = v => Math.max(-atk.max, Math.min(atk.max, v));
    const wb = window01Old(t, atk.window), wd = a.d[2], wideD = Math.max(0, Math.abs(wd) - 0.35) * Math.sign(wd);
    p.root[0] += a.d[0] * atk.body[0] * wb; p.root[1] += Math.min(0.03, dy * 0.45); p.root[2] += (wd * atk.body[1] + wideD * 0.5) * wb;
    if (p.legIK > 0.001) {
      for (const [side, f] of Object.entries(atk.feet)) {
        const ft = p['ft' + side];
        if (!ft) continue;
        const w = window01Old(t, [...f.in, ...f.out]);
        ft[0] += lim(a.d[0] * f.x) * w;
        ft[1] += lim(a.d[2] * f.z) * w;
      }
    }
  } else {
    p.root[0] += dx * 0.35; p.root[1] += Math.min(0.03, dy * 0.45); p.root[2] += dz * 0.3 + wide * 0.5;
  }
  p.torso[0] -= dy * 28;
}

const shotClips = Object.keys(CLIPS).filter(k => k.startsWith('shot_'));
const beatenClips = [...new Set(Object.values(BEATEN_OF))];
const AIMS = [
  { d: [0, 0, 0] },
  { d: [0.1, -0.1, 0.15] },
  { d: [-0.06, 0.14, -0.22] },
  { d: [0.18, 0.05, 0.45] },
  { d: [-0.2, -0.12, -0.6] },
  { d: [0.05, -0.04, 0.1], miss: [0, 0.13, -0.12], missT: 0.18 },
  { d: [0.04, 0.2, 0.05], high: 0.7, footFix: [0.03, -0.05] },
  { d: [0.02, 0.3, -0.1], high: 1, footFix: [-0.02, 0.04] },
];

test('SwingAim.aimBat steers every shot clip exactly as PlayerModel.aimBat did (old vs new, whole pose)', () => {
  let n = 0;
  for (const clip of [...shotClips, ...beatenClips]) {
    const stroke = beatenClips.includes(clip) ? Object.keys(BEATEN_OF).find(k => BEATEN_OF[k] === clip) : clip;
    const c = getClip(clip);
    for (const a0 of AIMS) {
      if (a0.high && !DEFENCE_AIM[stroke]?.high) continue;   // the game only sets `high` on a block that has one
      const aim = { clip: stroke, t: CONTACT_T, sigma: 0.085, miss: null, missT: 0, ...a0 };
      for (let t = 0; t <= c.dur + 1e-9; t += 0.01) {
        const pOld = emptyPose(), pNew = emptyPose();
        c.sample(t, pOld); c.sample(t, pNew);
        if (!aimApplies(aim, clip)) continue;
        aimBatOld(aim, pOld, t, clip);
        aimBat(aim, pNew, t, clip);
        assert.deepEqual(pNew, pOld, `${clip} t ${t.toFixed(2)} aim ${JSON.stringify(a0)}`);
        n++;
      }
    }
  }
  assert.ok(n > 5000, `enough poses compared (${n})`);
});

test('the aim applies to its stroke and the beaten clip after it, nothing else', () => {
  for (const clip of shotClips) {
    const aim = { clip, d: [0, 0, 0], t: CONTACT_T, sigma: 0.085 };
    assert.ok(aimApplies(aim, clip), clip);
    const beaten = ATTACK_AIM[clip]?.beaten;
    if (beaten) assert.ok(aimApplies(aim, beaten), `${clip} -> ${beaten}`);
    assert.ok(!aimApplies(aim, 'stance') && !aimApplies(null, clip));
  }
});

test('the helpers are the ones PlayerModel used', () => {
  for (const w of [[0.02, 0.1, 0.4, 0.6], [0, 0.05, 0.2, 0.3]]) for (let t = -0.1; t < 0.8; t += 0.013) assert.equal(window01(t, w), window01Old(t, w));
  const b1 = { H: [0.3, 1.2, 0.1], T: [0.5, 0.4, 0.2], F: [0.1, 0.2, 0.9] }, b2 = structuredClone(b1);
  layBack(b1, 0.6, { tilt: 30, up: 0.12 }); layBackOld(b2, 0.6, { tilt: 30, up: 0.12 });
  assert.deepEqual(b1, b2);
});
