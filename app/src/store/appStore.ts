import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { Account } from '@/services/account/flow';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  addDays,
  applyAdjustment,
  computeSuggestions,
  diffDays,
  generatePlan,
  copySessions,
  matchActivities,
  simulateActivity, // PREVIEW (temporary)
  todayISO,
  withMoves,
  withEased,
  workoutStatus,
} from '@/engine';
import type { WatchProvider } from '@/services/watch/types';
import type {
  CustomSession,
  CompletedActivity,
  ISODate,
  PlanAdjustment,
  PlanMoves,
  PlannedWorkout,
  Suggestion,
  TrainingPlan,
  UserProfile,
  WorkoutStatus,
} from '@/engine';

export interface SyncRecord {
  /** Hash of the workout content that was pushed. A different hash = needs update. */
  hash: string;
  date: ISODate;
  externalId?: string;
  scheduleId?: string;
  /** Platform message, e.g. COROS sessions that must be removed in the COROS app. */
  note?: string;
  syncedAt: string;
  error?: string;
}

export interface WatchState {
  /** Which watch platform: Garmin Connect or COROS. */
  provider: WatchProvider;
  /** 'demo' simulates the watch locally; 'live' talks to the RunPlan server. */
  mode: 'demo' | 'live';
  serverUrl: string;
  /** Signed in to the RunPlan server (Sign in with Apple). Only used in 'live' mode. */
  account?: Account;
  /** This phone has a device account from before Sign in with Apple, which must sign in once. */
  needsAppleSignIn?: boolean;
  connected: boolean;
  lastSyncAt?: string;
  lastError?: string;
  autoSync: boolean;
  records: Record<string, SyncRecord>;
}

/** What we persist to rebuild the plan. The plan itself is derived (deterministic). */
interface PlanInput {
  profile: UserProfile;
  adjustments: PlanAdjustment[];
  moves: PlanMoves;
  createdAt: string;
  /** Sessions made easier ("Not feeling 100% today"). */
  eased?: string[];
  /** Own programs: the sessions the athlete built. */
  custom?: CustomSession[];
}

interface AppState {
  planInput?: PlanInput;
  plan?: TrainingPlan;
  activities: CompletedActivity[];
  skipped: Record<string, boolean>;
  /** Sessions the athlete ticked off by hand (ran without a watch, or didn't start the workout on it). */
  done: Record<string, boolean>;
  /** Sessions to do indoors: rides on a trainer, runs on a treadmill (minutes instead of km, sent to the watch that way). */
  indoor: Record<string, boolean>;
  suggestions: Suggestion[];
  watch: WatchState;
  /** Light, dark, or follow the phone. */
  appearance: Appearance;

  createPlan(profile: UserProfile): void;
  setAppearance(a: Appearance): void;
  resetPlan(): void;
  setSkipped(workoutId: string, skipped: boolean): void;
  setDone(workoutId: string, done: boolean): void;
  /** "Not feeling 100% today": swap in an easier version of the session, or go back to the full one. */
  setEased(workoutId: string, eased: boolean): void;
  setIndoor(workoutId: string, indoor: boolean): void;
  ingestActivities(acts: CompletedActivity[]): void;
  acceptSuggestion(id: string): void;
  dismissSuggestion(id: string): void;
  setMoves(moves: PlanMoves): void;
  /** Pace or heart-rate targets for runs. Rebuilds the plan; nothing else changes. */
  setRunTargets(targets: 'pace' | 'hr', maxHr?: number): void;
  setWatch(patch: Partial<WatchState>): void;
  setSyncRecord(workoutId: string, rec: SyncRecord | undefined): void;
  loadDemo(profile: UserProfile, activities: CompletedActivity[]): void;
  /** Own programs: add or change a session. */
  saveSession(session: CustomSession): void;
  deleteSession(id: string): void;
  /** Copies of a session on other dates (copy to a day; repeat weekly). */
  copySession(id: string, dates: ISODate[]): void;
  /** Copies every session of one week into another (copy last week). */
  copyWeek(fromMonday: ISODate, toMonday: ISODate): void;
}

const DEFAULT_SERVER = '';

export type Appearance = 'system' | 'light' | 'dark';

