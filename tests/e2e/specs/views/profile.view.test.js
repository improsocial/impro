import { test, expect } from "../../base.js";
import {
  login,
  disableShareSheet,
  enableStandaloneMode,
  pullToRefresh,
} from "../../helpers.js";
import { userProfile } from "../../testData.js";
import { MockServer } from "../../mockServer.js";
import {
  createPost,
  createProfile,
  createFeedGenerator,
  createLabelerView,
  createList,
  createLiveStatusView,
  createProfileLinkView,
} from "../../../shared/factories.js";

const otherUser = createProfile({
  did: "did:plc:otheruser1",
  handle: "otheruser.bsky.social",
  displayName: "Other User",
  followersCount: 120,
  followsCount: 45,
  postsCount: 87,
  description: "Hello, I'm a test user!",
});

const labelerUser = createProfile({
  did: "did:plc:labeler123",
  handle: "testlabeler.bsky.social",
  displayName: "Test Labeler",
  followersCount: 500,
  followsCount: 10,
  postsCount: 0,
  description: "A test labeler service",
  associated: { labeler: true },
});

const labelerView = createLabelerView({
  did: "did:plc:labeler123",
  handle: "testlabeler.bsky.social",
  displayName: "Test Labeler",
  creator: labelerUser,
  labelDefinitions: [
    {
      identifier: "custom-label",
      severity: "alert",
      blurs: "content",
      defaultSetting: "warn",
      adultOnly: false,
      locales: [
        {
          lang: "en",
          name: "Custom Label",
          description: "This is a custom content label",
        },
      ],
    },
    {
      identifier: "badge-label",
      severity: "inform",
      blurs: "none",
      defaultSetting: "warn",
      adultOnly: false,
      locales: [
        {
          lang: "en",
          name: "Badge Label",
          description: "This is a badge-type label",
        },
      ],
    },
    {
      identifier: "!system-label",
      severity: "alert",
      blurs: "content",
      defaultSetting: "hide",
      adultOnly: false,
      locales: [
        {
          lang: "en",
          name: "System Label",
          description: "This is a non-configurable system label",
        },
      ],
    },
  ],
});

