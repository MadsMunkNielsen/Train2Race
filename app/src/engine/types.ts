// Core domain types for the training engine.
// Everything in src/engine is pure TypeScript (no React Native imports) so it
// can be unit tested and, if needed, shared with the backend.

/** Local calendar date, formatted 'YYYY-MM-DD'. */
export type ISODate = string;

/** 0 = Monday ... 6 = Sunday */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type GoalDistance = '5k' | '10k' | 'half' | 'marathon';

export type InjuryRisk = 'low' | 'moderate' | 'high';

/** How demanding the sessions are: size, number of hard days and ramp. */
export type Level = 'beginner' | 'intermediate' | 'pro' | 'proPlus';

export interface RaceResult {
  distance: GoalDistance;
  timeSec: number;
}

/** What the plan is for: a running race, an Ironman triathlon, or hybrid (a running plan plus the athlete's own gym, Hyrox or CrossFit sessions). */
export type Program = 'run' | 'tri' | 'hybrid';

/** Ironman 70.3 (1.9 km swim, 90 km bike, 21.1 km run) or full Ironman (3.8 / 180 / 42.2). */
export type TriDistance = 'im703' | 'im';

/** 'gym': the athlete's own gym, Hyrox or CrossFit session (hybrid programs). Never sent to the watch or matched to activities. */
export type Sport = 'run' | 'bike' | 'swim' | 'gym';

/** Setup answers for an Ironman plan. Runs use the running fields of the profile. */
export interface TriSetup {
  distance: TriDistance;
  swimsPerWeek: number; // 1..5
  bikesPerWeek: number; // 1..5
  longRideDay: Weekday;
  /** What the athlete does per week now, and the longest single session in the last 90 days. */
  swimWeeklyM: number;
  bikeWeeklyKm: number;
  longestSwimM: number;
  longestRideKm: number;
  /** Functional threshold power, watts. Bike targets are set from it. */
  ftp: number;
  /** Usual average speed on easy or long rides, km/h. Used to estimate ride times. */
  rideSpeed: number;
  /** Usual swim pace, seconds per 100 m. */
  swimPace: number;
}

export interface UserProfile {
  /** 'run' when missing (plans made before V4). */
  program?: Program;
  /** Set for Ironman plans. */
  tri?: TriSetup;
  /** Running goal. For Ironman plans this is the run leg: 'half' for 70.3, 'marathon' for the full distance. */
  goal: GoalDistance;
  /** The day of the race or event the plan builds towards. */
  raceDate: ISODate;
  /** Optional name of the event, e.g. "Copenhagen Half Marathon". */
  eventName?: string;
  /** First day of training (usually the day the plan was created). */
  startDate: ISODate;
  runsPerWeek: number; // 2..6
  availableDays: Weekday[];
  longRunDay: Weekday;
  injuryRisk: InjuryRisk;
  level: Level;
  raceResults: RaceResult[];
  /** What the runner covers per week right now. The plan starts from here. */
  currentWeeklyKm: number;
  /** Longest single run in the last 90 days. Long runs may grow 10 % per 90 days from here. */
  longestRunKm: number;
  /** Days that can take a second (evening) session. Subset of availableDays. */
  doubleDays: Weekday[];
  /** How run steps are targeted: by pace (default) or by heart rate, from maxHr. */
  targets?: 'pace' | 'hr';
  /** Maximum heart rate, beats per minute. */
  maxHr?: number;
  /** Running plans: easy runs swapped for easy rides each week (cross-training). */
  crossRides?: CrossRides;
  /** Own program: no generated sessions; the athlete builds every session. */
  own?: OwnProgram;
}

/** Setup of an own program. Every target is optional: without it, steps are done by feel or typed in. */
export interface OwnProgram {
  /** Running programs: rides can be added too. Ironman programs always have them. */
  bike: boolean;
  ftp?: number;
  /** km/h, for ride times. */
  rideSpeed?: number;
  /** Usual swim pace, s per 100 m. */
  swimPace?: number;
}

/** A session the athlete built in an own program. */
export interface CustomSession {
  id: string;
  date: ISODate;
  type: WorkoutType;
  title: string;
  blocks: WorkoutBlock[];
}

/** Easy rides in a running plan: on days without a run, or in place of easy runs when there are none. */
export interface CrossRides {
  /** Rides a week (1 or 2). */
  perWeek: number;
  /** Usual easy-ride speed, km/h: sets the ride's distance. */
  rideSpeed: number;
  /** Longest ride of the last 90 days: rides grow from here. */
  longestKm: number;
  /** Rides get endurance watts when the FTP is known, otherwise they are ridden by feel. */
  ftp?: number;
}

