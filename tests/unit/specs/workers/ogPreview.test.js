import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  isPersonVisit,
  previewForPath,
} from "../../../../workers/og-preview/preview.js";
import {
  createFeedGenerator,
  createList,
  createPost,
  createProfile,
  createStarterPack,
  createThreadViewPost,
} from "../../../shared/factories.js";

const DID = "did:plc:alice";
const AVATAR = "https://cdn.example/img/avatar/plain/did:plc:alice/avatar@jpeg";
const AVATAR_THUMBNAIL =
  "https://cdn.example/img/avatar_thumbnail/plain/did:plc:alice/avatar@jpeg";
const BANNER = "https://cdn.example/img/banner/plain/did:plc:alice/banner@jpeg";
const POST_URI = `at://${DID}/app.bsky.feed.post/3abc`;

function label(val, { src = DID, neg = false } = {}) {
  return {
    src,
    uri: `at://${DID}`,
    val,
    neg,
    cts: "2025-01-01T00:00:00.000Z",
  };
}

function imagesEmbed(count) {
  return {
    $type: "app.bsky.embed.images#view",
    images: Array.from({ length: count }, (_, i) => ({
      thumb: `https://cdn.example/thumb${i}`,
      fullsize: `https://cdn.example/full${i}`,
      alt: "",
    })),
  };
}

async function postPreviewOf(post) {
  return previewForPath("/profile/alice.test/post/3abc", {
    fetchJson: postApi(post),
  });
}

function api(handlers) {
  return mock.fn(async (method, params) => handlers[method]?.(params) ?? null);
}

function aliceProfile(options) {
  return createProfile({ did: DID, handle: "alice.test", ...options });
}

function creatorApi(profile, method, view) {
  return api({
    "app.bsky.actor.getProfile": ({ actor }) =>
      actor === "alice.test" ? profile : null,
    [method]: () => view,
  });
}

