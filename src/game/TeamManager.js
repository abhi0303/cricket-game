// Squads, the playing XI (any 11 with a wicketkeeper) and validation.
// Pure functions only (no DOM, no Three.js) so they can be unit tested.

import {
  ROLE, slotCategory, normalizePlayer, playerProblems, overallRating, canBowl,
  batScore, bowlScore, fieldScore, BOWLING_TYPES,
} from './PlayerAttributes.js';
import { RNG, clamp, uid } from '../utils/Random.js';
import { randomName, CPU_TEAMS } from './NameGenerator.js';

export const SQUAD_SIZE = 15;     // the usual squad: what a new team starts with
export const MAX_SQUAD = 20;      // room for 5 more players of your own
export const MIN_SQUAD = 11;
export const XI_SIZE = 11;

/**
 * Playing-XI rules: any 11 players from the squad, one of whom keeps wicket. There are no quotas for
 * batters, bowlers or all-rounders. If an XI is short of bowlers, batters bowl part-time in the match.
 */
export const XI_RULES = Object.freeze({ total: XI_SIZE, keepersMin: 1 });

const nameOf = p => (p && p.name && p.name.trim()) || `#${p?.number ?? '?'}`;
const listNames = (players, max = 4) => {
  const names = players.map(nameOf);
  return names.length > max ? `${names.slice(0, max).join(', ')} +${names.length - max} more` : names.join(', ');
};
const isSpin = p => BOWLING_TYPES[p.bowlingType]?.kind === 'spin';

/** What a selection is made of (for information: none of these are quotas). */
export function countComposition(selected) {
  const c = { attackers: 0, defensive: 0, allrounders: 0, spinners: 0, pace: 0, keepers: 0, keeperOnly: 0, invalid: 0 };
  for (const p of selected) {
    const cat = slotCategory(p);
    if (cat === 'attacker') c.attackers++;
    else if (cat === 'defensive') c.defensive++;
    else if (cat === 'allrounder') c.allrounders++;
    else if (cat === 'keeperOnly') c.keeperOnly++;
    else if (cat === 'invalid') c.invalid++;
    if (canBowl(p)) { if (isSpin(p)) c.spinners++; else c.pace++; }
    if (p.role === ROLE.WICKETKEEPER) c.keepers++;
  }
  c.bowlers = c.spinners + c.pace;          // every bowling option, part-timers included
  c.specialists = selected.filter(p => p.role === ROLE.BOWLER || p.role === ROLE.ALLROUNDER).filter(canBowl).length;
  c.total = selected.length;
  return c;
}

/**
 * Validates a playing XI chosen from a squad: 11 different players from the squad, set up properly, with a
 * wicketkeeper among them. Warnings are advice only (e.g. few bowlers) and never block a match.
 * @returns {{ok:boolean, errors:{code:string,message:string,players?:string[]}[], warnings:string[], lines:object[], counts:object, slots:object}}
 */
