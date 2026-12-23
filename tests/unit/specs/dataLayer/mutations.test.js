import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  Mutations,
  DetachedQuoteLimitError,
  HiddenReplyLimitError,
  PostEditError,
  PostEditLockedError,
  buildEditedPostRecord,
} from "/js/dataLayer/mutations.js";
import { DataStore } from "/js/dataLayer/dataStore.js";
import { createSessionState } from "/js/dataLayer/sessionState.js";
import { DraftMediaStore } from "/js/drafts.js";
import { PatchStore } from "/js/dataLayer/patchStore.js";
import { Derived } from "/js/dataLayer/derived.js";
import { Preferences } from "/js/preferences.js";
import { Signal } from "/js/signals.js";
import { HiddenFeedItemsStore } from "/js/dataLayer/hiddenFeedItemsStore.js";
import { CDN_URL } from "/js/config.js";
import { ApiError } from "/js/api.js";
import {
  makeTestPreferencesProvider,
  trackDisposable,
} from "../../testHelpers.js";
import { isBlockedPost, MAX_HIDDEN_REPLIES } from "/js/dataHelpers.js";
import {
  createFeedGenerator,
  createLabelerView,
  createList,
  createPost,
} from "../../../shared/factories.js";

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const mockIdentityResolver = {
  resolveHandle: async () => null,
};

const facetDescription = "See https://example.com @alice.bsky.social";
const expectedDescriptionFacets = [
  {
    index: { byteStart: 4, byteEnd: 23 },
    features: [
      { $type: "app.bsky.richtext.facet#link", uri: "https://example.com" },
    ],
  },
  {
    index: { byteStart: 24, byteEnd: 42 },
    features: [
      { $type: "app.bsky.richtext.facet#mention", did: "did:plc:alice" },
    ],
  },
];

function useAliceResolver(mutations) {
  mutations.identityResolver = {
    resolveHandle: async (handle) =>
      handle === "alice.bsky.social" ? "did:plc:alice" : null,
  };
}

function makeLabelerDefsProvider() {
  return {
    addedLabelerDefs: [],
    removedLabelerDids: [],
    async addLabelerDef(labelerDef) {
      this.addedLabelerDefs.push(labelerDef);
    },
    async removeLabelerDef(did) {
      this.removedLabelerDids.push(did);
    },
  };
}

const savedPreferences = (server) => new Preferences(server.stored);

function holdPreferenceWrites(api) {
  const save = api.updatePreferences;
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  api.updatePreferences = async (obj) => {
    await released;
    return save(obj);
  };
  return release;
}

function makeMutations(
  api,
  dataStore,
  patchStore,
  preferencesProvider,
  labelerDefsProvider = makeLabelerDefsProvider(),
) {
  return new Mutations(
    api,
    dataStore,
    dataStore.sessionState,
    patchStore,
    preferencesProvider,
    labelerDefsProvider,
    mockIdentityResolver,
    new DraftMediaStore("test-media"),
  );
}

// The appliers require the patches array. Helpers that fetch the current
// patches for a key and apply them.
function applyPostPatches(patchStore, post) {
  const patches = patchStore.$postPatches.get(post.uri) || [];
  return patchStore.applyPostPatches(post, patches);
}

function applyProfilePatches(patchStore, profile) {
  const patches = patchStore.$profilePatches.get(profile.did) || [];
  return patchStore.applyProfilePatches(profile, patches);
}

function applyConvoPatches(patchStore, convo) {
  const patches = patchStore.$convoPatches.get(convo.id) || [];
  return patchStore.applyConvoPatches(convo, patches);
}

function makeDerived(
  dataStore,
  patchStore,
  preferencesProvider,
  currentUserDid = "did:plc:testuser",
) {
  // Derived' $preferences computed reads `preferencesProvider.$preferences.get()`.
  // If the provider doesn't supply that signal, give it a passthrough.
  const provider = preferencesProvider.$preferences
    ? preferencesProvider
    : {
        ...preferencesProvider,
        $preferences: new Signal.State(
          preferencesProvider.requirePreferences
            ? preferencesProvider.requirePreferences()
            : null,
        ),
      };
  const derived = new Derived(
    dataStore,
    dataStore.sessionState,
    patchStore,
    provider,
    { $labelerDefs: new Signal.State([]) },
    new HiddenFeedItemsStore(),
    currentUserDid,
    new DraftMediaStore("test-media"),
  );
  trackDisposable(derived.liveStatusScheduler);
  return derived;
}

describe("addLike", () => {
  const testPost = {
    uri: "at://did:test/app.bsky.feed.post/test",
    likeCount: 5,
    viewer: { like: null },
  };

  it("should add optimistic patch immediately", () => {
    const mockApi = {
      createLikeRecord: async () => ({ uri: "like-uri" }),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    mutations.addLike(testPost);

    const patchedPost = applyPostPatches(patchStore, testPost);
    assert.deepEqual(patchedPost.viewer.like, "fake like");
    assert.deepEqual(patchedPost.likeCount, 6);
  });

  it("should update dataStore and remove patch on success", async () => {
    const mockLike = { uri: "like-123" };
    const mockApi = {
      createLikeRecord: async () => mockLike,
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.addLike(testPost);

    const storedPost = dataStore.$posts.get(testPost.uri);
    assert.deepEqual(storedPost.viewer.like, "like-123");
    assert.deepEqual(storedPost.likeCount, 6);

    const patchedPost = applyPostPatches(patchStore, storedPost);
    assert.deepEqual(patchedPost, storedPost);
  });

  it("should only count once across concurrent like operations", async () => {
    const mockApi = {
      createLikeRecord: async () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ uri: "like-uri" }), 50),
        ),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    const promise1 = mutations.addLike(testPost);
    const promise2 = mutations.addLike(testPost);

    // The second patch is a no-op because the first already applied the like.
    const patchedPost = applyPostPatches(patchStore, testPost);
    assert.deepEqual(patchedPost.likeCount, 6);
    assert.deepEqual(patchedPost.viewer.like, "fake like");

    await Promise.all([promise1, promise2]);
  });

  it("should not double-count when a refresh lands while the like is in flight", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockApi = {
      createLikeRecord: async () => {
        // Simulate a feed refresh delivering the server state (like already
        // applied) before the mutation's own commit runs.
        dataStore.$posts.set(testPost.uri, {
          ...testPost,
          likeCount: 6,
          viewer: { like: "server-like-uri" },
        });
        return { uri: "like-123" };
      },
    };
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.addLike(testPost);

    const storedPost = dataStore.$posts.get(testPost.uri);
    assert.deepEqual(storedPost.likeCount, 6);
    assert.deepEqual(storedPost.viewer.like, "server-like-uri");
    assert.deepEqual(applyPostPatches(patchStore, storedPost).likeCount, 6);
  });

  describe("retry", () => {
    let dataStore;
    let patchStore;
    let mockPreferencesProvider;

    beforeEach(() => {
      dataStore = new DataStore(createSessionState(null));
      patchStore = new PatchStore();
      mockPreferencesProvider = {
        requirePreferences: () => Preferences.createLoggedOutPreferences(),
      };
    });

    function makeApiError(status) {
      return new ApiError({
        status,
        statusText: "Error",
        data: null,
        headers: new Headers(),
        url: "",
      });
    }

    for (const [label, makeError] of [
      ["a network error", () => new TypeError("Failed to fetch")],
      ["a 5xx error", () => makeApiError(502)],
    ]) {
      it(`should retry once and succeed after ${label}`, async (t) => {
        t.mock.method(console, "warn", () => {});
        const createLikeRecord = t.mock.fn(async () => ({ uri: "like-123" }));
        createLikeRecord.mock.mockImplementationOnce(async () => {
          throw makeError();
        });
        const mutations = makeMutations(
          { createLikeRecord },
          dataStore,
          patchStore,
          mockPreferencesProvider,
        );

        await mutations.addLike(testPost);

        assert.equal(createLikeRecord.mock.callCount(), 2);
        const storedPost = dataStore.$posts.get(testPost.uri);
        assert.deepEqual(storedPost.viewer.like, "like-123");
        assert.deepEqual(storedPost.likeCount, 6);
      });
    }

    it("should not retry a 4xx error", async (t) => {
      t.mock.method(console, "error", () => {});
      const createLikeRecord = t.mock.fn(async () => {
        throw makeApiError(400);
      });
      const mutations = makeMutations(
        { createLikeRecord },
        dataStore,
        patchStore,
        mockPreferencesProvider,
      );

      await assert.rejects(mutations.addLike(testPost), ApiError);

      assert.equal(createLikeRecord.mock.callCount(), 1);
      assert.deepEqual(applyPostPatches(patchStore, testPost), testPost);
    });

    it("should throw and remove the patch if the retry also fails", async (t) => {
      t.mock.method(console, "warn", () => {});
      t.mock.method(console, "error", () => {});
      const createLikeRecord = t.mock.fn(async () => {
        throw new TypeError("Failed to fetch");
      });
      const mutations = makeMutations(
        { createLikeRecord },
        dataStore,
        patchStore,
        mockPreferencesProvider,
      );

      await assert.rejects(mutations.addLike(testPost), /Failed to fetch/);

      assert.equal(createLikeRecord.mock.callCount(), 2);
      assert.equal(dataStore.$posts.get(testPost.uri), null);
      assert.deepEqual(applyPostPatches(patchStore, testPost), testPost);
    });
  });
});

describe("removeLike", () => {
  const testPost = {
    uri: "at://did:test/app.bsky.feed.post/test",
    likeCount: 6,
    viewer: { like: "existing-like-uri" },
  };

  it("should add optimistic patch immediately", () => {
    const mockApi = {
      deleteLikeRecord: async () =>
        new Promise((resolve) => {
          setTimeout(resolve, 100);
        }),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    mutations.removeLike(testPost);

    const patchedPost = applyPostPatches(patchStore, testPost);
    assert.deepEqual(patchedPost.viewer.like, null);
    assert.deepEqual(patchedPost.likeCount, 5);
  });

  it("should update dataStore and remove patch on success", async () => {
    const mockApi = {
      deleteLikeRecord: async () => {},
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.removeLike(testPost);

    const storedPost = dataStore.$posts.get(testPost.uri);
    assert.deepEqual(storedPost.viewer.like, null);
    assert.deepEqual(storedPost.likeCount, 5);

    const patchedPost = applyPostPatches(patchStore, storedPost);
    assert.deepEqual(patchedPost, storedPost);
  });
});

describe("followProfile", () => {
  const testProfile = {
    uri: "did:test:profile",
    did: "did:test:profile",
    handle: "test.user",
    followersCount: 10,
    viewer: { following: null },
  };

  it("should add optimistic patch immediately", () => {
    const mockApi = {
      createFollowRecord: async () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ uri: "follow-uri" }), 100);
        }),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    mutations.followProfile(testProfile);

    const patchedProfile = applyProfilePatches(patchStore, testProfile);
    assert.deepEqual(patchedProfile.viewer.following, "fake following");
    assert.deepEqual(patchedProfile.followersCount, 11);
  });

  it("should update dataStore and remove patch on success", async () => {
    const mockFollow = { uri: "follow-123" };
    const mockApi = {
      createFollowRecord: async () => mockFollow,
    };
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$detailedProfiles.set(testProfile.did, testProfile);
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.followProfile(testProfile);

    const storedProfile = dataStore.$profiles.get(testProfile.did);
    assert.deepEqual(storedProfile.viewer.following, "follow-123");

    const storedDetailed = dataStore.$detailedProfiles.get(testProfile.did);
    assert.deepEqual(storedDetailed.viewer.following, "follow-123");
    assert.deepEqual(storedDetailed.followersCount, 11);

    const patchedProfile = applyProfilePatches(patchStore, storedProfile);
    assert.deepEqual(patchedProfile, storedProfile);
  });

  it("should update hydrated post authors after the patch is removed", async () => {
    const mockApi = {
      createFollowRecord: async () => ({ uri: "follow-123" }),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const derived = makeDerived(dataStore, patchStore, mockPreferencesProvider);
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    const postUri = "at://did:test:profile/app.bsky.feed.post/1";
    dataStore.setPosts([
      {
        uri: postUri,
        record: { text: "hello" },
        author: {
          did: testProfile.did,
          handle: testProfile.handle,
          viewer: { following: null },
        },
        viewer: {},
        labels: [],
      },
    ]);

    await mutations.followProfile(testProfile);

    const hydratedPost = derived.$hydratedPosts.get(postUri);
    assert.deepEqual(hydratedPost.author.viewer.following, "follow-123");
  });
});

describe("reference list opt-out", () => {
  const listUri = "at://did:plc:creator/app.bsky.graph.list/pack";
  const createdUri =
    "at://did:plc:me/app.bsky.graph.referencelistoptout/created";
  const indexedUri =
    "at://did:plc:me/app.bsky.graph.referencelistoptout/indexed";
  const originalSetTimeout = globalThis.setTimeout;

  beforeEach(() => {
    globalThis.setTimeout = (fn) => originalSetTimeout(fn, 0);
  });

  afterEach(() => {
    globalThis.setTimeout = originalSetTimeout;
  });

  function setup({ listReads = [], createRecord, deleteRecord } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const calls = { create: [], delete: [], getList: 0 };
    const api = {
      session: { did: "did:plc:me" },
      createReferenceListOptOutRecord:
        createRecord ??
        (async (uri) => {
          calls.create.push(uri);
          return { uri: createdUri, cid: "cid" };
        }),
      deleteReferenceListOptOutRecord:
        deleteRecord ??
        (async (uri) => {
          calls.delete.push(uri);
          return {};
        }),
      getList: async () => {
        const read = listReads[Math.min(calls.getList, listReads.length - 1)];
        calls.getList++;
        return {
          list: { uri: listUri, viewer: { referenceListOptOut: read } },
          items: [],
        };
      },
    };
    const mutations = makeMutations(api, dataStore, new PatchStore(), {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    });
    return { dataStore, mutations, calls };
  }

  describe("optOutOfReferenceList", () => {
    it("creates a record and stops polling once the appview reflects it", async () => {
      const { dataStore, mutations, calls } = setup({
        listReads: [null, indexedUri],
      });
      const list = { uri: listUri, viewer: {} };

      await mutations.optOutOfReferenceList(list);

      assert.deepEqual(calls.create, [listUri]);
      assert.deepEqual(calls.getList, 2);
      assert.deepEqual(
        dataStore.$referenceListOptOuts.get(listUri),
        createdUri,
      );
    });

    it("still stores the created uri when the appview never converges", async () => {
      const { dataStore, mutations, calls } = setup({ listReads: [null] });

      await mutations.optOutOfReferenceList({ uri: listUri, viewer: {} });

      assert.deepEqual(calls.getList, 5);
      assert.deepEqual(
        dataStore.$referenceListOptOuts.get(listUri),
        createdUri,
      );
    });

    it("leaves the store untouched and rethrows when the write fails", async () => {
      const { dataStore, mutations } = setup({
        createRecord: async () => {
          throw new Error("write failed");
        },
      });

      await assert.rejects(
        () => mutations.optOutOfReferenceList({ uri: listUri, viewer: {} }),
        /write failed/,
      );
      assert.deepEqual(dataStore.$referenceListOptOuts.has(listUri), false);
    });
  });

  describe("undoReferenceListOptOut", () => {
    it("deletes the viewer's record and clears the entry", async () => {
      const { dataStore, mutations, calls } = setup({
        listReads: [indexedUri, null],
      });

      await mutations.undoReferenceListOptOut({
        uri: listUri,
        viewer: { referenceListOptOut: indexedUri },
      });

      assert.deepEqual(calls.delete, [indexedUri]);
      assert.deepEqual(calls.getList, 2);
      assert.deepEqual(dataStore.$referenceListOptOuts.get(listUri), null);
    });

    it("treats a missing record as already undone", async () => {
      const { dataStore, mutations } = setup({
        deleteRecord: async () => {
          throw new ApiError({
            status: 400,
            statusText: "Bad Request",
            data: { error: "RecordNotFound" },
          });
        },
        listReads: [null],
      });

      await mutations.undoReferenceListOptOut({
        uri: listUri,
        viewer: { referenceListOptOut: indexedUri },
      });

      assert.deepEqual(dataStore.$referenceListOptOuts.get(listUri), null);
    });

    it("does nothing when there is no record to delete", async () => {
      const { dataStore, mutations, calls } = setup();

      await mutations.undoReferenceListOptOut({ uri: listUri, viewer: {} });

      assert.deepEqual(calls.delete, []);
      assert.deepEqual(dataStore.$referenceListOptOuts.has(listUri), false);
    });

    it("leaves the entry alone when the delete fails", async () => {
      const { dataStore, mutations } = setup({
        deleteRecord: async () => {
          throw new Error("delete failed");
        },
      });
      dataStore.$referenceListOptOuts.set(listUri, indexedUri);

      await assert.rejects(
        () =>
          mutations.undoReferenceListOptOut({
            uri: listUri,
            viewer: { referenceListOptOut: indexedUri },
          }),
        /delete failed/,
      );
      assert.deepEqual(
        dataStore.$referenceListOptOuts.get(listUri),
        indexedUri,
      );
    });
  });
});

describe("followAllStarterPackMembers", () => {
  const starterPack = {
    uri: "at://did:plc:creator/app.bsky.graph.starterpack/pack",
    cid: "bafypack",
    list: { uri: "at://did:plc:creator/app.bsky.graph.list/pack" },
  };

  function makeItem(did, viewer = {}) {
    return {
      uri: `li-${did}`,
      subject: { did, handle: did + ".test", viewer },
    };
  }

  function setup({ listItems, applyWrites }) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const applyWritesCalls = [];
    const api = {
      session: { did: "did:plc:me" },
      getAllListItems: async () => listItems,
      applyWrites:
        applyWrites ??
        (async (writes) => {
          applyWritesCalls.push(writes);
          return {};
        }),
    };
    const mutations = makeMutations(api, dataStore, patchStore, {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    });
    return { dataStore, mutations, applyWritesCalls };
  }

  it("should follow only eligible members with the pack as via", async () => {
    const listItems = [
      makeItem("did:plc:a"),
      makeItem("did:plc:me"),
      makeItem("did:plc:blocking", { blocking: "at://block" }),
      makeItem("did:plc:blockedby", { blockedBy: true }),
      makeItem("did:plc:muted", { muted: true }),
      makeItem("did:plc:mutedbylist", { mutedByList: { uri: "l" } }),
      makeItem("did:plc:following", { following: "at://follow" }),
      makeItem("did:plc:b"),
    ];
    const { mutations, applyWritesCalls } = setup({ listItems });

    const count = await mutations.followAllStarterPackMembers(starterPack);

    assert.deepEqual(count, 2);
    assert.deepEqual(applyWritesCalls.length, 1);
    const writes = applyWritesCalls[0];
    assert.deepEqual(
      writes.map((write) => write.value.subject),
      ["did:plc:a", "did:plc:b"],
    );
    for (const write of writes) {
      assert.deepEqual(write.$type, "com.atproto.repo.applyWrites#create");
      assert.deepEqual(write.collection, "app.bsky.graph.follow");
      assert.deepEqual(typeof write.rkey, "string");
      assert.deepEqual(write.value.$type, "app.bsky.graph.follow");
      assert.deepEqual(write.value.via, {
        uri: starterPack.uri,
        cid: starterPack.cid,
      });
    }
  });

  it("should chunk writes at fifty", async () => {
    const listItems = Array.from({ length: 120 }, (_, index) =>
      makeItem(`did:plc:m${index}`),
    );
    const { mutations, applyWritesCalls } = setup({ listItems });

    await mutations.followAllStarterPackMembers(starterPack);

    assert.deepEqual(
      applyWritesCalls.map((writes) => writes.length),
      [50, 50, 20],
    );
  });

  it("should skip the api call when nobody is eligible", async () => {
    const listItems = [makeItem("did:plc:following", { following: "at://f" })];
    const { mutations, applyWritesCalls } = setup({ listItems });

    const count = await mutations.followAllStarterPackMembers(starterPack);

    assert.deepEqual(count, 0);
    assert.deepEqual(applyWritesCalls.length, 0);
  });

  it("should mark cached profiles as followed", async () => {
    const listItems = [makeItem("did:plc:a"), makeItem("did:plc:b")];
    const { dataStore, mutations } = setup({ listItems });
    dataStore.setProfiles([{ did: "did:plc:a", handle: "a.test", viewer: {} }]);
    dataStore.$detailedProfiles.set("did:plc:a", {
      did: "did:plc:a",
      handle: "a.test",
      followersCount: 4,
      viewer: {},
    });

    await mutations.followAllStarterPackMembers(starterPack);

    const profile = dataStore.$profiles.get("did:plc:a");
    assert.match(
      profile.viewer.following,
      /^at:\/\/did:plc:me\/app\.bsky\.graph\.follow\/[a-z2-7]{13}$/,
    );
    const detailed = dataStore.$detailedProfiles.get("did:plc:a");
    assert.deepEqual(detailed.followersCount, 5);
    assert.deepEqual(detailed.viewer.following, profile.viewer.following);
    assert.deepEqual(dataStore.$profiles.get("did:plc:b"), null);
  });

  it("should rethrow api failures", async () => {
    const { mutations } = setup({
      listItems: [makeItem("did:plc:a")],
      applyWrites: async () => {
        throw new Error("boom");
      },
    });

    await assert.rejects(
      () => mutations.followAllStarterPackMembers(starterPack),
      /boom/,
    );
  });
});

describe("unfollowProfile", () => {
  const testProfile = {
    uri: "did:test:profile",
    did: "did:test:profile",
    handle: "test.user",
    followersCount: 10,
    viewer: { following: "existing-follow-uri" },
  };

  it("should add optimistic patch immediately", () => {
    const mockApi = {
      deleteFollowRecord: async () =>
        new Promise((resolve) => {
          setTimeout(resolve, 100);
        }),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    mutations.unfollowProfile(testProfile);

    const patchedProfile = applyProfilePatches(patchStore, testProfile);
    assert.deepEqual(patchedProfile.viewer.following, null);
    assert.deepEqual(patchedProfile.followersCount, 9);
  });

  it("should update dataStore and remove patch on success", async () => {
    const mockApi = {
      deleteFollowRecord: async () => {},
    };
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$detailedProfiles.set(testProfile.did, testProfile);
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.unfollowProfile(testProfile);

    const storedProfile = dataStore.$profiles.get(testProfile.did);
    assert.deepEqual(storedProfile.viewer.following, null);

    const storedDetailed = dataStore.$detailedProfiles.get(testProfile.did);
    assert.deepEqual(storedDetailed.viewer.following, null);
    assert.deepEqual(storedDetailed.followersCount, 9);

    const patchedProfile = applyProfilePatches(patchStore, storedProfile);
    assert.deepEqual(patchedProfile, storedProfile);
  });
});

describe("subscribeLabeler", () => {
  const testProfile = {
    did: "did:test:labeler",
    handle: "labeler.test",
  };
  const testLabelerInfo = {
    creator: { did: "did:test:labeler" },
    policies: { labelValueDefinitions: [] },
  };

  async function setup(labelerDefsProvider = makeLabelerDefsProvider()) {
    const { provider, server, api } = await makeTestPreferencesProvider();
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
      labelerDefsProvider,
    );
    return { mutations, patchStore, server, api };
  }

  it("should add optimistic preference patch immediately", async () => {
    const { mutations, patchStore, api } = await setup();
    holdPreferenceWrites(api);

    mutations.subscribeLabeler(testProfile, testLabelerInfo);

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "subscribeLabeler");
    assert.deepEqual(patches[0].body.did, testProfile.did);
  });

  it("should remove patch after successful update", async () => {
    const { mutations, patchStore, server } = await setup();

    await mutations.subscribeLabeler(testProfile, testLabelerInfo);

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 0);
    assert.deepEqual(
      savedPreferences(server).isSubscribedToLabeler(testProfile.did),
      true,
    );
  });

  it("should add the labeler definition after the preferences update", async () => {
    const labelerDefsProvider = makeLabelerDefsProvider();
    const { mutations, api } = await setup(labelerDefsProvider);
    const save = api.updatePreferences;
    api.updatePreferences = async (obj) => {
      assert.deepEqual(labelerDefsProvider.addedLabelerDefs, []);
      return save(obj);
    };

    await mutations.subscribeLabeler(testProfile, testLabelerInfo);

    assert.deepEqual(labelerDefsProvider.addedLabelerDefs, [testLabelerInfo]);
  });

  it("should remove patch even on error", async () => {
    const labelerDefsProvider = makeLabelerDefsProvider();
    const { mutations, patchStore, api } = await setup(labelerDefsProvider);
    api.updatePreferences = async () => {
      throw new Error("API error");
    };

    let errorThrown = false;
    try {
      await mutations.subscribeLabeler(testProfile, testLabelerInfo);
    } catch (e) {
      errorThrown = true;
    }

    assert.deepEqual(errorThrown, true);
    assert.deepEqual(labelerDefsProvider.addedLabelerDefs, []);
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 0);
  });
});

describe("unsubscribeLabeler", () => {
  const testProfile = {
    did: "did:test:labeler",
    handle: "labeler.test",
  };

  async function setup(labelerDefsProvider = makeLabelerDefsProvider()) {
    const { provider, server, api } = await makeTestPreferencesProvider({
      preferences: [
        {
          $type: "app.bsky.actor.defs#labelersPref",
          labelers: [{ did: testProfile.did }],
        },
      ],
    });
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
      labelerDefsProvider,
    );
    return { mutations, patchStore, server, api };
  }

  it("should add optimistic preference patch immediately", async () => {
    const { mutations, patchStore, api } = await setup();
    holdPreferenceWrites(api);

    mutations.unsubscribeLabeler(testProfile);

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "unsubscribeLabeler");
    assert.deepEqual(patches[0].body.did, testProfile.did);
  });

  it("should remove patch after successful update", async () => {
    const { mutations, patchStore, server } = await setup();

    await mutations.unsubscribeLabeler(testProfile);

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 0);
    assert.deepEqual(
      savedPreferences(server).isSubscribedToLabeler(testProfile.did),
      false,
    );
  });

  it("should remove the labeler definition after the preferences update", async () => {
    const labelerDefsProvider = makeLabelerDefsProvider();
    const { mutations, api } = await setup(labelerDefsProvider);
    const save = api.updatePreferences;
    api.updatePreferences = async (obj) => {
      assert.deepEqual(labelerDefsProvider.removedLabelerDids, []);
      return save(obj);
    };

    await mutations.unsubscribeLabeler(testProfile);

    assert.deepEqual(labelerDefsProvider.removedLabelerDids, [testProfile.did]);
  });

  it("should remove patch even on error", async () => {
    const { mutations, patchStore, api } = await setup();
    api.updatePreferences = async () => {
      throw new Error("API error");
    };

    let errorThrown = false;
    try {
      await mutations.unsubscribeLabeler(testProfile);
    } catch (e) {
      errorThrown = true;
    }

    assert.deepEqual(errorThrown, true);
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 0);
  });
});

