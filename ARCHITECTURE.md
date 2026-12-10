# Train2Race: architecture and decisions (updated 10 Dec 2026, v0.1)

## Stack
- **App:** Expo SDK 58 / React Native 0.88 / TypeScript, Expo Router, zustand persisted to AsyncStorage (key `runplan-state-v3`). This is the same stack Runna's iPhone app uses (React Native + TypeScript). It runs on iPhone via Expo Go without a Mac.
  - Tabs: Today, Plan, Calendar, Calculator. Coach accounts see one athlete's plan in them, picked under the top bar (V10).
  - Other screens: onboarding, workout/[id], guide/[type], settings modal.
  - Gesture Handler 3 (hooks API: `usePanGesture` + `GestureDetector`) for drag-and-drop; `expo-apple-authentication` for Sign in with Apple.
- **Server:** Node 22 + Express 5 + TypeScript on **Postgres**: a hosted Postgres through `pg` when `DATABASE_URL` is set, otherwise an embedded Postgres (PGlite, WebAssembly) in `DATA_DIR`. Same SQL for both. `jose` checks Apple tokens.
- Brand: TRAIN2RACE logo files in `app/assets/brand/` (black icon, white icon, T2R wordmark). The app is called Train2Race (version 0.1). A few identifiers keep the working name "runplan" because changing them would break things: the bundle id `com.example.runplan` (Apple sign-in on the server), the `runplan://` link scheme (watch sign-in returns there), the EAS slug and the storage keys (saved plans). No Runna branding or assets.

## Product decisions
### From draft 2 feedback
- Setup asks for a **race date** (calendar picker) and an optional **event name**. The plan counts down to that exact date, on any weekday.
- **Everything is in km**: every running step is a distance. Minutes appear only for walking rests (on a timer) and as a workout's estimated time on the workout screen.
- The Plan tab starts with a **Runna-style overview**: stacked gradient blocks per week, type filter chips, distance and runs completed, and Week / Month / All views.
- **Rearrange** in the Plan tab: drag a session onto another day (V5), or tap a session, then tap a day, to move or swap it within the week, from today on, never the race. Back-to-back hard days trigger a warning. Moves are stored as `workoutId → date` and survive plan rebuilds.
- **Estimated race times** (5K/10K/half/marathon, today and on race day) in the Plan tab, plus a countdown card on Today.
- The workout screen shows the session layout only, with no coach commentary. Explanations live in the separate workout guides.

### From draft 3 feedback
- **Watch brand: Garmin or COROS**, chosen in Settings.
- **Forgiving time entry**: `:` `.` `,` space and `h` all work as separators, and bare digits work too (`13600` → 1:36:00, `4400` → 44:00). A single decimal reads as a fraction (`21.5` → 21:30). Readings are checked against a plausible range for the distance, and each field shows "Reads as …". The same parser (`parseDuration`, `parseTimeFor`, `parsePace`, `parseSwimPace`) backs the Calculator and the swim pace field.
- **Weekly km is required** and sets week-1 volume (at least 2.5 km per run).
- **Level** (Beginner / Intermediate / Pro / Pro+) sets:
  - hard-session size ×0.75 / 1 / 1.2 / 1.4;
  - how fast sessions grow;
  - at most 1 / 2 / 2 / 3 hard days a week;
  - weekly ramp −2 / 0 / +1 / +2 %;
  - peak volume ×0.9 / 1 / 1.12 / 1.25.
- **Double days**: the user picks the days that take an AM session plus a PM recovery run. The PM run is capped at 3 / 5 / 6.5 / 8 km by level and is kept below that day's easy runs. It is skipped on the long-run day and in race week, can't be moved, and its km come out of the weekly total.
- **Longest-run rule**: setup asks for the longest run in the last 90 days (L0). No training run may exceed L0 × 1.1 in days 0–89, L0 × 1.1² in days 90–179, and so on (14 → 15.4 → 16.9 km), rounded down. The race itself is exempt. The summary warns when L0 is under 70 % of half or marathon distance.
- **No hill sessions.**

### Later draft 3 changes
- **Top bar on all tabs**: the white TRAIN2RACE icon (left), the tab name centred with a one-line subtitle, and Settings (right). It stays fixed while the page scrolls.
- **Double days in the Plan tab**: a thin grey vertical line under the day name joins the AM and PM rows.
  - Each row draws its half of the line absolutely positioned, 2 px past its own edge, so the line runs unbroken across the divider between the two rows.
  - The line is drawn only when both rows are listed.
- **Double days on Today**: each block of a double day in the week strip opens its own session.
- **Week cards**:
  - Done weeks (last day before today) start folded; tap to open.
  - The Rearrange button sits beside the fold tap areas, never inside one, because a button inside a button is invalid on web.
  - The progress bar has one segment per workout: green when done, pale green when still to come, pale red when missed or skipped.
  - Below it: "Workouts done/total" and "Distance km run/km planned" (hours for Ironman plans).
- **Paces**:
  - Every target pace is rounded to the nearest 5 s/km.
  - Watches get ±10 s/km; runs are judged against ±5 s/km. The app shows only the single target pace.
- **Time trials** (type `timeTrial`, zone `trial`):
  - In every other cutback week, never within 21 days of the race.
  - 3, 5 or 10 km at the estimated race pace +2 % (at least +5 s/km).
  - Session: warm up, 3 min walk, trial, 3 min walk, cool down.
  - The result drives paceUp or paceDown before the key-session rules.
- **Workout guides** (Today, bottom; `guide/[type]`; content in `app/src/content/guides.ts`):
  - Tiles open guides. Each has an animated, video-like walkthrough of a real or sample session, then what the session is, why it helps, how to run it, formats, your paces today and where it appears in your plan.

