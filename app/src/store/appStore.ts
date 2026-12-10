import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { Account, Client } from '@/services/account/flow';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  addDays,
  applyAdjustment,
  computeSuggestions,
  diffDays,
  generatePlan,
  copySessions,
  demoGym,
  demoStartDate,
  liftedSteps,
  simulateHistory,
  sportFits,
  moveCustomSession,
  matchActivities,
  todayISO,
  unmatchedByDate,
  withMoves,
  withEased,
  workoutStatus,
} from '@/engine';
import type { WatchProvider } from '@/services/watch/types';
import type {
  CustomSession,
  GymLog,
  CompletedActivity,
  ISODate,
  PlanAdjustment,
  PlanMoves,
  PlannedWorkout,
  Suggestion,
  TrainingPlan,
  UserProfile,
  WorkoutBlock,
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
  serverUrl: string;
  connected: boolean;
  lastSyncAt?: string;
  lastError?: string;
  autoSync: boolean;
  records: Record<string, SyncRecord>;
}

/** What we persist to rebuild the plan. The plan itself is derived (deterministic). */
export interface PlanInput {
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
  /** Who is signed in on this phone (the session token itself is in the keychain). */
  account?: Account;
  /** Coach accounts: the athletes, and the one whose plan the app shows (all screens show it). */
  clients: Client[];
  client?: string;
  /** When the server last held the same plan as this phone (its updatedAt, from the last save or load). */
  stateAt?: string;
  planInput?: PlanInput;
  plan?: TrainingPlan;
  activities: CompletedActivity[];
  skipped: Record<string, boolean>;
  /** Sessions the athlete ticked off by hand (ran without a watch, or didn't start the workout on it). */
  done: Record<string, boolean>;
  /** Sessions to do indoors: rides on a trainer, runs on a treadmill (minutes instead of km, sent to the watch that way). */
  indoor: Record<string, boolean>;
  /** Gym sessions: the sets the athlete logged (what they lifted), by session. */
  gymLog: Record<string, GymLog>;
  /** Synced activities connected to a session by hand (the watch didn't link them): workout id -> activity id. */
  links: Record<string, string>;
  suggestions: Suggestion[];
  watch: WatchState;
  /** Light, dark, or follow the phone. */
  appearance: Appearance;
  /** The lift the folded "Estimated lifts" card shows (lower case); the most-trained lift when unset. */
  shownLift?: string;

  createPlan(profile: UserProfile): void;
  setAppearance(a: Appearance): void;
  setShownLift(name: string): void;
  resetPlan(): void;
  setSkipped(workoutId: string, skipped: boolean): void;
  setDone(workoutId: string, done: boolean): void;
  /** Connects a synced activity to a session (taking it off any other session), or disconnects it (undefined). */
  setLink(workoutId: string, activityId: string | undefined): void;
  /** "Not feeling 100% today": swap in an easier version of the session, or go back to the full one. */
  setEased(workoutId: string, eased: boolean): void;
  setIndoor(workoutId: string, indoor: boolean): void;
  /** Saves what was lifted in a gym session and ticks it off. */
  finishGym(workoutId: string, log: GymLog): void;
  ingestActivities(acts: CompletedActivity[]): void;
  acceptSuggestion(id: string): void;
  dismissSuggestion(id: string): void;
  setMoves(moves: PlanMoves): void;
  /** Pace or heart-rate targets for runs. Rebuilds the plan; nothing else changes. */
  setRunTargets(targets: 'pace' | 'hr', maxHr?: number): void;
  setWatch(patch: Partial<WatchState>): void;
  setSyncRecord(workoutId: string, rec: SyncRecord | undefined): void;
  /** Own programs: add or change a session. */
  saveSession(session: CustomSession): void;
  deleteSession(id: string): void;
  /** Copies of a session on other dates (copy to a day; repeat weekly). */
  copySession(id: string, dates: ISODate[]): void;
  /** Own programs: moves a session to another day of its week (swapping with the session there). */
  moveSession(id: string, date: ISODate): void;
  /** Copies every session of one week into another (copy last week). */
  copyWeek(fromMonday: ISODate, toMonday: ISODate): void;
}

/** The Train2Race server. Fixed: the app never asks for it (EXPO_PUBLIC_SERVER_URL points a dev build at a local server). */
export const SERVER_URL = process.env.EXPO_PUBLIC_SERVER_URL || 'https://train2race.onrender.com';

export type Appearance = 'system' | 'light' | 'dark';

