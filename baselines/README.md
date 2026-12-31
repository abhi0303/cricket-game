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

## P1: the headless bat model

P1 moved the bat's data and the aim maths out of the view so the sim can use them without three.js. It added no
gameplay. Nothing in the game calls `BatSweep` yet, and legacy batting is still the only path.

| Module | What it holds |
|---|---|
| `src/scene/Rig.js` | The skeleton data (bones, offsets, limb lengths), the height scale per player, and the worn body's measured bone offsets (`WORN_RIG`, checked against the model file's SHA-256) |
| `src/game/BatGeometry.js` | The bat's length, middle and grips, the built-in blade's sections, and the bat model's measured cross-section profile (29 stations) |
| `src/game/SwingAim.js` | `aimBat`, which steers a sampled pose onto the ball. It was moved verbatim from `PlayerModel` |
| `src/game/BatSweep.js` | The bat at any moment of a shot: the clip time as `MatchView` plays it, the aim, the hips, legs (leg IK, grounding) and shoulders, then `fitBat` and `placeBat`, in the delivery frame |

The P0 fingerprints above are unchanged after P1 (`node scripts/battingBaseline.mjs --check`).

### Checks

`npm test` runs these without a browser:
- `tests/swingAim.test.js`: SwingAim against a verbatim copy of the old `PlayerModel.aimBat`, over more than 5000 whole poses.
- `tests/batGeometry.test.js`: the bat model's bounds, and every vertex inside the profile.
- `tests/batSweep.test.js`: BatSweep against 300 bats captured from the running game (`tests/fixtures/rendered-bat.json`,
  both bodies), plus the rig, reach, clip-time and frame invariants.

The browser checks are in `scripts/verify/`. Serve the game first (`npm start`) and set `BASE`; `cdp.mjs` drives
headless Chrome.

| Script | What it does |
|---|---|
| `comparePoses.mjs` | The build before a change and the working tree, compared bit for bit (`OLD=` and `NEW=` base URLs) |
| `batSweepGrid.mjs` | BatSweep against the rendered bat in the character showcase. It also re-measures `WORN_RIG` |
| `batSweepLive.mjs` | BatSweep against the rendered bat in a live match, every frame (`[balls] [fps] [out.json]`) |
| `captureRenderedBat.mjs` | Regenerates the test fixture |
| `perfBatting.mjs` | `PlayerModel.apply` and `aimStrikerShot` cost in a live match |
| `benchBatSweep.mjs` | BatSweep cost per call in Node (`node --expose-gc`) |

### Results at P1 (Node v24.19.0, Chrome headless, macOS, Apple silicon)

**Old against new (`comparePoses.mjs`, P0 commit 4030846 against P1).** 252 of 252 comparisons were bit-identical,
covering 49,876,714 float64 values. They covered:
- every clip through `apply` (worn and built-in bodies, 3 builds and guards, 4 aims);
- each stroke through `play` (cross-fade, crease shuffle, gaze, the eased guard);
- the bat geometry and player scales;
- 26 balls of a seeded live match (every frame of the striker, the ball, sim time and the shot result).

**BatSweep against the rendered bat, showcase grid.** Step 0.005 s, 7 aims, scales 0.95 / 1.0 / 1.049, guards
−0.4 / 0 / +0.3 m, 1,124,496 samples per body.
- With the game's bat guards off: 0.0000 µm and at most 2e-13° for both bodies, at every clip time.
- With the guards on: still exact within ±0.012 s of contact. The built-in body is exact everywhere, because the guards
  only act on the worn model.

**BatSweep against the rendered bat, live match.** 13 shot inputs × guards 0 / −0.3 / +0.25 m.

| Frame rate | Clip-time error | Guards-off residual after the cross-fade | With the guards on, within ±0.012 s of contact |
|---|---|---|---|
| 30 fps (26 balls, 1724 frames) | 0 | 0 mm, 0° | 0 mm |
| 60 fps (39 balls, 5368 frames) | 0 | 0 mm, 0° | 0 mm |
| 144 fps (26 balls, 7503 frames) | 0 | 0 mm, 0° | 0 mm |

With the guards on, the residual within ±0.03 s of contact reached 342–659 mm and 25–54° across the three runs.

