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
