import type { Weekday } from './types';

// Chooses which weekdays to run and where the quality sessions go.
// Weekdays are 0 = Monday ... 6 = Sunday and are treated as a cycle
// (Sunday is adjacent to next Monday).

export function isAdjacent(a: number, b: number): boolean {
  const d = (a - b + 7) % 7;
  return d === 1 || d === 6;
}

function combinations<T>(items: T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]) => {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < items.length; i++) {
      acc.push(items[i]);
      pick(i + 1, acc);
      acc.pop();
    }
  };
  pick(0, []);
  return out;
}

/** Lower is better: penalises back-to-back days and uneven gaps. */
export function spacingScore(days: number[]): number {
  const n = days.length;
  if (n < 2) return 0;
  const sorted = [...days].sort((a, b) => a - b);
  const ideal = 7 / n;
  let score = 0;
  for (let i = 0; i < n; i++) {
    const gap = (sorted[(i + 1) % n] - sorted[i] + 7) % 7 || 7;
    if (gap === 1) score += 3;
    score += 0.5 * (gap - ideal) ** 2;
  }
  return score;
}

/**
 * Picks `runs` days out of the available ones, always including the long-run
 * day, spreading them as evenly as possible.
 */
export function selectRunDays(available: Weekday[], runs: number, longDay: Weekday, mustInclude: Weekday[] = []): Weekday[] {
  const days = Array.from(new Set([...available, longDay])).sort((a, b) => a - b) as Weekday[];
  if (days.length <= runs) return days;
  const others = days.filter((d) => d !== longDay);
  // Double days must be run days (as many as fit next to the long run).
  const required = mustInclude.filter((d) => d !== longDay && others.includes(d)).slice(0, runs - 1);
  let best: Weekday[] = days.slice(0, runs);
  let bestScore = Infinity;
  for (const combo of combinations(others, runs - 1)) {
    if (!required.every((d) => combo.includes(d))) continue;
    const set = [...combo, longDay].sort((a, b) => a - b) as Weekday[];
    const s = spacingScore(set);
    if (s < bestScore - 1e-9) {
      bestScore = s;
      best = set;
    }
  }
  return best;
}

/**
 * Picks up to `count` quality-session days from the run days (never the long
 * run day). Avoids the day after the long run, the day before it, and
 * back-to-back quality days. Returned in weekday order.
 */
export function selectQualityDays(runDays: Weekday[], longDay: Weekday, count: number): Weekday[] {
  const candidates = runDays.filter((d) => d !== longDay);
  const k = Math.min(count, candidates.length);
  if (k <= 0) return [];
  let best: Weekday[] = candidates.slice(0, k);
  let bestScore = Infinity;
  for (const combo of combinations(candidates, k)) {
    let s = 0;
    for (const q of combo) {
      if ((q - longDay + 7) % 7 === 1) s += 5; // day after long run
      if ((longDay - q + 7) % 7 === 1) s += 4; // day before long run
    }
    for (let i = 0; i < combo.length; i++) {
      for (let j = i + 1; j < combo.length; j++) {
        const a = combo[i];
        const b = combo[j];
        if (isAdjacent(a, b)) s += 6;
        else {
          const gap = Math.min((a - b + 7) % 7, (b - a + 7) % 7);
          if (gap === 2) s += 0.5; // fine, but 3+ days apart is nicer
        }
      }
    }
    // Small preference for quality days that follow a rest day.
    for (const q of combo) {
      const prev = ((q + 6) % 7) as Weekday;
      if (runDays.includes(prev)) s += 0.25;
    }
    if (s < bestScore - 1e-9) {
      bestScore = s;
      best = combo;
    }
  }
  return [...best].sort((a, b) => a - b);
}
