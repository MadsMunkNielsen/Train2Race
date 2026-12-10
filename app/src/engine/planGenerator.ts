import { easeWorkout } from './ease';
import { applyHeartRate } from './heartRate';
import { WEEKDAY_LONG, addDays, diffDays, startOfWeek, weekdayOf } from './dates';
import { formatClock } from './format';
import { RACE_METERS, clamp, estimateVdot, paceRangeForZone, predictRaceSeconds } from './paces';
import { isAdjacent, selectQualityDays, selectRunDays } from './schedule';
import { addExtras, addedOn, buildOwnPlan } from './custom';
import { blocksLoad, cardioKm } from './load';
import { isRunSession } from './sport';
import { crossTrainingRide } from './triSessions';
import { RIDE_SWIM_PERIOD_DAYS, generateTriPlan, growthCap, validateTriProfile } from './triPlan';
import type {
  CustomSession,
  GoalDistance,
  ISODate,
  InjuryRisk,
  Level,
  Phase,
  PlanAdjustment,
  PlanMoves,
  PlanWeek,
  PlannedWorkout,
  TrainingPlan,
  UserProfile,
  Weekday,
} from './types';
import {
  BuildCtx,
  BuiltSession,
  doubleRun,
  easyRun,
  estimateBlocks,
  fartlekSession,
  comboSession,
  intervalSession,
  ladderSession,
  longRun,
  raceDay,
  racePaceSession,
  roundHalf,
  shakeoutRun,
  sharpenerSession,
  tempoFamilySession,
  timeTrialMeters,
  timeTrialSession,
} from './workouts';

// ---------------------------------------------------------------------------
// Tunables

export const MIN_WEEKS: Record<GoalDistance, number> = { '5k': 4, '10k': 6, half: 8, marathon: 10 };
export const MAX_WEEKS = 30;
/** The race must be at least this many days after the start. */
export const MIN_PLAN_DAYS = 21;
export const DEFAULT_WEEKS: Record<GoalDistance, number> = { '5k': 8, '10k': 10, half: 12, marathon: 16 };

/** Weekly volume increase between non-cutback weeks. */
export const RAMP: Record<InjuryRisk, number> = { low: 0.1, moderate: 0.07, high: 0.05 };
/** A lighter week every N weeks. */
export const CUTBACK_EVERY: Record<InjuryRisk, number> = { low: 4, moderate: 4, high: 3 };
export const CUTBACK_FACTOR: Record<InjuryRisk, number> = { low: 0.8, moderate: 0.8, high: 0.75 };
/** Expected fitness gain is scaled down for injury-prone runners. */
export const GAIN_FACTOR: Record<InjuryRisk, number> = { low: 1, moderate: 0.9, high: 0.75 };

const PEAK_MULT: Record<GoalDistance, number> = { '5k': 1.35, '10k': 1.45, half: 1.6, marathon: 1.8 };
const MIN_PEAK: Record<GoalDistance, number> = { '5k': 18, '10k': 24, half: 30, marathon: 42 };
const LONG_CAP_KM: Record<GoalDistance, number> = { '5k': 14, '10k': 18, half: 22, marathon: 32 };
const LONG_CAP_MIN: Record<GoalDistance, number> = { '5k': 100, '10k': 115, half: 145, marathon: 180 };
const LONG_SHARE: Record<number, number> = { 2: 0.45, 3: 0.38, 4: 0.32, 5: 0.29, 6: 0.27 };
/** Longer races need a bigger share of the week in the long run. */
const LONG_SHARE_BONUS: Record<GoalDistance, number> = { '5k': 0, '10k': 0.02, half: 0.05, marathon: 0.12 };
/** Long run the plan builds towards by the end of the peak phase. */
const LONG_PEAK_FLOOR: Record<GoalDistance, number> = { '5k': 8, '10k': 11, half: 18, marathon: 30 };
const LONG_FLOOR_RISK: Record<InjuryRisk, number> = { low: 1, moderate: 1, high: 0.85 };
/**
 * Rides in a running plan last this many times an easy run, between RIDE_MIN_MIN and RIDE_MAX_MIN:
 * riding loads the body less per minute, so it takes longer for a worthwhile aerobic session.
 */
export const RIDE_TIME_PER_RUN = 2;
export const RIDE_MIN_MIN = 45;
export const RIDE_MAX_MIN = 120;
/** A first ride may be this long however little the athlete rides now (then +10 % every two weeks). */
export const RIDE_FLOOR_KM = 30;

/** How each level changes the plan. */
export const LEVEL: Record<
  Level,
  {
    /** Multiplier on the hard part of sessions. */
    capScale: number;
    /** Session size (0..3) at the start, and sessions per size step. */
    sizeStart: number;
    sizeEvery: number;
    /** Added to the weekly ramp. */
    ramp: number;
    /** Multiplier on peak weekly volume. */
    peak: number;
    /** Multiplier on expected fitness gain. */
    gain: number;
    /** Most hard sessions in a week. */
    maxQuality: number;
    /** Length of the second run on a double day. */
    doubleKm: number;
  }