export function validatePlayingXI(squad, xiIds) {
  const errors = [];
  const warnings = [];
  const byId = new Map(squad.map(p => [p.id, p]));
  const ids = Array.isArray(xiIds) ? xiIds : [];

  // Unique players only: a player counts once no matter how often they appear.
  const seen = new Set();
  const dupes = new Set();
  const unknown = [];
  const selected = [];
  for (const id of ids) {
    if (seen.has(id)) { dupes.add(id); continue; }
    seen.add(id);
    const p = byId.get(id);
    if (!p) { unknown.push(id); continue; }
    selected.push(p);
  }
  if (dupes.size) errors.push({ code: 'duplicate', message: `A player can only be selected once (${listNames([...dupes].map(id => byId.get(id)).filter(Boolean))}).`, players: [...dupes] });
  if (unknown.length) errors.push({ code: 'unknown', message: `${unknown.length} selected player(s) are not in the squad.` });

  for (const p of selected) {
    const probs = playerProblems(p);
    if (probs.length) errors.push({ code: 'player', message: probs[0], players: [p.id] });
  }

  const c = countComposition(selected);
  if (c.total !== XI_SIZE) {
    errors.push({
      code: 'total',
      message: c.total < XI_SIZE
        ? `Select ${XI_SIZE - c.total} more player${XI_SIZE - c.total > 1 ? 's' : ''} (${c.total}/11).`
        : `Too many players selected (${c.total}/11). Remove ${c.total - XI_SIZE}.`,
    });
  }

  const remaining = squad.filter(p => !seen.has(p.id));
  if (c.keepers === 0) {
    const av = remaining.filter(p => p.role === ROLE.WICKETKEEPER);
    errors.push({ code: 'keeper', message: `Pick a wicketkeeper.${av.length ? ` Available: ${listNames(av)}.` : ' Make one of your players a wicketkeeper in Manage Players.'}` });
  }

  if (squad.length < MIN_SQUAD || squad.length > MAX_SQUAD) {
    errors.push({ code: 'squad', message: `A squad has ${MIN_SQUAD} to ${MAX_SQUAD} players (currently ${squad.length}).` });
  }

  if (c.total === XI_SIZE) {
    if (c.bowlers < 5) warnings.push(`Only ${c.bowlers} bowling option${c.bowlers === 1 ? '' : 's'}: batters will bowl part-time to get through the overs.`);
    if (c.bowlers >= 3 && !c.spinners) warnings.push('No spinner in this XI.');
  }

  const lines = [
    { key: 'total', label: 'Players selected', count: c.total, target: XI_SIZE, mode: 'exact' },
    { key: 'keeper', label: 'Wicketkeeper', count: c.keepers, target: 1, mode: 'min' },
    { key: 'bowlers', label: 'Bowling options', count: c.bowlers, mode: 'info' },
    { key: 'pace', label: 'Fast / medium', count: c.pace, mode: 'info' },
    { key: 'spinners', label: 'Spinners', count: c.spinners, mode: 'info' },
    { key: 'allrounders', label: 'All-rounders', count: selected.filter(p => p.role === ROLE.ALLROUNDER).length, mode: 'info' },
    { key: 'squad', label: 'Squad size', count: squad.length, target: `${MIN_SQUAD}–${MAX_SQUAD}`, mode: 'range' },
  ];
  for (const l of lines) {
    l.ok = l.mode === 'exact' ? l.count === l.target : l.mode === 'min' ? l.count >= l.target
      : l.mode === 'range' ? l.count >= MIN_SQUAD && l.count <= MAX_SQUAD : true;
    if (errors.some(e => e.code === l.key)) l.ok = false;
  }

  const slots = {};
  for (const p of selected) slots[p.id] = slotCategory(p);
  return { ok: errors.length === 0, errors, warnings, lines, counts: c, slots };
}

/** Validates the squad itself: 11 to 20 players, names, numbers, roles, and a wicketkeeper. */
export function validateSquad(squad) {
  const errors = [];
  if (squad.length < MIN_SQUAD || squad.length > MAX_SQUAD) errors.push({ code: 'size', message: `A squad has ${MIN_SQUAD} to ${MAX_SQUAD} players (currently ${squad.length}).` });
  for (const p of squad) for (const m of playerProblems(p)) errors.push({ code: 'player', message: m, players: [p.id] });
  const numbers = new Map();
  for (const p of squad) {
    if (!numbers.has(p.number)) numbers.set(p.number, []);
    numbers.get(p.number).push(p);
  }
  for (const [num, ps] of numbers) {
    if (ps.length > 1) errors.push({ code: 'number', message: `Shirt number ${num} is used by ${listNames(ps)}.`, players: ps.map(p => p.id) });
  }
  const ids = new Set();
  for (const p of squad) {
    if (ids.has(p.id)) errors.push({ code: 'id', message: `Duplicate player entry for ${nameOf(p)}.` });
    ids.add(p.id);
  }
  const feas = canFormValidXI(squad);
  if (!feas.ok) for (const m of feas.missing) errors.push({ code: 'feasible', message: m });
  return { ok: errors.length === 0, errors };
}

/** Can this squad produce at least one legal XI? Lists what's missing if not. */
export function canFormValidXI(squad) {
  const fit = squad.filter(p => playerProblems(p).length === 0);
  const missing = [];
  if (fit.length < XI_SIZE) missing.push(`The squad needs at least 11 players who are set up correctly (has ${fit.length}).`);
  if (!fit.some(p => p.role === ROLE.WICKETKEEPER)) missing.push('The squad needs a wicketkeeper.');
  return { ok: missing.length === 0, missing };
}

// How much each batting position and each bowling option counts when the computer weighs up an XI:
// the top six batters and five bowlers matter most, the rest a little.
const BAT_WEIGHTS = [1, 1, 1, 1, 1, 0.9, 0.5, 0.25, 0.12, 0.06, 0.03];
const BOWL_WEIGHTS = [1.1, 1.1, 1, 1, 1, 0.35, 0.15, 0.05];

