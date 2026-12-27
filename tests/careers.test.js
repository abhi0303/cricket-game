import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nationalTeams, loadTeams, pickOpponent, kitsClash, cleanTeam } from '../src/game/League.js';
import { NATIONAL_CODES } from '../src/game/NationalTeams.js';
import { validatePlayingXI, validateSquad, createDefaultUserTeam, newBlankPlayer, MAX_SQUAD } from '../src/game/TeamManager.js';
import { MatchEngine, bowlersNeeded } from '../src/game/MatchEngine.js';
import { simulateMatchHeadless, simulateBallHeadless } from '../src/game/MatchSim.js';
import { maxOversPerBowler, BALLS_PER_OVER } from '../src/game/CricketRules.js';
import { canBowl, normalizePlayer } from '../src/game/PlayerAttributes.js';
import {
  applyMatch, emptyCareers, careerLine, formatOf, matchLines, batAverage, economy, highScore,
} from '../src/game/CareerStats.js';
import { RNG } from '../src/utils/Random.js';

const byName = (team, name) => team.players.find(p => p.name === name);

test('seven national squads of 15, with real names and legal XIs', () => {
  const teams = nationalTeams();
  assert.deepEqual(teams.map(t => t.name), ['India', 'Australia', 'New Zealand', 'South Africa', 'England', 'Pakistan', 'Sri Lanka']);
  assert.deepEqual(teams.map(t => t.national), NATIONAL_CODES);
  const ids = new Set();
  for (const t of teams) {
    assert.equal(t.players.length, 15, t.name);
    const sq = validateSquad(t.players);
    assert.equal(sq.ok, true, `${t.name}: ${JSON.stringify(sq.errors)}`);
    const v = validatePlayingXI(t.players, t.xi);
    assert.equal(v.ok, true, `${t.name}: ${JSON.stringify(v.errors)}`);
    assert.ok(v.counts.bowlers >= 5, `${t.name} has five bowling options`);
    assert.deepEqual([...t.battingOrder].sort(), [...t.xi].sort());
    assert.ok(t.captain && t.players.some(p => p.id === t.captain), `${t.name} has a captain`);
    assert.ok(!kitsClash(t.primary, t.alt.primary), `${t.name}'s change kit differs`);
    for (const p of t.players) {
      assert.ok(!ids.has(p.id), `unique id ${p.id}`);
      ids.add(p.id);
      assert.ok(p.name.length <= 24);
      assert.deepEqual(normalizePlayer(p), p, `${p.name} is already normalised`);
    }
  }
  const [ind, aus, , , eng] = teams;
  for (const n of ['Rohit Sharma', 'Virat Kohli', 'Shubman Gill', 'Jasprit Bumrah', 'KL Rahul']) assert.ok(byName(ind, n), n);
  assert.equal(byName(ind, 'KL Rahul').role, 'wicketkeeper');
  assert.equal(byName(ind, 'Jasprit Bumrah').bowlingType, 'fast');
  assert.equal(byName(aus, 'Adam Zampa').bowlingType, 'leg-spin');
  assert.equal(byName(eng, 'Joe Root').bowlingType, 'off-spin');   // a part-timer
  assert.equal(byName(ind, 'Shubman Gill').id, 'ind-shubman-gill');
  // The same data every time: ids and ratings are stable, so careers stay attached.
  assert.deepEqual(nationalTeams()[0].players, ind.players);
});

test('national bowlers bowl at about their real pace', async () => {
  const { bowlerKph } = await import('../src/game/PlayerAttributes.js');
  const [ind, , , sa] = nationalTeams();
  assert.ok(Math.abs(bowlerKph(byName(ind, 'Jasprit Bumrah')) - 142) < 1.5);
  assert.ok(Math.abs(bowlerKph(byName(sa, 'Anrich Nortje')) - 148) < 1.5);
  assert.ok(Math.abs(bowlerKph(byName(ind, 'Kuldeep Yadav')) - 84) < 1.5);
});