> = {
  beginner: { capScale: 0.75, sizeStart: 0, sizeEvery: 4, ramp: -0.02, peak: 0.9, gain: 0.85, maxQuality: 1, doubleKm: 3 },
  intermediate: { capScale: 1, sizeStart: 0, sizeEvery: 3, ramp: 0, peak: 1, gain: 1, maxQuality: 2, doubleKm: 5 },
  pro: { capScale: 1.2, sizeStart: 1, sizeEvery: 3, ramp: 0.01, peak: 1.12, gain: 1.1, maxQuality: 2, doubleKm: 6.5 },
  proPlus: { capScale: 1.4, sizeStart: 2, sizeEvery: 2, ramp: 0.02, peak: 1.25, gain: 1.2, maxQuality: 3, doubleKm: 8 },
};

export const LEVEL_LABEL: Record<Level, string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  pro: 'Pro',
  proPlus: 'Pro+',
};

function taperFactors(goal: GoalDistance, weeks: number): number[] {
  let f: number[];
  switch (goal) {
    case 'marathon':
      f = weeks >= 12 ? [0.8, 0.65, 0.45] : [0.7, 0.45];
      break;
    case 'half':
      f = weeks >= 8 ? [0.75, 0.55] : [0.55];
      break;
    default:
      f = [0.7];
  }
  return f.slice(-Math.max(1, weeks - 1));
}

function maxQualityPerWeek(runs: number, risk: InjuryRisk, level: Level): number {
  let q = runs <= 3 ? 1 : runs === 4 ? (risk === 'high' ? 1 : 2) : 2;
  if (level === 'beginner' && runs <= 4) q = 1;
  if (level === 'proPlus' && runs >= 5 && risk !== 'high') q = 3;
  return Math.min(q, Math.max(1, LEVEL[level].maxQuality));
}

export function phaseSplit(trainingWeeks: number): Phase[] {
  let base = Math.max(1, Math.round(trainingWeeks * 0.4));
  let build = Math.max(1, Math.round(trainingWeeks * 0.35));
  let peak = trainingWeeks - base - build;
  if (peak < 1 && trainingWeeks >= 4) {
    build -= 1;
    peak += 1;
  }
  // Long (year-long) plans keep build and peak race-sized; the extra weeks go to base.
  // Never binds below about 34 weeks, so running plans are unchanged.
  build = Math.min(build, 12);
  peak = Math.min(peak, 8);
  base = trainingWeeks - build - peak;
  const out: Phase[] = [];
  for (let i = 0; i < trainingWeeks; i++) {
    out.push(i < base ? 'base' : i < base + build ? 'build' : 'peak');
  }
  return out;
}

/** A sensible default race date: the recommended plan length, on the long run day. */
export function defaultRaceDate(goal: GoalDistance, startDate: ISODate, longRunDay: Weekday): ISODate {
  return addDays(startOfWeek(startDate), 7 * (DEFAULT_WEEKS[goal] - 1) + longRunDay);
}

/** Number of Monday-based weeks from the start to the race week (inclusive). */
export function weeksUntil(startDate: ISODate, raceDate: ISODate): number {
  return diffDays(startOfWeek(startDate), startOfWeek(raceDate)) / 7 + 1;
}

/**
 * Longest single run allowed on a date: the longest run of the last 90 days
 * plus 10 % for the first 90 days of the plan, another 10 % on top of that
 * for the next 90 days, and so on.
 */
export function longestRunCap(profile: UserProfile, date: ISODate): number {
  const block = Math.max(0, Math.floor(diffDays(profile.startDate, date) / 90));
  // Rounded down so the rounded value never exceeds the 10 % rule.
  return Math.floor(Math.max(3, profile.longestRunKm) * 1.1 ** (block + 1) * 10 + 1e-9) / 10;
}

export interface GenerateOptions {
  adjustments?: PlanAdjustment[];
  moves?: PlanMoves;
  createdAt?: string;
  /** Workout ids to make easier ("Not feeling 100% today"). */
  eased?: string[];
  /** Own programs: the sessions the athlete built. */
  custom?: CustomSession[];
}

export function validateProfile(p: UserProfile): string[] {
  if (p.own) {
    const o = p.own;
    const errors: string[] = [];
    if (o.ftp !== undefined && !(o.ftp >= 60 && o.ftp <= 600)) errors.push('Enter an FTP between 60 and 600 W, or leave it empty.');
    if (o.rideSpeed !== undefined && !(o.rideSpeed >= 12 && o.rideSpeed <= 50)) errors.push('Enter a ride speed between 12 and 50 km/h, or leave it empty.');
    if (o.swimPace !== undefined && !(o.swimPace >= 60 && o.swimPace <= 300)) errors.push('Enter a swim pace between 1:00 and 5:00 per 100 m, or leave it empty.');
    return errors;
  }
  if (p.program === 'tri') return validateTriProfile(p);
  const errors: string[] = [];
  if (p.runsPerWeek < 2 || p.runsPerWeek > 6) errors.push('Runs per week must be between 2 and 6.');
  if (p.availableDays.length < p.runsPerWeek) errors.push('Pick at least as many available days as runs per week.');
  if (!p.availableDays.includes(p.longRunDay)) errors.push('The long run day must be one of your available days.');
  if (!p.raceResults.some((r) => r.timeSec > 0)) errors.push('Enter at least one recent race or time trial.');
  if (!(p.currentWeeklyKm >= 0)) errors.push('Enter how many km you run per week now.');
  if (!(p.longestRunKm >= 3)) errors.push('Enter your longest run of the last 90 days (at least 3 km).');
  if (p.doubleDays.some((d) => !p.availableDays.includes(d))) errors.push('Double days must be days you are available.');
  if (diffDays(p.startDate, p.raceDate) < MIN_PLAN_DAYS) errors.push('Pick a race date at least 3 weeks away.');
  const c = p.crossRides;
  if (c && !(c.perWeek >= 1 && c.perWeek <= 2)) errors.push('Pick 1 or 2 rides a week.');
  if (c && !(c.rideSpeed >= 12 && c.rideSpeed <= 50)) errors.push('Enter a ride speed between 12 and 50 km/h.');
  if (c?.ftp !== undefined && !(c.ftp >= 60 && c.ftp <= 600)) errors.push('Enter an FTP between 60 and 600 W, or leave it empty.');
  if (c && !(c.longestKm >= 0)) errors.push('Enter your longest recent ride (0 is fine).');
  return errors;
}

