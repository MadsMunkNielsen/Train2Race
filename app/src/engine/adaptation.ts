import { analyzeWorkout, keyDeviation } from './analysis';
import { addDays, diffDays, formatShortDate } from './dates';
import { formatClock, formatMeters, formatPace, formatPercent } from './format';
import { matchActivities } from './matching';
import { ZONE_LABEL, goalZone, paceRangeForZone, predictRaceSeconds, vdotFromPerformance } from './paces';
import { flattenBlocks } from './workouts';
import { isRunSession } from './sport';
import { vdotOnDate } from './planGenerator';
import type {
  CompletedActivity,
  ISODate,
  PlannedWorkout,
  Suggestion,
  SuggestionKind,
  TrainingPlan,
  WorkoutAnalysis,
  Zone,
} from './types';

// Watches how synced runs compare with the plan and proposes fine-tuning.
//
//   paceDown    2 of the last 3 key sessions > 3 % slower than target  -> slower paces
//   paceUp      last 3 key sessions all > 3 % faster, full distance      -> faster paces
//   volumeDown  2+ missed sessions in 7 days, or 2 of last 4 runs cut
//               short (< 80 % of planned distance)                     -> -15 % volume for 2 weeks
//   easyTooFast 3 of last 4 easy runs > 5 % faster than the easy range -> informational
//   time trial  run faster than the estimated race pace for the distance  -> faster paces (fitness from the result)
//               more than 2 % slower than the (already eased) trial pace   -> slower paces
//               A time trial result takes precedence over the key-session pace rules.

export interface AdaptationInput {
  plan: TrainingPlan;
  activities: CompletedActivity[];
  skipped: Record<string, boolean>;
  /** Sessions ticked off by hand: done, though no watch activity shows it. */
  done?: Record<string, boolean>;
  /** Sessions connected by hand to a synced activity: workout id -> activity id. */
  links?: Record<string, string>;
  suggestions: Suggestion[];
  today: ISODate;
}

type Family = 'pace' | 'volume' | 'easy';

function familyOf(kind: SuggestionKind): Family {
  return kind === 'paceDown' || kind === 'paceUp' ? 'pace' : kind === 'volumeDown' ? 'volume' : 'easy';
}

const COOLDOWN_DAYS = 7;
const LOOKBACK_DAYS = 21;

