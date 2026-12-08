import { addDays } from './dates';
import type { ActivityLap, CompletedActivity, ISODate, PlannedWorkout, TrainingPlan } from './types';
import { estimatePace, flattenBlocks } from './workouts';
import { workoutSport } from './sport';

// Generates realistic-looking synced runs so the app can be tried without a
// Garmin account. Each structured step becomes a lap, like on a Garmin watch.

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DemoOptions {
  seed?: number;
  /** Extra slowdown on key-session work steps, e.g. 0.05 = 5 % slower than target. */
  keySlowdown?: number;
  /** Dates to leave without a run. */
  missDates?: ISODate[];
}

export function simulateActivity(
  w: PlannedWorkout,
  plan: TrainingPlan,
  opts: { keySlowdown: number; rand: () => number },
): CompletedActivity {
  const { rand, keySlowdown } = opts;
  const vdot = plan.baseVdot;
  const laps: ActivityLap[] = [];
  for (const s of flattenBlocks(w.blocks)) {
    const mid = estimatePace(s, vdot);
    let factor = 1 + (rand() - 0.5) * 0.03;
    if (w.isKey && s.role === 'work' && s.zone !== 'repetition') factor += keySlowdown;
    if (s.role === 'run' && (s.zone === 'easy' || s.zone === 'recovery')) factor -= 0.01;
    const pace = mid * factor;
    let distanceM: number;
    let durationS: number;
    if (s.duration.kind === 'distance') {
      distanceM = s.duration.meters * (1 + (rand() - 0.5) * 0.01);
      durationS = (distanceM / 1000) * pace;
    } else {
      durationS = s.duration.seconds;
      distanceM = (durationS / pace) * 1000;
    }
    const hrBase = s.role === 'work' ? 168 : s.role === 'recover' ? 148 : 141;
    laps.push({ distanceM: Math.round(distanceM), durationS: Math.round(durationS), avgHr: Math.round(hrBase + (rand() - 0.5) * 8) });
  }
  const distanceM = laps.reduce((s, l) => s + l.distanceM, 0);
  const durationS = laps.reduce((s, l) => s + l.durationS, 0);
  const avgHr = Math.round(laps.reduce((s, l) => s + (l.avgHr ?? 0) * l.durationS, 0) / Math.max(1, durationS));
  const ws = workoutSport(w);
  return {
    id: `demo-${w.id}`,
    source: 'demo',
    sport: ws === 'multi' ? 'bike' : ws,
    name: w.title,
    startTime: `${w.date}T${w.slot === 'pm' ? '18' : '07'}:${String(Math.floor(rand() * 50) + 5).padStart(2, '0')}:00`,
    date: w.date,
    distanceM,
    durationS,
    avgHr,
    maxHr: avgHr + 18,
    laps,
  };
}

export function simulateHistory(plan: TrainingPlan, today: ISODate, opts: DemoOptions = {}): CompletedActivity[] {
  const rand = rng(opts.seed ?? 42);
  const miss = new Set(opts.missDates ?? []);
  return plan.workouts
    .filter((w) => w.date < today && !miss.has(w.date))
    .map((w) => simulateActivity(w, plan, { keySlowdown: opts.keySlowdown ?? 0, rand }));
}

/** Start date for a demo plan that is already three weeks under way. */
export function demoStartDate(today: ISODate): ISODate {
  return addDays(today, -20);
}