### V4: Ironman 70.3 and full Ironman
- **Profile**: `program: 'run' | 'tri'`. Ironman plans carry `tri: TriSetup` (distance `im703` / `im`, swims and bikes per week, long-ride day, swim m/week, bike km/week, longest swim and ride, FTP, usual ride speed, usual swim pace /100 m). `goal` holds the run leg (half for 70.3, marathon for full), so run paces and VDOT work unchanged.
- **Setup** opens with Running or Ironman. Ironman asks: distance, date, level, sessions per sport (swim and bike 1–5, run 1–6), days, long-ride and long-run days, double days (required when sessions exceed days; never on the long-ride day), injury, current volume per sport, FTP, ride speed, swim pace, run times. The summary shows a finish estimate with legs.
- **User choices (8 Dec)**: bike targets are power from FTP; bike steps are distances; the swim test is the usual pace per 100 m; bricks and indoor-trainer versions are included.
- **Engine** (`triPlan.ts`, `triSessions.ts`, `sport.ts`):
  - Bike: power shares of FTP (recovery 50 %, endurance 68 %, tempo 82 %, sweet spot 90 %, threshold 100 %, VO2 112 %, race 78 % for 70.3 / 70 % for full), rounded to 5 W, watch band ±3 %. Speed estimate = usual speed × ∛(P / 0.68 FTP), 12–50 km/h.
  - Swim: CSS = usual pace − 6 s; zones easy +14, steady +6, CSS 0, fast −5, race +3 (70.3) / +6 (full) s per 100 m; whole seconds. Rep counts round down so swims never exceed their capped distance.
  - Weekly volume per sport with ramp, cutbacks and taper (70.3: 70 %, 45 %; full: 80 %, 60 %, 40 %). Peak tables per level.
  - Growth caps: runs 10 % per 90 days from the longest run; rides and swims 10 % per 14 days from the longest.
  - Bricks in build and peak every week and in base every other week, never in cutbacks; a brick replaces one easy run when there are 3+ runs.
  - Scheduler: greedy by priority (long ride, long run, quality ride, quality run, CSS swim, …), then a swap/move pass that minimises the week's cost: +8 two of one sport on a day, +20 two hard sessions on a day, +6 hard days back to back, +5 a second session on a day, +100 off a fixed day. Morning/evening order: long ride first, then swim, bike, run.
  - Race week: run, ride, swim, run + strides, opener brick, opener swim; then the race (swim, T1, bike, T2, run) with `triEstimate`.
  - Indoor version: bike steps from km to minutes (rounded to 60 s), same watts; chosen per workout and sent to the watch.
- **UI**: same layout as running. Ironman plans measure weeks in hours; the hero shows watts, /100 m pace or "Run off the bike"; Plan filters add Swim, Bike, Brick ("All sessions"); workout screens show the Outdoor / Indoor trainer switch and name brick runs by their step label; guides added for Swim, Bike, Brick.
- **Sync**: activities carry `sport`; matching only pairs same-sport sessions (bricks and the race accept rides). Garmin workouts are RUNNING / CYCLING / LAP_SWIMMING (25 m) / MULTI_SPORT with one segment per sport, POWER targets in watts, swim pace in the step description. COROS courses use sport types run 1, bike 2, swim 3 with `power` (watt) or `sec_per_100m` targets; activity sport from codes 100s/200s/300s. Both are unverified against the live APIs.

