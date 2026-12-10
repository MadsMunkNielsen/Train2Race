# Train2Race v0.1

The development stages below (drafts 2–3, V4–V6) all lead up to this first version, 0.1.

**In 0.1**
- **Accounts:** the app opens on Log in / Create account (email and password) and stays signed in on that phone. The plan is saved to the account, so it follows you to another phone. Settings → Account has Log out and Delete account.
- **Coaches:** Create account → Coach makes a coach account with a username. An athlete enters that username in Settings → Coach (the coach doesn't accept). The coach's app then shows that athlete's plan on every tab, with a switcher under the top bar to change athlete. The coach builds and changes the sessions with the same build tools, and can add any kind of session whatever the athlete's program (runs, rides, swims, bricks and gym, e.g. swims for a hybrid athlete), and sees the workouts the athlete has done. The athlete makes the program first (Running, Ironman or Hybrid → Own program).
- **Matching by day:** a synced run, ride or swim only completes a session planned for that day (morning or evening session by start time). A run on a rest day shows on Today as "not in your plan" instead of ticking off tomorrow.
- **Rides in running plans** go on days you don't run (any number of runs, 2 included) and last about twice an easy run, 45 min to 2 h.
- **Session details for every sport:** a done run, ride, swim or brick shows "Your run / ride / swim / brick" with each step's target next to what you did (pace per km, pace per 100 m, or watts). Tap it for the route, totals, a lap chart (bar width by distance, height by speed or power, the value on the bar and the target band behind it) with a lap table, splits (per km, per 5 km on the bike, per 100 m in the pool), charts of pace or speed, power, elevation and heart rate, and time in heart-rate zones (from your max heart rate, or an estimate from your synced sessions). A brick's ride and run come from the watch as two activities; the session joins them, and the details screen has a Ride / Run switch. Garmin sends the per-second data (power included); COROS sessions get it from each activity's FIT file.
- **Hybrid plans:** the Calculator has a 1RM tab (weight and reps → estimated one-rep max by Epley, with the weight and reps at 100 % down to 50 %), and the folded Estimated lifts card on Plan shows the lift you pick from its list.
- **Today** runs This week → Coming up → Your progress → Workout guides.
- **Gym sessions, set by set:** Begin workout lists every set with the plan's reps and kg filled in. Change them to what you lifted, tick each set off, then Finish workout. The session is marked as done, "Your session" shows the plan next to what you lifted (sets done, volume), and the Lifts progress uses what you actually lifted.
- The server address is built in (`https://train2race.onrender.com`); Settings no longer asks for it.
- COROS connects and syncs: sign-in for the regional COROS address with the `mcp.tools` scope, and workouts and activities in COROS's actual formats.
- Own programs can be rearranged like generated plans.
- **Your progress on Today:** under This week, a chart of your estimated race time from the start of the plan to now and on to race day, with start → now for 5K to marathon (swim, bike and run for Ironman). Hybrid plans add a Lifts view: each lift's estimated one-rep max over time.
- **Training load and what it trains:** every session shows its load (Light, Moderate, Hard, Very hard) and the quality it builds, such as aerobic base, lactate threshold, VO₂max, endurance, strength or conditioning.
- **Gym sessions count in hybrid plans:** the cardio load of a gym, Hyrox or CrossFit session comes off the easy runs in the 3 days after it, and a hard session adds a note to the next day's key run. Add, move or delete a gym session and the following days re-balance.
- **A real taper:** the hard sessions shrink with the week instead of squeezing the easy runs, and the last long runs come down gradually with a marathon-pace finish.

A Runna-style training plan app for iPhone, for running races and now **Ironman 70.3 and full Ironman**. It has four tabs (**Today**, **Plan**, **Calendar**, **Calculator**), a workout screen that shows only the session layout, two-way sync with **Garmin or COROS** watches, and fine-tuning suggestions when you miss your targets.

**New in V6**
- **Three buttons at the top of every session:**
  - **Mark as done**, for a session done without a watch, or without starting the workout on it. It counts as completed (distance as planned) and isn't counted as missed by fine-tuning. A run that syncs later still shows up.
  - **Skip workout.**
  - **Not feeling 100%**, which swaps in an easier version for that day:
    - sets of 3 or more reps lose about a quarter of their reps (6 × 400 m → 4 × 400 m);
    - continuous running, riding and swimming is about 20 % shorter;
    - work steps run 5 s/km slower, ride at 5 % less power or swim 3 s/100 m slower;
    - a time trial becomes an easy run.

    The title, subtitle, distance and time update, a note says what changed, and tapping again restores the full session. Warm-ups, cool-downs, strides and swim drills stay; the race can't be eased.

  Skipped and ticked-off sessions come off the watch calendar; an easier session replaces the full one on the watch.
- **Treadmill** for runs (Outdoor / Treadmill, like the indoor trainer for rides; bricks get Outdoor / Indoors). Each run step becomes a time at its pace with the treadmill speed in km/h (e.g. 3 km easy → 18 min at 10.0 km/h), with a tip to set a 1 % incline. That version goes to the watch.
- **Plan overview, Ironman:** Training time and Sessions stay large at either side, with swim, bike and run as three small lines between them: km done, then the planned km in grey.
- **Estimated race times** now sit in a fold-out card under the plan overview, before the weeks.
  - Folded: the goal race's estimate.
  - Unfolded: "Current" and "In N weeks" for 5K, 10K, half and marathon on running plans, or swim, bike and run with icons on Ironman plans, each with the gain in green ("-2m 23s").
  - Ironman estimates now assume FTP and swim pace improve with the plan (about 7 % and 3.5 % for an intermediate athlete over 16+ weeks), and the race session's target matches.
- **Plan overview, both plan types:** tap a week in the chart and the totals switch to that week (hours, km per sport, sessions; distance and runs for running plans), with the week's dates and phase. Tap it again, or "Whole plan", for the whole programme.

**New in V5**
- **Sign in with Apple** replaces the anonymous device accounts. In Settings → Your watch → Real watch, the Apple button comes before Connect Garmin / COROS.
  - The server hands out a one-time nonce, the iPhone shows Apple's sheet, and the server checks the identity token against Apple's keys (issuer, bundle id, expiry, nonce), then starts a session. Only a hash of the session token is stored, and the token itself sits in the iPhone keychain.
  - Phones that already have a device account send it along once, so that account becomes the Apple account and keeps its watch connection (or is merged into an existing Apple account).
  - Sign out, and **Delete account**, which removes everything the server holds and, with an Apple key configured, revokes Sign in with Apple, as App Store guideline 5.1.1(v) expects.
- **A real database.** The server runs on Postgres, either your hosted one (`DATABASE_URL`) or an embedded Postgres (PGlite) on disk when none is set. Schema migrations run at start-up and are safe with several servers.
  - Watch tokens are encrypted at rest with `TOKEN_ENCRYPTION_KEY`.
  - `npm run db:import-json` moves the old JSON file over.
- **Heart-rate targets** (Settings → Run targets → Heart rate, plus your max heart rate).
  - Easy, steady, marathon, half, threshold and 10K steps get a bpm range: 65–78 % of max for easy, 80–87 % for marathon, 88–92 % for threshold. The ranges show in the app and go to Garmin (HEART_RATE targets) and COROS.
  - Reps at 5K pace or faster and time trials keep their pace, because heart rate lags behind short efforts. Rides keep power and swims keep pace.
- **Drag-and-drop** in Plan → Rearrange. Hold a session for a moment, then drag it onto another day; the day under it lights up. Tap-to-move still works, with the same rules and warnings.
- **Dark mode** (Settings → Appearance: System, Light or Dark). In dark mode:
  - the page is black and the cards dark grey;
  - buttons and chips filled with ink turn white with black text;
  - the race and result cards are a raised dark grey.

  The workout colours stay the same. Switching takes effect straight away, with no restart.

**New in V4: Ironman 70.3 and full Ironman**
- **Setup starts with the program.** Running → 5K / 10K / half / marathon, as before. Ironman → 70.3 or full, then race date, level, sessions per week per sport (swim and bike 1–5, run 1–6), training days, long-ride and long-run days, double days, injury proneness, current volume per sport (swim m/week and longest swim, bike km/week and longest ride, run km/week and longest run), FTP, usual ride speed, usual swim pace per 100 m, and run times.
- **Double days are required when the sessions don't fit**: 9 sessions on 6 days asks for at least 3. The long-ride day is never a double day.
- **Bike:** every ride is in kilometres with one power target in watts, rounded to 5 W, from your FTP (endurance 68 %, tempo 82 %, sweet spot 90 %, threshold 100 %, VO2 112 %, race power 78 % for 70.3 and 70 % for full). Watches get ±3 %. Sessions: endurance rides, sweet spot, threshold, VO2 and tempo intervals, and long rides that add tempo or race-power blocks as the race gets closer.
- **Indoor trainer:** every ride (and the ride of a brick) has an Outdoor / Indoor trainer switch on its workout screen. The indoor version has the same watts in minutes, and that version is what goes to the watch.
- **Swim:** metres with a pace per 100 m, from your usual pace (CSS = usual pace − 6 s). Pool sessions have a warm-up, drills, a main set (CSS, endurance, speed or a long swim) and a cool-down, with timed rests at the wall. Swim paces are whole seconds, not 5 s steps.
- **Bricks** (ride straight into a run) every week in build and peak and every other week in base, never in lighter weeks. The brick's run replaces one easy run.
- **Same layout as running:** Today's hero, the week strip, the Plan overview (in hours instead of km), week cards with AM/PM, the Calendar, workout screens and guides (new Swim, Bike and Brick guides with walkthroughs). Plan filters include Swim, Bike and Brick.
- **Growth limits:** runs keep the 10 %-per-90-days rule on your longest run. Rides and swims can grow 10 % every two weeks from your longest, since they load the body less. The full-Ironman long run is therefore often shorter than in a marathon plan; setup says so when it happens.
- **Scheduling:** sessions are placed so a day never has two of the same sport or two hard sessions when the week has room, and hard days are not back to back.
- **Race week and race day:** openers (a short brick and a short swim with race-pace bits), then the race with swim, T1, bike, T2 and run. The finish estimate (legs and total) is shown in setup, on Today and in Plan.
- **Sync:** rides and swims now come back from Garmin and COROS and only complete sessions of the same sport. Garmin gets CYCLING, LAP_SWIMMING (25 m pool) or MULTI_SPORT workouts with POWER targets; COROS gets its cycling and swim sport types with power or pace /100 m targets.

**Earlier in draft 3:**
- **Calculator tab** (4th tab). Every time and pace field accepts the same loose input as setup (45.00, 4500, 4.30 and so on).
  - **Pace:** a distance and time give pace /km, km/h and 400 m split.
  - **Time:** a distance and pace give finish time and splits.
  - **Equivalent:** a race result gives its VDOT, equivalent times from 1500 m to the marathon (e.g. 5 km in 20:00 → 10 km in 41:28, half in 1:31:50, marathon in 3:11:17) and training paces.
  - All results use the Daniels VDOT formulas behind the plan.
- **Sessions rebuilt to match Runna's layout.**
  - Walking rests after interval reps are 60 s up to 400 m, 90 s up to 1 km and 2 min beyond. After tempo and race-pace reps they are 60 s per km, from 90 s to 3 min.
  - Interval sessions walk 90 s after the warm-up. Rolling reps, over/unders and on/off kilometres run without stopping and then walk 90 s.
  - "X into Y" is now a block of X reps, a 60 s rest, then a block of Y reps (6 × 600 m then 7 × 200 m; 4 × 800 m then 8 × 400 m).
  - Drop sets run each distance twice, 5 s/km faster every block. Pyramids run the short reps fastest.
  - New formats: Tempo 3-2-1, On/off kilometres, Rolling 300s/400s/500s and Progressive run.
  - Small weeks drop reps rather than changing rep distances.
- **Long runs are built from blocks.** They rotate between a progressive long run (easy start, faster stretches, 1 km easy) and block long runs with two blocks (e.g. 2 × 6 km) or one (e.g. 12 km). Blocks run at steady pace in base and lighter weeks and at marathon pace in build and peak. The workout screen shows the block pace.
- **Time trials in lighter weeks.** Every other cutback week (never in the last 3 weeks before the race) swaps its hard session for a 3, 5 or 10 km time trial. The distance depends on goal, level and volume. The trial pace is the estimated race pace for that distance plus 2 % (at least 5 s/km), rounded to 5 s. The session is: warm up, 3 min walk, trial, 3 min walk, cool down.
  - Running it faster than the estimated race pace suggests raising your paces, using the fitness the result shows. Running more than 2 % slower than the trial target suggests easing them. A trial result takes priority over the other pace rules.
- **Workout guides on Today.** Tiles at the bottom of Today open a guide for each kind of session: easy, long, recovery, tempo, intervals, fartlek, race pace, time trial and race.
  - Each guide has an animated walkthrough of the session. Press play and a playhead runs across the session's structure while each step (distance, pace and how it should feel) is shown in turn.
  - It also covers what the session is, why it helps, how to run it, the formats you'll see, your paces today and where the session appears in your plan.
- **Walking rests on a timer.** Every rest between reps (intervals, tempo, race pace, ladders, pyramids, drop sets, strides) is a timed walk, for example 1 min after 400 m or 2 min after 800 m. Watches get it as a timed rest step. Fartlek floats stay as running floats, since running through is the point of a fartlek.
- **Combo intervals:** paired reps such as 1 km into 200 m, 800 m into 400 m, 600 m into 800 m, 1.2 km into 400 m, 400 m into 200 m, 2 km into 400 m, 1 km into 600 m and 1.6 km into 400 m. Each pair has a short walk between the two reps and a longer walk after. Three of every seven interval days are combos, and base-phase speed days alternate a ladder with a short combo.
- Plan: weeks that are over start folded (tap to open). Every week shows a progress bar with one segment per workout, plus workouts done and km run against planned.
- Paces are always whole 5 s/km steps, and watches get ±5 s/km around them.
- In the Plan tab, the AM and PM sessions of a double day are joined by a grey line. On Today, each block of a double day in the week strip opens its own session.
- Each tab now has the TRAIN2RACE logo (white version) at the top left, the tab name centred and Settings at the top right. This bar stays in place while the page scrolls. Brand files are in `app/assets/brand/`.

**New in draft 3**
- **COROS** alongside Garmin. Pick the brand in Settings; sessions go to the COROS calendar and runs come back with laps.
- **Forgiving time entry.** `1:36:00`, `1.36.00`, `1,36,00`, `1 36`, `1h36`, `13600`, `136` or `21.5` (21½ min) all work. Each field shows how it was read ("Reads as 1:38:00").
- **Weekly km is required**, and the plan's first week starts from it.
- **Level**: Beginner, Intermediate, Pro or Pro+. It sets session size, the number of hard days (1–3), the ramp rate and peak volume.
- **Double days**: choose the days that take a morning session plus a short evening recovery run. They show as AM/PM everywhere.
- **Longest run in the last 90 days** is required. No training run may exceed it by more than 10 % in the first 90 days, then another 10 % for each 90 days after that (14 km → 15.4 km → 16.9 km …).
- **More session variety**: pyramids, drop sets (faster each rep), ladders, over/unders, cruise intervals and progression runs, on top of classic intervals, tempo, fartlek and race pace.
- **No hill sessions.**

**New in draft 2**
- You choose the **race date** (and optionally the event name) in setup. The plan counts down to that day, whatever weekday it falls on.
- **One target pace** per step (for example 4:20 /km) instead of a range. The watch still gets a small tolerance band so it doesn't nag.
- **Everything is in km.** Every running step is a distance. Minutes appear only for walking rests (on a timer) and as a workout's estimated time on its detail screen.
- **Plan overview** at the top of the Plan tab, like Runna's: stacked gradient blocks per week, filters by run type, distance and runs completed, and Week / Month / All views.
- **Rearrange** sessions within a week in the Plan tab. Tap a session, then tap a day: it moves, or swaps with what's there. You're warned about back-to-back hard days, and moves are kept when the plan adapts.
- **Estimated race times** for 5K, 10K, half and marathon, today and on race day, plus a countdown card on Today.
- A full **visual redesign**: Barlow / Barlow Condensed type, workout-type gradients, new icon and splash.

```
Train2Race/
├── app/      Expo (React Native + TypeScript) iPhone app
│   └── src/
│       ├── app/          screens (Expo Router): onboarding, (tabs)/index|plan|calendar|calculator, workout/[id], guide/[type], settings
│       ├── engine/       pure TypeScript training engine + unit tests (triPlan.ts and triSessions.ts for Ironman)
│       ├── components/   UI building blocks
│       ├── services/     watch client, sync, and the account (email sign-in, plan saved to it)
│       └── store/        app state (zustand, persisted on device)
└── server/   Node + TypeScript backend: email accounts, Postgres, Garmin and COROS (OAuth, workout push, activities)
```

React Native is the same stack Runna uses for its iPhone app. You can run this draft on your phone today with Expo Go, with no Mac needed, and build it for the App Store later with EAS.

---

## 1. Run it on your iPhone (5 minutes, no Garmin account needed)

1. Install Node 20+ on your computer and the **Expo Go** app on your iPhone.
2. ```bash
   cd app
   npm install
   npx expo start
   ```
3. Scan the QR code with the iPhone camera. The app opens in Expo Go.
4. Go through setup: Running or Ironman, then the race, date and name, level, sessions per week, training days, long days, double days, injury proneness, current volume and longest sessions, bike and swim fitness (Ironman), and current run times.
5. Create an account on the first screen, then connect a watch in **Settings (gear on Today) → Your watch**: pick Garmin or COROS, then Connect.

Other commands: `npm test` runs the engine tests, `npm run typecheck`, and `npx expo start --web` opens it in a browser.

---

## 2. How the plan is built (`app/src/engine`)

| Input | What it changes |
|---|---|
| Current times (5K/10K/half/marathon) | Fitness estimate (Jack Daniels' VDOT, weighted towards the distance closest to your goal), which sets every pace zone |
| Runs per week (2–6) | Sessions per week; 1 quality session at 2–3 runs, 2 at 4+ |
| Available days + long-run day | Run days are picked to avoid back-to-back days; quality sessions avoid the day before and after the long run and each other |
| Injury proneness | Weekly increase 10 % / 7 % / 5 %, a recovery week every 4 / 4 / 3 weeks, fewer hard sessions and a lower long-run peak for "often injured" |
| Level | Beginner / Intermediate / Pro / Pro+: hard-session size ×0.75 / 1 / 1.2 / 1.4; sessions start bigger and progress faster for higher levels; at most 1 / 2 / 2 / 3 hard days a week; ramp −2 / 0 / +1 / +2 %; peak volume ×0.9 / 1 / 1.12 / 1.25 |
| Weekly km now | Week 1 volume (at least 2.5 km per run) |
| Longest run, last 90 days | Cap on any training run: +10 % for the first 90 days, compounding per 90 days. Long runs start at or below it and build gradually. The race itself is exempt. |
| Double days | Those days are always run days. The evening run is a recovery run sized below that day's easy runs (3 / 5 / 6.5 / 8 km at most by level), skipped on the long-run day and in race week. Its km come out of the weekly total. |
| Goal + race date | Phases: Base → Build → Peak → Taper, long-run progression (up to about 30 km for a marathon). The race goes on the chosen date. The six days before it get one sharpener 3–5 days out, short easy runs and a rest day before the race. Races more than 30 weeks away start training 30 weeks out. |

* **Sessions:** every step is a distance, and there are no hills.
  * Interval days rotate through a 7-session cycle: classic intervals (6 × 800 m), combo sets (such as 1 km into 200 m), pyramids (400–800–1200–800–400 m), drop sets (1600 m at threshold, 1200 m at 10K pace, 800 m at 5K pace, 400 m at interval pace) and ladders (200 → 1000 m at 5K pace). Combos keep their named distances: on a small week they drop sets, or switch to a smaller combo, rather than becoming odd distances.
  * Rests between reps are timed walks: 0.3 s per metre of the old recovery jog after interval or faster reps, 0.225 s per metre after tempo or race-pace reps, rounded to 15 s, from 30 s to 3 min. Combos have their own short and long walks.
  * Tempo days rotate continuous or split tempo, over/unders (1 km at 10K pace + 1 km at marathon pace), cruise intervals (1.6 km reps) and progression runs (easy → steady → marathon → threshold).
  * Also: easy runs (with 100 m strides), long runs (with steady or race-pace finishes), fartlek, race pace and race-week sharpeners.
  * Session size grows with your level and through the plan, and the hard part is capped as a share of weekly volume.
* **Paces:** Daniels' equations, checked against the published VDOT tables (for VDOT 50: threshold 4:15 /km, interval 3:55 /km). Each step shows one target pace, rounded to the nearest 5 s/km (4:53 → 4:55). The watch gets that pace ±5 s/km as its target range, which the app does not show. Paces improve gradually across the plan.
* **Estimated race times:** equivalent times from the current fitness estimate and from the projected race-day fitness. Accepted fine-tuning changes both.
* **Rearranging:** moves are stored separately (`session → new date`) and reapplied whenever the plan is rebuilt, so they survive fine-tuning. Only sessions from today onward can move, only within their week, and never the race.
* **Every day** is either a structured run or a rest day.
* **The plan is deterministic.** The app stores only your answers and accepted adjustments and rebuilds the plan from them, so a regenerated plan never changes your past.

### Fine-tuning (`adaptation.ts`)
After each sync, synced runs are matched to planned sessions (same day, or ±1 day if you moved a run) and compared with the targets. A run done as the Garmin workout has one lap per step, so every interval is judged on its own.

| Trigger | Suggestion | On accept |
|---|---|---|
| 2 of the last 3 key sessions > 3 % slower than target | Adjust your paces | Paces slower from tomorrow (−1 to −3 VDOT, depending on the gap) |
| Last 3 key sessions all > 3 % faster, full distance | Raise your paces | +1 VDOT from tomorrow |
| 2+ missed sessions in 7 days, or 2 of the last 4 runs < 80 % of planned distance | Lighten the next two weeks | Easy + long runs −15 % (−20 % if often injured) for 14 days |
| 3 of the last 4 easy runs > 5 % faster than the easy range | Easy runs are too fast | Information only |

The card shows the before → after paces and the runs behind it. Nothing changes until you tap **Apply to plan**. The same suggestion won't come back within 7 days.

---

## 3. Watch integration: Garmin and COROS

```
iPhone app ──(HTTPS, bearer token)──► Train2Race server ─(OAuth2 PKCE)──► Garmin Connect (Training + Activity API)
     ▲                                     │        └────(OAuth2 PKCE)──► COROS (official MCP endpoint)
     └──────── GET /v1/activities ─────────┘   Garmin pushes runs to webhooks; COROS runs are fetched on sync
```

### COROS
The server talks to **COROS's official MCP endpoint** (`https://mcp.coros.com/mcp`). This is COROS's self-service developer route, so **no partner application is needed**.
* **Sign-in:** standard OAuth 2.0. The server discovers COROS's sign-in endpoints, registers itself as a client on first use (scopes `openid mcp.tools offline_access`), then signs the user in with PKCE. `mcp.coros.com` names its regional instance (e.g. `mcpeu.coros.com/mcp`) as the resource, and the server signs in for and calls that address.
* **Plan → watch:** `createScheduledWorkout` puts the next 7 days of sessions on the COROS calendar, and `updateScheduledWorkout` changes them in place.
* **Watch → app:** `querySportRecords` (a text list), `queryActivityLapData` (laps of the workout's steps, distances in cm) and `queryActivityFitFileDownloadUrls` (the FIT file, for the charts) fetch runs and rides whenever the app syncs. This route has no webhooks. The app sends its time zone, since COROS gives start times in UTC.
* **Formats:** the course layout (`sportType`, `courseName`, `sections` with `sectionType` / `targetType` / `intensityType`) and the activity text follow what the [ai-running-coach](https://github.com/mmornati/ai-running-coach) project read back from a live account. COROS takes running and cycling sessions from apps, not swims.

**Limits of this route:**
* COROS does not let apps delete or move scheduled sessions. When you move or delete a session, the app tells you to remove the old one in the COROS app.
* Sessions can be scheduled at most 90 days ahead.
* FIT downloads are capped at 50 a day (not used here).

**Setup:**
1. Set `PUBLIC_BASE_URL`. `COROS_MCP_URL` can stay at its default.
2. Start the server.
3. In the app: **Settings → Your watch → COROS → Connect COROS**.
4. Optional: `npm run coros:schema` in `server/` prints the live tool schemas and a sample of activities, to check `server/src/coros/mapper.ts` against.

**Partner API (later):** COROS's Partner API adds webhooks and training-plan push, and needs an application to api@coros.com. Its credentials plug in through `COROS_CLIENT_ID` / `COROS_CLIENT_SECRET`.

### Garmin

Garmin's official API needs a server for two reasons. The token exchange requires a **client secret**, which must not ship in an app. And on the entry ("Starter") tier, run data is **pushed to your webhooks**; there is no pull.

* **Plan → watch:** the app keeps the next 7 days of sessions on your Garmin Connect calendar (Training API). If the plan changes (for example after a fine-tuning), the changed sessions are replaced automatically. The workout screen also has **Send to Garmin**.
* **Watch → app:** Garmin pushes activity summaries and details (laps and samples) to the server. The app pulls them on open and on pull-to-refresh, and computes per-step results from the laps.

### Setup
1. Apply for the **Garmin Connect Developer Program** (business developers, free once approved). The Starter tier includes the Training API and the Activity API.
2. In the developer portal, create an app and note the **client ID/secret**.
   * OAuth redirect URL: `https://YOUR_SERVER/garmin/oauth/callback`
   * Enable **Training API** (workout import) and **Activity API** (activity export).
   * Push notification URLs, set in the Endpoint Configuration tool (https://apis.garmin.com/tools/endpoints, sign in with the client ID/secret), each on **Push**. With a `GARMIN_WEBHOOK_TOKEN`, put it in the path as `/garmin/webhooks/YOUR_TOKEN/activities`: the tool drops `?token=` when saving.
     * Activities → `/garmin/webhooks/activities`
     * Activity Details → `/garmin/webhooks/activity-details`
     * Deregistrations → `/garmin/webhooks/deregistrations`
     * User Permissions Change → `/garmin/webhooks/permissions`
3. Run the server on an HTTPS URL (Fly.io, Render, Railway or a VPS; `server/Dockerfile` is included; use `cloudflared`/`ngrok` for local testing):
   ```bash
   cd server
   cp .env.example .env   # fill in GARMIN_CLIENT_ID / SECRET / PUBLIC_BASE_URL, APPLE_AUDIENCES, TOKEN_ENCRYPTION_KEY, DATABASE_URL
   npm install
   npm start              # or: npm test
   ```
4. In the app: **Settings → Your watch → Garmin → Connect Garmin**. You approve on Garmin's page and return to the app.

**Hosted web build (EAS Hosting, added to the home screen):** set `CORS_ORIGINS` on the server to the web build's origin, e.g. `https://train2race.expo.app`. That lets the page call the API and lets Garmin and COROS send the browser back to it after consent. On the web the app leaves the page for the consent screen (no popup) and comes back to its start page.

### Accounts and database
* **Database:** set `DATABASE_URL` to a Postgres server (Fly, Render, Railway, Neon, Supabase, RDS…), or leave it unset to use the embedded Postgres in `DATA_DIR` (default `./data/pg`). Migrations live in `server/src/db/migrations.ts` and run when the server starts.
* **Tokens:** set `TOKEN_ENCRYPTION_KEY` to any long random string, so Garmin, COROS and Apple tokens are encrypted in the database. Keep it safe: without it, users must connect their watches again.
* **Accounts:** email and password (`/v1/auth/signup`, `/v1/auth/login`), scrypt-hashed. The account holds the watch connection, synced activities and the plan (`/v1/state`). Device accounts from before keep working and become (or merge into) the email account on sign-up or log-in.
* **From the draft's JSON file:** `npm run db:import-json -- ./data/db.json`. Device accounts keep their ids and tokens, so installed apps stay signed in.
* **Sign in with Apple** (older installs only; the app no longer asks for it, but their sessions keep working):
  1. Enable the *Sign in with Apple* capability for your App ID. `app.json` already has `usesAppleSignIn` and the plugin, so EAS adds the entitlement.
  2. Set `APPLE_AUDIENCES` to your bundle id. Add `host.exp.Exponent` to try it in Expo Go.
  3. For revoking on account deletion, also create a Sign in with Apple key and set `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY`.
* **Development:** `DEV_LOGIN=1` allows calls from localhost (for `npx expo start --web`) and `POST /v1/auth/dev`, used by the server tests. Never set it in production.
* **Tests against a Postgres server:** `TEST_DATABASE_URL=postgres://… npm run test:postgres` (it empties the tables).

### Server API (used by the app)
| Method | Path | |
|---|---|---|
| POST | `/v1/auth/signup` | `{ email, password, username? }` → `{ token, user }`. A `username` makes a coach account. A device account's token in `Authorization` becomes this account. |
| POST | `/v1/auth/login` | `{ email, password }` → `{ token, user }` (401 wrong, 429 after 10 wrong in 15 min). A device account's token in `Authorization` is merged in. |
| GET / PUT | `/v1/state` | the app's saved plan and progress: `{ data, updatedAt }` / `{ data, base }` → `{ updatedAt }`. With `base` (the `updatedAt` last seen, `null` for none) it saves only if nobody saved since, otherwise 409 `{ current: { data, updatedAt } }`. `?client=<athlete id>`: a coach reads an athlete's, and saves only its `planInput`. |
| PUT / DELETE | `/v1/account/coach` | `{ username }`: make that coach account your coach (404 if none) / remove your coach → `{ user }` |
| GET | `/v1/coach/clients` | coach accounts: the athletes who named you → `{ clients: [{ id, email, name }] }` |
| POST | `/v1/auth/apple/nonce` | one-time nonce for the next Apple sign-in → `{ nonce }` (older installs) |
| POST | `/v1/auth/apple` | `{ identityToken, nonce, authorizationCode?, fullName?, email? }` → `{ token, user }`. A device account's token in `Authorization` is upgraded or merged. |
| GET | `/v1/me` | `{ user }` |
| POST | `/v1/auth/signout` | ends this session |
| DELETE | `/v1/account` | deletes the account and its data; revokes Sign in with Apple when configured |
| POST | `/v1/auth/dev` | development only (`DEV_LOGIN=1`): sign in without Apple |
| GET | `/v1/watch/{garmin\|coros}/status` | `{ connected, permissions }` |
| POST | `/v1/watch/{garmin\|coros}/connect` | `{ appRedirectUri }` (an app scheme, or a URL on a `CORS_ORIGINS` origin) → `{ authorizeUrl }` |
| DELETE | `/v1/watch/{garmin\|coros}` | disconnect |
| PUT / DELETE | `/v1/watch/{garmin\|coros}/workouts/:id` | create/replace or remove a scheduled workout → `{ externalId, scheduleId, note? }` |
| GET | `/v1/activities?since=YYYY-MM-DD` | runs, rides and swims from both platforms, with laps and `sport` (`&client=` for a coach's athlete) |

---

## 4. What's verified, and what isn't yet

**Verified here**
* App: 113 unit tests. They cover:
  * paces vs the Daniels tables, forgiving time and km parsing, scheduling rules, and every goal × runs × risk combination;
  * weekly-km start, the 90-day longest-run rule, levels, double days, session variety and no hills;
  * race on any weekday, far-away races, km-only steps, rearranging, race estimates, adjustments, matching and fine-tuning triggers;
  * Ironman 70.3 and full: sessions per sport each week, double days, no two sessions of one sport on a day, growth limits per sport, power in 5 W steps from FTP, swim paces, bricks, race-day legs and estimate, the indoor version, and rides only completing rides;
  * heart-rate ranges from max heart rate (and which zones keep pace), kept through fine-tuning, and on Ironman runs and bricks;
  * the app's device-account flow against a fake server: first use, an existing session, an ended session, an unreachable server and account deletion;
  * easier sessions: fewer reps and +5 s/km for intervals, shorter long runs renamed, a time trial turned into an easy run, the race left alone, rides at 5 % less power in 5 W steps, and the easier version kept through moves and fine-tuning;
  * the treadmill version (times at pace, speeds), per-sport km of a brick, and ticked-off sessions not counting as missed;
  * a brick's ride and run joined into one session, each step judged in its own sport (watts for rides, pace per 100 m for swims), splits per 5 km and per 100 m, and logged gym sets feeding the lift progress;
  * training load and what each session trains, bricks built in Add session, easy runs shortened by a gym session's cardio load in hybrid plans, and a taper that shrinks the hard sessions instead of the easy runs.
* Server: 53 tests (power per lap and in the charts included), run both on the embedded Postgres and on a real Postgres 17 server through `pg`.
  * Sign in with Apple against a fake Apple (its own signing keys): valid tokens, replayed nonces, wrong audience or issuer, expired tokens, nonce mismatches, unknown keys, Apple rotating its keys, device-account upgrade and merge, sign-out, refresh-token exchange with an ES256 client secret, revoke on account deletion.
  * Database: migrations run once (also with four servers starting together), data survives restarts, tokens are encrypted at rest, JSON import.
  * Fake Garmin: PKCE handshake, workout mapping, push/replace, token refresh, webhooks → laps, deregistration.
  * Fake COROS: discovery of the regional address, client registration with scopes and PKCE; MCP sessions with event-stream replies; create, update and move workouts; the text list of activities with step laps; token refresh after a 401.
  * Rides with power targets, pool swims and bricks as Garmin multi-sport; COROS power targets, no COROS swims; rides kept when synced.
* App: TypeScript compiles cleanly. Every screen was rendered and clicked through at iPhone size with no runtime errors: onboarding with race date, demo sync, accepting a suggestion, Week/Month views, rearranging, calendar and workout screens, and the whole Ironman 70.3 setup through to Today, Plan, Calendar, a ride (with the indoor switch), a swim, a brick and the Swim, Bike and Brick guides. V5 adds:
  * every screen in dark mode, with a live switch to light;
  * heart-rate targets on Today, a long run and an interval session;
  * a mouse drag that moves a session to another day, with tap-to-move still working;
  * signing in against the real server (developer sign-in), the signed-in state, and deleting the account.

  V6 adds:
  * Mark as done, Skip and Not feeling 100% on running and Ironman sessions;
  * a treadmill run;
  * the Ironman totals with week focus, in light and dark and on a 320-point-wide phone.

**Not verified yet**
* Running on a physical iPhone. Build with `npx expo start` + Expo Go and check. This matters most for Sign in with Apple (it needs the iPhone's Apple ID sheet), dragging with a finger inside the scrolling Plan page, and following the phone's Dark Mode.
* Live Apple calls. Token checks follow Apple's documented format and were tested against a fake Apple with real RS256/ES256 keys, not against appleid.apple.com.
* Live COROS calls from this server. The formats match what another project read back from a live account (see 3. COROS), but this server hasn't run against a real COROS account yet.
* Live Garmin calls. The Training API workout JSON (segments, `WorkoutStep` / `WorkoutRepeatStep`, PACE targets in m/s) and its paths come from the spec as cited by other integrations. Garmin's full spec PDFs are behind the developer-portal login. All URLs are env-configurable; check `server/src/garmin/workoutMapper.ts` against the Training API V2 PDF once you have access. This matters most for the new MULTI_SPORT bricks and race day, POWER targets and LAP_SWIMMING pool length.
* The Ironman numbers (power shares, CSS offset, peak volumes, growth limits) are sensible coaching defaults, not tested against real athletes.

## 5. Obvious next steps
* Apple's server-to-server notifications (a user stops using Sign in with Apple from their Apple ID settings), so the server can sign them out.
* Heart-rate targets for rides, for athletes without a power meter.
* Auto-scroll while dragging a session in a long week list.
* Open-water swims and race-day nutrition notes for Ironman.
* Push notification when new runs arrive; widgets.
* Starter tier limits: user capacity is limited and there's no historical backfill. Request Enterprise when needed.
* App icon, name and branding. Nothing from Runna (name, logo, artwork) is used.