**Performance.**
- `apply` costs 1.31–1.36 ms per frame on P1 against 1.32–1.38 ms before (4 runs each, 1500 frames, about 15 models).
- BatSweep costs 2.5–2.8 µs per `at()` in Node and about 3.5 µs in the page. It allocates about 4.3 KB per call, about
  3.2 KB of it in the shared clip sampler (`Animations.js`). P1 reported 70 bytes per call. That figure was wrong: the old
  measurement let garbage collections fall inside the run. P2's `benchBatSweep.mjs` checks for them.

### What BatSweep does not model

The rendered bat can differ from BatSweep in these cases.

1. **The guards that turn the bat out of the worn body and pads** (`keepBatOffBody`, `keepBatOffPads`, `smoothGuard`).
   Their weight is 0 within ±0.012 s (body) and ±0.05 s (pads) of contact in clip time. Outside that they move the bat
   by up to 954 mm and 75° in the grid (the hook and pull within ±0.1 s), mostly in the pull, hook and sweep. They depend on the worn model's skinned pads,
   its drawn arms and frame-time easing.
2. **The cross-fade into the shot clip.** It ends by clip time 0.08–0.10, or about 0.15 for the leave.
3. **The crease shuffle's foot offsets**, unless they are passed in (`shot.feet`).

### Measured for P2

**How close the game's aim gets.** `aimShot` makes 3 passes, which BatSweep's `solveAim` reproduces. The test ball
sits 102 mm off the clip's own line. The middle of the bat ends this far from it at contact; the speed is the middle
of the bat at contact, at clip rate 1.

| Clip | Distance left | Bat speed |
|---|---|---|
| defend | 29.1 mm | 0.3 m/s |
| defendBack | 0 | 0.4 m/s |
| straightDrive | 12.2 mm | 7.1 m/s |
| coverDrive | 15.1 mm | 6.1 m/s |
| flick | 12.2 mm | 7.5 m/s |
| punch | 0 | 3.7 m/s |
| cut | 0 | 6.0 m/s |
| pull | 0 | 8.6 m/s |
| hook | 0 | 8.1 m/s |
| lofted | 13.5 mm | 7.9 m/s |
| sweep | 4.6 mm | 4.8 m/s |
| stepOut | 13.5 mm | 7.9 m/s |

The front-foot drives keep 5–15 mm because the reach clamp pulls the handle back on each pass. Speed scales with
the clip rate. A drive's follow-through peaks near 50 m/s at rate 1.3.

**The two bats.**
- The bat model's face is behind the handle's axis: 3.8 mm at the shoulder of the blade and 10.8 mm at the middle.
  Its back reaches 74 mm behind the axis, and its handle leans back about 4.7°.
- The built-in blade's face is 12 mm in front of the axis.
- `aimShot` puts the ball's centre 50 mm in front of the axis at contact. With the 36 mm ball radius, the ball's
  surface is 2 mm off the built-in face at the middle of the bat, but 24.8 mm off the model's face.

## P2: BatContact (shadow only)

P2 adds bat-on-ball contact by continuous collision, headless. It changes no gameplay. Legacy batting is still the
default and the only path that decides anything. With a flag, the game also predicts each shot's contact and records it
next to the legacy result. No prediction feeds back into the sim, the RNG, the outcome or the ball's launch.

| Module | What it holds |
|---|---|
| `src/game/BatHulls.js` | Generated by `scripts/batHulls.mjs`. Each bat's collision shape (the model, 117 stations; the built-in, 67) and the worn leg pad's (357), as stacks of convex sections with 32 supports each. Records the bat and pad files' SHA-256 |
| `src/game/BatContact.js` | `BatShape` (signed distance and normal), `PathBall` (the ball on its delivery path), `BatContact.find` (the earliest valid touch) and zones |
| `src/scene/BatGuard.js` | `guardWeights`: the pad and body guards' weights round contact. `PlayerModel` uses it, and so does BatContact |
| `src/game/ContactMode.js` | The flag: `?batcontact=shadow` or `?batcontact=sync`; `?debug=batcontact` is shadow |
| `src/game/ContactShadow.js` | Per shot: the prediction from the view's own aim (`begin` at the shot, `settle` at the legacy contact), the record and the agreement statistics |
| `src/scene/BatContactDebug.js` | The debug overlay (`?debug=batcontact`, F9 hides it) |