### V5: accounts, database, heart rate, drag-and-drop, dark mode (requested 8 Dec)
- **Sign in with Apple** (`server/src/auth/apple.ts`, `app/src/services/account/`):
  - Flow: `POST /v1/auth/apple/nonce` (one-time, 10 min) → Apple sheet with that nonce → `POST /v1/auth/apple` with the identity token. The server checks RS256 against Apple's JWKS (cached 6 h, refetched once for an unknown key id), issuer, audience (`APPLE_AUDIENCES`: bundle id, plus `host.exp.Exponent` for Expo Go), expiry, and that the token's nonce equals the server nonce (or its SHA-256). The nonce is consumed.
  - Sessions: random 32-byte bearer tokens; only SHA-256 hashes are stored. The app keeps the token in the keychain (SecureStore), tied to the server address.
  - Signing in with a device account's token in `Authorization` attaches the Apple id to that account (keeping its watch links), or merges it into an existing Apple account (links, workout ids and COROS activities move over when the target lacks them).
  - Since 9 Dec the app no longer asks for Sign in with Apple (it doesn't work in the hosted web build). Device accounts (`POST /v1/auth/device`) came in between and were replaced by email accounts the same evening (V7). Apple and device sessions from older installs keep working.
  - Account deletion (`DELETE /v1/account`): Garmin deregistration, Apple revoke (when `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` are set: the authorization code is traded for a refresh token at sign-in with an ES256 client secret, stored sealed), then the user row and everything cascading from it, plus their activity buckets.
  - `DEV_LOGIN=1` enables `POST /v1/auth/dev` (server tests) and CORS from localhost. `CORS_ORIGINS` allows a hosted web build, and its origins are also valid `appRedirectUri`s: on the web the app redirects the whole page to the consent screen and the server sends it back to `/?status=…` (`finishWebConnect` in `services/sync.ts`).
- **Database** (`server/src/db/`): tables users (with `password_hash` since migration 2, `username` and `coach_id` since migration 3), sessions, user_state, apple_nonces, oauth_pending, garmin_links, garmin_workouts, coros_links, coros_workouts, coros_client, activities (jsonb, indexed by bucket and date). Migrations in `migrations.ts`, recorded in `schema_migrations`, each in a transaction under an advisory lock (checked with four servers starting at once). Garmin/COROS/Apple tokens and the COROS client secret are sealed with AES-256-GCM when `TOKEN_ENCRYPTION_KEY` is set (`enc:v1:` prefix; older plain values still read). `npm run db:import-json` imports the draft's JSON file, keeping device accounts' ids and token hashes.
- **Heart-rate targets** (`engine/heartRate.ts`): profile `targets: 'pace' | 'hr'` and `maxHr` (120–230). Bands as a share of max HR, after Daniels: recovery/jog 60–70 %, easy 65–78 %, steady 75–82 %, marathon 80–87 %, half 85–89 %, threshold 88–92 %, 10K 90–94 %. 5K, interval, repetition and time-trial steps keep pace; bike and swim keep power and pace. `generatePlan` applies the ranges after building any plan, so fine-tuning and moves keep them; a brick's subtitle names the bpm range. Steps keep their pace too (time estimates and fine-tuning still use it). Garmin gets `HEART_RATE` targets in bpm, COROS `{ type: 'heart_rate', unit: 'bpm' }`. Settings → Run targets switches it and rebuilds the plan.
- **Drag-and-drop** (`components/DragRow.tsx`): in Rearrange mode a session row lifts after a 220 ms hold and follows the finger; the day under its centre (from the rows' layout) highlights when the move is allowed, and letting go there runs the same move/swap as tap-to-move. Page scrolling is off during a drag. A tap within 400 ms of a drop is ignored. Tap-to-move is unchanged.
- **Dark mode** (`theme/index.ts`, `theme/scheme.ts`): Settings → Appearance (System / Light / Dark; `app.json` `userInterfaceStyle: automatic`).
  - `C` reads from the current palette (LIGHT / DARK); every stylesheet is `themed(() => StyleSheet.create(...))`, built once per scheme on first use.
  - The root layout switches the palette during render and notifies screens through a small store; each screen calls `useScheme()` so it redraws (React Navigation doesn't re-render screens on its own). Navigation theme and status bar follow.
  - Dark palette: page #000, cards #1C1C1E, ink white, ink-filled elements white with `onInk` black text, big black cards `heroCard` #2A2B30, switches green. Workout gradients unchanged; white chips on coloured headers keep black text in both schemes; the Apple button turns white.

### V6: session buttons, treadmill, Ironman totals (requested 8 Dec, evening)
- **Workout screen top row** (round buttons under the header metrics): Mark as done, Skip workout, Not feeling 100%. A note under them explains the current state.
  - *Mark as done*: store `done: Record<id, true>` (persisted). The status is completed when an activity matches or the session is ticked off. Done amounts count the planned distance (or time for Ironman) and per-sport km. `computeSuggestions` gets `done` and doesn't count those sessions as missed. Not for future sessions or the race. Marking done clears a skip and the other way round.
  - *Skip*: as before, moved to the top.
  - *Not feeling 100%* (`engine/ease.ts`): `planInput.eased` / `plan.eased` list workout ids, and `generatePlan` swaps in `easeWorkout()` after building (before heart-rate ranges), so moves, fine-tuning and sync all see the easier version.
    - Rules: reps in sets of 3 or more → `fewerReps` (6→4, 8→6, 5→4, 3→2); sets of 2 and continuous run/work steps → about 80 % (rounded to 0.5 km run, 1 km ride, 50 m swim); work targets +5 s/km, −5 % power (5 W steps), +3 s/100 m.
    - A time trial → an easy run of about 80 % of its distance. Warm-up/cool-down, strides and swim drills untouched; the race excluded; today and later only.
    - Titles ("14 km block long run", "60 km ride + 3 km run") and subtitles (counts, distances, paces, watts) are rewritten, keeping their non-breaking spaces. `workout.eased.note` says what changed.
  - Sync: skipped and ticked-off sessions are left off (and deleted from) the watch calendar; records that never reached the watch are just forgotten.
- **Treadmill** (`engine/treadmill.ts`): the existing `indoor` flag now also means treadmill for runs. `treadmillVersion` turns run steps with a pace into times (rounded to 5 s) and adds `speedKmh`; the app shows km/h in step targets, legends and the header. `indoorBlocks()` in sync combines trainer + treadmill for bricks. Hidden for the race, swims, and done or skipped sessions.
- **Plan overview**: a separate `focusWeek` (tap a column; tap again or "Whole plan" to clear). Totals, header ("Week 5", dates, phase) and column highlight follow it; the week arrows move it while it's set. Ironman totals (redesigned the same evening, the first five-column version was too busy): Training time and Sessions stay large at either side, with swim, bike and run as three quiet lines between them (small sport icon, km done in ink, "/ planned km" in grey; from `sportKm()`; multi-sport or hand-ticked sessions count as planned, single-sport activities by their own distance). Under 360 pt wide the three lines sit under the totals.

- **Estimated race times** (`components/RaceTimes.tsx`, requested 8 Dec, 19:37): a fold-out card between the plan overview and the weeks (it replaced the estimate cards at the bottom of the Plan tab). Folded: the goal's race-day estimate with a dark badge (5K / 10K / 21.1 / 42.2, or 70.3 / 140.6). Unfolded: "Current" and "In N weeks" columns; running plans list 5K, 10K, 21.1 and 42.2, Ironman plans swim, bike and run with sport icons; each row shows today's time, the race-day time and the gain in green (`formatGain`: "-1m 10s", "-1h 5m", "Same"). An info button explains the estimates.
  - Ironman projections (`triGains`, `triPredictions`): FTP +10 / 7 / 5 / 4 % and swim pace 5 / 3.5 / 2.5 / 2 % faster by race day (beginner → Pro+), in full with 16+ weeks before the taper, growing with `planProgress` like the run's VDOT. The FTP gain shows as ride speed × ∛(1 + gain), because the usual ride speed belongs to endurance watts at the entered FTP. The race session's target time uses the same projection. Session watts and swim paces still come from the entered FTP and swim pace.

### V7: matching by day, COROS charts, email accounts, rides (requested 9 Dec, evening)
- **Matching by day** (`engine/matching.ts`): a run on a rest day ticked off the next day's session, because matching adopted a session from the day before or after. Now only the activity's own date counts, with AM/PM by start time (see Fine-tuning rules). An activity no session claims (`unmatchedByDate`) is still shown on its day, in grey with a tick, like a session that is not in the plan: Today's week strip and rest-day card ("Done today · not in your plan"), the Calendar (grey bar, day card, legend "Not in your plan") and the Plan week list. It opens on `run/[activity id]`. Runs, rides and swims alike. Linking by "Do workout" on the watch was considered: neither the Garmin Activity API mapping nor COROS's records here carry the scheduled workout's id, so the date is the reliable key.
- **COROS charts** (`server/src/coros/fit.ts`): COROS's MCP has no per-second tool, but `queryActivityFitFileDownloadUrls(labelId, sportType)` returns a FIT file URL that downloads without a token (COROS allows 50 a day). The server decodes it with Garmin's official `@garmin/fitsdk` into the same series and route Garmin runs carry (via `seriesFromSamples` / `routeFromSamples`), plus total ascent, max HR, calories and max speed from the session message. Timer time skips gaps over 30 s between records. Activities stored without a series get it on a later sync while they are in the window. Unverified against a live COROS file.
- **Email accounts** (`server/src/auth/password.ts`, `app/src/app/login.tsx`): the app opens on Log in / Create account (`Stack.Protected` in the root layout) and stays signed in (session token in the keychain). Passwords: scrypt (N 16384, r 8, p 1, 16-byte salt), stored as `scrypt$N$salt$hash`; at least 8 characters; one password account per email (case-insensitive unique index). 10 wrong passwords lock an email for 15 minutes (in memory). `POST /v1/auth/device` is gone; a device session sent along on sign-up becomes the new account, on log-in it is merged into it (watch links move over).
  - **Plan per account**: `GET/PUT /v1/state` holds the plan input, skipped/done/indoor, suggestions and the watch's provider, connection and sync records (not activities: they come from the watch again). The app saves 2 s after a change, and on launch/foreground takes the server's copy when another phone saved since (last save wins). A new account keeps the plan already on the phone. Log out saves first, then clears the phone; deleting the account deletes the plan.
- **Rides in running plans**: rides go on available days without a run (spread over the week), and only swap the week's last easy runs when every available day is a run day, so 2-run plans get rides too. A ride lasts twice the week's easy run (or a typical run when every run is key), 45 min to 2 h (`RIDE_TIME_PER_RUN`, `RIDE_MIN_MIN`, `RIDE_MAX_MIN`), capped at the longest recent ride (at least 30 km, `RIDE_FLOOR_KM`) +10 % every two weeks. The ride-km-per-week question is gone.

### V8: hybrid training (requested 9 Dec, night)
- **Setup** opens with Running, Ironman or **Hybrid** (`program: 'hybrid'`). Hybrid uses the running setup unchanged: either a generated running plan, to which the athlete adds their own gym, Hyrox or CrossFit sessions, or "Own program", an empty plan where they build both runs and gym sessions.
- **Gym sessions** are custom sessions (sport and type `gym`, zone `gym`), built in `build.tsx` from templates in `custom.ts` (see V9 for the library). Each exercise has a free name, reps (`duration.kind: 'reps'`), minutes or metres (tap the unit to cycle), and an optional `weightKg`. Rests are on a timer. In a hybrid running plan, + Add defaults to Gym. On a run day the session becomes that day's PM session (`addExtras`).
- **Measures**: gym sessions add time, never km. The estimate is 3 s per rep, the step's time, or 5:00/km for distances (slower per-station paces in the Hyrox template). Rows, Today and the Calendar show their minutes; the workout screen shows time and exercise count, no structure chart.
- **Not on the watch, not matched**: `workoutSport` returns `gym`, so activities never complete a gym session (tick it off with Mark as done), sync skips them, they can't be eased, and an unticked one doesn't count as missed for the volume rule.
- Changing plan settings now keeps added sessions (gym or extra runs) unless it switches between an own program and a generated plan.

### V9: exercise library, estimated lifts, account settings (requested 9 Dec, late)
- **Gym colour** is yellow: bars `#FFE14D → #F5B800`, badges and headers a deeper gold `#D49B00 → #FFC21A`, so white icons and text stay readable.
- **Exercise library** (`EXERCISES` in `custom.ts`), like Hevy's: about 200 exercises in three lists. Gym is grouped by muscle (chest, back, legs, shoulders, arms, core, cardio), Hyrox by stations, running and training, and CrossFit by weightlifting, gymnastics, kettlebell/dumbbell/ball and cardio. Each exercise has a usual unit (reps, time or distance). Heavy stations keep their slow time estimate wherever they are used (`exerciseStep`).
  - In `build.tsx` the gym templates sit under Gym / Hyrox / CrossFit tabs, with an "Empty session" at the top of each.
    - Gym: Strength, Push, Pull, Legs, Upper, Lower, Full body, 5 × 5, Strength for runners, Core.
    - Hyrox: full simulation, first and second half, stations only, compromised running, sleds and carries, erg intervals, burpees/lunges/wall balls.
    - CrossFit: WOD, Fran, Cindy, Helen, Grace, Karen, Annie, Diane, Jackie, DT, Murph, Chipper, Olympic lifting. An AMRAP is stored as its usual number of rounds.
  - "+ Exercise" and "+ Sets" (3 × exercise + 90 s rest) open a searchable picker. A name the library lacks is added as the athlete's own. "Add exercise" inside a round puts it before the round's rest. The list icon on a step swaps the exercise, keeping reps/time/distance when the unit matches.
- **Estimated lifts** (`EstimatedLifts` in `RaceTimes.tsx`, `liftProgress`): in hybrid plans, a card under the race times, laid out like them. It shows the estimated 1RM (Epley: kg × (1 + reps / 30), the weight itself for a single) from the best loaded set (12 reps or fewer) of each gym session marked as done, per exercise name (case-insensitive). The columns are the first session and now, with the gain. It tracks progress and does not predict.
- **Account settings** (Settings → Account): change email and change password, both behind the current password. `POST /v1/account/email` (409 when taken) and `POST /v1/account/password` (at least 8 characters, signs out every other session). A wrong current password returns 403, not 401, because the app reads 401 as signed out. It counts towards the same 10-tries/15-minute lockout as logging in.

### V10: coaches (requested 9 Dec, night)
- **Coach accounts**: Create account → Athlete / Coach. A coach account has a username (3–30 of a–z, 0–9, `_ . -`, unique regardless of case, a leading `@` ignored), stored in `users.username` (migration 3). A coach has no plan of their own.
- **Linking**: the athlete enters the username in Settings → Coach (`PUT /v1/account/coach`; `DELETE` removes it). The coach doesn't accept. `users.coach_id` holds one coach per athlete and is cleared when the coach's account is deleted. Removing the coach ends their access at once.
- **What the coach does**: `/v1/state` and `/v1/activities` take `?client=<athlete id>` (404 unless that athlete named this coach). The coach's app loads the chosen athlete's saved state into the store, so every screen, the build tools and the run details work unchanged on the athlete's plan. Their activities come from `/v1/activities?client=`. A coach's save changes only `planInput`; done, skipped, indoor, fine-tuning and the watch records stay the athlete's.
- **Any sport for any program**: in `build.tsx` a coach can add runs, rides, swims and gym sessions whatever the athlete's program (a swim for a hybrid athlete), with the program's own sports listed first. Without the athlete's FTP or swim pace, rides and swims are by feel or a typed-in target. Rides and swims in a running or hybrid plan add no running km.
- **Bricks in Add session**: wherever both rides and runs are offered (Ironman athletes, coaches for any program), `build.tsx` adds a Brick choice with `brickTemplates` in `custom.ts` (Brick, Tempo brick, Brick repeats). Each step keeps its own sport, so rides use W and runs /km; Ride, Run and Repeat buttons add steps, and the warm-up and cool-down are suggested by the first and last leg. The subtitle reads “40 km ride + 5 km run”.
- **Coach app**: a switcher under the top bar of every tab (`ClientSwitcher` in `TabHeader.tsx`) lists the athletes (`GET /v1/coach/clients`) and refreshes the list when opened. With no athletes, or an athlete without a program yet, the tabs show `CoachEmpty`, never onboarding. Hidden for a coach: Mark as done / Skip / Not feeling 100 %, the indoor switch, fine-tuning suggestions, the watch, run targets, Change plan settings and Delete plan. The coach's phone never syncs a watch or computes fine-tuning.
- **Two writers, one plan** (`services/account/merge.ts`): saves send `base`, the `updatedAt` the phone last saw. The server saves only if nobody saved since (`SELECT … FOR UPDATE`). Each save moves `updated_at` on by at least 1 ms, so the millisecond ISO strings always differ. Otherwise it answers 409 with what is stored. The app keeps the parts it changed since its last save (`done`, `skipped`, `indoor`, `suggestions`, `watch`, `planInput`, or one plan field such as `planInput.custom`). It puts those back on top of the other save and saves again. So the coach's new sessions and the athlete's ticked-off or eased session both survive. When both change the same part (both edit sessions at once), the later save wins. The launch/foreground refresh rebases the same way. Unsaved parts are kept in memory only.
- **Switching athletes** waits for a save under way, saves pending changes first (and stays on the athlete when that fails offline), then loads the other athlete in one step. Saves and refreshes that finish after a switch don't show or save onto the new athlete. `applySyncedState` no longer clears activities; signing in and switching athletes do.
- COROS start times are converted with the coach's phone's time zone, so a coach far from the athlete may see a COROS activity on the neighbouring day.

### V11: training load, gym load in hybrid plans, progress, taper (requested 10 Dec, night)
- **Training load** (`engine/load.ts`): TSS-like points, hours × intensity² × 100, with intensity relative to threshold (threshold pace, FTP or CSS) per zone (`INTENSITY`: easy 0.72, marathon 0.85, threshold 1, interval 1.06 …). An all-out hour scores 100, an easy hour about 50. Gym steps take an intensity and a cardio share from the exercise's kind (`gymKind`: run, cardio machine, Hyrox station, conditioning, legs, upper body, core). A gym session without rests is a circuit, where lifts count as conditioning. Rests between sets count with the exercise before them.
- **What it trains** (`trainsOf`): the workout screen shows the load (Light < 40, Moderate < 80, Hard < 130, Very hard) and what the session mainly trains, from the work with the most load: aerobic base, lactate threshold, VO₂max, race pace, endurance (long runs), running off the bike (bricks), strength, conditioning, running under fatigue (Hyrox) and so on.
- **Gym load in hybrid plans** (`adaptToGym` in `planGenerator.ts`): a gym session's cardio load, as km of easy running (`cardioKm`), comes off the easy runs in the 3 days after it, nearest first, never below max(3 km, half the run). Shortened runs say why. Key sessions and the long run keep their size; after a hard gym session (load 45 or more) the next day's key session or long run gets a note to start easy. Only days from when the gym session was added change (its id holds the time it was made), so weeks already run stay as they were. The plan is rebuilt on every change, so adding, moving or deleting a gym session re-balances the days after it.
- **Your progress** (`components/Progress.tsx`, on Today under This week). Running (Race time for Ironman): the estimated race time when the plan started, now and on race day, a chart (solid so far, dashed to race day) and a table for 5K to marathon (swim, bike and run for Ironman). Lifts (hybrid): each lift's estimated 1RM per done session, with a chart and first → now for every lift.
- **Taper**: hard sessions are one size smaller and get a km budget, so the easy runs keep the taper's share of their usual length (they were squeezed to 3 km while the hard sessions stayed at peak size). The long run comes down from the longest by half as much as the week, and runs easy with a marathon-pace finish.
- **Fixes**: brick titles count the repeated ride efforts (the race-week opener is a 24 km ride, it said 12 km); a run opened by its activity id shows the session it completed (it said "Not in your plan"); race-pace sessions are labelled "Race pace" whatever the zone; guide text keeps numbers with their units on one line; chip rows scroll to the card's edge.

### V12: session details for every sport, bricks as two activities, gym logging (requested 10 Dec)
- **Power** (server): Garmin samples' `powerInWatts` and FIT records' `power` become a fifth series value (averaged over each kept point) and each lap's `avgPower`; COROS step laps read `avgPower` (field name unverified: check with `coros:schema` on a ride with a power meter). Runs keep their four-value series.
- **Bricks** (`matching.ts`): a multi-sport session (brick, race day) that matched one activity also takes the day's unclaimed activities of its other sports. `joinLegs` makes one activity of them: summed distance and time, laps and series in a row (so laps line up with the steps), and `legs` for the per-sport screens. Unmatched extras and per-sport km look at the legs.
- **Step results for every sport** (`analysis.ts`): every step gets a `StepResult` with its sport; swims are judged on pace per 100 m (`swim` target), rides on lap power against the power range (`powerDeviation`, + = too easy). Fine-tuning still only reads run steps.
- **Workout screen**: "Your run / ride / swim / brick / race" with the legs (sport, km, time, average) and the step table for any sport. **Details screen** (`run/[id].tsx`): a Ride / Run switch for multi-sport sessions; per sport the stats, a lap chart with values on the bars, the target band and a lap table (the watch's own laps when they don't line up with the steps), splits (`kmSplits(series, every)`: 1 km, 5 km on the bike, 100 m in the pool), pace (speed on the bike; `paceCurve` takes a swim cutoff), power, elevation (not swims), heart rate and zones. Without a max heart rate, zones use the highest synced heart rate ÷ 0.95.
- **Gym logging** (`lift/[id].tsx`, `components/Gym.tsx`): sets are the gym `work` steps (`isSet`), keyed by their place in `flattenBlocks`. `gymLog` (per session: reps, seconds or metres, and kg per done set) is stored and synced with the account like `done` (its own merge part). Finish workout saves it and ticks the session off. "Your session" compares plan and lifted per set; `liftedSteps` turns a log into steps, and `PlanView.liftSessions` feeds the lift progress with what was lifted.
- **Hybrid extras**: a 1RM tab in the Calculator (`oneRepMax`, and `repsAtShare` for the reps at each share of it); the folded Estimated lifts card shows the lift tapped in its list (`shownLift`, kept on the phone, not synced). Today puts Your progress after Coming up.
- **Demo data** (`demo.ts`, `EXPO_PUBLIC_DEMO_DONE=1` in a development build): a new plan starts three weeks back with made-up synced sessions: laps, a series (pace, heart rate settling with each step's intensity, rolling ground, power on rides) and a brick as two activities. Hybrid plans also get three logged Strength sessions (`demoGym`: 16, 9 and 2 days ago, 2.5 kg heavier each week; the last one with a heavier set, a short set and a set left out).

### V13: connect activities by hand, reorder and kinds in Add session (requested 10 Dec, evening)
- **Connect session** (workout screen, beside Mark as done; not gym sessions, not future ones): lists the grey activities of the session's sport from the week around its day, newest first (`PlanView.connectable`). Picking one stores `links: workoutId → activity id` (persisted and saved with the account like `done`, its own merge part). `matchActivities` takes the links first, on any day, before matching by date; an activity counts for one session only (`setLink` drops any other link to it), and links to a session or activity that is gone are ignored. The session is then completed and shows the activity like an auto-matched one ("Your run", step results, Today's hero, week totals); the grey activity disappears. Tap "Connected" to disconnect. Sessions matched by date can't be reconnected. The watch calendar is unchanged.
- Today lists the day's grey activities under the session too, not only on a rest day.
- **Add session**: every main step and repeat has up/down arrows, so a step added at the end can be moved straight after the warm-up. The kind chips (Easy, Threshold, Interval …; Endurance, Sweet spot …; CSS …) always show; without the fitness for a target (no race time, FTP or swim pace) a chip sets the kind (name, colour, work or easy) and keeps the typed target or "by feel". Before, such programs had no chips and every added step stayed "Easy".

### Session layout (rebuilt from Runna screenshots)
Built by one layout engine in `workouts.ts`: warm-up (+ optional walk) → blocks of reps → optional rest between blocks → optional end walk → cool-down.
- **Warm-up and cool-down by weekly km**:

  | Weekly km | Warm-up | Cool-down |
  |---|---|---|
  | under 20 | 1.5 km | 1 km |
  | under 35 | 2 km | 1.5 km |
  | under 55 | 2.5 km | 2 km |
  | 55 or more | 3 km | 2.5 km |

- **Walking rests**:
  - After interval-type reps (10K pace and faster), `intervalWalk`: 60 s up to 400 m, 90 s up to 1 km, 120 s beyond.
  - After tempo or race-pace reps, `tempoWalk`: 60 s per km, from 90 s to 3 min (1 km → 90 s, 2 km → 2 min, 3 km → 3 min).
  - The last rep keeps its walk before the cool-down, as in Runna.
- **Interval sessions** walk 90 s after the warm-up. Tempo, fartlek and race-pace sessions don't.
- **Continuous sets** (rolling reps, over/unders, on/off km, progressive run) have no walks inside, then one 90 s walk.
- **Interval cycle** (7 sessions): repeats, X into Y, pyramid, X into Y, drop set, ladder, X into Y.
  - **Repeats**: "800 m repeats" etc. 400 m sets of 8 or more are split into two halves with an extra 60 s rest (2 × 5 × 400 m).
  - **X into Y**: a block of X reps, a 60 s rest, then a block of Y reps. The Y count is set per combo (e.g. 600 → 200 ×1.2, 800 → 400 ×2), giving 6 × 600 then 7 × 200, and 4 × 800 then 8 × 400. Y is faster: repetition pace for 200s, interval pace −5 s for 800 → 400.
    - Combos: 1 km into 200 m, 800 into 400, 600 into 200, 600 into 800, 1.2 km into 400, 400 into 200, 2 km into 400, 1 km into 600, 1.6 km into 400.
    - Small weeks drop to 2 sets of X first, keeping Y in proportion.
  - **Pyramid**: e.g. 200–400–800–1200–1600–1200–800–400–200.
    - Pace by rep: up to 400 m at repetition pace, up to 800 m at interval pace, longer at 5K pace.
    - Walks: 60 s after 200 m, 90 s up to 800 m, 120 s beyond.
  - **Drop set**: each distance twice, starting at 10K pace (threshold for 5 or more distances) and 5 s/km faster every block, with 90 s walks.
  - **Ladder**: 200 m upwards at 5K pace.
- **Tempo cycle** (6 sessions): Tempo (reps or continuous), Over/unders, Tempo ladder, Cruise intervals, On/off kilometres, Progressive run.
  - **Tempo ladder**: "Tempo 3-2-1". 1 km at threshold, 2 km +5 s/km, 3 km +15, 4 km +25.
  - **Over/unders**: 1 km at half-marathon pace into 1 km at 10K pace.
  - **On/off kilometres**: 1 km at marathon pace into 1 km at 5K pace.
  - **Progressive run**: half-marathon pace → threshold → 10K pace.
- **Fartlek**: Rolling 300s (10K pace + steady float), Rolling 400s (10K + marathon) and Rolling 500s (5K + marathon). Floats are `recover` steps with a pace.
- **Race pace**: goal-pace reps with tempo walks, or one continuous block plus a 90 s walk.
- **Long runs**: always blocks, rotating progressive, two blocks, one block.
  - Progressive: easy start, then steady → marathon (base, lighter and taper weeks), marathon → half (build), or marathon → half → threshold (peak, 14 km or more); 1 km easy finish.
  - Two blocks: 2 km easy start, two blocks at pace with 1 km easy between and after.
  - One block: 2 km easy start, one long block at pace, 2 km easy finish.
  - Pace is steady in base, lighter and taper weeks, marathon pace in build and peak.
  - Time at pace is capped at 1.4 × the weekly work cap for that zone.
  - The workout screen shows "Block pace" or "Finishing pace" ("… heart rate" with heart-rate targets).
- **Fitting**:
  - The work cap comes from the zone with the most work metres (so a few fast 200s don't shrink a session of 1 km reps).
  - Sessions step down a size; if still too big, reps come off the largest block (never below 2, or 1 for single reps of 2 km or more).
  - Rep distances are never rescaled.
- **Workout screen legend**: keyed by zone and target. When one zone has two targets it shows the step labels (Drop 1, 2 km tempo…); in multi-sport sessions the run is named by its step label.

### Calculator tab (`(tabs)/calculator.tsx`, maths in `engine/calculator.ts`)
- **Pace**: distance (1 km, 5 km, 10 km, half, marathon, other km) and time → pace /km, km/h, 400 m split.
- **Time**: distance and pace → finish time, km/h, splits (every 1 km up to 10 km, otherwise every 5 km).
- **Equivalent**: race (1500 m, mile, 3/5/8/10/15 km, 10 miles, half, 30 km, marathon, other) and time.
  - Output: VDOT (Daniels formula), equivalent times and paces at all those distances, and training paces (Easy, Marathon, Threshold, Interval, Repetition, rounded to 5 s/km as in the plan), with 400 m splits for T/I/R.
  - Example: 5 km in 20:00 = VDOT 49.8 → 10 km 41:28, half 1:31:50, marathon 3:11:17.
  - Results outside VDOT 30–85 are flagged as rough.
- Not built yet: the temperature and altitude adjustments that vdoto2's Advanced section offers.

## Design system
- Light: monochrome (cool grey #EEEFF2 page, white cards, black type, black pill buttons). Dark: black page, #1C1C1E cards, white type, white pill buttons. Colour only means workout type, and green also marks progress. Calculator results and the race countdown sit in black cards (#2A2B30 in dark mode).
- Workout gradients: easy green, tempo orange, intervals red, long purple, race pace blue, recovery teal, repetition pink, time trial rose; swim sea blue, bike magenta, brick magenta-to-green, gym yellow. Walking rests are pale grey.
- Type is Barlow Condensed 600/700 for titles and numbers and Barlow 400–700 for UI. There are no all-caps labels and no drop shadows (a lifted drag row gets an ink outline instead).

## Plan engine (app/src/engine, pure TS)
- Fitness = Jack Daniels VDOT from entered race times, weighted towards the goal distance.
- Injury proneness → weekly ramp 10/7/5 %, cutback every 4/4/3 weeks, fewer hard sessions and a lower long-run floor for high risk.
- Phases base/build/peak/taper. Race window = the 6 days before the race.
- The plan is deterministic: only the profile, accepted adjustments and moves are stored, and the plan is rebuilt from them. Workout ids are `w-<date>` and `w-<date>-pm`.
- Counters for interval, tempo, fartlek, race-pace and long runs rotate the formats.
- `generatePlan` builds a running plan (`generateRunPlan`) or dispatches to `generateTriPlan` for Ironman profiles, then applies heart-rate ranges when the profile asks for them.

## Fine-tuning rules (adaptation.ts)
- Time trial result first.
- paceDown: 2 of the last 3 key run sessions > 3 % slower than target → −1…−3 VDOT from tomorrow.
- paceUp: last 3 key run sessions all > 3 % faster, ≥ 95 % of distance → +1 VDOT.
- volumeDown: ≥ 2 missed in 7 days, or 2 of the last 4 sessions < 80 % of distance → easy and long sessions ×0.85 (×0.8 if high risk) for 14 days.
- easyTooFast: information only. Each rule has a 7-day cooldown.
- Matching (V7): an activity only completes a session of the same sport **on its own date**. On a double day the start time decides: before 12:00 the AM session, from 12:00 the PM one, falling back to the other when that one is taken or another sport; on a day with several sessions of one slot, the closest distance wins. Watch laps are matched 1:1 to workout steps.

## Watch integration
Server routes are `/v1/watch/{garmin|coros}/status|connect`, `DELETE /v1/watch/{provider}`, and `PUT/DELETE /v1/watch/{provider}/workouts/:localId`, all behind a session (email account). `/v1/activities` merges runs, rides and swims from both providers, each with `sport`. The app syncs the next 7 days of sessions using content hashes (the indoor version when chosen). Titles are sent with plain spaces. A 401 during sync signs the phone out (the plan stays) and asks the user to log in again.

### Garmin
- Garmin Connect Developer Program, Starter tier: Training API + Activity API, OAuth2 PKCE with the token exchange on the server, and webhooks for activities.
- Pushes only carry uploads made after connecting. With Garmin's historical-data access (`HISTORICAL_DATA_EXPORT`, not in the Starter tier: Garmin answers 412) the OAuth callback asks for a backfill (`/wellness-api/rest/backfill/activities` and `activityDetails`, the last 30 days, the most one request allows), delivered through the same webhooks; a 409 (window already requested) is ignored. On Starter, runs from before connecting never arrive. Every webhook call is logged (path and the first 300 characters). The webhooks must be set to **Push**, not Ping, in Garmin's Endpoint Configuration tool; the token goes in the path (`/garmin/webhooks/<token>/activities`) because the tool drops query strings (`?token=` still works).
- PACE targets are in m/s (±5 s/km); POWER targets in watts (±3 %); HEART_RATE targets in bpm. Walking rests, rests at the wall and transitions are REST steps with a TIME duration.
- Workout sport RUNNING, CYCLING, LAP_SWIMMING (pool 25 m) or MULTI_SPORT with one segment per sport.
- **Not yet checked against the live API.**

### COROS
- Uses COROS's official MCP endpoint (`https://mcp.coros.com/mcp`, regional via `COROS_MCP_URL`). This is self-service, so no partner application is needed.
- OAuth uses discovery, dynamic client registration, PKCE S256 and the `resource` parameter.
- Workouts:
  - `createScheduledWorkout` and `updateScheduledWorkout` push and change sessions.
  - `querySportRecords` and `queryActivityLapData` fetch runs, rides and swims on sync; `queryActivityFitFileDownloadUrls` gives each activity's FIT file (V7).
  - There is no delete or move, and no webhooks.
- The course and record field layouts (the `time` field for timed sections, sport types 2 and 3, power and heart-rate targets) are **not published**. `npm run coros:schema` prints the live schemas.

## Tests
- App: 115 tests. They cover:
  - walking-rest rules and session shapes;
  - X into Y blocks with a 60 s rest;
  - drop set blocks of 2 at −5 s/km with 90 s walks;
  - continuous sets with a 90 s end walk;
  - long runs built from blocks, with distance adding up;
  - time trials;
  - calculator parsing, maths and Daniels equivalents;
  - Ironman: sessions per sport, double days, no same-sport doubles when avoidable, growth caps per sport, power in 5 W steps, swim paces and parsing, bricks, race-day legs and estimate, the indoor version, matching by sport;
  - heart-rate ranges (which zones get them, invalid max HR, kept through fine-tuning, Ironman runs and bricks);
  - the app's account flow against a fake server (conditional saves, coach calls), and merging two saves of one plan part by part;
  - hybrid plans: the running part unchanged, gym sessions as PM sessions with no km, never matched by a run, and the template estimates; easy runs shortened by a gym session's cardio load (not before the day it was added);
  - a brick's legs joined (laps and series in a row, no leftover extras), rides judged on lap power and swims on pace per 100 m, splits per 5 km and per 100 m, logged gym sets as lifted steps and in the lift progress;
  - training load and what each session trains; bricks built in Add session; a taper that shrinks the hard sessions instead of squeezing the easy runs;
  - easier sessions (intervals, long and easy runs, time trial, race, Ironman rides, kept through moves and fine-tuning), the treadmill version, per-sport km, ticked-off sessions not counting as missed.
- Server: 53 tests (coaches, conditional saves and ride power included), run on PGlite and on a real Postgres 17 (`npm run test:postgres` with `TEST_DATABASE_URL`): fake Garmin, fake COROS, fake Apple (own RS256 and ES256 keys), the store (migrations, restarts, encryption, Garmin account moves, activity merge, JSON import).
- Both typechecks are clean, and the web export runs without console errors. Browser walkthroughs: dark mode on every screen with a live switch, heart-rate targets, mouse drag and tap-to-move, developer sign-in / account deletion against the real server.

## Open items
- Test on a physical iPhone: Sign in with Apple sheet, finger drag inside the scrolling Plan page, following the phone's Dark Mode. Apply for Garmin developer access and verify the Training API payload (MULTI_SPORT, POWER, HEART_RATE, LAP_SWIMMING). Run `coros:schema` against a real COROS account.
- Apple server-to-server notifications (consent revoked in Apple ID settings).
- Heart-rate targets for rides without a power meter; auto-scroll while dragging.
- Push notifications when new activities arrive.
- Calculator: temperature/altitude adjustments, if wanted.
- Optional real filmed clips per workout type in the guides.
- Move the bundle id to a Train2Race one (and the server's `APPLE_AUDIENCES` with it) before an App Store release.
