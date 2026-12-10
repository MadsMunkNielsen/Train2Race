import { addDays } from '@/engine';
import { applySyncedState, clearAccountData, syncedState, useAppStore } from '@/store/appStore';
import type { SyncedState } from '@/store/appStore';
import { clearWatchCalendar, getWatchClient } from '../sync';
import { AccountError, changeEmail, changePassword, checkAccount, deleteAccount, listClients, loadState, saveState, setCoach, signIn, signOut } from './flow';
import type { AccountDeps, Saved } from './flow';
import { changedParts, rebase } from './merge';
import { getSessionToken, setSessionToken } from './session';

export { getSessionToken } from './session';

export { AccountError } from './flow';
export type { Account, Client } from './flow';

const deps: AccountDeps = {
  fetch: (url, init) => fetch(url, init),
  getToken: getSessionToken,
  setToken: setSessionToken,
};

const serverUrl = () => useAppStore.getState().watch.serverUrl;
const isCoach = () => !!useAppStore.getState().account?.username;
/** Whose plan this phone shows: its own (undefined), or a coach's chosen athlete. */
const subject = () => (isCoach() ? useAppStore.getState().client : undefined);

/** Parts of the plan and progress changed on this phone and not saved yet (see merge.ts). */
const unsaved = new Set<string>();
let applying = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Shows a state from the server. Not a change of this phone's, so it is not saved back. */
function show(d: SyncedState | null, at: string | null, extra: Partial<ReturnType<typeof useAppStore.getState>> = {}) {
  applying = true;
  try {
    if (Object.keys(extra).length) useAppStore.setState(extra);
    applySyncedState(d, at ?? undefined);
  } finally {
    applying = false;
  }
}

let saving: Promise<void> = Promise.resolve();

/**
 * Saves this phone's plan and progress to the account (a coach: the athlete's plan). Saves run one
 * after another, in order. If someone else saved since this phone loaded (another phone, the
 * athlete, their coach), their save is taken with this phone's changes on top, and saved.
 */
export function saveToAccount(): Promise<void> {
  saving = saving
    .catch(() => undefined)
    .then(async () => {
      const who = subject();
      // A coach saves only an athlete's plan, once the athlete has one.
      if (isCoach() && (!who || !useAppStore.getState().planInput)) return;
      const parts = [...unsaved];
      unsaved.clear();
      // What is saved, and whose it is, are read together: a coach may switch athlete while it saves.
      const local = syncedState();
      try {
        let res = await saveState(serverUrl(), local, useAppStore.getState().stateAt ?? null, deps, who);
        if ('conflict' in res) {
          const { data, updatedAt } = res.conflict;
          // On top of what the screen shows now (with changes made meanwhile), if it still shows this plan.
          const same = subject() === who;
          const mine = same ? syncedState() : local;
          const merged = data ? rebase(data, mine, [...parts, ...(same ? unsaved : [])]) : mine;
          if (same) show(merged, updatedAt);
          res = await saveState(serverUrl(), merged, updatedAt, deps, who);
          if ('conflict' in res) throw new AccountError('The plan changed elsewhere while saving. It saves again with your next change.', 'server');
        }
        if (subject() === who) useAppStore.setState({ stateAt: res.updatedAt });
      } catch (e) {
        for (const p of parts) unsaved.add(p);
        throw e;
      }
    });
  return saving;
}

/**
 * Logs in or makes an account (a coach account with a username), then loads its plan. A new
 * account (or one that never saved a plan) keeps the plan already on this phone, so nobody loses
 * the plan they made before accounts existed. A coach has no plan of their own: they see their athletes'.
 */
export async function signInWithEmail(mode: 'login' | 'signup', email: string, password: string, username?: string): Promise<void> {
  const account = await signIn(mode, serverUrl(), email, password, deps, username);
  unsaved.clear();
  if (account.username) {
    show(null, null, { account, clients: [], client: undefined, activities: [] });
    await refreshCoach().catch(() => undefined);
    return;
  }
  const remote = await loadState<SyncedState>(serverUrl(), deps);
  if (remote.data && remote.updatedAt) show(remote.data, remote.updatedAt);
  useAppStore.setState({ account });
  if (!remote.data) await saveToAccount();
}

/**
 * On launch and when the app comes back: takes the plan if it changed elsewhere since this phone
 * last saved or loaded (keeping this phone's unsaved changes on top), otherwise saves this phone's
 * (in case a save failed offline).
 */
