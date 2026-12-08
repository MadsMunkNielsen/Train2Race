import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

// The session token lives in the iPhone keychain (SecureStore), never in the persisted app
// state. It belongs to one server address.

const TOKEN_KEY = 'runplan.apiToken';
const BASE_KEY = 'runplan.apiBase';
const clean = (url: string) => url.trim().replace(/\/+$/, '');

const storage = {
  get: (key: string) => (Platform.OS === 'web' ? AsyncStorage.getItem(key) : SecureStore.getItemAsync(key)),
  set: (key: string, value: string) => (Platform.OS === 'web' ? AsyncStorage.setItem(key, value) : SecureStore.setItemAsync(key, value)),
  remove: (key: string) => (Platform.OS === 'web' ? AsyncStorage.removeItem(key) : SecureStore.deleteItemAsync(key)),
};

export async function getSessionToken(serverUrl: string): Promise<string | null> {
  const [token, base] = await Promise.all([storage.get(TOKEN_KEY), storage.get(BASE_KEY)]);
  return token && base === clean(serverUrl) ? token : null;
}

export async function setSessionToken(serverUrl: string, token: string | null) {
  if (token) {
    await storage.set(TOKEN_KEY, token);
    await storage.set(BASE_KEY, clean(serverUrl));
  } else {
    await Promise.all([storage.remove(TOKEN_KEY), storage.remove(BASE_KEY)]);
  }
}

