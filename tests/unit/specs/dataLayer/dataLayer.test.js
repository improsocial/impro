import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DataLayer } from "/js/dataLayer/dataLayer.js";
import { Signal, SignalMap } from "/js/signals.js";
import { DraftMediaStore } from "/js/drafts.js";
import { PreferencesProvider } from "/js/dataLayer/preferencesProvider.js";
import { LabelerDefsProvider } from "/js/dataLayer/labelerDefsProvider.js";
import { createCachedState } from "/js/dataLayer/cachedState.js";
import { HiddenFeedItemsStore } from "/js/dataLayer/hiddenFeedItemsStore.js";
import { Constellation } from "/js/constellation.js";
import {
  GIF_HISTORY_PREF_TYPE,
  HIDDEN_POSTS_PREF_TYPE,
  PreferencesPrivateDataSource,
  SEARCH_HISTORY_PREF_TYPE,
} from "/js/privateDataPreferences.js";
import {
  createGif,
  createPost,
  createThreadViewPost,
} from "../../../shared/factories.js";
import { makeTestDataLayer, trackDisposable } from "../../testHelpers.js";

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
    new PreferencesPrivateDataSource(preferencesProvider),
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

describe("private data loading", () => {
  function privateDataSignals() {
    return {
      $installedPlugins: new Signal.State(null),
      $hiddenPostUris: new Signal.State(null),
      $pluginSettings: new SignalMap(),
      $pluginSettingsLoaded: new SignalMap(),
      $searchHistory: new Signal.State(null),
      $gifHistory: new Signal.State(null),
    };
  }

  it("shares the startup preferences request across both refreshes", async (t) => {
    const api = createMockApi({ isAuthenticated: true });
    const getPreferences = t.mock.method(api, "getPreferences");
    const layer = createDataLayer(api);
    await Promise.all([
      layer.preferencesProvider.revalidatePreferences(),
      layer.requests.loadInstalledPlugins(),
      layer.requests.loadHiddenPosts(),
      layer.declarative.ensureInstalledPlugins({ awaitRevalidation: true }),
    ]);
    assert.equal(getPreferences.mock.callCount(), 1);
  });

  it("stores posts immediately and renders them once the hidden list arrives", async () => {
    const post = createPost({ uri: "at://did:plc:a/app.bsky.feed.post/1" });
    const privateData = privateDataSignals();
    const layer = makeTestDataLayer({
      api: { getFollowingFeed: async () => ({ feed: [{ post }] }) },
      privateData,
    });
    await layer.preferencesProvider.requirePreferences();
    await layer.labelerDefsProvider.requireLabelerDefs();
    await layer.requests.loadNextHomeFeedPage({
      type: "timeline",
      uri: "following",
    });

    const { dataStore, derived } = layer;
    const feed = dataStore.$homeFeeds.get("following");
    assert.equal(feed.feed[0].post.uri, post.uri);
    assert.equal(dataStore.$posts.get(post.uri).uri, post.uri);
    dataStore.$feeds.set("custom", feed);
    dataStore.$authorFeeds.set("author-posts", feed);
    dataStore.$bookmarks.set({ bookmarks: [{ item: post }] });
    dataStore.$hashtagFeeds.set("cats", { posts: [post] });
    dataStore.$postSearchResultsTop.set({ posts: [post] });
    dataStore.$postSearchResultsLatest.set({ posts: [post] });
    dataStore.$postQuotes.set("original", { posts: [post] });

    assert.equal(derived.$hydratedPosts.get(post.uri), null);
    assert.equal(derived.$hydratedHomeFeeds.get("following"), null);
    assert.equal(derived.$hydratedFeeds.get("custom"), null);
    assert.equal(derived.$hydratedAuthorFeeds.get("author-posts"), null);
    assert.equal(derived.$hydratedBookmarks.get(), null);
    assert.equal(derived.$hydratedHashtagFeeds.get("cats"), null);
    assert.equal(derived.$postSearchResultsTop.get(), null);
    assert.equal(derived.$postSearchResultsLatest.get(), null);
    assert.equal(derived.$hydratedPostQuotes.get("original"), null);

    privateData.$hiddenPostUris.set([]);
    assert.equal(derived.$hydratedPosts.get(post.uri).uri, post.uri);
    assert.equal(derived.$hydratedHomeFeeds.get("following").feed.length, 1);
    assert.equal(derived.$hydratedFeeds.get("custom").feed.length, 1);
    assert.equal(derived.$hydratedHashtagFeeds.get("cats").feed.length, 1);
    assert.equal(derived.$postSearchResultsTop.get().length, 1);
    assert.equal(derived.$postSearchResultsLatest.get().length, 1);
    assert.equal(derived.$hydratedPostQuotes.get("original").posts.length, 1);
    assert.equal(
      derived.$hydratedAuthorFeeds.get("author-posts").feed.length,
      1,
    );
    assert.equal(derived.$hydratedBookmarks.get().feed.length, 1);

    privateData.$hiddenPostUris.set([post.uri]);
    assert.equal(derived.$hydratedPosts.get(post.uri).viewer.isHidden, true);
    assert.deepEqual(derived.$hydratedHomeFeeds.get("following").feed, []);

    privateData.$hiddenPostUris.set([]);
    assert.equal(derived.$hydratedHomeFeeds.get("following").feed.length, 1);
    assert.equal(
      derived.$hydratedAuthorFeeds.get("author-posts").feed.length,
      1,
    );
    assert.equal(derived.$hydratedBookmarks.get().feed.length, 1);
  });

  it("loads posts and threads after a failed hidden posts preload", async (t) => {
    const post = createPost({ uri: "at://did:plc:a/app.bsky.feed.post/1" });
    const privateData = privateDataSignals();
    const loadHiddenPosts = t.mock.fn(async () => {
      privateData.$hiddenPostUris.set([]);
      throw new Error("offline");
    });
    const layer = makeTestDataLayer({
      api: {
        getPost: async () => post,
        getPostThread: async () => createThreadViewPost({ post }),
        getPostThreadOther: async () => [],
      },
      privateData: Object.assign(privateData, { loadHiddenPosts }),
    });
    await layer.preferencesProvider.requirePreferences();
    await layer.labelerDefsProvider.requireLabelerDefs();
    await assert.rejects(layer.requests.loadHiddenPosts(), /offline/);

    const result = await layer.declarative.ensurePost(post.uri);
    assert.equal(result.uri, post.uri);
    assert(!result.viewer?.isHidden);
    const thread = await layer.declarative.ensurePostThread(post.uri);
    assert.equal(thread.post.uri, post.uri);
    assert.equal(loadHiddenPosts.mock.callCount(), 1);
  });

  it("waits for a pending hidden posts load before returning a post", async () => {
    const post = createPost({ uri: "at://did:plc:a/app.bsky.feed.post/1" });
    const privateData = privateDataSignals();
    const hiddenPosts = Promise.withResolvers();
    privateData.loadHiddenPosts = async () => {
      await hiddenPosts.promise;
      privateData.$hiddenPostUris.set([post.uri]);
    };
    const layer = makeTestDataLayer({
      api: { getPost: async () => post },
      privateData,
    });
    await layer.preferencesProvider.requirePreferences();
    await layer.labelerDefsProvider.requireLabelerDefs();
    layer.requests.loadHiddenPosts();

    const result = layer.declarative.ensurePost(post.uri);
    hiddenPosts.resolve();
    assert.equal((await result).viewer.isHidden, true);
  });

  it("loads missing private data once and returns the derived values", async () => {
    const calls = [];
    const gif = createGif();
    const privateData = {
      ...privateDataSignals(),
      async loadInstalledPlugins() {
        calls.push("plugins");
        this.$installedPlugins.set([]);
      },
      async loadPluginSettings(id) {
        calls.push(id);
        this.$pluginSettings.set(id, { color: "blue" });
        this.$pluginSettingsLoaded.set(id, true);
      },
      async loadSearchHistory() {
        calls.push("search");
        this.$searchHistory.set({ searches: [{ q: "cats" }], profiles: [] });
      },
      async loadGifHistory() {
        calls.push("gifs");
        this.$gifHistory.set([gif]);
      },
    };
    const { declarative, derived, patchStore } = makeTestDataLayer({
      privateData,
    });
    patchStore.addSearchHistoryPatch({
      type: "removeRecentSearch",
      q: "cats",
    });
    // First load, then read from cache.
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(await declarative.ensureInstalledPlugins(), []);
      assert.deepEqual(await declarative.ensurePluginSettings("alpha"), {
        color: "blue",
      });
      assert.deepEqual((await declarative.ensureSearchHistory()).searches, []);
      assert.deepEqual(await declarative.ensureGifHistory(), [gif]);
    }
    assert.deepEqual(derived.$recentGifs.get(), [gif]);
    assert.deepEqual(calls, ["plugins", "alpha", "search", "gifs"]);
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

  it("filters the first feed using hidden posts from a preferences-only cache", async () => {
    const post = createPost({ uri: "at://did:plc:a/app.bsky.feed.post/1" });
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        "@savedAt": Date.now(),
        preferences: [{ $type: HIDDEN_POSTS_PREF_TYPE, items: [post.uri] }],
        labelerDefs: [],
      }),
    );
    const api = createMockApi({ isAuthenticated: true });
    const refresh = Promise.withResolvers();
    api.getPreferences = () => refresh.promise;
    const layer = createDataLayer(api, createCachedState(session));
    const revalidation = layer.preferencesProvider.revalidatePreferences();
    layer.dataStore.$homeFeeds.set("following", { feed: [{ post }] });
    layer.dataStore.$posts.set(post.uri, post);
    const feed = () => layer.derived.$hydratedHomeFeeds.get("following").feed;
    try {
      assert.deepEqual(feed(), []);
    } finally {
      refresh.resolve([]);
      await revalidation;
      await flushEffects();
    }
    assert.equal(feed()[0].post.uri, post.uri);
  });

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
  it("shows cached searches and GIFs while preferences refresh", async () => {
    const gif = createGif();
    const cached = createCachedState(null);
    cached.$preferences.set([
      { $type: SEARCH_HISTORY_PREF_TYPE, searches: [{ q: "cats" }] },
      { $type: GIF_HISTORY_PREF_TYPE, gifs: [gif] },
    ]);
    const api = createMockApi({ isAuthenticated: true });
    const refresh = Promise.withResolvers();
    api.getPreferences = () => refresh.promise;
    const layer = createDataLayer(api, cached);
    const revalidation = layer.preferencesProvider.revalidatePreferences();
    try {
      assert.equal(layer.derived.$recentSearchTerms.get()[0]?.q, "cats");
      assert.deepEqual(layer.derived.$recentGifs.get(), [gif]);
    } finally {
      refresh.resolve([]);
      await revalidation;
    }
    assert.deepEqual(layer.derived.$recentSearchTerms.get(), []);
    assert.deepEqual(layer.derived.$recentGifs.get(), []);
  });

  it("hydrates posts after recovering from a failed preferences preload", async (t) => {
    const post = createPost({ uri: "at://did:plc:a/app.bsky.feed.post/1" });
    const api = createMockApi({
      isAuthenticated: true,
      preferences: [{ $type: HIDDEN_POSTS_PREF_TYPE, items: [post.uri] }],
    });
    const layer = createDataLayer(api);
    t.mock.method(
      layer.preferencesProvider,
      "fetchPreferences",
      async () => {
        throw new Error("offline");
      },
      { times: 1 },
    );
    await assert.rejects(
      layer.preferencesProvider.revalidatePreferences(),
      /offline/,
    );

    await layer.preferencesProvider.requirePreferences();
    await layer.labelerDefsProvider.requireLabelerDefs();
    layer.dataStore.$posts.set(post.uri, post);
    assert.equal(
      layer.derived.$hydratedPosts.get(post.uri).viewer.isHidden,
      true,
    );
  });

  it("refreshes hidden posts and loaded histories on an unrelated write", async () => {
    const api = createMockApi({ isAuthenticated: true });
    const layer = createDataLayer(api);
    await layer.preferencesProvider.requirePreferences();
    assert.equal(layer.derived.$hiddenPostUris.get().size, 0);
    assert.deepEqual(layer.derived.$recentSearchTerms.get(), []);
    assert.deepEqual(layer.derived.$recentGifs.get(), []);
    const gif = createGif();
    api.getPreferences = async () => [
      { $type: HIDDEN_POSTS_PREF_TYPE, items: ["at://hidden"] },
      { $type: SEARCH_HISTORY_PREF_TYPE, searches: [{ q: "cats" }] },
      { $type: GIF_HISTORY_PREF_TYPE, gifs: [gif] },
    ];
    await layer.mutations.setVerificationBadgesHidden(true);
    assert(layer.derived.$hiddenPostUris.get().has("at://hidden"));
    assert.equal(layer.derived.$recentSearchTerms.get()[0].q, "cats");
    assert.deepEqual(layer.derived.$recentGifs.get(), [gif]);
  });

  it("keeps optimistic search removals separate from saved history", async () => {
    const api = createMockApi({
      isAuthenticated: true,
      preferences: [
        { $type: SEARCH_HISTORY_PREF_TYPE, searches: [{ q: "cats" }] },
      ],
    });
    const layer = createDataLayer(api);
    const saved = await layer.declarative.ensureSearchHistory();
    api.updatePreferences = async () => {
      throw new Error("offline");
    };

    const removal = layer.mutations.removeRecentSearch("cats");
    assert.deepEqual(layer.derived.$recentSearchTerms.get(), []);
    assert.equal(layer.privateData.$searchHistory.get().searches[0].q, "cats");
    await assert.rejects(removal, /offline/);
    assert.deepEqual(layer.derived.$recentSearchTerms.get(), saved.searches);
  });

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
