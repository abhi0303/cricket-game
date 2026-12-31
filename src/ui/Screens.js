// Menu screens. Each screen is { title, html(app), bind(root, app), back }.
import { esc, toast, $, $$, glyph } from './UI.js';
import { emblemDataURL, EMBLEM_SHAPES, EMBLEM_ICONS } from './Emblem.js';
import {
  ROLE_LABELS, ROLE_SHORT, BAT_STYLES_FOR_ROLE, BAT_STYLE_LABELS, TECHNIQUES, AR_TYPES, BOWLING_TYPES,
  RATING_KEYS, RATING_LABELS, BOWLING_RATING_KEYS, normalizePlayer, playerTagline, bowlerKph,
} from '../game/PlayerAttributes.js';
import {
  validatePlayingXI, validateSquad, autoSelectXI, reconcileBattingOrder, defaultBattingOrder, generateSquad, newBlankPlayer, MAX_SQUAD, MIN_SQUAD,
} from '../game/TeamManager.js';
import { setLineup, useLineup, dropFromLineups, formatsPicked, normalizeLineups } from '../game/Lineups.js';
import { nationalNamed } from '../game/League.js';
import {
  FORMATS, formatOf, careerLine, batAverage, strikeRate, highScore, bowlAverage, economy, bestBowling, oversBowled,
} from '../game/CareerStats.js';
import { STADIUMS, TIMES } from '../scene/StadiumScene.js';
import { DIFFICULTY } from '../game/Difficulty.js';
import { DEFAULT_BINDINGS, ACTION_LABELS, PROFILE_LABELS, PAD_LABELS, keyLabel, cloneBindings } from '../controls/Bindings.js';
import { RNG } from '../utils/Random.js';
import { BATTING_VIEWS, BOWLING_VIEWS, normalizeBattingView, normalizeBowlingView } from '../scene/CameraPoses.js';
import { normalizeNetsConfig } from '../game/NetsConfig.js';
import { netsFormHTML, readNetsForm, netsFormClick, syncNetsFormLabels, refocusNetsForm } from './NetsForm.js';
import { creditsListHTML } from './Credits.js';

const ROLE_CLASS = { batsman: 'r-bat', wicketkeeper: 'r-wk', allrounder: 'r-ar', bowler: 'r-bowl' };
const COLOR_SWATCHES = ['#14806a', '#1f6feb', '#b3261e', '#5b3fa6', '#e07a1f', '#0f8b8d', '#222831', '#ff5a76', '#3d5a40', '#f4d35e', '#ffffff', '#00b4d8'];

function badge(p) { return `<span class="badge ${ROLE_CLASS[p.role]}">${ROLE_SHORT[p.role]}</span>`; }
function ovr(p) { return `<span class="ovr">${p.overall}</span>`; }

function teamCard(team, fmt) {
  const v = validatePlayingXI(team.players, team.xi);
  return `<div class="team-card" style="--c1:${team.primary};--c2:${team.secondary}">
    <button class="tc-arrow" data-go="teamPrev" aria-label="Previous team">‹</button>
    <img src="${emblemDataURL(team, 96)}" alt="" width="64" height="64">
    <div class="tc-info"><div class="tc-label">Playing as</div><div class="tc-name">${esc(team.name)}</div>
    <div class="tc-sub">${team.players.length} players · ${esc(FORMATS.find(f => f.id === fmt)?.label || '')} XI ${v.ok ? '<b class="ok">ready</b>' : '<b class="bad">needs attention</b>'}</div></div>
    <button class="tc-arrow" data-go="teamNext" aria-label="Next team">›</button></div>`;
}

// ---------------------------------------------------------------- main menu
export const MainMenu = {
  title: 'Main Menu',
  html(app) {
    const saved = app.hasSavedMatch();
    return `<div class="menu-wrap">
      <div class="logo"><span class="l1">LOW-POLY</span><span class="l2">CRICKET</span><span class="l3">World Series</span></div>
      ${teamCard(app.team, app.format)}
      <nav class="menu-list">
        ${saved ? `<button class="btn primary" data-go="resume">▶ Resume Match <small>${esc(saved)}</small></button>` : ''}
        <button class="btn ${saved ? '' : 'primary'}" data-go="play">Play Match</button>
        <button class="btn" data-go="nets">Net Practice <small>Batting practice against the bowler you choose</small></button>
        <button class="btn" data-go="create">Create My Team</button>
        <button class="btn" data-go="players">Manage Players</button>
        <button class="btn" data-go="strategy">Team Strategy</button>
        <button class="btn" data-go="setup">Match Settings</button>
        <button class="btn" data-go="controls">Controls &amp; Tutorial</button>
        <button class="btn" data-go="credits">Credits</button>
      </nav>
      <div class="menu-foot">${app.input.pad.connected ? `🎮 ${esc(app.input.pad.style === 'ps' ? 'PlayStation' : 'Xbox')}-style controller connected` : 'Keyboard ready · connect a controller any time'}</div>
    </div>`;
  },
  bind(root, app) {
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-go]');
      if (!b) return;
      const go = b.dataset.go;
      if (go === 'teamPrev' || go === 'teamNext') {
        const n = app.teams.length, i = app.teams.indexOf(app.team);
        app.setMyTeam(app.teams[(i + (go === 'teamNext' ? 1 : -1) + n) % n].id);
        app.render();
        $(`[data-go="${go}"]`, app.uiRoot)?.focus();
        return;
      }
      if (go === 'players') Object.assign(ManagePlayers.state, { teamId: app.team.id, sel: null, lfmt: null });
      if (go === 'resume') app.resumeMatch();
      else if (go === 'play') app.playMatch();
      else app.go(go);
    });
  },
};

