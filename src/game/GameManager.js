// Application state: menus, the user's team, settings, controls and the match lifecycle.
import { SCREENS } from '../ui/Screens.js';
import { esc, toast, moveFocus, adjustFocused, glyph } from '../ui/UI.js';
import { MatchController } from './MatchController.js';
import { NetsController } from './NetsController.js';
import { MatchEngine } from './MatchEngine.js';
import { validatePlayingXI, createDefaultUserTeam } from './TeamManager.js';
import { loadTeams, pickOpponent, resolveTeamId, cleanTeam } from './League.js';
import { applyMatch, emptyCareers, formatOf } from './CareerStats.js';
import { normalizeLineups, useLineup } from './Lineups.js';
import { Storage, DEFAULT_SETTINGS } from '../utils/Storage.js';
import { RNG } from '../utils/Random.js';
import { DemoController } from './DemoController.js';
import { ACTION_LABELS, bindingsForSave } from '../controls/Bindings.js';

// A match keeps the XI it is played with, not the lineups for other formats.
const withoutLineups = ({ lineups, ...team }) => team;

export class GameManager {
  constructor(deps) {
    Object.assign(this, deps); // renderer, stadium, cameras, view, input, keyboard, gamepad, sound, uiRoot, hudRoot, overlayRoot
    this.settings = { ...DEFAULT_SETTINGS, ...(Storage.get('settings') || {}) };
    this.teams = this.loadTeams();
    this.careers = { ...emptyCareers(), ...(Storage.get('careers') || {}) };
    this.settleSavedMatch();
    this.input.setBindings(Storage.get('bindings'));
    this.screen = 'main';
    this.match = null;
    this.opponent = null;
    this.demo = new DemoController({ stadium: this.stadium, view: this.view, cameras: this.cameras });
    this.sound.setEnabled(this.settings.sound);
    this.sound.setVolume(this.settings.volume);
    this.uiRoot.addEventListener('click', e => { if (e.target.closest('button')) this.sound.click(); });
    this.gamepad.onChange(s => {
      const ind = document.getElementById('pad-indicator');
      ind.classList.toggle('hidden', !s.connected);
      ind.textContent = s.connected ? (s.style === 'ps' ? '🎮 PS' : '🎮 XB') : '';
      toast(s.connected ? `Controller connected (${s.style === 'ps' ? 'PlayStation' : 'Xbox'} layout)` : 'Controller disconnected — keyboard still works', 2500);
      if (!this.match) this.render();
      else if (!s.connected && this.match.state === 'ball') this.match.pause();
    });
  }

  // ------------------------------------------------------------------ persistence
  /**
   * Every team: your club (from the old single-team save on first run) and the national sides, each
   * playing its lineup for the format in Match Settings.
   */
  loadTeams() {
    const saved = Storage.get('teams');
    const teams = loadTeams(saved, Storage.get('team'), new RNG(), { format: this.format });
    // A club dropped as a copy of a national side: play as (or against) that side instead.
    const s = this.settings;
    const mine = resolveTeamId(s.myTeam, teams, saved);
    const opp = s.opponent === 'random' ? 'random' : resolveTeamId(s.opponent, teams, saved);
    if (mine !== s.myTeam || opp !== s.opponent) {
      s.myTeam = mine ?? teams[0].id;
      s.opponent = opp && opp !== s.myTeam ? opp : 'random';
      Storage.set('settings', s);
    }
    Storage.set('teams', teams);
    return teams;
  }
  /** The format of the next match (T20, ODI, Test or other): which lineup every team plays. */
  get format() { return formatOf(this.settings); }
  /** After the format changes: every team switches to its XI for it. */
  useFormatLineups() { for (const t of this.teams) useLineup(t, this.format); }
  /** The team you play as (chosen in Match Settings). */
  get team() { return this.teams.find(t => t.id === this.settings.myTeam) || this.teams[0]; }
  /** Your own club: the team Create My Team edits (null until there is one). */
  get customTeam() { return this.teams.find(t => !t.national) || null; }
  /** Your club, made now if you have none (it goes first in the list). */
  ensureCustomTeam() {
    if (this.customTeam) return this.customTeam;
    const club = cleanTeam(createDefaultUserTeam(new RNG()), this.format);
    this.teams.unshift(club);
    this.saveTeam();
    return club;
  }
  teamById(id) { return this.teams.find(t => t.id === id) || null; }
  setMyTeam(id) {
    if (!this.teamById(id)) return;
    this.settings.myTeam = id;
    if (this.settings.opponent === id) this.settings.opponent = 'random';
    this.opponent = null;
    this.saveSettings();
  }
  saveTeam() { Storage.set('teams', this.teams); }
  saveTeams() { this.saveTeam(); }

