import { formatKm, formatMeters, formatPace } from './format';
import { ZONE_LABEL, clamp, racePace, round5 } from './paces';
import type {
  GoalDistance,
  Level,
  Phase,
  PowerTarget,
  StepRole,
  TriDistance,
  WorkoutBlock,
  WorkoutStep,
  Zone,
} from './types';
import { kmDur, mDur, roundHalf } from './workouts';
import type { BuiltSession } from './workouts';

// Swim, bike and brick sessions for Ironman plans.
//  - Bike: every step is a distance in km with one power target (from FTP); the
//    watch gets ±3 %. Times are estimated from the athlete's usual ride speed.
//  - Swim: every step is a distance in metres with one pace per 100 m, set around
//    CSS (critical swim speed) worked out from the usual pace; rests are timed at the wall.

export interface TriCtx {
  /** Running fitness (VDOT) for the run parts. */
  vdot: number;
  /** Run leg: 'half' for 70.3, 'marathon' for the full distance. */
  goal: GoalDistance;
  distance: TriDistance;
  level: Level;
  phase: Phase;
  cutback: boolean;
  ftp: number;
  /** Usual easy/long-ride speed, km/h (at endurance power). */
  rideSpeed: number;
  /** Critical swim speed, s per 100 m. */
  css: number;
  bikeWeekKm: number;
  swimWeekM: number;
  runWeekKm: number;
  /** Longest single ride / swim / run allowed on this date (10 % per 90 days). */
  maxRideKm: number;
  maxSwimM: number;
  maxRunKm: number;
}

export const SWIM_M: Record<TriDistance, number> = { im703: 1900, im: 3800 };
export const BIKE_KM: Record<TriDistance, number> = { im703: 90, im: 180 };
export const RUN_KM: Record<TriDistance, number> = { im703: 21.1, im: 42.2 };
export const TRI_LABEL: Record<TriDistance, string> = { im703: 'Ironman 70.3', im: 'Full Ironman' };
/** Transitions on race day, seconds. */
const T1: Record<TriDistance, number> = { im703: 240, im: 360 };
const T2: Record<TriDistance, number> = { im703: 180, im: 240 };

// ---------------------------------------------------------------------------
// Bike: power from FTP, speed from the usual ride speed

type BikeZone = 'pRecovery' | 'pEndurance' | 'pTempo' | 'pSweetSpot' | 'pThreshold' | 'pVo2' | 'pRace';

/** Share of FTP for each zone (race power depends on the distance). */
export const POWER_SHARE: Record<Exclude<BikeZone, 'pRace'>, number> = {
  pRecovery: 0.5,
  pEndurance: 0.68,
  pTempo: 0.82,
  pSweetSpot: 0.9,
  pThreshold: 1.0,
  pVo2: 1.12,
};
/** Race power: about 78 % of FTP for a 70.3, 70 % for a full Ironman. */
export const RACE_POWER_SHARE: Record<TriDistance, number> = { im703: 0.78, im: 0.7 };

export function wattsFor(ctx: Pick<TriCtx, 'ftp' | 'distance'>, zone: BikeZone): number {
  const share = zone === 'pRace' ? RACE_POWER_SHARE[ctx.distance] : POWER_SHARE[zone];
  return round5(ctx.ftp * share);
}

export function powerTarget(w: number): PowerTarget {
  return { target: w, low: round5(w * 0.97), high: round5(w * 1.03) };
}

/** Speed at a power, scaled from the usual ride speed at endurance power (air drag: speed ∝ ∛power). */
export function bikeSpeedAt(ctx: Pick<TriCtx, 'ftp' | 'rideSpeed'>, watts: number): number {
  return clamp(ctx.rideSpeed * Math.cbrt(watts / (POWER_SHARE.pEndurance * ctx.ftp)), 12, 50);
}

export function bikeStep(ctx: TriCtx, role: StepRole, zone: BikeZone, km: number, label?: string): WorkoutStep {
  const w = wattsFor(ctx, zone);
  return {
    kind: 'step',
    sport: 'bike',
    role,
    zone,
    label: label ?? ZONE_LABEL[zone],
    duration: kmDur(km),
    power: powerTarget(w),
    estPace: 3600 / bikeSpeedAt(ctx, w),
  };
}

// ---------------------------------------------------------------------------
// Swim: pace per 100 m around CSS

type SwimZone = 'sEasy' | 'sSteady' | 'sCss' | 'sFast' | 'sRace' | 'sDrill';

