import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { ProfileInteractionHandler } from "/js/profileInteractionHandler.js";
import { haptics } from "/js/haptics.js";
import { createProfile } from "../../shared/factories.js";

describe("ProfileInteractionHandler - follow feed feedback", () => {
  const profile = createProfile({
    did: "did:plc:alice",
    handle: "alice.test",
    displayName: "Alice",
  });
  const fromPostUri = "at://did:plc:alice/app.bsky.feed.post/1";
  const feedAttribution = {
    feedProxyUrl: "did:web:feed.example#bsky_fg",
    feedContext: "ctx",
    reqId: "req-1",
    viewContext: "thread",
  };

  let handler;
  let followProfile;
  let sendFollow;

  beforeEach((t) => {
    t.mock.method(haptics, "impactMedium", () => Promise.resolve());
    t.mock.method(console, "error", () => {});
    followProfile = mock.fn(async () => {});
    sendFollow = mock.fn(async () => {});
    handler = new ProfileInteractionHandler(
      { mutations: { followProfile } },
      null,
      { sendFollow },
    );
  });

  it("sends a follow from the post with the attribution after following", async () => {
    await handler.handleFollow(profile, true, { feedAttribution, fromPostUri });
    assert.deepEqual(
      sendFollow.mock.calls.map((call) => call.arguments),
      [[feedAttribution, fromPostUri]],
    );
  });

  it("sends nothing without a feed attribution", async () => {
    await handler.handleFollow(profile, true);
    assert.deepEqual(sendFollow.mock.callCount(), 0);
  });

  it("sends nothing when the follow fails", async () => {
    followProfile.mock.mockImplementation(async () => {
      throw new Error("failed");
    });
    await handler.handleFollow(profile, true, { feedAttribution, fromPostUri });
    assert.deepEqual(sendFollow.mock.callCount(), 0);
  });
});
