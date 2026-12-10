import type { PlannedWorkout, Sport } from './types';

/** Which sport a planned session belongs to. Bricks and triathlon race days are multi-sport. */
export function workoutSport(w: Pick<PlannedWorkout, 'type' | 'blocks'>): Sport | 'multi' {
  if (w.type === 'swim') return 'swim';
  if (w.type === 'gym') return 'gym';
  if (w.type === 'bike') return 'bike';
  if (w.type === 'brick') return 'multi';
  if (w.type === 'race' && w.blocks.some((b) => b.kind === 'step' && b.sport === 'swim')) return 'multi';
  return 'run';
}

/** Can an activity of this sport complete the session? Multi-sport sessions take the bike (or the run). */
export function sportFits(w: Pick<PlannedWorkout, 'type' | 'blocks'>, sport: Sport | undefined): boolean {
  const ws = workoutSport(w);
  const s = sport ?? 'run';
  return ws === 'multi' ? s !== 'swim' || w.type === 'race' : ws === s;
}

/** Running sessions: the ones the pace and easy-run fine-tuning rules look at. */
export const isRunSession = (w: Pick<PlannedWorkout, 'type' | 'blocks'>) => workoutSport(w) === 'run';