type Built = {
  date: ISODate;
  s: BuiltSession;
  isKey: boolean;
  vdot: number;
  slot?: 'am' | 'pm';
  /** Easy runs: how they were built, so gym sessions can shorten them. */
  easy?: { ctx: BuildCtx; km: number; planned: number; strides: boolean };
  note?: string;
};
type QualityKind = 'intervals' | 'tempo' | 'fartlek' | 'ladder' | 'racePace';

export function generatePlan(profile: UserProfile, opts: GenerateOptions = {}): TrainingPlan {
  const built = profile.own
    ? buildOwnPlan(profile, opts.custom ?? [], opts)
    : addExtras(profile.program === 'tri' && profile.tri ? generateTriPlan(profile, opts) : generateRunPlan(profile, opts), opts.custom ?? []);
  return applyHeartRate(applyEasing(built, opts.eased ?? []));
}

/** Swaps in the easier version of the sessions the athlete marked "Not feeling 100% today". */
function applyEasing(plan: TrainingPlan, ids: string[]): TrainingPlan {
  const wanted = new Set(ids);
  const eased: string[] = [];
  const workouts = plan.workouts.map((w) => {
    if (!wanted.has(w.id) || w.type === 'race') return w;
    eased.push(w.id);
    const vdot = vdotOnDate(plan, w.date);
    return easeWorkout(w, (blocks) => estimateBlocks(blocks, vdot)).workout;
  });
  return { ...plan, workouts, eased };
}