// What each format looks for when the computer picks for it. Tests want batters who can bat time and
// bowlers who can bowl long spells and move the ball; T20s (and the short games in Others) want hitters
// and bowlers who keep it tight. ODIs take the all-round view.
const T20_PICK = { bat: p => batScore(p) + 0.18 * (p.aggression - 55), bowl: p => bowlScore(p) + 0.12 * (p.bowlAccuracy - 60) };
const PICK = {
  odi: { bat: batScore, bowl: bowlScore },
  test: { bat: p => batScore(p) + 0.12 * (p.timing - p.aggression), bowl: p => bowlScore(p) + 0.08 * (p.bowlStamina + p.bowlMovement - 120) },
  t20: T20_PICK,
  other: T20_PICK,
};
const pickFor = fmt => PICK[fmt] || PICK.odi;

/** How strong an XI looks for a format: batting depth, five good bowlers with some variety, a keeper, fielding. */
export function xiStrength(players, fmt = 'odi') {
  const { bat, bowl } = pickFor(fmt);
  const bats = players.map(bat).sort((a, b) => b - a);
  let v = bats.reduce((s, x, i) => s + x * (BAT_WEIGHTS[i] ?? 0), 0);
  const bowlers = players.filter(canBowl).sort((a, b) => bowl(b) - bowl(a));
  // A missing bowler is a part-timer from the batting, and they're poor.
  BOWL_WEIGHTS.forEach((w, i) => { v += w * (bowlers[i] ? bowl(bowlers[i]) : i < 5 ? 15 : 0); });
  const top = bowlers.slice(0, 5);
  const spin = top.filter(isSpin).length, pace = top.length - spin;
  if (spin >= 1) v += 6;
  if (pace >= 2) v += 6;
  if (pace >= 3) v += 5;
  const keepers = players.filter(p => p.role === ROLE.WICKETKEEPER);
  if (keepers.length) v += 0.3 * Math.max(...keepers.map(k => k.catching));
  v += 0.04 * players.reduce((s, p) => s + fieldScore(p), 0);
  return v;
}

/**
 * The strongest-looking XI with a wicketkeeper for a format (T20, ODI, Test or other; ODI by default),
 * or null if the squad can't field one. With `from` (an XI already picked, say for another format) the
 * computer starts there and only makes a change that is clearly better (by `margin`), so the side stays
 * recognisably the same.
 */
export function autoSelectXI(squad, fmt = 'odi', { from = null, margin = 0 } = {}) {
  const { bat, bowl } = pickFor(fmt);
  const pool = squad.filter(p => playerProblems(p).length === 0);
  const keepers = pool.filter(p => p.role === ROLE.WICKETKEEPER);
  if (pool.length < XI_SIZE || !keepers.length) return null;
  let xi;
  const seed = from && from.map(id => pool.find(p => p.id === id)).filter(Boolean);
  if (seed && seed.length === XI_SIZE && seed.some(p => p.role === ROLE.WICKETKEEPER)) xi = seed;
  else {
    // Start from the best keeper, the five best bowlers and the best batters, then swap players in and
    // out while that makes the side stronger.
    const keeper = keepers.slice().sort((a, b) => overallRating(b) - overallRating(a))[0];
    xi = [keeper];
    xi.push(...pool.filter(p => p !== keeper && p.role !== ROLE.BATSMAN && canBowl(p)).sort((a, b) => bowl(b) - bowl(a)).slice(0, 5));
    for (const p of pool.filter(p => !xi.includes(p)).sort((a, b) => bat(b) - bat(a))) if (xi.length < XI_SIZE) xi.push(p);
    margin = 0;
  }
  let best = xiStrength(xi, fmt) + margin;
  for (let iter = 0; iter < 40; iter++) {
    let next = null;
    const bench = pool.filter(p => !xi.includes(p));
    for (let i = 0; i < xi.length; i++) {
      for (const b of bench) {
        const cand = xi.slice();
        cand[i] = b;
        if (!cand.some(p => p.role === ROLE.WICKETKEEPER)) continue;
        const v = xiStrength(cand, fmt);
        if (v > best + 1e-9) { best = v; next = cand; }
      }
    }
    if (!next) break;
    xi = next;
  }
  return xi.map(p => p.id);
}

/** A team's XI, made legal if it isn't (players released, squad edited): the computer picks one. */
export function ensureTeamXI(team) {
  const ids = new Set(team.players.map(p => p.id));
  let xi = (team.xi || []).filter(id => ids.has(id));
  if (!validatePlayingXI(team.players, xi).ok) xi = autoSelectXI(team.players) || xi;
  const order = reconcileBattingOrder(team.players, xi, team.battingOrder);
  return { ...team, xi, battingOrder: order };
}

