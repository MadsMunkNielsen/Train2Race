import { addDays, diffDays, startOfWeek, weekdayOf } from './dates';
import { formatClock } from './format';
import { clamp, estimateVdot } from './paces';
import {
  CUTBACK_EVERY,
  CUTBACK_FACTOR,
  GAIN_FACTOR,
  LEVEL,
  MAX_WEEKS,
  RAMP,
  applyMoves,
  phaseSplit,
  weeksUntil,
  planProgress,
} from './planGenerator';
import type { GenerateOptions } from './planGenerator';
import { isAdjacent } from './schedule';
import {
  TRI_LABEL,
  brickRunKm,
  brickSession,
  cssFrom,
  enduranceRide,
  intervalRide,
  longRide,
  openerBrick,
  openerSwim,
  rideKind,
  swimSession,
  triEstimate,
  triRaceDay,
} from './triSessions';
import type { SwimKind, TriCtx, TriLegs } from './triSessions';
import type {
  GoalDistance,
  ISODate,
  Level,
  Phase,
  PlanWeek,
  PlannedWorkout,
  Sport,
  TrainingPlan,
  TriDistance,
  UserProfile,
  Weekday,
} from './types';
import { easyRun, estimateBlocks, intervalSession, longRun, roundHalf, tempoFamilySession } from './workouts';
import type { BuildCtx, BuiltSession } from './workouts';

// Ironman 70.3 and full Ironman plans, in the same shape as the running plans:
// phases, a lighter week every 3–4 weeks, a taper, and the 10 %-per-90-days rule
// for the longest ride, run and swim.

export const TRI_MIN_WEEKS: Record<TriDistance, number> = { im703: 8, im: 12 };
export const TRI_DEFAULT_WEEKS: Record<TriDistance, number> = { im703: 16, im: 24 };
/** Ironman athletes often start a year out; a race further away starts its plan this many weeks before. */
export const TRI_MAX_WEEKS = 52;
/** Run leg used for run paces: half marathon (70.3) or marathon (full). */
export const TRI_RUN_GOAL: Record<TriDistance, GoalDistance> = { im703: 'half', im: 'marathon' };

const LEVEL_IDX: Record<Level, number> = { beginner: 0, intermediate: 1, pro: 2, proPlus: 3 };

/** Where each level peaks: weekly volume and the longest session, per distance. */
const PEAK: Record<
  TriDistance,
  { swimM: number[]; bikeKm: number[]; runKm: number[]; longRideKm: number[]; longRunKm: number[]; longSwimM: number[] }
> = {
  im703: {
    swimM: [6000, 8000, 10000, 12000],
    bikeKm: [150, 200, 240, 280],
    runKm: [25, 32, 40, 48],
    longRideKm: [80, 90, 100, 110],
    longRunKm: [16, 18, 19, 21],
    longSwimM: [2000, 2500, 3000, 3000],
  },
  im: {
    swimM: [8000, 10000, 12000, 14000],
    bikeKm: [220, 270, 320, 380],
    runKm: [30, 38, 46, 55],
    longRideKm: [140, 160, 170, 180],
    longRunKm: [24, 26, 28, 30],
    longSwimM: [3000, 3500, 4000, 4000],
  },
};

/** Weekly volume a week of each sport is scaled by in the taper (last weeks, race week included). */
const TAPER: Record<TriDistance, number[]> = { im703: [0.7, 0.45], im: [0.8, 0.6, 0.4] };

/**
 * Longest single session allowed on a date: +10 % per period from the longest of the last 90 days.
 * Runs use 90-day periods (the running rule); rides and swims, which are low-impact, use 14 days.
 */
export function growthCap(longest: number, minimum: number, startDate: ISODate, date: ISODate, periodDays = 90): number {
  const periods = Math.floor(Math.max(0, diffDays(startDate, date)) / periodDays) + 1;
  return Math.floor(Math.max(minimum, longest) * 1.1 ** periods * 10) / 10;
}
export const RIDE_SWIM_PERIOD_DAYS = 14;