function generateRunPlan(profile: UserProfile, opts: GenerateOptions): TrainingPlan {
  const adjustments = opts.adjustments ?? [];
  const goal = profile.goal;
  const risk = profile.injuryRisk;
  const level = profile.level ?? 'intermediate';
  const L = LEVEL[level];
  const R = clamp(Math.round(profile.runsPerWeek), 2, 6);
  const raceDate = profile.raceDate;
  const capOn = (date: ISODate) => longestRunCap(profile, date);

  // Weeks run Monday–Sunday. A race further away than MAX_WEEKS starts later.
  let firstMonday = startOfWeek(profile.startDate);
  let planStart = profile.startDate;
  let N = Math.max(2, weeksUntil(profile.startDate, raceDate));
  if (N > MAX_WEEKS) {
    N = MAX_WEEKS;
    firstMonday = addDays(startOfWeek(raceDate), -7 * (MAX_WEEKS - 1));
    planStart = firstMonday;
  }
  const raceWindowStart = addDays(raceDate, -6); // the last 6 days before the race are built separately

  const baseVdot = estimateVdot(profile.raceResults, goal);
  const taper = taperFactors(goal, N);
  const T = N - taper.length; // training weeks before the taper
  const phases = phaseSplit(T);
  const vdotGain = Math.round(clamp(T * 0.2 * L.gain, 0, 3.5) * GAIN_FACTOR[risk] * 10) / 10;

  // ---- Weekly volume: starts from what the runner does now -----------------
  const startKm = Math.max(R * 2.5, profile.currentWeeklyKm);
  const peakCap = R * (goal === 'marathon' ? 16 : 13) * L.peak + profile.doubleDays.length * L.doubleKm;
  const peakKm = Math.max(startKm, Math.min(peakCap, Math.max(MIN_PEAK[goal] * L.peak, startKm * PEAK_MULT[goal] * L.peak)));
  const ramp = Math.max(0.03, RAMP[risk] + L.ramp);
  const cycle = CUTBACK_EVERY[risk];

  const weekTargets: { km: number; cutback: boolean; phase: Phase; longFloor: number }[] = [];
  const longShare = (LONG_SHARE[R] ?? 0.3) + LONG_SHARE_BONUS[goal];
  // Ease in from the runner's own recent longest run.
  const longStart = Math.min(profile.longestRunKm, clamp(startKm * longShare, 5, LONG_CAP_KM[goal]));
  const longPeak = Math.max(longStart, LONG_PEAK_FLOOR[goal] * LONG_FLOOR_RISK[risk]);
  let lastFull = startKm;
  for (let w = 1; w <= T; w++) {
    const cutback = w > 1 && w < T && w % cycle === 0;
    let km: number;
    if (w === 1) km = startKm;
    else if (cutback) km = lastFull * CUTBACK_FACTOR[risk];
    else {
      km = Math.min(peakKm, lastFull * (1 + ramp));
      lastFull = km;
    }
    const progress = T > 1 ? (w - 1) / (T - 1) : 1;
    const floor = (longStart + (longPeak - longStart) * progress) * (cutback ? CUTBACK_FACTOR[risk] : 1);
    weekTargets.push({ km, cutback, phase: phases[w - 1], longFloor: floor });
  }
  const reachedPeak = lastFull;
  for (const f of taper) {
    weekTargets.push({ km: reachedPeak * f, cutback: false, phase: 'taper', longFloor: longPeak * f });
  }

  // ---- Weekly layout -------------------------------------------------------
  const doubleDays = profile.doubleDays.filter((d) => d !== profile.longRunDay && profile.availableDays.includes(d));
  const runDays = selectRunDays(profile.availableDays, R, profile.longRunDay, doubleDays);
  const qMax = maxQualityPerWeek(R, risk, level);
  const qualityDays = selectQualityDays(runDays, profile.longRunDay, qMax);
  const doubleSet = new Set(doubleDays.filter((d) => runDays.includes(d)));

  const counters: Record<QualityKind, number> = { intervals: 0, tempo: 0, fartlek: 0, ladder: 0, racePace: 0 };
  const built: Built[] = [];

  const vdotOn = (date: ISODate, weekVdot: number) =>
    weekVdot +
    adjustments
      .filter((a): a is Extract<PlanAdjustment, { kind: 'pace' }> => a.kind === 'pace' && a.fromDate <= date)
      .reduce((s, a) => s + a.vdotDelta, 0);

  const volumeOn = (date: ISODate) =>
    adjustments
      .filter(
        (a): a is Extract<PlanAdjustment, { kind: 'volume' }> =>
          a.kind === 'volume' && a.fromDate <= date && date <= a.toDate,
      )
      .reduce((f, a) => f * a.factor, 1);

  const weekVdotOf = (w: number) => {
    const phase = weekTargets[w - 1].phase;
    const progress = phase === 'taper' ? 1 : T > 1 ? Math.min(1, (w - 1) / (T - 1)) : 1;
    return baseVdot + vdotGain * progress;
  };
  const inTraining = (date: ISODate) => date >= planStart && date < raceWindowStart;
  // Lighter weeks and the taper keep the intensity but do a smaller set.
  const sizeFor = (kind: QualityKind, lighter: boolean) =>
    clamp(L.sizeStart + Math.floor(counters[kind] / L.sizeEvery) - (lighter ? 1 : 0), 0, 3);
  let lastEasyKm = 5;
  // Time trials: every other lighter (cutback) week, starting with the first, never within 3 weeks of the race.
  let cutbacksSeen = 0;
  let trials = 0;
  let longRuns = 0;
  /** The longest long run before the taper: taper long runs come down from it. */
  let longestLong = 0;

  for (let w = 1; w <= N; w++) {
    const { km: weekKm, cutback, phase, longFloor } = weekTargets[w - 1];
    const monday = addDays(firstMonday, 7 * (w - 1));
    const weekVdot = weekVdotOf(w);

    let q = qMax;
    if (w === 1 || cutback) q = Math.min(q, 1);
    const activeQuality = qualityDays.slice(0, q);

    const dateOf = (d: Weekday) => addDays(monday, d);
    const ctxFor = (date: ISODate): BuildCtx => ({
      vdot: vdotOn(date, weekVdot),
      goal,
      weekKm,
      capScale: L.capScale,
      maxKm: capOn(date),
    });
    const week: Built[] = [];

    // The long run's length comes first: the taper sizes the hard sessions around it. Never longer than the 90-day cap.
    const longDate = dateOf(profile.longRunDay);
    const longCtx = ctxFor(longDate);
    const easyMid = paceRangeForZone('easy', longCtx.vdot)!.target;
    let longKm = Math.max(weekKm * longShare, longFloor);
    longKm = clamp(longKm, 5, LONG_CAP_KM[goal]);
    longKm = Math.min(longKm, (LONG_CAP_MIN[goal] * 60) / easyMid, longCtx.maxKm);
    // The taper shortens the long run too, by half as much as the week (80 % of the volume: 90 % of the longest).
    if (phase === 'taper' && longestLong) longKm = Math.min(longKm, longestLong * (0.5 + (0.5 * weekKm) / reachedPeak));
    else longestLong = Math.max(longestLong, longKm);
    // Easy runs are sized from the unadjusted long run so a volume reduction
    // shrinks the whole week instead of shifting km into easy runs.
    const longKmBase = Math.floor(longKm * 2) / 2;
    longKm = Math.max(3, Math.floor(longKm * volumeOn(longDate) * 2) / 2);

    // 1) Quality sessions. The taper keeps their pace but shrinks them with the week, so the easy runs
    //    keep the taper's share of their usual length instead of being squeezed to a few km.
    const kinds = qualityKinds(goal, phase, w, activeQuality.length);
    const easyCount = runDays.length - activeQuality.length - 1;
    const qualityMaxKm =
      phase === 'taper' ? (weekKm - longKmBase - (easyCount * lastEasyKm * weekKm) / reachedPeak) / Math.max(1, activeQuality.length) : Infinity;
    const trialWeek = cutback && cutbacksSeen++ % 2 === 0 && phase !== 'taper' && diffDays(monday, raceDate) >= 21 && activeQuality.length > 0;
    activeQuality.forEach((d, i) => {
      const date = dateOf(d);
      const ctx = ctxFor(date);
      ctx.maxKm = Math.min(ctx.maxKm, qualityMaxKm);
      if (trialWeek && i === 0) {
        // The lighter week's hard session becomes a time trial.
        week.push({ date, s: timeTrialSession(ctx, timeTrialMeters(ctx, level, trials++)), isKey: true, vdot: ctx.vdot });
        return;
      }
      const kind = kinds[i];
      const n = counters[kind];
      const size = sizeFor(kind, cutback || phase === 'taper');
      let s: BuiltSession;
      switch (kind) {
        case 'intervals':
          s = intervalSession(ctx, n, size);
          break;
        case 'tempo':
          s = tempoFamilySession(ctx, n, size);
          break;
        case 'fartlek':
          s = fartlekSession(ctx, n, size);
          break;
        case 'ladder':
          // Base-phase speed day: ladder, then a short "into" set (400 m into 200 m, 1 km into 600 m), alternating.
          s = n % 2 === 0 ? ladderSession(ctx, Math.max(0, size - 1)) : comboSession(ctx, n % 4 === 1 ? 5 : 7, Math.max(0, size - 1));
          break;
        default:
          s = racePaceSession(ctx, clamp(size + Math.floor(n / 2) - 1, 0, 3));
      }
      if (inTraining(date)) counters[kind]++;
      week.push({ date, s, isKey: true, vdot: ctx.vdot });
    });
    const qualityKm = week.reduce((sum, b) => sum + estimateBlocks(b.s.blocks, b.vdot).km, 0);

    // 2) Long run, built from blocks: progressive, two blocks, one block, in turn.
    week.push({ date: longDate, s: longRun(longCtx, longKm, { n: longRuns, phase, cutback }), isKey: false, vdot: longCtx.vdot });
    if (inTraining(longDate)) longRuns++;

    // 3) Second sessions on double days: never longer than the day's easy run
    const usedDays = new Set(week.map((b) => b.date));
    const easyDayCount = runDays.map(dateOf).filter((d) => !usedDays.has(d)).length;
    const easyBudget = weekKm - Math.floor(longKm * 2) / 2 - qualityKm;
    const perEasyBefore = easyDayCount ? easyBudget / (easyDayCount + doubleSet.size * 0.6) : easyBudget / Math.max(1, doubleSet.size);
    const doubles: Built[] = [];
    for (const d of doubleSet) {
      const date = dateOf(d);
      const ctx = ctxFor(date);
      const cap = Math.max(2.5, perEasyBefore * 0.6);
      const km = Math.min(L.doubleKm * (cutback ? 0.8 : 1) * (phase === 'taper' ? 0.8 : 1), cap) * volumeOn(date);
      doubles.push({ date, s: doubleRun(ctx, km), isKey: false, vdot: ctx.vdot, slot: 'pm' });
    }
    const doubleKm = doubles.reduce((sum, b) => sum + estimateBlocks(b.s.blocks, b.vdot).km, 0);

    // 4) Easy runs fill the remaining run days. Rides (cross-training) go on available days without a
    //    run, spread over the week; only when there are none do they take the week's last easy runs.
    //    The long run and the hard sessions always stay runs.
    const used = new Set(week.map((b) => b.date));
    const easyDays = runDays.map(dateOf).filter((d) => !used.has(d));
    const remaining = weekKm - longKmBase - qualityKm - doubleKm;
    const maxEasy = Math.max(4, Math.min(longKmBase * 0.75, 14));
    const perEasy = easyDays.length ? clamp(remaining / easyDays.length, 3, maxEasy) : 0;
    if (easyDays.length && phase !== 'taper') lastEasyKm = perEasy;
    const cross = profile.crossRides;
    const freeDays = profile.availableDays.filter((d) => !runDays.includes(d)).sort((a, b) => a - b);
    const onFree = Math.min(cross?.perWeek ?? 0, freeDays.length);
    const swapped = Math.min((cross?.perWeek ?? 0) - onFree, easyDays.length);
    const rideDates = new Set([
      ...Array.from({ length: onFree }, (_, i) => dateOf(freeDays[Math.floor(((i + 0.5) * freeDays.length) / onFree)])),
      ...easyDays.slice(easyDays.length - swapped),
    ]);
    // A ride lasts about twice an easy run of this week (or of a typical run when every run is a key session).
    const easyKmForRide = easyDays.length ? perEasy : clamp(weekKm / R, 3, maxEasy);
    for (const date of rideDates) {
      if (!cross) break;
      const ctx = ctxFor(date);
      const min = clamp((easyKmForRide * paceRangeForZone('easy', ctx.vdot)!.target * RIDE_TIME_PER_RUN) / 60, RIDE_MIN_MIN, RIDE_MAX_MIN);
      // Rides build from the longest recent ride (at least RIDE_FLOOR_KM), +10 % every two weeks, as in an Ironman plan.
      const cap = growthCap(cross.longestKm, RIDE_FLOOR_KM, profile.startDate, date, RIDE_SWIM_PERIOD_DAYS);
      const rideKm = Math.min(Math.round((min / 60) * cross.rideSpeed * volumeOn(date)), Math.floor(cap));
      week.push({ date, s: crossTrainingRide(rideKm, cross.rideSpeed, cross.ftp), isKey: false, vdot: ctx.vdot });
    }
    let stridesGiven = false;
    for (const date of easyDays) {
      if (rideDates.has(date)) continue;
      const ctx = ctxFor(date);
      const km = Math.max(2.5, roundHalf(perEasy * volumeOn(date)));
      const withStrides =
        !stridesGiven && R >= 3 && !cutback && (phase === 'base' || phase === 'build') && inTraining(date);
      if (withStrides) stridesGiven = true;
      week.push({ date, s: easyRun(ctx, km, withStrides), isKey: false, vdot: ctx.vdot, easy: { ctx, km, planned: km, strides: withStrides } });
    }

    // Mark the morning session on double days.
    for (const b of week) if (doubleSet.has(weekdayOf(b.date))) b.slot = 'am';
    built.push(...[...week, ...doubles].filter((b) => inTraining(b.date)));
  }

  // ---- Race week: the six days before the race, then the race -----------------
  const raceWeekNo = N;
  const raceVdot = vdotOn(raceDate, weekVdotOf(raceWeekNo));
  const raceCtx: BuildCtx = {
    vdot: raceVdot,
    goal,
    weekKm: weekTargets[N - 1].km,
    capScale: L.capScale,
    maxKm: capOn(raceDate),
  };
  const qualityWeekdays = new Set(qualityDays);
  const windowRunDays = Array.from({ length: 6 }, (_, i) => addDays(raceWindowStart, i)).filter(
    (d) => d >= planStart && runDays.includes(weekdayOf(d)),
  );
  const sharpenCandidates = windowRunDays.filter((d) => d >= addDays(raceDate, -5) && d <= addDays(raceDate, -3));
  const sharpenDate = sharpenCandidates.find((d) => qualityWeekdays.has(weekdayOf(d))) ?? sharpenCandidates[0];
  const raceEasyKm = clamp(roundHalf(lastEasyKm * 0.6), 3, goal === 'marathon' ? 10 : 8);
  for (const d of windowRunDays) {
    const ctx: BuildCtx = { ...raceCtx, vdot: vdotOn(d, weekVdotOf(raceWeekNo)), maxKm: capOn(d) };
    if (d === addDays(raceDate, -1)) {
      if (R >= 5) built.push({ date: d, s: shakeoutRun(ctx), isKey: false, vdot: ctx.vdot });
    } else if (d === sharpenDate) {
      built.push({ date: d, s: sharpenerSession(ctx), isKey: true, vdot: ctx.vdot });
    } else {
      built.push({ date: d, s: easyRun(ctx, raceEasyKm, false), isKey: false, vdot: ctx.vdot, easy: { ctx, km: raceEasyKm, planned: raceEasyKm, strides: false } });
    }
  }
  const race = raceDay(raceCtx, profile.eventName);
  const target = predictRaceSeconds(raceVdot, RACE_METERS[goal]);
  race.subtitle = `${race.subtitle} · target ${formatClock(target)}`;
  built.push({ date: raceDate, s: race, isKey: true, vdot: raceVdot });

  // Hybrid plans: the athlete's gym, Hyrox and CrossFit sessions count towards the running load.
  adaptToGym(built, opts.custom ?? []);

  // ---- Materialise ---------------------------------------------------------
  const weekOf = (date: ISODate) => diffDays(firstMonday, startOfWeek(date)) / 7 + 1;
  let workouts: PlannedWorkout[] = built
    .sort((a, c) => (a.date === c.date ? (a.slot === 'pm' ? 1 : -1) : a.date < c.date ? -1 : 1))
    .map((b) => {
      const est = estimateBlocks(b.s.blocks, b.vdot);
      const w = weekOf(b.date);
      const wo: PlannedWorkout = {
        id: b.slot === 'pm' ? `w-${b.date}-pm` : `w-${b.date}`,
        date: b.date,
        week: w,
        phase: weekTargets[w - 1].phase,
        type: b.s.type,
        title: b.s.title,
        subtitle: b.s.subtitle,
        blocks: b.s.blocks,
        distanceKm: Math.round(est.km * 10) / 10,
        durationMin: Math.round(est.sec / 60),
        isKey: b.isKey,
      };
      if (b.slot) wo.slot = b.slot;
      if (b.note) wo.note = b.note;
      return wo;
    });

  const moves = opts.moves ?? {};
  workouts = applyMoves(workouts, moves, raceDate);

  const weeks: PlanWeek[] = weekTargets.map((t, i) => {
    const w = i + 1;
    // Running km only: rides in place of easy runs don't count towards it.
    const km = workouts.filter((x) => x.week === w && isRunSession(x)).reduce((s, x) => s + x.distanceKm, 0);
    return { week: w, startDate: addDays(firstMonday, 7 * i), phase: t.phase, targetKm: Math.round(km), cutback: t.cutback };
  });

  return {
    createdAt: opts.createdAt ?? new Date().toISOString(),
    profile: { ...profile, runsPerWeek: R, doubleDays },
    startDate: planStart,
    baseVdot,
    vdotGain,
    raceDate,
    weeks,
    workouts,
    adjustments,
    moves,
    eased: [],
  };
}