describe("updateLabelerSetting", () => {
  const labelerDid = "did:test:labeler";
  const label = "nsfw";
  const visibility = "warn";

  async function setup() {
    const { provider, server, api } = await makeTestPreferencesProvider();
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
    );
    return { mutations, patchStore, server, api };
  }

  it("should add optimistic preference patch immediately", async () => {
    const { mutations, patchStore, api } = await setup();
    holdPreferenceWrites(api);

    mutations.updateLabelerSetting({ labelerDid, label, visibility });

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "setContentLabelPref");
    assert.deepEqual(patches[0].body.label, label);
    assert.deepEqual(patches[0].body.visibility, visibility);
    assert.deepEqual(patches[0].body.labelerDid, labelerDid);
  });

  it("should remove patch after successful update", async () => {
    const { mutations, patchStore } = await setup();

    await mutations.updateLabelerSetting({ labelerDid, label, visibility });

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 0);
  });

  it("should remove patch even on error", async () => {
    const { mutations, patchStore, api } = await setup();
    api.updatePreferences = async () => {
      throw new Error("API error");
    };

    let errorThrown = false;
    try {
      await mutations.updateLabelerSetting({ labelerDid, label, visibility });
    } catch (e) {
      errorThrown = true;
    }

    assert.deepEqual(errorThrown, true);
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 0);
  });

  it("should save the content label preference", async () => {
    const { mutations, server } = await setup();

    await mutations.updateLabelerSetting({ labelerDid, label, visibility });

    assert.deepEqual(
      savedPreferences(server).getContentLabelPref({ label, labelerDid }),
      {
        $type: "app.bsky.actor.defs#contentLabelPref",
        label,
        labelerDid,
        visibility,
      },
    );
  });
});

describe("Error Handling and Edge Cases", () => {
  it("should handle multiple mutations on same resource", async () => {
    const post = {
      uri: "post1",
      likeCount: 5,
      viewer: { like: null },
    };

    const mockApi = {
      createLikeRecord: async () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ uri: "like1" }), 50),
        ),
      deleteLikeRecord: async () =>
        new Promise((resolve) => setTimeout(resolve, 75)),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    const likePromise = mutations.addLike(post);
    await new Promise((resolve) => setTimeout(resolve, 10));

    const unlikePromise = mutations.removeLike({
      ...post,
      likeCount: 6,
      viewer: { like: "like1" },
    });

    const patchedPost = applyPostPatches(patchStore, post);
    assert.deepEqual(patchedPost.likeCount, 5);

    await Promise.all([likePromise, unlikePromise]);
  });

  it("should handle API methods that return undefined", async () => {
    const post = { uri: "post1", likeCount: 5, viewer: { like: "like1" } };

    const mockApi = {
      deleteLikeRecord: async () => undefined,
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.removeLike(post);

    const storedPost = dataStore.$posts.get(post.uri);
    assert.deepEqual(storedPost.viewer.like, null);
  });
});

describe("addMutedWord", () => {
  async function setup() {
    const { provider, server } = await makeTestPreferencesProvider();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      new PatchStore(),
      provider,
    );
    return { mutations, server };
  }

  it("should call updatePreferences with new muted word", async () => {
    const { mutations, server } = await setup();

    await mutations.addMutedWord({
      value: "testword",
      targets: ["content", "tag"],
      actorTarget: "all",
    });

    const words = savedPreferences(server).getMutedWords();
    assert.deepEqual(words.length, 1);
    assert.deepEqual(words[0].value, "testword");
    assert.deepEqual(words[0].targets.length, 2);
    assert.deepEqual(words[0].actorTarget, "all");
  });

  it("should pass expiresAt through to preferences", async () => {
    const { mutations, server } = await setup();

    const expiresAt = "2026-05-01T00:00:00.000Z";
    await mutations.addMutedWord({
      value: "temp",
      targets: ["tag"],
      actorTarget: "exclude-following",
      expiresAt,
    });

    const words = savedPreferences(server).getMutedWords();
    assert.deepEqual(words[0].expiresAt, expiresAt);
    assert.deepEqual(words[0].actorTarget, "exclude-following");
  });
});

describe("removeMutedWord", () => {
  it("should call updatePreferences with word removed", async () => {
    const { provider, server } = await makeTestPreferencesProvider({
      preferences: [
        {
          $type: "app.bsky.actor.defs#mutedWordsPref",
          items: [
            {
              id: "word-1",
              value: "remove-me",
              targets: ["content"],
              actorTarget: "all",
            },
            {
              id: "word-2",
              value: "keep-me",
              targets: ["tag"],
              actorTarget: "all",
            },
          ],
        },
      ],
    });
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      new PatchStore(),
      provider,
    );

    await mutations.removeMutedWord("word-1");

    const words = savedPreferences(server).getMutedWords();
    assert.deepEqual(words.length, 1);
    assert.deepEqual(words[0].value, "keep-me");
  });
});

describe("updateProfile", () => {
  const testProfile = {
    did: "did:plc:test123",
    displayName: "Old Name",
    description: "Old bio",
    avatar: "https://example.com/avatar.jpg",
    banner: "https://example.com/banner.jpg",
    viewer: {},
  };

  function createMutationsWithMockApi(mockApi) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$profiles.set(testProfile.did, testProfile);
    dataStore.$currentUser.set(testProfile);
    return {
      mutations: makeMutations(
        mockApi,
        dataStore,
        patchStore,
        mockPreferencesProvider,
      ),
      dataStore,
      patchStore,
    };
  }

  function makeMockApi(overrides = {}) {
    return {
      getProfileRecord: async () => ({ value: {}, cid: "cid123" }),
      putProfileRecord: async () => ({}),
      uploadBlob: async () => ({
        ref: { $link: "blob-link" },
        mimeType: "image/jpeg",
        size: 100,
      }),
      getProfile: async (did) => ({
        did,
        displayName: "Fetched Name",
        description: "Fetched bio",
        viewer: {},
      }),
      ...overrides,
    };
  }

  it("should call getProfileRecord and putProfileRecord", async () => {
    let getRecordCalled = false;
    let putRecordCalled = false;
    let putRecordArgs = null;
    const mockApi = makeMockApi({
      getProfileRecord: async () => {
        getRecordCalled = true;
        return {
          value: { displayName: "Old Name", description: "Old bio" },
          cid: "cid123",
        };
      },
      putProfileRecord: async (record, swapRecord) => {
        putRecordCalled = true;
        putRecordArgs = { record, swapRecord };
        return {};
      },
    });

    const { mutations } = createMutationsWithMockApi(mockApi);
    await mutations.updateProfile(testProfile, {
      displayName: "New Name",
      description: "New bio",
    });

    assert.deepEqual(getRecordCalled, true);
    assert.deepEqual(putRecordCalled, true);
    assert.deepEqual(putRecordArgs.record.displayName, "New Name");
    assert.deepEqual(putRecordArgs.record.description, "New bio");
    assert.deepEqual(putRecordArgs.swapRecord, "cid123");
  });

  it("should upload avatar blob when provided", async () => {
    let uploadBlobCalled = false;
    const mockApi = makeMockApi({
      uploadBlob: async () => {
        uploadBlobCalled = true;
        return {
          ref: { $link: "avatar-blob" },
          mimeType: "image/jpeg",
          size: 100,
        };
      },
    });

    const { mutations } = createMutationsWithMockApi(mockApi);
    const fakeBlob = new Blob(["test"], { type: "image/jpeg" });
    await mutations.updateProfile(testProfile, {
      displayName: "Test",
      description: "Test",
      avatarBlob: fakeBlob,
    });

    assert.deepEqual(uploadBlobCalled, true);
  });

  it("should upload banner blob when provided", async () => {
    let uploadBlobCallCount = 0;
    const mockApi = makeMockApi({
      uploadBlob: async () => {
        uploadBlobCallCount++;
        return {
          ref: { $link: "blob-link" },
          mimeType: "image/jpeg",
          size: 100,
        };
      },
    });

    const { mutations } = createMutationsWithMockApi(mockApi);
    const fakeBlob = new Blob(["test"], { type: "image/jpeg" });
    await mutations.updateProfile(testProfile, {
      displayName: "Test",
      description: "Test",
      bannerBlob: fakeBlob,
    });

    assert.deepEqual(uploadBlobCallCount, 1);
  });

  it("patches $profiles in place with the new displayName and description", async () => {
    // The appview lags briefly after putRecord, so we patch locally rather
    // than round-tripping through getProfile (which can return stale data).
    const { mutations, dataStore } = createMutationsWithMockApi(makeMockApi());
    await mutations.updateProfile(testProfile, {
      displayName: "Patched Name",
      description: "Patched bio",
    });

    const updatedProfile = dataStore.$profiles.get(testProfile.did);
    assert.deepEqual(updatedProfile.displayName, "Patched Name");
    assert.deepEqual(updatedProfile.description, "Patched bio");
    // Non-patched fields survive.
    assert.deepEqual(updatedProfile.did, testProfile.did);
  });

  it("sets the local avatar and banner to CDN URLs built from the uploaded refs", async () => {
    let uploadCallIndex = 0;
    const mockApi = makeMockApi({
      uploadBlob: async () => {
        uploadCallIndex++;
        return {
          ref: { $link: `bafkreiblob${uploadCallIndex}` },
          mimeType: "image/jpeg",
          size: 100,
        };
      },
    });

    const { mutations, dataStore } = createMutationsWithMockApi(mockApi);
    await mutations.updateProfile(testProfile, {
      displayName: "Name",
      description: "Bio",
      avatarBlob: new Blob(["a"], { type: "image/jpeg" }),
      bannerBlob: new Blob(["b"], { type: "image/jpeg" }),
    });

    const updatedProfile = dataStore.$profiles.get(testProfile.did);
    assert.match(
      updatedProfile.avatar,
      new RegExp(
        `^${escapeRegExp(CDN_URL)}/img/avatar/plain/did:plc:test123/bafkreiblob\\d+@jpeg$`,
      ),
    );
    assert.match(
      updatedProfile.banner,
      new RegExp(
        `^${escapeRegExp(CDN_URL)}/img/banner/plain/did:plc:test123/bafkreiblob\\d+@jpeg$`,
      ),
    );
  });

  it("clears the local avatar and banner when removeAvatar/removeBanner are true", async () => {
    const { mutations, dataStore } = createMutationsWithMockApi(makeMockApi());
    await mutations.updateProfile(testProfile, {
      displayName: "Name",
      description: "Bio",
      removeAvatar: true,
      removeBanner: true,
    });

    const updatedProfile = dataStore.$profiles.get(testProfile.did);
    assert.equal(updatedProfile.avatar, "");
    assert.equal(updatedProfile.banner, "");
  });

  it("should rethrow non-400 errors from getProfileRecord", async () => {
    const mockApi = makeMockApi({
      getProfileRecord: async () => {
        throw { status: 500, message: "Internal Server Error" };
      },
    });

    const { mutations } = createMutationsWithMockApi(mockApi);
    try {
      await mutations.updateProfile(testProfile, {
        displayName: "New Name",
        description: "New bio",
      });
      throw new Error("Expected updateProfile to throw");
    } catch (error) {
      assert.deepEqual(error.status, 500);
    }
  });

  it("writes trimmed pronouns to the record and the local profile, preserving case", async () => {
    let putRecord = null;
    const mockApi = makeMockApi({
      putProfileRecord: async (record) => {
        putRecord = record;
        return {};
      },
    });

    const { mutations, dataStore } = createMutationsWithMockApi(mockApi);
    await mutations.updateProfile(testProfile, {
      displayName: "Name",
      description: "Bio",
      pronouns: "  She/Her ",
    });

    assert.equal(putRecord.pronouns, "She/Her");
    assert.equal(dataStore.$profiles.get(testProfile.did).pronouns, "She/Her");
  });

  it("removes pronouns from the record when cleared", async () => {
    let putRecord = null;
    const mockApi = makeMockApi({
      getProfileRecord: async () => ({
        value: { displayName: "Name", pronouns: "she/her" },
        cid: "cid123",
      }),
      putProfileRecord: async (record) => {
        putRecord = record;
        return {};
      },
    });

    const { mutations, dataStore } = createMutationsWithMockApi(mockApi);
    await mutations.updateProfile(testProfile, {
      displayName: "Name",
      description: "Bio",
      pronouns: "   ",
    });

    assert.equal("pronouns" in putRecord, false);
    assert.equal(dataStore.$profiles.get(testProfile.did).pronouns, null);
  });

  it("leaves pronouns untouched when not passed", async () => {
    let putRecord = null;
    const mockApi = makeMockApi({
      getProfileRecord: async () => ({
        value: { displayName: "Name", pronouns: "she/her" },
        cid: "cid123",
      }),
      putProfileRecord: async (record) => {
        putRecord = record;
        return {};
      },
    });

    const { mutations, dataStore } = createMutationsWithMockApi(mockApi);
    dataStore.$profiles.set(testProfile.did, {
      ...testProfile,
      pronouns: "she/her",
    });
    await mutations.updateProfile(testProfile, {
      displayName: "Name",
      description: "Bio",
    });

    assert.equal(putRecord.pronouns, "she/her");
    assert.equal(dataStore.$profiles.get(testProfile.did).pronouns, "she/her");
  });

  it("should update currentUser when editing own profile", async () => {
    const { mutations, dataStore } = createMutationsWithMockApi(makeMockApi());
    await mutations.updateProfile(testProfile, {
      displayName: "Updated User",
      description: "Updated bio",
    });

    const currentUser = dataStore.$currentUser.get();
    assert.deepEqual(currentUser.displayName, "Updated User");
    assert.deepEqual(currentUser.description, "Updated bio");
  });

  describe("links", () => {
    const linkUri = (rkey) =>
      `at://${testProfile.did}/app.bsky.actor.link/${rkey}`;
    const storedLink = (rkey, overrides = {}) => ({
      url: `https://example.com/${rkey}`,
      title: rkey,
      icon: null,
      iconUrl: null,
      uri: linkUri(rkey),
      cid: `cid-${rkey}`,
      ...overrides,
    });

    const originalFetch = globalThis.fetch;
    let calls;
    let mockApi;

    beforeEach(() => {
      calls = [];
      let counter = 0;
      globalThis.fetch = async () => ({ ok: false, headers: new Headers() });
      mockApi = makeMockApi({
        putProfileRecord: async (record) => {
          calls.push(["putProfile", record]);
          return {};
        },
        createProfileLinkRecord: async (record) => {
          calls.push(["create", record]);
          const rkey = `new${++counter}`;
          return { uri: linkUri(rkey), cid: `cid-${rkey}` };
        },
        deleteProfileLinkRecord: async (rkey) => {
          calls.push(["delete", rkey]);
        },
      });
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      mock.restoreAll();
    });

    const newLink = (url) => ({
      url,
      title: null,
      icon: null,
      iconUrl: null,
      uri: null,
      cid: null,
    });

    it("keeps unchanged records and only deletes replaced or removed ones after the profile write", async () => {
      const kept = storedLink("kept");
      const edited = storedLink("edited");
      const removed = storedLink("removed");
      const { mutations, dataStore } = createMutationsWithMockApi(mockApi);

      await mutations.updateProfile(testProfile, {
        displayName: "Name",
        description: "Bio",
        links: [
          { ...edited, title: "Renamed" },
          kept,
          newLink("https://example.com/added"),
        ],
        previousLinks: [kept, edited, removed],
      });

      assert.deepEqual(
        calls.map(([type, arg]) =>
          type === "putProfile"
            ? [type, arg.links]
            : type === "create"
              ? [type, arg.url, arg.title]
              : [type, arg],
        ),
        [
          ["create", "https://example.com/edited", "Renamed"],
          ["create", "https://example.com/added", undefined],
          [
            "putProfile",
            [
              { uri: linkUri("new1"), cid: "cid-new1" },
              { uri: linkUri("kept"), cid: "cid-kept" },
              { uri: linkUri("new2"), cid: "cid-new2" },
            ],
          ],
          ["delete", "edited"],
          ["delete", "removed"],
        ],
      );
      assert.deepEqual(
        dataStore.$profiles.get(testProfile.did).links.map((link) => link.url),
        [
          "https://example.com/edited",
          "https://example.com/kept",
          "https://example.com/added",
        ],
      );
    });

    it("deletes the new records and leaves the old ones when the profile write fails", async () => {
      const edited = storedLink("edited");
      const { mutations } = createMutationsWithMockApi(
        makeMockApi({
          ...mockApi,
          putProfileRecord: async () => {
            throw new Error("InvalidSwap");
          },
        }),
      );

      await assert.rejects(
        mutations.updateProfile(testProfile, {
          displayName: "Name",
          description: "Bio",
          links: [{ ...edited, title: "Renamed" }],
          previousLinks: [edited],
        }),
        /InvalidSwap/,
      );

      assert.deepEqual(
        calls.filter(([type]) => type === "delete"),
        [["delete", "new1"]],
      );
    });

    it("deletes the records it created when another link write fails", async () => {
      let counter = 0;
      const { mutations } = createMutationsWithMockApi(
        makeMockApi({
          ...mockApi,
          createProfileLinkRecord: async (record) => {
            if (record.url.endsWith("/bad")) throw new Error("write failed");
            const rkey = `new${++counter}`;
            return { uri: linkUri(rkey), cid: `cid-${rkey}` };
          },
        }),
      );

      await assert.rejects(
        mutations.updateProfile(testProfile, {
          displayName: "Name",
          description: "Bio",
          links: [
            storedLink("kept"),
            newLink("https://example.com/good"),
            newLink("https://example.com/bad"),
          ],
          previousLinks: [storedLink("kept")],
        }),
        /write failed/,
      );

      assert.deepEqual(calls, [["delete", "new1"]]);
    });

    it("keeps the labels of unchanged records in the local profile", async () => {
      const labels = [{ val: "!hide", src: "did:plc:labeler" }];
      const kept = storedLink("kept");
      const { mutations, dataStore } = createMutationsWithMockApi(mockApi);

      await mutations.updateProfile(
        {
          ...testProfile,
          links: [
            {
              uri: kept.uri,
              cid: kept.cid,
              url: kept.url,
              title: kept.title,
              labels,
            },
          ],
        },
        {
          displayName: "Name",
          description: "Bio",
          links: [kept, newLink("https://example.com/added")],
          previousLinks: [kept],
        },
      );

      const patchedLinks = dataStore.$profiles.get(testProfile.did).links;
      assert.deepEqual(patchedLinks[0].labels, labels);
      assert.equal("labels" in patchedLinks[1], false);
    });

    it("removes the links field when every link is removed", async () => {
      const { mutations } = createMutationsWithMockApi(
        makeMockApi({
          ...mockApi,
          getProfileRecord: async () => ({
            value: { links: [{ uri: linkUri("only"), cid: "cid-only" }] },
            cid: "cid123",
          }),
        }),
      );

      await mutations.updateProfile(testProfile, {
        displayName: "Name",
        description: "Bio",
        links: [],
        previousLinks: [storedLink("only")],
      });

      const [, profileRecord] = calls.find(([type]) => type === "putProfile");
      assert.equal("links" in profileRecord, false);
      assert.deepEqual(calls.at(-1), ["delete", "only"]);
    });

    it("doesn't fail the save when deleting a removed link record fails", async () => {
      const { mutations } = createMutationsWithMockApi(
        makeMockApi({
          ...mockApi,
          deleteProfileLinkRecord: async () => {
            throw new Error("network");
          },
        }),
      );
      mock.method(console, "warn", () => {});

      await mutations.updateProfile(testProfile, {
        displayName: "Name",
        description: "Bio",
        links: [],
        previousLinks: [storedLink("only")],
      });
    });

    it("leaves the links field untouched when links aren't passed", async () => {
      const refs = [{ uri: linkUri("a"), cid: "cid-a" }];
      const { mutations } = createMutationsWithMockApi(
        makeMockApi({
          ...mockApi,
          getProfileRecord: async () => ({
            value: { links: refs },
            cid: "cid123",
          }),
        }),
      );

      await mutations.updateProfile(testProfile, {
        displayName: "Name",
        description: "Bio",
      });

      const [, profileRecord] = calls.find(([type]) => type === "putProfile");
      assert.deepEqual(profileRecord.links, refs);
    });

    it("uploads the site's favicon as the link icon", async () => {
      globalThis.fetch = async () => ({
        ok: true,
        headers: new Headers({ "content-type": "image/png" }),
        blob: async () => new Blob(["png"], { type: "image/png" }),
      });
      const iconBlob = {
        $type: "blob",
        ref: { $link: "icon-cid" },
        mimeType: "image/png",
        size: 3,
      };
      const { mutations, dataStore } = createMutationsWithMockApi(
        makeMockApi({ ...mockApi, uploadBlob: async () => iconBlob }),
      );

      await mutations.updateProfile(testProfile, {
        displayName: "Name",
        description: "Bio",
        links: [
          {
            url: "https://example.com/added",
            title: null,
            icon: null,
            iconUrl: null,
            uri: null,
            cid: null,
          },
        ],
        previousLinks: [],
      });

      const [, createdRecord] = calls.find(([type]) => type === "create");
      assert.deepEqual(createdRecord.icon, iconBlob);
      assert.equal(
        dataStore.$profiles.get(testProfile.did).links[0].icon,
        `${CDN_URL}/img/avatar_thumbnail/plain/${testProfile.did}/icon-cid@png`,
      );
    });
  });
});

describe("pinPost", () => {
  const testUser = {
    did: "did:plc:user",
    handle: "user.test",
    viewer: {},
  };
  const testPost = {
    uri: "at://did:plc:user/app.bsky.feed.post/abc",
    cid: "cid-abc",
    author: testUser,
    record: { text: "hi" },
  };

  function setup(mockApi, { pinnedPost = null, authorFeed = null } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set({ ...testUser, pinnedPost });
    if (authorFeed) {
      dataStore.$authorFeeds.set(`${testUser.did}-posts`, authorFeed);
    }
    const derived = makeDerived(dataStore, patchStore, mockPreferencesProvider);
    return {
      mutations: makeMutations(
        mockApi,
        dataStore,
        patchStore,
        mockPreferencesProvider,
      ),
      dataStore,
      patchStore,
      derived,
    };
  }

  it("should set pinnedPost on currentUser and call putProfileRecord", async () => {
    let putRecordArgs = null;
    const mockApi = {
      getProfileRecord: async () => ({
        value: { displayName: "Me" },
        cid: "cid-profile",
      }),
      putProfileRecord: async (record, swapRecord) => {
        putRecordArgs = { record, swapRecord };
        return {};
      },
    };
    const { mutations, dataStore } = setup(mockApi);

    await mutations.pinPost(testPost);

    assert.deepEqual(dataStore.$currentUser.get().pinnedPost.uri, testPost.uri);
    assert.deepEqual(dataStore.$currentUser.get().pinnedPost.cid, testPost.cid);
    assert.deepEqual(putRecordArgs.record.pinnedPost.uri, testPost.uri);
    assert.deepEqual(putRecordArgs.record.pinnedPost.cid, testPost.cid);
    assert.deepEqual(putRecordArgs.record.displayName, "Me");
    assert.deepEqual(putRecordArgs.swapRecord, "cid-profile");
  });

  it("should pin in the author feed after server success", async () => {
    const otherItem = {
      post: { uri: "at://did:plc:user/app.bsky.feed.post/other" },
    };
    const targetItem = { post: testPost };
    const mockApi = {
      getProfileRecord: async () => ({ value: {}, cid: "cid-profile" }),
      putProfileRecord: async () => ({}),
    };
    const { mutations, dataStore } = setup(mockApi, {
      authorFeed: { feed: [otherItem, targetItem], cursor: "" },
    });

    await mutations.pinPost(testPost);

    const feed = dataStore.$authorFeeds.get(`${testUser.did}-posts`).feed;
    assert.deepEqual(feed[0].post.uri, testPost.uri);
    assert.deepEqual(feed[0].reason.$type, "app.bsky.feed.defs#reasonPin");
    assert.deepEqual(feed.length, 2);
  });

  it("should optimistically patch currentUser and author feed while in flight", async () => {
    const otherPost = {
      uri: "at://did:plc:user/app.bsky.feed.post/other",
      cid: "cid-other",
      author: testUser,
      record: { text: "other" },
    };
    const otherItem = { post: otherPost };
    const targetItem = { post: testPost };
    let putResolve;
    const putPromise = new Promise((resolve) => {
      putResolve = resolve;
    });
    const mockApi = {
      getProfileRecord: async () => ({ value: {}, cid: "cid-profile" }),
      putProfileRecord: () => putPromise,
    };
    const { mutations, derived, dataStore } = setup(mockApi, {
      authorFeed: { feed: [otherItem, targetItem], cursor: "" },
    });
    dataStore.$posts.set(otherPost.uri, otherPost);
    dataStore.$posts.set(testPost.uri, testPost);

    const promise = mutations.pinPost(testPost);
    // Yield so the patches apply before we inspect them.
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.deepEqual(derived.$currentUser.get().pinnedPost.uri, testPost.uri);
    const inFlightFeed = derived.$hydratedAuthorFeeds.get(
      `${testUser.did}-posts`,
    ).feed;
    assert.deepEqual(inFlightFeed[0].post.uri, testPost.uri);
    assert.deepEqual(
      inFlightFeed[0].reason.$type,
      "app.bsky.feed.defs#reasonPin",
    );

    putResolve({});
    await promise;

    // After success, dataStore matches the previously-patched view.
    assert.deepEqual(derived.$currentUser.get().pinnedPost.uri, testPost.uri);
  });

  it("should revert to original state on failure", async () => {
    const otherPost = {
      uri: "at://did:plc:user/app.bsky.feed.post/other",
      cid: "cid-other",
      author: testUser,
      record: { text: "other" },
    };
    const otherItem = { post: otherPost };
    const targetItem = { post: testPost };
    const mockApi = {
      getProfileRecord: async () => ({ value: {}, cid: "cid-profile" }),
      putProfileRecord: async () => {
        throw new Error("server error");
      },
    };
    const previousPinned = {
      uri: "at://did:plc:user/app.bsky.feed.post/old",
      cid: "cid-old",
    };
    const { mutations, dataStore, derived } = setup(mockApi, {
      pinnedPost: previousPinned,
      authorFeed: { feed: [otherItem, targetItem], cursor: "" },
    });
    dataStore.$posts.set(otherPost.uri, otherPost);
    dataStore.$posts.set(testPost.uri, testPost);

    let threw = false;
    try {
      await mutations.pinPost(testPost);
    } catch (e) {
      threw = true;
    }
    assert.deepEqual(threw, true);
    // Patches removed; derived reflect original dataStore.
    assert.deepEqual(
      derived.$currentUser.get().pinnedPost.uri,
      previousPinned.uri,
    );
    const feed = derived.$hydratedAuthorFeeds.get(`${testUser.did}-posts`).feed;
    assert.deepEqual(feed[0].post.uri, otherItem.post.uri);
    // dataStore unchanged.
    assert.deepEqual(
      dataStore.$currentUser.get().pinnedPost.uri,
      previousPinned.uri,
    );
  });
});

