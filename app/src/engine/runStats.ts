import type { CompletedActivity } from './types';

// Figures for the run details screen, from the thinned series the watch sync keeps:
// [distance m, timer s, heart rate | null, elevation m | null].

type Series = NonNullable<CompletedActivity['series']>;

export interface Split {
  /** "1", "2"… or the last part, e.g. "0.25". */
  label: string;
  /** Seconds per km. */
  pace: number;
}

/** Timer seconds at a distance, read between the two points around it. */
function timeAt(s: Series, d: number): number {
  let i = s.findIndex((p) => p[0] >= d);
  if (i <= 0) return i === 0 ? s[0][1] : s[s.length - 1][1];
  const [d0, t0] = s[i - 1];
  const [d1, t1] = s[i];
  return d1 === d0 ? t1 : t0 + ((t1 - t0) * (d - d0)) / (d1 - d0);
}

/** Pace of every whole km, then of the part left over (if 50 m or more). */
export function kmSplits(s: Series): Split[] {
  const total = s[s.length - 1][0];
  const out: Split[] = [];
  let prev = timeAt(s, 0);
  for (let km = 1; km * 1000 <= total; km++) {
    const t = timeAt(s, km * 1000);
    out.push({ label: String(km), pace: t - prev });
    prev = t;
  }
  const rest = total - out.length * 1000;
  if (rest >= 50) out.push({ label: (rest / 1000).toFixed(2), pace: ((s[s.length - 1][1] - prev) * 1000) / rest });
  return out;
}

/** Pace (s/km) along the run, each point over the last ~200 m so GPS noise doesn't swamp it. Stops show as null. */
export function paceCurve(s: Series, window = 200): { km: number; pace: number | null }[] {
  const out: { km: number; pace: number | null }[] = [];
  let j = 0;
  for (let i = 1; i < s.length; i++) {
    while (j < i - 1 && s[i][0] - s[j + 1][0] >= window) j++;
    const dd = s[i][0] - s[j][0];
    const pace = dd > 0 ? ((s[i][1] - s[j][1]) * 1000) / dd : null;
    out.push({ km: s[i][0] / 1000, pace: pace !== null && pace < 1200 ? pace : null });
  }
  return out;
}

/** Five zones by share of max heart rate (50–60, 60–70, 70–80, 80–90, 90+ %); below 50 % counts as zone 1. */
export const ZONE_SHARES = [0.6, 0.7, 0.8, 0.9];

export interface HrZone {
  zone: number;
  low: number;
  /** Undefined for the top zone. */
  high?: number;
  seconds: number;
  share: number;
}

export function hrZones(s: Series, maxHr: number): HrZone[] {
  const bounds = ZONE_SHARES.map((f) => Math.round(f * maxHr));
  const secs = [0, 0, 0, 0, 0];
  for (let i = 1; i < s.length; i++) {
    const hr = s[i][2];
    if (hr === null) continue;
    secs[bounds.filter((b) => hr >= b).length] += s[i][1] - s[i - 1][1];
  }
  const total = secs.reduce((a, b) => a + b, 0) || 1;
  return secs.map((sec, z) => ({
    zone: z + 1,
    low: z === 0 ? 0 : bounds[z - 1],
    high: z < 4 ? bounds[z] - 1 : undefined,
    seconds: sec,
    share: sec / total,
  }));
}