/** The plan, rebuilt from what is stored (generation is deterministic). */
const buildPlan = (i: PlanInput) =>
  generatePlan(i.profile, { adjustments: i.adjustments, moves: i.moves ?? {}, createdAt: i.createdAt, eased: i.eased ?? [], custom: i.custom });

/** What an account keeps on the server: the plan and progress. Activities come from the watch again. */
export interface SyncedState {
  planInput?: PlanInput;
  skipped: Record<string, boolean>;
  done: Record<string, boolean>;
  indoor: Record<string, boolean>;
  /** Missing in saves from before gym logging. */
  gymLog?: Record<string, GymLog>;
  /** Missing in saves from before connecting by hand. */
  links?: Record<string, string>;
  suggestions: Suggestion[];
  watch: Pick<WatchState, 'provider' | 'connected' | 'autoSync' | 'records'>;
}

export function syncedState(s: AppState = useAppStore.getState()): SyncedState {
  const { provider, connected, autoSync, records } = s.watch;
  return { planInput: s.planInput, skipped: s.skipped, done: s.done, indoor: s.indoor, gymLog: s.gymLog, links: s.links, suggestions: s.suggestions, watch: { provider, connected, autoSync, records } };
}

/**
 * Replaces this phone's plan and progress with an account's (after signing in, a change on another
 * phone, or a coach picking an athlete; null: nothing saved yet). A coach's phone keeps its own
 * watch settings: the athlete's watch is theirs.
 */
export function applySyncedState(d: SyncedState | null, stateAt: string | undefined) {
  const { watch, account } = useAppStore.getState();
  useAppStore.setState({
    stateAt,
    planInput: d?.planInput,
    plan: d?.planInput ? buildPlan(d.planInput) : undefined,
    skipped: d?.skipped ?? {},
    done: d?.done ?? {},
    indoor: d?.indoor ?? {},
    gymLog: d?.gymLog ?? {},
    links: d?.links ?? {},
    suggestions: d?.suggestions ?? [],
    watch: account?.username || !d ? watch : { ...watch, ...d.watch, lastSyncAt: undefined, lastError: undefined },
  });
}

