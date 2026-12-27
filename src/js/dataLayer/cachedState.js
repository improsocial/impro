import { Signal, ReactiveStore, PersistedReactiveStore } from "/js/signals.js";

const CACHED_STATE_VERSION = 1;
const CACHED_STATE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getStorageKey(did) {
  return `cached-state:v${CACHED_STATE_VERSION}:${did}`;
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
  return cachedState;
}

export function clearCachedState(did) {
  localStorage.removeItem(getStorageKey(did));
}
