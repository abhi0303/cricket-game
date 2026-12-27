// The seven national squads that ship with the game: 15 players each, named from the squads announced
// up to December 2026 (the most recent ODI squad where there was one, otherwise the Test squad).
// Kits use each side's usual colours; the emblems are generic shapes, not official crests.
// Everything here is editable in Manage Players: names, numbers, roles, ratings, and up to 5 extra players.
//
// Ratings are estimates of each player's standing, not official figures. Bowling speeds are typical stock
// balls in km/h, so the speed gun in the game reads close to the real thing.

import { normalizePlayer, BOWLING_TYPES } from './PlayerAttributes.js';
import { RNG, clamp } from '../utils/Random.js';

/** Bump when the shipped squads change, so the game knows which data a save was made from. */
export const NATIONAL_DATA_VERSION = 1;

const ROLES = { bat: ['batsman', null], wk: ['wicketkeeper', null], arb: ['allrounder', 'batting'], arw: ['allrounder', 'bowling'], bowl: ['bowler', null] };
const STYLES = { A: 'attacker', D: 'defensive', B: 'balanced', T: 'tailender' };
const TECH = { ff: 'front-foot', bf: 'back-foot', bal: 'balanced', sw: 'sweeper' };
const BOWL = { fast: 'fast', fm: 'fast-medium', med: 'medium', os: 'off-spin', ls: 'leg-spin' };

