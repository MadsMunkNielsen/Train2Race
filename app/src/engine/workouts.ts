import { formatKm, formatMeters } from './format';
import { RACE_LABEL, RACE_METERS, ZONE_LABEL, goalZone, paceRangeForZone, predictRaceSeconds, round5 } from './paces';
import type {
  GoalDistance,
  Phase,
  RepeatBlock,
  StepDuration,
  StepRole,
  WorkoutBlock,
  WorkoutStep,
  WorkoutType,
  Zone,
} from './types';

// Library of sessions. Every running step is a distance (km / m); rests are
// timed walks; otherwise time only appears as a workout's estimated duration.

export interface BuildCtx {
  vdot: number;
  goal: GoalDistance;
  /** Target weekly volume, used to size warm-ups and cap main sets. */
  weekKm: number;
  /** Multiplier on how big the hard part may be (runner's level). */
  capScale: number;
  /** Longest a single training run may be on this date (90-day rule). */
  maxKm: number;
}

export interface BuiltSession {
  type: WorkoutType;
  title: string;
  subtitle: string;
  blocks: WorkoutBlock[];
}

export const kmDur = (k: number): StepDuration => ({ kind: 'distance', meters: Math.round(k * 1000) });
export const mDur = (meters: number): StepDuration => ({ kind: 'distance', meters });

export function makeStep(role: StepRole, zone: Zone, label: string, duration: StepDuration, vdot: number): WorkoutStep {
  return { kind: 'step', role, zone, label, duration, pace: paceRangeForZone(zone, vdot) };
}

export function roundHalf(km: number): number {
  return Math.round(km * 2) / 2;
}

// ---------------------------------------------------------------------------
// Walking rest

/** Brisk walking, 10:00 /km. Only used to estimate time and distance. */
export const WALK_PACE = 600;

// ---------------------------------------------------------------------------
// Estimation

/** Pace used to estimate a step's time (sec/km). */
export function estimatePace(s: WorkoutStep, vdot: number): number {
  if (s.estPace) return s.estPace; // bike and swim steps carry their own estimate
  if (s.zone === 'rest') return Number.POSITIVE_INFINITY; // rest at the wall / transition: time only
  if (s.pace) return s.pace.target;
  if (s.zone === 'walk') return WALK_PACE;
  return paceRangeForZone('recovery', vdot)!.target; // recovery jog
}

/** Gym steps: about 3 s per rep, and 5:00 /km for distances (row, SkiErg, carries) unless the step says otherwise. */
const GYM_SEC_PER_REP = 3;
const GYM_PACE = 300;

export function estimateStep(s: WorkoutStep, vdot: number): { km: number; sec: number } {
  const d = s.duration;
  // Gym sessions add time, never km: their distances are stations, not running.
  if (s.sport === 'gym' || d.kind === 'reps') {
    return { km: 0, sec: d.kind === 'time' ? d.seconds : d.kind === 'reps' ? d.reps * GYM_SEC_PER_REP : (d.meters / 1000) * (s.estPace ?? GYM_PACE) };
  }
  const pace = estimatePace(s, vdot);
  if (d.kind === 'distance') {
    const km = d.meters / 1000;
    return { km, sec: km * pace };
  }
  return { km: d.seconds / pace, sec: d.seconds };
}

export function estimateBlocks(blocks: WorkoutBlock[], vdot: number): { km: number; sec: number } {
  let km = 0;
  let sec = 0;
  for (const b of blocks) {
    const steps = b.kind === 'step' ? [b] : b.steps;
    const times = b.kind === 'step' ? 1 : b.count;
    for (const s of steps) {
      const e = estimateStep(s, vdot);
      km += e.km * times;
      sec += e.sec * times;
    }
  }
  return { km, sec };
}

