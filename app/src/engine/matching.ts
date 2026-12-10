import { sportFits, workoutSport } from './sport';
import type { CompletedActivity, ISODate, PlannedWorkout, Sport, WorkoutStatus } from './types';
import { flattenBlocks } from './workouts';

/** Hour of the watch's local start time ("2026-12-09T18:36:00" → 18). */
const hourOf = (startTime: string) => Number(startTime.slice(11, 13));

/**
 * Links synced runs, rides and swims to planned workouts. A session only counts on the day it
 * was planned for: an activity on a rest day stays unmatched, so it never ticks off tomorrow's
 * session. On a double day the start time decides: before noon the morning session, from noon
 * the evening one (falling back to the other if that one is taken or another sport).
 * Sessions the athlete connected by hand (`links`: workoutId -> activity id) come first, on any day;
 * each activity completes one session at most.
 * Returns workoutId -> activity.
 */
export function matchActivities(
  workouts: PlannedWorkout[],
  activities: CompletedActivity[],
  links: Record<string, string> = {},
): Map<string, CompletedActivity> {
  const byDate = new Map<ISODate, PlannedWorkout[]>();
  for (const w of workouts) byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
  const result = new Map<string, CompletedActivity>();
  const sorted = [...activities].sort((a, b) => a.startTime.localeCompare(b.startTime));
  const linked = new Set<string>();
  for (const [wid, aid] of Object.entries(links)) {
    const act = activities.find((a) => a.id === aid);
    // A link to a session or activity that is gone (plan changed, activity out of the window) is ignored.
    if (!act || linked.has(aid) || !workouts.some((w) => w.id === wid)) continue;
    result.set(wid, act);
    linked.add(aid);
  }

  for (const act of sorted) {
    if (linked.has(act.id)) continue;
    // Only sessions of the same sport (a ride completes a ride or a brick, a swim a swim).
    const open = (byDate.get(act.date) ?? []).filter((w) => !result.has(w.id) && sportFits(w, act.sport));
    if (!open.length) continue;
    const slot = hourOf(act.startTime) < 12 ? 'am' : 'pm';
    const near = (w: PlannedWorkout) => Math.abs(w.distanceKm * 1000 - act.distanceM);
    // Right half of the day first, then closest in distance.
    const best = open.reduce((b, w) => {
      const bs = (b.slot ?? 'am') === slot;
      const ws = (w.slot ?? 'am') === slot;
      if (ws !== bs) return ws ? w : b;
      return near(w) < near(b) ? w : b;
    });
    result.set(best.id, act);
  }
  // A brick or a triathlon race day comes from the watch as one activity per leg (a ride, then a run):
  // the session takes the day's other activities of its sports that no session claimed.
  const used = new Set([...result.values()].map((a) => a.id));
  for (const [id, first] of result) {
    const w = workouts.find((x) => x.id === id)!;
    if (workoutSport(w) !== 'multi') continue;
    const sports = new Set(flattenBlocks(w.blocks).map((s) => s.sport ?? 'run'));
    const legs = sorted.filter((a) => a === first || (a.date === first.date && !used.has(a.id) && sports.has(a.sport ?? 'run')));
    if (legs.length < 2) continue;
    for (const a of legs) used.add(a.id);
    result.set(id, joinLegs(legs));
  }
  return result;
}

/**
 * One activity from several legs, in time order: summed distance and time, every lap and point in a row
 * (so laps line up with the session's steps), and the legs themselves for their own charts.
 */
export function joinLegs(legs: CompletedActivity[]): CompletedActivity {
  const sum = (f: (a: CompletedActivity) => number) => legs.reduce((t, a) => t + f(a), 0);
  const durationS = sum((a) => a.durationS);
  const hrS = sum((a) => (a.avgHr ? a.durationS : 0));
  const route = legs.flatMap((a) => a.route ?? []);
  const maxHr = Math.max(0, ...legs.map((a) => a.maxHr ?? 0));
  const { cadence: _cadence, maxSpeed: _maxSpeed, ...first } = legs[0];
  // The series run on from leg to leg: each leg's distance and time start where the last one ended.
  let d = 0;
  let t = 0;
  const series: NonNullable<CompletedActivity['series']> = [];
  for (const a of legs) {
    for (const p of a.series ?? []) series.push([p[0] + d, p[1] + t, ...p.slice(2)] as (typeof series)[number]);
    d += a.distanceM;
    t += a.durationS;
  }
  return {
    ...first,
    distanceM: sum((a) => a.distanceM),
    durationS,
    avgHr: hrS ? Math.round(sum((a) => (a.avgHr ?? 0) * (a.avgHr ? a.durationS : 0)) / hrS) : undefined,
    maxHr: maxHr || undefined,
    elevationGainM: legs.some((a) => a.elevationGainM !== undefined) ? sum((a) => a.elevationGainM ?? 0) : undefined,
    calories: legs.some((a) => a.calories !== undefined) ? sum((a) => a.calories ?? 0) : undefined,
    route: route.length > 1 ? route : undefined,
    laps: legs.every((a) => a.laps?.length) ? legs.flatMap((a) => a.laps!) : undefined,
    series: legs.every((a) => a.series?.length) ? series : undefined,
    legs,
  };
}

/** The legs of a session's activity: its own legs for a brick or race day, else the activity itself. */
export const legsOf = (a: CompletedActivity): CompletedActivity[] => a.legs ?? [a];

/** Km per sport of an activity, by its legs. */
export function activitySportKm(a: CompletedActivity): Partial<Record<Sport, number>> {
  const out: Partial<Record<Sport, number>> = {};
  for (const l of legsOf(a)) out[l.sport ?? 'run'] = (out[l.sport ?? 'run'] ?? 0) + l.distanceM / 1000;
  return out;
}

/** Synced activities no planned session claimed (e.g. a run on a rest day), by date, in time order. */
export function unmatchedByDate(activities: CompletedActivity[], matches: Map<string, CompletedActivity>): Map<ISODate, CompletedActivity[]> {
  const used = new Set([...matches.values()].flatMap((a) => legsOf(a).map((l) => l.id)));
  const out = new Map<ISODate, CompletedActivity[]>();
  for (const a of [...activities].sort((x, y) => x.startTime.localeCompare(y.startTime))) {
    if (!used.has(a.id)) out.set(a.date, [...(out.get(a.date) ?? []), a]);
  }
  return out;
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