/** How many days after a gym session its load still shortens easy runs (the legs work it off in about three). */
const GYM_WINDOW_DAYS = 3;
/** A gym session at least this hard (training load) the day before a hard or long run gets a note on that run. */
const HARD_GYM_LOAD = 45;

/**
 * Hybrid plans: a gym, Hyrox or CrossFit session adds cardio load, so the easy runs in the three days after
 * it get shorter by about as many km of easy running as that load, the next run first, none below half its
 * length or 3 km. The long run and the hard sessions keep their km; a hard gym session the day before one
 * of them gets a note on it. Runs before the day a session was added never change, so what is done stays done.
 * The plan is rebuilt whenever a session is added, changed or removed, so the runs always match.
 */
function adaptToGym(built: Built[], custom: CustomSession[]): void {
  const byDate = (a: { date: ISODate }, b: { date: ISODate }) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const cuts = new Map<Built, { km: number; titles: string[] }>();
  for (const g of custom.filter((x) => x.type === 'gym').sort(byDate)) {
    const added = addedOn(g) ?? g.date;
    const from = added > g.date ? added : addDays(g.date, 1);
    const which = `${WEEKDAY_LONG[weekdayOf(g.date)]}’s ${g.title}`;
    const next = built.find((b) => (b.isKey || b.s.type === 'long') && b.date === addDays(g.date, 1) && b.date >= from && b.s.type !== 'race');
    if (next && blocksLoad(g.blocks, next.vdot).load >= HARD_GYM_LOAD) {
      next.note = `${which} leaves tired legs: take the first km easy, and if the faster parts feel much harder than they should, run them by feel.`;
    }
    const runs = built.filter((b) => b.easy && b.date >= from && b.date <= addDays(g.date, GYM_WINDOW_DAYS)).sort(byDate);
    if (!runs.length) continue;
    let left = cardioKm(g.blocks, runs[0].vdot);
    for (const b of runs) {
      if (left < 0.5) break;
      const e = b.easy!;
      const km = Math.max(Math.min(e.km, Math.max(3, roundHalf(e.planned / 2))), roundHalf(e.km - left));
      if (km >= e.km) continue;
      left -= e.km - km;
      const cut = cuts.get(b) ?? { km: 0, titles: [] };
      cuts.set(b, { km: cut.km + e.km - km, titles: [...new Set([...cut.titles, which])] });
      e.km = km;
      b.s = easyRun(e.ctx, km, e.strides);
    }
  }
  for (const [b, c] of cuts) {
    b.s.subtitle += ' · shorter after gym';
    b.note = `${c.km} km shorter to make room for ${c.titles.join(' and ')}: its cardio load counts as easy running, so the load of these days stays as planned.`;
  }
}