/** Own programs: stores the built sessions and rebuilds the plan from them. */
function setCustom(custom: CustomSession[]) {
  const { planInput } = useAppStore.getState();
  if (!planInput) return;
  const next = { ...planInput, custom };
  useAppStore.setState({ planInput: next, plan: generatePlan(next.profile, next) });
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      activities: [],
      skipped: {},
      done: {},
      indoor: {},
      suggestions: [],
      watch: { provider: 'garmin', mode: 'demo', serverUrl: DEFAULT_SERVER, connected: false, autoSync: true, records: {} },
      appearance: 'system',

      setAppearance(appearance) {
        set({ appearance });
      },

      createPlan(profile) {
        const createdAt = new Date().toISOString();
        // Editing an own program's setup keeps the sessions built so far.
        const custom = profile.own && get().planInput?.profile.own ? get().planInput?.custom ?? [] : profile.own ? [] : undefined;
        const plan = generatePlan(profile, { createdAt, custom });
        set({
          planInput: { profile: plan.profile, adjustments: [], moves: {}, createdAt, custom },
          plan,
          activities: [],
          skipped: {},
          done: {},
          indoor: {},
          suggestions: [],
          watch: { ...get().watch, records: {} },
        });
      },

      setMoves(moves) {
        const { plan, planInput } = get();
        if (!plan || !planInput) return;
        set({ plan: withMoves(plan, moves), planInput: { ...planInput, moves } });
      },

      setRunTargets(targets, maxHr) {
        const { planInput } = get();
        if (!planInput) return;
        const profile = { ...planInput.profile, targets, maxHr: maxHr ?? planInput.profile.maxHr };
        const plan = generatePlan(profile, { ...planInput, custom: planInput.custom });
        set({ plan, planInput: { ...planInput, profile: plan.profile } });
      },

      resetPlan() {
        set({
          planInput: undefined,
          plan: undefined,
          activities: [],
          skipped: {},
          done: {},
          indoor: {},
          suggestions: [],
          watch: { ...get().watch, records: {} },
        });
      },

      setIndoor(workoutId, indoor) {
        const next = { ...get().indoor };
        if (indoor) next[workoutId] = true;
        else delete next[workoutId];
        set({ indoor: next });
      },

      setSkipped(workoutId, skipped) {
        const next = { ...get().skipped };
        if (skipped) next[workoutId] = true;
        else delete next[workoutId];
        const done = { ...get().done };
        if (skipped) delete done[workoutId];
        set({ skipped: next, done });
      },

      setDone(workoutId, isDone) {
        const next = { ...get().done };
        if (isDone) next[workoutId] = true;
        else delete next[workoutId];
        const skipped = { ...get().skipped };
        if (isDone) delete skipped[workoutId];
        set({ done: next, skipped });
      },

      setEased(workoutId, eased) {
        const { plan, planInput } = get();
        if (!plan || !planInput) return;
        const next = withEased(plan, workoutId, eased);
        set({ plan: next, planInput: { ...planInput, eased: next.eased } });
      },

      ingestActivities(acts) {
        const { plan } = get();
        const byId = new Map(get().activities.map((a) => [a.id, a]));
        for (const a of acts) byId.set(a.id, a);
        const activities = [...byId.values()].sort((a, b) => a.startTime.localeCompare(b.startTime));
        let suggestions = get().suggestions;
        // Own programs get no fine-tuning: it works by rebuilding a generated plan.
        if (plan && !plan.profile.own) {
          const fresh = computeSuggestions({
            plan,
            activities,
            skipped: get().skipped,
            done: get().done,
            suggestions,
            today: todayISO(),
          });
          suggestions = [...suggestions, ...fresh.filter((f) => !suggestions.some((s) => s.id === f.id))];
        }
        set({ activities, suggestions });
      },

      acceptSuggestion(id) {
        const { plan, planInput, suggestions } = get();
        const s = suggestions.find((x) => x.id === id);
        if (!s || !plan || !planInput) return;
        const today = todayISO();
        let nextPlan = plan;
        let adjustments = planInput.adjustments;
        if (s.adjustment) {
          // If accepted a few days after it was proposed, start from tomorrow.
          const tomorrow = addDays(today, 1);
          let adj: PlanAdjustment = s.adjustment;
          if (adj.fromDate < tomorrow) {
            const shift = diffDays(adj.fromDate, tomorrow);
            adj =
              adj.kind === 'volume'
                ? { ...adj, fromDate: tomorrow, toDate: addDays(adj.toDate, shift) }
                : { ...adj, fromDate: tomorrow };
          }
          nextPlan = applyAdjustment(plan, adj);
          adjustments = nextPlan.adjustments;
        }
        set({
          plan: nextPlan,
          planInput: { ...planInput, adjustments, eased: nextPlan.eased },
          suggestions: suggestions.map((x) => (x.id === id ? { ...x, status: 'accepted', resolvedAt: today } : x)),
        });
      },

      dismissSuggestion(id) {
        const today = todayISO();
        set({
          suggestions: get().suggestions.map((x) => (x.id === id ? { ...x, status: 'dismissed', resolvedAt: today } : x)),
        });
      },

      setWatch(patch) {
        set({ watch: { ...get().watch, ...patch } });
      },

      setSyncRecord(workoutId, rec) {
        const records = { ...get().watch.records };
        if (rec) records[workoutId] = rec;
        else delete records[workoutId];
        set({ watch: { ...get().watch, records } });
      },

      saveSession(session) {
        const list = get().planInput?.custom ?? [];
        setCustom(list.some((x) => x.id === session.id) ? list.map((x) => (x.id === session.id ? session : x)) : [...list, session]);
      },

      deleteSession(id) {
        setCustom((get().planInput?.custom ?? []).filter((x) => x.id !== id));
      },

      copySession(id, dates) {
        const list = get().planInput?.custom ?? [];
        const s = list.find((x) => x.id === id);
        if (!s) return;
        setCustom([...list, ...dates.flatMap((d) => copySessions([s], diffDays(s.date, d)))]);
      },

      copyWeek(fromMonday, toMonday) {
        const list = get().planInput?.custom ?? [];
        const from = list.filter((x) => x.date >= fromMonday && x.date <= addDays(fromMonday, 6));
        setCustom([...list, ...copySessions(from, diffDays(fromMonday, toMonday))]);
      },

      loadDemo(profile, activities) {
        const createdAt = new Date().toISOString();
        const plan = generatePlan(profile, { createdAt });
        set({
          planInput: { profile: plan.profile, adjustments: [], moves: {}, createdAt },
          plan,
          activities: [],
          skipped: {},
          done: {},
          indoor: {},
          suggestions: [],
          watch: { ...get().watch, mode: 'demo', connected: true, records: {} },
        });
        get().ingestActivities(activities);
      },
    }),
    {
      name: 'runplan-state-v3',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        planInput: s.planInput,
        activities: s.activities,
        skipped: s.skipped,
        done: s.done,
        indoor: s.indoor,
        suggestions: s.suggestions,
        watch: s.watch,
        appearance: s.appearance,
      }),
      // The plan is regenerated from its inputs; generation is deterministic.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>;
        const merged = { ...current, ...p };
        if (p.planInput) {
          merged.plan = generatePlan(p.planInput.profile, {
            adjustments: p.planInput.adjustments,
            moves: p.planInput.moves ?? {},
            createdAt: p.planInput.createdAt,
            eased: p.planInput.eased ?? [],
            custom: p.planInput.custom,
          });
        }
        return merged;
      },
    },
  ),
);