  /** Career stats: a finished match counts once, for both sides. Returns true if it was added now. */
  recordResult(engine) {
    const known = new Set(this.teams.flatMap(t => t.players.map(p => p.id)));
    const added = applyMatch(this.careers, engine.state, { known });
    if (added) Storage.set('careers', this.careers);
    return added;
  }
  /** A match that finished while the result screen never showed (tab closed during the last replay). */
  settleSavedMatch() {
    const m = Storage.get('match');
    if (m?.engine?.phase !== 'complete') return;
    const known = new Set(this.teams.flatMap(t => t.players.map(p => p.id)));
    if (applyMatch(this.careers, m.engine, { known })) Storage.set('careers', this.careers);
    Storage.remove('match');
  }
  saveSettings() {
    Storage.set('settings', this.settings);
    this.sound.setEnabled(this.settings.sound);
    this.sound.setVolume(this.settings.volume);
  }
  saveBindings() { Storage.set('bindings', bindingsForSave(this.input.bindings)); }

  saveMatch(engine) {
    Storage.set('match', { engine: engine.toJSON(), savedAt: Date.now() });
  }
  clearSavedMatch() { Storage.remove('match'); }
  hasSavedMatch() {
    const m = Storage.get('match');
    if (!m?.engine || m.engine.phase === 'complete') return null;
    try {
      const e = MatchEngine.fromJSON(m.engine);
      const s = e.situation();
      return `${e.state.teams[0].short} v ${e.state.teams[1].short}${e.isTest ? ` · Test, Day ${s.day}` : ''} · ${e.battingTeam.short} ${s.runs}/${s.wickets} (${s.overs})`;
    } catch { return null; }
  }

  // ------------------------------------------------------------------ screens
  go(name) {
    if (name === 'players' || name === 'strategy') this.ensureXIShape();
    if (name === 'create') this.ensureCustomTeam();
    if (name !== 'toss') { if (SCREENS.toss) SCREENS.toss.state = null; }
    if (name === 'setup' || name === 'main') this.opponent = null;
    if (name !== this.screen) { SCREENS[this.screen]?.leave?.(this); SCREENS[name]?.enter?.(this); }
    this.screen = name;
    this.render();
    const first = this.uiRoot.querySelector('.btn.primary:not([disabled]), button:not([disabled])');
    if (first && !this.focusStart) first.focus({ preventScroll: true });
  }

  render() {
    const sc = SCREENS[this.screen];
    const scroll = this.uiRoot.querySelector('.panel, .menu-wrap')?.scrollTop || 0;
    const fresh = this.uiRoot.cloneNode(false);
    this.uiRoot.replaceWith(fresh);
    this.uiRoot = fresh;
    fresh.addEventListener('click', e => { if (e.target.closest('button')) this.sound.click(); });
    fresh.innerHTML = `<div class="screen screen-${this.screen}">${sc.html(this)}</div>`;
    sc.bind(fresh, this);
    const p = fresh.querySelector('.panel, .menu-wrap');
    if (p) p.scrollTop = scroll;
    fresh.classList.remove('hidden');
  }

  /** Your team's lineups with released players taken out and an empty one picked again, then the XI for this format. */
  ensureXIShape() {
    const t = this.team;
    t.lineups = normalizeLineups(t);
    useLineup(t, this.format);
  }

  playMatch() {
    const v = validatePlayingXI(this.team.players, this.team.xi);
    if (!v.ok) {
      toast(`Your playing XI isn't legal yet: ${esc(v.errors[0].message)}`, 4200, 'bad');
      this.go('strategy');
      return;
    }
    this.focusStart = true;
    this.go('setup');
  }

  /** The opponent for the coming match: the team picked in Match Settings, or a random one (in a kit that doesn't clash). */
  pendingOpponent() {
    if (this.opponent) return this.opponent;
    this.opponent = pickOpponent(this.teams, this.team, this.settings.opponent, new RNG());
    return this.opponent;
  }

  // ------------------------------------------------------------------ match lifecycle
  startMatch({ userWon, decision }) {
    const opp = this.pendingOpponent();
    const toss = { winner: userWon ? this.team.id : opp.id, decision };
    let engine;
    try {
      engine = new MatchEngine({
        teams: [{ ...withoutLineups(this.team), isUser: true }, { ...withoutLineups(opp), isUser: false }],
        config: { format: this.settings.format === 'test' ? 'test' : 'limited', overs: Number(this.settings.overs) || 5, freeHit: this.settings.freeHit !== false, difficulty: this.settings.difficulty, stadium: this.settings.stadium, timeOfDay: this.settings.timeOfDay },
        toss,
      });
    } catch (err) {
      toast(esc(err.message), 4000, 'bad');
      this.go('strategy');
      return;
    }
    this.lastOpponent = opp;
    this.launch(engine);
    const bf = engine.team(engine.state.battingFirst);
    toast(`${esc(engine.team(toss.winner).name)} won the toss and chose to ${decision}. ${esc(bf.name)} bat first.`, 3500);
  }

