import type { TrainingPlan, UserProfile, WorkoutBlock, WorkoutStep, Zone } from './types';

// Heart-rate targets (optional, Settings → Plan → Run targets).
//
// Each running zone gets a band as a share of maximum heart rate, following the bands
// Jack Daniels gives for his paces (easy 65–79 %, marathon 80–90 %, threshold 88–92 %).
// Heart rate needs a few minutes to settle, so it can't steer reps at 5K pace or faster, or
// a time trial: those keep their pace target. Bike and swim steps keep power and pace.

export const HR_BANDS: Partial<Record<Zone, [number, number]>> = {
  recovery: [0.6, 0.7],
  jog: [0.6, 0.7],
  easy: [0.65, 0.78],
  steady: [0.75, 0.82],
  marathon: [0.8, 0.87],
  half: [0.85, 0.89],
  threshold: [0.88, 0.92],
  tenK: [0.9, 0.94],
};

/** Zones that keep a pace target even with heart-rate targets on. */
export const PACE_ONLY_ZONES: Zone[] = ['fiveK', 'interval', 'repetition', 'trial'];

export const MIN_MAX_HR = 120;
export const MAX_MAX_HR = 230;

/** Tanaka's estimate of maximum heart rate from age (208 − 0.7 × age). A test or a hard race is better. */
export function estimateMaxHr(age: number): number {
  return Math.round(208 - 0.7 * age);
}

export function hrRange(zone: Zone, maxHr: number): { low: number; high: number } | undefined {
  const band = HR_BANDS[zone];
  if (!band) return undefined;
  return { low: Math.round(band[0] * maxHr), high: Math.round(band[1] * maxHr) };
}

/** Whether a profile's runs use heart-rate targets. */
export function usesHeartRate(p: Pick<UserProfile, 'targets' | 'maxHr'>): p is { targets: 'hr'; maxHr: number } {
  return p.targets === 'hr' && !!p.maxHr && p.maxHr >= MIN_MAX_HR && p.maxHr <= MAX_MAX_HR;
}

function step(s: WorkoutStep, maxHr: number): WorkoutStep {
  if ((s.sport ?? 'run') !== 'run' || !s.pace) return s;
  const hr = hrRange(s.zone, maxHr);
  return hr ? { ...s, hr } : s;
}

export function withHeartRateBlocks(blocks: WorkoutBlock[], maxHr: number): WorkoutBlock[] {
  return blocks.map((b) => (b.kind === 'step' ? step(b, maxHr) : { ...b, steps: b.steps.map((x) => step(x, maxHr)) }));
}

/** Adds heart-rate ranges to the run steps of a plan whose profile asks for them. */
export function applyHeartRate(plan: TrainingPlan): TrainingPlan {
  if (!usesHeartRate(plan.profile)) return plan;
  const maxHr = plan.profile.maxHr;
  return {
    ...plan,
    workouts: plan.workouts.map((w) => {
      const blocks = withHeartRateBlocks(w.blocks, maxHr);
      // A brick's subtitle names the run pace: name the heart-rate range instead.
      const run = blocks.flatMap((b) => (b.kind === 'step' ? [b] : b.steps)).find((s) => s.sport === 'run' && s.hr);
      const subtitle = w.type === 'brick' && run?.hr ? w.subtitle.replace(/run at [\d:]+ \/km/, `run at ${run.hr.low}–${run.hr.high} bpm`) : w.subtitle;
      return { ...w, blocks, subtitle };
    }),
  };
}
