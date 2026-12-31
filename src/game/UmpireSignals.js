// What the umpire at the bowler's end signals when a ball is dead, in order, and how long each signal takes.
// The match shows them on the umpire instead of text on the screen. Pure logic, no DOM or Three.js.

/** Seconds each signal is held, from the arm going up to it coming down. */
export const SIGNAL_DUR = {
  out: 2.1,       // finger raised
  notout: 1.6,    // a shake of the head
  four: 1.9,      // the arm waved across the chest
  six: 1.9,       // both arms raised
  wide: 1.6,      // both arms out level
  noball: 1.5,    // one arm out level
  bye: 1.6,       // an open hand raised high
  legbye: 1.7,    // the raised knee touched
  freehit: 1.7,   // a raised hand circled
};

/** The wait after an LBW shout before the umpire gives it: the fielders appeal first. */
export const APPEAL_WAIT = 1.3;
/** The shortest wait before a turned-down shout is answered when the ball goes dead well after the appeal. */
export const LATE_ANSWER = 0.35;

/**
 * The signals for a dead ball, in the order an umpire gives them: a no-ball first, then the decision on an
 * appeal (out, or not out for a turned-down LBW), then byes or leg byes, then a boundary, then the free hit.
 * r: the ball's result (DeliverySim.result()). A plain dot or runs off the bat need no signal.
 */
export function signalsFor(r, { appealDenied = false, freeHitNext = false } = {}) {
  const s = [];
  if (r.extra === 'noball') s.push('noball');
  if (r.dismissal) s.push('out');
  else {
    if (appealDenied) s.push('notout');
    if (r.extra === 'wide') s.push('wide');
    else if ((r.runs || r.boundary) && r.runType === 'bye') s.push('bye');
    else if ((r.runs || r.boundary) && r.runType === 'legbye') s.push('legbye');
    if (r.boundary === 6) s.push('six');
    else if (r.boundary === 4) s.push('four');
  }
  if (freeHitNext && r.extra === 'noball') s.push('freehit');
  return s;
}

/**
 * How long after the ball is dead the first signal starts: an LBW waits for the appeal, a boundary for the
 * ball to reach the rope on screen, a wicket for the stumps or the catch to be seen.
 */
export function signalLead(r) {
  if (r.dismissal?.type === 'lbw') return APPEAL_WAIT;
  if (r.boundary) return 0.9;
  if (r.dismissal) return 1.0;
  return 0.4;
}

/**
 * When the umpire answers an LBW shout, in seconds from the dead ball: one given out is the dead ball itself, so
 * he waits APPEAL_WAIT; one turned down was appealed `sinceAppeal` seconds ago, while the ball was still live.
 */
export function appealAnswerLead(given, sinceAppeal = 0) {
  return given ? APPEAL_WAIT : Math.max(LATE_ANSWER, APPEAL_WAIT - sinceAppeal);
}

/** Total length of a list of signals. */
export function signalsLength(list = []) {
  return list.reduce((s, k) => s + (SIGNAL_DUR[k] || 1.6), 0);
}

/**
 * Which signal is being given `t` seconds after the first one started: { signal, t } with t the time into it,
 * or null before the first and after the last (the umpire stands at ease).
 */
export function signalAt(list = [], t = 0) {
  if (!list.length || t < 0) return null;
  let at = 0;
  for (const k of list) {
    const d = SIGNAL_DUR[k] || 1.6;
    if (t < at + d) return { signal: k, t: t - at };
    at += d;
  }
  return null;
}
