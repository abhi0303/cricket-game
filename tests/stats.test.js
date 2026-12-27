import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchEngine } from '../src/game/MatchEngine.js';
import { generateCpuTeam, createDefaultUserTeam } from '../src/game/TeamManager.js';
import { simulateMatchHeadless } from '../src/game/MatchSim.js';
import { createInnings, setBowler, applyBall } from '../src/game/CricketRules.js';
import { partnerships, wagonWheel, zoneOf, shotAngle, ZONES } from '../src/game/Stats.js';
import { RNG } from '../src/utils/Random.js';

function playedMatch(seed, overs = 10) {
  const rng = new RNG(seed);
  const a = createDefaultUserTeam(rng), b = generateCpuTeam(rng, { difficulty: 'normal' });
  const m = new MatchEngine({ teams: [a, b], config: { overs, difficulty: 'normal' }, toss: { winner: a.id, decision: 'bat' } });
  simulateMatchHeadless(m, rng);
  return m;
}

test('partnerships add up to the innings: every run, legal ball and wicket in one stand', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const m = playedMatch(seed * 17);
    for (const inn of m.state.innings) {
      const list = partnerships(inn);
      assert.equal(list.reduce((s, p) => s + p.total, 0), inn.runs, 'runs');
      assert.equal(list.reduce((s, p) => s + p.legalBalls, 0), inn.legalBalls, 'balls');
      assert.equal(list.filter(p => !p.unbroken).length, inn.wickets, 'one broken stand per wicket');
      // each stand's batters' runs are their runs off the bat in it; across the innings they make each score
      const byBatter = {};
      for (const p of list) {
        assert.equal(p.batters[0] !== p.batters[1], true);
        assert.equal(p.batters.reduce((s, id) => s + p.runs[id], 0) + p.extras, p.total, 'bat runs + extras = total');
        for (const id of p.batters) byBatter[id] = (byBatter[id] || 0) + p.runs[id];
      }
      for (const [id, s] of Object.entries(inn.batters)) if (s.status !== 'yet') assert.equal(byBatter[id] || 0, s.runs, `runs of ${id}`);
    }
  }
});

test('partnerships follow the batting order through the wickets', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  const inn = createInnings({ number: 1, battingTeam: 'X', bowlingTeam: 'Y', battingOrder: order, maxOvers: 5 });
  setBowler(inn, 'bw');
  applyBall(inn, { runs: 4, boundary: 4, wagon: { x: 30, z: -40 } });          // a: 4
  applyBall(inn, { runs: 1, wagon: { x: -20, z: 0 } });                          // a: 1, strike to b
  applyBall(inn, { runs: 2, runType: 'legbye' });                                // extras, b stays on strike
  applyBall(inn, { dismissal: { type: 'bowled', batter: 'b' } });                // b out, c in
  applyBall(inn, { runs: 6, boundary: 6, wagon: { x: -5, z: -70 } });           // c: 6
  const list = partnerships(inn);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0].batters, ['a', 'b']);
  assert.deepEqual(list[0].runs, { a: 5, b: 0 });
  assert.deepEqual(list[0].balls, { a: 2, b: 2 });
  assert.equal(list[0].total, 7);
  assert.equal(list[0].extras, 2);
  assert.equal(list[0].unbroken, false);
  assert.deepEqual(list[1].batters, ['a', 'c']);
  assert.deepEqual(list[1].runs, { a: 0, c: 6 });
  assert.equal(list[1].unbroken, true);
});

test('a ball log from before the wagon wheel still gives partnerships (runs off the bat from the label)', () => {
  const inn = createInnings({ number: 1, battingTeam: 'X', bowlingTeam: 'Y', battingOrder: ['a', 'b', 'c'], maxOvers: 5 });
  setBowler(inn, 'bw');
  applyBall(inn, { runs: 2 });
  applyBall(inn, { runs: 1, runType: 'bye' });
  for (const e of inn.ballLog) { delete e.bat; delete e.wg; }
  const [p] = partnerships(inn);
  assert.equal(p.runs.a, 2);
  assert.equal(p.extras, 1);
});

test('wagon wheel areas: straight, square and behind on both sides', () => {
  assert.equal(zoneOf(0.5, -60).id, 'mid-off');
  assert.equal(zoneOf(-0.5, -60).id, 'mid-on');
  assert.equal(zoneOf(50, -30).id, 'cover');
  assert.equal(zoneOf(55, 20).id, 'point');
  assert.equal(zoneOf(20, 60).id, 'third-man');
  assert.equal(zoneOf(-20, 60).id, 'fine-leg');
  assert.equal(zoneOf(-55, 20).id, 'square-leg');
  assert.equal(zoneOf(-50, -30).id, 'mid-wicket');
  assert.ok(Math.abs(shotAngle(10, 10.06) - 90) < 1e-9, 'square on the off side is 90°');
  assert.equal(ZONES.length, 8);
});

test('wagon wheel: every run off the bat in a played match has a direction, split by batter', () => {
  const m = playedMatch(99, 10);
  for (const inn of m.state.innings) {
    const all = wagonWheel(inn);
    const batRuns = Object.values(inn.batters).reduce((s, b) => s + b.runs, 0);
    assert.equal(all.runs, batRuns, 'all the runs off the bat are on the wheel');
    assert.equal(Object.values(all.zones).reduce((s, n) => s + n, 0), all.runs, 'areas add up');
    for (const s of all.shots) assert.ok(Math.hypot(s.x, s.z) < 80 && s.runs > 0);
    for (const [id, b] of Object.entries(inn.batters)) {
      if (b.status === 'yet') continue;
      assert.equal(wagonWheel(inn, id).runs, b.runs, `${id}'s wheel`);
    }
    // boundaries reach the rope
    for (const s of all.shots.filter(x => x.runs >= 4)) assert.ok(Math.hypot(s.x, s.z) > 55, `boundary at ${Math.hypot(s.x, s.z).toFixed(1)} m`);
  }
});
