import type { PlannedWorkout, Sport, WorkoutBlock, WorkoutStep } from './types';

// Treadmill version of a run: the same session with each run step as a time at its pace,
// and the treadmill speed to set (km/h). A watch can't measure distance well indoors, so
// time steps keep it on track; the pace target stays for watches calibrated on treadmills.

export const speedKmh = (paceSecPerKm: number) => Math.round(36000 / paceSecPerKm) / 10;

function step(s: WorkoutStep): WorkoutStep {
  if ((s.sport ?? 'run') !== 'run' || !s.pace) return s;
  const speed = speedKmh(s.pace.target);
  if (s.duration.kind !== 'distance') return { ...s, speedKmh: speed };
  const seconds = Math.max(5, Math.round(((s.duration.meters / 1000) * s.pace.target) / 5) * 5);
  return { ...s, speedKmh: speed, duration: { kind: 'time', seconds } };
}

export function treadmillVersion(blocks: WorkoutBlock[]): WorkoutBlock[] {
  return blocks.map((b) => (b.kind === 'step' ? step(b) : { ...b, steps: b.steps.map(step) }));
}

const stepsOf = (blocks: WorkoutBlock[]) => blocks.flatMap((b) => (b.kind === 'step' ? [b] : b.steps));

/** Has run steps with a pace (so a treadmill version makes sense). */
export function hasRun(blocks: WorkoutBlock[]): boolean {
  return stepsOf(blocks).some((s) => (s.sport ?? 'run') === 'run' && !!s.pace);
}

/** Planned km per sport (time-only steps, like walking rests, don't count). */
export function sportKm(w: Pick<PlannedWorkout, 'blocks'>): Record<Sport, number> {
  const out: Record<Sport, number> = { run: 0, bike: 0, swim: 0, gym: 0 };
  for (const b of w.blocks) {
    const steps = b.kind === 'step' ? [b] : b.steps;
    const n = b.kind === 'step' ? 1 : b.count;
    for (const s of steps) if (s.duration.kind === 'distance') out[s.sport ?? 'run'] += (n * s.duration.meters) / 1000;
  }
  return out;
}