`MatchView` loads `ContactShadow` only when the flag is on, so legacy batting loads none of it. `SwingAim` now holds the
shot-to-clip table and the clip rate (`shotClipFor`, `shotRate`), which `MatchView` and the shadow share.

### How `find` works

- **Broad phase.** The bat (and pads) never leave a sphere through the swing (`BatSweep.reachSphere`, from each clip's
  reach sampled every 4 ms). The search runs only over the stretch of the ball's path inside it.
- **Conservative advancement.** Each step is the gap divided by a bound on the closing speed: the ball's speed on its
  path plus the fastest any point of the bat moves in that 1 ms cell. No step can pass a contact, however fast the ball
  or the bat.
- **Time of impact.** A step that ends inside is bisected back to the surface, to within 0.1 mm.
- **Separating and grazing.** A touch where the ball is moving away from the bat, or along it, is rejected and the
  search goes on past it. A touch within 10° of tangent is marked grazing.
- **Zones.** Handle, splice, toe, middle (±0.1 m about the sweet spot), face, thick edge, thin edge and back, with the
  edge's side (inside or outside).
- **Pads first.** Each worn pad is the pad model's own hull on BatSweep's shin bones. Pads are searched alongside the bat.
  The result carries `pad` (when and which pad) and `order` (`'pad'` when the ball meets a pad first). The built-in body
  has no pads.
- **No allocations of its own.** The result, the pose and all scratch arrays are reused.

### The guards: strategy C

P1 found the rendered bat up to 954 mm and 75° off BatSweep outside the contact window. The cause is `PlayerModel`'s
guards (pads, torso, arms and easing). `scripts/verify/guardStudy.mjs` measured each guard every frame in a seeded live
match (52 balls, 60 fps).

| Guard | Largest bat movement |
|---|---|
| Pads | 233 mm |
| Torso and helmet | 1055 mm, 91° |
| Arms | 719 mm |
| Easing | 758 mm |
| All together | 656 mm, 50° |

No guard moves the bat within ±0.012 s of contact. The ball never comes within 63.7 mm of a bat that a guard has moved.

| Approach | Accuracy | Cost and complexity | Visual change |
|---|---|---|---|
| A. The guards as headless maths (`guardProtoA.js`) | The torso is exact given the drawn head, but the gaze moves it by up to 1158 mm, and that depends on history. Pads on our own shins: up to 336 mm (p95 189 mm). Against the drawn bat: up to 1004 mm, 85°. Arms, easing and gaze not covered | 9.4 µs a pose, plus a second copy of the guards to keep in step | None |
| B. Clips re-authored so the guards act less | Total still up to 653 mm. Frames moved more than 1 mm: 811 against 986 | Changes the animations, which P2 must not do | Yes |
| C. One shared contact window (chosen) | Exact at every contact. Each contact carries the guards' weights and `synced` (both 0) | `guardWeights` shared by the view and BatContact; `contactHold` in sync mode | None (sync mode holds the guards off only round a predicted contact outside the window; that never happened in testing) |

C keeps physics and drawing in step exactly where they must be, at contact, without copying the guards. A hold would
remove up to 348 mm of the guards' correction for that frame. In 52 live balls none was needed: every predicted contact
fell inside the window.

### The collision shapes

The hulls contain every drawn vertex. Within 1 cm of the surface they are at most this much bigger than the mesh:

| Shape | Largest | On the blade, or the pad's front |
|---|---|---|
| Bat model | 2.7 mm (toe) | 2.1 mm |
| Built-in bat | 4.6 mm (splice box) | 1.3 mm |
| Leg pad | 8 mm (back) | 2.9 mm front, 2.8 mm sides |

The worn body draws the right pad as the model mirrored in its own x. `WORN_RIG.fielder.pads.mirror` records that, and
BatContact mirrors the right pad's hull to match.

### Checks

`tests/batContact.test.js` (18 tests, `npm test`) covers:
- hulls match the generator; the bat, pad and worn-body hashes;
- every vertex inside its hull; the distance never more than the mesh's; outward unit normals;
- still bats at 10–250 m/s; tunnelling at 300 m/s, edge on and with a bat spinning at 150 rad/s (30, 60 and 144 fps
  frame sampling miss; CCD agrees with brute force);
