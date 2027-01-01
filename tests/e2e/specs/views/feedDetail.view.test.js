import { test, expect } from "../../base.js";
import {
  login,
  stubShareSheet,
  disableShareSheet,
  getSharedData,
  enableStandaloneMode,
  pullToRefresh,
} from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import {
  createFeedGenerator,
  createFeedItem,
  createPost,
} from "../../../shared/factories.js";
import { FEED_AVATAR_FALLBACK_URL } from "../../../../src/js/avatarFallbacks.js";

test.describe("Feed Detail view", () => {
  test("should display feed name, creator, and posts", async ({ page }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    const post1 = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "First trending post",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    const post2 = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/post2",
      text: "Second trending post",
      authorHandle: "author2.bsky.social",
      authorDisplayName: "Author Two",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.addFeedItems(feed.uri, [post1, post2]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator('[data-testid="header-title"]')).toContainText(
      "Trending",
      { timeout: 10000 },
    );

    await expect(view.locator('[data-testid="header-subtitle"]')).toContainText(
      "@creator1.bsky.social",
    );
    await expect(
      view.locator(
        '[data-testid="header-subtitle"] [data-testid="feed-like-count"]',
      ),
    ).toHaveText("10");

    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2, {
      timeout: 10000,
    });

    await expect(view).toContainText("First trending post");
    await expect(view).toContainText("Second trending post");
  });

  test("should display the feed avatar in the header", async ({ page }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
      avatar:
        "https://cdn.bsky.app/img/avatar/plain/did:plc:creator1/feed@jpeg",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    const avatar = view.locator(
      '[data-testid="header"] [data-testid="feed-detail-avatar"]',
    );
    await expect(avatar).toBeVisible({ timeout: 10000 });
    await expect(avatar).toHaveAttribute("src", /did:plc:creator1\/feed@jpeg/);
  });

  test("should display a fallback avatar when the feed has none", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const avatar = page.locator(
      '#feed-detail-view [data-testid="feed-detail-avatar"]',
    );
    await expect(avatar).toBeVisible({ timeout: 10000 });
    await expect(avatar).toHaveAttribute("src", FEED_AVATAR_FALLBACK_URL);
  });

  test("should show a header skeleton with the loaded height while the feed loads", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setGetFeedGeneratorDelay(1000);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    const header = view.locator('[data-testid="header"]');
    const skeleton = header.locator(
      '[data-testid="feed-detail-avatar-skeleton"]',
    );
    await expect(skeleton).toBeVisible({ timeout: 10000 });
    const skeletonHeight = (await header.boundingBox()).height;

    await expect(view.locator('[data-testid="header-title"]')).toContainText(
      "Trending",
      { timeout: 10000 },
    );
    await expect(skeleton).toHaveCount(0);
    await expect(
      header.locator('[data-testid="feed-detail-avatar"]'),
    ).toBeVisible();
    const loadedHeight = (await header.boundingBox()).height;
    expect(loadedHeight).toBe(skeletonHeight);
  });

  test("should show pin button as unpinned when feed is not pinned", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator(".pin-feed-button")).toBeVisible({
      timeout: 10000,
    });
    await expect(view.locator(".pin-feed-button.pinned")).toHaveCount(0);
  });

  test("should show pin button as pinned when feed is pinned", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator(".pin-feed-button.pinned")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should pin an unpinned feed when pin button is clicked", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setSavedFeeds([feed.uri]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    const pinButton = view.locator(".pin-feed-button");
    await expect(pinButton).toBeVisible({ timeout: 10000 });
    await expect(view.locator(".pin-feed-button.pinned")).toHaveCount(0);

    await pinButton.click();

    await expect(view.locator(".pin-feed-button.pinned")).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator('[data-testid="toast"]')).toBeVisible();
  });

  test("should pin a feed that is not already saved", async ({ page }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    const pinButton = view.locator(".pin-feed-button");
    await expect(pinButton).toBeVisible({ timeout: 10000 });
    await expect(view.locator(".pin-feed-button.pinned")).toHaveCount(0);

    await pinButton.click();

    await expect(view.locator(".pin-feed-button.pinned")).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator('[data-testid="toast"]')).toBeVisible();
  });

  test("should unpin a pinned feed when pin button is clicked", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    const pinButton = view.locator(".pin-feed-button.pinned");
    await expect(pinButton).toBeVisible({ timeout: 10000 });

    await pinButton.click();

    await expect(view.locator(".pin-feed-button.pinned")).toHaveCount(0);
    await expect(page.locator('[data-testid="toast"]')).toBeVisible();
  });

  test("should display empty state when feed has no posts", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator('[data-testid="header-title"]')).toContainText(
      "Trending",
      { timeout: 10000 },
    );

    await expect(view.locator('[data-testid="empty-state"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should open context menu with feed actions", async ({ page }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);
    await disableShareSheet(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".context-menu-button").click();

    const menu = view.locator("context-menu");
    await expect(menu.locator("context-menu-item")).toHaveCount(2, {
      timeout: 5000,
    });
    await expect(
      menu.locator('[data-testid="menu-action-feed-open-in-bsky"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-feed-copy-link"]'),
    ).toBeVisible();
  });

  test("should open bsky.app link when 'Open in bsky.app' is clicked", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    const popupPromise = page.waitForEvent("popup");
    await view.locator(".context-menu-button").click();
    await view.locator('[data-testid="menu-action-feed-open-in-bsky"]').click();

    const popup = await popupPromise;
    expect(popup.url()).toBe(
      "https://bsky.app/profile/creator1.bsky.social/feed/trending",
    );
  });

  test("should copy feed link when 'Copy link to feed' is clicked", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".context-menu-button").click();
    await view.locator('[data-testid="menu-action-feed-copy-link"]').click();

    await expect(page.locator('[data-testid="toast"]')).toBeVisible();
  });

  test("should share the link via the share sheet", async ({ page }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);
    await stubShareSheet(page);
    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".context-menu-button").click();
    await view.locator('[data-testid="menu-action-feed-share-via"]').click();

    await expect
      .poll(() => getSharedData(page))
      .toEqual([
        { url: "https://bsky.app/profile/creator1.bsky.social/feed/trending" },
      ]);
  });

  test("should hide 'Share via...' when the share sheet is unavailable", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    await mockServer.setup(page);
    await disableShareSheet(page);
    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".context-menu-button").click();
    await expect(
      view.locator('[data-testid="menu-action-feed-copy-link"]'),
    ).toBeVisible();
    await expect(
      view.locator('[data-testid="menu-action-feed-share-via"]'),
    ).toHaveCount(0);
  });

  test.describe("Logged-out behavior", () => {
    test("should render the feed without the pin button when not authenticated", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const feed = createFeedGenerator({
        uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
        displayName: "Trending",
        creatorHandle: "creator1.bsky.social",
      });
      const post = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/post1",
        text: "First trending post",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
        loggedOut: true,
      });
      mockServer.addFeedGenerators([feed]);
      mockServer.addFeedItems(feed.uri, [post]);
      await mockServer.setup(page);

      await page.goto("/profile/creator1.bsky.social/feed/trending");

      const view = page.locator("#feed-detail-view");
      await expect(view.locator('[data-testid="header-title"]')).toContainText(
        "Trending",
        { timeout: 10000 },
      );
      await expect(view.locator(".post-text").first()).toContainText(
        "First trending post",
      );
      await expect(view.locator(".pin-feed-button")).toHaveCount(0);
    });
  });

  test("should reload the feed when pulled to refresh", async ({ page }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    const post1 = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "First trending post",
    });
    const post2 = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/post2",
      text: "Second trending post",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.addFeedItems(feed.uri, [post1]);
    await mockServer.setup(page);
    await enableStandaloneMode(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/feed/trending");

    const view = page.locator("#feed-detail-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
      timeout: 10000,
    });

    mockServer.addFeedItems(feed.uri, [post2, post1]);
    await pullToRefresh(view);

    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2);
  });

  test.describe("feed feedback", () => {
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "A post from the feed",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });

    async function openFeed(page, { acceptsInteractions }) {
      const mockServer = new MockServer();
      const feed = createFeedGenerator({
        uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
        displayName: "Trending",
        creatorHandle: "creator1.bsky.social",
        acceptsInteractions,
      });
      mockServer.addFeedGenerators([feed]);
      mockServer.setFeedItems(feed.uri, [
        createFeedItem({ post, feedContext: "ctx-1", reqId: "req-1" }),
      ]);
      mockServer.addPosts([post]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/feed/trending");
      const feedItem = page.locator(
        '#feed-detail-view [data-testid="feed-item"]',
      );
      await expect(feedItem).toHaveCount(1, { timeout: 10000 });
      return { mockServer, feedItem };
    }

    function sentInteractions(mockServer, event) {
      return mockServer.interactionPayloads
        .flatMap((payload) => payload.interactions)
        .filter((interaction) => interaction.event === event);
    }

    function expectedInteraction(event) {
      return {
        item: post.uri,
        event,
        feedContext: "ctx-1",
        reqId: "req-1",
        viewContext: "feed",
      };
    }

    test("should send seen events for posts in a feed that accepts interactions", async ({
      page,
    }) => {
      const { mockServer } = await openFeed(page, {
        acceptsInteractions: true,
      });

      await expect
        .poll(
          () =>
            sentInteractions(mockServer, "app.bsky.feed.defs#interactionSeen"),
          { timeout: 10000 },
        )
        .toEqual([expectedInteraction("app.bsky.feed.defs#interactionSeen")]);
    });

    test("should send likes with the feed's attribution", async ({ page }) => {
      const { mockServer, feedItem } = await openFeed(page, {
        acceptsInteractions: true,
      });

      await feedItem.locator('[data-testid="like-button"]').click();

      await expect
        .poll(
          () =>
            sentInteractions(mockServer, "app.bsky.feed.defs#interactionLike"),
          { timeout: 10000 },
        )
        .toEqual([expectedInteraction("app.bsky.feed.defs#interactionLike")]);
    });

    test("should send show less and hide the post", async ({ page }) => {
      const { mockServer, feedItem } = await openFeed(page, {
        acceptsInteractions: true,
      });

      await feedItem
        .locator('[data-testid="post-context-menu-button"]')
        .click();
      await page.locator('[data-testid="menu-action-post-show-less"]').click();

      await expect
        .poll(
          () => sentInteractions(mockServer, "app.bsky.feed.defs#requestLess"),
          { timeout: 10000 },
        )
        .toEqual([expectedInteraction("app.bsky.feed.defs#requestLess")]);
      await expect(
        feedItem.locator('[data-testid="feed-feedback-message"]'),
      ).toBeVisible();
    });

    test("should not offer show less for a feed that doesn't accept interactions", async ({
      page,
    }) => {
      const { feedItem } = await openFeed(page, {
        acceptsInteractions: false,
      });

      await feedItem
        .locator('[data-testid="post-context-menu-button"]')
        .click();
      await expect(
        page.locator('[data-testid="menu-action-post-copy-text"]'),
      ).toBeVisible();
      await expect(
        page.locator('[data-testid="menu-action-post-show-less"]'),
      ).toHaveCount(0);
    });
  });
});
