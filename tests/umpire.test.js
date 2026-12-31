import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signalsFor, signalAt, signalLead, signalsLength, appealAnswerLead, SIGNAL_DUR, APPEAL_WAIT, LATE_ANSWER } from '../src/game/UmpireSignals.js';
import { pickUmpireCam, umpireCamPose, coversUmpire, appealCamPose, cinematicCam, UMPIRE_CAMS, BOWLER_END_Z } from '../src/scene/CameraPoses.js';
import { CLIPS, getClip, emptyPose } from '../src/scene/Animations.js';
import { MatchEngine } from '../src/game/MatchEngine.js';
import { generateCpuTeam, createDefaultUserTeam } from '../src/game/TeamManager.js';
import { ensureBowler, buildDeliverySim } from '../src/game/MatchSim.js';
import { RNG } from '../src/utils/Random.js';

globalThis.performance ??= { now: () => Date.now() };
const ball = o => ({ runs: 0, extra: null, runType: 'bat', boundary: null, dismissal: null, ...o });

test('the umpire signals what the text used to say, in the order an umpire gives them', () => {
  assert.deepEqual(signalsFor(ball({})), [], 'a dot ball needs no signal');
  assert.deepEqual(signalsFor(ball({ runs: 2 })), [], 'runs off the bat need none either');
  assert.deepEqual(signalsFor(ball({ runs: 4, boundary: 4 })), ['four']);
  assert.deepEqual(signalsFor(ball({ runs: 6, boundary: 6 })), ['six']);
  assert.deepEqual(signalsFor(ball({ extra: 'wide', runs: 0, runType: 'bye' })), ['wide']);
  assert.deepEqual(signalsFor(ball({ runs: 1, runType: 'legbye' })), ['legbye']);
  assert.deepEqual(signalsFor(ball({ runs: 4, boundary: 4, runType: 'bye' })), ['bye', 'four'], 'four byes: bye, then the boundary');
  assert.deepEqual(signalsFor(ball({ runs: 0, runType: 'legbye' })), [], 'no leg byes taken: nothing to signal');
  assert.deepEqual(signalsFor(ball({ dismissal: { type: 'bowled' } })), ['out']);
  assert.deepEqual(signalsFor(ball({ dismissal: { type: 'lbw' } })), ['out']);
  assert.deepEqual(signalsFor(ball({}), { appealDenied: true }), ['notout'], 'an LBW shout turned down');
  assert.deepEqual(signalsFor(ball({ runs: 1, runType: 'legbye' }), { appealDenied: true }), ['notout', 'legbye']);
  assert.deepEqual(signalsFor(ball({ extra: 'noball', runs: 4, boundary: 4 }), { freeHitNext: true }), ['noball', 'four', 'freehit'], 'no-ball first, free hit last');
  assert.deepEqual(signalsFor(ball({ extra: 'noball', dismissal: { type: 'runout' } })), ['noball', 'out']);
  assert.deepEqual(signalsFor(ball({ runs: 4, boundary: 4 }), { freeHitNext: true }), ['four'], 'a free hit follows only a no-ball');
});

test('signals follow one another: each lasts its time, then the umpire stands at ease', () => {
  const list = ['noball', 'four', 'freehit'];
  assert.equal(signalAt(list, -0.1), null, 'not started');
  assert.deepEqual(signalAt(list, 0.2), { signal: 'noball', t: 0.2 });
  const a = SIGNAL_DUR.noball;
  assert.equal(signalAt(list, a + 0.1).signal, 'four');
  assert.ok(Math.abs(signalAt(list, a + 0.1).t - 0.1) < 1e-9);
  assert.equal(signalAt(list, a + SIGNAL_DUR.four + 0.05).signal, 'freehit');
  assert.equal(signalAt(list, signalsLength(list) + 0.01), null, 'all given');
  assert.equal(signalAt([], 0.5), null);
  assert.ok(Math.abs(signalsLength(list) - (SIGNAL_DUR.noball + SIGNAL_DUR.four + SIGNAL_DUR.freehit)) < 1e-9);
});

test('an LBW waits for the appeal; a boundary and a wicket are seen before the signal', () => {
  assert.equal(signalLead(ball({ dismissal: { type: 'lbw' } })), APPEAL_WAIT);
  assert.ok(signalLead(ball({ dismissal: { type: 'bowled' } })) >= 0.5, 'the stumps are seen going');
  assert.ok(signalLead(ball({ boundary: 4, runs: 4 })) >= 0.5, 'the ball is seen reaching the rope');
  assert.ok(signalLead(ball({ extra: 'wide' })) < signalLead(ball({ boundary: 4, runs: 4 })));
  assert.equal(appealAnswerLead(true, 0), APPEAL_WAIT, 'given out: the dead ball is the appeal');
  assert.ok(Math.abs(appealAnswerLead(false, 0.5) - (APPEAL_WAIT - 0.5)) < 1e-9, 'turned down: answered APPEAL_WAIT after the shout');
  assert.equal(appealAnswerLead(false, 5), LATE_ANSWER, 'long after the shout: answered straight away');
});