async function profilePreviewOf(profile) {
  return previewForPath("/profile/alice.test", {
    fetchJson: profileApi(profile),
  });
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
    it("previews a profile with its name, bio and banner, large", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        displayName: "Alice",
        description: "Just Alice",
        avatar: AVATAR,
        banner: BANNER,
      });
      assert.deepEqual(await profilePreviewOf(profile), {
        type: "profile",
        pageTitle: "@alice.test",
        title: "Alice (@alice.test)",
        description: "Just Alice",
        images: [BANNER],
        card: "summary_large_image",
      });
    });

    it("has no picture without a banner, and a small card with an avatar", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        avatar: AVATAR,
      });
      const preview = await profilePreviewOf(profile);
      assert.deepEqual(preview.images, []);
      assert.equal(preview.card, "summary");
    });

    it("has no card without a banner or avatar", async () => {
      const profile = createProfile({ did: DID, handle: "alice.test" });
      const preview = await profilePreviewOf(profile);
      assert.equal(preview.title, "@alice.test");
      assert.equal(preview.description, null);
      assert.deepEqual(preview.images, []);
      assert.equal(preview.card, null);
    });

    it("keeps only the name of a profile that requires sign-in", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        displayName: "Alice",
        description: "Just Alice",
        banner: BANNER,
        labels: [label("!no-unauthenticated")],
      });
      const preview = await profilePreviewOf(profile);
      assert.equal(preview.title, "Alice (@alice.test)");
      assert.notEqual(preview.description, "Just Alice");
      assert.deepEqual(preview.images, []);
      assert.equal(preview.card, null);
    });

    it("ignores !no-unauthenticated applied by someone else", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        description: "Just Alice",
        labels: [label("!no-unauthenticated", { src: "did:plc:labeler" })],
      });
      const preview = await profilePreviewOf(profile);
      assert.equal(preview.description, "Just Alice");
    });

    it("returns no preview for a !hide profile", async () => {
      const profile = createProfile({
        did: DID,
        handle: "alice.test",
        labels: [label("!hide", { src: "did:plc:labeler" })],
      });
      assert.equal(await profilePreviewOf(profile), null);
    });

    it("returns no preview for a missing profile", async () => {
      const profile = createProfile({ did: DID, handle: "alice.test" });
      assert.equal(
        await previewForPath("/profile/bob.test", {
          fetchJson: profileApi(profile),
        }),
        null,
      );
    });
  });

  describe("post previews", () => {
    it("previews a post with every image's thumbnail, large", async () => {
      const post = alicePost({ embed: imagesEmbed(2) });
      assert.deepEqual(await postPreviewOf(post), {
        type: "article",
        pageTitle: "@alice.test",
        title: "Alice (@alice.test)",
        description: "Hello world",
        images: ["https://cdn.example/thumb0", "https://cdn.example/thumb1"],
        card: "summary_large_image",
      });
    });

    it("uses a gallery's image thumbnails", async () => {
      const post = alicePost({
        embed: {
          $type: "app.bsky.embed.gallery#view",
          items: [
            {
              $type: "app.bsky.embed.gallery#viewImage",
              thumbnail: "https://cdn.example/gallery-thumb",
              fullsize: "https://cdn.example/gallery-full",
              alt: "",
            },
            { $type: "app.bsky.embed.gallery#viewUnknown" },
          ],
        },
      });
      const preview = await postPreviewOf(post);
      assert.deepEqual(preview.images, ["https://cdn.example/gallery-thumb"]);
    });

    it("uses a video's thumbnail", async () => {
      const post = alicePost({
        embed: {
          $type: "app.bsky.embed.video#view",
          thumbnail: "https://video.example/thumbnail.jpg",
        },
      });
      const preview = await postPreviewOf(post);
      assert.deepEqual(preview.images, ["https://video.example/thumbnail.jpg"]);
      assert.equal(preview.card, "summary_large_image");
    });

    it("uses the media of a quote with media", async () => {
      const post = alicePost({
        embed: {
          $type: "app.bsky.embed.recordWithMedia#view",
          media: imagesEmbed(1),
          record: { record: {} },
        },
      });
      const preview = await postPreviewOf(post);
      assert.deepEqual(preview.images, ["https://cdn.example/thumb0"]);
    });

    it("falls back to the author's avatar thumbnail, small", async () => {
      const post = alicePost({
        embed: {
          $type: "app.bsky.embed.external#view",
          external: {
            uri: "https://example.com",
            title: "",
            description: "",
            thumb: "https://cdn.example/link-thumb",
          },
        },
      });
      const preview = await postPreviewOf(post);
      assert.deepEqual(preview.images, [AVATAR_THUMBNAIL]);
      assert.equal(preview.card, "summary");
    });

    for (const val of ["sexual", "sensitive", "self-harm"]) {
      it(`leaves out the media of a ${val}-labeled post`, async () => {
        const post = alicePost({
          labels: [label(val)],
          embed: imagesEmbed(1),
        });
        const preview = await postPreviewOf(post);
        assert.deepEqual(preview.images, [AVATAR_THUMBNAIL]);
        assert.equal(preview.card, "summary");
        assert.equal(preview.description, "Hello world");
      });
    }

    it("leaves out the media of a self-labeled post", async () => {
      const post = alicePost({
        recordLabels: ["porn"],
        embed: imagesEmbed(1),
      });
      const preview = await postPreviewOf(post);
      assert.deepEqual(preview.images, [AVATAR_THUMBNAIL]);
    });

    it("keeps the media when the label is negated", async () => {
      const post = alicePost({
        labels: [label("porn", { neg: true })],
        embed: imagesEmbed(1),
      });
      const preview = await postPreviewOf(post);
      assert.deepEqual(preview.images, ["https://cdn.example/thumb0"]);
    });

    it("keeps only the author of a post whose author requires sign-in", async () => {
      const post = alicePost({
        authorLabels: [label("!no-unauthenticated")],
        embed: imagesEmbed(1),
      });
      const preview = await postPreviewOf(post);
      assert.equal(preview.title, "Alice (@alice.test)");
      assert.notEqual(preview.description, "Hello world");
      assert.deepEqual(preview.images, []);
      assert.equal(preview.card, "summary");
    });

    it("leaves a quote post's text as it is", async () => {
      const post = alicePost({
        recordEmbed: {
          $type: "app.bsky.embed.record",
          record: { uri: "at://did:plc:bob/app.bsky.feed.post/1", cid: "bafy" },
        },
      });
      const preview = await postPreviewOf(post);
      assert.equal(preview.description, "Hello world");
    });

    it("doesn't clip long text", async () => {
      const text = "a".repeat(1000);
      const preview = await postPreviewOf(alicePost({ text }));
      assert.equal(preview.description, text);
    });

    it("returns no preview for a !hide post", async () => {
      const post = alicePost({
        labels: [label("!hide", { src: "did:plc:labeler" })],
      });
      assert.equal(await postPreviewOf(post), null);
    });

    it("returns no preview for a post by a !hide author", async () => {
      const post = alicePost({
        authorLabels: [label("!hide", { src: "did:plc:labeler" })],
      });
      assert.equal(await postPreviewOf(post), null);
    });

    it("previews a post whose !hide label is negated", async () => {
      const post = alicePost({
        labels: [label("!hide", { src: "did:plc:labeler", neg: true })],
      });
      assert.notEqual(await postPreviewOf(post), null);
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
        await previewForPath("/profile/alice.test/post/3abc", { fetchJson }),
        null,
      );
    });
  });

  describe("feed previews", () => {
    const feed = createFeedGenerator({
      uri: `at://${DID}/app.bsky.feed.generator/cats`,
      displayName: "Cats",
      creatorHandle: "alice.test",
      description: "All the cats",
      avatar: "https://cdn.example/feed-avatar",
    });

    it("previews a feed with its name, creator and avatar, small", async () => {
      const fetchJson = creatorApi(
        aliceProfile(),
        "app.bsky.feed.getFeedGenerator",
        {
          view: feed,
        },
      );
      const preview = await previewForPath("/profile/alice.test/feed/cats", {
        fetchJson,
      });
      assert.deepEqual(preview, {
        type: "website",
        pageTitle: "Cats by @alice.test",
        title: "Cats by @alice.test",
        description: "All the cats",
        images: ["https://cdn.example/feed-avatar"],
        card: "summary",
      });
      assert.deepEqual(fetchJson.mock.calls[1].arguments, [
        "app.bsky.feed.getFeedGenerator",
        { feed: `at://${DID}/app.bsky.feed.generator/cats` },
      ]);
    });

    it("has no picture or card without an avatar", async () => {
      const fetchJson = creatorApi(
        aliceProfile(),
        "app.bsky.feed.getFeedGenerator",
        {
          view: { ...feed, avatar: "" },
        },
      );
      const preview = await previewForPath("/profile/alice.test/feed/cats", {
        fetchJson,
      });
      assert.deepEqual(preview.images, []);
      assert.equal(preview.card, null);
    });

    it("returns no preview when the creator requires sign-in", async () => {
      const fetchJson = creatorApi(
        aliceProfile({ labels: [label("!no-unauthenticated")] }),
        "app.bsky.feed.getFeedGenerator",
        { view: feed },
      );
      assert.equal(
        await previewForPath("/profile/alice.test/feed/cats", { fetchJson }),
        null,
      );
      assert.equal(fetchJson.mock.callCount(), 1);
    });

    it("returns no preview for a !hide feed", async () => {
      const fetchJson = creatorApi(
        aliceProfile(),
        "app.bsky.feed.getFeedGenerator",
        {
          view: {
            ...feed,
            labels: [label("!hide", { src: "did:plc:labeler" })],
          },
        },
      );
      assert.equal(
        await previewForPath("/profile/alice.test/feed/cats", { fetchJson }),
        null,
      );
    });
  });

  describe("list previews", () => {
    it("previews a list with its name, creator and description", async () => {
      const list = createList({
        uri: `at://${DID}/app.bsky.graph.list/friends`,
        name: "Friends",
        creatorHandle: "alice.test",
        description: "My friends",
      });
      const fetchJson = creatorApi(aliceProfile(), "app.bsky.graph.getList", {
        list,
        items: [],
      });
      const preview = await previewForPath(
        "/profile/alice.test/lists/friends",
        { fetchJson },
      );
      assert.deepEqual(preview, {
        type: "website",
        pageTitle: "Friends by @alice.test",
        title: "Friends by @alice.test",
        description: "My friends",
        images: [],
        card: null,
      });
      assert.equal(
        fetchJson.mock.calls[1].arguments[1].list,
        `at://${DID}/app.bsky.graph.list/friends`,
      );
    });

    it("uses the list's avatar, small", async () => {
      const list = createList({
        uri: `at://${DID}/app.bsky.graph.list/friends`,
        name: "Friends",
        creatorHandle: "alice.test",
        avatar: "https://cdn.example/list-avatar",
      });
      const fetchJson = creatorApi(aliceProfile(), "app.bsky.graph.getList", {
        list,
        items: [],
      });
      const preview = await previewForPath(
        "/profile/alice.test/lists/friends",
        { fetchJson },
      );
      assert.deepEqual(preview.images, ["https://cdn.example/list-avatar"]);
      assert.equal(preview.card, "summary");
    });
  });

  describe("starter pack previews", () => {
    const starterPack = createStarterPack({
      uri: `at://${DID}/app.bsky.graph.starterpack/pack`,
      name: "Cat people",
      creatorHandle: "alice.test",
      description: "Follow these cat people",
    });

    function starterPackApi(view) {
      return api({
        "app.bsky.graph.getStarterPack": ({ starterPack: uri }) =>
          uri === "at://alice.test/app.bsky.graph.starterpack/pack"
            ? { starterPack: view }
            : null,
      });
    }

    it("previews a starter pack with its name and description, without a picture", async () => {
      const preview = await previewForPath(
        "/profile/alice.test/starter-pack/pack",
        { fetchJson: starterPackApi(starterPack) },
      );
      assert.deepEqual(preview, {
        type: "website",
        pageTitle: "Cat people",
        title: "Cat people",
        description: "Follow these cat people",
        images: [],
        card: null,
      });
    });

    it("returns no preview when the creator requires sign-in", async () => {
      const view = {
        ...starterPack,
        creator: {
          ...starterPack.creator,
          labels: [label("!no-unauthenticated")],
        },
      };
      assert.equal(
        await previewForPath("/profile/alice.test/starter-pack/pack", {
          fetchJson: starterPackApi(view),
        }),
        null,
      );
    });
  });

  describe("community plugin previews", () => {
    const listings = [
      {
        id: "mute-in-feeds",
        name: "Mute in Feeds",
        author: "alice",
        description: "Mute an account exclusively in feeds",
        repo: "alice/impro-plugin-mute-in-feeds",
      },
      {
        id: "no-description",
        name: "No Description",
        author: "bob",
        description: "",
        repo: "bob/impro-plugin-no-description",
      },
    ];

    function pluginPreviewOf(pluginId, fetchRegistry) {
      return previewForPath(`/plugins/community/${pluginId}`, {
        fetchJson: mock.fn(),
        fetchRegistry,
      });
    }

    it("previews a plugin with its name, author and description, keeping the site image", async () => {
      assert.deepEqual(
        await pluginPreviewOf(
          "mute-in-feeds",
          mock.fn(async () => listings),
        ),
        {
          type: "website",
          pageTitle: "Mute in Feeds",
          title: "Mute in Feeds by alice",
          description: "Mute an account exclusively in feeds",
          images: null,
        },
      );
    });

    it("has no description when the listing's is empty", async () => {
      const preview = await pluginPreviewOf(
        "no-description",
        mock.fn(async () => listings),
      );
      assert.equal(preview.description, null);
    });

    it("returns no preview for a plugin that isn't listed", async () => {
      assert.equal(
        await pluginPreviewOf(
          "missing",
          mock.fn(async () => listings),
        ),
        null,
      );
    });

    it("returns no preview when the registry can't be loaded", async () => {
      assert.equal(
        await pluginPreviewOf(
          "mute-in-feeds",
          mock.fn(async () => null),
        ),
        null,
      );
    });

    it("previews the community plugins list without calling the registry", async () => {
      const fetchRegistry = mock.fn();
      const preview = await previewForPath("/plugins/community", {
        fetchJson: mock.fn(),
        fetchRegistry,
      });
      assert.equal(preview.pageTitle, "Community plugins");
      assert.equal(preview.images, null);
      assert.equal(fetchRegistry.mock.callCount(), 0);
    });

    it("decodes encoded plugin ids", async () => {
      assert.equal(
        (
          await pluginPreviewOf(
            "mute%2Din%2Dfeeds",
            mock.fn(async () => listings),
          )
        ).title,
        "Mute in Feeds by alice",
      );
    });
  });

  describe("paths", () => {
    for (const pathname of [
      "/",
      "/search",
      "/profile/alice.test/followers",
      "/profile/alice.test/post/3abc/likes",
      "/profile/alice.test/feed/whats-hot/extra",
      "/profile/alice.test/constructor/x",
      "/plugins/community/mute-in-feeds/extra",
      "/plugins/installed",
    ]) {
      it(`returns no preview for ${pathname} without calling the API`, async () => {
        const fetchJson = mock.fn();
        const fetchRegistry = mock.fn();
        assert.equal(
          await previewForPath(pathname, { fetchJson, fetchRegistry }),
          null,
        );
        assert.equal(fetchJson.mock.callCount(), 0);
        assert.equal(fetchRegistry.mock.callCount(), 0);
      });
    }

    it("decodes encoded DIDs", async () => {
      const fetchJson = mock.fn(async () => null);
      await previewForPath("/profile/did%3Aplc%3Aalice", { fetchJson });
      assert.deepEqual(fetchJson.mock.calls[0].arguments, [
        "app.bsky.actor.getProfile",
        { actor: DID },
      ]);
    });
  });
});