- separating and chasing balls; grazing at 4° against 30°; the zones of both bats;
- a real swing against brute force; the reach sphere;
- pad before bat, bat before pad, and the mirrored right pad;
- `guardWeights` bit-identical to the old formula; `synced`;
- the shadow identical at 30, 60 and 144 fps; the flags; clips and rates; no allocations of its own; cost.

The browser checks:

| Script | What it does |
|---|---|
| `batHullCheck.mjs` | Every drawn vertex of the bat model as held, the built-in bat (both qualities) and both worn pads, against its hull |
| `shadowLive.mjs` | A seeded live match with the flag (`MODE=legacy`, `shadow` or `sync`): each ball's prediction, legacy result and outcome digest, and the drawn bat against the physics bat near contact |
| `guardStudy.mjs` | Each guard's movement of the bat, every frame (`PROTO_A=1` adds approach A) |
| `comparePoses.mjs` | `NEW_QUERY=batcontact=shadow` runs the new side with the flag |
| `capturePads.mjs` | Re-measures `WORN_RIG.fielder.pads` |
| `benchBatContact.mjs` | `find` and the shadow's cost and heap, in Node (`node --expose-gc`) |

### Results at P2 (Node v24.19.0 and v20.18.2, Chrome headless, macOS, Apple silicon)

**Gameplay unchanged.**
- `comparePoses.mjs` (P1 against P2, legacy): 252 of 252 identical, 49,876,714 values.
- With `?batcontact=shadow`, and with sync: 26 of 26 identical, 7,183,522 values.
- The P0 fingerprints: 7 of 7 the same (`battingBaseline.mjs --check`).
- `shadowLive.mjs`, 52 balls: the outcome, runs, the ball's path after the shot and the RNG were identical between legacy and shadow
  (60 fps), legacy and sync (60 fps), and legacy and shadow at 30 and 144 fps.

**Drawn bat against physics bat (60 fps).**
- With the guards off: 67 frames, 0.0000 mm.
- With the guards on, outside the window: 404 frames, up to 609.7 mm (at clip time 0.173).

**Frame rates.**
- The deliveries are the same at 30, 60 and 144 fps.
- Predictions identical in 44 of 52 balls. The others differ only because the crease shuffle's foot offsets ease frame
  by frame (legacy):
  - contact time within 0.0026 ms;
  - pad time within 1.5 ms;
  - one ball (26) flips between pad first and not.
- In Node, with the same shot, 30, 60 and 144 fps give identical results.

**Shadow against legacy (60 fps, 52 balls).**
- Contact agrees in 51 balls; the kind of contact in 50.
- 24 contacts, all 24 synced. 11 pad first; none grazing.
- The physics touch comes 0.39–4.53 ms after the legacy contact time.

| Legacy → physics | Balls |
|---|---|
| none → none | 22 |
| clean → middle | 15 |
| clean → middle, pad first | 5 |
| none → none, pad first | 5 |
| clean → face | 1 |
| clean → none, pad first | 1 (a cut: the ball passes 20.3 mm from the bat, the left pad 10.1 ms before) |
| edge → thick edge, outside | 2 |
| clean → thick edge, inside | 1 (a flick) |

**Cost.**

| Case | Mean | p95 | Steps (mean) |
|---|---|---|---|
| `find`, bat model, ball square at the face | 410 µs | 790 µs | 25 |
| `find`, bat model, ball down the pitch | 376 µs | — | — |
| `find`, built-in bat | about 240 µs | — | 9–10 |
| `find`, ball out of reach | 6 µs | — | 0 |
| A whole shadow prediction (52 real deliveries) | 619 µs | 1.5 ms | — |
| In the page, per shot | 0.88 ms | 2.5 ms | at most 197 |

A search leaves about 490 KB on the heap with the bat model and 350 KB with the built-in. Almost all of it is the
clip sampler and `BatSweep.at` (3.2 KB and 4.5 KB a pose). `shape.distance` adds about 690 B a call. It runs once per
shot, not per frame.

### Known limits

1. **Pads.** The headless pads sit on BatSweep's shins. The worn body's legs are solved to our feet, so the drawn pads
   can be up to 18.6 mm away from the headless pads at a predicted pad touch (mostly within ±4 mm). That may be why 11 of 52 balls
   predict a pad first.
2. **The ball goes into the drawn pads.** In legacy play the ball passes up to 35 mm into the drawn pad mesh. This is
   not new.
