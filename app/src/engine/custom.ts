import { addDays, startOfWeek, toISODate, todayISO } from './dates';
import { formatKm, formatMeters, formatPace, formatStepDuration } from './format';
import { ZONE_LABEL, estimateVdot, round5, targetPace } from './paces';
import { POWER_SHARE, bikeSpeedAt, cssFrom, powerTarget, swimPaceFor } from './triSessions';
import type { CustomSession, ISODate, PlanWeek, PlannedWorkout, Sport, StepDuration, TrainingPlan, UserProfile, WorkoutBlock, WorkoutStep, WorkoutType, Zone } from './types';
import { estimateBlocks, estimateStep, flattenBlocks } from './workouts';

// Own programs: the athlete builds every session from templates and steps. The plan is made from
// those sessions the same way a generated plan is, so the watch, matching and the run card all work.

/** What an own program knows about the athlete. Everything but the ride speed can be missing. */
export interface OwnTargets {
  vdot?: number;
  ftp?: number;
  rideSpeed: number;
  css?: number;
}

/** VDOT used to estimate run times when no race time was given. */
const FALLBACK_VDOT = 40;
const FALLBACK_RIDE_SPEED = 25;

/** Targets for built sessions: from an own program's setup, or a generated plan's (Ironman or rides). */
export function ownTargets(p: UserProfile): OwnTargets {
  const swimPace = p.own?.swimPace ?? p.tri?.swimPace;
  return {
    vdot: p.raceResults.length ? estimateVdot(p.raceResults, p.goal) : undefined,
    ftp: p.own?.ftp ?? p.tri?.ftp ?? p.crossRides?.ftp,
    rideSpeed: p.own?.rideSpeed ?? p.tri?.rideSpeed ?? p.crossRides?.rideSpeed ?? FALLBACK_RIDE_SPEED,
    css: swimPace ? cssFrom(swimPace) : undefined,
  };
}

/** Sports that can be added: run always, bike when the program has rides, swim in Ironman programs, gym in hybrid programs. */
export function ownSports(p: UserProfile): Sport[] {
  if (p.program === 'tri') return ['swim', 'bike', 'run'];
  const out: Sport[] = p.own?.bike || p.crossRides ? ['run', 'bike'] : ['run'];
  return p.program === 'hybrid' ? [...out, 'gym'] : out;
}

// ---------------------------------------------------------------------------
// Targets: named ones first (from the athlete's fitness), or typed in

export interface NamedTarget {
  zone: Zone;
  label: string;
  /** s/km for runs, watts for rides, s/100 m for swims; missing when the setup left that fitness out. */
  value?: number;
}

const RUN_ZONES: Zone[] = ['easy', 'steady', 'marathon', 'half', 'threshold', 'tenK', 'fiveK', 'interval', 'repetition'];
const BIKE_ZONES = ['pRecovery', 'pEndurance', 'pTempo', 'pSweetSpot', 'pThreshold', 'pVo2'] as const;
const SWIM_ZONES = ['sEasy', 'sSteady', 'sCss', 'sFast'] as const;

/**
 * The kinds of step for a sport (easy, threshold, interval …), each with its target when the setup gave
 * that fitness. Without it the kind still names and colours the step, done by feel or at a typed-in target.
 */
export function namedTargets(sport: Sport, t: OwnTargets): NamedTarget[] {
  if (sport === 'run') return RUN_ZONES.map((z) => ({ zone: z, label: ZONE_LABEL[z], value: t.vdot ? targetPace(z, t.vdot) : undefined }));
  if (sport === 'bike') return BIKE_ZONES.map((z) => ({ zone: z, label: ZONE_LABEL[z], value: t.ftp ? round5(t.ftp * POWER_SHARE[z]) : undefined }));
  return SWIM_ZONES.map((z) => ({ zone: z, label: ZONE_LABEL[z], value: t.css ? swimPaceFor({ css: t.css, distance: 'im703' }, z) : undefined }));
}

export function targetText(sport: Sport, value: number): string {
  return sport === 'run' ? `${formatPace(value)} /km` : sport === 'bike' ? `${value} W` : `${formatPace(value)} /100 m`;
}

/** The step's target value (s/km, W or s/100 m), or undefined when it is done by feel. */
export function stepValue(s: WorkoutStep): number | undefined {
  return s.pace?.target ?? s.power?.target ?? s.swim?.target;
}

