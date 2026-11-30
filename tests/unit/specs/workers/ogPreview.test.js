import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  isPersonVisit,
  previewForPath,
} from "../../../../workers/og-preview/preview.js";
import {
  createPost,
  createProfile,
  createThreadViewPost,
} from "../../../shared/factories.js";

const DID = "did:plc:alice";
const AVATAR = "https://cdn.example/img/avatar/plain/did:plc:alice/avatar@jpeg";
const POST_URI = `at://${DID}/app.bsky.feed.post/3abc`;

function label(val) {
  return { src: DID, uri: `at://${DID}`, val, cts: "2025-01-01T00:00:00.000Z" };
}

function profileApi(profile) {
  return mock.fn(async (method, params) => {
    assert.equal(method, "app.bsky.actor.getProfile");
    return params.actor === profile.handle ? profile : null;
  });
}

function postApi(post) {
  return mock.fn(async (method, params) => {
    assert.equal(method, "app.bsky.feed.getPostThread");
    return params.uri === `at://alice.test/app.bsky.feed.post/3abc`
      ? { thread: createThreadViewPost({ post }) }
      : null;
  });
}

function alicePost(options) {
  return createPost({
    uri: POST_URI,
    authorHandle: "alice.test",
    authorDisplayName: "Alice",
    authorAvatar: AVATAR,
    text: "Hello world",
    ...options,
  });
}

function request(headers) {
  return new Request("https://app.example/profile/alice.test", { headers });
}

