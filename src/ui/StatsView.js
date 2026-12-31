// Statistics screen (from the pause menu): the partnerships of an innings and a wagon wheel for each batter.
import { esc } from './UI.js';
import { emblemDataURL } from './Emblem.js';
import { oversString } from '../game/CricketRules.js';
import { partnerships, wagonWheel, ZONES } from '../game/Stats.js';
import { BOUNDARY_RADIUS, PITCH } from '../game/BallPhysics.js';
import { chartPoint } from './FieldMap.js';

const STUMPS_Z = 10.06;
const PITCH_W = 3.05;
/** Line colours on the wagon wheel by runs (fours and sixes match the in-game banners). */
export const WAGON_COLORS = { 1: '#f1f4fb', 2: '#ffd166', 3: '#ff9f1c', 4: '#4cc9f0', 5: '#4cc9f0', 6: '#c77dff' };
const wagonColor = r => WAGON_COLORS[Math.min(6, r)] || WAGON_COLORS[1];

const ordinalWkt = n => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
/** "Rafi Eastwood" -> "R. Eastwood" */
const shortName = name => { const p = String(name || '').trim().split(/\s+/); return p.length > 1 ? `${p[0][0]}. ${p.slice(1).join(' ')}` : p[0] || ''; };

function inningsLabel(engine, inns, i) {
  const inn = inns[i], team = engine.team(inn.battingTeam);
  const nth = inns.slice(0, i + 1).filter(x => x.battingTeam === inn.battingTeam).length;
  return { short: team.short, label: engine.isTest ? `${nth === 1 ? '1st' : '2nd'} innings` : `${['1st', '2nd', '3rd', '4th'][i]} innings` };
}

/**
 * The statistics overlay. sel = { tab: 'partnerships' | 'wagon', inn: innings index, batter: id or null (whole side) }.
 * Every choice is a button (data-ov = stTab / stInn / stBat, data-id = the choice) so a controller can move around it.
 */
export function statsHTML(engine, sel) {
  const inns = engine.state.innings;
  const i = Math.max(0, Math.min(inns.length - 1, sel.inn ?? inns.length - 1));
  const inn = inns[i];
  const s = engine.state;
  const sub = `${esc(s.teams[0].short)} v ${esc(s.teams[1].short)} · ${engine.isTest ? `Test, day ${s.test?.day ?? 1} of ${engine.config.days}` : `${engine.config.overs}-over match`}`;
  const tab = (id, label) => `<button class="st-tab${sel.tab === id ? ' on' : ''}" data-ov="stTab" data-id="${id}" aria-pressed="${sel.tab === id}">${label}</button>`;
  const innTabs = inns.length > 1 ? `<div class="st-inns">${inns.map((x, k) => {
    const l = inningsLabel(engine, inns, k);
    return `<button class="st-inn${k === i ? ' on' : ''}" data-ov="stInn" data-id="${k}" aria-pressed="${k === i}"><b>${esc(l.short)}</b> ${l.label} <small>${x.runs}/${x.wickets}</small></button>`;
  }).join('')}</div>` : '';
  const body = !inn ? '<p class="muted">No innings yet.</p>' : sel.tab === 'wagon' ? wagonBody(engine, inn, sel.batter) : partnershipsBody(engine, inn);
  return `<h2>Match statistics <small>${sub}</small></h2>
    <div class="st-bar"><div class="st-tabs">${tab('partnerships', 'Partnerships')}${tab('wagon', 'Wagon wheel')}</div>${innTabs}</div>
    ${inn ? teamHead(engine, inn, inningsLabel(engine, inns, i).label) : ''}
    <div class="st-body">${body}</div>
    <div class="ov-actions"><button class="btn primary" data-ov="back">Back</button></div>`;
}

function teamHead(engine, inn, label) {
  const team = engine.team(inn.battingTeam);
  return `<div class="st-head" style="--c1:${team.primary};--c2:${team.secondary}"><img src="${emblemDataURL(team, 64)}" alt="">
    <div><b>${esc(team.name)}</b><span>${esc(label)}</span></div>
    <div class="st-total"><b>${inn.runs}/${inn.wickets}</b><span>${oversString(inn.legalBalls)} ov</span></div></div>`;
}

