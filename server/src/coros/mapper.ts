import type { ActivityLap, CompletedActivity, PlannedWorkout, Sport, WorkoutBlock, WorkoutStep } from '../types.js';

// COROS formats.
//
// COROS documents its MCP tools (createScheduledWorkout, querySportRecords,
// queryActivityLapData, ...) but not the exact field layout of a workout
// ("course") or of activity records. The course below follows the published
// outline (name, sport, sections with training targets); confirm it against
// the live schema with `npm run coros:schema` once an account is connected,
// and adjust only this file. Activity parsing reads several likely field
// names so it keeps working if COROS renames a field.

export interface CorosSection {
  type: 'warmup' | 'training' | 'recovery' | 'cooldown' | 'repeat';
  name?: string;
  /** metres */
  distance?: number;
  /** seconds, for timed steps */
  time?: number;
  /** Pace target, seconds per km or per 100 m (from = slower end, to = faster end), or power in watts. */
  target?:
    | { type: 'pace'; unit: 'sec_per_km' | 'sec_per_100m'; from: number; to: number }
    | { type: 'power'; unit: 'watt'; from: number; to: number }
    | { type: 'heart_rate'; unit: 'bpm'; from: number; to: number };
  repeat?: number;
  sections?: CorosSection[];
}

/**
 * COROS workout sport types. Running is 1; cycling (2) and pool swimming (3) are our reading of the
 * tool guide and must be confirmed with coros:schema. Multi-sport sessions (bricks) go as cycling
 * courses with the run as the last section.
 */
export const COROS_SPORT: Record<Sport, number> = { run: 1, bike: 2, swim: 3 };

export interface CorosCourse {
  name: string;
  sportType: number;
  overview: string;
  sections: CorosSection[];
}

const TYPE: Record<WorkoutStep['role'], CorosSection['type']> = {
  warmup: 'warmup',
  cooldown: 'cooldown',
  recover: 'recovery',
  work: 'training',
  run: 'training',
};

function section(s: WorkoutStep): CorosSection {
  const out: CorosSection = { type: TYPE[s.role], name: s.label.slice(0, 30) };
  if (s.duration.kind === 'distance') out.distance = s.duration.meters;
  else out.time = s.duration.seconds; // timed step, e.g. a walking rest
  if (s.power) out.target = { type: 'power', unit: 'watt', from: s.power.low, to: s.power.high };
  else if (s.hr) out.target = { type: 'heart_rate', unit: 'bpm', from: s.hr.low, to: s.hr.high };
  else if (s.swim) out.target = { type: 'pace', unit: 'sec_per_100m', from: s.swim.slow, to: s.swim.fast };
  else if (s.pace) out.target = { type: 'pace', unit: 'sec_per_km', from: s.pace.slow, to: s.pace.fast };
  return out;
}

/** Main sport of a workout: swim if it swims, bike if it rides (bricks too), otherwise run. */
export function mainSport(w: PlannedWorkout): Sport {
  const sports = new Set(w.blocks.flatMap((b) => (b.kind === 'step' ? [b.sport ?? 'run'] : b.steps.map((x) => x.sport ?? 'run'))));
  if (sports.has('swim') && sports.size === 1) return 'swim';
  if (sports.has('bike')) return 'bike';
  return sports.has('swim') ? 'swim' : 'run';
}

export function toCorosCourse(w: PlannedWorkout, provider: string): CorosCourse {
  const map = (b: WorkoutBlock): CorosSection =>
    b.kind === 'step' ? section(b) : { type: 'repeat', repeat: b.count, sections: b.steps.map(section) };
  return {
    name: w.title.replace(/\u00A0/g, ' ').slice(0, 40),
    sportType: COROS_SPORT[mainSport(w)],
    overview: `${w.subtitle} · ${provider}`.slice(0, 200),
    sections: w.blocks.map(map),
  };
}

/** COROS dates: yyyyMMdd by default. */
export function corosDate(iso: string, format: 'yyyyMMdd' | 'yyyy-MM-dd'): string {
  return format === 'yyyyMMdd' ? iso.replace(/-/g, '') : iso;
}