describe("og preview", () => {
  describe("isPersonVisit", () => {
    it("treats a browser navigation as a person", () => {
      assert(
        isPersonVisit(
          request({
            "sec-fetch-mode": "navigate",
            "user-agent": "Mozilla/5.0 (Macintosh) Safari/605.1.15",
          }),
        ),
      );
    });

    it("treats a plain fetch as a previewer", () => {
      assert(!isPersonVisit(request({ "user-agent": "curl/8.7.1" })));
    });

    it("treats a navigation from a named previewer as a previewer", () => {
      assert(
        !isPersonVisit(
          request({
            "sec-fetch-mode": "navigate",
            "user-agent":
              "Mozilla/5.0 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
          }),
        ),
      );
    });
  });

  describe("profile previews", () => {
    it("previews a profile with its name, bio and avatar", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        displayName: "Alice",
        description: "  Just Alice  ",
        avatar: AVATAR,
      });
      const preview = await previewForPath(
        "/profile/alice.test",
        profileApi(profile),
      );
      assert.deepEqual(preview, {
        type: "profile",
        title: "Alice (@alice.test)",
        description: "Just Alice",
        image: { url: AVATAR, alt: null },
        largeImage: false,
      });
    });

    it("uses the handle alone when there's no display name", async () => {
      const profile = createProfile({ did: DID, handle: "alice.test" });
      const preview = await previewForPath(
        "/profile/alice.test",
        profileApi(profile),
      );
      assert.equal(preview.title, "@alice.test");
      assert.equal(preview.image, null);
    });

    it("clips long bios", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        description: "🙂".repeat(400),
      });
      const preview = await previewForPath(
        "/profile/alice.test",
        profileApi(profile),
      );
      assert.equal(preview.description, "🙂".repeat(299) + "…");
    });

    for (const val of ["!hide", "!no-unauthenticated"]) {
      it(`returns no preview for a ${val} profile`, async () => {
        const profile = createProfile({
          did: DID,
          handle: "alice.test",
          labels: [label(val)],
        });
        assert.equal(
          await previewForPath("/profile/alice.test", profileApi(profile)),
          null,
        );
      });
    }

    it("leaves out the avatar of an adult-labeled profile", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        avatar: AVATAR,
        labels: [label("porn")],
      });
      const preview = await previewForPath(
        "/profile/alice.test",
        profileApi(profile),
      );
      assert.equal(preview.image, null);
    });

    it("returns no preview for a missing profile", async () => {
      const profile = createProfile({ did: DID, handle: "alice.test" });
      assert.equal(
        await previewForPath("/profile/bob.test", profileApi(profile)),
        null,
      );
    });
  });

  describe("post previews", () => {
    it("previews a post with its first image, large", async () => {
      const post = alicePost({
        embed: {
          $type: "app.bsky.embed.images#view",
          images: [
            {
              thumb: "https://cdn.example/thumb1",
              fullsize: "https://cdn.example/full1",
              alt: "A cat",
            },
            {
              thumb: "https://cdn.example/thumb2",
              fullsize: "https://cdn.example/full2",
              alt: "",
            },
          ],
        },
      });
      const preview = await previewForPath(
        "/profile/alice.test/post/3abc",
        postApi(post),
      );
      assert.deepEqual(preview, {
        type: "article",
        title: "Alice (@alice.test)",
        description: "Hello world",
        image: { url: "https://cdn.example/full1", alt: "A cat" },
        largeImage: true,
      });
    });

    it("uses a video's thumbnail", async () => {
      const post = alicePost({
        embed: {
          $type: "app.bsky.embed.video#view",
          thumbnail: "https://video.example/thumbnail.jpg",
          alt: "A video",
        },
      });
      const preview = await previewForPath(
        "/profile/alice.test/post/3abc",
        postApi(post),
      );
      assert.deepEqual(preview.image, {
        url: "https://video.example/thumbnail.jpg",
        alt: "A video",
      });
      assert.equal(preview.largeImage, true);
    });

    it("uses the media of a quote with media", async () => {
      const post = alicePost({
        embed: {
          $type: "app.bsky.embed.recordWithMedia#view",
          media: {
            $type: "app.bsky.embed.external#view",
            external: {
              uri: "https://example.com",
              title: "",
              description: "",
              thumb: "https://cdn.example/link-thumb",
            },
          },
          record: { record: {} },
        },
      });
      const preview = await previewForPath(
        "/profile/alice.test/post/3abc",
        postApi(post),
      );
      assert.deepEqual(preview.image, {
        url: "https://cdn.example/link-thumb",
        alt: null,
      });
    });

    it("falls back to the author's avatar, small", async () => {
      const preview = await previewForPath(
        "/profile/alice.test/post/3abc",
        postApi(alicePost({})),
      );
      assert.deepEqual(preview.image, { url: AVATAR, alt: null });
      assert.equal(preview.largeImage, false);
    });

    it("leaves out pictures on adult-labeled posts", async () => {
      const post = alicePost({
        labels: [label("sexual")],
        embed: {
          $type: "app.bsky.embed.images#view",
          images: [
            {
              thumb: "https://cdn.example/t",
              fullsize: "https://cdn.example/f",
              alt: "",
            },
          ],
        },
      });
      const preview = await previewForPath(
        "/profile/alice.test/post/3abc",
        postApi(post),
      );
      assert.equal(preview.image, null);
      assert.equal(preview.largeImage, false);
      assert.equal(preview.description, "Hello world");
    });

    it("returns no preview for a hidden post", async () => {
      const post = alicePost({ labels: [label("!hide")] });
      assert.equal(
        await previewForPath("/profile/alice.test/post/3abc", postApi(post)),
        null,
      );
    });

    it("returns no preview when the author opted out of logged-out views", async () => {
      const post = alicePost({ authorLabels: [label("!no-unauthenticated")] });
      assert.equal(
        await previewForPath("/profile/alice.test/post/3abc", postApi(post)),
        null,
      );
    });

    it("returns no preview for a post that isn't found", async () => {
      const fetchJson = mock.fn(async () => ({
        thread: {
          $type: "app.bsky.feed.defs#notFoundPost",
          uri: POST_URI,
          notFound: true,
        },
      }));
      assert.equal(
        await previewForPath("/profile/alice.test/post/3abc", fetchJson),
        null,
      );
    });
  });

  describe("paths", () => {
    for (const pathname of [
      "/",
      "/search",
      "/profile/alice.test/followers",
      "/profile/alice.test/post/3abc/likes",
      "/profile/alice.test/feed/whats-hot",
    ]) {
      it(`returns no preview for ${pathname} without calling the API`, async () => {
        const fetchJson = mock.fn();
        assert.equal(await previewForPath(pathname, fetchJson), null);
        assert.equal(fetchJson.mock.callCount(), 0);
      });
    }

    it("decodes encoded DIDs", async () => {
      const fetchJson = mock.fn(async () => null);
      await previewForPath("/profile/did%3Aplc%3Aalice", fetchJson);
      assert.deepEqual(fetchJson.mock.calls[0].arguments, [
        "app.bsky.actor.getProfile",
        { actor: DID },
      ]);
    });
  });
});