/** Sensible batting order: openers, the middle order with the keeper at 5, all-rounder, then bowlers. */
export function defaultBattingOrder(squad, xiIds) {
  const byId = new Map(squad.map(p => [p.id, p]));
  const xi = xiIds.map(id => byId.get(id)).filter(Boolean);
  const keeper = xi.find(p => p.role === ROLE.WICKETKEEPER && slotCategory(p) !== 'keeperOnly');
  const bats = xi.filter(p => (slotCategory(p) === 'attacker' || slotCategory(p) === 'defensive') && p !== keeper);
  const att = bats.filter(p => slotCategory(p) === 'attacker').sort((a, b) => batScore(b) - batScore(a));
  const def = bats.filter(p => slotCategory(p) === 'defensive').sort((a, b) => batScore(b) - batScore(a));
  const top = [];
  if (att.length) top.push(att.shift());
  if (def.length) top.push(def.shift());
  const rest = [...def, ...att].sort((a, b) => batScore(b) - batScore(a));
  top.push(...rest);
  if (keeper) top.splice(Math.min(4, top.length), 0, keeper);
  const ars = xi.filter(p => slotCategory(p) === 'allrounder').sort((a, b) => batScore(b) - batScore(a));
  const others = xi.filter(p => !top.includes(p) && !ars.includes(p)).sort((a, b) => batScore(b) - batScore(a));
  return [...top, ...ars, ...others].map(p => p.id);
}

/** Batting order that contains exactly the XI (keeps the user's order where possible). */
export function reconcileBattingOrder(squad, xiIds, order) {
  const xiSet = new Set(xiIds);
  const kept = (order || []).filter((id, i, a) => xiSet.has(id) && a.indexOf(id) === i);
  if (kept.length === xiIds.length) return kept;
  const def = defaultBattingOrder(squad, xiIds);
  for (const id of def) if (!kept.includes(id)) kept.push(id);
  return kept;
}

export function bowlingOptions(squad, xiIds) {
  const byId = new Map(squad.map(p => [p.id, p]));
  return xiIds.map(id => byId.get(id)).filter(p => p && canBowl(p));
}

export function keeperOf(squad, xiIds) {
  const byId = new Map(squad.map(p => [p.id, p]));
  return xiIds.map(id => byId.get(id)).find(p => p && p.role === ROLE.WICKETKEEPER) || null;
}

// ---------------------------------------------------------------------------
// Squad generation

const TEMPLATE = [
  { role: 'batsman', battingStyle: 'attacker' },
  { role: 'batsman', battingStyle: 'attacker' },
  { role: 'batsman', battingStyle: 'attacker' },
  { role: 'batsman', battingStyle: 'defensive' },
  { role: 'batsman', battingStyle: 'defensive' },
  { role: 'wicketkeeper', battingStyle: 'attacker' },
  { role: 'wicketkeeper', battingStyle: 'defensive' },
  { role: 'allrounder', battingStyle: 'balanced', arType: 'batting', bowlingType: 'medium' },
  { role: 'allrounder', battingStyle: 'attacker', arType: 'bowling', bowlingType: 'leg-spin' },
  { role: 'bowler', battingStyle: 'tailender', bowlingType: 'off-spin' },
  { role: 'bowler', battingStyle: 'tailender', bowlingType: 'leg-spin' },
  { role: 'bowler', battingStyle: 'tailender', bowlingType: 'fast' },
  { role: 'bowler', battingStyle: 'tailender', bowlingType: 'fast' },
  { role: 'bowler', battingStyle: 'tailender', bowlingType: 'fast-medium' },
  { role: 'bowler', battingStyle: 'tailender', bowlingType: 'medium' },
];

const TECH_BY_STYLE = {
  attacker: ['front-foot', 'back-foot', 'balanced', 'front-foot'],
  defensive: ['balanced', 'back-foot', 'front-foot', 'sweeper'],
  balanced: ['balanced', 'sweeper', 'front-foot'],
  tailender: ['balanced', 'front-foot'],
};

