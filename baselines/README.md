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

## P3B: experimental physical launch

`?batcontact=physical` launches the ball off the bat by physics for clean hits that pass a gate. Every other hit keeps
the legacy launch. It is experimental and off by default. Nothing else changes in any mode:

- outcomes (clean, edge, miss), timing, the RNG up to the launch, scoring and the rules;
- controls, the bowling AI, fielding and the animations;
- spin (there is none).

| Mode | Swing drawn with | Crease shuffle | Launch |
|---|---|---|---|
| `legacy` (default) | Legacy aim | Legacy (per frame) | Legacy |
| `?batcontact=shadow` | Legacy aim | Legacy (per frame) | Legacy (BatContact records only) |
| `?batcontact=sync` | Calibrated aim | Fixed tick | Legacy |
| `?batcontact=physical` | Calibrated aim, worked out by the sim | Fixed tick, the sim's own | Physical if the gate passes, else legacy |

| Module | What it holds |
|---|---|
| `src/game/BatImpact.js` | The impact: effective mass, restitution, the impulse, the limits, `launchAngles` |
| `src/game/PhysicalLaunch.js` | The launcher: the swing for each shot, `BatContact.find`, the gate, `BatImpact`, and the search after the launch |

### Where it runs

- **In the sim.** The sim owns the launcher (`DeliverySim` option `launcher`), so headless runs play exactly what the
  game plays.
  - Every sim step, `track()` updates the striker's crease shuffle on its fixed tick.
  - At the press, `plan()` runs once: for the user in `inputShot`, for the AI at its scheduled press. It:
    1. freezes the shuffle;
    2. aims the swing with `planAim` for the sim's outcome;
    3. finds the contact;
    4. runs the gate and, if it passes, `BatImpact`;
    5. searches the rest of the swing against the ball's new path.
  - At the contact, `resolveShot` uses the physical velocity only if the decision is eligible and the outcome is clean.
    The ball leaves from the contact's own place and time, within 1 ms of the sim's.
- **In the view.** It draws the sim's aim and the sim's shuffle, so the bat drawn is the one the ball met.
  - Defensive blocks keep the view's own aim: their dodging foot is moved clear of the drawn pads, which the sim can't
    reproduce. Blocks therefore keep the legacy launch.
  - `MatchController` passes the launcher the view loads.
  - SkipSim, the demo and the nets never get one, and neither does a ball bowled before the module has loaded.

### The impact (`BatImpact.js`)

- **Model.** A rigid bat, free for the millisecond of the impact, struck by a rigid ball. The impulse acts along the
  contact normal, with restitution and no friction: the tangential velocity is kept, and there is no spin.
  - J = −(1 + e)·vn / (1/m_ball + 1/M_eff)
  - v_out = v_ball + (J/m_ball)·n
  - vn = (v_ball − v_bat)·n, below 0 when the ball approaches.
- **Bat velocity.** `BatContact` takes the velocity of the bat-space contact point at the exact contact time, as a
  central difference with h = 0.01 ms. It never uses a rendered frame's difference, which P3A measured as wrong by
  metres per second at 30–144 fps.