function partnershipsBody(engine, inn) {
  const list = partnerships(inn);
  if (!list.length) return '<p class="muted">No partnerships yet.</p>';
  const name = id => esc(shortName(engine.player(id)?.name));
  const most = Math.max(1, ...list.flatMap(p => p.batters.map(id => p.runs[id])));
  const best = list.reduce((b, p) => (p.total > b.total ? p : b), list[0]);
  const live = inn.complete ? null : list[list.length - 1];
  const rows = list.map(p => {
    const [a, b] = p.batters;
    const w = id => `${Math.round(p.runs[id] / most * 100)}%`;
    const cls = [p === live && p.unbroken ? 'live' : '', p === best && p.total > 0 ? 'top' : ''].filter(Boolean).join(' ');
    return `<div class="pt-row ${cls}">
      <span class="pt-wkt">${ordinalWkt(p.wicket)}</span>
      <span class="pt-a">${name(a)} <b>${p.runs[a]}</b><small>(${p.balls[a]})</small></span>
      <span class="pt-bars"><span class="pt-half l"><i style="width:${w(a)}"></i></span><span class="pt-half r"><i style="width:${w(b)}"></i></span></span>
      <span class="pt-b"><b>${p.runs[b]}</b><small>(${p.balls[b]})</small> ${name(b)}</span>
      <span class="pt-tot"><b>${p.total}${p.unbroken ? '*' : ''}</b><small>${p.legalBalls} ball${p.legalBalls === 1 ? '' : 's'}</small></span>
    </div>`;
  }).join('');
  return `<div class="pt-list"><div class="pt-row pt-th"><span>Wkt</span><span class="pt-a">Batter</span><span></span><span class="pt-b">Batter</span><span class="pt-tot">Stand</span></div>${rows}</div>
    <p class="st-note">Runs (balls) for each batter. The stand includes extras, with its length in legal balls. * still together.</p>`;
}

function wagonBody(engine, inn, batterId) {
  const batted = inn.battingOrder.filter(id => inn.batters[id] && inn.batters[id].status !== 'yet');
  const pick = batterId && batted.includes(batterId) ? batterId : null;
  const ww = wagonWheel(inn, pick);
  const btn = (id, label, extra, on) => `<button class="ww-pick${on ? ' on' : ''}" data-ov="stBat" data-id="${id}" aria-pressed="${on}"><span>${label}</span>${extra}</button>`;
  const list = [
    btn('', 'All batters', `<b>${inn.runs - (inn.extras.wides + inn.extras.noballs + inn.extras.byes + inn.extras.legbyes)}</b>`, !pick),
    ...batted.map(id => {
      const b = inn.batters[id];
      return btn(id, `${esc(shortName(engine.player(id)?.name))}${b.status === 'batting' ? '<i>*</i>' : ''}`, `<b>${b.runs}</b><small>(${b.balls})</small>`, pick === id);
    }),
  ].join('');
  const counts = [1, 2, 3, 4, 6].map(r => [r, ww.shots.filter(s => (r === 4 ? s.runs === 4 || s.runs === 5 : s.runs === r)).length]);
  const legend = counts.map(([r, n]) => `<span><i style="background:${wagonColor(r)}"></i>${r}s <b>${n}</b></span>`).join('');
  const who = pick ? esc(engine.player(pick)?.name) : 'All batters';
  return `<div class="ww">
      <div class="ww-list">${list}</div>
      <div class="ww-chart">
        <div class="ww-who">${who} <small>${ww.runs} run${ww.runs === 1 ? '' : 's'} off the bat${ww.shots.length ? '' : ' · no scoring shots yet'}</small></div>
        <canvas class="ww-canvas" aria-label="Wagon wheel: where the runs were scored"></canvas>
        <div class="ww-legend">${legend}</div>
      </div>
    </div>`;
}

/** Draw the wagon wheel into the overlay after statsHTML() has been rendered. up: turned like the field chart (+1 striker at the top). */
export function paintStats(root, engine, sel, { up = 1 } = {}) {
  const canvas = root.querySelector('.ww-canvas');
  if (!canvas) return;
  const inns = engine.state.innings;
  const inn = inns[Math.max(0, Math.min(inns.length - 1, sel.inn ?? inns.length - 1))];
  if (!inn) return;
  const batted = inn.battingOrder.filter(id => inn.batters[id] && inn.batters[id].status !== 'yet');
  drawWagon(canvas, wagonWheel(inn, sel.batter && batted.includes(sel.batter) ? sel.batter : null), { up });
}