export function validateTriProfile(p: UserProfile): string[] {
  const errors: string[] = [];
  const t = p.tri;
  if (!t) return ['Missing Ironman details.'];
  if (diffDays(p.startDate, p.raceDate) < 21) errors.push('Pick a race date at least 3 weeks away.');
  if (!p.availableDays.length) errors.push('Pick at least one training day.');
  const sessions = t.swimsPerWeek + t.bikesPerWeek + p.runsPerWeek;
  const slots = p.availableDays.length + p.doubleDays.filter((d) => p.availableDays.includes(d)).length;
  if (sessions > slots) errors.push(`${sessions} sessions need ${sessions - p.availableDays.length} double days with these training days.`);
  if (!(t.ftp >= 60 && t.ftp <= 600)) errors.push('Enter an FTP between 60 and 600 W.');
  if (!(t.rideSpeed >= 12 && t.rideSpeed <= 50)) errors.push('Enter a ride speed between 12 and 50 km/h.');
  if (!(t.swimPace >= 60 && t.swimPace <= 300)) errors.push('Enter a swim pace between 1:00 and 5:00 per 100 m.');
  return errors;
}

/** How many double days a set of sessions needs on these training days. */
export function doubleDaysNeeded(sessions: number, trainingDays: number): number {
  return Math.max(0, sessions - trainingDays);
}

// ---------------------------------------------------------------------------

interface Session {
  sport: Sport;
  /** For the scheduler: long sessions and intervals are hard. */
  hard: boolean;
  /** Fixed weekday (long ride, long run). */
  day?: Weekday;
  build: (ctx: TriCtx) => BuiltSession;
  isKey: boolean;
  /** Lower = placed first, and kept when slots run out. */
  priority: number;
}

type Built = { date: ISODate; s: BuiltSession; isKey: boolean; vdot: number; slot?: 'am' | 'pm'; sport: Sport };

const SPORT_ORDER: Record<Sport, number> = { swim: 0, bike: 1, run: 2, gym: 3 };

/**
 * Cost of a whole week's placement: two sessions of one sport on a day, two hard sessions on
 * a day, hard days back to back, a second session where a free day exists, or a session moved
 * off its fixed day.
 */
function weekCost(slots: Map<ISODate, Session[]>): number {
  let cost = 0;
  const dates = [...slots.keys()];
  const hard = (d: ISODate) => slots.get(d)!.some((x) => x.hard);
  for (const date of dates) {
    const list = slots.get(date)!;
    if (list.length > 1) cost += 5;
    for (let i = 0; i < list.length; i++) {
      if (list[i].day !== undefined && list[i].day !== weekdayOf(date)) cost += 100;
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].sport === list[j].sport) cost += 8;
        if (list[i].hard && list[j].hard) cost += 20;
      }
    }
  }
  for (const a of dates) for (const b of dates) if (a < b && isAdjacent(weekdayOf(a), weekdayOf(b)) && hard(a) && hard(b)) cost += 6;
  return cost;
}

/** Improves a greedy placement by swapping two sessions, or moving one to a free slot, while that lowers the week's cost. */
function improveSlots(slots: Map<ISODate, Session[]>, cap: (date: ISODate) => number) {
  const dates = [...slots.keys()];
  let current = weekCost(slots);
  for (let round = 0; round < 20; round++) {
    let better = false;
    for (const a of dates) {
      for (const b of dates) {
        if (a === b) continue;
        const la = slots.get(a)!;
        const lb = slots.get(b)!;
        // swaps
        for (let i = 0; i < la.length; i++) {
          for (let j = 0; j < lb.length; j++) {
            [la[i], lb[j]] = [lb[j], la[i]];
            const c = weekCost(slots);
            if (c < current - 1e-9) {
              current = c;
              better = true;
            } else [la[i], lb[j]] = [lb[j], la[i]];
          }
        }
        // moves into a free slot
        if (lb.length < cap(b)) {
          for (let i = 0; i < la.length; i++) {
            const [x] = la.splice(i, 1);
            lb.push(x);
            const c = weekCost(slots);
            if (c < current - 1e-9) {
              current = c;
              better = true;
              break;
            }
            lb.pop();
            la.splice(i, 0, x);
          }
        }
      }
    }
    if (!better) break;
  }
}

