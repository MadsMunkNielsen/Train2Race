import { addDays, startOfWeek, todayISO } from './dates';
import { formatKm, formatMeters, formatPace } from './format';
import { ZONE_LABEL, estimateVdot, round5, targetPace } from './paces';
import { POWER_SHARE, bikeSpeedAt, cssFrom, powerTarget, swimPaceFor } from './triSessions';
import type { CustomSession, ISODate, PlanWeek, PlannedWorkout, Sport, TrainingPlan, UserProfile, WorkoutBlock, WorkoutStep, WorkoutType, Zone } from './types';
import { estimateBlocks, flattenBlocks } from './workouts';

// Own programs: the athlete builds every session from templates and steps. The plan is made from
// those sessions the same way a generated plan is, so the watch, matching and the run card all work.

/** What an own program knows about the athlete. Everything but the ride speed can be missing. */
export interface OwnTargets {
  vdot?: number;
  ftp?: number;
  rideSpeed: number;
  css?: number;
}

/** VDOT used to estimate run times when no race time was given. */
const FALLBACK_VDOT = 40;
const FALLBACK_RIDE_SPEED = 25;

/** Targets for built sessions: from an own program's setup, or a generated plan's (Ironman or rides). */
export function ownTargets(p: UserProfile): OwnTargets {
  const swimPace = p.own?.swimPace ?? p.tri?.swimPace;
  return {
    vdot: p.raceResults.length ? estimateVdot(p.raceResults, p.goal) : undefined,
    ftp: p.own?.ftp ?? p.tri?.ftp ?? p.crossRides?.ftp,
    rideSpeed: p.own?.rideSpeed ?? p.tri?.rideSpeed ?? p.crossRides?.rideSpeed ?? FALLBACK_RIDE_SPEED,
    css: swimPace ? cssFrom(swimPace) : undefined,
  };
}

/** Sports that can be added: run always, bike when the program has rides, swim in Ironman programs. */
export function ownSports(p: UserProfile): Sport[] {
  if (p.program === 'tri') return ['swim', 'bike', 'run'];
  return p.own?.bike || p.crossRides ? ['run', 'bike'] : ['run'];
}

// ---------------------------------------------------------------------------
// Targets: named ones first (from the athlete's fitness), or typed in

export interface NamedTarget {
  zone: Zone;
  label: string;
  /** s/km for runs, watts for rides, s/100 m for swims. */
  value: number;
}

const RUN_ZONES: Zone[] = ['easy', 'steady', 'marathon', 'half', 'threshold', 'tenK', 'fiveK', 'interval', 'repetition'];
const BIKE_ZONES = ['pRecovery', 'pEndurance', 'pTempo', 'pSweetSpot', 'pThreshold', 'pVo2'] as const;
const SWIM_ZONES = ['sEasy', 'sSteady', 'sCss', 'sFast'] as const;

/** The named targets for a sport, or none when the setup left that fitness out. */
export function namedTargets(sport: Sport, t: OwnTargets): NamedTarget[] {
  if (sport === 'run') return t.vdot ? RUN_ZONES.map((z) => ({ zone: z, label: ZONE_LABEL[z], value: targetPace(z, t.vdot!)! })) : [];
  if (sport === 'bike') return t.ftp ? BIKE_ZONES.map((z) => ({ zone: z, label: ZONE_LABEL[z], value: round5(t.ftp! * POWER_SHARE[z]) })) : [];
  return t.css ? SWIM_ZONES.map((z) => ({ zone: z, label: ZONE_LABEL[z], value: swimPaceFor({ css: t.css!, distance: 'im703' }, z) })) : [];
}

export function targetText(sport: Sport, value: number): string {
  return sport === 'run' ? `${formatPace(value)} /km` : sport === 'bike' ? `${value} W` : `${formatPace(value)} /100 m`;
}

/** The step's target value (s/km, W or s/100 m), or undefined when it is done by feel. */
export function stepValue(s: WorkoutStep): number | undefined {
  return s.pace?.target ?? s.power?.target ?? s.swim?.target;
}

