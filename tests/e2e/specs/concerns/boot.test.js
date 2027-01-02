import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import { createFeedGenerator, createPost } from "../../../shared/factories.js";

test.describe("App boot states", () => {
  test("should show the boot error state when the app script fails to load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.failAppScript();
    await mockServer.setup(page);

    await page.goto("/");

    await expect(page.locator('[data-testid="boot-error"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should show the boot spinner during a slow load, then reveal the app", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.delayAppScript(2500);
    await mockServer.setup(page);

    // "commit" so assertions can watch the boot layer while the page loads
    await page.goto("/", { waitUntil: "commit" });

    const spinner = page.locator('[data-testid="boot-loading"]');
    await expect(spinner).toBeVisible({ timeout: 5000 });
    await expect(spinner).toBeHidden({ timeout: 10000 });
    await expect(page.locator("#app-root > *").first()).toBeVisible();
  });

  test("should render the home tabs and feed from the previous session before preferences reload", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const cachedFeed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/cached",
      displayName: "Cached Feed",
      creatorHandle: "creator1.bsky.social",
    });
    const newFeed = createFeedGenerator({
      uri: "at://did:plc:creator1/app.bsky.feed.generator/new",
      displayName: "New Feed",
      creatorHandle: "creator1.bsky.social",
    });
    const post = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/post1",
      text: "Hello from the timeline",
      authorHandle: "author1.bsky.social",
    });
    mockServer.addFeedGenerators([cachedFeed, newFeed]);
    mockServer.setPinnedFeeds([cachedFeed.uri]);
    mockServer.addTimelinePosts([post]);
    mockServer.setPrivateSpaceMigrated();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");

    const view = page.locator("#home-view");
    const cachedTab = view.locator(`[data-testid="tab-${cachedFeed.uri}"]`);
    const newTab = view.locator(`[data-testid="tab-${newFeed.uri}"]`);
    await expect(cachedTab).toBeVisible({ timeout: 10000 });
    await expect(view).toContainText(post.record.text, { timeout: 10000 });

    mockServer.setPinnedFeeds([cachedFeed.uri, newFeed.uri]);
    mockServer.getPreferencesDelayMs = 5000;
    await page.reload();

    await expect(cachedTab).toBeVisible({ timeout: 3000 });
    await expect(view).toContainText(post.record.text, { timeout: 3000 });
    await expect(newTab).toHaveCount(0);

    await expect(newTab).toBeVisible({ timeout: 10000 });
  });

  test("should remove cached state left by other versions and signed-out accounts", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/");
    await expect(page.locator('[data-testid="tab-following"]')).toBeVisible({
      timeout: 10000,
    });

    const staleKeys = [
      "cached-state:v0:did:plc:someone",
      "cached-state:v1:did:plc:signedout",
    ];
    await page.evaluate((keys) => {
      for (const key of keys) {
        localStorage.setItem(key, JSON.stringify({ preferences: [] }));
      }
    }, staleKeys);
    await page.reload();

    await expect
      .poll(() =>
        page.evaluate(
          (keys) => keys.filter((key) => localStorage.getItem(key) !== null),
          staleKeys,
        ),
      )
      .toEqual([]);
    const keptKeys = await page.evaluate(() =>
      Object.keys(localStorage).filter((key) =>
        key.startsWith("cached-state:"),
      ),
    );
    expect(keptKeys).toHaveLength(1);
  });
});