/** CSS from the usual swim pace: the usual pace is about 6 s/100 m slower than CSS. */
export function cssFrom(usualPer100: number): number {
  return Math.max(60, Math.round(usualPer100 - 6));
}

const SWIM_OFFSET: Record<Exclude<SwimZone, 'sRace' | 'sDrill'>, number> = { sEasy: 14, sSteady: 6, sCss: 0, sFast: -5 };
const RACE_SWIM_OFFSET: Record<TriDistance, number> = { im703: 3, im: 6 };

/** Pace per 100 m, rounded to the second. */
export function swimPaceFor(ctx: Pick<TriCtx, 'css' | 'distance'>, zone: SwimZone): number {
  if (zone === 'sDrill') return ctx.css + 20;
  return Math.round(ctx.css + (zone === 'sRace' ? RACE_SWIM_OFFSET[ctx.distance] : SWIM_OFFSET[zone]));
}

export function swimStep(ctx: TriCtx, role: StepRole, zone: SwimZone, m: number, label?: string): WorkoutStep {
  const t = swimPaceFor(ctx, zone);
  const step: WorkoutStep = { kind: 'step', sport: 'swim', role, zone, label: label ?? ZONE_LABEL[zone], duration: mDur(m), estPace: t * 10 };
  if (zone !== 'sDrill') step.swim = { target: t, fast: t - 3, slow: t + 3 };
  return step;
}

export function restStep(seconds: number, label = 'Rest', sport: 'swim' | 'bike' | 'run' = 'swim'): WorkoutStep {
  return { kind: 'step', sport, role: 'recover', zone: 'rest', label, duration: { kind: 'time', seconds } };
}

/** Rest at the wall after a swim rep. */
const swimRest = (m: number) => (m <= 50 ? 20 : m <= 100 ? 15 : m <= 200 ? 20 : m <= 300 ? 25 : m <= 500 ? 30 : 45);

const repeat = (count: number, steps: WorkoutStep[]): WorkoutBlock => (count > 1 ? { kind: 'repeat', count, steps } : steps[0]);
const reps = (count: number, steps: WorkoutStep[]): WorkoutBlock[] => (count > 1 ? [{ kind: 'repeat', count, steps }] : steps);
const nb = (s: string) => s.replace(' ', ' ');

// ---------------------------------------------------------------------------
// Swim sessions

export type SwimKind = 'css' | 'endurance' | 'speed' | 'long';

/**
 * A swim of about `targetM` metres: warm-up, drills, the main set, cool-down.
 * `n` rotates the rep length so the same kind of swim changes from week to week.
 */
export function swimSession(ctx: TriCtx, kind: SwimKind, targetM: number, n: number): BuiltSession {
  const total = Math.max(1000, Math.min(Math.round(targetM / 100) * 100, ctx.maxSwimM));
  const big = total >= 2500;
  const warm = big ? 400 : 300;
  const drills = big ? 6 : 4;
  const cool = 200;
  // Rep counts round down so a swim never goes over its planned (and capped) distance.
  const mainM = Math.max(300, total - warm - drills * 50 - cool);
  const head: WorkoutBlock[] = [
    swimStep(ctx, 'warmup', 'sEasy', warm, 'Warm up'),
    { kind: 'repeat', count: drills, steps: [swimStep(ctx, 'work', 'sDrill', 50, 'Drill'), restStep(15)] },
  ];
  const tail = swimStep(ctx, 'cooldown', 'sEasy', cool, 'Cool down');
  let main: WorkoutBlock[];
  let title: string;
  let subtitle: string;

  if (kind === 'css') {
    const len = [100, 200, 300, 400][n % 4];
    const count = clamp(Math.floor(mainM / len), 3, 20);
    main = reps(count, [swimStep(ctx, 'work', 'sCss', len, 'CSS'), restStep(swimRest(len))]);
    title = 'CSS set';
    subtitle = `${count} × ${len} m at ${formatPace(swimPaceFor(ctx, 'sCss'))} /100 m`;
  } else if (kind === 'speed') {
    const fast = clamp(Math.round((mainM * 0.4) / 50), 6, 16);
    const steadyCount = Math.max(1, Math.floor((mainM - fast * 50) / 200));
    main = [
      repeat(fast, [swimStep(ctx, 'work', 'sFast', 50, 'Fast'), restStep(20)]),
      repeat(steadyCount, [swimStep(ctx, 'work', 'sSteady', 200, 'Steady'), restStep(20)]),
    ];
    title = 'Speed swim';
    subtitle = `${fast} × 50 m fast, then ${steadyCount} × 200 m steady`;
  } else if (kind === 'long') {
    const zone: SwimZone = ctx.phase === 'base' ? 'sSteady' : 'sRace';
    const len = mainM >= 2400 ? 800 : mainM >= 1500 ? 500 : 300;
    const count = Math.max(2, Math.floor(mainM / len));
    main = reps(count, [swimStep(ctx, 'work', zone, len, ZONE_LABEL[zone]), restStep(swimRest(len))]);
    title = 'Long swim';
    subtitle = `${count} × ${len} m at ${zone === 'sRace' ? 'race pace' : 'steady pace'}`;
  } else {
    const len = [400, 500, 300, 800][n % 4];
    const count = Math.max(2, Math.floor(mainM / len));
    main = reps(count, [swimStep(ctx, 'work', 'sSteady', len, 'Steady'), restStep(swimRest(len))]);
    title = 'Endurance swim';
    subtitle = `${count} × ${len} m steady`;
  }
  return { type: 'swim', title, subtitle, blocks: [...head, ...main, tail] };
}

