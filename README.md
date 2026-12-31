# Low-Poly Cricket

A playable low-poly 3D cricket game in plain HTML, CSS and JavaScript with Three.js. Play as your own club or as India, Australia, New Zealand, South Africa, England, Pakistan or Sri Lanka (real squads, ready to play), pick any XI, and play a 2, 5, 10, 20 (T20) or 50-over (ODI) match or a five-day Test against the computer. Every player keeps career statistics for each format. Play on a phone or tablet with touch controls, with the keyboard, or with a USB/Bluetooth game controller.

**Play online: https://abhi0303.github.io/cricket-game/** (Chrome, Edge, Firefox or Safari, on a computer, phone or tablet).

**Install it as an app:** it's a PWA. On Android (Chrome) use the menu's **Install app** / **Add to Home screen**; on an iPhone or iPad (Safari) use **Share → Add to Home Screen**; on a computer, the install button in the address bar. It then opens full screen in landscape with its own icon, and after it has loaded once (the stadium, players and ball included) it also plays offline.

![A delivery seen from the TV camera, with the field chart, controls and score strip](assets/preview.jpg)

## Run it

There's nothing to install. The game uses ES modules, so it has to be served over HTTP (opening `index.html` straight from disk won't work):

```bash
python3 -m http.server 8000      # or: npm start
# then open http://localhost:8000
```

Any static server works (`npx http-server -p 8000`, VS Code Live Server, …). Three.js r160 is loaded from the jsDelivr CDN, so you need an internet connection the first time.

### Tests

The cricket rules, squad validation, ball physics, AI, input handling and camera placement are plain JavaScript with no DOM, so they run in Node 18+:

```bash
npm test          # node --test tests/*.test.js
```

There are 211 tests. They cover the squad and XI rules (any 11 with a keeper, squads of 11 to 20, part-time bowlers filling in), the national squads (names, unique ids and numbers, legal XIs, real bowling speeds), the XI kept for each format (a legal XI and batting order for T20, ODI, Test and Others, the one in play following the format, saved and loaded again, released players leaving every lineup, the computer picking hitters for T20 and batters who bat time for Tests), loading and upgrading saves (a club named after a national side dropped, with settings moved to that side), choosing an opponent in a kit that doesn't clash, career statistics (added only when a match is complete and only once, both sides, the right format, adding up to the scorecards, best figures and high scores), scoring and extras, Test matches (innings order, stumps and the day's overs, the follow-on, innings wins, chases, ties, declarations, draws on time, the new ball, the Test wide rule, the computer's declarations and Test-like AI scoring), the free-hit switch, DRS (ball tracking's pitching / impact / wickets calls and umpire's-call margins, overturns, reviews kept and lost, three a side per innings, the on-field umpire's accuracy and when the computer reviews), fielding (catches by height, pickups, long barriers, dives only when needed and never at a slow ball, facing the ball and turning to throw, run-outs taken in the gloves before the stumps are broken, someone covering the stumps when the keeper or bowler chases, every throw taken by someone standing where it arrives), strike rotation, over changes, wickets and the next batter, free hits, bowler over limits, target chasing and results. They also run full AI-vs-AI matches in every format (checking that runs, balls and wickets always add up), save/resume mid-match, skipping ahead (simulating an innings, stopping exactly at the final overs of a chase), moving across the crease (keys, reach, pads and stumps, wide calls), the controller layout and shot direction in every camera, sprinting and diving for the crease (only near the line, and no further run after a dive until you call one), net practice (fixed and random speeds, the chosen length, line and delivery always bowled, the netting stopping the ball, and what each shot would be worth on the field), the bowling physics (all 10 speeds × 8 lengths, pitching inside the chosen range, bounce direction, travel and reaction times, identical results at 30/60/120 FPS, nothing passing through the bat, body or stumps), timing windows and shot selection, bat on ball (where each shot can reach, the ball leaving from where the bat meets it and never from behind the batter, the outcome settled as the shot is played), the field-chart aim, swing and spin direction, gamepad edge detection, dead zones and connect/disconnect, the render resolution on phones and the resolution governor (keeping full resolution on a fast device, stepping down and settling on a slow one, ignoring stalls), the touch controls (presses and taps, the thumb-stick, the toggles, which buttons show and where, back-dated presses), the batting and bowling camera positions (including the TV framing, and the batting camera staying put for a block), the field chart's orientation and counts, the statistics (partnerships adding up to each innings, following the batting order and reading older saved ball logs, every run off the bat having a direction on the wagon wheel, boundaries reaching the rope, the eight scoring areas), the umpire's signals (the order an umpire gives them, how long each is held, an LBW shout answered after the appeal, every signal having its own animation, the umpire camera moving round players standing in front of him), every named import between the game's modules, and the batting animations (footwork, contact positions, the bat keeping its speed through the ball, high finishes, and the defensive blocks: a still bat at contact, the handle ahead of the blade, the shape held, the back-foot block's own footwork and both ending back in the stance).

### Publishing on GitHub Pages

The game is a static site with no build step, so GitHub Pages can host it as it is. The workflow in [.github/workflows/pages.yml](.github/workflows/pages.yml) runs the tests and, if they pass, publishes `index.html`, `css/`, `src/` and `assets/` (tests, docs and scripts are left out).

One-time setup:

1. Push the project to GitHub (`main` branch).
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Open the **Actions** tab. The "Deploy to GitHub Pages" run publishes the game to `https://<user>.github.io/<repo>/`; the link is shown on the finished run.

After that, every push to `main` updates the site within a minute or two. You can also re-run it by hand (**Actions → Deploy to GitHub Pages → Run workflow**). A failing test stops the deploy, so a broken build never replaces the live game. GitHub caches pages for up to 10 minutes, so a hard refresh (Ctrl/Cmd+Shift+R) shows a new version straight away.

All paths in the game are relative, so it works from a repository subfolder (`/cricket-game/`) or a custom domain without changes. If you fork it or rename the repository, update the `og:url` and `og:image` addresses in `index.html` (they set the preview shown when the link is shared) and the "Play online" link above.

## How to play

**On a phone or tablet:** hold it sideways (in portrait the game asks you to turn it). The touch controls appear whenever you're playing, and only then (never over menus or pop-ups):

- **The thumb-stick** (bottom left) aims, like a controller's left stick: push it towards the bowler for front-foot shots, away for back-foot ones, left and right for the leg and off side (the gold wedge on the field chart shows where the shot will go). Bowling, it moves your aim on the pitch.
- **The buttons** (bottom right) are only the ones that make sense right now, each with an icon and a short label, set out like a controller (green A at the bottom of the diamond, red B right, blue X left, yellow Y top, the shoulder buttons round it). Batting: Ground, Lofted, Defend, Sweep, Leave, Power and Precision, with ◀ ▶ over the stick to move across the crease. Running: Run, Back/Stay in, Sprint, Dive. Bowling: Bowl (hold to run in, lift your finger in the green zone), Faster, Slower, Length, Variation, Effort. Fielding: the throw ends. Between balls: Next and Replay.
- **Power, Precision and Effort are toggles:** tap to arm them for the next shot or delivery (the button lights up), tap again to disarm; they clear themselves once the shot is played.
- **Top row:** pause (top left), and the camera and full-screen buttons next to the field chart.
- Phones start on **Low** graphics, which on a phone still draws the 3D sharp (at twice the CSS resolution, with antialiasing), lowering the resolution automatically if the phone can't keep 60 fps. The HUD, menus and pop-ups shrink to fit a short screen. **Touch controls** in Match Settings or Pause → Settings: Auto (on a touch screen, or once you touch it), On or Off. A connected controller takes over from them.

