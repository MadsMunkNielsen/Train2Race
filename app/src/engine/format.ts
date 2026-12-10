import type { PaceRange, StepDuration } from './types';

/** 245 -> "4:05" */
export function formatPace(secPerKm: number): string {
  const s = Math.round(secPerKm);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/** Single target pace: "4:05 /km" */
export function formatTargetPace(p: PaceRange | undefined, effort = 'Easy effort'): string {
  if (!p) return effort;
  return `${formatPace(p.target)} /km`;
}

/** 5400 -> "1:30:00", 1290 -> "21:30" */
export function formatClock(totalSec: number): string {
  const s = Math.round(totalSec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/** 65 -> "1h 05m", 45 -> "45 min" */
export function formatMinutes(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** 6 -> "6 km", 6.5 -> "6.5 km" */
export function formatKm(km: number): string {
  const r = Math.round(km * 10) / 10;
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)} km`;
}

/** 400 -> "400 m", 2000 -> "2 km", 2500 -> "2.5 km" */
export function formatMeters(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : formatKm(m / 1000);
}

export function formatStepDuration(d: StepDuration): string {
  if (d.kind === 'distance') return formatMeters(d.meters);
  if (d.kind === 'reps') return d.reps === 1 ? '1 rep' : `${d.reps} reps`;
  const s = d.seconds;
  if (s < 60) return `${s} s`;
  if (s % 60 === 0) return `${s / 60} min`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;
}

/** Parses "mm:ss" or "h:mm:ss" into seconds. Returns undefined when invalid. */
export function parseClock(text: string): number | undefined {
  const parts = text.trim().split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return undefined;
  if (parts.some((p) => !/^\d+$/.test(p))) return undefined;
  const nums = parts.map(Number);
  const [h, m, s] = nums.length === 3 ? nums : [0, nums[0], nums[1]];
  if (s >= 60 || (nums.length === 3 && m >= 60)) return undefined;
  const total = h * 3600 + m * 60 + s;
  return total > 0 ? total : undefined;
}

export function formatPercent(fraction: number): string {
  return `${(Math.abs(fraction) * 100).toFixed(1)}%`;
}

// ---------------------------------------------------------------------------
// Forgiving input parsing for the setup screens

/** Plausible finish times (seconds) used to decide what an ambiguous entry means. */
const PLAUSIBLE: Record<string, [number, number]> = {
  '5k': [11 * 60, 75 * 60],
  '10k': [25 * 60, 160 * 60],
  half: [55 * 60, 4.5 * 3600],
  marathon: [2 * 3600, 8 * 3600],
};

/**
 * Reads a race time typed in almost any way: "1:36:00", "1.36.00", "1,36,00",
 * "1 36 00", "1h36", "13600" or "136" (for a half marathon, 1 h 36 min).
 * With a distance, ambiguous entries resolve to the reading that is a
 * realistic time for that distance.
 */
export function parseRaceTime(text: string, distance?: string): number | undefined {
  return parseDuration(text, distance ? PLAUSIBLE[distance] : undefined);
}

/** A time for any distance, read as forgivingly as race times; plausible between 2:00 and 15:00 per km. */
export function parseTimeFor(text: string, meters: number): number | undefined {
  const km = meters / 1000;
  return parseDuration(text, [Math.max(1, Math.round(km * 120)), Math.round(km * 900)]);
}

/** A pace per km: "4:30", "4.30", "4,30", "430" or "4.5" (4½ min) all read as 4:30. */
export function parsePace(text: string): number | undefined {
  return parseDuration(text, [120, 900]);
}

/** Reads a swim pace per 100 m (0:50–5:00), typed as 1:55, 1.55 or 155. */
export function parseSwimPace(text: string): number | undefined {
  return parseDuration(text, [50, 300]);
}

/** Reads a duration typed in almost any way, preferring readings inside `range` (seconds). */
export function parseDuration(text: string, range?: [number, number]): number | undefined {
  const raw = text.trim().toLowerCase();
  if (!raw) return undefined;
  const ok = (sec: number) => sec > 0 && (!range || (sec >= range[0] && sec <= range[1]));
  const hms = (h: number, m: number, s: number) => (m < 60 && s < 60 ? h * 3600 + m * 60 + s : NaN);

  const candidates: number[] = [];
  const parts = raw.split(/[^0-9]+/).filter(Boolean).map(Number);
  const separated = /[^0-9]/.test(raw);

  if (separated) {
    if (parts.length >= 3) candidates.push(hms(parts[0], parts[1], parts[2]));
    const pieces = raw.split(/[^0-9]+/).filter(Boolean);
    if (parts.length === 2 && pieces[1].length === 1 && /^\d+[.,]\d$/.test(raw)) {
      // A decimal like "21.5" or "1,5": 21½ minutes, 1½ hours.
      const v = parts[0] + parts[1] / 10;
      candidates.push(Math.round(v * 60), Math.round(v * 3600));
    } else if (parts.length === 2) {
      const [a, b] = parts;
      const hFirst = /h|t/.test(raw) || (range !== undefined && range[0] >= 55 * 60);
      const mmss = hms(0, a, b);
      const hhmm = hms(a, b, 0);
      // 60+ minutes typed as "75:30" is still minutes:seconds.
      const mmssLoose = b < 60 ? a * 60 + b : NaN;
      candidates.push(...(hFirst ? [hhmm, mmssLoose] : [mmssLoose, hhmm]), mmss);
    }
    if (parts.length === 1) candidates.push(parts[0] * 60, parts[0] * 3600);
  } else {
    const d = raw.replace(/^0+(?=\d)/, '');
    const n = d.length;
    const num = (a: number, b: number) => Number(d.slice(a, b) || '0');
    if (n <= 2) candidates.push(Number(d) * 60, Number(d) * 3600);
    else if (n <= 4) candidates.push(hms(0, num(0, n - 2), num(n - 2, n)), hms(num(0, n - 2), num(n - 2, n), 0));
    else if (n <= 6) candidates.push(hms(num(0, n - 4), num(n - 4, n - 2), num(n - 2, n)));
  }
  const valid = candidates.filter((c) => Number.isFinite(c) && c > 0);
  return valid.find(ok) ?? (range ? undefined : valid[0]);
}

/** Reads a distance like "14", "14.5" or "14,5" (km). */
export function parseKmInput(text: string): number | undefined {
  const t = text.trim().replace(',', '.').replace(/[^0-9.]/g, '');
  if (!t) return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
}

/** "-1m 10s", "-12m 40s", "-1h 5m", or "Same" when there is no gain. */
export function formatGain(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 1) return 'Same';
  if (s >= 3600) return `-${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
  if (s >= 60) return s % 60 ? `-${Math.floor(s / 60)}m ${s % 60}s` : `-${s / 60}m`;
  return `-${s}s`;
}
