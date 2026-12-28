// Between-ball presentation: when the field is changed and what's shown (Presentation.js), and that the fields it
// sets stay within the fielding restrictions (FieldPlacements.js, BowlingAI.chooseFieldChange).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchEngine } from '../src/game/MatchEngine.js';
import { generateCpuTeam, createDefaultUserTeam } from '../src/game/TeamManager.js';
import { ensureBowler, fieldersFor, fieldLimitsFor } from '../src/game/MatchSim.js';
import { BreakPlanner, INTERACTIONS, FIELD_CHANGE_EVERY, pickVariant } from '../src/game/Presentation.js';
import { FIELD_PRESETS, FIELD_PRESET_IDS, fieldRestrictions, fieldSpots, tweakField, matchFielders, inCircle, angleOf } from '../src/game/FieldPlacements.js';
import { chooseFieldChange } from '../src/ai/BowlingAI.js';
import { PITCH } from '../src/game/BallPhysics.js';
import { RNG } from '../src/utils/Random.js';

function newMatch(seed = 1, overs = 20) {
  const rng = new RNG(seed);
  const a = createDefaultUserTeam(rng);
  const b = generateCpuTeam(rng, {});
  const m = new MatchEngine({ teams: [a, b], config: { overs, difficulty: 'normal' }, toss: { winner: a.id, decision: 'bat' } });
  return { m, rng };
}

/** Plan the next ball as the match controller does (the field is set when the plan says so). */
function planNext(m, planner, rng, opts = {}) {
  ensureBowler(m, rng);
  const p = planner.plan(m, { enabled: true, ...opts });
  if (p?.fieldChange) planner.fieldSet(m);
  return p;
}
const bowl = (m, ball = { runs: 0 }) => m.recordBall(ball);
const dismiss = m => ({ runs: 0, dismissal: { type: 'bowled', batter: m.innings.striker } });

test('the field changes after every three legal balls; wides and no-balls do not count', () => {
  const { m, rng } = newMatch(3);
  const planner = new BreakPlanner(new RNG(9));
  const first = planNext(m, planner, rng);
  assert.equal(first.kind, 'newOver');
  assert.ok(first.fieldChange, 'the field is set for the first ball');
  // legal, wide, legal, no-ball, legal: the change comes before the ball after the third legal one
  const seq = [{ runs: 1 }, { extra: 'wide', runs: 0 }, { runs: 0 }, { extra: 'noball', runs: 0 }, { runs: 2 }];
  const changes = [];
  for (const b of seq) {
    bowl(m, b);
    const p = planNext(m, planner, rng);
    changes.push(!!p.fieldChange);
  }
  assert.deepEqual(changes, [false, false, false, false, true]);
  assert.equal(m.innings.legalBalls, FIELD_CHANGE_EVERY);
  // and the count starts again from there
  bowl(m); assert.equal(planNext(m, planner, rng).fieldChange, false);
});

test('a wicket brings a new batter sequence and a new field; the count starts again', () => {
  const { m, rng } = newMatch(4);
  const planner = new BreakPlanner(new RNG(2));
  planNext(m, planner, rng);
  bowl(m); planNext(m, planner, rng);
  bowl(m); planNext(m, planner, rng);
  bowl(m, dismiss(m));                     // out on the third legal ball (when the field was due anyway)
  const p = planNext(m, planner, rng);
  assert.equal(p.kind, 'newBatter');
  assert.equal(p.featured, 'walkIn');
  assert.ok(p.fieldChange);
  bowl(m); assert.equal(planNext(m, planner, rng).fieldChange, false, 'not again straight after');
  bowl(m); assert.equal(planNext(m, planner, rng).fieldChange, false);
  bowl(m); assert.equal(planNext(m, planner, rng).kind, 'newOver', 'six legal balls: the end of the over comes first');
});

test('end of the over: its own sequence (with the field set), ahead of a field change; a new batter comes first', () => {
  const { m, rng } = newMatch(5);
  const planner = new BreakPlanner(new RNG(4));
  planNext(m, planner, rng);
  for (let i = 0; i < 5; i++) { bowl(m); planNext(m, planner, rng); }
  bowl(m);
  const p = planNext(m, planner, rng);
  assert.equal(p.kind, 'newOver');
  assert.equal(p.featured, 'over');
  assert.ok(p.fieldChange);
  // a wicket with the last ball of an over: the new batter is shown (the field is still set for the new over)
  for (let i = 0; i < 5; i++) { bowl(m); planNext(m, planner, rng); }
  bowl(m, dismiss(m));
  const q = planNext(m, planner, rng);
  assert.equal(q.kind, 'newBatter');
  assert.ok(q.newOver && q.fieldChange);
});