**Menus:** the card at the top of the main menu shows the team you play as and whether its XI for the next match's format is ready; the ‹ › arrows switch between the teams (also in Match Settings, under **Your team**). **Create My Team** sets up your own club (name, colours, emblem); it is made the first time you open it, and it can't take a national side's name. **Manage Players** works for every team, picked from one tab bar: the **Players** list shows each player's shirt number, name (with (c) and (wk)), the formats they are in the XI for, and how they bat and bowl; select one to see their career (with 100s and 50s) and edit them. **Playing XIs** keeps a separate XI and batting order for **T20**, **ODI**, **Test** and **Others**, and **Career stats** shows the whole squad. **Team Strategy** has the same XI tabs for the team you play as, plus the field setting. **Play Match** opens Match Settings (your team, the opponent or a random one, the format), then the toss. **Credits** (after Controls & Tutorial) lists the 3D models used, with their authors, links and licences.

**The look:** a light broadcast theme, like a TV sports graphics package: white cards on a soft green-grey wash over the stadium, deep cricket green for headers and the main buttons, gold for highlights, a restrained red for wickets and defeats, Manrope for headings and Inter for text, with figures in fixed-width digits so columns line up. Every screen uses it: the main menu, the team and player screens, settings, every pop-up (pause, scorecard, statistics, innings breaks, results, reviews) and the in-game score strip, captions and touch buttons. Pop-ups keep their title pinned while they scroll, open at the top, and on long lists keep **Back** pinned at the bottom.

