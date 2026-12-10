import type { StepRole, WorkoutType, Zone } from '@/engine';

/** Read-through for one kind of session, shown from the workout guides on Today. */
export interface Guide {
  type: WorkoutType;
  /** One line under the title. */
  summary: string;
  /** How it should feel, in a few words. */
  effort: string;
  what: string;
  why: string[];
  how: string[];
  /** Formats the plan rotates through for this type. */
  formats?: { name: string; text: string }[];
}

/** Order of the tiles on Today: easy running first, then the hard sessions, then the race. */
export const GUIDE_ORDER: WorkoutType[] = ['easy', 'long', 'recovery', 'tempo', 'intervals', 'fartlek', 'racePace', 'timeTrial', 'race'];
/** Ironman plans: the three sports and the brick first. */
export const TRI_GUIDE_ORDER: WorkoutType[] = ['swim', 'bike', 'brick', 'easy', 'long', 'tempo', 'intervals', 'recovery', 'race'];

/** Gym sessions are the athlete's own: no guide. */
const RAW_GUIDES: Partial<Record<WorkoutType, Guide>> = {
  easy: {
    type: 'easy',
    summary: 'Relaxed running that builds your aerobic base.',
    effort: 'Conversational',
    what:
      'Most of your running. A comfortable effort you could keep up for a long time. Some easy runs end with strides: short, quick 100 m runs with a walk in between, to keep your legs sharp.',
    why: [
      'Builds the heart, lungs and muscle endurance that every other session relies on.',
      'Adds distance with little strain, so you recover between hard days.',
      'Teaches your body to run efficiently at a low effort.',
    ],
    how: [
      'Run at a pace where you can talk in full sentences.',
      'Slower is fine. Running easy days too fast is the most common mistake.',
      'On hills, keep the effort easy rather than the pace.',
      'For strides, build up to fast but relaxed over 100 m, then walk until the timer ends.',
    ],
  },
  long: {
    type: 'long',
    summary: 'Your longest run of the week, at an easy effort.',
    effort: 'Easy, then steady',
    what:
      'One run a week that is longer than the rest, built from blocks: easy running with stretches at steady or marathon pace. In base and lighter weeks the blocks are steady; in build and peak weeks they move to marathon pace. Long runs never go more than 10 % beyond your longest run of the last 90 days.',
    why: [
      'Builds endurance for the second half of your race.',
      'Strengthens muscles, tendons and bones for time on your feet.',
      'A chance to practise drinks, gels and kit for race day.',
    ],
    how: [
      'Start slower than feels necessary. The first kilometres should feel easy.',
      'Keep the effort even. A short walk break is fine if you need one.',
      'On runs over 75 to 90 minutes, bring water and some carbs.',
      'Run the blocks at the target pace, not faster. The easy stretches between them count too.',
    ],
    formats: [
      { name: 'Progressive long run', text: 'An easy start, then stretches that get faster, and 1 km easy to finish.' },
      { name: 'Block long run, two blocks', text: '2 km easy, two blocks at pace with 1 km easy between and after, e.g. 2 × 6 km.' },
      { name: 'Block long run, one block', text: '2 km easy, one long block at pace, 2 km easy, e.g. 12 km at marathon pace.' },
    ],
  },
  recovery: {
    type: 'recovery',
    summary: 'A short, very easy run that helps you recover.',
    effort: 'Very easy',
    what: 'A gentle run, slower than your easy pace. On double days it is the evening run.',
    why: ['Moves blood through tired legs without adding much load.', 'Adds a little distance on top of your main sessions.'],
    how: [
      'Keep it truly easy, slower than your easy runs.',
      'Flat routes and soft surfaces help.',
      'If you feel run down, walk part of it or skip it.',
    ],
  },
  tempo: {
    type: 'tempo',
    summary: 'Comfortably hard running at your threshold.',
    effort: 'Comfortably hard',
    what:
      'Steady running at threshold pace: the fastest pace you could hold for about an hour. Tempo days rotate between a few formats. Reps get a walking rest of about a minute per kilometre (90 s after 1 km, 3 min after 3 km); continuous sets end with a 90 s walk.',
    why: [
      'Raises the pace you can hold before you tire quickly.',
      'Makes race pace feel more controlled.',
      'Practises holding a hard effort for a long time.',
    ],
    how: [
      'You can say a few words at a time, not full sentences.',
      'Start the first rep at target pace, not faster.',
      'Aim for even splits from start to finish.',
      'Warm up fully. The tempo feels much harder if you skip it.',
    ],
    formats: [
      { name: 'Tempo', text: 'One block or a few long reps at threshold, e.g. 2 × 3 km.' },
      { name: 'Tempo 3-2-1', text: 'Shorter and faster each rep, finishing with 1 km at threshold.' },
      { name: 'Over/unders', text: '1 km at half-marathon pace into 1 km at 10K pace, repeated without stopping.' },
      { name: 'On/off kilometres', text: '1 km at marathon pace into 1 km at 5K pace, repeated without stopping.' },
      { name: 'Cruise intervals', text: '1.6 km reps at threshold with a 90 s walk.' },
      { name: 'Progressive run', text: 'Three stretches, each faster: half-marathon pace, threshold, 10K pace.' },
    ],
  },
  intervals: {
    type: 'intervals',
    summary: 'Fast reps with walking rests to build speed.',
    effort: 'Hard but controlled',
    what:
      'Repeated hard efforts at 5K pace or faster, with a walking rest on a timer after every rep: 60 s after reps up to 400 m, 90 s up to 1 km and 2 min after longer reps. There is a 90 s walk after the warm-up. The format changes from week to week.',
    why: [
      'Raises your VO₂ max, the ceiling of your aerobic fitness.',
      'Makes running at faster paces more economical.',
      'Makes your race pace feel easier.',
    ],
    how: [
      'The last rep should be as fast as the first. Don’t start too hard.',
      'Walk for the whole rest and start the next rep when the timer ends.',
      'Judge the reps by pace, not by how you feel in the first 30 seconds.',
      'If you can’t hold the pace, end the rep early rather than slowing right down.',
    ],
    formats: [
      { name: 'Repeats', text: 'Equal reps, e.g. 10 × 800 m. Ten or more short reps come as two halves with an extra rest.' },
      { name: 'X into Y', text: 'A block of longer reps, a 60 s rest, then a block of shorter, faster ones, e.g. 600 m into 200 m.' },
      { name: 'Pyramid', text: 'Reps get longer, then shorter again; the short ones are the fastest.' },
      { name: 'Drop set', text: 'Each distance twice, 5 s/km faster every block, e.g. 1 km down to 400 m.' },
      { name: 'Ladder', text: 'Reps climb from 200 m upwards at 5K pace.' },
    ],
  },
  fartlek: {
    type: 'fartlek',
    summary: 'Rolling reps: fast into a float, without stopping.',
    effort: 'Strong, then easy',
    what:
      'Rolling reps such as Rolling 300s: a fast stretch at 10K or 5K pace straight into a float at steady or marathon pace, repeated without stopping, then a 90 s walk.',
    why: [
      'Adds speed without long hard efforts.',
      'Practises changing pace, as you do in a race.',
      'Teaches you to recover while still running.',
    ],
    how: [
      'Run the fast parts at 10K effort, not flat out.',
      'Keep running through the floats at an easy pace. Don’t stop.',
      'Stay relaxed: shoulders down, quick feet.',
    ],
  },
  racePace: {
    type: 'racePace',
    summary: 'Practise the exact pace you will race at.',
    effort: 'Race effort, controlled',
    what:
      'Long reps at your goal race pace with walking rests between them. In the last weeks before the race these become short sharpeners.',
    why: ['Locks in the feel of race pace.', 'Builds confidence that you can hold it.', 'A chance to test pacing, shoes and fuelling.'],
    how: [
      'Hit the target pace. Faster is not better here.',
      'Use the walk to settle your breathing before the next rep.',
      'Notice how race pace feels, so you can find it on race day.',
    ],
  },
  timeTrial: {
    type: 'timeTrial',
    summary: 'A solo test of your current fitness.',
    effort: 'Hard, steady',
    what:
      'A hard, steady effort over 3, 5 or 10 km in a lighter week. The target is a little slower than your estimated race pace, so it is a controlled test, not an all-out race.',
    why: [
      'Shows how your fitness is developing.',
      'Updates your paces: run faster than expected and the plan suggests raising them; fall well short and it suggests easing them.',
      'Practises pacing a hard effort on your own.',
    ],
    how: [
      'Warm up fully and use the 3-minute walk to get ready.',
      'Hold the target pace for the first half. If you feel good, speed up gradually after halfway.',
      'Pick a flat route with few stops.',
      'Run it as the watch workout, so the trial is measured as its own lap.',
    ],
  },
  swim: {
    type: 'swim',
    summary: 'Pool sets built around your CSS pace.',
    effort: 'Steady to hard',
    what:
      'Swims are written in metres with a pace per 100 m and a rest at the wall on a timer. CSS (critical swim speed) is the pace you could hold for about 1500 m; your plan works it out from your usual pace. Sessions mix technique drills, CSS sets, steady endurance sets and, later on, long swims at race pace.',
    why: [
      'CSS sets raise the pace you can hold for the whole swim leg.',
      'Endurance and long swims build the distance so you leave the water fresh for the bike.',
      'Drills make each stroke more efficient, which saves energy for later.',
    ],
    how: [
      'Hold the target pace per 100 m on every rep, not faster at the start.',
      'Rest exactly as long as the timer says; the rest is part of the set.',
      'Count strokes on the drill lengths and keep them long and relaxed.',
      'Sight every few strokes on long swims if you train for open water.',
    ],
    formats: [
      { name: 'CSS set', text: 'Reps of 100–400 m at CSS pace with short rests, e.g. 6 × 200 m with 20 s rest.' },
      { name: 'Endurance swim', text: 'Longer reps at steady pace, e.g. 4 × 400 m with 30 s rest.' },
      { name: 'Speed set', text: 'Short, fast reps, e.g. 12 × 50 m with 20 s rest.' },
      { name: 'Long swim', text: 'Race distance or close to it, broken into big reps at race pace.' },
    ],
  },
  bike: {
    type: 'bike',
    summary: 'Rides in kilometres with a power target.',
    effort: 'Easy to hard',
    what:
      'Every ride is written in kilometres with one power target in watts, set from your FTP (the power you could hold for about an hour). Rides change between endurance rides, interval sessions and a long ride each week that adds blocks at race power as the race gets closer. Each ride also has an indoor version in minutes for a smart trainer.',
    why: [
      'The bike is the longest leg, so endurance here decides how fresh you are for the run.',
      'Sweet-spot and threshold intervals raise your FTP, which makes race power easier.',
      'Race-power blocks teach you to hold the right effort for hours.',
    ],
    how: [
      'Ride by power, not by speed: wind and hills change speed, the watts stay the same.',
      'Spin easily in the recoveries between intervals.',
      'On long rides, eat and drink from the start, as you plan to in the race.',
      'Indoors, use the indoor version: the trainer holds the watts for you.',
    ],
    formats: [
      { name: 'Endurance ride', text: 'A steady ride at endurance power.' },
      { name: 'Sweet spot', text: 'Long reps at about 90 % of FTP, e.g. 3 × 8 km.' },
      { name: 'Threshold', text: 'Reps at FTP, e.g. 4 × 5 km with easy spinning between.' },
      { name: 'VO\u2082 max', text: 'Short, hard reps at about 112 % of FTP.' },
      { name: 'Long ride', text: 'The week\u2019s longest ride, later with blocks at race power.' },
    ],
  },
  brick: {
    type: 'brick',
    summary: 'A ride straight into a run, as on race day.',
    effort: 'Steady, then race effort',
    what:
      'A bike session followed straight away by a short run. It is how race day feels: the legs are heavy from the bike and have to find their running rhythm quickly.',
    why: [
      'Teaches your legs to switch from cycling to running.',
      'Lets you practise your transition, shoes and nutrition.',
      'Builds confidence that you can run well off the bike.',
    ],
    how: [
      'Have your run kit ready so the change takes a minute or two.',
      'Start the run at the target pace even if it feels awkward; it settles after a kilometre or two.',
      'Keep the ride at the given power so the run is a fair test.',
    ],
  },
  race: {
    type: 'race',
    summary: 'Race day: what all the training is for.',
    effort: 'Race',
    what: 'Your goal race. The week before is lighter, with a short sharpener a few days out and rest or a shakeout the day before.',
    why: ['The plan is built so you arrive fresh and fit on this day.'],
    how: [
      'Start at goal pace or slightly slower, never faster.',
      'Keep the effort even and let the race come to you in the second half.',
      'Use only food, drinks and kit you have tried in training.',
      'Your estimated finish time is a guide, not a promise.',
    ],
  },
};

