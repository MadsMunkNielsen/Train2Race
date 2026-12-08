import type { PlannedWorkout, Sport, WorkoutBlock, WorkoutStep } from '../types.js';

// Maps an app workout to the Garmin Training API V2 workout format.
//
// Field names follow the Training API V2 specification (PDF in the Garmin
// developer portal): a workout has segments, each with steps; a step is either
// a WorkoutStep or a WorkoutRepeatStep; stepOrder is one depth-first counter;
// PACE targets are speeds in metres per second; POWER targets are watts; HEART_RATE targets are bpm.
// Rides are CYCLING, swims LAP_SWIMMING (25 m pool), and sessions with more than one
// sport (bricks, race day) are MULTI_SPORT with one segment per sport.
// Verify against the current spec when your Training API access is approved.

export interface GarminStep {
  type: 'WorkoutStep';
  stepOrder: number;
  intensity: 'WARMUP' | 'COOLDOWN' | 'INTERVAL' | 'RECOVERY' | 'ACTIVE' | 'REST';
  description: string;
  durationType: 'DISTANCE' | 'TIME';
  durationValue: number;
  durationValueType: 'METER' | null;
  targetType: 'PACE' | 'POWER' | 'HEART_RATE' | 'OPEN';
  targetValue: null;
  targetValueLow: number | null;
  targetValueHigh: number | null;
  targetValueType: null;
}

export interface GarminRepeatStep {
  type: 'WorkoutRepeatStep';
  stepOrder: number;
  repeatType: 'REPEAT_UNTIL_STEPS_CMPLT';
  repeatValue: number;
  skipLastRestStep: boolean;
  steps: GarminStep[];
}

export type GarminSport = 'RUNNING' | 'CYCLING' | 'LAP_SWIMMING';

export interface GarminSegment {
  segmentOrder: number;
  sport: GarminSport;
  poolLength: number | null;
  poolLengthUnit: 'METER' | null;
  steps: (GarminStep | GarminRepeatStep)[];
}

export interface GarminWorkout {
  workoutName: string;
  description: string;
  sport: GarminSport | 'MULTI_SPORT';
  workoutProvider: string;
  workoutSourceId: string;
  isSessionTransitionEnabled: boolean;
  segments: GarminSegment[];
}

const GARMIN_SPORT: Record<Sport, GarminSport> = { run: 'RUNNING', bike: 'CYCLING', swim: 'LAP_SWIMMING' };

/** Garmin rejects workouts with too many executable steps. */
export const MAX_GARMIN_STEPS = 100;

const INTENSITY: Record<WorkoutStep['role'], GarminStep['intensity']> = {
  warmup: 'WARMUP',
  cooldown: 'COOLDOWN',
  work: 'INTERVAL',
  recover: 'RECOVERY',
  run: 'ACTIVE',
};

/** sec/km -> m/s, 3 decimals */
export const speedFromPace = (secPerKm: number) => Math.round((1000 / secPerKm) * 1000) / 1000;

function countSteps(blocks: WorkoutBlock[]): number {
  return blocks.reduce((n, b) => n + (b.kind === 'step' ? 1 : b.count * b.steps.length), 0);
}

export function toGarminWorkout(w: PlannedWorkout, provider: string): GarminWorkout {
  if (countSteps(w.blocks) > MAX_GARMIN_STEPS) {
    throw new Error(`Workout ${w.id} has more than ${MAX_GARMIN_STEPS} steps`);
  }
  let order = 0;

  const step = (s: WorkoutStep): GarminStep => {
    const distance = s.duration.kind === 'distance';
    return {
      type: 'WorkoutStep',
      stepOrder: ++order,
      // A walking rest, a rest at the wall or a transition is a timed REST step; other recoveries keep RECOVERY.
      intensity: s.zone === 'walk' || s.zone === 'rest' ? 'REST' : INTENSITY[s.role],
      // Swim pace goes in the description; pool swims have no live pace target on most watches.
      description: (s.swim ? `${s.label} @ ${Math.floor(s.swim.target / 60)}:${String(s.swim.target % 60).padStart(2, '0')}/100m` : s.label).slice(0, 50),
      durationType: distance ? 'DISTANCE' : 'TIME',
      durationValue: s.duration.kind === 'distance' ? s.duration.meters : s.duration.seconds,
      durationValueType: distance ? 'METER' : null,
      targetType: s.power ? 'POWER' : s.hr ? 'HEART_RATE' : s.pace ? 'PACE' : 'OPEN',
      targetValue: null,
      // Power: watts. Heart rate: bpm. Pace: low = slower speed, high = faster speed.
      targetValueLow: s.power ? s.power.low : s.hr ? s.hr.low : s.pace ? speedFromPace(s.pace.slow) : null,
      targetValueHigh: s.power ? s.power.high : s.hr ? s.hr.high : s.pace ? speedFromPace(s.pace.fast) : null,
      targetValueType: null,
    };
  };

  const block = (b: WorkoutBlock): GarminStep | GarminRepeatStep => {
    if (b.kind === 'step') return step(b);
    const repeat: GarminRepeatStep = {
      type: 'WorkoutRepeatStep',
      stepOrder: ++order,
      repeatType: 'REPEAT_UNTIL_STEPS_CMPLT',
      repeatValue: b.count,
      skipLastRestStep: false,
      steps: [],
    };
    repeat.steps = b.steps.map(step);
    return repeat;
  };

  // One segment per run of blocks in the same sport (a brick: cycling, then running).
  const sportOfBlock = (b: WorkoutBlock): Sport => (b.kind === 'step' ? b.sport : b.steps[0]?.sport) ?? 'run';
  const groups: { sport: Sport; blocks: WorkoutBlock[] }[] = [];
  for (const b of w.blocks) {
    const sp = sportOfBlock(b);
    const last = groups[groups.length - 1];
    if (last && last.sport === sp) last.blocks.push(b);
    else groups.push({ sport: sp, blocks: [b] });
  }
  const segments: GarminSegment[] = groups.map((g, i) => ({
    segmentOrder: i + 1,
    sport: GARMIN_SPORT[g.sport],
    poolLength: g.sport === 'swim' ? 25 : null,
    poolLengthUnit: g.sport === 'swim' ? 'METER' : null,
    steps: g.blocks.map(block),
  }));

  return {
    workoutName: `${plain(w.title)} · ${w.subtitle}`.slice(0, 80),
    description: `${plain(w.title)} · ${w.subtitle} · planned by ${provider}`.slice(0, 1024),
    sport: segments.length > 1 ? 'MULTI_SPORT' : segments[0]?.sport ?? 'RUNNING',
    workoutProvider: provider,
    workoutSourceId: provider,
    isSessionTransitionEnabled: segments.length > 1,
    segments,
  };
}

/** Titles use non-breaking spaces ("200\u00A0m") for the app's layout; watches get plain spaces. */
export const plain = (t: string) => t.replace(/\u00A0/g, ' ');
