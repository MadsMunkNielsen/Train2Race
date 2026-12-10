import { round5 } from '../paces';
import { validateProfile, vdotOnDate, withEased } from '../planGenerator';
import { COMBO_NAMES, intervalWalk, tempoWalk } from '../workouts';
import { equivalents, paceOf, splits, timeAt, trainingPaces } from '../calculator';
import { formatGain, parsePace, parseSwimPace, parseTimeFor } from '../format';
import { cssFrom, indoorVersion, wattsFor } from '../triSessions';
import { growthCap, triGains, triPredictions } from '../triPlan';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  analyzeWorkout,
  applyAdjustment,
  canMoveTo,
  moveWorkout,
  racePredictions,
  weekWarnings,
  withMoves,
  computeSuggestions,
  diffDays,
  flattenBlocks,
  formatClock,
  generatePlan,
  isAdjacent,
  matchActivities,
  unmatchedByDate,
  paceRangeForZone,
  parseClock,
  parseKmInput,
  parseRaceTime,
  longestRunCap,
  predictRaceSeconds,
  selectQualityDays,
  selectRunDays,
  simulateHistory,
  simulateActivity,
  simulateLegs,
  demoGym,
  isSet,
  startOfWeek,
  vdotFromPerformance,
  weekdayOf,
  estimateBlocks,
  formatStepDuration,
  isRunSession,
  blocksLoad,
  cardioKm,
  trainsOf,
} from '../index';
import type { CompletedActivity, PlanAdjustment, PlannedWorkout, RepeatBlock, Suggestion, UserProfile, Weekday } from '../types';
import { estimateMaxHr } from '../heartRate';
import { canEase, fewerReps } from '../ease';
import { hasRun, speedKmh, sportKm, treadmillVersion } from '../treadmill';
import { hrZones, kmSplits, paceCurve } from '../runStats';
import { EXERCISES, GYM_GROUPS, brickTemplates, copySessions, liftProgress, liftedSteps, repsAtShare, moveCustomSession, namedTargets, oneRepMax, ownSports, ownTargets, sessionSubtitle, templates } from '../custom';
import { workoutSport } from '../sport';

const baseProfile: UserProfile = {
  goal: 'half',
  raceDate: '2027-02-28', // Sunday, 12 weeks
  startDate: '2026-12-07', // Monday
  runsPerWeek: 4,
  availableDays: [0, 1, 2, 3, 4, 5, 6],
  longRunDay: 6,
  injuryRisk: 'moderate',
  level: 'intermediate',
  raceResults: [{ distance: '10k', timeSec: 45 * 60 }],
  currentWeeklyKm: 30,
  longestRunKm: 16,
  doubleDays: [],
};

describe('dates', () => {
  it('handles weekdays, weeks and DST-free arithmetic', () => {
    expect(weekdayOf('2026-12-07')).toBe(0); // Monday
    expect(weekdayOf('2026-12-13')).toBe(6); // Sunday
    expect(startOfWeek('2026-12-10')).toBe('2026-12-07');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30'); // across EU DST change
    expect(diffDays('2026-12-01', '2027-01-01')).toBe(31);
  });
  it('parses race times', () => {
    expect(parseClock('45:00')).toBe(2700);
    expect(parseClock('1:35:20')).toBe(5720);
    expect(parseClock('45:70')).toBeUndefined();
    expect(parseClock('abc')).toBeUndefined();
    expect(formatClock(5720)).toBe('1:35:20');
  });
});

describe('forgiving input', () => {
  it('reads race times typed in many ways', () => {
    const cases: [string, string, number | undefined][] = [
      ['1:36:00', 'half', 5760],
      ['1.36.00', 'half', 5760],
      ['1,36,00', 'half', 5760],
      ['13600', 'half', 5760],
      ['136', 'half', 5760],
      ['1h36', 'half', 5760],
      ['22.30', '5k', 1350],
      ['2230', '5k', 1350],
      ['22', '5k', 1320],
      ['47', '10k', 2820],
      ['62:10', '10k', 3730],
      ['345', 'marathon', 13500],
      ['21.5', '5k', 1290],
      ['1,5', 'half', 5400],
      ['abc', '5k', undefined],
    ];
    for (const [text, d, want] of cases) expect([text, parseRaceTime(text, d)]).toEqual([text, want]);
  });
  it('reads km with comma or dot', () => {
    expect(parseKmInput('14,5')).toBe(14.5);
    expect(parseKmInput('30 km')).toBe(30);
    expect(parseKmInput('')).toBeUndefined();
  });
});

describe('paces (Daniels VDOT)', () => {
  it('matches the published tables for VDOT 50', () => {
    expect(vdotFromPerformance(5000, 19 * 60 + 57)).toBeCloseTo(50, 0);
    expect(Math.abs(predictRaceSeconds(50, 42195) - (3 * 3600 + 10 * 60 + 49))).toBeLessThan(30);
    const t = paceRangeForZone('threshold', 50)!;
    expect(t.fast).toBeLessThanOrEqual(255);
    expect(t.slow).toBeGreaterThanOrEqual(255); // 4:15/km
    const i = paceRangeForZone('interval', 50)!;
    expect(i.fast).toBeLessThanOrEqual(235);
    expect(i.slow).toBeGreaterThanOrEqual(235); // 3:55/km
  });
  it('orders zones from slow to fast', () => {
    const z = (name: Parameters<typeof paceRangeForZone>[0]) => paceRangeForZone(name, 45)!.fast;
    expect(z('easy')).toBeGreaterThan(z('marathon'));
    expect(z('marathon')).toBeGreaterThan(z('threshold'));
    expect(z('threshold')).toBeGreaterThan(z('interval'));
  });
});

describe('schedule', () => {
  it('spreads run days and always includes the long run day', () => {
    const days = selectRunDays([0, 1, 2, 3, 4, 5, 6], 3, 6);
    expect(days).toContain(6);
    expect(days).toHaveLength(3);
    for (let i = 0; i < days.length; i++) {
      expect(isAdjacent(days[i], days[(i + 1) % days.length])).toBe(false);
    }
  });
  it('keeps quality days away from the long run and from each other', () => {
    const run = selectRunDays([0, 1, 2, 3, 4, 5, 6], 5, 5);
    const q = selectQualityDays(run, 5, 2);
    expect(q).toHaveLength(2);
    expect(q).not.toContain(5);
    expect(isAdjacent(q[0], q[1])).toBe(false);
    expect(q.some((d) => d === 6)).toBe(false); // not the day after the long run
  });
});