/** Sets a step's target. A value with no named zone keeps the step's zone (for its colour). */
export function withTarget(s: WorkoutStep, t: OwnTargets, value: number | undefined, zone: Zone = s.zone): WorkoutStep {
  const { pace: _p, power: _w, swim: _s, estPace: _e, ...rest } = s;
  const out: WorkoutStep = { ...rest, zone };
  const sport = s.sport ?? 'run';
  if (sport === 'bike') {
    if (value) out.power = powerTarget(value);
    out.estPace = 3600 / (value && t.ftp ? bikeSpeedAt({ ftp: t.ftp, rideSpeed: t.rideSpeed }, value) : t.rideSpeed);
  } else if (sport === 'swim') {
    if (value) out.swim = { target: value, fast: value - 3, slow: value + 3 };
    out.estPace = (value ?? (t.css ? t.css + 14 : 130)) * 10;
  } else if (value) {
    out.pace = { target: value, fast: value - 5, slow: value + 5 };
  }
  return out;
}

/** A new step at a named zone's target when the athlete's fitness is known, otherwise by feel. */
export function ownStep(sport: Sport, role: WorkoutStep['role'], zone: Zone, duration: WorkoutStep['duration'], t: OwnTargets, label?: string): WorkoutStep {
  const rest = zone === 'walk' || zone === 'rest' || zone === 'jog';
  const base: WorkoutStep = { kind: 'step', sport, role, zone, label: label ?? ZONE_LABEL[zone], duration };
  if (rest) return sport === 'run' ? base : { ...base, zone: 'rest', label: label ?? 'Rest' };
  return withTarget(base, t, namedTargets(sport, t).find((n) => n.zone === zone)?.value, zone);
}

// ---------------------------------------------------------------------------
// Templates: a ready-made session per type, with a suggested warm-up and cool-down

export interface Template {
  key: string;
  sport: Sport;
  type: WorkoutType;
  title: string;
  main: WorkoutBlock[];
  warmup?: WorkoutStep;
  cooldown?: WorkoutStep;
}

const km = (k: number) => ({ kind: 'distance' as const, meters: Math.round(k * 1000) });
const m = (x: number) => ({ kind: 'distance' as const, meters: x });
const sec = (s: number) => ({ kind: 'time' as const, seconds: s });

export function templates(sport: Sport, t: OwnTargets): Template[] {
  const S = (role: WorkoutStep['role'], zone: Zone, d: WorkoutStep['duration'], label?: string) => ownStep(sport, role, zone, d, t, label);
  if (sport === 'run') {
    const wu = S('warmup', 'easy', km(2), 'Warm-up');
    const cd = S('cooldown', 'easy', km(1), 'Cool-down');
    return [
      { key: 'easy', sport, type: 'easy', title: 'Easy run', main: [S('run', 'easy', km(8), 'Easy run')] },
      { key: 'long', sport, type: 'long', title: 'Long run', main: [S('run', 'easy', km(14), 'Long run')] },
      { key: 'tempo', sport, type: 'tempo', title: 'Tempo', warmup: wu, cooldown: cd, main: [S('work', 'threshold', km(5), 'Tempo')] },
      {
        key: 'intervals', sport, type: 'intervals', title: 'Intervals', warmup: wu, cooldown: cd,
        main: [{ kind: 'repeat', count: 6, steps: [S('work', 'interval', m(800), 'Interval'), S('recover', 'walk', sec(90), 'Walking rest')] }],
      },
      {
        key: 'fartlek', sport, type: 'fartlek', title: 'Fartlek', warmup: wu, cooldown: cd,
        main: [{ kind: 'repeat', count: 8, steps: [S('work', 'fiveK', sec(60), 'Fast'), S('recover', 'jog', sec(60), 'Easy jog')] }],
      },
      { key: 'recovery', sport, type: 'recovery', title: 'Recovery run', main: [S('run', 'recovery', km(5), 'Recovery run')] },
    ];
  }
  if (sport === 'bike') {
    const wu = S('warmup', 'pRecovery', sec(600), 'Warm-up');
    const cd = S('cooldown', 'pRecovery', sec(600), 'Cool-down');
    return [
      { key: 'endurance', sport, type: 'bike', title: 'Endurance ride', main: [S('run', 'pEndurance', km(40), 'Endurance')] },
      {
        key: 'bikeIntervals', sport, type: 'bike', title: 'Bike intervals', warmup: wu, cooldown: cd,
        main: [{ kind: 'repeat', count: 4, steps: [S('work', 'pThreshold', sec(480), 'Threshold'), S('recover', 'pRecovery', sec(240), 'Easy spin')] }],
      },
      { key: 'easySpin', sport, type: 'bike', title: 'Easy spin', main: [S('run', 'pRecovery', sec(2700), 'Easy spin')] },
    ];
  }
  const wu = S('warmup', 'sEasy', m(300), 'Warm-up');
  const cd = S('cooldown', 'sEasy', m(200), 'Cool-down');
  return [
    {
      key: 'swimEndurance', sport, type: 'swim', title: 'Endurance swim', warmup: wu, cooldown: cd,
      main: [{ kind: 'repeat', count: 4, steps: [S('work', 'sSteady', m(400), 'Steady'), S('recover', 'rest', sec(30))] }],
    },
    {
      key: 'css', sport, type: 'swim', title: 'CSS intervals', warmup: wu, cooldown: cd,
      main: [{ kind: 'repeat', count: 8, steps: [S('work', 'sCss', m(100), 'CSS'), S('recover', 'rest', sec(15))] }],
    },
    { key: 'swimEasy', sport, type: 'swim', title: 'Easy swim', main: [S('run', 'sEasy', m(1500), 'Easy swim')] },
  ];
}