  resumeMatch() {
    const m = Storage.get('match');
    try {
      const e = MatchEngine.fromJSON(m.engine);
      this.launch(e);
      toast('Match resumed', 1800);
    } catch (err) {
      console.error(err);
      toast('Could not resume the saved match', 3000, 'bad');
      this.clearSavedMatch();
      this.render();
    }
  }

  launch(engine) {
    this.sound.resume();
    this.demo.stop();
    const c = engine.config;
    this.stadium.setCrowdTeamColor(this.team.primary);
    if (this.stadium.stadiumId !== c.stadium || this.stadium.quality !== this.settings.quality) {
      this.stadium.quality = this.settings.quality;
      this.stadium.build(c.stadium || 'harbour', c.timeOfDay || 'day');
    } else this.stadium.setTimeOfDay(c.timeOfDay || 'day');
    this.uiRoot.classList.add('hidden');
    document.activeElement?.blur?.();
    this.match = new MatchController(this, engine);
    this.match.start();
    this.saveMatch(engine);
  }

  exitMatch() {
    if (this.match) this.match.destroy();
    this.match = null;
    this.opponent = null;
    this.demo.start('menu');
    this.go('main');
  }

  rematch() {
    const opp = this.lastOpponent;
    if (this.match) this.match.destroy();
    this.match = null;
    this.demo.start('menu');
    this.opponent = opp || null;
    this.screen = 'toss';
    SCREENS.toss.state = null;
    this.render();
  }

  // ------------------------------------------------------------------ net practice
  netsConfig() { return Storage.get('nets') || {}; }
  saveNetsConfig(cfg) { Storage.set('nets', cfg); }

  /** Start a net session with the chosen bowler (in the current stadium, with the stands empty). */
  startNets(cfg) {
    this.saveNetsConfig(cfg);
    this.sound.resume();
    this.demo.stop();
    const s = this.settings;
    if (this.stadium.stadiumId !== s.stadium || this.stadium.quality !== s.quality) {
      this.stadium.quality = s.quality;
      this.stadium.build(s.stadium || 'harbour', s.timeOfDay || 'day');
    } else this.stadium.setTimeOfDay(s.timeOfDay || 'day');
    this.uiRoot.classList.add('hidden');
    document.activeElement?.blur?.();
    this.match = new NetsController(this, cfg);
    this.match.start();
  }

  /** Leave the nets for the Net Practice screen ('nets') or the main menu. */
  leaveNets(to = 'main') {
    if (this.match) this.match.destroy();
    this.match = null;
    this.demo.start('menu');
    this.go(to);
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const input = this.input;
    if (this.match) {
      this.match.update(dt);
      return this.match.cameraContext();
    }
    this.demo.update(dt);
    input.setProfile('menu');
    const root = this.uiRoot;
    if (input.pressed('up')) moveFocus(root, 'up');
    if (input.pressed('down')) moveFocus(root, 'down');
    if (input.pressed('left') && !adjustFocused(-1)) moveFocus(root, 'left');
    if (input.pressed('right') && !adjustFocused(1)) moveFocus(root, 'right');
    if (input.pressed('confirm') && document.activeElement && root.contains(document.activeElement)) document.activeElement.click();
    if (input.pressed('back')) {
      const sc = SCREENS[this.screen];
      if (sc.back) this.go(sc.back);
    }
    return this.demo.cameraContext();
  }

  glyph(action, profile) { return glyph(this.input, action, profile); }

  controlsSummaryHTML() {
    const row = (p, a) => `<tr><td>${esc(ACTION_LABELS[a])}</td><td>${glyph(this.input, a, p)}</td></tr>`;
    return `<h2>Controls</h2><div class="grid2"><div><h3>Batting</h3><table class="binds">
      <tr><td>Direction / footwork</td><td><span class="glyph key">WASD</span> / stick</td></tr>
      ${['ground', 'lofted', 'defend', 'advanced', 'leave', 'power', 'precision', 'run', 'cancelRun', 'sprint', 'dive'].map(a => row('batting', a)).join('')}</table></div>
      <div><h3>Bowling</h3><table class="binds"><tr><td>Aim line &amp; length</td><td><span class="glyph key">WASD</span> / stick</td></tr>
      ${['bowl', 'typeNext', 'typePrev', 'power'].map(a => row('bowling', a)).join('')}</table>
      <h3>Fielding</h3><table class="binds">${['throwKeeper', 'throwBowler', 'throwAuto'].map(a => row('fielding', a)).join('')}</table></div></div>
      <p class="muted">Remap everything from the main menu → Controls &amp; Tutorial.</p>
      <div class="ov-actions"><button class="btn primary" data-ov="back">Back</button></div>`;
  }
}