3. **Aim against the face.** `aimShot` aims the ball's centre 50 mm in front of the handle's axis. The model's face is
   10.8 mm behind it at the middle of the bat. So a legacy clean hit can be a thick edge, or a near miss, for the
   physics: the cut (20.3 mm clear) and the flick above.
4. **The crease shuffle** eases frame by frame, so the feet, and with them the pad times, differ slightly by frame rate.
5. **Allocations.** About 0.5 MB a search, all from the shared clip sampler and BatSweep.

## P3A: contact calibration

P3A makes the contact model agree with the sim before any physical launch is built on it. It changes no gameplay:
the sim, its outcomes, the RNG, the ball's launch, the controls and the animations are as before. Each mode changes
only what it says below.

| Mode | Swing drawn with | Crease shuffle | BatContact |
|---|---|---|---|
| `legacy` (default) | Legacy aim | Legacy (per frame) | Not loaded |
| `?batcontact=shadow` | Legacy aim | Legacy (per frame) | Records only (the uncalibrated baseline) |
| `?batcontact=sync` | Calibrated aim (`ContactAim.js`) | Fixed tick (`CreaseShuffle.js`) | Records only |

In every mode BatContact's pads now hang on the worn body's own shins, and its contact velocity uses a shorter step.
Both changes affect only the records.