// [name, shirt number, role, batting style, technique, bowling type, batting, bowling, km/h, fielding, aggression]
// role: bat | wk | arb (batting all-rounder) | arw (bowling all-rounder) | bowl
// A batter may have a part-time bowling type. Finger spin (left-arm orthodox too) is off-spin here, wrist spin leg-spin.
// The squads are listed in batting order; it becomes each side's batting order. The XI is the squad
// without the four players on the bench.
const TEAMS = [
  {
    code: 'IND', name: 'India', primary: '#1f5fd1', secondary: '#ff9933', alt: ['#f28c28', '#123a86'],
    emblem: { shape: 'circle', icon: 'sun' }, captain: 'Shubman Gill', bench: ['Ruturaj Gaikwad', 'Ishan Kishan', 'Nitish Kumar Reddy', 'Gurnoor Brar'],
    source: 'ODI squad v Sri Lanka, named 4 Dec 2026',
    players: [
      ['Rohit Sharma', 45, 'bat', 'A', 'bf', 'os', 86, 30, 80, 70, 88],
      ['Shubman Gill', 77, 'bat', 'D', 'bal', null, 88, 0, 0, 82, 64],
      ['Virat Kohli', 18, 'bat', 'D', 'ff', null, 91, 0, 0, 86, 60],
      ['Shreyas Iyer', 41, 'bat', 'A', 'bal', null, 82, 0, 0, 78, 76],
      ['KL Rahul', 1, 'wk', 'D', 'bal', null, 83, 0, 0, 84, 60],
      ['Ruturaj Gaikwad', 31, 'bat', 'D', 'bal', null, 79, 0, 0, 74, 60],
      ['Ishan Kishan', 32, 'wk', 'A', 'ff', null, 76, 0, 0, 80, 86],
      ['Ravindra Jadeja', 8, 'arw', 'B', 'bal', 'os', 70, 82, 92, 95, 66],
      ['Washington Sundar', 5, 'arw', 'B', 'bal', 'os', 66, 76, 88, 76, 58],
      ['Nitish Kumar Reddy', 9, 'arb', 'A', 'ff', 'med', 72, 64, 128, 78, 78],
      ['Kuldeep Yadav', 23, 'bowl', 'T', 'bal', 'ls', 28, 87, 84, 66, 40],
      ['Arshdeep Singh', 2, 'bowl', 'T', 'bal', 'fm', 18, 82, 134, 72, 45],
      ['Jasprit Bumrah', 93, 'bowl', 'T', 'bal', 'fast', 20, 94, 142, 72, 40],
      ['Mohammed Siraj', 73, 'bowl', 'T', 'bal', 'fast', 15, 84, 141, 74, 50],
      ['Gurnoor Brar', 27, 'bowl', 'T', 'bal', 'fast', 22, 74, 140, 68, 45],
    ],
  },
  {
    code: 'AUS', name: 'Australia', primary: '#f5c400', secondary: '#00704a', alt: ['#00704a', '#f5c400'],
    emblem: { shape: 'shield', icon: 'star' }, captain: 'Mitchell Marsh', bench: ['Matthew Renshaw', 'Ollie Peake', 'Liam Scott', 'Mahli Beardman'],
    source: 'ODI squad for the England tour (Nov 2026), with Test captain Pat Cummins',
    players: [
      ['Travis Head', 62, 'bat', 'A', 'ff', 'os', 86, 45, 84, 78, 92],
      ['Mitchell Marsh', 8, 'arb', 'A', 'ff', 'med', 80, 62, 128, 76, 86],
      ['Josh Inglis', 48, 'wk', 'A', 'bal', null, 78, 0, 0, 82, 84],
      ['Cameron Green', 15, 'arb', 'B', 'ff', 'fm', 80, 70, 138, 82, 66],
      ['Matthew Renshaw', 77, 'bat', 'D', 'bal', 'os', 74, 35, 82, 74, 52],
      ['Alex Carey', 4, 'wk', 'D', 'sw', null, 75, 0, 0, 88, 62],
      ['Jack Edwards', 13, 'arb', 'A', 'ff', 'med', 68, 62, 130, 76, 82],
      ['Cooper Connolly', 41, 'arb', 'A', 'bal', 'os', 70, 64, 90, 82, 80],
      ['Ollie Peake', 21, 'bat', 'D', 'bal', null, 70, 0, 0, 74, 55],
      ['Liam Scott', 29, 'arb', 'B', 'bal', 'med', 66, 64, 130, 76, 62],
      ['Pat Cummins', 30, 'bowl', 'T', 'bal', 'fast', 42, 90, 140, 80, 55],
      ['Xavier Bartlett', 26, 'bowl', 'T', 'bal', 'fm', 34, 78, 136, 72, 60],
      ['Adam Zampa', 88, 'bowl', 'T', 'bal', 'ls', 22, 86, 88, 70, 45],
      ['Spencer Johnson', 33, 'bowl', 'T', 'bal', 'fast', 18, 74, 143, 72, 50],
      ['Mahli Beardman', 18, 'bowl', 'T', 'bal', 'fast', 16, 72, 142, 70, 45],
    ],
  },
  {
    code: 'NZ', name: 'New Zealand', primary: '#151515', secondary: '#79d3c2', alt: ['#c9d6df', '#151515'],
    emblem: { shape: 'hexagon', icon: 'wings' }, captain: 'Tom Latham', bench: ['Henry Nicholls', 'Dean Foxcroft', 'Jacob Duffy', 'Matt Fisher'],
    source: 'Test squad for the Australia tour, named 28 Nov 2026',
    players: [
      ['Tom Latham', 48, 'bat', 'D', 'sw', null, 82, 0, 0, 82, 52],
      ['Devon Conway', 88, 'bat', 'D', 'bal', null, 81, 0, 0, 78, 58],
      ['Will Young', 32, 'bat', 'D', 'bal', null, 76, 0, 0, 78, 55],
      ['Rachin Ravindra', 8, 'arb', 'B', 'ff', 'os', 82, 62, 88, 82, 68],
      ['Daryl Mitchell', 75, 'bat', 'A', 'sw', 'med', 84, 50, 124, 80, 74],
      ['Henry Nicholls', 86, 'bat', 'D', 'bal', null, 74, 0, 0, 76, 50],
      ['Glenn Phillips', 23, 'arb', 'A', 'bf', 'os', 76, 62, 90, 96, 84],
      ['Tom Blundell', 66, 'wk', 'D', 'bal', null, 72, 0, 0, 86, 55],
      ['Dean Foxcroft', 14, 'arb', 'B', 'bal', 'os', 66, 60, 88, 76, 62],
      ['Nathan Smith', 34, 'arw', 'B', 'bal', 'fm', 58, 72, 134, 74, 60],
      ['Kyle Jamieson', 12, 'bowl', 'T', 'bal', 'fast', 46, 82, 138, 74, 60],
      ['Matt Henry', 21, 'bowl', 'T', 'bal', 'fm', 26, 86, 136, 74, 50],
      ["Will O'Rourke", 7, 'bowl', 'T', 'bal', 'fast', 14, 80, 142, 68, 40],
      ['Jacob Duffy', 39, 'bowl', 'T', 'bal', 'fm', 20, 78, 133, 72, 45],
      ['Matt Fisher', 26, 'bowl', 'T', 'bal', 'fast', 18, 70, 140, 70, 45],
    ],
  },
  {
    code: 'SA', name: 'South Africa', primary: '#00704a', secondary: '#ffb81c', alt: ['#ffb81c', '#00553a'],
    emblem: { shape: 'diamond', icon: 'bolt' }, captain: 'Temba Bavuma', bench: ['Zubayr Hamza', 'Corbin Bosch', 'Simon Harmer', 'Lungi Ngidi'],
    source: 'Test squad v England, named 4 Dec 2026',
    players: [
      ['Aiden Markram', 4, 'bat', 'A', 'ff', 'os', 84, 55, 86, 84, 70],
      ['Ryan Rickelton', 17, 'wk', 'A', 'bf', null, 80, 0, 0, 82, 80],
      ['Tony de Zorzi', 33, 'bat', 'D', 'bal', null, 76, 0, 0, 78, 55],
      ['Temba Bavuma', 11, 'bat', 'D', 'bf', null, 80, 0, 0, 80, 55],
      ['Lhuan-dré Pretorius', 24, 'bat', 'A', 'ff', null, 74, 0, 0, 76, 82],
      ['David Bedingham', 13, 'bat', 'A', 'bal', null, 76, 0, 0, 74, 72],
      ['Zubayr Hamza', 9, 'bat', 'D', 'bal', null, 72, 0, 0, 76, 50],
      ['Wiaan Mulder', 7, 'arb', 'B', 'bal', 'med', 74, 68, 130, 78, 58],
      ['Marco Jansen', 70, 'arw', 'A', 'ff', 'fast', 66, 84, 140, 78, 76],
      ['Corbin Bosch', 19, 'arw', 'B', 'bal', 'fm', 60, 72, 136, 74, 62],
      ['Keshav Maharaj', 16, 'bowl', 'T', 'bal', 'os', 40, 84, 88, 74, 50],
      ['Simon Harmer', 6, 'bowl', 'T', 'bal', 'os', 42, 82, 90, 74, 50],
      ['Kagiso Rabada', 25, 'bowl', 'T', 'bal', 'fast', 32, 90, 144, 76, 55],
      ['Lungi Ngidi', 22, 'bowl', 'T', 'bal', 'fast', 16, 80, 140, 70, 45],
      ['Anrich Nortje', 20, 'bowl', 'T', 'bal', 'fast', 14, 80, 148, 70, 40],
    ],
  },
  {
    code: 'ENG', name: 'England', primary: '#0b2550', secondary: '#e4002b', alt: ['#d81e3a', '#ffffff'],
    emblem: { shape: 'shield', icon: 'crown' }, captain: 'Harry Brook', bench: ['Dan Lawrence', 'James Coles', 'Liam Dawson', 'Sonny Baker'],
    source: 'ODI squad v South Africa, named 14 Dec 2026 (the three uncapped players left out)',
    players: [
      ['Ben Duckett', 17, 'bat', 'A', 'sw', null, 82, 0, 0, 76, 84],
      ['Tom Banton', 25, 'wk', 'A', 'sw', null, 74, 0, 0, 80, 84],
      ['Joe Root', 66, 'bat', 'D', 'bal', 'os', 89, 55, 86, 84, 58],
      ['Harry Brook', 88, 'bat', 'A', 'ff', 'med', 87, 30, 118, 80, 86],
      ['Jordan Cox', 9, 'wk', 'A', 'bal', null, 72, 0, 0, 82, 80],
      ['Dan Lawrence', 28, 'bat', 'A', 'bal', 'os', 72, 40, 84, 76, 74],
      ['Sam Curran', 58, 'arb', 'B', 'bal', 'fm', 70, 72, 132, 80, 70],
      ['Jamie Overton', 75, 'arw', 'A', 'ff', 'fast', 62, 74, 142, 78, 82],
      ['James Coles', 3, 'arb', 'A', 'bal', 'os', 64, 60, 88, 76, 74],
      ['Liam Dawson', 83, 'arw', 'B', 'sw', 'os', 60, 74, 88, 78, 58],
      ['Brydon Carse', 92, 'bowl', 'T', 'bal', 'fast', 40, 78, 143, 76, 65],
      ['Jofra Archer', 22, 'bowl', 'T', 'bal', 'fast', 30, 88, 146, 76, 60],
      ['Adil Rashid', 95, 'bowl', 'T', 'bal', 'ls', 34, 84, 85, 70, 50],
      ['Gus Atkinson', 37, 'bowl', 'T', 'bal', 'fast', 32, 80, 142, 74, 55],
      ['Sonny Baker', 60, 'bowl', 'T', 'bal', 'fast', 12, 72, 144, 68, 40],
    ],
  },
  {
    code: 'PAK', name: 'Pakistan', primary: '#0f7a3a', secondary: '#b8e04a', alt: ['#b8e04a', '#0b4d26'],
    emblem: { shape: 'circle', icon: 'star' }, captain: 'Shaheen Shah Afridi', bench: ['Saad Baig', 'Faheem Ashraf', 'Arafat Minhas', 'Sufiyan Moqim'],
    source: 'ODI squad for the tri-series v England and Sri Lanka (Oct 2026), after the changes during it',
    players: [
      ['Fakhar Zaman', 39, 'bat', 'A', 'ff', null, 80, 0, 0, 72, 86],
      ['Sahibzada Farhan', 14, 'bat', 'A', 'ff', null, 76, 0, 0, 74, 82],
      ['Babar Azam', 56, 'bat', 'D', 'bal', null, 86, 0, 0, 80, 58],
      ['Salman Ali Agha', 11, 'arb', 'B', 'sw', 'os', 74, 62, 86, 78, 62],
      ['Hasan Nawaz', 12, 'bat', 'A', 'bf', null, 72, 0, 0, 74, 88],
      ['Muhammad Ghazi Ghori', 45, 'wk', 'D', 'bal', null, 66, 0, 0, 80, 58],
      ['Saad Baig', 27, 'wk', 'A', 'bal', null, 66, 0, 0, 78, 78],
      ['Shadab Khan', 29, 'arw', 'A', 'bal', 'ls', 66, 78, 88, 86, 76],
      ['Faheem Ashraf', 8, 'arw', 'A', 'ff', 'fm', 62, 72, 134, 76, 80],
      ['Arafat Minhas', 36, 'arw', 'B', 'bal', 'os', 58, 68, 86, 74, 60],
      ['Shaheen Shah Afridi', 10, 'bowl', 'T', 'bal', 'fast', 30, 86, 140, 72, 65],
      ['Naseem Shah', 71, 'bowl', 'T', 'bal', 'fast', 26, 82, 143, 70, 60],
      ['Haris Rauf', 97, 'bowl', 'T', 'bal', 'fast', 18, 80, 148, 74, 55],
      ['Abrar Ahmed', 40, 'bowl', 'T', 'bal', 'ls', 12, 82, 86, 66, 40],
      ['Sufiyan Moqim', 77, 'bowl', 'T', 'bal', 'ls', 12, 74, 84, 68, 40],
    ],
  },
  {
    code: 'SL', name: 'Sri Lanka', primary: '#1b3a8c', secondary: '#f7b500', alt: ['#f7b500', '#1b3a8c'],
    emblem: { shape: 'hexagon', icon: 'sun' }, captain: 'Kusal Mendis', bench: ['Pavan Rathnayake', 'Sonal Dinusha', 'Asitha Fernando', 'Eshan Malinga'],
    source: 'ODI squad for the India tour, named 3 Dec 2026',
    players: [
      ['Pathum Nissanka', 2, 'bat', 'D', 'ff', null, 82, 0, 0, 78, 64],
      ['Avishka Fernando', 23, 'bat', 'A', 'ff', null, 76, 0, 0, 72, 78],
      ['Kusal Mendis', 13, 'wk', 'A', 'sw', null, 80, 0, 0, 80, 76],
      ['Kamindu Mendis', 11, 'arb', 'B', 'bal', 'os', 78, 58, 85, 84, 64],
      ['Pavan Rathnayake', 31, 'bat', 'D', 'bal', null, 72, 0, 0, 74, 56],
      ['Janith Liyanage', 18, 'arb', 'B', 'bal', 'med', 72, 60, 124, 76, 60],
      ['Dasun Shanaka', 7, 'arb', 'A', 'ff', 'med', 72, 64, 126, 78, 88],
      ['Sonal Dinusha', 37, 'arb', 'B', 'bal', 'os', 66, 64, 86, 76, 58],
      ['Wanindu Hasaranga', 49, 'arw', 'A', 'bal', 'ls', 66, 86, 88, 82, 80],
      ['Dunith Wellalage', 64, 'arw', 'B', 'sw', 'os', 62, 76, 86, 76, 56],
      ['Maheesh Theekshana', 61, 'bowl', 'T', 'bal', 'os', 30, 82, 92, 72, 50],
      ['Dushmantha Chameera', 5, 'bowl', 'T', 'bal', 'fast', 26, 78, 143, 72, 55],
      ['Asitha Fernando', 60, 'bowl', 'T', 'bal', 'fm', 14, 75, 136, 70, 40],
      ['Dilshan Madushanka', 98, 'bowl', 'T', 'bal', 'fm', 12, 76, 136, 68, 40],
      ['Eshan Malinga', 99, 'bowl', 'T', 'bal', 'fast', 12, 72, 140, 68, 40],
    ],
  },
];