/** Sets a step's target. A value with no named zone keeps the step's zone (for its colour). */
export function withTarget(s: WorkoutStep, t: OwnTargets, value: number | undefined, zone: Zone = s.zone): WorkoutStep {
  const { pace: _p, power: _w, swim: _s, estPace: _e, ...rest } = s;
  const out: WorkoutStep = { ...rest, zone };
  const sport = s.sport ?? 'run';
  if (sport === 'bike') {
    if (value) out.power = powerTarget(value);
    out.estPace = 3600 / (value && t.ftp ? bikeSpeedAt({ ftp: t.ftp, rideSpeed: t.rideSpeed }, value) : t.rideSpeed);
  } else if (sport === 'swim') {
    if (value) out.swim = { target: value, fast: value - 3, slow: value + 3 };
    out.estPace = (value ?? (t.css ? t.css + 14 : 130)) * 10;
  } else if (value) {
    out.pace = { target: value, fast: value - 5, slow: value + 5 };
  }
  return out;
}

/** A new step at a named zone's target when the athlete's fitness is known, otherwise by feel. */
export function ownStep(sport: Sport, role: WorkoutStep['role'], zone: Zone, duration: WorkoutStep['duration'], t: OwnTargets, label?: string): WorkoutStep {
  const rest = zone === 'walk' || zone === 'rest' || zone === 'jog';
  const base: WorkoutStep = { kind: 'step', sport, role, zone, label: label ?? ZONE_LABEL[zone], duration };
  if (rest) return sport === 'run' ? base : { ...base, zone: 'rest', label: label ?? 'Rest' };
  // Gym exercises have no target: the athlete adds a load (kg) if they want one.
  if (sport === 'gym') return base;
  return withTarget(base, t, namedTargets(sport, t).find((n) => n.zone === zone)?.value, zone);
}

// ---------------------------------------------------------------------------
// Templates: a ready-made session per type, with a suggested warm-up and cool-down

export interface Template {
  key: string;
  sport: Sport;
  /** Gym sessions: which list the template is in. */
  group?: GymGroup;
  type: WorkoutType;
  title: string;
  main: WorkoutBlock[];
  warmup?: WorkoutStep;
  cooldown?: WorkoutStep;
}

const km = (k: number) => ({ kind: 'distance' as const, meters: Math.round(k * 1000) });
const m = (x: number) => ({ kind: 'distance' as const, meters: x });
const sec = (s: number) => ({ kind: 'time' as const, seconds: s });
const reps = (n: number) => ({ kind: 'reps' as const, reps: n });

/** Hyrox stations in race order, each after a 1 km run, with a rough s/km for the time estimate. */
const HYROX: [string, StepDuration, number?][] = [
  ['SkiErg', m(1000), 270],
  ['Sled push', m(50), 3000],
  ['Sled pull', m(50), 3600],
  ['Burpee broad jumps', m(80), 3000],
  ['Row', m(1000), 260],
  ['Farmers carry', m(200), 450],
  ['Sandbag lunges', m(100), 2400],
  ['Wall balls', reps(100)],
];
/** Time estimates for distance exercises slower than the default 5:00 /km. */
const PACE_OF = new Map(HYROX.filter((h) => h[2]).map(([n, , p]) => [n, p!]));

// ---------------------------------------------------------------------------
// The exercise library: what the athlete picks from when building a gym, Hyrox or CrossFit session.

export type GymGroup = 'gym' | 'hyrox' | 'crossfit';
export const GYM_GROUPS: { value: GymGroup; label: string }[] = [
  { value: 'gym', label: 'Gym' },
  { value: 'hyrox', label: 'Hyrox' },
  { value: 'crossfit', label: 'CrossFit' },
];

export interface LibraryExercise {
  name: string;
  group: GymGroup;
  /** Muscle group or kind ("Chest", "Stations", "Gymnastics"). */
  section: string;
  /** What it is usually done in: reps, a time or a distance. */
  duration: StepDuration;
}

