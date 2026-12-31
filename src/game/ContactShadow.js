// BatContact in shadow mode: for every shot, where and when the ball would meet the bat (or a pad first) by continuous
// collision against the bat the game draws (BatSweep, with the view's own aim), recorded next to what the legacy sim
// decided. Nothing here feeds back: no RNG, no sim state, no outcome, no launch; MatchView calls it after the legacy
// events and only when the flag is on.
//
// The flag: ?batcontact=shadow (record predictions) or ?batcontact=sync (record; the swing drawn with the calibrated
// aim, ContactAim.planAim, so the bat meets the ball as the sim's outcome says at its contact time; and PlayerModel's
// guards held off round a predicted contact that falls outside their usual window, so the drawn bat is the one the
// ball met; see BatGuard.guardWeights). Anything else, or none, is legacy batting: nothing runs. ?debug=batcontact
// turns shadow on.
import { BatSweep, clipReach } from './BatSweep.js';
import { CLIPS } from '../scene/Animations.js';
import { BatContact, PathBall } from './BatContact.js';
import { planAim, CALIBRATED } from './ContactAim.js';

export { CONTACT_MODES, contactMode } from './ContactMode.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const r6 = v => Math.round(v * 1e6) / 1e6;

/** A plain copy of a BatContact result (they are reused). */
function snap(R) {
  return {
    hit: R.hit, t: R.hit ? R.t : null, zone: R.zone, edgeSide: R.edgeSide, upSide: R.hit ? R.upSide : null, grazing: R.grazing,
    ct: R.hit ? r6(R.ct) : null, hitClip: R.hit ? R.clip : null, vn: R.hit ? r6(R.vn) : null, speed: R.hit ? r6(R.speed) : null,
    p: R.hit ? R.p.map(r6) : null, n: R.hit ? R.n.map(r6) : null, local: R.hit ? R.local.map(r6) : null,
    guard: R.hit ? R.guard.map(r6) : null, synced: R.hit ? R.synced : null,
    pad: R.pad.hit ? { t: R.pad.t, side: R.pad.side, p: R.pad.p.map(r6) } : null, order: R.order,
    minDistance: r6(R.minDistance), window: R.window.map(r6), steps: R.steps,
  };
}

/**
 * How the legacy result and the prediction compare: contact (the ball meets the bat, whether or not a pad was met
 * first: the pads are boxes on our own shins, so a pad first is reported on its own and is not taken as a miss) and the
 * kind of contact (the middle or the face for a clean hit, any other zone for an edge).
 */
export function agreement(legacy, p) {
  const legacyContact = legacy.result === 'clean' || legacy.result === 'edge';
  const kind = !p.hit ? 'none' : p.zone === 'middle' || p.zone === 'face' ? 'clean' : 'edge';
  const want = legacyContact ? legacy.result : 'none';
  return { contact: legacyContact === !!p.hit, kind: kind === want, padFirst: p.order === 'pad', legacy: want + (legacy.edgeType ? '/' + legacy.edgeType : ''),
    physics: (p.hit ? p.zone + (p.edgeSide ? '/' + p.edgeSide : '') : 'none') + (p.order === 'pad' ? ' (pad first)' : '') };
}

export class ContactShadow {
  constructor({ mode = 'shadow', keep = 1000 } = {}) {
    this.mode = mode;
    this.keep = keep;
    this.sweep = new BatSweep();
    this.ball = new PathBall();
    this.contact = { model: new BatContact({ shape: 'model' }), builtin: new BatContact({ shape: 'builtin' }) };
    this.records = [];
    this.last = null;
    this.pending = null;
  }

  /**
   * At the shot's start: search the swing as it was aimed, up to the legacy contact (a planned shot's aim is final, so
   * all of it). spec: the BatSweep shot as drawn (a copy of its aim); path / tRelease: the delivery; tContact: the
   * legacy contact time; shape: the bat drawn ('model' or 'builtin'); planned: the aim will not change (CPU shots, a
   * leave). Returns what is known so far (hit, ct, clip, synced, order...) for a contact-window hold.
   */
  begin({ spec, path, tRelease, tContact, shape = 'model', planned = false, t1 = null }) {
    const end = Math.min(tRelease + path.duration, t1 ?? tContact + 0.25);
    this.ball.set(path, tRelease);
    this.sweep.setShot(spec);
    const C = this.contact[shape] || this.contact.model, t0 = now();
    const R = C.find(this.sweep, this.ball, spec.t0, planned ? end : Math.min(end, tContact));
    this.pending = { spec, path, tRelease, tContact, shape, planned, end, first: snap(R), ms: now() - t0 };
    return this.pending.first;
  }

