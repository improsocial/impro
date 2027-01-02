import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Preferences } from "/js/preferences.js";
import { PreferencesProvider } from "/js/dataLayer/preferencesProvider.js";
import { createCachedState } from "/js/dataLayer/cachedState.js";
import { makeTestPreferencesProvider } from "../../testHelpers.js";

describe("PreferencesProvider", () => {
  // The retry waits a second before its second attempt.
  const realSetTimeout = globalThis.setTimeout;
  beforeEach(() => {
    globalThis.setTimeout = (callback) => realSetTimeout(callback, 0);
  });
  afterEach(() => {
    globalThis.setTimeout = realSetTimeout;
  });

  it("should fetch preferences when requirePreferences is called before fetch", async () => {
    let fetchCount = 0;
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => {
        fetchCount++;
        return [];
      },
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    const preferences = await provider.requirePreferences();

    assert.deepEqual(preferences.obj, []);
    assert.deepEqual(fetchCount, 1);
  });

  it("should not refetch once preferences are loaded", async () => {
    let fetchCount = 0;
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => {
        fetchCount++;
        return [];
      },
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    await provider.requirePreferences();
    await provider.requirePreferences();

    assert.deepEqual(fetchCount, 1);
  });

  it("should share one fetch between concurrent requirePreferences calls", async () => {
    let fetchCount = 0;
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => {
        fetchCount++;
        return [];
      },
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    const [first, second] = await Promise.all([
      provider.requirePreferences(),
      provider.requirePreferences(),
    ]);

    assert.deepEqual(fetchCount, 1);
    assert(first === second);
  });

  it("should retry once when the fetch fails", async () => {
    let attempts = 0;
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => {
        attempts++;
        if (attempts === 1) throw new Error("500");
        return [];
      },
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    const preferences = await provider.requirePreferences();

    assert.deepEqual(attempts, 2);
    assert.deepEqual(preferences.obj, []);
  });

  it("should reject when both fetch attempts fail", async () => {
    let attempts = 0;
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => {
        attempts++;
        throw new Error("500");
      },
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    await assert.rejects(() => provider.requirePreferences());

    assert.deepEqual(attempts, 2);
  });

  it("should not remember a failed fetch", async () => {
    let attempts = 0;
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => {
        attempts++;
        throw new Error("500");
      },
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    await assert.rejects(() => provider.requirePreferences(), /500/);
    await assert.rejects(() => provider.requirePreferences(), /500/);

    assert.deepEqual(attempts, 4);
  });

  it("should recover once a later call succeeds", async () => {
    let shouldFail = true;
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => {
        if (shouldFail) throw new Error("500");
        return [];
      },
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    await assert.rejects(() => provider.requirePreferences());

    shouldFail = false;
    const preferences = await provider.requirePreferences();

    assert.deepEqual(preferences.obj, []);
  });

  it("should create logged out preferences when not authenticated", async () => {
    const mockApi = { isAuthenticated: false };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    await provider.fetchPreferences();

    const preferences = await provider.requirePreferences();
    assert.deepEqual(preferences.obj.length, 1);
  });

  it("should fetch preferences from API when authenticated", async () => {
    const mockPreferencesObj = [
      { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
    ];
    const mockApi = {
      isAuthenticated: true,
      getPreferences: async () => mockPreferencesObj,
    };
    const provider = new PreferencesProvider(mockApi, createCachedState(null));

    await provider.fetchPreferences();

    const preferences = await provider.requirePreferences();
    assert.deepEqual(preferences.obj, mockPreferencesObj);
  });

  describe("updatePreferences", () => {
    const addPref = (type) => (preferences) =>
      new Preferences([...preferences.obj, { $type: type }], {
        persist: preferences.persist,
      });
    const prefTypes = (obj) => obj.map((pref) => pref.$type);

    it("writes the change and publishes the result", async () => {
      const { provider, server } = await makeTestPreferencesProvider();

      const result = await provider.updatePreferences(addPref("#a"));

      assert.deepEqual(prefTypes(server.stored), ["#a"]);
      assert.equal(provider.$preferences.get(), result);
      assert.equal(await provider.requirePreferences(), result);
    });

    it("applies the change to freshly fetched preferences, keeping changes made elsewhere", async () => {
      const { provider, server } = await makeTestPreferencesProvider();
      server.stored = [{ $type: "#fromAnotherDevice" }];

      await provider.updatePreferences(addPref("#a"));

      assert.deepEqual(prefTypes(server.stored), ["#fromAnotherDevice", "#a"]);
    });

    it("keeps both changes when two writes overlap", async () => {
      const { provider, server } = await makeTestPreferencesProvider();

      await Promise.all([
        provider.updatePreferences(addPref("#a")),
        provider.updatePreferences(addPref("#b")),
      ]);

      assert.deepEqual(prefTypes(server.stored), ["#a", "#b"]);
      assert.deepEqual(prefTypes((await provider.requirePreferences()).obj), [
        "#a",
        "#b",
      ]);
    });

    it("rejects a failed write without blocking the next one", async () => {
      const { provider, server, api } = await makeTestPreferencesProvider();
      const save = api.updatePreferences;
      api.updatePreferences = async () => {
        api.updatePreferences = save;
        throw new Error("500");
      };

      const failed = provider.updatePreferences(addPref("#a"));
      const next = provider.updatePreferences(addPref("#b"));

      await assert.rejects(failed, /500/);
      await next;
      assert.deepEqual(prefTypes(server.stored), ["#b"]);
    });

    it("skips the write when the change returns the preferences unchanged", async () => {
      const { provider, server } = await makeTestPreferencesProvider();
      server.stored = [{ $type: "#fromAnotherDevice" }];

      await provider.updatePreferences((preferences) => preferences);

      assert.equal(server.putCalls, 0);
      assert.deepEqual(prefTypes((await provider.requirePreferences()).obj), [
        "#fromAnotherDevice",
      ]);
    });

    it("applies changes locally without fetching or saving when logged out", async () => {
      const { provider, server } = await makeTestPreferencesProvider({
        isAuthenticated: false,
      });
      const before = await provider.requirePreferences();

      const result = await provider.updatePreferences(addPref("#a"));

      assert.deepEqual(prefTypes(result.obj), [...prefTypes(before.obj), "#a"]);
      assert.equal(await provider.requirePreferences(), result);
      assert.equal(server.getCalls, 0);
      assert.equal(server.putCalls, 0);
    });
  });

  describe("cached preferences", () => {
    const cachedObj = [{ $type: "#cached" }];
    const freshObj = [{ $type: "#fresh" }];

    function makeCachedProvider() {
      const cachedState = createCachedState(null);
      cachedState.$preferences.set(cachedObj);
      const api = {
        isAuthenticated: true,
        getCalls: 0,
        getPreferences: async () => {
          api.getCalls++;
          return freshObj;
        },
      };
      const provider = new PreferencesProvider(api, cachedState);
      return { provider, cachedState, api };
    }

    it("starts from the cached preferences without fetching", async () => {
      const { provider, api } = makeCachedProvider();

      assert.deepEqual(provider.$preferences.get().obj, cachedObj);
      assert.deepEqual((await provider.requirePreferences()).obj, cachedObj);
      assert.equal(api.getCalls, 0);
    });

    it("replaces them with fetched preferences on revalidate", async () => {
      const { provider, cachedState, api } = makeCachedProvider();

      const preferences = await provider.revalidatePreferences();

      assert.equal(api.getCalls, 1);
      assert.deepEqual(preferences.obj, freshObj);
      assert.deepEqual(provider.$preferences.get().obj, freshObj);
      assert.deepEqual(cachedState.$preferences.get(), freshObj);
    });

    it("shares one fetch between concurrent revalidations", async () => {
      const { provider, api } = makeCachedProvider();

      await Promise.all([
        provider.revalidatePreferences(),
        provider.revalidatePreferences(),
      ]);

      assert.equal(api.getCalls, 1);
    });

    it("does not replace a completed write with an older startup response", async () => {
      const { provider, api } = await makeTestPreferencesProvider();
      const refresh = Promise.withResolvers();
      const getPreferences = api.getPreferences;
      api.getPreferences = () => refresh.promise;
      const revalidation = provider.revalidatePreferences();
      api.getPreferences = getPreferences;
      const written = await provider.updatePreferences((preferences) =>
        preferences.setVerificationBadgesHidden(true),
      );
      refresh.resolve([]);
      assert.equal(await revalidation, written);
      assert.equal(provider.$preferences.get(), written);
    });

    it("answers from the cache while a revalidation is in flight", async () => {
      const { provider } = makeCachedProvider();

      const revalidation = provider.revalidatePreferences();
      const preferences = await provider.requirePreferences();

      assert.deepEqual(preferences.obj, cachedObj);
      assert.deepEqual((await revalidation).obj, freshObj);
    });

    it("waits for a revalidation in flight when asked to", async () => {
      const { provider } = makeCachedProvider();

      const revalidation = provider.revalidatePreferences();
      const preferences = await provider.requirePreferences({
        awaitRevalidation: true,
      });
      await revalidation;

      assert.deepEqual(preferences.obj, freshObj);
    });

    it("falls back to the cached preferences when the revalidation in flight fails", async () => {
      const { provider, api } = makeCachedProvider();
      api.getPreferences = async () => {
        throw new Error("500");
      };

      const revalidation = provider.revalidatePreferences();
      const preferences = await provider.requirePreferences({
        awaitRevalidation: true,
      });

      assert.deepEqual(preferences.obj, cachedObj);
      await assert.rejects(revalidation);
    });

    it("caches written preferences", async () => {
      const cachedState = createCachedState(null);
      const { provider } = await makeTestPreferencesProvider({ cachedState });

      const result = await provider.updatePreferences(
        (preferences) =>
          new Preferences([...preferences.obj, { $type: "#written" }]),
      );

      assert.deepEqual(cachedState.$preferences.get(), result.obj);
    });
  });
});
