import { Signal, ReactiveStore, PersistedReactiveStore } from "/js/signals.js";

const STORAGE_KEY_PREFIX = "cached-state:";
const CACHED_STATE_VERSION = 1;
const CACHED_STATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getStorageKey(did) {
  return `${STORAGE_KEY_PREFIX}v${CACHED_STATE_VERSION}:${did}`;
}

// Server data kept per account so the app can render before it's refetched.
// Logged-out cached state (a null session) doesn't persist.
export function createCachedState(session) {
  let cachedState;
  if (session) {
    cachedState = new PersistedReactiveStore(getStorageKey(session.did), {
      maxAgeMs: CACHED_STATE_MAX_AGE_MS,
    });
  } else {
    cachedState = new ReactiveStore("cachedState");
  }
  cachedState.$preferences = new Signal.State(null);
  cachedState.$labelerDefs = new Signal.State(null);
  cachedState.$currentUser = new Signal.State(null);
  cachedState.$pinnedItems = new Signal.State(null);
  cachedState.$privateInstalledPlugins = new Signal.State(null);
  cachedState.$privateHiddenPostUris = new Signal.State(null);
  cachedState.$privatePluginSettings = new Signal.State(null);
  cachedState.$privateDataMigrationVersion = new Signal.State(null);
  return cachedState;
}

export function clearCachedState(did) {
  localStorage.removeItem(getStorageKey(did));
}

// Removes cached state from other versions and for accounts not in `dids`.
export function pruneCachedState(dids) {
  const currentKeys = new Set(dids.map(getStorageKey));
  const staleKeys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith(STORAGE_KEY_PREFIX) && !currentKeys.has(key)) {
      staleKeys.push(key);
    }
  }
  for (const key of staleKeys) {
    localStorage.removeItem(key);
  }
}
