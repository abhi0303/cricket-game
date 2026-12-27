// Innings statistics worked out from the ball log: partnerships and the wagon wheel (where each batter's runs went).
// Plain data, no DOM. Delivery frame: striker's stumps at z = +10.06, the bowler's end at -z, x > 0 the off side.

const STRIKER_STUMPS_Z = 10.06;

/**
 * Every partnership of an innings, in order: who batted together, what each made (and faced) and the total.
 * Returns [{ wicket, batters: [a, b], runs: {id: n}, balls: {id: n}, total, legalBalls, extras, unbroken }].
 * The pair comes from the batting order and the fall of wickets, so older ball logs work too.
 */
export function partnerships(inn) {
  if (!inn) return [];
  const order = inn.battingOrder || [];
  const out = [];
  let pair = [order[0], order[1]];
  let next = 2, fallen = 0;
  let cur = null;
  const open = () => {
    cur = { wicket: out.length + 1, batters: pair.slice(), runs: { [pair[0]]: 0, [pair[1]]: 0 }, balls: { [pair[0]]: 0, [pair[1]]: 0 }, total: 0, legalBalls: 0, extras: 0, unbroken: true };
    out.push(cur);
  };
  for (const e of inn.ballLog || []) {
    if (!cur) open();
    // runs off the bat: logged since the wagon wheel; older logs only had the label ("4", "2", "Nb+1", "2Lb" …)
    const bat = e.bat ?? (/^\d+$/.test(String(e.label)) ? e.runs : 0);
    cur.total += e.runs;
    cur.extras += e.runs - bat;
    if (e.legal) cur.legalBalls++;
    if (e.striker in cur.runs) {
      cur.runs[e.striker] += bat;
      if (e.extra !== 'wide') cur.balls[e.striker]++;
    }
    if (e.wicket) {
      const outId = inn.fallOfWickets?.[fallen++]?.batter;
      cur.unbroken = false;
      cur = null;
      const incoming = next < order.length ? order[next++] : null;
      pair = pair.map(id => (id === outId ? incoming : id));
      if (pair.some(id => id == null)) break;   // all out
    }
  }
  // A new pair that hasn't faced yet (or the openers before the first ball): shown at 0 while the innings goes on.
  if (!cur && !inn.complete && pair.every(id => id != null)) open();
  return out;
}

/** The eight scoring areas, clockwise from straight down the ground on the off side (angles in degrees, 0 = straight). */
export const ZONES = [
  { id: 'mid-off', label: 'Mid-off', from: 0, to: 45 },
  { id: 'cover', label: 'Cover', from: 45, to: 90 },
  { id: 'point', label: 'Point', from: 90, to: 135 },
  { id: 'third-man', label: 'Third man', from: 135, to: 180 },
  { id: 'fine-leg', label: 'Fine leg', from: -180, to: -135 },
  { id: 'square-leg', label: 'Square leg', from: -135, to: -90 },
  { id: 'mid-wicket', label: 'Mid-wicket', from: -90, to: -45 },
  { id: 'mid-on', label: 'Mid-on', from: -45, to: 0 },
];

/** Direction of a ground point from the striker's stumps: 0 = straight back past the bowler, +90 square on the off side. */
export function shotAngle(x, z) {
  return Math.atan2(x, STRIKER_STUMPS_Z - z) * 180 / Math.PI;
}

export function zoneOf(x, z) {
  const a = shotAngle(x, z);
  return ZONES.find(zn => a >= zn.from && a < zn.to) || ZONES[3];   // exactly 180: third man
}

/**
 * Scoring shots with a known direction for one batter (or the whole side when batterId is null):
 * [{ x, z, runs, batter }], plus the runs in each area and the total of those runs.
 */
export function wagonWheel(inn, batterId = null) {
  const shots = [];
  for (const e of inn?.ballLog || []) {
    if (!e.wg || !(e.bat > 0)) continue;
    if (batterId && e.striker !== batterId) continue;
    shots.push({ x: e.wg[0], z: e.wg[1], runs: e.bat, batter: e.striker });
  }
  const zones = Object.fromEntries(ZONES.map(zn => [zn.id, 0]));
  for (const s of shots) zones[zoneOf(s.x, s.z).id] += s.runs;
  return { shots, zones, runs: shots.reduce((t, s) => t + s.runs, 0) };
}