// ponytail: unsaved changes are remembered in memory only; after the app is closed, a change made elsewhere wins over them.
export async function refreshFromAccount(): Promise<void> {
  if (!useAppStore.getState().account) return;
  const who = subject();
  if (isCoach() && !who) return;
  try {
    const remote = await loadState<SyncedState>(serverUrl(), deps, who);
    // A coach switched athlete meanwhile: this is not the plan on screen.
    if (subject() !== who) return;
    if (remote.data && remote.updatedAt && remote.updatedAt !== useAppStore.getState().stateAt) {
      show(rebase(remote.data, syncedState(), unsaved), remote.updatedAt);
      if (unsaved.size) await saveToAccount();
    } else if (!isCoach() || unsaved.size) await saveToAccount();
  } catch (e) {
    if ((e as { code?: string }).code === 'signed_out') useAppStore.setState({ account: undefined });
    // Offline: try again next time.
  }
}

/** Saves to the account two seconds after the plan or progress changes. Call once at start-up. */
export function startSavingToAccount(): () => void {
  return useAppStore.subscribe((s, prev) => {
    // Not signed in, or the change came from the account itself.
    if (!s.account || applying) return;
    const parts = changedParts(syncedState(prev), syncedState(s));
    if (!parts.length) return;
    for (const p of parts) unsaved.add(p);
    clearTimeout(timer);
    timer = setTimeout(() => saveToAccount().catch(() => undefined), 2000);
  });
}

// ---------------------------------------------------------------------------
// Coaches

/** The chosen athlete's runs, rides and swims from their watch, since their plan started (then since the last one). */
async function pullClientActivities(): Promise<void> {
  const { plan, client, activities } = useAppStore.getState();
  if (!plan || !client) return;
  const last = activities.at(-1)?.date;
  const since = last && last > plan.startDate ? addDays(last, -2) : plan.startDate;
  const acts = await getWatchClient().fetchActivities(since, client);
  // Switched to another athlete meanwhile: these are not theirs.
  if (useAppStore.getState().client === client) useAppStore.getState().ingestActivities(acts);
}

/**
 * A coach picks the athlete the app shows. Changes to the current athlete's plan are saved first (a
 * save under way finishes); when that fails (offline) the app stays with them, so nothing is lost.
 */
export async function selectClient(id: string | undefined): Promise<void> {
  clearTimeout(timer);
  await saving.catch(() => undefined);
  if (unsaved.size) await saveToAccount();
  const remote: Saved<SyncedState> = id ? await loadState<SyncedState>(serverUrl(), deps, id) : { data: null, updatedAt: null };
  unsaved.clear();
  show(remote.data, remote.updatedAt, { client: id, activities: [] });
  await pullClientActivities();
}

/** A coach's athletes, and the chosen one's plan and workouts: on launch, when the app comes back, after signing in. */
export async function refreshCoach(): Promise<void> {
  const clients = await listClients(serverUrl(), deps);
  useAppStore.setState({ clients });
  const current = useAppStore.getState().client;
  if (!current || !clients.some((c) => c.id === current)) {
    // The athlete removed this coach: changes to their plan can't be saved any more.
    unsaved.clear();
    return selectClient(clients[0]?.id);
  }
  await refreshFromAccount();
  await pullClientActivities();
}

/** An athlete names their coach (by username), or removes them (null). */
export async function updateCoach(username: string | null): Promise<void> {
  useAppStore.setState({ account: await setCoach(serverUrl(), username, deps) });
}

// ---------------------------------------------------------------------------

/** Asks the server who this phone is signed in as (e.g. when Settings opens). */
export async function refreshAccount(): Promise<void> {
  try {
    const account = await checkAccount(serverUrl(), deps);
    // A session that ended (signed out or deleted on another phone): sign in again. The plan stays.
    useAppStore.setState({ account });
  } catch {
    // Offline: keep what we know.
  }
}

/** Signs out. The plan is saved to the account first, so it is there on the next sign-in. */
export async function logOut(): Promise<void> {
  if (!isCoach() || unsaved.size) await saveToAccount();
  await signOut(serverUrl(), deps);
  unsaved.clear();
  clearAccountData();
}

export const updatePassword = (password: string, newPassword: string) => changePassword(serverUrl(), password, newPassword, deps);

export async function updateEmail(email: string, password: string): Promise<void> {
  useAppStore.setState({ account: await changeEmail(serverUrl(), email, password, deps) });
}

export async function deleteAccountAndData(): Promise<void> {
  if (!isCoach()) await clearWatchCalendar().catch(() => undefined);
  await deleteAccount(serverUrl(), deps);
  unsaved.clear();
  clearAccountData();
}
