import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePlayingXI, validateSquad, autoSelectXI, generateSquad, canFormValidXI,
  defaultBattingOrder, generateCpuTeam, reconcileBattingOrder, MAX_SQUAD,
} from '../src/game/TeamManager.js';
import { normalizePlayer, slotCategory, canBowl } from '../src/game/PlayerAttributes.js';
import { RNG } from '../src/utils/Random.js';

let n = 0;
const mk = (role, battingStyle, bowlingType = null, extra = {}) => normalizePlayer({
  id: `p${++n}`, name: `Player ${n}`, number: n, role, battingStyle, bowlingType,
  batting: 60, timing: 60, aggression: 50, bowlAccuracy: 60, bowlSpeed: 60, bowlMovement: 60, bowlStamina: 60,
  fielding: 60, catching: 60, ...extra,
});

/** A squad of 15 whose first 11 entries form a sensible XI. */
function makeSquad() {
  n = 0;
  const s = {
    att1: mk('batsman', 'attacker'), att2: mk('batsman', 'attacker'),
    wk: mk('wicketkeeper', 'attacker'),
    def1: mk('batsman', 'defensive'), def2: mk('batsman', 'defensive'),
    ar: mk('allrounder', 'balanced', 'medium', { arType: 'batting' }),
    os: mk('bowler', 'tailender', 'off-spin'), ls: mk('bowler', 'tailender', 'leg-spin'),
    f1: mk('bowler', 'tailender', 'fast'), f2: mk('bowler', 'tailender', 'fast-medium'), m1: mk('bowler', 'tailender', 'medium'),
    // bench
    att3: mk('batsman', 'attacker'), wk2: mk('wicketkeeper', 'tailender'),
    ar2: mk('allrounder', 'attacker', 'off-spin', { arType: 'bowling' }), f3: mk('bowler', 'tailender', 'fast'),
  };
  const squad = Object.values(s);
  const xi = ['att1', 'att2', 'wk', 'def1', 'def2', 'ar', 'os', 'ls', 'f1', 'f2', 'm1'].map(k => s[k].id);
  return { s, squad, xi };
}
const swap = (xi, outId, inId) => xi.map(id => (id === outId ? inId : id));
const codes = r => r.errors.map(e => e.code);

test('a correct XI passes', () => {
  const { squad, xi } = makeSquad();
  const r = validatePlayingXI(squad, xi);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.counts.total, 11);
  assert.equal(r.counts.keepers, 1);
  assert.equal(r.counts.bowlers, 6);       // five bowlers and the all-rounder
  assert.equal(r.counts.spinners, 2);
  assert.ok(r.lines.every(l => l.ok));
});

test('there are no quotas for batters, bowlers or all-rounders', () => {
  const { s, squad, xi } = makeSquad();
  // 4 attackers, no all-rounder, two spinners swapped for a pacer and an all-rounder: all fine.
  for (const pick of [
    swap(xi, s.def1.id, s.att3.id),
    swap(xi, s.ar.id, s.att3.id),
    swap(xi, s.m1.id, s.ar2.id),
    swap(swap(xi, s.ls.id, s.f3.id), s.os.id, s.ar2.id),
  ]) {
    const r = validatePlayingXI(squad, pick);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
  }
});

test('an XI with few bowlers is allowed, with a warning', () => {
  const { s, squad, xi } = makeSquad();
  const bats = [mk('batsman', 'attacker'), mk('batsman', 'defensive'), mk('batsman', 'attacker')];
  squad.push(...bats);
  const pick = xi.filter(id => ![s.f1.id, s.f2.id, s.m1.id].includes(id)).concat(bats.map(b => b.id));
  const r = validatePlayingXI(squad, pick);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.counts.bowlers, 3);
  assert.ok(r.warnings.some(w => /part-time/.test(w)));
});

test('a player set up wrongly still fails (an all-rounder without a bowling type)', () => {
  const { s, squad, xi } = makeSquad();
  s.ar.bowlingType = null;
  assert.equal(slotCategory(s.ar), 'invalid');
  const r = validatePlayingXI(squad, xi);
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('player'));
});

test('a batter can bowl part-time; a keeper cannot', () => {
  const bat = mk('batsman', 'attacker', 'off-spin');
  assert.equal(bat.bowlingType, 'off-spin');
  assert.equal(canBowl(bat), true);
  assert.equal(mk('batsman', 'defensive').bowlingType, null);
  const wk = mk('wicketkeeper', 'attacker', 'medium');
  assert.equal(wk.bowlingType, null);
  assert.equal(canBowl(wk), false);
});

test('a keeper-only player can keep wicket', () => {
  const { s, squad, xi } = makeSquad();
  const r = validatePlayingXI(squad, swap(xi, s.wk.id, s.wk2.id));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test('two wicketkeepers may play', () => {
  const { s, squad, xi } = makeSquad();
  const wkDef = mk('wicketkeeper', 'defensive');
  squad[squad.length - 3] = wkDef; // replace the keeper-only bench player
  const r = validatePlayingXI(squad, swap(xi, s.def2.id, wkDef.id));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.counts.keepers, 2);
});

test('no wicketkeeper is rejected', () => {
  const { s, squad, xi } = makeSquad();
  const r = validatePlayingXI(squad, swap(xi, s.wk.id, s.att3.id));
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('keeper'));
});