test('the same ball set up again is not planned twice', () => {
  const { m, rng } = newMatch(6);
  const planner = new BreakPlanner(new RNG(5));
  planNext(m, planner, rng);
  for (let i = 0; i < 3; i++) { bowl(m); planNext(m, planner, rng); }
  bowl(m, dismiss(m));
  const p = planNext(m, planner, rng);
  assert.equal(p.kind, 'newBatter');
  const again = planNext(m, planner, rng);
  assert.equal(again.kind, null);
  assert.equal(again.fieldChange, false);
  assert.ok(again.again);
});

test('with cinematics off nothing is shown, but the field still changes on time', () => {
  const { m, rng } = newMatch(7);
  const planner = new BreakPlanner(new RNG(6));
  const off = { enabled: false };
  assert.equal(planNext(m, planner, rng, off).kind, null);
  const changes = [];
  for (let i = 0; i < 6; i++) { bowl(m); const p = planNext(m, planner, rng, off); assert.equal(p.kind, null); changes.push(p.fieldChange); }
  assert.deepEqual(changes, [false, false, true, false, false, true]);
});

test('the last balls of a limited-overs innings carry straight on (no field change or moment)', () => {
  const { m, rng } = newMatch(8, 2);
  const planner = new BreakPlanner(new RNG(1));
  planNext(m, planner, rng);
  const kinds = [];
  for (let i = 0; i < 11; i++) { bowl(m); kinds.push(planNext(m, planner, rng)); }
  // balls 10, 11 and 12 of the innings (3 or fewer left): nothing but carry on
  for (const p of kinds.slice(-3)) { assert.equal(p.kind, null); assert.equal(p.fieldChange, false); }
});

test('a new innings starts the count again', () => {
  const { m, rng } = newMatch(9, 1);
  const planner = new BreakPlanner(new RNG(3));
  planNext(m, planner, rng);
  for (let i = 0; i < 6; i++) bowl(m);
  m.beginSecondInnings();
  const p = planNext(m, planner, rng);
  assert.equal(p.kind, 'newOver');
  assert.ok(p.fieldChange);
});

test('interactions: weighted 30/20/20/15/15 and never the same twice running', () => {
  const planner = new BreakPlanner(new RNG(11));
  const counts = Object.fromEntries(Object.keys(INTERACTIONS).map(k => [k, 0]));
  for (let i = 0; i < 6000; i++) counts[planner.pickInteraction()]++;   // nothing recent: the base weights
  for (const [k, w] of Object.entries(INTERACTIONS)) assert.ok(Math.abs(counts[k] / 6000 - w / 100) < 0.025, `${k} ${counts[k]}`);
  // through the planner: consecutive breaks never repeat an interaction
  const { m, rng } = newMatch(12, 20);
  let last = null, shown = 0;
  planNext(m, planner, rng);
  for (let i = 0; i < 60 && m.phase === 'innings'; i++) {
    bowl(m, { runs: i % 4 === 0 ? 4 : 0, boundary: i % 4 === 0 ? 4 : 0 });
    const p = planNext(m, planner, rng, { lastResult: { runs: 0 } });
    if (p.interaction) { if (last) assert.notEqual(p.interaction, last); last = p.interaction; shown++; }
    if (p.kind === 'newOver') assert.equal(p.interaction, null, 'a new over is its own presentation');
  }
  assert.ok(shown > 5);
  const r = new RNG(1);
  for (let i = 0; i < 50; i++) { const a = pickVariant(r, ['a', 'b', 'c'], 'b'); assert.notEqual(a, 'b'); }
});

// ---------------------------------------------------------------- fields
const behindSquareLeg = s => s.x < -0.5 && s.z > PITCH.popping;
function checkLimits(spots, R, what) {
  const out = spots.filter(s => !inCircle(s)).length;
  assert.ok(out <= R.maxOut, `${what}: ${out} outside the circle (max ${R.maxOut})`);
  assert.ok(spots.filter(s => s.x < 0).length <= R.maxLeg, `${what}: too many on the leg side`);
  assert.ok(spots.filter(behindSquareLeg).length <= R.maxBehindLeg, `${what}: too many behind square on the leg side`);
  assert.equal(spots.length, 9);
}