// ---------------------------------------------------------------------------
// Bike sessions

/** An easy-to-steady ride at endurance power. */
export function enduranceRide(ctx: TriCtx, km: number): BuiltSession {
  const d = Math.max(15, Math.round(Math.min(km, ctx.maxRideKm)));
  return {
    type: 'bike',
    title: 'Endurance ride',
    subtitle: `Steady at ${wattsFor(ctx, 'pEndurance')} W`,
    blocks: [bikeStep(ctx, 'run', 'pEndurance', d, 'Endurance')],
  };
}

/** Running plans: an easy ride in place of an easy run. Endurance watts when the FTP is known, otherwise easy by feel. */
export function crossTrainingRide(km: number, rideSpeed: number, ftp?: number): BuiltSession {
  const d = Math.max(10, Math.round(km));
  const w = ftp ? round5(ftp * POWER_SHARE.pEndurance) : undefined;
  const step: WorkoutStep = { kind: 'step', sport: 'bike', role: 'run', zone: 'pEndurance', label: 'Easy ride', duration: kmDur(d), estPace: 3600 / rideSpeed };
  if (w) step.power = powerTarget(w);
  return { type: 'bike', title: 'Easy ride', subtitle: w ? `${d} km at ${w} W` : `${d} km, easy effort`, blocks: [step] };
}

type RideKind = 'sweetSpot' | 'threshold' | 'vo2' | 'tempo' | 'racePower';

const RIDE_SETS: Record<RideKind, { zone: BikeZone; title: string; sets: [number, number][]; rec: number; share: number; minKm: number }> = {
  sweetSpot: { zone: 'pSweetSpot', title: 'Sweet spot', sets: [[3, 6], [3, 8], [4, 8], [3, 12]], rec: 3, share: 0.18, minKm: 12 },
  threshold: { zone: 'pThreshold', title: 'Threshold', sets: [[4, 4], [4, 5], [5, 5], [4, 8]], rec: 3, share: 0.12, minKm: 10 },
  vo2: { zone: 'pVo2', title: 'VO₂ max', sets: [[5, 1.5], [6, 2], [6, 2.5], [8, 2]], rec: 2, share: 0.07, minKm: 6 },
  tempo: { zone: 'pTempo', title: 'Tempo ride', sets: [[2, 10], [2, 12], [3, 10], [2, 20]], rec: 3, share: 0.22, minKm: 15 },
  racePower: { zone: 'pRace', title: 'Race-power ride', sets: [[2, 10], [2, 15], [3, 15], [2, 25]], rec: 3, share: 0.3, minKm: 20 },
};

/** Which interval ride, by phase; `n` rotates within the phase. */
export function rideKind(phase: Phase, n: number): RideKind {
  const list: RideKind[] =
    phase === 'base' ? ['sweetSpot', 'tempo'] : phase === 'build' ? ['threshold', 'sweetSpot', 'vo2'] : ['racePower', 'threshold'];
  return list[n % list.length];
}