/** A plain name is 10 reps. */
type Entry = string | [string, StepDuration];
const LIBRARY: [GymGroup, string, Entry[]][] = [
  ['gym', 'Chest', ['Bench press', 'Incline bench press', 'Decline bench press', 'Dumbbell bench press', 'Incline dumbbell press', 'Dumbbell fly', 'Cable fly', 'Chest press machine', 'Pec deck', 'Push-ups', 'Dips']],
  ['gym', 'Back', ['Deadlift', 'Pull-ups', 'Chin-ups', 'Lat pulldown', 'Barbell row', 'Pendlay row', 'Dumbbell row', 'Seated cable row', 'T-bar row', 'Chest-supported row', 'Face pull', 'Straight-arm pulldown', 'Back extension', 'Rack pull', 'Shrugs']],
  [
    'gym',
    'Legs',
    [
      'Back squat', 'Front squat', 'Goblet squat', 'Hack squat', 'Leg press', 'Bulgarian split squat', ['Walking lunges', reps(12)], 'Reverse lunges', 'Step-ups',
      'Leg extension', 'Leg curl', 'Romanian deadlift', 'Single-leg Romanian deadlift', 'Hip thrust', 'Glute bridge', 'Good morning', ['Nordic curl', reps(5)],
      ['Calf raises', reps(15)], ['Seated calf raises', reps(15)], 'Hip abduction', 'Hip adduction', ['Wall sit', sec(60)],
    ],
  ],
  ['gym', 'Shoulders', ['Overhead press', 'Seated dumbbell press', 'Arnold press', 'Push press', ['Lateral raises', reps(15)], ['Cable lateral raises', reps(15)], 'Front raises', ['Rear delt fly', reps(15)], 'Upright row']],
  ['gym', 'Arms', ['Barbell curl', 'Dumbbell curl', 'Hammer curl', 'Preacher curl', 'Cable curl', 'Incline dumbbell curl', 'Triceps pushdown', 'Overhead triceps extension', 'Skull crushers', 'Close-grip bench press', 'Bench dips']],
  [
    'gym',
    'Core',
    [
      ['Plank', sec(60)], ['Side plank', sec(45)], ['Copenhagen plank', sec(30)], 'Hanging leg raises', 'Cable crunch', 'Ab wheel rollout', ['Russian twists', reps(20)],
      'Dead bug', 'Bird dog', 'Pallof press', ['Hollow hold', sec(30)], ['Sit-ups', reps(20)], ['Bicycle crunch', reps(20)], ['Mountain climbers', reps(30)],
    ],
  ],
  ['gym', 'Cardio', [['Treadmill', sec(600)], ['Stationary bike', sec(600)], ['Elliptical', sec(600)], ['Stair climber', sec(600)], ['Rowing machine', m(2000)], ['Jump rope', sec(120)]]],
  ['hyrox', 'Stations', HYROX.map(([n, d]) => [n, d] as Entry)],
  ['hyrox', 'Running', [['Run', km(1)], ['Treadmill run', km(1)]]],
  [
    'hyrox',
    'Training',
    [
      ['Sled drag', m(50)], ['Sandbag carry', m(100)], 'Sandbag cleans', 'Sandbag over shoulder', ['Kettlebell swings', reps(20)], ['Burpees', reps(15)],
      ['Walking lunges', reps(20)], ['Wall sit', sec(60)], 'Thrusters', ['BikeErg', m(2000)], ['Assault bike', sec(300)],
    ],
  ],
  [
    'crossfit',
    'Weightlifting',
    [
      ['Clean', reps(5)], ['Power clean', reps(5)], ['Squat clean', reps(5)], ['Hang power clean', reps(5)], ['Hang squat clean', reps(5)], ['Clean and jerk', reps(5)],
      ['Snatch', reps(3)], ['Power snatch', reps(3)], ['Hang power snatch', reps(3)], ['Push jerk', reps(5)], ['Split jerk', reps(5)], 'Push press', 'Thrusters',
      'Overhead squat', 'Front squat', 'Back squat', 'Deadlift', 'Sumo deadlift high pull', 'Shoulder to overhead',
    ],
  ],
  [
    'crossfit',
    'Gymnastics',
    [
      'Pull-ups', 'Chest-to-bar pull-ups', ['Muscle-ups', reps(5)], ['Bar muscle-ups', reps(5)], 'Toes-to-bar', 'Knees-to-elbows', 'Handstand push-ups', ['Handstand walk', m(10)],
      'Pistols', 'Ring dips', ['Rope climbs', reps(3)], ['Push-ups', reps(15)], ['Air squats', reps(20)], ['Sit-ups', reps(20)], 'Burpees', 'Box jumps',
      'Burpee box jump-overs', ['Double-unders', reps(50)], ['Wall walks', reps(5)], ['L-sit', sec(30)],
    ],
  ],
  [
    'crossfit',
    'Kettlebell, dumbbell and ball',
    [
      ['Kettlebell swings', reps(15)], ['American kettlebell swings', reps(15)], 'Goblet squats', 'Kettlebell clean', 'Dumbbell snatch', 'Dumbbell thrusters', 'Devil press',
      ['Turkish get-up', reps(3)], 'Dumbbell box step-overs', ['Wall balls', reps(20)], 'Medicine ball cleans', ['Slam balls', reps(15)], ['Farmers carry', m(50)],
    ],
  ],
  ['crossfit', 'Cardio', [['Row', m(500)], ['SkiErg', m(500)], ['Assault bike', sec(60)], ['BikeErg', m(1000)], ['Run', m(400)], ['Single-unders', reps(100)], ['Shuttle runs', m(100)]]],
];

export const EXERCISES: LibraryExercise[] = LIBRARY.flatMap(([group, section, list]) =>
  list.map((e) => (typeof e === 'string' ? { name: e, group, section, duration: reps(10) } : { name: e[0], group, section, duration: e[1] })),
);

