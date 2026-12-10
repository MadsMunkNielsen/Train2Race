import type { ActivityLap, CompletedActivity, Sport } from '../types.js';

// Converts Garmin Activity API push payloads (activity summaries and
// activity details) into the app's CompletedActivity shape.

export interface GarminActivitySummary {
  userId: string;
  summaryId?: string;
  activityId?: number | string;
  activityName?: string;
  activityType?: string;
  startTimeInSeconds: number;
  startTimeOffsetInSeconds?: number;
  durationInSeconds: number;
  distanceInMeters?: number;
  averageHeartRateInBeatsPerMinute?: number;
  maxHeartRateInBeatsPerMinute?: number;
  deviceName?: string;
  activeKilocalories?: number;
  totalElevationGainInMeters?: number;
  averageRunCadenceInStepsPerMinute?: number;
  maxSpeedInMetersPerSecond?: number;
}

export interface GarminSample {
  startTimeInSeconds: number;
  totalDistanceInMeters?: number;
  heartRate?: number;
  powerInWatts?: number;
  timerDurationInSeconds?: number;
  elevationInMeters?: number;
  latitudeInDegree?: number;
  longitudeInDegree?: number;
}

export interface GarminActivityDetails {
  userId: string;
  summaryId?: string;
  activityId?: number | string;
  summary: Omit<GarminActivitySummary, 'userId'>;
  samples?: GarminSample[];
  laps?: { startTimeInSeconds: number }[];
}

export function isRun(activityType?: string): boolean {
  return sportOf(activityType) === 'run';
}

/** Garmin activity types we sync: running, cycling (road, indoor, virtual...) and swimming (pool, open water). */
export function sportOf(activityType?: string): Sport | undefined {
  if (!activityType) return undefined;
  if (/RUN/i.test(activityType)) return 'run';
  if (/CYCL|BIK|RIDE/i.test(activityType)) return 'bike';
  if (/SWIM/i.test(activityType)) return 'swim';
  return undefined;
}

/** Garmin gives UTC epoch + offset; the app wants the runner's local date. */
function localParts(startUtc: number, offset = 0) {
  const iso = new Date((startUtc + offset) * 1000).toISOString(); // shifted to local, Z is meaningless
  return { date: iso.slice(0, 10), startTime: iso.slice(0, 19) };
}

function idOf(x: { activityId?: number | string; summaryId?: string }, s: { startTimeInSeconds: number }): string {
  return `garmin-${x.activityId ?? x.summaryId ?? s.startTimeInSeconds}`;
}

export function fromSummary(s: GarminActivitySummary): CompletedActivity {
  const { date, startTime } = localParts(s.startTimeInSeconds, s.startTimeOffsetInSeconds);
  return {
    id: idOf(s, s),
    source: 'garmin',
    sport: sportOf(s.activityType),
    name: s.activityName,
    startTime,
    date,
    distanceM: Math.round(s.distanceInMeters ?? 0),
    durationS: Math.round(s.durationInSeconds),
    avgHr: s.averageHeartRateInBeatsPerMinute,
    maxHr: s.maxHeartRateInBeatsPerMinute,
    device: deviceLabel(s.deviceName),
    elevationGainM: s.totalElevationGainInMeters !== undefined ? Math.round(s.totalElevationGainInMeters) : undefined,
    calories: s.activeKilocalories !== undefined ? Math.round(s.activeKilocalories) : undefined,
    cadence: s.averageRunCadenceInStepsPerMinute !== undefined ? Math.round(s.averageRunCadenceInStepsPerMinute) : undefined,
    maxSpeed: s.maxSpeedInMetersPerSecond,
  };
}

/**
 * Distance, timer time, heart rate and elevation (and power, when a power meter recorded it), thinned to
 * at most ~300 points for the session's charts and splits. Power is averaged over each kept point's stretch,
 * since single seconds of power jump around.
 */
export function seriesFromSamples(samples: GarminSample[]): CompletedActivity['series'] {
  const pts = [...samples].sort((a, b) => a.startTimeInSeconds - b.startTimeInSeconds).filter((p) => p.totalDistanceInMeters !== undefined);
  if (pts.length < 2) return undefined;
  const t0 = pts[0].startTimeInSeconds;
  const every = Math.ceil(pts.length / 300);
  const power = pts.some((p) => p.powerInWatts !== undefined);
  const avgPower = (i: number) => {
    const ws = pts.slice(Math.max(0, i - every + 1), i + 1).flatMap((p) => (p.powerInWatts === undefined ? [] : [p.powerInWatts]));
    return ws.length ? Math.round(ws.reduce((a, b) => a + b, 0) / ws.length) : null;
  };
  return pts.flatMap((p, i) =>
    i % every === 0 || i === pts.length - 1
      ? [
          [
            Math.round(p.totalDistanceInMeters!),
            Math.round(p.timerDurationInSeconds ?? p.startTimeInSeconds - t0),
            p.heartRate ?? null,
            p.elevationInMeters !== undefined ? Math.round(p.elevationInMeters * 10) / 10 : null,
            ...(power ? [avgPower(i)] : []),
          ] as NonNullable<CompletedActivity['series']>[number],
        ]
      : [],
  );
}