describe('plan generator', () => {
  const plan = generatePlan(baseProfile, { createdAt: 'fixed' });

  it('is deterministic', () => {
    expect(generatePlan(baseProfile, { createdAt: 'fixed' })).toEqual(plan);
  });

  it('only schedules on available days, inside the plan, one per day', () => {
    const dates = plan.workouts.map((w) => w.date);
    expect(new Set(dates).size).toBe(dates.length);
    for (const w of plan.workouts) {
      expect(baseProfile.availableDays).toContain(weekdayOf(w.date));
      expect(w.date >= baseProfile.startDate).toBe(true);
      expect(w.date <= plan.raceDate).toBe(true);
    }
  });

  it('has runsPerWeek runs in full weeks with the long run on the chosen day', () => {
    for (const wk of plan.weeks.slice(0, -1)) {
      const ws = plan.workouts.filter((w) => w.week === wk.week);
      expect(ws).toHaveLength(baseProfile.runsPerWeek);
      const long = ws.filter((w) => w.type === 'long');
      expect(long).toHaveLength(1);
      expect(weekdayOf(long[0].date)).toBe(baseProfile.longRunDay);
    }
  });

  it('ends with the race on the chosen date', () => {
    const last = plan.workouts[plan.workouts.length - 1];
    expect(last.type).toBe('race');
    expect(last.date).toBe('2027-02-28');
    expect(plan.weeks).toHaveLength(12);
    // Day before the race is a rest day
    expect(plan.workouts.find((w) => w.date === addDays(plan.raceDate, -1))).toBeUndefined();
  });

  it('handles a midweek race: rest before, one sharpener, nothing after', () => {
    const p = generatePlan({ ...baseProfile, raceDate: '2027-02-24', eventName: 'Winter 10K', goal: '10k' }, { createdAt: 'fixed' });
    const last = p.workouts[p.workouts.length - 1];
    expect(last).toMatchObject({ type: 'race', date: '2027-02-24', title: 'Winter 10K' });
    expect(p.workouts.find((w) => w.date === '2027-02-23')).toBeUndefined();
    const window = p.workouts.filter((w) => w.date >= '2027-02-18' && w.date < '2027-02-24');
    expect(window.filter((w) => w.isKey)).toHaveLength(1);
    expect(window.every((w) => w.type !== 'long')).toBe(true);
  });

  it('starts later when the race is more than 30 weeks away', () => {
    const p = generatePlan({ ...baseProfile, goal: 'marathon', raceDate: '2027-12-05' }, { createdAt: 'fixed' });
    expect(p.weeks).toHaveLength(30);
    expect(p.startDate > baseProfile.startDate).toBe(true);
    expect(p.workouts[0].date >= p.startDate).toBe(true);
  });

  it('describes every running step by distance, rests as timed walks, and shows one target pace', () => {
    let walks = 0;
    for (const w of plan.workouts) {
      for (const s of flattenBlocks(w.blocks)) {
        if (s.zone === 'walk') {
          walks++;
          expect(s.duration.kind).toBe('time');
          const sec = (s.duration as { seconds: number }).seconds;
          expect(sec % 15).toBe(0);
          expect(sec).toBeGreaterThanOrEqual(30);
          expect(sec).toBeLessThanOrEqual(180);
          expect(s.pace).toBeUndefined();
          continue;
        }
        expect(s.duration.kind).toBe('distance');
        // The only running rest left is a fartlek float.
        if (s.role === 'recover') expect(w.type).toBe('fartlek');
        if (s.pace) {
          expect(s.pace.target).toBeGreaterThanOrEqual(s.pace.fast);
          expect(s.pace.target).toBeLessThanOrEqual(s.pace.slow);
        }
      }
      expect(w.subtitle).not.toMatch(/min|\bs\b/);
    }
    expect(walks).toBeGreaterThan(0);
  });

  it('never puts two quality sessions on consecutive days', () => {
    const key = plan.workouts.filter((w) => w.isKey && w.type !== 'race').map((w) => w.date);
    for (let i = 1; i < key.length; i++) expect(diffDays(key[i - 1], key[i])).toBeGreaterThan(1);
  });

  it('progresses volume gradually and tapers', () => {
    const km = plan.weeks.map((w) => w.targetKm);
    const peak = Math.max(...km);
    expect(km[0]).toBeLessThan(peak);
    expect(plan.weeks.filter((w) => w.cutback).length).toBeGreaterThan(0);
    const taper = plan.weeks.filter((w) => w.phase === 'taper');
    expect(taper.length).toBeGreaterThan(0);
    expect(taper[0].targetKm).toBeLessThan(peak);
    // long runs build up
    const longs = plan.workouts.filter((w) => w.type === 'long').map((w) => w.distanceKm);
    expect(Math.max(...longs)).toBeGreaterThan(longs[0]);
    expect(Math.max(...longs)).toBeLessThanOrEqual(22);
  });

  it('shrinks the hard sessions in the taper instead of squeezing out the easy runs', () => {
    const p = generatePlan(
      { ...baseProfile, goal: 'marathon', level: 'pro', runsPerWeek: 6, raceResults: [{ distance: 'half', timeSec: 85 * 60 }], currentWeeklyKm: 60, longestRunKm: 24, raceDate: '2027-04-18', doubleDays: [2] },
      { createdAt: 'fixed' },
    );
    const before = p.workouts.filter((w) => w.date < p.weeks.find((k) => k.phase === 'taper')!.startDate);
    const biggestKey = Math.max(...before.filter((w) => w.isKey).map((w) => w.distanceKm));
    const longestEasy = Math.max(...before.filter((w) => w.type === 'easy').map((w) => w.distanceKm));
    const taper = p.workouts.filter((w) => w.date < addDays(p.raceDate, -6) && p.weeks[w.week - 1].phase === 'taper');
    expect(taper.length).toBeGreaterThan(0);
    for (const w of taper.filter((x) => x.isKey)) expect(w.distanceKm).toBeLessThan(biggestKey);
    for (const w of taper.filter((x) => x.type === 'easy')) expect(w.distanceKm).toBeGreaterThanOrEqual(longestEasy * 0.5);
  });

  it('is gentler for injury-prone runners', () => {
    const risky = generatePlan({ ...baseProfile, injuryRisk: 'high' }, { createdAt: 'fixed' });
    const sum = (p: typeof plan) => p.weeks.reduce((s, w) => s + w.targetKm, 0);
    expect(sum(risky)).toBeLessThan(sum(plan));
    expect(risky.workouts.filter((w) => w.isKey).length).toBeLessThan(plan.workouts.filter((w) => w.isKey).length);
  });

  it('respects a limited schedule (2 runs on fixed days)', () => {
    const p = generatePlan(
      { ...baseProfile, goal: '10k', raceDate: '2027-01-31', runsPerWeek: 2, availableDays: [2, 6], longRunDay: 6 },
      { createdAt: 'fixed' },
    );
    for (const w of p.workouts) expect([2, 6]).toContain(weekdayOf(w.date) as Weekday);
  });

  it('handles every goal and runs/week combination', () => {
    for (const goal of ['5k', '10k', 'half', 'marathon'] as const) {
      for (let runs = 2; runs <= 6; runs++) {
        for (const risk of ['low', 'moderate', 'high'] as const) {
          const p = generatePlan(
            { ...baseProfile, goal, runsPerWeek: runs, injuryRisk: risk, raceDate: '2027-03-27', startDate: '2026-12-09' },
            { createdAt: 'fixed' },
          );
          expect(p.workouts.length).toBeGreaterThan(0);
          for (const w of p.workouts) {
            expect(Number.isFinite(w.distanceKm)).toBe(true);
            expect(w.distanceKm).toBeGreaterThan(0);
            expect(w.durationMin).toBeGreaterThan(0);
            for (const s of flattenBlocks(w.blocks)) {
              if (s.pace) expect(s.pace.fast).toBeLessThanOrEqual(s.pace.slow);
            }
          }
          const dates = p.workouts.map((w) => w.date);
          expect(new Set(dates).size).toBe(dates.length);
        }
      }
    }
  });

  it('applies a pace adjustment only from its start date', () => {
    const from = '2027-01-10';
    const adjusted = applyAdjustment(plan, { kind: 'pace', fromDate: from, vdotDelta: -2, reason: 'test' });
    const before = (p: typeof plan) => p.workouts.filter((w) => w.date < from);
    expect(before(adjusted)).toEqual(before(plan));
    const firstKeyAfter = plan.workouts.find((w) => w.date >= from && w.isKey)!;
    const adjustedKey = adjusted.workouts.find((w) => w.id === firstKeyAfter.id)!;
    const workPace = (w: typeof firstKeyAfter) => flattenBlocks(w.blocks).find((s) => s.role === 'work')!.pace!.fast;
    expect(workPace(adjustedKey)).toBeGreaterThan(workPace(firstKeyAfter)); // slower
  });

  it('applies a volume adjustment to easy and long runs in the window', () => {
    const adj = { kind: 'volume' as const, fromDate: '2027-01-04', toDate: '2027-01-17', factor: 0.8, reason: 'test' };
    const adjusted = applyAdjustment(plan, adj);
    const km = (p: typeof plan) =>
      p.workouts
        .filter((w) => w.date >= adj.fromDate && w.date <= adj.toDate && (w.type === 'easy' || w.type === 'long'))
        .reduce((s, w) => s + w.distanceKm, 0);
    expect(km(adjusted)).toBeLessThan(km(plan) * 0.9);
  });
});

describe('setup choices', () => {
  const nonRace = (p: ReturnType<typeof generatePlan>) => p.workouts.filter((w) => w.type !== 'race');

  it('starts from the weekly km the runner gives', () => {
    for (const km of [15, 30, 55]) {
      const p = generatePlan({ ...baseProfile, currentWeeklyKm: km }, { createdAt: 'fixed' });
      expect(Math.abs(p.weeks[0].targetKm - km)).toBeLessThanOrEqual(Math.max(4, km * 0.15));
    }
  });

  it('never makes a run more than 10 % longer than the longest of the last 90 days, per 90 days', () => {
    const p = generatePlan(
      { ...baseProfile, goal: 'marathon', raceDate: '2027-06-27', longestRunKm: 14, currentWeeklyKm: 40 },
      { createdAt: 'fixed' },
    );
    expect(longestRunCap(p.profile, '2026-12-07')).toBe(15.4);
    expect(longestRunCap(p.profile, '2027-03-07')).toBe(16.9); // day 90: 14 × 1.1²
    for (const w of nonRace(p)) {
      const days = diffDays(p.profile.startDate, w.date);
      const cap = 14 * 1.1 ** (Math.floor(days / 90) + 1);
      expect([w.date, w.distanceKm <= cap + 0.05]).toEqual([w.date, true]);
    }
    const longs = p.workouts.filter((w) => w.type === 'long').map((w) => w.distanceKm);
    expect(Math.max(...longs)).toBeGreaterThan(15.4); // it does grow after the first 90 days
  });

  it('makes harder plans for higher levels', () => {
    const at = (level: UserProfile['level']) =>
      generatePlan({ ...baseProfile, level, runsPerWeek: 5, injuryRisk: 'low' }, { createdAt: 'fixed' });
    const keyKm = (p: ReturnType<typeof generatePlan>) =>
      p.workouts.filter((w) => w.isKey && w.type !== 'race').reduce((s, w) => s + w.distanceKm, 0);
    const keys = (p: ReturnType<typeof generatePlan>) => p.workouts.filter((w) => w.isKey).length;
    const b = at('beginner');
    const i = at('intermediate');
    const pr = at('pro');
    const pp = at('proPlus');
    expect(keyKm(b)).toBeLessThan(keyKm(i));
    expect(keyKm(i)).toBeLessThan(keyKm(pr));
    expect(keys(pp)).toBeGreaterThan(keys(pr));
    expect(Math.max(...pp.weeks.map((w) => w.targetKm))).toBeGreaterThan(Math.max(...b.weeks.map((w) => w.targetKm)));
  });

  it('adds evening runs only on the chosen double days', () => {
    const p = generatePlan({ ...baseProfile, runsPerWeek: 5, level: 'pro', doubleDays: [1, 3] }, { createdAt: 'fixed' });
    const pm = p.workouts.filter((w) => w.slot === 'pm');
    expect(pm.length).toBeGreaterThan(8);
    for (const w of pm) {
      expect([1, 3]).toContain(weekdayOf(w.date));
      expect(w.id).toBe(`w-${w.date}-pm`);
      const am = p.workouts.find((x) => x.date === w.date && x.slot === 'am');
      expect(am).toBeDefined();
      expect(w.date < addDays(p.raceDate, -6)).toBe(true);
    }
    const ids = p.workouts.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    // the double days are always run days
    for (const wk of p.weeks.slice(1, -2)) {
      const days = p.workouts.filter((w) => w.week === wk.week).map((w) => weekdayOf(w.date));
      expect(days).toContain(1);
      expect(days).toContain(3);
    }
  });

  it('has no hill sessions and mixes interval and tempo formats', () => {
    const p = generatePlan({ ...baseProfile, raceDate: '2027-04-25', runsPerWeek: 5 }, { createdAt: 'fixed' });
    const titles = new Set(p.workouts.map((w) => w.title));
    expect([...titles].some((t) => /hill/i.test(t))).toBe(false);
    const plain = new Set([...titles].map((t) => t.replace(/\u00A0/g, ' ')));
    for (const t of ['Pyramid intervals', 'Drop set', 'Tempo', 'Over/unders', 'Cruise intervals', 'On/off kilometres', 'Progressive run']) {
      expect([t, plain.has(t)]).toEqual([t, true]);
    }
    expect([...plain].some((t) => / repeats$/.test(t))).toBe(true);
    expect([...plain].some((t) => /^Rolling \d+s$/.test(t))).toBe(true);
    expect([...plain].some((t) => /^Tempo \d(-\d)+$/.test(t))).toBe(true);

    // "X into Y": a block of X reps, a 60 s rest, then a block of Y reps; distances are never rescaled
    const combos = p.workouts.filter((w) => /\sinto\s/.test(w.title));
    expect(new Set(combos.map((w) => w.title)).size).toBeGreaterThanOrEqual(3);
    for (const c of combos) {
      expect(COMBO_NAMES).toContain(c.title.replace(/\u00A0/g, ' '));
      const repeats = c.blocks.filter((b) => b.kind === 'repeat');
      expect(repeats.length).toBe(2);
      const i1 = c.blocks.indexOf(repeats[0]);
      const between = c.blocks[i1 + 1];
      expect(between.kind === 'step' && between.zone === 'walk' && (between.duration as { seconds: number }).seconds).toBe(60);
    }

    // drop set: each distance twice, 5 s/km faster every block, 90 s walks
    const drop = p.workouts.find((w) => w.title === 'Drop set')!;
    const blocks = drop.blocks.filter((b): b is RepeatBlock => b.kind === 'repeat');
    expect(blocks.every((b) => b.count === 2)).toBe(true);
    const paces = blocks.map((b) => b.steps[0].pace!.target);
    for (let i = 1; i < paces.length; i++) expect(paces[i - 1] - paces[i]).toBe(5);
    expect(blocks.every((b) => (b.steps[1].duration as { seconds: number }).seconds === 90)).toBe(true);
  });

  it('sets walking rests by rep length, as Runna does', () => {
    expect([200, 400, 600, 800, 1000, 1200, 1600].map(intervalWalk)).toEqual([60, 60, 90, 90, 90, 120, 120]);
    expect([1000, 2000, 3000, 5000].map(tempoWalk)).toEqual([90, 120, 180, 180]);
    const p = generatePlan({ ...baseProfile, raceDate: '2027-04-25', runsPerWeek: 5 }, { createdAt: 'fixed' });
    for (const w of p.workouts.filter((x) => x.type === 'intervals')) {
      // interval sessions walk 90 s after the warm-up
      expect(w.blocks[1].kind === 'step' && w.blocks[1].zone === 'walk').toBe(true);
    }
    for (const w of p.workouts.filter((x) => x.type === 'fartlek' || x.title === 'Over/unders' || x.title === 'On/off kilometres')) {
      // continuous sets: no walk inside the set, one 90 s walk after it
      const rep = w.blocks.find((b): b is RepeatBlock => b.kind === 'repeat')!;
      expect(rep.steps.some((x) => x.zone === 'walk')).toBe(false);
      const after = w.blocks[w.blocks.indexOf(rep) + 1];
      expect(after.kind === 'step' && after.zone === 'walk' && (after.duration as { seconds: number }).seconds).toBe(90);
    }
  });

  it('builds every long run from blocks', () => {
    const p = generatePlan({ ...baseProfile, raceDate: '2027-04-25', runsPerWeek: 5 }, { createdAt: 'fixed' });
    const longs = p.workouts.filter((w) => w.type === 'long');
    const kinds = new Set<string>();
    for (const w of longs) {
      expect(w.blocks.length).toBeGreaterThanOrEqual(3);
      expect(w.blocks.some((b) => b.kind === 'step' && b.zone !== 'easy')).toBe(true);
      const km = w.blocks.reduce((a, b) => a + (b.kind === 'step' && b.duration.kind === 'distance' ? b.duration.meters : 0), 0) / 1000;
      expect(km).toBeCloseTo(w.distanceKm, 1);
      kinds.add(w.title.replace(/^[\d.]+\s/, ''));
    }
    expect(kinds).toEqual(new Set(['km progressive long run', 'km block long run', 'km long run']));
    // The taper's long run is easy with a marathon-pace finish, and shorter than the longest before it.
    const longest = Math.max(...longs.filter((w) => w.phase !== 'taper').map((w) => w.distanceKm));
    const taper = longs.filter((w) => w.phase === 'taper');
    expect(taper.length).toBeGreaterThan(0);
    for (const w of taper) {
      expect(w.title).toMatch(/km long run$/);
      expect(w.distanceKm).toBeLessThan(longest);
    }
  });
});