  /**
   * At the legacy contact (or, for a leave, at once): the rest of the swing with the aim as settled (final: the spec
   * again, or null if it is unchanged), then the record next to the legacy result { result, edgeType, reason }.
   * Returns the record, and what the second search found (for a hold), or null if begin was not called.
   */
  settle({ final = null, legacy }) {
    const P = this.pending;
    if (!P) return null;
    this.pending = null;
    let res = P.first, phase = 1, ms = P.ms;
    if (!P.planned && !res.hit && P.end > P.tContact) {
      const spec = final || P.spec, t0 = now();
      this.ball.set(P.path, P.tRelease);
      this.sweep.setShot(spec);
      const R2 = snap((this.contact[P.shape] || this.contact.model).find(this.sweep, this.ball, P.tContact, P.end));
      ms += now() - t0; phase = 2;
      if (res.pad && (!R2.pad || res.pad.t < R2.pad.t)) { R2.pad = res.pad; R2.order = R2.hit ? (res.pad.t < R2.t ? 'pad' : 'bat') : 'pad'; }
      R2.steps += res.steps;
      res = R2;
    }
    const rec = { clip: P.spec.clip, rate: r6(P.spec.rate), t0: P.spec.t0, tContact: P.tContact, shape: P.shape, phase, ms: r6(ms), ...res,
      dt: res.hit ? r6(res.t - P.tContact) : null, legacy: { result: legacy.result, edgeType: legacy.edgeType || null, reason: legacy.reason || null } };
    if (rec.pad) rec.pad.dt = r6(rec.pad.t - P.tContact);
    rec.agree = agreement(legacy, rec);
    this.records.push(rec);
    if (this.records.length > this.keep) this.records.shift();
    this.last = { rec, spec: final || P.spec, path: P.path, tRelease: P.tRelease, shape: P.shape };
    return rec;
  }

  /**
   * Sync mode's calibrated aim (ContactAim.planAim) for the striker's shot as MatchView is about to aim it: spec, the
   * shot as BatSweep plays it (its aim null); outcome, the sim's; m, the striker (which bat is drawn). Returns
   * { local, along, twist, passes } for PlayerModel.aimShot, or null (a miss, a leave: the legacy aim).
   */
  planAim(spec, outcome, sim, tContact, m) {
    if (!spec || !sim?.plan || sim.tRelease == null) return null;
    const shot = { ...spec, aim: null };
    this.sweep.setShot(shot);
    const t0 = now();
    const plan = planAim({ sweep: this.sweep, shot, outcome, path: sim.plan.path, tRelease: sim.tRelease, tContact, shape: m?.bat?.children.length > 2 ? 'model' : 'builtin' });
    this.planMs = now() - t0;
    return plan ? { local: plan.local, along: plan.along, twist: plan.twist, passes: CALIBRATED.viewPasses } : null;
  }

  /**
   * Work out every stroke's reach (BatSweep.clipReach, a few ms a clip, once) ahead of the first shot, so no shot pays
   * for it. body: the worn body ('fielder') or null.
   */
  warm(body = 'fielder') {
    const t0 = now();
    for (const name of Object.keys(CLIPS)) if (name.startsWith('shot_') || name.startsWith('beaten')) clipReach(name, body);
    return now() - t0;
  }

  /** begin then settle at once (headless use: tests, the baseline harness). */
  predict({ spec, final = null, path, tRelease, tContact, legacy, shape = 'model', planned = false, t1 = null }) {
    this.begin({ spec, path, tRelease, tContact, shape, planned: planned || !final, t1 });
    return this.settle({ final, legacy });
  }

  /** Agreement statistics over the records kept. */
  stats(records = this.records) {
    const n = records.length, hits = records.filter(r => r.hit);
    const table = {};
    for (const r of records) { const k = `${r.agree.legacy} -> ${r.agree.physics}`; table[k] = (table[k] || 0) + 1; }
    const ms = records.map(r => r.ms).sort((a, b) => a - b);
    return {
      n,
      contactAgree: records.filter(r => r.agree.contact).length,
      kindAgree: records.filter(r => r.agree.kind).length,
      contacts: hits.length,
      synced: hits.filter(r => r.synced).length,
      padFirst: records.filter(r => r.order === 'pad').length,
      grazing: hits.filter(r => r.grazing).length,
      dt: hits.length ? { min: Math.min(...hits.map(r => r.dt)), max: Math.max(...hits.map(r => r.dt)) } : null,
      ms: ms.length ? { mean: r6(ms.reduce((a, b) => a + b, 0) / ms.length), p95: ms[Math.min(ms.length - 1, Math.floor(0.95 * ms.length))], max: ms[ms.length - 1] } : null,
      table,
    };
  }
}
