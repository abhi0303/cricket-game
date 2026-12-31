# Batting baselines

`batting-p0.json` records what the legacy batting model produces. It is the P0 baseline for the physical bat-ball
work. Any later phase that leaves its new path switched off must reproduce it exactly. When the new path is on,
the result is compared against this file.

This folder and `scripts/` are not deployed to GitHub Pages: the workflow copies only `index.html`,
`manifest.webmanifest`, `sw.js`, `css/`, `src/` and `assets/`.

## Reproduce

```sh
node scripts/battingBaseline.mjs            # run and print the fingerprints
node scripts/battingBaseline.mjs --check    # run and compare against batting-p0.json (exit 1 on any change)
node scripts/battingBaseline.mjs --write    # regenerate batting-p0.json (only when a change is intended)
```

`npm test` includes `tests/baseline.test.js`. That test re-runs the quick subset, about 0.7 s, and checks its
two fingerprints against the stored ones.

## Configuration (version 1)

The full configuration is stored in the file under `config`.

| Run | What | Seeds | Balls |
|---|---|---|---|
| `cpu.t20` | AI v AI, 20 overs, normal | 1–30 (one match per seed) | 7150 |
| `cpu.odi` | AI v AI, 50 overs, normal | 101–110 | 4445 |
| `cpu.test` | AI v AI, Test match, normal | 201–203 | 6108 |
| `user.grid` | human batting: 13 shot inputs × 9 timing errors × pace/spin × seeds, guard 0 | 1001–1030 | 7020 |
| `user.guardSweep` | the same 13 inputs on time, guard −0.25 and +0.25 m | 1001–1015 | 780 |
| `quick.cpu` | first 120 balls of `cpu.t20` seed 1 | 1 | 120 |
| `quick.user` | 13 inputs × 3 timing errors × pace/spin × guard 0 / 0.25 | 1001–1002 | 312 |

### The two kinds of run

- **AI v AI matches.** Each seed builds two teams with `generateCpuTeam(new RNG(seed))`. Team one wins the toss
  and bats. Whole matches are played with `simulateBallHeadless`, the path used by quick-sim and skip, using the
  captain AI's follow-on and declaration calls.
- **Human batting.** Each sample builds a fresh 5-over match. `createDefaultUserTeam` and `generateCpuTeam` are
  both seeded with `new RNG(seed)`. The first eligible bowler of the wanted kind is set, so the AI's bowler choice
  is skipped. The run then does the following:
  1. It moves the guard with `moveGuard` before the run-up.
  2. It steps the sim at 60 Hz to `press = tc − SWING_LEAD·deliveryScale + err·deliveryScale`. Here `tc` is when
     the ball reaches the shot's contact plane.
  3. It calls `inputShot` with that shot's button and stick, as the keyboard and pad do.
  4. It plays the ball out with `fastForward()`.

### The 13 shot inputs

| Input | Button | Stick |
|---|---|---|
| Defend, front foot | defend | sy +1 |
| Defend, back foot | defend | sy −1 |
| Straight drive | ground | sx 0, sy +1 |
| Cover drive | ground | sx +1, sy +1 |
| Flick | ground | sx −1, sy +1 |
| Punch | ground | sy −1 |
| Cut | ground | sx +1, sy −1 |
| Pull | ground | sx −1, sy −1 |
| Hook | lofted | sy −1 |
| Lofted | lofted | sy +0.5 |
| Step-out | lofted | sy +1 |
| Sweep | advanced | neutral |
| Leave | leave | neutral |

Step-out is played as a step-out against spin. Against pace the same input is a plain lofted drive.

Timing errors, in seconds of delivery time (negative is early): −0.15, −0.09, −0.05, −0.025, 0, +0.025, +0.05,
+0.09, +0.15.

## What is recorded

**Per ball:**
- the shot and foot, and whether it was a step-out;
- the outcome (`clean`, `edge`, `miss`, `leave`), with the edge type, timing label, timing error and reason;
- the quality;
- the launch speed, direction and elevation;
- the contact time minus `tc`;
- the contact point, relative to the guard;
- runs, extras, dismissal and boundary.

**Fingerprints.** Each run's fingerprint is FNV-1a (32 bit) over the JSON of its records, in order, with numbers
rounded to 6 decimal places. A change in any outcome, or in the order the RNG is drawn, changes the fingerprint.

**Statistics.** The file also holds:
- statistics per run, and per bowler kind for AI v AI;
- statistics per kind and shot input for human batting;
- per shot and timing error for human batting: the result mix, timing labels, runs and wickets;
- the guard sweep;
- how long each run took.

Node v24.19.0, macOS (Apple silicon). The full run takes about 32 s.