describe('rearranging and race estimates', () => {
  const plan = generatePlan(baseProfile, { createdAt: 'fixed' });
  const week3 = plan.workouts.filter((w) => w.week === 3);

  it('swaps two sessions in a week and keeps everything else', () => {
    const [a, b] = week3;
    const moved = withMoves(plan, moveWorkout(plan, a.id, b.date));
    expect(moved.workouts.find((w) => w.id === a.id)!.date).toBe(b.date);
    expect(moved.workouts.find((w) => w.id === b.id)!.date).toBe(a.date);
    expect(moved.workouts.filter((w) => w.week !== 3)).toEqual(plan.workouts.filter((w) => w.week !== 3));
    // swapping back clears the moves
    const back = withMoves(moved, moveWorkout(moved, a.id, a.date));
    expect(back.moves).toEqual({});
  });

  it('moves a session onto a rest day and keeps it through adjustments', () => {
    const w = week3[0];
    const rest = Array.from({ length: 7 }, (_, i) => addDays(plan.weeks[2].startDate, i)).find(
      (d) => !week3.some((x) => x.date === d) && canMoveTo(plan, w, d, '2026-12-01'),
    )!;
    const moved = withMoves(plan, moveWorkout(plan, w.id, rest));
    expect(moved.workouts.find((x) => x.id === w.id)!.date).toBe(rest);
    const adjusted = applyAdjustment(moved, { kind: 'pace', fromDate: '2026-12-01', vdotDelta: -1, reason: 't' });
    expect(adjusted.workouts.find((x) => x.id === w.id)!.date).toBe(rest);
  });

  it('only allows moves within the week, from today on, never the race', () => {
    const w = week3[0];
    expect(canMoveTo(plan, w, addDays(w.date, 7), '2026-12-01')).toBe(false);
    expect(canMoveTo(plan, w, addDays(plan.weeks[2].startDate, 6), addDays(w.date, 1))).toBe(false);
    const race = plan.workouts[plan.workouts.length - 1];
    expect(canMoveTo(plan, race, addDays(race.date, -1), '2026-12-01')).toBe(false);
  });

  it('warns about hard sessions on consecutive days', () => {
    const key = week3.find((w) => w.isKey)!;
    const long = week3.find((w) => w.type === 'long')!;
    const moved = withMoves(plan, moveWorkout(plan, key.id, addDays(long.date, -1)));
    expect(weekWarnings(moved, 3).length).toBeGreaterThan(0);
    expect(weekWarnings(plan, 3)).toEqual([]);
  });

  it('estimates race times now and on race day', () => {
    const p = racePredictions(plan, '2026-12-08');
    expect(p.map((x) => x.distance)).toEqual(['5k', '10k', 'half', 'marathon']);
    for (const x of p) expect(x.raceDay).toBeLessThan(x.now);
    const tenK = p.find((x) => x.distance === '10k')!;
    expect(Math.abs(tenK.now - 45 * 60)).toBeLessThan(90);
  });

  it('keeps race-day estimates ahead of today after accepting slower paces', () => {
    const adjusted = applyAdjustment(plan, { kind: 'pace', fromDate: '2026-12-29', vdotDelta: -2, reason: 't' });
    for (const x of racePredictions(adjusted, '2026-12-28')) expect(x.raceDay).toBeLessThanOrEqual(x.now);
  });
});

describe('matching and analysis', () => {
  const plan = generatePlan(baseProfile, { createdAt: 'fixed' });
  const interval = plan.workouts.find((w) => w.type === 'intervals')!;

  it('matches on the planned day only', () => {
    const run = (id: string, date: string, time = '07:00'): CompletedActivity => ({ id, source: 'demo', startTime: `${date}T${time}:00`, date, distanceM: 9000, durationS: 2800 });
    const rest = addDays(interval.date, -1);
    expect(plan.workouts.some((w) => w.date === rest)).toBe(false);
    // A run on a rest day ticks off nothing, not even the session the next day.
    const m = matchActivities(plan.workouts, [run('rest', rest, '18:36')]);
    expect(m.size).toBe(0);
    expect(unmatchedByDate([run('rest', rest)], m).get(rest)?.map((a) => a.id)).toEqual(['rest']);
    expect(matchActivities(plan.workouts, [run('a', interval.date)]).get(interval.id)?.id).toBe('a');
  });

  it('connects an activity to a session by hand, once', () => {
    const run = (id: string, date: string): CompletedActivity => ({ id, source: 'demo', startTime: `${date}T07:00:00`, date, distanceM: 9000, durationS: 2800 });
    const rest = addDays(interval.date, -1);
    const acts = [run('early', rest), run('same', interval.date)];
    // The rest-day run completes the interval session; the same-day run is then left grey.
    const m = matchActivities(plan.workouts, acts, { [interval.id]: 'early' });
    expect(m.get(interval.id)?.id).toBe('early');
    expect(unmatchedByDate(acts, m).get(interval.date)?.map((a) => a.id)).toEqual(['same']);
    // One activity, two links: only the first counts. Links to a missing session or activity are ignored.
    const other = plan.workouts.find((w) => w.date > interval.date)!;
    const twice = matchActivities(plan.workouts, acts, { [interval.id]: 'early', [other.id]: 'early', gone: 'same', [plan.workouts[0].id]: 'nope' });
    expect([...twice.values()].filter((a) => a.id === 'early')).toHaveLength(1);
    expect(twice.get(other.id)).toBeUndefined();
  });

  it('picks the morning or evening session of a double day by start time', () => {
    const p = generatePlan({ ...baseProfile, runsPerWeek: 5, level: 'pro', doubleDays: [1, 3] }, { createdAt: 'fixed' });
    const pm = p.workouts.find((w) => w.slot === 'pm')!;
    const am = p.workouts.find((w) => w.date === pm.date && w.slot === 'am')!;
    const at = (id: string, time: string): CompletedActivity => ({ id, source: 'demo', startTime: `${pm.date}T${time}:00`, date: pm.date, distanceM: 5000, durationS: 1800 });
    // One evening run: the evening session.
    let m = matchActivities(p.workouts, [at('e', '18:30')]);
    expect(m.get(pm.id)?.id).toBe('e');
    expect(m.has(am.id)).toBe(false);
    // One morning run: the morning session.
    m = matchActivities(p.workouts, [at('m', '06:45')]);
    expect(m.get(am.id)?.id).toBe('m');
    // Two evening runs: the second takes the morning session that is left.
    m = matchActivities(p.workouts, [at('e1', '17:00'), at('e2', '19:00')]);
    expect([m.get(pm.id)?.id, m.get(am.id)?.id]).toEqual(['e1', 'e2']);
  });

  it('judges each interval when laps line up with the steps', () => {
    const rand = () => 0.5;
    const onTarget = analyzeWorkout(interval, simulateActivity(interval, plan, { keySlowdown: 0, rand }));
    expect(onTarget.lapsMatched).toBe(true);
    expect(Math.abs(onTarget.workDeviation!)).toBeLessThan(0.01);
    const slow = analyzeWorkout(interval, simulateActivity(interval, plan, { keySlowdown: 0.06, rand }));
    expect(slow.workDeviation!).toBeGreaterThan(0.03);
  });
});