test('loading teams: the old single team becomes your club, the nationals are added, edits are kept', () => {
  const club = createDefaultUserTeam(new RNG(4));
  const fresh = loadTeams(null, club);
  assert.equal(fresh.length, 8);
  assert.equal(fresh[0].id, club.id);
  assert.equal(fresh[0].national, undefined);
  assert.equal(fresh[0].isUser, undefined);
  // A save with a renamed player and an extra one; one national team missing from it.
  const saved = JSON.parse(JSON.stringify(fresh)).filter(t => t.national !== 'SL');
  const ind = saved.find(t => t.national === 'IND');
  ind.players.find(p => p.id === 'ind-virat-kohli').name = 'King Kohli';
  ind.players.push(newBlankPlayer(ind.players, new RNG(2)));
  const again = loadTeams(saved, null);
  assert.equal(again.length, 8);
  const ind2 = again.find(t => t.national === 'IND');
  assert.equal(ind2.players.find(p => p.id === 'ind-virat-kohli').name, 'King Kohli');
  assert.equal(ind2.players.length, 16);
  assert.ok(again.some(t => t.national === 'SL'));
  // No club in the save: a new one is made, first in the list.
  const noClub = loadTeams(saved.filter(t => t.national), null, new RNG(1));
  assert.equal(noClub[0].national, undefined);
});

test('a cleaned team drops XI players who have left the squad', () => {
  const ind = nationalTeams()[0];
  const t = cleanTeam({ ...ind, players: ind.players.filter(p => p.id !== 'ind-virat-kohli') });
  assert.equal(t.xi.length, 10);
  assert.ok(!t.battingOrder.includes('ind-virat-kohli'));
});

test('the opponent is never your own team and wears a kit that stands apart', () => {
  const teams = loadTeams(null, createDefaultUserTeam(new RNG(3)));
  for (const mine of teams) {
    for (let i = 0; i < 12; i++) {
      const opp = pickOpponent(teams, mine, 'random', new RNG(i * 7 + 1));
      assert.notEqual(opp.id, mine.id);
      assert.ok(!kitsClash(opp.primary, mine.primary), `${mine.name} v ${opp.name}`);
      assert.equal(validatePlayingXI(opp.players, opp.xi).ok, true);
    }
    const other = teams.find(t => t.id !== mine.id);
    assert.equal(pickOpponent(teams, mine, other.id).id, other.id);
    assert.notEqual(pickOpponent(teams, mine, mine.id).id, mine.id);   // can't choose yourself
  }
});

function play(a, b, config, seed) {
  const rng = new RNG(seed);
  const m = new MatchEngine({ teams: [{ ...a, isUser: true }, { ...b, isUser: false }], config: { difficulty: 'normal', ...config }, toss: { winner: a.id, decision: 'bat' } });
  return { m, rng };
}