test('every signal has a clip that lasts as long as the signal is held', () => {
  for (const [k, dur] of Object.entries(SIGNAL_DUR)) {
    const clip = CLIPS['sig_' + k];
    assert.ok(clip, `sig_${k} exists`);
    assert.ok(clip.dur >= dur - 1e-9, `sig_${k} lasts ${clip.dur}s, held ${dur}s`);
  }
  // out: the arm is up at the top of the signal; wide: both arms out level; six: both up
  const at = (k, t) => getClip('sig_' + k).sample(t, emptyPose());
  assert.ok(at('out', 1).armR[0] < -120, 'finger raised');
  assert.ok(at('wide', 1).armL[2] > 60 && at('wide', 1).armR[2] < -60, 'both arms out to the side');
  assert.ok(at('six', 1).armL[0] < -140 && at('six', 1).armR[0] < -140, 'both arms up');
});

test('the umpire camera looks at him from in front, and moves round anyone standing in the way', () => {
  const u = { x: -0.25, z: BOWLER_END_Z - 1.9 };
  const p = umpireCamPose(u, 0);
  assert.ok(p.pos[2] > u.z + 2, 'in front of him (towards the batter)');
  assert.deepEqual([p.target[0], p.target[2]], [u.x, u.z]);
  assert.equal(pickUmpireCam(u, []), 0, 'nobody about: the first angle');
  // a player halfway between the first camera and the umpire
  const mid = { x: (p.pos[0] + u.x) / 2, z: (p.pos[2] + u.z) / 2 };
  assert.ok(coversUmpire(p.pos, u, mid));
  assert.notEqual(pickUmpireCam(u, [mid]), 0);
  assert.ok(!coversUmpire(p.pos, u, { x: u.x, z: u.z - 1.5 }), 'behind him does not count');
  assert.ok(!coversUmpire(p.pos, u, { x: u.x + 4, z: u.z + 2 }), 'well to one side does not count');
  assert.ok(coversUmpire(p.pos, u, { x: p.pos[0] + 0.3, z: p.pos[2] }), 'on top of the camera does');
  // players in front of every low angle: the high one, looking down over them
  const crowd = UMPIRE_CAMS.slice(0, -1).map((_, v) => { const q = umpireCamPose(u, v).pos; return { x: (q[0] + u.x) / 2, z: (q[2] + u.z) / 2 }; });
  assert.equal(pickUmpireCam(u, crowd), UMPIRE_CAMS.length - 1);
  assert.equal(pickUmpireCam(u, [], { side: true }), 2, 'a leg bye: three-quarter on first');
  assert.ok(umpireCamPose(u, UMPIRE_CAMS.length - 1).pos[1] > 3, 'high');
  // the appeal shot: behind the umpire, looking down the pitch
  const a = appealCamPose(u);
  assert.ok(a.pos[2] < u.z && a.target[2] > u.z);
  assert.deepEqual(cinematicCam('umpire', { umpire: u, variant: 1 }), umpireCamPose(u, 1));
  assert.deepEqual(cinematicCam('appeal', { umpire: u }), a);
});

test('a dead ball hands the umpire his signals, starting after the lead', () => {
  const rng = new RNG(5);
  const a = createDefaultUserTeam(rng), b = generateCpuTeam(rng, { difficulty: 'normal' });
  const m = new MatchEngine({ teams: [a, b], config: { overs: 5, difficulty: 'normal' }, toss: { winner: a.id, decision: 'bat' } });
  ensureBowler(m, rng);
  const sim = buildDeliverySim(m, { rng, userTeamId: a.id });
  sim.giveSignals(['noball', 'four'], 0.6);
  assert.equal(sim.umpire.action, 'signal');
  assert.deepEqual(sim.umpire.signals, ['noball', 'four']);
  assert.equal(sim.umpire.signal, 'noball');
  assert.ok(Math.abs(sim.umpire.actionT + 0.6) < 1e-9, 'starts 0.6 s from now');
  // a wide called and the ball dead: the umpire's arms go out after the lead
  const sim2 = buildDeliverySim(m, { rng, userTeamId: a.id });
  sim2.isWide = true;
  sim2.finish();
  assert.deepEqual(sim2.umpire.signals, ['wide']);
  assert.ok(sim2.umpire.actionT < 0);
  assert.equal(sim2.result().extra, 'wide', 'the result is the same as before');
});