export function computeSuggestions(input: AdaptationInput): Suggestion[] {
  const { plan, activities, suggestions, today } = input;
  if (!activities.length) return [];

  const matches = matchActivities(plan.workouts, activities, input.links);
  const windowStart = addDays(today, -LOOKBACK_DAYS);
  const tomorrow = addDays(today, 1);

  const analysed: { w: PlannedWorkout; a: WorkoutAnalysis }[] = plan.workouts
    .filter((w) => w.date <= today && w.date >= windowStart && matches.has(w.id))
    .map((w) => ({ w, a: analyzeWorkout(w, matches.get(w.id)!) }));

  const blocked = (f: Family) =>
    suggestions.some(
      (s) =>
        familyOf(s.kind) === f &&
        (s.status === 'pending' || (s.resolvedAt !== undefined && diffDays(s.resolvedAt, today) < COOLDOWN_DAYS)),
    );

  // Evidence from before an accepted change of the same family is stale.
  const sinceFor = (f: Family): ISODate =>
    suggestions
      .filter((s) => familyOf(s.kind) === f && s.status === 'accepted' && s.resolvedAt)
      .reduce((latest, s) => (s.resolvedAt! > latest ? s.resolvedAt! : latest), '0000-00-00');

  const out: Suggestion[] = [];

  // ---- Paces ---------------------------------------------------------------
  if (!blocked('pace')) {
    const since = sinceFor('pace');
    const keys = analysed
      .filter((x) => x.w.isKey && x.w.type !== 'race' && isRunSession(x.w) && x.w.date > since && x.a.distanceRatio >= 0.6)
      .map((x) => ({ ...x, dev: keyDeviation(x.a) }))
      .slice(-3);
    const slow = keys.filter((k) => k.dev > 0.03);
    const fast = keys.filter((k) => k.dev < -0.03);
    const trial = timeTrialResult(plan, analysed.filter((x) => x.w.date > since));

    if (trial && trial.delta !== 0) {
      const up = trial.delta > 0;
      out.push(
        paceSuggestion(up ? 'paceUp' : 'paceDown', plan, today, tomorrow, trial.delta, {
          title: up ? 'Time trial: raise your paces' : 'Time trial: ease your paces',
          message: up
            ? `You ran your ${trial.km} time trial in ${trial.time} (${formatPace(trial.pace)} /km), faster than the ${formatPace(trial.estimate)} /km your current paces predict. Your fitness is ahead of the plan.`
            : `You ran your ${trial.km} time trial in ${trial.time} (${formatPace(trial.pace)} /km), well short of the ${formatPace(trial.target)} /km target. Easing the paces keeps the coming sessions achievable.`,
          evidence: [`${formatShortDate(trial.w.date)} · ${trial.w.title.replace(/\u00A0/g, ' ')} · ${trial.time}`],
        }),
      );
    } else if (keys.length >= 2 && slow.length >= 2) {
      const avg = slow.reduce((s, k) => s + k.dev, 0) / slow.length;
      const delta = -Math.min(3, Math.max(1, Math.round(avg / 0.02)));
      out.push(
        paceSuggestion('paceDown', plan, today, tomorrow, delta, {
          title: 'Adjust your paces',
          message: `${slow.length === keys.length ? `Your last ${keys.length}` : `${slow.length} of your last ${keys.length}`} key sessions were on average ${formatPercent(avg)} slower than the target pace. Easing the target paces for the rest of the plan keeps the sessions achievable.`,
          evidence: slow.map((k) => `${formatShortDate(k.w.date)} · ${k.w.title} ${k.w.subtitle} · ${formatPercent(k.dev)} slower`),
        }),
      );
    } else if (keys.length >= 3 && fast.length === keys.length && keys.every((k) => k.a.distanceRatio >= 0.95)) {
      const avg = fast.reduce((s, k) => s + k.dev, 0) / fast.length;
      out.push(
        paceSuggestion('paceUp', plan, today, tomorrow, 1, {
          title: 'Raise your paces',
          message: `Your last ${keys.length} key sessions were all faster than target (on average ${formatPercent(avg)}). Your fitness looks ahead of the plan.`,
          evidence: fast.map((k) => `${formatShortDate(k.w.date)} · ${k.w.title} ${k.w.subtitle} · ${formatPercent(k.dev)} faster`),
        }),
      );
    }
  }

  // ---- Volume --------------------------------------------------------------
  if (!blocked('volume')) {
    const since = sinceFor('volume');
    const trackingSince = activities.reduce((m, a) => (a.date < m ? a.date : m), '9999-12-31');
    const missed = plan.workouts.filter(
      (w) =>
        w.date < today &&
        w.date >= addDays(today, -7) &&
        w.date >= trackingSince &&
        w.date > since &&
        w.type !== 'race' &&
        // Gym sessions never come from the watch: an unticked one says nothing about running load.
        w.type !== 'gym' &&
        !matches.has(w.id) &&
        !input.done?.[w.id],
    );
    const recent = analysed.filter((x) => x.w.date > since).slice(-4);
    const cut = recent.filter((x) => x.a.distanceRatio < 0.8);

    if (missed.length >= 2 || cut.length >= 2) {
      const factor = plan.profile.injuryRisk === 'high' ? 0.8 : 0.85;
      const evidence = [
        ...missed.map((w) => `${formatShortDate(w.date)} · ${w.title} · missed`),
        ...cut.map((x) => `${formatShortDate(x.w.date)} · ${x.w.title} · ${Math.round(x.a.distanceRatio * 100)}% of planned distance`),
      ];
      const nextTwoWeeks = plan.workouts.filter((w) => w.date >= tomorrow && w.date <= addDays(tomorrow, 13));
      const before = nextTwoWeeks.filter((w) => w.type === 'easy' || w.type === 'long').reduce((s, w) => s + w.distanceKm, 0);
      out.push({
        id: `volumeDown-${today}`,
        kind: 'volumeDown',
        createdAt: today,
        title: 'Lighten the next two weeks',
        message:
          missed.length >= 2
            ? `You missed ${missed.length} sessions in the last 7 days. Reducing easy and long run distance by ${Math.round((1 - factor) * 100)}% for two weeks helps you get back on track without a jump in load.`
            : `${cut.length} of your last ${recent.length} runs ended well short of the planned distance. Reducing easy and long run distance by ${Math.round((1 - factor) * 100)}% for two weeks lets you rebuild.`,
        evidence,
        adjustment: {
          kind: 'volume',
          fromDate: tomorrow,
          toDate: addDays(tomorrow, 13),
          factor,
          reason: 'Missed or shortened sessions',
        },
        preview: [
          {
            label: 'Easy + long km, next 2 weeks',
            from: `${Math.round(before)} km`,
            to: `${Math.round(before * factor)} km`,
          },
        ],
        status: 'pending',
      });
    }
  }

  // ---- Easy runs too fast (informational) -------------------------------------
  if (!blocked('easy')) {
    const since = sinceFor('easy');
    const easy = analysed
      .filter((x) => (x.w.type === 'easy' || x.w.type === 'long' || x.w.type === 'recovery') && x.a.easyDeviation !== undefined && x.w.date > since)
      .slice(-4);
    const tooFast = easy.filter((x) => x.a.easyDeviation! < -0.05);
    if (easy.length >= 3 && tooFast.length >= 3) {
      const range = paceRangeForZone('easy', vdotOnDate(plan, today));
      out.push({
        id: `easyTooFast-${today}`,
        kind: 'easyTooFast',
        createdAt: today,
        title: 'Easy runs are too fast',
        message: `${tooFast.length} of your last ${easy.length} easy runs were well under your easy pace of ${range ? formatPace(range.target) : ''} /km.`,
        evidence: tooFast.map((x) => `${formatShortDate(x.w.date)} · ${x.w.title} · ${formatPercent(x.a.easyDeviation!)} faster`),
        status: 'pending',
      });
    }
  }

  return out;
}