describe('fine-tuning suggestions', () => {
  const today = '2026-12-28';
  const plan = generatePlan({ ...baseProfile, startDate: '2026-12-07' }, { createdAt: 'fixed' });

  it('suggests nothing without synced runs', () => {
    expect(computeSuggestions({ plan, activities: [], skipped: {}, suggestions: [], today })).toEqual([]);
  });

  it('suggests nothing when the runner is on target', () => {
    const acts = simulateHistory(plan, today, { keySlowdown: 0 });
    const s = computeSuggestions({ plan, activities: acts, skipped: {}, suggestions: [], today });
    expect(s.filter((x) => x.kind === 'paceDown' || x.kind === 'volumeDown')).toEqual([]);
  });

  it('suggests easier paces when key sessions are too slow', () => {
    const acts = simulateHistory(plan, today, { keySlowdown: 0.06 });
    const s = computeSuggestions({ plan, activities: acts, skipped: {}, suggestions: [], today });
    const down = s.find((x) => x.kind === 'paceDown');
    expect(down).toBeDefined();
    expect(down!.adjustment).toMatchObject({ kind: 'pace', fromDate: '2026-12-29' });
    expect((down!.adjustment as { vdotDelta: number }).vdotDelta).toBeLessThan(0);
    expect(down!.preview!.length).toBeGreaterThan(0);
  });

  it('suggests faster paces when key sessions are consistently fast', () => {
    const acts = simulateHistory(plan, today, { keySlowdown: -0.07 });
    const s = computeSuggestions({ plan, activities: acts, skipped: {}, suggestions: [], today });
    expect(s.find((x) => x.kind === 'paceUp')).toBeDefined();
  });

  it('suggests reducing volume after missed sessions', () => {
    const lastWeek = plan.workouts.filter((w) => w.date < today && w.date >= addDays(today, -7)).map((w) => w.date);
    const acts = simulateHistory(plan, today, { missDates: lastWeek.slice(0, 2) });
    const s = computeSuggestions({ plan, activities: acts, skipped: {}, suggestions: [], today });
    expect(s.find((x) => x.kind === 'volumeDown')).toBeDefined();
  });

  it('does not repeat a suggestion that is pending or was just handled', () => {
    const acts = simulateHistory(plan, today, { keySlowdown: 0.06 });
    const first = computeSuggestions({ plan, activities: acts, skipped: {}, suggestions: [], today });
    const handled: Suggestion[] = first.map((s) => ({ ...s, status: 'accepted', resolvedAt: today }));
    const again = computeSuggestions({ plan, activities: acts, skipped: {}, suggestions: handled, today: addDays(today, 2) });
    expect(again.find((x) => x.kind === 'paceDown')).toBeUndefined();
  });
});

describe('pace rounding', () => {
  it('rounds every target pace to 5 s/km and gives the watch a ±5 s band', () => {
    const zones = ['recovery', 'easy', 'steady', 'marathon', 'half', 'tenK', 'fiveK', 'threshold', 'interval', 'repetition'] as const;
    for (const vdot of [32, 41.3, 47.7, 55, 63.2]) {
      for (const z of zones) {
        const r = paceRangeForZone(z, vdot)!;
        expect(r.target % 5).toBe(0);
        expect(r.target - r.fast).toBe(5);
        expect(r.slow - r.target).toBe(5);
      }
    }
  });
  it('rounds to the nearest 5 s', () => {
    expect(round5(293)).toBe(295);
    expect(round5(292)).toBe(290);
  });
});

describe('time trials', () => {
  const p = generatePlan({ ...baseProfile, raceDate: '2027-05-30', startDate: '2026-12-07' }, { createdAt: 'fixed' });
  const trials = p.workouts.filter((w) => w.type === 'timeTrial');

  it('puts a time trial in every other lighter week, away from the race', () => {
    const cutbacks = p.weeks.filter((w) => w.cutback).map((w) => w.week);
    const trialWeeks = trials.map((w) => w.week);
    expect(trialWeeks.length).toBeGreaterThan(0);
    for (const wk of trialWeeks) expect(cutbacks).toContain(wk);
    expect(trialWeeks).toEqual(cutbacks.filter((_, i) => i % 2 === 0).filter((wk) => trialWeeks.includes(wk)));
    for (const t of trials) expect(diffDays(t.date, p.raceDate)).toBeGreaterThanOrEqual(21);
  });

  it('tests a standard distance a little slower than the estimated race pace', () => {
    for (const t of trials) {
      const step = flattenBlocks(t.blocks).find((x) => x.zone === 'trial')!;
      const m = (step.duration as { meters: number }).meters;
      expect([3000, 5000, 10000]).toContain(m);
      const est = predictRaceSeconds(vdotOnDate(p, t.date), m) / (m / 1000);
      expect(step.pace!.target % 5).toBe(0);
      expect(step.pace!.target - est).toBeGreaterThan(2);
      expect(step.pace!.target - est).toBeLessThan(12);
      const steps = flattenBlocks(t.blocks).map((x) => x.zone);
      expect(steps).toEqual(['easy', 'walk', 'trial', 'walk', 'easy']);
    }
  });

  it('updates the paces from the result', () => {
    const t = trials[0];
    const today = addDays(t.date, 1);
    const run = (slow: number) => [simulateActivity(t, p, { keySlowdown: slow, rand: () => 0.5 })];
    const up = computeSuggestions({ plan: p, activities: run(-0.05), skipped: {}, suggestions: [], today });
    expect(up.find((x) => x.kind === 'paceUp')?.title).toBe('Time trial: raise your paces');
    const down = computeSuggestions({ plan: p, activities: run(0.07), skipped: {}, suggestions: [], today });
    expect(down.find((x) => x.kind === 'paceDown')?.title).toBe('Time trial: ease your paces');
    const ok = computeSuggestions({ plan: p, activities: run(0), skipped: {}, suggestions: [], today });
    expect(ok.filter((x) => x.kind === 'paceUp' || x.kind === 'paceDown')).toEqual([]);
  });
});

describe('calculator', () => {
  it('reads paces and times typed loosely', () => {
    for (const t of ['4:30', '4.30', '4,30', '430', '4.5']) expect(parsePace(t)).toBe(270);
    expect(parseTimeFor('45', 10000)).toBe(2700);
    expect(parseTimeFor('1.32.10', 21097.5)).toBe(5530);
    expect(parseTimeFor('2000', 5000)).toBe(1200);
  });

  it('works out pace, time and splits', () => {
    expect(paceOf(10000, 2700)).toBe(270);
    expect(timeAt(21097.5, 270)).toBeCloseTo(5696.3, 1);
    const s = splits(10000, 300, 1000);
    expect(s.length).toBe(10);
    expect(s[9]).toEqual({ at: 10000, seconds: 3000 });
  });

  it('gives Daniels equivalents: 5 km in 20:00', () => {
    const eq = equivalents(5000, 1200);
    expect(eq.vdot).toBeGreaterThan(49.5);
    expect(eq.vdot).toBeLessThan(50.2);
    const row = (k: string) => eq.rows.find((r) => r.key === k)!.seconds;
    expect(row('5k')).toBe(1200);
    // Daniels' tables, VDOT ≈ 50: 10 km ≈ 41:30, half ≈ 1:31:40, marathon ≈ 3:10:40
    expect(Math.abs(row('10k') - (41 * 60 + 30))).toBeLessThan(20);
    expect(Math.abs(row('half') - (91 * 60 + 40))).toBeLessThan(60);
    expect(Math.abs(row('marathon') - (3 * 3600 + 10 * 60 + 40))).toBeLessThan(150);
    expect(trainingPaces(eq.vdot).map((t) => t.zone)).toEqual(['easy', 'marathon', 'threshold', 'interval', 'repetition']);
  });
});