/** Interval ride: warm-up, reps with easy spinning between, cool-down. Sized to the week's bike km. */
export function intervalRide(ctx: TriCtx, kind: RideKind, size: number): BuiltSession {
  const def = RIDE_SETS[kind];
  const warm = ctx.bikeWeekKm < 100 ? 8 : 10;
  const cool = 5;
  const cap = Math.max(def.minKm, ctx.bikeWeekKm * def.share * (ctx.level === 'beginner' ? 0.8 : ctx.level === 'proPlus' ? 1.25 : 1));
  let s = clamp(size, 0, def.sets.length - 1);
  let [count, len] = def.sets[s];
  const total = (c: number, l: number) => warm + cool + c * l + (c - 1) * def.rec;
  while (s > 0 && (count * len > cap * 1.05 || total(count, len) > ctx.maxRideKm)) [count, len] = def.sets[--s];
  while (count > 2 && (count * len > cap * 1.05 || total(count, len) > ctx.maxRideKm)) count--;
  const w = wattsFor(ctx, def.zone);
  const work = bikeStep(ctx, 'work', def.zone, len, def.title);
  const spin = bikeStep(ctx, 'recover', 'pRecovery', def.rec, 'Easy spin');
  return {
    type: 'bike',
    title: def.title,
    subtitle: `${count} × ${formatKm(len)} at ${w} W`,
    blocks: [
      bikeStep(ctx, 'warmup', 'pEndurance', warm, 'Warm up'),
      { kind: 'repeat', count, steps: [work, spin] },
      bikeStep(ctx, 'cooldown', 'pRecovery', cool, 'Cool down'),
    ],
  };
}

/**
 * The long ride, built from blocks like the long runs:
 *  - base and lighter weeks: endurance, every other week with tempo blocks;
 *  - build and peak: blocks at race power with 5 km of endurance between.
 */
export function longRide(ctx: TriCtx, km: number, n: number): BuiltSession {
  const d = Math.max(20, Math.round(Math.min(km, ctx.maxRideKm) / 5) * 5);
  const title = `${nb(formatKm(d))} long ride`;
  const gentle = ctx.phase === 'base' || ctx.phase === 'taper' || ctx.cutback;
  if (gentle && n % 2 === 0) {
    return { type: 'bike', title, subtitle: `Steady at ${wattsFor(ctx, 'pEndurance')} W`, blocks: [bikeStep(ctx, 'run', 'pEndurance', d, 'Endurance')] };
  }
  const zone: BikeZone = gentle ? 'pTempo' : 'pRace';
  const blockKm = Math.max(5, Math.round((d * (gentle ? 0.12 : 0.17)) / 5) * 5);
  const count = clamp(Math.floor((d * (gentle ? 0.3 : 0.5)) / blockKm), 1, 4);
  const gap = 5;
  const start = Math.max(10, d - count * blockKm - (count - 1) * gap - 10);
  const end = d - start - count * blockKm - (count - 1) * gap;
  const blocks: WorkoutBlock[] = [bikeStep(ctx, 'run', 'pEndurance', start, 'Endurance')];
  for (let i = 0; i < count; i++) {
    if (i > 0) blocks.push(bikeStep(ctx, 'run', 'pEndurance', gap, 'Endurance'));
    blocks.push(bikeStep(ctx, 'work', zone, blockKm, ZONE_LABEL[zone]));
  }
  if (end > 0) blocks.push(bikeStep(ctx, 'run', 'pEndurance', end, 'Endurance'));
  return {
    type: 'bike',
    title,
    subtitle: `${count > 1 ? `${count} × ` : ''}${formatKm(blockKm)} at ${zone === 'pRace' ? 'race power' : 'tempo'} (${wattsFor(ctx, zone)} W)`,
    blocks,
  };
}

// ---------------------------------------------------------------------------
// Run pace on race day and off the bike

/** Run pace in the race: half-marathon pace +6 % (70.3) or marathon pace +12 % (full), to 5 s. */
export function triRunPace(vdot: number, distance: TriDistance): number {
  return distance === 'im703' ? round5(racePace(vdot, 'half') * 1.06) : round5(racePace(vdot, 'marathon') * 1.12);
}

function runOffBike(ctx: TriCtx, km: number, label = 'Run off the bike'): WorkoutStep {
  const t = triRunPace(ctx.vdot, ctx.distance);
  return { kind: 'step', sport: 'run', role: 'work', zone: 'marathon', label, duration: kmDur(km), pace: { target: t, fast: t - 5, slow: t + 5 } };
}

/** Brick: a ride straight into a run at race pace. */
export function brickSession(ctx: TriCtx, ride: BuiltSession, runKm: number): BuiltSession {
  const k = Math.max(2, roundHalf(Math.min(runKm, ctx.maxRunKm)));
  const rideKm = ride.blocks.reduce((a, b) => a + (b.kind === 'step' && b.duration.kind === 'distance' ? b.duration.meters : 0), 0) / 1000;
  return {
    type: 'brick',
    title: `${nb(formatKm(rideKm))} ride + ${nb(formatKm(k))} run`,
    subtitle: `${ride.subtitle}, then run at ${formatPace(triRunPace(ctx.vdot, ctx.distance))} /km`,
    blocks: [...ride.blocks, runOffBike(ctx, k)],
  };
}

