import { test, expect } from "../../base.js";
import { login, enableStandaloneMode, pullToRefresh } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import {
  createLiveStatusView,
  createNotification,
  createPost,
  createProfile,
  createStarterPack,
  createTid,
} from "../../../shared/factories.js";

const alice = createProfile({
  did: "did:plc:alice1",
  handle: "alice.bsky.social",
  displayName: "Alice",
});

const bob = createProfile({
  did: "did:plc:bob1",
  handle: "bob.bsky.social",
  displayName: "Bob",
});

const charlie = createProfile({
  did: "did:plc:charlie1",
  handle: "charlie.bsky.social",
  displayName: "Charlie",
});

test.describe("Notifications view", () => {
  test("should display empty state when there are no notifications", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator('[data-testid="empty-state"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should display a follow notification", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toHaveAttribute("data-teststate", "follow");
  });

  test("should show notification skeletons while notifications load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    mockServer.setNotificationsDelay(1500);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const skeletons = view.locator('[data-testid="notification-skeleton"]');
    await expect(skeletons.first()).toBeVisible({ timeout: 10000 });
    await expect(view.locator('[data-testid="post-skeleton"]')).toHaveCount(0);

    await expect(view.locator(".notification-item")).toHaveCount(1, {
      timeout: 10000,
    });
    await expect(skeletons).toHaveCount(0);
  });

  test("should show a header loading spinner while notifications reload", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const spinner = view.locator('[data-testid="loading-spinner"]');
    await expect(view.locator(".notification-item")).toHaveCount(1, {
      timeout: 10000,
    });
    await expect(spinner).not.toBeVisible();

    mockServer.setNotificationsDelay(1500);
    await view.locator(".tab-bar-button.active").click();

    await expect(spinner).toBeVisible();
    await expect(spinner).not.toBeVisible({ timeout: 10000 });
    await expect(view.locator(".notification-item")).toHaveCount(1);
  });

  test.describe("Push notification click", () => {
    function dispatchNotificationClick(page, url) {
      return page.evaluate((url) => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", {
            data: { type: "notification-click", url },
          }),
        );
      }, url);
    }

    test("should reload notifications when already on the notifications page", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".notification-item")).toHaveCount(1, {
        timeout: 10000,
      });

      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: bob,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await dispatchNotificationClick(page, "/notifications");

      await expect(
        view.locator(".notification-item .notification-avatar"),
      ).toHaveCount(2, { timeout: 10000 });
    });

    test("should navigate in-app to the notification url from another page", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/");
      await expect(page.locator("#home-view")).toBeVisible({ timeout: 10000 });
      await page.evaluate(() => {
        window.__sameDocument = true;
      });

      await dispatchNotificationClick(page, "/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".notification-item")).toHaveCount(1, {
        timeout: 10000,
      });
      expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
    });
  });

  test("should display a like notification with post preview", async ({
    page,
  }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/liked1",
      text: "My awesome post",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toHaveAttribute("data-teststate", "like");
    await expect(view.locator(".notification-preview-text")).toContainText(
      "My awesome post",
    );
  });

  test("should display a repost notification with post preview", async ({
    page,
  }) => {
    const repostedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/reposted1",
      text: "Reposted content",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([repostedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "repost",
        author: bob,
        reasonSubject: repostedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Bob");
    await expect(item).toHaveAttribute("data-teststate", "repost");
    await expect(view.locator(".notification-preview-text")).toContainText(
      "Reposted content",
    );
  });

  test("should group multiple likes on the same post", async ({ page }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/popular1",
      text: "Popular post",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "like",
        author: bob,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "like",
        author: charlie,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    // Should be grouped into a single notification item
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toContainText("2 others");
    await expect(item).toHaveAttribute("data-teststate", "like");
    // Should show 3 avatars
    await expect(item.locator(".notification-avatar")).toHaveCount(3);
  });

  test("should expand and collapse the author list of a grouped notification", async ({
    page,
  }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/popular1",
      text: "Popular post",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addNotifications(
      [alice, bob, charlie].map((author) =>
        createNotification({
          reason: "like",
          author,
          reasonSubject: likedPost.uri,
          indexedAt: new Date().toISOString(),
        }),
      ),
    );
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    const toggle = item.locator('[data-testid="notification-authors-toggle"]');
    const expandedAuthors = item.locator(
      '[data-testid="notification-expanded-authors"]',
    );
    await expect(expandedAuthors).toHaveCount(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute("data-teststate", "expanded");
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(
      expandedAuthors.locator('[data-testid="profile-list-item-handle"]'),
    ).toHaveText([
      "@alice.bsky.social",
      "@bob.bsky.social",
      "@charlie.bsky.social",
    ]);

    await toggle.click();
    await expect(toggle).toHaveAttribute("data-teststate", "collapsed");
    await expect(expandedAuthors).toHaveCount(0);
    await expect(item.locator(".notification-avatar")).toHaveCount(3);
  });

  test("should navigate to a profile when clicking an avatar in a collapsed author list", async ({
    page,
  }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/popular1",
      text: "Popular post",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addNotifications(
      [alice, bob].map((author) =>
        createNotification({
          reason: "like",
          author,
          reasonSubject: likedPost.uri,
          indexedAt: new Date().toISOString(),
        }),
      ),
    );
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const item = page.locator("#notifications-view .notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(
      item.locator('[data-testid="notification-authors-toggle"]'),
    ).toHaveAttribute("data-teststate", "collapsed");

    await item.locator(".notification-avatar").nth(1).click();
    await expect(page).toHaveURL(/\/profile\/bob\.bsky\.social$/);
  });

  test("should not show an author list toggle for a single author", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const item = page.locator("#notifications-view .notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item.locator(".notification-avatar")).toHaveCount(1);
    await expect(
      item.locator('[data-testid="notification-authors-toggle"]'),
    ).toHaveCount(0);
  });

  test("should group multiple follows together", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "follow",
        author: bob,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toContainText("1 other");
    await expect(item).toHaveAttribute("data-teststate", "follow");
    await expect(item.locator(".notification-avatar")).toHaveCount(2);
  });

  test("should not group follows more than 48h apart", async ({ page }) => {
    const hoursAgo = (hours) =>
      new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: hoursAgo(1),
      }),
      createNotification({
        reason: "follow",
        author: bob,
        indexedAt: hoursAgo(10),
      }),
      createNotification({
        reason: "follow",
        author: charlie,
        indexedAt: hoursAgo(60),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items).toHaveCount(2, { timeout: 10000 });
    await expect(items.nth(0).locator(".notification-avatar")).toHaveCount(2);
    await expect(items.nth(1).locator(".notification-avatar")).toHaveCount(1);
    await expect(items.nth(1)).toContainText("Charlie");
  });

  test("should show the starter pack a follow came from", async ({ page }) => {
    const mockServer = new MockServer();
    const starterPack = createStarterPack({
      uri: "at://did:plc:testuser123/app.bsky.graph.starterpack/pack1",
      name: "Cool People",
      creatorHandle: "testuser.bsky.social",
    });
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
        starterPack,
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    const via = item.locator('[data-testid="notification-via-starter-pack"]');
    await expect(via).toBeVisible();
    const link = via.locator("a");
    await expect(link).toHaveText("Cool People");
    await expect(link).toHaveAttribute(
      "href",
      "/profile/testuser.bsky.social/starter-pack/pack1",
    );
  });

  test("should group follows from the same starter pack but not different ones", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const packOne = createStarterPack({
      uri: "at://did:plc:testuser123/app.bsky.graph.starterpack/pack1",
      name: "Pack One",
      creatorHandle: "testuser.bsky.social",
    });
    const packTwo = createStarterPack({
      uri: "at://did:plc:testuser123/app.bsky.graph.starterpack/pack2",
      name: "Pack Two",
      creatorHandle: "testuser.bsky.social",
    });
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
        starterPack: packOne,
      }),
      createNotification({
        reason: "follow",
        author: bob,
        indexedAt: new Date().toISOString(),
        starterPack: packOne,
      }),
      createNotification({
        reason: "follow",
        author: charlie,
        indexedAt: new Date().toISOString(),
        starterPack: packTwo,
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items).toHaveCount(2, { timeout: 10000 });
    await expect(items.nth(0)).toContainText("Alice");
    await expect(items.nth(0)).toContainText("1 other");
    await expect(
      items.nth(0).locator('[data-testid="notification-via-starter-pack"] a'),
    ).toHaveText("Pack One");
    await expect(items.nth(1)).toContainText("Charlie");
    await expect(
      items.nth(1).locator('[data-testid="notification-via-starter-pack"] a'),
    ).toHaveText("Pack Two");
  });

  test("should not group a starter pack follow with a plain follow", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const starterPack = createStarterPack({
      uri: "at://did:plc:testuser123/app.bsky.graph.starterpack/pack1",
      name: "Pack One",
      creatorHandle: "testuser.bsky.social",
    });
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
        starterPack,
      }),
      createNotification({
        reason: "follow",
        author: bob,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items).toHaveCount(2, { timeout: 10000 });
    await expect(
      items.nth(0).locator('[data-testid="notification-via-starter-pack"]'),
    ).toBeVisible();
    await expect(
      items.nth(1).locator('[data-testid="notification-via-starter-pack"]'),
    ).toHaveCount(0);
  });

  test("should display a follow-back notification", async ({ page }) => {
    const yourFollowRkey = createTid("2025-01-10T00:00:00.000Z");
    const followBackAuthor = createProfile({
      ...alice,
      viewer: {
        ...alice.viewer,
        following: `at://did:plc:testuser123/app.bsky.graph.follow/${yourFollowRkey}`,
      },
    });

    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: followBackAuthor,
        indexedAt: "2025-01-15T00:00:00.000Z",
        record: {
          $type: "app.bsky.graph.follow",
          subject: "did:plc:testuser123",
          createdAt: "2025-01-15T00:00:00.000Z",
        },
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toHaveAttribute("data-teststate", "follow-back");
  });

  test("should not group follow-back notifications with regular follows", async ({
    page,
  }) => {
    const yourFollowRkey = createTid("2025-01-10T00:00:00.000Z");
    const followBackAuthor = createProfile({
      ...alice,
      viewer: {
        ...alice.viewer,
        following: `at://did:plc:testuser123/app.bsky.graph.follow/${yourFollowRkey}`,
      },
    });

    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: followBackAuthor,
        indexedAt: "2025-01-15T00:00:00.000Z",
        record: {
          $type: "app.bsky.graph.follow",
          subject: "did:plc:testuser123",
          createdAt: "2025-01-15T00:00:00.000Z",
        },
      }),
      createNotification({
        reason: "follow",
        author: bob,
        indexedAt: "2025-01-15T00:00:00.000Z",
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items).toHaveCount(2, { timeout: 10000 });
    await expect(items.nth(0)).toHaveAttribute("data-teststate", "follow-back");
    await expect(items.nth(1)).toHaveAttribute("data-teststate", "follow");
  });

  test("should display a reply notification as a post", async ({ page }) => {
    const replyPostUri = "at://did:plc:alice1/app.bsky.feed.post/reply1";
    const parentPostUri = "at://did:plc:testuser123/app.bsky.feed.post/parent1";

    const replyPost = createPost({
      uri: replyPostUri,
      text: "Great point!",
      authorHandle: "alice.bsky.social",
      authorDisplayName: "Alice",
    });
    replyPost.record.reply = {
      parent: { uri: parentPostUri, cid: "bafyparent" },
      root: { uri: parentPostUri, cid: "bafyroot" },
    };

    const parentPost = createPost({
      uri: parentPostUri,
      text: "Original thought",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([replyPost, parentPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "reply",
        author: alice,
        uri: replyPostUri,
        reasonSubject: parentPostUri,
        record: {
          $type: "app.bsky.feed.post",
          text: "Great point!",
          reply: {
            parent: { uri: parentPostUri, cid: "bafyparent" },
            root: { uri: parentPostUri, cid: "bafyroot" },
          },
          createdAt: new Date().toISOString(),
        },
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view).toContainText("Great point!", { timeout: 10000 });
  });

  test("should still show mentions when a spam notification has non-post reply refs", async ({
    page,
  }) => {
    const mentionPostUri = "at://did:plc:bob1/app.bsky.feed.post/mention1";
    const fakeRootUri = "at://did:plc:bob1/core.shadow.feed.post/mention1";
    const requestedUris = [];

    const mentionPost = createPost({
      uri: mentionPostUri,
      text: "Spam mention with poisoned reply",
      authorHandle: "bob.bsky.social",
      authorDisplayName: "Bob",
    });
    mentionPost.record.reply = {
      parent: { uri: fakeRootUri, cid: "bafyfake" },
      root: { uri: fakeRootUri, cid: "bafyfake" },
    };

    const mockServer = new MockServer();
    mockServer.addPosts([mentionPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "mention",
        author: bob,
        uri: mentionPostUri,
        reasonSubject: fakeRootUri,
        record: mentionPost.record,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    // Simulate the AppView's 500 on non-app.bsky.feed.post URIs
    await page.route("**/xrpc/app.bsky.feed.getPosts*", async (route) => {
      const uris = new URL(route.request().url()).searchParams.getAll("uris");
      requestedUris.push(...uris);
      const bad = uris.find((uri) => !uri.includes("/app.bsky.feed.post/"));
      if (bad) {
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: "InternalServerError",
            message: "Internal Server Error",
          }),
        });
      }
      const posts = mockServer.posts.filter((p) => uris.includes(p.uri));
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ posts }),
      });
    });

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view).toContainText("Spam mention with poisoned reply", {
      timeout: 10000,
    });
    expect(requestedUris).toContain(mentionPostUri);
    expect(requestedUris).not.toContain(fakeRootUri);
  });

  test("should fall back to the handle in a subscribed post notification when the author has no display name", async ({
    page,
  }) => {
    const postUri = "at://did:plc:dana1/app.bsky.feed.post/subscribed1";
    const subscribedPost = createPost({
      uri: postUri,
      text: "Fresh off the press",
      authorHandle: "dana.bsky.social",
      authorDisplayName: "",
    });

    const dana = createProfile({
      did: "did:plc:dana1",
      handle: "dana.bsky.social",
      displayName: "",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([subscribedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "subscribed-post",
        author: dana,
        uri: postUri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item.locator(".notification-profile-link")).toHaveText(
      "dana.bsky.social",
    );
    await expect(view.locator(".notification-preview-text")).toContainText(
      "Fresh off the press",
    );
  });

  test.describe("Subscribed post bundles", () => {
    const hoursAgo = (hours) =>
      new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

    function subscribedPost(author, rkey) {
      return createPost({
        uri: `at://${author.did}/app.bsky.feed.post/${rkey}`,
        text: `Post ${rkey} from ${author.displayName}`,
        authorHandle: author.handle,
        authorDisplayName: author.displayName,
      });
    }

    function subscribedPostNotification(post, author, indexedAt) {
      return createNotification({
        reason: "subscribed-post",
        author,
        uri: post.uri,
        indexedAt,
      });
    }

    test("should bundle subscribed posts from the same author within 48h", async ({
      page,
    }) => {
      const posts = [
        subscribedPost(alice, "a3"),
        subscribedPost(alice, "a2"),
        subscribedPost(alice, "a1"),
      ];
      const mockServer = new MockServer();
      mockServer.addPosts(posts);
      mockServer.addNotifications([
        subscribedPostNotification(posts[0], alice, hoursAgo(1)),
        subscribedPostNotification(posts[1], alice, hoursAgo(10)),
        subscribedPostNotification(posts[2], alice, hoursAgo(40)),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const item = view.locator(".notification-item");
      await expect(item).toHaveCount(1, { timeout: 10000 });
      await expect(item.locator(".notification-avatar")).toHaveCount(1);
      await expect(item.locator(".notification-preview-text")).toContainText(
        "Post a3 from Alice",
      );
      const href = await item.getAttribute("href");
      const url = new URL(href, "http://localhost");
      expect(url.pathname).toBe("/notifications/activity");
      expect(url.searchParams.get("posts")).toBe(
        posts.map((post) => post.uri).join(","),
      );
    });

    test("should split subscribed posts more than 48h apart", async ({
      page,
    }) => {
      const posts = [subscribedPost(alice, "a2"), subscribedPost(alice, "a1")];
      const mockServer = new MockServer();
      mockServer.addPosts(posts);
      mockServer.addNotifications([
        subscribedPostNotification(posts[0], alice, hoursAgo(1)),
        subscribedPostNotification(posts[1], alice, hoursAgo(60)),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const items = view.locator(".notification-item");
      await expect(items).toHaveCount(2, { timeout: 10000 });
      for (const [index, post] of posts.entries()) {
        const href = await items.nth(index).getAttribute("href");
        const url = new URL(href, "http://localhost");
        expect(url.pathname).toBe("/notifications/activity");
        expect(url.searchParams.get("posts")).toBe(post.uri);
      }
    });

    test("should bundle subscribed posts from different authors", async ({
      page,
    }) => {
      const posts = [
        subscribedPost(alice, "a2"),
        subscribedPost(bob, "b1"),
        subscribedPost(alice, "a1"),
      ];
      const mockServer = new MockServer();
      mockServer.addPosts(posts);
      mockServer.addNotifications([
        subscribedPostNotification(posts[0], alice, hoursAgo(1)),
        subscribedPostNotification(posts[1], bob, hoursAgo(2)),
        subscribedPostNotification(posts[2], alice, hoursAgo(3)),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const item = view.locator(".notification-item");
      await expect(item).toHaveCount(1, { timeout: 10000 });
      await expect(item.locator(".notification-avatar")).toHaveCount(2);
      await expect(item.locator(".notification-profile-link")).toHaveText(
        "Alice",
      );
      await expect(
        item.locator('[data-testid="notification-authors-toggle"]'),
      ).toBeVisible();
      const href = await item.getAttribute("href");
      const url = new URL(href, "http://localhost");
      expect(url.searchParams.get("posts")).toBe(
        posts.map((post) => post.uri).join(","),
      );
    });

    test("should keep a bundle when its newest post was deleted", async ({
      page,
    }) => {
      const deletedPost = subscribedPost(alice, "a3");
      const posts = [subscribedPost(alice, "a2"), subscribedPost(alice, "a1")];
      const mockServer = new MockServer();
      mockServer.addPosts(posts);
      mockServer.addNotifications([
        subscribedPostNotification(deletedPost, alice, hoursAgo(1)),
        subscribedPostNotification(posts[0], alice, hoursAgo(2)),
        subscribedPostNotification(posts[1], alice, hoursAgo(3)),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const item = view.locator(".notification-item");
      await expect(item).toHaveCount(1, { timeout: 10000 });
      await expect(item.locator(".notification-preview-text")).toContainText(
        "Post a2 from Alice",
      );
      const href = await item.getAttribute("href");
      const url = new URL(href, "http://localhost");
      expect(url.searchParams.get("posts")).toBe(
        posts.map((post) => post.uri).join(","),
      );
    });
  });

  test("should show unread indicator on unread notifications", async ({
    page,
  }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/post1",
      text: "Test post",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: likedPost.uri,
        isRead: false,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "follow",
        author: bob,
        isRead: true,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator(".notification-item")).toHaveCount(2, {
      timeout: 10000,
    });
    await expect(view.locator(".notification-item.unread")).toHaveCount(1);
  });

  test("should display different notification types together", async ({
    page,
  }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/liked1",
      text: "Liked post text",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const repostedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/reposted1",
      text: "Reposted post text",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost, repostedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: likedPost.uri,
        indexedAt: "2025-01-15T14:00:00.000Z",
      }),
      createNotification({
        reason: "repost",
        author: bob,
        reasonSubject: repostedPost.uri,
        indexedAt: "2025-01-15T13:00:00.000Z",
      }),
      createNotification({
        reason: "follow",
        author: charlie,
        indexedAt: "2025-01-15T12:00:00.000Z",
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items).toHaveCount(3, { timeout: 10000 });
    await expect(items.nth(0)).toHaveAttribute("data-teststate", "like");
    await expect(items.nth(1)).toHaveAttribute("data-teststate", "repost");
    await expect(items.nth(2)).toHaveAttribute("data-teststate", "follow");
  });

  test("should hide notifications for deleted posts", async ({ page }) => {
    // Don't add the post to mockServer.posts so it becomes unavailable
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: "at://did:plc:testuser123/app.bsky.feed.post/deleted1",
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator('[data-testid="empty-state"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(view.locator(".notification-item")).toHaveCount(0);
  });

  test("should display post preview with images", async ({ page }) => {
    const postWithImages = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/img1",
      text: "Check out these photos",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
      recordEmbed: {
        $type: "app.bsky.embed.images",
        images: [
          { alt: "Photo 1", image: { ref: "img1" } },
          { alt: "Photo 2", image: { ref: "img2" } },
        ],
      },
      embed: {
        $type: "app.bsky.embed.images#view",
        images: [
          { thumb: "http://localhost/img1.jpg", alt: "Photo 1" },
          { thumb: "http://localhost/img2.jpg", alt: "Photo 2" },
        ],
      },
    });

    const mockServer = new MockServer();
    mockServer.addPosts([postWithImages]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: postWithImages.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator(".notification-item")).toHaveCount(1, {
      timeout: 10000,
    });
    await expect(view.locator(".notification-preview-image")).toHaveCount(2);
  });

  test("should display post preview with a GIF embed", async ({ page }) => {
    const gifUri = "https://media.tenor.com/abc123/dance.gif?hh=200&ww=300";
    const postWithGif = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/gif1",
      text: "Look at this",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
      recordEmbed: {
        $type: "app.bsky.embed.external",
        external: {
          uri: gifUri,
          title: "dance.gif",
          description: "ALT: a dancing cat",
        },
      },
      embed: {
        $type: "app.bsky.embed.external#view",
        external: {
          uri: gifUri,
          title: "dance.gif",
          description: "ALT: a dancing cat",
          thumb: "http://localhost/gif-thumb.jpg",
        },
      },
    });

    const mockServer = new MockServer();
    mockServer.addPosts([postWithGif]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: postWithGif.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator(".notification-item")).toHaveCount(1, {
      timeout: 10000,
    });
    const gifPreview = view.locator(".notification-preview-video");
    await expect(gifPreview.locator("img")).toHaveAttribute(
      "src",
      "http://localhost/gif-thumb.jpg",
    );
    await expect(
      gifPreview.locator(".video-preview-play-button"),
    ).toBeVisible();
    await expect(gifPreview.locator('[data-testid="gif-badge"]')).toBeVisible();
  });

  test("should display 'No more notifications' at end of list", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    // No cursor means no more notifications
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator(".notification-item")).toHaveCount(1, {
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="feed-end-message"]'),
    ).toBeVisible();
  });

  test("should display header with 'Notifications' title", async ({ page }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator('[data-testid="header-title"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should navigate to post thread when clicking like notification", async ({
    page,
  }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/navlike1",
      text: "Post to navigate to",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await item.click();

    await expect(page).toHaveURL(
      /\/profile\/testuser\.bsky\.social\/post\/navlike1/,
    );
    await expect(page.locator("#post-detail-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should navigate to profile when clicking follow notification", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(alice);
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await item.locator(".notification-avatar a").click();

    await expect(page).toHaveURL(/\/profile\/alice\.bsky\.social/);
    await expect(page.locator("#profile-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should navigate to profile when clicking the profile name in a like notification", async ({
    page,
  }) => {
    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/navlike2",
      text: "Post that was liked",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addProfile(alice);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await item.locator(".notification-profile-link").click();

    await expect(page).toHaveURL(/\/profile\/alice\.bsky\.social/);
    await expect(page.locator("#profile-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should navigate to post thread when clicking repost notification", async ({
    page,
  }) => {
    const repostedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/navrepost1",
      text: "Post that was reposted",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([repostedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "repost",
        author: alice,
        reasonSubject: repostedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await item.click();

    await expect(page).toHaveURL(
      /\/profile\/testuser\.bsky\.social\/post\/navrepost1/,
    );
    await expect(page.locator("#post-detail-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should navigate to thread when clicking quote notification", async ({
    page,
  }) => {
    const quotePostUri = "at://did:plc:alice1/app.bsky.feed.post/navquote1";
    const quotedPostUri =
      "at://did:plc:testuser123/app.bsky.feed.post/navquoted1";

    const quotePost = createPost({
      uri: quotePostUri,
      text: "Adding my thoughts on this",
      authorHandle: "alice.bsky.social",
      authorDisplayName: "Alice",
      recordEmbed: {
        $type: "app.bsky.embed.record",
        record: { uri: quotedPostUri, cid: "bafyquoted" },
      },
    });

    const quotedPost = createPost({
      uri: quotedPostUri,
      text: "Original post being quoted",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([quotePost, quotedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "quote",
        author: alice,
        uri: quotePostUri,
        reasonSubject: quotedPostUri,
        record: {
          $type: "app.bsky.feed.post",
          text: "Adding my thoughts on this",
          embed: {
            $type: "app.bsky.embed.record",
            record: { uri: quotedPostUri, cid: "bafyquoted" },
          },
          createdAt: new Date().toISOString(),
        },
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view).toContainText("Adding my thoughts on this", {
      timeout: 10000,
    });
    await view.locator(".small-post").click();

    await expect(page).toHaveURL(
      /\/profile\/alice\.bsky\.social\/post\/navquote1/,
    );
    await expect(page.locator("#post-detail-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should navigate to thread when clicking mention notification", async ({
    page,
  }) => {
    const mentionPostUri = "at://did:plc:bob1/app.bsky.feed.post/navmention1";

    const mentionPost = createPost({
      uri: mentionPostUri,
      text: "Hey @testuser.bsky.social check this out",
      authorHandle: "bob.bsky.social",
      authorDisplayName: "Bob",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([mentionPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "mention",
        author: bob,
        uri: mentionPostUri,
        record: {
          $type: "app.bsky.feed.post",
          text: "Hey @testuser.bsky.social check this out",
          facets: [
            {
              index: { byteStart: 4, byteEnd: 28 },
              features: [
                {
                  $type: "app.bsky.richtext.facet#mention",
                  did: "did:plc:testuser123",
                },
              ],
            },
          ],
          createdAt: new Date().toISOString(),
        },
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view).toContainText("check this out", {
      timeout: 10000,
    });
    await view.locator(".small-post").click();

    await expect(page).toHaveURL(
      /\/profile\/bob\.bsky\.social\/post\/navmention1/,
    );
    await expect(page.locator("#post-detail-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should navigate to thread when clicking reply notification", async ({
    page,
  }) => {
    const replyPostUri = "at://did:plc:alice1/app.bsky.feed.post/navreply1";
    const parentPostUri =
      "at://did:plc:testuser123/app.bsky.feed.post/navparent1";

    const replyPost = createPost({
      uri: replyPostUri,
      text: "Interesting thought!",
      authorHandle: "alice.bsky.social",
      authorDisplayName: "Alice",
    });
    replyPost.record.reply = {
      parent: { uri: parentPostUri, cid: "bafyparent" },
      root: { uri: parentPostUri, cid: "bafyroot" },
    };

    const parentPost = createPost({
      uri: parentPostUri,
      text: "Original post",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([replyPost, parentPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "reply",
        author: alice,
        uri: replyPostUri,
        reasonSubject: parentPostUri,
        record: {
          $type: "app.bsky.feed.post",
          text: "Interesting thought!",
          reply: {
            parent: { uri: parentPostUri, cid: "bafyparent" },
            root: { uri: parentPostUri, cid: "bafyroot" },
          },
          createdAt: new Date().toISOString(),
        },
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view).toContainText("Interesting thought!", {
      timeout: 10000,
    });
    await view.locator(".small-post").click();

    await expect(page).toHaveURL(
      /\/profile\/alice\.bsky\.social\/post\/navreply1/,
    );
    await expect(page.locator("#post-detail-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should load more notifications when scrolling to the bottom", async ({
    page,
  }) => {
    // Use like notifications with unique reasonSubjects so they are not grouped
    const likedPosts = [];
    const notifications = [];
    for (let i = 1; i <= 60; i++) {
      const post = createPost({
        uri: `at://did:plc:testuser123/app.bsky.feed.post/notifpost${i}`,
        text: `Notification post ${i}`,
        authorHandle: "testuser.bsky.social",
        authorDisplayName: "Test User",
      });
      likedPosts.push(post);

      const author = createProfile({
        did: `did:plc:liker${i}`,
        handle: `liker${i}.bsky.social`,
        displayName: `Liker ${i}`,
      });
      notifications.push(
        createNotification({
          reason: "like",
          author,
          reasonSubject: post.uri,
          indexedAt: new Date(Date.now() - i * 60000).toISOString(),
        }),
      );
    }

    const mockServer = new MockServer();
    mockServer.addPosts(likedPosts);
    mockServer.addNotifications(notifications);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");

    // Wait for initial batch to load
    await expect(items.first()).toBeVisible({ timeout: 10000 });
    const initialCount = await items.count();
    expect(initialCount).toBeLessThan(60);

    // Scroll to bottom to trigger infinite scroll
    await items.last().scrollIntoViewIfNeeded();

    // Verify more notifications loaded
    await expect(items).toHaveCount(60, { timeout: 10000 });
    await expect(view).toContainText("Liker 60");
  });

  test("should group notifications per fetched page even when some are hidden", async ({
    page,
  }) => {
    const splitPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/splitpost",
      text: "Liked across pages",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });
    const fillerPosts = [];
    const notifications = [
      createNotification({
        reason: "follow",
        author: createProfile({
          did: "did:plc:muted1",
          handle: "muted.bsky.social",
          displayName: "Muted",
          viewer: { muted: true },
        }),
        indexedAt: new Date(Date.now() - 60000).toISOString(),
      }),
    ];
    for (let i = 1; i <= 38; i++) {
      const post = createPost({
        uri: `at://did:plc:testuser123/app.bsky.feed.post/filler${i}`,
        text: `Filler post ${i}`,
        authorHandle: "testuser.bsky.social",
        authorDisplayName: "Test User",
      });
      fillerPosts.push(post);
      notifications.push(
        createNotification({
          reason: "like",
          author: createProfile({
            did: `did:plc:filler${i}`,
            handle: `filler${i}.bsky.social`,
            displayName: `Filler ${i}`,
          }),
          reasonSubject: post.uri,
          indexedAt: new Date(Date.now() - (i + 1) * 60000).toISOString(),
        }),
      );
    }
    // Last notification of page 1, then first notification of page 2
    notifications.push(
      createNotification({
        reason: "like",
        author: alice,
        reasonSubject: splitPost.uri,
        indexedAt: new Date(Date.now() - 40 * 60000).toISOString(),
      }),
      createNotification({
        reason: "like",
        author: bob,
        reasonSubject: splitPost.uri,
        indexedAt: new Date(Date.now() - 41 * 60000).toISOString(),
      }),
    );

    const mockServer = new MockServer();
    mockServer.addPosts([splitPost, ...fillerPosts]);
    mockServer.addNotifications(notifications);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator('[data-testid="notification-item"]');
    await expect(items.first()).toBeVisible({ timeout: 10000 });
    await items.last().scrollIntoViewIfNeeded();
    await expect(items).toHaveCount(40, { timeout: 10000 });

    const splitPostItems = items.filter({ hasText: "Liked across pages" });
    await expect(splitPostItems).toHaveCount(2);
    await expect(
      splitPostItems.nth(0).locator(".notification-avatar"),
    ).toHaveCount(1);
    await expect(
      splitPostItems.nth(1).locator(".notification-avatar"),
    ).toHaveCount(1);
  });

  test("should keep page 2 notifications unread after page 1 marks all seen", async ({
    page,
  }) => {
    // Use like notifications with unique reasonSubjects so they are not grouped
    const likedPosts = [];
    const notifications = [];
    for (let i = 1; i <= 60; i++) {
      const post = createPost({
        uri: `at://did:plc:testuser123/app.bsky.feed.post/notifpost${i}`,
        text: `Notification post ${i}`,
        authorHandle: "testuser.bsky.social",
        authorDisplayName: "Test User",
      });
      likedPosts.push(post);

      const author = createProfile({
        did: `did:plc:liker${i}`,
        handle: `liker${i}.bsky.social`,
        displayName: `Liker ${i}`,
      });
      notifications.push(
        createNotification({
          reason: "like",
          author,
          reasonSubject: post.uri,
          isRead: false,
          indexedAt: new Date(Date.now() - i * 60000).toISOString(),
        }),
      );
    }

    const mockServer = new MockServer();
    mockServer.addPosts(likedPosts);
    mockServer.addNotifications(notifications);
    // All notifications were indexed after the last seen time, so every page
    // is unread; loading page 1 fires updateSeen, which advances the server's
    // seen state before page 2 is fetched.
    mockServer.setNotificationsSeenAt(
      new Date(Date.now() - 61 * 60000).toISOString(),
    );
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");

    await expect(items.first()).toBeVisible({ timeout: 10000 });
    await items.last().scrollIntoViewIfNeeded();
    await expect(items).toHaveCount(60, { timeout: 10000 });

    await expect(view.locator(".notification-item.unread")).toHaveCount(60);
  });

  test("should display error state when notifications fail to load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    // Override listNotifications to return error
    await page.route(
      "**/xrpc/app.bsky.notification.listNotifications*",
      (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "InternalServerError" }),
        }),
    );

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(
      view.locator('[data-testid="notifications-error"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  function createPagedLikeNotifications(count) {
    const likedPosts = [];
    const notifications = [];
    for (let i = 1; i <= count; i++) {
      const post = createPost({
        uri: `at://did:plc:testuser123/app.bsky.feed.post/notifpost${i}`,
        text: `Notification post ${i}`,
        authorHandle: "testuser.bsky.social",
        authorDisplayName: "Test User",
      });
      likedPosts.push(post);
      notifications.push(
        createNotification({
          reason: "like",
          author: createProfile({
            did: `did:plc:liker${i}`,
            handle: `liker${i}.bsky.social`,
            displayName: `Liker ${i}`,
          }),
          reasonSubject: post.uri,
          indexedAt: new Date(Date.now() - i * 60000).toISOString(),
        }),
      );
    }
    return { likedPosts, notifications };
  }

  async function failListNotifications(page, { onlyWithCursor }) {
    let failing = true;
    await page.route(
      "**/xrpc/app.bsky.notification.listNotifications*",
      (route) => {
        const hasCursor = !!new URL(route.request().url()).searchParams.get(
          "cursor",
        );
        if (!failing || (onlyWithCursor && !hasCursor)) {
          return route.fallback();
        }
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "InternalServerError" }),
        });
      },
    );
    return {
      stop() {
        failing = false;
      },
    };
  }

  test("should show an inline error with retry when loading more fails", async ({
    page,
  }) => {
    const { likedPosts, notifications } = createPagedLikeNotifications(60);
    const mockServer = new MockServer();
    mockServer.addPosts(likedPosts);
    mockServer.addNotifications(notifications);
    await mockServer.setup(page);
    const failure = await failListNotifications(page, { onlyWithCursor: true });

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items.first()).toBeVisible({ timeout: 10000 });
    const initialCount = await items.count();

    await items.last().scrollIntoViewIfNeeded();

    const loadMoreError = view.locator(
      '[data-testid="notifications-load-more-error"]',
    );
    await expect(loadMoreError).toBeVisible({ timeout: 10000 });
    await expect(items).toHaveCount(initialCount);

    failure.stop();
    await loadMoreError.locator(".try-again-button").click();

    await expect(items).toHaveCount(60, { timeout: 10000 });
    await expect(loadMoreError).toHaveCount(0);
  });

  test("should keep notifications and show a toast when a refresh fails", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items).toHaveCount(1, { timeout: 10000 });

    await failListNotifications(page, { onlyWithCursor: false });
    await view.locator(".tab-bar-button").nth(0).click();

    await expect(page.locator('[data-testid="toast"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(items).toHaveCount(1);
    await expect(
      view.locator('[data-testid="notifications-load-more-error"]'),
    ).toHaveCount(0);
    await expect(view.locator(".error-state")).toHaveCount(0);
  });

  test.describe("Refresh pill", () => {
    test("should stay hidden when scrolled down without new notifications", async ({
      page,
    }) => {
      const { likedPosts, notifications } = createPagedLikeNotifications(30);
      const mockServer = new MockServer();
      mockServer.addPosts(likedPosts);
      mockServer.addNotifications(notifications);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".notification-item").first()).toBeVisible({
        timeout: 10000,
      });
      const pill = view.locator('[data-testid="refresh-pill"]');
      await expect(pill).toBeHidden();

      await page.evaluate(() => window.scrollTo(0, 1000));
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(250);
      await expect(pill).toBeHidden();
    });

    test("should say New when scrolled down and reload from the top when clicked", async ({
      page,
    }) => {
      const { likedPosts, notifications } = createPagedLikeNotifications(30);
      const mockServer = new MockServer();
      mockServer.addPosts(likedPosts);
      mockServer.addNotifications(notifications);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".notification-item").first()).toBeVisible({
        timeout: 10000,
      });
      await page.evaluate(() => window.scrollTo(0, 1000));

      mockServer.notifications.unshift(
        createNotification({
          reason: "follow",
          author: alice,
          isRead: false,
          indexedAt: new Date().toISOString(),
        }),
      );
      await page.evaluate(() => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data: { type: "push-received" } }),
        );
      });

      const pill = view.locator('[data-testid="refresh-pill"]');
      await expect(pill).toBeVisible({ timeout: 10000 });

      await pill.click();

      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      await expect(
        view.locator(
          '[data-testid="notification-item"][data-teststate="follow"]',
        ),
      ).toBeVisible({ timeout: 10000 });
      await expect(pill).toBeHidden();
    });

    test("should show at the top when new notifications arrive", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator('[data-testid="empty-state"]')).toBeVisible({
        timeout: 10000,
      });

      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          isRead: false,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await page.evaluate(() => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data: { type: "push-received" } }),
        );
      });

      const badge = page.locator(
        '[data-testid="sidebar-nav-notifications"] [data-testid="status-badge"]',
      );
      await expect(badge).toBeVisible({ timeout: 10000 });
      const pill = view.locator('[data-testid="refresh-pill"]');
      await expect(pill).toBeVisible();

      await pill.click();

      await expect(
        view.locator(
          '[data-testid="notification-item"][data-teststate="follow"]',
        ),
      ).toBeVisible({ timeout: 10000 });
      await expect(pill).toBeHidden();
    });

    test("should show when returning scrolled down to unread notifications", async ({
      page,
    }) => {
      const { likedPosts, notifications } = createPagedLikeNotifications(30);
      const mockServer = new MockServer();
      mockServer.addPosts(likedPosts);
      mockServer.addNotifications(notifications);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".notification-item").first()).toBeVisible({
        timeout: 10000,
      });
      await page.evaluate(() => window.scrollTo(0, 1000));
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(250);

      await page.locator('[data-testid="sidebar-nav-home"]').click();
      await expect(page).toHaveURL(/\/$/);

      mockServer.notifications.unshift(
        createNotification({
          reason: "follow",
          author: alice,
          isRead: false,
          indexedAt: new Date().toISOString(),
        }),
      );
      await page.evaluate(() => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data: { type: "push-received" } }),
        );
      });
      const badge = page.locator(
        '[data-testid="sidebar-nav-notifications"] [data-testid="status-badge"]',
      );
      await expect(badge).toBeVisible({ timeout: 10000 });

      await page.goBack();
      await expect(page).toHaveURL(/\/notifications$/);
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(250);
      await expect(badge).toBeVisible();
      const pill = view.locator('[data-testid="refresh-pill"]');
      await expect(pill).toBeVisible();

      await pill.click();

      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      await expect(
        view.locator(
          '[data-testid="notification-item"][data-teststate="follow"]',
        ),
      ).toBeVisible({ timeout: 10000 });
      await expect(pill).toBeHidden();
    });

    test("should clear the badge only once the reload finishes and keep loaded items unread", async ({
      page,
    }) => {
      const { likedPosts, notifications } = createPagedLikeNotifications(30);
      const mockServer = new MockServer();
      mockServer.addPosts(likedPosts);
      mockServer.addNotifications(notifications);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".notification-item").first()).toBeVisible({
        timeout: 10000,
      });
      await page.evaluate(() => window.scrollTo(0, 1000));

      mockServer.notifications.unshift(
        createNotification({
          reason: "follow",
          author: alice,
          isRead: false,
          indexedAt: new Date().toISOString(),
        }),
      );
      await page.evaluate(() => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data: { type: "push-received" } }),
        );
      });
      const badge = page.locator(
        '[data-testid="sidebar-nav-notifications"] [data-testid="status-badge"]',
      );
      const pill = view.locator('[data-testid="refresh-pill"]');
      await expect(badge).toBeVisible({ timeout: 10000 });
      await expect(pill).toBeVisible();

      mockServer.setNotificationsDelay(2000);
      await pill.click();

      const followItem = view.locator(
        '[data-testid="notification-item"][data-teststate="follow"]',
      );
      await expect(followItem).toHaveCount(0);
      await expect(badge).toBeVisible();
      await expect(followItem).toBeVisible({ timeout: 10000 });
      await expect(badge).toHaveCount(0);
      await expect(followItem).toHaveClass(/unread/);
    });
  });

  test.describe("Logged-out behavior", () => {
    test("should redirect to /login when not authenticated", async ({
      page,
    }) => {
      const loggedOutMockServer = new MockServer();
      await loggedOutMockServer.setup(page);

      await page.goto("/notifications");

      await expect(page).toHaveURL(/\/login(\?|$)/, { timeout: 10000 });
    });
  });

  test.describe("Mentions tab", () => {
    test("should render All and Mentions tab buttons", async ({ page }) => {
      const mockServer = new MockServer();
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator(".tab-bar-button").nth(0)).toHaveAttribute(
        "data-testid",
        "tab-all",
        { timeout: 10000 },
      );
      await expect(tabBar.locator(".tab-bar-button").nth(1)).toHaveAttribute(
        "data-testid",
        "tab-mentions",
      );
    });

    test("should show All tab as active by default", async ({ page }) => {
      const mockServer = new MockServer();
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const tabBar = view.locator("tab-bar");
      await expect(tabBar.locator(".tab-bar-button").nth(0)).toHaveClass(
        /active/,
        { timeout: 10000 },
      );
      await expect(tabBar.locator(".tab-bar-button").nth(1)).not.toHaveClass(
        /active/,
      );
    });

    test("should show only reply/mention/quote notifications in Mentions tab", async ({
      page,
    }) => {
      const mentionPostUri = "at://did:plc:bob1/app.bsky.feed.post/mention1";
      const replyPostUri = "at://did:plc:alice1/app.bsky.feed.post/reply1";

      const mentionPost = createPost({
        uri: mentionPostUri,
        text: "Hey @testuser check this out",
        authorHandle: "bob.bsky.social",
        authorDisplayName: "Bob",
      });
      const replyPost = createPost({
        uri: replyPostUri,
        text: "Great point indeed",
        authorHandle: "alice.bsky.social",
        authorDisplayName: "Alice",
      });

      const mockServer = new MockServer();
      mockServer.addPosts([mentionPost, replyPost]);
      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          indexedAt: new Date().toISOString(),
        }),
        createNotification({
          reason: "mention",
          author: bob,
          uri: mentionPostUri,
          record: {
            $type: "app.bsky.feed.post",
            text: "Hey @testuser check this out",
            createdAt: new Date().toISOString(),
          },
          indexedAt: new Date().toISOString(),
        }),
        createNotification({
          reason: "reply",
          author: alice,
          uri: replyPostUri,
          record: {
            $type: "app.bsky.feed.post",
            text: "Great point indeed",
            createdAt: new Date().toISOString(),
          },
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      // Confirm All tab has all 3 items (follow + 2 posts rendered as one each)
      await expect(view.locator(".notification-item")).toHaveCount(1, {
        timeout: 10000,
      });

      // Switch to Mentions tab
      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );

      const activePanel = view.locator(".notifications-feed:not([hidden])");

      // Only the mention and reply posts should appear — follow should not
      await expect(activePanel.locator(".small-post")).toHaveCount(2, {
        timeout: 10000,
      });
      await expect(activePanel).toContainText("Hey @testuser check this out");
      await expect(activePanel).toContainText("Great point indeed");
      await expect(
        activePanel.locator(
          '[data-testid="notification-item"][data-teststate="follow"]',
        ),
      ).toHaveCount(0);
    });

    test("should show empty state in Mentions tab when there are no mentions", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          indexedAt: new Date().toISOString(),
        }),
        createNotification({
          reason: "like",
          author: bob,
          reasonSubject: "at://did:plc:testuser123/app.bsky.feed.post/post1",
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".tab-bar-button").nth(0)).toBeVisible({
        timeout: 10000,
      });

      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );

      const activePanel = view.locator(".notifications-feed:not([hidden])");
      await expect(
        activePanel.locator('[data-testid="empty-state"]'),
      ).toBeVisible({ timeout: 10000 });
    });

    test("should show all notification types when switching back to All tab", async ({
      page,
    }) => {
      const mentionPostUri = "at://did:plc:bob1/app.bsky.feed.post/mention2";
      const mentionPost = createPost({
        uri: mentionPostUri,
        text: "A mention post",
        authorHandle: "bob.bsky.social",
        authorDisplayName: "Bob",
      });

      const mockServer = new MockServer();
      mockServer.addPosts([mentionPost]);
      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          indexedAt: new Date().toISOString(),
        }),
        createNotification({
          reason: "mention",
          author: bob,
          uri: mentionPostUri,
          record: {
            $type: "app.bsky.feed.post",
            text: "A mention post",
            createdAt: new Date().toISOString(),
          },
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".tab-bar-button").nth(0)).toBeVisible({
        timeout: 10000,
      });

      // Switch to Mentions then back to All
      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );
      await expect(view).toContainText("A mention post", { timeout: 10000 });

      await view.locator(".tab-bar-button").nth(0).click();

      // Both follow and mention should be visible again
      await expect(
        view.locator(
          '[data-testid="notification-item"][data-teststate="follow"]',
        ),
      ).toBeVisible({ timeout: 10000 });
      await expect(view).toContainText("A mention post");
    });

    test("should preserve each tab's scroll position when switching tabs", async ({
      page,
    }) => {
      const likedPosts = [];
      const notifications = [];
      for (let i = 1; i <= 30; i++) {
        const post = createPost({
          uri: `at://did:plc:testuser123/app.bsky.feed.post/scrollpost${i}`,
          text: `Liked post ${i}`,
          authorHandle: "testuser.bsky.social",
          authorDisplayName: "Test User",
        });
        likedPosts.push(post);
        notifications.push(
          createNotification({
            reason: "like",
            author: createProfile({
              did: `did:plc:liker${i}`,
              handle: `liker${i}.bsky.social`,
              displayName: `Liker ${i}`,
            }),
            reasonSubject: post.uri,
            indexedAt: new Date(Date.now() - i * 60000).toISOString(),
          }),
        );
      }

      const mockServer = new MockServer();
      mockServer.addPosts(likedPosts);
      mockServer.addNotifications(notifications);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const items = view.locator(".notification-item");
      await expect(items.nth(20)).toBeVisible({ timeout: 10000 });

      await page.evaluate(() => window.scrollTo(0, 600));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);

      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );
      await expect
        .poll(() => page.evaluate(() => window.scrollY), { timeout: 10000 })
        .toBe(0);

      await view.locator(".tab-bar-button").nth(0).click();
      await expect
        .poll(() => page.evaluate(() => window.scrollY), { timeout: 10000 })
        .toBe(600);
    });

    function createPagedMentionNotifications(count) {
      const mentionPosts = [];
      const notifications = [];
      for (let i = 1; i <= count; i++) {
        const uri = `at://did:plc:bob1/app.bsky.feed.post/mention${i}`;
        const text = `Mention post ${i}`;
        mentionPosts.push(
          createPost({
            uri,
            text,
            authorHandle: "bob.bsky.social",
            authorDisplayName: "Bob",
          }),
        );
        notifications.push(
          createNotification({
            reason: "mention",
            author: bob,
            uri,
            record: {
              $type: "app.bsky.feed.post",
              text,
              createdAt: new Date().toISOString(),
            },
            indexedAt: new Date(Date.now() - i * 60000).toISOString(),
          }),
        );
      }
      return { mentionPosts, notifications };
    }

    test("should show an inline error with retry when loading more mentions fails", async ({
      page,
    }) => {
      const { mentionPosts, notifications } =
        createPagedMentionNotifications(60);
      const mockServer = new MockServer();
      mockServer.addPosts(mentionPosts);
      mockServer.addNotifications(notifications);
      await mockServer.setup(page);
      const failure = await failListNotifications(page, {
        onlyWithCursor: true,
      });

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );

      const activePanel = view.locator(".notifications-feed:not([hidden])");
      const items = activePanel.locator(".notification-reply-wrapper");
      await expect(items.first()).toBeVisible({ timeout: 10000 });
      const initialCount = await items.count();

      await items.last().scrollIntoViewIfNeeded();

      const loadMoreError = activePanel.locator(
        '[data-testid="notifications-load-more-error"]',
      );
      await expect(loadMoreError).toBeVisible({ timeout: 10000 });
      await expect(items).toHaveCount(initialCount);

      failure.stop();
      await loadMoreError.locator(".try-again-button").click();

      await expect(items).toHaveCount(60, { timeout: 10000 });
      await expect(loadMoreError).toHaveCount(0);
    });

    test("should keep mentions and show a toast when a refresh fails", async ({
      page,
    }) => {
      const { mentionPosts, notifications } =
        createPagedMentionNotifications(1);
      const mockServer = new MockServer();
      mockServer.addPosts(mentionPosts);
      mockServer.addNotifications(notifications);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );

      const activePanel = view.locator(".notifications-feed:not([hidden])");
      const items = activePanel.locator(".notification-reply-wrapper");
      await expect(items).toHaveCount(1, { timeout: 10000 });

      await failListNotifications(page, { onlyWithCursor: false });
      await view.locator(".tab-bar-button").nth(1).click();

      await expect(page.locator('[data-testid="toast"]')).toBeVisible({
        timeout: 10000,
      });
      await expect(items).toHaveCount(1);
      await expect(
        activePanel.locator('[data-testid="notifications-load-more-error"]'),
      ).toHaveCount(0);
      await expect(activePanel.locator(".error-state")).toHaveCount(0);
    });

    test("should reload when clicking the already-active tab", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator(".notification-item")).toHaveCount(1, {
        timeout: 10000,
      });

      // Clicking the active "All" tab should trigger a fresh reload request.
      const reloadRequest = page.waitForRequest((request) =>
        request.url().includes("/xrpc/app.bsky.notification.listNotifications"),
      );
      await view.locator(".tab-bar-button").nth(0).click();
      await reloadRequest;
    });

    test("should refresh the All tab when refreshing the Mentions tab", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: alice,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const allPanel = view.locator(".notifications-feed").nth(0);
      await expect(allPanel.locator(".notification-avatar")).toHaveCount(1, {
        timeout: 10000,
      });

      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );

      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: bob,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await view.locator(".tab-bar-button").nth(1).click();
      await view.locator(".tab-bar-button").nth(0).click();

      await expect(allPanel.locator(".notification-avatar")).toHaveCount(2, {
        timeout: 10000,
      });
    });

    test("should refresh a loaded Mentions tab when refreshing the All tab", async ({
      page,
    }) => {
      const { mentionPosts, notifications } =
        createPagedMentionNotifications(2);
      const mockServer = new MockServer();
      mockServer.addPosts([mentionPosts[0]]);
      mockServer.addNotifications([notifications[0]]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const mentionsPanel = view.locator(".notifications-feed").nth(1);
      const mentionItems = mentionsPanel.locator(".notification-reply-wrapper");
      await view.locator(".tab-bar-button").nth(1).click();
      await expect(mentionItems).toHaveCount(1, { timeout: 10000 });

      await view.locator(".tab-bar-button").nth(0).click();
      await expect(view.locator('[data-testid="tab-all"]')).toHaveClass(
        /active/,
      );

      mockServer.addPosts([mentionPosts[1]]);
      mockServer.addNotifications([notifications[1]]);
      await view.locator(".tab-bar-button").nth(0).click();
      await view.locator(".tab-bar-button").nth(1).click();

      await expect(mentionItems).toHaveCount(2, { timeout: 10000 });
    });

    test("should refresh the Mentions tab when returning to the page", async ({
      page,
    }) => {
      const { mentionPosts, notifications } =
        createPagedMentionNotifications(2);
      const mockServer = new MockServer();
      mockServer.addPosts([mentionPosts[0]]);
      mockServer.addNotifications([notifications[0]]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      const activePanel = view.locator(".notifications-feed:not([hidden])");
      const items = activePanel.locator(".notification-reply-wrapper");
      await view.locator(".tab-bar-button").nth(1).click();
      await expect(items).toHaveCount(1, { timeout: 10000 });

      await page.locator('[data-testid="sidebar-nav-home"]').click();
      await expect(page.locator("#home-view")).toBeVisible({
        timeout: 10000,
      });

      mockServer.addPosts([mentionPosts[1]]);
      mockServer.addNotifications([notifications[1]]);
      await page.locator('[data-testid="sidebar-nav-notifications"]').click();

      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );
      await expect(items).toHaveCount(2, { timeout: 10000 });
    });

    test("should not clear the notifications badge until the All tab is shown", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      await mockServer.setup(page);

      await login(page);
      await page.goto("/notifications");

      const view = page.locator("#notifications-view");
      await expect(view.locator('[data-testid="empty-state"]')).toBeVisible({
        timeout: 10000,
      });
      await view.locator(".tab-bar-button").nth(1).click();
      await expect(view.locator('[data-testid="tab-mentions"]')).toHaveClass(
        /active/,
      );

      mockServer.addNotifications([
        createNotification({
          reason: "follow",
          author: bob,
          isRead: false,
          indexedAt: new Date().toISOString(),
        }),
      ]);
      await page.evaluate(() => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", { data: { type: "push-received" } }),
        );
      });
      const badge = page.locator(
        '[data-testid="sidebar-nav-notifications"] [data-testid="status-badge"]',
      );
      await expect(badge).toBeVisible({ timeout: 10000 });

      const reloadRequest = page.waitForResponse((response) =>
        response.url().includes("app.bsky.notification.listNotifications"),
      );
      await view.locator(".tab-bar-button").nth(1).click();
      await reloadRequest;
      await expect(badge).toBeVisible();

      await view.locator(".tab-bar-button").nth(0).click();

      await expect(badge).toHaveCount(0, { timeout: 10000 });
    });
  });

  test("should display a feedgen-like notification", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "feedgen-like",
        author: alice,
        reasonSubject:
          "at://did:plc:testuser123/app.bsky.feed.generator/myfeed1",
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toHaveAttribute("data-teststate", "feedgen-like");
  });

  test("should group multiple feedgen-like notifications", async ({ page }) => {
    const feedUri = "at://did:plc:testuser123/app.bsky.feed.generator/myfeed1";
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "feedgen-like",
        author: alice,
        reasonSubject: feedUri,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "feedgen-like",
        author: bob,
        reasonSubject: feedUri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toContainText("1 other");
    await expect(item).toHaveAttribute("data-teststate", "feedgen-like");
    await expect(item.locator(".notification-avatar")).toHaveCount(2);
  });

  test("should navigate to feed when clicking feedgen-like notification", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "feedgen-like",
        author: alice,
        reasonSubject:
          "at://did:plc:testuser123/app.bsky.feed.generator/myfeed1",
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await item.click();

    await expect(page).toHaveURL(
      /\/profile\/did:plc:testuser123\/feed\/myfeed1/,
    );
  });

  test("should display a starterpack-joined notification", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "starterpack-joined",
        author: bob,
        reasonSubject:
          "at://did:plc:testuser123/app.bsky.graph.starterpack/mypack1",
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Bob");
    await expect(item).toHaveAttribute("data-teststate", "starterpack-joined");
  });

  test("should group multiple starterpack-joined notifications", async ({
    page,
  }) => {
    const packUri =
      "at://did:plc:testuser123/app.bsky.graph.starterpack/mypack1";
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "starterpack-joined",
        author: alice,
        reasonSubject: packUri,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "starterpack-joined",
        author: bob,
        reasonSubject: packUri,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "starterpack-joined",
        author: charlie,
        reasonSubject: packUri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toContainText("2 others");
    await expect(item).toHaveAttribute("data-teststate", "starterpack-joined");
    await expect(item.locator(".notification-avatar")).toHaveCount(3);
  });

  test("should navigate to starter pack when clicking starterpack-joined notification", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "starterpack-joined",
        author: bob,
        reasonSubject:
          "at://did:plc:testuser123/app.bsky.graph.starterpack/mypack1",
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await item.click();

    await expect(page).toHaveURL(
      /\/profile\/did:plc:testuser123\/starter-pack\/mypack1/,
    );
  });

  test("should display a verified notification", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "verified",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toHaveAttribute("data-teststate", "verified");
  });

  test("should group multiple verified notifications", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "verified",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "verified",
        author: bob,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toContainText("1 other");
    await expect(item).toHaveAttribute("data-teststate", "verified");
    await expect(item.locator(".notification-avatar")).toHaveCount(2);
  });

  test("should display an unverified notification", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "unverified",
        author: bob,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Bob");
    await expect(item).toContainText("removed their verification from your");
  });

  test("should display plural 'verifications' for grouped unverified notifications", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "unverified",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "unverified",
        author: bob,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toContainText("Alice");
    await expect(item).toContainText("1 other");
    await expect(item).toContainText(
      "removed their verifications from your account",
    );
  });

  test("should display a contact-match notification", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(charlie);
    mockServer.addNotifications([
      createNotification({
        reason: "contact-match",
        author: charlie,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await expect(item).toHaveAttribute("data-teststate", "contact-match");
    await expect(item).toContainText("Charlie");
  });

  test("should navigate to profile when clicking contact-match notification", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addProfile(charlie);
    mockServer.addNotifications([
      createNotification({
        reason: "contact-match",
        author: charlie,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });
    await item.click();

    await expect(page).toHaveURL(/\/profile\/charlie\.bsky\.social/);
    await expect(page.locator("#profile-view")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should display all new notification types together", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addNotifications([
      createNotification({
        reason: "feedgen-like",
        author: alice,
        reasonSubject:
          "at://did:plc:testuser123/app.bsky.feed.generator/myfeed1",
        indexedAt: "2025-01-15T15:00:00.000Z",
      }),
      createNotification({
        reason: "starterpack-joined",
        author: bob,
        reasonSubject:
          "at://did:plc:testuser123/app.bsky.graph.starterpack/mypack1",
        indexedAt: "2025-01-15T14:00:00.000Z",
      }),
      createNotification({
        reason: "verified",
        author: charlie,
        indexedAt: "2025-01-15T13:00:00.000Z",
      }),
      createNotification({
        reason: "unverified",
        author: alice,
        indexedAt: "2025-01-15T12:00:00.000Z",
      }),
      createNotification({
        reason: "contact-match",
        author: bob,
        indexedAt: "2025-01-15T11:00:00.000Z",
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const items = view.locator(".notification-item");
    await expect(items).toHaveCount(5, { timeout: 10000 });
    await expect(items.nth(0)).toHaveAttribute(
      "data-teststate",
      "feedgen-like",
    );
    await expect(items.nth(1)).toHaveAttribute(
      "data-teststate",
      "starterpack-joined",
    );
    await expect(items.nth(2)).toHaveAttribute("data-teststate", "verified");
    await expect(items.nth(3)).toHaveAttribute("data-teststate", "unverified");
    await expect(items.nth(4)).toHaveAttribute(
      "data-teststate",
      "contact-match",
    );
  });

  test("shows live ring and pill on a stacked notification avatar for a live actor", async ({
    page,
  }) => {
    const liveAlice = createProfile({
      did: "did:plc:alice1",
      handle: "alice.bsky.social",
      displayName: "Alice",
      status: createLiveStatusView({
        did: "did:plc:alice1",
        url: "https://www.twitch.tv/alice",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }),
    });

    const likedPost = createPost({
      uri: "at://did:plc:testuser123/app.bsky.feed.post/popular2",
      text: "Popular post",
      authorHandle: "testuser.bsky.social",
      authorDisplayName: "Test User",
    });

    const mockServer = new MockServer();
    mockServer.addPosts([likedPost]);
    mockServer.addNotifications([
      createNotification({
        reason: "like",
        author: liveAlice,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "like",
        author: bob,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
      createNotification({
        reason: "like",
        author: charlie,
        reasonSubject: likedPost.uri,
        indexedAt: new Date().toISOString(),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    const item = view.locator(".notification-item");
    await expect(item).toHaveCount(1, { timeout: 10000 });

    const liveAvatar = item
      .locator(".notification-avatar")
      .filter({ has: page.locator('[alt="Alice profile picture"]') });
    await expect(liveAvatar.locator(".avatar-live")).toBeVisible();
    await expect(
      liveAvatar.locator('[data-testid="live-badge"]'),
    ).toBeVisible();
  });

  test("should reload notifications when pulled to refresh", async ({
    page,
  }) => {
    const { likedPosts, notifications } = createPagedLikeNotifications(1);
    const mockServer = new MockServer();
    mockServer.addPosts(likedPosts);
    mockServer.addNotifications(notifications);
    await mockServer.setup(page);
    await enableStandaloneMode(page);

    await login(page);
    await page.goto("/notifications");

    const view = page.locator("#notifications-view");
    await expect(view.locator(".notification-item")).toHaveCount(1, {
      timeout: 10000,
    });

    mockServer.notifications.unshift(
      createNotification({
        reason: "follow",
        author: alice,
        indexedAt: new Date().toISOString(),
      }),
    );
    await pullToRefresh(view);

    await expect(
      view.locator(
        '[data-testid="notification-item"][data-teststate="follow"]',
      ),
    ).toBeVisible();
  });
});