describe('Ironman plans', () => {
  const triProfile = (distance: 'im703' | 'im', raceDate: string): UserProfile => ({
    ...baseProfile,
    program: 'tri',
    goal: distance === 'im703' ? 'half' : 'marathon',
    raceDate,
    startDate: '2026-12-07',
    runsPerWeek: 3,
    availableDays: [0, 1, 2, 3, 4, 5, 6],
    longRunDay: 6,
    doubleDays: [1, 3],
    currentWeeklyKm: 25,
    longestRunKm: 14,
    tri: {
      distance,
      swimsPerWeek: 3,
      bikesPerWeek: 3,
      longRideDay: 5,
      swimWeeklyM: 5000,
      bikeWeeklyKm: 120,
      longestSwimM: 2000,
      longestRideKm: 70,
      ftp: 240,
      rideSpeed: 29,
      swimPace: 115,
    },
  });
  it('builds a plan of up to a year, growing over the whole year', () => {
    // Race 55 weeks away: training starts 52 weeks before it.
    const p = generatePlan(triProfile('im', '2027-12-26'), { createdAt: 'fixed' });
    expect(p.weeks).toHaveLength(52);
    expect(p.startDate).toBe('2026-12-28');
    const phaseWeeks = (ph: string) => p.weeks.filter((w) => w.phase === ph).length;
    expect(phaseWeeks('peak')).toBe(8);
    expect(phaseWeeks('build')).toBe(12);
    expect(phaseWeeks('base')).toBe(29);
    // The biggest week comes late (not in base), and three months in is still well below it.
    const hours = p.weeks.map((w) => w.hours ?? 0);
    const top = Math.max(...hours);
    expect(p.weeks[hours.indexOf(top)].phase).not.toBe('base');
    expect(hours[12]).toBeLessThan(top * 0.8);
  });

  const half = generatePlan(triProfile('im703', '2027-04-25'), { createdAt: 'fixed' });
  const full = generatePlan(triProfile('im', '2027-06-27'), { createdAt: 'fixed' });
  const sportOfType = (t: string) => (t === 'swim' ? 'swim' : t === 'bike' || t === 'brick' ? 'bike' : 'run');

  it('gives every full week the sessions asked for, per sport', () => {
    for (const p of [half, full]) {
      for (const wk of p.weeks.slice(1, -1)) {
        const ws = p.workouts.filter((w) => w.week === wk.week);
        const count = (sport: string) => ws.filter((w) => sportOfType(w.type) === sport).length;
        expect([wk.week, count('swim')]).toEqual([wk.week, 3]);
        expect([wk.week, count('bike')]).toEqual([wk.week, 3]);
        // a brick's run replaces one easy run
        const bricks = ws.filter((w) => w.type === 'brick').length;
        expect([wk.week, count('run') + bricks]).toEqual([wk.week, 3]);
      }
    }
  });

  it('never puts two sessions of one sport on a day when the week has room', () => {
    for (const p of [half, full]) {
      for (const wk of p.weeks.slice(1, -1)) {
        const byDate = new Map<string, string[]>();
        for (const w of p.workouts.filter((x) => x.week === wk.week)) byDate.set(w.date, [...(byDate.get(w.date) ?? []), sportOfType(w.type)]);
        for (const [date, sports] of byDate) expect([date, new Set(sports).size]).toEqual([date, sports.length]);
      }
    }
  });

  it('uses double days for two sessions and keeps other days to one', () => {
    for (const p of [half, full]) {
      const byDate = new Map<string, number>();
      for (const w of p.workouts) byDate.set(w.date, (byDate.get(w.date) ?? 0) + 1);
      for (const [date, n] of byDate) {
        const doubleDay = [1, 3].includes(weekdayOf(date));
        expect(n).toBeLessThanOrEqual(doubleDay ? 2 : 1);
      }
      for (const w of p.workouts.filter((x) => x.slot === 'pm')) expect([1, 3]).toContain(weekdayOf(w.date));
    }
  });

  it('keeps long runs to the 90-day rule and rides and swims to 10 % per two weeks', () => {
    for (const p of [half, full]) {
      const t = p.profile.tri!;
      for (const w of p.workouts.filter((x) => x.type !== 'race')) {
        const sum = (sport: string) =>
          w.blocks.reduce((a, b) => {
            const steps = b.kind === 'step' ? [b] : b.steps;
            const times = b.kind === 'step' ? 1 : b.count;
            return a + times * steps.reduce((m, st) => m + ((st.sport ?? 'run') === sport && st.duration.kind === 'distance' ? st.duration.meters : 0), 0);
          }, 0);
        expect(sum('run') / 1000).toBeLessThanOrEqual(growthCap(p.profile.longestRunKm, 5, p.profile.startDate, w.date) + 0.05);
        expect(sum('bike') / 1000).toBeLessThanOrEqual(growthCap(t.longestRideKm, 20, p.profile.startDate, w.date, 14) + 0.5);
        expect(sum('swim')).toBeLessThanOrEqual(growthCap(t.longestSwimM, 1000, p.profile.startDate, w.date, 14) + 1);
      }
    }
  });

  it('sets bike power from FTP and swim paces from the usual pace', () => {
    for (const w of full.workouts) {
      for (const s of flattenBlocks(w.blocks)) {
        if (s.sport === 'bike' && s.zone !== 'rest') {
          expect(s.duration.kind).toBe('distance');
          expect(s.power!.target % 5).toBe(0);
          expect(s.power!.low).toBeLessThan(s.power!.target);
          expect(s.power!.high).toBeGreaterThan(s.power!.target);
        }
        if (s.sport === 'swim' && s.zone !== 'sDrill' && s.zone !== 'rest') expect(Number.isInteger(s.swim!.target)).toBe(true);
      }
    }
    expect(wattsFor({ ftp: 240, distance: 'im703' }, 'pRace')).toBe(185); // 78 %
    expect(wattsFor({ ftp: 240, distance: 'im' }, 'pRace')).toBe(170); // 70 %
    expect(cssFrom(115)).toBe(109);
    for (const t of ['1:55', '1.55', '155', '1,55']) expect(parseSwimPace(t)).toBe(115);
    expect(parseSwimPace('2:10')).toBe(130);
  });

  it('has bricks in build and peak and a race day with all three legs', () => {
    expect(half.workouts.some((w) => w.type === 'brick' && w.phase === 'peak')).toBe(true);
    const race = full.workouts[full.workouts.length - 1];
    expect(race.type).toBe('race');
    expect(race.date).toBe('2027-06-27');
    const legs = flattenBlocks(race.blocks).map((s) => `${s.sport}:${s.duration.kind === 'distance' ? s.duration.meters : 'T'}`);
    expect(legs).toEqual(['swim:3800', 'bike:T', 'bike:180000', 'run:T', 'run:42200']);
    expect(race.subtitle).toMatch(/target \d+:\d\d:\d\d/);
    const est = triPredictions(full, '2026-12-07', vdotOnDate).raceDay;
    expect(est.total).toBeCloseTo(est.swim + est.t1 + est.bike + est.t2 + est.run, 5);
  });

  it('turns a ride into an indoor version in minutes', () => {
    const ride = full.workouts.find((w) => w.type === 'bike')!;
    const indoor = flattenBlocks(indoorVersion(ride.blocks));
    expect(indoor.every((s) => s.duration.kind === 'time' && s.duration.seconds % 60 === 0)).toBe(true);
    expect(indoor.map((s) => s.power?.target)).toEqual(flattenBlocks(ride.blocks).map((s) => s.power?.target));
  });

  it('only lets a ride complete a ride and a run complete a run', () => {
    const day = half.workouts.find((w) => w.type === 'bike')!;
    const ride = { ...simulateActivity(day, half, { keySlowdown: 0, rand: () => 0.5 }) };
    expect(ride.sport).toBe('bike');
    const runDay = half.workouts.find((w) => w.type === 'easy')!;
    const wrong = { ...ride, id: 'x', date: runDay.date };
    expect(matchActivities([runDay], [wrong]).size).toBe(0);
    expect(matchActivities([day], [ride]).get(day.id)?.id).toBe(ride.id);
  });

  it('joins a brick\'s ride and run, and judges each step in its own sport', () => {
    const brick = full.workouts.find((w) => w.type === 'brick')!;
    const legs = simulateLegs(brick, full, { keySlowdown: 0, rand: () => 0.5 });
    expect(legs.map((l) => l.sport)).toEqual(['bike', 'run']);
    expect(legs[1].startTime > legs[0].startTime).toBe(true);
    const act = matchActivities([brick], legs).get(brick.id)!;
    expect(act.legs).toHaveLength(2);
    expect(act.distanceM).toBe(legs[0].distanceM + legs[1].distanceM);
    // The run's series carries on from the ride's distance; neither leg is left over as an extra.
    expect(act.series!.at(-1)![0]).toBeCloseTo(act.distanceM, -1);
    expect(unmatchedByDate(legs, new Map([[brick.id, act]])).size).toBe(0);
    const a = analyzeWorkout(brick, act);
    expect(a.lapsMatched).toBe(true);
    const ride = a.steps.find((s) => s.sport === 'bike' && s.role === 'run')!;
    expect(ride.actualPower).toBe(ride.power!.target);
    expect(ride.deviation).toBe(0);
    expect(a.steps.some((s) => (s.sport ?? 'run') === 'run' && s.target)).toBe(true);
    // A ride well under its power is judged as too easy.
    const weak = analyzeWorkout(brick, { ...act, laps: act.laps!.map((l) => (l.avgPower ? { ...l, avgPower: l.avgPower * 0.8 } : l)) });
    expect(weak.steps.find((s) => s.sport === 'bike' && s.role === 'run')!.deviation).toBeGreaterThan(0.1);
  });

  it('judges swims against their pace per 100 m', () => {
    const swim = full.workouts.find((w) => w.type === 'swim' && flattenBlocks(w.blocks).some((s) => s.swim))!;
    const a = analyzeWorkout(swim, simulateActivity(swim, full, { keySlowdown: 0, rand: () => 0.5 }));
    const set = a.steps.find((s) => s.target)!;
    expect(set.sport).toBe('swim');
    expect(Math.abs(set.actualPace / 10 - set.target!.target)).toBeLessThan(5);
    expect(set.deviation).toBe(0);
  });

  it('keeps running plans as they were', () => {
    const p = generatePlan(baseProfile, { createdAt: 'fixed' });
    expect(p.workouts.every((w) => !['swim', 'bike', 'brick'].includes(w.type))).toBe(true);
  });
});

describe('heart-rate targets', () => {
  const hrPlan = generatePlan({ ...baseProfile, targets: 'hr', maxHr: 190 }, { createdAt: 'fixed' });
  const pacePlan = generatePlan(baseProfile, { createdAt: 'fixed' });

  it('adds bpm ranges to run steps from max heart rate, and keeps everything else', () => {
    expect(hrPlan.workouts.map((w) => w.date)).toEqual(pacePlan.workouts.map((w) => w.date));
    const steps = hrPlan.workouts.flatMap((w) => flattenBlocks(w.blocks));
    const easy = steps.find((s) => s.zone === 'easy')!;
    expect(easy.hr).toEqual({ low: 124, high: 148 }); // 65–78 % of 190
    expect(easy.pace).toBeDefined(); // the pace is kept for estimates and fine-tuning
    expect(steps.find((s) => s.zone === 'threshold')?.hr).toEqual({ low: 167, high: 175 });
    for (const s of steps) {
      if (['interval', 'repetition', 'fiveK', 'trial', 'walk'].includes(s.zone)) expect(s.hr).toBeUndefined();
      if (s.hr) expect(s.hr.low).toBeLessThan(s.hr.high);
    }
    expect(pacePlan.workouts.flatMap((w) => flattenBlocks(w.blocks)).some((s) => s.hr)).toBe(false);
  });

  it('ignores a missing or impossible max heart rate', () => {
    for (const maxHr of [undefined, 90, 260]) {
      const p = generatePlan({ ...baseProfile, targets: 'hr', maxHr }, { createdAt: 'fixed' });
      expect(p.workouts.flatMap((w) => flattenBlocks(w.blocks)).some((s) => s.hr)).toBe(false);
    }
    expect(estimateMaxHr(40)).toBe(180);
  });

  it('keeps the ranges through fine-tuning and rearranging', () => {
    const adjusted = applyAdjustment(hrPlan, { kind: 'pace', fromDate: '2027-01-04', vdotDelta: -1, reason: 'test' } satisfies PlanAdjustment);
    expect(adjusted.workouts.some((w) => flattenBlocks(w.blocks).some((s) => s.hr))).toBe(true);
  });

  it('gives Ironman runs and the brick run a range but leaves rides on power', () => {
    const tri = generatePlan(
      {
        ...baseProfile,
        program: 'tri',
        goal: 'half',
        raceDate: '2027-04-25',
        runsPerWeek: 3,
        targets: 'hr',
        maxHr: 185,
        tri: { distance: 'im703', swimsPerWeek: 2, bikesPerWeek: 3, longRideDay: 5, swimWeeklyM: 4000, bikeWeeklyKm: 100, longestSwimM: 2000, longestRideKm: 60, ftp: 230, rideSpeed: 28, swimPace: 120 },
      },
      { createdAt: 'fixed' },
    );
    const brick = tri.workouts.find((w) => w.type === 'brick')!;
    expect(brick.subtitle).toMatch(/run at \d+–\d+ bpm/);
    for (const s of tri.workouts.flatMap((w) => flattenBlocks(w.blocks))) if (s.sport === 'bike' || s.sport === 'swim') expect(s.hr).toBeUndefined();
  });
});