function qualityKinds(goal: GoalDistance, phase: Phase, week: number, count: number): QualityKind[] {
  const short = goal === '5k' || goal === '10k';
  let kinds: QualityKind[];
  switch (phase) {
    case 'base':
      kinds = [week % 2 === 1 ? 'fartlek' : 'ladder', 'tempo', 'intervals'];
      break;
    case 'build':
      kinds = ['intervals', 'tempo', 'fartlek'];
      break;
    default:
      kinds = ['racePace', short ? 'intervals' : 'tempo', short ? 'tempo' : 'intervals'];
  }
  if (count >= 2) return kinds.slice(0, count);
  if (count === 1) {
    if (week === 1) return [short ? 'fartlek' : 'tempo'];
    return [week % 2 === 0 ? kinds[0] : kinds[1]];
  }
  return [];
}

// ---------------------------------------------------------------------------
// Moving sessions within a week (evening sessions stay with their day)

const isMain = (w: PlannedWorkout) => w.slot !== 'pm';

/** Re-dates moved workouts. Moves that would collide or break the rules are ignored. */
export function applyMoves(workouts: PlannedWorkout[], moves: PlanMoves, raceDate: ISODate): PlannedWorkout[] {
  if (!Object.keys(moves).length) return workouts;
  const out = workouts.map((w) => {
    const to = moves[w.id];
    if (!to || !isMain(w) || w.type === 'race' || to >= raceDate) return w;
    if (startOfWeek(to) !== startOfWeek(w.date)) return w;
    return { ...w, date: to };
  });
  const mains = new Map<ISODate, number>();
  for (const w of out) if (isMain(w)) mains.set(w.date, (mains.get(w.date) ?? 0) + 1);
  if (![...mains.values()].every((n) => n === 1)) return workouts; // collision: keep the original layout
  // Re-label morning/evening after moves.
  const pmDates = new Set(out.filter((w) => !isMain(w)).map((w) => w.date));
  return out
    .map((w): PlannedWorkout => {
      if (!isMain(w)) return w;
      const { slot: _slot, ...rest } = w;
      return pmDates.has(w.date) ? { ...rest, slot: 'am' } : rest;
    })
    .sort((a, b) => (a.date === b.date ? (a.slot === 'pm' ? 1 : -1) : a.date < b.date ? -1 : 1));
}