/** A gym step for an exercise, with a slower time estimate for the heavy Hyrox stations. */
export function exerciseStep(name: string, duration: StepDuration): WorkoutStep {
  const estPace = PACE_OF.get(name);
  return { kind: 'step', sport: 'gym', role: 'work', zone: 'gym', label: name, duration, ...(estPace && { estPace }) };
}

export function templates(sport: Sport, t: OwnTargets): Template[] {
  const S = (role: WorkoutStep['role'], zone: Zone, d: WorkoutStep['duration'], label?: string) => ownStep(sport, role, zone, d, t, label);
  if (sport === 'run') {
    const wu = S('warmup', 'easy', km(2), 'Warm-up');
    const cd = S('cooldown', 'easy', km(1), 'Cool-down');
    return [
      { key: 'easy', sport, type: 'easy', title: 'Easy run', main: [S('run', 'easy', km(8), 'Easy run')] },
      { key: 'long', sport, type: 'long', title: 'Long run', main: [S('run', 'easy', km(14), 'Long run')] },
      { key: 'tempo', sport, type: 'tempo', title: 'Tempo', warmup: wu, cooldown: cd, main: [S('work', 'threshold', km(5), 'Tempo')] },
      {
        key: 'intervals', sport, type: 'intervals', title: 'Intervals', warmup: wu, cooldown: cd,
        main: [{ kind: 'repeat', count: 6, steps: [S('work', 'interval', m(800), 'Interval'), S('recover', 'walk', sec(90), 'Walking rest')] }],
      },
      {
        key: 'fartlek', sport, type: 'fartlek', title: 'Fartlek', warmup: wu, cooldown: cd,
        main: [{ kind: 'repeat', count: 8, steps: [S('work', 'fiveK', sec(60), 'Fast'), S('recover', 'jog', sec(60), 'Easy jog')] }],
      },
      { key: 'recovery', sport, type: 'recovery', title: 'Recovery run', main: [S('run', 'recovery', km(5), 'Recovery run')] },
    ];
  }
  if (sport === 'gym') {
    const G = (label: string, d: StepDuration = reps(10)) => exerciseStep(label, d);
    const rest = (s: number) => S('recover', 'rest', sec(s));
    /** Sets of one exercise with a rest after each: sets(4, 'Back squat', 5) is 4 × 5 reps. */
    const sets = (n: number, label: string, r: number | StepDuration, restSec = 90): WorkoutBlock => ({
      kind: 'repeat',
      count: n,
      steps: [G(label, typeof r === 'number' ? reps(r) : r), rest(restSec)],
    });
    const rounds = (n: number, items: [string, StepDuration][], restSec?: number): WorkoutBlock => ({
      kind: 'repeat',
      count: n,
      steps: [...items.map(([l, d]) => G(l, d)), ...(restSec ? [rest(restSec)] : [])],
    });
    /** 21-15-9 style: every exercise at each count in turn. */
    const ladder = (counts: number[], names: string[]) => counts.flatMap((c) => names.map((nm) => G(nm, reps(c))));
    const wu = S('warmup', 'gym', sec(600), 'Warm-up');
    const cd = S('cooldown', 'gym', sec(300), 'Mobility');
    const T = (group: GymGroup, key: string, title: string, main: WorkoutBlock[], cool = true): Template => ({
      key, group, sport, type: 'gym', title, warmup: wu, ...(cool && { cooldown: cd }), main,
    });
    const run = G('Run', km(1));
    return [
      // Gym
      T('gym', 'strength', 'Strength', [sets(4, 'Back squat', 5, 120), sets(4, 'Bench press', 6, 120), sets(3, 'Romanian deadlift', 8)]),
      T('gym', 'push', 'Push', [sets(4, 'Bench press', 8, 120), sets(3, 'Overhead press', 8), sets(3, 'Incline dumbbell press', 10), sets(3, 'Lateral raises', 15, 60), sets(3, 'Triceps pushdown', 12, 60)]),
      T('gym', 'pull', 'Pull', [sets(3, 'Deadlift', 5, 150), sets(4, 'Pull-ups', 8), sets(3, 'Barbell row', 8), sets(3, 'Face pull', 15, 60), sets(3, 'Dumbbell curl', 12, 60)]),
      T('gym', 'legs', 'Legs', [sets(4, 'Back squat', 6, 120), sets(3, 'Romanian deadlift', 8), sets(3, 'Leg press', 10), sets(3, 'Leg curl', 12, 60), sets(4, 'Calf raises', 15, 60)]),
      T('gym', 'upper', 'Upper body', [sets(4, 'Bench press', 6, 120), sets(4, 'Barbell row', 6, 120), sets(3, 'Overhead press', 8), sets(3, 'Lat pulldown', 10), sets(2, 'Hammer curl', 12, 60), sets(2, 'Skull crushers', 12, 60)]),
      T('gym', 'lower', 'Lower body', [sets(4, 'Back squat', 5, 150), sets(3, 'Hip thrust', 10), sets(3, 'Bulgarian split squat', 10), sets(3, 'Leg extension', 12, 60), sets(3, 'Plank', sec(60), 60)]),
      T('gym', 'fullBody', 'Full body', [sets(3, 'Back squat', 8, 120), sets(3, 'Bench press', 8, 120), sets(3, 'Barbell row', 8), sets(3, 'Overhead press', 10), sets(3, 'Plank', sec(60), 60)]),
      T('gym', 'fiveByFive', '5 × 5', [sets(5, 'Back squat', 5, 180), sets(5, 'Bench press', 5, 180), sets(5, 'Barbell row', 5, 180)]),
      T('gym', 'runnerStrength', 'Strength for runners', [
        sets(3, 'Bulgarian split squat', 8), sets(3, 'Single-leg Romanian deadlift', 8), sets(3, 'Step-ups', 10, 60), sets(3, 'Calf raises', 15, 60), sets(3, 'Nordic curl', 5), sets(3, 'Side plank', sec(45), 30),
      ]),
      T('gym', 'core', 'Core', [rounds(3, [['Plank', sec(45)], ['Hanging leg raises', reps(12)], ['Ab wheel rollout', reps(10)], ['Russian twists', reps(20)], ['Dead bug', reps(12)]], 60)], false),
      // Hyrox
      T('hyrox', 'hyrox', 'Hyrox simulation', HYROX.flatMap(([label, d]) => [run, G(label, d)]), false),
      T('hyrox', 'hyroxFirstHalf', 'Hyrox first half', HYROX.slice(0, 4).flatMap(([label, d]) => [run, G(label, d)])),
      T('hyrox', 'hyroxSecondHalf', 'Hyrox second half', HYROX.slice(4).flatMap(([label, d]) => [run, G(label, d)])),
      T('hyrox', 'stations', 'Stations only', HYROX.map(([label, d]) => G(label, d))),
      T('hyrox', 'compromised', 'Compromised running', [rounds(4, [['Wall balls', reps(25)], ['Run', km(1)]], 90)]),
      T('hyrox', 'sleds', 'Sleds and carries', [sets(4, 'Sled push', m(25)), sets(4, 'Sled pull', m(25)), sets(3, 'Farmers carry', m(100)), sets(3, 'Sandbag lunges', m(50))]),
      T('hyrox', 'ergs', 'Erg intervals', [rounds(4, [['SkiErg', m(500)], ['Row', m(500)]], 90)]),
      T('hyrox', 'burpeesWallBalls', 'Burpees, lunges and wall balls', [rounds(5, [['Burpee broad jumps', m(20)], ['Sandbag lunges', m(20)], ['Wall balls', reps(20)]], 60)]),
      // CrossFit
      T('crossfit', 'crossfit', 'CrossFit WOD', [rounds(5, [['Pull-ups', reps(10)], ['Push-ups', reps(15)], ['Air squats', reps(20)]])]),
      T('crossfit', 'fran', 'Fran (21-15-9)', ladder([21, 15, 9], ['Thrusters', 'Pull-ups'])),
      T('crossfit', 'cindy', 'Cindy (20 min AMRAP)', [rounds(20, [['Pull-ups', reps(5)], ['Push-ups', reps(10)], ['Air squats', reps(15)]])]),
      T('crossfit', 'helen', 'Helen (3 rounds)', [rounds(3, [['Run', m(400)], ['Kettlebell swings', reps(21)], ['Pull-ups', reps(12)]])]),
      T('crossfit', 'grace', 'Grace (30 for time)', [G('Clean and jerk', reps(30))]),
      T('crossfit', 'karen', 'Karen (150 wall balls)', [G('Wall balls', reps(150))]),
      T('crossfit', 'annie', 'Annie (50-40-30-20-10)', ladder([50, 40, 30, 20, 10], ['Double-unders', 'Sit-ups'])),
      T('crossfit', 'diane', 'Diane (21-15-9)', ladder([21, 15, 9], ['Deadlift', 'Handstand push-ups'])),
      T('crossfit', 'jackie', 'Jackie', [G('Row', m(1000)), G('Thrusters', reps(50)), G('Pull-ups', reps(30))]),
      T('crossfit', 'dt', 'DT (5 rounds)', [rounds(5, [['Deadlift', reps(12)], ['Hang power clean', reps(9)], ['Push jerk', reps(6)]])]),
      T('crossfit', 'murph', 'Murph', [G('Run', m(1600)), rounds(20, [['Pull-ups', reps(5)], ['Push-ups', reps(10)], ['Air squats', reps(15)]]), G('Run', m(1600))]),
      T('crossfit', 'chipper', 'Chipper', [G('Double-unders', reps(50)), G('Wall balls', reps(40)), G('Kettlebell swings', reps(30)), G('Box jumps', reps(20)), G('Burpees', reps(10))]),
      T('crossfit', 'oly', 'Olympic lifting', [sets(5, 'Power clean', 3, 120), sets(5, 'Power snatch', 3, 120), sets(3, 'Front squat', 5, 120)]),
    ];
  }
  if (sport === 'bike') {
    const wu = S('warmup', 'pRecovery', sec(600), 'Warm-up');
    const cd = S('cooldown', 'pRecovery', sec(600), 'Cool-down');
    return [
      { key: 'endurance', sport, type: 'bike', title: 'Endurance ride', main: [S('run', 'pEndurance', km(40), 'Endurance')] },
      {
        key: 'bikeIntervals', sport, type: 'bike', title: 'Bike intervals', warmup: wu, cooldown: cd,
        main: [{ kind: 'repeat', count: 4, steps: [S('work', 'pThreshold', sec(480), 'Threshold'), S('recover', 'pRecovery', sec(240), 'Easy spin')] }],
      },
      { key: 'easySpin', sport, type: 'bike', title: 'Easy spin', main: [S('run', 'pRecovery', sec(2700), 'Easy spin')] },
    ];
  }
  const wu = S('warmup', 'sEasy', m(300), 'Warm-up');
  const cd = S('cooldown', 'sEasy', m(200), 'Cool-down');
  return [
    {
      key: 'swimEndurance', sport, type: 'swim', title: 'Endurance swim', warmup: wu, cooldown: cd,
      main: [{ kind: 'repeat', count: 4, steps: [S('work', 'sSteady', m(400), 'Steady'), S('recover', 'rest', sec(30))] }],
    },
    {
      key: 'css', sport, type: 'swim', title: 'CSS intervals', warmup: wu, cooldown: cd,
      main: [{ kind: 'repeat', count: 8, steps: [S('work', 'sCss', m(100), 'CSS'), S('recover', 'rest', sec(15))] }],
    },
    { key: 'swimEasy', sport, type: 'swim', title: 'Easy swim', main: [S('run', 'sEasy', m(1500), 'Easy swim')] },
  ];
}