describe('not feeling 100% today', () => {
  const plan = generatePlan(baseProfile, { createdAt: 'fixed' });
  const firstOf = (pred: (w: (typeof plan.workouts)[number]) => boolean) => plan.workouts.find(pred)!;

  it('takes reps off an interval session and slows its paces by 5 s/km', () => {
    const w = firstOf((x) => x.type === 'intervals' && x.blocks.some((b) => b.kind === 'repeat' && b.count >= 4));
    const eased = withEased(plan, w.id, true);
    const e = eased.workouts.find((x) => x.id === w.id)!;
    expect(eased.eased).toEqual([w.id]);
    const before = w.blocks.filter((b): b is RepeatBlock => b.kind === 'repeat');
    const after = e.blocks.filter((b): b is RepeatBlock => b.kind === 'repeat');
    for (let i = 0; i < before.length; i++) {
      if (before[i].count >= 3) expect(after[i].count).toBe(fewerReps(before[i].count));
      const workBefore = before[i].steps.find((s) => s.role === 'work')!;
      const workAfter = after[i].steps.find((s) => s.role === 'work')!;
      expect(workAfter.pace!.target).toBe(workBefore.pace!.target + 5);
    }
    expect(e.distanceKm).toBeLessThan(w.distanceKm);
    expect(e.durationMin).toBeLessThan(w.durationMin);
    expect(e.eased?.note).toMatch(/instead of \d+ · 5 s\/km slower/);
    // the subtitle names the new count
    const first = after.find((b) => b.count < before[after.indexOf(b)].count);
    if (first) expect(e.subtitle).toMatch(new RegExp(`${first.count}\\s×`));
    expect(e.subtitle).not.toBe(w.subtitle);
    // the other sessions are untouched
    expect(eased.workouts.filter((x) => x.id !== w.id)).toEqual(plan.workouts.filter((x) => x.id !== w.id));
  });

  it('shortens easy and long runs and renames them', () => {
    const long = firstOf((x) => x.type === 'long' && x.distanceKm >= 12);
    const e = withEased(plan, long.id, true).workouts.find((x) => x.id === long.id)!;
    expect(e.distanceKm).toBeLessThan(long.distanceKm * 0.9);
    expect(e.title).toMatch(new RegExp(`^${String(e.distanceKm).replace('.', '\\.')}\\skm`));
    const easy = firstOf((x) => x.type === 'easy');
    const ee = withEased(plan, easy.id, true).workouts.find((x) => x.id === easy.id)!;
    expect(ee.distanceKm).toBeLessThan(easy.distanceKm);
  });

  it('turns a time trial into an easy run and never touches the race', () => {
    const trial = firstOf((x) => x.type === 'timeTrial');
    const e = withEased(plan, trial.id, true).workouts.find((x) => x.id === trial.id)!;
    expect(e).toMatchObject({ type: 'easy', isKey: false, title: 'Easy run' });
    const race = plan.workouts[plan.workouts.length - 1];
    expect(withEased(plan, race.id, true).workouts.at(-1)).toEqual(race);
    expect(canEase(race, '2026-12-07')).toBe(false);
  });

  it('keeps the easier version through moves, fine-tuning and going back', () => {
    const w = firstOf((x) => x.type === 'tempo');
    const eased = withEased(plan, w.id, true);
    const moved = withMoves(eased, {});
    expect(moved.workouts.find((x) => x.id === w.id)?.eased).toBeDefined();
    const adjusted = applyAdjustment(eased, { kind: 'pace', fromDate: '2027-01-04', vdotDelta: -1, reason: 'test' });
    expect(adjusted.eased).toEqual([w.id]);
    expect(withEased(eased, w.id, false).workouts.find((x) => x.id === w.id)).toEqual(w);
  });

  it('eases rides and swims in Ironman plans: less power, fewer reps', () => {
    const tri = generatePlan(
      {
        ...baseProfile,
        program: 'tri',
        goal: 'half',
        raceDate: '2027-04-25',
        runsPerWeek: 3,
        tri: { distance: 'im703', swimsPerWeek: 3, bikesPerWeek: 3, longRideDay: 5, swimWeeklyM: 5000, bikeWeeklyKm: 120, longestSwimM: 2000, longestRideKm: 70, ftp: 240, rideSpeed: 29, swimPace: 115 },
      },
      { createdAt: 'fixed' },
    );
    const ride = tri.workouts.find((x) => x.type === 'bike' && x.blocks.some((b) => b.kind === 'repeat' && b.steps.some((s) => s.power && s.role === 'work')))!;
    const e = withEased(tri, ride.id, true).workouts.find((x) => x.id === ride.id)!;
    const watts = (blocks: typeof e.blocks) => flattenBlocks(blocks).filter((s) => s.role === 'work' && s.power).map((s) => s.power!.target);
    expect(Math.max(...watts(e.blocks))).toBeLessThan(Math.max(...watts(ride.blocks)));
    for (const w of watts(e.blocks)) expect(w % 5).toBe(0);
    expect(e.eased?.note).toMatch(/5 % less power/);
  });
});

describe('treadmill version', () => {
  it('turns run steps into times at their pace, with the treadmill speed', () => {
    const plan = generatePlan(baseProfile, { createdAt: 'fixed' });
    const w = plan.workouts.find((x) => x.type === 'intervals')!;
    const t = treadmillVersion(w.blocks);
    const before = flattenBlocks(w.blocks);
    const after = flattenBlocks(t);
    expect(after).toHaveLength(before.length);
    for (let i = 0; i < before.length; i++) {
      const b = before[i];
      const a = after[i];
      if (b.pace && b.duration.kind === 'distance') {
        expect(a.duration.kind).toBe('time');
        if (a.duration.kind === 'time') {
          expect(a.duration.seconds % 5).toBe(0);
          expect(Math.abs(a.duration.seconds - (b.duration.meters / 1000) * b.pace.target)).toBeLessThanOrEqual(2.5);
        }
        expect(a.speedKmh).toBeCloseTo(3600 / b.pace.target, 1);
      }
      if (b.zone === 'walk') expect(a).toEqual(b);
    }
    expect(speedKmh(240)).toBe(15);
    expect(hasRun(w.blocks)).toBe(true);
  });
});

describe('per-sport distances and sessions ticked off by hand', () => {
  it('splits a brick into its ride and run', () => {
    const brick = {
      blocks: [
        { kind: 'step' as const, sport: 'bike' as const, role: 'work' as const, zone: 'pTempo' as const, label: 'Tempo', duration: { kind: 'distance' as const, meters: 40000 } },
        { kind: 'step' as const, role: 'work' as const, zone: 'marathon' as const, label: 'Run', duration: { kind: 'distance' as const, meters: 5000 } },
        { kind: 'step' as const, role: 'recover' as const, zone: 'walk' as const, label: 'Walk', duration: { kind: 'time' as const, seconds: 90 } },
      ],
    };
    expect(sportKm(brick)).toEqual({ swim: 0, bike: 40, run: 5, gym: 0 });
  });

  it('does not count a session ticked off by hand as missed', () => {
    const plan = generatePlan({ ...baseProfile, startDate: '2026-11-02' }, { createdAt: 'fixed' });
    const today = '2026-11-20';
    const past = plan.workouts.filter((w) => w.date < today && w.date >= '2026-11-13' && w.type !== 'race');
    // one run with a watch, so tracking has started; the rest without
    const tracked: CompletedActivity = { id: 'a1', source: 'garmin', date: '2026-11-12', startTime: '2026-11-12T07:00:00', distanceM: 6000, durationS: 2000 };
    const missed = computeSuggestions({ plan, activities: [tracked], skipped: {}, suggestions: [], today });
    expect(missed.some((s) => s.kind === 'volumeDown')).toBe(true);
    const done = Object.fromEntries(past.map((w) => [w.id, true]));
    const ticked = computeSuggestions({ plan, activities: [tracked], skipped: {}, done, suggestions: [], today });
    expect(ticked.some((s) => s.kind === 'volumeDown')).toBe(false);
  });
});

describe('race time estimates', () => {
  it('projects faster swim and bike legs by race day in Ironman plans', () => {
    const tri = generatePlan(
      {
        ...baseProfile,
        program: 'tri',
        goal: 'half',
        raceDate: '2027-04-25',
        runsPerWeek: 3,
        tri: { distance: 'im703', swimsPerWeek: 3, bikesPerWeek: 3, longRideDay: 5, swimWeeklyM: 5000, bikeWeeklyKm: 120, longestSwimM: 2000, longestRideKm: 70, ftp: 240, rideSpeed: 29, swimPace: 115 },
      },
      { createdAt: 'fixed' },
    );
    const { now, raceDay } = triPredictions(tri, '2026-12-07', vdotOnDate);
    expect(raceDay.swim).toBeLessThan(now.swim);
    expect(raceDay.bike).toBeLessThan(now.bike);
    expect(raceDay.run).toBeLessThan(now.run);
    expect(raceDay.t1).toBe(now.t1);
    // intermediate, 16+ build weeks: the full gains
    expect(triGains(tri)).toEqual({ ftp: 0.07, swim: 0.035 });
    // halfway through, about halfway there
    const mid = triPredictions(tri, tri.weeks[Math.floor(tri.weeks.length / 2)].startDate, vdotOnDate);
    expect(mid.now.bike).toBeLessThan(now.bike);
    expect(mid.now.bike).toBeGreaterThan(raceDay.bike);
    // the race session's target is the same race-day estimate
    expect(tri.workouts.at(-1)!.subtitle).toContain(`target ${formatClock(Math.round(raceDay.total))}`);
  });

  it('writes improvements the way the Plan tab shows them', () => {
    expect(formatGain(70)).toBe('-1m 10s');
    expect(formatGain(760)).toBe('-12m 40s');
    expect(formatGain(120)).toBe('-2m');
    expect(formatGain(31)).toBe('-31s');
    expect(formatGain(3900)).toBe('-1h 5m');
    expect(formatGain(0.4)).toBe('Same');
  });
});

