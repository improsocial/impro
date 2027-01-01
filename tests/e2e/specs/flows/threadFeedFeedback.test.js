import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import {
  createFeedGenerator,
  createFeedItem,
  createPost,
} from "../../../shared/factories.js";

test.describe("Thread feed feedback flow", () => {
  function setUpFeed(mockServer) {
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/myfeed",
      displayName: "My Feed",
      creatorHandle: "creator1.bsky.social",
    });
    feed.acceptsInteractions = true;
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "A post from custom feed",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.setFeedItems(feed.uri, [
      createFeedItem({ post, feedContext: "ctx-1", reqId: "req-1" }),
    ]);
    mockServer.addPosts([post]);
    return post;
  }

  function sentInteractions(mockServer, event) {
    return mockServer.interactionPayloads
      .flatMap((payload) => payload.interactions)
      .filter((interaction) => interaction.event === event);
  }

  test("should send likes in the feed with the feed view context", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const post = setUpFeed(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const homeView = page.locator("#home-view");
    await homeView.locator(".tab-bar-button", { hasText: "My Feed" }).click();
    const feedItem = homeView
      .locator(".feed-container:not([hidden])")
      .locator('[data-testid="feed-item"]');
    await expect(feedItem).toHaveCount(1, { timeout: 10000 });

    await feedItem.locator('[data-testid="like-button"]').click();

    await expect
      .poll(
        () =>
          sentInteractions(mockServer, "app.bsky.feed.defs#interactionLike"),
        { timeout: 10000 },
      )
      .toEqual([
        {
          item: post.uri,
          event: "app.bsky.feed.defs#interactionLike",
          feedContext: "ctx-1",
          reqId: "req-1",
          viewContext: "feed",
        },
      ]);
  });

  test("should attribute a like in a thread opened from a feed to that feed", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const post = setUpFeed(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const homeView = page.locator("#home-view");
    await homeView.locator(".tab-bar-button", { hasText: "My Feed" }).click();
    const feedItem = homeView
      .locator(".feed-container:not([hidden])")
      .locator('[data-testid="feed-item"]');
    await expect(feedItem).toHaveCount(1, { timeout: 10000 });

    await feedItem.locator('[data-testid="small-post"]').click();
    const largePost = page.locator(
      '#post-detail-view [data-testid="large-post"]',
    );
    await expect(largePost).toBeVisible({ timeout: 10000 });

    await largePost.locator('[data-testid="like-button"]').click();

    await expect
      .poll(
        () =>
          sentInteractions(mockServer, "app.bsky.feed.defs#interactionLike"),
        { timeout: 10000 },
      )
      .toEqual([
        {
          item: post.uri,
          event: "app.bsky.feed.defs#interactionLike",
          feedContext: "ctx-1",
          reqId: "req-1",
          viewContext: "thread",
        },
      ]);
  });

  test("should attribute following the author from a thread opened from a feed", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const post = setUpFeed(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const homeView = page.locator("#home-view");
    await homeView.locator(".tab-bar-button", { hasText: "My Feed" }).click();
    const feedItem = homeView
      .locator(".feed-container:not([hidden])")
      .locator('[data-testid="feed-item"]');
    await expect(feedItem).toHaveCount(1, { timeout: 10000 });

    await feedItem.locator('[data-testid="small-post"]').click();
    const largePost = page.locator(
      '#post-detail-view [data-testid="large-post"]',
    );
    await expect(largePost).toBeVisible({ timeout: 10000 });

    await largePost.locator('[data-testid="follow-button"]').click();

    await expect
      .poll(
        () =>
          sentInteractions(mockServer, "app.bsky.feed.defs#interactionFollow"),
        { timeout: 10000 },
      )
      .toEqual([
        {
          item: post.uri,
          event: "app.bsky.feed.defs#interactionFollow",
          feedContext: "ctx-1",
          reqId: "req-1",
          viewContext: "thread",
        },
      ]);
  });

  test("should not attribute a like when the cached thread is reopened from elsewhere", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setUpFeed(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const homeView = page.locator("#home-view");
    await homeView.locator(".tab-bar-button", { hasText: "My Feed" }).click();
    const feedItem = homeView
      .locator(".feed-container:not([hidden])")
      .locator('[data-testid="feed-item"]');
    await expect(feedItem).toHaveCount(1, { timeout: 10000 });

    await feedItem.locator('[data-testid="small-post"]').click();
    const largePost = page.locator(
      '#post-detail-view [data-testid="large-post"]',
    );
    await expect(largePost).toBeVisible({ timeout: 10000 });
    const threadPath = new URL(page.url()).pathname;

    await page.goBack();
    await expect(feedItem).toBeVisible({ timeout: 10000 });
    await page.evaluate((path) => window.router.go(path), threadPath);
    await expect(largePost).toBeVisible({ timeout: 10000 });

    const likeWrite = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        (response.request().postData() ?? "").includes("app.bsky.feed.like"),
    );
    await largePost.locator('[data-testid="like-button"]').click();
    await likeWrite;

    await page.goBack();
    await expect(feedItem).toBeVisible({ timeout: 10000 });
    const showLessSent = page.waitForRequest(
      (request) =>
        request.url().includes("app.bsky.feed.sendInteractions") &&
        (request.postData() ?? "").includes("app.bsky.feed.defs#requestLess"),
    );
    await feedItem.locator('[data-testid="post-context-menu-button"]').click();
    await page.locator('[data-testid="menu-action-post-show-less"]').click();
    await showLessSent;

    expect(
      sentInteractions(mockServer, "app.bsky.feed.defs#interactionLike"),
    ).toEqual([]);
  });
});
