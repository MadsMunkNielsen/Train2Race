import { addDays } from './dates';
import { sportFits } from './sport';
import type { CompletedActivity, ISODate, PlannedWorkout, WorkoutStatus } from './types';

/**
 * Links synced runs to planned workouts. Same-day matches win; a run done the
 * day before or after an otherwise-unmatched workout counts as a moved session.
 * Returns workoutId -> activity.
 */
export function matchActivities(
  workouts: PlannedWorkout[],
  activities: CompletedActivity[],
): Map<string, CompletedActivity> {
  const byDate = new Map<ISODate, PlannedWorkout[]>();
  for (const w of workouts) {
    const list = byDate.get(w.date) ?? [];
    list.push(w);
    byDate.set(w.date, list);
  }
  const result = new Map<string, CompletedActivity>();
  const used = new Set<string>();
  const sorted = [...activities].sort((a, b) => a.startTime.localeCompare(b.startTime));

  const assign = (act: CompletedActivity, candidates: PlannedWorkout[]) => {
    // Only sessions of the same sport (a ride completes a ride or a brick, a swim a swim).
    const open = candidates.filter((w) => !result.has(w.id) && sportFits(w, act.sport));
    if (!open.length) return;
    let best = open[0];
    if (open.some((w) => w.slot)) {
      // Double day: runs are matched in order, morning first.
      best = [...open].sort((a, b) => (a.slot === 'pm' ? 1 : 0) - (b.slot === 'pm' ? 1 : 0))[0];
    } else {
      for (const w of open) {
        if (Math.abs(w.distanceKm * 1000 - act.distanceM) < Math.abs(best.distanceKm * 1000 - act.distanceM)) best = w;
      }
    }
    result.set(best.id, act);
    used.add(act.id);
  };

  for (const act of sorted) assign(act, byDate.get(act.date) ?? []);
  for (const act of sorted) {
    if (used.has(act.id)) continue;
    const nearby = [addDays(act.date, -1), addDays(act.date, 1)].flatMap((d) => byDate.get(d) ?? []);
    // Only adopt a neighbour if no run was logged on that neighbour's own day.
    const free = nearby.filter((w) => !sorted.some((a) => a.date === w.date && used.has(a.id)));
    assign(act, free);
  }
  return result;
}

export function workoutStatus(
  w: PlannedWorkout,
  matched: boolean,
  skipped: boolean,
  today: ISODate,
): WorkoutStatus {
  if (matched) return 'completed';
  if (skipped) return 'skipped';
  if (w.date < today) return 'missed';
  if (w.date === today) return 'today';
  return 'planned';
}
