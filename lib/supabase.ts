import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import { createMMKV, type MMKV } from 'react-native-mmkv';
import * as SecureStore from 'expo-secure-store';

// Non-sensitive cache storage (stations, programs, guest history)
export const storage = createMMKV({ id: 'rezoa-cache' });

// Encrypted MMKV storage for Supabase auth tokens.
// The AES encryption key is generated once and stored in Android Keystore / iOS Keychain
// via expo-secure-store, avoiding SecureStore's 2048-byte item size limit while keeping
// JWT access/refresh tokens encrypted at rest.
const AUTH_KEY_ALIAS = 'rezoa_auth_mmkv_key_v1';
let authStoragePromise: Promise<MMKV> | null = null;

function generateRandomKey(length = 32): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*_-';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

async function getEncryptedAuthStorage(): Promise<MMKV> {
  if (!authStoragePromise) {
    authStoragePromise = (async () => {
      try {
        let key = await SecureStore.getItemAsync(AUTH_KEY_ALIAS);
        if (!key) {
          key = generateRandomKey(32);
          await SecureStore.setItemAsync(AUTH_KEY_ALIAS, key, {
            keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
          });
        }
        return createMMKV({ id: 'rezoa-auth-secure', encryptionKey: key });
      } catch {
        // Fallback for environments without SecureStore (e.g. web)
        return createMMKV({ id: 'rezoa-auth-fallback' });
      }
    })();
  }
  return authStoragePromise;
}

const supabaseStorageAdapter = {
  getItem: async (key: string) => {
    const authStorage = await getEncryptedAuthStorage();
    return authStorage.getString(key) ?? null;
  },
  setItem: async (key: string, value: string) => {
    const authStorage = await getEncryptedAuthStorage();
    authStorage.set(key, value);
  },
  removeItem: async (key: string) => {
    const authStorage = await getEncryptedAuthStorage();
    authStorage.remove(key);
  },
};

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: supabaseStorageAdapter,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
