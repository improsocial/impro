import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Api, ApiError } from "/js/api.js";
import { getPostUrisFromNotifications } from "/js/dataHelpers.js";
import { Requests } from "/js/dataLayer/requests.js";
import { DataStore } from "/js/dataLayer/dataStore.js";
import { createSessionState } from "/js/dataLayer/sessionState.js";
import { DraftMediaStore } from "/js/drafts.js";
import { Preferences } from "/js/preferences.js";
import { EventEmitter } from "/js/eventEmitter.js";

const POST_URI = "at://did:plc:spam/app.bsky.feed.post/3n5jur4xqjp2s";
const FAKE_PARENT_URI = "at://did:plc:spam/core.shadow.feed.post/3n5jur4xqjp2s";
const PROFILE_URI = "at://did:plc:spam/app.bsky.actor.profile/self";

function createMockResponse(data, { status = 200, statusText = "OK" } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    url: "https://test.example.com/xrpc/app.bsky.feed.getPosts",
    json: async () => data,
  };
}

// Mimics Bluesky's AppView: only app.bsky.feed.post URIs resolve, while any
// URI in another collection (or listed in extraFailingUris) fails the batch.
function createAppViewLikeApi({ extraFailingUris = new Set(), onBatch } = {}) {
  const batches = [];
  const api = new Api({
    serviceEndpoint: "https://test.example.com",
    fetch: async (url) => {
      const parsed = new URL(url);
      const uris = parsed.searchParams.getAll("uris");
      batches.push(uris);
      onBatch?.(uris);
      const hasFailingUri = uris.some(
        (uri) =>
          uri.split("/")[3] !== "app.bsky.feed.post" ||
          extraFailingUris.has(uri),
      );
      if (hasFailingUri) {
        return createMockResponse(
          { error: "InternalServerError", message: "Internal Server Error" },
          { status: 500, statusText: "Internal Server Error" },
        );
      }
      return createMockResponse({
        posts: uris.map((uri) => ({ uri, record: { text: uri } })),
      });
    },
  });
  return { api, batches };
}

function createRequestsWithApi(api) {
  const dataStore = new DataStore(createSessionState(null));
  const requests = new Requests(
    api,
    dataStore,
    {
      requirePreferences: () => Preferences.createLoggedOutPreferences(),
    },
    new DraftMediaStore("test-media"),
    new EventEmitter(),
    { getLinks: async () => [] },
  );
  return { requests, dataStore };
}

describe("getPostUrisFromNotifications collection filtering", () => {
  it("only returns app.bsky.feed.post URIs for reply, mention and quote notifications", () => {
    const notifications = [
      {
        reason: "mention",
        uri: POST_URI,
        reasonSubject: FAKE_PARENT_URI,
        record: {
          reply: {
            parent: { uri: FAKE_PARENT_URI, cid: "bafyfake" },
            root: { uri: FAKE_PARENT_URI, cid: "bafyfake" },
          },
        },
      },
      {
        reason: "reply",
        uri: "at://did:plc:other/app.bsky.feed.post/reply1",
        reasonSubject: "at://did:plc:other/app.bsky.feed.post/parent1",
        record: {
          reply: {
            parent: { uri: "at://did:plc:other/app.bsky.feed.post/parent1" },
            root: { uri: PROFILE_URI },
          },
        },
      },
      {
        reason: "quote",
        uri: "at://did:plc:other/app.bsky.feed.post/quote1",
        reasonSubject: "at://did:plc:other/community.blacksky.feed.post/c1",
        record: {},
      },
    ];

    assert.deepEqual(getPostUrisFromNotifications(notifications), [
      POST_URI,
      "at://did:plc:other/app.bsky.feed.post/reply1",
      "at://did:plc:other/app.bsky.feed.post/parent1",
      "at://did:plc:other/app.bsky.feed.post/quote1",
    ]);
  });

  it("ignores non-string URIs in notification records", () => {
    const notifications = [
      {
        reason: "mention",
        uri: POST_URI,
        reasonSubject: null,
        record: {
          reply: {
            parent: { uri: 123 },
            root: { uri: "not an at-uri" },
          },
        },
      },
    ];

    assert.deepEqual(getPostUrisFromNotifications(notifications), [POST_URI]);
  });
});