// ---------------------------------------------------------------------------
// Activities

const pick = (o: any, keys: string[]): any => {
  for (const k of keys) if (o?.[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

/** Finds the array of records in a tool result, whatever it is wrapped in. */
export function recordsOf(result: any): any[] {
  if (Array.isArray(result)) return result;
  for (const k of ['records', 'list', 'dataList', 'data', 'items', 'activities', 'laps', 'lapList']) {
    const v = result?.[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const inner = recordsOf(v);
      if (inner.length) return inner;
    }
  }
  return [];
}

export function isCorosRun(rec: any): boolean {
  return corosSport(rec) === 'run';
}

/**
 * Sport of a COROS record. COROS sport codes: 100s running (run, indoor, trail, track),
 * 200s cycling (road, indoor), 300s swimming (pool, open water). Not published in full: check with coros:schema.
 */
export function corosSport(rec: any): Sport | undefined {
  const name = String(pick(rec, ['sportName', 'sport', 'name', 'mode']) ?? '').toLowerCase();
  const code = Number(pick(rec, ['sportType', 'sportTypeCode']));
  if (/run/.test(name) || (code >= 100 && code < 110)) return 'run';
  if (/bike|cycl|ride/.test(name) || (code >= 200 && code < 300)) return 'bike';
  if (/swim/.test(name) || (code >= 300 && code < 400)) return 'swim';
  return undefined;
}

function toDate(v: any): Date | undefined {
  if (v === undefined) return undefined;
  if (typeof v === 'number') return new Date(v > 1e12 ? v : v * 1000);
  const s = String(v);
  if (/^\d{8}$/.test(s)) return new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T00:00:00Z`);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Normalises a distance to metres (COROS reports metres or centimetres). */
function metres(v: any): number {
  const n = Number(v) || 0;
  return n > 200_000 ? n / 100 : n;
}

/** Normalises a duration to seconds (COROS reports seconds or hundredths). */
function seconds(v: any): number {
  const n = Number(v) || 0;
  return n > 200_000 ? n / 100 : n;
}

export function fromCorosRecord(rec: any, utcOffsetMin = 0): CompletedActivity | undefined {
  const labelId = pick(rec, ['labelId', 'id', 'workoutId']);
  const start = toDate(pick(rec, ['startTime', 'startTimestamp', 'beginTime', 'date', 'happenDay']));
  if (!labelId || !start) return undefined;
  const offset = Number(pick(rec, ['startTimezone', 'timezoneOffset'])) || utcOffsetMin;
  const device = pick(rec, ['deviceName', 'deviceModel']);
  const local = new Date(start.getTime() + offset * 60_000).toISOString();
  return {
    id: `coros-${labelId}`,
    source: 'coros',
    sport: corosSport(rec) ?? 'run',
    name: pick(rec, ['name', 'title']),
    startTime: local.slice(0, 19),
    date: local.slice(0, 10),
    distanceM: Math.round(metres(pick(rec, ['distance', 'totalDistance', 'distanceInMeters']))),
    durationS: Math.round(seconds(pick(rec, ['totalTime', 'duration', 'workoutTime', 'movingTime']))),
    avgHr: pick(rec, ['avgHr', 'avgHeartRate', 'averageHeartRate']),
    maxHr: pick(rec, ['maxHr', 'maxHeartRate']),
    // A numeric model code would read as nonsense after "COROS"; only a name is shown.
    device: typeof device === 'string' && /[a-z]/i.test(device) ? device : undefined,
  };
}

export function lapsFromCoros(result: any): ActivityLap[] | undefined {
  const laps = recordsOf(result)
    .map((l) => ({
      distanceM: Math.round(metres(pick(l, ['distance', 'lapDistance', 'totalDistance']))),
      durationS: Math.round(seconds(pick(l, ['time', 'duration', 'lapTime', 'totalTime']))),
      avgHr: pick(l, ['avgHr', 'avgHeartRate']),
    }))
    .filter((l) => l.durationS > 0);
  return laps.length >= 2 ? laps : undefined;
}