// Numbers stay on one line with their unit and sets ("2 × 3 km" never breaks inside).
const keepUnits = (v: unknown): unknown =>
  typeof v === 'string'
    ? v.replace(/(\d) (km|m|s|min|h|W|kg|bpm)\b/g, '$1\u00a0$2').replace(/(\d) × (\d)/g, '$1\u00a0×\u00a0$2')
    : Array.isArray(v)
      ? v.map(keepUnits)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, keepUnits(x)]))
        : v;
export const GUIDES = keepUnits(RAW_GUIDES) as typeof RAW_GUIDES;

/** One-line cue for a step in the walkthrough. */
export function stepCue(zone: Zone, role: StepRole): string {
  if (role === 'warmup') return 'Ease in and loosen up.';
  if (role === 'cooldown') return 'Bring it down and let your breathing settle.';
  const cues: Record<Zone, string> = {
    easy: 'Relaxed and conversational.',
    recovery: 'Very easy, slower than your easy runs.',
    steady: 'Steady, a touch quicker than easy.',
    marathon: 'Marathon pace: smooth and controlled.',
    half: 'Half-marathon pace: smooth and controlled.',
    threshold: 'Comfortably hard. A few words at a time.',
    tenK: 'Strong and even, about 10K effort.',
    fiveK: 'Hard but controlled, about 5K effort.',
    interval: 'Hard. Keep every rep at the same pace.',
    repetition: 'Fast and relaxed. Quick feet.',
    jog: 'Keep running, easy.',
    walk: 'Walk and catch your breath until the timer ends.',
    trial: 'Hold the target pace. Push in the second half if you can.',
    pRecovery: 'Spin easily and let the legs recover.',
    pEndurance: 'Steady, all-day effort. You can talk.',
    pTempo: 'Steady and firm. Short sentences.',
    pSweetSpot: 'Just under threshold. Focused but sustainable.',
    pThreshold: 'Hard: the power you could hold for an hour.',
    pVo2: 'Very hard. Hold the watts to the end of each rep.',
    pRace: 'Race power: smooth and sustainable for hours.',
    sEasy: 'Relaxed, long strokes.',
    sSteady: 'Steady pace you could hold for a long time.',
    sCss: 'CSS pace: hard but even on every rep.',
    sFast: 'Fast and controlled.',
    sRace: 'Race pace: smooth and sustainable.',
    sDrill: 'Focus on technique, not speed.',
    rest: 'Rest at the wall until the timer ends.',
    gym: 'Good form first, then the load.',
  };
  return cues[zone];
}