/** Ratings for one generated player; strength 0..1 shifts the whole team. */
export function generateRatings(rng, t, strength = 0.55) {
  const s = (lo, hi) => Math.round(clamp(rng.range(lo, hi) + (strength - 0.55) * 30, 1, 99));
  const r = {};
  const isKeeper = t.role === 'wicketkeeper';
  if (t.role === 'batsman' || isKeeper) {
    r.batting = s(isKeeper ? 58 : 66, isKeeper ? 76 : 86);
    r.timing = t.battingStyle === 'defensive' ? s(70, 88) : s(58, 80);
    r.aggression = t.battingStyle === 'attacker' ? s(72, 94) : s(22, 46);
    r.bowlAccuracy = s(10, 25); r.bowlSpeed = s(10, 25); r.bowlMovement = s(10, 25); r.bowlStamina = s(10, 25);
    r.fielding = s(58, 84); r.catching = isKeeper ? s(76, 92) : s(58, 84);
  } else if (t.role === 'allrounder') {
    const batAR = t.arType === 'batting';
    r.batting = batAR ? s(62, 76) : s(48, 62);
    r.timing = batAR ? s(60, 76) : s(48, 64);
    r.aggression = t.battingStyle === 'attacker' ? s(66, 86) : t.battingStyle === 'defensive' ? s(25, 45) : s(45, 65);
    r.bowlAccuracy = batAR ? s(56, 70) : s(66, 80);
    r.bowlSpeed = s(45, 72); r.bowlMovement = batAR ? s(50, 66) : s(62, 80); r.bowlStamina = s(55, 80);
    r.fielding = s(62, 86); r.catching = s(60, 84);
  } else {
    r.batting = s(14, 36); r.timing = s(15, 38); r.aggression = s(30, 70);
    const spin = BOWLING_TYPES[t.bowlingType]?.kind === 'spin';
    r.bowlAccuracy = s(68, 88); r.bowlSpeed = spin ? s(40, 70) : s(55, 90);
    r.bowlMovement = s(62, 88); r.bowlStamina = s(58, 88);
    r.fielding = s(48, 78); r.catching = s(48, 78);
  }
  return r;
}

export function generateSquad(rng = new RNG(), { strength = 0.55, usedNames = new Set() } = {}) {
  const numbers = rng.shuffle(Array.from({ length: 99 }, (_, i) => i + 1)).slice(0, SQUAD_SIZE);
  return TEMPLATE.map((t, i) => normalizePlayer({
    id: uid('p'),
    name: randomName(rng, usedNames),
    number: numbers[i],
    ...t,
    technique: t.role === 'bowler' ? 'balanced' : rng.pick(TECH_BY_STYLE[t.battingStyle] || ['balanced']),
    ...generateRatings(rng, t, strength),
  }));
}

export function buildTeam({ name, short, primary, secondary, emblem, players, isUser = false }) {
  const xi = autoSelectXI(players) || [];
  return {
    id: uid('team'),
    name, short: (short || name.slice(0, 3)).toUpperCase().slice(0, 4),
    primary, secondary,
    emblem: emblem || { shape: 'shield', icon: 'star' },
    players,
    xi,
    battingOrder: defaultBattingOrder(players, xi),
    strategy: { battingApproach: 'balanced', fieldApproach: 'auto' },
    isUser,
  };
}

export function createDefaultUserTeam(rng = new RNG()) {
  return buildTeam({
    name: 'My Cricket Club', short: 'MCC', primary: '#14806a', secondary: '#f4d35e',
    emblem: { shape: 'shield', icon: 'bat' },
    players: generateSquad(rng, { strength: 0.6 }),
    isUser: true,
  });
}

export const DIFFICULTY_STRENGTH = { easy: 0.38, normal: 0.56, hard: 0.74 };

export function generateCpuTeam(rng = new RNG(), { difficulty = 'normal', avoidName = '', template = null } = {}) {
  const pool = CPU_TEAMS.filter(t => t.name !== avoidName);
  const base = template || rng.pick(pool);
  const team = buildTeam({ ...base, players: generateSquad(rng, { strength: DIFFICULTY_STRENGTH[difficulty] ?? 0.56 }) });
  const check = validatePlayingXI(team.players, team.xi);
  if (!check.ok) throw new Error('Generated CPU team is not valid: ' + check.errors.map(e => e.message).join('; '));
  return team;
}

export function newBlankPlayer(squad, rng = new RNG()) {
  const used = new Set(squad.map(p => p.number));
  let num = 1;
  while (used.has(num) && num < 99) num++;
  const t = { role: 'batsman', battingStyle: 'defensive' };
  return normalizePlayer({ id: uid('p'), name: randomName(rng, new Set(squad.map(p => p.name))), number: num, ...t, technique: 'balanced', ...generateRatings(rng, t, 0.5) });
}