/**
 * The wagon wheel: the ground (turned like the field chart), a line from the striker's stumps to where each
 * scoring shot went, coloured by runs, and the runs scored in each of the eight areas.
 */
export function drawWagon(canvas, ww, { up = 1 } = {}) {
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  const w = Math.round((r.width || 300) * dpr);
  if (!w) return;
  canvas.width = w; canvas.height = w;
  const ctx = canvas.getContext('2d');
  const c = w / 2, R = c - w * 0.015, k = R / (BOUNDARY_RADIUS + 1);
  const P = (x, z) => chartPoint(x, z, up, c, c, k);
  ctx.clearRect(0, 0, w, w);

  // outfield
  ctx.save();
  ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.clip();
  const g = ctx.createRadialGradient(c, c, R * 0.1, c, c, R);
  g.addColorStop(0, '#3a8f41'); g.addColorStop(1, '#25682d');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, w);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let i = -6; i <= 6; i += 2) ctx.fillRect(c + i * R / 6.5 - R / 13, 0, R / 6.5, w);

  // the eight areas: faint spokes from the striker's stumps to the rope
  const [sx, sy] = P(0, STUMPS_Z);
  const toRope = deg => {
    const d = deg * Math.PI / 180, ux = Math.sin(d), uz = -Math.cos(d);
    const b = STUMPS_Z * uz, cc = STUMPS_Z * STUMPS_Z - BOUNDARY_RADIUS * BOUNDARY_RADIUS;
    const t = -b + Math.sqrt(Math.max(0, b * b - cc));
    return [ux * t, STUMPS_Z + uz * t];
  };
  ctx.setLineDash([w * 0.012, w * 0.012]);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = Math.max(1, w * 0.003);
  for (const zn of ZONES) {
    const [x, z] = toRope(zn.from);
    const [px, py] = P(x, z);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(px, py); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();
  ctx.lineWidth = Math.max(1.5, w * 0.007);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.stroke();

  // pitch
  const [p1x, p1y] = P(-PITCH_W / 2, PITCH.half + 1.2), [p2x, p2y] = P(PITCH_W / 2, -PITCH.half - 1.2);
  ctx.fillStyle = '#d8c38f';
  ctx.fillRect(Math.min(p1x, p2x), Math.min(p1y, p2y), Math.abs(p2x - p1x), Math.abs(p2y - p1y));

  // shots: singles underneath, boundaries on top
  ctx.lineCap = 'round';
  const shots = ww.shots.slice().sort((a, b) => a.runs - b.runs);
  for (const s of shots) {
    const [ex, ey] = P(s.x, s.z);
    const lw = Math.max(1.2, w * (s.runs >= 4 ? 0.0065 : 0.0045)), dot = Math.max(1.5, w * 0.007);
    // a dark edge under each line so short pushes still show on the pale pitch
    ctx.globalAlpha = 0.45; ctx.strokeStyle = '#0b1424'; ctx.fillStyle = '#0b1424';
    ctx.lineWidth = lw + Math.max(1, w * 0.004);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.beginPath(); ctx.arc(ex, ey, dot + w * 0.002, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = s.runs >= 4 ? 0.95 : 0.85;
    ctx.strokeStyle = wagonColor(s.runs); ctx.fillStyle = wagonColor(s.runs); ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.beginPath(); ctx.arc(ex, ey, dot, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // runs in each area, the busiest in gold
  const top = Math.max(0, ...Object.values(ww.zones));
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const zn of ZONES) {
    const mid = (zn.from + zn.to) / 2;
    const [x, z] = toRope(mid);
    const f = 0.7;
    const [px, py] = P(x * f, STUMPS_Z + (z - STUMPS_Z) * f);
    const n = ww.zones[zn.id];
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = w * 0.012;
    ctx.font = `800 ${Math.round(w * 0.055)}px Manrope, Inter, system-ui, sans-serif`;
    ctx.fillStyle = n && n === top ? '#ffc94a' : n ? '#ffffff' : 'rgba(255,255,255,0.45)';
    ctx.fillText(String(n), px, py - w * 0.016);
    ctx.font = `600 ${Math.round(w * 0.028)}px Inter, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(zn.label.toUpperCase(), px, py + w * 0.026);
  }
  ctx.shadowBlur = 0;
}
