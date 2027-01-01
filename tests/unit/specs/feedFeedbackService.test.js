import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { FeedFeedbackService } from "/js/feedFeedbackService.js";
import { flushMicrotasks } from "../testHelpers.js";

describe("FeedFeedbackService", () => {
  const originalSetTimeout = globalThis.setTimeout;
  const postUri = "at://did:plc:alice/app.bsky.feed.post/1";
  const attribution = {
    feedProxyUrl: "did:web:feed.example#bsky_fg",
    feedContext: "ctx",
    reqId: "req-1",
  };

  let sendInteractions;
  let service;

  beforeEach(() => {
    globalThis.setTimeout = (fn) => originalSetTimeout(fn, 0);
    sendInteractions = mock.fn(async () => {});
    service = new FeedFeedbackService({ sendInteractions });
  });

  afterEach(() => {
    globalThis.setTimeout = originalSetTimeout;
  });

  for (const [method, event] of [
    ["sendSeen", "app.bsky.feed.defs#interactionSeen"],
    ["sendLike", "app.bsky.feed.defs#interactionLike"],
    ["sendRepost", "app.bsky.feed.defs#interactionRepost"],
    ["sendReply", "app.bsky.feed.defs#interactionReply"],
    ["sendQuote", "app.bsky.feed.defs#interactionQuote"],
    ["sendFollow", "app.bsky.feed.defs#interactionFollow"],
    ["sendRequestLess", "app.bsky.feed.defs#requestLess"],
    ["sendRequestMore", "app.bsky.feed.defs#requestMore"],
  ]) {
    it(`${method} sends ${event}`, async () => {
      await service[method](attribution, postUri);
      assert.deepEqual(sendInteractions.mock.calls[0].arguments, [
        [{ item: postUri, event, feedContext: "ctx", reqId: "req-1" }],
        "did:web:feed.example#bsky_fg",
        { keepalive: false },
      ]);
    });
  }

  it("includes the view context when the attribution has one", async () => {
    await service.sendLike({ ...attribution, viewContext: "thread" }, postUri);
    assert.deepEqual(sendInteractions.mock.calls[0].arguments[0], [
      {
        item: postUri,
        event: "app.bsky.feed.defs#interactionLike",
        feedContext: "ctx",
        reqId: "req-1",
        viewContext: "thread",
      },
    ]);
  });

  it("batches interactions for the same feed into one request", async () => {
    await Promise.all([
      service.sendSeen(attribution, postUri),
      service.sendLike(attribution, postUri),
    ]);
    assert.deepEqual(
      sendInteractions.mock.calls.map((call) => call.arguments),
      [
        [
          [
            {
              item: postUri,
              event: "app.bsky.feed.defs#interactionSeen",
              feedContext: "ctx",
              reqId: "req-1",
            },
            {
              item: postUri,
              event: "app.bsky.feed.defs#interactionLike",
              feedContext: "ctx",
              reqId: "req-1",
            },
          ],
          "did:web:feed.example#bsky_fg",
          { keepalive: false },
        ],
      ],
    );
  });

  it("sends to each feed's proxy separately", async () => {
    const otherAttribution = {
      ...attribution,
      feedProxyUrl: "did:web:other.example#bsky_fg",
    };
    await Promise.all([
      service.sendLike(attribution, postUri),
      service.sendLike(otherAttribution, postUri),
    ]);
    assert.deepEqual(
      sendInteractions.mock.calls.map((call) => call.arguments[1]).sort(),
      ["did:web:feed.example#bsky_fg", "did:web:other.example#bsky_fg"],
    );
  });

  it("drops an interaction that is already queued or sent", async () => {
    const sendLike = () => service.sendLike(attribution, postUri);
    await Promise.all([sendLike(), sendLike()]);
    await sendLike();
    assert.deepEqual(sendInteractions.mock.callCount(), 1);
    assert.deepEqual(sendInteractions.mock.calls[0].arguments[0].length, 1);
  });

  it("sends interactions queued while a batch is in flight as a second batch", async () => {
    let releaseFirstBatch;
    sendInteractions.mock.mockImplementationOnce(
      () => new Promise((resolve) => (releaseFirstBatch = resolve)),
    );
    const sendSeen = (uri) => service.sendSeen(attribution, uri);
    const firstPromise = sendSeen(postUri);
    await new Promise((resolve) => originalSetTimeout(resolve, 0));
    assert.deepEqual(sendInteractions.mock.callCount(), 1);
    const otherPostUri = "at://did:plc:bob/app.bsky.feed.post/2";
    const secondPromise = sendSeen(otherPostUri);
    releaseFirstBatch();
    await Promise.all([firstPromise, secondPromise]);
    assert.deepEqual(sendInteractions.mock.callCount(), 2);
    assert.deepEqual(
      sendInteractions.mock.calls[1].arguments[0].map(
        (interaction) => interaction.item,
      ),
      [otherPostUri],
    );
  });
});

