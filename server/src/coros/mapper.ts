import type { ActivityLap, CompletedActivity, PlannedWorkout, Sport, WorkoutBlock, WorkoutStep } from '../types.js';

// COROS formats, as the official MCP takes and returns them. The course layout
// and the text of querySportRecords were checked against a live account by the
// ai-running-coach project (pushed, read back identically, shown on the watch):
// github.com/mmornati/ai-running-coach, skills/coros-workout-scheduling and docs/coros.md.

/** A plain step: sectionType 1 warm-up · 2 training · 3 recovery · 4 cool-down; targetType 1 metres · 2 seconds. */
export interface CorosSection {
  sectionType: 1 | 2 | 3 | 4;
  targetType: 1 | 2;
  targetValue: number;
  /** 1 heart rate (bpm) · 2 pace (s/km, slow → fast) · 4 power (W). */
  intensityType?: 1 | 2 | 4;
  intensityValueStart?: number;
  intensityValueEnd?: number;
}

/** Repeats of 1–20, no nesting; its steps may only be training (2) or recovery (3). */
export interface CorosGroup {
  intervalGroup: true;
  repeats: number;
  sets: CorosSection[];
}

export interface CorosCourse {
  /** 1 running · 2 cycling. COROS takes no swim (or strength) sessions from apps. */
  sportType: 1 | 2;
  courseName: string;
  courseDescription: string;
  sections: (CorosSection | CorosGroup)[];
}

const SECTION: Record<WorkoutStep['role'], CorosSection['sectionType']> = { warmup: 1, work: 2, run: 2, recover: 3, cooldown: 4 };

const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

function section(s: WorkoutStep, sport: 1 | 2, inGroup: boolean): CorosSection {
  let sectionType = SECTION[s.role];
  if (inGroup && sectionType !== 3) sectionType = 2;
  const out: CorosSection =
    s.duration.kind === 'distance'
      ? { sectionType, targetType: 1, targetValue: Math.max(1, Math.round(s.duration.meters)) }
      : { sectionType, targetType: 2, targetValue: Math.max(1, Math.round(s.duration.seconds)) };
  if (s.power) Object.assign(out, { intensityType: 4, intensityValueStart: clampInt(s.power.low, 10, 2000), intensityValueEnd: clampInt(s.power.high, 10, 2000) });
  else if (s.hr) Object.assign(out, { intensityType: 1, intensityValueStart: clampInt(s.hr.low, 30, 240), intensityValueEnd: clampInt(s.hr.high, 30, 240) });
  // Cycling courses take no pace (a brick's run leg goes by feel).
  else if (s.pace && sport === 1) Object.assign(out, { intensityType: 2, intensityValueStart: clampInt(s.pace.slow, 120, 1499), intensityValueEnd: clampInt(s.pace.fast, 120, 1499) });
  return out;
}

/** Main sport of a workout: swim if it swims, bike if it rides (bricks too), otherwise run. */
export function mainSport(w: PlannedWorkout): Sport {
  const sports = new Set(w.blocks.flatMap((b) => (b.kind === 'step' ? [b.sport ?? 'run'] : b.steps.map((x) => x.sport ?? 'run'))));
  if (sports.has('swim') && sports.size === 1) return 'swim';
  if (sports.has('bike')) return 'bike';
  return sports.has('swim') ? 'swim' : 'run';
}

/** The COROS course for a workout, or undefined for a swim (COROS can't take one from an app). */
export function toCorosCourse(w: PlannedWorkout, provider: string): CorosCourse | undefined {
  const main = mainSport(w);
  if (main === 'swim') return undefined;
  const sport = main === 'bike' ? 2 : 1;
  const sections = w.blocks.flatMap((b: WorkoutBlock): (CorosSection | CorosGroup)[] => {
    if (b.kind === 'step') return [section(b, sport, false)];
    const sets = b.steps.map((s) => section(s, sport, true));
    // More than 20 repeats go as several groups.
    const groups: CorosGroup[] = [];
    for (let left = b.count; left > 0; left -= 20) groups.push({ intervalGroup: true, repeats: Math.min(20, left), sets });
    return groups;
  });
  return {
    sportType: sport,
    courseName: w.title.replace(/\u00A0/g, ' ').slice(0, 100),
    courseDescription: `${w.subtitle || w.title} · ${provider}`.replace(/\u00A0/g, ' '),
    sections,
  };
}