/** Which sport a built session is (its steps all share one). */
/** Bricks: a ride straight into a run, as in an Ironman plan. Each step keeps its own sport. */
export function brickTemplates(t: OwnTargets): Template[] {
  const B = (role: WorkoutStep['role'], zone: Zone, d: StepDuration, label: string) => ownStep('bike', role, zone, d, t, label);
  const R = (d: StepDuration, label = 'Run off the bike') => ownStep('run', 'work', 'marathon', d, t, label);
  const warmup = B('warmup', 'pRecovery', sec(600), 'Warm-up');
  return [
    { key: 'brick', sport: 'bike', type: 'brick', title: 'Brick', warmup, main: [B('run', 'pEndurance', km(40), 'Endurance'), R(km(5))] },
    {
      key: 'tempoBrick', sport: 'bike', type: 'brick', title: 'Tempo brick', warmup,
      main: [{ kind: 'repeat', count: 2, steps: [B('work', 'pTempo', km(10), 'Tempo'), B('recover', 'pRecovery', km(3), 'Easy spin')] }, R(km(5))],
    },
    {
      key: 'brickRepeats', sport: 'bike', type: 'brick', title: 'Brick repeats', warmup,
      main: [{ kind: 'repeat', count: 3, steps: [B('work', 'pTempo', km(10), 'Ride'), R(km(2), 'Run')] }],
    },
  ];
}