describe("getPosts non-post URI handling and batch failure recovery", () => {
  it("skips non-app.bsky.feed.post URIs instead of sending them to the appview", async () => {
    const { api, batches } = createAppViewLikeApi();

    const result = await api.getPosts([POST_URI, FAKE_PARENT_URI, PROFILE_URI]);

    assert.deepEqual(
      result.map((post) => post.uri),
      [POST_URI],
    );
    assert.deepEqual(batches, [[POST_URI]]);
  });

  it("skips handle-authority and malformed URIs without a fallback fanout", async () => {
    const { api, batches } = createAppViewLikeApi();
    const handleAuthorityUri = "at://bsky.app/app.bsky.feed.post/3m47r3v7spm2b";
    const badDidUri = "at://not-a-did/app.bsky.feed.post/1";
    const badRkeyUri = "at://did:plc:spam/app.bsky.feed.post/has space";

    const result = await api.getPosts([
      POST_URI,
      handleAuthorityUri,
      badDidUri,
      badRkeyUri,
    ]);

    assert.deepEqual(
      result.map((post) => post.uri),
      [POST_URI],
    );
    // Filtered upfront, so no per-URI fallback was spent on them.
    assert.deepEqual(batches, [[POST_URI]]);
  });

  it("keeps posts from good batches and recovers the rest when one batch has a failing post URI", async () => {
    const goodBatchA = Array.from(
      { length: 25 },
      (_, i) => `at://did:plc:a/app.bsky.feed.post/a${i}`,
    );
    const badPostUri = "at://did:plc:b/app.bsky.feed.post/bad";
    const goodBatchB = Array.from(
      { length: 24 },
      (_, i) => `at://did:plc:b/app.bsky.feed.post/b${i}`,
    );
    const allUris = [...goodBatchA, badPostUri, ...goodBatchB];

    const { api, batches } = createAppViewLikeApi({
      extraFailingUris: new Set([badPostUri]),
    });

    const result = await api.getPosts(allUris);

    assert.deepEqual(
      result.map((post) => post.uri),
      [...goodBatchA, ...goodBatchB],
    );
    // Both initial 25-item batches are tried once; only the failing second
    // batch falls back to per-URI requests, and batch 1 is not re-fetched.
    assert.deepEqual(batches.slice(0, 2), [
      goodBatchA,
      [badPostUri, ...goodBatchB],
    ]);
    assert.ok(batches.slice(2).every((b) => b.length === 1));
    assert.equal(batches.length, 2 + goodBatchB.length + 1);
  });

  it("still throws when a single-URI request fails with a 500 (e.g. getPost on a missing post)", async () => {
    const badPostUri = "at://did:plc:b/app.bsky.feed.post/bad";
    const { api } = createAppViewLikeApi({
      extraFailingUris: new Set([badPostUri]),
    });

    await assert.rejects(
      () => api.getPost(badPostUri),
      (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 500);
        return true;
      },
    );
  });

  it("still throws on network (TypeError) failures instead of swallowing them", async () => {
    let calls = 0;
    const api = new Api({
      serviceEndpoint: "https://test.example.com",
      fetch: async () => {
        calls++;
        throw new TypeError("fetch failed");
      },
    });

    await assert.rejects(
      () =>
        api.getPosts([
          "at://did:plc:a/app.bsky.feed.post/1",
          "at://did:plc:a/app.bsky.feed.post/2",
        ]),
      (error) => {
        assert.ok(error instanceof TypeError);
        return true;
      },
    );
    assert.equal(calls, 1);
  });

  it("still throws on auth errors (401) without retrying them per URI", async () => {
    let calls = 0;
    const api = new Api({
      serviceEndpoint: "https://test.example.com",
      fetch: async () => {
        calls++;
        return createMockResponse(
          {
            error: "AuthenticationRequired",
            message: "Authentication Required",
          },
          { status: 401, statusText: "Unauthorized" },
        );
      },
    });

    await assert.rejects(
      () =>
        api.getPosts([
          "at://did:plc:a/app.bsky.feed.post/1",
          "at://did:plc:a/app.bsky.feed.post/2",
        ]),
      (error) => error instanceof ApiError && error.status === 401,
    );
    assert.equal(calls, 1);
  });

  it("still throws when every sub-batch fails (e.g. AppView outage), with bounded requests", async () => {
    let calls = 0;
    const api = new Api({
      serviceEndpoint: "https://test.example.com",
      fetch: async () => {
        calls++;
        return createMockResponse(
          { error: "InternalServerError", message: "Internal Server Error" },
          { status: 500, statusText: "Internal Server Error" },
        );
      },
    });

    await assert.rejects(
      () =>
        api.getPosts(
          Array.from(
            { length: 25 },
            (_, i) => `at://did:plc:a/app.bsky.feed.post/${i}`,
          ),
        ),
      (error) => error instanceof ApiError && error.status === 500,
    );
    assert.ok(calls <= 26, `outage made too many requests: ${calls}`);
  });

  it("getPost on a non-post URI rejects without calling the appview", async () => {
    const { api, batches } = createAppViewLikeApi();
    await assert.rejects(() => api.getPost(FAKE_PARENT_URI), /Post not found/);
    assert.deepEqual(batches, []);
  });
});