// ---------------------------------------------------------------- create team
export const CreateTeam = {
  title: 'Create My Team',
  back: 'main',
  html(app) {
    const t = app.customTeam;
    const swatches = (name, cur) => COLOR_SWATCHES.map(c => `<button class="swatch ${c === cur ? 'sel' : ''}" data-swatch="${name}" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`).join('');
    return `<div class="panel wide">
      <h1>Create My Team <small>Your own club, alongside the national sides</small></h1>
      <div class="grid2">
        <div class="form">
          <label>Team name <input id="tname" maxlength="24" value="${esc(t.name)}"><small class="field-note bad" id="tname-note" role="status"></small></label>
          <label>Short code (scoreboard) <input id="tshort" maxlength="4" value="${esc(t.short)}"></label>
          <label>Primary (jersey) colour <span class="row"><input type="color" id="c1" value="${t.primary}">${swatches('primary', t.primary)}</span></label>
          <label>Secondary colour <span class="row"><input type="color" id="c2" value="${t.secondary}">${swatches('secondary', t.secondary)}</span></label>
          <label>Emblem shape <select id="eshape">${EMBLEM_SHAPES.map(s => `<option ${s === t.emblem.shape ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
          <label>Emblem icon <select id="eicon">${EMBLEM_ICONS.map(s => `<option ${s === t.emblem.icon ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        </div>
        <div class="preview">
          <img id="emb" src="${emblemDataURL(t, 192)}" width="160" height="160" alt="Team emblem">
          <div class="jersey" id="jersey" style="--c1:${t.primary};--c2:${t.secondary}"><span class="j-team">${esc(t.short)}</span><span class="j-num">10</span></div>
          <p class="muted">Your colours appear on the players' kits, the scoreboard and the HUD.</p>
        </div>
      </div>
      <div class="actions">
        <button class="btn" data-act="regen">New random squad (15)</button>
        <button class="btn primary" data-act="save">Save &amp; manage players →</button>
        <button class="btn ghost" data-act="back">Back</button>
      </div>
    </div>`;
  },
  bind(root, app) {
    const t = app.customTeam;
    const refresh = () => {
      // A national side's name would make a second copy of that country in every team list.
      const name = $('#tname', root).value.trim() || 'My Team';
      const nat = nationalNamed(name);
      $('#tname-note', root).textContent = nat ? `${nat.name} is already a national side here. Give your club its own name.` : '';
      if (!nat) t.name = name;
      t.short = ($('#tshort', root).value.trim() || t.name.slice(0, 3)).toUpperCase().slice(0, 4);
      t.primary = $('#c1', root).value; t.secondary = $('#c2', root).value;
      t.emblem = { shape: $('#eshape', root).value, icon: $('#eicon', root).value };
      $('#emb', root).src = emblemDataURL(t, 192);
      const j = $('#jersey', root);
      j.style.setProperty('--c1', t.primary); j.style.setProperty('--c2', t.secondary);
      $('.j-team', j).textContent = t.short;
      $$('.swatch', root).forEach(s => s.classList.toggle('sel', s.dataset.color === (s.dataset.swatch === 'primary' ? t.primary : t.secondary)));
    };
    root.addEventListener('input', refresh);
    root.addEventListener('change', refresh);
    root.addEventListener('click', e => {
      const sw = e.target.closest('[data-swatch]');
      if (sw) { $(sw.dataset.swatch === 'primary' ? '#c1' : '#c2', root).value = sw.dataset.color; refresh(); return; }
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'regen') {
        if (!confirm(`Replace all ${t.players.length} players with a new random squad of 15? Career stats start again from zero.`)) return;
        t.players = generateSquad(new RNG(), { strength: 0.6 });
        t.xi = []; t.battingOrder = []; t.captain = null; t.lineups = null;
        t.lineups = normalizeLineups(t);                  // a new XI for every format
        useLineup(t, app.format);
        app.saveTeam(); toast('New squad generated, with an XI for every format');
      } else if (a === 'save') { refresh(); app.saveTeam(); ManagePlayers.state.teamId = t.id; ManagePlayers.state.sel = null; app.go('players'); }
      else if (a === 'back') { refresh(); app.saveTeam(); app.go('main'); }
    });
  },
};

// ---------------------------------------------------------------- manage players
const FILTERS = { all: 'All', batsman: 'Batsmen', wicketkeeper: 'Keepers', allrounder: 'All-rounders', bowler: 'Bowlers', spin: 'Spin', pace: 'Pace', xi: 'In XI' };
const FMT_SHORT = { t20: 'T20', odi: 'ODI', test: 'Test', other: 'Oth' };
const fmtLabel = f => FORMATS.find(x => x.id === f)?.label || f;

/**
 * One segmented tab bar: `items` are [key, label, attrs?]; the selected tab is filled. `attr` names the
 * data attribute each tab carries (data-team, data-filter …).
 */
function segTabs(items, cur, attr, cls = '') {
  return `<div class="seg ${cls}" role="tablist">${items.map(([k, label, extra = '']) => `<button class="seg-tab ${k === cur ? 'sel' : ''}" role="tab" aria-selected="${k === cur}" data-${attr}="${esc(k)}" ${extra}>${label}</button>`).join('')}</div>`;
}

// A selected team tab wears the team's colour, with text that reads on it.
const lum = c => { const v = [1, 3, 5].map(i => parseInt(String(c).slice(i, i + 2), 16) / 255 || 0).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
function tabColours(team) {
  const fill = lum(team.primary) > 0.8 ? team.secondary : team.primary;   // a white kit: its trim colour
  return `--c1:${team.primary};--c2:${team.secondary};--tc:${fill};--tink:${lum(fill) > 0.42 ? '#172B35' : '#FFFFFF'}`;
}

function teamTabsHTML(app, selId) {
  return segTabs(app.teams.map(x => [x.id, `<i class="tswatch"></i>${esc(x.name)}${x.id === app.team.id ? ' <small>(you)</small>' : ''}`, `style="${tabColours(x)}"`]), selId, 'team', 'team-tabs');
}

/** The format tabs for lineups: the one the next match is played in is marked. */
function formatTabsHTML(app, cur, attr = 'lfmt') {
  return segTabs(FORMATS.map(f => [f.id, `${f.label}${f.id === app.format ? ' <small class="next">next match</small>' : ''}`, `title="${esc(f.note)}"`]), cur, attr, 'fmt-tabs');
}

function battingText(p) {
  if (p.role === 'wicketkeeper' && p.battingStyle === 'tailender') return 'Keeper only';
  const style = BAT_STYLE_LABELS[p.battingStyle] || '—';
  // the technique adds something only when it isn't the all-purpose one
  return p.battingStyle === 'tailender' || !TECHNIQUES[p.technique] || p.technique === 'balanced' ? style : `${style} · ${TECHNIQUES[p.technique].short}`;
}
function bowlingText(p) {
  const b = BOWLING_TYPES[p.bowlingType];
  if (!b) return '<span class="muted">—</span>';
  return `${esc(b.label)}${p.role === 'batsman' ? ' <small>part-time</small>' : ''}`;
}

/** The squad as a list: shirt number, name, the formats they're picked for, how they bat and bowl. */
function playerListHTML(app, team, list, selId) {
  const head = `<div class="pl-head" role="row"><span>#</span><span>Name</span><span>Playing XI</span><span class="pl-style"><span>Batting</span><span>Bowling</span></span></div>`;
  const rows = list.map(p => {
    const picked = formatsPicked(team, p.id);
    const xi = FORMATS.map(f => `<i class="fx ${picked.includes(f.id) ? 'on' : ''}" title="${esc(f.label)}: ${picked.includes(f.id) ? 'in the XI' : 'not picked'}">${FMT_SHORT[f.id]}</i>`).join('');
    return `<button class="prow ${p.id === selId ? 'sel' : ''} ${team.xi.includes(p.id) ? 'in-xi' : ''}" role="row" data-pid="${p.id}" style="--c1:${team.primary}">
      <span class="pl-num">${p.number}</span>
      <span class="pl-name"><span class="pl-n">${esc(p.name)}</span>${team.captain === p.id ? ' <small class="pc-c">(c)</small>' : ''}${p.role === 'wicketkeeper' ? ' <small class="pl-wk">(wk)</small>' : ''}</span>
      <span class="pl-xi" aria-label="Playing XI: ${picked.length ? esc(picked.map(fmtLabel).join(', ')) : 'none'}">${xi}</span>
      <span class="pl-style"><span class="pl-bat">${esc(battingText(p))}</span><span class="pl-bowl">${bowlingText(p)}</span></span>
    </button>`;
  }).join('');
  return `<div class="plist" role="table">${head}${rows || '<p class="muted pl-empty">No players match this filter.</p>'}</div>`;
}

/** A player's career in every format, compact enough for the editor panel. */
function careerMiniHTML(app, p) {
  const rows = [...FORMATS.map(f => [f.label, careerLine(app.careers, p.id, f.id)]), ['All', careerLine(app.careers, p.id, 'all')]];
  return `<div class="career-mini">
    <table class="cm-tab"><thead><tr><th class="l">Career</th><th>M</th><th>Runs</th><th>HS</th><th>Avg</th><th>SR</th><th>100s</th><th>50s</th><th>Wkts</th><th>Econ</th><th>BB</th><th>Ct</th></tr></thead>
    <tbody>${rows.map(([label, l]) => `<tr class="${l.m ? '' : 'zero'} ${label === 'All' ? 'all' : ''}"><td class="l">${label}</td><td>${l.m}</td><td>${l.runs}</td><td>${highScore(l)}</td><td>${batAverage(l)}</td><td>${strikeRate(l)}</td><td>${l.f100}</td><td>${l.f50}</td><td>${l.wkts}</td><td>${economy(l)}</td><td>${bestBowling(l)}</td><td>${l.ct + l.st}</td></tr>`).join('')}</tbody></table>
    ${careerLine(app.careers, p.id, 'all').m ? '' : '<p class="muted cm-note">Starts at zero. Every completed match adds to it (T20, ODI, Test, or Others for 2, 5 and 10 overs).</p>'}
  </div>`;
}

function editorHTML(app, p) {
  if (!p) return '<p class="muted">Select a player to see their career and edit name, role, style and ratings.</p>';
  const opt = (list, cur, labels) => list.map(v => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(labels ? labels[v] : v)}</option>`).join('');
  const bowls = p.role === 'bowler' || p.role === 'allrounder';
  const partTime = p.role === 'batsman';
  const typeLabels = Object.fromEntries(Object.entries(BOWLING_TYPES).map(([k, v]) => [k, v.label]));
  const styleLabels = { ...BAT_STYLE_LABELS, tailender: p.role === 'wicketkeeper' ? 'Keeper only (not a top-6 batter)' : 'Tail-ender' };
  const sliders = RATING_KEYS.filter(k => bowls || (partTime && p.bowlingType) || !BOWLING_RATING_KEYS.includes(k)).map(k => `
    <label class="slider"><span>${RATING_LABELS[k]}</span><input type="range" min="1" max="99" data-rate="${k}" value="${p[k]}"><b>${p[k]}</b></label>`).join('');
  return `<div class="editor" data-pid="${p.id}">
    <div class="ed-head"><h2>${esc(p.name)}</h2>${badge(p)}<span class="ovr big">${p.overall}</span></div>
    ${careerMiniHTML(app, p)}
    <div class="grid2 tight">
      <label>Name <input data-f="name" maxlength="24" value="${esc(p.name)}"></label>
      <label>Shirt number <input data-f="number" type="number" min="1" max="99" value="${p.number}"></label>
      <label>Primary role <select data-f="role">${opt(Object.keys(ROLE_LABELS), p.role, ROLE_LABELS)}</select></label>
      <label>Batting style <select data-f="battingStyle">${opt(BAT_STYLES_FOR_ROLE[p.role], p.battingStyle, styleLabels)}</select></label>
      ${p.role !== 'bowler' ? `<label>Batting technique <select data-f="technique">${opt(Object.keys(TECHNIQUES), p.technique, Object.fromEntries(Object.entries(TECHNIQUES).map(([k, v]) => [k, v.label])))}</select></label>` : ''}
      ${p.role === 'allrounder' ? `<label>All-rounder type <select data-f="arType">${opt(Object.keys(AR_TYPES), p.arType, AR_TYPES)}</select></label>` : ''}
      ${bowls ? `<label>Bowling type <select data-f="bowlingType"><option value="">— choose —</option>${opt(Object.keys(BOWLING_TYPES), p.bowlingType, typeLabels)}</select></label>` : ''}
      ${partTime ? `<label>Part-time bowling <select data-f="bowlingType"><option value="">None</option>${opt(Object.keys(BOWLING_TYPES), p.bowlingType, typeLabels)}</select></label>` : ''}
    </div>
    <div class="ed-slot">${esc(playerTagline(p))}${p.bowlingType ? ` · stock ball ≈ ${Math.round(bowlerKph(p))} km/h` : ''}</div>
    <div class="sliders">${sliders}</div>
    <div class="actions"><button class="btn danger" data-act="remove">Release player</button></div>
  </div>`;
}

// Career table columns: [key, label, cell(line), sort value(line)]. Sorting is high to low (economy low to high).
const num = v => (v === '-' ? -1 : Number(v));
const CAREER_COLS = {
  bat: [
    ['m', 'M', l => l.m, l => l.m], ['inn', 'Inn', l => l.inn, l => l.inn], ['no', 'NO', l => l.no, l => l.no],
    ['runs', 'Runs', l => l.runs, l => l.runs], ['hs', 'HS', highScore, l => l.hs + (l.hsNo ? 0.5 : 0)],
    ['avg', 'Avg', batAverage, l => num(batAverage(l))], ['sr', 'SR', strikeRate, l => num(strikeRate(l))],
    ['f100', '100s', l => l.f100, l => l.f100], ['f50', '50s', l => l.f50, l => l.f50],
    ['fours', '4s', l => l.fours, l => l.fours], ['sixes', '6s', l => l.sixes, l => l.sixes],
  ],
  bowl: [
    ['ov', 'Overs', oversBowled, l => l.bBalls], ['wkts', 'Wkts', l => l.wkts, l => l.wkts], ['bruns', 'Runs', l => (l.bBalls ? l.bRuns : '-'), l => l.bRuns],
    ['bavg', 'Avg', bowlAverage, l => -num(bowlAverage(l)) || -1e9], ['econ', 'Econ', economy, l => (l.bBalls ? -l.bRuns / l.bBalls : -1e9)],
    ['bb', 'Best', bestBowling, l => l.bbW * 1000 - l.bbR], ['w5', '5w', l => l.w5, l => l.w5],
  ],
  field: [['ct', 'Ct', l => l.ct, l => l.ct], ['st', 'St', l => l.st, l => l.st]],
};

function careerTableHTML(app, t, s) {
  const cols = [...CAREER_COLS.bat, ...CAREER_COLS.bowl, ...CAREER_COLS.field];
  const sortCol = cols.find(c => c[0] === s.sort);
  const rows = t.players.map((p, i) => ({ p, i, l: careerLine(app.careers, p.id, s.format) }));
  if (sortCol) rows.sort((a, b) => sortCol[3](b.l) - sortCol[3](a.l) || a.i - b.i);
  const head = c => `<th><button class="cs-sort ${s.sort === c[0] ? 'sel' : ''}" data-sort="${c[0]}">${c[1]}</button></th>`;
  const fmt = s.format === 'all' ? 'All formats' : FORMATS.find(f => f.id === s.format)?.label;
  const played = rows.some(r => r.l.m);
  return `<div class="cs-wrap"><table class="career-table">
    <thead><tr class="grp"><th colspan="2" class="l">${esc(fmt)}</th><th colspan="${CAREER_COLS.bat.length}">Batting</th><th colspan="${CAREER_COLS.bowl.length}">Bowling</th><th colspan="2">Fielding</th></tr>
    <tr><th><button class="cs-sort ${!sortCol ? 'sel' : ''}" data-sort="order">#</button></th><th class="l">Player</th>${cols.map(head).join('')}</tr></thead>
    <tbody>${rows.map(({ p, l }) => `<tr class="${l.m ? '' : 'zero'} ${t.xi.includes(p.id) ? 'in-xi' : ''}">
      <td>${p.number}</td><td class="l"><button class="cs-name" data-open="${p.id}">${esc(p.name)}</button>${t.captain === p.id ? ' <small class="pc-c">(c)</small>' : ''}</td>
      ${cols.map(c => `<td class="${c[0] === s.sort ? 'sorted' : ''}">${c[2](l)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>
  <p class="muted cs-note">${played ? 'Click a column to sort, or a name to open the player.' : 'Nobody has played yet: every player starts at zero.'} Stats are added for both teams when a match is complete, in its format: T20 (20 overs), ODI (50), Test, or Others (2, 5 and 10 overs).</p>`;
}

// ---------------------------------------------------------------- lineups (an XI for each format)
function compositionPanel(v) {
  const value = l => (l.mode === 'info' ? `${l.count}` : l.mode === 'range' ? `${l.count} <small>(${l.target})</small>` : `${l.count}/${l.target}${l.mode === 'min' ? ' <small>min</small>' : ''}`);
  return `<div class="composition">
    ${v.lines.map(l => `<div class="cline ${l.mode === 'info' ? 'info' : l.ok ? 'ok' : 'bad'}"><span>${esc(l.label)}</span><b>${value(l)}</b></div>`).join('')}
    ${v.ok ? '<div class="cmsg ok">✔ Playing XI is ready. Any 11 can play, as long as one keeps wicket.</div>' : `<ul class="cmsg bad">${v.errors.map(e => `<li>${esc(e.message)}</li>`).join('')}</ul>`}
    ${v.ok && v.warnings?.length ? `<ul class="cmsg warn">${v.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

const ROLE_ORDER = ['wicketkeeper', 'batsman', 'allrounder', 'bowler'];

/**
 * A team's XI and batting order for one format: the squad to pick from, the XI's make-up and the order.
 * `extra` goes under the batting order (the field setting, in Team Strategy).
 */
function lineupHTML(team, fmt, extra = '') {
  const l = team.lineups?.[fmt] || { xi: [], battingOrder: [] };
  const v = validatePlayingXI(team.players, l.xi);
  const byId = new Map(team.players.map(p => [p.id, p]));
  const order = reconcileBattingOrder(team.players, l.xi, l.battingOrder).map(id => byId.get(id)).filter(Boolean);
  const sorted = team.players.slice().sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || b.overall - a.overall);
  const label = fmtLabel(fmt);
  return `<div class="split three lineup" data-lineup="${fmt}">
    <div class="col">
      <h3>Squad <button class="btn small" data-act="auto" title="The computer's best XI for ${esc(label)}">Auto-pick ${esc(label)} XI</button></h3>
      <div class="xi-list">${sorted.map(p => `<button class="xi-row ${l.xi.includes(p.id) ? 'on' : ''}" data-toggle="${p.id}">
        <span class="tick">${l.xi.includes(p.id) ? '✓' : ''}</span><span class="pc-num">${p.number}</span>${badge(p)}
        <span class="xi-name">${esc(p.name)}<small>${esc(playerTagline(p))}</small></span>${ovr(p)}</button>`).join('')}</div>
    </div>
    <div class="col"><h3>${esc(label)} XI</h3>${compositionPanel(v)}</div>
    <div class="col">
      <h3>Batting order</h3>
      <ol class="order">${order.map((p, i) => `<li><span class="xi-name">${esc(p.name)} <small>${esc(playerTagline(p))}</small></span>
        <button class="mini" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">▲</button><button class="mini" data-down="${i}" ${i === order.length - 1 ? 'disabled' : ''} aria-label="Move down">▼</button></li>`).join('') || '<li class="muted">Pick players from the squad.</li>'}</ol>
      ${extra}
    </div>
  </div>`;
}

/**
 * Clicks inside a lineup editor: pick or drop a player, move one up or down the order, or let the computer
 * pick. Returns the selector to focus after the change, or null if the click wasn't for the editor.
 */
function lineupClick(e, app, team, fmt) {
  const l = team.lineups?.[fmt] || { xi: [], battingOrder: [] };
  let focus = null;
  const tg = e.target.closest('[data-toggle]');
  const up = e.target.closest('[data-up]'), dn = e.target.closest('[data-down]');
  if (tg) {
    const id = tg.dataset.toggle;
    setLineup(team, fmt, l.xi.includes(id) ? l.xi.filter(x => x !== id) : [...l.xi, id]);
    focus = `[data-toggle="${id}"]`;
  } else if (up || dn) {
    const order = reconcileBattingOrder(team.players, l.xi, l.battingOrder);
    const i = Number((up || dn).dataset[up ? 'up' : 'down']);
    const j = up ? i - 1 : i + 1;
    if (j < 0 || j >= order.length) return null;
    [order[i], order[j]] = [order[j], order[i]];
    setLineup(team, fmt, l.xi, order);
    focus = `[data-${up ? 'up' : 'down'}="${j}"]`;
  } else if (e.target.closest('[data-act="auto"]')) {
    const xi = autoSelectXI(team.players, fmt);
    if (!xi) { toast('No XI possible with this squad: it needs 11 players and a wicketkeeper. Check Manage Players.', 3500, 'bad'); return '[data-act="auto"]'; }
    setLineup(team, fmt, xi, defaultBattingOrder(team.players, xi));
    toast(`${esc(fmtLabel(fmt))} XI picked for ${esc(team.name)}`, 1800);
    focus = '[data-act="auto"]';
  } else return null;
  if (fmt === app.format) useLineup(team, fmt);   // the XI the next match is played with
  app.saveTeam();
  return focus;
}

export const ManagePlayers = {
  title: 'Manage Players',
  back: 'main',
  state: { teamId: null, filter: 'all', sel: null, view: 'players', format: 'all', sort: 'order', lfmt: null },
  team(app) { return app.teamById(this.state.teamId) || app.team; },
  html(app) {
    const s = this.state;
    const t = this.team(app);
    s.teamId = t.id;
    s.lfmt = s.lfmt || app.format;
    const mine = t.id === app.team.id;
    const list = t.players.filter(p => s.filter === 'all' || p.role === s.filter
      || (s.filter === 'spin' && BOWLING_TYPES[p.bowlingType]?.kind === 'spin')
      || (s.filter === 'pace' && BOWLING_TYPES[p.bowlingType]?.kind === 'pace')
      || (s.filter === 'xi' && t.xi.includes(p.id)));
    const v = validateSquad(t.players);
    const sel = t.players.find(p => p.id === s.sel) || null;
    const full = t.players.length >= MAX_SQUAD;
    const sub = s.view === 'stats' ? segTabs([['all', 'All formats'], ...FORMATS.map(f => [f.id, f.label])], s.format, 'fmt')
      : s.view === 'xis' ? formatTabsHTML(app, s.lfmt)
        : segTabs(Object.entries(FILTERS).map(([k, l]) => [k, k === 'xi' ? `In ${fmtLabel(app.format)} XI` : l]), s.filter, 'filter');
    let body;
    if (s.view === 'stats') body = careerTableHTML(app, t, s);
    else if (s.view === 'xis') body = `<p class="muted lineup-note">Each format keeps its own XI and batting order, and a match plays the one for its format. The <b>${esc(fmtLabel(app.format))}</b> XI plays next (Match Settings: ${app.settings.format === 'test' ? 'Test match' : `${esc(app.settings.overs)} overs`}).</p>${lineupHTML(t, s.lfmt)}`;
    else body = `<div class="split">
        ${playerListHTML(app, t, list, s.sel)}
        <div class="side">${editorHTML(app, sel)}
          <div class="validation ${v.ok ? 'ok' : 'bad'}"><h3>${v.ok ? '✔ Squad is valid' : '✖ Squad problems'}</h3>
          ${v.ok ? `<p>${t.players.length} players with unique numbers and a wicketkeeper. ${full ? 'The squad is full.' : `Room for ${MAX_SQUAD - t.players.length} more.`}</p>` : `<ul>${v.errors.slice(0, 8).map(e => `<li>${esc(e.message)}</li>`).join('')}</ul>`}</div>
        </div>
      </div>`;
    return `<div class="panel wide players">
      <h1>Manage Players <small>${esc(t.name)} · ${t.players.length}/${MAX_SQUAD} players${t.source ? ` · ${esc(t.source)}` : ''}</small></h1>
      ${teamTabsHTML(app, t.id)}
      <div class="filters">
        ${segTabs([['players', 'Players'], ['xis', 'Playing XIs'], ['stats', 'Career stats']], s.view, 'view', 'view-seg')}
        <span class="spacer"></span><button class="btn small" data-act="add" ${full ? 'disabled' : ''} title="${full ? `A squad holds up to ${MAX_SQUAD} players` : 'New players start with zero career stats'}">+ Add player</button></div>
      <div class="subtabs">${sub}</div>
      ${body}
      <div class="actions"><button class="btn primary" data-go="strategy">${mine ? 'Team strategy →' : `Play as ${esc(t.name)} →`}</button><button class="btn ghost" data-go="main">Back</button></div>
    </div>`;
  },
  bind(root, app) {
    const s = this.state;
    const team = () => this.team(app);
    const rerender = (keepFocus = null) => { app.saveTeam(); app.render(); if (keepFocus) $(keepFocus, app.uiRoot)?.focus(); };
    root.addEventListener('click', e => {
      const tm = e.target.closest('[data-team]');
      if (tm) { s.teamId = tm.dataset.team; s.sel = null; rerender(`[data-team="${s.teamId}"]`); return; }
      const vw = e.target.closest('[data-view]');
      if (vw) { s.view = vw.dataset.view; rerender(`[data-view="${s.view}"]`); return; }
      const fm = e.target.closest('[data-fmt]');
      if (fm) { s.format = fm.dataset.fmt; rerender(`[data-fmt="${s.format}"]`); return; }
      const lf = e.target.closest('[data-lfmt]');
      if (lf) { s.lfmt = lf.dataset.lfmt; rerender(`[data-lfmt="${s.lfmt}"]`); return; }
      const so = e.target.closest('[data-sort]');
      if (so) { s.sort = so.dataset.sort; rerender(`[data-sort="${s.sort}"]`); return; }
      const op = e.target.closest('[data-open]');
      if (op) { s.view = 'players'; s.filter = 'all'; s.sel = op.dataset.open; rerender(`.prow[data-pid="${s.sel}"]`); return; }
      const f = e.target.closest('[data-filter]');
      if (f) { s.filter = f.dataset.filter; rerender(`[data-filter="${s.filter}"]`); return; }
      const c = e.target.closest('.prow');
      if (c) { s.sel = c.dataset.pid; rerender(`.prow[data-pid="${s.sel}"]`); return; }
      if (s.view === 'xis' && e.target.closest('.lineup')) {
        const focus = lineupClick(e, app, team(), s.lfmt);
        if (focus) { app.render(); $(focus, app.uiRoot)?.focus(); }
        return;
      }
      const go = e.target.closest('[data-go]');
      if (go) {
        if (go.dataset.go === 'strategy') {
          if (team().id !== app.team.id) { app.setMyTeam(team().id); toast(`You now play as ${esc(team().name)}`); }
          TeamStrategy.state.fmt = s.view === 'xis' ? s.lfmt : null;
        }
        app.go(go.dataset.go);
        return;
      }
      const a = e.target.closest('[data-act]')?.dataset.act;
      const t = team();
      if (a === 'add') {
        if (t.players.length >= MAX_SQUAD) { toast(`A squad holds up to ${MAX_SQUAD} players. Release one first.`, 3000, 'bad'); return; }
        const p = newBlankPlayer(t.players);
        t.players.push(p); s.sel = p.id; s.view = 'players'; s.filter = 'all';
        toast(`${esc(p.name)} joins ${esc(t.name)} (${t.players.length}/${MAX_SQUAD}). Rename and set them up; their career starts at zero.`, 3600);
        rerender('[data-f="name"]');
      } else if (a === 'remove' && s.sel) {
        const p = t.players.find(x => x.id === s.sel);
        if (!p) return;
        if (t.players.length <= MIN_SQUAD) { toast(`A squad needs at least ${MIN_SQUAD} players.`, 3000, 'bad'); return; }
        if (!confirm(`Release ${p.name}?`)) return;
        t.players = t.players.filter(x => x.id !== s.sel);
        dropFromLineups(t, s.sel);
        if (t.captain === s.sel) t.captain = null;
        s.sel = null;
        rerender();
      }
    });
    const edit = (e) => {
      const ed = e.target.closest('.editor');
      if (!ed) return;
      const t = team();
      const i = t.players.findIndex(p => p.id === ed.dataset.pid);
      if (i < 0) return;
      const p = { ...t.players[i] };
      const field = e.target.dataset.f, rate = e.target.dataset.rate;
      if (rate) { p[rate] = Number(e.target.value); e.target.nextElementSibling.textContent = e.target.value; }
      if (field) p[field] = field === 'number' ? Number(e.target.value) : e.target.value || null;
      if (field === 'role' && (p.role === 'bowler' || p.role === 'allrounder') && !p.bowlingType) p.bowlingType = 'medium';
      t.players[i] = normalizePlayer(p);
      if (e.type === 'change' && (field === 'role' || field === 'bowlingType' || field === 'battingStyle' || field === 'name' || field === 'number' || field === 'arType' || field === 'technique')) rerender(`[data-f="${field}"]`);
      else if (rate) { $('.ovr.big', ed).textContent = t.players[i].overall; app.saveTeam(); }
      else if (field === 'name') { $('.ed-head h2', ed).textContent = t.players[i].name; const row = $(`.prow[data-pid="${p.id}"] .pl-n`, root); if (row) row.textContent = t.players[i].name; app.saveTeam(); }
    };
    root.addEventListener('input', edit);
    root.addEventListener('change', edit);
  },
};

// ---------------------------------------------------------------- team strategy / playing XI
export const TeamStrategy = {
  title: 'Team Strategy',
  back: 'main',
  state: { fmt: null },
  /** Opens on the format of the next match unless the way in chose one. */
  enter(app) { if (!this.state.fmt) this.state.fmt = app.format; },
  leave() { this.state.fmt = null; },
  html(app) {
    const t = app.team;
    const fmt = this.state.fmt || app.format;
    const v = validatePlayingXI(t.players, t.xi);
    const field = `<h3>Field setting when bowling</h3>
      <select id="fieldApproach">${[['auto', 'Captain decides (by situation)'], ['attacking', 'Attacking (slips, close catchers)'], ['balanced', 'Balanced'], ['defensive', 'Defensive (protect the boundary)']].map(([k, l]) => `<option value="${k}" ${t.strategy.fieldApproach === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <p class="muted">You can still change the field and bowler at the start of every over.</p>`;
    const next = fmtLabel(app.format);
    return `<div class="panel wide strategy">
      <h1>Team Strategy <small>${esc(t.name)} · an XI for each format, any 11 from ${t.players.length}, one keeps wicket</small></h1>
      <div class="subtabs">${formatTabsHTML(app, fmt, 'sfmt')}</div>
      ${lineupHTML(t, fmt, field)}
      <div class="actions"><button class="btn primary" data-act="play" ${v.ok ? '' : 'disabled'} title="${v.ok ? `Plays the ${esc(next)} XI` : esc(`${next} XI: ${v.errors[0]?.message || ''}`)}">Play Match → <small>${esc(next)} XI</small></button><button class="btn ghost" data-act="back">Back</button></div>
    </div>`;
  },
  bind(root, app) {
    const t = app.team;
    root.addEventListener('click', e => {
      const sf = e.target.closest('[data-sfmt]');
      if (sf) { this.state.fmt = sf.dataset.sfmt; app.render(); $(`[data-sfmt="${this.state.fmt}"]`, app.uiRoot)?.focus(); return; }
      if (e.target.closest('.lineup')) {
        const focus = lineupClick(e, app, t, this.state.fmt || app.format);
        if (focus) { app.render(); $(focus, app.uiRoot)?.focus(); return; }
      }
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'play') app.playMatch();
      else if (a === 'back') app.go('main');
    });
    root.addEventListener('change', e => { if (e.target.id === 'fieldApproach') { t.strategy.fieldApproach = e.target.value; app.saveTeam(); } });
  },
};

// ---------------------------------------------------------------- match settings
export const MatchSetup = {
  title: 'Match Settings',
  back: 'main',
  html(app) {
    const s = app.settings;
    const v = validatePlayingXI(app.team.players, app.team.xi);
    const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${k}" ${String(k) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    return `<div class="panel wide setup">
      <h1>Match Settings</h1>
      <div class="grid3">
        <label>Your team ${sel('myTeam', app.teams.map(t => [t.id, t.name]), app.team.id)}</label>
        <label>Opponent ${sel('opponent', [['random', 'Random team'], ...app.teams.filter(t => t.id !== app.team.id).map(t => [t.id, t.name])], s.opponent)}</label>
        <label>Format ${sel('overs', [[2, '2 overs'], [5, '5 overs'], [10, '10 overs'], [20, '20 overs (T20)'], [50, '50 overs (ODI)'], ['test', 'Test match (5 days, 90 overs a day)']], s.format === 'test' ? 'test' : s.overs)}<small class="muted">Plays your ${FORMATS.find(f => f.id === formatOf(s)).label} XI · career stats: ${FORMATS.find(f => f.id === formatOf(s)).label}</small></label>
        <label>Free hit after a no-ball ${sel('freeHit', [['true', 'On'], ['false', 'Off']], String(s.freeHit !== false))}${s.format === 'test' ? '<small class="muted">Not used in Tests</small>' : ''}</label>
        <label>Difficulty ${sel('difficulty', Object.entries(DIFFICULTY).map(([k, d]) => [k, d.label]), s.difficulty)}</label>
        <label>Stadium ${sel('stadium', Object.entries(STADIUMS).map(([k, d]) => [k, d.label]), s.stadium)}</label>
        <label>Time of day ${sel('timeOfDay', Object.entries(TIMES).map(([k, d]) => [k, d.label]), s.timeOfDay)}</label>
        <label>Toss ${sel('tossMode', [['coin', 'Coin toss'], ['choose', 'Skip toss — I choose']], s.tossMode)}</label>
        <label>Batting camera ${sel('battingCamera', BATTING_VIEWS.map(v => [v.id, v.label]), normalizeBattingView(s.battingCamera ?? s.camera))}</label>
        <label>Bowling camera ${sel('bowlingCamera', BOWLING_VIEWS.map(v => [v.id, v.label]), normalizeBowlingView(s.bowlingCamera))}</label>
        <label>Running between wickets ${sel('assistRunning', [['false', 'Manual (I call the runs)'], ['true', 'Assisted (computer calls)']], String(s.assistRunning))}</label>
        <label>Replays after big moments ${sel('autoReplay', [['true', 'On'], ['false', 'Off']], String(s.autoReplay))}</label>
        <label>Between-ball cinematics ${sel('cinematics', [['true', 'On'], ['false', 'Off (straight to the next ball)']], String(s.cinematics !== false))}</label>
        <label>Bowling aim marker ${sel('aimMarker', [['true', 'Show'], ['false', 'Hide (harder)']], String(s.aimMarker))}</label>
        <label>Graphics ${sel('quality', [['low', 'Low (fast)'], ['medium', 'Medium'], ['high', 'High (sharp shadows)']], s.quality)}</label>
        <label>Sound ${sel('sound', [['true', 'On'], ['false', 'Off']], String(s.sound))}</label>
        <label>On-screen control hints ${sel('hints', [['on', 'Show'], ['off', 'Hide']], s.hints === 'off' ? 'off' : 'on')}</label>
        <label>Touch controls ${sel('touch', [['auto', 'Auto (touch screens)'], ['on', 'On'], ['off', 'Off']], s.touch || 'auto')}</label>
        <label class="slider">Volume <input type="range" id="volume" min="0" max="1" step="0.05" value="${s.volume}"></label>
      </div>
      ${v.ok ? '' : `<div class="validation bad"><h3>${esc(app.team.name)}'s ${esc(FORMATS.find(f => f.id === formatOf(s)).label)} XI isn't ready</h3><p>${esc(v.errors[0].message)}</p><button class="btn small" data-go="strategy">Fix in Team Strategy</button></div>`}
      <div class="actions">
        <button class="btn primary" data-act="start" ${v.ok ? '' : 'disabled'}>Start Match →</button>
        <button class="btn" data-act="save">Save settings</button>
        <button class="btn ghost" data-act="back">Back</button>
      </div>
    </div>`;
  },
  bind(root, app) {
    const s = app.settings;
    const read = () => {
      const my = $('#myTeam', root).value;
      if (my !== app.team.id) app.setMyTeam(my);
      for (const k of ['overs', 'difficulty', 'opponent', 'stadium', 'timeOfDay', 'tossMode', 'battingCamera', 'bowlingCamera', 'quality', 'hints', 'touch']) s[k] = $('#' + k, root).value;
      // the format list mixes over counts with the Test option
      const was = app.format;
      if (s.overs === 'test') { s.format = 'test'; s.overs = 20; } else { s.format = 'limited'; s.overs = Number(s.overs); }
      if (app.format !== was) { app.useFormatLineups(); app.opponent = null; }   // every team plays its XI for the new format
      if (s.opponent === app.team.id) s.opponent = 'random';
      for (const k of ['assistRunning', 'autoReplay', 'cinematics', 'aimMarker', 'sound', 'freeHit']) s[k] = $('#' + k, root).value === 'true';
      s.volume = Number($('#volume', root).value);
      app.saveSettings();
    };
    // The free-hit and career notes follow the format; the opponent list and XI check follow your team.
    root.addEventListener('change', e => { read(); if (e.target.id === 'overs' || e.target.id === 'myTeam') { app.render(); $('#' + e.target.id, app.uiRoot)?.focus(); } });
    root.addEventListener('click', e => {
      const go = e.target.closest('[data-go]');
      if (go) { app.go(go.dataset.go); return; }
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'start') { read(); app.go('toss'); }
      else if (a === 'save') { read(); toast('Settings saved'); app.go('main'); }
      else if (a === 'back') { read(); app.go('main'); }
    });
    if (app.focusStart) { $('[data-act="start"]', root)?.focus(); app.focusStart = false; }
  },
};

// ---------------------------------------------------------------- toss
export const Toss = {
  title: 'Toss',
  back: 'setup',
  state: null,
  html(app) {
    const opp = app.pendingOpponent();
    const s = this.state || (this.state = { step: app.settings.tossMode === 'choose' ? 'choose' : 'call' });
    const u = app.team;
    let body = '';
    if (s.step === 'call') body = `<p>Call it, captain!</p><div class="actions center"><button class="btn primary" data-call="heads">Heads</button><button class="btn primary" data-call="tails">Tails</button></div>`;
    else if (s.step === 'choose') body = `<p>${s.result ? `It's <b>${s.result}</b> — you won the toss!` : 'You choose.'} Bat or bowl first?</p><div class="actions center"><button class="btn primary" data-dec="bat">Bat first</button><button class="btn primary" data-dec="bowl">Bowl first</button></div>`;
    else if (s.step === 'lost') body = `<p>It's <b>${s.result}</b>. ${esc(opp.name)} won the toss and chose to <b>${s.cpuDecision}</b> first.</p><div class="actions center"><button class="btn primary" data-act="go">Let's play →</button></div>`;
    return `<div class="panel toss">
      <h1>The Toss</h1>
      <div class="vs"><div><img src="${emblemDataURL(u, 128)}" width="96" height="96" alt=""><b>${esc(u.name)}</b></div><span>VS</span><div><img src="${emblemDataURL(opp, 128)}" width="96" height="96" alt=""><b>${esc(opp.name)}</b></div></div>
      <div class="coin ${s.flipping ? 'flip' : ''} ${s.result || ''}"><span>${s.result === 'tails' ? 'T' : 'H'}</span></div>
      <div class="vs-info">${app.settings.format === 'test' ? 'Test match · 5 days' : `${app.settings.overs} overs`} · ${esc(DIFFICULTY[app.settings.difficulty].label)} · ${esc(STADIUMS[app.settings.stadium].label)} · ${esc(TIMES[app.settings.timeOfDay].label)}</div>
      ${body}
      <div class="actions center"><button class="btn ghost" data-act="back">Back</button></div>
    </div>`;
  },
  bind(root, app) {
    const s = this.state;
    root.addEventListener('click', e => {
      const call = e.target.closest('[data-call]')?.dataset.call;
      if (call) {
        app.sound.click(true);
        s.flipping = true; app.render();
        setTimeout(() => {
          const res = Math.random() < 0.5 ? 'heads' : 'tails';
          s.flipping = false; s.result = res;
          if (res === call) s.step = 'choose';
          else { s.step = 'lost'; s.cpuDecision = Math.random() < 0.55 ? 'bowl' : 'bat'; }
          app.render();
        }, 1100);
        return;
      }
      const dec = e.target.closest('[data-dec]')?.dataset.dec;
      if (dec) { const st = this.state; this.state = null; app.startMatch({ userWon: true, decision: dec, result: st.result }); return; }
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'go') { const st = this.state; this.state = null; app.startMatch({ userWon: false, decision: st.cpuDecision }); }
      else if (a === 'back') { this.state = null; app.go('setup'); }
    });
  },
};

// ---------------------------------------------------------------- net practice
export const NetsSetup = {
  title: 'Net Practice',
  back: 'main',
  state: { cfg: null },
  html(app) {
    const st = this.state;
    st.cfg = normalizeNetsConfig(st.cfg || app.netsConfig(), app.team);
    return `<div class="panel wide nets-setup">
      <h1>Net Practice <small>Batting practice: set up your bowler, then face as many balls as you like</small></h1>
      ${netsFormHTML(st.cfg, app.team)}
      <p class="muted nf-help">Nothing counts towards a match. Each ball shows your timing and what the shot would have been worth against a normal field. Pause at any time to change the bowler.</p>
      <div class="actions">
        <button class="btn primary" data-act="start">Start Nets →</button>
        <button class="btn ghost" data-act="back">Back</button>
      </div>
    </div>`;
  },
  bind(root, app) {
    const st = this.state;
    root.addEventListener('input', e => { if (e.target.matches('input[type=range][data-nf]')) syncNetsFormLabels(root); });
    root.addEventListener('change', () => { st.cfg = readNetsForm(root, st.cfg, app.team); app.saveNetsConfig(st.cfg); });
    root.addEventListener('click', e => {
      const next = netsFormClick(e.target, st.cfg, app.team);
      if (next) {
        st.cfg = next;
        app.saveNetsConfig(next);
        app.render();
        refocusNetsForm(app.uiRoot, e.target);
        return;
      }
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'start') { st.cfg = readNetsForm(root, st.cfg, app.team); app.startNets(st.cfg); }
      else if (a === 'back') app.go('main');
    });
  },
};

// ---------------------------------------------------------------- controls & tutorial
const TUTORIAL = {
  batting: `<ol>
    <li>The camera sits behind you at the striker's end. Watch the bowler run in from the far end.</li>
    <li><b>Move across the crease:</b> hold <i>←</i> / <i>→</i> (D-pad left/right) before you play to shuffle towards that side of the screen. Across to off reaches wide balls and gets you in line, but your pads cover the stumps (LBW). Backing away to leg gives you room, but exposes the stumps.</li>
    <li><b>Direction:</b> the stick (or WASD) works the way the picture looks. Push <i>towards the bowler</i> for front-foot shots and <i>away from him</i> for back-foot shots: up and down from behind the batter, down and up in the TV (bowler's end) view. Left and right follow the screen too. A gold wedge on the field chart shows where the shot will go, so you can pick a gap.</li>
    <li><b>Pick a shot that suits the ball:</b> drive full balls (front foot), cut or pull short balls (back foot), sweep spinners, leave wide ones. A white ring shows where the ball pitched.</li>
    <li><b>Timing:</b> press the shot button just before the ball reaches you. The timing card under the field chart shows Early / Good / Perfect / Late. Perfect timing doesn't guarantee a six — the shot, the line and length, your player's skill and the field all matter.</li>
    <li>Hold <b>power</b> for extra distance (riskier), hold <b>precision</b> for a wider timing window and fewer edges.</li>
    <li><b>Run:</b> press Call Run once per run (press again during a run to come back for another), Send Back to turn around. Hold <b>Sprint</b> (RT or LT) to run both batters a little faster. Press <b>Dive</b> (Y) near the crease to stretch for it: the bat gets there sooner, but dive too early and you land short and must get up again.</li>
    <li><b>Practise in the nets:</b> Net Practice on the main menu lets you face any bowler (type, fixed or random speed, length, line, variation) for as long as you like, with your timing and the value of every shot shown.</li>
  </ol>`,
  bowling: `<ol>
    <li>The camera is behind your bowler. Pick a <b>speed</b> (Faster / Slower, from 70 to 150 km/h — what your bowler can reach depends on their type, pace rating and tiredness) and a <b>length</b>: Yorker, Full Toss, Full, Good, Back of a Length, Short of a Length, Short Ball or Bouncer.</li>
    <li>The red band shows where that length pitches and the red-and-white target is your aim. Up/down moves the target inside the band, left/right changes the line. From over the wicket the ball angles in, so pitch short balls on an off-stump line to target the body.</li>
    <li>Pick a variation (seam, out/inswing; off break, arm ball, leg break, googly, flighted, flatter). A big drop in pace from your usual speed is a disguised slower ball.</li>
    <li><b>Hold</b> Bowl to start the run-up — the meter fills. <b>Release</b> in the green zone for a perfect delivery. Release too late and you'll overstep for a no-ball.</li>
    <li>Hold Power (right trigger / Shift) for extra pace at the cost of accuracy and stamina.</li>
    <li>Your bowlers tire over a spell; rotate them. Each bowler can bowl at most 1/5 of the overs.</li>
  </ol>`,
  fielding: `<ol><li>Fielders chase and catch automatically.</li><li>When your fielder gathers the ball while the batters are running, time slows down: choose to throw to the keeper's end, the bowler's end, or let the fielder pick the best end for a run-out.</li></ol>`,
  menus: `<ol><li>Use the D-pad / arrows to move around menus, A / Enter to select, B / Esc to go back. Left/right on a dropdown changes its value with a controller.</li></ol>`,
};

export const Controls = {
  title: 'Controls & Tutorial',
  back: 'main',
  state: { tab: 'batting', listening: null },
  html(app) {
    const s = this.state;
    const tabs = ['batting', 'bowling', 'fielding', 'between', 'menu'];
    const b = app.input.bindings[s.tab];
    const style = app.input.pad.connected ? app.input.pad.style : 'xbox';
    return `<div class="panel wide controls">
      <h1>Controls &amp; Tutorial</h1>
      <div class="pad-status ${app.input.pad.connected ? 'on' : ''}">${app.input.pad.connected ? `🎮 Connected: ${esc(app.input.pad.id.slice(0, 60))} (${style === 'ps' ? 'PlayStation' : 'Xbox'} layout)` : 'No controller detected — plug in or pair a USB/Bluetooth controller and press any button. Keyboard always works.'}</div>
      <div class="subtabs">${segTabs(tabs.map(t => [t, PROFILE_LABELS[t]]), s.tab, 'tab')}</div>
      <div class="split">
        <table class="binds"><thead><tr><th>Action</th><th>Keyboard</th><th>Controller</th></tr></thead><tbody>
          ${s.tab === 'batting' || s.tab === 'bowling' ? `<tr><td>${s.tab === 'batting' ? 'Shot direction / footwork' : 'Aim line &amp; length'}</td><td>${s.tab === 'batting' ? 'W A S D (↑ ↓)' : 'W A S D / Arrows'}</td><td>${s.tab === 'batting' ? 'Left stick / D-pad ↑ ↓' : 'Left stick / D-pad'}</td></tr>` : ''}
          ${Object.entries(b).map(([a, v]) => `<tr><td>${esc(ACTION_LABELS[a] || a)}</td>
            <td><button class="bind ${s.listening === a + ':key' ? 'listen' : ''}" data-bind="${a}" data-dev="key">${s.listening === a + ':key' ? 'Press a key…' : esc(v.keys.map(keyLabel).join(' / '))}</button></td>
            <td><button class="bind ${s.listening === a + ':pad' ? 'listen' : ''}" data-bind="${a}" data-dev="pad">${s.listening === a + ':pad' ? 'Press a button…' : esc(v.pad.map(i => PAD_LABELS[style][i]).join(' / '))}</button></td></tr>`).join('')}
        </tbody></table>
        <div class="tutorial">${TUTORIAL[s.tab === 'between' ? 'menus' : s.tab === 'menu' ? 'menus' : s.tab] || ''}</div>
      </div>
      <div class="hint-toggle"><span>On-screen control hints during play</span>${[['on', 'Show'], ['off', 'Hide']].map(([v, l]) => `<button class="chip ${(app.settings.hints === 'off' ? 'off' : 'on') === v ? 'sel' : ''}" data-hints="${v}">${l}</button>`).join('')}</div>
      <div class="actions"><button class="btn" data-act="reset">Reset to defaults</button><button class="btn ghost" data-act="back">Back</button></div>
    </div>`;
  },
  bind(root, app) {
    const s = this.state;
    root.addEventListener('click', e => {
      const tab = e.target.closest('[data-tab]');
      if (tab) { s.tab = tab.dataset.tab; s.listening = null; app.render(); return; }
      const hints = e.target.closest('[data-hints]');
      if (hints) { app.settings.hints = hints.dataset.hints; app.saveSettings(); toast(`Control hints ${hints.dataset.hints === 'off' ? 'hidden' : 'shown'} in play`); app.render(); return; }
      const bind = e.target.closest('[data-bind]');
      if (bind) {
        const action = bind.dataset.bind, dev = bind.dataset.dev;
        s.listening = action + ':' + dev;
        app.render();
        const done = (val) => {
          s.listening = null;
          const entry = app.input.bindings[s.tab][action];
          if (dev === 'key') entry.keys = [val]; else entry.pad = [val];
          app.saveBindings();
          toast(`${ACTION_LABELS[action] || action} → ${dev === 'key' ? keyLabel(val) : PAD_LABELS[app.input.pad.style][val]}`);
          app.render();
        };
        if (dev === 'key') app.keyboard.captureNext(code => (code === 'Escape' ? (s.listening = null, app.render()) : done(code)));
        else if (app.input.pad.connected) app.input.pad.captureNext(done);
        else { s.listening = null; toast('Connect a controller to remap its buttons'); app.render(); }
        return;
      }
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'reset') { app.input.bindings = cloneBindings(DEFAULT_BINDINGS); app.saveBindings(); app.render(); toast('Controls reset'); }
      else if (a === 'back') app.go('main');
    });
  },
};

// ---------------------------------------------------------------- credits
export const Credits = {
  title: 'Credits',
  back: 'main',
  html() {
    return `<div class="panel credits">
      <h1>Credits <small>3D models made by other people, used under their licence</small></h1>
      ${creditsListHTML()}
      <p class="muted cr-foot">All are licensed under Creative Commons Attribution 4.0 and adapted for the game. Links open the original work.</p>
      <div class="actions center"><button class="btn ghost" data-act="back">Back</button></div>
    </div>`;
  },
  bind(root, app) {
    root.addEventListener('click', e => {
      if (e.target.closest('[data-act]')?.dataset.act === 'back') app.go('main');
    });
  },
};

export const SCREENS = { main: MainMenu, create: CreateTeam, players: ManagePlayers, strategy: TeamStrategy, setup: MatchSetup, toss: Toss, nets: NetsSetup, controls: Controls, credits: Credits };
export { compositionPanel };
