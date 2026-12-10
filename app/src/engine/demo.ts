import { addDays } from './dates';
import { isSet, ownTargets, templates } from './custom';
import type { GymLog } from './custom';
import type { ActivityLap, CompletedActivity, CustomSession, ISODate, PlannedWorkout, TrainingPlan, UserProfile, WorkoutStep } from './types';
import { INTENSITY } from './load';
import { estimatePace, flattenBlocks } from './workouts';

// Generates realistic-looking synced runs, rides and swims so the app can be tried without a
// watch. Each structured step becomes a lap, like on a Garmin watch.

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


/** "2026-12-01T07:12:00" plus some seconds (the watch's local time, no zone). */
function later(startTime: string, sec: number): string {
  const d = new Date(`${startTime.slice(0, 19)}Z`);
  return new Date(d.getTime() + sec * 1000).toISOString().slice(0, 19);
}

/**
 * One activity for a run of steps of one sport: a lap per step (with power on rides) and the series the
 * details screen charts, about one point every 5 s or more: distance, timer, a heart rate that lags behind
 * the effort, rolling ground (not in the pool) and power.
 */
function simulateSteps(
  w: PlannedWorkout,
  steps: WorkoutStep[],
  plan: TrainingPlan,
  opts: { keySlowdown: number; rand: () => number },
  id: string,
  startTime: string,
): CompletedActivity {
  const { rand, keySlowdown } = opts;
  const vdot = plan.baseVdot;
  const maxHr = plan.profile.maxHr ?? 190;
  const sport = steps[0].sport ?? 'run';
  const laps: ActivityLap[] = [];
  const series: NonNullable<CompletedActivity['series']> = [];
  const planned = steps.reduce((t, s) => t + (s.duration.kind === 'time' ? s.duration.seconds : (s.duration.kind === 'distance' ? s.duration.meters / 1000 : 0) * Math.min(estimatePace(s, vdot), 900)), 0);
  const dt = Math.max(5, planned / 300);
  let d = 0;
  let t = 0;
  let hr = maxHr * 0.6;
  const ground = (m: number) => (sport === 'swim' ? null : Math.round((20 + 8 * Math.sin(m / 1500) + 3 * Math.sin(m / 380)) * 10) / 10);
  for (const s of steps) {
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
      durationS = s.duration.kind === 'time' ? s.duration.seconds : 0;
      distanceM = (durationS / pace) * 1000;
    }
    // Riding slower than planned means less power: watts scale with speed.
    const watts = s.power ? s.power.target / factor : undefined;
    // Heart rate settles with the effort: about 75 % of max easy, 90 % at threshold (lower in the water).
    const target = maxHr * Math.min(0.95, 0.35 + 0.55 * INTENSITY[s.zone]) * (sport === 'swim' ? 0.94 : 1);
    const k = Math.max(1, Math.round(durationS / dt));
    const hrs: number[] = [];
    for (let j = 1; j <= k; j++) {
      hr += (target - hr) * (1 - Math.exp(-durationS / k / 35)) + (rand() - 0.5) * 2;
      hrs.push(hr);
      const dj = d + (distanceM * j) / k + (j < k ? (distanceM / k) * 0.04 * Math.sin(j * 0.4) : 0);
      series.push([
        Math.round(dj),
        Math.round(t + (durationS * j) / k),
        Math.round(hr),
        ground(dj),
        ...(sport === 'bike' ? [watts ? Math.round(watts * (1 + (rand() - 0.5) * 0.08)) : null] : []),
      ] as (typeof series)[number]);
    }
    d += distanceM;
    t += durationS;
    laps.push({
      distanceM: Math.round(distanceM),
      durationS: Math.round(durationS),
      avgHr: Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length),
      ...(watts && { avgPower: Math.round(watts) }),
    });
  }
  series.unshift([0, 0, Math.round(maxHr * 0.6), ground(0), ...(sport === 'bike' ? [null] : [])] as (typeof series)[number]);
  const distanceM = laps.reduce((a, l) => a + l.distanceM, 0);
  const durationS = laps.reduce((a, l) => a + l.durationS, 0);
  const avgHr = Math.round(laps.reduce((a, l) => a + (l.avgHr ?? 0) * l.durationS, 0) / Math.max(1, durationS));
  const heights = series.flatMap((p) => (p[3] === null ? [] : [p[3]]));
  return {
    id,
    source: 'demo',
    sport,
    name: w.title,
    startTime,
    date: w.date,
    distanceM,
    durationS,
    avgHr,
    maxHr: Math.max(...series.map((p) => p[2] ?? 0)),
    ...(heights.length && { elevationGainM: Math.round(heights.reduce((a, h, i) => a + Math.max(0, h - (heights[i - 1] ?? h)), 0)) }),
    laps,
    series,
  };
}

