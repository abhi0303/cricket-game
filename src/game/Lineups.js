// A playing XI and batting order kept for each format (T20, ODI, Test, Others), so a team doesn't have
// to be picked again every time the format changes. `team.lineups[fmt]` holds them; the team's own `xi`
// and `battingOrder` are a copy of the lineup for the format in Match Settings, which is what a match,
// the nets and the menus use. Pure logic, no DOM or storage.

import { FORMAT_IDS } from './CareerStats.js';
import { autoSelectXI, defaultBattingOrder, reconcileBattingOrder, validatePlayingXI } from './TeamManager.js';

export const LINEUP_FORMATS = FORMAT_IDS;

/** The format a national squad was named for, from its source line ("ODI squad v …"), if it says. */
export function namedFormat(team) {
  const m = /\b(T20I?|ODI|Test)\b/i.exec(team.source || '');
  if (!m) return null;
  const f = m[1].toLowerCase();
  return f.startsWith('t20') ? 't20' : f;
}

/**
 * The computer's XI for a format, batting in the usual order. Given the XI the team already plays (`from`),
 * it keeps that side and changes only who clearly suits the format better.
 */
export function defaultLineup(players, fmt, from = null) {
  const xi = autoSelectXI(players, fmt, { from: from?.xi, margin: SWAP_MARGIN }) || [];
  const order = from ? reconcileBattingOrder(players, xi, from.battingOrder) : defaultBattingOrder(players, xi);
  return { xi, battingOrder: order };
}
// How much better (in xiStrength points, a side is ~900) a change must make an XI picked for another format.
const SWAP_MARGIN = 4;

function cleanLineup(players, ids, l) {
  const xi = (l?.xi || []).filter((id, i, a) => ids.has(id) && a.indexOf(id) === i);
  return { xi, battingOrder: reconcileBattingOrder(players, xi, l?.battingOrder) };
}

/**
 * Every format's lineup for a team. A saved one keeps its players who are still in the squad. A format
 * with none yet (or an empty one) gets a default: the team's current XI if it was picked for that format
 * (`seed`, or the format a national squad was named for), otherwise the computer's pick for the format,
 * made from the current XI where there is one.
 */
export function normalizeLineups(team, seed = null) {
  const players = team.players || [];
  const ids = new Set(players.map(p => p.id));
  const saved = team.lineups && typeof team.lineups === 'object' ? team.lineups : {};
  const from = namedFormat(team) || seed;
  const current = validatePlayingXI(players, team.xi || []).ok ? cleanLineup(players, ids, team) : null;
  const out = {};
  for (const f of LINEUP_FORMATS) {
    const kept = saved[f] && cleanLineup(players, ids, saved[f]);
    if (kept && kept.xi.length) out[f] = kept;
    else if (current && f === from) out[f] = current;
    else out[f] = defaultLineup(players, f, current);
  }
  return out;
}

/** Puts a format's lineup in the team's `xi` and `battingOrder` (as copies). */
export function useLineup(team, fmt) {
  const l = team.lineups?.[fmt];
  if (l) { team.xi = l.xi.slice(); team.battingOrder = l.battingOrder.slice(); }
  return team;
}

/** Sets a format's lineup; the batting order is kept where it can be and completed otherwise. */
export function setLineup(team, fmt, xi, order = null) {
  const l = { xi: xi.slice(), battingOrder: reconcileBattingOrder(team.players, xi, order ?? team.lineups?.[fmt]?.battingOrder) };
  team.lineups = { ...(team.lineups || {}), [fmt]: l };
  return l;
}

/** A player released from the squad leaves every lineup. */
export function dropFromLineups(team, id) {
  for (const f of Object.keys(team.lineups || {})) {
    const l = team.lineups[f];
    team.lineups[f] = { xi: l.xi.filter(x => x !== id), battingOrder: l.battingOrder.filter(x => x !== id) };
  }
  team.xi = (team.xi || []).filter(x => x !== id);
  team.battingOrder = (team.battingOrder || []).filter(x => x !== id);
}

/** The formats a player is picked for, in format order. */
export function formatsPicked(team, id) {
  return LINEUP_FORMATS.filter(f => team.lineups?.[f]?.xi.includes(id));
}