export const sessionSport = (s: Pick<CustomSession, 'blocks'>): Sport => {
  const first = s.blocks[0];
  return ((first?.kind === 'step' ? first : first?.steps[0])?.sport ?? 'run') as Sport;
};

export function durationText(d: WorkoutStep['duration'], sport: Sport): string {
  if (d.kind === 'reps') return formatStepDuration(d);
  if (d.kind === 'time') return d.seconds % 60 ? `${Math.floor(d.seconds / 60)}:${String(d.seconds % 60).padStart(2, '0')} min` : `${d.seconds / 60} min`;
  return sport === 'swim' || d.meters < 1000 ? formatMeters(d.meters) : formatKm(d.meters / 1000);
}

/** "6 × 800 m", or the distance (or time) of a one-part session. */
export function sessionSubtitle(blocks: WorkoutBlock[], vdot: number): string {
  const sport = sessionSport({ blocks });
  const main = blocks.filter((b) => b.kind === 'repeat' || (b.role !== 'warmup' && b.role !== 'cooldown'));
  // Gym sessions: what's in it ("Back squat, Bench press, Romanian deadlift").
  if (sport === 'gym') return [...new Set(flattenBlocks(main).filter((s) => s.zone !== 'rest').map((s) => s.label))].join(', ');
  const steps = flattenBlocks(blocks);
  // Bricks: "40 km ride + 5 km run".
  if (steps.some((x) => x.sport === 'run') && steps.some((x) => x.sport === 'bike')) {
    const kmOf = (sp: Sport) => Math.round(steps.filter((x) => (x.sport ?? 'run') === sp).reduce((a, x) => a + estimateStep(x, vdot).km, 0) * 10) / 10;
    return `${formatKm(kmOf('bike'))} ride + ${formatKm(kmOf('run'))} run`;
  }
  const rep = main.find((b) => b.kind === 'repeat');
  if (rep && rep.kind === 'repeat') return `${rep.count} × ${durationText(rep.steps[0].duration, sport)}`;
  if (steps.length === 1) return durationText(steps[0].duration, sport);
  const e = estimateBlocks(blocks, vdot);
  return sport === 'swim' ? formatMeters(Math.round(e.km * 1000)) : formatKm(Math.round(e.km * 10) / 10);
}