/** Can this workout be moved to that date (same week, not past, not race day)? */
export function canMoveTo(plan: TrainingPlan, w: PlannedWorkout, date: ISODate, today: ISODate): boolean {
  return (
    isMain(w) &&
    w.type !== 'race' &&
    w.date >= today &&
    date >= today &&
    date >= plan.startDate &&
    date < plan.raceDate &&
    date !== w.date &&
    startOfWeek(date) === startOfWeek(w.date)
  );
}

/** New moves after moving a workout to a date (swapping with the main session there). */
export function moveWorkout(plan: TrainingPlan, workoutId: string, toDate: ISODate): PlanMoves {
  const w = plan.workouts.find((x) => x.id === workoutId);
  if (!w) return plan.moves;
  const other = plan.workouts.find((x) => x.date === toDate && isMain(x));
  const next: PlanMoves = { ...plan.moves };
  const set = (id: string, date: ISODate) => {
    if (id === `w-${date}`) delete next[id];
    else next[id] = date;
  };
  set(w.id, toDate);
  if (other) set(other.id, w.date);
  return next;
}

/** Undo all moves in a week. */
export function resetWeekMoves(plan: TrainingPlan, week: number): PlanMoves {
  const ids = new Set(plan.workouts.filter((w) => w.week === week).map((w) => w.id));
  return Object.fromEntries(Object.entries(plan.moves).filter(([id]) => !ids.has(id)));
}