export function useHydrated(): boolean {
  const [hydrated, setHydrated] = useState(useAppStore.persist.hasHydrated());
  useEffect(() => {
    const unsub = useAppStore.persist.onFinishHydration(() => setHydrated(true));
    setHydrated(useAppStore.persist.hasHydrated());
    return unsub;
  }, []);
  return hydrated;
}

export interface PlanView {
  plan: TrainingPlan;
  today: ISODate;
  matches: Map<string, CompletedActivity>;
  statusOf(w: PlannedWorkout): WorkoutStatus;
  /** Ticked off by hand, with no watch activity matched to it. */
  doneByHand(w: PlannedWorkout): boolean;
  /** The main (morning) session on a date. */
  workoutOn(date: ISODate): PlannedWorkout | undefined;
  /** All sessions on a date, morning first. */
  workoutsOn(date: ISODate): PlannedWorkout[];
}

/** Plan plus derived completion status. Returns undefined when there is no plan. */
export function usePlanView(): PlanView | undefined {
  const plan = useAppStore((s) => s.plan);
  const activities = useAppStore((s) => s.activities);
  const skipped = useAppStore((s) => s.skipped);
  const done = useAppStore((s) => s.done);
  const today = todayISO();
  return useMemo(() => {
    if (!plan) return undefined;
    // PREVIEW (temporary, dev builds only, never saved): a synced Garmin run for the Wed 9 Dec session,
    // to see the done checkmark and the run card. Remove this block and the import above when done.
    const previewOf = plan.workouts.find((w) => w.date === '2026-12-09' && w.slot !== 'pm');
    const preview: CompletedActivity[] =
      __DEV__ && previewOf
        ? [
            {
              ...simulateActivity(previewOf, plan, { keySlowdown: 0, rand: () => 0.5 }),
              id: 'preview-run',
              source: 'garmin',
              device: 'Forerunner 965',
              startTime: '2026-12-09T16:50:00',
              // A lumpy, not-quite-closed loop so the route trace and finish dot show.
              route: Array.from({ length: 80 }, (_, i): [number, number] => {
                const t = (i / 79) * 1.85 * Math.PI;
                return [55.68 + 0.011 * Math.sin(t) + 0.002 * Math.sin(4 * t), 12.57 + 0.016 * Math.cos(t) + 0.003 * Math.cos(3 * t)];
              }),
            },
          ]
        : [];
    const matches = matchActivities(plan.workouts, [...activities, ...preview]);
    const byDate = new Map<ISODate, PlannedWorkout[]>();
    for (const w of plan.workouts) byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
    return {
      plan,
      today,
      matches,
      statusOf: (w) => workoutStatus(w, matches.has(w.id) || !!done[w.id], !!skipped[w.id], today),
      doneByHand: (w) => !matches.has(w.id) && !!done[w.id],
      workoutOn: (date) => byDate.get(date)?.find((w) => w.slot !== 'pm'),
      workoutsOn: (date) => byDate.get(date) ?? [],
    };
  }, [plan, activities, skipped, done, today]);
}
