import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DataLayer } from "/js/dataLayer/dataLayer.js";
import { DraftMediaStore } from "/js/drafts.js";
import { PreferencesProvider } from "/js/dataLayer/preferencesProvider.js";
import { LabelerDefsProvider } from "/js/dataLayer/labelerDefsProvider.js";
import { createCachedState } from "/js/dataLayer/cachedState.js";
import { HiddenFeedItemsStore } from "/js/dataLayer/hiddenFeedItemsStore.js";
import { Constellation } from "/js/constellation.js";
import { trackDisposable } from "../../testHelpers.js";

function createMockApi(options = {}) {
  const isAuthenticated = options.isAuthenticated ?? false;
  return {
    getProfile: async (did) => options.profiles?.[did] ?? null,
    isAuthenticated,
    session: isAuthenticated ? { did: "did:plc:testuser" } : null,
    getPreferences: async () => options.preferences ?? [],
    getLabelers: async () => options.labelers ?? [],
    updatePreferences: async () => {},
  };
}

function createDataLayer(api, cachedState = createCachedState(null)) {
  const preferencesProvider = new PreferencesProvider(api, cachedState);
  const dataLayer = new DataLayer(
    api,
    preferencesProvider,
    new LabelerDefsProvider(api, preferencesProvider, cachedState),
    { resolveHandle: async () => null },
    new DraftMediaStore("test-media"),
    new HiddenFeedItemsStore(),
    new Constellation(),
    cachedState,
  );
  trackDisposable(dataLayer.derived.liveStatusScheduler);
  return dataLayer;
}

describe("constructor", () => {
  it("should initialize all components", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);

    assert(dataLayer.api !== undefined);
    assert(dataLayer.dataStore !== undefined);
    assert(dataLayer.patchStore !== undefined);
    assert(dataLayer.preferencesProvider !== undefined);
    assert(dataLayer.requests !== undefined);
    assert(dataLayer.mutations !== undefined);
    assert(dataLayer.derived !== undefined);
    assert(dataLayer.declarative !== undefined);
  });

  it("should set isAuthenticated from api", () => {
    const mockApi = createMockApi({ isAuthenticated: true });
    const dataLayer = createDataLayer(mockApi);

    assert.deepEqual(dataLayer.isAuthenticated, true);
  });

  it("should initialize empty subscribers array", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);

    assert.deepEqual(dataLayer.subscribers, []);
  });
});

describe("cached state", () => {
  const session = { did: "did:plc:testuser" };
  const storageKey = `cached-state:v1:${session.did}`;
  const currentUser = { did: session.did, handle: "test.user" };
  const pinnedItems = [
    { type: "timeline", data: { uri: "following", displayName: "Following" } },
  ];

  function flushEffects() {
    return new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  }

  function cleanup() {
    localStorage.removeItem(storageKey);
  }

  beforeEach(cleanup);
  afterEach(cleanup);

  it("should restore the current user and pinned items set in a previous session", async () => {
    const previousDataLayer = createDataLayer(
      createMockApi({ isAuthenticated: true }),
      createCachedState(session),
    );
    previousDataLayer.dataStore.setCurrentUser(currentUser);
    previousDataLayer.dataStore.setPinnedItems(pinnedItems);
    await flushEffects();

    const dataLayer = createDataLayer(
      createMockApi({ isAuthenticated: true }),
      createCachedState(session),
    );

    assert.deepEqual(dataLayer.derived.$currentUser.get(), currentUser);
    assert.deepEqual(dataLayer.dataStore.$pinnedItems.get(), pinnedItems);
  });

  it("should start empty without stored state", () => {
    const dataLayer = createDataLayer(
      createMockApi({ isAuthenticated: true }),
      createCachedState(session),
    );

    assert.deepEqual(dataLayer.dataStore.$currentUser.get(), null);
    assert.deepEqual(dataLayer.dataStore.$pinnedItems.get(), null);
  });
});

