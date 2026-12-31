// All the teams the game keeps: your own club plus the seven national sides. Loading and upgrading saves,
// kits that don't clash on the field, and choosing the opponent. Pure logic, no DOM or storage.

import { nationalTeamSpecs } from './NationalTeams.js';
import { createDefaultUserTeam, autoSelectXI, reconcileBattingOrder, ensureTeamXI, validatePlayingXI } from './TeamManager.js';
import { normalizePlayer } from './PlayerAttributes.js';
import { normalizeLineups, useLineup } from './Lineups.js';
import { CPU_TEAMS } from './NameGenerator.js';
import { RNG } from '../utils/Random.js';

/** A national side ready to play: its shipped squad and XI, batting in the order listed. */
export function buildNationalTeam(spec) {
  const xi = spec.xi && validatePlayingXI(spec.players, spec.xi).ok ? spec.xi : autoSelectXI(spec.players) || [];
  const order = spec.battingOrder.filter(id => xi.includes(id));
  return {
    ...spec,
    xi,
    battingOrder: reconcileBattingOrder(spec.players, xi, order),
    strategy: { battingApproach: 'balanced', fieldApproach: 'auto' },
  };
}

export function nationalTeams() { return nationalTeamSpecs().map(buildNationalTeam); }

/**
 * A saved team tidied up: valid players, an XI of players still in the squad, defaults filled in, and a
 * lineup for every format. With `format`, the team's XI and batting order are that format's lineup.
 */
export function cleanTeam(t, format = null) {
  const { isUser, ...rest } = t;
  const players = (t.players || []).map(normalizePlayer);
  const ids = new Set(players.map(p => p.id));
  const xi = (t.xi || []).filter((id, i, a) => ids.has(id) && a.indexOf(id) === i);
  const team = {
    ...rest,
    players,
    xi,
    battingOrder: reconcileBattingOrder(players, xi, t.battingOrder),
    strategy: { battingApproach: 'balanced', fieldApproach: 'auto', ...(t.strategy || {}) },
    emblem: t.emblem || { shape: 'shield', icon: 'bat' },
    captain: ids.has(t.captain) ? t.captain : null,
  };
  team.lineups = normalizeLineups(team, format);
  return format ? useLineup(team, format) : team;
}

const nameKey = n => String(n || '').trim().toLowerCase();
let NATIONAL_NAMES = null;
/**
 * The national side a name belongs to, as { national, name }, if any. A club can't take one: it would
 * look like a second copy of that country.
 */
export function nationalNamed(name) {
  NATIONAL_NAMES ||= nationalTeamSpecs().map(t => ({ national: t.national, name: t.name }));
  const k = nameKey(name);
  return (k && NATIONAL_NAMES.find(t => nameKey(t.name) === k)) || null;
}

/**
 * The team list from a save. `saved` is the stored list (or nothing yet); `legacy` the single team that
 * older versions kept, which becomes your club on the first run. National sides missing from the save are
 * added as shipped. A club named after a national side (a copy made before the national sides came in) is
 * dropped, so each country appears once. `format` (T20, ODI, Test, other) picks the lineup every team plays.
 */
export function loadTeams(saved, legacy = null, rng = new RNG(), { format = null } = {}) {
  const fresh = !Array.isArray(saved);
  let teams = fresh ? [] : saved.filter(t => t && t.id && Array.isArray(t.players) && t.players.length);
  if (fresh) teams.unshift(legacy && Array.isArray(legacy.players) && legacy.players.length ? legacy : createDefaultUserTeam(rng));
  teams = teams.filter(t => t.national || !nationalNamed(t.name));
  for (const nt of nationalTeams()) if (!teams.some(t => t.id === nt.id)) teams.push(nt);
  return teams.map(t => cleanTeam(t, format));
}

/**
 * What a team id from the settings points at after loading: the same team, the national side a dropped
 * copy was named after, or nothing.
 */
export function resolveTeamId(id, teams, saved) {
  if (teams.some(t => t.id === id)) return id;
  const was = Array.isArray(saved) ? saved.find(t => t && t.id === id) : null;
  const nat = was && nationalNamed(was.name);
  return nat ? teams.find(t => t.national === nat.national)?.id ?? null : null;
}

// ------------------------------------------------------------------ kits
const hex = c => [1, 3, 5].map(i => parseInt(String(c).slice(i, i + 2), 16) || 0);
/** Two shirt colours that would look alike on the field. */
export function kitsClash(a, b) {
  const x = hex(a), y = hex(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 110;
}

/** The opponent in kit that stands apart from yours: their own, their change kit, or a spare. */
export function matchKit(opp, mine) {
  if (!kitsClash(opp.primary, mine.primary)) return opp;
  if (opp.alt && !kitsClash(opp.alt.primary, mine.primary)) return { ...opp, primary: opp.alt.primary, secondary: opp.alt.secondary };
  const spare = CPU_TEAMS.find(k => !kitsClash(k.primary, mine.primary)) || CPU_TEAMS[0];
  return { ...opp, primary: spare.primary, secondary: spare.secondary };
}

/**
 * The opponent for a match against `mine`: the team chosen by id, or a random other team. It plays its
 * own XI if that's legal, otherwise the computer picks one (the saved team is not changed).
 */
export function pickOpponent(teams, mine, choice = 'random', rng = new RNG()) {
  const pool = teams.filter(t => t.id !== mine.id);
  if (!pool.length) throw new Error('There is no other team to play');
  const base = pool.find(t => t.id === choice) || rng.pick(pool);
  return matchKit(ensureTeamXI(base), mine);
}