test('every preset, in every phase, keeps to the fielding restrictions', () => {
  const phases = [
    fieldRestrictions({ overs: 20, over: 0 }), fieldRestrictions({ overs: 20, over: 10 }), fieldRestrictions({ overs: 50, over: 5 }),
    fieldRestrictions({ overs: 50, over: 20 }), fieldRestrictions({ overs: 50, over: 45 }), fieldRestrictions({ test: true }),
  ];
  assert.equal(phases[0].maxOut, 2); assert.ok(phases[0].powerplay);
  assert.equal(phases[1].maxOut, 5); assert.ok(!phases[1].powerplay);
  assert.equal(phases[3].maxOut, 4); assert.equal(phases[4].maxOut, 5);
  for (const R of phases) for (const id of FIELD_PRESET_IDS) checkLimits(fieldSpots(id, R), R, `${id} (max out ${R.maxOut})`);
  assert.ok(FIELD_PRESETS.offside && FIELD_PRESETS.legside, 'off-side attacking and leg-side defensive fields exist');
});

test('field adjustments move a few fielders a few metres, within the restrictions', () => {
  const rng = new RNG(21);
  for (const id of FIELD_PRESET_IDS) {
    for (const R of [fieldRestrictions({ overs: 20, over: 2 }), fieldRestrictions({ overs: 20, over: 14 })]) {
      const base = fieldSpots(id, R);
      const t = tweakField(base, rng, { count: 3, bigMove: true, limits: R });
      checkLimits(t, R, `tweaked ${id}`);
      const moved = t.map((s, i) => Math.hypot(s.x - base[i].x, s.z - base[i].z)).filter(d => d > 0.3);
      assert.ok(moved.length <= 5, `${id}: ${moved.length} moved`);
      for (const s of t) assert.equal(Math.sign(angleOf(s)) || 1, Math.sign(angleOf(base[t.indexOf(s)])) || 1, 'stays on its side');
    }
  }
});

test('fielders are matched to a new field with as little walking as possible', () => {
  const { m, rng } = newMatch(31);
  const bowler = ensureBowler(m, rng);
  const { outfield } = fieldersFor(m, bowler);
  const R = fieldLimitsFor(m);
  const spots = fieldSpots('balanced', R);
  const first = matchFielders(spots, outfield, new Map());
  assert.equal(new Set(first.map(f => f.player.id)).size, 9);
  // the same field again: everyone stays where he is
  const from = new Map(first.map(f => [f.player.id, f.spot]));
  const again = matchFielders(spots, outfield, from);
  for (const f of again) assert.equal(f.spot, from.get(f.player.id));
  // a different field: less walking in all than the preset's own order
  const next = fieldSpots('legside', R);
  const walk = field => field.reduce((s, f) => { const p = from.get(f.player.id); return s + Math.hypot(p.x - f.spot.x, p.z - f.spot.z); }, 0);
  const naive = outfield.slice(0, 9).map((p, i) => ({ player: p, spot: next[i] }));
  assert.ok(walk(matchFielders(next, outfield, from)) <= walk(naive) + 1e-6);
});

test("the captain's field suits the bowler and the team's approach", () => {
  const rng = new RNG(41);
  const pace = { bowlingType: 'fast' }, spin = { bowlingType: 'off-spin' };
  for (let i = 0; i < 200; i++) {
    const a = chooseFieldChange({ bowler: pace, situation: { phaseOfInnings: 'middle' }, strategy: 'attacking', rng });
    assert.ok(['attacking', 'offside'].includes(a), a);
    const d = chooseFieldChange({ bowler: pace, situation: { phaseOfInnings: 'death' }, strategy: 'defensive', rng });
    assert.ok(['defensive', 'legside', 'death'].includes(d), d);
    const s = chooseFieldChange({ bowler: spin, situation: { phaseOfInnings: 'middle' }, rng, test: true });
    assert.ok(FIELD_PRESETS[s], s);
    assert.ok(!['attacking', 'offside'].includes(s), 'no seam field for a spinner');
  }
});
