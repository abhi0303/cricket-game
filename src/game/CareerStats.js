// Career statistics for every player, kept per format: T20 (20 overs), ODI (50 overs), Test, and Others
// (2, 5 and 10-over matches). Everyone starts at zero. A match adds to both sides' players only once it is
// complete, and only once: completed matches are remembered by id. Pure logic, no DOM.

import { BALLS_PER_OVER, oversString } from './CricketRules.js';
import { uid } from '../utils/Random.js';

export const FORMATS = [
  { id: 't20', label: 'T20', note: '20 overs' },
  { id: 'odi', label: 'ODI', note: '50 overs' },
  { id: 'test', label: 'Test', note: '5 days' },
  { id: 'other', label: 'Others', note: '2, 5 and 10 overs' },
];
export const FORMAT_IDS = FORMATS.map(f => f.id);

/** Which career a match counts towards. */
export function formatOf(config = {}) {
  if (config.format === 'test') return 'test';
  if (Number(config.overs) === 20) return 't20';
  if (Number(config.overs) === 50) return 'odi';
  return 'other';
}

/** A blank career line. Batting, bowling (b*), fielding (ct, st). bbW/bbR: best innings figures. */
export function emptyLine() {
  return {
    m: 0, inn: 0, no: 0, runs: 0, balls: 0, hs: 0, hsNo: false, f50: 0, f100: 0, fours: 0, sixes: 0, ducks: 0,
    bInn: 0, bBalls: 0, bRuns: 0, wkts: 0, maidens: 0, bbW: 0, bbR: 0, w5: 0,
    ct: 0, st: 0,
  };
}

/** The empty store: careers by player id, and the ids of the matches already counted. */
export function emptyCareers() { return { version: 1, players: {}, applied: [] }; }

const better = (w1, r1, w2, r2) => w1 > w2 || (w1 === w2 && w1 > 0 && r1 < r2);

/** One batting innings into a line. */
function addBatting(l, b) {
  l.inn++;
  l.runs += b.runs;
  l.balls += b.balls;
  l.fours += b.fours;
  l.sixes += b.sixes;
  const notOut = b.status !== 'out';
  if (notOut) l.no++;
  else if (b.runs === 0) l.ducks++;
  if (b.runs >= 100) l.f100++;
  else if (b.runs >= 50) l.f50++;
  if (b.runs > l.hs || (b.runs === l.hs && notOut && !l.hsNo)) { l.hs = b.runs; l.hsNo = notOut; }
}

/** One bowling innings into a line. */
function addBowling(l, b) {
  l.bInn++;
  l.bBalls += b.balls;
  l.bRuns += b.runs;
  l.wkts += b.wickets;
  l.maidens += b.maidens || 0;
  if (b.wickets >= 5) l.w5++;
  if (l.bInn === 1 || better(b.wickets, b.runs, l.bbW, l.bbR)) { l.bbW = b.wickets; l.bbR = b.runs; }
}

/**
 * What one finished match adds for each player who played in it: { format, lines: Map(playerId → line) }.
 * Every player in either XI gets the match; batting, bowling and catches come from the scorecards.
 */
export function matchLines(state) {
  const format = formatOf(state.config);
  const lines = new Map();
  const line = id => { if (!lines.has(id)) lines.set(id, emptyLine()); return lines.get(id); };
  for (const t of state.teams) for (const p of t.players) line(p.id).m = 1;
  for (const inn of state.innings) {
    for (const [id, b] of Object.entries(inn.batters)) {
      if (b.status === 'yet') continue;            // did not bat
      addBatting(line(id), b);
      const out = b.out;
      if (out?.fielder && (out.type === 'caught' || out.type === 'stumped') && lines.has(out.fielder)) {
        line(out.fielder)[out.type === 'caught' ? 'ct' : 'st']++;
      }
    }
    for (const [id, b] of Object.entries(inn.bowlers)) {
      if (!b.balls && !b.runs && !b.wickets) continue;
      addBowling(line(id), b);
    }
  }
  return { format, lines };
}

/** Adds line b to career line a (in place) and returns a. */
export function addLine(a, b) {
  for (const k of ['m', 'inn', 'no', 'runs', 'balls', 'f50', 'f100', 'fours', 'sixes', 'ducks', 'bInn', 'bBalls', 'bRuns', 'wkts', 'maidens', 'w5', 'ct', 'st']) a[k] += b[k];
  if (b.inn && (b.hs > a.hs || (b.hs === a.hs && b.hsNo && !a.hsNo))) { a.hs = b.hs; a.hsNo = b.hsNo; }
  if (b.bInn && (a.bInn === b.bInn || better(b.bbW, b.bbR, a.bbW, a.bbR))) { a.bbW = b.bbW; a.bbR = b.bbR; }
  return a;
}

/**
 * Adds a completed match to the careers (in place). Returns false, changing nothing, if the match isn't
 * complete or has been counted already. Players who are in no team any more are skipped if `known` says so.
 */
export function applyMatch(careers, state, { known = null } = {}) {
  if (!state || state.phase !== 'complete') return false;
  if (!state.id) state.id = uid('m');
  careers.applied = careers.applied || [];
  careers.players = careers.players || {};
  if (careers.applied.includes(state.id)) return false;
  const { format, lines } = matchLines(state);
  for (const [id, l] of lines) {
    if (known && !known.has(id)) continue;
    const c = careers.players[id] || (careers.players[id] = {});
    c[format] = addLine(c[format] ? { ...emptyLine(), ...c[format] } : emptyLine(), l);
  }
  careers.applied.push(state.id);
  if (careers.applied.length > 500) careers.applied = careers.applied.slice(-500);
  return true;
}

/** A player's line for one format, or all formats added together ('all'). */
export function careerLine(careers, playerId, format = 'all') {
  const c = careers?.players?.[playerId] || {};
  if (format !== 'all') return { ...emptyLine(), ...(c[format] || {}) };
  return FORMAT_IDS.reduce((sum, f) => (c[f] ? addLine(sum, { ...emptyLine(), ...c[f] }) : sum), emptyLine());
}

// ------------------------------------------------------------------ derived figures (strings for display)
const fixed = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '-');
export const batAverage = l => (l.inn - l.no > 0 ? fixed(l.runs / (l.inn - l.no)) : '-');
export const strikeRate = l => (l.balls ? fixed((l.runs * 100) / l.balls) : '-');
export const highScore = l => (l.inn ? `${l.hs}${l.hsNo ? '*' : ''}` : '-');
export const bowlAverage = l => (l.wkts ? fixed(l.bRuns / l.wkts) : '-');
export const economy = l => (l.bBalls ? fixed((l.bRuns * BALLS_PER_OVER) / l.bBalls) : '-');
export const bowlStrikeRate = l => (l.wkts ? fixed(l.bBalls / l.wkts, 1) : '-');
export const bestBowling = l => (l.bInn ? `${l.bbW}/${l.bbR}` : '-');
export const oversBowled = l => (l.bBalls ? oversString(l.bBalls) : '-');
