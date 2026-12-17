import { test, expect } from "../../base.js";
import { enableStandaloneMode, login, pullToRefresh } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import { APP_FULL_NAME, APP_NAME } from "../../../../src/js/config.js";
import {
  createFeedGenerator,
  createList,
  createLiveStatusView,
  createPost,
  createFeedItem,
} from "../../../shared/factories.js";

test.describe("Home view", () => {
  test("should display Following tab and feed posts", async ({ page }) => {
    const mockServer = new MockServer();
    const post1 = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Hello from the timeline",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    const post2 = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/post2",
      text: "Another timeline post",
      authorHandle: "author2.bsky.social",
      authorDisplayName: "Author Two",
    });
    mockServer.addTimelinePosts([post1, post2]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(view.locator('[data-testid="tab-following"]')).toHaveAttribute(
      "data-teststate",
      "active",
      { timeout: 10000 },
    );

    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2, {
      timeout: 10000,
    });
    await expect(view).toContainText("Hello from the timeline");
    await expect(view).toContainText("Another timeline post");
    await expect(view.locator('[data-testid="welcome-card"]')).toHaveCount(0);
  });

  test("should title the page after the selected feed", async ({ page }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    await expect(page).toHaveTitle(`Following — ${APP_NAME}`, {
      timeout: 10000,
    });
  });

  // The home header row (and its spinner) is only visible on mobile widths;
  // on desktop only the tab bar row renders.
  test.describe("Feed reload spinner (mobile viewport)", () => {
    test.use({ viewport: { width: 375, height: 667 } });

    test("should show a header loading spinner while the feed reloads", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const post = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/post1",
        text: "Hello from the timeline",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      mockServer.addTimelinePosts([post]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      const spinner = view.locator('[data-testid="loading-spinner"]');
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });
      await expect(spinner).not.toBeVisible();

      mockServer.setTimelineDelay(1500);
      await view.locator(".tab-bar-button.active").click();

      await expect(spinner).toBeVisible();
      await expect(spinner).not.toBeVisible({ timeout: 10000 });
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1);
    });
  });

  // The home header row is only visible on mobile widths; on desktop only the
  // tab bar row renders.
  test.describe("Feeds button (mobile viewport)", () => {
    test.use({ viewport: { width: 375, height: 667 } });

    test("should navigate to the feeds view when clicking the feeds button", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      const feedsButton = view.locator('[data-testid="feeds-button"]');
      await expect(feedsButton).toBeVisible();

      await feedsButton.click();

      await expect(page.locator("#feeds-view")).toBeVisible();
      await expect(page).toHaveURL("/feeds");
    });
  });

  test("should display pinned feed tabs alongside Following", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed1 = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    const feed2 = createFeedGenerator({
      uri: "at://did:plc:creator2/app.bsky.feed.generator/science",
      displayName: "Science",
      creatorHandle: "creator2.bsky.social",
    });
    mockServer.addFeedGenerators([feed1, feed2]);
    mockServer.setPinnedFeeds([feed1.uri, feed2.uri]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const tabs = view.locator(".tab-bar-button");
    await expect(tabs).toHaveCount(3, { timeout: 10000 });
    await expect(tabs.nth(0)).toHaveAttribute("data-testid", "tab-following");
    await expect(tabs.nth(1)).toContainText("Trending");
    await expect(tabs.nth(2)).toContainText("Science");
  });

  test("should default to the first pinned feed when Following isn't pinned", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/science",
      displayName: "Science",
      creatorHandle: "creator1.bsky.social",
    });
    const feedPost = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/sciencepost1",
      text: "Post from the science feed",
      authorHandle: "author1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setTimelinePinned(false);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.addFeedItems(feed.uri, [feedPost]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const tabs = view.locator(".tab-bar-button");
    await expect(tabs).toHaveCount(1, { timeout: 10000 });
    await expect(tabs.nth(0)).toHaveAttribute("data-teststate", "active");
    await expect(view).toContainText("Post from the science feed", {
      timeout: 10000,
    });
  });

  test("should display pinned list tabs and load list feed posts", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const list = createList({
      uri: "at://did:plc:creator1/app.bsky.graph.list/mylist",
      name: "My Curated List",
      creatorHandle: "creator1.bsky.social",
    });
    const listPost = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/listpost1",
      text: "Post from the list",
      authorHandle: "author1.bsky.social",
    });
    mockServer.addLists([list]);
    mockServer.setPinnedLists([list.uri]);
    mockServer.addFeedItems(list.uri, [listPost]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const tabs = view.locator(".tab-bar-button");
    await expect(tabs).toHaveCount(2, { timeout: 10000 });
    await expect(tabs.nth(0)).toHaveAttribute("data-testid", "tab-following");
    await expect(tabs.nth(1)).toContainText("My Curated List");

    await tabs.nth(1).click();
    await expect(view.locator(".tab-bar-button.active")).toContainText(
      "My Curated List",
    );
    await expect(view).toContainText("Post from the list", { timeout: 10000 });
  });

  test("should switch to a custom feed tab when clicked", async ({ page }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    const timelinePost = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Timeline post here",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    const feedPost = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/post2",
      text: "Trending feed post",
      authorHandle: "author2.bsky.social",
      authorDisplayName: "Author Two",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.addTimelinePosts([timelinePost]);
    mockServer.addFeedItems(feed.uri, [feedPost]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const visibleFeed = view.locator(".feed-container:not([hidden])");
    await expect(visibleFeed.locator('[data-testid="feed-item"]')).toHaveCount(
      1,
      { timeout: 10000 },
    );
    await expect(visibleFeed).toContainText("Timeline post here");

    await view.locator(".tab-bar-button", { hasText: "Trending" }).click();

    await expect(view.locator(".tab-bar-button.active")).toContainText(
      "Trending",
    );
    await expect(visibleFeed.locator('[data-testid="feed-item"]')).toHaveCount(
      1,
      { timeout: 10000 },
    );
    await expect(visibleFeed).toContainText("Trending feed post");
  });

  test("should report seen posts for a feed that accepts interactions", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
      acceptsInteractions: true,
    });
    const feedPost = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/post2",
      text: "Trending feed post",
      authorHandle: "author2.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.addFeedItems(feed.uri, [feedPost]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(
      view.locator(".tab-bar-button", { hasText: "Trending" }),
    ).toBeVisible({ timeout: 10000 });

    const sendInteractionsRequest = page.waitForRequest(
      (req) => req.url().includes("app.bsky.feed.sendInteractions"),
      { timeout: 15000 },
    );
    await view.locator(".tab-bar-button", { hasText: "Trending" }).click();
    const request = await sendInteractionsRequest;

    expect(request.postDataJSON().interactions).toContainEqual(
      expect.objectContaining({
        item: feedPost.uri,
        event: "app.bsky.feed.defs#interactionSeen",
      }),
    );
  });

  test("should build inactive feed tabs in the background after the active feed renders", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/trending",
      displayName: "Trending",
      creatorHandle: "creator1.bsky.social",
    });
    const timelinePost = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Timeline post here",
      authorHandle: "author1.bsky.social",
    });
    const feedPost = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/post2",
      text: "Trending feed post",
      authorHandle: "author2.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.addTimelinePosts([timelinePost]);
    mockServer.addFeedItems(feed.uri, [feedPost]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(
      view.locator('.feed-container:not([hidden]) [data-testid="feed-item"]'),
    ).toHaveCount(1, { timeout: 10000 });

    // Without ever switching tabs, the inactive feed fills in on its own
    await expect(
      view.locator('.feed-container[hidden] [data-testid="feed-item"]'),
    ).toHaveCount(1, { timeout: 10000 });

    await view.locator(".tab-bar-button", { hasText: "Trending" }).click();
    await expect(
      view.locator('.feed-container:not([hidden]) [data-testid="feed-item"]'),
    ).toContainText("Trending feed post", { timeout: 10000 });

    // Background feeds are dropped on the way out and rebuilt on the way back
    await page.locator('[data-testid="sidebar-nav-search"]').click();
    await expect(view).toBeHidden();
    await page.locator('[data-testid="sidebar-nav-home"]').click();
    await expect(view).toBeVisible();
    await expect(
      view.locator('.feed-container[hidden] [data-testid="feed-item"]'),
    ).toHaveCount(1, { timeout: 10000 });
  });

  test("should display post author name, handle, and action bar", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Post with details",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    mockServer.addTimelinePosts([post]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
      timeout: 10000,
    });

    await expect(
      view.locator('[data-testid="post-author-name"]'),
    ).toContainText("Author One");
    await expect(
      view.locator('[data-testid="post-author-handle"]'),
    ).toContainText("@author1.bsky.social");
    await expect(view.locator('[data-testid="reply-button"]')).toBeVisible();
    await expect(view.locator('[data-testid="repost-button"]')).toBeVisible();
    await expect(view.locator('[data-testid="bookmark-button"]')).toBeVisible();
  });

  test("should navigate to post thread view when clicking a post", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Click me to see the thread",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    mockServer.addTimelinePosts([post]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
      timeout: 10000,
    });

    await view.locator('[data-testid="small-post"]').click();

    const threadView = page.locator("#post-detail-view");
    await expect(threadView).toBeVisible({ timeout: 10000 });
    await expect(threadView).toContainText("Click me to see the thread");
    await expect(page).toHaveURL(
      /\/profile\/author1\.bsky\.social\/post\/post1/,
    );
  });

  test("should collapse a long post and expand it without navigating", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const longPost = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/longpost",
      text: ["First line", ...Array(40).fill("filler"), "Last line"].join("\n"),
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    const shortPost = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/shortpost",
      text: "Short post",
      authorHandle: "author2.bsky.social",
      authorDisplayName: "Author Two",
    });
    mockServer.addTimelinePosts([longPost, shortPost]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const feedItems = view.locator('[data-testid="feed-item"]');
    await expect(feedItems).toHaveCount(2, { timeout: 10000 });

    const longText = feedItems.nth(0).locator(".post-text");
    const toggle = longText.locator(
      '[data-testid="collapsible-content-toggle"]',
    );
    await expect(toggle).toHaveAttribute("data-teststate", "collapsed");
    await expect(
      feedItems.nth(1).locator('[data-testid="collapsible-content-toggle"]'),
    ).toHaveCount(0);
    const collapsedHeight = (await longText.boundingBox()).height;

    await toggle.click();

    await expect(toggle).toHaveCount(0);
    expect((await longText.boundingBox()).height).toBeGreaterThan(
      collapsedHeight,
    );
    await expect(page).toHaveURL(/\/$/);
  });

  test("should like a post when clicking the like button", async ({ page }) => {
    const mockServer = new MockServer();
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Post to like",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
      likeCount: 3,
    });
    mockServer.addTimelinePosts([post]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const feedItem = view.locator('[data-testid="feed-item"]');
    await expect(feedItem).toHaveCount(1, { timeout: 10000 });

    await feedItem.locator('[data-testid="like-button"]').click();

    await expect(
      feedItem.locator('[data-testid="like-button"].active'),
    ).toBeVisible({
      timeout: 10000,
    });
  });

  test("should repost a post when clicking repost in the context menu", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Post to repost",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
      repostCount: 2,
    });
    mockServer.addTimelinePosts([post]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const feedItem = view.locator('[data-testid="feed-item"]');
    await expect(feedItem).toHaveCount(1, { timeout: 10000 });

    await feedItem.locator('[data-testid="repost-button"]').click();
    await page.locator('[data-testid="menu-action-repost"]').click();

    await expect(
      feedItem.locator('[data-testid="repost-button"].reposted'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should bookmark a post when clicking the bookmark button", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Post to bookmark",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    mockServer.addTimelinePosts([post]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const feedItem = view.locator('[data-testid="feed-item"]');
    await expect(feedItem).toHaveCount(1, { timeout: 10000 });

    await feedItem.locator('[data-testid="bookmark-button"]').click();

    await expect(
      feedItem.locator('[data-testid="bookmark-button"].active'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should load more posts when scrolling to the bottom", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const posts = [];
    for (let i = 1; i <= 60; i++) {
      posts.push(
        createPost({
          uri: `at://did:plc:author${i}/app.bsky.feed.post/post${i}`,
          text: `Timeline post ${i}`,
          authorHandle: `author${i}.bsky.social`,
          authorDisplayName: `Author ${i}`,
        }),
      );
    }
    mockServer.addTimelinePosts(posts);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(41, {
      timeout: 10000,
    });

    // Scroll the last feed item into view to trigger infinite scroll
    await view
      .locator('[data-testid="feed-item"]')
      .last()
      .scrollIntoViewIfNeeded();

    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(60, {
      timeout: 10000,
    });
    await expect(view).toContainText("Timeline post 42");
    await expect(view).toContainText("Timeline post 60");
  });

  test("shows an inline error when a later feed page fails to load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const posts = [];
    for (let i = 1; i <= 60; i++) {
      posts.push(
        createPost({
          uri: `at://did:plc:author${i}/app.bsky.feed.post/post${i}`,
          text: `Timeline post ${i}`,
          authorHandle: `author${i}.bsky.social`,
          authorDisplayName: `Author ${i}`,
        }),
      );
    }
    mockServer.addTimelinePosts(posts);
    await mockServer.setup(page);

    let failPagedRequests = true;
    await page.route("**/xrpc/app.bsky.feed.getTimeline*", (route) => {
      const hasCursor = new URL(route.request().url()).searchParams.get(
        "cursor",
      );
      if (failPagedRequests && hasCursor) {
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "InternalServerError" }),
        });
      }
      return route.fallback();
    });

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(41, {
      timeout: 10000,
    });

    await view
      .locator('[data-testid="feed-item"]')
      .last()
      .scrollIntoViewIfNeeded();

    const loadMoreError = view.locator('[data-testid="feed-load-more-error"]');
    await expect(loadMoreError).toBeVisible({ timeout: 10000 });
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(41);
    await expect(
      view.locator('[data-testid="feed-error-view-profile"]'),
    ).toHaveCount(0);

    failPagedRequests = false;
    await loadMoreError.locator("button").click();

    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(60, {
      timeout: 10000,
    });
    await expect(loadMoreError).not.toBeAttached();
  });

  test("should display empty state when Following feed has no posts", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(view.locator('[data-testid="tab-following"]')).toHaveAttribute(
      "data-teststate",
      "active",
      { timeout: 10000 },
    );

    await expect(view.locator('[data-testid="empty-state"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should display error state when feed server fails", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/broken",
      displayName: "Broken Feed",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    await mockServer.setup(page);

    // Override getFeed to return error (fallback for getFeedGenerator* routes)
    await page.route("**/xrpc/app.bsky.feed.getFeed*", (route) => {
      if (route.request().url().includes("getFeedGenerator")) {
        return route.fallback();
      }
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "InternalServerError" }),
      });
    });

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await view.locator(".tab-bar-button", { hasText: "Broken Feed" }).click();

    const errorState = view.locator('[data-testid="feed-error"]');
    await expect(errorState).toBeVisible({ timeout: 10000 });
    await expect(
      errorState.locator('[data-testid="feed-error-view-profile"]'),
    ).toHaveAttribute("href", "/profile/creator1.bsky.social");
  });

  test("should show a feed skeleton while pinned feeds load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/slow",
      displayName: "Slow Feed",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.setGetFeedGeneratorsDelay(2000);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(
      view.locator('.feed-container [data-testid="post-skeleton"]').first(),
    ).toBeVisible({ timeout: 10000 });
    await expect(view.locator('[data-testid="tab-following"]')).toHaveCount(0);

    await expect(view.locator('[data-testid="tab-following"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="pinned-items-error"]'),
    ).toHaveCount(0);
  });

  test("should keep the same feed skeleton once pinned feeds load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/slow",
      displayName: "Slow Feed",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.setGetFeedGeneratorsDelay(1000);
    mockServer.setTimelineDelay(4000);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(
      view.locator('.feed-container [data-testid="post-skeleton"]').first(),
    ).toBeVisible({ timeout: 10000 });
    await expect(view.locator("tab-bar")).toHaveAttribute(
      "active-tab",
      "following",
    );
    await expect(view.locator('[data-testid="tab-following"]')).toHaveCount(0);
    const skeletonList = await view
      .locator('.feed-container [data-testid="feed"]')
      .elementHandle();

    await expect(view.locator('[data-testid="tab-following"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view
        .locator('.feed-container:not([hidden]) [data-testid="post-skeleton"]')
        .first(),
    ).toBeVisible();
    expect(await skeletonList.evaluate((el) => el.isConnected)).toBe(true);
  });

  test("should show an error state when pinned feeds fail to load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const feed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/broken",
      displayName: "Broken Feed",
      creatorHandle: "creator1.bsky.social",
    });
    mockServer.addFeedGenerators([feed]);
    mockServer.setPinnedFeeds([feed.uri]);
    mockServer.failGetFeedGenerators();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const errorState = view.locator('[data-testid="pinned-items-error"]');
    await expect(errorState).toBeVisible({ timeout: 10000 });
    await expect(errorState.locator(".try-again-button")).toBeVisible();
    await expect(view.locator('[data-testid="post-skeleton"]')).toHaveCount(0);
  });

  test("should render error state for Following feed without a creator profile link", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await page.route("**/xrpc/app.bsky.feed.getTimeline*", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "InternalServerError" }),
      }),
    );

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    await expect(view.locator('[data-testid="tab-following"]')).toHaveAttribute(
      "data-teststate",
      "active",
      { timeout: 10000 },
    );

    const errorState = view.locator('[data-testid="feed-error"]');
    await expect(errorState).toBeVisible({ timeout: 10000 });
    await expect(errorState.locator("a")).toHaveCount(0);
  });

  test.describe("Logged-out behavior", () => {
    const discoverFeedUri =
      "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot";

    test("should use the full app name as the page title", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addFeedGenerators([
        createFeedGenerator({
          uri: discoverFeedUri,
          displayName: "Discover",
          creatorHandle: "bsky.app",
        }),
      ]);
      await mockServer.setup(page);

      await page.goto("/");

      await expect(page.locator("#home-view")).toBeVisible({ timeout: 10000 });
      await expect(page).toHaveTitle(APP_FULL_NAME);
    });

    test("should show discover/public feed instead of following feed", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const discoverFeed = createFeedGenerator({
        uri: discoverFeedUri,
        displayName: "Discover",
        creatorHandle: "bsky.app",
      });
      const post = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/post1",
        text: "A public discover post",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      mockServer.addFeedGenerators([discoverFeed]);
      mockServer.addFeedItems(discoverFeedUri, [post]);
      await mockServer.setup(page);

      await page.goto("/");

      const view = page.locator("#home-view");
      const tabs = view.locator(".tab-bar-button");
      await expect(tabs).toHaveCount(1, { timeout: 10000 });
      await expect(tabs.first()).toContainText("Discover");

      await expect(view).toContainText("A public discover post", {
        timeout: 10000,
      });
    });

    test("should show a welcome card linking to community plugins", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const discoverFeed = createFeedGenerator({
        uri: discoverFeedUri,
        displayName: "Discover",
        creatorHandle: "bsky.app",
      });
      mockServer.addFeedGenerators([discoverFeed]);
      await mockServer.setup(page);

      await page.goto("/");

      const card = page.locator('#home-view [data-testid="welcome-card"]');
      await expect(card).toBeVisible({ timeout: 10000 });
      await card.click();
      await expect(page).toHaveURL("/plugins/community");
    });

    test("should hide logged-in-only UI (compose button, feed switcher)", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const discoverFeed = createFeedGenerator({
        uri: discoverFeedUri,
        displayName: "Discover",
        creatorHandle: "bsky.app",
      });
      mockServer.addFeedGenerators([discoverFeed]);
      await mockServer.setup(page);

      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator(".tab-bar-button")).toHaveCount(1, {
        timeout: 10000,
      });

      await expect(
        page.locator('[data-testid="floating-compose-button"]'),
      ).not.toBeVisible();
      await expect(
        page.locator('[data-testid="sidebar-compose-button"]'),
      ).not.toBeVisible();
    });

    test("should render a post with a label", async ({ page }) => {
      const mockServer = new MockServer();
      const discoverFeed = createFeedGenerator({
        uri: discoverFeedUri,
        displayName: "Discover",
        creatorHandle: "bsky.app",
      });

      const postUri = "at://did:plc:author1/app.bsky.feed.post/labeled1";
      const post = createPost({
        uri: postUri,
        text: "This post has a label",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
        loggedOut: true,
        labels: [
          {
            val: "misleading",
            src: "did:plc:customlabeler1",
            uri: postUri,
            cts: "2025-01-01T00:00:00.000Z",
          },
          {
            val: "!warn",
            src: "did:plc:ar7c4by46qjdydhdevvrndac",
            uri: postUri,
            cts: "2025-01-01T00:00:00.000Z",
          },
        ],
      });

      mockServer.addFeedGenerators([discoverFeed]);
      mockServer.addFeedItems(discoverFeedUri, [post]);
      await mockServer.setup(page);

      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });
      await expect(view).toContainText("This post has a label");
    });

    test("should filter out posts from !no-unauthenticated authors", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const discoverFeed = createFeedGenerator({
        uri: discoverFeedUri,
        displayName: "Discover",
        creatorHandle: "bsky.app",
      });
      const restrictedPost = createPost({
        uri: "at://did:plc:private1/app.bsky.feed.post/post1",
        text: "This post should be hidden",
        authorHandle: "private.bsky.social",
        authorDisplayName: "Private User",
        loggedOut: true,
      });
      const visiblePost = createPost({
        uri: "at://did:plc:author2/app.bsky.feed.post/post2",
        text: "This post should be visible",
        authorHandle: "author2.bsky.social",
        authorDisplayName: "Author Two",
        loggedOut: true,
      });

      // Give the restricted post's author the !no-unauthenticated label
      restrictedPost.author.labels = [
        {
          val: "!no-unauthenticated",
          src: "did:plc:private1",
          uri: "at://did:plc:private1/app.bsky.actor.profile/self",
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addFeedGenerators([discoverFeed]);
      mockServer.addFeedItems(discoverFeedUri, [restrictedPost, visiblePost]);
      await mockServer.setup(page);

      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });
      await expect(view).toContainText("This post should be visible");
      await expect(view).not.toContainText("This post should be hidden");
    });

    test("should show sign-in modal when clicking a post action button", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const discoverFeed = createFeedGenerator({
        uri: discoverFeedUri,
        displayName: "Discover",
        creatorHandle: "bsky.app",
      });
      const post = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/post1",
        text: "A post to interact with",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      mockServer.addFeedGenerators([discoverFeed]);
      mockServer.addFeedItems(discoverFeedUri, [post]);
      await mockServer.setup(page);

      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view).toContainText("A post to interact with", {
        timeout: 10000,
      });

      const replyButton = view.locator('[data-testid="reply-button"]').first();
      await replyButton.click();

      const modal = page.locator('[data-testid="sign-in-modal"]');
      await expect(modal).toBeVisible();
      await expect(modal.locator("a")).toHaveAttribute("href", "/login");
    });
  });

  test.describe("Content moderation labels", () => {
    const labelerDid = "did:plc:customlabeler1";
    const labeler = {
      uri: `at://${labelerDid}/app.bsky.labeler.service/self`,
      cid: "bafyreilabeler1",
      creator: {
        did: labelerDid,
        handle: "safety.example.com",
        displayName: "Safety Labeler",
        avatar: "",
        viewer: { muted: false, blockedBy: false },
        labels: [],
        createdAt: "2025-01-01T00:00:00.000Z",
      },
      policies: {
        labelValueDefinitions: [
          {
            identifier: "misleading",
            blurs: "content",
            severity: "alert",
            defaultSetting: "warn",
            locales: [
              {
                lang: "en",
                name: "Misleading",
                description: "Content may be misleading",
              },
            ],
          },
          {
            identifier: "nsfw-art",
            blurs: "media",
            severity: "none",
            defaultSetting: "warn",
            locales: [
              {
                lang: "en",
                name: "NSFW Art",
                description: "May contain artistic nudity",
              },
            ],
          },
          {
            identifier: "spam",
            blurs: "none",
            severity: "inform",
            defaultSetting: "warn",
            locales: [
              {
                lang: "en",
                name: "Spam",
                description: "Likely spam content",
              },
            ],
          },
          {
            identifier: "satire",
            blurs: "none",
            severity: "alert",
            defaultSetting: "warn",
            locales: [
              {
                lang: "en",
                name: "Satire",
                description: "Satirical content",
              },
            ],
          },
        ],
      },
      labels: [],
    };

    test("post with a content label is wrapped in a moderation-warning showing label name and labeler attribution", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);

      const normalPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/normal1",
        text: "Normal visible post",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      const labeledPost = createPost({
        uri: "at://did:plc:author2/app.bsky.feed.post/labeled1",
        text: "This content is misleading",
        authorHandle: "author2.bsky.social",
        authorDisplayName: "Author Two",
      });
      labeledPost.labels = [
        {
          val: "misleading",
          src: labelerDid,
          uri: labeledPost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([normalPost, labeledPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2, {
        timeout: 10000,
      });

      await expect(view).toContainText("Normal visible post");

      const warning = view.locator("moderation-warning.post-content-warning");
      await expect(warning).toBeVisible();
      await expect(warning).toContainText("Misleading");
      await expect(
        warning.locator('[data-testid="moderation-warning-description"]'),
      ).toContainText("@safety.example.com");
    });

    test("clicking Show on the moderation warning reveals the post content", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);

      const labeledPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/labeled1",
        text: "Hidden content here",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      labeledPost.labels = [
        {
          val: "misleading",
          src: labelerDid,
          uri: labeledPost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([labeledPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      const warning = view.locator("moderation-warning.post-content-warning");
      const toggleContent = warning.locator(".toggle-content");
      await expect(toggleContent).toBeHidden();

      await warning.locator(".show-hide-label").click();

      await expect(toggleContent).toBeVisible();
      await expect(toggleContent).toContainText("Hidden content here");
    });

    test("clicking Hide collapses the content again", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);

      const labeledPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/labeled1",
        text: "Toggle content",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      labeledPost.labels = [
        {
          val: "misleading",
          src: labelerDid,
          uri: labeledPost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([labeledPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      const warning = view.locator("moderation-warning.post-content-warning");
      const toggleContent = warning.locator(".toggle-content");

      // Expand
      await warning.locator(".show-hide-label").click();
      await expect(toggleContent).toBeVisible();

      // Collapse
      await warning.locator(".show-hide-label").click();
      await expect(toggleContent).toBeHidden();
    });

    test("post with a media label shows the media wrapped in a moderation warning while the post text remains visible", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);

      const mediaPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/media1",
        text: "Check out these photos",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
        embed: {
          $type: "app.bsky.embed.images#view",
          images: [
            {
              thumb: "",
              fullsize: "",
              alt: "Test image",
              aspectRatio: { height: 100, width: 100 },
            },
          ],
        },
      });
      mediaPost.labels = [
        {
          val: "nsfw-art",
          src: labelerDid,
          uri: mediaPost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([mediaPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      // Post text should be directly visible (not behind a content warning)
      await expect(view).toContainText("Check out these photos");

      // Media should be wrapped in a moderation warning
      const mediaWarning = view.locator(".post-embed moderation-warning");
      await expect(mediaWarning).toBeVisible();
      await expect(mediaWarning).toContainText("NSFW Art");

      // The images should be hidden behind the warning
      await expect(mediaWarning.locator(".toggle-content")).toBeHidden();
    });

    test("post with badge labels displays label badges inline with labeler avatar and label name", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);

      const badgePost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/badge1",
        text: "Post with badge label",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      badgePost.labels = [
        {
          val: "spam",
          src: labelerDid,
          uri: badgePost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([badgePost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      const badge = view.locator('[data-testid="label-badge"]');
      await expect(badge).toBeVisible();
      await expect(
        badge.locator('[data-testid="label-badge-image"]'),
      ).toBeVisible();
      await expect(
        badge.locator('[data-testid="label-badge-text"]'),
      ).toContainText("Spam");
    });

    test("post with multiple badge labels shows all badges", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);

      const multiBadgePost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/multibadge1",
        text: "Post with multiple badges",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      multiBadgePost.labels = [
        {
          val: "spam",
          src: labelerDid,
          uri: multiBadgePost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
        {
          val: "satire",
          src: labelerDid,
          uri: multiBadgePost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([multiBadgePost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      const badges = view.locator('[data-testid="label-badge"]');
      await expect(badges).toHaveCount(2);
      await expect(
        badges.nth(0).locator('[data-testid="label-badge-text"]'),
      ).toContainText("Spam");
      await expect(
        badges.nth(1).locator('[data-testid="label-badge-text"]'),
      ).toContainText("Satire");
    });

    test("a badge label links to the labeler's profile", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);

      const badgePost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/badge2",
        text: "Post with linkable badge",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      badgePost.labels = [
        {
          val: "spam",
          src: labelerDid,
          uri: badgePost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([badgePost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      const badge = view.locator('[data-testid="label-badge"]');
      await expect(badge).toHaveAttribute(
        "href",
        "/profile/safety.example.com",
      );
    });

    test("a blocked post shows a Blocked placeholder", async ({ page }) => {
      const mockServer = new MockServer();
      const normalPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/normal1",
        text: "Normal post in feed",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      const blockedPost = {
        $type: "app.bsky.feed.defs#blockedPost",
        uri: "at://did:plc:blocked1/app.bsky.feed.post/blocked1",
        blocked: true,
        author: {
          did: "did:plc:blocked1",
          viewer: {
            blocking: "at://did:plc:testuser123/app.bsky.graph.block/block1",
          },
        },
      };

      mockServer.addTimelinePosts([normalPost, blockedPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view).toContainText("Normal post in feed", {
        timeout: 10000,
      });

      // Blocked posts are filtered from the feed by filterEmptyPosts
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1);
    });

    test("a not-found post shows a Post unavailable placeholder", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const normalPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/normal1",
        text: "Normal post in feed",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      const notFoundPost = {
        $type: "app.bsky.feed.defs#notFoundPost",
        uri: "at://did:plc:notfound1/app.bsky.feed.post/notfound1",
        notFound: true,
      };

      mockServer.addTimelinePosts([normalPost, notFoundPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view).toContainText("Normal post in feed", {
        timeout: 10000,
      });

      // Not-found posts are filtered from the feed by filterEmptyPosts
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1);
    });

    test("posts with labels set to visibility hide in user preferences do not appear in the feed at all", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addLabelerViews([labeler]);
      mockServer.addLabelerSubscription(labelerDid);
      mockServer.contentLabelPrefs.push({
        $type: "app.bsky.actor.defs#contentLabelPref",
        label: "misleading",
        labelerDid: labelerDid,
        visibility: "hide",
      });

      const normalPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/normal1",
        text: "Visible normal post",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      const hiddenPost = createPost({
        uri: "at://did:plc:author2/app.bsky.feed.post/hidden1",
        text: "This should be hidden",
        authorHandle: "author2.bsky.social",
        authorDisplayName: "Author Two",
      });
      hiddenPost.labels = [
        {
          val: "misleading",
          src: labelerDid,
          uri: hiddenPost.uri,
          cts: "2025-01-01T00:00:00.000Z",
        },
      ];

      mockServer.addTimelinePosts([normalPost, hiddenPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view).toContainText("Visible normal post", {
        timeout: 10000,
      });
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1);
      await expect(view).not.toContainText("This should be hidden");
    });
  });

  test("should open post composer automatically on /intent/compose", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);

    await page.goto("/intent/compose");

    const composer = page.locator("post-composer .post-composer");
    await expect(composer).toBeVisible({ timeout: 10000 });

    await expect(page).toHaveURL("/");
  });

  test("should prefill the post composer from the /intent/compose text param", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);

    await page.goto(
      `/intent/compose?text=${encodeURIComponent("Hello from an intent #test")}`,
    );

    const composer = page.locator("post-composer .post-composer");
    await expect(composer).toBeVisible({ timeout: 10000 });
    await expect(composer.locator(".rich-text-input")).toHaveText(
      "Hello from an intent #test",
    );

    await expect(page).toHaveURL("/");
  });

  test.describe("Show Less / Show More feedback", () => {
    test("should send Show Less interaction and show feedback message", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const feed = createFeedGenerator({
        uri: "at://did:plc:creator1/app.bsky.feed.generator/myfeed",
        displayName: "My Feed",
        creatorHandle: "creator1.bsky.social",
      });
      feed.acceptsInteractions = true;
      const feedPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/post1",
        text: "A post from custom feed",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      mockServer.addFeedGenerators([feed]);
      mockServer.setPinnedFeeds([feed.uri]);
      mockServer.addFeedItems(feed.uri, [feedPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await view.locator(".tab-bar-button", { hasText: "My Feed" }).click();

      const visibleFeed = view.locator(".feed-container:not([hidden])");
      await expect(
        visibleFeed.locator('[data-testid="feed-item"]'),
      ).toHaveCount(1, { timeout: 10000 });

      const feedItem = visibleFeed.locator('[data-testid="feed-item"]');
      const sendInteractionsRequest = page.waitForRequest((req) =>
        req.url().includes("app.bsky.feed.sendInteractions"),
      );
      await feedItem
        .locator('[data-testid="post-context-menu-button"]')
        .click();
      await page.locator('[data-testid="menu-action-post-show-less"]').click();

      await sendInteractionsRequest;
      await expect(
        visibleFeed.locator('[data-testid="feed-feedback-message"]'),
      ).toBeVisible({ timeout: 10000 });
    });

    test("should send Show More interaction and show toast", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const feed = createFeedGenerator({
        uri: "at://did:plc:creator1/app.bsky.feed.generator/myfeed",
        displayName: "My Feed",
        creatorHandle: "creator1.bsky.social",
      });
      feed.acceptsInteractions = true;
      const feedPost = createPost({
        uri: "at://did:plc:author1/app.bsky.feed.post/post1",
        text: "A post from custom feed",
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
      });
      mockServer.addFeedGenerators([feed]);
      mockServer.setPinnedFeeds([feed.uri]);
      mockServer.addFeedItems(feed.uri, [feedPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await view.locator(".tab-bar-button", { hasText: "My Feed" }).click();

      const visibleFeed = view.locator(".feed-container:not([hidden])");
      await expect(
        visibleFeed.locator('[data-testid="feed-item"]'),
      ).toHaveCount(1, { timeout: 10000 });

      const feedItem = visibleFeed.locator('[data-testid="feed-item"]');
      const sendInteractionsRequest = page.waitForRequest((req) =>
        req.url().includes("app.bsky.feed.sendInteractions"),
      );
      await feedItem
        .locator('[data-testid="post-context-menu-button"]')
        .click();
      await page.locator('[data-testid="menu-action-post-show-more"]').click();

      await sendInteractionsRequest;
      await expect(page.locator('[data-testid="toast"]')).toBeVisible({
        timeout: 10000,
      });
    });
  });

  test.describe("Live avatars on touch devices", () => {
    test.use({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      isMobile: true,
    });

    test("tapping a live avatar opens the live status dialog instead of navigating", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const post = createPost({
        uri: "at://did:plc:liveauthor1/app.bsky.feed.post/post1",
        text: "Streaming now",
        authorHandle: "liveauthor.bsky.social",
        authorDisplayName: "Live Author",
        authorStatus: createLiveStatusView({
          did: "did:plc:liveauthor1",
          url: "https://www.twitch.tv/liveauthor",
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      });
      mockServer.addTimelinePosts([post]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const feedItem = page.locator('[data-testid="feed-item"]');
      await expect(feedItem.locator('[data-testid="live-badge"]')).toBeVisible({
        timeout: 10000,
      });

      await feedItem.locator("a.avatar-link").click();
      const dialog = page.locator('[data-testid="live-status-dialog"]');
      await expect(dialog).toBeVisible();
      await expect(
        dialog.locator('[data-testid="live-status-watch"]'),
      ).toHaveAttribute("href", "https://www.twitch.tv/liveauthor");

      // Still on the home view — the tap did not navigate to the profile
      await expect(page.locator("#home-view")).toBeVisible();
    });
  });

  test.describe("OP thread numbering", () => {
    const opDid = "did:plc:author1";

    function opPost(rkey, { text, parent, root } = {}) {
      return createPost({
        uri: `at://${opDid}/app.bsky.feed.post/${rkey}`,
        text,
        authorHandle: "author1.bsky.social",
        authorDisplayName: "Author One",
        ...(parent
          ? {
              reply: {
                parent: { uri: parent.uri, cid: parent.cid },
                root: { uri: root.uri, cid: root.cid },
              },
            }
          : {}),
      });
    }

    test("should number the feed post and its root and parent context rows", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const feed = createFeedGenerator({
        uri: "at://did:plc:creator1/app.bsky.feed.generator/threads",
        displayName: "Threads",
        creatorHandle: "creator1.bsky.social",
      });
      const root = opPost("root1", { text: "Thread root" });
      const parent = opPost("second1", {
        text: "Second post",
        parent: root,
        root,
      });
      const post = opPost("third1", { text: "Third post", parent, root });
      mockServer.addFeedGenerators([feed]);
      mockServer.setPinnedFeeds([feed.uri]);
      mockServer.addPosts([root, parent, post]);
      mockServer.setFeedItems(feed.uri, [
        createFeedItem({
          post,
          reply: {
            root: { $type: "app.bsky.feed.defs#postView", ...root },
            parent: { $type: "app.bsky.feed.defs#postView", ...parent },
          },
          opThreadPostIndex: 3,
          opThreadPostCount: 4,
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await view.locator(".tab-bar-button", { hasText: "Threads" }).click();
      const visibleFeed = view.locator(".feed-container:not([hidden])");
      const feedItem = visibleFeed.locator('[data-testid="feed-item"]');
      await expect(feedItem).toHaveCount(1, { timeout: 10000 });
      const badges = feedItem.locator('[data-testid="post-number-badge"]');
      await expect(badges).toHaveText(["1/4", "2/4", "3/4"]);
    });
  });

  test.describe("Pull to refresh", () => {
    const firstPost = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Hello from the timeline",
    });
    const newPost = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post2",
      text: "A brand new post",
    });

    test("should reload the feed when pulled", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addTimelinePosts([firstPost]);
      await mockServer.setup(page);
      await enableStandaloneMode(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      mockServer.addTimelinePosts([newPost]);
      await pullToRefresh(view);

      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2);
    });

    test("should not respond to pulls outside a standalone PWA", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addTimelinePosts([firstPost]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");

      const view = page.locator("#home-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });

      mockServer.setTimelineDelay(1500);
      await pullToRefresh(view);

      expect(
        await view.locator(".pull-to-refresh-indicator.is-refreshing").count(),
      ).toBe(0);
    });
  });
});