describe("unpinPost", () => {
  const testUser = {
    did: "did:plc:user",
    handle: "user.test",
    viewer: {},
  };
  const testPost = {
    uri: "at://did:plc:user/app.bsky.feed.post/abc",
    cid: "cid-abc",
    author: testUser,
    record: { text: "hi" },
  };

  function setup(mockApi, { pinnedPost, authorFeed = null } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set({ ...testUser, pinnedPost });
    if (authorFeed) {
      dataStore.$authorFeeds.set(`${testUser.did}-posts`, authorFeed);
    }
    return {
      mutations: makeMutations(
        mockApi,
        dataStore,
        patchStore,
        mockPreferencesProvider,
      ),
      dataStore,
    };
  }

  it("should clear pinnedPost on currentUser and putProfileRecord without it", async () => {
    let putRecordArgs = null;
    const mockApi = {
      getProfileRecord: async () => ({
        value: {
          displayName: "Me",
          pinnedPost: { uri: testPost.uri, cid: testPost.cid },
        },
        cid: "cid-profile",
      }),
      putProfileRecord: async (record, swapRecord) => {
        putRecordArgs = { record, swapRecord };
        return {};
      },
    };
    const { mutations, dataStore } = setup(mockApi, {
      pinnedPost: { uri: testPost.uri, cid: testPost.cid },
    });

    await mutations.unpinPost(testPost);

    assert.deepEqual(dataStore.$currentUser.get().pinnedPost, undefined);
    assert.deepEqual("pinnedPost" in putRecordArgs.record, false);
    assert.deepEqual(putRecordArgs.record.displayName, "Me");
  });

  it("should be a no-op when a different post is pinned", async () => {
    let putCalled = false;
    const mockApi = {
      getProfileRecord: async () => ({ value: {}, cid: "cid-profile" }),
      putProfileRecord: async () => {
        putCalled = true;
        return {};
      },
    };
    const otherPinned = {
      uri: "at://did:plc:user/app.bsky.feed.post/other",
      cid: "cid-other",
    };
    const { mutations, dataStore } = setup(mockApi, {
      pinnedPost: otherPinned,
    });

    await mutations.unpinPost(testPost);

    assert.deepEqual(putCalled, false);
    assert.deepEqual(
      dataStore.$currentUser.get().pinnedPost.uri,
      otherPinned.uri,
    );
  });
});

describe("muteProfile", () => {
  const profile = {
    did: "did:plc:target",
    handle: "target.bsky.social",
    viewer: {},
  };

  function setup(mockApi = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      { muteActor: async () => ({}), ...mockApi },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore };
  }

  it("should set viewer.muted on the profile", async () => {
    const { mutations, dataStore } = setup();
    await mutations.muteProfile(profile);
    assert.deepEqual(dataStore.$profiles.get(profile.did).viewer.muted, true);
  });

  it("should prepend muted profile to the cached list", async () => {
    const { mutations, dataStore } = setup();
    const existing = { did: "did:plc:other", viewer: { muted: true } };
    dataStore.$mutedProfiles.set({ mutes: [existing], cursor: "abc" });

    await mutations.muteProfile(profile);

    const stored = dataStore.$mutedProfiles.get();
    assert.deepEqual(stored.mutes.length, 2);
    assert.deepEqual(stored.mutes[0].did, profile.did);
    assert.deepEqual(stored.mutes[1].did, existing.did);
    assert.deepEqual(stored.cursor, "abc");
  });

  it("should not duplicate when already present in the cached list", async () => {
    const { mutations, dataStore } = setup();
    dataStore.$mutedProfiles.set({
      mutes: [{ ...profile, viewer: { muted: true } }],
      cursor: null,
    });

    await mutations.muteProfile(profile);

    assert.deepEqual(dataStore.$mutedProfiles.get().mutes.length, 1);
  });

  it("should not initialize the cached list if it was not loaded", async () => {
    const { mutations, dataStore } = setup();
    await mutations.muteProfile(profile);
    assert.deepEqual(dataStore.$mutedProfiles.get(), null);
  });
});

describe("unmuteProfile", () => {
  const profile = {
    did: "did:plc:target",
    handle: "target.bsky.social",
    viewer: { muted: true },
  };

  function setup(mockApi = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      { unmuteActor: async () => ({}), ...mockApi },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore };
  }

  it("should clear viewer.muted on the profile", async () => {
    const { mutations, dataStore } = setup();
    await mutations.unmuteProfile(profile);
    assert.deepEqual(dataStore.$profiles.get(profile.did).viewer.muted, false);
  });

  it("should remove profile from the cached list", async () => {
    const { mutations, dataStore } = setup();
    const other = { did: "did:plc:other", viewer: { muted: true } };
    dataStore.$mutedProfiles.set({
      mutes: [profile, other],
      cursor: "abc",
    });

    await mutations.unmuteProfile(profile);

    const stored = dataStore.$mutedProfiles.get();
    assert.deepEqual(stored.mutes.length, 1);
    assert.deepEqual(stored.mutes[0].did, other.did);
    assert.deepEqual(stored.cursor, "abc");
  });

  it("should be a no-op on the cached list when not present", async () => {
    const { mutations, dataStore } = setup();
    const other = { did: "did:plc:other", viewer: { muted: true } };
    dataStore.$mutedProfiles.set({ mutes: [other], cursor: null });

    await mutations.unmuteProfile(profile);

    assert.deepEqual(dataStore.$mutedProfiles.get().mutes.length, 1);
  });
});

describe("muteProfileReposts / unmuteProfileReposts", () => {
  const did = "did:plc:target";

  function setup(mockApi = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      {
        muteActorReposts: async () => ({}),
        unmuteActor: async () => ({}),
        ...mockApi,
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, patchStore };
  }

  it("muteProfileReposts calls muteActorReposts and sets viewer.mutedOnlyReposts", async () => {
    const muteActorReposts = mock.fn(async () => ({}));
    const { mutations, dataStore } = setup({ muteActorReposts });

    await mutations.muteProfileReposts({ did, viewer: {} });

    assert.deepEqual(muteActorReposts.mock.calls[0].arguments, [did]);
    assert.deepEqual(
      dataStore.$profiles.get(did).viewer.mutedOnlyReposts,
      true,
    );
  });

  it("unmuteProfileReposts calls unmuteActor and clears viewer.mutedOnlyReposts", async () => {
    const unmuteActor = mock.fn(async () => ({}));
    const { mutations, dataStore } = setup({ unmuteActor });

    await mutations.unmuteProfileReposts({
      did,
      viewer: { mutedOnlyReposts: true },
    });

    assert.deepEqual(unmuteActor.mock.calls[0].arguments, [did]);
    assert.deepEqual(
      dataStore.$profiles.get(did).viewer.mutedOnlyReposts,
      false,
    );
  });

  it("muteProfile replaces a reposts-only mute", async () => {
    const { mutations, dataStore } = setup({ muteActor: async () => ({}) });

    await mutations.muteProfile({ did, viewer: { mutedOnlyReposts: true } });

    const viewer = dataStore.$profiles.get(did).viewer;
    assert.deepEqual(viewer.muted, true);
    assert.deepEqual(viewer.mutedOnlyReposts, false);
  });

  it("rethrows and clears the pending patch on failure", async (t) => {
    t.mock.method(console, "error", () => {});
    const { mutations, patchStore } = setup({
      muteActorReposts: async () => {
        throw new Error("boom");
      },
    });
    await assert.rejects(
      mutations.muteProfileReposts({ did, viewer: {} }),
      /boom/,
    );
    assert.deepEqual(
      patchStore.hasPendingProfilePatch(did, ["muteProfileReposts"]),
      false,
    );
  });
});

describe("blockProfile", () => {
  const profile = {
    did: "did:plc:target",
    handle: "target.bsky.social",
    viewer: {},
  };
  const blockUri = "at://did:plc:me/app.bsky.graph.block/123";

  function setup(mockApi = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const derived = makeDerived(dataStore, patchStore, mockPreferencesProvider);
    const mutations = makeMutations(
      { blockActor: async () => ({ uri: blockUri }), ...mockApi },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, derived };
  }

  it("should set viewer.blocking on the profile", async () => {
    const { mutations, dataStore } = setup();
    await mutations.blockProfile(profile);
    assert.deepEqual(
      dataStore.$profiles.get(profile.did).viewer.blocking,
      blockUri,
    );
  });

  it("should prepend blocked profile to the cached list", async () => {
    const { mutations, dataStore } = setup();
    const existing = {
      did: "did:plc:other",
      viewer: { blocking: "at://existing-block" },
    };
    dataStore.$blockedProfiles.set({ blocks: [existing], cursor: "abc" });

    await mutations.blockProfile(profile);

    const stored = dataStore.$blockedProfiles.get();
    assert.deepEqual(stored.blocks.length, 2);
    assert.deepEqual(stored.blocks[0].did, profile.did);
    assert.deepEqual(stored.blocks[1].did, existing.did);
    assert.deepEqual(stored.cursor, "abc");
  });

  it("should not duplicate when already present in the cached list", async () => {
    const { mutations, dataStore } = setup();
    dataStore.$blockedProfiles.set({
      blocks: [{ ...profile, viewer: { blocking: blockUri } }],
      cursor: null,
    });

    await mutations.blockProfile(profile);

    assert.deepEqual(dataStore.$blockedProfiles.get().blocks.length, 1);
  });

  it("should not initialize the cached list if it was not loaded", async () => {
    const { mutations, dataStore } = setup();
    await mutations.blockProfile(profile);
    assert.deepEqual(dataStore.$blockedProfiles.get(), null);
  });

  it("should render cached posts by that author as blocked", async () => {
    const { mutations, dataStore, derived } = setup();
    const post = createPost({
      uri: "at://did:plc:target/app.bsky.feed.post/1",
      authorHandle: profile.handle,
    });
    const otherPost = createPost({
      uri: "at://did:plc:someone/app.bsky.feed.post/1",
      authorHandle: "someone.test",
    });
    dataStore.setPosts([post, otherPost]);

    await mutations.blockProfile(profile);

    assert(isBlockedPost(derived.$hydratedPosts.get(post.uri)));
    assert(!isBlockedPost(derived.$hydratedPosts.get(otherPost.uri)));
  });
});

describe("unblockProfile", () => {
  const profile = {
    did: "did:plc:target",
    handle: "target.bsky.social",
    viewer: { blocking: "at://did:plc:me/app.bsky.graph.block/123" },
  };

  function setup(mockApi = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const derived = makeDerived(dataStore, patchStore, mockPreferencesProvider);
    const mutations = makeMutations(
      { unblockActor: async () => ({}), ...mockApi },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, derived };
  }

  it("should clear viewer.blocking on the profile", async () => {
    const { mutations, dataStore } = setup();
    await mutations.unblockProfile(profile);
    assert.deepEqual(
      dataStore.$profiles.get(profile.did).viewer.blocking,
      null,
    );
  });

  it("should remove profile from the cached list", async () => {
    const { mutations, dataStore } = setup();
    const other = {
      did: "did:plc:other",
      viewer: { blocking: "at://other-block" },
    };
    dataStore.$blockedProfiles.set({
      blocks: [profile, other],
      cursor: "abc",
    });

    await mutations.unblockProfile(profile);

    const stored = dataStore.$blockedProfiles.get();
    assert.deepEqual(stored.blocks.length, 1);
    assert.deepEqual(stored.blocks[0].did, other.did);
    assert.deepEqual(stored.cursor, "abc");
  });

  it("should be a no-op on the cached list when not present", async () => {
    const { mutations, dataStore } = setup();
    const other = {
      did: "did:plc:other",
      viewer: { blocking: "at://other-block" },
    };
    dataStore.$blockedProfiles.set({ blocks: [other], cursor: null });

    await mutations.unblockProfile(profile);

    assert.deepEqual(dataStore.$blockedProfiles.get().blocks.length, 1);
  });

  it("should stop rendering cached posts by that author as blocked", async () => {
    const { mutations, dataStore, derived } = setup();
    const post = createPost({
      uri: "at://did:plc:target/app.bsky.feed.post/1",
      authorHandle: profile.handle,
      authorViewer: profile.viewer,
    });
    dataStore.setPosts([post]);
    assert(isBlockedPost(derived.$hydratedPosts.get(post.uri)));

    await mutations.unblockProfile(profile);

    assert(!isBlockedPost(derived.$hydratedPosts.get(post.uri)));
  });
});

describe("addBookmark", () => {
  const testPost = {
    uri: "at://did:test/app.bsky.feed.post/test",
    bookmarkCount: 2,
    viewer: { bookmarked: false },
  };

  function setup(mockApi = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      { createBookmark: async () => ({}), ...mockApi },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, patchStore };
  }

  it("should add optimistic patch immediately", () => {
    const { mutations, patchStore } = setup({
      createBookmark: () => new Promise((resolve) => setTimeout(resolve, 100)),
    });
    mutations.addBookmark(testPost);
    const patched = applyPostPatches(patchStore, testPost);
    assert.deepEqual(patched.viewer.bookmarked, true);
    assert.deepEqual(patched.bookmarkCount, 3);
  });

  it("should update dataStore and remove patch on success", async () => {
    const { mutations, dataStore, patchStore } = setup();
    await mutations.addBookmark(testPost);
    const stored = dataStore.$posts.get(testPost.uri);
    assert.deepEqual(stored.viewer.bookmarked, true);
    assert.deepEqual(stored.bookmarkCount, 3);
    assert.deepEqual(applyPostPatches(patchStore, stored), stored);
  });

  it("should prepend post to the cached bookmarks feed", async () => {
    const { mutations, dataStore } = setup();
    const existingItem = {
      item: { uri: "at://did:test/app.bsky.feed.post/other" },
    };
    dataStore.$bookmarks.set({ bookmarks: [existingItem], cursor: "abc" });

    await mutations.addBookmark(testPost);

    const stored = dataStore.$bookmarks.get();
    assert.deepEqual(stored.bookmarks.length, 2);
    assert.deepEqual(stored.bookmarks[0].item.uri, testPost.uri);
    assert.deepEqual(stored.bookmarks[1].item.uri, existingItem.item.uri);
    assert.deepEqual(stored.cursor, "abc");
  });

  it("should not initialize the bookmarks feed if it was not loaded", async () => {
    const { mutations, dataStore } = setup();
    await mutations.addBookmark(testPost);
    assert.deepEqual(dataStore.$bookmarks.get(), null);
  });
});

describe("removeBookmark", () => {
  const testPost = {
    uri: "at://did:test/app.bsky.feed.post/test",
    bookmarkCount: 3,
    viewer: { bookmarked: true },
  };

  function setup(mockApi = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      { deleteBookmark: async () => ({}), ...mockApi },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, patchStore };
  }

  it("should add optimistic patch immediately", () => {
    const { mutations, patchStore } = setup({
      deleteBookmark: () => new Promise((resolve) => setTimeout(resolve, 100)),
    });
    mutations.removeBookmark(testPost);
    const patched = applyPostPatches(patchStore, testPost);
    assert.deepEqual(patched.viewer.bookmarked, false);
    assert.deepEqual(patched.bookmarkCount, 2);
  });

  it("should update dataStore and remove patch on success", async () => {
    const { mutations, dataStore, patchStore } = setup();
    await mutations.removeBookmark(testPost);
    const stored = dataStore.$posts.get(testPost.uri);
    assert.deepEqual(stored.viewer.bookmarked, false);
    assert.deepEqual(stored.bookmarkCount, 2);
    assert.deepEqual(applyPostPatches(patchStore, stored), stored);
  });

  it("should remove post from the cached bookmarks feed", async () => {
    const { mutations, dataStore } = setup();
    const otherItem = {
      item: { uri: "at://did:test/app.bsky.feed.post/other" },
    };
    dataStore.$bookmarks.set({
      bookmarks: [{ item: testPost }, otherItem],
      cursor: "abc",
    });

    await mutations.removeBookmark(testPost);

    const stored = dataStore.$bookmarks.get();
    assert.deepEqual(stored.bookmarks.length, 1);
    assert.deepEqual(stored.bookmarks[0].item.uri, otherItem.item.uri);
    assert.deepEqual(stored.cursor, "abc");
  });
});

describe("createRepost", () => {
  const currentUser = {
    did: "did:plc:me",
    handle: "me.test",
    viewer: {},
  };
  const testPost = {
    uri: "at://did:plc:author/app.bsky.feed.post/1",
    cid: "cid-1",
    author: { did: "did:plc:author", viewer: {} },
    repostCount: 4,
    viewer: { repost: null },
  };

  function setup(mockApi = {}, { authorFeed } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set(currentUser);
    if (authorFeed) {
      dataStore.$authorFeeds.set(`${currentUser.did}-posts`, authorFeed);
    }
    const mutations = makeMutations(
      {
        createRepostRecord: async () => ({
          uri: "at://did:plc:me/app.bsky.feed.repost/abc",
          cid: "repost-cid",
        }),
        ...mockApi,
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, patchStore };
  }

  it("should add optimistic patch immediately", () => {
    const { mutations, patchStore } = setup({
      createRepostRecord: () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ uri: "x", cid: "y" }), 100),
        ),
    });
    mutations.createRepost(testPost);
    const patched = applyPostPatches(patchStore, testPost);
    assert.deepEqual(patched.repostCount, 5);
    assert.deepEqual(patched.viewer.repost, "fake repost");
  });

  it("should update dataStore with repost uri and incremented count", async () => {
    const { mutations, dataStore } = setup();
    await mutations.createRepost(testPost);
    const stored = dataStore.$posts.get(testPost.uri);
    assert.deepEqual(
      stored.viewer.repost,
      "at://did:plc:me/app.bsky.feed.repost/abc",
    );
    assert.deepEqual(stored.repostCount, 5);
  });

  it("should add a reasonRepost feed item to the current user's author feed", async () => {
    const { mutations, dataStore } = setup(
      {},
      { authorFeed: { feed: [], cursor: "c1" } },
    );
    await mutations.createRepost(testPost);
    const feed = dataStore.$authorFeeds.get(`${currentUser.did}-posts`);
    assert.deepEqual(feed.feed.length, 1);
    assert.deepEqual(feed.feed[0].post.uri, testPost.uri);
    assert.deepEqual(
      feed.feed[0].reason.$type,
      "app.bsky.feed.defs#reasonRepost",
    );
    assert.deepEqual(feed.feed[0].reason.by.did, currentUser.did);
    assert.deepEqual(
      feed.feed[0].reason.uri,
      "at://did:plc:me/app.bsky.feed.repost/abc",
    );
    assert.deepEqual(feed.cursor, "c1");
  });

  it("should not add a duplicate feed item when the feed already has the repost", async () => {
    // A refresh-delivered reasonRepost may omit the optional uri field.
    const existingItem = {
      post: { uri: testPost.uri },
      reason: {
        $type: "app.bsky.feed.defs#reasonRepost",
        by: currentUser,
        indexedAt: "2024-01-01T00:00:00.000Z",
      },
    };
    const { mutations, dataStore } = setup(
      {},
      { authorFeed: { feed: [existingItem], cursor: "c1" } },
    );
    await mutations.createRepost(testPost);
    const feed = dataStore.$authorFeeds.get(`${currentUser.did}-posts`);
    assert.deepEqual(feed.feed.length, 1);
    assert.deepEqual(feed.feed[0], existingItem);
  });
});

describe("deleteRepost", () => {
  const currentUser = {
    did: "did:plc:me",
    handle: "me.test",
    viewer: {},
  };
  const repostUri = "at://did:plc:me/app.bsky.feed.repost/abc";
  const testPost = {
    uri: "at://did:plc:author/app.bsky.feed.post/1",
    cid: "cid-1",
    author: { did: "did:plc:author", viewer: {} },
    repostCount: 5,
    viewer: { repost: repostUri },
  };

  function setup(mockApi = {}, { authorFeed } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set(currentUser);
    if (authorFeed) {
      dataStore.$authorFeeds.set(`${currentUser.did}-posts`, authorFeed);
    }
    const mutations = makeMutations(
      { deleteRepostRecord: async () => ({}), ...mockApi },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, patchStore };
  }

  it("should add optimistic patch immediately", () => {
    const { mutations, patchStore } = setup({
      deleteRepostRecord: () =>
        new Promise((resolve) => setTimeout(resolve, 100)),
    });
    mutations.deleteRepost(testPost);
    const patched = applyPostPatches(patchStore, testPost);
    assert.deepEqual(patched.repostCount, 4);
    assert.deepEqual(patched.viewer.repost, null);
  });

  it("should update dataStore clearing repost uri and decrementing count", async () => {
    const { mutations, dataStore } = setup();
    await mutations.deleteRepost(testPost);
    const stored = dataStore.$posts.get(testPost.uri);
    assert.deepEqual(stored.viewer.repost, null);
    assert.deepEqual(stored.repostCount, 4);
  });

  it("should keep the repost feed item in the author feed until the next reload", async () => {
    const matchingItem = {
      post: testPost,
      reason: {
        $type: "app.bsky.feed.defs#reasonRepost",
        uri: repostUri,
      },
    };
    const otherItem = {
      post: {
        uri: "at://did:plc:other/app.bsky.feed.post/2",
      },
    };
    const { mutations, dataStore } = setup(
      {},
      { authorFeed: { feed: [matchingItem, otherItem], cursor: "c1" } },
    );

    await mutations.deleteRepost(testPost);

    const feed = dataStore.$authorFeeds.get(`${currentUser.did}-posts`);
    assert.deepEqual(feed.feed, [matchingItem, otherItem]);
    assert.deepEqual(feed.cursor, "c1");
  });
});

describe("pinFeed", () => {
  const feedUri = "at://did:plc:feed/app.bsky.feed.generator/cool";

  async function setupWithPreferences(preferencesObj) {
    const { provider, server, api } = await makeTestPreferencesProvider({
      preferences: preferencesObj,
    });
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mutations = makeMutations({}, dataStore, patchStore, provider);
    return { mutations, dataStore, patchStore, server, api };
  }

  const timelineItem = {
    type: "timeline",
    data: { uri: "following", displayName: "Following" },
  };

  it("should append the feed to loaded pinned items", async () => {
    const { mutations, dataStore } = await setupWithPreferences([
      { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
    ]);
    const feedGenerator = createFeedGenerator({
      uri: feedUri,
      displayName: "Cool",
      creatorHandle: "feed.test",
    });
    dataStore.setFeedGenerators([feedGenerator]);
    dataStore.setPinnedItems([timelineItem]);

    await mutations.pinFeed(feedUri);

    assert.deepEqual(dataStore.$pinnedItems.get(), [
      timelineItem,
      { type: "feed", data: feedGenerator },
    ]);
  });

  it("should leave pinned items unloaded when they haven't been loaded", async () => {
    const { mutations, dataStore } = await setupWithPreferences([
      { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
    ]);
    dataStore.setFeedGenerators([
      createFeedGenerator({
        uri: feedUri,
        displayName: "Cool",
        creatorHandle: "feed.test",
      }),
    ]);

    await mutations.pinFeed(feedUri);

    assert.deepEqual(dataStore.$pinnedItems.get(), null);
  });

  it("should not update pinned items when saving fails", async (t) => {
    t.mock.method(console, "error", () => {});
    const { mutations, dataStore, api } = await setupWithPreferences([
      { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
    ]);
    api.updatePreferences = async () => {
      throw new Error("network");
    };
    dataStore.setFeedGenerators([
      createFeedGenerator({
        uri: feedUri,
        displayName: "Cool",
        creatorHandle: "feed.test",
      }),
    ]);
    dataStore.setPinnedItems([timelineItem]);

    await assert.rejects(mutations.pinFeed(feedUri), /network/);

    assert.deepEqual(dataStore.$pinnedItems.get(), [timelineItem]);
  });

  it("should append a pinned saved-feed entry when not previously saved", async () => {
    const { mutations, server } = await setupWithPreferences([
      {
        $type: "app.bsky.actor.defs#savedFeedsPrefV2",
        items: [],
      },
    ]);
    await mutations.pinFeed(feedUri);
    const pinned = savedPreferences(server).getPinnedFeeds();
    assert.deepEqual(pinned.length, 1);
    assert.deepEqual(pinned[0].value, feedUri);
    assert.deepEqual(pinned[0].pinned, true);
  });

  it("should pin an existing saved-feed entry without duplicating it", async () => {
    const { mutations, server } = await setupWithPreferences([
      {
        $type: "app.bsky.actor.defs#savedFeedsPrefV2",
        items: [
          { id: "1", value: feedUri, type: "feed", pinned: false },
          {
            id: "2",
            value: "at://did:plc:feed/app.bsky.feed.generator/other",
            type: "feed",
            pinned: true,
          },
        ],
      },
    ]);
    await mutations.pinFeed(feedUri);
    const updated = savedPreferences(server);
    const allItems = updated.obj[0].items;
    assert.deepEqual(allItems.length, 2);
    assert.deepEqual(updated.isFeedPinned(feedUri), true);
  });

  it("should add an optimistic patch and remove it on success", async () => {
    const { mutations, patchStore, api } = await setupWithPreferences([
      { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
    ]);
    const releaseWrites = holdPreferenceWrites(api);

    const promise = mutations.pinFeed(feedUri);
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "pinFeed");
    assert.deepEqual(patches[0].body.feedUri, feedUri);

    releaseWrites();
    await promise;
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });
});

describe("setThreadView", () => {
  async function setup() {
    const { provider, server, api } = await makeTestPreferencesProvider();
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
    );
    return { mutations, patchStore, server, api };
  }

  it("should save the thread view and apply an optimistic patch until it resolves", async () => {
    const { mutations, patchStore, server, api } = await setup();
    const releaseWrites = holdPreferenceWrites(api);

    const promise = mutations.setThreadView("tree");
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body, { type: "setThreadView", view: "tree" });
    assert.deepEqual(
      patchStore
        .applyPreferencePatches(new Preferences([]), patches)
        .getThreadView(),
      "tree",
    );

    releaseWrites();
    await promise;
    assert.deepEqual(savedPreferences(server).getThreadView(), "tree");
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });

  it("should remove the patch and rethrow when saving fails", async (t) => {
    t.mock.method(console, "error", () => {});
    const { mutations, patchStore, api } = await setup();
    api.updatePreferences = async () => {
      throw new Error("network");
    };
    await assert.rejects(mutations.setThreadView("tree"), /network/);
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });
});

describe("setVerificationBadgesHidden", () => {
  async function setup() {
    const { provider, server, api } = await makeTestPreferencesProvider();
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
    );
    return { mutations, patchStore, server, api };
  }

  it("should save the preference and apply an optimistic patch until it resolves", async () => {
    const { mutations, patchStore, server, api } = await setup();
    const releaseWrites = holdPreferenceWrites(api);

    const promise = mutations.setVerificationBadgesHidden(true);
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body, {
      type: "setVerificationBadgesHidden",
      hidden: true,
    });
    assert.deepEqual(
      patchStore
        .applyPreferencePatches(new Preferences([]), patches)
        .getVerificationBadgesHidden(),
      true,
    );

    releaseWrites();
    await promise;
    assert.deepEqual(
      savedPreferences(server).getVerificationBadgesHidden(),
      true,
    );
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });

  it("should remove the patch and rethrow when saving fails", async (t) => {
    t.mock.method(console, "error", () => {});
    const { mutations, patchStore, api } = await setup();
    api.updatePreferences = async () => {
      throw new Error("network");
    };
    await assert.rejects(
      mutations.setVerificationBadgesHidden(true),
      /network/,
    );
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });
});