test.describe("Profile view", () => {
  test("should rewrite the URL to the user's handle when visiting /profile", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);
    await login(page);
    await page.goto("/profile");

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      userProfile.displayName,
      { timeout: 10000 },
    );
    await expect(page).toHaveURL(`/profile/${userProfile.handle}`);
  });

  test("should show a header skeleton until the profile loads", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.setGetProfileDelay(1500);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(
      view.locator('[data-testid="profile-card-skeleton"]'),
    ).toBeVisible({ timeout: 10000 });

    await expect(view.locator('[data-testid="profile-name"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="profile-card-skeleton"]'),
    ).toHaveCount(0);
  });

  test("should display profile name, handle, and stats", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );
    await expect(view.locator(".profile-handle")).toContainText(
      "@otheruser.bsky.social",
    );
    await expect(view.locator('[data-testid="profile-stats"]')).toContainText(
      "120 followers",
    );
    await expect(view.locator('[data-testid="profile-stats"]')).toContainText(
      "45 following",
    );
    await expect(view.locator('[data-testid="profile-stats"]')).toContainText(
      "87 posts",
    );
  });

  test("should display badge label pills on a labeled profile", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const labeledUser = createProfile({
      did: "did:plc:labeleduser1",
      handle: "labeled.bsky.social",
      displayName: "Labeled User",
      labels: [
        {
          val: "badge-label",
          src: "did:plc:labeler123",
          uri: "did:plc:labeleduser1",
          cts: "2025-01-01T00:00:00.000Z",
        },
      ],
    });
    mockServer.addProfile(labeledUser);
    mockServer.addLabelerViews([labelerView]);
    mockServer.addLabelerSubscription("did:plc:labeler123");
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${labeledUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Labeled User",
      { timeout: 10000 },
    );
    const labelBadge = view.locator(
      '.profile-card [data-testid="label-badge"]',
    );
    await expect(labelBadge).toBeVisible();
    await expect(
      labelBadge.locator('[data-testid="label-badge-text"]'),
    ).toContainText("Badge Label");
  });

  test("should show a warning badge in place of an invalid handle", async ({
    page,
  }) => {
    const invalidHandleUser = createProfile({
      did: "did:plc:invalidhandle1",
      handle: "handle.invalid",
      displayName: "Invalid Handle User",
    });
    const mockServer = new MockServer();
    mockServer.addProfile(invalidHandleUser);
    mockServer.addAuthorFeedPosts(
      invalidHandleUser.did,
      "posts_and_author_threads",
      [
        createPost({
          uri: "at://did:plc:invalidhandle1/app.bsky.feed.post/1",
          author: invalidHandleUser,
          text: "Hello",
        }),
      ],
    );
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${invalidHandleUser.did}`);

    const view = page.locator("#profile-view");
    await expect(
      view.locator('.profile-handle [data-testid="invalid-handle-badge"]'),
    ).toBeVisible({ timeout: 10000 });
    await expect(view.locator(".profile-handle")).not.toContainText(
      "handle.invalid",
    );
    const postHandleBadge = view.locator(
      '[data-testid="post-author-handle"] [data-testid="invalid-handle-badge"]',
    );
    await expect(postHandleBadge).toBeVisible();

    await postHandleBadge.click();
    await expect(page.locator('[data-testid="alert-modal"]')).toBeVisible();
    await expect(page).toHaveURL(`/profile/${invalidHandleUser.did}`);
  });

  test("should display profile description", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator(".profile-description")).toContainText(
      "Hello, I'm a test user!",
      { timeout: 10000 },
    );
  });

  test.describe("Long descriptions", () => {
    const longBioUser = createProfile({
      did: "did:plc:longbio1",
      handle: "longbio.bsky.social",
      displayName: "Long Bio",
      description: [
        "First line",
        ...Array(50).fill("filler"),
        "Last line",
      ].join("\n"),
    });

    test("should collapse a long description and toggle it", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(longBioUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${longBioUser.did}`);

      const view = page.locator("#profile-view");
      const description = view.locator(".profile-description");
      const toggle = description.locator(
        '[data-testid="collapsible-content-toggle"]',
      );
      await expect(toggle).toHaveAttribute("data-teststate", "collapsed", {
        timeout: 10000,
      });
      const collapsedHeight = (await description.boundingBox()).height;

      await toggle.click();
      await expect(toggle).toHaveAttribute("data-teststate", "expanded");
      const expandedHeight = (await description.boundingBox()).height;
      expect(expandedHeight).toBeGreaterThan(collapsedHeight * 2);

      await toggle.click();
      await expect(toggle).toHaveAttribute("data-teststate", "collapsed");
      expect((await description.boundingBox()).height).toBe(collapsedHeight);
    });

    test("should not show a toggle for a short description", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${otherUser.did}`);

      const description = page.locator("#profile-view .profile-description");
      await expect(description).toContainText("Hello, I'm a test user!", {
        timeout: 10000,
      });
      await expect(
        description.locator('[data-testid="collapsible-content-toggle"]'),
      ).toHaveCount(0);
    });
  });

  test.describe("Handle link", () => {
    test("should show a link for a custom domain handle", async ({ page }) => {
      const customHandleUser = createProfile({
        did: "did:plc:customhandle1",
        handle: "alice.example.com",
        displayName: "Alice",
      });
      const mockServer = new MockServer();
      mockServer.addProfile(customHandleUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${customHandleUser.did}`);

      const view = page.locator("#profile-view");
      const link = view.locator('[data-testid="profile-handle-link"]');
      await expect(link).toBeVisible({ timeout: 10000 });
      await expect(link).toHaveAttribute("href", "https://alice.example.com");
      await expect(link).toHaveAttribute("target", "_blank");
    });

    test("should not show a link for a bsky.social handle", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(
        view.locator('[data-testid="profile-handle-link"]'),
      ).toHaveCount(0);
    });

    test("should not show a link for an invalid handle", async ({ page }) => {
      const invalidHandleUser = createProfile({
        did: "did:plc:invalidhandle1",
        handle: "handle.invalid",
        displayName: "Invalid Handle User",
      });
      const mockServer = new MockServer();
      mockServer.addProfile(invalidHandleUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${invalidHandleUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(
        view.locator('[data-testid="profile-handle-link"]'),
      ).toHaveCount(0);
    });
  });

  test.describe("Profile links", () => {
    const profileWithLinks = createProfile({
      did: "did:plc:linksuser1",
      handle: "linksuser.bsky.social",
      displayName: "Links User",
      description: "I have links",
      links: [
        createProfileLinkView({
          did: "did:plc:linksuser1",
          rkey: "link1",
          url: "https://example.com/portfolio",
          title: "My Portfolio",
        }),
        createProfileLinkView({
          did: "did:plc:linksuser1",
          rkey: "link2",
          url: "https://www.example.org/",
        }),
        createProfileLinkView({
          did: "did:plc:linksuser1",
          rkey: "link3",
          url: "https://bit.ly/abc123",
          title: "Shortened",
        }),
        createProfileLinkView({
          did: "did:plc:linksuser1",
          rkey: "link4",
          url: "http://insecure.example.com",
          title: "Insecure",
        }),
        createProfileLinkView({
          did: "did:plc:linksuser1",
          rkey: "link5",
          url: "https://example.com/portfolio",
          title: "Duplicate",
        }),
      ],
    });

    test("should show showable links under the bio", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(profileWithLinks);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${profileWithLinks.did}`);

      const view = page.locator("#profile-view");
      const links = view.locator('[data-testid="profile-link"]');
      await expect(links).toHaveCount(2, { timeout: 10000 });
      await expect(links.nth(0)).toHaveAttribute(
        "href",
        "https://example.com/portfolio",
      );
      await expect(links.nth(0)).toHaveAttribute("target", "_blank");
      await expect(links.nth(0)).toContainText("My Portfolio");
      await expect(links.nth(1)).toContainText("example.org");
    });

    test("should show a link's full destination on hover", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(profileWithLinks);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${profileWithLinks.did}`);

      const view = page.locator("#profile-view");
      const firstLink = view.locator('[data-testid="profile-link"]').first();
      await expect(firstLink).toBeVisible({ timeout: 10000 });
      await firstLink.hover();

      const tooltip = page.locator('[data-testid="profile-link-tooltip"]');
      await expect(
        tooltip.locator('[data-testid="profile-link-destination"]'),
      ).toHaveText("example.com/portfolio");

      await page.mouse.move(0, 0);
      await expect(tooltip).toBeHidden();
    });

    test("should not show links on a blocked profile", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile({
        ...profileWithLinks,
        viewer: { ...profileWithLinks.viewer, blocking: "at://block" },
      });
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${profileWithLinks.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="blocked-badge"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(view.locator('[data-testid="profile-link"]')).toHaveCount(0);
    });
  });

  test("should display known followers summary when present", async ({
    page,
  }) => {
    const knownFollower1 = createProfile({
      did: "did:plc:kf1",
      handle: "kf1.bsky.social",
      displayName: "Known One",
    });
    const knownFollower2 = createProfile({
      did: "did:plc:kf2",
      handle: "kf2.bsky.social",
      displayName: "Known Two",
    });
    const knownFollower3 = createProfile({
      did: "did:plc:kf3",
      handle: "kf3.bsky.social",
      displayName: "Known Three",
    });
    const profileWithKnown = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        knownFollowers: {
          count: 15,
          followers: [knownFollower1, knownFollower2, knownFollower3],
        },
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(profileWithKnown);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${profileWithKnown.did}`);

    const summary = page
      .locator("#profile-view")
      .locator('[data-testid="known-followers-summary"]');
    await expect(summary).toBeVisible({ timeout: 10000 });
    await expect(summary).toContainText("Known One");
    await expect(summary).toContainText("Known Two");
    await expect(summary).toContainText("13 others");
    await expect(summary).toHaveAttribute(
      "href",
      `/profile/${profileWithKnown.handle}/known-followers`,
    );
    await expect(summary.locator(".known-followers-avatar")).toHaveCount(3);
  });

  test("should not display known followers summary on own profile", async ({
    page,
  }) => {
    const ownProfile = {
      ...userProfile,
      viewer: {
        ...(userProfile.viewer || {}),
        knownFollowers: {
          count: 5,
          followers: [
            createProfile({
              did: "did:plc:kfA",
              handle: "kfA.bsky.social",
              displayName: "Known A",
            }),
          ],
        },
      },
    };
    const mockServer = new MockServer();
    mockServer.addProfile(ownProfile);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${ownProfile.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="known-followers-summary"]'),
    ).toHaveCount(0);
  });

  test("should display 'Follows you' badge when the user follows you", async ({
    page,
  }) => {
    const followingUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        followedBy: "at://did:plc:otheruser1/app.bsky.graph.follow/abc",
      },
    };
    const mockServer = new MockServer();
    mockServer.addProfile(followingUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${followingUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="follows-you-badge"]')).toBeVisible(
      { timeout: 10000 },
    );
  });

  test("should show '+ Follow' button for unfollowed profiles", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(
      view.locator('[data-testid="follow-button"][data-teststate="follow"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should show 'Following' button for followed profiles", async ({
    page,
  }) => {
    const followedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        following: "at://did:plc:testuser123/app.bsky.graph.follow/xyz",
      },
    };
    const mockServer = new MockServer();
    mockServer.addProfile(followedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${followedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(
      view.locator('[data-testid="follow-button"][data-teststate="following"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should display posts in the author feed", async ({ page }) => {
    const post1 = createPost({
      uri: "at://did:plc:otheruser1/app.bsky.feed.post/post1",
      text: "First post by other user",
      authorHandle: otherUser.handle,
      authorDisplayName: otherUser.displayName,
    });
    const post2 = createPost({
      uri: "at://did:plc:otheruser1/app.bsky.feed.post/post2",
      text: "Second post by other user",
      authorHandle: otherUser.handle,
      authorDisplayName: otherUser.displayName,
    });

    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addAuthorFeedPosts(otherUser.did, "posts_and_author_threads", [
      post1,
      post2,
    ]);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2, {
      timeout: 10000,
    });
    await expect(view).toContainText("First post by other user");
    await expect(view).toContainText("Second post by other user");
  });

  test("should load more posts when scrolling to the bottom of profile feed", async ({
    page,
  }) => {
    const posts = [];
    for (let i = 1; i <= 60; i++) {
      posts.push(
        createPost({
          uri: `at://did:plc:otheruser1/app.bsky.feed.post/profilepost${i}`,
          text: `Profile post ${i}`,
          authorHandle: otherUser.handle,
          authorDisplayName: otherUser.displayName,
        }),
      );
    }

    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addAuthorFeedPosts(
      otherUser.did,
      "posts_and_author_threads",
      posts,
    );
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    const items = view.locator('[data-testid="feed-item"]');

    // Wait for initial batch to load
    await expect(items.first()).toBeVisible({ timeout: 10000 });
    const initialCount = await items.count();
    expect(initialCount).toBeLessThan(60);

    // Scroll to bottom to trigger infinite scroll
    await items.last().scrollIntoViewIfNeeded();

    // Verify more posts loaded
    await expect(items).toHaveCount(60, { timeout: 10000 });
    await expect(view).toContainText("Profile post 60");
  });

  test("should show empty feed message when there are no posts", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(
      view.locator('[data-testid="empty-state"]').first(),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should show Posts, Replies, Media, and Videos tabs", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    const tabBar = view.locator("tab-bar");
    await expect(tabBar.locator(".tab-bar-button")).toHaveCount(4, {
      timeout: 10000,
    });
    await expect(tabBar.locator(".tab-bar-button").nth(0)).toHaveAttribute(
      "data-testid",
      "tab-posts",
    );
    await expect(tabBar.locator(".tab-bar-button").nth(1)).toHaveAttribute(
      "data-testid",
      "tab-replies",
    );
    await expect(tabBar.locator(".tab-bar-button").nth(2)).toHaveAttribute(
      "data-testid",
      "tab-media",
    );
    await expect(tabBar.locator(".tab-bar-button").nth(3)).toHaveAttribute(
      "data-testid",
      "tab-videos",
    );
  });

  test("should show video posts in the Videos tab", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addAuthorFeedPosts(otherUser.did, "posts_with_video", [
      createPost({
        uri: "at://did:plc:otheruser1/app.bsky.feed.post/video1",
        text: "Video post",
        authorHandle: otherUser.handle,
        authorDisplayName: otherUser.displayName,
      }),
    ]);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const tabBar = page.locator("#profile-view tab-bar");
    await tabBar.locator('[data-testid="tab-videos"]').click({
      timeout: 10000,
    });
    await expect(tabBar.locator('[data-testid="tab-videos"]')).toHaveClass(
      /active/,
    );
    await expect(
      page.locator(
        '#profile-view .feed-container:not([hidden]) [data-testid="feed-item"]',
      ),
    ).toContainText("Video post");
  });

  test("should switch active tab when clicking tab buttons", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    const tabBar = view.locator("tab-bar");

    // Posts tab should be active by default
    await expect(tabBar.locator('[data-testid="tab-posts"]')).toHaveClass(
      /active/,
      { timeout: 10000 },
    );

    // Click Replies tab
    await tabBar.locator('[data-testid="tab-replies"]').click();
    await expect(tabBar.locator('[data-testid="tab-replies"]')).toHaveClass(
      /active/,
    );

    // Click Media tab
    await tabBar.locator('[data-testid="tab-media"]').click();
    await expect(tabBar.locator('[data-testid="tab-media"]')).toHaveClass(
      /active/,
    );

    // Click back to Posts tab
    await tabBar.locator('[data-testid="tab-posts"]').click();
    await expect(tabBar.locator('[data-testid="tab-posts"]')).toHaveClass(
      /active/,
    );
  });

  test.describe("Tab scroll positions", () => {
    test.beforeEach(async ({ page }) => {
      const createPosts = (prefix) =>
        Array.from({ length: 30 }, (_, index) =>
          createPost({
            uri: `at://did:plc:otheruser1/app.bsky.feed.post/${prefix}${index + 1}`,
            text: `${prefix} #${index + 1}.`,
            authorHandle: otherUser.handle,
            authorDisplayName: otherUser.displayName,
          }),
        );
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      mockServer.addAuthorFeedPosts(
        otherUser.did,
        "posts_and_author_threads",
        createPosts("post"),
      );
      mockServer.addAuthorFeedPosts(
        otherUser.did,
        "posts_with_media",
        createPosts("media"),
      );
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${otherUser.did}`);
      await expect(
        page.locator('#profile-view [data-testid="feed-item"]').first(),
      ).toBeVisible({ timeout: 10000 });
    });

    const getScrollY = (page) => page.evaluate(() => window.scrollY);
    const visibleFeedItem = (page, text) =>
      page
        .locator(
          '#profile-view .feed-container:not([hidden]) [data-testid="feed-item"]',
        )
        .filter({ hasText: text });

    test("should keep the scroll position when the tab bar isn't stuck", async ({
      page,
    }) => {
      const tabBar = page.locator("#profile-view tab-bar");
      await tabBar.locator('[data-testid="tab-media"]').click();
      await expect(visibleFeedItem(page, "media #1.")).toBeVisible();
      expect(await getScrollY(page)).toBe(0);
    });

    test("should restore each tab's scroll position once the tab bar is stuck", async ({
      page,
    }) => {
      const tabBar = page.locator("#profile-view tab-bar");
      const stickyTabBar = page.locator("#profile-view .profile-tab-bar");

      await visibleFeedItem(page, "post #20.").scrollIntoViewIfNeeded();
      const postsScrollY = await getScrollY(page);

      // An unvisited tab opens with the tab bar stuck at the top
      await tabBar.locator('[data-testid="tab-media"]').click();
      await expect(visibleFeedItem(page, "media #1.")).toBeVisible();
      await expect
        .poll(async () => (await stickyTabBar.boundingBox()).y)
        .toBeCloseTo(0, 0);
      expect(await getScrollY(page)).toBeLessThan(postsScrollY);

      await visibleFeedItem(page, "media #25.").scrollIntoViewIfNeeded();
      const mediaScrollY = await getScrollY(page);

      await tabBar.locator('[data-testid="tab-posts"]').click();
      await expect.poll(() => getScrollY(page)).toBe(postsScrollY);

      await tabBar.locator('[data-testid="tab-media"]').click();
      await expect.poll(() => getScrollY(page)).toBe(mediaScrollY);
    });
  });

  test("should show Likes tab on own profile", async ({ page }) => {
    const currentUserProfile = {
      ...userProfile,
      followersCount: 10,
      followsCount: 5,
      postsCount: 20,
    };

    const mockServer = new MockServer();
    mockServer.addProfile(currentUserProfile);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const view = page.locator("#profile-view");
    const tabBar = view.locator("tab-bar");
    await expect(tabBar.locator(".tab-bar-button")).toHaveCount(6, {
      timeout: 10000,
    });
    await expect(tabBar.locator(".tab-bar-button").nth(4)).toHaveAttribute(
      "data-testid",
      "tab-likes",
    );
    await expect(
      tabBar.locator('[data-testid="tab-starter-packs"]'),
    ).toBeVisible();
  });

  test("should not show follow or chat buttons on own profile", async ({
    page,
  }) => {
    const currentUserProfile = {
      ...userProfile,
      followersCount: 10,
      followsCount: 5,
      postsCount: 20,
    };

    const mockServer = new MockServer();
    mockServer.addProfile(currentUserProfile);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Test User",
      { timeout: 10000 },
    );
    await expect(
      view.locator('[data-testid="follow-button"]'),
    ).not.toBeVisible();
    await expect(view.locator('[data-testid="chat-button"]')).not.toBeVisible();
  });

  test("should show enabled chat button for users who can be messaged without following them", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile({ ...otherUser, canChat: true });
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    const chatButton = view.locator('[data-testid="chat-button"]');
    await expect(chatButton).toBeVisible({ timeout: 10000 });
    await expect(chatButton).toBeEnabled({ timeout: 10000 });
  });

  test("should hide chat button for followed users who cannot be messaged", async ({
    page,
  }) => {
    const followedUser = {
      ...otherUser,
      viewer: { ...otherUser.viewer, following: "at://follow" },
    };
    const mockServer = new MockServer();
    mockServer.addProfile({ ...followedUser, canChat: false });
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${followedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );
    await page.waitForLoadState("networkidle");
    await expect(view.locator('[data-testid="chat-button"]')).not.toBeVisible();
  });

  test("should display 'User Blocked' badge and hide feed for blocked profiles", async ({
    page,
  }) => {
    const blockedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        blocking: "at://did:plc:testuser123/app.bsky.graph.block/abc",
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(blockedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${blockedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="blocked-badge"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="profile-posts-hidden"]'),
    ).toBeVisible();
    // Should not show follow button; should show unblock button instead
    await expect(
      view.locator('[data-testid="follow-button"]'),
    ).not.toBeVisible();
    await expect(view.locator('[data-testid="unblock-button"]')).toBeVisible();
  });

  test("should not show 'Follows you' badge for blocked profiles", async ({
    page,
  }) => {
    const blockedFollower = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        followedBy: "at://did:plc:otheruser1/app.bsky.graph.follow/abc",
        blocking: "at://did:plc:testuser123/app.bsky.graph.block/xyz",
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(blockedFollower);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${blockedFollower.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="blocked-badge"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="follows-you-badge"]'),
    ).not.toBeVisible();
  });

  test("should hide profile stats when profile is blocked", async ({
    page,
  }) => {
    const blockedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        blocking: "at://did:plc:testuser123/app.bsky.graph.block/abc",
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(blockedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${blockedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="blocked-badge"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="profile-stats"]'),
    ).not.toBeVisible();
  });

  test("should hide profile description when profile is blocked", async ({
    page,
  }) => {
    const blockedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        blocking: "at://did:plc:testuser123/app.bsky.graph.block/abc",
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(blockedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${blockedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="blocked-badge"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(view.locator(".profile-description")).not.toBeVisible();
  });

  test("should hide tab bar and show 'Posts hidden' for blocked profiles", async ({
    page,
  }) => {
    const blockedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        blocking: "at://did:plc:testuser123/app.bsky.graph.block/abc",
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(blockedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${blockedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="blocked-badge"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(view.locator("tab-bar")).not.toBeVisible();
    await expect(
      view.locator('[data-testid="profile-posts-hidden"]'),
    ).toBeVisible();
  });

  test("should navigate to profile by handle", async ({ page }) => {
    const post = createPost({
      uri: "at://did:plc:otheruser1/app.bsky.feed.post/post1",
      text: "Post for handle resolution",
      authorHandle: otherUser.handle,
      authorDisplayName: otherUser.displayName,
    });

    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addPosts([post]);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.handle}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );
  });

  test("should open context menu with profile actions", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await disableShareSheet(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );

    // Open context menu
    await view.locator(".ellipsis-button").click();

    const menu = page.locator(".profile-context-menu");
    await expect(menu.locator("context-menu-item")).toHaveCount(8, {
      timeout: 5000,
    });
    await expect(
      menu.locator('[data-testid="menu-action-profile-open-in-bsky"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-mute-reposts"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-copy-link"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-mute"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-block"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-add-to-lists"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-add-to-starter-packs"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-report"]'),
    ).toBeVisible();
  });

  test("should show 'Unmute Account' in context menu for muted profiles", async ({
    page,
  }) => {
    const mutedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        muted: true,
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(mutedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${mutedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );

    await view.locator(".ellipsis-button").click();

    const menu = page.locator(".profile-context-menu");
    await expect(
      menu.locator(
        '[data-testid="menu-action-profile-mute"][data-teststate="muted"]',
      ),
    ).toBeVisible({ timeout: 5000 });
    await expect(
      menu.locator(
        '[data-testid="menu-action-profile-mute"][data-teststate="unmuted"]',
      ),
    ).not.toBeVisible();
  });

  test("should hide and show reposts from the context menu", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );
    await expect(
      view.locator('[data-testid="reposts-hidden-badge"]'),
    ).not.toBeVisible();

    const menu = page.locator(".profile-context-menu");
    await view.locator(".ellipsis-button").click();
    await menu
      .locator(
        '[data-testid="menu-action-profile-mute-reposts"][data-teststate="unmuted"]',
      )
      .click();

    await expect(
      view.locator('[data-testid="reposts-hidden-badge"]'),
    ).toBeVisible({ timeout: 5000 });

    await view.locator(".ellipsis-button").click();
    await menu
      .locator(
        '[data-testid="menu-action-profile-mute-reposts"][data-teststate="muted"]',
      )
      .click();

    await expect(
      view.locator('[data-testid="reposts-hidden-badge"]'),
    ).not.toBeVisible({ timeout: 5000 });
  });

  test("should not offer hiding reposts for fully muted profiles", async ({
    page,
  }) => {
    const mutedUser = {
      ...otherUser,
      viewer: { ...otherUser.viewer, muted: true },
    };
    const mockServer = new MockServer();
    mockServer.addProfile(mutedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${mutedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );
    await view.locator(".ellipsis-button").click();

    const menu = page.locator(".profile-context-menu");
    await expect(
      menu.locator('[data-testid="menu-action-profile-mute"]'),
    ).toBeVisible({ timeout: 5000 });
    await expect(
      menu.locator('[data-testid="menu-action-profile-mute-reposts"]'),
    ).toHaveCount(0);
  });

  test("should show 'Unblock Account' in context menu for blocked profiles", async ({
    page,
  }) => {
    const blockedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        blocking: "at://did:plc:testuser123/app.bsky.graph.block/abc",
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(blockedUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${blockedUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="blocked-badge"]')).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".ellipsis-button").click();

    const menu = page.locator(".profile-context-menu");
    await expect(
      menu.locator(
        '[data-testid="menu-action-profile-block"][data-teststate="blocking"]',
      ),
    ).toBeVisible({ timeout: 5000 });
    await expect(
      menu.locator(
        '[data-testid="menu-action-profile-block"][data-teststate="not-blocking"]',
      ),
    ).not.toBeVisible();
  });

  test("should not show moderation actions on own profile context menu", async ({
    page,
  }) => {
    const currentUserProfile = {
      ...userProfile,
      followersCount: 10,
      followsCount: 5,
      postsCount: 20,
    };

    const mockServer = new MockServer();
    mockServer.addProfile(currentUserProfile);
    await mockServer.setup(page);
    await disableShareSheet(page);
    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Test User",
      { timeout: 10000 },
    );

    await view.locator(".ellipsis-button").click();

    const menu = page.locator(".profile-context-menu");
    await expect(menu.locator("context-menu-item")).toHaveCount(5, {
      timeout: 5000,
    });
    await expect(
      menu.locator('[data-testid="menu-action-profile-go-live"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-add-to-lists"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-add-to-starter-packs"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-mute"]'),
    ).not.toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-block"]'),
    ).not.toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-profile-report"]'),
    ).not.toBeVisible();
  });

  test("should add and remove the profile from a list via the Add to Lists dialog", async ({
    page,
  }) => {
    const listOne = createList({
      uri: `at://${userProfile.did}/app.bsky.graph.list/list1`,
      name: "Cool People",
      creatorHandle: userProfile.handle,
    });
    const listTwo = createList({
      uri: `at://${userProfile.did}/app.bsky.graph.list/list2`,
      name: "Watch List",
      creatorHandle: userProfile.handle,
    });

    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addLists([listOne, listTwo]);
    mockServer.addActorLists(userProfile.did, [listOne, listTwo]);
    // Profile starts as a member of listTwo only.
    const existingMembershipUri = `at://${userProfile.did}/app.bsky.graph.listitem/existing`;
    mockServer.addCurrentUserListItem({
      uri: existingMembershipUri,
      listUri: listTwo.uri,
      subjectDid: otherUser.did,
    });
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );

    await view.locator(".ellipsis-button").click();
    await page
      .locator('[data-testid="menu-action-profile-add-to-lists"]')
      .click();

    const dialog = page.locator('[data-testid="add-to-lists-dialog"]');
    await expect(dialog).toBeVisible({ timeout: 5000 });
    const rows = dialog.locator('[data-testid="add-to-lists-row"]');
    await expect(rows).toHaveCount(2);

    const listOneRow = dialog.locator(
      `[data-testid="add-to-lists-row"][data-uri="${listOne.uri}"]`,
    );
    const listTwoRow = dialog.locator(
      `[data-testid="add-to-lists-row"][data-uri="${listTwo.uri}"]`,
    );

    await expect(
      listOneRow.locator('[data-testid="add-to-lists-toggle"]'),
    ).toHaveAttribute("data-teststate", "not-member");
    await expect(
      listTwoRow.locator('[data-testid="add-to-lists-toggle"]'),
    ).toHaveAttribute("data-teststate", "member");

    // Capture network calls to verify the right collection/subject.
    const createRequests = [];
    page.on("request", (request) => {
      if (request.url().includes("/xrpc/com.atproto.repo.createRecord")) {
        createRequests.push(request.postDataJSON());
      }
    });
    const deleteRequests = [];
    page.on("request", (request) => {
      if (request.url().includes("/xrpc/com.atproto.repo.deleteRecord")) {
        deleteRequests.push(request.postDataJSON());
      }
    });

    // Add to listOne.
    await listOneRow.locator('[data-testid="add-to-lists-toggle"]').click();
    await expect(
      listOneRow.locator('[data-testid="add-to-lists-toggle"]'),
    ).toHaveAttribute("data-teststate", "member");

    expect(createRequests.length).toBe(1);
    expect(createRequests[0].collection).toBe("app.bsky.graph.listitem");
    expect(createRequests[0].record.subject).toBe(otherUser.did);
    expect(createRequests[0].record.list).toBe(listOne.uri);

    // Remove from listTwo.
    await listTwoRow.locator('[data-testid="add-to-lists-toggle"]').click();
    await expect(
      listTwoRow.locator('[data-testid="add-to-lists-toggle"]'),
    ).toHaveAttribute("data-teststate", "not-member");

    expect(deleteRequests.length).toBe(1);
    expect(deleteRequests[0].collection).toBe("app.bsky.graph.listitem");
    expect(deleteRequests[0].rkey).toBe("existing");
  });

  test("should show empty state in Add to Lists dialog when viewer has no lists", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );

    await view.locator(".ellipsis-button").click();
    await page
      .locator('[data-testid="menu-action-profile-add-to-lists"]')
      .click();

    const dialog = page.locator('[data-testid="add-to-lists-dialog"]');
    await expect(
      dialog.locator('[data-testid="add-to-lists-empty"]'),
    ).toBeVisible({ timeout: 5000 });
  });

  test("should navigate to search page when clicking the search button on another user's profile", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addSearchPosts([
      createPost({
        uri: `at://${otherUser.did}/app.bsky.feed.post/searchresult1`,
        text: "Post found by author filter",
      }),
    ]);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Other User",
      { timeout: 10000 },
    );

    await view.locator('[data-testid="profile-search-posts-button"]').click();

    await expect(page).toHaveURL(
      /\/search\?author=otheruser\.bsky\.social&tab=top/,
      { timeout: 10000 },
    );
    await expect(
      page.locator("#search-view .search-post-results-top [data-post-uri]"),
    ).toHaveCount(1, { timeout: 10000 });
  });

  test("should navigate to search page when clicking the search button on own profile", async ({
    page,
  }) => {
    const currentUserProfile = {
      ...userProfile,
      followersCount: 10,
      followsCount: 5,
      postsCount: 20,
    };

    const mockServer = new MockServer();
    mockServer.addProfile(currentUserProfile);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-name"]')).toContainText(
      "Test User",
      { timeout: 10000 },
    );

    await view.locator('[data-testid="profile-search-posts-button"]').click();

    await expect(page).toHaveURL(/\/search\?from=me&tab=top/, {
      timeout: 10000,
    });
    await expect(
      page.locator('#search-view [data-testid="search-filter-from-me"]'),
    ).toHaveAttribute("data-teststate", "active");
  });

  test("should display generic error when profile fails to load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    // Override getProfile to return 500 for a specific actor
    await page.route("**/xrpc/app.bsky.actor.getProfile*", (route) => {
      const url = new URL(route.request().url());
      const actor = url.searchParams.get("actor");
      if (actor === "did:plc:erroruser") {
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "InternalServerError" }),
        });
      }
      return route.fallback();
    });

    await login(page);
    await page.goto("/profile/did:plc:erroruser");

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-error"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should keep preloading hidden tabs without unhandled errors when preloads fail", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addAuthorFeedPosts(otherUser.did, "posts_and_author_threads", [
      createPost({
        uri: "at://did:plc:otheruser1/app.bsky.feed.post/visible",
        text: "Visible post",
        authorHandle: otherUser.handle,
        authorDisplayName: otherUser.displayName,
      }),
    ]);
    await mockServer.setup(page);

    const failedFilters = [];
    await page.route("**/xrpc/app.bsky.feed.getAuthorFeed*", (route) => {
      const filter = new URL(route.request().url()).searchParams.get("filter");
      if (filter === "posts_and_author_threads") return route.fallback();
      failedFilters.push(filter);
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "InternalServerError" }),
      });
    });

    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error));

    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
      timeout: 10000,
    });
    await expect
      .poll(() => [...failedFilters].sort())
      .toEqual(["posts_with_media", "posts_with_replies", "posts_with_video"]);
    expect(pageErrors).toEqual([]);
  });

  test("should display invalid handle error for malformed handles", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await page.route("**/xrpc/app.bsky.actor.getProfile*", (route) => {
      const url = new URL(route.request().url());
      const actor = url.searchParams.get("actor");
      if (actor === "did:plc:invaliduser") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({
            error: "InvalidRequest",
            message: "Error: actor must be a valid did or a handle",
          }),
        });
      }
      return route.fallback();
    });

    await login(page);
    await page.goto("/profile/did:plc:invaliduser");

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-not-found"]')).toBeVisible(
      { timeout: 10000 },
    );
    await expect(view.locator(".error-state")).toContainText("Invalid handle");
  });

  test("should display suspended account error for AccountTakedown", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await page.route("**/xrpc/app.bsky.actor.getProfile*", (route) => {
      const url = new URL(route.request().url());
      const actor = url.searchParams.get("actor");
      if (actor === "did:plc:suspendeduser") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: "AccountTakedown" }),
        });
      }
      return route.fallback();
    });

    await login(page);
    await page.goto("/profile/did:plc:suspendeduser");

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-not-found"]')).toBeVisible(
      { timeout: 10000 },
    );
    await expect(view.locator(".error-state")).toContainText(
      "Account has been suspended",
    );
  });

  test("should display deactivated account error for AccountDeactivated", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await page.route("**/xrpc/app.bsky.actor.getProfile*", (route) => {
      const url = new URL(route.request().url());
      const actor = url.searchParams.get("actor");
      if (actor === "did:plc:deactivateduser") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: "AccountDeactivated" }),
        });
      }
      return route.fallback();
    });

    await login(page);
    await page.goto("/profile/did:plc:deactivateduser");

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-not-found"]')).toBeVisible(
      { timeout: 10000 },
    );
    await expect(view.locator(".error-state")).toContainText(
      "Account is deactivated",
    );
  });

  test("should display generic not found error for unknown 400 errors", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await page.route("**/xrpc/app.bsky.actor.getProfile*", (route) => {
      const url = new URL(route.request().url());
      const actor = url.searchParams.get("actor");
      if (actor === "did:plc:missinguser") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: "SomeUnknownError" }),
        });
      }
      return route.fallback();
    });

    await login(page);
    await page.goto("/profile/did:plc:missinguser");

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="profile-not-found"]')).toBeVisible(
      { timeout: 10000 },
    );
    await expect(view.locator(".error-state")).toContainText(
      "Profile not found",
    );
  });

  test("should display 'Blocked by User' badge and hide feed when viewer.blockedBy is true", async ({
    page,
  }) => {
    const blockedByUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        blockedBy: true,
      },
    };

    const mockServer = new MockServer();
    mockServer.addProfile(blockedByUser);
    await mockServer.setup(page);
    await login(page);
    await page.goto(`/profile/${blockedByUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="blocked-by-badge"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="profile-posts-hidden"]'),
    ).toBeVisible();
    await expect(view.locator("tab-bar")).not.toBeVisible();
    await expect(
      view.locator('[data-testid="follow-button"]'),
    ).not.toBeVisible();
    await expect(
      view.locator('[data-testid="unblock-button"]'),
    ).not.toBeVisible();
    await expect(view.locator('[data-testid="chat-button"]')).not.toBeVisible();
    await expect(
      view.locator('[data-testid="profile-stats"]'),
    ).not.toBeVisible();
    await expect(view.locator(".profile-description")).not.toBeVisible();
  });

  test.describe("Post notification subscription", () => {
    const followedUser = {
      ...otherUser,
      viewer: {
        ...otherUser.viewer,
        following: "at://did:plc:testuser123/app.bsky.graph.follow/xyz",
      },
    };

    test("should show bell button on other user's profile", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await expect(
        view.locator('[data-testid="post-notifications-button"]'),
      ).toBeVisible({ timeout: 10000 });
    });

    test("should not show bell button when not following the user", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toContainText(
        "Other User",
        { timeout: 10000 },
      );
      await expect(
        view.locator('[data-testid="post-notifications-button"]'),
      ).not.toBeVisible();
    });

    test("should not show bell button when the user disallows subscriptions", async ({
      page,
    }) => {
      const closedUser = {
        ...followedUser,
        associated: { activitySubscription: { allowSubscriptions: "none" } },
      };

      const mockServer = new MockServer();
      mockServer.addProfile(closedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${closedUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="follow-button"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(
        view.locator('[data-testid="post-notifications-button"]'),
      ).not.toBeVisible();
    });

    test("should not show bell button on own profile", async ({ page }) => {
      const currentUserProfile = {
        ...userProfile,
        followersCount: 10,
        followsCount: 5,
        postsCount: 20,
      };

      const mockServer = new MockServer();
      mockServer.addProfile(currentUserProfile);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userProfile.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toContainText(
        "Test User",
        { timeout: 10000 },
      );
      await expect(
        view.locator('[data-testid="post-notifications-button"]'),
      ).not.toBeVisible();
    });

    test("should not show bell button on blocked-by profile", async ({
      page,
    }) => {
      const blockedByUser = {
        ...otherUser,
        viewer: { ...otherUser.viewer, blockedBy: true },
      };

      const mockServer = new MockServer();
      mockServer.addProfile(blockedByUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${blockedByUser.did}`);

      const view = page.locator("#profile-view");
      await expect(
        view.locator('[data-testid="blocked-by-badge"]'),
      ).toBeVisible({ timeout: 10000 });
      await expect(
        view.locator('[data-testid="post-notifications-button"]'),
      ).not.toBeVisible();
    });

    test("should show outline bell icon when not subscribed", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      const bellButton = view.locator(
        '[data-testid="post-notifications-button"]',
      );
      await expect(bellButton).toBeVisible({ timeout: 10000 });
      await expect(bellButton.locator(".icon:not(.filled)")).toBeVisible();
    });

    test("should show filled bell icon when subscribed", async ({ page }) => {
      const subscribedUser = {
        ...followedUser,
        viewer: {
          ...followedUser.viewer,
          activitySubscription: { post: true, reply: false },
        },
      };

      const mockServer = new MockServer();
      mockServer.addProfile(subscribedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${subscribedUser.did}`);

      const view = page.locator("#profile-view");
      const bellButton = view.locator(
        '[data-testid="post-notifications-button"]',
      );
      await expect(bellButton).toBeVisible({ timeout: 10000 });
      await expect(bellButton.locator(".icon.filled")).toBeVisible();
    });

    test("should open post notifications dialog when bell button is clicked", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      const dialog = page.locator(".post-notifications-dialog");
      await expect(dialog).toBeVisible();
    });

    test("should show Posts and Replies toggles in dialog", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      await expect(page.locator('[data-testid="toggle-posts"]')).toBeVisible();
      await expect(
        page.locator('[data-testid="toggle-replies"]'),
      ).toBeVisible();
    });

    test("should have save button disabled when no changes are made", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      await expect(
        page.locator('[data-testid="save-subscription-button"]'),
      ).toBeDisabled();
    });

    test("should enable save button after toggling Posts on", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      await page
        .locator('[data-testid="toggle-posts"] .toggle-switch-track')
        .click();

      await expect(
        page.locator('[data-testid="save-subscription-button"]'),
      ).toBeEnabled();
    });

    test("should auto-disable Replies when Posts is toggled off", async ({
      page,
    }) => {
      const subscribedUser = {
        ...followedUser,
        viewer: {
          ...followedUser.viewer,
          activitySubscription: { post: true, reply: true },
        },
      };

      const mockServer = new MockServer();
      mockServer.addProfile(subscribedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${subscribedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      // Both toggles should be checked initially
      const postsToggle = page.locator('[data-testid="toggle-posts"]');
      const repliesToggle = page.locator('[data-testid="toggle-replies"]');
      await expect(postsToggle).toHaveAttribute("checked", "");
      await expect(repliesToggle).toHaveAttribute("checked", "");

      // Turn off Posts
      await postsToggle.locator(".toggle-switch-track").click();

      // Both should now be unchecked
      await expect(postsToggle).not.toHaveAttribute("checked", "");
      await expect(repliesToggle).not.toHaveAttribute("checked", "");
    });

    test("should auto-enable Posts when Replies is toggled on", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      // Initially both are off
      const postsToggle = page.locator('[data-testid="toggle-posts"]');
      const repliesToggle = page.locator('[data-testid="toggle-replies"]');
      await expect(postsToggle).not.toHaveAttribute("checked", "");
      await expect(repliesToggle).not.toHaveAttribute("checked", "");

      // Toggle Replies on — should auto-enable Posts
      await repliesToggle.locator(".toggle-switch-track").click();

      await expect(postsToggle).toHaveAttribute("checked", "");
      await expect(repliesToggle).toHaveAttribute("checked", "");
    });

    test("should close dialog and update bell icon after saving subscription", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      // Toggle Posts on
      await page
        .locator('[data-testid="toggle-posts"] .toggle-switch-track')
        .click();

      // Save
      await page.locator('[data-testid="save-subscription-button"]').click();

      // Dialog should close
      await expect(
        page.locator(".post-notifications-dialog"),
      ).not.toBeVisible();

      // Bell icon should now be filled
      const bellButton = view.locator(
        '[data-testid="post-notifications-button"]',
      );
      await expect(bellButton.locator(".icon.filled")).toBeVisible();
    });

    test("should close dialog when close button is clicked", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(followedUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${followedUser.did}`);

      const view = page.locator("#profile-view");
      await view
        .locator('[data-testid="post-notifications-button"]')
        .click({ timeout: 10000 });

      await expect(page.locator(".post-notifications-dialog")).toBeVisible();

      await page
        .locator('[data-testid="post-notifications-dialog-close"]')
        .click();

      await expect(
        page.locator(".post-notifications-dialog"),
      ).not.toBeVisible();
    });

    test("should not show bell button when logged out", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);

      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toContainText(
        "Other User",
        { timeout: 10000 },
      );
      await expect(
        view.locator('[data-testid="post-notifications-button"]'),
      ).not.toBeVisible();
    });
  });

  test("should navigate to user profile on /profile", async ({ page }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);

    await page.goto("/profile");

    const profileView = page.locator("#profile-view");
    await expect(profileView).toBeVisible({ timeout: 10000 });

    await expect(
      profileView.locator('[data-testid="profile-name"]'),
    ).toContainText(userProfile.displayName, { timeout: 10000 });
  });

  test.describe("Labeler profiles", () => {
    test("should show '+ Subscribe' button on a labeler profile", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      await mockServer.setup(page);

      await page.route("**/xrpc/app.bsky.labeler.getServices*", (route) => {
        const url = new URL(route.request().url());
        const dids = url.searchParams.getAll("dids");
        if (dids.includes("did:plc:labeler123")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ views: [labelerView] }),
          });
        }
        return route.fallback();
      });

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      await expect(
        view.locator(
          '[data-testid="subscribe-button"][data-teststate="not-subscribed"]',
        ),
      ).toBeVisible({ timeout: 10000 });
    });

    test("should not prefetch the media or video feeds on a labeler profile", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      await mockServer.setup(page);

      await page.route("**/xrpc/app.bsky.labeler.getServices*", (route) => {
        const url = new URL(route.request().url());
        const dids = url.searchParams.getAll("dids");
        if (dids.includes("did:plc:labeler123")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ views: [labelerView] }),
          });
        }
        return route.fallback();
      });

      const authorFeedFilters = [];
      page.on("request", (request) => {
        if (request.url().includes("app.bsky.feed.getAuthorFeed")) {
          authorFeedFilters.push(
            new URL(request.url()).searchParams.get("filter"),
          );
        }
      });

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      await expect(
        view.locator(
          '[data-testid="subscribe-button"][data-teststate="not-subscribed"]',
        ),
      ).toBeVisible({ timeout: 10000 });

      await expect
        .poll(() => authorFeedFilters)
        .toContain("posts_and_author_threads");
      await expect
        .poll(() => authorFeedFilters)
        .toContain("posts_with_replies");
      await page.waitForLoadState("networkidle");
      expect(authorFeedFilters).not.toContain("posts_with_media");
      expect(authorFeedFilters).not.toContain("posts_with_video");
    });

    test("should show 'Labels' tab and 'Subscribed' button when subscribed to a labeler", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      await mockServer.setup(page);

      await page.route("**/xrpc/app.bsky.labeler.getServices*", (route) => {
        const url = new URL(route.request().url());
        const dids = url.searchParams.getAll("dids");
        if (dids.includes("did:plc:labeler123")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ views: [labelerView] }),
          });
        }
        return route.fallback();
      });

      await page.route("**/xrpc/app.bsky.actor.getPreferences*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            preferences: [
              {
                $type: "app.bsky.actor.defs#savedFeedsPrefV2",
                items: [
                  {
                    type: "timeline",
                    value: "following",
                    pinned: true,
                    id: "timeline-following",
                  },
                ],
              },
              {
                $type: "app.bsky.actor.defs#labelersPref",
                labelers: [{ did: "did:plc:labeler123" }],
              },
            ],
          }),
        }),
      );

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(
        tabBar.locator('[data-testid="tab-labeler-settings"]'),
      ).toBeVisible({ timeout: 10000 });

      await expect(
        view.locator(
          '[data-testid="subscribe-button"][data-teststate="subscribed"]',
        ),
      ).toBeVisible();
    });

    test.describe("Unsubscribing", () => {
      test.beforeEach(async ({ page }) => {
        const mockServer = new MockServer();
        mockServer.addProfile(labelerUser);
        mockServer.addLabelerViews([labelerView]);
        mockServer.addLabelerSubscription(labelerUser.did);
        await mockServer.setup(page);

        await login(page);
        await page.goto(`/profile/${labelerUser.did}`);

        await page
          .locator(
            '#profile-view [data-testid="subscribe-button"][data-teststate="subscribed"]',
          )
          .click({ timeout: 10000 });
      });

      test("should unsubscribe after confirming", async ({ page }) => {
        await page.locator('[data-testid="modal-confirm-button"]').click();

        await expect(
          page.locator(
            '#profile-view [data-testid="subscribe-button"][data-teststate="not-subscribed"]',
          ),
        ).toBeVisible();
      });

      test("should stay subscribed after cancelling", async ({ page }) => {
        await page.locator('[data-testid="modal-cancel-button"]').click();

        await expect(
          page.locator('[data-testid="modal-cancel-button"]'),
        ).not.toBeVisible();
        await expect(
          page.locator(
            '#profile-view [data-testid="subscribe-button"][data-teststate="subscribed"]',
          ),
        ).toBeVisible();
      });
    });

    test("should list configurable labels in the labeler settings tab", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      await mockServer.setup(page);

      await page.route("**/xrpc/app.bsky.labeler.getServices*", (route) => {
        const url = new URL(route.request().url());
        const dids = url.searchParams.getAll("dids");
        if (dids.includes("did:plc:labeler123")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ views: [labelerView] }),
          });
        }
        return route.fallback();
      });

      await page.route("**/xrpc/app.bsky.actor.getPreferences*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            preferences: [
              {
                $type: "app.bsky.actor.defs#savedFeedsPrefV2",
                items: [
                  {
                    type: "timeline",
                    value: "following",
                    pinned: true,
                    id: "timeline-following",
                  },
                ],
              },
              {
                $type: "app.bsky.actor.defs#labelersPref",
                labelers: [{ did: "did:plc:labeler123" }],
              },
            ],
          }),
        }),
      );

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      await expect(
        view.locator('[data-testid="label-preference-row"]'),
      ).toHaveCount(2, { timeout: 10000 });

      await expect(
        view.locator('[data-testid="label-preference-name"]').nth(0),
      ).toContainText("Custom Label");
      await expect(
        view.locator('[data-testid="label-preference-name"]').nth(1),
      ).toContainText("Badge Label");
    });

    test("should show Off/Warn/Hide toggle buttons, with 'Show badge' for badge labels", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      await mockServer.setup(page);

      await page.route("**/xrpc/app.bsky.labeler.getServices*", (route) => {
        const url = new URL(route.request().url());
        const dids = url.searchParams.getAll("dids");
        if (dids.includes("did:plc:labeler123")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ views: [labelerView] }),
          });
        }
        return route.fallback();
      });

      await page.route("**/xrpc/app.bsky.actor.getPreferences*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            preferences: [
              {
                $type: "app.bsky.actor.defs#savedFeedsPrefV2",
                items: [
                  {
                    type: "timeline",
                    value: "following",
                    pinned: true,
                    id: "timeline-following",
                  },
                ],
              },
              {
                $type: "app.bsky.actor.defs#labelersPref",
                labelers: [{ did: "did:plc:labeler123" }],
              },
            ],
          }),
        }),
      );

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      const rows = view.locator('[data-testid="label-preference-row"]');
      await expect(rows).toHaveCount(2, { timeout: 10000 });

      // First row: custom-label (blurs: "content", severity: "alert")
      // Should show Off, Warn, Hide
      const firstRowButtons = rows
        .nth(0)
        .locator('[data-testid="label-pref-button"]');
      await expect(firstRowButtons).toHaveCount(3);
      await expect(firstRowButtons.nth(0)).toHaveAttribute(
        "data-teststate",
        "off",
      );
      await expect(firstRowButtons.nth(1)).toContainText("Warn");
      await expect(firstRowButtons.nth(2)).toHaveAttribute(
        "data-teststate",
        "hide",
      );

      // Second row: badge-label (blurs: "none", severity: "inform")
      // isBadgeLabel = true, severity = "inform", so Warn text is "Show badge"
      const secondRowButtons = rows
        .nth(1)
        .locator('[data-testid="label-pref-button"]');
      await expect(secondRowButtons).toHaveCount(3);
      await expect(secondRowButtons.nth(0)).toHaveAttribute(
        "data-teststate",
        "off",
      );
      await expect(secondRowButtons.nth(1)).toContainText("Show badge");
      await expect(secondRowButtons.nth(2)).toHaveAttribute(
        "data-teststate",
        "hide",
      );
    });

    test("should show label descriptions for each configurable label", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      await mockServer.setup(page);

      await page.route("**/xrpc/app.bsky.labeler.getServices*", (route) => {
        const url = new URL(route.request().url());
        const dids = url.searchParams.getAll("dids");
        if (dids.includes("did:plc:labeler123")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ views: [labelerView] }),
          });
        }
        return route.fallback();
      });

      await page.route("**/xrpc/app.bsky.actor.getPreferences*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            preferences: [
              {
                $type: "app.bsky.actor.defs#savedFeedsPrefV2",
                items: [
                  {
                    type: "timeline",
                    value: "following",
                    pinned: true,
                    id: "timeline-following",
                  },
                ],
              },
              {
                $type: "app.bsky.actor.defs#labelersPref",
                labelers: [{ did: "did:plc:labeler123" }],
              },
            ],
          }),
        }),
      );

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      const rows = view.locator('[data-testid="label-preference-row"]');
      await expect(rows).toHaveCount(2, { timeout: 10000 });

      await expect(
        rows.nth(0).locator(".label-preference-description"),
      ).toContainText("This is a custom content label");
      await expect(
        rows.nth(1).locator(".label-preference-description"),
      ).toContainText("This is a badge-type label");
    });

    test("should not show non-configurable labels (prefixed with !) in settings", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      await mockServer.setup(page);

      await page.route("**/xrpc/app.bsky.labeler.getServices*", (route) => {
        const url = new URL(route.request().url());
        const dids = url.searchParams.getAll("dids");
        if (dids.includes("did:plc:labeler123")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ views: [labelerView] }),
          });
        }
        return route.fallback();
      });

      await page.route("**/xrpc/app.bsky.actor.getPreferences*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            preferences: [
              {
                $type: "app.bsky.actor.defs#savedFeedsPrefV2",
                items: [
                  {
                    type: "timeline",
                    value: "following",
                    pinned: true,
                    id: "timeline-following",
                  },
                ],
              },
              {
                $type: "app.bsky.actor.defs#labelersPref",
                labelers: [{ did: "did:plc:labeler123" }],
              },
            ],
          }),
        }),
      );

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      const rows = view.locator('[data-testid="label-preference-row"]');
      // Only 2 configurable labels shown (custom-label and badge-label)
      // !system-label is filtered out
      await expect(rows).toHaveCount(2, { timeout: 10000 });

      const labelList = view.locator('[data-testid="label-preference-list"]');
      await expect(labelList).not.toContainText("System Label");
    });

    test("should like a labeler and update its like count", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      mockServer.addLabelerViews([
        createLabelerView({
          did: "did:plc:labeler123",
          handle: "testlabeler.bsky.social",
          displayName: "Test Labeler",
          creator: labelerUser,
          likeCount: 12,
          viewer: {},
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      const view = page.locator("#profile-view");
      const likeCount = view.locator('[data-testid="labeler-like-count"]');
      await expect(likeCount).toContainText("12", { timeout: 10000 });

      const likeButton = view.locator('[data-testid="labeler-like-button"]');
      await likeButton.click();
      await expect(likeCount).toContainText("13");
      await expect(likeButton).toHaveClass(/active/);

      await likeButton.click();
      await expect(likeCount).toContainText("12");
      await expect(likeButton).not.toHaveClass(/active/);
    });

    test("should open the labeler liked-by list from the like count", async ({
      page,
    }) => {
      const liker = createProfile({
        did: "did:plc:liker1",
        handle: "liker.bsky.social",
        displayName: "Labeler Fan",
      });
      const mockServer = new MockServer();
      mockServer.addProfile(labelerUser);
      mockServer.addLabelerViews([
        createLabelerView({
          did: "did:plc:labeler123",
          handle: "testlabeler.bsky.social",
          displayName: "Test Labeler",
          creator: labelerUser,
          likeCount: 1,
          viewer: {},
        }),
      ]);
      mockServer.addPostLikes(
        "at://did:plc:labeler123/app.bsky.labeler.service/self",
        [{ actor: liker, createdAt: "2025-01-15T12:00:00.000Z" }],
      );
      await mockServer.setup(page);

      await login(page);
      await page.goto(`/profile/${labelerUser.did}`);

      await page
        .locator('#profile-view [data-testid="labeler-like-count"]')
        .click();

      await expect(page).toHaveURL(
        /\/profile\/testlabeler\.bsky\.social\/labeler\/liked-by$/,
      );
      const likesView = page.locator("#labeler-likes-view");
      await expect(likesView.locator(".profile-list-item")).toHaveCount(1, {
        timeout: 10000,
      });
      await expect(likesView).toContainText("Labeler Fan");
    });
  });

  test.describe("Logged-out behavior", () => {
    test("should display Posts, Media, and Videos tabs only (no Replies or Likes)", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);

      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator(".tab-bar-button")).toHaveCount(3, {
        timeout: 10000,
      });
      await expect(tabBar.locator(".tab-bar-button").nth(0)).toHaveAttribute(
        "data-testid",
        "tab-posts",
      );
      await expect(tabBar.locator(".tab-bar-button").nth(1)).toHaveAttribute(
        "data-testid",
        "tab-media",
      );
      await expect(tabBar.locator(".tab-bar-button").nth(2)).toHaveAttribute(
        "data-testid",
        "tab-videos",
      );
    });

    test("should not request chat availability", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);
      const chatAvailabilityRequests = [];
      page.on("request", (request) => {
        if (request.url().includes("chat.bsky.convo.getConvoAvailability")) {
          chatAvailabilityRequests.push(request.url());
        }
      });

      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toBeVisible({
        timeout: 10000,
      });
      await page.waitForLoadState("networkidle");
      expect(chatAvailabilityRequests).toEqual([]);
    });

    test("should hide follow/block/mute actions", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);
      await disableShareSheet(page);

      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toContainText(
        "Other User",
        { timeout: 10000 },
      );

      // Chat button should be hidden for logged-out users
      await expect(
        view.locator('[data-testid="chat-button"]'),
      ).not.toBeVisible();
      await expect(
        view.locator('[data-testid="profile-search-posts-button"]'),
      ).toHaveCount(0);

      // Open context menu — should only have non-authenticated items
      await view.locator(".ellipsis-button").click();

      const menu = page.locator(".profile-context-menu");
      await expect(menu.locator("context-menu-item")).toHaveCount(2, {
        timeout: 5000,
      });
      await expect(
        menu.locator('[data-testid="menu-action-profile-open-in-bsky"]'),
      ).toBeVisible();
      await expect(
        menu.locator('[data-testid="menu-action-profile-copy-link"]'),
      ).toBeVisible();
    });

    test("should filter out posts from !no-unauthenticated authors in profile feed", async ({
      page,
    }) => {
      const restrictedPost = createPost({
        uri: "at://did:plc:private1/app.bsky.feed.post/post1",
        text: "This post should be hidden",
        authorHandle: "private.bsky.social",
        authorDisplayName: "Private User",
        loggedOut: true,
      });
      const visiblePost = createPost({
        uri: "at://did:plc:otheruser1/app.bsky.feed.post/post2",
        text: "This post should be visible",
        authorHandle: otherUser.handle,
        authorDisplayName: otherUser.displayName,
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

      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      mockServer.addAuthorFeedPosts(otherUser.did, "posts_and_author_threads", [
        restrictedPost,
        visiblePost,
      ]);
      await mockServer.setup(page);

      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
        timeout: 10000,
      });
      await expect(view).toContainText("This post should be visible");
      await expect(view).not.toContainText("This post should be hidden");
    });

    test('should show "Sign-In Required" for profiles that restrict logged-out access', async ({
      page,
    }) => {
      const restrictedUser = {
        ...otherUser,
        labels: [
          {
            src: otherUser.did,
            uri: `at://${otherUser.did}/app.bsky.actor.profile/self`,
            val: "!no-unauthenticated",
            cts: "2025-01-01T00:00:00.000Z",
          },
        ],
      };

      const mockServer = new MockServer();
      mockServer.addProfile(restrictedUser);
      await mockServer.setup(page);

      await page.goto(`/profile/${restrictedUser.did}`);

      const view = page.locator("#profile-view");
      await expect(
        view.locator('[data-testid="profile-sign-in-required"]'),
      ).toBeVisible({ timeout: 10000 });
    });
  });

  test.describe("Feeds tab", () => {
    const userWithFeeds = createProfile({
      did: "did:plc:feedcreator1",
      handle: "feedcreator.bsky.social",
      displayName: "Feed Creator",
      followersCount: 200,
      followsCount: 50,
      postsCount: 100,
      associated: { feedgens: 2 },
    });

    const feed1 = createFeedGenerator({
      uri: "at://did:plc:feedcreator1/app.bsky.feed.generator/trending",
      displayName: "Trending Topics",
      creatorHandle: "feedcreator.bsky.social",
    });

    const feed2 = createFeedGenerator({
      uri: "at://did:plc:feedcreator1/app.bsky.feed.generator/science",
      displayName: "Science Feed",
      creatorHandle: "feedcreator.bsky.social",
    });

    test("should show Feeds tab when profile has feed generators", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(userWithFeeds);
      mockServer.addActorFeeds(userWithFeeds.did, [feed1, feed2]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userWithFeeds.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-feeds"]')).toBeVisible({
        timeout: 10000,
      });
    });

    test("should not show Feeds tab when profile has no feed generators", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator(".tab-bar-button").first()).toBeVisible({
        timeout: 10000,
      });
      await expect(
        tabBar.locator('[data-testid="tab-feeds"]'),
      ).not.toBeVisible();
    });

    test("should display feed generators when Feeds tab is clicked", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(userWithFeeds);
      mockServer.addActorFeeds(userWithFeeds.did, [feed1, feed2]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userWithFeeds.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-feeds"]')).toBeVisible({
        timeout: 10000,
      });

      await tabBar.locator('[data-testid="tab-feeds"]').click();
      await expect(tabBar.locator('[data-testid="tab-feeds"]')).toHaveAttribute(
        "data-teststate",
        "active",
      );

      const feedsList = view.locator(".feeds-list");
      await expect(feedsList.locator(".feeds-list-item")).toHaveCount(2, {
        timeout: 10000,
      });
      await expect(feedsList).toContainText("Trending Topics");
      await expect(feedsList).toContainText("Science Feed");
      await expect(feedsList).toContainText("by @feedcreator.bsky.social");
    });

    test("should navigate to feed detail when clicking a feed generator", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(userWithFeeds);
      mockServer.addActorFeeds(userWithFeeds.did, [feed1]);
      mockServer.addFeedGenerators([feed1]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userWithFeeds.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-feeds"]')).toBeVisible({
        timeout: 10000,
      });

      await tabBar.locator('[data-testid="tab-feeds"]').click();

      const feedsList = view.locator(".feeds-list");
      await expect(feedsList.locator(".feeds-list-item")).toHaveCount(1, {
        timeout: 10000,
      });

      await feedsList
        .locator(".feeds-list-item", { hasText: "Trending Topics" })
        .click();

      await expect(page).toHaveURL(
        "/profile/feedcreator.bsky.social/feed/trending",
        { timeout: 10000 },
      );

      const detailView = page.locator("#feed-detail-view");
      await expect(
        detailView.locator('[data-testid="header-title"]'),
      ).toContainText("Trending Topics", { timeout: 10000 });
    });

    test("keeps the tab bar pinned when switching to a sparse Feeds tab after scrolling down the posts feed", async ({
      page,
    }) => {
      const posts = [];
      for (let postIndex = 1; postIndex <= 60; postIndex++) {
        posts.push(
          createPost({
            uri: `at://did:plc:feedcreator1/app.bsky.feed.post/post${postIndex}`,
            text: `Feed creator post ${postIndex}`,
            authorHandle: userWithFeeds.handle,
            authorDisplayName: userWithFeeds.displayName,
          }),
        );
      }

      const mockServer = new MockServer();
      mockServer.addProfile(userWithFeeds);
      mockServer.addAuthorFeedPosts(
        userWithFeeds.did,
        "posts_and_author_threads",
        posts,
      );
      // Only two feeds — far shorter than the posts feed we scroll through.
      mockServer.addActorFeeds(userWithFeeds.did, [feed1, feed2]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userWithFeeds.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator(".profile-tab-bar");
      await expect(
        view.locator('[data-testid="feed-item"]').first(),
      ).toBeVisible({ timeout: 10000 });

      // Scroll down far enough that the sticky tab bar pins to the top.
      await page.evaluate(() => window.scrollTo(0, 1200));
      await expect
        .poll(async () => (await tabBar.boundingBox())?.y ?? null)
        .toBeLessThan(2);
      const scrolledY = await page.evaluate(() => window.scrollY);
      expect(scrolledY).toBeGreaterThan(0);

      // Switch to the sparse Feeds tab.
      await tabBar.locator('[data-testid="tab-feeds"]').click();
      await expect(view.locator(".feeds-list .feeds-list-item")).toHaveCount(
        2,
        { timeout: 10000 },
      );

      // The header should stay pinned at the top rather than jumping up: the
      // feed container reserves enough height to preserve the scroll position.
      expect((await tabBar.boundingBox()).y).toBeLessThan(2);
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    });

    test("should show Feeds tab on own profile when user has feed generators", async ({
      page,
    }) => {
      const currentUserWithFeeds = {
        ...userProfile,
        associated: { feedgens: 1 },
      };
      const userFeed = createFeedGenerator({
        uri: `at://${userProfile.did}/app.bsky.feed.generator/myfeed`,
        displayName: "My Custom Feed",
        creatorHandle: userProfile.handle,
      });

      const mockServer = new MockServer();
      mockServer.addProfile(currentUserWithFeeds);
      mockServer.addActorFeeds(userProfile.did, [userFeed]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userProfile.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-feeds"]')).toBeVisible({
        timeout: 10000,
      });
    });

    test("should not show Feeds tab on own profile when user has no feed generators", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userProfile.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator(".tab-bar-button").first()).toBeVisible({
        timeout: 10000,
      });
      await expect(
        tabBar.locator('[data-testid="tab-feeds"]'),
      ).not.toBeVisible();
    });
  });

  test.describe("Lists tab", () => {
    const userWithLists = createProfile({
      did: "did:plc:listcreator1",
      handle: "listcreator.bsky.social",
      displayName: "List Creator",
      followersCount: 200,
      followsCount: 50,
      postsCount: 100,
      associated: { lists: 2 },
    });

    const list1 = createList({
      uri: "at://did:plc:listcreator1/app.bsky.graph.list/friends",
      name: "Friends",
      creatorHandle: "listcreator.bsky.social",
    });

    const list2 = createList({
      uri: "at://did:plc:listcreator1/app.bsky.graph.list/news",
      name: "News",
      creatorHandle: "listcreator.bsky.social",
    });

    test("should show Lists tab when profile has lists", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(userWithLists);
      mockServer.addActorLists(userWithLists.did, [list1, list2]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userWithLists.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-lists"]')).toBeVisible({
        timeout: 10000,
      });
    });

    test("should not show Lists tab when profile has no lists", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(otherUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${otherUser.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator(".tab-bar-button").first()).toBeVisible({
        timeout: 10000,
      });
      await expect(
        tabBar.locator('[data-testid="tab-lists"]'),
      ).not.toBeVisible();
    });

    test("should display lists when Lists tab is clicked", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(userWithLists);
      mockServer.addActorLists(userWithLists.did, [list1, list2]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userWithLists.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-lists"]')).toBeVisible({
        timeout: 10000,
      });

      await tabBar.locator('[data-testid="tab-lists"]').click();
      await expect(tabBar.locator('[data-testid="tab-lists"]')).toHaveClass(
        /\bactive\b/,
      );

      const feedsList = view.locator(
        ".feed-container:not([hidden]) .feeds-list",
      );
      await expect(feedsList.locator(".feeds-list-item")).toHaveCount(2, {
        timeout: 10000,
      });
      await expect(feedsList).toContainText("Friends");
      await expect(feedsList).toContainText("News");
      await expect(
        feedsList.locator(".feeds-list-item-creator").first(),
      ).toContainText("@listcreator.bsky.social");
    });

    test("should navigate to list detail when clicking a list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(userWithLists);
      mockServer.addActorLists(userWithLists.did, [list1]);
      mockServer.addLists([list1]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userWithLists.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-lists"]')).toBeVisible({
        timeout: 10000,
      });

      await tabBar.locator('[data-testid="tab-lists"]').click();

      const feedsList = view.locator(
        ".feed-container:not([hidden]) .feeds-list",
      );
      await expect(feedsList.locator(".feeds-list-item")).toHaveCount(1, {
        timeout: 10000,
      });

      await feedsList
        .locator(".feeds-list-item", { hasText: "Friends" })
        .click();

      await expect(page).toHaveURL(
        "/profile/listcreator.bsky.social/lists/friends",
        { timeout: 10000 },
      );
    });

    test("should show Lists tab on own profile when user has lists", async ({
      page,
    }) => {
      const currentUserWithLists = {
        ...userProfile,
        associated: { lists: 1 },
      };
      const userList = createList({
        uri: `at://${userProfile.did}/app.bsky.graph.list/mylist`,
        name: "My List",
        creatorHandle: userProfile.handle,
      });

      const mockServer = new MockServer();
      mockServer.addProfile(currentUserWithLists);
      mockServer.addActorLists(userProfile.did, [userList]);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userProfile.did}`);

      const view = page.locator("#profile-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator('[data-testid="tab-lists"]')).toBeVisible({
        timeout: 10000,
      });
    });
  });

  test.describe("Live status", () => {
    const liveStatusUrl = "https://www.twitch.tv/otheruser";

    function createLiveUser(status) {
      return createProfile({
        did: "did:plc:liveuser1",
        handle: "liveuser.bsky.social",
        displayName: "Live User",
        status,
      });
    }

    test("shows the live badge and opens the live status dialog from the header avatar", async ({
      page,
    }) => {
      const liveUser = createLiveUser(
        createLiveStatusView({
          did: "did:plc:liveuser1",
          url: liveStatusUrl,
          title: "Playing games",
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      );
      const mockServer = new MockServer();
      mockServer.addProfile(liveUser);
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${liveUser.did}`);

      const view = page.locator("#profile-view");
      await expect(view.locator('[data-testid="profile-name"]')).toContainText(
        "Live User",
        { timeout: 10000 },
      );
      await expect(view.locator('[data-testid="live-badge"]')).toBeVisible();

      await view.locator('[data-testid="avatar-live-button"]').click();
      const dialog = page.locator('[data-testid="live-status-dialog"]');
      await expect(dialog).toBeVisible();
      await expect(
        dialog.locator('[data-testid="live-status-watch"]'),
      ).toHaveAttribute("href", liveStatusUrl);

      await dialog.locator('[data-testid="live-status-open-profile"]').click();
      await expect(dialog).not.toBeVisible();
    });

    test("shows no live badge for expired, disallowed-host, or disabled statuses", async ({
      page,
    }) => {
      for (const status of [
        createLiveStatusView({
          did: "did:plc:liveuser1",
          url: liveStatusUrl,
          expiresAt: "2025-01-15T13:00:00.000Z",
        }),
        createLiveStatusView({
          did: "did:plc:liveuser1",
          url: "https://example.com/stream",
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
        createLiveStatusView({
          did: "did:plc:liveuser1",
          url: liveStatusUrl,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          isDisabled: true,
        }),
      ]) {
        const mockServer = new MockServer();
        mockServer.addProfile(createLiveUser(status));
        await mockServer.setup(page);
        await login(page);
        await page.goto("/profile/did:plc:liveuser1");

        const view = page.locator("#profile-view");
        await expect(
          view.locator('[data-testid="profile-name"]'),
        ).toContainText("Live User", { timeout: 10000 });
        await expect(view.locator('[data-testid="live-badge"]')).toHaveCount(0);
        await expect(
          view.locator('[data-testid="avatar-live-button"]'),
        ).toHaveCount(0);
      }
    });
  });

  test("should reload the profile and active tab when pulled to refresh", async ({
    page,
  }) => {
    const post1 = createPost({
      uri: "at://did:plc:otheruser1/app.bsky.feed.post/p1",
      author: otherUser,
      text: "First profile post",
    });
    const post2 = createPost({
      uri: "at://did:plc:otheruser1/app.bsky.feed.post/p2",
      author: otherUser,
      text: "Second profile post",
    });
    const mockServer = new MockServer();
    mockServer.addProfile(otherUser);
    mockServer.addAuthorFeedPosts(otherUser.did, "posts_and_author_threads", [
      post1,
    ]);
    await mockServer.setup(page);
    await enableStandaloneMode(page);
    await login(page);
    await page.goto(`/profile/${otherUser.did}`);

    const view = page.locator("#profile-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
      timeout: 10000,
    });

    mockServer.addProfile({ ...otherUser, followersCount: 121 });
    mockServer.addAuthorFeedPosts(otherUser.did, "posts_and_author_threads", [
      post2,
      post1,
    ]);
    await pullToRefresh(view);

    await expect(view.locator('[data-testid="profile-stats"]')).toContainText(
      "121 followers",
    );
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2);
  });
});