describe('bike workouts in running plans', () => {
  const withRides = (perWeek: number, ftp?: number) =>
    generatePlan({ ...baseProfile, crossRides: { perWeek, rideSpeed: 25, longestKm: 60, ...(ftp && { ftp }) } }, { createdAt: 'fixed' });
  const plain = generatePlan(baseProfile, { createdAt: 'fixed' });
  const plainById = new Map(plain.workouts.map((w) => [w.id, w]));

  it('adds rides on days without a run and keeps every run', () => {
    const p = withRides(1, 220);
    const rides = p.workouts.filter((w) => w.type === 'bike');
    expect(rides.length).toBeGreaterThan(8);
    // Rides take free days: the running sessions are exactly those of the plan without rides.
    for (const r of rides) expect(plainById.has(r.id)).toBe(false);
    expect(p.workouts.filter((w) => w.type !== 'bike').map((w) => [w.id, w.type])).toEqual(plain.workouts.map((w) => [w.id, w.type]));
    for (const wk of p.weeks) expect(rides.filter((r) => r.week === wk.week).length).toBeLessThanOrEqual(1);
    // The race week (the six days before the race) stays all running.
    expect(rides.every((r) => diffDays(r.date, p.raceDate) > 6)).toBe(true);
    // About twice an easy run of the same week (45 min to 2 h), in whole km, at endurance watts (68 % of 220 W).
    for (const r of rides) {
      const easy = plain.workouts.filter((w) => w.week === r.week && w.type === 'easy' && !w.subtitle.includes('strides'));
      for (const run of easy) expect(r.durationMin / run.durationMin).toBeGreaterThan(1.7);
      expect(r.durationMin).toBeGreaterThanOrEqual(44);
      expect(r.durationMin).toBeLessThanOrEqual(121);
      expect(flattenBlocks(r.blocks)[0].power?.target).toBe(150);
    }
    // Weekly km count running only.
    for (const wk of p.weeks) {
      const runKm = p.workouts.filter((w) => w.week === wk.week && w.type !== 'bike').reduce((s, w) => s + w.distanceKm, 0);
      expect(wk.targetKm).toBe(Math.round(runKm));
    }
  });

  it('adds up to two a week, and rides by feel without an FTP', () => {
    const p = withRides(2);
    const rides = p.workouts.filter((w) => w.type === 'bike');
    expect(Math.max(...p.weeks.map((wk) => rides.filter((r) => r.week === wk.week).length))).toBe(2);
    expect(flattenBlocks(rides[0].blocks)[0].power).toBeUndefined();
    expect(rides[0].subtitle).toMatch(/easy effort/);
  });

  it('has rides with only two runs a week', () => {
    const p = generatePlan({ ...baseProfile, runsPerWeek: 2, crossRides: { perWeek: 2, rideSpeed: 25, longestKm: 40 } }, { createdAt: 'fixed' });
    const rides = p.workouts.filter((w) => w.type === 'bike');
    expect(Math.max(...p.weeks.map((wk) => rides.filter((r) => r.week === wk.week).length))).toBe(2);
    expect(Math.min(...rides.map((r) => r.durationMin))).toBeGreaterThanOrEqual(44);
  });

  it('swaps easy runs only when every available day is a run day', () => {
    const full = { ...baseProfile, availableDays: [1, 3, 4, 6] as Weekday[] };
    const plainFull = new Map(generatePlan(full, { createdAt: 'fixed' }).workouts.map((w) => [w.id, w]));
    const p = generatePlan({ ...full, crossRides: { perWeek: 1, rideSpeed: 25, longestKm: 60 } }, { createdAt: 'fixed' });
    const rides = p.workouts.filter((w) => w.type === 'bike');
    expect(rides.length).toBeGreaterThan(8);
    for (const r of rides) expect(plainFull.get(r.id)?.type).toBe('easy');
  });

  it('builds rides up from the longest recent ride', () => {
    // No riding yet: rides start at up to 33 km (30 km + 10 %) and grow at most 10 % every two weeks.
    const p = generatePlan({ ...baseProfile, crossRides: { perWeek: 2, rideSpeed: 25, longestKm: 0 } }, { createdAt: 'fixed' });
    const rides = p.workouts.filter((w) => w.type === 'bike');
    for (const r of rides) expect(r.distanceKm).toBeLessThanOrEqual(growthCap(0, 30, baseProfile.startDate, r.date, 14));
    expect(Math.min(...rides.map((r) => r.distanceKm))).toBeGreaterThanOrEqual(19); // 45 min at 25 km/h
  });

  it('checks the ride settings', () => {
    const ok = { perWeek: 1, rideSpeed: 25, longestKm: 0 };
    expect(validateProfile({ ...baseProfile, crossRides: ok })).toEqual([]);
    expect(validateProfile({ ...baseProfile, crossRides: { perWeek: 3, rideSpeed: 5, ftp: 20, longestKm: NaN } })).toHaveLength(4);
  });
});

describe('own programs', () => {
  const own = (raceResults = baseProfile.raceResults, ftp?: number): UserProfile => ({
    ...baseProfile,
    raceResults,
    startDate: '2026-12-08',
    own: { bike: true, ...(ftp && { ftp }) },
  });

  it('offers named targets only when the fitness is known', () => {
    const t = ownTargets(own());
    expect(namedTargets('run', t).find((n) => n.zone === 'threshold')!.value).toBe(paceRangeForZone('threshold', t.vdot!)!.target);
    expect(namedTargets('bike', t).every((n) => n.value === undefined)).toBe(true); // no FTP: the kinds without watts
    expect(namedTargets('bike', ownTargets(own(undefined, 250))).find((n) => n.zone === 'pEndurance')!.value).toBe(170);
    // No race time: run templates are by feel.
    const feel = templates('run', ownTargets(own([])));
    expect(flattenBlocks(feel.find((x) => x.key === 'tempo')!.main)[0].pace).toBeUndefined();
    expect(ownSports(own())).toEqual(['run', 'bike']);
  });

  it('builds bricks: a ride straight into a run, each step in its own sport', () => {
    const t = ownTargets(own(undefined, 250));
    const brick = brickTemplates(t).find((x) => x.key === 'brick')!;
    const blocks = [brick.warmup!, ...brick.main];
    expect(sessionSubtitle(blocks, 50)).toMatch(/km ride \+ 5 km run$/);
    const steps = flattenBlocks(blocks);
    expect(steps.at(-1)!.sport).toBe('run');
    expect(steps.at(-1)!.pace).toBeDefined(); // the athlete's own paces
    expect(steps[1].power).toBeDefined(); // and watts from the FTP
    const p = generatePlan(own(undefined, 250), { createdAt: 'fixed', custom: [{ id: 'k', date: '2026-12-12', type: brick.type, title: brick.title, blocks }] });
    const w = p.workouts.find((x) => x.id.includes('k'))!;
    expect(workoutSport(w)).toBe('multi');
    expect(brickTemplates(t).find((x) => x.key === 'brickRepeats')!.main[0]).toMatchObject({ kind: 'repeat', count: 3 });
  });

  it('makes a plan from the built sessions', () => {
    const t = ownTargets(own());
    const tpl = templates('run', t);
    const ride = templates('bike', t)[0];
    const intervals = tpl.find((x) => x.key === 'intervals')!;
    const sessions = [
      { id: 'a', date: '2026-12-09', type: intervals.type, title: intervals.title, blocks: [intervals.warmup!, ...intervals.main, intervals.cooldown!] },
      { id: 'b', date: '2026-12-09', type: ride.type, title: ride.title, blocks: ride.main },
      { id: 'c', date: '2027-01-20', type: 'easy' as const, title: 'Easy run', blocks: tpl[0].main },
    ];
    const p = generatePlan(own(), { createdAt: 'fixed', custom: sessions });
    expect(p.startDate).toBe('2026-12-07');
    // Weeks run to four weeks after the week of the last session.
    expect(p.weeks.at(-1)!.startDate).toBe('2027-02-15');
    const [a, b] = p.workouts;
    expect([a.slot, b.slot]).toEqual(['am', 'pm']);
    expect(a.subtitle).toBe('6 × 800 m');
    expect(p.weeks[0].targetKm).toBe(Math.round(a.distanceKm)); // the ride is not running km
    // Easing a session keeps the built sessions.
    // Rearranging moves the session itself and swaps with the main session of the target day.
    const moved = moveCustomSession(p, 'c', '2027-01-19');
    expect(moved.find((x) => x.id === 'c')!.date).toBe('2027-01-19');
    expect(moveCustomSession(p, 'c', '2026-12-09').map((x) => [x.id, x.date])).toEqual([['a', '2027-01-20'], ['b', '2026-12-09'], ['c', '2026-12-09']]);
    const eased = withEased(p, 'a', true);
    expect(eased.workouts).toHaveLength(3);
    expect(eased.workouts[0].eased).toBeDefined();
    // Copies get new ids on new dates.
    const copies = copySessions([sessions[2]], 7);
    expect(copies[0].date).toBe('2027-01-27');
    expect(copies[0].id).not.toBe('c');
  });
});

describe('extra sessions on a generated plan', () => {
  it('adds them, as the evening session on a planned day, and keeps them through rebuilds', () => {
    const plain = generatePlan(baseProfile, { createdAt: 'fixed' });
    const run = plain.workouts.find((w) => w.type === 'easy')!;
    const easy = templates('run', ownTargets(baseProfile))[0];
    const extra = (id: string, date: string) => ({ id, date, type: easy.type, title: 'Extra easy run', blocks: easy.main });
    // On a planned day (becomes PM), and a third session on that day is dropped.
    const p = generatePlan(baseProfile, { createdAt: 'fixed', custom: [extra('x1', run.date), extra('x2', run.date)] });
    const day = p.workouts.filter((w) => w.date === run.date);
    expect(day.map((w) => [w.id, w.slot])).toEqual([[run.id, 'am'], ['x1', 'pm']]);
    expect(p.workouts).toHaveLength(plain.workouts.length + 1);
    // Rebuilds (easing a session) keep the extra.
    expect(withEased(p, run.id, true).workouts.some((w) => w.id === 'x1')).toBe(true);
    // Rides can be added to a running plan with rides; Ironman plans offer every sport.
    expect(ownSports({ ...baseProfile, crossRides: { perWeek: 1, rideSpeed: 25, longestKm: 0 } })).toEqual(['run', 'bike']);
  });
});