export type Phase = 'base' | 'build' | 'peak' | 'taper';

export type WorkoutType =
  | 'easy'
  | 'long'
  | 'tempo'
  | 'intervals'
  | 'fartlek'
  | 'racePace'
  | 'recovery'
  | 'timeTrial'
  | 'swim'
  | 'bike'
  /** A ride straight into a run, as on race day. */
  | 'brick'
  /** Gym, Hyrox or CrossFit: built by the athlete in hybrid programs. */
  | 'gym'
  | 'race';

/** What the step is for. Drives Garmin intensity and how compliance is judged. */
export type StepRole = 'warmup' | 'work' | 'recover' | 'cooldown' | 'run';

/** Which pace zone the step targets. 'jog' and 'walk' have no pace target. */
export type Zone =
  | 'recovery'
  | 'easy'
  | 'steady'
  | 'marathon'
  | 'half'
  | 'tenK'
  | 'fiveK'
  | 'threshold'
  | 'interval'
  | 'repetition'
  | 'jog'
  /** Walking rest between reps, on a timer. No pace target. */
  | 'walk'
  /** Time-trial effort: a little slower than the estimated race pace for the distance (pace set per session). */
  | 'trial'
  // Bike, by share of FTP
  | 'pRecovery'
  | 'pEndurance'
  | 'pTempo'
  | 'pSweetSpot'
  | 'pThreshold'
  | 'pVo2'
  | 'pRace'
  // Swim, by pace per 100 m around CSS (critical swim speed)
  | 'sEasy'
  | 'sSteady'
  | 'sCss'
  | 'sFast'
  | 'sRace'
  | 'sDrill'
  /** Rest at the wall (swim) or between legs, on a timer. */
  | 'rest'
  /** A gym exercise or station: by reps, time or distance, no target. */
  | 'gym';

/**
 * Pace in seconds per km. `target` is the single pace shown to the runner;
 * fast/slow is the tolerance band used for watch alerts and for judging runs.
 */
export interface PaceRange {
  target: number;
  fast: number;
  slow: number;
}

export type StepDuration =
  | { kind: 'distance'; meters: number }
  | { kind: 'time'; seconds: number }
  /** Gym exercises only. */
  | { kind: 'reps'; reps: number };

/** Power target in watts: one target shown, low/high (±3 %) for the watch. */
export interface PowerTarget {
  target: number;
  low: number;
  high: number;
}

/** Swim pace in seconds per 100 m: one target shown, fast/slow for the watch. */
export interface SwimPace {
  target: number;
  fast: number;
  slow: number;
}

export interface WorkoutStep {
  kind: 'step';
  role: StepRole;
  zone: Zone;
  label: string;
  duration: StepDuration;
  /** 'run' when missing. */
  sport?: Sport;
  /** Running pace. Undefined = run by effort (no pace target). */
  pace?: PaceRange;
  /** Heart-rate range in bpm, when the runner chose heart-rate targets. Shown and sent to the watch instead of the pace. */
  hr?: { low: number; high: number };
  /** Treadmill speed for this step (treadmill version only), km/h. */
  speedKmh?: number;
  /** Bike power target. */
  power?: PowerTarget;
  /** Swim pace target. */
  swim?: SwimPace;
  /** Expected seconds per km, for time estimates of bike, swim and gym distance steps. */
  estPace?: number;
  /** Gym exercises: load in kg. */
  weightKg?: number;
}

export interface RepeatBlock {
  kind: 'repeat';
  count: number;
  steps: WorkoutStep[];
}

export type WorkoutBlock = WorkoutStep | RepeatBlock;

export interface PlannedWorkout {
  /** Stable across regenerations: `w-<date>` or `w-<date>-pm` for an evening session. */
  id: string;
  date: ISODate;
  /** Set on double days: morning and evening session. */
  slot?: 'am' | 'pm';
  week: number; // 1-based
  phase: Phase;
  type: WorkoutType;
  title: string;
  subtitle: string;
  blocks: WorkoutBlock[];
  distanceKm: number;
  durationMin: number;
  /** Quality session (intervals, tempo, race pace...). Used by the adaptation engine. */
  isKey: boolean;
  /** Made easier because the athlete isn't feeling 100% today. */
  eased?: { note: string };
  /** Why the plan changed this session (hybrid plans: shortened to make room for a gym session's load). */
  note?: string;
}

export interface PlanWeek {
  week: number;
  startDate: ISODate; // Monday
  phase: Phase;
  targetKm: number;
  cutback: boolean;
  /** Estimated training time in hours (all sports). */
  hours?: number;
}

