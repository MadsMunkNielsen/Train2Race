import { useAppStore } from '@/store/appStore';
import { clearWatchCalendar } from '../sync';
import { checkAccount, deleteAccount, getOrCreateAccount } from './flow';
import type { AccountDeps } from './flow';
import { getSessionToken, setSessionToken } from './session';

export { getSessionToken } from './session';

export { AccountError } from './flow';
export type { Account } from './flow';

const deps: AccountDeps = {
  fetch: (url, init) => fetch(url, init),
  getToken: getSessionToken,
  setToken: setSessionToken,
};

const serverUrl = () => useAppStore.getState().watch.serverUrl;

/** Before connecting a watch: makes sure this phone has an account on the server. */
export async function ensureAccount(): Promise<void> {
  const account = await getOrCreateAccount(serverUrl(), deps);
  useAppStore.getState().setWatch({ account });
}

/** Asks the server who this phone is signed in as (e.g. when Settings opens). */
export async function refreshAccount(): Promise<void> {
  const { watch, setWatch } = useAppStore.getState();
  if (!watch.serverUrl) return;
  try {
    const account = await checkAccount(watch.serverUrl, deps);
    setWatch({ account, ...(account ? {} : { connected: false }) });
  } catch {
    // Offline: keep what we know.
  }
}

export async function deleteAccountAndData(): Promise<void> {
  await clearWatchCalendar().catch(() => undefined);
  await deleteAccount(serverUrl(), deps);
  useAppStore.getState().setWatch({ account: undefined, connected: false, records: {}, lastSyncAt: undefined, lastError: undefined });
}