/** Signing out: nothing of the account stays on the phone. */
export function clearAccountData() {
  const { watch } = useAppStore.getState();
  useAppStore.setState({
    account: undefined,
    clients: [],
    client: undefined,
    stateAt: undefined,
    planInput: undefined,
    plan: undefined,
    activities: [],
    skipped: {},
    done: {},
    indoor: {},
    gymLog: {},
    links: {},
    suggestions: [],
    watch: { ...watch, connected: false, records: {}, lastSyncAt: undefined, lastError: undefined },
  });
}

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
      clients: [],
      activities: [],
      skipped: {},
      done: {},
      indoor: {},
      gymLog: {},
      links: {},
      suggestions: [],
      watch: { provider: 'garmin', serverUrl: SERVER_URL, connected: false, autoSync: true, records: {} },
      appearance: 'system',

      setAppearance(appearance) {
        set({ appearance });
      },

      setShownLift(name) {
        set({ shownLift: name.trim().toLowerCase() });
      },

      createPlan(profile) {
        const createdAt = new Date().toISOString();
        // Changing the setup keeps the sessions built or added so far (an own program's, or a hybrid
        // plan's gym sessions), unless it switches between an own program and a generated plan.
        const prev = get().planInput;
        let custom = prev && !!prev.profile.own === !!profile.own ? prev.custom ?? (profile.own ? [] : undefined) : profile.own ? [] : undefined;
        // EXPO_PUBLIC_DEMO_DONE=1 (development only): the plan started three weeks ago and its past
        // sessions come with made-up watch data, to see completed sessions. Hybrid plans also get three
        // logged Strength sessions, for "Your session" and the lift progress.
        const demo = __DEV__ && process.env.EXPO_PUBLIC_DEMO_DONE === '1';
        if (demo) profile = { ...profile, startDate: demoStartDate(todayISO()) };
        const gym = demo && profile.program === 'hybrid' ? demoGym(profile, todayISO()) : undefined;
        if (gym) custom = [...(custom ?? []), ...gym.custom];
        const plan = generatePlan(profile, { createdAt, custom });
        set({
          planInput: { profile: plan.profile, adjustments: [], moves: {}, createdAt, custom },
          plan,
          activities: demo ? simulateHistory(plan, todayISO()) : [],
          skipped: {},
          done: gym ? Object.fromEntries(gym.custom.map((c) => [c.id, true])) : {},
          indoor: {},
          gymLog: gym?.log ?? {},
          links: {},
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
          gymLog: {},
          links: {},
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

      finishGym(workoutId, log) {
        set({ gymLog: { ...get().gymLog, [workoutId]: log } });
        get().setDone(workoutId, true);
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

      setLink(workoutId, activityId) {
        // One session per activity: connecting it here takes it off any other session.
        const links = Object.fromEntries(Object.entries(get().links).filter(([w, a]) => w !== workoutId && a !== activityId));
        if (activityId) links[workoutId] = activityId;
        set({ links });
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
        // Own programs get no fine-tuning: it works by rebuilding a generated plan. A coach's phone
        // leaves fine-tuning to the athlete.
        if (plan && !plan.profile.own && !get().account?.username) {
          const fresh = computeSuggestions({
            plan,
            activities,
            skipped: get().skipped,
            done: get().done,
            links: get().links,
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

      moveSession(id, date) {
        const plan = get().plan;
        if (plan) setCustom(moveCustomSession(plan, id, date));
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
    }),
    {
      // Kept from the app's working name: renaming it would lose every saved plan.
      name: 'runplan-state-v3',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        account: s.account,
        clients: s.clients,
        client: s.client,
        stateAt: s.stateAt,
        planInput: s.planInput,
        activities: s.activities,
        skipped: s.skipped,
        done: s.done,
        indoor: s.indoor,
        gymLog: s.gymLog,
        links: s.links,
        suggestions: s.suggestions,
        watch: s.watch,
        appearance: s.appearance,
        shownLift: s.shownLift,
      }),
      // The plan is regenerated from its inputs; generation is deterministic.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>;
        const merged = { ...current, ...p };
        // Older installs saved a typed address (or none): always use the Train2Race server.
        // The demo watch is gone: a demo "connection" and its records go with it.
        const demo = (p.watch as { mode?: string } | undefined)?.mode === 'demo';
        if (p.watch) merged.watch = { ...p.watch, serverUrl: SERVER_URL, ...(demo ? { connected: false, records: {}, lastSyncAt: undefined } : {}) };
        // Before email accounts the account sat under watch; those installs sign in once (their plan is kept).
        delete (merged.watch as { account?: unknown }).account;
        if (p.planInput) merged.plan = buildPlan(p.planInput);
        return merged;
      },
    },
  ),
);

export function useHydrated(): boolean {
  return useSyncExternalStore(useAppStore.persist.onFinishHydration, useAppStore.persist.hasHydrated);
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
  /** Synced runs, rides and swims on a date that are not part of the plan (shown grey). */
  extrasOn(date: ISODate): CompletedActivity[];
  /** Grey activities a session can be connected to: its sport, within a week of its day, newest first. */
  connectable(w: PlannedWorkout): CompletedActivity[];
  /** Done gym sessions as they were done: logged sets with what was lifted, else the planned sets. */
  liftSessions: { date: ISODate; blocks: WorkoutBlock[] }[];
}

/** Plan plus derived completion status. Returns undefined when there is no plan. */
export function usePlanView(): PlanView | undefined {
  const plan = useAppStore((s) => s.plan);
  const activities = useAppStore((s) => s.activities);
  const skipped = useAppStore((s) => s.skipped);
  const done = useAppStore((s) => s.done);
  const gymLog = useAppStore((s) => s.gymLog);
  const links = useAppStore((s) => s.links);
  const today = todayISO();
  return useMemo(() => {
    if (!plan) return undefined;
    const matches = matchActivities(plan.workouts, activities, links);
    const extras = unmatchedByDate(activities, matches);
    const byDate = new Map<ISODate, PlannedWorkout[]>();
    for (const w of plan.workouts) byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
    const statusOf = (w: PlannedWorkout) => workoutStatus(w, matches.has(w.id) || !!done[w.id], !!skipped[w.id], today);
    return {
      plan,
      today,
      matches,
      statusOf,
      doneByHand: (w) => !matches.has(w.id) && !!done[w.id],
      workoutOn: (date) => byDate.get(date)?.find((w) => w.slot !== 'pm'),
      workoutsOn: (date) => byDate.get(date) ?? [],
      extrasOn: (date) => extras.get(date) ?? [],
      connectable: (w) =>
        [...extras.values()]
          .flat()
          .filter((a) => sportFits(w, a.sport) && Math.abs(diffDays(a.date, w.date)) <= 7)
          .reverse(),
      liftSessions: plan.workouts
        .filter((w) => w.type === 'gym' && statusOf(w) === 'completed')
        .map((w) => ({ date: w.date, blocks: gymLog[w.id] ? liftedSteps(w.blocks, gymLog[w.id]) : w.blocks })),
    };
  }, [plan, activities, skipped, done, gymLog, links, today]);
}