- **Effective mass.** 1/M_eff = 1/m_bat + Σ (r × n)ᵢ² / Iᵢ, in the bat's axes, where r runs from the centre of mass
  to the contact point and is scaled with the drawn bat.
  - The bat is 1.20 kg, its centre of mass 0.332 m from the toe, I = 0.0505 kg·m² across the blade (a measured bat,
    Sheffield Hallam's "Flare") and 0.0012 about the long axis. The ball is 0.16 kg.
  - M_eff is 1.20 kg at the centre of mass, about 0.96 kg at the middle (0.62 m), and under 0.5 kg at the toe or near
    an edge, where the bat twists.
- **Restitution.** e = 0.60 − 0.0035·|vn|, held within 0.40–0.60. A cricket ball's is about 0.58 at low speed.
- **Limits.** The launch is refused if:
  - any input is not finite;
  - the normal approach is under 1 m/s (not an impact);
  - the launch is over 45 m/s. The fastest measured in range hitting is 39.5 m/s; faster ones here come from the
    clips' bat speed late in a stroke.
- **Separation.** It is measured against the drawn bat, which keeps its swing and does not recoil: (v_out − v_bat)·n.
- **Sources.**
  - Sheffield Hallam bat inertia: https://shura.shu.ac.uk/28632/1/Curtis2021_Article_MethodsForEstimatingMomentOfIn.pdf
  - Bat-ball impacts and the effective mass: https://core.ac.uk/download/42538999.pdf and
    https://www.physics.sydney.edu.au/~cross/cricket.html
  - Launch speeds in range hitting (28.1 ± 4.2 m/s, 17.8–39.5): https://dspace.lboro.ac.uk/2134/27175 and
    https://lboro.ac.uk/microsites/ssehs/biomechanics/cricket/batting.html

### The gate (`PhysicalLaunch.GATE`), in order

The first reason that applies is recorded. Any reason means the legacy launch.

| Reason | When |
|---|---|
| `leave`, `miss` | No contact by the sim's outcome |
| `block` | A defensive stroke (the view aims it) |
| `no aim`, `edge` | The sim's outcome is not a clean hit, or no aim could be planned |
| `initial overlap` | The ball starts inside the bat |
| `pad first (front)`, `pad first (back)` | A pad is touched before the bat |
| `no contact` | The swing never meets the ball |
| `bat-pad tie` | Bat and pad touches within 1 ms of each other |
| `zone …` | The contact is not the middle or the face (toe, edges, splice) |
| `grazing` | The ball only brushes the bat |
| `off contact time` | More than 1 ms from the sim's contact time |
| `unreachable aim` | The calibrated aim misses its target on the bat by more than 20 mm: the swing cannot reach it |
| `impact: …` | `BatImpact` refused (not finite, not approaching, too fast) |
| `not separating` | The ball leaves the drawn bat at under 0.5 m/s |
| `pad after impact`, `bat re-contact` | The ball's new path meets a pad or the bat within 80 ms |

### Gameplay unchanged

- The P0 fingerprints are 7 of 7 the same (`battingBaseline.mjs --check`, and `physicalLaunch.mjs` for the five full
  sets).
- `comparePoses.mjs`, P3A (e3227ef) against P3B:
  - legacy: 252 of 252 identical, 49,876,714 values;
  - both sides `?batcontact=shadow` (live part): 26 of 26 identical, 7,183,522 values;
  - both sides `?batcontact=sync` (live part): 26 of 26 identical, 7,183,522 values.
- `npm test`: 299 of 299 pass on Node v24.19.0 and v20.18.2.
- With the launcher (`tests/physicalLaunch.test.js`):
  - every fallback ball plays out exactly as legacy, whole record included;
  - every eligible ball matches legacy up to the launch, including the legacy launch drawn from the RNG;
  - the RNG state at the shot's resolution is legacy's;
  - the AI's matches are legacy's up to their first physical launch.

**A harness fix.** Player ids came from `Math.random` and the clock, and a batter's height is a hash of the id. So
headless contact results changed from run to run: P3A's `contactCalibration.mjs` and `contactKinematics.mjs` figures
were statistically sound but not exactly reproducible. `battingBaseline.stableTeams` now seeds the ids per seed. Legacy
outcomes never depended on them, and the fingerprints are unchanged.

### Results (`physicalLaunch.mjs`, Node v24.19.0)

Launch speed is the speed each hit actually left the bat with. Physical hits are the hits that took the physical launch.
The AI's matches part at the first physical launch, so those runs compare only as totals. The user balls are the same
ball both ways.

| Set | Mode | Balls | Runs/ball | Balls/wkt | Clean / edge / miss % | Boundary % | Speed mean / median / p95 / max (m/s) | Physical hits |
|---|---|---|---|---|---|---|---|---|
| AI t20 | legacy | 7150 | 1.438 | 32.4 | 84.9 / 5.5 / 6.2 | 19.9 | 24.2 / 25.8 / 33.0 / 40.9 | |
| AI t20 | physical | 7157 | 1.083 | 31.4 | 85.5 / 5.3 / 5.8 | 15.6 | 23.0 / 23.9 / 32.9 / 40.1 | 2607 of 6499 |
| AI odi | legacy | 4445 | 1.292 | 29.2 | 81.1 / 6.1 / 8.5 | 17.4 | 23.5 / 25.4 / 32.4 / 40.4 | |
| AI odi | physical | 4164 | 0.958 | 26.4 | 80.3 / 5.4 / 9.4 | 15.2 | 22.1 / 23.2 / 32.4 / 42.0 | 1367 of 3571 |
| AI test | legacy | 6108 | 0.582 | 62.3 | 75.1 / 1.6 / 5.8 | 2.6 | 10.2 / 5.5 / 30.0 / 35.2 | |
| AI test | physical | 6096 | 0.499 | 64.2 | 74.5 / 1.8 / 5.2 | 2.6 | 9.6 / 5.5 / 29.2 / 38.9 | 515 of 4649 |
| User grid | legacy | 7020 | 0.447 | 6.5 | 39.1 / 7.8 / 45.4 | 10.2 | 18.3 / 19.2 / 33.2 / 37.3 | |
| User grid | physical | 7020 | 0.281 | 6.4 | 39.1 / 7.8 / 45.4 | 6.4 | 16.9 / 17.2 / 32.0 / 36.8 | 907 of 3295 |
| User guard sweep | legacy | 780 | 0.977 | 16.2 | 56.7 / 4.7 / 30.9 | 21.9 | 22.0 / 25.1 / 34.5 / 36.5 | |
| User guard sweep | physical | 780 | 0.600 | 12.8 | 56.7 / 4.7 / 30.9 | 13.2 | 19.7 / 20.5 / 33.3 / 36.5 | 147 of 479 |
| **AI, all** | legacy | 17703 | 1.106 | 37.6 | 80.6 / 4.3 / 6.6 | 13.3 | 19.7 / 22.7 / 32.2 / 40.9 | |
| **AI, all** | physical | 17417 | 0.849 | 36.2 | 80.4 / 4.1 / 6.5 | 11.0 | 18.5 / 20.9 / 32.1 / 42.0 | 4489 of 14719 |
| **User, all** | legacy | 7800 | 0.500 | 6.9 | 40.9 / 7.5 / 43.9 | 11.4 | 18.8 / 20.0 / 33.3 / 37.3 | |
| **User, all** | physical | 7800 | 0.313 | 6.8 | 40.9 / 7.5 / 43.9 | 7.1 | 17.3 / 17.6 / 32.4 / 36.8 | 1054 of 3774 |

**The eligible user balls, the same ball both ways (1054):**

| | Speed | Dir | Elev | Runs/ball | Boundary % | Outs |
|---|---|---|---|---|---|---|
| Legacy | 24.7 | −14.2° | 7.9° | 1.670 | 38.9 | 41 |
| Physical | 19.4 | 2.4° | 5.9° | 0.285 | 7.1 | 57 |

| Shot | n | Speed L → P | Dir L → P | Elev L → P | Runs/ball L → P |
|---|---|---|---|---|---|
| Sweep | 275 | 22.5 → 17.7 | −142° → −78° | 4° → 19° | 1.51 → 0.03 |
| Cover drive | 217 | 26.3 → 21.2 | 76° → 90° | 1° → 5° | 2.19 → 0.26 |
| Lofted | 203 | 28.6 → 18.5 | 24° → 9° | 34° → −1° | 3.35 → 0.00 |
| Punch | 142 | 21.4 → 17.8 | 34° → 99° | 0° → −2° | 0.48 → 0.00 |
| Straight drive | 118 | 25.3 → 17.0 | −5° → 10° | 0° → 7° | 0.37 → 0.00 |
| Flick | 73 | 23.3 → 27.7 | −59° → −120° | 1° → 5° | 0.60 → 3.23 |
| Cut | 25 | 24.4 → 24.5 | 116° → −155° | 0° → −27° | 1.28 → 0.00 |

**Why the physical launch scores less.** The launch is what the drawn swing gives, and the swing was animated to look
right, not to hit the ball well.

- **The bat is slow at the contact key.** At eligible contacts it moves at 7.9 m/s median (p99 16.5). The clips
  accelerate after the key: later in the follow-through the bat reaches 20–48 m/s.
- **The drawn face decides the direction.** Sweeps go square instead of fine, punches square instead of through the
  covers, cuts come off behind, and lofted shots come off flat.
- **Flicks gain.** Their face sends the ball fine, to the fine-leg boundary.
- **No steering.** Nothing turns the ball toward where legacy would have sent it. That would be fake physics.

**By timing** (user, paired): perfect 1.162 → 0.666 runs/ball, good 0.383 → 0.294. Early and late, which legacy never
scores from, gain a little: 0 → 0.044 and 0 → 0.089.

**By bowler kind:**
- User, pace: 0.312 → 0.278 runs/ball. User, spin: 0.687 → 0.347.
- AI, pace: 1.218 → 1.035. AI, spin: 0.805 → 0.385.
- Spin loses more because sweeps and step-outs make up more of the shots against it.

**Why a hit falls back** (user; AI in brackets). Hits that don't launch physically keep the legacy launch for these
reasons:

| Reason | User | (AI) |
|---|---|---|
| Front pad first | 844 | (2761) |
| Block | 841 | (4103) |
| Edge | 586 | (710) |
| Bat re-contact | 357 | (2197) |
| Pad after impact | 37 | (123) |
| Toe | 30 | (233) |
| Back pad first | 6 | (42) |
| Thick or thin edge zone | 7 | (11) |
| Off contact time | 4 | (19) |
| Bat-pad tie | 4 | (2) |
| Unreachable aim | 4 | (20) |
| No contact | 0 | (7) |
| Too fast | 0 | (2) |

The full tables by kind, shot, timing and reason are in the script's output.

### Checks

- **Frame rate.** Over the quick user grid (312 balls, both guards), 30 and 144 Hz give the same decisions and outcomes
  as 60 Hz, with launches within 0.0016 m/s.
  - With the guard still, they are identical (to 1e-10 m/s; `tests/physicalLaunch.test.js`).
  - The small difference comes from the harness moving the guard in one jump before the first frame, which the shuffle
    spreads over that frame (1/30, 1/60 or 1/144 s).
  - Live, 26 balls at 30, 60 and 144 fps: identical decisions, outcomes, launches and runs.
- **Bat first against pad first.** Over 23,644 decisions, the bat was first in 8593 and a pad in 3653 (front 3605,
  back 48). 555 were ties within 1 ms, and 7 found no contact.
  - Brute force at 0.02 ms round the first touch (0.1 ms before it) agrees with the search's order in 250 of 250.
    3 of them are closer than the grid can resolve.
- **Separation and tunnelling** (brute force at 0.1 ms, with BatContact's 0.1 mm touch tolerance):
  - 250 eligible launches: nothing touched the ball before the contact (closest 0.80 mm to the bat, 0.32 mm to a pad)
    or within 80 ms after it (0.20 mm to the bat just after leaving it, 1.71 mm to a pad).
  - 150 refused launches (`bat re-contact`, `pad after impact`): the brute force finds the touch in 150 of 150.
  - Eligible separation is at least 2.12 m/s (p5 4.04). None was refused as `not separating`.
- **High speed.** Eligible launches: p99 35.3 m/s, max 42.0 m/s, 1 over 40 m/s. 2 were refused as too fast.
  - The fastest contacts (bat up to 45.0 m/s, normal approach up to 72.4 m/s) are late in the swing and fail the gate
    for other reasons.
  - `BatImpact` stays finite from 10 to 300 m/s (`tests/batImpact.test.js`).
- **NaN and infinite values.** None, in decisions, launches or flight paths.
- **Live** (`physicalLive.mjs`, 26 balls, a seeded match, no console errors):
  - The sim's decisions: 4 physical, 4 bat re-contact, 3 blocks, 2 front pad first, 1 edge, 10 misses, 2 leaves.
  - The drawn bat sits on the sim's swing (0 mm) at the frame nearest contact in all 11 balls the sim aimed, and in
    every frame with the guards off (14). It is off by up to 38 mm only 17–47 ms before contact, while the body guard
    holds it clear, as in sync mode.
  - The drawn feet follow the sim's frozen track exactly (0 mm). Each physical ball flies from the decision's velocity.
  - At 30, 60 and 144 fps, all 26 balls have the same decisions, outcomes, launches used and runs. One refused launch
    differs at 30 fps by 0.001 m/s: the legacy release lands on a different frame (3.185 against 3.173 s).
  - Against a legacy run of the same match, the outcome, timing, legacy launch, release, press and RNG state at the
    shot's resolution are identical through ball 5. Ball 5's physical launch scores 0 where legacy's scores 4, and the
    match takes a different course from there.
  - Screenshots, side-on at the contact frame and 0.1 s later (looked at):
    - the physical cover drives (balls 3 and 16) meet the ball on the face;
    - the front-pad-first flick (ball 4) has the ball behind the front pad at contact.

### Cost

| | Legacy | Physical |
|---|---|---|
| Sim step, in the run-up and the ball's flight (heap / time) | 6514 B / 2.72 µs | 6600 B / 2.98 µs |
| Per ball, whole headless ball (AI t20 / user grid) | 1.18 / 1.20 ms | 2.10 / 1.65 ms |
| `plan()`, once per shot (mean / p95 / p99 / p99.9 / max) | — | 0.55 / 1.45 / 2.04 / 4.77 / 9.25 ms |
| `plan()` heap per shot (mean / p95 / max) | — | 633 KB / 1.55 MB / 2.05 MB |
| Contact search steps (mean / p95 / max) | — | 30.5 / 61 / 284 |
| Search after the launch, steps (mean / p95 / max) | — | 66.5 / 154 / 661 |

- **Per step.** The launcher adds 86 B and 0.26 µs to each sim step: the crease shuffle on its fixed tick. Legacy
  itself allocates about 6.5 KB per step.
- **Slow plans.** The slowest are cuts, whose post-impact search runs 300–660 steps. 5 of 23,644 plans took over 8 ms.
  The maximum varies from run to run (9.2–21.4 ms), which points to garbage collection.
- **Heap per plan.** About 70% of it is the existing clip sampler (`Animations.sample` and `unflatten`), which
  `BatSweep` calls for every pose. It is animation code, outside P3B.

### Tools

| Script | What it does |
|---|---|
| `physicalLaunch.mjs` | The P0 sets legacy against physical: the tables, breakdowns, checks, cost and cases above (`node --expose-gc`, `--quick`, `--out`) |
| `physicalLive.mjs` | A live seeded match: decisions, the drawn bat and feet against the sim's, digests for legacy and other frame rates, screenshots (`MODE`, `SHOOT`, `SHOTS`) |
| `comparePoses.mjs` | `OLD_QUERY` added, so both builds can run in one mode |

### Known limits

1. **Scoring drops.** The physical launch takes runs off eligible hits (user 1.670 → 0.285 runs/ball) because of the
   slow bat at the contact key and the drawn face angles (above).
   - Re-timing the clips so the bat peaks at contact, and re-authoring the faces of the sweep, punch, cut and lofted
     contact keys, would address the cause.
   - Both change animations, so both need approval.
2. **Re-contacts.** The bat speeds up after the contact key and catches the ball again 18–33 ms later: 357 user and
   2197 AI hits fall back for it. The same clip re-timing would fix it.
3. **The front pad in line.** 844 user and 2761 AI clean hits are front pad first (the P3A finding) and fall back.
4. **Blocks keep legacy.** The view moves a block's foot clear of the drawn pads, which the sim can't reproduce.
5. **No friction, no spin.** The ball keeps its tangential velocity, and there is no Magnus effect.
6. **Where it doesn't run.** SkipSim, the demo and the nets are legacy, and so is a ball bowled before the module has
   loaded.
7. **Cost.** `plan()` allocates about 0.6 MB per shot, mostly in the clip sampler, and its rare slow cases reach about
   9 ms.

## P3C: clean-hit animation and impact calibration

P3C works on the physical launch's clean hit: the swing's speed at contact, the contact faces, re-contacts and the
cost. `?batcontact=physical` stays experimental and off by default; legacy, shadow and sync are unchanged (below).
Edges, mishits and spin are not started.

| Step | Commit | What changed (physical mode only) |
|---|---|---|
| Tool | 564c5a2 | `cleanHit.mjs`: the clean hit against legacy on the same balls (headless, changes nothing) |
| P3C-1 | b3b7fb0, 7649fda | Strokes re-timed along the bat's path: fastest at contact, slowing through the follow-through |
| P3C-2 | 9f5d583 | Physical-mode strokes with re-authored contact faces: punch, lofted drive (and step-out), cut, sweep |
| P3C-3 | (none) | Front pad first stays on the legacy launch; its frequency is reported by shot |
| P3C-4 | 660d6d6, a91cd22 | A re-timed stroke's aim comes and goes on the legacy swing's clock; `cleanHit` reports re-contact kinds |
| P3C-5 | 34fcdde | Spline clips sample into the pose's own arrays (performance only, values identical) |

### P3C-1: re-timed strokes (`SwingTiming.js`, `Motion.retimedClipTime`)

- **Cause.** Every stroke meets the ball at its contact key, the bottom of the swing's arc, where the Catmull-Rom
  tangent keeps only part of the toe's motion. The bat's middle moved 4–8 m per clip second there, against 30–47 either
  side. At the legacy clip rate the bat met the ball at a median 7.9 m/s and then sped up behind it.
- **Change.** The clip plays along the path its bat's middle takes (sampled every 0.5 ms of clip time). The speed
  grows from a quarter of the stroke's contact speed to all of it at contact (22 m/s per unit of `ShotModel` power,
  16–25 m/s), then falls away to rest by the end of the follow-through. An early shot holds the bat up first; a late one
  starts faster, then cuts its backswing short. The poses, their order, the aim and the contact time are unchanged.
- **Measured** at the exact contact time (BatContact's central difference, 0.01 ms), never a rendered frame's: the bat
  at contact, human eligible hits, median 8.4 m/s (P3B) → 20.1 m/s; along the face's normal 8.7 → 18.1 m/s.

### P3C-2: contact faces (`Animations.js`: `PHYSICAL_CLIPS`)

- A clean hit in physical mode plays `shot_punchPhys`, `shot_loftedPhys`, `shot_stepOutPhys`, `shot_cutPhys` or
  `shot_sweepPhys`: the legacy stroke with its contact key's face re-authored (and, for the cut, a key either side).
  Edges, misses, blocks and leaves keep the legacy clips. Legacy clips are bit-identical.
- The face is checked against the normal a frictionless impact needs to send the ball along the stroke's intended line
  (`ShotModel.SHOTS`), for both the model bat and the built-in one. Nothing steers the ball toward legacy's launch.

| Shot | Face error p50 | Launch dir / elev (mean) | Intended |
|---|---|---|---|
| Lofted drive | 4.1° | −0.2 / 31.8 | 0 / 33 |
| Sweep | 4.4° | −89.3 / 2.9 | −95 / 3 |
| Punch | 2.0° | 26.1 / −1.1 | 25 / −2 |
| Cut | 7.0° | 93.4 / −1.4 | 95 / 0 |
| Straight drive (unchanged) | 4.0° | 5.8 / 4.1 | 0 / −1 |
| Cover drive (unchanged) | 15.5° | 73.2 / 3.6 | 52 / −1 |
| Flick (unchanged) | 43.2° | −108.5 / 4.2 | −38 / 0 |
| Pull (unchanged) | 24.7° | −30.4 / −11.8 | −78 / 5 |
| Hook (unchanged) | 48.4° | −29.7 / −11.8 | −118 / 27 |

### P3C-3: front pad first

Unchanged: a contact that meets the front pad first keeps the legacy launch, and footwork is not touched.

| Shot | Human: front pad first of clean hits | AI |
|---|---|---|
| Flick | 68.5 % (183 of 267) | 55.8 % |
| Punch | 49.6 % (124 of 250) | 43.2 % |
| Straight drive | 32.3 % (106 of 328) | 30.3 % |
| Lofted drive | 25.8 % (143 of 555) | 17.9 % |
| Cut | 25.0 % (10 of 40) | 9.2 % |
| Pull | 22.2 % (12 of 54) | 4.4 % |
| Cover drive | 17.0 % (39 of 230) | 0.0 % |
| Sweep | 5.0 % (13 of 260) | 0.0 % |
| Hook | 0.0 % (0 of 20) | 0.0 % |
| All | 31.4 % (630 of 2004) | 27.8 % (2572 of 9259) |

### P3C-4: re-contacts

- **Mechanism A (fixed).** The calibrated aim comes on and goes off as a Gaussian in clip time. The re-timed clip
  rushes through the poses either side of contact (4–6 clip seconds a second), so the aim left the bat within a few
  milliseconds; the bat, going back to its unaimed path, reached 2.5–3 times its contact speed (cut 19.6 → 56 m/s,
  punch 18 → 44 m/s at +10 ms) and caught the ball 8–16 ms later.
  - `Motion.retimedAimTime`: the aim's clock is the clip time the legacy swing of the same length would show, counted
    from the end of the hold (at contact both clocks read the contact key). `SwingAim.aimBat` uses it for the Gaussian
    only; the feet and body windows stay on the poses. BatSweep and the view (MatchView → PlayerModel.play) pass it.
  - After contact the aimed bat now slows (cut 19.4 → 15.3 m/s over 30 ms, punch 17.8 → 15.1).
- **Still turned back (the gate's fallback, as before).**
  - B, still touching: a ball met on the toe's bevel (0.75–0.79 m down the blade), whose normal is 19–23° off the
    face. The ball leaves along that normal while the face, faster along its own, keeps pushing it (overlap to 4.6 mm,
    clear by 8 ms).
  - D, met again: a low ball met near the toe with the toe held 12 mm off the turf until contact
    (`BatSweep.fitAndPlace`, as drawn). Released, the swing's upward motion returns (about +7 m/s in 1–2 ms) and the
    face catches a ball that left it 1–4 m/s faster along the normal, 1–35 ms later.
  - C (`{faces:false}` only): the legacy cut's face points down, so the ball goes down along the swing and the blade's
    edge catches it. The cut's own face removes it.
- **Later interactions.** Every eligible launch was searched on from 80 to 600 ms after contact (the true gap, no
  broad phase): no bat or pad contact in any configuration; the closest approach was 539 mm.

| Re-contacts (of launched) | P3B | P3C-1 | P3C-2 | P3C-4 |
|---|---|---|---|---|
| Human | 301 / 1238 (24.3 %) | 28 / 1248 (2.2 %) | 12 / 1313 (0.91 %) | 6 / 1314 (0.46 %) |
| AI | 2197 / 6809 (32.3 %) | 708 / 6596 (10.7 %) | 56 / 6177 (0.91 %) | 37 / 6327 (0.58 %) |

(P3C-1 is measured with P3C-4's clock; the AI sets are not paired once launches differ.)

### P3C-5: the clip sampler

- A spline clip's sample built a flat vector and about 30 arrays per call (3.3 KB), about 40 % of `plan()`'s
  allocation (BatSweep samples a stroke about 220 times a shot). It now writes into a `Float64Array` per clip and into
  arrays of the pose's own, kept while the pose still holds them.
- Identical values: 53,967 samples into fresh poses and 60,000 shuffled samples into one reused pose, every clip.
- Sampler 3,269 → 522 bytes a call (the rest is `copyPose` before the first key and after the last), 1.39 → 1.10 µs;
  `plan()` 1,790 → 1,146 KB per searched swing (median), 1.52 → 1.48 ms. `aimBat` is now the largest allocator
  (about 39 % of what is left: iterators and spreads in its feet and body windows).

### Results (`cleanHit.mjs`, full sets, Node v24.19.0)

Human: the P0 grid, the same 7020 balls in every run (paired up to the launch; only boundaries score, as no run is
pressed). AI: the three P0 match sets, 17,703 balls (not paired after the first physical launch).

| Runs per ball (boundary %) | Legacy | P3B | P3C-1 | P3C | P3C, built-in bat |
|---|---|---|---|---|---|
| Human | 0.447 (10.2) | 0.281 (6.4) | 0.434 (10.5) | 0.575 (12.7) | 0.573 (12.8) |
| AI | 1.106 (13.3) | 0.849 (11.0) | 1.287 (18.9) | 1.175 (14.4) | 1.115 (14.2) |

| P3C, human, by | Runs/ball L → P | Boundary % L → P | Launch mean / median / p95 (hits) L → P | Eligible of clean | Bat at contact p50 |
|---|---|---|---|---|---|
| Perfect | 1.196 → 1.139 | 26.8 → 24.8 | 22.2 / 26.2 / 35.0 → 23.4 / 28.0 / 35.8 | 63.5 % | 19.8 m/s |
| Good | 0.383 → 0.729 | 9.6 → 16.0 | 17.5 / 20.7 / 29.1 → 20.2 / 22.7 / 35.2 | 62.5 % | 19.9 m/s |
| Early | 0.000 → 0.411 | 0.0 → 9.3 | 12.7 / 14.8 / 20.4 → 17.0 / 16.3 / 33.3 | 74.8 % | 17.9 m/s |
| Late | 0.000 → 0.322 | 0.0 → 7.8 | 12.7 / 14.8 / 20.4 → 15.9 / 15.4 / 32.6 | 49.5 % | 21.3 m/s |
| Pace | 0.283 → 0.521 | 6.7 → 11.1 | 17.7 / 18.7 / 33.2 → 20.6 / 21.7 / 36.1 | 63.2 % | 19.9 m/s |
| Spin | 0.610 → 0.630 | 13.7 → 14.2 | 18.8 / 20.2 / 33.3 → 20.6 / 24.9 / 33.9 | 62.8 % | 19.9 m/s |

- **Where the extra runs come from.** Lofted drive +0.65 runs/ball (97.8 % of its physical launches reach the boundary,
  at a median 34.0 m/s), cover drive +0.48, flick +0.33, punch +0.30; the sweep −0.58, pull −0.16 and hook −0.12. By
  timing: good, early and late hits keep their speed (the re-timed bat meets every clean hit at its contact speed),
  while legacy weakens them.
- **Direction.** The physical swing goes where the stroke means to go, not where the stick points. Legacy follows the
  stick, which sends the human grid's sweeps fine (−143°, into a gap) and its flicks, pulls and hooks elsewhere; the
  physical sweep goes square (−89°) to the square-leg fielder.
- **Fallback reasons (P3C, human / AI, clean outcomes).** Eligible 1262 / 6144; front pad first 630 / 2572; pad after
  impact 46 / 146; toe 39 / 223; back pad first 10 / 59; bat re-contact 6 / 37; unreachable aim 3 / 33; off contact time
  1 / 27; edge zones 6 / 13; no contact 0 / 3; bat-pad tie 1 / 2.

### Checks

- Tests: 313/313 on Node 24 and Node 20.
- P0 fingerprints: 7/7 the same.
- `comparePoses.mjs` against e118165 (the clips it has): legacy 252/252 identical (49.9 M values), shadow 26/26,
  sync 26/26.
- 30 / 60 / 144 Hz: headless, the same decision for 312 of 312 balls (model bat; built-in 311 at 30 Hz), launch within
  0.017 m/s; live, 26 balls each, identical outcomes, RNG, runs, decisions and launches, drawn against sim bat 0 mm at
  the frame nearest contact, no console errors.
- Looked at in the running game (frames −40, 0, +30, +100 ms, before and after P3C-4): the punch no longer snaps its
  bat up after contact; straight drive, step-out and sweep are unchanged to the eye.

### Cost

`plan()` 1.48 ms median per shot (1,146 KB per searched swing); `warm()` about 0.13 s once.

### Tools

| Script | What it does |
|---|---|
| `cleanHit.mjs` | Legacy against physical on the same balls: outcomes, launches, the contact (bat velocity, face, zone), fallbacks, re-contact kinds and later interactions, by shot, pace or spin and timing; 30 / 60 / 144 Hz (`--quick`, `--no-cpu`, `--launcher '{...}'`, `--out`) |
| `physicalLive.mjs` | Each decision records the clip the sim chose and the clip drawn |

Launcher options for comparisons: `{retime:false, faces:false}` (P3B), `{faces:false}` (re-timed legacy clips),
`{shape:'builtin'}`.

### Known limits and open items

1. **Scoring is now above legacy** (human +29 %, AI +6 %), where P3B was below it. Mostly timing: good, early and late
   clean hits keep their speed. A timing-dependent contact (an early shot meets the ball past the bat's fastest point, a
   late one before it) would address it; it changes the physical swing, so it needs approval.
2. **The stick is ignored.** The physical face follows the stroke, not the stick's direction.
3. **Faces not re-authored:** cover drive (15.5°), flick (43.2°), pull (24.7°), hook (48.4°).
4. **Low balls near the toe** re-contact (D) or stay in touch (B) and fall back: 6 human, 37 AI. Options: a bat
   recoil in the follow-through, a toe clamp that lets go smoothly, or an aim that keeps the toe off the turf.
5. **Frictionless impact.** Cross-bat shots need open faces; friction is the principled alternative (a formula change).
6. **The front pad in line:** 31 % of human clean hits (flick 69 %, punch 50 %) keep the legacy launch.
7. **Lofted and sweep launches are hot:** lofted mean 34.1 m/s (legacy 27.8), sweep 29.6 (legacy 21.9).
8. The physical-mode clips and the re-timing are physical-only; using them in legacy would need approval.

## P3D: D0 measurement tooling, D1 contact-intent plumbing, D2 aimed speed, D3 stick direction

Approved on 2027-01-01: D0 and D1, which change nothing in the game, then D2 (aimed speed) and D3 (the stick's
direction), which change only the experimental physical mode (`?batcontact=physical`). D3 awaits review. The faces
phase and D4 to D6 have not been started and need review first. The decisions from the P3D review that the later
steps must follow:

- **Cross-bat timing direction.** Pull and hook take the direction the swing itself gives. Met early, the bat is
  further round its arc and the ball goes finer. This is the opposite of legacy, and it is intentional: legacy's
  direction is not forced.
- **Best-contact anchor.** Each shot's best contact is calibrated to legacy's perfect-timing median launch for that
  shot. It is a target for the best contact only. Legacy's launch outcomes are not copied, and no physical launch is
  steered.
- **Out of scope for now:** batter skill or shot suitability changing the physical bat speed, power-button speed
  changes, and extra execution noise.
- **Lofted drive:** the reachable ±50° at first, with no extra contact poses for inside-out or across-the-line shots.
  Stick ranges it cannot reach are reported.
- **Deferred:** BatImpact's friction model is unchanged; no spin and no Magnus effect.

### D0: tools (`scripts/verify/`, no game change)

| Script | What it does |
|---|---|
| `lib/measure.mjs` | Shared statistics: quantiles, Spearman, least-squares slope, histograms, seeded bootstrap intervals (paired and unpaired). `targetNormal`: the face normal a wanted launch needs, using the launch speed the frictionless impact itself predicts (P3C assumed a fixed 25 m/s) |
| `cleanHit.mjs` | Now one physical pass per bat (`--shapes model,builtin`), the human grid with the game's assisted running (`--running assist`), launch histograms and quantiles by timing class, 95 % intervals for runs and boundaries, and direction and elevation errors (median, p90) against the intended launch and against the stick. The model bat's report reproduces the P3C script exactly |
| `timingSweep.mjs` | Every attacking shot on the same balls across a dense timing grid (−0.15 to 0.15 s), compared with the same ball played on time: by timing class, shot and error, with the fallback reasons |
| `stickSweep.mjs` | The stick moved across each shot's range with the ball, the timing and the legacy outcome held (checked per group): slope, monotonicity, coverage, error, and the reachable stick directions |
| `decisionDump.mjs` | Every decision `PhysicalLaunch.plan` makes on the seeded grids, with each ball's record, one JSON line each. `--compare a b` exits 1 on any difference |
| `battingBaseline.userBall` | `assistRunning` option: the human grid with AI running instead of boundaries only |

### D0: P3C baseline under the new tools (full sets, Node v24.19.0)

| Set | Bat | Runs/ball L → P | P − L [95 %] | P / L [95 %] | Boundary % L → P |
|---|---|---|---|---|---|
| Human, boundaries only | model | 0.447 → 0.575 | 0.128 [0.100, 0.157] | 1.288 [1.218, 1.363] | 10.2 → 12.7 |
| Human, boundaries only | built-in | 0.447 → 0.573 | 0.126 [0.099, 0.156] | 1.283 [1.214, 1.359] | 10.2 → 12.8 |
| Human, AI running | model | 0.628 → 0.751 | 0.123 [0.098, 0.148] | 1.196 [1.152, 1.240] | 10.2 → 12.6 |
| AI | model | 1.106 → 1.175 | 0.069 [0.039, 0.100] | 1.063 [1.035, 1.092] | 13.3 → 14.4 |
| AI | built-in | 1.106 → 1.115 | 0.009 [−0.023, 0.039] | 1.008 [0.979, 1.036] | 13.3 → 14.2 |

- **Timing** (timing sweep, model bat): launch speed as a share of on-time is 1.00 for good hits (legacy 0.79), 0.94
  early (0.54) and 1.06 late (0.53). Physically, a mistimed clean hit keeps its speed. The aimed-speed fix (D2) and the
  timing model (D5) are meant to address this.
- **Stick:** the physical launch direction does not move with the stick for any shot (slope 0.00, span 0.0°). Legacy
  follows the stick exactly (slope 1.00).
- The target normal from the predicted speed gives a face error p50 of 4.48° (model bat, human grid). P3C's 25 m/s
  measure gave 4.71°.

### D1: the contact intent (`ContactIntent.js`), plumbing only

A contact intent says how the physical swing is to meet the ball. It is fixed before the swing is planned, so
everything after it stays physical (the re-timing, the aim, BatContact, BatImpact). Its fields are optional, and zero
or absent means P3C's behaviour:

| Field | Reaches | What it does |
|---|---|---|
| `phase` (s, ±0.05) | `SwingTiming.planTiming` (`R.phase`); `ContactAim.planAim` / `BatSweep.solveAim` (`ct`, `at`) | The stroke's contact key is reached `phase` before the sim's contact. Above 0, the ball is met past the key; below 0, short of it. The sim's contact time is unchanged, and the aim is at full strength at contact. It applies only to re-timed swings |
| `speed` (m/s, 1 to 45) | `planTiming` | D1: the bat's middle speed at the key, instead of the stroke's own (22 × power). D2 changed this to the aimed middle's speed at contact (see D2 below) |
| `yaw` (rad, ±π/3), `pivot` ([x, z]) | `SwingAim.yawBat` in `aimBat`; `BatSweep.reachSphere`; `MatchView.aimStrikerShot` | The swing turned about a vertical axis, positive towards the off side, faded in and out with the aim. The view draws the same aim |
| `twist` (rad, ±π/3) | `planAim` (`twist0`) | The face angle that the calibrated aim's correction starts from |

- `PhysicalLaunch({ intent })` takes a function `(sim, P) → intent`. When an intent asks for nothing (none, `{}`, or
  all zeros), the decision is P3C's bit for bit and has no `intent` key. An invalid intent is turned away with
  `bad intent: …`: the view aims the shot itself and the legacy launch stands.
- In D1 nothing in the game made an intent, and MatchView built its launcher without one. Since D2, physical mode's
  launcher has one (`GAME_INTENT`, below); legacy, shadow and sync modes still build no launcher.
- At small values the plumbing works end to end, tested on one straight drive:

  | Intent | Launch change |
  |---|---|
  | `phase` +4 ms | elevation 3.2° → 11.8° |
  | `phase` −4 ms | elevation 3.2° → −4.8° |
  | `yaw` +0.05 rad | direction 6.3° → 11.7° |
  | `speed` 18 m/s | launch speed 30.6 → 28.2 m/s |

  In every case the contact stays within the gate. These figures show the plumbing works; they are not a calibration.
  (They use D1's meaning of `speed`.)

### Checks (D1)

- Tests: 334/334 on Node 24 (v24.19.0) and Node 20 (v20.18.2). This includes `tests/contactIntent.test.js` (14 tests)
  and `tests/p3cEquivalence.test.js`, which hashes every decision and record on a seeded grid against a fixture
  written from the P3C code. It checks this both with no intent and with intents that ask for nothing. The check is
  exact on the machine that wrote the fixture and rounded to 1e-6 elsewhere (see "Across machines" below).
- P0 fingerprints: 7/7 the same.
- `decisionDump.mjs --compare` against dumps written from the P3C code: 99,958 lines (full grids, both bats), 11,312
  (P3B launcher) and 11,079 (P3C-1 launcher). All three files are byte-identical.
- `comparePoses.mjs`, P3C (bf40980) against D1. All identical:
  - legacy: 282/282 comparisons, 66,429,030 values. That is the 252 compared in earlier phases, plus 30 for the five
    physical-mode clips (P3C-2), which the older base builds did not have;
  - both sides `?batcontact=shadow`, live: 26/26 comparisons, 7,190,718 values;
  - both sides `?batcontact=sync`, live: 26/26 comparisons, 7,190,718 values;
  - both sides `?batcontact=physical`, live: 26/26 comparisons, 6,951,194 values.
- Legacy is still the default (`contactMode('')`). D1 adds no query flag, control, UI or default.

**Across machines.** The first D1 deploy failed on its tests. The fixture's exact hashes were written on arm64 macOS,
and the deploy runs its tests on x64 Linux, where V8's transcendental Math functions (sin, cos, tan, exp, log, pow,
atan2, acos, asin, atan) differ in their last bits; hypot, sqrt and cbrt do not. So the physical launch's numbers
differ there too, by up to 1.03e-10 (the launch velocity, m/s). Every discrete result (reason, eligibility, zone,
order, steps) is the same, and the records, rounded to 1e-6, are identical. The fix:

- The fixture now holds two hashes per item: exact, checked only on the platform that wrote it (`exactOn`:
  darwin-arm64), and every number rounded to 1e-6, checked everywhere.
- Both were written again from the P3C source (bf40980). The exact hashes are unchanged.
- Measured in a linux/amd64 Docker container with Node v20.20.2:
  - P3C and D1 give byte-identical quick decision dumps (11,165 lines);
  - the rounded fixture check passes for both;
  - the suite passes except the contact-search timing test, at 8.02 ms against its 8 ms limit under emulation. It
    passes natively, as on every earlier deploy.

The P0 fingerprints were never affected: their records are rounded before hashing.

### D2: the aimed speed (`PhysicalLaunch.plan`, `ContactIntent.nominalSpeedIntent`)

Approved and done on 2027-01-01. D2 changes only physical mode's swing speed. Legacy stays the default, and nothing
outside `?batcontact=physical` changes.

**What the speed intent is.** `speed` (m/s, at the player's size) is the speed of the bat's middle at the sim's
contact time, on the swing as drawn:
- The middle is `BatGeometry.SWEET`, 0.62 m down the blade from the top of the handle. It is the point the re-timing
  follows.
- The swing as drawn is the re-timed clip plus the aim that brings the middle to the ball, with the aim's face twist
  and fade. It is the same swing BatContact searches and the view draws.

P3C's re-timing plans the speed of the un-aimed middle at the contact key. The aim then changes it. Its fade and its
reach fit move with clip time, so the change is roughly a fixed share of the speed: early hits came out slower and
late ones faster (effect E7 in the plan). Measured on P3C's swing, human grid, model bat, aimed middle ÷ the stroke's
own speed at contact (p10 / p50 / p90):

| Timing | Early | Good | Perfect | Late |
|---|---|---|---|---|
| P3C | 0.820 / 0.886 / 0.992 | 0.843 / 0.950 / 1.153 | 0.910 / 0.986 / 1.203 | 0.849 / 1.059 / 1.203 |

**The formula.** S₀ is the speed asked for (m/s). t_c is the sim's contact time (s). m(t) is the aimed middle's
position (m, delivery frame).

1. Re-time for S₀ (`planTiming(…, { speed: S₀ })`, root units per second V = S₀ / scale) and aim (`planAim`).
2. Measure a₁ = |m(t_c + h) − m(t_c − h)| / 2h, with h = 1e-5 s (`SPEED_FIT.h`, BatContact's own step for the bat's
   velocity at contact). This is `PhysicalLaunch.middleSpeed`.
3. If the swing is time-limited (`R.vc > R.V`), keep it. The ball is met so late that even the slowest swing the time
   allows is faster than S₀ (P3C's late swing). Reason: `time`.
4. Otherwise re-time once for S₁ = clamp(S₀² / a₁, 1, 45) m/s (`INTENT_LIMITS.speed`, from D1), aim again, and
   measure a₂ the same way. If the aim's change is a share k of the speed (a = k·S), then a₂ = k·S₀/k = S₀.
5. Keep the second swing unless a₂ is further from S₀ than a₁, or the second swing can't be aimed; then keep the
   first. This matters for a few cuts and flicks, where the aim's change is not a share of the speed: one cut went
   from 0.56 × S₀ to 1.77 × S₀ after the rescale.
6. The speed counts as reached when |aimed / S₀ − 1| ≤ 1 % (`SPEED_FIT.tol`: the re-timing's own stated accuracy,
   `RETIME.step`). Otherwise the reason is one of:
   - `limit`: S₁ was clamped;
   - `time`: the swing kept is time-limited;
   - `residual`: still more than 1 % off;
   - `no aim`: the second swing couldn't be aimed.

`decision.speed` records `{ requested, aimed0, planned, aimed, reached, why }`. No calibration variable was added:
- h and tol are existing values named in one place;
- tol only labels a speed reached or not and changes no swing;
- the speed asked in the game is P3C's own.

Caps are unchanged: BatImpact still turns a launch over 45 m/s back to legacy (`impact: too fast`).

**The game's intent.** `GAME_INTENT` (`nominalSpeedIntent`) asks every clean or edged hit of a re-timed stroke for its
stroke's own speed: 22 × the shot's power (straight drive 20.24, lofted 25.08, sweep 16.28 m/s …). That is the speed P3C
plans for. It sets no phase, turn, pivot or twist. A miss, a leave or a block asks for nothing. MatchView builds its
launcher with it only in physical mode.

**Results** (full sets, Node v24.19.0; P3C is `--intent none` with the D2 code, and the tools reproduce D0's numbers
exactly):

Outcomes, legacy → physical. Human is paired; AI is unpaired. Intervals are 95 %:

| Set | Bat | Runs/ball legacy | P3C | D2 | D2 − legacy [95 %] | D2 / legacy [95 %] | Boundary % legacy / P3C / D2 |
|---|---|---|---|---|---|---|---|
| Human, boundaries only | model | 0.447 | 0.575 | 0.617 | 0.170 [0.141, 0.199] | 1.380 [1.309, 1.460] | 10.2 / 12.7 / 13.1 |
| Human, boundaries only | built-in | 0.447 | 0.573 | 0.601 | 0.154 [0.125, 0.183] | 1.345 [1.274, 1.423] | 10.2 / 12.8 / 12.9 |
| Human, AI running | model | 0.628 | 0.751 | 0.795 | 0.168 [0.142, 0.194] | 1.267 [1.223, 1.313] | 10.2 / 12.6 / 13.1 |
| Human, AI running | built-in | 0.628 | 0.734 | 0.761 | 0.133 [0.107, 0.159] | 1.211 [1.167, 1.256] | 10.2 / 12.8 / 12.9 |
| AI | model | 1.106 | 1.175 | 1.247 | 0.141 [0.109, 0.175] | 1.128 [1.097, 1.160] | 13.3 / 14.4 / 16.4 |
| AI | built-in | 1.106 | 1.115 | 1.260 | 0.154 [0.120, 0.186] | 1.139 [1.107, 1.171] | 13.3 / 14.2 / 17.7 |

Physical scoring rises. As agreed, no run rate or boundary share is forced towards legacy.

Speeds at contact on eligible physical hits, P3C → D2 (m/s). "÷ own" is the aimed middle over the stroke's own speed,
p10 / p50 / p90. "At found" is the middle at the contact BatContact found, over the stroke's own speed, D2 only.
"Contact" is the bat's speed at the contact point. "Relative" is the ball's speed against the bat there:

| Bat | Set | Timing | ÷ own P3C | ÷ own D2 | At found D2 | Contact p50 | Relative p50 | Launch p50 | Elevation p50 (°) | Direction p50 (°) |
|---|---|---|---|---|---|---|---|---|---|---|
| model | human | early | 0.820 / 0.886 / 0.992 | 1.000 / 1.000 / 1.000 | 0.999 / 1.002 / 1.004 | 18.7 → 20.8 | 40.0 → 42.5 | 27.8 → 30.6 | 4.8 → 4.5 | 1.0 → 0.9 |
| model | human | good | 0.843 / 0.950 / 1.153 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.004 | 20.6 → 20.7 | 40.2 → 42.3 | 30.6 → 30.9 | 4.0 → 4.0 | 1.0 → 1.0 |
| model | human | perfect | 0.910 / 0.986 / 1.203 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.003 | 20.0 → 20.4 | 40.9 → 42.1 | 30.2 → 30.9 | 3.4 → 3.4 | 1.4 → 1.3 |
| model | human | late | 0.849 / 1.059 / 1.203 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.003 | 21.3 → 20.2 | 39.3 → 38.3 | 31.1 → 29.7 | 3.1 → 3.2 | 2.8 → 2.5 |
| model | AI | early | 0.736 / 0.870 / 0.992 | 1.000 / 1.000 / 1.000 | 0.999 / 1.003 / 1.004 | 18.0 → 20.7 | 43.8 → 47.4 | 28.7 → 30.9 | 4.3 → 3.9 | 3.7 → 5.0 |
| model | AI | good | 0.801 / 0.986 / 1.078 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.003 | 19.2 → 20.6 | 44.5 → 46.6 | 29.8 → 30.5 | 2.3 → 2.5 | 5.8 → 5.7 |
| model | AI | perfect | 0.787 / 0.990 / 1.034 | 1.000 / 1.000 / 1.000 | 1.000 / 1.000 / 1.003 | 19.5 → 20.3 | 44.6 → 45.5 | 29.5 → 30.2 | 1.6 → 1.9 | 6.6 → 6.7 |
| model | AI | late | 0.840 / 0.997 / 1.082 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.002 | 20.9 → 20.3 | 46.8 → 47.5 | 30.9 → 31.0 | 1.6 → 2.0 | 5.0 → 6.1 |
| built-in | human | early | 0.832 / 0.890 / 0.992 | 1.000 / 1.000 / 1.000 | 0.999 / 1.003 / 1.005 | 18.8 → 20.8 | 39.8 → 42.2 | 27.9 → 30.4 | 3.7 → 3.4 | 1.6 → 1.6 |
| built-in | human | good | 0.851 / 0.954 / 1.153 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.004 | 20.2 → 20.7 | 40.1 → 42.1 | 30.6 → 30.8 | 3.0 → 2.9 | 1.6 → 1.6 |
| built-in | human | perfect | 0.917 / 0.990 / 1.203 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.003 | 20.3 → 20.4 | 41.1 → 42.0 | 30.4 → 30.9 | 2.7 → 2.8 | 1.6 → 1.6 |
| built-in | human | late | 0.841 / 1.068 / 1.203 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.003 | 21.1 → 20.3 | 39.6 → 38.5 | 31.0 → 29.7 | 2.2 → 2.5 | 2.9 → 2.7 |
| built-in | AI | early | 0.727 / 0.877 / 0.992 | 1.000 / 1.000 / 1.000 | 0.999 / 1.003 / 1.004 | 18.0 → 20.8 | 43.9 → 47.4 | 28.8 → 31.0 | 3.2 → 2.8 | 4.1 → 4.6 |
| built-in | AI | good | 0.803 / 0.986 / 1.078 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.004 | 19.0 → 20.6 | 44.3 → 46.1 | 29.5 → 30.6 | 1.7 → 1.9 | 6.2 → 5.8 |
| built-in | AI | perfect | 0.843 / 0.991 / 1.057 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.003 | 19.6 → 20.3 | 44.5 → 45.2 | 29.5 → 30.1 | 1.2 → 1.2 | 6.5 → 6.6 |
| built-in | AI | late | 0.838 / 1.009 / 1.082 | 1.000 / 1.000 / 1.000 | 0.999 / 1.000 / 1.002 | 21.1 → 20.3 | 47.8 → 47.3 | 31.5 → 31.1 | 1.3 → 1.5 | 5.6 → 6.1 |

By shot, human, model bat, eligible hits. Aimed middle p50 and launch p50 for early / perfect / late, P3C → D2 (m/s).
The built-in bat and the AI show the same pattern (`cleanHit.mjs`):

| Shot | Own speed | Middle P3C | Middle D2 | Launch P3C | Launch D2 |
|---|---|---|---|---|---|
| lofted | 25.1 | 23.0 / 24.1 / 21.3 | 25.1 / 25.1 / 25.1 | 33.2 / 34.5 / 32.6 | 35.8 / 35.7 / 35.6 |
| straightDrive | 20.2 | 17.3 / 19.7 / 21.8 | 20.2 / 20.2 / 20.2 | 26.4 / 28.9 / 31.5 | 29.7 / 29.7 / 29.8 |
| coverDrive | 20.2 | 18.4 / 19.7 / 22.1 | 20.2 / 20.2 / 20.2 | 27.4 / 29.6 / 31.3 | 29.4 / 29.3 / 29.3 |
| flick | 18.5 | 14.8 / 18.6 / 19.9 | 18.5 / 18.5 / 18.5 | 31.6 / 33.1 / 35.8 | 34.4 / 33.5 / 34.7 |
| punch | 17.6 | 14.8 / 17.6 / 17.6 | 17.6 / 17.6 / 17.6 | 23.5 / 27.0 / 26.9 | 26.5 / 27.1 / 27.2 |
| sweep | 16.3 | 15.0 / 19.6 / 19.6 | 16.3 / 16.3 / 16.3 | 26.4 / 29.7 / 29.7 | 27.0 / 27.4 / 26.6 |
| cut | 19.4 | 16.1 / 19.1 / 19.1 | 19.4 / 19.4 / 19.4 | 30.7 / 33.5 / 33.6 | 33.5 / 33.7 / 33.9 |
| pull | 21.1 | 21.0 / 21.0 / 21.0 | 21.1 / 21.1 / 21.1 | 29.4 / 29.4 / 29.4 | 29.6 / 29.7 / 29.6 |
| hook | 21.6 | 21.4 / 21.4 / 21.4 | 21.6 / 21.6 / 21.6 | 30.8 / 30.7 / 30.8 | 31.0 / 31.0 / 31.0 |

The aim had been speeding the sweep up by 20 % at contact. At its own speed it now launches slower (boundaries off
the physical sweep: 1.3 % → 0 %), and the lofted drive launches faster. Physically launched balls by shot, launch speed
median and boundary %, P3C → D2 (human, model):

| | lofted | sweep | straightDrive | coverDrive | punch | flick | pull | cut | hook |
|---|---|---|---|---|---|---|---|---|---|
| Speed median | 34.0 → 35.8 | 29.6 → 27.0 | 28.6 → 29.7 | 29.8 → 29.3 | 26.9 → 27.0 | 32.5 → 34.6 | 29.4 → 29.6 | 33.5 → 33.7 | 30.7 → 31.0 |
| Boundary % | 97.8 → 99.7 | 1.3 → 0.0 | 19.5 → 10.5 | 85.1 → 90.4 | 45.6 → 56.1 | 84.1 → 84.1 | 0.0 → 23.1 | 13.6 → 50.0 | 0.0 → 25.0 |

Timing (timing sweep, 9,300 balls per bat). Launch speed over the same ball played on time, and the aimed middle
over on time, P3C → D2:

| Bat | Early: launch / middle | Good | Perfect | Late: launch / middle |
|---|---|---|---|---|
| model | 0.94 / 0.90 → 1.00 / 1.00 | 1.00 / 0.98 → 1.00 / 1.00 | 1.00 → 1.00 | 1.06 / 1.09 → 1.00 / 1.00 |
| built-in | 0.93 / 0.90 → 1.00 / 1.00 | 1.00 / 0.98 → 1.00 / 1.00 | 1.00 → 1.00 | 1.05 / 1.07 → 1.00 / 1.00 |

A mistimed clean hit now leaves exactly as fast as the same ball met on time. Legacy gives 0.54 early and 0.53 late.
The aim no longer adds a timing effect, and the physical timing model is D5's job.

Human runs per ball by timing (paired, boundaries only, model bat), legacy / P3C / D2:
- perfect: 1.196 / 1.139 / 1.196;
- good: 0.383 / 0.729 / 0.781;
- early: 0.000 / 0.411 / 0.567;
- late: 0.000 / 0.322 / 0.294.

The stick sweep is unchanged: the physical launch direction still doesn't follow the stick (slope 0.00).

**The speed asked, from 1 to 45 m/s** (`speedSweep.mjs`): the human grid's attacking shots, 459 hits per speed, model
bat. The built-in bat is within 1 point:

| Asked (m/s) | Reached % | Not reached | Aimed p50 | Launch p10 / p50 / p90 (max) | Too fast (legacy launch) |
|---|---|---|---|---|---|
| own (16.3–25.1) | 100 | – | 20.2 | 26.8 / 30.5 / 35.8 (37.6) | 0 |
| 1 | 0 | time 459 | 5.8 | 12.1 / 16.4 / 24.6 (28.8) | 0 |
| 8 | 83.9 | time 74 | 8.0 | 15.4 / 18.1 / 26.7 (28.8) | 0 |
| 12, 16, 20, 24, 28 | 100 | – | = asked | 21.6, 25.9, 30.1, 34.3, 38.5 (p50; max 44.6 at 28) | 0 |
| 32 | 99.6 | limit 2 | 32.0 | 40.6 / 42.6 / 43.7 (44.6) | 23 |
| 38 | 90.8 | limit 42 | 38.0 | 43.2 / 44.1 / 44.1 (44.1) | 202 |
| 45 | 51.2 | limit 224 | 44.6 | 43.2 / 44.1 / 44.1 (44.1) | 203 |

- At every speed, the reached hits' aimed middle is within 1 % of the speed asked (`SPEED_FIT.tol`).
- Too slow to reach: no swing gets down to 1 m/s. The slowest is about 4–11 m/s, depending on how late the ball is
  met.
- Too slow late: 8 m/s is reached on only 18.8 % of late hits, against 87.5–100 % at other timings. 12 m/s is
  reached everywhere. Per shot, the lowest speed reached on the worst ball is 12 m/s, for late hits.
- Too fast: 45 m/s is reached on 14.1 % of early hits and 85.9 % of late ones, because the aim speeds late swings up.
  Per shot, the highest speed reached on the worst ball is 28 m/s (the late cut), otherwise 32–45.
- Past BatImpact's cap: above about 32 m/s the launch passes 45 m/s and falls back to legacy. No launch exceeds the
  cap.

**Not reached in the game** (`GAME_INTENT`, full sets):
- Human: 2,534 of 2,534 on each bat.
- AI: 9,151 of 9,158 (model) and 10,555 of 10,567 (built-in).
  - `time`: 4 and 7 balls, all played at least 0.15 s late. The slowest swing left is 1.01–1.26 × the stroke's speed.
  - `residual`: 3 and 5 balls. Cuts at 0.56–1.18 × and flicks at 0.98–0.99 ×. Two of the cuts kept the first swing.
- Reached hits are within 0.89 % of the speed asked (max).

**The contact found versus the contact aimed.** The speed is met at the sim's contact time. BatContact finds the
contact within `GATE.dtMs` of it, and there the middle's speed can differ:
- Reached hits on the human grid: 0.985–1.043 × the speed asked.
- AI: 0.987–1.131 ×. Pulls reach up to 1.10 ×, because the pull's middle gains about 4 m/s in the millisecond after
  contact; one flick reaches 1.13 ×. About 0.5–0.8 % of AI hits are more than 2 % over, and none are more than 2 %
  under.
- P3C's swing also has a velocity step of about 1 % at the contact instant, where the re-timing's two pieces meet.
  The central difference takes the mean of both sides.

**What changes, ball by ball.** Human grid, 7,020 balls per bat:
- Every one of the 2,534 planned hits has a new decision.
- The record up to the launch is legacy's on every ball: no outcome, shot or timing changes.
- The fallback reason changed on 10 balls per bat, all from the swing's new timing. 6 are newly turned back (bat
  re-contact or pad after impact), 1 (model) and 3 (built-in) are newly launched, and the rest moved between
  fallbacks. On the guard sweep it changed on 0 balls (model) and 1 (built-in).
- The AI matches play out differently once their launches differ: 15,493 balls (model) and 16,825 (built-in),
  against P3C's 16,667 and 18,018.

### Checks (D2)

- Tests: 347/347 on Node 24 (v24.19.0) and on Node 20 (v20.18.2).
  - `tests/aimedSpeed.test.js` (13 tests) covers the nominal speed in every timing class on both bats, measured again
    independently; the first swing being P3C's; the minimum (1 m/s, `time`); the maximum (45 m/s, `limit`, reached,
    too fast → legacy); unreachable (8 m/s late, `time`); 12–28 m/s reached with the launch rising; the first swing
    kept; every fallback with the game's intent; bad intents; the P3B swing ignoring the speed; a speed-free intent;
    and 30 / 60 / 144 Hz.
  - `tests/contactIntent.test.js` is updated for D2's meaning of `speed`. It also checks that MatchView builds exactly
    one launcher, with `GAME_INTENT`, only in physical mode, and that no other game file makes an intent.
- On linux/amd64 with Node v20.20.2 (the deploy's platform, in Docker):
  - the intent, equivalence, launch and D2 tests pass, 43/43;
  - the full suite passes 346/347. The one failure is the contact-search timing test under emulation, as in D1.
- P0 fingerprints: 7/7 the same.
- `tests/p3cEquivalence.test.js` passes against the unchanged P3C fixture, with no intent and with intents that ask
  for nothing.
- `decisionDump.mjs --intent none` is byte-identical to the dumps written from P3C's code: 99,958 lines, 11,312 (P3B
  launcher) and 11,079 (P3C-1 launcher). With `--intent none`, the D0 tools reproduce every D0 value: `cleanHit`
  11,444 values with each kind of running, `timingSweep` 4,874, `stickSweep` 1,339.
- `comparePoses.mjs`, D1 (18a3815) against D2:
  - legacy: 282/282 identical, 66,421,834 values;
  - both sides `?batcontact=shadow`, live: 26/26 identical;
  - both sides `?batcontact=sync`, live: 26/26 identical.

  The live match runs 7,183,522 values, against 7,190,718 in D1's session. Each run builds its match from the state the
  new build saves on its first boot, and both sides get the same state. The apply and play parts have the same
  59,238,312 values as before.
- Physical mode, both sides `?batcontact=physical`: 10/26 deliveries identical, as expected. The swing and the flight
  change from ball 2 onwards, and since the live match is one continuous match, the later deliveries differ too.
- 30 / 60 / 144 Hz with the game's intent, quick human grid: every reason, eligibility, outcome and speed result is the
  same.
  - Launch velocities agree to 1e-9 except on balls where the press or the guard's crease shuffle lands on a different
    frame, which moves the swing's start (−3.9 ms at 144 Hz). The largest difference is 0.012 m/s; P3C's own is
    0.033 m/s.
  - On 2 of these balls the measured speeds differ in the 6th digit. Both are still reached.
- Cost: `plan()` takes 1.04 ms p50 and 1.55 ms p95, against P3C's 0.93 and 1.44 (model bat). It runs once per shot,
  not per frame.
- Legacy is still the default (`contactMode('')`). D2 adds no query flag, control, UI or default.

### D3: the stick's direction (`StickAim.js`, `ContactIntent.stickTurn`, `PhysicalLaunch.plan`)

Done on 2027-01-01, awaiting review. D3 changes only physical mode: the launch now follows the stick. Before D3 the
physical plan never read the stick (`dirDeg`): every stick value gave the same physical launch (slope 0.00). Legacy
stays the default, and nothing outside `?batcontact=physical` changes.

**What the stick asks.** `stickTurn(sim)` = wrap(`dirDeg` − `SHOTS[shot].dir`), in degrees, + off side.
- `dirDeg` is the sim's direction as it always was: the stick's lean through the aim assist (`assistAim`), a centred
  stick's gap (`pickGap`), the AI's `pickGap`.
- There is a turn only for a clean hit on a re-timed stroke (one with a nominal speed).
- `gameIntent(sim)` is D2's `nominalSpeedIntent(sim)` plus `turn`, and only when the turn is not 0. With the stick at
  the shot's own direction it is D2's intent, key for key. `GAME_INTENT` is now `gameIntent`.
- The intent's new field `turn` is degrees within ±180 (`INTENT_LIMITS.turn`). It can't be combined with a `yaw`.

**How the swing is turned.** One lever, the yaw, about the hips. No twist, no new poses. D2's speed, the face
correction and each shot's swing and timing are unchanged.

1. Plan the swing without the turn, exactly as D2 (`PhysicalLaunch.pass`): its contact C₀ and launch direction D₀.
2. want = D₀ + turn.
3. Solve the yaw ψ on the impact law (`StickAim.solveStickYaw`, `BatImpact.batImpact`). At C₀, the bat's normal and
   velocity turn together about the vertical; the ball's velocity and the contact point don't.
   - Secant steps, starting at ψ = −(D(0) − want) (a gain of one). A step to a yaw where the law gives no launch (too
     fast, not approaching) is halved back towards the last one that did.
   - Tolerance 1e-4°, at most 12 steps, |ψ| ≤ `INTENT_LIMITS.yaw` (60°, D1's limit; no ±50° cap).
   - Deterministic, no RNG.
4. Plan again with the intent { D2's speed, yaw ψ, pivot }. The pivot is the clip's hips at the contact key
   (`StickAim.hipsAt`, root space). The swing as drawn is turned (`SwingAim.yawBat`). The launch is whatever that
   swing's own contact and impact give: nothing sets or corrects it.

The law's own gain is 1.3 to 2: a glancing contact behaves like a mirror. The launch does not depend on the pivot,
because the aim brings the turned bat's middle to the ball wherever it turns about.

Conventions (as BatImpact): delivery frame x + off side, y up, z towards the batter; direction = atan2(vₓ, −v_z) in
degrees, 0 straight back. + ψ turns root +x (towards the bowler) towards +z (off side), which is + direction.

**`decision.stick`** (only when a turn was asked):
- `turn`; `base`: the unturned swing's { eligible, why, dir, elev, speed };
- `D0`, `want`, `psi` (degrees), `pivot`, `predicted` (the law's direction at ψ), `steps`;
- `dir`: the turned swing's launch direction; `reached`: launched within 1° of `want` (`STICK_REACHED_DEG`, a report
  only);
- `why`: null, `limit` (ψ held at 60°, the swing still played), `no solve`, `no base contact` or `no base launch`.

`decision.ms` covers both passes.

**Fallbacks.** The unturned physical launch is never used for a turned hit.
- The turned swing fails the gate (front pad first, re-contact…): its own reason is the decision's `why`, and the
  ball takes the legacy launch.
- No solve, no base contact or no base launch: the decision's `why` is `stick: <reason>` when the unturned swing was
  eligible, and the ball takes the legacy launch.

**The RNG and `pickGap`.** `plan()` draws nothing from the RNG, with the stick held or centred. `pickGap` draws from
the sim's RNG, as before D3:
- a centred stick (|sx| < 0.2) on Easy and Normal, in `inputShot`;
- every AI shot, in its choice.

Both draws happen before the plan, and their number is unchanged; D3 only reads the `dirDeg` they set. So a centred
stick's turn is the gap `pickGap` drew, and the physical direction now depends on that draw, as legacy's always did.
On Hard there is no aim assist: a centred stick is the shot's own direction, turn 0, which is D2's swing.

**Tools.**
- `lib/measure.mjs`: `--intent d2` (D2's speed-only intent). `game`, the default, is now D3's.
- `stickSweep.mjs`: relative error, kept and gained, Δelev, Δspeed and ψ per shot; every 10° bin of `dirDeg`; and
  `--disc`, the whole stick disc (3 buttons × 7 sy × 9 sx).
- `cleanHit.mjs`: a section on the stick's turn for human and AI batting.
- `stickLive.mjs` (new): the drawn bat of turned shots in a live match (below).

**Relative and absolute error.** Relative error is |launch − want|: whether the ball turns as far as the stick asks
from where the unturned swing sends it. Absolute error is |launch − `dirDeg`|. It also contains the unturned swing's
own offset from the shot's direction (the anchor), which D3 does not correct. That offset is about 19 to 27° for the
cover drive, 58 to 72° for the flick, 48° for the pull and 89° for the hook. No per-shot yaw offsets are added for
it.

### Results (D3, full sets, Node v24.19.0)

**Stick sweep** (`stickSweep.mjs`): 7,290 human balls per bat in 810 groups (one ball, shot and timing; every stick
value). D2 was measured with the same tool, `--intent d2`. Model bat:

| Shot | Slope D2 → D3 | Abs. error p50 / p90 D2 → D3 | Rel. error p50 / p90 | Kept | Gained | \|Δelev\| p50 / p90 | \|Δspeed\| % p50 / p90 | \|ψ\| p50 / max | Launched across the stick D2 → D3 |
|---|---|---|---|---|---|---|---|---|---|
| straightDrive | 0.00 → 1.00 | 6.3 / 8.0 → 6.3 / 7.9 | 0.00 / 0.00 | 164/164 | 0/120 | 0.0 / 0.0 | 0.0 / 0.0 | 0.3 / 0.4 | 0.58 → 0.58 |
| coverDrive | 0.00 → 1.00 | 4.2 / 8.8 → 18.9 / 28.8 | 0.07 / 0.29 | 283/301 | 34/70 | 0.1 / 0.3 | 2.9 / 7.2 | 16.5 / 20.7 | 0.81 → 0.85 |
| flick | 0.00 → 1.00 | 52.2 / 56.2 → 69.6 / 70.8 | 0.19 / 2.96 | 112/119 | 40/322 | 0.2 / 0.3 | 1.4 / 1.9 | 14.3 / 30.0 | 0.27 → 0.34 |
| punch | 0.00 → 1.00 | 7.5 / 11.3 → 0.6 / 4.1 | 0.00 / 0.04 | 64/64 | 0/128 | 0.1 / 0.1 | 0.7 / 1.4 | 4.4 / 7.2 | 0.33 → 0.33 |
| cut | 0.00 → 1.00 | 23.2 / 24.3 → 4.5 / 4.5 | 0.00 / 0.00 | 7/7 | 0/63 | 0.4 / 0.4 | 3.5 / 3.7 | 14.3 / 21.6 | 0.10 → 0.10 |
| pull | 0.00 → 1.00 | 51.5 / 82.3 → 48.1 / 48.2 | 0.00 / 0.27 | 35/35 | 2/28 | 0.1 / 1.8 | 0.5 / 7.1 | 1.9 / 20.8 | 0.56 → 0.59 |
| hook | 0.00 → 1.00 | 91.9 / 100.3 → 88.7 / 88.7 | 0.00 / 0.02 | 54/54 | 0/0 | 0.2 / 0.5 | 0.7 / 1.8 | 3.1 / 7.1 | 1.00 → 1.00 |
| lofted | 0.00 → 1.00 | 45.3 / 64.9 → 2.0 / 3.1 | 0.01 / 0.11 | 511/594 | 139/324 | 2.1 / 5.1 | 2.1 / 6.5 | 27.1 / 48.4 | 0.65 → 0.71 |
| sweep | 0.00 → 1.00 | 30.8 / 50.4 → 5.3 / 8.6 | 0.06 / 0.89 | 951/1026 | 75/144 | 0.1 / 0.6 | 2.8 / 7.2 | 20.5 / 44.2 | 0.88 → 0.88 |

- The built-in bat gives the same picture. Slope 1.00, except flick 0.94 and cut 1.05. Relative error p90 is at most
  2.62°. Absolute error p50: lofted 45.1 → 2.2, sweep 30.9 → 5.9, punch 7.4 → 0.8, cut 22.6 → 3.9, cover drive
  4.2 → 19.2, flick 52.3 → 70.0.
- Kept: of the clean balls the unturned swing launched, the share the turned one still launches. Gained: of those it
  didn't, the share it now does. Where a turned swing is lost, it is to the gate: mostly front pad first and pad after
  impact (lofted, sweep), and unreachable aim (cover drive).
- No turn ended as `no solve` or `limit` in the sweep.
- Lofted shots stay reachable beyond ±50°, as measured. Every 10° bin the stick reaches from −70° to +80° is launched
  on 52 to 89 % of its clean balls (both bats). Its absolute error p50 is 1.2 to 2.4°, and |ψ| p50 runs from 1.3°
  (−10..0) to 41° (70..80).
- Sweep (model bat): every bin the stick reaches from −150° to −50° is launched on 72 to 98 %, with absolute error
  p50 4.0 to 6.1° and |ψ| p50 up to 39°.
- The tool prints every shot's 10° bins and the whole stick disc (`--disc`).

**Human grid and AI matches** (`cleanHit.mjs`, clean hits with a turn asked):

| Set, bat | Turned | Launched | Rel. error p50 / p90 | Abs. error p50 / p90 | Kept | Gained | \|ψ\| p50 / p90 (max) | Stick's own outcome |
|---|---|---|---|---|---|---|---|---|
| human, model | 1,985 | 1,363 | 0.01 / 1.26 | 4.46 / 50.24 | 1,197/1,250 | 166/735 | 17.0 / 41.1 (60.0) | limit 1 |
| human, built-in | 1,985 | 1,418 | 0.01 / 1.15 | 4.39 / 54.59 | 1,257/1,303 | 161/682 | 17.0 / 40.9 (60.0) | limit 1 |
| AI, model | 9,642 | 6,483 | 0.00 / 0.24 | 6.69 / 70.77 | 6,195/6,491 | 288/3,151 | 6.3 / 20.8 (60.0) | no base contact 7, limit 1 |
| AI, built-in | 10,737 | 7,518 | 0.00 / 0.22 | 6.77 / 70.57 | 7,230/7,536 | 288/3,201 | 6.4 / 20.8 (50.8) | no base contact 10 |

- |Δelev| from the yaw: p50 0.1–0.2°, p90 0.7–2.0°. |Δspeed|: p50 1.5–1.6 %, p90 5.8–7.2 %.
- Before the backtracking step, 17 (model) and 15 (built-in) AI lofted drives ended as `no solve`: a turn of −47° to
  −55° whose first step went to a yaw the law refuses (too fast, over 45 m/s). They now solve, at about half that
  yaw. The human sets were not affected.

**Outcomes** (runs per ball, boundary %), legacy → D2 → D3:

| Set, bat | Runs/ball | Boundary % | Physical hits |
|---|---|---|---|
| human, model | 0.447 → 0.617 → 0.733 | 10.2 → 13.1 → 15.6 | 1,257 → 1,370 of 3,295 |
| human, built-in | 0.447 → 0.601 → 0.721 | 10.2 → 12.9 → 15.4 | 1,310 → 1,425 of 3,295 |
| AI, model | 1.106 → 1.247 → 1.350 | 13.3 → 16.4 → 18.7 | |
| AI, built-in | 1.106 → 1.260 → 1.319 | 13.3 → 17.7 → 18.6 | |

By shot (human, model), runs per ball legacy → D2 → D3:
- up: lofted 1.561 → 2.396 → 2.561, straight drive 0.230 → 0.244 → 0.378, flick 0.519 → 0.844 → 1.170, punch
  0.193 → 0.578 → 0.585, cut 0.059 → 0.096 → 0.178, pull 0.170 → 0.074 → 0.311, sweep 0.600 → 0.000 → 1.126;
- down: cover drive 0.793 → 1.348 → 0.659, hook 0.122 → 0.037 → 0.000.

The sweep now goes where the stick sends it, into the gaps, instead of into the keeper. The cover drive and the hook
turn from anchors that are already far from the shot's direction (see the absolute error above).

**What changes, ball by ball.** The human sets' records up to the launch are D2's on every ball (grid 7,020, guard
sweep 780, quick 30 / 144 Hz 312 each, both bats). In each AI match, the first ball whose record differs comes after
the first ball whose launch differs.

**Timing** (`timingSweep.mjs`, model, D2 → D3): the physical direction still doesn't move with timing (Δdir 0.0 in
every class). Eligible: perfect 58.6 → 64.2 %, good 57.7 → 62.8, early 71.4 → 70.9, late 42.9 → 53.2. Runs per ball:
perfect 1.317 → 1.530, good 0.828 → 0.964, early 0.584 → 0.663, late 0.315 → 0.453. `speedSweep.mjs` is the same as
D2's, apart from its timings.

**The drawn bat** (`stickLive.mjs`, a seeded live match, 60 fps). It covers 9 human turned shots on Hard: lofted
±50° and ±70°, the sweep's two extremes, the cover drive's and the flick's furthest turn. It also covers 120 balls of
AI batting on auto-play, with AI sweeps turned −41° to −54°. 100 turned balls in all, 71 launched; 912 frames near
contact; no console errors.
- The pose is turned exactly as solved: the swing's pose (`SwingAim.aimBat`) is the unturned one turned by ψ·g about
  the pivot moved by the aim's shift, to 4.5e-13 mm in every frame. g is the aim's ease, 0.99–1 at contact.
- The sim's own swing (BatSweep) is turned by ψ·g: fitted over the bat's axes and its handle, middle and toe, within
  0.0000° in every frame.
- The drawn bat is the sim's bat, 0 mm, in every frame with the guards off, and there it is turned by ψ·g within
  0.0000°. At the frame nearest contact (at most 6 ms away) with the guards off (72 balls), θ equals ψ·g and the
  drawn bat equals the sim's.
- On 4 of the 71 launched AI balls (a pull turned 0.6°, a pull, two cuts), the frame nearest contact falls 3.6 to
  4.5 ms from it with a guard weight of 0.07–0.39, and the body guard moves the drawn bat 11 to 151 mm. D2's build
  does the same in the same test, 2 of 45 launched (72 and 100 mm). At the contact itself both guards are off
  (P2's contact window).
- The grip's reach fit (`BatSweep.fitAndPlace`, the bat kept in the hands) and the toe kept above the ground then
  move the placed bat, as for every aimed swing. So the drawn bat's turn leaves up to 67 mm at the frame nearest
  contact against a pure turn about the pivot and shift (26 mm where neither swing needed a reach move). Lofted +70°:
  the unturned swing was pulled in 106.6 mm, the turned one not at all, which leaves 106.6 mm.
- The pivot is the clip's hips at the contact key. The drawn hips bone is 28 to 357 mm from it at contact, because
  the aim's body follow moves the body with the hands (the aim's shift of the bat is 59 to 660 mm).
- Screenshots from above and side-on at the frame nearest contact, for every human case and 8 large AI turns. They
  show the drawn bat, the same swing with the yaw taken out, both face normals, the pivot, the pivot plus the shift,
  and the drawn hips.

### Checks (D3)

- Tests: 358/358 on Node 24 (v24.19.0) and on Node 20 (v20.18.2).
  - `tests/stickAim.test.js` (new, 10 tests) covers:
    - the yaw's sense against `SwingAim.yawBat`;
    - the inverted law, on five real contacts: turns of ±5, 20 and 40° solved within 1e-4°, the right sign, the gain
      between 1 and 2.2;
    - the limit; no solve; the backtracking step on a real AI contact; determinism, with no `Math.random`;
    - the hips pivot; `stickTurn` and `gameIntent`;
    - zero turn giving D2's decision and record, bit for bit, on both bats;
    - the launch following the stick (within 3° of `want`, slope 0.9–1.1 per group);
    - a turned swing the gate refuses keeping the legacy ball;
    - the RNG state untouched by `plan()`, with the stick held or centred;
    - 30 / 60 / 144 Hz.
  - `tests/contactIntent.test.js`: the `turn` field.
  - `tests/aimedSpeed.test.js`: the three mechanical changes only ('game' in its helper is D2's
    `nominalSpeedIntent`; `GAME_INTENT` is checked to equal D2's intent for a stick at the shot's own direction). Every
    D2 expectation is unchanged.
- On linux/amd64 with Node v20.20.2 (the deploy's platform, in Docker):
  - the stick, intent, D2, equivalence, launch and impact tests pass, 62/62;
  - the full suite passed 356/358 on the first run and 358/358 on the second. The two failures were the emulated
    cost tests (the contact search, and `plan()`'s mean under 25 ms with every file running at once); the second
    passes on its own too.
- P0 fingerprints: 7/7 the same.
- `decisionDump.mjs`, byte-identical to the dumps written from D2's code (f9ca210):
  - `--intent none` (P3C): 99,958 lines;
  - `--intent d2` (D2 with no turn): 95,639 lines, including the 30 / 144 Hz quick grids and the AI matches;
  - the P3B launcher: 11,312 lines.
- `comparePoses.mjs`, D2 (f9ca210) against D3:
  - legacy: 282/282 identical, 66,421,834 values;
  - both sides `?batcontact=shadow`, live: 26/26 identical, 7,183,522 values;
  - both sides `?batcontact=sync`, live: 26/26 identical.
- Physical mode, both sides `?batcontact=physical`: 2/26 deliveries identical, as expected. The first two are
  blocks. Ball 2, a straight drive, is turned by the gap `pickGap` chose, and the one continuous match differs from
  there.
- 30 / 60 / 144 Hz, quick human grid (`cleanHit.mjs`, 312 balls): the same decisions for every ball on both bats. The
  launch differs by at most 0.038 m/s (model, 144 Hz; built-in 0.012), where the press or the crease shuffle lands on
  a different frame. D2 gives 0.012 m/s, with one built-in decision different at 30 Hz.
- Cost, `plan()` per shot, quiet machine, human grid and stick balls (1,800 decisions per bat):

  | Bat | D2 p50 / p95 / p99 | D3 p50 / p95 / p99 (max) | D3, turned swings only p50 / p99 (max) |
  |---|---|---|---|
  | model | 0.75 / 1.69 / 2.44 ms | 1.29 / 3.18 / 3.95 ms (5.59) | 2.35 / 4.23 ms (5.59) |
  | built-in | 0.72 / 1.50 / 2.10 ms | 1.27 / 3.13 / 3.90 ms (5.54) | 2.26 / 4.35 ms (5.54) |

  A turned swing is planned twice. `plan()` runs once per shot, not per frame.
- Unchanged: legacy is the default (`contactMode('')`); legacy, shadow and sync; BatImpact, BatSweep, SwingAim,
  ContactAim, ShotModel, DeliverySim, BattingInput, BattingAI, Animations and MatchView. D3 adds no query flag,
  control, UI or default.

### Known limits (D3)

- **The anchors.** Absolute error stays large where the unturned swing is far from the shot's direction: flick,
  pull, hook and cover drive. The cover drive turned to the stick's furthest lean goes to about 99°, behind point.
  D3 does not correct this, and adds no per-shot offsets.
- **Model error.** The solve uses the unturned swing's contact. The turned swing meets the ball a little elsewhere, so
  the launch misses `want`. Relative error p90 in the stick sweep: flick 2.6–3.0°, sweep 0.9°, the rest ≤ 0.3°. In
  the human grid, up to 4.8° (flick). It is reported, not corrected.
- **The gate.** In the stick sweep, a turned swing falls to the gate where the unturned one launched for 11 to 14 % of
  lofted drives (front pad first, pad after impact), 7 % of sweeps and 5 to 6 % of cover drives (unreachable aim).
  The turn also launches 43 to 44 % of the lofted drives, and 50 to 52 % of the sweeps, that the unturned swing lost.
- **Gameplay in physical mode.** Runs per ball rise (human 0.617 → 0.733, AI 1.247 → 1.350, model bat) as the stick
  now finds the gaps.
