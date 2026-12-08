import * as AppleAuthentication from 'expo-apple-authentication';
import { Platform } from 'react-native';
import { useAppStore } from '@/store/appStore';
import { clearWatchCalendar, getWatchClient, syncWatch } from '../sync';
import { checkAccount, deleteAccount, signInDev, signInWithApple, signOut } from './flow';
import type { AccountDeps } from './flow';
import { getSessionToken, setSessionToken } from './session';

export { getSessionToken } from './session';

export { AccountError } from './flow';
export type { Account } from './flow';

const deps: AccountDeps = {
  fetch: (url, init) => fetch(url, init),
  appleSignIn: (nonce) =>
    AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce,
    }),
  getToken: getSessionToken,
  setToken: setSessionToken,
};

/** Sign in with Apple exists on iPhone (iOS 13+), not on the web build or Android. */
export function appleSignInAvailable(): Promise<boolean> {
  return Platform.OS === 'ios' ? AppleAuthentication.isAvailableAsync() : Promise.resolve(false);
}

const serverUrl = () => useAppStore.getState().watch.serverUrl;

/** After signing in, a watch already linked to the account shows as connected again. */
async function afterSignIn() {
  try {
    const status = await getWatchClient().status();
    useAppStore.getState().setWatch({ connected: status.connected, lastError: undefined });
    if (status.connected) await syncWatch();
  } catch {
    // The watch can be connected from Settings.
  }
}

export async function signInWithAppleAccount(): Promise<void> {
  const account = await signInWithApple(serverUrl(), deps);
  useAppStore.getState().setWatch({ account, needsAppleSignIn: false, lastError: undefined });
  await afterSignIn();
}

export async function signInDeveloper(): Promise<void> {
  const account = await signInDev(serverUrl(), deps);
  useAppStore.getState().setWatch({ account, needsAppleSignIn: false, lastError: undefined });
  await afterSignIn();
}

/** Asks the server who this phone is signed in as (e.g. when Settings opens). */
export async function refreshAccount(): Promise<void> {
  const { watch, setWatch } = useAppStore.getState();
  if (watch.mode !== 'live' || !watch.serverUrl) return;
  try {
    const { account, needsAppleSignIn } = await checkAccount(watch.serverUrl, deps);
    setWatch({ account, needsAppleSignIn, ...(account ? {} : { connected: false }) });
  } catch {
    // Offline: keep what we know.
  }
}

export async function signOutAccount(): Promise<void> {
  await signOut(serverUrl(), deps);
  // The watch stays linked to the account on the server; signing in again brings it back.
  useAppStore.getState().setWatch({ account: undefined, connected: false, records: {}, lastSyncAt: undefined });
}

export async function deleteAccountAndData(): Promise<void> {
  await clearWatchCalendar().catch(() => undefined);
  await deleteAccount(serverUrl(), deps);
  useAppStore.getState().setWatch({ account: undefined, needsAppleSignIn: false, connected: false, records: {}, lastSyncAt: undefined, lastError: undefined });
}