describe('hybrid programs', () => {
  const hybrid: UserProfile = { ...baseProfile, program: 'hybrid' };
  const gym = templates('gym', ownTargets(hybrid));

  it("plans the runs and takes the athlete's own gym sessions", () => {
    expect(ownSports(hybrid)).toEqual(['run', 'gym']);
    expect(ownSports({ ...hybrid, own: { bike: true } })).toEqual(['run', 'bike', 'gym']);
    expect(validateProfile(hybrid)).toEqual([]);
    const plain = generatePlan(baseProfile, { createdAt: 'fixed' });
    const run = plain.workouts.find((w) => w.type === 'easy')!;
    const strength = gym.find((t) => t.key === 'strength')!;
    const session = { id: 'g1', date: run.date, type: strength.type, title: strength.title, blocks: [strength.warmup!, ...strength.main, strength.cooldown!] };
    const p = generatePlan(hybrid, { createdAt: 'fixed', custom: [session] });
    // The running part is exactly a running program's plan.
    expect(p.workouts.filter((w) => w.id !== 'g1').map((w) => [w.id, w.title])).toEqual(plain.workouts.map((w) => [w.id, w.title]));
    const g = p.workouts.find((w) => w.id === 'g1')!;
    expect(g.slot).toBe('pm');
    expect(g.subtitle).toBe('Back squat, Bench press, Romanian deadlift');
    expect(g.distanceKm).toBe(0); // adds time, never running km
    expect(g.durationMin).toBeGreaterThan(25);
    expect(isRunSession(g)).toBe(false);
    expect(canEase(g, '2026-12-01')).toBe(false);
    // An evening run ticks off the run, never the evening gym session.
    const act: CompletedActivity = { id: 'a', source: 'demo', startTime: `${run.date}T18:30:00`, date: run.date, distanceM: 8000, durationS: 2700 };
    const m = matchActivities(p.workouts, [act]);
    expect(m.get(run.id)?.id).toBe('a');
    expect(m.has('g1')).toBe(false);
  });

  it('makes room for the cardio load of gym sessions in the easy runs after them', () => {
    const plain = generatePlan(hybrid, { createdAt: 'fixed' });
    const run = plain.workouts.filter((w) => w.type === 'easy')[2];
    const hyrox = gym.find((t) => t.key === 'hyrox')!;
    const day = addDays(run.date, -2);
    const session = (id: string) => ({ id, date: day, type: hyrox.type, title: hyrox.title, blocks: [hyrox.warmup!, ...hyrox.main] });
    const p = generatePlan(hybrid, { createdAt: 'fixed', custom: [session('g1')] });
    const after = p.workouts.find((w) => w.id === run.id)!;
    expect(after.distanceKm).toBeLessThan(run.distanceKm);
    expect(after.distanceKm).toBeGreaterThanOrEqual(Math.max(3, run.distanceKm / 2) - 0.5); // never below half, or 3 km
    expect(after.note).toContain('Hyrox simulation');
    // The long run, the hard sessions and every run up to the session keep their km.
    for (const w of p.workouts) {
      const o = plain.workouts.find((x) => x.id === w.id);
      if (o && (w.type !== 'easy' || w.date <= day)) expect(w.distanceKm, w.id).toBe(o.distanceKm);
    }
    // Added after the run's day (the id says when): what is done stays as it was.
    const late = `c-${Date.parse(`${addDays(run.date, 1)}T12:00:00`).toString(36)}-0`;
    expect(generatePlan(hybrid, { createdAt: 'fixed', custom: [session(late)] }).workouts.find((w) => w.id === run.id)!.distanceKm).toBe(run.distanceKm);
  });

  it('scores training load like TSS and says what a session trains', () => {
    const p = generatePlan(baseProfile, { createdAt: 'fixed' });
    const easy = p.workouts.find((w) => w.type === 'easy')!;
    const tempo = p.workouts.find((w) => w.type === 'tempo')!;
    const v = vdotOnDate(p, easy.date);
    const perHour = (w: PlannedWorkout) => blocksLoad(w.blocks, v).load / (w.durationMin / 60);
    expect(perHour(easy)).toBeGreaterThan(40);
    expect(perHour(easy)).toBeLessThan(60);
    expect(perHour(tempo)).toBeGreaterThan(perHour(easy));
    expect(trainsOf(tempo, v)?.label).toBe('Lactate threshold');
    const blocksOf = (key: string) => {
      const t = gym.find((x) => x.key === key)!;
      return [...(t.warmup ? [t.warmup] : []), ...t.main, ...(t.cooldown ? [t.cooldown] : [])];
    };
    expect(cardioKm(blocksOf('hyrox'), 45)).toBeGreaterThan(10);
    expect(cardioKm(blocksOf('push'), 45)).toBeLessThan(1.5);
    expect(trainsOf({ type: 'gym', blocks: blocksOf('cindy') }, 45)?.label).toBe('Conditioning');
    expect(trainsOf({ type: 'gym', blocks: blocksOf('fiveByFive') }, 45)?.label).toBe('Strength');
  });

  it('estimates gym sessions from reps, time and stations', () => {
    const hyrox = gym.find((t) => t.key === 'hyrox')!;
    const steps = flattenBlocks(hyrox.main);
    expect(steps).toHaveLength(16); // 8 × (1 km run + station)
    expect(steps.at(-1)!.duration).toEqual({ kind: 'reps', reps: 100 });
    const e = estimateBlocks([hyrox.warmup!, ...hyrox.main], 45);
    expect(e.km).toBe(0);
    expect(e.sec / 60).toBeGreaterThan(60);
    expect(e.sec / 60).toBeLessThan(100);
    expect(formatStepDuration({ kind: 'reps', reps: 1 })).toBe('1 rep');
  });

  it('has templates in every group, built only from library exercises', () => {
    const names = new Set(EXERCISES.map((x) => x.name));
    for (const g of GYM_GROUPS) expect(gym.filter((t) => t.group === g.value).length).toBeGreaterThanOrEqual(8);
    expect(new Set(gym.map((t) => t.key)).size).toBe(gym.length);
    for (const t of gym) for (const st of flattenBlocks(t.main)) if (st.zone === 'gym') expect(names, `${t.title}: ${st.label}`).toContain(st.label);
    // Heavy stations keep their slower time estimate wherever they come from.
    expect(flattenBlocks(gym.find((t) => t.key === 'sleds')!.main)[0].estPace).toBe(3000);
  });

  it('tracks estimated one-rep maxes from loaded sets, first and latest session', () => {
    expect(oneRepMax(100, 1)).toBe(100);
    expect(oneRepMax(100, 5)).toBeCloseTo(116.67, 1);
    expect(oneRepMax(50, 5)).toBeCloseTo(58.33, 2); // as calculator.net's Epley
    expect([1, 0.95, 0.8, 0.75, 0.5].map(repsAtShare)).toEqual([1, 2, 8, 10, 30]);
    const squat = (kg: number, n: number) => ({ kind: 'step' as const, sport: 'gym' as const, role: 'work' as const, zone: 'gym' as const, label: 'Back squat', duration: { kind: 'reps' as const, reps: n }, weightKg: kg });
    const p = liftProgress([
      { date: '2026-12-15', blocks: [{ kind: 'repeat', count: 3, steps: [squat(105, 5)] }] },
      { date: '2026-12-01', blocks: [squat(100, 5), squat(90, 8), { ...squat(60, 20), label: 'back squat ' }] },
      { date: '2026-12-08', blocks: [{ ...squat(80, 5), label: 'Bench press' }] },
    ]);
    expect(p.map((l) => l.name)).toEqual(['Back squat', 'Bench press']);
    // 20-rep sets say nothing about a max; the best set of each day counts.
    expect(p[0].first).toBeCloseTo(116.67, 1);
    expect(p[0].latest).toBeCloseTo(122.5, 1);
    expect(p[0].sessions).toBe(2);
    expect(p[1].first).toBe(p[1].latest);
  });
});

describe('gym sessions as lifted', () => {
  it('logs sets against the plan, and tracks lifts from what was lifted', () => {
    const bench = { kind: 'step' as const, sport: 'gym' as const, role: 'work' as const, zone: 'gym' as const, label: 'Bench press', duration: { kind: 'reps' as const, reps: 8 }, weightKg: 70 };
    const rest = { kind: 'step' as const, sport: 'gym' as const, role: 'recover' as const, zone: 'rest' as const, label: 'Rest', duration: { kind: 'time' as const, seconds: 90 } };
    const blocks = [{ kind: 'repeat' as const, count: 3, steps: [bench, rest] }];
    // Sets are the 1st, 3rd and 5th steps; the third set wasn't done.
    const done = liftedSteps(blocks, { 0: { amount: 8, kg: 72.5 }, 2: { amount: 6, kg: 72.5 }, 1: { amount: 99 } });
    expect(done.map((s) => [s.duration, s.weightKg])).toEqual([
      [{ kind: 'reps', reps: 8 }, 72.5],
      [{ kind: 'reps', reps: 6 }, 72.5],
    ]);
    expect(liftProgress([{ date: '2026-12-01', blocks: done }])[0].latest).toBeCloseTo(oneRepMax(72.5, 8), 5);
  });

  it('makes demo Strength sessions that climb, the last one not quite as planned', () => {
    const { custom, log } = demoGym({ ...baseProfile, program: 'hybrid' }, '2026-12-10');
    expect(custom.map((c) => c.date)).toEqual(['2026-11-24', '2026-12-01', '2026-12-08']);
    const lifts = liftProgress(custom.map((c) => ({ date: c.date, blocks: liftedSteps(c.blocks, log[c.id]) })));
    expect(lifts.find((l) => l.name === 'Back squat')!.points.map((p) => Math.round(p.kg))).toEqual([93, 96, 102]); // the last one with a heavier first set
    const sets = (c: (typeof custom)[number]) => flattenBlocks(c.blocks).filter(isSet).length;
    expect(Object.keys(log[custom[0].id])).toHaveLength(sets(custom[0]));
    expect(Object.keys(log[custom[2].id])).toHaveLength(sets(custom[2]) - 1);
  });
});

describe('run details', () => {
  // 2.5 km: the first km at 5:00, the second at 4:00, then 500 m at 6:00 /km; heart rate climbs.
  const series: [number, number, number | null, number | null][] = [];
  for (let d = 0; d <= 2500; d += 100) {
    const t = d <= 1000 ? d * 0.3 : d <= 2000 ? 300 + (d - 1000) * 0.24 : 540 + (d - 2000) * 0.36;
    series.push([d, t, d < 1000 ? 120 : d < 2000 ? 165 : 185, 10]);
  }

  it('splits per km, with the part left over', () => {
    expect(kmSplits(series).map((s) => [s.label, Math.round(s.pace)])).toEqual([['1', 300], ['2', 240], ['0.50', 360]]);
  });

  it('splits rides per 5 km and swims per 100 m', () => {
    expect(kmSplits(series, 100).slice(0, 2).map((s) => [s.label, Math.round(s.pace)])).toEqual([['100', 300], ['200', 300]]);
    expect(kmSplits(series, 5000)).toEqual([{ label: '2.50', pace: 720 / 2.5 }]); // shorter than a split: only the part left over
  });

  it('draws pace over the last 200 m', () => {
    const curve = paceCurve(series);
    expect(Math.round(curve.find((p) => p.km === 0.8)!.pace!)).toBe(300);
    expect(Math.round(curve.find((p) => p.km === 1.8)!.pace!)).toBe(240);
  });

  it('counts time in heart-rate zones from the max heart rate', () => {
    const z = hrZones(series, 200); // zones start at 120, 140, 160, 180
    expect(z.map((x) => x.low)).toEqual([0, 120, 140, 160, 180]);
    expect(z.map((x) => Math.round(x.seconds))).toEqual([0, 270, 0, 246, 204]);
    expect(z.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1);
  });
});