describe("preferences", () => {
  it("should load logged out preferences on demand", async () => {
    const mockApi = createMockApi({ isAuthenticated: false });
    const dataLayer = createDataLayer(mockApi);

    const preferences =
      await dataLayer.preferencesProvider.requirePreferences();

    assert(preferences !== null);
  });

  it("should fetch preferences from API when authenticated", async () => {
    const mockPreferences = [
      { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
    ];
    const mockApi = createMockApi({
      isAuthenticated: true,
      preferences: mockPreferences,
    });
    const dataLayer = createDataLayer(mockApi);

    const preferences =
      await dataLayer.preferencesProvider.requirePreferences();

    assert.deepEqual(preferences.obj, mockPreferences);
  });
});

describe("hasCachedFeed", () => {
  it("should return false when feed not cached", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);

    const result = dataLayer.hasCachedFeed("at://feed/uri");

    assert.deepEqual(result, false);
  });

  it("should return true when feed is cached", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);
    const feedURI = "at://feed/uri";

    dataLayer.dataStore.$feeds.set(feedURI, { feed: [], cursor: null });

    const result = dataLayer.hasCachedFeed(feedURI);

    assert.deepEqual(result, true);
  });
});

describe("hasCachedHomeFeed", () => {
  it("should only report feeds cached in the home store", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);
    const feedURI = "at://feed/uri";

    dataLayer.dataStore.$feeds.set(feedURI, { feed: [], cursor: null });
    assert.deepEqual(dataLayer.hasCachedHomeFeed(feedURI), false);

    dataLayer.dataStore.$homeFeeds.set(feedURI, { feed: [], cursor: null });
    assert.deepEqual(dataLayer.hasCachedHomeFeed(feedURI), true);
  });
});

describe("hasCachedAuthorFeed", () => {
  it("should return false when author feed not cached", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);

    const result = dataLayer.hasCachedAuthorFeed("did:test:user", "posts");

    assert.deepEqual(result, false);
  });

  it("should return true when author feed is cached", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);
    const profileDid = "did:test:user";
    const feedType = "posts";

    dataLayer.dataStore.$authorFeeds.set(`${profileDid}-${feedType}`, {
      feed: [],
      cursor: null,
    });

    const result = dataLayer.hasCachedAuthorFeed(profileDid, feedType);

    assert.deepEqual(result, true);
  });

  it("should construct correct feed URI from profileDid and feedType", () => {
    const mockApi = createMockApi();
    const dataLayer = createDataLayer(mockApi);
    const profileDid = "did:test:user";
    const feedType = "replies";

    // Cache with the expected URI format
    dataLayer.dataStore.$authorFeeds.set("did:test:user-replies", {
      feed: [],
      cursor: null,
    });

    const result = dataLayer.hasCachedAuthorFeed(profileDid, feedType);

    assert.deepEqual(result, true);
  });
});