| Module | What it holds |
|---|---|
| `src/game/ContactAim.js` | The calibrated aim (`planAim`): the ball's centre placed on the drawn bat's own surface for the outcome, the face turned to the ball when needed. `contactMatches` / `contactLabel` compare a contact with the sim's outcome |
| `src/game/WornLegs.js` | `wornShin`: the worn body's leg solve (`RiggedBody.update` and `reach`), headless, so the pads hang where they are drawn |
| `src/game/CreaseShuffle.js` | The crease shuffle on a fixed 1/240 s tick, and `freeze` (the feet's track through a shot, which BatSweep follows) |

### Gameplay unchanged

- `comparePoses.mjs`, P2 (61a0323) against P3A, legacy: 252 of 252 identical, 49,876,714 values.
- With `?batcontact=shadow` (live part): 26 of 26 identical, 7,183,522 values.
- The P0 fingerprints: 7 of 7 the same (`battingBaseline.mjs --check`).
- `shadowLive.mjs` with `FLIGHTGUARD=1`: the outcome, runs, ball path and RNG digests are identical between legacy and sync
  in 26 of 26 balls at 30, 60 and 144 fps.
- `npm test`: 283 of 283 pass on Node v24.19.0 and v20.18.2.

### 1 and 2. The cut and the flick

The cause is the same for both. The legacy aim puts the ball's centre 50 mm in front of the bat's axis. That was set
for the built-in bat, whose face is 12 mm in front of its axis. The 3D bat's face is 10.8 mm *behind* its axis, so at
the sim's contact time the ball's surface is 24.8 mm off the drawn face. The bat meets it a few ms later, wherever
the swing has carried it by then.

- **The cut.** The face is going away from the ball at contact. By the time the bat gets there, the outside edge
  meets the ball 4–5 ms early, or the ball passes under the blade. The calibrated aim turns the face about the bat's
  long axis until the ball meets it within 30° of square (`CALIBRATED.squareDeg`). The turn is capped at 60°. A cut's
  turn is about −52° to −58° (median magnitude 55.6°).
- **The flick.** The ball comes in at an angle to the face, so the 25 mm gap turns a middle into an inside edge. The
  face-aware target fixes this.
- **Edges.** The legacy aim also moves the bat by fixed root-space offsets for an edge. Those are only across the face
  while the face looks down the pitch. The calibrated aim puts each kind of edge on the edge itself, in the bat's own
  frame (`EDGE_AIM`).

**Calibration** (`contactCalibration.mjs`). The 7800 human-batted balls of the P0 grid. A contact matches when it is
the kind of contact the sim decided: a clean hit on the middle or the face, each kind of edge on its own edge, a miss
on no bat.

| Sim's outcome (n) | Worn, legacy aim | Worn, calibrated | Built-in, legacy | Built-in, calibrated |
|---|---|---|---|---|
| Clean (3188) | 94.9% | 98.2% | 96.7% | 98.8% |
| Inside edge (145) | 56.6% | 83.4% | 50.3% | 84.8% |
| Leading edge (79) | 86.1% | 100% | 63.3% | 100% |
| Outside edge, thick (126) | 65.9% | 96.0% | 38.1% | 98.4% |
| Outside edge, thin (92) | 1.1% | 78.3% | 7.6% | 85.9% |
| Top edge (144) | 25.0% | 91.0% | 19.4% | 88.2% |
| Miss and leave (4026) | 100% | 100% | 100% | 100% |

| Group | Worn, legacy | Worn, calibrated |
|---|---|---|
| Pace (3900) | 93.2% | 98.6% |
| Spin (3900) | 94.6% | 98.3% |
| Early (720) | 85.6% | 93.8% |
| Good (1440) | 91.9% | 97.8% |
| Late (720) | 88.3% | 98.3% |
| Perfect (2880) | 94.0% | 98.9% |
| Cut (600) | 88.2% | 97.8% |
| Flick (600) | 93.5% | 97.8% |

With the worn body every shot improves except defend-back (98.0% → 97.5%: low balls met on the toe). stepOut is the
lowest, at 94.5%. With the built-in body every shot improves.

**When and where the bat meets the ball** (matching contacts, worn body). The time is against the sim's contact; the
position is the ball's centre in the bat's frame against the aim's target.

| | Legacy aim | Calibrated |
|---|---|---|
| Time, p50 / p95 | 1.25 / 2.98 ms | 0.00 / 0.17 ms |
| Position, p50 / p95 | 20.6 / 102 mm | 0.5 / 22.7 mm |

**What still misses (120 of 7800, worn calibrated).**
- Inside-edged cuts land on the outside edge, 5–10 ms early. A cut's swing cannot reach the inside edge.
- Thin outside edges come out thick or as near misses: the blade cannot get there at that angle within the reach clamp.
- Defensive back-foot blocks of low balls land on the toe.
- A few high top edges miss by 26–32 mm.

**In the running game** (60 fps, the same seeded balls in legacy and sync, stopped on the sim's contact frame and
looked at from the off side, front-on and close up):
- **The cut** (145 km/h): legacy draws the ball passing under the blade with a gap. Sync's turned blade meets it on
  the face, and the body is unchanged. The turn reads as a roll of the wrists.
- **A low flick** (the ball 0.10 m up): both bring the toe down to the ball. Sync leaves the batter more upright, less
  over the ball.
- **The front pad in line** (below) shows in both modes.

### 3. Face profile and handle axis

Bat frame: H the handle top, +y from the toe to the handle, +z the face, +x = y × z (the inside edge). Values are the
collision shapes' supports in mm, against the bat's axis.

| y (m from the handle top) | Model face | Model back | Model edges | Built-in face | Built-in back | Built-in edges |
|---|---|---|---|---|---|---|
| −0.30 | −3.7 | −42.5 | +52.2 / −53.1 | +15.0 | −31.5 | ±38.1 |
| −0.40 | −7.8 | −53.0 | +52.2 / −53.1 | +12.0 | −38.9 | ±53.6 |
| −0.50 | −10.0 | −64.9 | +52.2 / −53.1 | +12.0 | −50.1 | ±54.0 |
| −0.60 | −10.9 | −74.0 | +52.2 / −53.1 | +12.0 | −58.3 | ±54.0 |
| −0.70 | −9.8 | −66.5 | +52.2 / −53.1 | +12.0 | −56.4 | ±54.0 |
| −0.80 | −5.0 | −41.2 | +52.2 / −53.1 | +12.0 | −45.7 | ±53.5 |

- The model's face is curved and lies behind the axis along the whole blade. The built-in face is flat, 12 mm in front.
- The model's handle leans 4.73° off the bat's y axis: its centre goes from −0.4 mm to −15.3 mm in z between
  y −0.04 and −0.22. The hands hold the bat on the axis, so the drawn handle sits up to 15 mm behind the grip line.
  This only matters for a ball on the handle.
- Edges: +x is the inside edge, −x the outside edge, for both bats. The model is 0.9 mm wider on the outside.

### 4. The pads

P2 hung the pads on our own shins. The worn body's legs are its own length, so the drawn pads were up to 18.6 mm away.
`WornLegs.wornShin` now does the worn leg solve headlessly from BatSweep's legs, and it keeps the shear from each
thigh's slightly non-uniform scale. The values are in `WORN_RIG.fielder.legs`, measured by `capturePads.mjs`.

`capturePads.mjs --check`, 10,920 shins (every stroke clip at 0.01 s, with and without aims):

| | P2 | P3A |
|---|---|---|
| Shin bone position | up to 19 mm | 0.0020 mm |
| Shin turn | a few degrees | 0.003° |
| Pad box corners | 18.6 mm | 0.053 mm |

`tests/wornLegs.test.js` checks 296 drawn samples (`tests/fixtures/worn-shins.json`): knee within 0.002 mm, shin within
0.003°. Pad-first rates barely moved: worn legacy 28.7% (28.5% at P2), calibrated 27.9%.

**Finding: the front pad is in the ball's line.** About 25% of clean hits meet a pad first, nearly always the front
(left) pad.
- How far the ball goes into the pad: median 39–40 mm, p95 64 mm.
- How far ahead of the bat touch: median 3.8 ms, p95 19 ms.
- At the bat touch, the ball's centre is 1–5 cm from the front pad's centre. For bat-first hits it is 9–23 cm away.
- By shot: flick 63%, punch 48%, lofted 37%, cut 37%, straight drive 29%, pull 21%, cover drive 17%, defend 8.7%,
  sweep 5.5%, hook 0%.

The cause is the strokes' foot IK, which steps the front foot onto the ball's line. Only defensive blocks move a foot
clear of its pad (`footFix`). This is not new: legacy draws the same thing, and it shows in the running game. It blocks
a physical launch from those contacts until there is a policy for them.

### 5. The crease shuffle and contact order

The legacy shuffle is a per-frame state machine: its velocity smoothing is `min(1, dt·30)` and its steps start on frame
times. So the feet, and with them the pad times, differ by frame rate. `CreaseShuffle` runs the same decisions on a
fixed 1/240 s tick, with the guard interpolated between frames.
- At the shot, `freeze` simulates the rest of the shuffle with the guard held.
- The view draws from that frozen track, and BatSweep follows it.
- A press back-dated by up to 0.1 s keeps the track.

`tests/creaseShuffle.test.js`: the same feet at 30, 60, 120, 144 and 240 fps (within 1e-12 m), the steps on ticks,
freeze equal to the view, and BatSweep following the track.

**Live** (`shadowLive.mjs`, `FLIGHTGUARD=1`). The guard moves while the ball is in the air, on a track laid from the
release, 26 balls per run.

| Against 60 fps | Legacy shuffle (shadow) | Sync |
|---|---|---|
| Settled feet, 30 / 144 fps | 105 / 6.5 mm | 4.1 / 4.5 mm |
| Bat contact time, 30 / 144 fps | within 0.002 / 0.001 ms | within 0.004 / 0.003 ms |
| Pad time, 30 / 144 fps | up to 41.9 ms (the other pad) / 0.148 ms | within 0.067 / 0.090 ms |
| Order flips, 30 / 144 fps | 0 / 1 | 0 / 1 |

- The bat touch hardly depends on the feet: the aim solves the bat onto the ball. The legacy shuffle's frame-rate
  dependence shows in the pads. At 30 fps one lofted ball meets the right pad 41.9 ms later instead of the left.
- Each mode's one flip is a near tie:
  - legacy (hook at −0.08, a miss): at 60 fps the right pad is touched, at 144 fps nothing is (the feet differ);
  - sync (stepOut at −0.05): the bat touch is the same within 0.003 ms; at 144 fps the left pad grazes 0.06 ms before
    it, and at 60 fps it just misses.
- In sync, the view's feet equal the frozen track exactly (0 mm) every frame, and the shot's spec carries the same track.
- The feet at contact agree within 5.8 mm across frame rates.
- What is left comes from the sim releasing the ball on a frame. The release time differs by frame rate (3.1733 s at 30
  and 60 fps against 3.1694 s at 144 fps), and the sim is outside P3A.

### 6. Contact kinematics

`contactKinematics.mjs`: P0 balls (seeds 1001–1008), timing errors −0.1 to 0.1, calibrated aim. 861 worn and 863
built-in contacts. The reference is a central difference at h = 2e-6 s.

| Quantity | Worn, 3D bat | Built-in |
|---|---|---|
| Bat-point velocity, BatContact (h 1e-5 s), p50 / p95 / max | 0.0001 / 0.003 / 0.012 m/s | 0.0004 / 0.003 / 0.12 m/s |
| Same at P2's h 5e-4 s | 0.05 / 0.27 / 0.74 m/s | 0.05 / 0.29 / 1.59 m/s |
| One rendered frame at 30 / 60 / 144 fps, p50 | 5.4 / 2.5 / 1.1 m/s | 5.6 / 2.6 / 1.2 m/s |
| Mesh gap rate against vRel·n (mesh normal), p95 | 0.004 m/s | 0.011 m/s |
| BatContact's vn against vRel·n (mesh normal), p95 / max | 0.08 / 2.1 m/s | 0.18 / 1.4 m/s |
| Ball velocity against its path's slope, max | 0.016 m/s | 0.018 m/s |
| Ball surface to the mesh at contact, p50 / p95 / max | 0.04 / 0.17 / 0.70 mm | 0.01 / 0.14 / 0.81 mm |
| Normal against the mesh's, middle, p95 | 0.04° | 0.20° |
| Normal against the mesh's, face / thick edge, p95 | 1.5° / 0.8° | 0.2° / 1.9° |

- Contacts sit on the stroke's contact key, where the bat's acceleration jumps, so a difference across it is only
  first order. The step is now 0.01 ms.
- A rendered frame's velocity is off by 43% at the median at 60 fps, so a launch must use the bat's velocity at the
  exact contact time.
- Bat speed at the contact point is p50 7.4, p95 17–18 m/s. The ball relative to the bat is p50 27, p95 41 m/s.
- The largest normal errors (12–17°, a few contacts) are on the toe, the face and the thick edge. The p95 is under 2°
  in every zone except the 3D bat's toe (10 contacts).

### Cost

Both builds ran back to back on the same machine, which was not idle: an IDE was using a full core.

| | P2 | P3A |
|---|---|---|
| `find`, worn, ball at the face (mean / p95) | 365–401 / 715–825 µs | 422–440 / 889–921 µs |
| `find`, worn, ball down the pitch (mean) | 386–393 µs | 391–405 µs |
| `find`, built-in | about 245 µs | about 245 µs |
| Shadow prediction, 52 deliveries (mean / p95) | 623–632 µs / 1.51–1.55 ms | 711–735 µs / 1.72–1.81 ms |
| Heap per worn search | 493 KB | 504 KB |
| Calibration harness search, worn (p50 / p95) | — | 0.64 / 1.49 ms |
| `planAim`, sync only, per shot (mean / p95) | — | 0.13 / 0.36 ms, about 240 KB |

- The extra time is the worn leg solve (two per pose) and 2.6% more poses per search. Each runs once per shot, not per
  frame.
- `wornShin` and `feetAt` allocate nothing. (`Math.hypot` allocates in V8, so `WornLegs.js` uses square roots, as
  three.js does.)
- `freeze` allocates one track per shot.

### Tools

| Script | What it does |
|---|---|
| `contactCalibration.mjs` | The P0 grid through BatContact with the legacy and the calibrated aims, both bodies: matches, timing, position, pad first, cost (`--quick`, `--out`) |
| `contactKinematics.mjs` | Contact velocities, normals and gaps against the meshes, and the face profile table (`--quick`) |
| `capturePads.mjs` | Re-measures the worn legs and pads; `--check` compares the headless shins and pads with the drawn ones; `--check --fixture` rewrites `tests/fixtures/worn-shins.json` |
| `shadowLive.mjs` | `FLIGHTGUARD=1`: the guard moves in flight; records the feet (sync: the frozen track) |

### Known limits and open items

1. **The front pad in line** (above): about 25% of clean hits are pad first. This needs a policy before P3B.
2. **The release frame.** The sim releases on a frame, so contacts across frame rates are within about 0.1 ms, not
   exact. A pad touch within about 1 ms of the bat is a tie for ordering.
3. **The cut clip.** The calibrated aim turns the face up to 60°. Re-authoring the cut's contact key so the face
   meets the ball would be the permanent fix.
4. **Unreachable aims.** Inside-edged cuts, some thin outside edges and low back-foot blocks cannot be reached by the
   swing within the reach clamp (120 of 7800).
5. **Legacy keeps the old aim and shuffle.** Only sync draws the calibrated aim and the fixed-tick shuffle. Adopting
   them in legacy would change what legacy draws, so it needs approval.
6. **Low balls in sync** leave the batter more upright than legacy does.