describe("unpinFeed", () => {
  const feedUri = "at://did:plc:feed/app.bsky.feed.generator/cool";

  async function setup() {
    const { provider, server, api } = await makeTestPreferencesProvider({
      preferences: [
        {
          $type: "app.bsky.actor.defs#savedFeedsPrefV2",
          items: [{ id: "1", value: feedUri, type: "feed", pinned: true }],
        },
      ],
    });
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mutations = makeMutations({}, dataStore, patchStore, provider);
    return { mutations, dataStore, patchStore, server, api };
  }

  it("should clear the pinned flag on the saved-feed entry", async () => {
    const { mutations, server } = await setup();

    await mutations.unpinFeed(feedUri);
    const updatedPreferences = savedPreferences(server);
    assert.deepEqual(updatedPreferences.isFeedPinned(feedUri), false);
    assert.deepEqual(updatedPreferences.obj[0].items.length, 1);
  });

  it("should remove the feed from loaded pinned items", async () => {
    const { mutations, dataStore } = await setup();
    const timelineItem = {
      type: "timeline",
      data: { uri: "following", displayName: "Following" },
    };
    dataStore.setPinnedItems([
      timelineItem,
      {
        type: "feed",
        data: createFeedGenerator({
          uri: feedUri,
          displayName: "Cool",
          creatorHandle: "feed.test",
        }),
      },
    ]);

    await mutations.unpinFeed(feedUri);

    assert.deepEqual(dataStore.$pinnedItems.get(), [timelineItem]);
  });

  it("should add an optimistic patch and remove it on success", async () => {
    const { mutations, patchStore, api } = await setup();
    const releaseWrites = holdPreferenceWrites(api);

    const promise = mutations.unpinFeed(feedUri);
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "unpinFeed");
    assert.deepEqual(patches[0].body.feedUri, feedUri);

    releaseWrites();
    await promise;
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });
});

describe("setPinnedItems", () => {
  const feedA = "at://did:plc:x/app.bsky.feed.generator/a";
  const feedB = "at://did:plc:x/app.bsky.feed.generator/b";
  const listA = "at://did:plc:x/app.bsky.graph.list/a";

  async function setup({ preloadPinnedItems = true } = {}) {
    const { provider, server, api } = await makeTestPreferencesProvider({
      preferences: [
        {
          $type: "app.bsky.actor.defs#savedFeedsPrefV2",
          items: [
            {
              id: "1",
              value: "following",
              type: "timeline",
              pinned: true,
            },
            { id: "2", value: feedA, type: "feed", pinned: true },
            { id: "3", value: listA, type: "list", pinned: true },
            { id: "4", value: feedB, type: "feed", pinned: false },
          ],
        },
      ],
    });
    const resolveUpdate = holdPreferenceWrites(api);
    const dataStore = new DataStore(createSessionState(null));
    if (preloadPinnedItems) {
      dataStore.$pinnedItems.set([
        { type: "timeline", data: { uri: "following" } },
        { type: "feed", data: { uri: feedA } },
        { type: "list", data: { uri: listA } },
      ]);
    }
    const patchStore = new PatchStore();
    const mutations = makeMutations({}, dataStore, patchStore, provider);
    return { mutations, patchStore, dataStore, resolveUpdate, server };
  }

  it("does not touch $pinnedItems until the network round-trip resolves", async () => {
    const { mutations, dataStore, resolveUpdate } = await setup();
    const before = dataStore.$pinnedItems
      .get()
      .map((it) => (it.type === "timeline" ? "following" : it.data.uri));
    const promise = mutations.setPinnedItems([listA, "following", feedA]);
    const during = dataStore.$pinnedItems
      .get()
      .map((it) => (it.type === "timeline" ? "following" : it.data.uri));
    assert.deepEqual(during, before);
    resolveUpdate();
    await promise;
    const after = dataStore.$pinnedItems
      .get()
      .map((it) => (it.type === "timeline" ? "following" : it.data.uri));
    assert.deepEqual(after, [listA, "following", feedA]);
  });

  it("sends the reordered preferences to updatePreferences", async () => {
    const { mutations, resolveUpdate, server } = await setup();
    const promise = mutations.setPinnedItems([feedA, listA, "following"]);
    resolveUpdate();
    await promise;
    const items = savedPreferences(server).obj[0].items;
    assert.deepEqual(
      items.map((it) => it.value),
      [feedA, listA, "following", feedB],
    );
  });

  it("leaves $pinnedItems untouched when updatePreferences rejects", async () => {
    const { provider, api } = await makeTestPreferencesProvider({
      preferences: [
        {
          $type: "app.bsky.actor.defs#savedFeedsPrefV2",
          items: [
            { id: "1", value: feedA, type: "feed", pinned: true },
            { id: "2", value: listA, type: "list", pinned: true },
          ],
        },
      ],
    });
    const error = new Error("network");
    api.updatePreferences = async () => {
      throw error;
    };
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$pinnedItems.set([
      { type: "feed", data: { uri: feedA } },
      { type: "list", data: { uri: listA } },
    ]);
    const patchStore = new PatchStore();
    const mutations = makeMutations({}, dataStore, patchStore, provider);
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      await assert.rejects(
        () => mutations.setPinnedItems([listA, feedA]),
        (err) => err === error,
      );
    } finally {
      console.error = originalConsoleError;
    }
    const after = dataStore.$pinnedItems.get().map((it) => it.data.uri);
    assert.deepEqual(after, [feedA, listA]);
  });
});

describe("hidePost", () => {
  const testPost = { uri: "at://did:plc:author/app.bsky.feed.post/1" };

  async function setup() {
    const { provider, server, api } = await makeTestPreferencesProvider();
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
    );
    return { mutations, patchStore, server, api };
  }

  it("should write a preference adding the post to the hidden list", async () => {
    const { mutations, server } = await setup();

    await mutations.hidePost(testPost);

    assert.deepEqual(savedPreferences(server).isPostHidden(testPost.uri), true);
  });

  it("should add an optimistic post patch and remove it on success", async () => {
    const { mutations, patchStore, api } = await setup();
    const releaseWrites = holdPreferenceWrites(api);

    const promise = mutations.hidePost(testPost);
    const patches = patchStore.$postPatches.get(testPost.uri) || [];
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "hidePost");

    releaseWrites();
    await promise;
    assert.deepEqual(
      (patchStore.$postPatches.get(testPost.uri) || []).length,
      0,
    );
  });
});

describe("updateMutedWord", () => {
  it("should call updatePreferences with the word updated", async () => {
    const { provider, server } = await makeTestPreferencesProvider({
      preferences: [
        {
          $type: "app.bsky.actor.defs#mutedWordsPref",
          items: [
            {
              id: "word-1",
              value: "old-value",
              targets: ["content"],
              actorTarget: "all",
            },
          ],
        },
      ],
    });
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      new PatchStore(),
      provider,
    );

    await mutations.updateMutedWord("word-1", {
      value: "new-value",
      targets: ["tag"],
    });

    const words = savedPreferences(server).getMutedWords();
    assert.deepEqual(words.length, 1);
    assert.deepEqual(words[0].value, "new-value");
    assert.deepEqual(words[0].targets[0], "tag");
    assert.deepEqual(words[0].actorTarget, "all");
  });
});

describe("updatePostNotificationSubscription", () => {
  const profile = {
    did: "did:plc:target",
    handle: "target.bsky.social",
    viewer: {},
  };

  it("should set viewer.activitySubscription on the profile", async () => {
    const subscription = { post: true, reply: false };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    let calledWith = null;
    const mutations = makeMutations(
      {
        putActivitySubscription: async (did, sub) => {
          calledWith = { did, sub };
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.updatePostNotificationSubscription(profile, subscription);

    assert.deepEqual(calledWith.did, profile.did);
    assert.deepEqual(calledWith.sub, subscription);
    assert.deepEqual(
      dataStore.$profiles.get(profile.did).viewer.activitySubscription,
      subscription,
    );
  });

  it("should remove the patch on failure and rethrow", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      {
        putActivitySubscription: async () => {
          throw new Error("api error");
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    let threw = false;
    try {
      await mutations.updatePostNotificationSubscription(profile, {
        post: true,
      });
    } catch (e) {
      threw = true;
    }
    assert.deepEqual(threw, true);
    assert.deepEqual(patchStore._getProfilePatches(profile.did).length, 0);
  });
});

describe("updatePostgateEmbeddingRules", () => {
  const userDid = "did:plc:me";
  const postUri = `at://${userDid}/app.bsky.feed.post/abc`;
  const basePost = {
    uri: postUri,
    cid: "cid-abc",
    author: { did: userDid, viewer: {} },
    record: { text: "hi" },
    viewer: {},
  };
  const disableRule = { $type: "app.bsky.feed.postgate#disableRule" };

  function recordNotFoundError() {
    return new ApiError({
      status: 400,
      statusText: "Bad Request",
      data: { error: "RecordNotFound" },
      headers: {},
      url: "",
    });
  }

  function setup(mockApi, { post = basePost } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set({ did: userDid, handle: "me.test" });
    dataStore.$posts.set(post.uri, post);
    return {
      mutations: makeMutations(
        mockApi,
        dataStore,
        patchStore,
        mockPreferencesProvider,
      ),
      dataStore,
      patchStore,
    };
  }

  it("creates a record when disabling quotes with no prior record", async () => {
    let putArgs = null;
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-gate" };
      },
    };
    const { mutations, dataStore } = setup(mockApi);

    await mutations.updatePostgateEmbeddingRules(basePost, [disableRule]);

    assert.deepEqual(putArgs.rkey, "abc");
    assert.deepEqual(putArgs.swapRecord, null);
    assert.deepEqual(putArgs.record.embeddingRules, [disableRule]);
    assert.deepEqual(putArgs.record.post, postUri);
    assert.deepEqual(
      dataStore.$posts.get(postUri).viewer.embeddingDisabled,
      true,
    );
  });

  it("writes rules without a disable rule but keeps embedding enabled", async () => {
    let putArgs = null;
    const futureRule = { $type: "app.bsky.feed.postgate#futureRule" };
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-gate" };
      },
    };
    const { mutations, dataStore } = setup(mockApi);

    await mutations.updatePostgateEmbeddingRules(basePost, [futureRule]);

    assert.deepEqual(putArgs.record.embeddingRules, [futureRule]);
    assert.deepEqual(
      dataStore.$posts.get(postUri).viewer.embeddingDisabled,
      false,
    );
  });

  it("skips the write when enabling quotes with no prior record", async () => {
    let putCalled = false;
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async () => {
        putCalled = true;
        return { cid: "x" };
      },
    };
    const { mutations, dataStore } = setup(mockApi);

    await mutations.updatePostgateEmbeddingRules(basePost, null);

    assert.deepEqual(putCalled, false);
    assert.deepEqual(
      dataStore.$posts.get(postUri).viewer.embeddingDisabled,
      false,
    );
  });

  it("preserves detachedEmbeddingUris and passes the prior cid as swap", async () => {
    let putArgs = null;
    const detachedEmbeddingUris = [
      "at://did:plc:other/app.bsky.feed.post/quote1",
    ];
    const mockApi = {
      getPostgateRecord: async () => ({
        cid: "cid-prior",
        value: {
          $type: "app.bsky.feed.postgate",
          post: postUri,
          embeddingRules: [disableRule],
          detachedEmbeddingUris,
        },
      }),
      putPostgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-next" };
      },
    };
    const { mutations, dataStore } = setup(mockApi, {
      post: { ...basePost, viewer: { embeddingDisabled: true } },
    });

    await mutations.updatePostgateEmbeddingRules(basePost, null);

    assert.deepEqual(putArgs.swapRecord, "cid-prior");
    assert.deepEqual(
      putArgs.record.detachedEmbeddingUris,
      detachedEmbeddingUris,
    );
    assert(!("embeddingRules" in putArgs.record));
    assert.deepEqual(
      dataStore.$posts.get(postUri).viewer.embeddingDisabled,
      false,
    );
  });

  it("removes the patch and rethrows on failure", async () => {
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async () => {
        throw new Error("network down");
      },
    };
    const { mutations, patchStore } = setup(mockApi);

    await assert.rejects(
      () => mutations.updatePostgateEmbeddingRules(basePost, [disableRule]),
      /network down/,
    );
    assert.deepEqual(patchStore.$postPatches.get(postUri) ?? [], []);
  });

  it("refuses to write for a post the user doesn't own", async () => {
    const foreignPost = {
      ...basePost,
      uri: "at://did:plc:other/app.bsky.feed.post/abc",
    };
    const { mutations } = setup({}, { post: foreignPost });
    await assert.rejects(
      () => mutations.updatePostgateEmbeddingRules(foreignPost, [disableRule]),
      /post author/,
    );
  });
});

describe("toggleQuoteDetachment", () => {
  const userDid = "did:plc:me";
  const quotedPostUri = `at://${userDid}/app.bsky.feed.post/abc`;
  const quotingPostUri = "at://did:plc:other/app.bsky.feed.post/quote1";
  const quotedViewRecord = {
    $type: "app.bsky.embed.record#viewRecord",
    uri: quotedPostUri,
    cid: "cid-abc",
    author: { did: userDid, handle: "me.test" },
    value: { text: "original" },
  };
  const detachedQuote = {
    $type: "app.bsky.embed.record#viewDetached",
    uri: quotedPostUri,
    detached: true,
  };
  const quotedPost = {
    uri: quotedPostUri,
    cid: "cid-abc",
    author: { did: userDid, handle: "me.test" },
    record: { text: "original" },
  };
  const disableRule = { $type: "app.bsky.feed.postgate#disableRule" };

  function quotingPostWith(record) {
    return {
      uri: quotingPostUri,
      cid: "cid-quote",
      author: { did: "did:plc:other", handle: "other.test", viewer: {} },
      record: { text: "look" },
      embed: { $type: "app.bsky.embed.record#view", record },
      viewer: {},
    };
  }

  function recordNotFoundError() {
    return new ApiError({
      status: 400,
      statusText: "Bad Request",
      data: { error: "RecordNotFound" },
      headers: {},
      url: "",
    });
  }

  function setup(mockApi, quotingPost) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set({ did: userDid, handle: "me.test" });
    dataStore.$posts.set(quotingPost.uri, quotingPost);
    return {
      mutations: makeMutations(
        mockApi,
        dataStore,
        patchStore,
        mockPreferencesProvider,
      ),
      dataStore,
      patchStore,
    };
  }

  it("creates a record and detaches the embed when there is no prior record", async () => {
    let putArgs = null;
    const quotingPost = quotingPostWith(quotedViewRecord);
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-gate" };
      },
    };
    const { mutations, dataStore, patchStore } = setup(mockApi, quotingPost);

    await mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, true);

    assert.deepEqual(putArgs.rkey, "abc");
    assert.deepEqual(putArgs.swapRecord, null);
    assert.deepEqual(putArgs.record.post, quotedPostUri);
    assert.deepEqual(putArgs.record.detachedEmbeddingUris, [quotingPostUri]);
    assert.deepEqual(
      dataStore.$posts.get(quotingPostUri).embed.record,
      detachedQuote,
    );
    assert.deepEqual(patchStore.$postPatches.get(quotingPostUri), []);
  });

  it("applies the detached embed optimistically before the write lands", async () => {
    const quotingPost = quotingPostWith(quotedViewRecord);
    let patchesDuringWrite = null;
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async () => {
        patchesDuringWrite = patchStore.$postPatches.get(quotingPostUri);
        return { cid: "cid-gate" };
      },
    };
    const { mutations, patchStore } = setup(mockApi, quotingPost);

    await mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, true);

    assert.deepEqual(patchesDuringWrite.length, 1);
    const patched = patchStore.applyPostPatches(
      quotingPost,
      patchesDuringWrite,
    );
    assert.deepEqual(patched.embed.record, detachedQuote);
  });

  it("merges into the prior record, preserving embeddingRules", async () => {
    let putArgs = null;
    const otherUri = "at://did:plc:third/app.bsky.feed.post/quote2";
    const quotingPost = quotingPostWith(quotedViewRecord);
    const mockApi = {
      getPostgateRecord: async () => ({
        cid: "cid-prior",
        value: {
          $type: "app.bsky.feed.postgate",
          post: quotedPostUri,
          embeddingRules: [disableRule],
          detachedEmbeddingUris: [otherUri],
        },
      }),
      putPostgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-next" };
      },
    };
    const { mutations } = setup(mockApi, quotingPost);

    await mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, true);

    assert.deepEqual(putArgs.swapRecord, "cid-prior");
    assert.deepEqual(putArgs.record.embeddingRules, [disableRule]);
    assert.deepEqual(putArgs.record.detachedEmbeddingUris, [
      otherUri,
      quotingPostUri,
    ]);
  });

  it("rejects detaching past the cap without writing", async () => {
    let putCalled = false;
    const quotingPost = quotingPostWith(quotedViewRecord);
    const fullUris = Array.from(
      { length: 50 },
      (_, i) => `at://did:plc:third/app.bsky.feed.post/q${i}`,
    );
    const mockApi = {
      getPostgateRecord: async () => ({
        cid: "cid-prior",
        value: {
          $type: "app.bsky.feed.postgate",
          post: quotedPostUri,
          detachedEmbeddingUris: fullUris,
        },
      }),
      putPostgateRecord: async () => {
        putCalled = true;
        return { cid: "x" };
      },
    };
    const { mutations, dataStore, patchStore } = setup(mockApi, quotingPost);

    await assert.rejects(
      () => mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, true),
      DetachedQuoteLimitError,
    );
    assert.deepEqual(putCalled, false);
    assert.deepEqual(patchStore.$postPatches.get(quotingPostUri), []);
    assert.deepEqual(
      dataStore.$posts.get(quotingPostUri).embed.record,
      quotedViewRecord,
    );
  });

  it("re-attaches by removing the uri and restoring the cached quote", async () => {
    let putArgs = null;
    const quotingPost = quotingPostWith(detachedQuote);
    const mockApi = {
      getPostgateRecord: async () => ({
        cid: "cid-prior",
        value: {
          $type: "app.bsky.feed.postgate",
          post: quotedPostUri,
          embeddingRules: [disableRule],
          detachedEmbeddingUris: [quotingPostUri],
        },
      }),
      putPostgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-next" };
      },
    };
    const { mutations, dataStore } = setup(mockApi, quotingPost);
    dataStore.$embeddedPosts.set(quotedPostUri, quotedPost);

    await mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, false);

    assert.deepEqual(putArgs.record.detachedEmbeddingUris, []);
    assert.deepEqual(putArgs.record.embeddingRules, [disableRule]);
    const restored = dataStore.$posts.get(quotingPostUri).embed.record;
    assert.deepEqual(restored.$type, "app.bsky.embed.record#viewRecord");
    assert.deepEqual(restored.uri, quotedPostUri);
    assert.deepEqual(restored.value, { text: "original" });
  });

  it("fetches the quoted post after re-attaching when it isn't cached", async () => {
    const quotingPost = quotingPostWith(detachedQuote);
    const mockApi = {
      getPostgateRecord: async () => ({
        cid: "cid-prior",
        value: {
          $type: "app.bsky.feed.postgate",
          post: quotedPostUri,
          detachedEmbeddingUris: [quotingPostUri],
        },
      }),
      putPostgateRecord: async () => ({ cid: "cid-next" }),
      getPost: async () => quotedPost,
    };
    const { mutations, dataStore } = setup(mockApi, quotingPost);

    await mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, false);

    const restored = dataStore.$posts.get(quotingPostUri).embed.record;
    assert.deepEqual(restored.$type, "app.bsky.embed.record#viewRecord");
    assert.deepEqual(restored.uri, quotedPostUri);
  });

  it("skips the write when re-attaching with no prior record", async () => {
    let putCalled = false;
    const quotingPost = quotingPostWith(detachedQuote);
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async () => {
        putCalled = true;
        return { cid: "x" };
      },
      getPost: async () => quotedPost,
    };
    const { mutations } = setup(mockApi, quotingPost);

    await mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, false);

    assert.deepEqual(putCalled, false);
  });

  it("removes the patch and rethrows on failure", async () => {
    const quotingPost = quotingPostWith(quotedViewRecord);
    const mockApi = {
      getPostgateRecord: async () => {
        throw recordNotFoundError();
      },
      putPostgateRecord: async () => {
        throw new Error("network down");
      },
    };
    const { mutations, dataStore, patchStore } = setup(mockApi, quotingPost);

    await assert.rejects(
      () => mutations.toggleQuoteDetachment(quotingPost, quotedPostUri, true),
      /network down/,
    );
    assert.deepEqual(patchStore.$postPatches.get(quotingPostUri), []);
    assert.deepEqual(
      dataStore.$posts.get(quotingPostUri).embed.record,
      quotedViewRecord,
    );
  });

  it("refuses to write for a quoted post the user doesn't own", async () => {
    const quotingPost = quotingPostWith(quotedViewRecord);
    const { mutations } = setup({}, quotingPost);
    await assert.rejects(
      () =>
        mutations.toggleQuoteDetachment(
          quotingPost,
          "at://did:plc:other/app.bsky.feed.post/abc",
          true,
        ),
      /quoted post's author/,
    );
  });
});

describe("updateThreadgateAllow", () => {
  const userDid = "did:plc:me";
  const postUri = `at://${userDid}/app.bsky.feed.post/abc`;
  const basePost = {
    uri: postUri,
    cid: "cid-abc",
    author: { did: userDid, viewer: {} },
    record: { text: "hi" },
  };

  function recordNotFoundError() {
    const error = new ApiError({
      status: 400,
      statusText: "Bad Request",
      data: { error: "RecordNotFound" },
      headers: {},
      url: "",
    });
    return error;
  }

  function setup(mockApi, { post = basePost } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set({ did: userDid, handle: "me.test" });
    dataStore.$posts.set(post.uri, post);
    return {
      mutations: makeMutations(
        mockApi,
        dataStore,
        patchStore,
        mockPreferencesProvider,
      ),
      dataStore,
      patchStore,
    };
  }

  it("creates a record when none exists, with a null swap", async () => {
    let putArgs = null;
    const mockApi = {
      getThreadgateRecord: async () => {
        throw recordNotFoundError();
      },
      putThreadgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-new-gate" };
      },
    };
    const { mutations, dataStore } = setup(mockApi);

    await mutations.updateThreadgateAllow(basePost, []);

    assert.deepEqual(putArgs.rkey, "abc");
    assert.deepEqual(putArgs.swapRecord, null);
    assert.deepEqual(putArgs.record.allow, []);
    assert.deepEqual(putArgs.record.post, postUri);
    const updated = dataStore.$posts.get(postUri);
    assert.deepEqual(updated.threadgate.record.allow, []);
    assert.deepEqual(updated.threadgate.cid, "cid-new-gate");
    assert.deepEqual(
      updated.threadgate.uri,
      `at://${userDid}/app.bsky.feed.threadgate/abc`,
    );
  });

  it("preserves hiddenReplies and passes the prior cid as swap", async () => {
    let putArgs = null;
    const hiddenReplies = [`at://${userDid}/app.bsky.feed.post/reply`];
    const mockApi = {
      getThreadgateRecord: async () => ({
        cid: "cid-prior",
        value: {
          $type: "app.bsky.feed.threadgate",
          post: postUri,
          allow: [],
          hiddenReplies,
          createdAt: "2024-01-01T00:00:00.000Z",
        },
      }),
      putThreadgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-next" };
      },
    };
    const { mutations } = setup(mockApi);

    const allow = [{ $type: "app.bsky.feed.threadgate#mentionRule" }];
    await mutations.updateThreadgateAllow(basePost, allow);

    assert.deepEqual(putArgs.swapRecord, "cid-prior");
    assert.deepEqual(putArgs.record.hiddenReplies, hiddenReplies);
    assert.deepEqual(putArgs.record.allow, allow);
  });

  it("deletes the allow key when editing back to everybody", async () => {
    let putArgs = null;
    const mockApi = {
      getThreadgateRecord: async () => ({
        cid: "cid-prior",
        value: {
          $type: "app.bsky.feed.threadgate",
          post: postUri,
          allow: [],
        },
      }),
      putThreadgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-next" };
      },
    };
    const { mutations, dataStore } = setup(mockApi);

    await mutations.updateThreadgateAllow(basePost, null);

    assert(!("allow" in putArgs.record));
    assert(!("allow" in dataStore.$posts.get(postUri).threadgate.record));
  });

  it("fails and reverts on a swap conflict", async () => {
    const mockApi = {
      getThreadgateRecord: async () => ({
        cid: "cid-prior",
        value: { $type: "app.bsky.feed.threadgate", post: postUri },
      }),
      putThreadgateRecord: async () => {
        throw new ApiError({
          status: 400,
          statusText: "Bad Request",
          data: { error: "InvalidSwap" },
          headers: {},
          url: "",
        });
      },
    };
    const { mutations, patchStore } = setup(mockApi);

    await assert.rejects(() => mutations.updateThreadgateAllow(basePost, []));
    assert.deepEqual(patchStore.$postPatches.get(postUri) ?? [], []);
  });

  it("applies an optimistic patch during the write and removes it after", async () => {
    let resolvePut;
    const mockApi = {
      getThreadgateRecord: async () => {
        throw recordNotFoundError();
      },
      putThreadgateRecord: () =>
        new Promise((resolve) => {
          resolvePut = () => resolve({ cid: "cid-next" });
        }),
    };
    const { mutations, dataStore, patchStore } = setup(mockApi);

    const promise = mutations.updateThreadgateAllow(basePost, []);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const patched = applyPostPatches(patchStore, dataStore.$posts.get(postUri));
    assert.deepEqual(patched.threadgate.record.allow, []);

    resolvePut();
    await promise;
    assert.deepEqual(patchStore.$postPatches.get(postUri) ?? [], []);
  });

  it("removes the patch and rethrows on failure", async () => {
    const mockApi = {
      getThreadgateRecord: async () => {
        throw recordNotFoundError();
      },
      putThreadgateRecord: async () => {
        throw new Error("network down");
      },
    };
    const { mutations, dataStore, patchStore } = setup(mockApi);

    await assert.rejects(
      () => mutations.updateThreadgateAllow(basePost, []),
      /network down/,
    );
    assert.deepEqual(patchStore.$postPatches.get(postUri) ?? [], []);
    assert.deepEqual(dataStore.$posts.get(postUri).threadgate, undefined);
  });

  it("refuses to write for a post the user doesn't own", async () => {
    const foreignPost = {
      ...basePost,
      uri: "at://did:plc:other/app.bsky.feed.post/abc",
    };
    const { mutations } = setup({}, { post: foreignPost });
    await assert.rejects(
      () => mutations.updateThreadgateAllow(foreignPost, []),
      /thread author/,
    );
  });
});