/** Garmin may send "forerunner965"; show "Forerunner 965". Names with spaces are kept as they are. */
export function deviceLabel(name?: string): string | undefined {
  if (!name || /^unknown$/i.test(name)) return undefined;
  return /\s/.test(name) ? name : name.replace(/(\D)(\d)/, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

/** GPS track thinned to at most ~150 points (plenty for an outline), rounded to about a metre. */
export function routeFromSamples(samples: GarminSample[]): [number, number][] | undefined {
  const pts = [...samples]
    .sort((a, b) => a.startTimeInSeconds - b.startTimeInSeconds)
    .filter((p) => p.latitudeInDegree !== undefined && p.longitudeInDegree !== undefined);
  if (pts.length < 2) return undefined;
  const every = Math.ceil(pts.length / 150);
  const r = (x: number) => Math.round(x * 1e5) / 1e5;
  return pts
    .filter((_, i) => i % every === 0 || i === pts.length - 1)
    .map((p) => [r(p.latitudeInDegree!), r(p.longitudeInDegree!)]);
}

/** Value of the last sample at or before time t. */
function sampleAt(samples: GarminSample[], t: number): GarminSample | undefined {
  let found: GarminSample | undefined;
  for (const s of samples) {
    if (s.startTimeInSeconds <= t) found = s;
    else break;
  }
  return found;
}

/**
 * Activity details carry lap start times and per-second samples. A lap's
 * distance and moving time are the difference of the cumulative sample values
 * at its boundaries. When a structured workout was run on the watch, each
 * workout step produces one lap.
 */
export function lapsFromDetails(d: GarminActivityDetails): ActivityLap[] | undefined {
  const samples = [...(d.samples ?? [])].sort((a, b) => a.startTimeInSeconds - b.startTimeInSeconds);
  const laps = [...(d.laps ?? [])].sort((a, b) => a.startTimeInSeconds - b.startTimeInSeconds);
  if (laps.length < 2 || samples.length < 2) return undefined;
  const end = samples[samples.length - 1].startTimeInSeconds;
  const out: ActivityLap[] = [];
  for (let i = 0; i < laps.length; i++) {
    const t0 = laps[i].startTimeInSeconds;
    const t1 = i + 1 < laps.length ? laps[i + 1].startTimeInSeconds : end;
    const a = sampleAt(samples, t0) ?? samples[0];
    const b = sampleAt(samples, t1) ?? samples[samples.length - 1];
    const dist = (b.totalDistanceInMeters ?? 0) - (a.totalDistanceInMeters ?? 0);
    const timer =
      a.timerDurationInSeconds !== undefined && b.timerDurationInSeconds !== undefined
        ? b.timerDurationInSeconds - a.timerDurationInSeconds
        : t1 - t0;
    const inLap = samples.filter((s) => s.startTimeInSeconds >= t0 && s.startTimeInSeconds < t1);
    const avg = (xs: (number | undefined)[]) => {
      const v = xs.filter((x): x is number => !!x);
      return v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length) : undefined;
    };
    const avgPower = avg(inLap.map((s) => s.powerInWatts));
    out.push({
      distanceM: Math.max(0, Math.round(dist)),
      durationS: Math.max(0, Math.round(timer)),
      avgHr: avg(inLap.map((s) => s.heartRate)),
      ...(avgPower && { avgPower }),
    });
  }
  // Drop a trailing stub lap (watch stopped a few seconds after the last step).
  if (out.length > 1 && out[out.length - 1].durationS < 5) out.pop();
  return out;
}

export function fromDetails(d: GarminActivityDetails): CompletedActivity {
  const base = fromSummary({ ...d.summary, userId: d.userId, activityId: d.activityId ?? d.summary.activityId, summaryId: d.summaryId });
  const laps = lapsFromDetails(d);
  const route = routeFromSamples(d.samples ?? []);
  const series = seriesFromSamples(d.samples ?? []);
  return { ...base, ...(laps && { laps }), ...(route && { route }), ...(series && { series }) };
}