describe("loadNotifications with poisoned reply refs", () => {
  it("loads mention notifications without requesting non-post reply refs", async () => {
    const fakeRoot = "at://did:plc:spam/chain.queue.feed.post/3n5jurl42dn2s";
    const { api } = createAppViewLikeApi();
    const { requests, dataStore } = createRequestsWithApi(api);
    const author = { did: "did:plc:spam", handle: "spam.test" };
    api.getNotifications = async () => ({
      notifications: [
        {
          reason: "mention",
          uri: POST_URI,
          reasonSubject: fakeRoot,
          author,
          cid: "bafymention",
          indexedAt: "2026-12-26T00:40:00.000Z",
          isRead: false,
          labels: [],
          record: {
            $type: "app.bsky.feed.post",
            text: "spam mention",
            createdAt: "2026-12-26T00:40:00.000Z",
            reply: {
              parent: { uri: fakeRoot, cid: "bafyfakeroot" },
              root: { uri: fakeRoot, cid: "bafyfakeroot" },
            },
          },
        },
      ],
      cursor: "next",
      seenAt: "2026-12-26T00:41:00.000Z",
    });

    await requests.loadNotifications();

    assert.equal(requests.statusStore.getError("loadNotifications"), null);
    const stored = dataStore.$notifications.get();
    assert.ok(stored, "notifications page should be written to the store");
    assert.equal(stored.notifications.length, 1);
    assert.equal(stored.notifications[0].uri, POST_URI);
    assert.ok(dataStore.$posts.get(POST_URI));
  });

  it("loads a thread with blocked replies when backlinks include non-post collections", async () => {
    const rootUri = "at://did:plc:root/app.bsky.feed.post/root1";
    const fakeBacklink = {
      did: "did:plc:spam",
      collection: "core.shadow.feed.post",
      rkey: "3n5jur4xqjp2s",
    };
    const { api } = createAppViewLikeApi();
    api.getPostThread = async () => ({
      $type: "app.bsky.feed.defs#threadViewPost",
      post: {
        $type: "app.bsky.feed.defs#postView",
        uri: rootUri,
        cid: "bafyroot",
        author: { did: "did:plc:root", handle: "root.test" },
        record: { text: "root" },
        replyCount: 1,
      },
      replies: [],
    });
    api.getPostThreadOther = async () => [];
    const { requests, dataStore } = createRequestsWithApi(api);
    requests.constellation.getLinks = async ({ source }) => {
      if (source === "app.bsky.feed.post:reply.parent.uri") {
        return [fakeBacklink];
      }
      return [];
    };

    await requests.loadPostThread(rootUri);
    assert.equal(
      requests.statusStore.getError(`loadPostThread-${rootUri}`),
      null,
    );
    assert.ok(dataStore.$posts.get(rootUri));
  });
});
