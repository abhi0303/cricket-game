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