/** COROS dates are yyyyMMdd. */
export const corosDate = (iso: string) => iso.replace(/-/g, '');

// ---------------------------------------------------------------------------
// Activities

/** Activity sport codes: 100 run, 101 treadmill, 102 trail, 103 track; 200s cycling; 300s swimming (104 hike etc. are skipped). */
export function corosSport(code: number): Sport | undefined {
  if (code >= 100 && code <= 103) return 'run';
  if (code >= 200 && code < 300) return 'bike';
  if (code >= 300 && code < 400) return 'swim';
  return undefined;
}

export interface CorosRecord {
  labelId: string;
  sportType: number;
  activity: CompletedActivity;
}

const hms = (s: string) => s.split(':').reduce((t, p) => t * 60 + Number(p), 0);

/**
 * Reads the text of querySportRecords: one entry per activity, e.g.
 *   1. Outdoor Run — 2026-09-27
 *      Time Window: startTimestamp=1790000000 | endTimestamp=1790003600
 *      Duration: 1:00:00 | Distance: 9.00 km
 *      LabelId: 900000000000000001 | SportType: 100
 * LabelId has 18 digits, so it stays a string. `utcOffsetMin` is the athlete's offset, for the local start time.
 */
export function parseSportRecords(text: string, utcOffsetMin = 0): CorosRecord[] {
  const out: CorosRecord[] = [];
  for (const entry of String(text).split(/\n(?=\s*\d+\.\s)/)) {
    const head = entry.match(/^\s*\d+\.\s+(.*?)\s+[—–-]\s+(\d{4}-\d{2}-\d{2})\s*$/m);
    const ids = entry.match(/LabelId:\s*(\d+)\s*\|\s*SportType:\s*(\d+)/i);
    if (!head || !ids) continue;
    const sport = corosSport(Number(ids[2]));
    if (!sport) continue;
    const startTs = Number(entry.match(/startTimestamp=(\d+)/)?.[1]);
    const endTs = Number(entry.match(/endTimestamp=(\d+)/)?.[1]);
    const local = startTs ? new Date((startTs + utcOffsetMin * 60) * 1000).toISOString().slice(0, 19) : `${head[2]}T00:00:00`;
    const dur = entry.match(/Duration:\s*([\d:]+)/i)?.[1];
    const dist = entry.match(/Distance:\s*([\d.,]+)\s*(km|m)\b/i);
    const hr = entry.match(/(?:Average Heart Rate|Avg\.? ?(?:Heart Rate|HR))\s*:\s*(\d+)/i)?.[1];
    out.push({
      labelId: ids[1],
      sportType: Number(ids[2]),
      activity: {
        id: `coros-${ids[1]}`,
        source: 'coros',
        sport,
        name: entry.match(/Location:\s*(.+)/)?.[1].trim() || head[1],
        startTime: local,
        // COROS dates each activity in the account's own time zone.
        date: head[2],
        distanceM: dist ? Math.round(Number(dist[1].replace(',', '.')) * (dist[2].toLowerCase() === 'km' ? 1000 : 1)) : 0,
        durationS: dur ? hms(dur) : endTs && startTs ? endTs - startTs : 0,
        avgHr: hr ? Number(hr) : undefined,
      },
    });
  }
  return out;
}

/**
 * Laps from queryActivityLapData: lapGroups of several kinds (type 10 per km, 2 the
 * workout's steps, 11 per 5 km, -1 total). Only the steps line up with the plan.
 * Distances are in centimetres.
 */
export function lapsFromCoros(result: any): ActivityLap[] | undefined {
  const group = (result?.lapGroups ?? []).find((g: any) => Number(g?.type) === 2);
  const laps = (group?.laps ?? [])
    // ponytail: avgPower is the field name we expect; check it with `coros:schema` on a ride with a power meter.
    .map((l: any) => ({
      distanceM: Math.round((Number(l.distance) || 0) / 100),
      durationS: Math.round(Number(l.time) || 0),
      avgHr: l.avgHr || undefined,
      ...(Number(l.avgPower) > 0 && { avgPower: Math.round(Number(l.avgPower)) }),
    }))
    .filter((l: ActivityLap) => l.durationS > 0);
  return laps.length >= 2 ? laps : undefined;
}