/** Short run off the bike for bricks, by phase. */
export function brickRunKm(distance: TriDistance, phase: Phase): number {
  const base = distance === 'im703' ? { base: 3, build: 5, peak: 8, taper: 3 } : { base: 4, build: 6, peak: 10, taper: 4 };
  return base[phase];
}

// ---------------------------------------------------------------------------
// Race week and race day

/** Race-week opener: short ride with a few race-power efforts and a short run off the bike. */
export function openerBrick(ctx: TriCtx): BuiltSession {
  const ride: BuiltSession = {
    type: 'bike',
    title: 'Opener',
    subtitle: `3 × 2 km at race power (${wattsFor(ctx, 'pRace')} W)`,
    blocks: [
      bikeStep(ctx, 'warmup', 'pEndurance', 8, 'Warm up'),
      { kind: 'repeat', count: 3, steps: [bikeStep(ctx, 'work', 'pRace', 2, 'Race power'), bikeStep(ctx, 'recover', 'pRecovery', 2, 'Easy spin')] },
      bikeStep(ctx, 'cooldown', 'pRecovery', 4, 'Cool down'),
    ],
  };
  return brickSession(ctx, ride, 2);
}

export function openerSwim(ctx: TriCtx): BuiltSession {
  return {
    type: 'swim',
    title: 'Opener swim',
    subtitle: `4 × 100 m at race pace`,
    blocks: [
      swimStep(ctx, 'warmup', 'sEasy', 400, 'Warm up'),
      { kind: 'repeat', count: 4, steps: [swimStep(ctx, 'work', 'sRace', 100, 'Race pace'), restStep(20)] },
      swimStep(ctx, 'cooldown', 'sEasy', 200, 'Cool down'),
    ],
  };
}

export interface TriLegs {
  swim: number;
  t1: number;
  bike: number;
  t2: number;
  run: number;
  total: number;
}

/** Estimated race: swim at race pace, bike at race power, run at race pace, plus transitions. */
export function triEstimate(ctx: Pick<TriCtx, 'vdot' | 'distance' | 'ftp' | 'rideSpeed' | 'css'>): TriLegs {
  const swim = (SWIM_M[ctx.distance] / 100) * swimPaceFor(ctx, 'sRace');
  const bike = (BIKE_KM[ctx.distance] / bikeSpeedAt(ctx, wattsFor(ctx, 'pRace'))) * 3600;
  const run = RUN_KM[ctx.distance] * triRunPace(ctx.vdot, ctx.distance);
  const t1 = T1[ctx.distance];
  const t2 = T2[ctx.distance];
  return { swim, t1, bike, t2, run, total: swim + t1 + bike + t2 + run };
}

export function triRaceDay(ctx: TriCtx, name: string | undefined, targetText: string): BuiltSession {
  const d = ctx.distance;
  return {
    type: 'race',
    title: name || TRI_LABEL[d],
    subtitle: `${formatMeters(SWIM_M[d])} swim · ${BIKE_KM[d]} km bike · ${RUN_KM[d]} km run · target ${targetText}`,
    blocks: [
      swimStep(ctx, 'work', 'sRace', SWIM_M[d], 'Swim'),
      restStep(T1[d], 'Transition 1', 'bike'),
      bikeStep(ctx, 'work', 'pRace', BIKE_KM[d], 'Bike'),
      restStep(T2[d], 'Transition 2', 'run'),
      runOffBike(ctx, RUN_KM[d], 'Run'),
    ],
  };
}

// ---------------------------------------------------------------------------
// Indoor trainer version

/** The same session for a smart trainer: each bike distance becomes minutes at the expected speed. */
export function indoorVersion(blocks: WorkoutBlock[]): WorkoutBlock[] {
  const conv = (s: WorkoutStep): WorkoutStep =>
    s.sport === 'bike' && s.duration.kind === 'distance' && s.estPace
      ? { ...s, duration: { kind: 'time', seconds: Math.max(60, Math.round(((s.duration.meters / 1000) * s.estPace) / 60) * 60) } }
      : s;
  return blocks.map((b) => (b.kind === 'step' ? conv(b) : { ...b, steps: b.steps.map(conv) }));
}

export const hasBike = (blocks: WorkoutBlock[]) => blocks.some((b) => (b.kind === 'step' ? b.sport === 'bike' : b.steps.some((s) => s.sport === 'bike')));

export type { BikeZone, SwimZone, Zone };