/** A made-up synced activity for a session: one lap per step, as a watch records a structured workout. */
export function simulateActivity(
  w: PlannedWorkout,
  plan: TrainingPlan,
  opts: { keySlowdown: number; rand: () => number },
): CompletedActivity {
  return simulateLegs(w, plan, opts)[0];
}

/**
 * The activities a watch records for a session: one, or for a brick one per leg (a ride, then the run
 * straight after), the way a multi-sport activity reaches the app.
 */
export function simulateLegs(w: PlannedWorkout, plan: TrainingPlan, opts: { keySlowdown: number; rand: () => number }): CompletedActivity[] {
  const runs: WorkoutStep[][] = [];
  for (const s of flattenBlocks(w.blocks)) {
    const last = runs[runs.length - 1];
    if (last && (last[0].sport ?? 'run') === (s.sport ?? 'run')) last.push(s);
    else runs.push([s]);
  }
  let start = `${w.date}T${w.slot === 'pm' ? '18' : '07'}:${String(Math.floor(opts.rand() * 50) + 5).padStart(2, '0')}:00`;
  return runs.map((steps, i) => {
    const a = simulateSteps(w, steps, plan, opts, runs.length > 1 ? `demo-${w.id}-${i + 1}` : `demo-${w.id}`, start);
    start = later(start, a.durationS + 90); // a short transition
    return a;
  });
}

export function simulateHistory(plan: TrainingPlan, today: ISODate, opts: DemoOptions = {}): CompletedActivity[] {
  const rand = rng(opts.seed ?? 42);
  const miss = new Set(opts.missDates ?? []);
  return plan.workouts
    .filter((w) => w.date < today && !miss.has(w.date) && w.type !== 'gym')
    .flatMap((w) => simulateLegs(w, plan, { keySlowdown: opts.keySlowdown ?? 0, rand }));
}

/** Made-up loads for the demo's Strength sessions, kg in the first week. */
const DEMO_KG: Record<string, number> = { 'Back squat': 80, 'Bench press': 60, 'Romanian deadlift': 70 };

/**
 * Hybrid demo: a Strength session 16, 9 and 2 days ago, 2.5 kg heavier each week, logged as done.
 * The last one went a little differently: a heavier first squat set, two reps short on a bench set
 * and the last deadlift set left out, so "Your session" shows plan and lifted apart.
 */
export function demoGym(profile: UserProfile, today: ISODate): { custom: CustomSession[]; log: Record<string, GymLog> } {
  const strength = templates('gym', ownTargets(profile)).find((t) => t.key === 'strength')!;
  const custom: CustomSession[] = [];
  const log: Record<string, GymLog> = {};
  [16, 9, 2].forEach((ago, week) => {
    const load = (s: WorkoutStep): WorkoutStep => (DEMO_KG[s.label] ? { ...s, weightKg: DEMO_KG[s.label] + 2.5 * week } : s);
    const main = strength.main.map((b) => (b.kind === 'repeat' ? { ...b, steps: b.steps.map(load) } : load(b)));
    const blocks = [...(strength.warmup ? [strength.warmup] : []), ...main, ...(strength.cooldown ? [strength.cooldown] : [])];
    const id = `demo-gym-${week + 1}`;
    custom.push({ id, date: addDays(today, -ago), type: 'gym', title: strength.title, blocks });
    const sets = flattenBlocks(blocks).flatMap((st, i) => (isSet(st) && st.duration.kind === 'reps' ? [{ i, st, reps: st.duration.reps }] : []));
    const last = week === 2;
    log[id] = {};
    sets.forEach(({ i, st, reps }) => {
      const same = (x: WorkoutStep) => sets.filter((y) => y.st.label === x.label);
      const k = same(st).findIndex((y) => y.i === i);
      if (last && st.label === 'Romanian deadlift' && k === same(st).length - 1) return;
      const extra = last && st.label === 'Back squat' && k === 0 ? 2.5 : 0;
      log[id][i] = { amount: last && st.label === 'Bench press' && k === 2 ? reps - 2 : reps, ...(st.weightKg !== undefined && { kg: st.weightKg + extra }) };
    });
  });
  return { custom, log };
}

/** Start date for a demo plan that is already three weeks under way. */
export function demoStartDate(today: ISODate): ISODate {
  return addDays(today, -20);
}