describe("component integration", () => {
  it("should pass dataStore to derived", async () => {
    const mockApi = createMockApi({ isAuthenticated: false });
    const dataLayer = createDataLayer(mockApi);
    const postURI = "at://post/uri";
    const post = { uri: postURI, text: "test", likeCount: 5 };

    await dataLayer.preferencesProvider.requirePreferences();
    await dataLayer.labelerDefsProvider.requireLabelerDefs();

    // Set data through dataStore
    dataLayer.dataStore.$posts.set(postURI, post);

    // Verify derived can access it
    const result = dataLayer.derived.$hydratedPosts.get(postURI);
    assert.deepEqual(result.uri, postURI);
  });

  it("should mark posts the viewer edited as edited", async () => {
    const mockApi = createMockApi({ isAuthenticated: false });
    const dataLayer = createDataLayer(mockApi);
    const postURI = "at://post/uri";

    await dataLayer.preferencesProvider.requirePreferences();
    await dataLayer.labelerDefsProvider.requireLabelerDefs();

    dataLayer.dataStore.$posts.set(postURI, { uri: postURI, viewer: {} });
    assert(!dataLayer.derived.$hydratedPosts.get(postURI).viewer.hasEdited);

    dataLayer.dataStore.$editedPosts.add(postURI);
    assert(dataLayer.derived.$hydratedPosts.get(postURI).viewer.hasEdited);
  });

  it("should mark unconfirmed edits on viewer only until editedAt arrives", async () => {
    const mockApi = createMockApi({ isAuthenticated: false });
    const dataLayer = createDataLayer(mockApi);
    const postURI = "at://post/unconfirmed";

    await dataLayer.preferencesProvider.requirePreferences();
    await dataLayer.labelerDefsProvider.requireLabelerDefs();

    dataLayer.dataStore.$posts.set(postURI, { uri: postURI, viewer: {} });
    dataLayer.dataStore.$unconfirmedEdits.add(postURI);
    assert(
      dataLayer.derived.$hydratedPosts.get(postURI).viewer.hasUnconfirmedEdit,
    );

    dataLayer.dataStore.$posts.set(postURI, {
      uri: postURI,
      editedAt: new Date().toISOString(),
      viewer: {},
    });
    assert(
      !dataLayer.derived.$hydratedPosts.get(postURI).viewer.hasUnconfirmedEdit,
    );
  });

  it("should pass patchStore to derived", async () => {
    const mockApi = createMockApi({ isAuthenticated: false });
    const dataLayer = createDataLayer(mockApi);
    const postURI = "at://post/uri";
    const post = { uri: postURI, likeCount: 5, viewer: { like: null } };

    await dataLayer.preferencesProvider.requirePreferences();
    await dataLayer.labelerDefsProvider.requireLabelerDefs();

    dataLayer.dataStore.$posts.set(postURI, post);
    dataLayer.patchStore.addPostPatch(postURI, { type: "addLike" });

    // Verify derived apply patches
    const result = dataLayer.derived.$hydratedPosts.get(postURI);
    assert.deepEqual(result.likeCount, 6);
  });

  it("should pass derived and requests to declarative", async () => {
    const mockApi = createMockApi({
      isAuthenticated: false,
      profiles: {
        "did:test:user": { did: "did:test:user", handle: "test.user" },
      },
    });
    const dataLayer = createDataLayer(mockApi);

    await dataLayer.preferencesProvider.requirePreferences();

    // Verify declarative can access derived
    const profile =
      await dataLayer.declarative.ensureDetailedProfile("did:test:user");
    assert(profile !== null);
  });
});

describe("session state integration", () => {
  // createMockApi's authenticated session did
  const sessionStateKey = "session-state:did:plc:testuser";

  // PersistedReactiveStore saves via an effect, which flushes on a double
  // requestAnimationFrame
  function flushEffects() {
    return new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  }

  function cleanup() {
    localStorage.removeItem(sessionStateKey);
  }

  beforeEach(cleanup);
  afterEach(cleanup);

  it("exposes the account's session state through derived", () => {
    localStorage.setItem(
      sessionStateKey,
      JSON.stringify({ selectedFeedUri: "following", trendingHidden: true }),
    );
    const dataLayer = createDataLayer(createMockApi({ isAuthenticated: true }));
    assert.deepEqual(dataLayer.derived.$selectedFeedUri.get(), "following");
    assert.deepEqual(dataLayer.derived.$trendingHidden.get(), true);
  });

  it("persists a fallback applied by setPinnedItems", async () => {
    const dataLayer = createDataLayer(createMockApi({ isAuthenticated: true }));
    dataLayer.mutations.setSelectedFeedUri(
      "at://did:test/app.bsky.feed.generator/gone",
    );
    dataLayer.dataStore.setPinnedItems([
      { type: "timeline", data: { uri: "following" } },
    ]);
    await flushEffects();
    assert.deepEqual(JSON.parse(localStorage.getItem(sessionStateKey)), {
      selectedFeedUri: "following",
    });
  });
});
