import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  readBootCache,
  writeBootCachePatch,
  clearBootCache,
} from "/js/bootCache.js";
import { PreferencesProvider } from "/js/dataLayer/preferencesProvider.js";
import { LabelerDefsProvider } from "/js/dataLayer/labelerDefsProvider.js";
import { Auth } from "/js/auth.js";
import { BSKY_LABELER_DID } from "/js/config.js";

const DID = "did:plc:testuser";
const OTHER_DID = "did:plc:otheruser";

describe("bootCache", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("reads, patches, isolates per DID, and clears entries", () => {
    assert.equal(readBootCache(DID), null);

    writeBootCachePatch(DID, { currentUser: { did: DID, handle: "a.test" } });
    writeBootCachePatch(OTHER_DID, {
      currentUser: { did: OTHER_DID, handle: "b.test" },
    });

    assert.equal(readBootCache(DID).currentUser.handle, "a.test");
    assert.equal(readBootCache(OTHER_DID).currentUser.handle, "b.test");

    writeBootCachePatch(DID, { pinnedItems: [{ type: "timeline" }] });
    const merged = readBootCache(DID);
    assert.equal(merged.currentUser.handle, "a.test");
    assert.deepEqual(merged.pinnedItems, [{ type: "timeline" }]);

    clearBootCache(DID);
    assert.equal(readBootCache(DID), null);
    assert.equal(readBootCache(OTHER_DID).currentUser.handle, "b.test");
  });

  it("ignores corrupt JSON, non-object values, and expired entries", () => {
    localStorage.setItem(`impro_boot_cache_v1:${DID}`, "{bad json");
    assert.equal(readBootCache(DID), null);

    localStorage.setItem(`impro_boot_cache_v1:${DID}`, "[]");
    assert.equal(readBootCache(DID), null);

    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
    localStorage.setItem(
      `impro_boot_cache_v1:${DID}`,
      JSON.stringify({
        currentUser: { did: DID },
        updatedAt: eightDaysAgo,
      }),
    );
    assert.equal(readBootCache(DID), null);
    assert.equal(localStorage.getItem(`impro_boot_cache_v1:${DID}`), null);
  });

  it("hydrates PreferencesProvider synchronously and revalidates in background", async () => {
    const cachedPrefs = [
      {
        $type: "app.bsky.actor.defs#savedFeedsPrefV2",
        items: [
          { type: "timeline", value: "following", pinned: true, id: "1" },
        ],
      },
    ];
    writeBootCachePatch(DID, { preferences: cachedPrefs });

    const freshPrefs = [
      {
        $type: "app.bsky.actor.defs#savedFeedsPrefV2",
        items: [
          { type: "timeline", value: "following", pinned: true, id: "2" },
        ],
      },
    ];
    let fetchCount = 0;
    const api = {
      isAuthenticated: true,
      getPreferences: async () => {
        fetchCount++;
        return freshPrefs;
      },
    };

    const provider = new PreferencesProvider(api, { bootCacheDid: DID });
    assert.equal(provider.hydratedFromCache, true);
    assert.deepEqual(provider.$preferences.get().obj, cachedPrefs);
    assert.deepEqual((await provider.requirePreferences()).obj, cachedPrefs);
    assert.equal(fetchCount, 0);

    await provider.revalidatePreferences();
    assert.equal(fetchCount, 1);
    assert.equal(provider.hydratedFromCache, false);
    assert.deepEqual(provider.$preferences.get().obj, freshPrefs);
    assert.deepEqual(readBootCache(DID).preferences, freshPrefs);
  });

  it("hydrates LabelerDefsProvider synchronously and revalidates in background", async () => {
    const cachedDefs = [
      {
        creator: { did: BSKY_LABELER_DID },
        policies: { labelValueDefinitions: [] },
      },
    ];
    const freshDefs = [
      {
        creator: { did: BSKY_LABELER_DID },
        policies: { labelValueDefinitions: [] },
      },
      {
        creator: { did: "did:plc:extra" },
        policies: { labelValueDefinitions: [] },
      },
    ];
    writeBootCachePatch(DID, {
      preferences: [],
      labelerDefs: cachedDefs,
    });

    let labelerFetchCount = 0;
    const api = {
      isAuthenticated: true,
      getPreferences: async () => [],
      getLabelers: async () => {
        labelerFetchCount++;
        return freshDefs;
      },
    };
    const prefsProvider = new PreferencesProvider(api, { bootCacheDid: DID });
    const provider = new LabelerDefsProvider(api, prefsProvider, {
      bootCacheDid: DID,
    });

    assert.equal(provider.hydratedFromCache, true);
    assert.deepEqual(provider.$labelerDefs.get(), cachedDefs);
    assert.deepEqual(await provider.requireLabelerDefs(), cachedDefs);
    assert.equal(labelerFetchCount, 0);

    await provider.revalidateLabelerDefs();
    assert.equal(labelerFetchCount, 1);
    assert.equal(provider.hydratedFromCache, false);
    assert.deepEqual(provider.$labelerDefs.get(), freshDefs);
    assert.deepEqual(readBootCache(DID).labelerDefs, freshDefs);
  });

  it("clears the DID boot cache on Auth.logout and Auth.removeAccount", async () => {
    writeBootCachePatch(DID, { currentUser: { did: DID } });
    writeBootCachePatch(OTHER_DID, { currentUser: { did: OTHER_DID } });

    const provider = {
      getSession: mock.fn(async () => ({ did: DID })),
      logout: mock.fn(async () => {}),
      listAccounts: mock.fn(async () => [{ did: DID }, { did: OTHER_DID }]),
      removeAccount: mock.fn(async () => {}),
    };
    const auth = new Auth(provider);

    await auth.logout(DID);
    assert.equal(readBootCache(DID), null);
    assert.notEqual(readBootCache(OTHER_DID), null);

    await auth.removeAccount(OTHER_DID);
    assert.equal(readBootCache(OTHER_DID), null);
  });
});