export function generateTriPlan(profile: UserProfile, opts: GenerateOptions = {}): TrainingPlan {
  const t = profile.tri!;
  const d = t.distance;
  const adjustments = opts.adjustments ?? [];
  const level = profile.level ?? 'intermediate';
  const L = LEVEL[level];
  const li = LEVEL_IDX[level];
  const risk = profile.injuryRisk;
  const goal = TRI_RUN_GOAL[d];
  const raceDate = profile.raceDate;
  const S = clamp(Math.round(t.swimsPerWeek), 1, 5);
  const B = clamp(Math.round(t.bikesPerWeek), 1, 5);
  const R = clamp(Math.round(profile.runsPerWeek), 1, 6);

  let firstMonday = startOfWeek(profile.startDate);
  let planStart = profile.startDate;
  let N = Math.max(2, weeksUntil(profile.startDate, raceDate));
  if (N > TRI_MAX_WEEKS) {
    N = TRI_MAX_WEEKS;
    firstMonday = addDays(startOfWeek(raceDate), -7 * (TRI_MAX_WEEKS - 1));
    planStart = firstMonday;
  }
  const raceWindowStart = addDays(raceDate, -6);
  const taper = TAPER[d].slice(-Math.max(1, N - 1));
  const T = N - taper.length;
  const phases = phaseSplit(Math.max(1, T));
  const baseVdot = estimateVdot(profile.raceResults, goal);
  const vdotGain = Math.round(clamp(T * 0.12 * L.gain, 0, 2.5) * GAIN_FACTOR[risk] * 10) / 10;
  const css = cssFrom(t.swimPace);

  // ---- Weekly volume per sport ------------------------------------------------
  const ramp = Math.max(0.03, RAMP[risk] + L.ramp);
  const cycle = CUTBACK_EVERY[risk];
  const cbf = CUTBACK_FACTOR[risk];
  const riskF = risk === 'high' ? 0.9 : 1;
  // Plans longer than a running plan can be (up to a year) grow only as fast as they must to reach
  // the peak by the end of build, instead of reaching it within weeks and holding it for months.
  const buildEnd = phases.filter((p) => p !== 'peak').length;
  const growthWeeks = Math.max(1, buildEnd - 1 - Math.floor(buildEnd / cycle));
  const series = (start: number, peak: number) => {
    const r = N > MAX_WEEKS ? Math.min(ramp, (peak / start) ** (1 / growthWeeks) - 1) : ramp;
    const out: { v: number; cutback: boolean }[] = [];
    let last = start;
    for (let w = 1; w <= T; w++) {
      const cutback = w > 1 && w < T && w % cycle === 0;
      let v: number;
      if (w === 1) v = start;
      else if (cutback) v = last * cbf;
      else {
        v = Math.min(peak, last * (1 + r));
        last = v;
      }
      out.push({ v, cutback });
    }
    for (const f of taper) out.push({ v: last * f, cutback: false });
    return out;
  };
  const P = PEAK[d];
  const swimStart = Math.max(t.swimWeeklyM, S * 800);
  const bikeStart = Math.max(t.bikeWeeklyKm, B * 20);
  const runStart = Math.max(profile.currentWeeklyKm, R * 4);
  const swimW = series(swimStart, Math.max(swimStart, Math.min(P.swimM[li] * riskF, swimStart * 2.2)));
  const bikeW = series(bikeStart, Math.max(bikeStart, Math.min(P.bikeKm[li] * riskF, bikeStart * 2.5)));
  const runW = series(runStart, Math.max(runStart, Math.min(P.runKm[li] * riskF, runStart * 2)));

  // Long sessions build from what the athlete has done towards the level's peak.
  const longFloor = (startV: number, peakV: number, w: number, cutback: boolean, phase: Phase) => {
    if (phase === 'taper') return startV + (peakV - startV) * taper[w - T - 1] * 0.9;
    const progress = T > 1 ? (w - 1) / (T - 1) : 1;
    return (startV + (peakV - startV) * progress) * (cutback ? cbf : 1);
  };
  const rideStart = Math.min(t.longestRideKm, bikeStart * 0.5);
  const runLongStart = Math.min(profile.longestRunKm, runStart * 0.35);
  const swimLongStart = Math.min(t.longestSwimM, swimStart * 0.4);

  // ---- Days and slots ----------------------------------------------------------
  const days = [...new Set(profile.availableDays)].sort((a, b) => a - b) as Weekday[];
  const doubles = new Set(profile.doubleDays.filter((x) => days.includes(x)));
  const longRideDay = days.includes(t.longRideDay) ? t.longRideDay : days[days.length - 1];
  let longRunDay = days.includes(profile.longRunDay) ? profile.longRunDay : days[0];
  if (longRunDay === longRideDay) longRunDay = days.find((x) => x !== longRideDay) ?? longRunDay;

  const built: Built[] = [];
  const counters = { ride: 0, run: 0, swim: 0, long: 0, longRide: 0 };
  const inTraining = (date: ISODate) => date >= planStart && date < raceWindowStart;
  const vdotOn = (date: ISODate, w: number) => {
    const phase = w <= T ? phases[w - 1] : 'taper';
    const progress = phase === 'taper' ? 1 : T > 1 ? Math.min(1, (w - 1) / (T - 1)) : 1;
    return (
      baseVdot +
      vdotGain * progress +
      adjustments.filter((a) => a.kind === 'pace' && a.fromDate <= date).reduce((s, a) => s + (a.kind === 'pace' ? a.vdotDelta : 0), 0)
    );
  };
  // Accepted "lighten the next two weeks" suggestions scale every sport.
  const volumeOn = (date: ISODate) =>
    adjustments
      .filter((a) => a.kind === 'volume' && a.fromDate <= date && date <= a.toDate)
      .reduce((f, a) => f * (a.kind === 'volume' ? a.factor : 1), 1);
  const ctxFor = (date: ISODate, w: number): TriCtx => {
    const phase: Phase = w <= T ? phases[w - 1] : 'taper';
    const vol = volumeOn(date);
    return {
      vdot: vdotOn(date, w),
      goal,
      distance: d,
      level,
      phase,
      cutback: swimW[w - 1].cutback,
      ftp: t.ftp,
      rideSpeed: t.rideSpeed,
      css,
      bikeWeekKm: bikeW[w - 1].v * vol,
      swimWeekM: swimW[w - 1].v * vol,
      runWeekKm: runW[w - 1].v * vol,
      maxRideKm: growthCap(t.longestRideKm, 20, profile.startDate, date, RIDE_SWIM_PERIOD_DAYS),
      maxSwimM: Math.round(growthCap(t.longestSwimM, 1000, profile.startDate, date, RIDE_SWIM_PERIOD_DAYS)),
      maxRunKm: growthCap(profile.longestRunKm, 5, profile.startDate, date),
    };
  };
  const runCtx = (c: TriCtx): BuildCtx => ({ vdot: c.vdot, goal, weekKm: c.runWeekKm, capScale: L.capScale * 0.85, maxKm: c.maxRunKm });

  for (let w = 1; w <= N; w++) {
    const monday = addDays(firstMonday, 7 * (w - 1));
    const phase: Phase = w <= T ? phases[w - 1] : 'taper';
    const cutback = swimW[w - 1].cutback;
    const sessions: Session[] = [];

    // Bricks: every week in build and peak, every other week in base, never in lighter weeks.
    const brickWeek = !cutback && phase !== 'taper' && (phase !== 'base' || w % 2 === 0) && R >= 2;

    // -- Bike
    const longRideKm = (c: TriCtx) =>
      Math.min(c.maxRideKm, Math.max(c.bikeWeekKm * (B <= 2 ? 0.55 : B === 3 ? 0.45 : 0.4), longFloor(rideStart, P.longRideKm[li], w, cutback, phase)));
    const nLongRide = counters.longRide;
    sessions.push({
      sport: 'bike',
      hard: true,
      day: longRideDay,
      isKey: false,
      priority: 0,
      build: (c) => {
        const ride = longRide(c, longRideKm(c), nLongRide);
        return brickWeek ? brickSession(c, ride, brickRunKm(d, phase)) : ride;
      },
    });
    const rideQ = B >= 2 ? (B >= 4 && li >= 2 && phase !== 'base' ? 2 : 1) : 0;
    const qualityKm: number[] = [];
    for (let i = 0; i < rideQ; i++) {
      const n = counters.ride + i;
      const size = clamp(Math.floor(w / 4) + (li >= 2 ? 1 : 0) - (cutback ? 1 : 0), 0, 3);
      sessions.push({ sport: 'bike', hard: true, isKey: true, priority: 2, build: (c) => {
        const s = intervalRide(c, rideKind(phase, n), size);
        qualityKm.push(estimateBlocks(s.blocks, c.vdot).km);
        return s;
      } });
    }
    const easyRides = B - 1 - rideQ;
    for (let i = 0; i < easyRides; i++) {
      sessions.push({ sport: 'bike', hard: false, isKey: false, priority: 5, build: (c) => {
        const rest = c.bikeWeekKm - longRideKm(c) - qualityKm.reduce((a, b) => a + b, 0);
        return enduranceRide(c, clamp(rest / easyRides, 20, Math.max(20, longRideKm(c) * 0.8)));
      } });
    }

    // -- Run
    const longRunKm = (c: TriCtx) =>
      Math.min(c.maxRunKm, Math.max(c.runWeekKm * (R <= 2 ? 0.5 : R === 3 ? 0.4 : 0.33), longFloor(runLongStart, P.longRunKm[li], w, cutback, phase)));
    const nLong = counters.long;
    sessions.push({ sport: 'run', hard: true, day: longRunDay, isKey: false, priority: 1, build: (c) => {
      const km = Math.max(5, Math.floor(longRunKm(c) * 2) / 2);
      // Ironman long runs stay steady; 70.3 long runs move to marathon-pace blocks in build and peak.
      return longRun(runCtx(c), km, { n: nLong, phase: d === 'im' ? 'base' : phase, cutback });
    } });
    const runQ = R >= 3 || (R === 2 && li >= 1) ? 1 : 0;
    const runQKm: number[] = [];
    if (runQ) {
      const n = counters.run;
      const size = clamp(Math.floor(w / 5) - (cutback ? 1 : 0), 0, 3);
      sessions.push({ sport: 'run', hard: true, isKey: true, priority: 3, build: (c) => {
        const s = d === 'im703' && phase === 'build' && n % 2 === 1 ? intervalSession(runCtx(c), n, size) : tempoFamilySession(runCtx(c), n, size);
        runQKm.push(estimateBlocks(s.blocks, c.vdot).km);
        return s;
      } });
    }
    // The brick's run replaces one easy run when there are enough runs.
    const easyRuns = Math.max(0, R - 1 - runQ - (brickWeek && R >= 3 ? 1 : 0));
    for (let i = 0; i < easyRuns; i++) {
      sessions.push({ sport: 'run', hard: false, isKey: false, priority: 6, build: (c) => {
        const brick = brickWeek ? brickRunKm(d, phase) : 0;
        const rest = c.runWeekKm - longRunKm(c) - runQKm.reduce((a, b) => a + b, 0) - brick;
        return easyRun(runCtx(c), clamp(roundHalf(rest / easyRuns), 4, Math.max(4, longRunKm(c) * 0.75)), false);
      } });
    }

    // -- Swim
    const kinds: SwimKind[] =
      S === 1 ? [w % 2 ? 'css' : 'endurance']
      : S === 2 ? ['css', phase === 'base' ? 'endurance' : 'long']
      : S === 3 ? ['css', 'endurance', 'long']
      : S === 4 ? ['css', 'speed', 'endurance', 'long']
      : ['css', 'speed', 'endurance', 'css', 'long'];
    const longSwimM = (c: TriCtx) =>
      Math.min(c.maxSwimM, Math.max(c.swimWeekM / S * 1.3, longFloor(swimLongStart, P.longSwimM[li], w, cutback, phase)));
    const nSwim = counters.swim;
    kinds.forEach((k, i) => {
      sessions.push({ sport: 'swim', hard: false, isKey: k === 'css', priority: k === 'css' ? 4 : 7 + i, build: (c) => {
        const hasLong = kinds.includes('long');
        const longM = hasLong ? longSwimM(c) : 0;
        const per = hasLong ? (c.swimWeekM - longM) / Math.max(1, S - 1) : c.swimWeekM / S;
        return swimSession(c, k, k === 'long' ? longM : per, nSwim + i);
      } });
    });

    // ---- Place sessions in slots (AM, and PM on double days) ----------------------
    const weekDays = days.map((x) => addDays(monday, x)).filter((date) => date >= planStart && date < raceDate);
    if (w === N || !weekDays.length) {
      // Race week is built below.
    } else {
      const slots = new Map<ISODate, Session[]>();
      for (const date of weekDays) slots.set(date, []);
      const cap = (date: ISODate) => (doubles.has(weekdayOf(date)) ? 2 : 1);
      const hardOn = (date: ISODate) => (slots.get(date) ?? []).some((s) => s.hard);
      const ordered = [...sessions].sort((a, b) => a.priority - b.priority);
      for (const s of ordered) {
        let best: ISODate | undefined;
        let bestCost = Infinity;
        for (const date of weekDays) {
          const here = slots.get(date)!;
          if (here.length >= cap(date)) continue;
          if (s.day !== undefined && weekdayOf(date) !== s.day && weekDays.some((x) => weekdayOf(x) === s.day && slots.get(x)!.length < cap(x))) continue;
          let cost = here.length * 3 + weekdayOf(date) * 0.01;
          if (here.some((x) => x.sport === s.sport)) cost += 8;
          if (s.hard && hardOn(date)) cost += 20;
          if (s.hard) {
            for (const other of weekDays) if (other !== date && isAdjacent(weekdayOf(other), weekdayOf(date)) && hardOn(other)) cost += 6;
          }
          if (here.length === 1) cost += 2; // prefer a free day before a second session
          if (cost < bestCost) {
            bestCost = cost;
            best = date;
          }
        }
        if (best) slots.get(best)!.push(s);
      }
      improveSlots(slots, cap);

      // Build in priority order (quality before the easy sessions that fill the rest of the week),
      // then label morning and evening: long ride or brick first, then swim, bike, run.
      const dateOf = new Map<Session, ISODate>();
      for (const [date, list] of slots) for (const x of list) dateOf.set(x, date);
      const made = new Map<Session, Built>();
      for (const x of ordered) {
        const date = dateOf.get(x);
        if (!date) continue;
        const c = ctxFor(date, w);
        made.set(x, { date, s: x.build(c), isKey: x.isKey, vdot: c.vdot, sport: x.sport });
      }
      const first = (x: Session) => (x.day === longRideDay && x.sport === 'bike' ? -1 : SPORT_ORDER[x.sport]);
      for (const [, list] of slots) {
        const sorted = [...list].sort((a, b) => first(a) - first(b));
        sorted.forEach((x, i) => {
          const b = made.get(x)!;
          if (sorted.length > 1) b.slot = i === 0 ? 'am' : 'pm';
          if (inTraining(b.date)) built.push(b);
        });
      }
    }
    if (w < N) {
      counters.ride += rideQ;
      counters.run += runQ;
      counters.swim += S;
      counters.long += 1;
      counters.longRide += 1;
    }
  }

  // ---- Race week: short openers, then the race -----------------------------------
  const windowDays = Array.from({ length: 6 }, (_, i) => addDays(raceWindowStart, i)).filter(
    (date) => date >= planStart && days.includes(weekdayOf(date)),
  );
  for (const date of windowDays) {
    const c = ctxFor(date, N);
    const before = diffDays(date, raceDate);
    let s: BuiltSession;
    if (before === 1) s = openerSwim(c);
    else if (before === 2) s = openerBrick(c);
    else if (before === 3) s = easyRun(runCtx(c), 5, true);
    else if (before === 4) s = openerSwim(c);
    else if (before === 5) s = enduranceRide(c, Math.min(40, c.bikeWeekKm * 0.3));
    else s = easyRun(runCtx(c), 6, false);
    built.push({ date, s, isKey: before === 2, vdot: c.vdot, sport: s.type === 'swim' ? 'swim' : s.type === 'bike' ? 'bike' : 'run' });
  }
  const raceCtx = ctxFor(raceDate, N);
  // The race target uses the fitness the plan builds to, like the estimate in the Plan tab.
  const gains = triGainsFor(level, T);
  const est = triEstimate({
    ...raceCtx,
    rideSpeed: raceCtx.rideSpeed * Math.cbrt(1 + gains.ftp),
    css: raceCtx.css * (1 - gains.swim),
  });
  built.push({ date: raceDate, s: triRaceDay(raceCtx, profile.eventName, formatClock(Math.round(est.total))), isKey: true, vdot: raceCtx.vdot, sport: 'run' });

  // ---- Materialise -----------------------------------------------------------------
  const weekOf = (date: ISODate) => diffDays(firstMonday, startOfWeek(date)) / 7 + 1;
  let workouts: PlannedWorkout[] = built
    .sort((a, b) => (a.date === b.date ? (a.slot === 'pm' ? 1 : -1) : a.date < b.date ? -1 : 1))
    .map((b) => {
      const e = estimateBlocks(b.s.blocks, b.vdot);
      const wk = weekOf(b.date);
      const wo: PlannedWorkout = {
        id: b.slot === 'pm' ? `w-${b.date}-pm` : `w-${b.date}`,
        date: b.date,
        week: wk,
        phase: wk <= T ? phases[wk - 1] : 'taper',
        type: b.s.type,
        title: b.s.title,
        subtitle: b.s.subtitle,
        blocks: b.s.blocks,
        distanceKm: Math.round(e.km * 10) / 10,
        durationMin: Math.round(e.sec / 60),
        isKey: b.isKey,
      };
      if (b.slot) wo.slot = b.slot;
      return wo;
    });
  const moves = opts.moves ?? {};
  workouts = applyMoves(workouts, moves, raceDate);

  const weeks: PlanWeek[] = Array.from({ length: N }, (_, i) => {
    const w = i + 1;
    const list = workouts.filter((x) => x.week === w);
    return {
      week: w,
      startDate: addDays(firstMonday, 7 * i),
      phase: w <= T ? phases[i] : 'taper',
      targetKm: Math.round(list.reduce((s, x) => s + x.distanceKm, 0)),
      cutback: swimW[i].cutback,
      hours: Math.round((list.reduce((s, x) => s + x.durationMin, 0) / 60) * 10) / 10,
    };
  });

  return {
    createdAt: opts.createdAt ?? new Date().toISOString(),
    profile: { ...profile, program: 'tri', goal, runsPerWeek: R, tri: { ...t, swimsPerWeek: S, bikesPerWeek: B } },
    startDate: planStart,
    baseVdot,
    vdotGain,
    raceDate,
    weeks,
    workouts,
    adjustments,
    moves,
    eased: [],
  };
}