export type PlanAdjustment =
  | { kind: 'pace'; fromDate: ISODate; vdotDelta: number; reason: string }
  | { kind: 'volume'; fromDate: ISODate; toDate: ISODate; factor: number; reason: string };

/** Workout id -> new date, for sessions the runner moved within their week. */
export type PlanMoves = Record<string, ISODate>;

export interface TrainingPlan {
  createdAt: string;
  profile: UserProfile;
  /** First day with training (can be later than profile.startDate for far-away races). */
  startDate: ISODate;
  /** Fitness estimate (Daniels VDOT) from the entered race times. */
  baseVdot: number;
  /** Planned fitness gain across the plan, in VDOT points. */
  vdotGain: number;
  raceDate: ISODate;
  weeks: PlanWeek[];
  workouts: PlannedWorkout[];
  adjustments: PlanAdjustment[];
  moves: PlanMoves;
  /** Sessions made easier ("Not feeling 100% today"), by workout id. */
  eased: string[];
  /** Own programs: the sessions the athlete built, which the workouts are made from. */
  custom?: CustomSession[];
}

// ---------------------------------------------------------------------------
// Completed activities (synced from Garmin)

export interface ActivityLap {
  distanceM: number;
  durationS: number;
  avgHr?: number;
  /** Average power, W (rides with a power meter). */
  avgPower?: number;
}

export interface CompletedActivity {
  id: string;
  source: 'garmin' | 'coros' | 'demo';
  /** 'run' when missing. */
  sport?: Sport;
  name?: string;
  /** ISO timestamp of the start, local time of the activity. */
  startTime: string;
  date: ISODate;
  distanceM: number;
  durationS: number;
  avgHr?: number;
  maxHr?: number;
  /** Watch that recorded it, e.g. "Forerunner 965". */
  device?: string;
  /** GPS track as [lat, lon], thinned to about 150 points; absent for indoor sessions. */
  route?: [number, number][];
  /**
   * Through the activity, thinned to about 300 points: [distance m, timer s, heart rate | null, elevation m | null],
   * then power W | null on rides with a power meter.
   */
  series?: [number, number, number | null, number | null, (number | null)?][];
  /** Total climb, m. */
  elevationGainM?: number;
  /** Active kilocalories. */
  calories?: number;
  /** Average running cadence, steps per minute. */
  cadence?: number;
  /** Top speed, m/s. */
  maxSpeed?: number;
  /** One lap per executed workout step when the run was a structured Garmin workout. */
  laps?: ActivityLap[];
  /** A brick or race day: the separate activities (ride, run…) this one joins, in time order. Set by matching. */
  legs?: CompletedActivity[];
}

export type WorkoutStatus = 'planned' | 'today' | 'completed' | 'missed' | 'skipped';

export interface StepResult {
  label: string;
  role: StepRole;
  /** 'run' when missing. */
  sport?: Sport;
  /** Run: pace in s/km. Swim: pace in s/100 m. */
  target?: PaceRange;
  actualPace: number; // sec/km
  /** Rides: the power target, and the lap's average power when a power meter recorded it. */
  power?: PowerTarget;
  actualPower?: number;
  /** The lap's average heart rate. */
  avgHr?: number;
  /** Distance actually covered in the step (its lap). */
  distanceM: number;
  /** + = slower (or weaker) than the target range, - = faster (or harder), 0 = in range. */
  deviation: number;
}

export interface WorkoutAnalysis {
  workoutId: string;
  activityId: string;
  distanceRatio: number;
  avgPace: number;
  /** Overall pace vs the planned average pace of the whole session (+ = slower). */
  overallDeviation: number;
  /** True when the Garmin laps lined up 1:1 with the planned steps. */
  lapsMatched: boolean;
  /** Weighted deviation of the work steps (key sessions), undefined if not measurable. */
  workDeviation?: number;
  /** Deviation of easy/long running from the easy range, undefined if not applicable. */
  easyDeviation?: number;
  steps: StepResult[];
}

// ---------------------------------------------------------------------------
// Fine-tuning suggestions

export type SuggestionKind = 'paceDown' | 'paceUp' | 'volumeDown' | 'easyTooFast';

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  createdAt: ISODate;
  title: string;
  message: string;
  evidence: string[];
  /** Applied to the plan when accepted. Undefined = informational. */
  adjustment?: PlanAdjustment;
  preview?: { label: string; from: string; to: string }[];
  status: 'pending' | 'accepted' | 'dismissed';
  resolvedAt?: ISODate;
}
