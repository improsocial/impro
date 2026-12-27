import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  createCachedState,
  clearCachedState,
  pruneCachedState,
} from "/js/dataLayer/cachedState.js";

describe("cachedState", () => {
  const session = { did: "did:plc:testuser" };
  const otherSession = { did: "did:plc:otheruser" };
  const storageKey = `cached-state:v1:${session.did}`;
  const otherStorageKey = `cached-state:v1:${otherSession.did}`;
  const preferences = [{ $type: "app.bsky.actor.defs#savedFeedsPrefV2" }];
  const labelerDefs = [{ creator: { did: "did:plc:labeler" } }];

  function flushEffects() {
    return new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  }

  function cleanup() {
    localStorage.removeItem(storageKey);
    localStorage.removeItem(otherStorageKey);
  }

  beforeEach(cleanup);
  afterEach(cleanup);

  it("starts empty", () => {
    const cachedState = createCachedState(session);
    assert.deepEqual(cachedState.$preferences.get(), null);
    assert.deepEqual(cachedState.$labelerDefs.get(), null);
  });

  it("keeps changes in memory without persisting when there is no session", async () => {
    const cachedState = createCachedState(null);
    cachedState.$preferences.set(preferences);
    await flushEffects();
    assert.deepEqual(cachedState.$preferences.get(), preferences);
    assert.deepEqual(localStorage.getItem(storageKey), null);
  });

  it("persists changes and restores them for the account", async () => {
    const cachedState = createCachedState(session);
    cachedState.$preferences.set(preferences);
    cachedState.$labelerDefs.set(labelerDefs);
    await flushEffects();

    const restored = createCachedState(session);
    assert.deepEqual(restored.$preferences.get(), preferences);
    assert.deepEqual(restored.$labelerDefs.get(), labelerDefs);
  });

  it("keeps accounts separate", async () => {
    const cachedState = createCachedState(session);
    cachedState.$preferences.set(preferences);
    await flushEffects();

    const other = createCachedState(otherSession);
    assert.deepEqual(other.$preferences.get(), null);
  });

  it("clears only the given account", async () => {
    createCachedState(session).$preferences.set(preferences);
    createCachedState(otherSession).$preferences.set(preferences);
    await flushEffects();

    clearCachedState(session.did);

    assert.deepEqual(createCachedState(session).$preferences.get(), null);
    assert.deepEqual(
      createCachedState(otherSession).$preferences.get(),
      preferences,
    );
  });

  describe("pruneCachedState", () => {
    const olderVersionKey = `cached-state:v0:${session.did}`;
    const unversionedKey = `cached-state:${session.did}`;
    const sessionStateKey = `session-state:${otherSession.did}`;

    beforeEach(async () => {
      createCachedState(session).$preferences.set(preferences);
      createCachedState(otherSession).$preferences.set(preferences);
      await flushEffects();
      localStorage.setItem(olderVersionKey, JSON.stringify({ preferences }));
      localStorage.setItem(unversionedKey, JSON.stringify({ preferences }));
      localStorage.setItem(sessionStateKey, JSON.stringify({ a: 1 }));
    });

    afterEach(() => {
      localStorage.removeItem(olderVersionKey);
      localStorage.removeItem(unversionedKey);
      localStorage.removeItem(sessionStateKey);
    });

    it("keeps the cached state of the given accounts", () => {
      pruneCachedState([session.did]);
      assert.deepEqual(
        createCachedState(session).$preferences.get(),
        preferences,
      );
    });

    it("removes the cached state of other accounts", () => {
      pruneCachedState([session.did]);
      assert.deepEqual(localStorage.getItem(otherStorageKey), null);
    });

    it("removes cached state stored under other versions", () => {
      pruneCachedState([session.did]);
      assert.deepEqual(localStorage.getItem(olderVersionKey), null);
      assert.deepEqual(localStorage.getItem(unversionedKey), null);
    });

    it("leaves other stored data alone", () => {
      pruneCachedState([]);
      assert.notDeepEqual(localStorage.getItem(sessionStateKey), null);
    });
  });

  describe("expiry", () => {
    const dayMs = 24 * 60 * 60 * 1000;

    beforeEach(() => {
      mock.timers.enable({ apis: ["Date"], now: Date.now() });
    });

    afterEach(() => {
      mock.timers.reset();
    });

    async function persistThenWait(ageMs) {
      createCachedState(session).$preferences.set(preferences);
      await flushEffects();
      mock.timers.setTime(Date.now() + ageMs);
    }

    it("restores state saved within the last week", async () => {
      await persistThenWait(6 * dayMs);
      assert.deepEqual(
        createCachedState(session).$preferences.get(),
        preferences,
      );
    });

    it("drops state saved more than a week ago", async () => {
      await persistThenWait(8 * dayMs);
      assert.deepEqual(createCachedState(session).$preferences.get(), null);
      assert.deepEqual(localStorage.getItem(storageKey), null);
    });
  });
});