const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const seedOf = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

/** One shipped player, with ratings worked out from the line in the table. Ids are stable: `ind-virat-kohli`. */
export function nationalPlayer(code, row) {
  const [name, number, roleCode, styleCode, techCode, bowlCode, bat, bowl, kph, field, aggr] = row;
  const [role, arType] = ROLES[roleCode];
  const battingStyle = STYLES[styleCode];
  const bowlingType = bowlCode ? BOWL[bowlCode] : null;
  const rng = new RNG(seedOf(code + name));
  const j = (v, d = 2) => Math.round(clamp(v + rng.range(-d, d), 1, 99));
  const r = {
    batting: j(bat, 1),
    timing: j(bat + (battingStyle === 'defensive' ? 4 : battingStyle === 'attacker' ? -2 : 0)),
    aggression: j(aggr || 50),
  };
  if (bowlingType) {
    const t = BOWLING_TYPES[bowlingType];
    const partTime = role === 'batsman';
    r.bowlAccuracy = j(bowl + 1);
    r.bowlMovement = j(bowl - 1);
    r.bowlStamina = j(partTime ? bowl - 8 : bowl + 2);
    r.bowlSpeed = Math.round(clamp(50 + (kph - t.baseKph) / t.kphPerPoint, 1, 99));
  } else {
    r.bowlAccuracy = j(16); r.bowlMovement = j(16); r.bowlStamina = j(16); r.bowlSpeed = j(16);
  }
  r.catching = j(role === 'wicketkeeper' ? field + 4 : field);
  r.fielding = j(role === 'wicketkeeper' ? field - 6 : field);
  return normalizePlayer({
    id: `${code.toLowerCase()}-${slug(name)}`,
    name, number, role, battingStyle, arType, bowlingType,
    technique: TECH[techCode] || 'balanced',
    ...r,
  });
}

/** The seven national teams as fresh copies, each with its usual XI. */
export function nationalTeamSpecs() {
  return TEAMS.map(t => {
    const players = t.players.map(row => nationalPlayer(t.code, row));
    return {
      id: `nat-${t.code.toLowerCase()}`,
      national: t.code,
      name: t.name,
      short: t.code,
      primary: t.primary,
      secondary: t.secondary,
      alt: { primary: t.alt[0], secondary: t.alt[1] },
      emblem: { ...t.emblem },
      captain: players.find(p => p.name === t.captain)?.id || null,
      xi: players.filter(p => !t.bench.includes(p.name)).map(p => p.id),
      source: t.source,
      players,
      battingOrder: players.map(p => p.id),
      dataVersion: NATIONAL_DATA_VERSION,
    };
  });
}

export const NATIONAL_CODES = TEAMS.map(t => t.code);
