import { formatKm, formatMeters, formatPace } from './format';
import { round5 } from './paces';
import type { ISODate, PlannedWorkout, Sport, WorkoutBlock, WorkoutStep } from './types';

// "Not feeling 100% today": an easier version of one session.
//
//   Reps:      sets of 3 or more lose about a quarter of their reps (never below 2).
//   Distance:  continuous running, riding and swimming (an easy run, a long run's blocks,
//              a tempo block, a long ride) is about 20 % shorter. Warm-up and cool-down stay.
//   Targets:   work steps run 5 s/km slower, ride at 5 % less power, swim 3 s/100 m slower.
//   Time trial: becomes an easy run, since a test on a bad day would mislead the plan.
//
// The race is never eased, and only sessions from today on can be.

export interface EaseResult {
  workout: PlannedWorkout;
  /** What changed, e.g. "4 × 400 m instead of 6 · 5 s/km slower". */
  note: string;
}

const sportOf = (s: WorkoutStep): Sport => s.sport ?? 'run';
const SKIP_ZONES = new Set(['rest', 'walk', 'sDrill']);

export function canEase(w: PlannedWorkout, today: ISODate): boolean {
  return w.type !== 'race' && w.type !== 'gym' && w.date >= today;
}

/** Fewer reps: 6 → 4, 8 → 6, 5 → 4, 3 → 2. */
export function fewerReps(n: number): number {
  return n <= 2 ? n : Math.max(2, n - Math.max(1, Math.round(n * 0.25)));
}

function shorter(m: number, sport: Sport): number {
  if (sport === 'swim') return Math.max(100, Math.round((m * 0.8) / 50) * 50);
  if (sport === 'bike') return Math.max(5000, Math.round((m * 0.8) / 1000) * 1000);
  return Math.max(1000, Math.round((m * 0.8) / 500) * 500);
}

function easierTarget(s: WorkoutStep): WorkoutStep {
  if (s.role !== 'work') return s;
  const out: WorkoutStep = { ...s };
  if (s.pace) out.pace = { target: s.pace.target + 5, fast: s.pace.fast + 5, slow: s.pace.slow + 5 };
  if (s.power) {
    const t = round5(s.power.target * 0.95);
    out.power = { target: t, low: round5(t * 0.97), high: round5(t * 1.03) };
    if (s.estPace) out.estPace = s.estPace * 1.02; // ∛0.95 ≈ 0.983: a little slower
  }
  if (s.swim) {
    out.swim = { target: s.swim.target + 3, fast: s.swim.fast + 3, slow: s.swim.slow + 3 };
    if (s.estPace) out.estPace = s.estPace + 30;
  }
  return out;
}

const shortenable = (s: WorkoutStep) =>
  (s.role === 'run' || s.role === 'work') && s.duration.kind === 'distance' && !SKIP_ZONES.has(s.zone) && s.zone !== 'repetition';

const NBSP = '\u00a0';

/** A pattern for a phrase in which every space may also be a non-breaking space (titles keep numbers and units together). */
const phrase = (a: string) => new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[ \u00a0]'));

/** Replaces the first occurrence of each pair, in order, keeping non-breaking spaces where the text had them. */
function swapText(text: string, pairs: [string, string][]): string {
  let out = text;
  for (const [a, b] of pairs) {
    if (a === b) continue;
    out = out.replace(phrase(a), (m) => (m.includes(NBSP) ? b.replace(/ /g, NBSP) : b));
  }
  return out;
}

function sportKmOfBlocks(blocks: WorkoutBlock[]): Record<Sport, number> {
  const out: Record<Sport, number> = { run: 0, bike: 0, swim: 0, gym: 0 };
  for (const b of blocks) {
    const steps = b.kind === 'step' ? [b] : b.steps;
    const n = b.kind === 'step' ? 1 : b.count;
    for (const s of steps) if (s.duration.kind === 'distance') out[sportOf(s)] += (n * s.duration.meters) / 1000;
  }
  return out;
}

const kmText = (km: number) => formatKm(km).replace(' km', '');

/**
 * Builds the easier version. `estimate` recomputes distance and time (it needs the plan's
 * fitness for steps without a pace).
 */