// ---------------------------------------------------------------------------
// The plan

/** Weeks shown after the last session (or today), so there is always room to add more. */
const WEEKS_AHEAD = 4;

let seq = 0;
export function newSessionId(): string {
  return `c-${Date.now().toString(36)}-${(seq++).toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/** The day a session was added (its id starts with the time it was made), when it says. */
export function addedOn(s: Pick<CustomSession, 'id'>): ISODate | undefined {
  const t = s.id.startsWith('c-') ? parseInt(s.id.split('-')[1], 36) : NaN;
  return t > 0 ? toISODate(new Date(t)) : undefined;
}

export function buildOwnPlan(profile: UserProfile, sessions: CustomSession[], opts: { createdAt?: string; today?: ISODate }): TrainingPlan {
  const t = ownTargets(profile);
  const vdot = t.vdot ?? FALLBACK_VDOT;
  const start = startOfWeek(profile.startDate);
  const today = opts.today ?? todayISO();
  const last = [today, profile.startDate, ...sessions.map((s) => s.date)].sort().pop()!;
  const end = addDays(startOfWeek(last), 7 * (WEEKS_AHEAD + 1) - 1);
  const weekOf = (d: ISODate) => Math.round((Date.parse(startOfWeek(d)) - Date.parse(start)) / (7 * 86_400_000)) + 1;

  const kept = sessions.filter((s) => s.date >= start && s.date <= end);
  const perDay = new Map<ISODate, number>();
  const workouts: PlannedWorkout[] = [...kept]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((s) => {
      const n = perDay.get(s.date) ?? 0;
      perDay.set(s.date, n + 1);
      const w = toWorkout(s, vdot, weekOf(s.date), 'base');
      return kept.filter((x) => x.date === s.date).length > 1 ? { ...w, slot: n === 0 ? 'am' : 'pm' } : w;
    });

  const weeks: PlanWeek[] = [];
  for (let d = start, w = 1; d <= end; d = addDays(d, 7), w++) {
    const list = workouts.filter((x) => x.week === w);
    weeks.push({
      week: w,
      startDate: d,
      phase: 'base',
      cutback: false,
      targetKm: Math.round(list.filter((x) => x.type !== 'bike' && x.type !== 'swim').reduce((s, x) => s + x.distanceKm, 0)),
      hours: Math.round((list.reduce((s, x) => s + x.durationMin, 0) / 60) * 10) / 10,
    });
  }

  return {
    createdAt: opts.createdAt ?? new Date().toISOString(),
    profile,
    startDate: start,
    baseVdot: vdot,
    vdotGain: 0,
    raceDate: end,
    weeks,
    workouts,
    adjustments: [],
    moves: {},
    eased: [],
    custom: sessions,
  };
}

/** Own programs: moving a session changes its date, and the main session on that day takes the old date (a swap). */
export function moveCustomSession(plan: TrainingPlan, id: string, toDate: ISODate): CustomSession[] {
  const from = plan.workouts.find((w) => w.id === id)?.date;
  const other = plan.workouts.find((w) => w.date === toDate && w.slot !== 'pm')?.id;
  return (plan.custom ?? []).map((s) => (s.id === id ? { ...s, date: toDate } : s.id === other && from ? { ...s, date: from } : s));
}

function toWorkout(s: CustomSession, vdot: number, week: number, phase: PlannedWorkout['phase']): PlannedWorkout {
  const e = estimateBlocks(s.blocks, vdot);
  return {
    id: s.id,
    date: s.date,
    week,
    phase,
    type: s.type,
    title: s.title,
    subtitle: sessionSubtitle(s.blocks, vdot),
    blocks: s.blocks,
    distanceKm: Math.round(e.km * 10) / 10,
    durationMin: Math.round(e.sec / 60),
    isKey: flattenBlocks(s.blocks).some((x) => x.role === 'work'),
  };
}

/**
 * Generated plans: sessions the athlete added on top (an extra easy run). An extra on a day with a
 * planned session becomes its evening session; a day never gets more than two.
 */
export function addExtras(plan: TrainingPlan, extras: CustomSession[]): TrainingPlan {
  if (!extras.length) return plan;
  let workouts = [...plan.workouts];
  for (const s of [...extras].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const week = plan.weeks.find((w) => s.date >= w.startDate && s.date <= addDays(w.startDate, 6));
    const there = workouts.filter((w) => w.date === s.date);
    if (!week || there.length >= 2 || s.date >= plan.raceDate) continue;
    const w = toWorkout(s, plan.baseVdot, week.week, week.phase);
    if (there.length) workouts = workouts.map((x) => (x.date === s.date ? { ...x, slot: 'am' } : x));
    workouts.push(there.length ? { ...w, slot: 'pm' } : w);
  }
  workouts.sort((a, b) => (a.date === b.date ? (a.slot === 'pm' ? 1 : -1) : a.date < b.date ? -1 : 1));
  return { ...plan, workouts, custom: extras };
}

/** Copies of sessions on new dates (copy to a day, repeat weekly, copy last week), each with its own id. */
export function copySessions(list: CustomSession[], shiftDays: number): CustomSession[] {
  return list.map((s) => ({ ...s, id: newSessionId(), date: addDays(s.date, shiftDays) }));
}

// ---------------------------------------------------------------------------
// Lifts: progress tracking from done gym sessions (not a prediction)

/** Estimated one-rep max (Epley): weight × (1 + reps / 30); a single is the weight itself. */
export const oneRepMax = (kg: number, reps: number) => (reps === 1 ? kg : kg * (1 + reps / 30));
/** Reps you can do at a share of your one-rep max: Epley the other way round (0.8 → 8, 0.5 → 30). */
export const repsAtShare = (share: number) => (share >= 1 ? 1 : Math.round(30 * (1 / share - 1)));
/** Sets of more reps than this say little about a max. */
export const MAX_REPS_FOR_1RM = 12;

export interface LiftProgress {
  name: string;
  /** Estimated 1RM (kg) in the first and the latest session with this lift. */
  first: number;
  latest: number;
  sessions: number;
  /** The best estimated 1RM of every session with this lift, oldest first. */
  points: { date: ISODate; kg: number }[];
}

/** One set as it was done: reps (seconds or metres for timed and distance exercises) and the load. */
export interface SetLog {
  amount: number;
  kg?: number;
}

/** A gym session's done sets, by the set's place in the session's steps (flattenBlocks order). */
export type GymLog = Record<number, SetLog>;

/** Gym sets that can be logged: the exercises, not the warm-up, rests or mobility. */
export const isSet = (s: WorkoutStep) => s.sport === 'gym' && s.role === 'work';

/** A logged set as a duration of the planned set's kind. */
export const loggedDuration = (planned: StepDuration, l: SetLog): StepDuration =>
  planned.kind === 'reps' ? { kind: 'reps', reps: l.amount } : planned.kind === 'time' ? { kind: 'time', seconds: l.amount } : { kind: 'distance', meters: l.amount };

/** A session as it was done: every logged set with what was lifted; sets not logged are left out. */
export function liftedSteps(blocks: WorkoutBlock[], log: GymLog): WorkoutStep[] {
  return flattenBlocks(blocks).flatMap((s, i) => {
    const l = log[i];
    if (!l || !isSet(s)) return [];
    const { weightKg: _planned, ...rest } = s;
    return [{ ...rest, duration: loggedDuration(s.duration, l), ...(l.kg !== undefined && { weightKg: l.kg }) }];
  });
}

/** Each loaded lift's best estimated 1RM per session, first and latest, most-trained lifts first. */
export function liftProgress(sessions: { date: ISODate; blocks: WorkoutBlock[] }[]): LiftProgress[] {
  const lifts = new Map<string, { name: string; days: Map<ISODate, number> }>();
  for (const s of sessions) {
    for (const st of flattenBlocks(s.blocks)) {
      const d = st.duration;
      if (st.sport !== 'gym' || !st.weightKg || d.kind !== 'reps' || d.reps > MAX_REPS_FOR_1RM) continue;
      const key = st.label.trim().toLowerCase();
      const lift = lifts.get(key) ?? { name: st.label.trim(), days: new Map<ISODate, number>() };
      lift.days.set(s.date, Math.max(lift.days.get(s.date) ?? 0, oneRepMax(st.weightKg, d.reps)));
      lifts.set(key, lift);
    }
  }
  return [...lifts.values()]
    .map(({ name, days }) => {
      const points = [...days.keys()].sort().map((date) => ({ date, kg: days.get(date)! }));
      return { name, sessions: points.length, first: points[0].kg, latest: points[points.length - 1].kg, points };
    })
    .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
}