test('a player selected twice is only counted once', () => {
  const { s, squad, xi } = makeSquad();
  const r = validatePlayingXI(squad, [...xi.slice(0, 10), s.att1.id]);
  assert.equal(r.ok, false);
  assert.equal(r.counts.total, 10);
  assert.ok(codes(r).includes('duplicate'));
  assert.ok(codes(r).includes('total'));
});

test('10 or 12 players fail the total check', () => {
  const { s, squad, xi } = makeSquad();
  assert.ok(codes(validatePlayingXI(squad, xi.slice(0, 10))).includes('total'));
  assert.ok(codes(validatePlayingXI(squad, [...xi, s.att3.id])).includes('total'));
});

test('unknown player ids are rejected', () => {
  const { squad, xi } = makeSquad();
  const r = validatePlayingXI(squad, [...xi.slice(0, 10), 'ghost']);
  assert.ok(codes(r).includes('unknown'));
});

test('a squad has 11 to 20 players', () => {
  const { squad, xi } = makeSquad();
  assert.equal(validatePlayingXI(squad.slice(0, 14), xi.filter(id => squad.slice(0, 14).some(p => p.id === id))).ok, true);
  assert.equal(validateSquad(squad.slice(0, 11)).ok, true, JSON.stringify(validateSquad(squad.slice(0, 11)).errors));
  assert.ok(codes(validateSquad(squad.slice(0, 10))).includes('size'));
  const big = [...squad];
  while (big.length < MAX_SQUAD) big.push(mk('batsman', 'attacker'));
  assert.equal(validateSquad(big).ok, true, JSON.stringify(validateSquad(big).errors));
  assert.equal(validatePlayingXI(big, xi).ok, true);
  big.push(mk('batsman', 'attacker'));
  assert.ok(codes(validateSquad(big)).includes('size'));
  assert.ok(codes(validatePlayingXI(big, xi)).includes('squad'));
  assert.equal(validateSquad(squad).ok, true, JSON.stringify(validateSquad(squad).errors));
});

test('squad validation catches duplicate jersey numbers and empty names', () => {
  const { s, squad } = makeSquad();
  s.att2.number = s.att1.number;
  s.def1.name = '  ';
  const r = validateSquad(squad);
  assert.ok(codes(r).includes('number'));
  assert.ok(r.errors.some(e => /name is empty/.test(e.message)));
});

test('a squad needs 11 fit players and a wicketkeeper to field an XI', () => {
  const { s, squad } = makeSquad();
  assert.equal(canFormValidXI(squad).ok, true);
  const noKeeper = squad.filter(p => p.role !== 'wicketkeeper');
  const f = canFormValidXI(noKeeper);
  assert.equal(f.ok, false);
  assert.ok(f.missing.some(m => /wicketkeeper/.test(m)));
  assert.equal(autoSelectXI(noKeeper), null);
  assert.equal(canFormValidXI(squad.slice(0, 10)).ok, false);
  void s;
});

test('autoSelectXI picks a balanced side: a keeper, five or more bowlers, the best batters', () => {
  const { squad } = makeSquad();
  const xi = autoSelectXI(squad);
  const r = validatePlayingXI(squad, xi);
  assert.equal(r.ok, true);
  assert.ok(r.counts.bowlers >= 5);
  assert.ok(r.counts.spinners >= 1);
});

test('autoSelectXI picks a legal XI from generated squads', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const squad = generateSquad(new RNG(seed));
    assert.equal(squad.length, 15);
    assert.equal(validateSquad(squad).ok, true);
    const xi = autoSelectXI(squad);
    assert.ok(xi);
    const r = validatePlayingXI(squad, xi);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    const order = defaultBattingOrder(squad, xi);
    assert.equal(new Set(order).size, 11);
    assert.deepEqual([...order].sort(), [...xi].sort());
  }
});

test('CPU teams obey the same rules', () => {
  for (let seed = 1; seed <= 20; seed++) {
    for (const difficulty of ['easy', 'normal', 'hard']) {
      const t = generateCpuTeam(new RNG(seed), { difficulty });
      assert.equal(validatePlayingXI(t.players, t.xi).ok, true);
    }
  }
});

test('reconcileBattingOrder keeps user order and fixes XI changes', () => {
  const { s, squad, xi } = makeSquad();
  const order = [...xi].reverse();
  assert.deepEqual(reconcileBattingOrder(squad, xi, order), order);
  const xi2 = swap(xi, s.att1.id, s.att3.id);
  const fixed = reconcileBattingOrder(squad, xi2, order);
  assert.equal(fixed.length, 11);
  assert.ok(fixed.includes(s.att3.id));
  assert.ok(!fixed.includes(s.att1.id));
});