export function easeWorkout(w: PlannedWorkout, estimate: (blocks: WorkoutBlock[]) => { km: number; sec: number }): EaseResult {
  if (w.type === 'timeTrial') return easyInsteadOfTrial(w, estimate);

  const text: [string, string][] = [];
  const notes: string[] = [];
  let slower = false;
  let shortened = false;

  const retarget = (s: WorkoutStep) => {
    const e = easierTarget(s);
    if (e !== s) {
      slower = true;
      if (s.pace && e.pace) text.push([`${formatPace(s.pace.target)} /km`, `${formatPace(e.pace.target)} /km`]);
      if (s.power && e.power) text.push([`${s.power.target} W`, `${e.power.target} W`]);
      if (s.swim && e.swim) text.push([`${formatPace(s.swim.target)} /100 m`, `${formatPace(e.swim.target)} /100 m`]);
    }
    return e;
  };
  const shorten = (s: WorkoutStep): WorkoutStep => {
    if (!shortenable(s) || s.duration.kind !== 'distance') return s;
    const meters = shorter(s.duration.meters, sportOf(s));
    if (meters >= s.duration.meters) return s;
    shortened = true;
    text.push([formatMeters(s.duration.meters), formatMeters(meters)]);
    return { ...s, duration: { kind: 'distance', meters } };
  };

  const blocks: WorkoutBlock[] = w.blocks.map((b) => {
    if (b.kind === 'step') return retarget(shorten(b));
    // Strides and swim drills stay: they're short, easy on the body, and help on a flat day.
    const rep = b.steps.find((s) => s.role === 'work') ?? b.steps[0];
    if (rep.zone === 'sDrill' || rep.label === 'Stride' || rep.label.startsWith('Stride')) return b;
    const count = fewerReps(b.count);
    if (count < b.count) {
      text.push([`${b.count} × `, `${count} × `]);
      if (rep.role === 'work') {
        // A round of several reps (1 km off + 1 km on) is counted in rounds.
        const rounds = b.steps.filter((s) => s.role === 'work').length > 1;
        notes.push(
          rounds
            ? `${count} rounds instead of ${b.count}`
            : `${count} × ${rep.duration.kind === 'distance' ? formatMeters(rep.duration.meters) : 'reps'} instead of ${b.count}`,
        );
      }
      return { ...b, count, steps: b.steps.map(retarget) };
    }
    // Two long reps (a long run's blocks, 2 × 20 km at race power): make each rep shorter.
    return { ...b, steps: b.steps.map((s) => retarget(s.role === 'work' ? shorten(s) : s)) };
  });

  const est = estimate(blocks);
  const before = sportKmOfBlocks(w.blocks);
  const after = sportKmOfBlocks(blocks);
  const distanceKm = Math.round(est.km * 10) / 10;

  if (shortened) {
    for (const sport of ['swim', 'bike', 'run'] as Sport[]) {
      if (after[sport] < before[sport] - 0.05) {
        const fmt = sport === 'swim' ? (km: number) => formatMeters(km * 1000) : formatKm;
        notes.push(`${fmt(after[sport])} ${sport === 'swim' ? 'swim' : sport === 'bike' ? 'ride' : 'run'} instead of ${fmt(before[sport])}`);
      }
    }
  }
  if (slower) {
    const sports = new Set(w.blocks.flatMap((b) => (b.kind === 'step' ? [b] : b.steps)).filter((s) => s.role === 'work').map(sportOf));
    if (sports.has('run')) notes.push('5 s/km slower');
    if (sports.has('bike')) notes.push('5 % less power');
    if (sports.has('swim')) notes.push('3 s/100 m slower');
  }

  // Titles that start with the distance ("14 km block long run", "60 km ride + 3 km run").
  let title = w.title;
  if (w.type === 'brick') {
    title = title
      .replace(/^[\d.]+(\s)km(\s)ride/, (_m, a: string, b: string) => `${kmText(after.bike)}${a}km${b}ride`)
      .replace(/\+(\s)[\d.]+(\s)km(\s)run/, (_m, a: string, b: string, c: string) => `+${a}${kmText(after.run)}${b}km${c}run`);
  } else if (/^[\d.]+\skm\s/.test(title)) {
    const main = Math.max(after.run, after.bike);
    title = title.replace(/^[\d.]+(\s)km/, (_m, a: string) => `${kmText(main)}${a}km`);
  }

  const workout: PlannedWorkout = {
    ...w,
    title,
    subtitle: swapText(w.subtitle, text),
    blocks,
    distanceKm,
    durationMin: Math.round(est.sec / 60),
    eased: { note: notes.join(' · ') || 'A little easier' },
  };
  return { workout, note: workout.eased!.note };
}

function easyInsteadOfTrial(w: PlannedWorkout, estimate: (blocks: WorkoutBlock[]) => { km: number; sec: number }): EaseResult {
  const steps = w.blocks.flatMap((b) => (b.kind === 'step' ? [b] : b.steps));
  const easy = steps.find((s) => s.zone === 'easy' && s.pace) ?? steps.find((s) => s.role === 'warmup');
  const meters = shorter(w.distanceKm * 1000, 'run');
  const run: WorkoutStep = {
    kind: 'step',
    role: 'run',
    zone: 'easy',
    label: 'Easy',
    duration: { kind: 'distance', meters },
    ...(easy?.pace ? { pace: easy.pace } : {}),
  };
  const blocks: WorkoutBlock[] = [run];
  const est = estimate(blocks);
  const note = `An easy ${formatMeters(meters)} instead of the time trial`;
  return {
    workout: {
      ...w,
      type: 'easy',
      isKey: false,
      title: 'Easy run',
      subtitle: `${formatMeters(meters)} easy, instead of the time trial`,
      blocks,
      distanceKm: Math.round(est.km * 10) / 10,
      durationMin: Math.round(est.sec / 60),
      eased: { note },
    },
    note,
  };
}
