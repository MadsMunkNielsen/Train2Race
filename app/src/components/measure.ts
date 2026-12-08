import { formatKm, formatPace, isRunSession } from '@/engine';
import type { CompletedActivity, PlannedWorkout, TrainingPlan, WorkoutStep } from '@/engine';

// Running plans are measured in km. Ironman plans mix swim metres, bike km and run km,
// so their weeks, charts and totals are measured in training time instead.

export const isTriPlan = (plan: Pick<TrainingPlan, 'profile'>) => plan.profile.program === 'tri';

/** km for running plans, hours for Ironman plans. A ride in a running plan adds no running km. */
export const amountOf = (plan: Pick<TrainingPlan, 'profile'>, w: PlannedWorkout) =>
  isTriPlan(plan) ? w.durationMin / 60 : isRunSession(w) ? w.distanceKm : 0;

export const doneAmountOf = (plan: Pick<TrainingPlan, 'profile'>, act?: CompletedActivity) =>
  act ? (isTriPlan(plan) ? act.durationS / 3600 : (act.sport ?? 'run') === 'run' ? act.distanceM / 1000 : 0) : 0;

export function formatHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`;
  return `${Math.round(h * 10) / 10} h`;
}

export const amountText = (plan: Pick<TrainingPlan, 'profile'>, v: number) => (isTriPlan(plan) ? formatHours(v) : formatKm(v));
export const amountUnit = (plan: Pick<TrainingPlan, 'profile'>) => (isTriPlan(plan) ? 'h' : 'km');

/** The target of a step as shown in lists: pace /km, watts, or pace /100 m. */
export function stepTarget(s: WorkoutStep): string | undefined {
  if (s.power) return `${s.power.target} W`;
  if (s.swim) return `${formatPace(s.swim.target)} /100 m`;
  if (s.hr) return `${s.hr.low}–${s.hr.high} bpm`;
  if (s.speedKmh) return `${s.speedKmh.toFixed(1)} km/h`;
  if (s.pace) return `${formatPace(s.pace.target)} /km`;
  return undefined;
}

/** Short form for legends: "4:30", "210 W", "1:45", "142–156 bpm", "10.0 km/h". */
export function stepTargetShort(s: WorkoutStep): string | undefined {
  if (s.power) return `${s.power.target} W`;
  if (s.swim) return formatPace(s.swim.target);
  if (s.hr) return `${s.hr.low}–${s.hr.high} bpm`;
  if (s.speedKmh) return `${s.speedKmh.toFixed(1)} km/h`;
  if (s.pace) return formatPace(s.pace.target);
  return undefined;
}

/** What to say when a step has no target. */
export function noTargetText(s: WorkoutStep): string {
  if (s.zone === 'walk') return 'Walk, on a timer';
  if (s.zone === 'rest') return s.label.startsWith('Transition') ? 'Change kit and go' : 'Rest at the wall, on a timer';
  if (s.zone === 'sDrill') return 'Technique, easy effort';
  return 'Easy effort';
}