/** Which sport a built session is (its steps all share one). */
export const sessionSport = (s: Pick<CustomSession, 'blocks'>): Sport => {
  const first = s.blocks[0];
  return ((first?.kind === 'step' ? first : first?.steps[0])?.sport ?? 'run') as Sport;
};

export function durationText(d: WorkoutStep['duration'], sport: Sport): string {
  if (d.kind === 'time') return d.seconds % 60 ? `${Math.floor(d.seconds / 60)}:${String(d.seconds % 60).padStart(2, '0')} min` : `${d.seconds / 60} min`;
  return sport === 'swim' || d.meters < 1000 ? formatMeters(d.meters) : formatKm(d.meters / 1000);
}

/** "6 × 800 m", or the distance (or time) of a one-part session. */
export function sessionSubtitle(blocks: WorkoutBlock[], vdot: number): string {
  const sport = sessionSport({ blocks });
  const main = blocks.filter((b) => b.kind === 'repeat' || (b.role !== 'warmup' && b.role !== 'cooldown'));
  const rep = main.find((b) => b.kind === 'repeat');
  if (rep && rep.kind === 'repeat') return `${rep.count} × ${durationText(rep.steps[0].duration, sport)}`;
  const steps = flattenBlocks(blocks);
  if (steps.length === 1) return durationText(steps[0].duration, sport);
  const e = estimateBlocks(blocks, vdot);
  return sport === 'swim' ? formatMeters(Math.round(e.km * 1000)) : formatKm(Math.round(e.km * 10) / 10);
}

// ---------------------------------------------------------------------------
// The plan

/** Weeks shown after the last session (or today), so there is always room to add more. */
const WEEKS_AHEAD = 4;

