import type { CompletedActivity, PaceRange, PlannedWorkout, PowerTarget, StepResult, WorkoutAnalysis } from './types';
import { flattenBlocks } from './workouts';

/** + = slower than the slow end of the range, - = faster than the fast end, 0 = inside. */
export function paceDeviation(actual: number, target: PaceRange): number {
  if (actual > target.slow) return (actual - target.slow) / target.slow;
  if (actual < target.fast) return -(target.fast - actual) / target.fast;
  return 0;
}

/** + = under the power range, - = over it, 0 = inside. */
export function powerDeviation(actual: number, target: PowerTarget): number {
  if (actual < target.low) return (target.low - actual) / target.low;
  if (actual > target.high) return -(actual - target.high) / target.high;
  return 0;
}

/**
 * Compares a synced run with the planned session.
 *
 * When the run was executed as the structured workout on a Garmin watch, every
 * step becomes a lap, so laps line up 1:1 with the flattened steps and we can
 * judge each interval. Otherwise we fall back to overall pace.
 */
export function analyzeWorkout(w: PlannedWorkout, act: CompletedActivity): WorkoutAnalysis {
  const plannedM = w.distanceKm * 1000;
  const distanceRatio = plannedM > 0 ? act.distanceM / plannedM : 1;
  const avgPace = act.distanceM > 0 ? act.durationS / (act.distanceM / 1000) : 0;
  const plannedPace = w.distanceKm > 0 ? (w.durationMin * 60) / w.distanceKm : avgPace;
  const overallDeviation = plannedPace > 0 ? (avgPace - plannedPace) / plannedPace : 0;

  const flat = flattenBlocks(w.blocks);
  const laps = act.laps ?? [];
  const lapsMatched = flat.length > 1 && laps.length >= flat.length && laps.length <= flat.length + 1;

  const steps: StepResult[] = [];
  let workDeviation: number | undefined;
  let easyDeviation: number | undefined;

  if (lapsMatched) {
    let wSum = 0;
    let wW = 0;
    let eSum = 0;
    let eW = 0;
    flat.forEach((s, i) => {
      const lap = laps[i];
      if (!lap || lap.distanceM < 30 || lap.durationS <= 0) return;
      const pace = lap.durationS / (lap.distanceM / 1000);
      const dev = s.pace ? paceDeviation(pace, s.pace) : 0;
      // Swims against their pace per 100 m, rides against their power (when the lap has it).
      const other = s.swim
        ? paceDeviation(pace / 10, s.swim)
        : s.power && lap.avgPower
          ? powerDeviation(lap.avgPower, s.power)
          : 0;
      steps.push({
        label: s.label,
        role: s.role,
        sport: s.sport,
        target: s.pace ?? s.swim,
        actualPace: pace,
        ...(s.power && { power: s.power }),
        ...(lap.avgPower && { actualPower: lap.avgPower }),
        ...(lap.avgHr && { avgHr: lap.avgHr }),
        distanceM: lap.distanceM,
        deviation: s.pace ? dev : other,
      });
      if (!s.pace) return;
      if (s.role === 'work' && s.zone !== 'repetition') {
        wSum += dev * lap.durationS;
        wW += lap.durationS;
      }
      if (s.role === 'run' && (s.zone === 'easy' || s.zone === 'recovery')) {
        eSum += dev * lap.durationS;
        eW += lap.durationS;
      }
    });
    workDeviation = wW > 0 ? wSum / wW : undefined;
    easyDeviation = eW > 0 ? eSum / eW : undefined;
  } else {
    const main = flat.find((s) => s.role === 'run');
    const onlyStridesBesides = flat.every(
      (s) => s.role === 'run' || s.role === 'recover' || (s.role === 'work' && s.zone === 'repetition'),
    );
    if (main?.pace && onlyStridesBesides && (main.zone === 'easy' || main.zone === 'recovery')) {
      easyDeviation = paceDeviation(avgPace, main.pace);
    }
    if (w.type === 'race' && flat[0]?.pace) {
      workDeviation = paceDeviation(avgPace, flat[0].pace);
    }
  }

  return {
    workoutId: w.id,
    activityId: act.id,
    distanceRatio,
    avgPace,
    overallDeviation,
    lapsMatched,
    workDeviation,
    easyDeviation,
    steps,
  };
}

/**
 * Deviation used to judge a key session. Uses per-interval data when we have
 * it; otherwise overall pace with a 4 % tolerance (warm-ups and recoveries
 * blur the average).
 */
export function keyDeviation(a: WorkoutAnalysis): number {
  if (a.workDeviation !== undefined) return a.workDeviation;
  const tol = 0.04;
  if (Math.abs(a.overallDeviation) <= tol) return 0;
  return a.overallDeviation - Math.sign(a.overallDeviation) * tol;
}
