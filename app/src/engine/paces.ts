import type { GoalDistance, PaceRange, RaceResult, Zone } from './types';

// Pace model based on Jack Daniels' VDOT equations:
//   VO2(v)   = -4.60 + 0.182258 v + 0.000104 v^2          (v in m/min)
//   %max(t)  = 0.8 + 0.1894393 e^(-0.012778 t) + 0.2989558 e^(-0.1932605 t)   (t in min)
//   VDOT     = VO2(v) / %max(t)

export const RACE_METERS: Record<GoalDistance, number> = {
  '5k': 5000,
  '10k': 10000,
  half: 21097.5,
  marathon: 42195,
};

export const RACE_LABEL: Record<GoalDistance, string> = {
  '5k': '5K',
  '10k': '10K',
  half: 'Half marathon',
  marathon: 'Marathon',
};

export function vdotFromPerformance(meters: number, seconds: number): number {
  const tMin = seconds / 60;
  const v = meters / tMin;
  const vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
  const pct =
    0.8 + 0.1894393 * Math.exp(-0.012778 * tMin) + 0.2989558 * Math.exp(-0.1932605 * tMin);
  return vo2 / pct;
}

/** Running velocity (m/min) that costs the given VO2 (ml/kg/min). */
export function velocityForVo2(vo2: number): number {
  const a = 0.000104;
  const b = 0.182258;
  const c = -4.6 - vo2;
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
}

/** Pace (sec/km) when running at a fraction of VDOT. */
export function paceAtFraction(vdot: number, fraction: number): number {
  return 60_000 / velocityForVo2(vdot * fraction);
}

/** Equivalent race time (seconds) for a VDOT. */
export function predictRaceSeconds(vdot: number, meters: number): number {
  let lo = (meters / 500) * 60; // 500 m/min: faster than any human
  let hi = (meters / 50) * 60; // 50 m/min: walking
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (vdotFromPerformance(meters, mid) > vdot) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function racePace(vdot: number, distance: GoalDistance): number {
  const m = RACE_METERS[distance];
  return predictRaceSeconds(vdot, m) / (m / 1000);
}

/**
 * Fitness estimate from one or more race results. Results closer in distance
 * to the goal race get more weight (a 5K time says less about marathon
 * fitness than a half-marathon time does).
 */
export function estimateVdot(results: RaceResult[], goal: GoalDistance): number {
  const goalM = RACE_METERS[goal];
  let sum = 0;
  let wsum = 0;
  for (const r of results) {
    if (!(r.timeSec > 0)) continue;
    const m = RACE_METERS[r.distance];
    const v = vdotFromPerformance(m, r.timeSec);
    const w = 1 / (1 + Math.abs(Math.log(m / goalM)));
    sum += v * w;
    wsum += w;
  }
  if (wsum === 0) return 35;
  return clamp(sum / wsum, 25, 85);
}

// Fraction-of-VDOT bands for the physiological zones. The runner sees one
// target pace (the middle of the band); the band itself is only used for
// watch alerts and judging runs, via the tolerances below.
const FRACTION_ZONES: Partial<Record<Zone, [number, number]>> = {
  recovery: [0.55, 0.61],
  easy: [0.62, 0.71],
  steady: [0.74, 0.79],
  threshold: [0.86, 0.89],
  interval: [0.96, 1.0],
  repetition: [1.04, 1.08],
};

// Race-pace zones: the equivalent race pace.
const RACE_ZONES: Partial<Record<Zone, GoalDistance>> = {
  marathon: 'marathon',
  half: 'half',
  tenK: '10k',
  fiveK: '5k',
};

/**
 * ± seconds per km around the target that runs are judged by. Every paced step gets the same ±5 s/km
 * band; only the single target pace is shown in the app. The watch gets a wider band (sync.ts).
 */
const TOLERANCE: Record<Zone, number> = {
  recovery: 5,
  easy: 5,
  steady: 5,
  marathon: 5,
  half: 5,
  threshold: 5,
  tenK: 5,
  fiveK: 5,
  interval: 5,
  repetition: 5,
  jog: 0,
  walk: 0,
  trial: 5,
  // Bike and swim steps carry their own power / swim-pace targets.
  pRecovery: 0,
  pEndurance: 0,
  pTempo: 0,
  pSweetSpot: 0,
  pThreshold: 0,
  pVo2: 0,
  pRace: 0,
  sEasy: 0,
  sSteady: 0,
  sCss: 0,
  sFast: 0,
  sRace: 0,
  sDrill: 0,
  rest: 0,
  gym: 0,
};

/** Every target pace is rounded to the nearest 5 s/km (4:53 → 4:55, 4:52 → 4:50). */
export const round5 = (s: number) => Math.round(s / 5) * 5;

export function targetPace(zone: Zone, vdot: number): number | undefined {
  const frac = FRACTION_ZONES[zone];
  if (frac) {
    const mid = (paceAtFraction(vdot, frac[0]) + paceAtFraction(vdot, frac[1])) / 2;
    return round5(mid);
  }
  const race = RACE_ZONES[zone];
  if (race) return round5(racePace(vdot, race));
  return undefined; // recovery jog: by effort
}

export function paceRangeForZone(zone: Zone, vdot: number): PaceRange | undefined {
  const target = targetPace(zone, vdot);
  if (target === undefined) return undefined;
  const tol = TOLERANCE[zone];
  return { target, fast: target - tol, slow: target + tol };
}

export const ZONE_LABEL: Record<Zone, string> = {
  recovery: 'Recovery',
  easy: 'Easy',
  steady: 'Steady',
  marathon: 'Marathon pace',
  half: 'Half-marathon pace',
  tenK: '10K pace',
  fiveK: '5K pace',
  threshold: 'Threshold',
  interval: 'Interval',
  repetition: 'Fast',
  jog: 'Easy jog',
  walk: 'Walking rest',
  trial: 'Time trial',
  pRecovery: 'Easy spin',
  pEndurance: 'Endurance',
  pTempo: 'Tempo',
  pSweetSpot: 'Sweet spot',
  pThreshold: 'Threshold',
  pVo2: 'VO\u2082 max',
  pRace: 'Race power',
  sEasy: 'Easy swim',
  sSteady: 'Steady',
  sCss: 'CSS pace',
  sFast: 'Fast',
  sRace: 'Race pace',
  sDrill: 'Drills',
  rest: 'Rest',
  gym: 'Exercise',
};

export function goalZone(goal: GoalDistance): Zone {
  return goal === '5k' ? 'fiveK' : goal === '10k' ? 'tenK' : goal === 'half' ? 'half' : 'marathon';
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
