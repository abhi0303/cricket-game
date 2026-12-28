// What happens in the gap before each ball. Every three legal balls the captain changes the field (wides and
// no-balls don't count); a new over and a new batter after a wicket get their own sequence (and a new field);
// now and then, between other balls, a short player moment. Each break shows one interaction, picked by weight
// to suit the situation and never the same one twice running. Pure logic (no three.js): BreakDirector plays it out.

export const FIELD_CHANGE_EVERY = 3;   // legal balls between field changes
export const MOMENT_CHANCE = 0.22;     // a player moment between other balls

// Interactions and their starting weights (percent): batter preparation, bowler and keeper talking, bowler
// preparation, fielders, the batter's shadow practice.
export const INTERACTIONS = { batter: 30, chat: 20, bowler: 20, fielders: 15, shadow: 15 };

/**
 * plan() returns null (nothing: the next ball straight away) or
 * { kind, fieldChange, newOver, newBatter, featured, interaction }:
 *   kind 'newBatter' | 'newOver' | 'fieldChange' | 'moment', or null when presentations are switched off
 *   fieldChange  the field is set again for this ball (a new over, a new batter, or the three-ball change)
 *   featured     what the camera shows: 'walkIn' (new batter), 'over' (new bowler), 'field' (the field moving),
 *                or 'interaction'
 *   interaction  one of INTERACTIONS, when featured is 'interaction'
 */
export class BreakPlanner {
  constructor(rng) {
    this.rng = rng;
    this.inn = null;        // innings the counts below belong to
    this.fieldSetAt = 0;    // legal balls in the innings when the field was last set
    this.recent = [];       // interactions shown, latest last
    this.cooldown = 0;      // balls before another optional moment may come
    this.key = null;        // the ball last planned (so setting the same ball up again doesn't plan it twice)
  }

  /** Legal balls since the field was last set in this innings. */
  legalSinceField(engine) {
    const inn = engine.innings;
    return this.inn === engine.state.current ? inn.legalBalls - this.fieldSetAt : Infinity;
  }

  /**
   * engine: the match about to bowl its next ball. lastResult: the ball just bowled (or null).
   * enabled: show presentations (off: the field still changes, without any of it being shown).
   */
  plan(engine, { lastResult = null, enabled = true, bowlerKind = 'pace' } = {}) {
    const inn = engine.innings;
    if (!inn) return null;
    const key = `${engine.state.current}:${engine.state.ballsBowled}`;
    if (key === this.key) return { kind: null, fieldChange: false, again: true };
    this.key = key;
    if (this.inn !== engine.state.current) { this.inn = engine.state.current; this.fieldSetAt = -Infinity; this.recent = []; this.cooldown = 0; }

    const last = inn.ballLog[inn.ballLog.length - 1] || null;
    const newOver = inn.thisOver.length === 0;
    const newBatter = !!last?.wicket;
    const due = inn.legalBalls - this.fieldSetAt >= FIELD_CHANGE_EVERY;
    const sit = engine.situation() || {};
    // The last few balls of a limited-overs innings carry straight on: no field changes or moments then.
    const closing = !engine.isTest && sit.ballsLeft != null && sit.ballsLeft <= 3;

    let kind = null;
    if (newBatter) kind = 'newBatter';
    else if (newOver) kind = 'newOver';
    else if (due && !closing) kind = 'fieldChange';
    else if (!closing && this.cooldown <= 0 && this.rng.chance(MOMENT_CHANCE)) kind = 'moment';
    const fieldChange = newOver || (newBatter && !closing) || kind === 'fieldChange';
    this.cooldown = Math.max(0, this.cooldown - 1);
    if (!kind) return { kind: null, fieldChange, newOver, newBatter };
    if (!enabled) return { kind: null, fieldChange, newOver, newBatter };
    this.cooldown = 1;

    let featured = 'interaction', interaction = null;
    if (kind === 'newBatter') featured = 'walkIn';
    else if (kind === 'newOver') featured = 'over';   // its own presentation, not one of the interactions
    else {
      if (kind === 'fieldChange' && this.rng.chance(0.45)) featured = 'field';
      else interaction = this.pickInteraction({ lastResult, bowlerKind });
    }
    if (interaction) this.recent.push(interaction);
    if (this.recent.length > 6) this.recent.shift();
    return { kind, fieldChange, newOver, newBatter, featured, interaction };
  }

  /**
   * Weighted choice of an interaction for the situation: after a boundary the bowler and keeper confer; after a
   * dot ball or a play and miss the batter works on his routine or shadows the shot; a spinner's keeper, standing
   * up, is closer for a word. The last one shown isn't repeated and the one before is less likely.
   */
  pickInteraction({ lastResult = null, bowlerKind = 'pace' } = {}) {
    const w = { ...INTERACTIONS };
    if (lastResult?.boundary) { w.chat *= 1.8; w.bowler *= 1.3; }
    else if (lastResult && !lastResult.runs && !lastResult.extra && !lastResult.dismissal) { w.batter *= 1.4; w.shadow *= 1.6; }
    if (bowlerKind === 'spin') w.chat *= 1.3;
    const [a, b] = this.recent.slice(-2).reverse();
    if (a) w[a] = 0;
    if (b) w[b] *= 0.5;
    return this.rng.weighted(Object.keys(w), k => w[k]);
  }

  /** The field has been set for the ball about to be bowled: the count of legal balls starts again. */
  fieldSet(engine) {
    if (this.inn !== engine.state.current) { this.inn = engine.state.current; this.recent = []; this.cooldown = 0; }
    this.fieldSetAt = engine.innings.legalBalls;
  }
}

/** Pick one of a few variants, not the one used last time for the same thing. */
export function pickVariant(rng, list, last = null) {
  const options = list.length > 1 ? list.filter(v => v !== last) : list;
  return rng.pick(options);
}