/** Expands repeat blocks into the linear list of steps a watch would execute. */
export function flattenBlocks(blocks: WorkoutBlock[]): WorkoutStep[] {
  const out: WorkoutStep[] = [];
  for (const b of blocks) {
    if (b.kind === 'step') out.push(b);
    else for (let i = 0; i < b.count; i++) out.push(...b.steps);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hard-work caps

// Upper limit for the hard part of a session as a share of weekly volume
// (in the spirit of Daniels: intervals ≈ 8–10 %, threshold ≈ 10–15 %,
// marathon-pace work up to ≈ 20 %), with a floor so beginners still get a
// meaningful set. Scaled by level.
const WORK_CAP_SHARE: Partial<Record<Zone, number>> = {
  repetition: 0.06,
  interval: 0.13,
  fiveK: 0.13,
  tenK: 0.14,
  threshold: 0.15,
  half: 0.18,
  marathon: 0.22,
  steady: 0.25,
};
const WORK_CAP_MIN_KM: Partial<Record<Zone, number>> = {
  repetition: 1.2,
  interval: 2.4,
  fiveK: 2.4,
  tenK: 3,
  threshold: 3.2,
  half: 5,
  marathon: 6,
  steady: 4,
};
const INTENSITY: Zone[] = ['steady', 'marathon', 'half', 'threshold', 'tenK', 'fiveK', 'interval', 'repetition'];

export function workCapKm(zone: Zone, weekKm: number, capScale = 1): number {
  return Math.max(WORK_CAP_MIN_KM[zone] ?? 3, weekKm * (WORK_CAP_SHARE[zone] ?? 0.12) * capScale);
}

// ---------------------------------------------------------------------------
// Walking rests (ratios taken from Runna's sessions)

/** After an interval rep: 60 s up to 400 m, 90 s up to 1 km, 120 s beyond. */
export function intervalWalk(m: number): number {
  return m <= 400 ? 60 : m <= 1000 ? 90 : 120;
}

/** After a tempo or race-pace rep: 60 s per km, from 90 s to 3 min (1 km → 90 s, 2 km → 2 min, 3 km → 3 min). */
export function tempoWalk(m: number): number {
  return Math.min(180, Math.max(90, Math.round(((m / 1000) * 60) / 15) * 15));
}

/** Rest after a rep of this pace: interval rule from 10K pace up, tempo rule below. */
const restAfter = (m: number, zone: Zone) => (INTENSITY.indexOf(zone) >= INTENSITY.indexOf('tenK') ? intervalWalk(m) : tempoWalk(m));

/** Walk between the warm-up and the first rep of interval sessions. */
const WARM_WALK = 90;
/** Extra rest between two blocks of reps ("Rest 60 s"). */
const BLOCK_REST = 60;
/** Walk after a continuous set (rolling reps, over/unders, progressive running). */
const END_WALK = 90;

// ---------------------------------------------------------------------------
// Session layout: warm-up (+ walk) → blocks of reps → cool-down

const NB = ' ';
const nb = (m: number) => formatMeters(m).replace(' ', NB);

interface Rep {
  m: number;
  zone: Zone;
  label?: string;
  role?: StepRole;
  /** Offset from the zone's target pace, s/km (e.g. −5 = 5 s/km faster). */
  dp?: number;
  /** Walking rest after the rep, seconds. 0 = run straight into the next rep. */
  walk: number;
}

interface Block {
  /** Repeats of the reps below (1 = listed once). */
  n: number;
  reps: Rep[];
}

interface Layout {
  warmWalk: number;
  blocks: Block[];
  /** Rest between blocks, seconds. */
  between?: number;
  /** Walk after the last block, seconds. */
  endWalk?: number;
  warmKm?: number;
  coolKm?: number;
}

function warmKmFor(ctx: BuildCtx): number {
  return ctx.weekKm < 20 ? 1.5 : ctx.weekKm < 35 ? 2 : ctx.weekKm < 55 ? 2.5 : 3;
}
const coolKmFor = (ctx: BuildCtx) => Math.max(1, warmKmFor(ctx) - 0.5);

const walkStep = (sec: number, vdot: number) => makeStep('recover', 'walk', 'Walking rest', { kind: 'time', seconds: sec }, vdot);

/** A step at a zone's pace, optionally shifted by `dp` s/km (still ±5 s/km for the watch). */
function paced(role: StepRole, zone: Zone, label: string, dur: StepDuration, vdot: number, dp = 0): WorkoutStep {
  const s = makeStep(role, zone, label, dur, vdot);
  if (dp && s.pace) {
    const t = s.pace.target + dp;
    s.pace = { target: t, fast: t - 5, slow: t + 5 };
  }
  return s;
}

function render(ctx: BuildCtx, l: Layout): WorkoutBlock[] {
  const out: WorkoutBlock[] = [makeStep('warmup', 'easy', 'Warm up', kmDur(l.warmKm ?? warmKmFor(ctx)), ctx.vdot)];
  if (l.warmWalk) out.push(walkStep(l.warmWalk, ctx.vdot));
  l.blocks.forEach((b, i) => {
    if (i > 0 && l.between) out.push(walkStep(l.between, ctx.vdot));
    const steps: WorkoutStep[] = [];
    for (const r of b.reps) {
      steps.push(paced(r.role ?? 'work', r.zone, r.label ?? ZONE_LABEL[r.zone], mDur(r.m), ctx.vdot, r.dp));
      if (r.walk) steps.push(walkStep(r.walk, ctx.vdot));
    }
    if (b.n > 1) out.push({ kind: 'repeat', count: b.n, steps });
    else out.push(...steps);
  });
  if (l.endWalk) out.push(walkStep(l.endWalk, ctx.vdot));
  out.push(makeStep('cooldown', 'easy', 'Cool down', kmDur(l.coolKm ?? coolKmFor(ctx)), ctx.vdot));
  return out;
}

const isWork = (r: Rep) => r.role !== 'recover';
const workM = (l: Layout) => l.blocks.reduce((a, b) => a + b.n * b.reps.filter(isWork).reduce((x, r) => x + r.m, 0), 0);
/** The zone with the most metres of work sets the cap, so a few fast 200s don't shrink a session of 1 km reps. */
function mainZone(l: Layout): Zone {
  const byZone = new Map<Zone, number>();
  for (const b of l.blocks) for (const r of b.reps.filter(isWork)) byZone.set(r.zone, (byZone.get(r.zone) ?? 0) + r.m * b.n);
  return [...byZone.entries()].reduce((a, e) => (e[1] > a[1] ? e : a), ['steady' as Zone, 0])[0];
}

function fits(ctx: BuildCtx, l: Layout): boolean {
  const cap = workCapKm(mainZone(l), ctx.weekKm, ctx.capScale) * 1000;
  return workM(l) <= cap * 1.05 && estimateBlocks(render(ctx, l), ctx.vdot).km <= ctx.maxKm;
}

/**
 * The biggest version (size counts down) that fits this week's caps. If even the smallest doesn't,
 * reps come off the largest block: never below 2, or 1 for single reps of 2 km or more (a tempo
 * of 1 × 2 km). Rep distances are never changed.
 */
function fitLayout(ctx: BuildCtx, size: number, build: (size: number) => Layout, minSize = 0): Layout {
  for (let s = size; s >= minSize; s--) {
    const l = build(s);
    if (fits(ctx, l)) return l;
  }
  let l = build(minSize);
  for (let i = 0; i < 30 && !fits(ctx, l); i++) {
    const big = l.blocks.reduce((bi, b, j) => (b.n > l.blocks[bi].n ? j : bi), 0);
    const b = l.blocks[big];
    const floor = b.reps.length === 1 && b.reps[0].m >= 2000 ? 1 : 2;
    if (b.n <= floor) break;
    l = { ...l, blocks: l.blocks.map((b, j) => (j === big ? { ...b, n: b.n - 1 } : b)) };
  }
  return l;
}

function session(
  type: WorkoutType,
  ctx: BuildCtx,
  size: number,
  build: (size: number) => Layout,
  title: string | ((l: Layout) => string),
  subtitle: (l: Layout) => string,
  minSize = 0,
): BuiltSession {
  const l = fitLayout(ctx, size, build, minSize);
  return { type, title: typeof title === 'string' ? title : title(l), subtitle: subtitle(l), blocks: render(ctx, l) };
}

function pick<T>(list: T[], index: number): T {
  return list[Math.max(0, Math.min(list.length - 1, index))];
}

const PACE_NAME: Partial<Record<Zone, string>> = {
  steady: 'steady pace',
  marathon: 'marathon pace',
  half: 'half-marathon pace',
  threshold: 'threshold',
  tenK: '10K pace',
  fiveK: '5K pace',
  interval: 'interval pace',
  repetition: 'fast',
};

// ---------------------------------------------------------------------------
// Interval sessions. `n` = how many of this family came before (rotates the format),
// `size` = 0..3 from the runner's level and progress.

export const INTERVAL_VARIANTS = ['Repeats', 'Into', 'Pyramid', 'Into', 'Drop set', 'Ladder', 'Into'] as const;

/** A 7-session cycle; three of every seven are "X into Y" sessions, each time the next one in COMBOS. */
export function intervalSession(ctx: BuildCtx, n: number, size: number): BuiltSession {
  const cycle = Math.floor(n / 7);
  const pos = n % 7;
  const comboNo = cycle * 3 + (pos > 1 ? 1 : 0) + (pos > 3 ? 1 : 0);
  switch (pos) {
    case 1:
    case 3:
    case 6:
      return comboSession(ctx, comboNo, size);
    case 2:
      return pyramidSession(ctx, size);
    case 4:
      return dropSetSession(ctx, size);
    case 5:
      return ladderSession(ctx, size);
    default:
      return classicIntervals(ctx, size * 2 + (cycle % 2));
  }
}

const REPEATS: [number, number][] = [
  [6, 400],
  [5, 800],
  [8, 400],
  [6, 800],
  [5, 1000],
  [10, 400],
  [8, 800],
  [6, 1000],
  [5, 1200],
  [10, 800],
];

/** "800 m repeats": equal reps with a walk after each. Ten or more short reps come as two halves with a rest between. */
export function classicIntervals(ctx: BuildCtx, idx: number): BuiltSession {
  return session(
    'intervals',
    ctx,
    idx,
    (i) => {
      const [n, m] = pick(REPEATS, i);
      const rep: Rep = { m, zone: m > 1000 ? 'fiveK' : 'interval', label: 'Interval', walk: intervalWalk(m) };
      if (m <= 400 && n >= 8) return { warmWalk: WARM_WALK, blocks: [{ n: n / 2, reps: [rep] }, { n: n / 2, reps: [rep] }], between: BLOCK_REST };
      return { warmWalk: WARM_WALK, blocks: [{ n, reps: [rep] }] };
    },
    (l) => `${nb(l.blocks[0].reps[0].m)} repeats`,
    (l) => `${l.blocks.reduce((a, b) => a + b.n, 0)} × ${formatMeters(l.blocks[0].reps[0].m)} at ${PACE_NAME[l.blocks[0].reps[0].zone]}`,
  );
}

/**
 * "X into Y": a block of X reps, a 60 s rest, then a block of Y reps.
 * [X m, X zone, Y m, Y zone, Y pace offset (s/km), X reps by size, Y reps per X rep]
 */
const COMBOS: [number, Zone, number, Zone, number, [number, number, number, number], number][] = [
  [1000, 'interval', 200, 'repetition', 0, [3, 4, 5, 6], 1.5],
  [800, 'interval', 400, 'interval', -5, [3, 4, 5, 6], 2],
  [600, 'interval', 200, 'repetition', 0, [4, 5, 6, 7], 1.2],
  [600, 'interval', 800, 'interval', 5, [3, 3, 4, 5], 0.75],
  [1200, 'fiveK', 400, 'interval', 0, [2, 3, 4, 5], 1.5],
  [400, 'interval', 200, 'repetition', 0, [4, 5, 6, 8], 1],
  [2000, 'threshold', 400, 'fiveK', 0, [2, 2, 3, 4], 2],
  [1000, 'fiveK', 600, 'interval', 0, [3, 3, 4, 5], 1],
  [1600, 'tenK', 400, 'interval', 0, [2, 3, 3, 4], 2],
];

export const COMBO_NAMES = COMBOS.map(([a, , b]) => `${formatMeters(a)} into ${formatMeters(b)}`);

export function comboSession(ctx: BuildCtx, index: number, size: number): BuiltSession {
  const [a, za, b, zb, dpb, sets, perA] = COMBOS[index % COMBOS.length];
  return session(
    'intervals',
    ctx,
    size,
    (s) => {
      // size −1 = two sets of X: small weeks drop sets but keep the Y block in proportion.
      const n1 = s < 0 ? 2 : pick(sets, s);
      const n2 = Math.min(10, Math.max(2, Math.round(n1 * perA)));
      return {
        warmWalk: WARM_WALK,
        blocks: [
          { n: n1, reps: [{ m: a, zone: za, walk: restAfter(a, za) }] },
          { n: n2, reps: [{ m: b, zone: zb, dp: dpb, label: dpb ? (dpb < 0 ? 'Faster' : 'Steady') : undefined, walk: restAfter(b, zb) }] },
        ],
        between: BLOCK_REST,
      };
    },
    `${nb(a)} into ${nb(b)}`,
    (l) => `${l.blocks[0].n} × ${formatMeters(a)}, then ${l.blocks[1].n} × ${formatMeters(b)}`,
    -1,
  );
}

/** Reps up and down; shorter reps faster (≤ 400 m fast, ≤ 800 m interval pace, longer 5K pace). */
export function pyramidSession(ctx: BuildCtx, size: number): BuiltSession {
  const zoneFor = (m: number): Zone => (m <= 400 ? 'repetition' : m <= 800 ? 'interval' : 'fiveK');
  const walkFor = (m: number) => (m <= 200 ? 60 : m <= 800 ? 90 : 120);
  return session(
    'intervals',
    ctx,
    size,
    (s) => {
      const list = pick(
        [
          [200, 400, 800, 400, 200],
          [200, 400, 800, 1200, 800, 400, 200],
          [200, 400, 800, 1200, 1600, 1200, 800, 400, 200],
          [400, 800, 1200, 1600, 2000, 1600, 1200, 800, 400],
        ],
        s,
      );
      return { warmWalk: WARM_WALK, blocks: [{ n: 1, reps: list.map((m) => ({ m, zone: zoneFor(m), walk: walkFor(m) })) }] };
    },
    'Pyramid intervals',
    (l) => `${l.blocks[0].reps.map((r) => r.m).join('–')} m`,
  );
}

/** Each distance twice, shorter and 5 s/km faster every block, 90 s walks throughout. */
export function dropSetSession(ctx: BuildCtx, size: number): BuiltSession {
  return session(
    'intervals',
    ctx,
    size,
    (s) => {
      const list = pick(
        [
          [800, 600, 400],
          [1000, 800, 600, 400],
          [1200, 1000, 800, 600, 400],
          [1600, 1200, 1000, 800, 600, 400],
        ],
        s,
      );
      const start: Zone = list.length >= 5 ? 'threshold' : 'tenK';
      return {
        warmWalk: WARM_WALK,
        blocks: list.map((m, i) => ({ n: 2, reps: [{ m, zone: start, dp: -5 * i, label: `Drop ${i + 1}`, walk: 90 }] })),
      };
    },
    'Drop set',
    (l) => `${l.blocks.map((b) => b.reps[0].m).join('–')} m, faster each block`,
  );
}

export function ladderSession(ctx: BuildCtx, size: number): BuiltSession {
  return session(
    'intervals',
    ctx,
    size,
    (s) => {
      const list = pick(
        [
          [200, 400, 600, 800],
          [200, 400, 600, 800, 1000],
          [200, 400, 600, 800, 1000, 1200],
          [400, 800, 1200, 1600, 2000],
        ],
        s,
      );
      return { warmWalk: WARM_WALK, blocks: [{ n: 1, reps: list.map((m) => ({ m, zone: 'fiveK' as Zone, walk: intervalWalk(m) })) }] };
    },
    'Ladder',
    (l) => `${formatMeters(l.blocks[0].reps[0].m)} → ${formatMeters(l.blocks[0].reps[l.blocks[0].reps.length - 1].m)} at 5K pace`,
  );
}

// ---------------------------------------------------------------------------
// Tempo sessions: no walk after the warm-up; reps get 60 s of walking per km.

export const TEMPO_VARIANTS = ['Tempo', 'Over/unders', 'Tempo ladder', 'Cruise intervals', 'On/off kilometres', 'Progressive run'] as const;

export function tempoFamilySession(ctx: BuildCtx, n: number, size: number): BuiltSession {
  switch (n % 6) {
    case 1:
      return overUnderSession(ctx, size);
    case 2:
      return tempoLadderSession(ctx, size);
    case 3:
      return cruiseSession(ctx, size);
    case 4:
      return onOffSession(ctx, size);
    case 5:
      return progressionRun(ctx, size);
    default:
      return tempoSession(ctx, size * 2 + (Math.floor(n / 6) % 2));
  }
}

const TEMPOS: [number, number][] = [
  [2, 2000],
  [1, 4000],
  [3, 2000],
  [2, 3000],
  [1, 5000],
  [3, 2500],
  [2, 4000],
  [1, 7000],
];

export function tempoSession(ctx: BuildCtx, idx: number): BuiltSession {
  return session(
    'tempo',
    ctx,
    idx,
    (i) => {
      const [n, m] = pick(TEMPOS, i);
      return n > 1
        ? { warmWalk: 0, blocks: [{ n, reps: [{ m, zone: 'threshold', label: 'Tempo', walk: tempoWalk(m) }] }] }
        : { warmWalk: 0, blocks: [{ n: 1, reps: [{ m, zone: 'threshold', label: 'Tempo', walk: 0 }] }], endWalk: END_WALK };
    },
    'Tempo',
    (l) => {
      const b = l.blocks[0];
      return `${b.n > 1 ? `${b.n} × ` : ''}${formatMeters(b.reps[0].m)} at threshold`;
    },
  );
}

/** "Tempo 3-2-1": shorter and faster each rep, finishing at threshold. */
export function tempoLadderSession(ctx: BuildCtx, size: number): BuiltSession {
  return session(
    'tempo',
    ctx,
    size,
    (s) => {
      const kms = pick([[2, 1], [3, 2, 1], [4, 3, 2, 1], [4, 3, 2, 1]], s);
      // As Runna's "Tempo 3-2-1": 1 km at threshold, 2 km 5 s/km slower, 3 km 15 s, 4 km 25 s.
      const slower: Record<number, number> = { 1: 0, 2: 5, 3: 15, 4: 25 };
      const reps: Rep[] = kms.map((k) => ({ m: k * 1000, zone: 'threshold', dp: slower[k], label: `${k} km tempo`, walk: tempoWalk(k * 1000) }));
      return { warmWalk: 0, blocks: [{ n: 1, reps }] };
    },
    (l) => `Tempo ${l.blocks[0].reps.map((r) => r.m / 1000).join('-')}`,
    () => 'Shorter and faster each rep, down to threshold',
  );
}

/** Continuous 1 km under (half-marathon pace) / 1 km over (10K pace), then a walk. */
export function overUnderSession(ctx: BuildCtx, size: number): BuiltSession {
  return session(
    'tempo',
    ctx,
    size,
    (s) => ({
      warmWalk: 0,
      blocks: [
        {
          n: pick([2, 3, 4, 5], s),
          reps: [
            { m: 1000, zone: 'half', label: 'Under', walk: 0 },
            { m: 1000, zone: 'tenK', label: 'Over', walk: 0 },
          ],
        },
      ],
      endWalk: END_WALK,
    }),
    'Over/unders',
    (l) => `${l.blocks[0].n} × (1 km under + 1 km over), without stopping`,
  );
}

/** Continuous 1 km off (marathon pace) / 1 km on (5K pace), then a walk. */
export function onOffSession(ctx: BuildCtx, size: number): BuiltSession {
  return session(
    'tempo',
    ctx,
    size,
    (s) => ({
      warmWalk: 0,
      blocks: [
        {
          n: pick([2, 3, 4, 5], s),
          reps: [
            { m: 1000, zone: 'marathon', label: 'Off', walk: 0 },
            { m: 1000, zone: 'fiveK', label: 'On', walk: 0 },
          ],
        },
      ],
      endWalk: END_WALK,
    }),
    'On/off kilometres',
    (l) => `${l.blocks[0].n} × (1 km off + 1 km on), without stopping`,
  );
}

export function cruiseSession(ctx: BuildCtx, size: number): BuiltSession {
  return session(
    'tempo',
    ctx,
    size,
    (s) => ({ warmWalk: 0, blocks: [{ n: pick([3, 4, 5, 6], s), reps: [{ m: 1600, zone: 'threshold', label: 'Cruise', walk: tempoWalk(1600) }] }] }),
    'Cruise intervals',
    (l) => `${l.blocks[0].n} × 1.6 km at threshold`,
  );
}

/** Three equal stretches, each faster: half-marathon pace → threshold → 10K pace, then a walk. */
export function progressionRun(ctx: BuildCtx, size: number): BuiltSession {
  return session(
    'tempo',
    ctx,
    size,
    (s) => {
      const k = pick([1.5, 2, 2.5, 3], s) * 1000;
      return {
        warmWalk: 0,
        blocks: [
          {
            n: 1,
            reps: [
              { m: k, zone: 'half', walk: 0 },
              { m: k, zone: 'threshold', walk: 0 },
              { m: k, zone: 'tenK', walk: END_WALK },
            ],
          },
        ],
      };
    },
    'Progressive run',
    (l) => `${formatMeters(l.blocks[0].reps.reduce((a, r) => a + r.m, 0))} getting faster, to 10K pace`,
  );
}

// ---------------------------------------------------------------------------
// Fartlek: rolling reps, fast into a running float without stopping, then a walk.

const ROLLING: [number, Zone, Zone, [number, number, number, number]][] = [
  [300, 'tenK', 'steady', [5, 6, 7, 8]],
  [400, 'tenK', 'marathon', [5, 6, 7, 8]],
  [500, 'fiveK', 'marathon', [5, 6, 8, 9]],
];

export function fartlekSession(ctx: BuildCtx, n: number, size: number): BuiltSession {
  const [m, fast, float, sets] = ROLLING[n % ROLLING.length];
  return session(
    'fartlek',
    ctx,
    size,
    (s) => ({
      warmWalk: 0,
      blocks: [
        {
          n: pick(sets, s),
          reps: [
            { m, zone: fast, label: 'Fast', walk: 0 },
            { m, zone: float, label: 'Float', role: 'recover', walk: 0 },
          ],
        },
      ],
      endWalk: END_WALK,
    }),
    `Rolling ${m}s`,
    (l) => `${l.blocks[0].n} × (${formatMeters(m)} fast + ${formatMeters(m)} float)`,
  );
}

// ---------------------------------------------------------------------------
// Race pace

const RACE_PACE_SETS: Record<GoalDistance, [number, number][]> = {
  '5k': [
    [5, 1000],
    [4, 1200],
    [3, 1600],
    [6, 1000],
  ],
  '10k': [
    [4, 2000],
    [3, 3000],
    [5, 2000],
    [2, 4000],
  ],
  half: [
    [3, 3000],
    [2, 5000],
    [1, 8000],
    [3, 4000],
  ],
  marathon: [
    [2, 5000],
    [1, 10000],
    [3, 5000],
    [1, 14000],
  ],
};

export function racePaceSession(ctx: BuildCtx, idx: number): BuiltSession {
  const zone = goalZone(ctx.goal);
  return session(
    'racePace',
    ctx,
    idx,
    (i) => {
      const [n, m] = pick(RACE_PACE_SETS[ctx.goal], i);
      return n > 1
        ? { warmWalk: 0, blocks: [{ n, reps: [{ m, zone, walk: tempoWalk(m) }] }] }
        : { warmWalk: 0, blocks: [{ n: 1, reps: [{ m, zone, walk: 0 }] }], endWalk: END_WALK };
    },
    'Race pace',
    (l) => {
      const b = l.blocks[0];
      return `${b.n > 1 ? `${b.n} × ` : ''}${formatMeters(b.reps[0].m)} at ${ZONE_LABEL[zone].toLowerCase()}`;
    },
  );
}

export function sharpenerSession(ctx: BuildCtx): BuiltSession {
  const zone = goalZone(ctx.goal);
  const short = ctx.goal === '5k' || ctx.goal === '10k';
  const [n, m] = short ? [4, 400] : [3, 1000];
  const l: Layout = { warmWalk: 0, warmKm: 1.5, coolKm: 1, blocks: [{ n, reps: [{ m, zone, walk: short ? intervalWalk(m) : tempoWalk(m) }] }] };
  return { type: 'racePace', title: 'Race sharpener', subtitle: `${n} × ${formatMeters(m)} at ${ZONE_LABEL[zone].toLowerCase()}`, blocks: render(ctx, l) };
}

// ---------------------------------------------------------------------------
// Easy, long, recovery and race

function strides(ctx: BuildCtx, count: number): RepeatBlock {
  return {
    kind: 'repeat',
    count,
    steps: [
      makeStep('work', 'repetition', 'Stride', mDur(100), ctx.vdot),
      makeStep('recover', 'walk', 'Walking rest', { kind: 'time', seconds: 45 }, ctx.vdot),
    ],
  };
}

export function easyRun(ctx: BuildCtx, km: number, withStrides: boolean, title = 'Easy run'): BuiltSession {
  const strideKm = withStrides ? 1.2 : 0;
  const base = Math.max(2, roundHalf(Math.min(km, ctx.maxKm - strideKm)));
  const blocks: WorkoutBlock[] = [makeStep('run', 'easy', title, kmDur(base), ctx.vdot)];
  if (withStrides) blocks.push(strides(ctx, 6));
  return { type: 'easy', title, subtitle: formatKm(base) + (withStrides ? ' + strides' : ''), blocks };
}

export interface LongRunOpts {
  /** How many long runs came before: rotates progressive → two blocks → one block. */
  n?: number;
  phase?: Phase;
  cutback?: boolean;
}

/**
 * Long runs are built from blocks (as Runna's):
 *  - progressive: easy, then stretches that get faster, 1 km easy to finish;
 *  - block: 2 km easy, two blocks at pace with 1 km easy between and after;
 *  - one block: 2 km easy, one long block at pace, 2 km easy.
 * The pace is steady in base and lighter weeks, marathon pace in build and peak; in the taper the long
 * run is easy with a marathon-pace finish.
 * Time at pace is capped by the runner's weekly volume.
 */
export function longRun(ctx: BuildCtx, km: number, opts: LongRunOpts = {}): BuiltSession {
  const { n = 0, phase = 'base', cutback = false } = opts;
  const gentle = phase === 'base' || phase === 'taper' || cutback;
  const whole = km >= 10;
  const r = (x: number) => (whole ? Math.max(1, Math.round(x)) : Math.max(0.5, roundHalf(x)));
  const pace: Zone = gentle ? 'steady' : 'marathon';
  const capKm = workCapKm(pace, ctx.weekKm, ctx.capScale) * 1.4;
  const easy = (k: number, label = 'Easy') => makeStep('run', 'easy', label, kmDur(k), ctx.vdot);
  const at = (zone: Zone, k: number) => makeStep('work', zone, ZONE_LABEL[zone], kmDur(k), ctx.vdot);
  const kmLabel = formatKm(km).replace(' ', NB);
  const variant = km < 8 ? 0 : n % 3;

  // Taper: an easy long run that finishes with a stretch at marathon pace, to stay sharp without the fatigue.
  if (phase === 'taper' && km >= 8) {
    const block = Math.max(1, Math.min(r(km * 0.2), Math.floor(workCapKm('marathon', ctx.weekKm, ctx.capScale))));
    return {
      type: 'long',
      title: `${kmLabel} long run`,
      subtitle: `Easy, then ${formatKm(block)} at ${PACE_NAME.marathon}`,
      blocks: [easy(km - block - 1, 'Start easy'), at('marathon', block), easy(1, 'Finish easy')],
    };
  }

  if (variant === 1) {
    const block = Math.max(1, Math.min(whole ? Math.floor((km - 4) / 2) : roundHalf((km - 4) / 2), Math.floor(capKm / 2)));
    const first = km - 2 * block - 2;
    return {
      type: 'long',
      title: `${kmLabel} block long run`,
      subtitle: `2 × ${formatKm(block)} at ${PACE_NAME[pace]}`,
      blocks: [easy(first, 'Start easy'), at(pace, block), easy(1), at(pace, block), easy(1, 'Finish easy')],
    };
  }
  if (variant === 2) {
    const block = Math.max(1, Math.min(whole ? Math.floor(km - 4) : roundHalf(km - 4), Math.floor(capKm)));
    const first = km - block - 2;
    return {
      type: 'long',
      title: `${kmLabel} block long run`,
      subtitle: `${formatKm(block)} at ${PACE_NAME[pace]}`,
      blocks: [easy(first, 'Start easy'), at(pace, block), easy(2, 'Finish easy')],
    };
  }
  // Progressive: the faster stretches share the run after an easy start.
  const zones: Zone[] = gentle ? ['steady', 'marathon'] : phase === 'peak' && km >= 14 ? ['marathon', 'half', 'threshold'] : ['marathon', 'half'];
  const share = zones.length === 3 ? [0.25, 0.25, 0.19] : [0.3, 0.3];
  const fin = km >= 6 ? 1 : 0.5;
  let parts = zones.map((_, i) => r((km - fin) * share[i]));
  const hard = parts.reduce((a, b) => a + b, 0);
  if (hard > capKm) parts = parts.map((p) => Math.max(whole ? 1 : 0.5, r((p * capKm) / hard)));
  const first = km - fin - parts.reduce((a, b) => a + b, 0);
  return {
    type: 'long',
    title: `${kmLabel} progressive long run`,
    subtitle: `Easy, then ${zones.map((z) => PACE_NAME[z]).join(', ')}`,
    blocks: [easy(first, 'Start easy'), ...zones.map((z, i) => at(z, parts[i])), easy(fin, 'Finish easy')],
  };
}

export function shakeoutRun(ctx: BuildCtx): BuiltSession {
  return {
    type: 'recovery',
    title: 'Shakeout',
    subtitle: '3 km + strides',
    blocks: [makeStep('run', 'recovery', 'Shakeout', kmDur(3), ctx.vdot), strides(ctx, 4)],
  };
}

/** Second session on a double day. */
export function doubleRun(ctx: BuildCtx, km: number): BuiltSession {
  const d = Math.max(2.5, roundHalf(Math.min(km, ctx.maxKm)));
  return {
    type: 'recovery',
    title: 'Recovery run',
    subtitle: formatKm(d),
    blocks: [makeStep('run', 'recovery', 'Recovery run', kmDur(d), ctx.vdot)],
  };
}

// ---------------------------------------------------------------------------
// Time trial (in some lighter weeks)

/** Estimated race pace for the distance, a little slower: +2 %, at least +5 s/km, rounded to 5 s. */
export function timeTrialPace(vdot: number, meters: number): number {
  const est = predictRaceSeconds(vdot, meters) / (meters / 1000);
  return Math.max(round5(est * 1.02), round5(est) + 5);
}

const TRIAL_WALK_S = 180;

export function timeTrialSession(ctx: BuildCtx, meters: number): BuiltSession {
  const target = timeTrialPace(ctx.vdot, meters);
  const trial: WorkoutStep = {
    ...makeStep('work', 'trial', 'Time trial', mDur(meters), ctx.vdot),
    pace: { target, fast: target - 5, slow: target + 5 },
  };
  const walk = () => makeStep('recover', 'walk', 'Walking rest', { kind: 'time', seconds: TRIAL_WALK_S }, ctx.vdot);
  const km = formatMeters(meters);
  return {
    type: 'timeTrial',
    title: `${km.replace(' ', '\u00A0')} time trial`,
    subtitle: `${km} at ${Math.floor(target / 60)}:${String(target % 60).padStart(2, '0')} /km, just under race effort`,
    blocks: [
      makeStep('warmup', 'easy', 'Warm up', kmDur(ctx.weekKm < 25 ? 2 : 3), ctx.vdot),
      walk(),
      trial,
      walk(),
      makeStep('cooldown', 'easy', 'Cool down', kmDur(ctx.weekKm < 25 ? 1 : 1.5), ctx.vdot),
    ],
  };
}

/**
 * Time-trial distance: 3, 5 or 10 km by goal, level, volume and how many trials came before,
 * stepped down until the whole session fits under the longest-run cap.
 */
export function timeTrialMeters(ctx: BuildCtx, level: string, index: number): number {
  let m: number;
  if (level === 'beginner' || ctx.weekKm < 25) m = index === 0 ? 3000 : 5000;
  else if (ctx.goal === '5k') m = index === 0 ? 3000 : 5000;
  else if (ctx.goal === '10k') m = 5000;
  else m = index > 0 && ctx.weekKm >= 45 ? 10000 : 5000;
  const extraKm = (ctx.weekKm < 25 ? 3 : 4.5) + (2 * TRIAL_WALK_S) / WALK_PACE;
  const options = [10000, 5000, 3000].filter((x) => x <= m);
  return options.find((x) => x / 1000 + extraKm <= ctx.maxKm) ?? 3000;
}

export function raceDay(ctx: BuildCtx, name?: string): BuiltSession {
  const zone = goalZone(ctx.goal);
  return {
    type: 'race',
    title: name || 'Race day',
    subtitle: RACE_LABEL[ctx.goal],
    blocks: [makeStep('work', zone, RACE_LABEL[ctx.goal], mDur(RACE_METERS[ctx.goal]), ctx.vdot)],
  };
}