function paceSuggestion(
  kind: 'paceDown' | 'paceUp',
  plan: TrainingPlan,
  today: ISODate,
  tomorrow: ISODate,
  vdotDelta: number,
  text: { title: string; message: string; evidence: string[] },
): Suggestion {
  const v = vdotOnDate(plan, tomorrow);
  const zones: Zone[] = ['threshold', 'interval', goalZone(plan.profile.goal)];
  return {
    id: `${kind}-${today}`,
    kind,
    createdAt: today,
    ...text,
    adjustment: {
      kind: 'pace',
      fromDate: tomorrow,
      vdotDelta,
      reason: kind === 'paceDown' ? 'Key sessions slower than target' : 'Key sessions faster than target',
    },
    preview: zones.map((z) => ({
      label: ZONE_LABEL[z],
      from: formatPace(paceRangeForZone(z, v)!.target),
      to: formatPace(paceRangeForZone(z, v + vdotDelta)!.target),
    })),
    status: 'pending',
  };
}

/**
 * The latest time trial run as the structured workout (laps line up with the steps), and the pace
 * change it points to: + when faster than the estimated race pace, − when more than 2 % slower
 * than the trial target, 0 when it confirms the current paces.
 */
function timeTrialResult(plan: TrainingPlan, analysed: { w: PlannedWorkout; a: WorkoutAnalysis }[]) {
  const last = analysed.filter((x) => x.w.type === 'timeTrial' && x.a.lapsMatched).slice(-1)[0];
  if (!last) return undefined;
  const step = flattenBlocks(last.w.blocks).find((s) => s.zone === 'trial');
  const res = last.a.steps.find((s) => s.label === 'Time trial');
  if (!step || !res || step.duration.kind !== 'distance' || !step.pace) return undefined;
  const m = step.duration.meters;
  const seconds = res.actualPace * (m / 1000);
  const current = vdotOnDate(plan, last.w.date);
  const estimate = predictRaceSeconds(current, m) / (m / 1000);
  const fromTrial = vdotFromPerformance(m, seconds);
  let delta = 0;
  if (res.actualPace < estimate * 0.99) delta = Math.min(3, Math.max(1, Math.round(fromTrial - current)));
  else if (res.deviation > 0.02) delta = -Math.min(3, Math.max(1, Math.round(current - fromTrial - 1)));
  return {
    w: last.w,
    delta,
    km: formatMeters(m),
    time: formatClock(Math.round(seconds)),
    pace: Math.round(res.actualPace),
    estimate: Math.round(estimate),
    target: step.pace.target,
  };
}