let seq = 0;
export function newSessionId(): string {
  return `c-${Date.now().toString(36)}-${(seq++).toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

export function buildOwnPlan(profile: UserProfile, sessions: CustomSession[], opts: { createdAt?: string; today?: ISODate }): TrainingPlan {
  const t = ownTargets(profile);
  const vdot = t.vdot ?? FALLBACK_VDOT;
  const start = startOfWeek(profile.startDate);
  const today = opts.today ?? todayISO();
  const last = [today, profile.startDate, ...sessions.map((s) => s.date)].sort().pop()!;
  const end = addDays(startOfWeek(last), 7 * (WEEKS_AHEAD + 1) - 1);
  const weekOf = (d: ISODate) => Math.round((Date.parse(startOfWeek(d)) - Date.parse(start)) / (7 * 86_400_000)) + 1;

  const kept = sessions.filter((s) => s.date >= start && s.date <= end);
  const perDay = new Map<ISODate, number>();
  const workouts: PlannedWorkout[] = [...kept]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((s) => {
      const n = perDay.get(s.date) ?? 0;
      perDay.set(s.date, n + 1);
      const w = toWorkout(s, vdot, weekOf(s.date), 'base');
      return kept.filter((x) => x.date === s.date).length > 1 ? { ...w, slot: n === 0 ? 'am' : 'pm' } : w;
    });

  const weeks: PlanWeek[] = [];
  for (let d = start, w = 1; d <= end; d = addDays(d, 7), w++) {
    const list = workouts.filter((x) => x.week === w);
    weeks.push({
      week: w,
      startDate: d,
      phase: 'base',
      cutback: false,
      targetKm: Math.round(list.filter((x) => x.type !== 'bike' && x.type !== 'swim').reduce((s, x) => s + x.distanceKm, 0)),
      hours: Math.round((list.reduce((s, x) => s + x.durationMin, 0) / 60) * 10) / 10,
    });
  }

  return {
    createdAt: opts.createdAt ?? new Date().toISOString(),
    profile,
    startDate: start,
    baseVdot: vdot,
    vdotGain: 0,
    raceDate: end,
    weeks,
    workouts,
    adjustments: [],
    moves: {},
    eased: [],
    custom: sessions,
  };
}

/** Own programs: moving a session changes its date, and the main session on that day takes the old date (a swap). */
export function moveCustomSession(plan: TrainingPlan, id: string, toDate: ISODate): CustomSession[] {
  const from = plan.workouts.find((w) => w.id === id)?.date;
  const other = plan.workouts.find((w) => w.date === toDate && w.slot !== 'pm')?.id;
  return (plan.custom ?? []).map((s) => (s.id === id ? { ...s, date: toDate } : s.id === other && from ? { ...s, date: from } : s));
}

function toWorkout(s: CustomSession, vdot: number, week: number, phase: PlannedWorkout['phase']): PlannedWorkout {
  const e = estimateBlocks(s.blocks, vdot);
  return {
    id: s.id,
    date: s.date,
    week,
    phase,
    type: s.type,
    title: s.title,
    subtitle: sessionSubtitle(s.blocks, vdot),
    blocks: s.blocks,
    distanceKm: Math.round(e.km * 10) / 10,
    durationMin: Math.round(e.sec / 60),
    isKey: flattenBlocks(s.blocks).some((x) => x.role === 'work'),
  };
}

/**
 * Generated plans: sessions the athlete added on top (an extra easy run). An extra on a day with a
 * planned session becomes its evening session; a day never gets more than two.
 */
export function addExtras(plan: TrainingPlan, extras: CustomSession[]): TrainingPlan {
  if (!extras.length) return plan;
  let workouts = [...plan.workouts];
  for (const s of [...extras].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const week = plan.weeks.find((w) => s.date >= w.startDate && s.date <= addDays(w.startDate, 6));
    const there = workouts.filter((w) => w.date === s.date);
    if (!week || there.length >= 2 || s.date >= plan.raceDate) continue;
    const w = toWorkout(s, plan.baseVdot, week.week, week.phase);
    if (there.length) workouts = workouts.map((x) => (x.date === s.date ? { ...x, slot: 'am' } : x));
    workouts.push(there.length ? { ...w, slot: 'pm' } : w);
  }
  workouts.sort((a, b) => (a.date === b.date ? (a.slot === 'pm' ? 1 : -1) : a.date < b.date ? -1 : 1));
  return { ...plan, workouts, custom: extras };
}

/** Copies of sessions on new dates (copy to a day, repeat weekly, copy last week), each with its own id. */
export function copySessions(list: CustomSession[], shiftDays: number): CustomSession[] {
  return list.map((s) => ({ ...s, id: newSessionId(), date: addDays(s.date, shiftDays) }));
}