test('career stats are added once, for both teams, only when the match is complete', () => {
  const [ind, aus] = nationalTeams();
  const { m, rng } = play(ind, aus, { overs: 5 }, 11);
  const careers = emptyCareers();
  for (let i = 0; i < 9; i++) simulateBallHeadless(m, rng);
  assert.equal(applyMatch(careers, m.toJSON()), false, 'nothing is added mid-match');
  assert.deepEqual(careers.players, {});
  simulateMatchHeadless(m, rng);
  assert.equal(m.phase, 'complete');
  assert.equal(applyMatch(careers, m.state), true);
  assert.equal(applyMatch(careers, m.state), false, 'the same match is not counted twice');
  assert.equal(applyMatch(careers, m.toJSON()), false, 'nor its saved copy');

  // Every player in both XIs has one match in "Others" (5 overs) and nothing elsewhere.
  for (const t of m.state.teams) for (const p of t.players) {
    assert.equal(careerLine(careers, p.id, 'other').m, 1, p.name);
    assert.equal(careerLine(careers, p.id, 't20').m, 0);
    assert.equal(careerLine(careers, p.id, 'all').m, 1);
  }
  // The careers add up to the scorecards.
  for (const inn of m.state.innings) {
    const bat = m.team(inn.battingTeam).players, bowl = m.team(inn.bowlingTeam).players;
    const runs = bat.reduce((s, p) => s + careerLine(careers, p.id, 'other').runs, 0);
    const extras = Object.values(inn.extras).reduce((s, x) => s + x, 0);
    assert.equal(runs, inn.runs - extras);
    const wkts = bowl.reduce((s, p) => s + careerLine(careers, p.id, 'other').wkts, 0);
    assert.equal(wkts, Object.values(inn.bowlers).reduce((s, b) => s + b.wickets, 0));
    const balls = bowl.reduce((s, p) => s + careerLine(careers, p.id, 'other').bBalls, 0);
    assert.equal(balls, inn.legalBalls);
    const inns = bat.reduce((s, p) => s + careerLine(careers, p.id, 'other').inn, 0);
    assert.equal(inns, Object.values(inn.batters).filter(b => b.status !== 'yet').length);
  }
  const caught = m.state.innings.flatMap(i => Object.values(i.batters)).filter(b => b.out?.type === 'caught').length;
  const ct = m.state.teams.flatMap(t => t.players).reduce((s, p) => s + careerLine(careers, p.id, 'other').ct, 0);
  assert.equal(ct, caught);

  // A second match adds on, in its own format.
  const second = play(aus, ind, { overs: 20 }, 12);
  simulateMatchHeadless(second.m, second.rng);
  assert.equal(applyMatch(careers, second.m.state), true);
  const kohli = 'ind-virat-kohli';
  assert.equal(careerLine(careers, kohli, 't20').m, 1);
  assert.equal(careerLine(careers, kohli, 'other').m, 1);
  assert.equal(careerLine(careers, kohli, 'all').m, 2);
  assert.equal(careerLine(careers, kohli, 'all').runs, careerLine(careers, kohli, 't20').runs + careerLine(careers, kohli, 'other').runs);
});

test('formats: 20 overs is T20, 50 is ODI, Tests are Tests, 2/5/10 are Others', () => {
  assert.equal(formatOf({ format: 'limited', overs: 20 }), 't20');
  assert.equal(formatOf({ format: 'limited', overs: 50 }), 'odi');
  assert.equal(formatOf({ format: 'test', overs: 20 }), 'test');
  for (const overs of [2, 5, 10]) assert.equal(formatOf({ format: 'limited', overs }), 'other');
});

test('a 2-over and a 50-over match play out and count towards their formats', () => {
  const [, , nz, sa] = nationalTeams();
  const careers = emptyCareers();
  for (const [overs, fmt] of [[2, 'other'], [50, 'odi']]) {
    const { m, rng } = play(nz, sa, { overs }, 20 + overs);
    simulateMatchHeadless(m, rng);
    assert.equal(m.phase, 'complete');
    for (const inn of m.state.innings) assert.ok(inn.legalBalls <= overs * BALLS_PER_OVER);
    applyMatch(careers, m.state);
    assert.equal(careerLine(careers, nz.xi[0], fmt).m, 1);
  }
});

test('players the store does not know (released) are skipped; new players start at zero', () => {
  const [ind, aus] = nationalTeams();
  const { m, rng } = play(ind, aus, { overs: 2 }, 5);
  simulateMatchHeadless(m, rng);
  const careers = emptyCareers();
  const known = new Set([...ind.players, ...aus.players].map(p => p.id).filter(id => id !== 'ind-rohit-sharma'));
  applyMatch(careers, m.state, { known });
  assert.equal(careers.players['ind-rohit-sharma'], undefined);
  const rookie = newBlankPlayer(ind.players);
  const l = careerLine(careers, rookie.id, 'all');
  assert.equal(l.m + l.runs + l.wkts + l.inn, 0);
  assert.equal(batAverage(l), '-');
  assert.equal(economy(l), '-');
  assert.equal(highScore(l), '-');
});