/** Hard days back to back (key sessions or the long run) in a week. */
export function weekWarnings(plan: TrainingPlan, week: number): string[] {
  const hard = plan.workouts
    .filter((w) => w.week === week && isMain(w) && (w.isKey || w.type === 'long'))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const out: string[] = [];
  for (let i = 1; i < hard.length; i++) {
    if (diffDays(hard[i - 1].date, hard[i].date) === 1 && isAdjacent(weekdayOf(hard[i - 1].date), weekdayOf(hard[i].date))) {
      out.push(`${hard[i - 1].title} and ${hard[i].title.toLowerCase()} are on consecutive days`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------

/**
 * Applies an adjustment and regenerates the plan. Because generation is
 * deterministic and adjustments only apply from their `fromDate`, workouts
 * before that date are unchanged.
 */
export function applyAdjustment(plan: TrainingPlan, adj: PlanAdjustment): TrainingPlan {
  return generatePlan(plan.profile, {
    adjustments: [...plan.adjustments, adj],
    moves: plan.moves,
    createdAt: plan.createdAt,
    eased: plan.eased,
    custom: plan.custom,
  });
}

export function withMoves(plan: TrainingPlan, moves: PlanMoves): TrainingPlan {
  return generatePlan(plan.profile, { adjustments: plan.adjustments, moves, createdAt: plan.createdAt, eased: plan.eased, custom: plan.custom });
}

/** The plan with one more (or one fewer) session made easier. */
export function withEased(plan: TrainingPlan, workoutId: string, on: boolean): TrainingPlan {
  const eased = on ? [...new Set([...plan.eased, workoutId])] : plan.eased.filter((x) => x !== workoutId);
  return generatePlan(plan.profile, { adjustments: plan.adjustments, moves: plan.moves, createdAt: plan.createdAt, eased, custom: plan.custom });
}

/** VDOT used for paces on a given date (base + progression + accepted adjustments). */
/** How far through its fitness gains the plan is on a date: 0 at the start, 1 from the taper on. */
export function planProgress(plan: Pick<TrainingPlan, 'weeks' | 'startDate'>, date: ISODate): number {
  const week = plan.weeks.find((w) => date >= w.startDate && date < addDays(w.startDate, 7));
  const T = plan.weeks.filter((w) => w.phase !== 'taper').length;
  if (!week) return date < plan.startDate ? 0 : 1;
  return week.phase === 'taper' ? 1 : T > 1 ? Math.min(1, (week.week - 1) / (T - 1)) : 1;
}

export function vdotOnDate(plan: TrainingPlan, date: ISODate): number {
  const progress = planProgress(plan, date);
  const adj = plan.adjustments
    .filter((a) => a.kind === 'pace' && a.fromDate <= date)
    .reduce((s, a) => s + (a.kind === 'pace' ? a.vdotDelta : 0), 0);
  return plan.baseVdot + plan.vdotGain * progress + adj;
}

export interface RacePrediction {
  distance: GoalDistance;
  now: number;
  raceDay: number;
}

/** Estimated finish times today and on race day, for every race distance. */
export function racePredictions(plan: TrainingPlan, today: ISODate): RacePrediction[] {
  // Adjustments accepted today start tomorrow, so "now" includes them.
  const from = today < plan.startDate ? plan.startDate : addDays(today, 1);
  const vNow = vdotOnDate(plan, from > plan.raceDate ? plan.raceDate : from);
  const vRace = vdotOnDate(plan, plan.raceDate);
  return (['5k', '10k', 'half', 'marathon'] as GoalDistance[]).map((d) => ({
    distance: d,
    now: predictRaceSeconds(vNow, RACE_METERS[d]),
    raceDay: predictRaceSeconds(vRace, RACE_METERS[d]),
  }));
}