describe("createThread", () => {
  const currentUserDid = "did:plc:me";
  const newPostUri = `at://${currentUserDid}/app.bsky.feed.post/new`;

  function setup({
    replyPostThread,
    authorFeed,
    replyAuthorFeed,
    extraPosts = [],
  } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      {},
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    const fullPost = {
      uri: newPostUri,
      cid: "cid-new",
      author: { did: currentUserDid, viewer: {} },
      record: { text: "hello" },
      viewer: {},
    };
    mutations.postCreator = {
      createThread: async () => ({
        uris: [fullPost, ...extraPosts].map((post) => post.uri),
        posts: [fullPost, ...extraPosts],
      }),
    };
    if (replyPostThread) {
      dataStore.setPostThread(replyPostThread.post.uri, replyPostThread);
    }
    if (authorFeed) {
      dataStore.$authorFeeds.set(`${currentUserDid}-posts`, authorFeed);
    }
    if (replyAuthorFeed) {
      dataStore.$authorFeeds.set(`${currentUserDid}-replies`, replyAuthorFeed);
    }
    return { mutations, dataStore, fullPost };
  }

  it("should store the new post and mark priorityReply", async () => {
    const { mutations, dataStore } = setup();
    const result = await mutations.createThread({
      posts: [{ postText: "hello" }],
    });
    assert.deepEqual(result.uris, [newPostUri]);
    const stored = dataStore.$posts.get(newPostUri);
    assert.deepEqual(stored.uri, newPostUri);
    assert.deepEqual(stored.viewer.priorityReply, true);
  });

  it("should add the new post to the author posts feed when loaded", async () => {
    const { mutations, dataStore } = setup({
      authorFeed: { feed: [], cursor: "c1" },
    });
    await mutations.createThread({ posts: [{ postText: "hello" }] });
    const feed = dataStore.$authorFeeds.get(`${currentUserDid}-posts`);
    assert.deepEqual(feed.feed.length, 1);
    assert.deepEqual(feed.feed[0].post.uri, newPostUri);
    assert.deepEqual(feed.cursor, "c1");
  });

  it("should prepend the reply to the parent's post thread when present", async () => {
    const replyTo = {
      uri: "at://did:plc:other/app.bsky.feed.post/parent",
      cid: "cid-parent",
    };
    const replyRoot = replyTo;
    const replyPostThread = {
      post: replyTo,
      replies: [
        {
          $type: "app.bsky.feed.defs#threadViewPost",
          post: { uri: "at://did:plc:other/app.bsky.feed.post/existing" },
          replies: [],
        },
      ],
    };
    const { mutations, dataStore } = setup({
      replyPostThread,
      replyAuthorFeed: { feed: [], cursor: "c1" },
    });

    await mutations.createThread({
      posts: [{ postText: "hi" }],
      replyTo,
      replyRoot,
    });

    const updatedThread = dataStore.$postThreads.get(replyTo.uri);
    assert.deepEqual(updatedThread.replies.length, 2);
    assert.deepEqual(updatedThread.replies[0].post.uri, newPostUri);
    const repliesFeed = dataStore.$authorFeeds.get(`${currentUserDid}-replies`);
    assert.deepEqual(repliesFeed.feed.length, 1);
    assert.deepEqual(repliesFeed.feed[0].post.uri, newPostUri);
  });

  it("should insert the reply under a nested post in cached threads", async () => {
    const rootUri = "at://did:plc:other/app.bsky.feed.post/root";
    const nestedUri = "at://did:plc:other/app.bsky.feed.post/nested";
    const siblingUri = "at://did:plc:other/app.bsky.feed.post/sibling";
    const replyTo = { uri: nestedUri, cid: "cid-nested" };
    const rootThread = {
      $type: "app.bsky.feed.defs#threadViewPost",
      post: { uri: rootUri },
      replies: [
        {
          $type: "app.bsky.feed.defs#threadViewPost",
          post: { uri: siblingUri },
          replies: [],
        },
        {
          $type: "app.bsky.feed.defs#threadViewPost",
          post: replyTo,
          replies: [],
        },
      ],
    };
    const { mutations, dataStore } = setup({ replyPostThread: rootThread });
    const siblingNode = rootThread.replies[0];

    await mutations.createThread({
      posts: [{ postText: "hi" }],
      replyTo,
      replyRoot: { uri: rootUri, cid: "cid-root" },
    });

    const updatedThread = dataStore.$postThreads.get(rootUri);
    assert.notEqual(updatedThread, rootThread);
    assert.equal(updatedThread.replies[0], siblingNode);
    const nestedNode = updatedThread.replies[1];
    assert.deepEqual(nestedNode.replies.length, 1);
    assert.deepEqual(nestedNode.replies[0].post.uri, newPostUri);
  });

  it("should increment the reply count of the replied-to post", async () => {
    const replyTo = createPost({
      uri: "at://did:plc:other/app.bsky.feed.post/parent",
      replyCount: 3,
    });
    const { mutations, dataStore } = setup();
    dataStore.$posts.set(replyTo.uri, replyTo);

    await mutations.createThread({
      posts: [{ postText: "hi" }],
      replyTo,
      replyRoot: replyTo,
    });

    assert.deepEqual(dataStore.$posts.get(replyTo.uri).replyCount, 4);
  });

  it("should extend the OP run numbering when the OP replies to their own thread", async () => {
    const replyTo = {
      uri: `at://${currentUserDid}/app.bsky.feed.post/root`,
      cid: "cid-root",
      author: { did: currentUserDid },
      record: { text: "root" },
      replyCount: 0,
    };
    const replyPostThread = {
      $type: "app.bsky.feed.defs#threadViewPost",
      post: replyTo,
      replies: [],
    };
    const { mutations, dataStore, fullPost } = setup({ replyPostThread });
    fullPost.record.reply = {
      parent: { uri: replyTo.uri, cid: replyTo.cid },
      root: { uri: replyTo.uri, cid: replyTo.cid },
    };
    assert.equal(dataStore.$postNumbering.get(replyTo.uri), null);

    await mutations.createThread({
      posts: [{ postText: "more" }],
      replyTo,
      replyRoot: replyTo,
    });

    assert.deepEqual(dataStore.$postNumbering.get(replyTo.uri), {
      index: 1,
      count: 2,
    });
    assert.deepEqual(dataStore.$postNumbering.get(newPostUri), {
      index: 2,
      count: 2,
    });
  });

  it("should nest a multi-post reply thread under the parent's post thread", async () => {
    const replyTo = {
      uri: `at://${currentUserDid}/app.bsky.feed.post/root`,
      cid: "cid-root",
      author: { did: currentUserDid },
      record: { text: "root" },
      replyCount: 0,
    };
    const replyPostThread = {
      $type: "app.bsky.feed.defs#threadViewPost",
      post: replyTo,
      replies: [],
    };
    const secondUri = `at://${currentUserDid}/app.bsky.feed.post/second`;
    const secondPost = {
      uri: secondUri,
      cid: "cid-second",
      author: { did: currentUserDid, viewer: {} },
      record: {
        text: "second",
        reply: {
          parent: { uri: newPostUri, cid: "cid-new" },
          root: { uri: replyTo.uri, cid: replyTo.cid },
        },
      },
      viewer: {},
    };
    const { mutations, dataStore, fullPost } = setup({
      replyPostThread,
      extraPosts: [secondPost],
    });
    fullPost.record.reply = {
      parent: { uri: replyTo.uri, cid: replyTo.cid },
      root: { uri: replyTo.uri, cid: replyTo.cid },
    };

    await mutations.createThread({
      posts: [{ postText: "hello" }, { postText: "second" }],
      replyTo,
      replyRoot: replyTo,
    });

    const updatedThread = dataStore.$postThreads.get(replyTo.uri);
    assert.deepEqual(updatedThread.replies.length, 1);
    const firstNode = updatedThread.replies[0];
    assert.deepEqual(firstNode.post.uri, newPostUri);
    assert.deepEqual(firstNode.replies.length, 1);
    assert.deepEqual(firstNode.replies[0].post.uri, secondUri);
    assert.deepEqual(firstNode.replies[0].replies, []);
    assert.deepEqual(dataStore.$postNumbering.get(replyTo.uri), {
      index: 1,
      count: 3,
    });
    assert.deepEqual(dataStore.$postNumbering.get(newPostUri), {
      index: 2,
      count: 3,
    });
    assert.deepEqual(dataStore.$postNumbering.get(secondUri), {
      index: 3,
      count: 3,
    });
  });

  it("still resolves with uris when the app view fetch fails, without mutating stores", async () => {
    const { mutations, dataStore } = setup({
      authorFeed: { feed: [], cursor: "c1" },
    });
    mutations.postCreator = {
      createThread: async () => ({
        uris: [newPostUri],
        posts: null,
      }),
    };

    const result = await mutations.createThread({
      posts: [{ postText: "hello" }],
    });

    assert.deepEqual(result.uris, [newPostUri]);
    assert.deepEqual(result.posts, null);
    assert.deepEqual(dataStore.$posts.get(newPostUri), null);
    const feed = dataStore.$authorFeeds.get(`${currentUserDid}-posts`);
    assert.deepEqual(feed.feed.length, 0);
  });
});