describe("FeedFeedbackService - flushing", () => {
  const postUri = "at://did:plc:alice/app.bsky.feed.post/1";
  const otherPostUri = "at://did:plc:bob/app.bsky.feed.post/2";
  const attribution = {
    feedProxyUrl: "did:web:feed.example#bsky_fg",
    feedContext: "ctx",
    reqId: "req-1",
  };

  let sendInteractions;
  let service;

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout"] });
    sendInteractions = mock.fn(async () => {});
    service = new FeedFeedbackService({ sendInteractions });
  });

  afterEach(() => {
    mock.timers.reset();
  });

  function sentBatches() {
    return sendInteractions.mock.calls.map(
      ({ arguments: [interactions, , options] }) => [
        interactions.map((interaction) => interaction.event),
        options,
      ],
    );
  }

  it("holds interactions until the batch timeout", async () => {
    service.sendLike(attribution, postUri);
    await flushMicrotasks();
    assert.deepEqual(sentBatches(), []);
    mock.timers.tick(2000);
    await flushMicrotasks();
    assert.deepEqual(sentBatches(), [
      [["app.bsky.feed.defs#interactionLike"], { keepalive: false }],
    ]);
  });

  it("sends a request-less right away, along with anything queued", async () => {
    service.sendLike(attribution, postUri);
    await service.sendRequestLess(attribution, otherPostUri);
    assert.deepEqual(sentBatches(), [
      [
        [
          "app.bsky.feed.defs#interactionLike",
          "app.bsky.feed.defs#requestLess",
        ],
        { keepalive: false },
      ],
    ]);
  });

  it("sends a request-more queued during an in-flight batch without waiting", async () => {
    let releaseFirstBatch;
    sendInteractions.mock.mockImplementationOnce(
      () => new Promise((resolve) => (releaseFirstBatch = resolve)),
    );
    const firstPromise = service.sendRequestLess(attribution, postUri);
    await flushMicrotasks();
    const secondPromise = service.sendRequestMore(attribution, otherPostUri);
    releaseFirstBatch();
    await Promise.all([firstPromise, secondPromise]);
    assert.deepEqual(sentBatches(), [
      [["app.bsky.feed.defs#requestLess"], { keepalive: false }],
      [["app.bsky.feed.defs#requestMore"], { keepalive: false }],
    ]);
  });

  it("flushAll sends every feed's queue with keepalive", async () => {
    const otherAttribution = {
      ...attribution,
      feedProxyUrl: "did:web:other.example#bsky_fg",
    };
    const pending = [
      service.sendSeen(attribution, postUri),
      service.sendLike(otherAttribution, postUri),
    ];
    service.flushAll({ keepalive: true });
    await Promise.all(pending);
    assert.deepEqual(
      sendInteractions.mock.calls.map(
        ({ arguments: [, feedProxyUrl, options] }) => [feedProxyUrl, options],
      ),
      [
        ["did:web:feed.example#bsky_fg", { keepalive: true }],
        ["did:web:other.example#bsky_fg", { keepalive: true }],
      ],
    );
  });

  it("sends later batches without keepalive after a keepalive flush", async () => {
    const first = service.sendLike(attribution, postUri);
    service.flushAll({ keepalive: true });
    await first;
    const second = service.sendLike(attribution, otherPostUri);
    await flushMicrotasks();
    mock.timers.tick(2000);
    await second;
    assert.deepEqual(sentBatches(), [
      [["app.bsky.feed.defs#interactionLike"], { keepalive: true }],
      [["app.bsky.feed.defs#interactionLike"], { keepalive: false }],
    ]);
  });

  it("flushAll does nothing when no interactions are queued", async () => {
    await service.sendRequestLess(attribution, postUri);
    service.flushAll({ keepalive: true });
    await flushMicrotasks();
    assert.deepEqual(sendInteractions.mock.callCount(), 1);
  });

  describe("flushOnPageHide", () => {
    let visibilityState;

    beforeEach(() => {
      visibilityState = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visibilityState,
      });
      service.flushOnPageHide();
    });

    afterEach(() => {
      delete document.visibilityState;
    });

    function changeVisibility(state) {
      visibilityState = state;
      document.dispatchEvent(new window.Event("visibilitychange"));
    }

    it("flushes queued interactions with keepalive when the page is hidden", async () => {
      const pending = service.sendLike(attribution, postUri);
      changeVisibility("hidden");
      await pending;
      assert.deepEqual(sentBatches(), [
        [["app.bsky.feed.defs#interactionLike"], { keepalive: true }],
      ]);
    });

    it("keeps waiting when the page becomes visible", async () => {
      service.sendLike(attribution, postUri);
      changeVisibility("visible");
      await flushMicrotasks();
      assert.deepEqual(sentBatches(), []);
    });
  });
});
