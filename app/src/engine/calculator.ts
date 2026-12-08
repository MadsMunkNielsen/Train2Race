import { paceRangeForZone, predictRaceSeconds, vdotFromPerformance } from './paces';
import type { Zone } from './types';

// Pace, time and race-equivalent calculators, on the same Daniels VDOT model as the plan.

export interface CalcDistance {
  key: string;
  label: string;
  m: number;
}

export const MILE = 1609.344;

/** Race distances for the equivalents table (as on Daniels' VDOT calculator). */
export const EQUIVALENT_DISTANCES: CalcDistance[] = [
  { key: '1500', label: '1500 m', m: 1500 },
  { key: 'mile', label: '1 mile', m: MILE },
  { key: '3k', label: '3 km', m: 3000 },
  { key: '5k', label: '5 km', m: 5000 },
  { key: '8k', label: '8 km', m: 8000 },
  { key: '10k', label: '10 km', m: 10000 },
  { key: '15k', label: '15 km', m: 15000 },
  { key: '10mi', label: '10 miles', m: 10 * MILE },
  { key: 'half', label: 'Half marathon', m: 21097.5 },
  { key: '30k', label: '30 km', m: 30000 },
  { key: 'marathon', label: 'Marathon', m: 42195 },
];

/** Seconds per km. */
export const paceOf = (meters: number, seconds: number) => seconds / (meters / 1000);
/** Seconds for the distance at a pace (s/km). */
export const timeAt = (meters: number, pace: number) => pace * (meters / 1000);
/** km/h for a pace (s/km). */
export const speedOf = (pace: number) => 3600 / pace;

export interface Equivalents {
  vdot: number;
  /** Outside the range the Daniels tables cover (about 30–85); results are less reliable. */
  outOfRange: boolean;
  rows: (CalcDistance & { seconds: number; pace: number })[];
}

/** Equivalent performances at other distances: same VDOT, equal training for each distance. */
export function equivalents(meters: number, seconds: number): Equivalents {
  const vdot = vdotFromPerformance(meters, seconds);
  const rows = EQUIVALENT_DISTANCES.map((d) => {
    const sec = Math.abs(d.m - meters) < 1 ? seconds : predictRaceSeconds(vdot, d.m);
    return { ...d, seconds: sec, pace: paceOf(d.m, sec) };
  });
  return { vdot, outOfRange: vdot < 30 || vdot > 85, rows };
}

export const TRAINING_ZONES: { zone: Zone; label: string; use: string }[] = [
  { zone: 'easy', label: 'Easy', use: 'Warm-ups, easy and long runs' },
  { zone: 'marathon', label: 'Marathon', use: 'Marathon pace and long-run blocks' },
  { zone: 'threshold', label: 'Threshold', use: 'Tempo and cruise intervals' },
  { zone: 'interval', label: 'Interval', use: 'VO₂ max reps of 3–5 minutes' },
  { zone: 'repetition', label: 'Repetition', use: 'Short, fast reps of 200–400 m' },
];

/** Training paces for a VDOT, as the plan uses them (rounded to 5 s/km). */
export function trainingPaces(vdot: number): { zone: Zone; label: string; use: string; pace: number; per400: number }[] {
  return TRAINING_ZONES.map((z) => {
    const pace = paceRangeForZone(z.zone, vdot)!.target;
    return { ...z, pace, per400: pace * 0.4 };
  });
}

/** Split times every `every` metres, plus the finish. */
export function splits(meters: number, pace: number, every: number): { at: number; seconds: number }[] {
  const out: { at: number; seconds: number }[] = [];
  for (let at = every; at < meters - 1; at += every) out.push({ at, seconds: timeAt(at, pace) });
  out.push({ at: meters, seconds: timeAt(meters, pace) });
  return out;
}