describe("deletePost", () => {
  it("should call api.deletePost and replace the stored post with a not-found post", async () => {
    const post = {
      uri: "at://did:plc:me/app.bsky.feed.post/abc",
      cid: "cid-abc",
      record: { text: "hi" },
    };
    let apiCalledWith = null;
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$posts.set(post.uri, post);
    const mutations = makeMutations(
      {
        deletePost: async (passed) => {
          apiCalledWith = passed;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.deletePost(post);

    assert.deepEqual(apiCalledWith, post);
    const stored = dataStore.$posts.get(post.uri);
    assert.deepEqual(stored.uri, post.uri);
    assert.deepEqual(stored.$type, "app.bsky.feed.defs#notFoundPost");
  });

  it("should decrement the parent's reply count when deleting a reply", async () => {
    const parent = createPost({
      uri: "at://did:plc:other/app.bsky.feed.post/parent",
      replyCount: 2,
    });
    const reply = createPost({
      uri: "at://did:plc:me/app.bsky.feed.post/reply",
      reply: {
        parent: { uri: parent.uri, cid: parent.cid },
        root: { uri: parent.uri, cid: parent.cid },
      },
    });
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$posts.set(parent.uri, parent);
    dataStore.$posts.set(reply.uri, reply);
    const mutations = makeMutations(
      { deletePost: async () => {} },
      dataStore,
      new PatchStore(),
      { requirePreferences: () => Preferences.createLoggedOutPreferences() },
    );

    await mutations.deletePost(reply);

    assert.deepEqual(dataStore.$posts.get(parent.uri).replyCount, 1);
  });
});

describe("createMessage", () => {
  const convoId = "convo-1";
  const sentMessage = {
    id: "msg-1",
    text: "hello",
    sender: { did: "did:plc:me" },
  };

  function setup({ convoMessages, convo } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    if (convoMessages) {
      dataStore.$convoMessages.set(convoId, convoMessages);
    }
    if (convo) {
      dataStore.$convos.set(convoId, convo);
    }
    const mutations = makeMutations(
      { sendMessage: async () => sentMessage },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore };
  }

  it("should store the new message and return it", async () => {
    const { mutations, dataStore } = setup();
    const result = await mutations.createMessage(convoId, { text: "hello" });
    assert.deepEqual(result, sentMessage);
    assert.deepEqual(dataStore.$messages.get(sentMessage.id), sentMessage);
  });

  it("should prepend the message to the cached convo messages", async () => {
    const existingMessage = { id: "msg-old", text: "earlier" };
    const { mutations, dataStore } = setup({
      convoMessages: { messages: [existingMessage], cursor: "c1" },
    });
    await mutations.createMessage(convoId, { text: "hello" });
    const stored = dataStore.$convoMessages.get(convoId);
    assert.deepEqual(stored.messages.length, 2);
    assert.deepEqual(stored.messages[0].id, sentMessage.id);
    assert.deepEqual(stored.messages[1].id, existingMessage.id);
    assert.deepEqual(stored.cursor, "c1");
  });

  it("should not add the message again if polling already ingested it", async () => {
    const existingMessage = { id: "msg-old", text: "earlier" };
    const { mutations, dataStore } = setup({
      convoMessages: { messages: [sentMessage, existingMessage], cursor: "c1" },
    });
    await mutations.createMessage(convoId, { text: "hello" });
    const stored = dataStore.$convoMessages.get(convoId);
    assert.deepEqual(
      stored.messages.map((message) => message.id),
      [sentMessage.id, existingMessage.id],
    );
  });

  it("should update the convo's lastMessage", async () => {
    const convo = { id: convoId, unreadCount: 0 };
    const { mutations, dataStore } = setup({ convo });
    await mutations.createMessage(convoId, { text: "hello" });
    const stored = dataStore.$convos.get(convoId);
    assert.deepEqual(stored.lastMessage.id, sentMessage.id);
    assert.deepEqual(
      stored.lastMessage.$type,
      "chat.bsky.convo.defs#messageView",
    );
  });

  it("should pass replyTo to the api", async () => {
    let apiCalledWith = null;
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      {
        sendMessage: async (id, body) => {
          apiCalledWith = body;
          return sentMessage;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    await mutations.createMessage(convoId, {
      text: "hello",
      replyTo: { messageId: "msg-target" },
    });
    assert.deepEqual(apiCalledWith.replyTo.messageId, "msg-target");
  });

  it("should pass embed to the api", async () => {
    let apiCalledWith = null;
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      {
        sendMessage: async (id, body) => {
          apiCalledWith = body;
          return sentMessage;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    const embed = {
      $type: "app.bsky.embed.record",
      record: { uri: "at://did:plc:abc/app.bsky.feed.post/3abc", cid: "cid1" },
    };
    await mutations.createMessage(convoId, { text: "hello", embed });
    assert.deepEqual(apiCalledWith.embed, embed);
  });

  it("should propagate the raw error on send failure", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      {
        sendMessage: async () => {
          throw new Error("block between recipient and sender");
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    let caught = null;
    try {
      await mutations.createMessage(convoId, { text: "hello" });
    } catch (error) {
      caught = error;
    }
    assert.deepEqual(caught?.message, "block between recipient and sender");
  });
});

describe("acceptConvo", () => {
  const convo = { id: "convo-1", status: "request" };

  function setup({ convoList, convoRequestList } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    if (convoList) {
      dataStore.$convoList.set({ convos: convoList, cursor: "list-cursor" });
    }
    if (convoRequestList) {
      dataStore.$convoRequestList.set({
        convos: convoRequestList,
        cursor: "request-cursor",
      });
    }
    let acceptCalledWith = null;
    const mutations = makeMutations(
      {
        acceptConvo: async (id) => {
          acceptCalledWith = id;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, getAcceptArg: () => acceptCalledWith };
  }

  it("should set the convo status to accepted in the store", async () => {
    const { mutations, dataStore, getAcceptArg } = setup();
    const result = await mutations.acceptConvo(convo);
    assert.deepEqual(getAcceptArg(), convo.id);
    assert.deepEqual(result.status, "accepted");
    assert.deepEqual(dataStore.$convos.get(convo.id).status, "accepted");
  });

  it("should update the matching convo in the convo list", async () => {
    const otherConvo = { id: "convo-2", status: "accepted" };
    const { mutations, dataStore } = setup({
      convoList: [convo, otherConvo],
    });
    await mutations.acceptConvo(convo);
    const list = dataStore.$convoList.get();
    assert.deepEqual(list.convos.length, 2);
    assert.deepEqual(
      list.convos.find((c) => c.id === convo.id).status,
      "accepted",
    );
    assert.deepEqual(
      list.convos.find((c) => c.id === otherConvo.id).status,
      "accepted",
    );
    assert.deepEqual(list.cursor, "list-cursor");
  });

  it("should remove the convo from the request list", async () => {
    const otherRequest = { id: "convo-3", status: "request" };
    const { mutations, dataStore } = setup({
      convoRequestList: [convo, otherRequest],
    });
    await mutations.acceptConvo(convo);
    const requestList = dataStore.$convoRequestList.get();
    assert.deepEqual(requestList.convos.length, 1);
    assert.deepEqual(requestList.convos[0].id, otherRequest.id);
    assert.deepEqual(requestList.cursor, "request-cursor");
  });

  it("should add the convo to the convo list when not already present", async () => {
    const otherConvo = { id: "convo-2", status: "accepted" };
    const { mutations, dataStore } = setup({
      convoList: [otherConvo],
    });
    await mutations.acceptConvo(convo);
    const list = dataStore.$convoList.get();
    assert.deepEqual(list.convos.length, 2);
    assert.deepEqual(
      list.convos.find((c) => c.id === convo.id).status,
      "accepted",
    );
  });
});

describe("createGroupChat", () => {
  function setup({ convoList, apiFailure } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    if (convoList) {
      dataStore.$convoList.set({ convos: convoList, cursor: "list-cursor" });
    }
    const groupConvo = {
      id: "convo-group-1",
      status: "accepted",
      kind: { $type: "chat.bsky.convo.defs#groupConvo", name: "Trip" },
    };
    const calls = [];
    const mutations = makeMutations(
      {
        createGroupChat: async (name, memberDids, options) => {
          calls.push({ name, memberDids, options });
          if (apiFailure) throw apiFailure;
          return { convo: groupConvo };
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, calls, groupConvo };
  }

  it("should call the api and return the created convo", async () => {
    const { mutations, calls, groupConvo } = setup();
    const result = await mutations.createGroupChat("Trip", [
      "did:plc:alice",
      "did:plc:bob",
    ]);
    assert.deepEqual(calls.length, 1);
    assert.deepEqual(calls[0].name, "Trip");
    assert.deepEqual(calls[0].memberDids, ["did:plc:alice", "did:plc:bob"]);
    assert.deepEqual(result, groupConvo);
  });

  it("should save the convo and add it to the convo list", async () => {
    const otherConvo = { id: "convo-2", status: "accepted" };
    const { mutations, dataStore, groupConvo } = setup({
      convoList: [otherConvo],
    });
    await mutations.createGroupChat("Trip", ["did:plc:alice"]);
    assert.deepEqual(dataStore.$convos.get(groupConvo.id), groupConvo);
    const list = dataStore.$convoList.get();
    assert.deepEqual(
      list.convos.map((convo) => convo.id),
      [groupConvo.id, otherConvo.id],
    );
    assert.deepEqual(list.cursor, "list-cursor");
  });

  it("should rethrow api failures without touching the store", async () => {
    const failure = new Error("BlockedActor");
    const { mutations, dataStore } = setup({
      convoList: [],
      apiFailure: failure,
    });
    await assert.rejects(
      () => mutations.createGroupChat("Trip", ["did:plc:alice"]),
      failure,
    );
    assert.deepEqual(dataStore.$convoList.get().convos, []);
  });
});

describe("rejectConvo", () => {
  const convo = { id: "convo-1", status: "request" };

  it("should clear the convo, call api.leaveConvo, and remove it from the request list only", async () => {
    const otherAccepted = { id: "convo-2", status: "accepted" };
    const otherRequest = { id: "convo-3", status: "request" };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convo.id, convo);
    dataStore.$convoList.set({
      convos: [otherAccepted],
      cursor: "list-cursor",
    });
    dataStore.$convoRequestList.set({
      convos: [convo, otherRequest],
      cursor: "request-cursor",
    });
    let leaveCalledWith = null;
    const mutations = makeMutations(
      {
        leaveConvo: async (id) => {
          leaveCalledWith = id;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.rejectConvo(convo);

    assert.deepEqual(leaveCalledWith, convo.id);
    assert.deepEqual(dataStore.$convos.get(convo.id), null);
    const requestList = dataStore.$convoRequestList.get();
    assert.deepEqual(requestList.convos.length, 1);
    assert.deepEqual(requestList.convos[0].id, otherRequest.id);
    assert.deepEqual(requestList.cursor, "request-cursor");
    // Accepted list must not be touched by rejectConvo.
    const acceptedList = dataStore.$convoList.get();
    assert.deepEqual(acceptedList.convos.length, 1);
    assert.deepEqual(acceptedList.convos[0].id, otherAccepted.id);
    assert.deepEqual(acceptedList.cursor, "list-cursor");
  });
});

describe("leaveConvo", () => {
  const convo = { id: "convo-1", status: "accepted" };

  it("should clear the convo, call api.leaveConvo, and remove it from the accepted list only", async () => {
    const otherAccepted = { id: "convo-2", status: "accepted" };
    const otherRequest = { id: "convo-3", status: "request" };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convo.id, convo);
    dataStore.$convoList.set({
      convos: [convo, otherAccepted],
      cursor: "list-cursor",
    });
    dataStore.$convoRequestList.set({
      convos: [otherRequest],
      cursor: "request-cursor",
    });
    let leaveCalledWith = null;
    const mutations = makeMutations(
      {
        leaveConvo: async (id) => {
          leaveCalledWith = id;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.leaveConvo(convo);

    assert.deepEqual(leaveCalledWith, convo.id);
    assert.deepEqual(dataStore.$convos.get(convo.id), null);
    const acceptedList = dataStore.$convoList.get();
    assert.deepEqual(acceptedList.convos.length, 1);
    assert.deepEqual(acceptedList.convos[0].id, otherAccepted.id);
    assert.deepEqual(acceptedList.cursor, "list-cursor");
    // Request list must not be touched by leaveConvo.
    const requestList = dataStore.$convoRequestList.get();
    assert.deepEqual(requestList.convos.length, 1);
    assert.deepEqual(requestList.convos[0].id, otherRequest.id);
    assert.deepEqual(requestList.cursor, "request-cursor");
  });

  it("should leave the store unchanged when api.leaveConvo throws", async () => {
    const otherAccepted = { id: "convo-2", status: "accepted" };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convo.id, convo);
    dataStore.$convoList.set({
      convos: [convo, otherAccepted],
      cursor: "list-cursor",
    });
    const mutations = makeMutations(
      {
        leaveConvo: async () => {
          throw new Error("boom");
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await assert.rejects(() => mutations.leaveConvo(convo));

    assert.deepEqual(dataStore.$convos.get(convo.id), convo);
    const acceptedList = dataStore.$convoList.get();
    assert.deepEqual(acceptedList.convos.length, 2);
    assert.deepEqual(acceptedList.convos[0].id, convo.id);
  });
});

describe("setConvoMuted", () => {
  const convo = { id: "convo-1", muted: false };

  it("should optimistically patch, then write to dataStore and clear the patch on success", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convo.id, convo);
    let muteCalledWith = null;
    let patchDuringApi = null;
    const mutations = makeMutations(
      {
        muteConvo: async (id) => {
          muteCalledWith = id;
          patchDuringApi = applyConvoPatches(
            patchStore,
            dataStore.$convos.get(convo.id),
          );
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.setConvoMuted(convo, true);

    assert.deepEqual(muteCalledWith, convo.id);
    // While the API call was in flight the patched view was already muted.
    assert.deepEqual(patchDuringApi.muted, true);
    // On success the dataStore is updated and the patch is cleared.
    assert.deepEqual(dataStore.$convos.get(convo.id).muted, true);
    assert.deepEqual(patchStore.$convoPatches.get(convo.id), []);
  });

  it("should call api.unmuteConvo when muted=false", async () => {
    const mutedConvo = { id: "convo-1", muted: true };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(mutedConvo.id, mutedConvo);
    let unmuteCalledWith = null;
    const mutations = makeMutations(
      {
        unmuteConvo: async (id) => {
          unmuteCalledWith = id;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.setConvoMuted(mutedConvo, false);

    assert.deepEqual(unmuteCalledWith, mutedConvo.id);
    assert.deepEqual(dataStore.$convos.get(mutedConvo.id).muted, false);
  });

  it("should revert the optimistic patch and leave the dataStore unchanged when the api throws", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convo.id, convo);
    const mutations = makeMutations(
      {
        muteConvo: async () => {
          throw new Error("boom");
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await assert.rejects(() => mutations.setConvoMuted(convo, true));

    assert.deepEqual(dataStore.$convos.get(convo.id).muted, false);
    assert.deepEqual(patchStore.$convoPatches.get(convo.id), []);
    assert.deepEqual(
      applyConvoPatches(patchStore, dataStore.$convos.get(convo.id)).muted,
      false,
    );
  });

  it("should not write to dataStore if the underlying convo was cleared during the api call", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convo.id, convo);
    const mutations = makeMutations(
      {
        muteConvo: async () => {
          dataStore.$convos.set(convo.id, null);
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.setConvoMuted(convo, true);

    assert.deepEqual(dataStore.$convos.get(convo.id), null);
    assert.deepEqual(patchStore.$convoPatches.get(convo.id), []);
  });
});

describe("markConvoAsRead", () => {
  it("should call api.markConvoAsRead and zero the unread count", async () => {
    const convoId = "convo-1";
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convoId, { id: convoId, unreadCount: 4 });
    let calledWith = null;
    const mutations = makeMutations(
      {
        markConvoAsRead: async (id) => {
          calledWith = id;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.markConvoAsRead(convoId);

    assert.deepEqual(calledWith, convoId);
    assert.deepEqual(dataStore.$convos.get(convoId).unreadCount, 0);
  });

  it("should not throw when the convo is not cached", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      { markConvoAsRead: async () => {} },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    await mutations.markConvoAsRead("missing");
    // SignalMap returns null for uninitialized keys (was `undefined` pre-refactor).
    assert.deepEqual(dataStore.$convos.get("missing"), null);
  });

  it("should call the api even when the cached convo has no unread messages", async () => {
    const convoId = "convo-read";
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$convos.set(convoId, { id: convoId, unreadCount: 0 });
    let callCount = 0;
    const mutations = makeMutations(
      {
        markConvoAsRead: async () => {
          callCount++;
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.markConvoAsRead(convoId);

    assert.deepEqual(callCount, 1);
  });
});

describe("addMessageReaction", () => {
  const convoId = "convo-1";
  const messageId = "msg-1";
  const currentUserDid = "did:plc:me";
  const emoji = "👍";
  const updatedMessage = {
    id: messageId,
    reactions: [{ value: emoji, sender: { did: currentUserDid } }],
  };

  function setup({ convo } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set({ did: currentUserDid, handle: "me.test" });
    if (convo) {
      dataStore.$convos.set(convoId, convo);
    }
    const mutations = makeMutations(
      { addMessageReaction: async () => updatedMessage },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, patchStore };
  }

  it("should add an optimistic patch with the reaction", () => {
    const { mutations, patchStore } = setup();
    mutations.addMessageReaction(convoId, messageId, emoji);
    const patches = patchStore._getMessagePatches(messageId);
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "addReaction");
    assert.deepEqual(patches[0].body.reaction.value, emoji);
    assert.deepEqual(patches[0].body.reaction.sender.did, currentUserDid);
  });

  it("should store the returned message and clear the patch on success", async () => {
    const { mutations, dataStore, patchStore } = setup();
    await mutations.addMessageReaction(convoId, messageId, emoji);
    assert.deepEqual(dataStore.$messages.get(messageId), updatedMessage);
    assert.deepEqual(patchStore._getMessagePatches(messageId).length, 0);
  });

  it("should update the convo's lastReaction when the convo is cached", async () => {
    const { mutations, dataStore } = setup({
      convo: { id: convoId, unreadCount: 0 },
    });
    await mutations.addMessageReaction(convoId, messageId, emoji);
    const convo = dataStore.$convos.get(convoId);
    assert.deepEqual(
      convo.lastReaction.$type,
      "chat.bsky.convo.defs#messageAndReactionView",
    );
    assert.deepEqual(convo.lastReaction.message.id, messageId);
    assert.deepEqual(convo.lastReaction.reaction.value, emoji);
  });
});

describe("removeMessageReaction", () => {
  const convoId = "convo-1";
  const messageId = "msg-1";
  const currentUserDid = "did:plc:me";
  const emoji = "👍";
  const updatedMessage = { id: messageId, reactions: [] };

  function setup({ convo } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$currentUser.set({ did: currentUserDid, handle: "me.test" });
    if (convo) {
      dataStore.$convos.set(convoId, convo);
    }
    const mutations = makeMutations(
      { removeMessageReaction: async () => updatedMessage },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    return { mutations, dataStore, patchStore };
  }

  it("should add an optimistic removeReaction patch", () => {
    const { mutations, patchStore } = setup();
    mutations.removeMessageReaction(convoId, messageId, emoji);
    const patches = patchStore._getMessagePatches(messageId);
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "removeReaction");
    assert.deepEqual(patches[0].body.value, emoji);
    assert.deepEqual(patches[0].body.currentUserDid, currentUserDid);
  });

  it("should store the returned message and clear the patch on success", async () => {
    const { mutations, dataStore, patchStore } = setup();
    await mutations.removeMessageReaction(convoId, messageId, emoji);
    assert.deepEqual(dataStore.$messages.get(messageId), updatedMessage);
    assert.deepEqual(patchStore._getMessagePatches(messageId).length, 0);
  });

  it("should clear the convo's lastReaction when the convo is cached", async () => {
    const { mutations, dataStore } = setup({
      convo: {
        id: convoId,
        lastReaction: { existing: true },
      },
    });
    await mutations.removeMessageReaction(convoId, messageId, emoji);
    assert.deepEqual(dataStore.$convos.get(convoId).lastReaction, null);
  });
});

describe("sendShowLessInteraction", () => {
  const postURI = "at://did:plc:author/app.bsky.feed.post/1";
  const feedUri = "at://did:plc:feedgen/app.bsky.feed.generator/cool";
  const feedContext = "ctx";
  const feedProxyUrl = "https://feed.example/xrpc";

  it("should append the interaction to the dataStore (empty list branch)", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    let sendArgs = null;
    const mutations = makeMutations(
      {
        sendInteractions: async (interactions, proxy) => {
          sendArgs = { interactions, proxy };
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.sendShowLessInteraction(
      postURI,
      feedUri,
      feedContext,
      feedProxyUrl,
    );

    const stored = dataStore.$showLessInteractions.get(feedUri);
    assert.deepEqual(stored.length, 1);
    assert.deepEqual(stored[0].item, postURI);
    assert.deepEqual(stored[0].event, "app.bsky.feed.defs#requestLess");
    assert.deepEqual(stored[0].feedContext, feedContext);
    assert.deepEqual(sendArgs.interactions.length, 1);
    assert.deepEqual(sendArgs.interactions[0].item, postURI);
    assert.deepEqual(sendArgs.proxy, feedProxyUrl);
  });

  it("should append to an existing list (non-empty branch)", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$showLessInteractions.set(feedUri, [
      { item: "existing", event: "x" },
    ]);
    const mutations = makeMutations(
      { sendInteractions: async () => {} },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.sendShowLessInteraction(
      postURI,
      feedUri,
      feedContext,
      feedProxyUrl,
    );

    const stored = dataStore.$showLessInteractions.get(feedUri);
    assert.deepEqual(stored.length, 2);
    assert.deepEqual(stored[1].item, postURI);
  });

  it("should key stored interactions by feed", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      { sendInteractions: async () => {} },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    const otherFeedUri = "at://did:plc:feedgen/app.bsky.feed.generator/other";

    await mutations.sendShowLessInteraction(
      postURI,
      feedUri,
      feedContext,
      feedProxyUrl,
    );

    assert.deepEqual(dataStore.$showLessInteractions.get(feedUri).length, 1);
    assert.deepEqual(dataStore.$showLessInteractions.get(otherFeedUri), null);
  });

  it("should omit feedContext when null but keep an empty string", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const sentInteractions = [];
    const mutations = makeMutations(
      {
        sendInteractions: async (interactions) => {
          sentInteractions.push(...interactions);
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.sendShowLessInteraction(
      postURI,
      feedUri,
      null,
      feedProxyUrl,
    );
    await mutations.sendShowLessInteraction(postURI, feedUri, "", feedProxyUrl);

    assert.deepEqual(sentInteractions, [
      { item: postURI, event: "app.bsky.feed.defs#requestLess" },
      {
        item: postURI,
        event: "app.bsky.feed.defs#requestLess",
        feedContext: "",
      },
    ]);
  });

  it("should store but not send when there is no feed proxy url", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const sentInteractions = [];
    const mutations = makeMutations(
      {
        sendInteractions: async (interactions) => {
          sentInteractions.push(...interactions);
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.sendShowLessInteraction(postURI, feedUri, null, null);

    assert.deepEqual(sentInteractions, []);
    assert.deepEqual(dataStore.$showLessInteractions.get(feedUri).length, 1);
  });
});

describe("sendShowMoreInteraction", () => {
  const postURI = "at://did:plc:author/app.bsky.feed.post/1";
  const feedUri = "at://did:plc:feedgen/app.bsky.feed.generator/cool";
  const feedContext = "ctx";
  const feedProxyUrl = "https://feed.example/xrpc";

  it("should append the interaction to the dataStore (empty list branch)", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    let sendArgs = null;
    const mutations = makeMutations(
      {
        sendInteractions: async (interactions, proxy) => {
          sendArgs = { interactions, proxy };
        },
      },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.sendShowMoreInteraction(
      postURI,
      feedUri,
      feedContext,
      feedProxyUrl,
    );

    const stored = dataStore.$showMoreInteractions.get(feedUri);
    assert.deepEqual(stored.length, 1);
    assert.deepEqual(stored[0].item, postURI);
    assert.deepEqual(stored[0].event, "app.bsky.feed.defs#requestMore");
    assert.deepEqual(stored[0].feedContext, feedContext);
    assert.deepEqual(sendArgs.interactions[0].item, postURI);
    assert.deepEqual(sendArgs.proxy, feedProxyUrl);
  });

  it("should append to an existing list (non-empty branch)", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$showMoreInteractions.set(feedUri, [
      { item: "existing", event: "x" },
    ]);
    const mutations = makeMutations(
      { sendInteractions: async () => {} },
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.sendShowMoreInteraction(
      postURI,
      feedUri,
      feedContext,
      feedProxyUrl,
    );

    const stored = dataStore.$showMoreInteractions.get(feedUri);
    assert.deepEqual(stored.length, 2);
    assert.deepEqual(stored[1].item, postURI);
  });
});

describe("pinList", () => {
  const listUri = "at://did:test/app.bsky.graph.list/abc";

  async function setup() {
    const { provider, server, api } = await makeTestPreferencesProvider({
      preferences: [
        { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
      ],
    });
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mutations = makeMutations({}, dataStore, patchStore, provider);
    return { mutations, dataStore, patchStore, server, api };
  }

  it("should add optimistic patch with entryType 'list'", async () => {
    const { mutations, patchStore, api } = await setup();
    holdPreferenceWrites(api);

    mutations.pinList(listUri);

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "pinFeed");
    assert.deepEqual(patches[0].body.feedUri, listUri);
    assert.deepEqual(patches[0].body.entryType, "list");
  });

  it("should save the list as a pinned 'list' entry", async () => {
    const { mutations, server } = await setup();

    await mutations.pinList(listUri);

    const pinned = savedPreferences(server).getPinnedFeeds();
    assert.deepEqual(pinned.length, 1);
    assert.deepEqual(pinned[0].value, listUri);
    assert.deepEqual(pinned[0].type, "list");
  });

  it("should append the list to loaded pinned items", async () => {
    const { mutations, dataStore } = await setup();
    const list = createList({
      uri: listUri,
      name: "Cool list",
      creatorHandle: "list.test",
    });
    dataStore.setLists([list]);
    dataStore.setPinnedItems([]);

    await mutations.pinList(listUri);

    assert.deepEqual(dataStore.$pinnedItems.get(), [
      { type: "list", data: list },
    ]);
  });

  it("should remove patch after successful update", async () => {
    const { mutations, patchStore } = await setup();

    await mutations.pinList(listUri);

    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });

  it("should remove patch even on error", async () => {
    const { mutations, patchStore, api } = await setup();
    api.updatePreferences = async () => {
      throw new Error("API error");
    };

    let errorThrown = false;
    try {
      await mutations.pinList(listUri);
    } catch (e) {
      errorThrown = true;
    }

    assert.deepEqual(errorThrown, true);
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });
});

describe("pinFeed entryType", () => {
  it("should add optimistic patch with entryType 'feed'", async () => {
    const feedUri = "at://did:test/app.bsky.feed.generator/xyz";
    const { provider, api } = await makeTestPreferencesProvider({
      preferences: [
        { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] },
      ],
    });
    holdPreferenceWrites(api);
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
    );

    mutations.pinFeed(feedUri);

    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.entryType, "feed");
  });
});

describe("unpinList", () => {
  const listUri = "at://did:test/app.bsky.graph.list/abc";

  async function setup() {
    const { provider, server, api } = await makeTestPreferencesProvider({
      preferences: [
        {
          $type: "app.bsky.actor.defs#savedFeedsPrefV2",
          items: [{ id: "1", value: listUri, type: "list", pinned: true }],
        },
      ],
    });
    const patchStore = new PatchStore();
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      patchStore,
      provider,
    );
    return { mutations, patchStore, server, api };
  }

  it("should save the list as unpinned", async () => {
    const { mutations, server } = await setup();

    await mutations.unpinList(listUri);

    assert.deepEqual(savedPreferences(server).isFeedPinned(listUri), false);
  });

  it("should add and remove an unpinFeed patch", async () => {
    const { mutations, patchStore, api } = await setup();
    const releaseWrites = holdPreferenceWrites(api);

    const promise = mutations.unpinList(listUri);
    const patches = patchStore.$preferencePatches.get();
    assert.deepEqual(patches.length, 1);
    assert.deepEqual(patches[0].body.type, "unpinFeed");
    assert.deepEqual(patches[0].body.feedUri, listUri);

    releaseWrites();
    await promise;
    assert.deepEqual(patchStore.$preferencePatches.get().length, 0);
  });
});

describe("addProfileToList", () => {
  const testProfile = {
    did: "did:test:profile",
    handle: "test.user",
  };
  const testList = {
    uri: "at://did:test:owner/app.bsky.graph.list/abc",
    name: "Test List",
  };

  it("should add the membership after the API call succeeds", async () => {
    const mockApi = {
      createListItemRecord: async () => ({ uri: "listitem-real-uri" }),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    dataStore.$listsWithMembershipByActor.set(testProfile.did, {
      listsWithMembership: [{ list: testList }],
      cursor: null,
    });

    await mutations.addProfileToList(testProfile, testList);

    const entry = dataStore.$listsWithMembershipByActor.get(testProfile.did);
    assert.deepEqual(entry.listsWithMembership.length, 1);
    assert.deepEqual(
      entry.listsWithMembership[0].listItem.uri,
      "listitem-real-uri",
    );
    assert.deepEqual(
      entry.listsWithMembership[0].listItem.subject,
      testProfile.did,
    );
  });

  it("should leave the membership map untouched when no entry is cached for the actor", async () => {
    const mockApi = {
      createListItemRecord: async () => ({ uri: "listitem-real-uri" }),
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.addProfileToList(testProfile, testList);

    assert.deepEqual(
      dataStore.$listsWithMembershipByActor.get(testProfile.did) ?? null,
      null,
    );
  });

  it("should prepend the profile to a cached list-members entry when present", async () => {
    const mockApi = {
      createListItemRecord: async () => ({ uri: "listitem-real-uri" }),
    };
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$listMembers.set(testList.uri, {
      items: [
        {
          uri: "listitem-other-uri",
          subject: { did: "did:test:other", handle: "other.user" },
        },
      ],
      cursor: null,
    });
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.addProfileToList(testProfile, testList);

    const cached = dataStore.$listMembers.get(testList.uri);
    assert.deepEqual(cached.items.length, 2);
    assert.deepEqual(cached.items[0].uri, "listitem-real-uri");
    assert.deepEqual(cached.items[0].subject.did, testProfile.did);
  });

  it("should not touch state when the API call fails", async () => {
    const mockApi = {
      createListItemRecord: async () => {
        throw new Error("nope");
      },
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    let caught = null;
    try {
      await mutations.addProfileToList(testProfile, testList);
    } catch (error) {
      caught = error;
    }
    assert.deepEqual(caught.message, "nope");
    assert.deepEqual(
      dataStore.$listsWithMembershipByActor.get(testProfile.did) ?? null,
      null,
    );
  });
});

describe("removeProfileFromList", () => {
  const testProfile = {
    did: "did:test:profile",
    handle: "test.user",
  };
  const testList = {
    uri: "at://did:test:owner/app.bsky.graph.list/abc",
    name: "Test List",
  };
  const membershipUri = "at://did:test:viewer/app.bsky.graph.listitem/xyz";

  it("should remove the membership after the API call succeeds", async () => {
    const mockApi = {
      deleteListItemRecord: async () => {},
    };
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$listsWithMembershipByActor.set(testProfile.did, {
      listsWithMembership: [
        {
          list: testList,
          listItem: { uri: membershipUri, subject: testProfile.did },
        },
      ],
      cursor: null,
    });
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.removeProfileFromList(testProfile, testList, membershipUri);

    const entry = dataStore.$listsWithMembershipByActor.get(testProfile.did);
    assert.deepEqual(entry.listsWithMembership[0].listItem ?? null, null);
  });

  it("should leave the membership map untouched when no entry is cached for the actor", async () => {
    const mockApi = {
      deleteListItemRecord: async () => {},
    };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.removeProfileFromList(testProfile, testList, membershipUri);

    assert.deepEqual(
      dataStore.$listsWithMembershipByActor.get(testProfile.did) ?? null,
      null,
    );
  });

  it("should remove the profile from a cached list-members entry", async () => {
    const mockApi = {
      deleteListItemRecord: async () => {},
    };
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$listsWithMembershipByActor.set(testProfile.did, {
      listsWithMembership: [
        {
          list: testList,
          listItem: { uri: membershipUri, subject: testProfile.did },
        },
      ],
      cursor: null,
    });
    dataStore.$listMembers.set(testList.uri, {
      items: [
        {
          uri: membershipUri,
          subject: { did: testProfile.did, handle: testProfile.handle },
        },
        {
          uri: "listitem-other-uri",
          subject: { did: "did:test:other", handle: "other.user" },
        },
      ],
      cursor: null,
    });
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    await mutations.removeProfileFromList(testProfile, testList, membershipUri);

    const cached = dataStore.$listMembers.get(testList.uri);
    assert.deepEqual(cached.items.length, 1);
    assert.deepEqual(cached.items[0].subject.did, "did:test:other");
  });

  it("should leave state unchanged when the API call fails", async () => {
    const mockApi = {
      deleteListItemRecord: async () => {
        throw new Error("boom");
      },
    };
    const dataStore = new DataStore(createSessionState(null));
    const initialListItem = { uri: membershipUri, subject: testProfile.did };
    dataStore.$listsWithMembershipByActor.set(testProfile.did, {
      listsWithMembership: [{ list: testList, listItem: initialListItem }],
      cursor: null,
    });
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );

    let caught = null;
    try {
      await mutations.removeProfileFromList(
        testProfile,
        testList,
        membershipUri,
      );
    } catch (error) {
      caught = error;
    }
    assert.deepEqual(caught.message, "boom");
    const entry = dataStore.$listsWithMembershipByActor.get(testProfile.did);
    assert.deepEqual(entry.listsWithMembership.length, 1);
    assert.deepEqual(entry.listsWithMembership[0].listItem.uri, membershipUri);
  });
});

describe("starter pack membership", () => {
  const testProfile = {
    did: "did:test:profile",
    handle: "test.user",
  };
  const listUri = "at://did:test:viewer/app.bsky.graph.list/pack";
  const starterPack = {
    uri: "at://did:test:viewer/app.bsky.graph.starterpack/pack",
    record: { name: "Test Pack", list: listUri },
    creator: { did: "did:test:viewer", handle: "viewer.test" },
    listItemCount: 1,
  };
  const membershipUri = "at://did:test:viewer/app.bsky.graph.listitem/xyz";
  const otherMember = {
    uri: "listitem-other-uri",
    subject: { did: "did:test:other", handle: "other.user" },
  };

  let dataStore;
  let api;
  let mutations;

  beforeEach(() => {
    dataStore = new DataStore(createSessionState(null));
    api = {
      createListItemRecord: mock.fn(async () => ({ uri: membershipUri })),
      deleteListItemRecord: mock.fn(async () => {}),
    };
    mutations = makeMutations(api, dataStore, new PatchStore(), {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    });
  });

  it("adds the profile to the starter pack's list and updates cached state", async () => {
    dataStore.$starterPacksWithMembershipByActor.set(testProfile.did, {
      starterPacksWithMembership: [{ starterPack }],
      cursor: null,
    });
    dataStore.$listMembers.set(listUri, { items: [otherMember], cursor: null });
    dataStore.$starterPacks.set(starterPack.uri, starterPack);
    dataStore.$actorStarterPacks.set(starterPack.creator.did, {
      starterPacks: [starterPack],
      cursor: null,
    });

    await mutations.addProfileToStarterPack(testProfile, starterPack);

    assert.deepEqual(api.createListItemRecord.mock.calls[0].arguments, [
      listUri,
      testProfile.did,
    ]);
    const membership = dataStore.$starterPacksWithMembershipByActor.get(
      testProfile.did,
    );
    assert.deepEqual(membership.starterPacksWithMembership[0].listItem, {
      uri: membershipUri,
      subject: testProfile.did,
    });
    const members = dataStore.$listMembers.get(listUri);
    assert.deepEqual(
      members.items.map((item) => item.subject.did),
      [testProfile.did, otherMember.subject.did],
    );
    assert.deepEqual(
      dataStore.$starterPacks.get(starterPack.uri).listItemCount,
      2,
    );
    assert.deepEqual(
      dataStore.$actorStarterPacks.get(starterPack.creator.did).starterPacks[0]
        .listItemCount,
      2,
    );
  });

  it("removes the profile from the starter pack's list and updates cached state", async () => {
    dataStore.$starterPacksWithMembershipByActor.set(testProfile.did, {
      starterPacksWithMembership: [
        {
          starterPack,
          listItem: { uri: membershipUri, subject: testProfile.did },
        },
      ],
      cursor: null,
    });
    dataStore.$listMembers.set(listUri, {
      items: [{ uri: membershipUri, subject: testProfile }, otherMember],
      cursor: null,
    });
    dataStore.$starterPacks.set(starterPack.uri, starterPack);

    await mutations.removeProfileFromStarterPack(
      testProfile,
      starterPack,
      membershipUri,
    );

    assert.deepEqual(api.deleteListItemRecord.mock.calls[0].arguments, [
      membershipUri,
    ]);
    const membership = dataStore.$starterPacksWithMembershipByActor.get(
      testProfile.did,
    );
    assert.deepEqual(
      membership.starterPacksWithMembership[0].listItem ?? null,
      null,
    );
    assert.deepEqual(
      dataStore.$listMembers.get(listUri).items.map((item) => item.subject.did),
      [otherMember.subject.did],
    );
    assert.deepEqual(
      dataStore.$starterPacks.get(starterPack.uri).listItemCount,
      0,
    );
  });

  it("leaves state untouched when the API call fails", async () => {
    api.createListItemRecord = mock.fn(async () => {
      throw new Error("nope");
    });
    dataStore.$starterPacksWithMembershipByActor.set(testProfile.did, {
      starterPacksWithMembership: [{ starterPack }],
      cursor: null,
    });
    dataStore.$starterPacks.set(starterPack.uri, starterPack);

    await assert.rejects(
      mutations.addProfileToStarterPack(testProfile, starterPack),
      /nope/,
    );

    assert.deepEqual(
      dataStore.$starterPacksWithMembershipByActor.get(testProfile.did)
        .starterPacksWithMembership[0].listItem ?? null,
      null,
    );
    assert.deepEqual(
      dataStore.$starterPacks.get(starterPack.uri).listItemCount,
      1,
    );
  });
});

describe("$detailedProfiles mirroring", () => {
  const targetDid = "did:plc:target";
  const baseProfile = {
    did: targetDid,
    handle: "target.bsky.social",
    followersCount: 10,
    viewer: {},
  };
  // Detailed shape — superset, with fields that the basic profile won't carry.
  const detailedSeed = {
    ...baseProfile,
    description: "Detailed bio",
    pinnedPost: { uri: "at://pinned" },
  };

  function setup(mockApi, { seedDetailed = true } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const preferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$profiles.set(targetDid, baseProfile);
    if (seedDetailed) {
      dataStore.$detailedProfiles.set(targetDid, detailedSeed);
    }
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      preferencesProvider,
    );
    return { mutations, dataStore };
  }

  it("updateProfile patches both $profiles and $detailedProfiles in place", async () => {
    const mockApi = {
      getProfileRecord: async () => ({ value: {}, cid: "cid" }),
      putProfileRecord: async () => ({}),
    };
    const { mutations, dataStore } = setup(mockApi);
    dataStore.$currentUser.set(baseProfile);
    await mutations.updateProfile(baseProfile, {
      displayName: "Updated Name",
      description: "Updated bio",
    });
    const patchedBasic = dataStore.$profiles.get(targetDid);
    assert.deepEqual(patchedBasic.displayName, "Updated Name");
    assert.deepEqual(patchedBasic.description, "Updated bio");
    assert.deepEqual(patchedBasic.followersCount, 10);
    // Detailed-only fields survive on the detailed entry.
    const patchedDetailed = dataStore.$detailedProfiles.get(targetDid);
    assert.deepEqual(patchedDetailed.displayName, "Updated Name");
    assert.deepEqual(patchedDetailed.description, "Updated bio");
    assert.deepEqual(patchedDetailed.pinnedPost.uri, "at://pinned");
  });

  it("followProfile mirrors viewer.following and count into $detailedProfiles", async () => {
    const mockApi = {
      createFollowRecord: async () => ({ uri: "at://follow" }),
    };
    const { mutations, dataStore } = setup(mockApi);
    await mutations.followProfile(baseProfile);
    const detailed = dataStore.$detailedProfiles.get(targetDid);
    assert.deepEqual(detailed.viewer.following, "at://follow");
    assert.deepEqual(detailed.followersCount, 11);
    // Preserves detailed-only fields like description/pinnedPost.
    assert.deepEqual(detailed.description, "Detailed bio");
    assert.deepEqual(detailed.pinnedPost.uri, "at://pinned");
  });

  it("followProfile does not seed $detailedProfiles when no entry exists", async () => {
    const mockApi = {
      createFollowRecord: async () => ({ uri: "at://follow" }),
    };
    const { mutations, dataStore } = setup(mockApi, { seedDetailed: false });
    await mutations.followProfile(baseProfile);
    assert.deepEqual(dataStore.$detailedProfiles.get(targetDid), null);
  });

  it("unfollowProfile mirrors viewer.following=null and decremented count", async () => {
    const seedFollowed = { ...detailedSeed, viewer: { following: "at://x" } };
    const mockApi = { deleteFollowRecord: async () => {} };
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const preferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$profiles.set(targetDid, {
      ...baseProfile,
      viewer: { following: "at://x" },
    });
    dataStore.$detailedProfiles.set(targetDid, seedFollowed);
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      preferencesProvider,
    );
    await mutations.unfollowProfile({
      ...baseProfile,
      viewer: { following: "at://x" },
    });
    const detailed = dataStore.$detailedProfiles.get(targetDid);
    assert.deepEqual(detailed.viewer.following, null);
    assert.deepEqual(detailed.followersCount, 9);
    assert.deepEqual(detailed.pinnedPost.uri, "at://pinned");
  });

  it("muteProfile mirrors viewer.muted=true into $detailedProfiles", async () => {
    const { mutations, dataStore } = setup({ muteActor: async () => ({}) });
    await mutations.muteProfile(baseProfile);
    assert.deepEqual(
      dataStore.$detailedProfiles.get(targetDid).viewer.muted,
      true,
    );
  });

  it("unmuteProfile mirrors viewer.muted=false into $detailedProfiles", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const preferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$profiles.set(targetDid, {
      ...baseProfile,
      viewer: { muted: true },
    });
    dataStore.$detailedProfiles.set(targetDid, {
      ...detailedSeed,
      viewer: { muted: true },
    });
    const mutations = makeMutations(
      { unmuteActor: async () => ({}) },
      dataStore,
      patchStore,
      preferencesProvider,
    );
    await mutations.unmuteProfile({
      ...baseProfile,
      viewer: { muted: true },
    });
    assert.deepEqual(
      dataStore.$detailedProfiles.get(targetDid).viewer.muted,
      false,
    );
  });

  it("blockProfile mirrors viewer.blocking into $detailedProfiles", async () => {
    const { mutations, dataStore } = setup({
      blockActor: async () => ({ uri: "at://block" }),
    });
    await mutations.blockProfile(baseProfile);
    assert.deepEqual(
      dataStore.$detailedProfiles.get(targetDid).viewer.blocking,
      "at://block",
    );
  });

  it("unblockProfile mirrors viewer.blocking=null into $detailedProfiles", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const preferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$profiles.set(targetDid, {
      ...baseProfile,
      viewer: { blocking: "at://block" },
    });
    dataStore.$detailedProfiles.set(targetDid, {
      ...detailedSeed,
      viewer: { blocking: "at://block" },
    });
    const mutations = makeMutations(
      { unblockActor: async () => {} },
      dataStore,
      patchStore,
      preferencesProvider,
    );
    await mutations.unblockProfile({
      ...baseProfile,
      viewer: { blocking: "at://block" },
    });
    assert.deepEqual(
      dataStore.$detailedProfiles.get(targetDid).viewer.blocking,
      null,
    );
  });

  it("updatePostNotificationSubscription mirrors viewer.activitySubscription", async () => {
    const subscription = { post: true, reply: false };
    const { mutations, dataStore } = setup({
      putActivitySubscription: async () => ({}),
    });
    await mutations.updatePostNotificationSubscription(
      baseProfile,
      subscription,
    );
    assert.deepEqual(
      dataStore.$detailedProfiles.get(targetDid).viewer.activitySubscription,
      subscription,
    );
  });
});

describe("createList", () => {
  const currentUser = {
    did: "did:plc:test123",
    handle: "test.bsky.social",
    displayName: "Test",
    avatar: "",
  };
  const listUri = "at://did:plc:test123/app.bsky.graph.list/newlist";

  function setup() {
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$currentUser.set(currentUser);
    const createdRecords = [];
    const api = {
      createListRecord: async (record) => {
        createdRecords.push(record);
        return { uri: listUri, cid: "newcid" };
      },
    };
    const mutations = makeMutations(api, dataStore, new PatchStore(), {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    });
    useAliceResolver(mutations);
    return { mutations, dataStore, createdRecords };
  }

  it("writes descriptionFacets for links and mentions in the description", async () => {
    const { mutations, dataStore, createdRecords } = setup();

    await mutations.createList({
      purpose: "app.bsky.graph.defs#curatelist",
      name: "My List",
      description: facetDescription,
    });

    assert.equal(createdRecords[0].description, facetDescription);
    assert.deepEqual(
      createdRecords[0].descriptionFacets,
      expectedDescriptionFacets,
    );
    assert.deepEqual(
      dataStore.$lists.get(listUri).descriptionFacets,
      expectedDescriptionFacets,
    );
  });

  it("omits descriptionFacets when the description has no facets", async () => {
    const { mutations, dataStore, createdRecords } = setup();

    await mutations.createList({
      purpose: "app.bsky.graph.defs#curatelist",
      name: "My List",
      description: "Just plain text",
    });

    assert.equal(createdRecords[0].description, "Just plain text");
    assert.equal("descriptionFacets" in createdRecords[0], false);
    assert.deepEqual(dataStore.$lists.get(listUri).descriptionFacets, []);
  });

  it("omits description fields when the description is empty", async () => {
    const { mutations, createdRecords } = setup();

    await mutations.createList({
      purpose: "app.bsky.graph.defs#curatelist",
      name: "My List",
      description: "",
    });

    assert.equal("description" in createdRecords[0], false);
    assert.equal("descriptionFacets" in createdRecords[0], false);
  });
});

describe("updateList", () => {
  const listUri = "at://did:plc:test123/app.bsky.graph.list/mylist";
  const testList = {
    uri: listUri,
    cid: "listcid",
    name: "Old Name",
    description: "Old description",
    purpose: "app.bsky.graph.defs#curatelist",
    creator: { did: "did:plc:test123", handle: "test.bsky.social" },
    viewer: {},
  };

  function setup(overrides = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const preferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    dataStore.$lists.set(listUri, testList);
    const api = {
      getListRecord: async () => ({
        value: {
          purpose: "app.bsky.graph.defs#curatelist",
          name: "Old Name",
          description: "Old description",
          createdAt: "2024-01-01T00:00:00.000Z",
        },
        cid: "listcid",
      }),
      putListRecord: async () => ({}),
      uploadBlob: async () => ({
        ref: { $link: "list-avatar-blob" },
        mimeType: "image/jpeg",
        size: 100,
      }),
      ...overrides,
    };
    return {
      api,
      dataStore,
      mutations: makeMutations(api, dataStore, patchStore, preferencesProvider),
    };
  }

  it("puts the record with merged fields and the swapCid from getListRecord", async () => {
    let putArgs = null;
    const { mutations } = setup({
      putListRecord: async (rkey, record, swapCid) => {
        putArgs = { rkey, record, swapCid };
        return {};
      },
    });

    await mutations.updateList(testList, {
      name: "New Name",
      description: "New description",
    });

    assert.equal(putArgs.rkey, "mylist");
    assert.equal(putArgs.record.name, "New Name");
    assert.equal(putArgs.record.description, "New description");
    assert.equal(putArgs.record.purpose, "app.bsky.graph.defs#curatelist");
    assert.equal(putArgs.record.createdAt, "2024-01-01T00:00:00.000Z");
    assert.equal(putArgs.swapCid, "listcid");
  });

  it("uploads and sets the avatar blob when provided", async () => {
    let uploadCalled = false;
    let putRecord = null;
    const { mutations } = setup({
      uploadBlob: async () => {
        uploadCalled = true;
        return {
          ref: { $link: "avatar-blob" },
          mimeType: "image/jpeg",
          size: 100,
        };
      },
      putListRecord: async (rkey, record) => {
        putRecord = record;
        return {};
      },
    });

    await mutations.updateList(testList, {
      name: "Name",
      description: "Desc",
      avatarBlob: new Blob(["x"], { type: "image/jpeg" }),
    });

    assert.equal(uploadCalled, true);
    assert.deepEqual(putRecord.avatar, {
      ref: { $link: "avatar-blob" },
      mimeType: "image/jpeg",
      size: 100,
    });
  });

  it("writes descriptionFacets for links and mentions in the description", async () => {
    let putRecord = null;
    const { mutations, dataStore } = setup({
      putListRecord: async (rkey, record) => {
        putRecord = record;
        return {};
      },
    });
    useAliceResolver(mutations);

    await mutations.updateList(testList, {
      name: "Old Name",
      description: facetDescription,
    });

    assert.equal(putRecord.description, facetDescription);
    assert.deepEqual(putRecord.descriptionFacets, expectedDescriptionFacets);
    assert.deepEqual(
      dataStore.$lists.get(listUri).descriptionFacets,
      expectedDescriptionFacets,
    );
  });

  it("omits description fields from the put record when the description is cleared", async () => {
    let putRecord = null;
    const { mutations, dataStore } = setup({
      putListRecord: async (rkey, record) => {
        putRecord = record;
        return {};
      },
    });

    await mutations.updateList(testList, { name: "Old Name", description: "" });

    assert.equal("description" in putRecord, false);
    assert.equal("descriptionFacets" in putRecord, false);
    assert.equal(dataStore.$lists.get(listUri).description, "");
  });

  it("keeps the existing description and facets when description is not passed", async () => {
    const existingFacets = [
      { index: { byteStart: 0, byteEnd: 3 }, features: [] },
    ];
    let putRecord = null;
    const { mutations } = setup({
      getListRecord: async () => ({
        value: {
          purpose: "app.bsky.graph.defs#curatelist",
          name: "Old Name",
          description: "Old description",
          descriptionFacets: existingFacets,
          createdAt: "2024-01-01T00:00:00.000Z",
        },
        cid: "listcid",
      }),
      putListRecord: async (rkey, record) => {
        putRecord = record;
        return {};
      },
    });

    await mutations.updateList(testList, { name: "New Name" });

    assert.equal(putRecord.description, "Old description");
    assert.deepEqual(putRecord.descriptionFacets, existingFacets);
  });

  it("strips stale descriptionFacets from the put record when description changes", async () => {
    let putRecord = null;
    const { mutations } = setup({
      getListRecord: async () => ({
        value: {
          purpose: "app.bsky.graph.defs#curatelist",
          name: "Old Name",
          description: "Old description",
          descriptionFacets: [
            { index: { byteStart: 0, byteEnd: 3 }, features: [] },
          ],
          createdAt: "2024-01-01T00:00:00.000Z",
        },
        cid: "listcid",
      }),
      putListRecord: async (rkey, record) => {
        putRecord = record;
        return {};
      },
    });

    await mutations.updateList(testList, {
      name: "Old Name",
      description: "Totally different text",
    });

    assert.equal("descriptionFacets" in putRecord, false);
  });

  it("clears local descriptionFacets when description changes", async () => {
    const { mutations, dataStore } = setup();
    dataStore.$lists.set(listUri, {
      ...testList,
      descriptionFacets: [
        { index: { byteStart: 0, byteEnd: 3 }, features: [] },
      ],
    });

    await mutations.updateList(testList, {
      name: "Old Name",
      description: "Totally different text",
    });

    assert.deepEqual(dataStore.$lists.get(listUri).descriptionFacets, []);
  });

  it("deletes the avatar from the record when removeAvatar is true", async () => {
    let putRecord = null;
    const { mutations } = setup({
      getListRecord: async () => ({
        value: {
          purpose: "app.bsky.graph.defs#curatelist",
          name: "Old Name",
          description: "Old description",
          avatar: { ref: { $link: "existing-avatar" } },
          createdAt: "2024-01-01T00:00:00.000Z",
        },
        cid: "listcid",
      }),
      putListRecord: async (rkey, record) => {
        putRecord = record;
        return {};
      },
    });

    await mutations.updateList(testList, {
      name: "Name",
      description: "Desc",
      removeAvatar: true,
    });

    assert.equal("avatar" in putRecord, false);
  });

  it("patches dataStore.$lists in place with the new name and description", async () => {
    // The appview lags briefly after putRecord, so we patch locally rather
    // than round-tripping through getList (which can return stale data).
    const { mutations, dataStore } = setup();

    await mutations.updateList(testList, {
      name: "Patched Name",
      description: "Patched description",
    });

    const updated = dataStore.$lists.get(listUri);
    assert.equal(updated.name, "Patched Name");
    assert.equal(updated.description, "Patched description");
    // Non-patched fields survive.
    assert.equal(updated.uri, listUri);
    assert.equal(updated.purpose, "app.bsky.graph.defs#curatelist");
  });

  it("sets the local avatar to a CDN URL built from the uploaded blob ref", async () => {
    const { mutations, dataStore } = setup({
      uploadBlob: async () => ({
        ref: { $link: "bafkreiavatarcid" },
        mimeType: "image/jpeg",
        size: 100,
      }),
    });

    await mutations.updateList(testList, {
      name: "Name",
      description: "Desc",
      avatarBlob: new Blob(["x"], { type: "image/jpeg" }),
    });

    assert.equal(
      dataStore.$lists.get(listUri).avatar,
      `${CDN_URL}/img/avatar/plain/did:plc:test123/bafkreiavatarcid@jpeg`,
    );
  });

  it("clears the local avatar when removeAvatar is true", async () => {
    const { mutations, dataStore } = setup();
    dataStore.$lists.set(listUri, {
      ...testList,
      avatar: "https://example.com/list-avatar.jpg",
    });

    await mutations.updateList(testList, {
      name: "Name",
      description: "Desc",
      removeAvatar: true,
    });

    assert.equal(dataStore.$lists.get(listUri).avatar, "");
  });
});

describe("starter pack mutations", () => {
  const ME = "did:plc:me";
  const currentUser = {
    did: ME,
    handle: "me.test",
    displayName: "Me",
    avatar: "",
    associated: { lists: 1, starterPacks: 1 },
  };
  const packUri = `at://${ME}/app.bsky.graph.starterpack/pack1`;
  const listUri = `at://${ME}/app.bsky.graph.list/pack1`;
  const existingPack = {
    uri: packUri,
    cid: "bafypack",
    record: {
      $type: "app.bsky.graph.starterpack",
      name: "Old name",
      description: "Old description",
      list: listUri,
      feeds: [{ uri: "at://feed/old" }],
      createdAt: "2025-01-01T00:00:00.000Z",
    },
    creator: { did: ME, handle: "me.test" },
    list: { uri: listUri, cid: "bafylist", name: "Old name", listItemCount: 3 },
    feeds: [{ uri: "at://feed/old", displayName: "Old feed" }],
  };

  function profile(did) {
    return { did, handle: did.replace("did:plc:", "") + ".test", viewer: {} };
  }

  function listItemRecord(rkey, subjectDid, list = listUri) {
    return {
      uri: `at://${ME}/app.bsky.graph.listitem/${rkey}`,
      value: { list, subject: subjectDid },
    };
  }

  function setup({ listItems = [], overrides = {} } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    dataStore.$currentUser.set(currentUser);
    const applyWritesCalls = [];
    const putListCalls = [];
    const putPackCalls = [];
    const api = {
      session: { did: ME },
      getListItems: async () => ({ records: listItems, cursor: "" }),
      applyWrites: async (writes) => {
        applyWritesCalls.push(writes);
        return {
          results: writes.map((write) => ({
            uri: `at://${ME}/${write.collection}/${write.rkey}`,
            cid: `cid-${write.rkey}`,
          })),
        };
      },
      getListRecord: async () => ({
        cid: "listcid",
        value: {
          $type: "app.bsky.graph.list",
          purpose: "app.bsky.graph.defs#referencelist",
          name: "Old name",
          description: "Old description",
          createdAt: "2025-01-01T00:00:00.000Z",
        },
      }),
      putListRecord: async (rkey, record, swap) => {
        putListCalls.push({ rkey, record, swap });
        return { cid: "newlistcid" };
      },
      getStarterPackRecord: async () => ({
        cid: "packcid",
        value: existingPack.record,
      }),
      putStarterPackRecord: async (rkey, record, swap) => {
        putPackCalls.push({ rkey, record, swap });
        return { cid: "newpackcid" };
      },
      ...overrides,
    };
    const mutations = makeMutations(api, dataStore, patchStore, {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    });
    return {
      dataStore,
      mutations,
      applyWritesCalls,
      putListCalls,
      putPackCalls,
    };
  }

  describe("createStarterPack", () => {
    it("writes the list, its items and the pack in a single applyWrites call", async () => {
      const { mutations, applyWritesCalls, dataStore } = setup();
      const profiles = [
        currentUser,
        profile("did:plc:a"),
        profile("did:plc:b"),
      ];
      const feeds = [{ uri: "at://feed/1", displayName: "Feed 1" }];

      const view = await mutations.createStarterPack({
        name: "  My pack  ",
        description: "Hello",
        profiles,
        feeds,
      });

      assert.equal(applyWritesCalls.length, 1);
      const writes = applyWritesCalls[0];
      assert.equal(writes.length, 5);
      assert.equal(writes[0].collection, "app.bsky.graph.list");
      assert.equal(
        writes[0].value.purpose,
        "app.bsky.graph.defs#referencelist",
      );
      assert.equal(writes[0].value.name, "My pack");
      assert.equal(writes[0].value.description, "Hello");
      const listWriteUri = `at://${ME}/app.bsky.graph.list/${writes[0].rkey}`;
      const itemWrites = writes.slice(1, 4);
      assert.deepEqual(
        itemWrites.map((write) => write.value.subject),
        [ME, "did:plc:a", "did:plc:b"],
      );
      for (const write of itemWrites) {
        assert.equal(write.collection, "app.bsky.graph.listitem");
        assert.equal(write.value.list, listWriteUri);
      }
      const packWrite = writes[4];
      assert.equal(packWrite.collection, "app.bsky.graph.starterpack");
      assert.equal(packWrite.value.name, "My pack");
      assert.equal(packWrite.value.list, listWriteUri);
      assert.deepEqual(packWrite.value.feeds, [{ uri: "at://feed/1" }]);

      assert.equal(view.record.name, "My pack");
      assert.equal(view.list.uri, listWriteUri);
      assert.equal(dataStore.$starterPacks.get(view.uri), view);
      assert.equal(
        dataStore.$starterPackUrisByList.get(listWriteUri),
        view.uri,
      );
      assert.equal(dataStore.$listMembers.get(listWriteUri).items.length, 3);
      assert.deepEqual(dataStore.$currentUser.get().associated, {
        lists: 2,
        starterPacks: 2,
      });
    });

    it("falls back to a default name and omits empty description and feeds", async () => {
      const { mutations, applyWritesCalls } = setup();

      await mutations.createStarterPack({
        name: "",
        description: "   ",
        profiles: [currentUser],
        feeds: [],
      });

      const writes = applyWritesCalls[0];
      const packWrite = writes[writes.length - 1];
      assert.equal(packWrite.value.name, "Me's Starter Pack");
      assert.equal("description" in packWrite.value, false);
      assert.equal("feeds" in packWrite.value, false);
      assert.equal("description" in writes[0].value, false);
    });

    it("prepends the new pack to the current user's cached starter packs", async () => {
      const { mutations, dataStore } = setup();
      dataStore.$actorStarterPacks.set(ME, {
        starterPacks: [existingPack],
        cursor: null,
      });

      const view = await mutations.createStarterPack({
        name: "New",
        description: "",
        profiles: [currentUser],
        feeds: [],
      });

      assert.deepEqual(
        dataStore.$actorStarterPacks.get(ME).starterPacks.map((p) => p.uri),
        [view.uri, packUri],
      );
    });
  });

  describe("updateStarterPack", () => {
    it("diffs listitems against the PDS, keeping self and opted-out members", async () => {
      const listItems = [
        listItemRecord("self", ME),
        listItemRecord("keep", "did:plc:keep"),
        listItemRecord("remove", "did:plc:remove"),
        listItemRecord("optedout", "did:plc:optedout"),
        listItemRecord("dupe1", "did:plc:dupe"),
        listItemRecord("dupe2", "did:plc:dupe"),
        listItemRecord("other", "did:plc:other", "at://other/list"),
      ];
      const { mutations, dataStore, applyWritesCalls } = setup({ listItems });
      dataStore.$starterPacks.set(packUri, existingPack);
      dataStore.$listMembers.set(listUri, {
        items: [
          { uri: "li-self", subject: profile(ME) },
          { uri: "li-keep", subject: profile("did:plc:keep") },
          { uri: "li-remove", subject: profile("did:plc:remove") },
          {
            uri: "li-optedout",
            subject: profile("did:plc:optedout"),
            subjectOptedOut: true,
          },
          { uri: "li-dupe", subject: profile("did:plc:dupe") },
        ],
        cursor: null,
      });

      await mutations.updateStarterPack(existingPack, {
        name: "New name",
        description: "",
        profiles: [
          currentUser,
          profile("did:plc:keep"),
          profile("did:plc:dupe"),
          profile("did:plc:new"),
        ],
        feeds: [],
      });

      const flat = applyWritesCalls.flat();
      const deletes = flat
        .filter(
          (write) => write.$type === "com.atproto.repo.applyWrites#delete",
        )
        .map((write) => write.rkey);
      assert.deepEqual(deletes.sort(), ["dupe2", "remove"]);
      const creates = flat.filter(
        (write) => write.$type === "com.atproto.repo.applyWrites#create",
      );
      assert.deepEqual(
        creates.map((write) => write.value.subject),
        ["did:plc:new"],
      );
      assert.equal(creates[0].value.list, listUri);

      const members = dataStore.$listMembers.get(listUri);
      assert.deepEqual(
        members.items.map((item) => item.subject.did),
        [ME, "did:plc:keep", "did:plc:dupe", "did:plc:new", "did:plc:optedout"],
      );
      assert.equal(
        members.items.find((item) => item.subject.did === "did:plc:keep").uri,
        `at://${ME}/app.bsky.graph.listitem/keep`,
      );
    });

    it("rewrites both the list and pack records with swap CIDs", async () => {
      const { mutations, dataStore, putListCalls, putPackCalls } = setup({
        listItems: [listItemRecord("self", ME)],
      });
      dataStore.$starterPacks.set(packUri, existingPack);
      dataStore.$lists.set(listUri, {
        uri: listUri,
        name: "Old name",
        description: "Old description",
      });

      await mutations.updateStarterPack(existingPack, {
        name: "New name",
        description: "New description",
        profiles: [currentUser],
        feeds: [
          { uri: "at://feed/a", displayName: "A", extra: "ignored" },
          { uri: "at://feed/b", displayName: "B" },
        ],
      });

      assert.equal(putListCalls.length, 1);
      assert.equal(putListCalls[0].rkey, "pack1");
      assert.equal(putListCalls[0].swap, "listcid");
      assert.equal(putListCalls[0].record.name, "New name");
      assert.equal(putListCalls[0].record.description, "New description");
      assert.equal(
        putListCalls[0].record.purpose,
        "app.bsky.graph.defs#referencelist",
      );

      assert.equal(putPackCalls.length, 1);
      assert.equal(putPackCalls[0].swap, "packcid");
      const record = putPackCalls[0].record;
      assert.equal(record.name, "New name");
      assert.equal(record.description, "New description");
      assert.equal(record.createdAt, "2025-01-01T00:00:00.000Z");
      assert.equal(typeof record.updatedAt, "string");
      assert.deepEqual(record.feeds, [
        { uri: "at://feed/a" },
        { uri: "at://feed/b" },
      ]);

      const updated = dataStore.$starterPacks.get(packUri);
      assert.equal(updated.record.name, "New name");
      assert.equal(updated.list.name, "New name");
      assert.equal(updated.feeds.length, 2);
      assert.equal(updated.cid, "newpackcid");
      assert.equal(dataStore.$lists.get(listUri).name, "New name");
    });

    it("drops description and feeds from the records when cleared", async () => {
      const { mutations, dataStore, putListCalls, putPackCalls } = setup({
        listItems: [listItemRecord("self", ME)],
      });
      dataStore.$starterPacks.set(packUri, existingPack);

      await mutations.updateStarterPack(existingPack, {
        name: "Old name",
        description: "",
        profiles: [currentUser],
        feeds: [],
      });

      assert.equal("description" in putListCalls[0].record, false);
      assert.equal("description" in putPackCalls[0].record, false);
      assert.equal("feeds" in putPackCalls[0].record, false);
    });

    it("refuses to edit a pack owned by someone else", async () => {
      const { mutations } = setup();
      await assert.rejects(
        mutations.updateStarterPack(
          { ...existingPack, creator: { did: "did:plc:other" } },
          { name: "x", description: "", profiles: [], feeds: [] },
        ),
        /owned by another account/,
      );
    });
  });

  describe("deleteStarterPack", () => {
    it("deletes listitems, the list and finally the pack", async () => {
      const { mutations, dataStore, applyWritesCalls } = setup({
        listItems: [
          listItemRecord("self", ME),
          listItemRecord("a", "did:plc:a"),
          listItemRecord("other", "did:plc:other", "at://other/list"),
        ],
      });
      dataStore.$starterPacks.set(packUri, existingPack);
      dataStore.$starterPackUrisByList.set(listUri, packUri);
      dataStore.$lists.set(listUri, existingPack.list);
      dataStore.$listMembers.set(listUri, { items: [], cursor: null });
      dataStore.$actorStarterPacks.set(ME, {
        starterPacks: [existingPack],
        cursor: null,
      });
      dataStore.$starterPackSearchResults.set({
        starterPacks: [existingPack],
        cursor: null,
      });

      await mutations.deleteStarterPack(existingPack);

      const flat = applyWritesCalls.flat();
      assert.deepEqual(
        flat.map((write) => [write.collection, write.rkey]),
        [
          ["app.bsky.graph.listitem", "self"],
          ["app.bsky.graph.listitem", "a"],
          ["app.bsky.graph.list", "pack1"],
          ["app.bsky.graph.starterpack", "pack1"],
        ],
      );
      assert.equal(dataStore.$starterPacks.get(packUri), null);
      assert.equal(dataStore.$starterPackUrisByList.get(listUri), null);
      assert.equal(dataStore.$lists.get(listUri), null);
      assert.equal(dataStore.$listMembers.get(listUri), null);
      assert.deepEqual(dataStore.$actorStarterPacks.get(ME).starterPacks, []);
      assert.deepEqual(
        dataStore.$starterPackSearchResults.get().starterPacks,
        [],
      );
      assert.deepEqual(dataStore.$currentUser.get().associated, {
        lists: 0,
        starterPacks: 0,
      });
    });

    it("deletes a pack whose list is missing", async () => {
      const { mutations, applyWritesCalls } = setup();

      await mutations.deleteStarterPack({ ...existingPack, list: undefined });

      assert.deepEqual(applyWritesCalls, [
        [
          {
            $type: "com.atproto.repo.applyWrites#delete",
            collection: "app.bsky.graph.starterpack",
            rkey: "pack1",
          },
        ],
      ]);
    });

    it("chunks large deletes and keeps the pack in the last chunk", async () => {
      const listItems = Array.from({ length: 60 }, (_, i) =>
        listItemRecord(`item${i}`, `did:plc:${i}`),
      );
      const { mutations, applyWritesCalls } = setup({ listItems });

      await mutations.deleteStarterPack(existingPack);

      assert.equal(applyWritesCalls.length, 2);
      assert.equal(applyWritesCalls[0].length, 50);
      const last = applyWritesCalls[1];
      assert.equal(
        last[last.length - 1].collection,
        "app.bsky.graph.starterpack",
      );
    });
  });
});

describe("deleteList", () => {
  const listUri = "at://did:plc:test123/app.bsky.graph.list/mylist";
  const otherListUri = "at://did:plc:test123/app.bsky.graph.list/other";
  const testList = {
    uri: listUri,
    cid: "listcid",
    name: "My List",
    purpose: "app.bsky.graph.defs#curatelist",
    creator: { did: "did:plc:test123", handle: "test.bsky.social" },
    viewer: {},
  };

  async function setup({ listItems = [], overrides = {} } = {}) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const { provider: preferencesProvider } =
      await makeTestPreferencesProvider();
    dataStore.$lists.set(listUri, testList);
    const api = {
      getListItems: async () => ({ records: listItems, cursor: "" }),
      applyWrites: async () => ({}),
      ...overrides,
    };
    return {
      api,
      dataStore,
      preferencesProvider,
      mutations: makeMutations(api, dataStore, patchStore, preferencesProvider),
    };
  }

  it("deletes the list record via applyWrites and clears the local list", async () => {
    const writesCalls = [];
    const { mutations, dataStore } = await setup({
      overrides: {
        applyWrites: async (writes) => {
          writesCalls.push(writes);
          return {};
        },
      },
    });

    await mutations.deleteList(testList);

    assert.equal(writesCalls.length, 1);
    assert.deepEqual(writesCalls[0], [
      {
        $type: "com.atproto.repo.applyWrites#delete",
        collection: "app.bsky.graph.list",
        rkey: "mylist",
      },
    ]);
    assert.equal(dataStore.$lists.get(listUri), null);
  });

  it("also deletes listitems belonging to this list, ignoring items in other lists", async () => {
    const writesCalls = [];
    const listItems = [
      {
        uri: "at://did:plc:test123/app.bsky.graph.listitem/keep",
        value: { list: otherListUri },
      },
      {
        uri: "at://did:plc:test123/app.bsky.graph.listitem/item1",
        value: { list: listUri },
      },
      {
        uri: "at://did:plc:test123/app.bsky.graph.listitem/item2",
        value: { list: listUri },
      },
    ];
    const { mutations } = await setup({
      listItems,
      overrides: {
        applyWrites: async (writes) => {
          writesCalls.push(writes);
          return {};
        },
      },
    });

    await mutations.deleteList(testList);

    const flat = writesCalls.flat();
    const deletedRkeys = flat
      .filter((w) => w.collection === "app.bsky.graph.listitem")
      .map((w) => w.rkey);
    assert.deepEqual(deletedRkeys.sort(), ["item1", "item2"]);
    assert.equal(
      flat.filter((w) => w.collection === "app.bsky.graph.list").length,
      1,
    );
  });

  it("chunks applyWrites into batches of 10", async () => {
    const listItems = Array.from({ length: 25 }, (_, i) => ({
      uri: `at://did:plc:test123/app.bsky.graph.listitem/item${i}`,
      value: { list: listUri },
    }));
    const writesCalls = [];
    const { mutations } = await setup({
      listItems,
      overrides: {
        applyWrites: async (writes) => {
          writesCalls.push(writes);
          return {};
        },
      },
    });

    await mutations.deleteList(testList);

    // 25 items + 1 list record = 26 writes → 10, 10, 6
    assert.deepEqual(
      writesCalls.map((c) => c.length),
      [10, 10, 6],
    );
  });

  it("clears cached list members for the deleted list", async () => {
    const { mutations, dataStore } = await setup();
    dataStore.$listMembers.set(listUri, {
      items: [{ uri: "at://x", subject: { did: "did:plc:m1" } }],
      cursor: "",
    });

    await mutations.deleteList(testList);

    assert.equal(dataStore.$listMembers.get(listUri), null);
  });

  it("removes the list from $actorLists for the creator", async () => {
    const { mutations, dataStore } = await setup();
    const otherList = { uri: otherListUri, name: "Other" };
    dataStore.$actorLists.set(testList.creator.did, {
      lists: [testList, otherList],
      cursor: "",
    });

    await mutations.deleteList(testList);

    const remaining = dataStore.$actorLists.get(testList.creator.did);
    assert.deepEqual(
      remaining.lists.map((entry) => entry.uri),
      [otherListUri],
    );
  });

  it("removes the list from cached $listsWithMembershipByActor entries", async () => {
    const { mutations, dataStore } = await setup();
    dataStore.$listsWithMembershipByActor.set("did:plc:member1", {
      listsWithMembership: [
        { list: { uri: listUri }, listItem: { uri: "at://li1" } },
        { list: { uri: otherListUri }, listItem: { uri: "at://li2" } },
      ],
      cursor: "",
    });
    dataStore.$listsWithMembershipByActor.set("did:plc:untouched", {
      listsWithMembership: [
        { list: { uri: otherListUri }, listItem: { uri: "at://li3" } },
      ],
      cursor: "",
    });

    await mutations.deleteList(testList);

    assert.deepEqual(
      dataStore.$listsWithMembershipByActor
        .get("did:plc:member1")
        .listsWithMembership.map((entry) => entry.list.uri),
      [otherListUri],
    );
    // Unrelated entries are untouched.
    assert.equal(
      dataStore.$listsWithMembershipByActor.get("did:plc:untouched")
        .listsWithMembership.length,
      1,
    );
  });

  it("removes the list from $pinnedItems if present", async () => {
    const { mutations, dataStore } = await setup();
    dataStore.$pinnedItems.set([
      { type: "timeline", data: { uri: "following" } },
      { type: "list", data: { uri: listUri, displayName: "My List" } },
      { type: "list", data: { uri: otherListUri, displayName: "Other" } },
    ]);

    await mutations.deleteList(testList);

    assert.deepEqual(
      dataStore.$pinnedItems.get().map((item) => item.data.uri),
      ["following", otherListUri],
    );
  });

  it("unpins the list if it was pinned", async () => {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const { provider: preferencesProvider, server } =
      await makeTestPreferencesProvider({
        preferences: [
          {
            $type: "app.bsky.actor.defs#savedFeedsPrefV2",
            items: [{ id: "1", value: listUri, type: "list", pinned: true }],
          },
        ],
      });
    dataStore.$lists.set(listUri, testList);
    const api = {
      getListItems: async () => ({ records: [], cursor: "" }),
      applyWrites: async () => ({}),
    };
    const mutations = makeMutations(
      api,
      dataStore,
      patchStore,
      preferencesProvider,
    );

    await mutations.deleteList(testList);

    assert.equal(server.putCalls, 1);
    assert.equal(savedPreferences(server).isFeedPinned(listUri), false);
  });
});

describe("setSelectedFeedUri", () => {
  it("should set the selection", () => {
    const dataStore = new DataStore(createSessionState(null));
    const mutations = makeMutations({}, dataStore, new PatchStore(), {});
    mutations.setSelectedFeedUri("following");
    assert.deepEqual(
      dataStore.sessionState.$selectedFeedUri.get(),
      "following",
    );
    mutations.setSelectedFeedUri(null);
    assert.deepEqual(dataStore.sessionState.$selectedFeedUri.get(), null);
  });
});

describe("updatePostLanguageHistory", () => {
  it("moves the published language combination to the front", () => {
    const dataStore = new DataStore(createSessionState(null));
    const mutations = makeMutations({}, dataStore, new PatchStore(), {});
    dataStore.sessionState.$postLanguageHistory.set([["en"], ["ja"], ["pt"]]);
    mutations.updatePostLanguageHistory(["ja"]);
    assert.deepEqual(dataStore.sessionState.$postLanguageHistory.get(), [
      ["ja"],
      ["en"],
      ["pt"],
    ]);
    mutations.updatePostLanguageHistory(["en", "ja"]);
    assert.deepEqual(dataStore.sessionState.$postLanguageHistory.get(), [
      ["en", "ja"],
      ["ja"],
      ["en"],
      ["pt"],
    ]);
  });
});

describe("updatePostInteractionSettings", () => {
  async function makePreferenceMutations(initialPrefs) {
    const { provider, server } = await makeTestPreferencesProvider({
      preferences: initialPrefs,
    });
    const mutations = makeMutations(
      {},
      new DataStore(createSessionState(null)),
      new PatchStore(),
      provider,
    );
    return { mutations, getUpdatedPreferences: () => savedPreferences(server) };
  }

  it("should call updatePreferences with the new default settings", async () => {
    const { mutations, getUpdatedPreferences } = await makePreferenceMutations(
      [],
    );
    const rules = [{ $type: "app.bsky.feed.threadgate#followingRule" }];
    const embeddingRules = [{ $type: "app.bsky.feed.postgate#disableRule" }];
    await mutations.updatePostInteractionSettings({
      threadgateAllowRules: rules,
      postgateEmbeddingRules: embeddingRules,
    });
    assert.deepEqual(getUpdatedPreferences().getPostInteractionSettings(), {
      threadgateAllowRules: rules,
      postgateEmbeddingRules: embeddingRules,
    });
  });

  it("should persist an empty threadgate array without decaying it to null", async () => {
    const { mutations, getUpdatedPreferences } = await makePreferenceMutations(
      [],
    );
    await mutations.updatePostInteractionSettings({
      threadgateAllowRules: [],
      postgateEmbeddingRules: null,
    });
    assert.deepEqual(
      getUpdatedPreferences().getPostInteractionSettings().threadgateAllowRules,
      [],
    );
  });

  it("should clear the default when passed nulls", async () => {
    const { mutations, getUpdatedPreferences } = await makePreferenceMutations([
      {
        $type: "app.bsky.actor.defs#postInteractionSettingsPref",
        threadgateAllowRules: [],
        postgateEmbeddingRules: [
          { $type: "app.bsky.feed.postgate#disableRule" },
        ],
      },
    ]);
    await mutations.updatePostInteractionSettings({
      threadgateAllowRules: null,
      postgateEmbeddingRules: null,
    });
    assert.deepEqual(getUpdatedPreferences().getPostInteractionSettings(), {
      threadgateAllowRules: null,
      postgateEmbeddingRules: null,
    });
  });
});

describe("setThreadMuted", () => {
  const rootUri = "at://did:plc:alice/app.bsky.feed.post/root";
  const root = createPost({ uri: rootUri, text: "root" });
  const rootRef = { uri: root.uri, cid: root.cid };
  const reply = createPost({
    uri: "at://did:plc:bob/app.bsky.feed.post/reply",
    text: "reply",
    reply: { root: rootRef, parent: rootRef },
  });
  const otherPost = createPost({
    uri: "at://did:plc:carol/app.bsky.feed.post/other",
    text: "other",
  });

  function storedThreadMuted(dataStore, uri) {
    return dataStore.$posts.get(uri).viewer.threadMuted;
  }

  function setup(mockApi) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mockPreferencesProvider = {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    };
    const mutations = makeMutations(
      mockApi,
      dataStore,
      patchStore,
      mockPreferencesProvider,
    );
    for (const post of [root, reply, otherPost]) {
      dataStore.$posts.set(post.uri, post);
    }
    return { mutations, dataStore, patchStore };
  }

  it("should mute the record root and update stored thread posts", async () => {
    const muteThread = mock.fn(async () => ({}));
    const { mutations, dataStore, patchStore } = setup({ muteThread });

    const promise = mutations.setThreadMuted(reply, true);
    assert.deepEqual(
      patchStore.$threadMutePatches.get(rootUri).map((patch) => patch.body),
      [{ type: "setThreadMuted", muted: true }],
    );
    await promise;

    assert.equal(muteThread.mock.callCount(), 1);
    assert.deepEqual(muteThread.mock.calls[0].arguments, [rootUri]);
    assert.equal(storedThreadMuted(dataStore, rootUri), true);
    assert.equal(storedThreadMuted(dataStore, reply.uri), true);
    assert.equal(storedThreadMuted(dataStore, otherPost.uri), undefined);
    assert.deepEqual(patchStore.$threadMutePatches.get(rootUri), []);
  });

  it("should use the post's own uri when it is not a reply", async () => {
    const unmuteThread = mock.fn(async () => ({}));
    const { mutations, dataStore } = setup({ unmuteThread });
    await mutations.setThreadMuted(root, false);
    assert.deepEqual(unmuteThread.mock.calls[0].arguments, [rootUri]);
    assert.equal(storedThreadMuted(dataStore, reply.uri), false);
  });

  it("should roll back on failure without updating stored posts", async () => {
    const error = new Error("boom");
    const { mutations, dataStore, patchStore } = setup({
      muteThread: async () => {
        throw error;
      },
    });
    await assert.rejects(mutations.setThreadMuted(reply, true), error);
    assert.equal(storedThreadMuted(dataStore, reply.uri), undefined);
    assert.deepEqual(patchStore.$threadMutePatches.get(rootUri), []);
  });
});

describe("updateThreadgateHiddenReply", () => {
  const userDid = "did:plc:me";
  const rootUri = `at://${userDid}/app.bsky.feed.post/root`;
  const replyUri = "at://did:plc:other/app.bsky.feed.post/reply";
  const rootPost = {
    uri: rootUri,
    cid: "cid-root",
    author: { did: userDid, viewer: {} },
    record: { text: "root" },
  };
  const reply = {
    uri: replyUri,
    cid: "cid-reply",
    author: { did: "did:plc:other", viewer: {} },
    record: {
      text: "reply",
      reply: {
        root: { uri: rootUri, cid: "cid-root" },
        parent: { uri: rootUri, cid: "cid-root" },
      },
    },
  };
  const allow = [{ $type: "app.bsky.feed.threadgate#mentionRule" }];

  function recordNotFoundError() {
    return new ApiError({
      status: 400,
      statusText: "Bad Request",
      data: { error: "RecordNotFound" },
      headers: {},
      url: "",
    });
  }

  function priorRecord(value) {
    return {
      cid: "cid-prior",
      value: {
        $type: "app.bsky.feed.threadgate",
        post: rootUri,
        createdAt: "2024-01-01T00:00:00.000Z",
        ...value,
      },
    };
  }

  function setup(mockApi) {
    const dataStore = new DataStore(createSessionState(null));
    dataStore.$currentUser.set({ did: userDid, handle: "me.test" });
    dataStore.$posts.set(rootUri, rootPost);
    const patchStore = new PatchStore();
    const mutations = makeMutations(mockApi, dataStore, patchStore, {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    });
    return { mutations, dataStore, patchStore };
  }

  it("appends the reply to hiddenReplies, preserving allow and swapping on the prior cid", async () => {
    let putArgs = null;
    const otherHidden = "at://did:plc:x/app.bsky.feed.post/old";
    const { mutations, dataStore } = setup({
      getThreadgateRecord: async () =>
        priorRecord({ allow, hiddenReplies: [otherHidden] }),
      putThreadgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-next" };
      },
    });

    await mutations.updateThreadgateHiddenReply(reply, true);

    assert.deepEqual(putArgs.rkey, "root");
    assert.deepEqual(putArgs.swapRecord, "cid-prior");
    assert.deepEqual(putArgs.record.allow, allow);
    assert.deepEqual(putArgs.record.hiddenReplies, [otherHidden, replyUri]);
    const updatedRoot = dataStore.$posts.get(rootUri);
    assert.deepEqual(updatedRoot.threadgate.cid, "cid-next");
    assert.deepEqual(updatedRoot.threadgate.record.hiddenReplies, [
      otherHidden,
      replyUri,
    ]);
  });

  it("creates a threadgate without allow when none exists", async () => {
    let putArgs = null;
    const { mutations } = setup({
      getThreadgateRecord: async () => {
        throw recordNotFoundError();
      },
      putThreadgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-new" };
      },
    });

    await mutations.updateThreadgateHiddenReply(reply, true);

    assert.deepEqual(putArgs.swapRecord, null);
    assert.deepEqual("allow" in putArgs.record, false);
    assert.deepEqual(putArgs.record.post, rootUri);
    assert.deepEqual(putArgs.record.hiddenReplies, [replyUri]);
  });

  it("removes the reply from hiddenReplies when showing", async () => {
    let putArgs = null;
    const { mutations } = setup({
      getThreadgateRecord: async () =>
        priorRecord({ allow, hiddenReplies: [replyUri] }),
      putThreadgateRecord: async (rkey, record, swapRecord) => {
        putArgs = { rkey, record, swapRecord };
        return { cid: "cid-next" };
      },
    });

    await mutations.updateThreadgateHiddenReply(reply, false);

    assert.deepEqual(putArgs.record.hiddenReplies, []);
    assert.deepEqual(putArgs.record.allow, allow);
  });

  it("doesn't write when showing and no threadgate exists", async () => {
    const putThreadgateRecord = mock.fn();
    const { mutations } = setup({
      getThreadgateRecord: async () => {
        throw recordNotFoundError();
      },
      putThreadgateRecord,
    });

    await mutations.updateThreadgateHiddenReply(reply, false);

    assert.deepEqual(putThreadgateRecord.mock.callCount(), 0);
  });

  it("throws HiddenReplyLimitError at the cap", async () => {
    const putThreadgateRecord = mock.fn();
    const hiddenReplies = Array.from(
      { length: MAX_HIDDEN_REPLIES },
      (_, i) => `at://did:plc:x/app.bsky.feed.post/${i}`,
    );
    const { mutations } = setup({
      getThreadgateRecord: async () => priorRecord({ hiddenReplies }),
      putThreadgateRecord,
    });

    await assert.rejects(
      () => mutations.updateThreadgateHiddenReply(reply, true),
      HiddenReplyLimitError,
    );
    assert.deepEqual(putThreadgateRecord.mock.callCount(), 0);
  });

  function deferredGet() {
    let resolveGet;
    const getThreadgateRecord = () =>
      new Promise((resolve) => {
        resolveGet = resolve;
      });
    return { getThreadgateRecord, resolve: (value) => resolveGet(value) };
  }

  it("patches the root's hiddenReplies while in flight and removes the patch after", async () => {
    const get = deferredGet();
    const { mutations, dataStore, patchStore } = setup({
      getThreadgateRecord: get.getThreadgateRecord,
      putThreadgateRecord: async () => ({ cid: "cid-next" }),
    });

    const promise = mutations.updateThreadgateHiddenReply(reply, true);
    assert.deepEqual(
      applyPostPatches(patchStore, rootPost).threadgate.record.hiddenReplies,
      [replyUri],
    );
    get.resolve(priorRecord({ allow }));
    await promise;
    assert.deepEqual(patchStore.$postPatches.get(rootUri) ?? [], []);
    assert.deepEqual(
      dataStore.$posts.get(rootUri).threadgate.record.hiddenReplies,
      [replyUri],
    );
  });

  it("patches the reply shown optimistically and removes the patch on failure", async () => {
    const get = deferredGet();
    const { mutations, dataStore, patchStore } = setup({
      getThreadgateRecord: get.getThreadgateRecord,
      putThreadgateRecord: async () => {
        throw new Error("conflict");
      },
    });
    const hiddenRootPost = {
      ...rootPost,
      threadgate: { record: { hiddenReplies: [replyUri] } },
    };
    dataStore.$posts.set(rootUri, hiddenRootPost);

    const promise = mutations.updateThreadgateHiddenReply(reply, false);
    assert.deepEqual(
      applyPostPatches(patchStore, hiddenRootPost).threadgate.record
        .hiddenReplies,
      [],
    );
    get.resolve(priorRecord({ hiddenReplies: [replyUri] }));
    await assert.rejects(promise, /conflict/);
    assert.deepEqual(patchStore.$postPatches.get(rootUri) ?? [], []);
    assert.deepEqual(
      dataStore.$posts.get(rootUri).threadgate.record.hiddenReplies,
      [replyUri],
    );
  });

  it("rejects when the viewer doesn't own the thread root", async () => {
    const { mutations } = setup({});
    const foreignReply = {
      ...reply,
      record: {
        ...reply.record,
        reply: {
          root: { uri: "at://did:plc:else/app.bsky.feed.post/r", cid: "c" },
          parent: { uri: "at://did:plc:else/app.bsky.feed.post/r", cid: "c" },
        },
      },
    };
    await assert.rejects(
      () => mutations.updateThreadgateHiddenReply(foreignReply, true),
      /thread author/,
    );
  });
});

describe("likeLabeler / unlikeLabeler", () => {
  const labelerDid = "did:plc:labeler";

  function makeLabelerInfo(overrides = {}) {
    return {
      ...createLabelerView({ did: labelerDid, handle: "labeler.test" }),
      likeCount: 3,
      viewer: { like: null },
      ...overrides,
    };
  }

  function setup(api) {
    const dataStore = new DataStore(createSessionState(null));
    const patchStore = new PatchStore();
    const mutations = makeMutations(api, dataStore, patchStore, {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    });
    return { dataStore, patchStore, mutations };
  }

  function patchedLabelerInfo(patchStore, labelerInfo) {
    const patches = patchStore.$labelerPatches.get(labelerDid) || [];
    return patchStore.applyLabelerPatches(labelerInfo, patches);
  }

  it("applies an optimistic like and commits the like uri on success", async () => {
    const labelerInfo = makeLabelerInfo();
    const createLikeRecord = mock.fn(async () => ({ uri: "like-123" }));
    const { dataStore, patchStore, mutations } = setup({ createLikeRecord });
    dataStore.$labelerInfo.set(labelerDid, labelerInfo);

    const promise = mutations.likeLabeler(labelerInfo);

    const optimistic = patchedLabelerInfo(patchStore, labelerInfo);
    assert.equal(optimistic.likeCount, 4);
    assert(optimistic.viewer.like);
    assert(patchStore.hasPendingLabelerPatch(labelerDid));

    await promise;

    assert.deepEqual(createLikeRecord.mock.calls[0].arguments[0], labelerInfo);
    const stored = dataStore.$labelerInfo.get(labelerDid);
    assert.equal(stored.viewer.like, "like-123");
    assert.equal(stored.likeCount, 4);
    assert(!patchStore.hasPendingLabelerPatch(labelerDid));
  });

  it("reverts the optimistic like on failure", async (t) => {
    t.mock.method(console, "error", () => {});
    const labelerInfo = makeLabelerInfo();
    const { dataStore, patchStore, mutations } = setup({
      createLikeRecord: async () => {
        throw new Error("network");
      },
    });
    dataStore.$labelerInfo.set(labelerDid, labelerInfo);

    await assert.rejects(mutations.likeLabeler(labelerInfo));

    const stored = dataStore.$labelerInfo.get(labelerDid);
    assert.deepEqual(patchedLabelerInfo(patchStore, stored), stored);
    assert.equal(stored.likeCount, 3);
    assert.equal(stored.viewer.like, null);
  });

  it("applies an optimistic unlike and clears the like on success", async () => {
    const labelerInfo = makeLabelerInfo({
      likeCount: 4,
      viewer: { like: "at://did:plc:me/app.bsky.feed.like/abc" },
    });
    const deleteLikeRecord = mock.fn(async () => ({}));
    const { dataStore, patchStore, mutations } = setup({ deleteLikeRecord });
    dataStore.$labelerInfo.set(labelerDid, labelerInfo);

    const promise = mutations.unlikeLabeler(labelerInfo);

    const optimistic = patchedLabelerInfo(patchStore, labelerInfo);
    assert.equal(optimistic.likeCount, 3);
    assert.equal(optimistic.viewer.like, null);

    await promise;

    assert.equal(deleteLikeRecord.mock.callCount(), 1);
    const stored = dataStore.$labelerInfo.get(labelerDid);
    assert.equal(stored.viewer.like, null);
    assert.equal(stored.likeCount, 3);
    assert(!patchStore.hasPendingLabelerPatch(labelerDid));
  });
});

describe("editPost", () => {
  function editPostFixture() {
    const did = "did:plc:alice";
    const post = {
      uri: `at://${did}/app.bsky.feed.post/abc`,
      author: { did },
      cid: "old",
      indexedAt: new Date().toISOString(),
      record: { text: "helo" },
    };
    const api = {
      session: { did },
      getRecord: async () => ({ cid: post.cid, value: post.record }),
      updatePost: async () => ({ cid: "new" }),
    };
    const store = new Map([[post.uri, post]]);
    const editedPosts = new Set();
    const unconfirmedEdits = new Map();
    const mutations = new Mutations(api, {
      $posts: store,
      $editedPosts: editedPosts,
      $unconfirmedEdits: unconfirmedEdits,
    });
    return { post, api, mutations, store, editedPosts, unconfirmedEdits };
  }

  it("writes the stored record with only the text and facet offsets changed", async () => {
    const { post, api, mutations } = editPostFixture();
    const facet = (start) => ({
      index: { byteStart: start, byteEnd: start + 2 },
      features: [{ $type: "app.bsky.richtext.facet#tag", tag: "a" }],
    });
    post.record = {
      text: "#a",
      facets: [facet(0)],
      embed: { images: [] },
      reply: { parent: { uri: "p" } },
      langs: ["en"],
      createdAt: "original",
      extra: 1,
    };
    const updated = { ...post, cid: "new" };
    let written = null;
    api.updatePost = async (target, record) => {
      written = record;
      return { cid: "new" };
    };
    api.getPost = async () => updated;
    await mutations.editPost(post, "an #a");
    assert.deepEqual(written, {
      ...post.record,
      text: "an #a",
      facets: [facet(3)],
    });
  });

  it("does not write when an existing facet is missing from the new text", async () => {
    const { post, api, mutations } = editPostFixture();
    post.record = {
      text: "#a",
      facets: [
        { index: { byteStart: 0, byteEnd: 2 }, features: [{ tag: "a" }] },
      ],
    };
    api.updatePost = () => assert.fail("unexpected update");
    await assert.rejects(mutations.editPost(post, "no tag"));
  });

  it("does not write if the post changed or expired during the read", async () => {
    const { post, api, mutations } = editPostFixture();
    api.updatePost = () => assert.fail("unexpected update");
    api.getRecord = async () => ({ cid: "different" });
    await assert.rejects(mutations.editPost(post, "hello"), /changed/);
    api.getRecord = async () => {
      post.indexedAt = new Date(0).toISOString();
      return { cid: post.cid, value: post.record };
    };
    await assert.rejects(mutations.editPost(post, "hello"), /expired/);
  });

  it("reports a concurrent save without changing the store", async () => {
    const { post, api, mutations, store } = editPostFixture();
    api.updatePost = async () => {
      throw new ApiError({ status: 400, data: { error: "InvalidSwap" } });
    };
    await assert.rejects(mutations.editPost(post, "hello"), /changed/);
    assert.equal(store.get(post.uri), post);
  });

  it("leaves the post editable after a failed write so a retry can save", async (t) => {
    const { post, api, mutations, store, editedPosts } = editPostFixture();
    const updated = { ...post, cid: "new", record: { text: "hello" } };
    t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
    let writes = 0;
    api.updatePost = async () => {
      writes++;
      if (writes === 1) {
        throw new TypeError("network");
      }
      return { cid: "new" };
    };
    api.getPost = async () => updated;
    await assert.rejects(mutations.editPost(post, "hello"), (error) => {
      assert(error instanceof PostEditError);
      assert(!(error instanceof PostEditLockedError));
      return true;
    });
    assert(!editedPosts.has(post.uri));
    assert.equal(await mutations.editPost(post, "hello"), updated);
    assert.equal(writes, 2);
    assert.equal(store.get(post.uri), updated);
  });

  it("does not write again when a retry finds the failed write was saved", async () => {
    const { post, api, mutations } = editPostFixture();
    let writes = 0;
    api.updatePost = async () => {
      writes++;
      api.getRecord = async () => ({ cid: "new", value: post.record });
      throw new TypeError("network");
    };
    await assert.rejects(mutations.editPost(post, "hello"), /Try saving again/);
    await assert.rejects(mutations.editPost(post, "hello"), /changed/);
    assert.equal(writes, 1);
  });

  it("retries stale and transient reads and publishes only the confirmed CID", async (t) => {
    const { post, api, mutations, store, editedPosts } = editPostFixture();
    const updated = { ...post, cid: "new", record: { text: "hello" } };
    let calls = 0;
    t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
    api.getPost = async () => {
      assert.equal(store.get(post.uri), post);
      calls++;
      if (calls === 1) {
        throw new TypeError("network");
      }
      if (calls === 2) {
        throw new ApiError({ status: 400, data: { error: "InvalidRequest" } });
      }
      return calls === 3 ? post : updated;
    };
    assert.equal(await mutations.editPost(post, "hello"), updated);
    assert.equal(store.get(post.uri), updated);
    assert(editedPosts.has(post.uri));
    await assert.rejects(mutations.editPost(updated, "second"), /no longer/);
  });

  it("unconfirmed write never replaces the cached post or repeats the write", async (t) => {
    const { post, api, mutations, store, unconfirmedEdits } = editPostFixture();
    t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
    let writes = 0;
    api.updatePost = async () => {
      writes++;
      return { cid: "new" };
    };
    api.getPost = async () => post;
    await assert.rejects(mutations.editPost(post, "hello"), /not confirmed/);
    assert(unconfirmedEdits.has(post.uri));
    await assert.rejects(mutations.editPost(post, "again"), /no longer/);
    assert.equal(writes, 1);
    assert.equal(store.get(post.uri), post);
  });

  it("buildEditedPostRecord supports image alts, languages, and additive warnings", () => {
    const record = {
      text: "Photo",
      langs: ["en"],
      labels: {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "nudity" }],
      },
      embed: {
        $type: "app.bsky.embed.images",
        images: [{ alt: "Old", image: { ref: { $link: "bafy1" } } }],
      },
    };
    const updated = buildEditedPostRecord(record, {
      text: "Photo",
      imageAlts: ["  New alt  "],
      langs: ["en", "fr"],
      labelValues: ["nudity", "graphic-media"],
    });
    assert.equal(updated.embed.images[0].alt, "New alt");
    assert.deepEqual(updated.langs, ["en", "fr"]);
    assert.deepEqual(
      updated.labels.values.map((v) => v.val),
      ["nudity", "graphic-media"],
    );
    assert.throws(
      () =>
        buildEditedPostRecord(record, {
          text: "Photo",
          labelValues: [],
        }),
      /cannot be removed/,
    );
    assert.throws(
      () =>
        buildEditedPostRecord(record, {
          text: "Photo",
          langs: ["en", "fr", "de", "es"],
        }),
      /up to 3/,
    );
    assert.throws(
      () =>
        buildEditedPostRecord(record, {
          text: "Photo",
          langs: ["invalid-code"],
        }),
      /Invalid language/,
    );
    assert.throws(
      () => buildEditedPostRecord(record, { text: "Photo" }),
      /Make a change/,
    );
  });

  it("rejects editing when current account is younger than 7 days", async () => {
    const { post, api, mutations } = editPostFixture();
    mutations.dataStore.$currentUser = {
      get: () => ({
        createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      }),
    };
    api.updatePost = () => assert.fail("unexpected update");
    await assert.rejects(mutations.editPost(post, "hello"), /7 days/);
  });

  it("confirmPendingPostEdit checks read-only and clears on confirm or rejection", async () => {
    const { post, api, mutations, store, unconfirmedEdits } = editPostFixture();
    api.updatePost = () => assert.fail("unexpected write");
    unconfirmedEdits.set(post.uri, {
      savedCid: "new",
      previousCid: "old",
      editedAt: Date.now(),
    });
    api.getPost = async () => post;
    assert.equal(
      (await mutations.confirmPendingPostEdit(post)).status,
      "pending",
    );
    assert(unconfirmedEdits.has(post.uri));

    const updated = { ...post, cid: "new", editedAt: new Date().toISOString() };
    api.getPost = async () => updated;
    const confirmed = await mutations.confirmPendingPostEdit(post);
    assert.equal(confirmed.status, "confirmed");
    assert.equal(store.get(post.uri), updated);
    assert(!unconfirmedEdits.has(post.uri));

    unconfirmedEdits.set(post.uri, {
      savedCid: "new",
      previousCid: "old",
      editedAt: Date.now() - 7 * 60 * 1000,
    });
    api.getPost = async () => post;
    assert.equal(
      (await mutations.confirmPendingPostEdit(post)).status,
      "rejected",
    );
    assert(!unconfirmedEdits.has(post.uri));
  });
});
