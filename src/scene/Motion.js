// Small motion helpers for the batters: plain maths (no three.js), unit tested.

/** Turn an angle (rad) towards a target the short way round, eased with time constant tau (frame-rate independent). */
export function turnToward(cur, target, dt, tau) {
  if (!(dt > 0)) return cur;
  let d = target - cur;
  d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
  if (Math.abs(d) < 1e-5) return target;
  return cur + d * (1 - Math.exp(-dt / Math.max(1e-4, tau)));
}

/**
 * Clip time of a shot at `e` seconds after it was played. Up to contact the clip runs at `rate` (set so the bat reaches
 * the ball when the sim has it meet the ball: very fast for a late shot, slow for an early one). After contact it
 * moves to a natural pace (`pace`, clamped from the rate into [lo, hi]) over `ease` seconds of clip time, so a
 * stroke played late doesn't race through its follow-through and recovery, nor an early one crawl through them.
 * Continuous and never running backwards; for e <= contact it is exactly e * rate.
 */
export function shotClipTime(e, rate, contactT, { lo = 0.9, hi = 1.5, ease = 0.25 } = {}) {
  const ct = e * rate;
  if (ct <= contactT) return ct;
  const pace = Math.min(hi, Math.max(lo, rate));
  const e0 = contactT / rate;                   // when contact was
  const de = e - e0;
  // the rate goes from `rate` to `pace` linearly over a stretch of real time that covers `ease` of clip time
  const T = (2 * ease) / (rate + pace);
  if (de < T) return contactT + rate * de + (pace - rate) * de * de / (2 * T);
  return contactT + ease + pace * (de - T);
}

/**
 * Clip time of a re-timed stroke (P3C, the physical launch's swings: SwingTiming.planTiming builds R) at `e` seconds
 * after it was played. The clip's own poses in their own order, only played at another speed: the bat's middle moves
 * along the clip's path (R.s: its length so far, root units, every R.step of clip time) at a speed that grows from
 * alpha * vc to vc, reached at contact (clip time R.tauC, at e = R.T; a smoothstep, so it is at its most there), after
 * a hold at the start of the clip (R.hold s) when the shot was played early, or from clip time R.tau0 (length R.s0)
 * when it was played late (a shorter backswing); then falls away through the follow-through (from vc to vend over
 * R.F s, as (1 - u)^(p+1)) to clip time R.tauF, and on at R.pace. Continuous, never running backwards.
 */
export function retimedClipTime(R, e) {
  if (e <= R.hold) return R.tau0;
  if (e <= R.T) {
    const u = (e - R.hold) / R.Tsw, u3 = u * u * u;
    return tauAtLength(R, R.s0 + R.Tsw * R.vc * (R.alpha * u + (1 - R.alpha) * (u3 - u3 * u / 2)));
  }
  const de = e - R.T;
  if (de <= R.F) {
    const u = de / R.F, q = R.p + 1;
    return tauAtLength(R, R.sC + R.F * (R.vend * u + (R.vc - R.vend) * (1 - Math.pow(1 - u, q)) / q));
  }
  return R.tauF + R.pace * (de - R.F);
}

/**
 * The clock a re-timed stroke's aim keeps (SwingAim.aimBat's ta: the aim comes on and goes off as a Gaussian in it)
 * at `e` seconds after the stroke was played: the clip time the legacy swing would show (shotClipTime, at the rate
 * that brings its contact key to contact) for a swing of the re-timed one's length, counted from the end of its hold.
 * At contact it reads R.tauC, as the clip does. The re-timed clip rushes through the poses either side of contact
 * (the bat's middle moves little per clip second there), so on the clip's own clock the aim left the bat within a few
 * milliseconds of contact and the bat, going back to its unaimed path, caught up with the ball again (P3C-4); on this
 * clock it comes and goes at the legacy swing's pace.
 */
export function retimedAimTime(R, e) { return shotClipTime(e - R.hold, R.tauC / R.Tsw, R.tauC); }
/** The clip time at which the bat's middle has come `len` along R's path (R.s, increasing), linear between samples. */
export function tauAtLength(R, len) {
  const s = R.s, n = s.length;
  if (len <= s[0]) return 0;
  if (len >= s[n - 1]) return (n - 1) * R.step;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= len) lo = m; else hi = m; }
  return (lo + (len - s[lo]) / (s[hi] - s[lo])) * R.step;
}