**Net Practice** (main menu) is batting practice with no match attached: you set up a bowler, then face ball after ball in a green net lane for as long as you like (see [Net practice](#net-practice) below).

### Teams

The game ships with seven national squads of 15, named from the squads announced up to December 2026 (the most recent ODI squad where there was one, otherwise the Test squad): India, Australia, New Zealand, South Africa, England, Pakistan and Sri Lanka. Each comes with its usual XI and batting order, its captain, and kit in its colours (with a change kit for when two sides look alike). The emblems are generic shapes, not official crests. Ratings are estimates of each player's standing, and bowling speeds are their typical stock balls, so the speed gun reads close to the real thing. Shirt numbers are the real ones where known. Your own club (My Cricket Club, or whatever you call it) sits alongside them. A club that an older save had renamed after one of these countries is removed when the game loads, so each country appears once (if you played as it, you now play as the national side). Everything is editable and saved on the device.

Every team keeps an XI and batting order for each format, so switching between T20, ODI, Test and Others doesn't mean picking again: a match plays the XI for its format, and the one shown everywhere else is the XI for the format in Match Settings. A national squad's named XI is its XI for the format it was named for (ODI or Test); the other formats start from it, and the computer changes a player only where another clearly suits that format better (hitters and tight bowlers for T20 and Others; batters who bat time and bowlers who can bowl long spells for Tests). Change them as you like in Manage Players → Playing XIs or Team Strategy; **Auto-pick** makes the computer's choice for that format.

| Rule | Requirement |
|---|---|
| Squad size | 11 to 20 (the national squads start with 15, so there's room for 5 more) |
| Playing XI | any 11 from the squad, each player counted once, **at least one of them a wicketkeeper** (with two, the better gloveman keeps) |

There are no quotas for batters, bowlers or all-rounders. Batters can have a part-time bowling type (Travis Head, Joe Root and Rohit Sharma bowl off-spin). If an XI still has fewer bowlers than the format needs to get through its overs (five in limited-overs matches, two in a Test), the batters with the best bowling ratings turn their arm over as part-time medium pacers for that match; Team Strategy warns you. The panel there shows the XI's make-up (bowling options, pace and spin, all-rounders) for information.

### Career statistics

Every player's career starts at zero and is kept for four formats: **T20** (20 overs), **ODI** (50 overs), **Test**, and **Others** (2, 5 and 10-over matches). When a match is complete, both teams' players get it: matches, innings, not outs, runs, balls, high score, 50s and 100s, fours and sixes, ducks; overs, wickets and runs conceded, maidens, best figures and five-wicket hauls; catches and stumpings. Nothing is added during a match, or for a match you leave unfinished, and a match never counts twice (it has an id). Matches you simulate or watch on auto-play count like the ones you play. See them in **Manage Players**: the player panel has their career in every format (matches, runs, high score, average, strike rate, 100s and 50s, wickets, economy, best figures, catches), and **Career stats** shows the whole squad in one table for any format, sortable by any column. Renaming a player keeps their career; a player you add starts at zero.

### Batting (camera behind you at the striker's end)

| Action | Keyboard | Xbox | PlayStation |
|---|---|---|---|
| Move across the crease | ← / → | D-pad ← / → | D-pad ← / → |
| Shot direction / footwork | WASD (or ↑ ↓) | Left stick / D-pad ↑ ↓ | Left stick / D-pad ↑ ↓ |
| Ground shot (drive, cut, pull, flick, punch) | K | A | ✕ |
| Lofted shot (hook with stick back) | L | B | ○ |
| Precision modifier (hold) | C | X | □ |
| Leave | U | RS (press the right stick) | R3 |
| Defensive block | J | Y | △ |
| Advanced: sweep | I | LB | L1 |
| Power modifier (hold) | Shift | RT | R2 |
| Call run | Space | X | □ |
| Send back / cancel run | Q | B | ○ |
| Sprint, both batters (hold) | Shift | RT or LT | R2 or L2 |
| Dive for the crease | E | Y | △ |

On a controller the face buttons do two jobs: while the ball is coming they play the shots (A ground, B lofted, X precision, Y defend); once it's in play they run (X run, B send back, Y dive). Press the right stick (RS / R3) to leave the ball. The triggers work the same way: RT is the power modifier for a shot, then RT or LT sprints. If you saved your own controller layout before this change, the batting buttons move to this layout once; your keyboard keys are kept.

**Shot direction follows the picture.** Push the stick towards the bowler on screen for front-foot shots and away from him for back-foot shots. Behind the batter that's up and down; in the TV (bowler's end) and umpire views the picture is mirrored, so it's down and up, and left/right are swapped to match as well.

**Sprint and dive.** Holding sprint makes both batters run about 12% faster and pick up speed quicker. A dive only happens near the crease: press dive any time on the way and the batter keeps running until he's about 2.4 m from the line, then lunges full length with the bat grounded out in front, so the bat crosses the line roughly a tenth of a second sooner than running. He never dives mid-pitch. A dive also ends the running: any run you'd queued is cancelled and the batters stay in their ground until you press run again (X on a controller, Space on the keyboard).

**Moving across the crease:** before you play, hold **←** or **→** to shuffle across the crease towards that side of the screen. The batter side-steps there and the field chart shows where you are standing. You can move during the run-up and while the ball is in the air, until you play a shot. The next ball starts from your normal guard again.

- Across to the off side, you can reach balls wide outside off and get in line to drive them. Your pads now cover the stumps, which brings LBW into play.
- Away to the leg side, you make room to hit through the off side, but the stumps are exposed.
- Wides follow the law: a ball you moved across to reach isn't a wide, and backing away can't turn a ball into one.

Push the stick **up** for front-foot shots and **down** for back-foot shots, **right** for the off side and **left** for the leg side. While you line the shot up, a gold wedge on the field chart runs from the striker to the rope where a ground shot would go (with the aim assist's nudge towards a gap), so you can pick the gap between fielders; once the ball is hit, a dashed line on the chart follows it. Press the shot button just before the ball arrives. The timing card under the field chart reports Early / Good / Perfect / Late (early on the left, late on the right, the sweet spot in the middle) with the shot you played, and a white ring marks where the ball pitched.

**Bat on ball.** The bat has to get to the ball. When you play a shot, the game works out where the ball will be when your bat comes through: on time, it meets the ball at the shot's contact point; early, up to 30 cm further out in front; late, up to 30 cm deeper, but never behind you. Whether you middle it, edge it or are beaten is settled then, and the batter's swing is aimed to match: the middle of the bat on the ball, the ball on an edge, or the bat going past it. A hit ball leaves from the face of the bat at the moment of contact. Each shot can only reach part of the hitting area: you can't hook a ball at knee height, sweep one at chest height or cut one going down the leg side, and trying is a miss ("Out of reach"). The computer's batters pick their shots with the same reach.

### Net practice

Pick **Net Practice** on the main menu, set up the bowler, then press **Start Nets**:

| Setting | Choices |
|---|---|
| Bowler type | Fast (120–160 km/h), Fast-medium (110–145), Medium pace (95–135), Off-spin (65–100), Leg-spin (65–100) |
| Speed | **Fixed**: every ball at exactly the speed you set (e.g. 145 km/h). **Random**: each ball at a different whole-number speed in the range you set (fast bowlers default to 120–150 km/h) |
| Delivery | Mixed, or one variation every ball: seam up, outswinger, inswinger; off break, arm ball, leg break, googly, flighted, flatter |
| Length | Mixed, or Yorker, Full Toss, Full, Good, Back of a Length, Short of a Length, Short Ball, Bouncer |
| Line | Mixed, off stump, outside off (corridor), wide outside off, middle stump, leg stump |
| Accuracy, swing / turn | Wayward / Steady / Pinpoint; a little / normal / big |
| Difficulty | Easy, Normal, Hard (as in a match), or **Real time** (no slow motion) |
| Batter | Any player in your squad |

"Mixed" uses the computer bowler's own plans, so you get a realistic spread of lengths and variations. The bowler runs in on his own, and the controls are the same as batting in a match (moving across the crease included); there is no running. The stands are empty and the pitch is enclosed in green netting, with side nets, a back net and a roof over the batting half. The field chart shows the standard field each shot is scored against, with your aim, and draws where the last shot would have gone. Hits stop in the netting, and straight drives run out of the open end towards the bowler.

Nothing is scored, but every ball is graded. You see your timing and shot, and what the shot would have been worth against a normal field: four, six, runs, caught, or a diving chance. Bowled, LBW and played-on are given as they happen. A strip along the bottom keeps the session going: balls, runs, fours and sixes, dismissals, the share of shots you middled, and the last eight balls. **Pause → Change bowler** brings on a different bowler, speed or batter straight away; **Leave the nets** shows a session summary. **R** replays the last ball.

The "would have been" result plays the shot out on an open field with the match's own ball flight and fielding rules. The running estimate was fitted to full AI matches: over about 3,000 shots its total runs come within 2% of what the real fielders and runners gave.

### Reviews (DRS)

Each side has **3 reviews per innings** for LBW decisions. A review is lost when the on-field decision is clearly right; it is kept when the decision is overturned or stays on **umpire's call**.

- **The on-field umpire:** judges LBWs by eye. He gets nearly all of them right and gives the batter the benefit of the doubt, but a close call occasionally goes the wrong way.
- **The appeal:** the fielders appeal first and the umpire gives his decision with a signal (finger up or a shake of the head) before anything else happens.
- **When you can review:** if your batter is given out LBW, or your LBW appeal is turned down while bowling, you're asked to **Review (DRS)** or accept the decision. You have 7 seconds, and the controller uses the usual menu buttons. The computer reviews for its own side, mostly when a decision was wrong, sometimes gambling on a close one, and more carefully with its last review.
- **The review:** the third umpire watches the replay to the pad, then ball tracking draws in:
  - the stump-line corridor down the pitch and the ball's path (red);
  - **PITCHING:** in line, outside off or outside leg;
  - **IMPACT:** in line, umpire's call or outside (no defence outside off if no shot was offered);
  - the projected path on to the stumps (blue) and the wicket zone;
  - **WICKETS:** hitting, umpire's call (less than half the ball hitting) or missing.

  Then the decision: OUT or NOT OUT, with "decision overturned", "umpire's call" or "on-field decision stands", and whether the review was kept. **Continue** skips to the decision.
- **The result:** a batter given out on review scores no runs off that ball, and a reprieve wipes the dismissal. Reviews left for both sides show in the pause menu's match summary (`MCC ●●○ · RBR ●●●`).

In AI-vs-AI testing, about 5% of dismissals are LBW. Of 37 LBW appeals, the umpire got 32 clearly right, 4 were umpire's call and 1 was a wrong decision that a review would overturn.

### Test matches

Pick **Test match (5 days, 90 overs a day)** as the format in Match Settings.

- **Innings:** two each, with no over limit. An innings ends when the side is all out or declares. The fourth innings chases a target.
- **Days:** a day is 90 overs, ending at stumps after the over in progress. Ten minutes (two overs) are lost at each change of innings. Lunch and tea are noted on screen, and bowlers are rested overnight.
- **Results:** a win by runs or wickets, a win by an innings, a tie, or a draw when time runs out at the end of day 5.
- **Follow-on:** a side 200 or more behind after the first innings can be made to bat again straight away. When you're ahead you choose; the computer enforces it with a lead of 260 or more, or when time is short.
- **Declare:** use **Pause → Declare** while batting in any of the first three innings. The computer declares when its lead is out of reach in the overs left, or after a very big first-innings total.
- **Other Test rules:** no free hits, no limit on a bowler's overs (just no two in a row), a new ball after 80 overs, and wides called only when the ball is clearly out of reach.
- **Look:** both sides wear cream whites (team colour on the trim, cap and helmet) and play with a red ball in front of white sightscreens.
- **Skipping ahead:** **Pause → Skip ahead** simulates to stumps, to the end of the innings, or to the result. The stumps screen offers the same, and the innings-break screen lets you play, watch, or simulate.
- **Bowling choice:** **Captain picks the bowlers** on the bowler-choice screen lets the computer choose your bowler each over for the rest of the innings while you still bowl.

The computer bats like a Test side: patient, leaving balls outside off, picking up the pace only when chasing quickly or setting up a declaration. In AI-vs-AI testing a Test innings averages about 290 runs in 90 overs (3.3 an over), with a wicket every 60 or so balls. Most Tests run into day 4 or 5, with wins by runs, wickets and an innings all turning up.

**Free hit after a no-ball** can be switched off for limited-overs matches in Match Settings. Tests never have free hits.

### Bowling (camera behind your bowler)

Pick a **speed** with **E / Y / △** (faster) and **Q / B / ○** (slower): 150, 145, 140, 130, 125, 115, 100, 95, 85 or 70 km/h. Which speeds are available depends on the bowler's type, pace rating and tiredness. Pick a **length** with **L / RB / R1** and **O / LT / L2**: Yorker, Full Toss, Full, Good, Back of a Length, Short of a Length, Short Ball or Bouncer. A red band shows where that length pitches, and a red-and-white target marks your aim. The stick moves the target within the band (up/down) and changes the line (left/right). **K / X / □** changes the variation: seam or out/inswing for pace; off/leg break, arm ball/googly, flighted or flatter for spin. **Hold J / A / ✕** to run in, and **release** in the green zone of the meter. Releasing too late oversteps for a no-ball. **Shift / RT** adds pace at the cost of accuracy and stamina. At the start of each over you pick the bowler (fatigue and over limits are shown) and the field.

**Fielding:** catches and stops are automatic. When your fielder gathers the ball while the batters are running, time slows down and you choose the throw: keeper's end (J / A), bowler's end (L / B) or best end (K / X).

**Cameras:** batting has five views: behind the batsman (standard, low or high), the bowler's end (TV broadcast) and the umpire's eye at the bowler's end. The TV broadcast view copies television coverage: a long lens from high behind the bowler's arm, with the keeper and slips along the top, the batter a third of the way down and the bowler and umpire just above the score strip. Bowling has three: behind the bowler, behind the bowler (high) and the batsman's end. Choose them in Match Settings or in **Pause → Settings**, or cycle them during play with V / View / Share. From the bowler's-end views the picture is mirrored, so the left/right shot direction is flipped to keep "right" meaning screen-right. Once you hit the ball the camera pulls out high to follow it, except when it stays within about 16 m of you (a defensive block, a soft push, a ball off the pad): then the batting camera stays where it is.

**On screen:**
- **Pause button (top left):** the only thing at the top left; everything else about the match is in the score strip, so the top of the picture stays clear.
- **Field chart (top right):** just the circle, with no panel round it: a live map of the ground with every fielder, both batters and the ball in play. It turns with your camera, so a gap on the right of the chart is on the right of the screen, which is where pushing the stick right sends the ball.
- **Timing:** after each shot a small card under the chart shows how it was timed (Perfect, Good, Early, Late, Way too early, Too late) on a bar from early to late, with the shot's name. With touch controls on, it sits beside the chart, clear of the buttons.
- **Controls:** a small card under the chart lists the buttons for what you're doing right now (batting, bowling, fielding or between balls). Turn it off with **On-screen control hints** in Match Settings, **Pause → Settings** or **Controls & Tutorial**.
- **Running:** once the ball is in play the card turns into the running call: the state ("Run?", "Running… 1 done", "Get back!") and the run, send back, sprint and dive buttons. It shows only while the batters can run and goes once they're done. With control hints off, the call still shows but the buttons don't.
- **Score strip (bottom):** a slim white strip with rounded corners, like TV coverage, with the batting side in a deep green block edged in its team colour. On the left: the batting side's badge, the score and overs, and the run rate or "need X from Y balls" (in a Test: the run rate, lead or target, the day and the overs left in it, e.g. `RR 2.73 · DAY 1 · 89 OV LEFT`). In the middle: the striker (▸) and non-striker with runs and balls, and this over ball by ball (fours yellow, sixes orange, wickets red, extras outlined). On the right: the bowler's figures as O-M-R-W with the wickets in red, his team and type, the last ball's speed (`142 km/h`) and the bowling side's badge. The bowler's end is named when a new over starts. On narrower screens the bowling badge goes first, then this over, then the bowler.

**The umpire, not text:** nothing is written over the picture or the batter. When the ball is dead the camera cuts to the umpire at the bowler's end, from the front and from an angle with nobody standing in front of him, and he gives the signal: a raised finger for **out**, a shake of the head for **not out**, an arm waved across the chest for **four**, both arms up for **six**, both arms out for a **wide**, one arm out for a **no-ball** (also called as it happens, at the delivery), an open hand raised for **byes**, a touch of the raised knee for **leg byes** and a raised hand circled for a **free hit**. Several come one after another in the order an umpire gives them (no-ball, then the decision, then byes or leg byes, then the boundary, then the free hit). For an **LBW** the bowler, keeper and close catchers appeal first, turned to the umpire, seen over his shoulder; then he answers, and the review prompt (if you have reviews left) comes after his decision. An overturned review sends the camera back to the umpire for the new decision. Dots and runs off the bat need no signal: the score strip has them. Continue skips straight on, and the replay after a wicket or boundary starts once the umpire is done.
- **Captions:** the few things a signal can't say go in a caption above the score strip, on the left: who is out and how ("V Kohli c Smith b Starc 45 (38)", when the finger goes up), why a no-ball was called and whether a free hit follows, and a dropped catch. Messages such as the end of an over sit above the right of the score strip during a match.

**Auto-play and skipping ahead:**
- **Auto-play** (in the pause menu, and on the choose-your-bowler screen) lets the AI bat or bowl for you while you watch. Pause again and choose **Take back control**. The switch happens between balls.
- **Skip bowling** (same places, while you're bowling) simulates instantly with the score ticking over. **Stop here and play** takes over from the current ball.
  - In the first innings it finishes the opposition's innings.
  - In a chase you choose: **Watch the final overs**, **Bowl the final overs**, or **Simulate to the result**.
- The finish of a chase is the last over (in 2 and 5-over games), the last 2 (10 overs) or the last 3 (20 and 50 overs), a target that's within that many balls, or the last two wickets.
- At the innings break you choose how to play the second innings.
  - Chasing: **Start the chase**, **Jump to the final overs** (the AI bats until the finish, then you take over), **Watch the chase** or **Simulate to the result**.
  - Defending: **Defend the total**, **Watch the final overs**, **Bowl the final overs** or **Simulate to the result**.

**Between balls:** after a ball has been played the game cuts away for a few seconds, the way TV coverage does, then glides back to your camera for the next delivery. Nothing here touches the score, the over or the rules, and the bowler can't start his run-up until the camera is back.
- **What you see:** the batter in close-up (adjusting his gloves or helmet, tapping down the pitch, stepping away to look at the bowler, or shadowing a shot slowly), the bowler and keeper talking it over side by side (with a point down the pitch and a reply), the bowler walking back to his mark (checking the ball, rehearsing his action, signalling to the field), fielders between balls (a fist bump and clap, the keeper clapping his gloves, a stretch), or a wide view of the ground while the field changes. Each is picked by weight (batter 30, bowler and keeper 20, bowler 20, fielders 15, shadow shot 15), never the same one twice running, and most balls go straight on.
- **Bigger moments come first:** a new batter walking out (with his career line or "first T20 innings"), then the start of an over (the bowler's name, type, figures and the powerplay), then a field change, then an optional moment. After a boundary or a wicket the replay and the celebration play out first. Nothing is shown in the last three balls of a limited-overs innings, and a break never happens twice for the same ball.
- **The field changes** at every new over, for every new batter and every three legal balls (wides and no-balls don't count), never while the ball is in play. The captain picks Attacking, Balanced, Defensive, Off-side attack, Leg-side defence, Spin attack, Spin: bat-pad or Death overs from the bowler, the format, the score, the required rate and the batter, or keeps the same field and moves two or three men, and always keeps within the fielding restrictions (two outside the circle in the powerplay, four in the middle overs of a 50-over game, five otherwise; no more than five on the leg side and two behind square there). Fielders walk to their new places by the shortest reassignment, and the field chart follows them. A field you picked yourself on the bowler-choice screen is kept.
- **Camera:** smooth eased moves with a slight crane arc instead of cuts, the target leading into a shot and trailing out of it, and a short dip to dark when the players have to be placed for a shot. Players out of shot catch up quickly, so a break lasts about 3 to 5 seconds.
- **Skip:** Enter / A (or tapping Skip) ends a break straight away. **Between-ball cinematics** in Match Settings or **Pause → Settings** turns them off: the field still changes, just without the show.

**Pause, scorecard and statistics:** the pause menu shows a match summary next to the options: the score and situation, both batters, the partnership, the last wicket, the bowler's figures, this over and the DRS reviews each side has left. The scorecard has a tab for each innings (the selected one in green), with a deep green header card (emblem, team, innings, score, overs and run rate), then a **Batting** table (Batter, Dismissal, R, B, 4s, 6s, SR), extras broken down into wides, no-balls, byes and leg-byes, the total in a green footer, who's yet to bat, the fall of wickets, and a separate **Bowling** table (O, M, R, W, Econ, wides and no-balls). Batters who are not out say so in green, the striker has a green dot, dismissals have a small red one; the top scorer's runs are in gold and the best bowler's wickets in red. A soft fade at the bottom shows when there's more to scroll.

**Pause → Statistics** has two pages, for any innings of the match:
- **Partnerships:** every stand, wicket by wicket: the two batters with their runs (balls), a bar for each batter's share (green for the first, gold for the second), and the total (extras included) with its length in legal balls. The stand still going is marked with `*` on a light green row, the biggest in gold.
- **Wagon wheel:** where the runs were scored, for the whole side or one batter (pick from the list). A line runs from the striker's stumps to where each scoring shot was fielded or crossed the rope, coloured by runs (1s white, 2s yellow, 3s orange, 4s blue, 6s purple), and the circle is split into eight areas (third man, point, cover, mid-off, mid-on, mid-wicket, square leg, fine leg) with the runs in each; the busiest area is in gold. The wheel is turned like the field chart for your batting camera. Simulated overs are included: every ball, played or skipped, goes through the same ball physics, and where each hit went is kept in the innings' ball log (and in the saved match).

**Anywhere:** Esc / P / Start pauses (Pause → Settings has cameras, sound, replays, aim marker, running and button hints), V / View changes the camera, R / Y replays the last ball, and Enter / A continues. Every binding can be remapped in **Controls & Tutorial**. Controllers are detected on connect, button hints switch between Xbox and PlayStation symbols, and play pauses if a controller disconnects. The keyboard always works.

## What's simulated

- **Players:** each player's role, batting style (Attacker / Defensive / Balanced), technique (front-foot, back-foot, balanced, sweeper), bowling type (fast, fast-medium, medium, off-spin, leg-spin) and nine 1–99 ratings feed directly into gameplay: timing windows, edge and miss risk, shot power, pace, swing and turn, accuracy, stamina, running speed, catching and throwing. In AI-vs-AI testing, attackers strike at about 200 and get out roughly twice as often as defensive batsmen, who strike at about 85.
- **Ball physics:** the selected speed sets the release velocity (km/h ÷ 3.6), and a drag-aware solver aims the arc at the chosen pitching point. Gravity, air drag and swing act in flight; the bounce contact is exact, with restitution and speed loss set by the length, then seam and turn off the pitch. There's also drag on hit balls, bounces and roll on the outfield, and fours versus sixes at the rope. A perfect shot isn't a guaranteed six: the shot choice, the line and length, the player and the field all matter.
- **Dismissals:** bowled (including played on), caught (fielders, caught behind, caught and bowled), LBW (judged by the on-field umpire, reviewable with ball tracking), run out at either end, stumped (dancing down to a spinner) and the rare hit wicket.
- **Fielding:** fielders run to cut the ball off and take it the way a player would. Catches are taken above the head, at the chest or low on bent knees. Slower ground balls are picked up with a bend and both hands, and hard ones straight at a fielder get a long barrier on one knee. They dive, to the correct side, only when that's the only way to stop a boundary or reach a catch, and never at a ball rolling slower than about 7 m/s: a defensive push or a dribble is run down and picked up (or picked up where it stops), by the keeper too. The take starts just before the ball arrives so the hands meet it, the ball then sits in the fielder's hand, and he straightens up, turns to the stumps and throws from the hand. Someone is always at the stumps for a throw. The keeper covers the batter's end and the bowler his own; when either goes after the ball more than about 4 m from his stumps, or is too far away to get back in time, the fielder who can get there soonest (a slip, short leg, mid-on, mid-off…) runs over to cover them, and the throw goes to him. A fielder doesn't throw until the man at the stumps is there to take it. At the stumps the keeper (or bowler, or the man covering) takes the throw in the gloves, the ball stays in his hands, and he goes down to the stumps with it; the bails come off when his gloves reach them, so a batter who makes their ground in that moment survives. A direct hit flies into the stumps and knocks them over, and if the batter was in, it comes off the stumps into the field. A keeper standing up can't catch a ball pushed forward past the batter.
- **Rules:** legal balls and overs, wides (off side, down leg, over head height; wider in Tests), front-foot and waist-high no-balls with free hits (optional; never in Tests), byes and leg byes, strike rotation, new batters (including the caught-batter rule), bowler limits (one fifth of the overs each, no consecutive overs), all out / overs / target reached, ties. Tests add four innings, days and stumps, declarations, the follow-on, innings victories, draws and the new ball.
- **Computer:** chooses shots by expected runs against wicket risk, reacting to the required run rate, wickets left and the phase of the innings. Its bowling plans depend on the batter and the situation, and its field settings and bowler rotation are rule-based. Running decisions include small misjudgements, so run-outs happen. Difficulty changes reaction-time pressure, timing windows, aim assist, accuracy and how well the computer bats, bowls and catches.

In AI-vs-AI testing at Normal, a T20 averages around 170/6 at about 9 an over, with roughly 16 fours, 5 sixes, 3–4 wides and 1 no-ball per innings. Dismissals split about 62% caught, 22% bowled, 7% LBW, 4% run out, 3% stumped.

## Project layout

```
index.html, css/style.css
manifest.webmanifest, sw.js     the installable app: name, icons, full screen landscape; offline (the service worker
                                saves the game as it loads; the deploy writes its file list and version)
assets/icons/                   app icons (drawn in scripts/icon.svg)
src/main.js                     bootstrap + main loop (+ touch layer, full screen, service worker)
src/controls/TouchControls.js   on-screen thumb-stick and buttons (laid out like the controller), read by InputManager
src/ui/TouchIcons.js            the touch buttons' icons
src/game/
  PlayerAttributes.js           roles, styles, ratings, part-time bowling
  TeamManager.js                squad generation, validatePlayingXI(), validateSquad(), auto XI, batting order
  NationalTeams.js              the seven national squads (names, roles, ratings, speeds, kits, XIs)
  League.js                     all teams: loading and upgrading saves, kit clashes, choosing the opponent
  Lineups.js                    an XI and batting order for each format (T20, ODI, Test, Others)
  CareerStats.js                career statistics per format, added once per completed match
  CricketRules.js               applyBall(): the only place runs/balls/wickets are counted
  MatchEngine.js                toss, innings, target, bowler rules, fatigue, result, save/resume (JSON)
  PhysicsConfig.js              every bowling/ball physics value: speeds, lengths, bounce, drag, zones
  BallPhysics.js                delivery planning (release solver, drag, exact bounce, timings) + batted-ball flight
  ShotModel.js                  input -> shot, timing windows, suitability, edges, launch
  DeliverySim.js                one ball from run-up to dead ball: pads/LBW, fielding, throws, running
  FieldPlacements.js, Difficulty.js, MatchSim.js (engine <-> sim glue), SkipSim.js (auto-sim / skip ahead)
  Presentation.js               between balls: when the field changes and which moment (if any) to show
  UmpireSignals.js              the umpire's signals for a dead ball, in order, and how long each is held
  Stats.js                      partnerships and wagon wheels, worked out from an innings' ball log
  MatchController.js            the match you play: input profiles, cameras, HUD, replays, overlays
  NetsConfig.js, NetsSim.js, NetsController.js   net practice: bowler set-up, the net delivery, the session
  BattingInput.js               the human batter's controls (shared by matches and the nets)
  GameManager.js, DemoController.js (menu background match)
src/ai/CaptainAI.js             Test captaincy: when to declare and whether to enforce the follow-on
src/ai/                         BattingAI, BowlingAI (deliveries, bowler choice, fields), FieldingAI
src/controls/                   Bindings, KeyboardControls, GamepadControls, InputManager
src/scene/                      StadiumScene, NetArea (green practice nets), BallLook (stitched ball and wear), BatLook (bat stickers),
                                Environment, PlayerModel, Animations, MatchView,
                                CameraManager + CameraPoses, BreakDirector (between-ball shots and players), Textures, GeoBuilder, Renderer,
                                GroundShader (outfield and pitch surface, creases), BallFX (ball trail, dust puffs),
                                PhysicsDebug (developer overlay),
                                CharacterGeometry (sculpted, skinned player meshes and kit),
                                CharacterShowcase (?debug=characters line-up)
src/ui/                         Screens (menus), HUD + overlays, FieldMap (field chart), StatsView (Pause → Statistics),
                                NetsForm (nets bowler set-up), Emblem, UI helpers
src/audio/Sound.js              procedural Web Audio effects (no audio files)
assets/preview.jpg              link-preview image (not loaded by the game)
assets/textures/                the pitch surface (colour and relief)
assets/models/ball/             the ball model (ball.glb) and its red and white leather (credits in CREDITS.txt)
assets/models/keeper/           the keeper body (keeper.glb, base.jpg, normal.jpg; credits in CREDITS.txt)
assets/models/fielder/          the player body, worn by batters, bowlers and fielders (fielder.glb, base.jpg, normal.jpg)
assets/models/stadium/          the stadium (stadium.glb) and what the game needs to seat it (stadium.json: rake, sections, floodlights)
assets/models/gear/             the batters' bat (bat.glb), leg pad (pad.glb) and helmet (helmet.glb; credits in CREDITS.txt)
models-src/                     downloaded models at full size (not committed; the source for scripts/ball-model.html)
tests/                          node:test suites
scripts/physicsReport.mjs       speed x length report vs the 20.12 m baseline (npm run physics-report)
scripts/pitch-texture.html      generates the pitch textures in assets/textures/ (open it from a local server and download)
scripts/ball-model.html         turns the downloaded balls in models-src/ into assets/models/ball/
scripts/keeper-model.html       rigs the downloaded keeper in models-src/ (a static mesh) into assets/models/keeper/
scripts/fielder-model.html      turns the downloaded fielder in models-src/ into assets/models/fielder/ (paints out the shirt lettering)
scripts/stadium-model.html      turns the downloaded stadium in models-src/ into assets/models/stadium/
scripts/gear-model.html         turns the downloaded bat, pads and helmet in models-src/ into assets/models/gear/
docs/bowling-physics.md         physics formulas, configuration and the full timing table
.github/workflows/pages.yml     test + deploy to GitHub Pages
```

**Design notes:**
- Gameplay and visuals are separate. `DeliverySim` is deterministic given its seed and owns the truth for the ball. `MatchView` only draws what it reports, and scoring only happens when the sim's final ball record goes through `MatchEngine.recordBall()`. Skipping or interrupting animations can't change the score.
- Physics runs in a "delivery frame" with the striker at +z. When the ends change, the scene rotates that frame 180°, so the batting camera always sits at the striker's end and the bowler always delivers from the opposite end.
- Everything is procedural (low-poly models, canvas textures, synthesized sound), so the game loads no asset files.

**Performance:** the stadium model is merged into one mesh per material, the near rows of seats are one instanced mesh and the upper rows one vertex-coloured mesh, and the crowd is two instanced meshes animated in a shader. A match frame is a few dozen draw calls; on Low about 490k triangles (most of them the crowd), on Medium about 870k. The Graphics setting controls shadows, how many rows get modelled seats and the crowd density, and the sharpest resolution allowed: Low up to 1 render pixel per CSS pixel on a computer and 2 on a phone or tablet, Medium 1.5 (2 on touch), High up to the screen's own (3 on most phones). The game starts at that resolution and a resolution governor (src/scene/Resolution.js) watches the frame time: two slow seconds in a row step the resolution down 15%, four good seconds step it back up, it remembers a level that proved too much, and a device that's still slow at the lowest resolution settles at a steady 30 fps. Phones and tablets always get antialiasing (cheap on their tile-based GPUs). Changing the Graphics setting applies straight away. The picture's size and shape are taken from the game's canvas as it is on screen (followed with a ResizeObserver), not from the window size the browser reports, which on phones can be out of date for a moment after turning the phone, going full screen or the address bar moving, and would leave the picture stretched.

## Bowling physics

The full write-up is in [docs/bowling-physics.md](docs/bowling-physics.md): formulas, configuration, and every speed × length compared with the 20.12 m constant-speed baseline.

At 145 km/h, for example:

| Delivery | Release → pitch | Reaction after bounce | Total travel | Baseline | Height at batter |
|---|---:|---:|---:|---:|---:|
| Yorker | 0.477 s | ~0 (pitches inside the hitting zone) | 0.494 s | 0.500 s | 0.11 m |
| Good Length | 0.302 s | 0.143 s | 0.524 s | 0.500 s | 0.64 m |
| Short Ball | 0.150 s | 0.351 s | 0.586 s | 0.500 s | 1.47 m |
| Bouncer | 0.150 s | 0.355 s | 0.591 s | 0.500 s | 1.67 m |

A 70 km/h full toss takes 1.03 s to arrive, more than twice as long as a 150 km/h yorker.

**Developer debug mode:** open `http://localhost:8000/?debug=physics`; F8 hides or shows it. It displays the selected speed and length, the actual pitching point, release → pitch, pitch → stumps, reaction time, total travel against the baseline, live horizontal and vertical velocity, and bounce height. It also draws the trajectory line, the pitching and release points and the hitting zone, and unlocks all ten speeds for every bowler. Normal players never see it.

## Characters

Every player is one skinned mesh on a shared 17-bone skeleton: hips, spine, chest, neck, head, and shoulder, elbow, wrist, hip, knee and ankle on each side. Each body part is lofted from anatomical cross-sections, and vertices near a joint are weighted to both bones so elbows and knees bend smoothly. The mesh geometry is generated once per kit and shared between players.

- **Kit:** full-sleeve shirts with collars and cuffs, matching trousers with a side stripe, and studded boots. Materials are physically based: matte cloth, satin skin, glossy helmets and metal grilles, with baked shading in the creases and a soft contact shadow under each player.
- **Batters:** helmet with grille, gloves with padded fingers, tall ridged pads with coloured straps, arm guard, thigh guard, and a shaped bat. The bat has a ribbed rubber grip in the team colour and a willow blade with grain, darker edges and a rubber toe guard. It carries the maker's stickers (MRF or SG, depending on the player): a small one at the shoulder and a large one near the toe on the face, and a long one down the back. The lettering is drawn in the game's own style, not taken from the real logos.
- **Keepers:** big webbed gloves and pads; a cap when standing back, a helmet when standing up to spinners.
- **Fielders and bowlers:** team cap and bare hands with fingers. The bowler holds the ball in the hand.
- **Umpires:** blue shirt, black trousers and a wide-brimmed hat.
- **Team kit:** colours, side panels, a chest emblem, and the player's name and number on the back. In Tests both sides wear cream whites, with the team colour kept for the trim, name, cap and helmet.
- **The stadium:** a 3D cricket stadium model (see Credits): a bowl of stands rising about 40 m behind the boundary boards, seven floodlight towers and a big scoreboard on a pole behind one end. scripts/stadium-model.html makes it to the game's scale (the model's rope is put on the game's 63 m boundary), turns it so the scoreboard is behind the +z end, brings the boundary boards down to a real board's height and leaves out the model's own pitch, stumps, ground and seat blocks (the model is toy-scale next to its field, so its seats would be 13 m chairs). The game then seats the stands to scale: rows of seats following the stands' rake in the model's red, blue and yellow sections, with aisles between, and a crowd in them that cheers. The scoreboard shows the match, and at night the floodlights glow. The game's own outfield, pitch, stumps and sightscreens are where the play happens. The Stadium setting picks the grass and what's beyond the stands: a city skyline and harbour, or hills.
- **The pitch:** a texture image (assets/textures/pitch.jpg, made by scripts/pitch-texture.html) of dry khaki soil with a patchy network of cracks, thin straw grass that gets greener towards the edges, worn and dusty ends, the bowlers' footmarks at the popping crease, scuffed follow-through rough, spike marks and the batters' guard marks, plus a relief map so the cracks and footmarks catch the light. The ground shader (src/scene/GroundShader.js) blends its edges into the grass with an irregular, slightly straw-coloured border, darkens the worn patches where the batters take guard, the bowlers land and follow through and the keeper stands, and draws the creases itself (popping, bowling and return creases and the wide guidelines at both ends) as crisp lines that stay sharp and even at any distance.
- **The outfield:** drawn by the same shader, in natural green: mowing stripes that look lighter or darker depending on which way you look along them, a fainter cross-cut, large dry and lush patches, finer variation in colour and roughness, a slightly different square, worn run-ups, a dashed 30-yard circle and unmown grass by the boards. A white boundary rope runs round the field inside the boards. The sky is a painted dome with soft clouds that drift, lit for day, evening or night.
- **Light and shadows:** sun, sky and a soft ambient light. The sun's shadow box follows the camera and is sized to what's on screen (snapped to whole shadow pixels so the edges don't shimmer), so players, stumps and the ball cast soft, sharp shadows in close views and still reach the whole ground from high up.
- **Ball effects:** the ball is its real size (it's enlarged only when it would be smaller than a few pixels far from the camera). A faint trail shows only at pace, a little dust kicks up where it pitches (more on a bouncer, very little on grass), and puffs show at bat contact and when the stumps are hit. Replays show them too.
- **Watching the ball:** fielders, the keeper, the umpires and the non-striker turn their heads (and a little of their upper body) to follow the ball. The bowler, the keeper and the close catchers (slips, gully, short leg) go up in appeal when there's a shout, turned to the umpire, and keep their arms up until he answers.
- **The ball:** a 3D model of a leather cricket ball (see Credits), red in Tests and white otherwise: the leather texture, a dark seam groove and six rows of raised stitching. The downloaded models were slimmed for the game by scripts/ball-model.html: both balls share one shape, the stitching was simplified from about 123,000 triangles to 11,000 and the textures resized to 1024 px, so the whole ball is about 1.1 MB instead of 18 MB. Until it has loaded, a ball painted in code stands in. New leather has a polish. As the ball gets older (over 80 overs for a red ball, about 25 for a white one) it loses its shine and picks up light scuffs, specks of mud and the odd grass mark. It spins in flight: backspin with the seam upright for pace, turning about its line of flight for spin, tumbling off the bat and rolling on the grass.
- **Variety:** each player gets a seeded height, skin tone, hairstyle and facial hair.
- **Keepers:** every keeper wears a stylised 3D cricketer with big gloves (see Credits). The download was a static mesh with no skeleton, so scripts/keeper-model.html rigs it: it puts a skeleton at the joints read off the mesh's shape and weights the skin along each limb and the trunk, with smooth hand-overs at the joints (the preview's test poses, arms down and a keeper's crouch, show it bending cleanly). It's simplified from 60,000 to 24,000 triangles. Its orange shirt and navy trousers are recoloured to the team's kit, keeping the shading, and to cream in Tests. It's driven the same way as the other players, and the ball shows in his gloves when he takes it.
- **Batters, bowlers and fielders:** all wear a Ready Player Me style 3D cricketer (see Credits), already rigged, for both sides and in the nets. The game still animates its own skeleton exactly as before; src/scene/RiggedBody.js copies that pose onto the model's skeleton every frame, then puts the model's hands where the game's hands are (on the bat grips when batting, round the ball when fielding) and its feet on the ground with two-bone IK. A player wearing it takes the model's torso proportions (spine, neck and shoulders), and the model's arms are lengthened to the game's, so the hands land exactly on the bat. scripts/fielder-model.html paints out the lettering, logo and number on its shirt (refilling each patch from the shirt around it so the folds carry across); in the game the shirt, trousers and trim are recoloured by texture region to the team's kit, or to whites in Tests.
- **Batting gear:** batters wear leg pads and use an SS bat, both 3D models (see Credits), made ready by scripts/gear-model.html. The bat is put in the game's bat frame (0.85 m from the top of the handle to the toe, the flat face forward, found by measuring the blade: the face is as wide as the blade, the back rises to a spine), so the hands, the swing and bat-on-ball work exactly as before. One pad is taken from the downloaded pair and simplified from about 72,000 triangles to 6,800 (the same shape and ribs; the file went from 2 MB to 540 KB), stood up along its long axis, turned so its straps are at the back, and centred on the leg it wraps round; each batter gets one on each shin bone (the other one mirrored), sized to his shin: from a little over the top of the foot to a knee roll about 18 cm above the knee, about 20 cm across, set a few centimetres off the shin so a bent knee stays inside. They move with the legs in every shot, run and dive. The bat never goes through them: whenever any part of the blade would be inside a pad (in the stance, at the non-striker's end, while running, and in a shot except right at contact, where the swing stays aimed at the ball), the bat is moved out the way that costs least (in front of the pad, then past one of its sides, and only as a last resort behind it, towards the legs), by the distance that clears both pads at once, and the hands go with it.
- **The grip:** while a batter holds the bat, the model's fingers curl round the handle (each finger joint bends by a set amount, the thumb less) and each hand is turned onto the handle like a batting grip: the knuckles along it with the little finger nearer the top, the top hand in front of the handle (the back of the hand to the bowler) and the bottom hand behind it, the palm against it; the arm then reaches the wrist there.
- **Helmets:** both batters wear a 3D cricket helmet (see Credits) with its grille, peak and screws, the shell in a dark shade of the team colour. It's fitted to the head as the player model has it (the vertices skinned to the head): centred over it, the dome just above the top of the head and sized to the head's width, on the head bone so it turns with the head. The player model's hair would poke through the shell, so each batter has his own copy of the mesh with the hair above the brow tucked in under the helmet. The model's two team logos are left out, and the shell and grille are simplified (11,800 triangles to 6,400). Batters still have no gloves.
- **Sizes:** each worn body is scaled to our leg length (so the animations' footwork fits) and then the whole player is scaled so his head is at a built-in player's height. Without that a long-bodied model stands tall and the stylised keeper (short legs, big head) stood about 2.3 m; now every body's head is at the same height in the same pose, within a few centimetres at the top of the hair.

Animations include separate fast, medium and spin bowling actions, every batting shot, a play-and-miss reaction, running, the batter's dive for the crease, fielding (ready, chase, high / chest / low catches, two-handed pickup, long barrier, left and right dives, throw, celebrate), keeping (crouch, take, stumping) and the umpire signals (out with the index finger raised, not out, four, six, wide, no ball, bye, leg bye, free hit).

**Replays** (automatic after wickets and boundaries, or **R** between balls) play the delivery from behind the bowler, from just before the delivery stride, then cut to a slow-motion second angle:

- **Bowled:** a low view of the stumps.
- **LBW:** side-on at pad height.
- **Catches and boundaries:** a camera following the ball.
- **Run-outs and stumpings:** side-on at the crease.

The stumps are whole at the start of each angle and break at the moment the ball hits, with the bails flying in slow motion. A **● REPLAY** tag shows which angle is playing.

### Batting animation

- **Stance and routine:** the batter waits side-on with knees flexed, a slight bend at the hips, head level and turned to the bowler, and hands together in front of the front thigh. The bat is grounded in front of the toes, between the feet, angled out from the pads with the face open to the bowler, so it's in sight from the bowler's end (it used to rest behind the front pad, hidden from the TV camera); he taps it on the crease two or three times, then pauses, while the bowler runs in. About 0.75 s before release he picks the bat up: hands to the waist by the back hip and the bat raised up and back towards the slips, the toe above head height and the face open, so from the bowler's end it shows over his shoulder instead of pointing straight back at the keeper behind his body. From there it goes up into the backlift as the ball is released.
- **Footwork:** batting clips place the feet, and two-bone leg IK plants them. Front-foot shots stride towards the ball with the knee bent, the head over the front knee and the back heel coming up. Back-foot shots go back and across. The sweep goes down on the back knee.
- **Swing:** each shot is keyframed through backlift, downswing, contact, follow-through and finish. The keys are joined by a smooth spline, so the bat travels in a curved arc and keeps its speed through the ball instead of stopping at each key. Drives come down vertically and finish high over the front shoulder. The pull and hook turn the hips and roll over the ball.
- **Defence:** the blocks are played with a still bat, not a swing, in six phases: the backlift; the feet move; the hands bring the bat down close to the body (the toe comes down from the gully side, past the elbows, never through an arm); the bat arrives just before the ball and stops, handle ahead of the blade and face to the bowler so the ball goes down; it gives a couple of centimetres as the ball hits it and the shape is held while the ball drops dead; then the batter steps back into the stance. The **forward defence** strides to the pitch of the ball with the front foot turned out, the forward lean coming from the hips, head over the ball, and meets it beside and just ahead of the front pad, never inside it. The **back-foot defence** has its own footwork: the back foot goes back and across, the weight goes back over it and the front foot is drawn back towards it, so the bat comes down in front of both pads with the top hand and front elbow high. The bat, the body and the feet all go to the ball's line together: a ball at the body has the batter step back and in line; a rising ball has him up on his toes with the bottom elbow out, meeting it higher up the blade so the hands stay about face high; and if the front pad would be in the bat's way, that foot lands a little further out of it. In matches every clean block meets the ball on the middle of the face (within a few millimetres of the middle of the bat at the moment the game decides the contact), and none of the bat, the hands or the arms passes through the body or the pads, on any line or height, from the stance to the stance again.
- **Arms:** both hands stay on the handle through arm IK with authored elbow directions (a high front elbow on drives). If a pose puts the bat out of reach, the bat is drawn in towards the shoulders rather than the hands leaving it.
- **Contact:** when a shot starts, the game works out where the ball will be at contact. It nudges the swing (and the body's lean) so the middle of the bat meets it. In testing, clean contacts land within about 3 cm. When the game decides the ball beat the bat, the bat is pulled off the line, and edges move it slightly to the inside or outside.
- **Stability:** during a shot the batter stays anchored at the crease. The clip moves the body, so nothing jumps when the run starts.

A match frame is about 110 draw calls. Characters are about 9.5k triangles each (13k for a batter with helmet and bat), or about 5.4k (8.2k) on Low graphics. Animating and solving the IK for all 15 players takes about 0.15 ms per frame.

To inspect them, open `/?debug=characters` (developer tool) with `&view=front|back|side|three|face|bat`, the batter views `bbehind|bside|bfront|bpoint`, and optionally `&anim=<clip>&t=<seconds>&only=0`. Add `&ball=x,y,z&aim=1` to put a ball in the first batter's space (+x towards the bowler, +z the off side) and steer the shot onto it, the same way the match does, and `&body=fielder` to have the batters wear the rigged model (with its pads) they wear in a match.

## Credits

- Ball: "Cricket Ball (Sports)." (https://sketchfab.com/3d-models/cricket-ball-sports-b13a0d69d6ca48d4b125de2cc2e7f940) and "Cricket Ball (Sports) (White)." (https://sketchfab.com/3d-models/cricket-ball-sports-white-f7fb5ae0d11e4d37a2d9ebccfcba5592) by Rohit Pawar (https://sketchfab.com/rohit8999), licensed under CC BY 4.0 (http://creativecommons.org/licenses/by/4.0/). Simplified for the game (stitching reduced, textures resized, one shared shape).
- Bat: "Cricket BAT 3D model SS" (https://sketchfab.com/3d-models/cricket-bat-3d-model-ss-757ec245077b4957820ad84ee746ecd6) by knitro_vedant (https://sketchfab.com/knitro_vedant), licensed under CC BY 4.0. Adapted for the game: scaled to the game's bat and turned so its face is forward.
- Leg pads: "cricket leg ped" (https://sketchfab.com/3d-models/cricket-leg-ped-42f912de462d4522828ae04ca2363757) by arogeek (https://sketchfab.com/arogeek), licensed under CC BY 4.0. Adapted for the game: one pad of the pair, stood up and centred on the leg (mirrored for the other leg).
- Helmet: "Cricket Helmet_V1" (https://sketchfab.com/3d-models/cricket-helmet-v1-9b608ca09b8d46fd8579986d22c7ecb7) by pradeepaanandhi5420 (https://sketchfab.com/pradeepaanandhi5420), licensed under CC BY 4.0. Adapted for the game: turned to face forward, its logos left out, split into shell, grille and screws (the shell coloured per team), two slivers in the shell closed.
- Stadium: "Cricket stadium" (https://sketchfab.com/3d-models/cricket-stadium-b4b9964dacc9444e8a265a81fca22afb) by Hassnain_ALy (https://sketchfab.com/Hassnain_ALy), licensed under CC BY 4.0. Adapted for the game: scaled and turned, boundary boards lowered, its pitch, ground and seat blocks left out (the game seats the stands itself), scoreboard showing the match.
- Players (batters, bowlers and fielders): "indian male character" (https://sketchfab.com/3d-models/indian-male-character-0baf0a4bbe314764a8d7b639e8f600ca) by Aashutosh Dabhade (https://sketchfab.com/adabhade17), licensed under CC BY 4.0. Adapted for the game: the shirt's lettering and number painted out, kit recoloured per team.
- Keeper: "Stylized Cricketer" (https://sketchfab.com/3d-models/stylized-cricketer-8bb84d0f58dd4dac9d85d3a2e02c176b) by kanesk06 (https://sketchfab.com/kanesk06), licensed under CC BY 4.0. Adapted for the game: simplified, rigged with a skeleton and skin weights, kit recoloured per team.

The credits also show in the game: main menu → **Credits**.

## Known limitations

- All batters are right-handed and all bowlers bowl right-arm over the wicket.
- There's no Super Over (a tie stays a tie), no DRS, no powerplay fielding restrictions, and no overthrows beyond the occasional wild throw.
- Fielders catch and stop the ball automatically. You only control the throw.
- Players are procedural low-poly models. There's no GLTF loading yet, though `PlayerModel` is the single place to swap one in.