test('best figures and high scores', () => {
  const state = {
    phase: 'complete', id: 'm1', config: { format: 'limited', overs: 20 },
    teams: [{ id: 'a', players: [{ id: 'x' }, { id: 'y' }] }, { id: 'b', players: [{ id: 'z' }] }],
    innings: [
      { batters: { x: { runs: 57, balls: 40, fours: 6, sixes: 2, status: 'batting' }, y: { runs: 0, balls: 3, fours: 0, sixes: 0, status: 'out', out: { type: 'caught', fielder: 'z' } } },
        bowlers: { z: { balls: 24, runs: 31, wickets: 1, maidens: 0 } } },
    ],
  };
  const careers = emptyCareers();
  applyMatch(careers, state);
  const x = careerLine(careers, 'x', 't20'), y = careerLine(careers, 'y', 't20'), z = careerLine(careers, 'z', 't20');
  assert.equal(highScore(x), '57*');
  assert.equal(x.f50, 1);
  assert.equal(x.no, 1);
  assert.equal(batAverage(x), '-');          // never out
  assert.equal(y.ducks, 1);
  assert.equal(z.ct, 1);
  assert.equal(`${z.bbW}/${z.bbR}`, '1/31');
  applyMatch(careers, { ...state, id: 'm2', innings: [{ batters: {}, bowlers: { z: { balls: 24, runs: 40, wickets: 3, maidens: 1 } } }] });
  const z2 = careerLine(careers, 'z', 't20');
  assert.equal(`${z2.bbW}/${z2.bbR}`, '3/40');
  assert.equal(z2.wkts, 4);
  assert.equal(z2.m, 2);
  assert.equal(matchLines(state).format, 't20');
});

test('an XI short of bowlers still gets through its overs: batters bowl part-time', () => {
  const [ind, aus] = nationalTeams();
  // India with seven batters, both keepers and only two bowlers.
  const xi = ['ind-rohit-sharma', 'ind-shubman-gill', 'ind-virat-kohli', 'ind-shreyas-iyer', 'ind-kl-rahul', 'ind-ruturaj-gaikwad',
    'ind-ishan-kishan', 'ind-ravindra-jadeja', 'ind-jasprit-bumrah', 'ind-nitish-kumar-reddy', 'ind-mohammed-siraj'];
  const batty = { ...ind, xi, battingOrder: xi };
  const v = validatePlayingXI(batty.players, xi);
  assert.equal(v.ok, true);
  for (const overs of [20, 50]) {
    const { m, rng } = play(batty, aus, { overs }, 33 + overs);
    const team = m.team(ind.id);
    assert.ok(team.players.filter(canBowl).length >= bowlersNeeded(m.config));
    assert.ok(!canBowl(m.keeper(ind.id)), 'the keeper does not bowl');
    simulateMatchHeadless(m, rng);
    assert.equal(m.phase, 'complete');
    const inn = m.state.innings.find(i => i.bowlingTeam === ind.id);
    const cap = maxOversPerBowler(overs);
    for (const b of Object.values(inn.bowlers)) assert.ok(b.balls <= cap * BALLS_PER_OVER);
  }
  // The saved team is untouched: the stand-ins only bowl in that match.
  assert.equal(ind.players.find(p => p.id === 'ind-virat-kohli').bowlingType, null);
});

test('a squad can grow to 20 with new players', () => {
  const t = nationalTeams()[0];
  while (t.players.length < MAX_SQUAD) t.players.push(newBlankPlayer(t.players));
  assert.equal(validateSquad(t.players).ok, true, JSON.stringify(validateSquad(t.players).errors));
  t.players.push(newBlankPlayer(t.players));
  assert.equal(validateSquad(t.players).ok, false);
});