/** Race-day estimate today and on race day (legs and total). */
// Projected bike and swim fitness by race day, like the run's VDOT gain: FTP up and swim pace
// down by a share that depends on level, in full for plans with 16 or more weeks before the taper.
const FTP_GAIN: Record<Level, number> = { beginner: 0.1, intermediate: 0.07, pro: 0.05, proPlus: 0.04 };
const SWIM_GAIN: Record<Level, number> = { beginner: 0.05, intermediate: 0.035, pro: 0.025, proPlus: 0.02 };

function triGainsFor(level: Level, buildWeeks: number): { ftp: number; swim: number } {
  const scale = Math.min(1, buildWeeks / 16);
  return { ftp: FTP_GAIN[level] * scale, swim: SWIM_GAIN[level] * scale };
}

/** Expected gains by race day: FTP (share up) and swim pace (share faster). */
export function triGains(plan: TrainingPlan): { ftp: number; swim: number } {
  return triGainsFor(plan.profile.level ?? 'intermediate', plan.weeks.filter((w) => w.phase !== 'taper').length);
}

export function triPredictions(plan: TrainingPlan, today: ISODate, vdotOnDate: (p: TrainingPlan, d: ISODate) => number): { now: TriLegs; raceDay: TriLegs } {
  const t = plan.profile.tri!;
  const from = today < plan.startDate ? plan.startDate : addDays(today, 1);
  const gains = triGains(plan);
  const on = (date: ISODate) => {
    const p = planProgress(plan, date);
    // A higher FTP means more watts at every share of it. The usual ride speed belongs to
    // endurance watts at the entered FTP, so the gain shows up as speed (∝ ∛power).
    return {
      distance: t.distance,
      ftp: t.ftp,
      rideSpeed: t.rideSpeed * Math.cbrt(1 + gains.ftp * p),
      css: cssFrom(t.swimPace) * (1 - gains.swim * p),
      vdot: vdotOnDate(plan, date),
    };
  };
  return {
    now: triEstimate(on(from > plan.raceDate ? plan.raceDate : from)),
    raceDay: triEstimate(on(plan.raceDate)),
  };
}

export const isTri = (p: Pick<TrainingPlan, 'profile'> | undefined) => p?.profile.program === 'tri';
export const triLabel = (p: TrainingPlan) => TRI_LABEL[p.profile.tri!.distance];
