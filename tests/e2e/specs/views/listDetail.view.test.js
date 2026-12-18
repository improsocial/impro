import { test, expect } from "../../base.js";
import {
  login,
  stubShareSheet,
  disableShareSheet,
  getSharedData,
  enableStandaloneMode,
  pullToRefresh,
} from "../../helpers.js";
import { MockServer, MockConstellation } from "../../mockServer.js";
import { LIST_AVATAR_FALLBACK_URL } from "../../../../src/js/avatarFallbacks.js";
import {
  createList,
  createPost,
  createProfile,
  createStarterPack,
} from "../../../shared/factories.js";

const LIST_URI = "at://did:plc:creator1/app.bsky.graph.list/mylist";

function setupList(mockServer, { description } = {}) {
  const list = createList({
    uri: LIST_URI,
    name: "My Curated List",
    creatorHandle: "creator1.bsky.social",
  });
  if (description !== undefined) {
    list.description = description;
  }
  mockServer.addLists([list]);
  return list;
}

test.describe("List Detail view", () => {
  test("should display list name, creator, and description", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer, { description: "A list of cool people" });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(
      view.locator('[data-testid="list-detail-name"]'),
    ).toContainText("My Curated List", { timeout: 10000 });
    await expect(
      view.locator('[data-testid="list-detail-creator"]'),
    ).toContainText("by @creator1.bsky.social");
    await expect(
      view.locator('[data-testid="list-detail-description"]'),
    ).toContainText("A list of cool people");
  });

  test("should show a header skeleton until the list loads", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    mockServer.getListDelayMs = 1500;
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(
      view.locator('[data-testid="list-detail-loading"]'),
    ).toBeVisible({ timeout: 10000 });

    await expect(view.locator('[data-testid="list-detail-name"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="list-detail-loading"]'),
    ).toHaveCount(0);
  });

  test("should show posts on the Posts tab by default", async ({ page }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    const post1 = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/p1",
      text: "List post one",
      authorHandle: "author1.bsky.social",
      authorDisplayName: "Author One",
    });
    const post2 = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/p2",
      text: "List post two",
      authorHandle: "author2.bsky.social",
      authorDisplayName: "Author Two",
    });
    mockServer.addListFeedItems(LIST_URI, [post1, post2]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(
      view.locator('[data-testid="list-tab-content"]'),
    ).toHaveAttribute("data-teststate", "posts", { timeout: 10000 });
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2, {
      timeout: 10000,
    });
    await expect(view).toContainText("List post one");
    await expect(view).toContainText("List post two");
  });

  test("should show members on the People tab", async ({ page }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    const member1 = createProfile({
      did: "did:plc:member1",
      handle: "member1.bsky.social",
      displayName: "Member One",
    });
    const member2 = createProfile({
      did: "did:plc:member2",
      handle: "member2.bsky.social",
      displayName: "Member Two",
    });
    mockServer.addListMembers(LIST_URI, [member1, member2]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(view.locator('[data-testid="tab-people"]')).toBeVisible({
      timeout: 10000,
    });

    await view.locator('[data-testid="tab-people"]').click();

    await expect(
      view.locator('[data-testid="list-tab-content"]'),
    ).toHaveAttribute("data-teststate", "people");
    await expect(view.locator(".profile-list-item")).toHaveCount(2, {
      timeout: 10000,
    });
    await expect(view).toContainText("Member One");
    await expect(view).toContainText("Member Two");
  });

  test("should show feed empty state when list has no posts", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    const activePanel = view.locator(".feed-container:not([hidden])");
    await expect(
      activePanel.locator('[data-testid="empty-state"]'),
    ).toBeVisible({
      timeout: 10000,
    });
  });

  test("should show Add people button under empty members on own list", async ({
    page,
  }) => {
    const OWN_LIST_URI = "at://did:plc:testuser123/app.bsky.graph.list/ownlist";
    const mockServer = new MockServer();
    const list = createList({
      uri: OWN_LIST_URI,
      name: "My Own List",
      creatorHandle: "testuser.bsky.social",
    });
    mockServer.addLists([list]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/testuser.bsky.social/lists/ownlist");

    const view = page.locator("#list-detail-view");
    const activePanel = view.locator(".feed-container:not([hidden])");
    await expect(view.locator('[data-testid="tab-people"]')).toBeVisible({
      timeout: 10000,
    });
    await view.locator('[data-testid="tab-people"]').click();
    await expect(
      view.locator('[data-testid="list-tab-content"]'),
    ).toHaveAttribute("data-teststate", "people");

    await expect(
      activePanel.locator('[data-testid="list-empty-add-people-button"]'),
    ).toBeVisible({ timeout: 10000 });
    await activePanel
      .locator('[data-testid="list-empty-add-people-button"]')
      .click();
    await expect(
      page.locator('[data-testid="manage-list-members-dialog"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should show Add people button under empty feed on own list", async ({
    page,
  }) => {
    const OWN_LIST_URI = "at://did:plc:testuser123/app.bsky.graph.list/ownlist";
    const mockServer = new MockServer();
    const list = createList({
      uri: OWN_LIST_URI,
      name: "My Own List",
      creatorHandle: "testuser.bsky.social",
    });
    mockServer.addLists([list]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/testuser.bsky.social/lists/ownlist");

    const view = page.locator("#list-detail-view");
    const activePanel = view.locator(".feed-container:not([hidden])");
    await expect(
      view.locator('[data-testid="list-tab-content"]'),
    ).toHaveAttribute("data-teststate", "posts", { timeout: 10000 });
    await expect(
      activePanel.locator('[data-testid="list-empty-add-people-button"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should not show Add people button on empty feed of another user's list", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    const activePanel = view.locator(".feed-container:not([hidden])");
    await expect(
      activePanel.locator('[data-testid="empty-state"]'),
    ).toBeVisible({
      timeout: 10000,
    });
    await expect(
      activePanel.locator('[data-testid="list-empty-add-people-button"]'),
    ).toHaveCount(0);
  });

  test("should not show Add people button on empty members of another user's list", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    const activePanel = view.locator(".feed-container:not([hidden])");
    await expect(view.locator('[data-testid="tab-people"]')).toBeVisible({
      timeout: 10000,
    });
    await view.locator('[data-testid="tab-people"]').click();
    await expect(
      view.locator('[data-testid="list-tab-content"]'),
    ).toHaveAttribute("data-teststate", "people");

    await expect(
      activePanel.locator('[data-testid="empty-state"]'),
    ).toBeVisible({
      timeout: 10000,
    });
    await expect(
      activePanel.locator('[data-testid="list-empty-add-people-button"]'),
    ).toHaveCount(0);
  });

  test("should show pin button as unpinned by default", async ({ page }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(view.locator('[data-testid="pin-list-button"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="pin-list-button"]'),
    ).toHaveAttribute("data-teststate", "not-pinned");
  });

  test("should show pin button as pinned when list is pinned", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    mockServer.setPinnedLists([LIST_URI]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(
      view.locator('[data-testid="pin-list-button"]'),
    ).toHaveAttribute("data-teststate", "pinned", { timeout: 10000 });
  });

  test("should pin an unpinned list when pin button is clicked", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    const pinButton = view.locator('[data-testid="pin-list-button"]');
    await expect(pinButton).toHaveAttribute("data-teststate", "not-pinned", {
      timeout: 10000,
    });

    await pinButton.click();

    await expect(pinButton).toHaveAttribute("data-teststate", "pinned", {
      timeout: 10000,
    });
    await expect(page.locator('[data-testid="toast"]')).toBeVisible();
  });

  test("should open context menu with list actions", async ({ page }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".context-menu-button").click();

    const menu = view.locator("context-menu");
    await expect(
      menu.locator('[data-testid="menu-action-list-open-in-bsky"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-testid="menu-action-list-copy-link"]'),
    ).toBeVisible();
  });

  test("should share the link via the share sheet", async ({ page }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);
    await stubShareSheet(page);
    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".context-menu-button").click();
    await view.locator('[data-testid="menu-action-list-share-via"]').click();

    await expect
      .poll(() => getSharedData(page))
      .toEqual([
        { url: "https://bsky.app/profile/creator1.bsky.social/lists/mylist" },
      ]);
  });

  test("should hide 'Share via...' when the share sheet is unavailable", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);
    await disableShareSheet(page);
    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    await view.locator(".context-menu-button").click();
    await expect(
      view.locator('[data-testid="menu-action-list-copy-link"]'),
    ).toBeVisible();
    await expect(
      view.locator('[data-testid="menu-action-list-share-via"]'),
    ).toHaveCount(0);
  });

  test("should open bsky.app link when 'Open in bsky.app' is clicked", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(view.locator(".context-menu-button")).toBeVisible({
      timeout: 10000,
    });

    const popupPromise = page.waitForEvent("popup");
    await view.locator(".context-menu-button").click();
    await view.locator('[data-testid="menu-action-list-open-in-bsky"]').click();

    const popup = await popupPromise;
    expect(popup.url()).toBe(
      "https://bsky.app/profile/creator1.bsky.social/lists/mylist",
    );
  });

  test("should render bio, follows-you, and follow-state per list member", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    const followsBack = createProfile({
      did: "did:plc:followsback1",
      handle: "followsback.bsky.social",
      displayName: "Follows Back",
      description: "I follow you and have a bio.",
      viewer: { followedBy: "at://did:plc:followsback1/follow/1" },
    });
    const alreadyFollowing = createProfile({
      did: "did:plc:already1",
      handle: "already.bsky.social",
      displayName: "Already Following",
      description: "",
      viewer: { following: "at://did:plc:viewer/follow/abc" },
    });
    const stranger = createProfile({
      did: "did:plc:stranger1",
      handle: "stranger.bsky.social",
      displayName: "Stranger",
      description: "A stranger with a description.",
    });
    mockServer.addListMembers(LIST_URI, [
      followsBack,
      alreadyFollowing,
      stranger,
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await view.locator('[data-testid="tab-people"]').click();
    await expect(
      view.locator('[data-testid="list-tab-content"]'),
    ).toHaveAttribute("data-teststate", "people");

    const followsBackRow = view
      .locator(".profile-list-item")
      .filter({ hasText: "Follows Back" });
    const alreadyRow = view
      .locator(".profile-list-item")
      .filter({ hasText: "Already Following" });
    const strangerRow = view
      .locator(".profile-list-item")
      .filter({ hasText: "Stranger" });

    await expect(
      followsBackRow.locator('[data-testid="follows-you-badge"]'),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      alreadyRow.locator('[data-testid="follows-you-badge"]'),
    ).toHaveCount(0);
    await expect(
      strangerRow.locator('[data-testid="follows-you-badge"]'),
    ).toHaveCount(0);

    await expect(
      followsBackRow.locator('[data-testid="profile-list-item-description"]'),
    ).toContainText("I follow you and have a bio.");
    await expect(
      alreadyRow.locator('[data-testid="profile-list-item-description"]'),
    ).toHaveCount(0);

    await expect(
      followsBackRow.locator('[data-testid="follow-button"]'),
    ).toHaveAttribute("data-teststate", "follow-back");
    await expect(
      alreadyRow.locator('[data-testid="follow-button"]'),
    ).toHaveAttribute("data-teststate", "following");
    await expect(
      strangerRow.locator('[data-testid="follow-button"]'),
    ).toHaveAttribute("data-teststate", "follow");
  });

  test("clicking the follow button on a list member toggles to following", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    const target = createProfile({
      did: "did:plc:target1",
      handle: "target.bsky.social",
      displayName: "Target User",
    });
    mockServer.addListMembers(LIST_URI, [target]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await view.locator('[data-testid="tab-people"]').click();
    await expect(
      view.locator('[data-testid="list-tab-content"]'),
    ).toHaveAttribute("data-teststate", "people");

    const targetRow = view
      .locator(".profile-list-item")
      .filter({ hasText: "Target User" });

    const followButton = targetRow.locator('[data-testid="follow-button"]');
    await expect(followButton).toHaveAttribute("data-teststate", "follow", {
      timeout: 10000,
    });
    await followButton.click();
    await expect(followButton).toHaveAttribute("data-teststate", "following", {
      timeout: 10000,
    });
  });

  test.describe("Moderation list subscription", () => {
    const MOD_LIST_URI = "at://did:plc:creator1/app.bsky.graph.list/modlist";

    function setupModList(mockServer, { viewer = {} } = {}) {
      const list = createList({
        uri: MOD_LIST_URI,
        name: "Spammers",
        creatorHandle: "creator1.bsky.social",
        purpose: "app.bsky.graph.defs#modlist",
      });
      list.viewer = viewer;
      mockServer.addLists([list]);
      return list;
    }

    test("should show Subscribe button on moderation lists", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupModList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/modlist");

      const button = page.locator('[data-testid="subscribe-list-button"]');
      await expect(button).toBeVisible({ timeout: 10000 });
      await expect(button).toHaveAttribute("data-teststate", "not-subscribed");
    });

    test("should not show Subscribe button on curate lists", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/mylist");

      await expect(page.locator('[data-testid="pin-list-button"]')).toBeVisible(
        { timeout: 10000 },
      );
      await expect(
        page.locator('[data-testid="subscribe-list-button"]'),
      ).toHaveCount(0);
    });

    test("should mute a moderation list via the Subscribe menu", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupModList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/modlist");

      const button = page.locator('[data-testid="subscribe-list-button"]');
      await expect(button).toBeVisible({ timeout: 10000 });
      await button.click();

      await page.locator('[data-testid="menu-action-list-mute"]').click();
      await page.locator('[data-testid="modal-confirm-button"]').click();

      await expect(button).toHaveAttribute("data-teststate", "muted", {
        timeout: 10000,
      });
      await expect(page.locator('[data-testid="toast"]')).toBeVisible();
    });

    test("should block a moderation list via the Subscribe menu", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupModList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/modlist");

      const button = page.locator('[data-testid="subscribe-list-button"]');
      await expect(button).toBeVisible({ timeout: 10000 });
      await button.click();

      await page.locator('[data-testid="menu-action-list-block"]').click();
      await page.locator('[data-testid="modal-confirm-button"]').click();

      await expect(button).toHaveAttribute("data-teststate", "blocked", {
        timeout: 10000,
      });
    });

    test("should unmute a moderation list when already muted", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupModList(mockServer, { viewer: { muted: true } });
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/modlist");

      const button = page.locator('[data-testid="subscribe-list-button"]');
      await expect(button).toHaveAttribute("data-teststate", "muted", {
        timeout: 10000,
      });
      await button.click();

      await expect(button).toHaveAttribute("data-teststate", "not-subscribed", {
        timeout: 10000,
      });
    });

    test("should unblock a moderation list when already blocked", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupModList(mockServer, {
        viewer: {
          blocked: "at://did:plc:test/app.bsky.graph.listblock/abc",
        },
      });
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/modlist");

      const button = page.locator('[data-testid="subscribe-list-button"]');
      await expect(button).toHaveAttribute("data-teststate", "blocked", {
        timeout: 10000,
      });
      await button.click();

      await expect(button).toHaveAttribute("data-teststate", "not-subscribed", {
        timeout: 10000,
      });
    });

    test("should not show follow buttons on moderation list members", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupModList(mockServer);
      const member = createProfile({
        did: "did:plc:modmember1",
        handle: "modmember.bsky.social",
        displayName: "Mod Member",
      });
      mockServer.addListMembers(MOD_LIST_URI, [member]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/modlist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".profile-list-item")).toHaveCount(1, {
        timeout: 10000,
      });
      await expect(view.locator('[data-testid="follow-button"]')).toHaveCount(
        0,
      );
    });

    test("should show Subscribe button on the user's own moderation list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const list = createList({
        uri: "at://did:plc:testuser123/app.bsky.graph.list/mine",
        name: "My ModList",
        creatorHandle: "testuser.bsky.social",
        purpose: "app.bsky.graph.defs#modlist",
      });
      mockServer.addLists([list]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/mine");

      await expect(
        page.locator('[data-testid="subscribe-list-button"]'),
      ).toBeVisible({ timeout: 10000 });
    });
  });

  test.describe("Edit list details", () => {
    const OWN_LIST_URI = "at://did:plc:testuser123/app.bsky.graph.list/ownlist";

    function setupOwnList(mockServer, { description } = {}) {
      const list = createList({
        uri: OWN_LIST_URI,
        name: "My Own List",
        creatorHandle: "testuser.bsky.social",
      });
      if (description !== undefined) {
        list.description = description;
      }
      mockServer.addLists([list]);
      return list;
    }

    test("should not show the Edit menu item on another user's list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/mylist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".context-menu-button")).toBeVisible({
        timeout: 10000,
      });
      await view.locator(".context-menu-button").click();
      await expect(
        view.locator('[data-testid="menu-action-list-copy-link"]'),
      ).toBeVisible();
      await expect(
        view.locator('[data-testid="menu-action-list-edit"]'),
      ).toHaveCount(0);
    });

    test("should show the Edit menu item on the current user's list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".context-menu-button")).toBeVisible({
        timeout: 10000,
      });
      await view.locator(".context-menu-button").click();
      await expect(
        view.locator('[data-testid="menu-action-list-edit"]'),
      ).toBeVisible();
    });

    test("should edit list name and description and update the view", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer, { description: "Original description" });
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      await expect(
        view.locator('[data-testid="list-detail-name"]'),
      ).toContainText("My Own List", { timeout: 10000 });

      await view.locator(".context-menu-button").click();
      await view.locator('[data-testid="menu-action-list-edit"]').click();

      const dialog = page.locator("edit-list-details-dialog");
      await expect(
        dialog.locator('[data-testid="edit-list-details-name"]'),
      ).toBeVisible({ timeout: 10000 });

      await dialog
        .locator('[data-testid="edit-list-details-name"]')
        .fill("Renamed List");
      await dialog
        .locator('[data-testid="edit-list-details-description"]')
        .fill("Updated description");

      await dialog
        .locator('[data-testid="edit-list-details-save-button"]')
        .click();

      await expect(page.locator('[data-testid="toast"]')).toBeVisible();
      await expect(
        view.locator('[data-testid="list-detail-name"]'),
      ).toContainText("Renamed List", { timeout: 10000 });
      await expect(
        view.locator('[data-testid="list-detail-description"]'),
      ).toContainText("Updated description");
    });

    test("updates the description in place when only the description is edited", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer, { description: "Original description" });
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      const descriptionEl = view.locator(
        '[data-testid="list-detail-description"]',
      );
      await expect(descriptionEl).toHaveText("Original description", {
        timeout: 10000,
      });

      await view.locator(".context-menu-button").click();
      await view.locator('[data-testid="menu-action-list-edit"]').click();

      const dialog = page.locator("edit-list-details-dialog");
      const descriptionInput = dialog.locator(
        '[data-testid="edit-list-details-description"]',
      );
      await expect(descriptionInput).toHaveValue("Original description", {
        timeout: 10000,
      });

      await descriptionInput.fill("Brand new description");
      await dialog
        .locator('[data-testid="edit-list-details-save-button"]')
        .click();

      // The dialog closes and the on-page description reflects the edit.
      await expect(dialog).toHaveCount(0, { timeout: 10000 });
      await expect(descriptionEl).toHaveText("Brand new description", {
        timeout: 10000,
      });
      await expect(descriptionEl).not.toContainText("Original description");
    });

    test("updates the on-page avatar when a new avatar is uploaded", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      const avatarImg = view.locator(".list-detail-avatar");
      await expect(avatarImg).toHaveAttribute("src", LIST_AVATAR_FALLBACK_URL, {
        timeout: 10000,
      });

      await view.locator(".context-menu-button").click();
      await view.locator('[data-testid="menu-action-list-edit"]').click();

      const dialog = page.locator("edit-list-details-dialog");
      await expect(
        dialog.locator('[data-testid="edit-list-details-name"]'),
      ).toBeVisible({ timeout: 10000 });

      // Upload a tiny in-memory PNG via the hidden file input, then apply
      // the crop and save.
      await dialog.locator("input.edit-list-details-file-input").setInputFiles({
        name: "avatar.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        ),
      });

      await expect(dialog.locator("image-cropper")).toBeVisible({
        timeout: 10000,
      });
      await dialog
        .locator('[data-testid="edit-list-details-crop-apply-button"]')
        .click();
      await dialog
        .locator('[data-testid="edit-list-details-save-button"]')
        .click();

      // After save the dialog closes and the on-page avatar is a CDN URL
      // constructed from the returned blob ref + list-owner DID.
      await expect(dialog).toHaveCount(0, { timeout: 10000 });
      await expect(avatarImg).toHaveAttribute(
        "src",
        /^https:\/\/cdn\.bsky\.app\/img\/avatar_thumbnail\/plain\/did:plc:testuser123\/bafkreimockblob[a-j]+@jpeg$/,
        { timeout: 10000 },
      );
    });

    test("should not show the Delete menu item on another user's list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/mylist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".context-menu-button")).toBeVisible({
        timeout: 10000,
      });
      await view.locator(".context-menu-button").click();
      await expect(
        view.locator('[data-testid="menu-action-list-copy-link"]'),
      ).toBeVisible();
      await expect(
        view.locator('[data-testid="menu-action-list-delete"]'),
      ).toHaveCount(0);
    });

    test("should show the Delete menu item on the current user's list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".context-menu-button")).toBeVisible({
        timeout: 10000,
      });
      await view.locator(".context-menu-button").click();
      await expect(
        view.locator('[data-testid="menu-action-list-delete"]'),
      ).toBeVisible();
    });

    test("cancelling the delete confirmation keeps the list on the page", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      await view.locator(".context-menu-button").click();
      await view.locator('[data-testid="menu-action-list-delete"]').click();

      await expect(page.locator('[data-testid="confirm-modal"]')).toBeVisible({
        timeout: 10000,
      });
      await page.locator('[data-testid="modal-cancel-button"]').click();

      await expect(page).toHaveURL(
        /\/profile\/testuser\.bsky\.social\/lists\/ownlist/,
      );
      await expect(
        view.locator('[data-testid="list-detail-name"]'),
      ).toContainText("My Own List");
    });

    test("confirming the delete removes the list and navigates away", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      await expect(
        view.locator('[data-testid="list-detail-name"]'),
      ).toContainText("My Own List", { timeout: 10000 });

      await view.locator(".context-menu-button").click();
      await view.locator('[data-testid="menu-action-list-delete"]').click();

      await expect(page.locator('[data-testid="confirm-modal"]')).toBeVisible({
        timeout: 10000,
      });
      await page.locator('[data-testid="modal-confirm-button"]').click();

      await expect(page).not.toHaveURL(
        /\/profile\/testuser\.bsky\.social\/lists\/ownlist/,
        { timeout: 10000 },
      );
      await expect(page.locator('[data-testid="toast"]')).toBeVisible();

      const applyWritesCalls = mockServer.applyWritesCalls;
      const flat = applyWritesCalls.flat();
      const listDeletes = flat.filter(
        (write) =>
          write.$type === "com.atproto.repo.applyWrites#delete" &&
          write.collection === "app.bsky.graph.list" &&
          write.rkey === "ownlist",
      );
      expect(listDeletes.length).toBe(1);
    });

    test("save button is disabled until a field changes and re-disabled when name is empty", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupOwnList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/testuser.bsky.social/lists/ownlist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".context-menu-button")).toBeVisible({
        timeout: 10000,
      });
      await view.locator(".context-menu-button").click();
      await view.locator('[data-testid="menu-action-list-edit"]').click();

      const dialog = page.locator("edit-list-details-dialog");
      const saveButton = dialog.locator(
        '[data-testid="edit-list-details-save-button"]',
      );
      await expect(saveButton).toBeDisabled({ timeout: 10000 });

      await dialog
        .locator('[data-testid="edit-list-details-name"]')
        .fill("Changed");
      await expect(saveButton).toBeEnabled();

      await dialog.locator('[data-testid="edit-list-details-name"]').fill("");
      await expect(saveButton).toBeDisabled();
    });
  });

  test("should show not-found state when the handle can't be resolved", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/nonexistent.example.com/lists/mylist");

    const errorState = page.locator('[data-testid="account-not-found"]');
    await expect(errorState).toBeVisible({ timeout: 10000 });
    await expect(errorState).toContainText("@nonexistent.example.com");
    await expect(
      errorState.locator('[data-testid="go-home-link"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="list-detail-loading"]'),
    ).toHaveCount(0);
  });

  test("should offer Go back when the unresolvable handle is reached in-app", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");
    await expect(
      page.locator('[data-testid="list-detail-name"]'),
    ).toContainText("My Curated List", { timeout: 10000 });

    await page.evaluate(() =>
      window.router.go("/profile/nonexistent.example.com/lists/mylist"),
    );

    const errorState = page.locator('[data-testid="account-not-found"]');
    await expect(errorState).toBeVisible({ timeout: 10000 });
    await errorState.locator('[data-testid="go-back-button"]').click();
    await expect(
      page.locator('[data-testid="list-detail-name"]'),
    ).toContainText("My Curated List");
  });

  test.describe("Logged-out behavior", () => {
    test("should render the list without pin or follow buttons when not authenticated", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupList(mockServer);
      const member = createProfile({
        did: "did:plc:member1",
        handle: "member1.bsky.social",
        displayName: "Member One",
      });
      mockServer.addListMembers(LIST_URI, [member]);
      await mockServer.setup(page);

      await page.goto("/profile/creator1.bsky.social/lists/mylist");

      const view = page.locator("#list-detail-view");
      await expect(
        view.locator('[data-testid="list-detail-name"]'),
      ).toContainText("My Curated List", { timeout: 10000 });
      await expect(view.locator('[data-testid="pin-list-button"]')).toHaveCount(
        0,
      );

      await view.locator('[data-testid="tab-people"]').click();
      await expect(
        view.locator('[data-testid="list-tab-content"]'),
      ).toHaveAttribute("data-teststate", "people");
      const memberRow = view
        .locator(".profile-list-item")
        .filter({ hasText: "member1.bsky.social" });
      await expect(memberRow).toBeVisible();
      await expect(
        memberRow.locator('[data-testid="follow-button"]'),
      ).toHaveCount(0);
    });
  });

  test.describe("Reference lists", () => {
    const REFERENCE_LIST_URI =
      "at://did:plc:creator1/app.bsky.graph.list/reflist";

    function setupReferenceList(mockServer, { withStarterPack = true } = {}) {
      const referenceList = createList({
        uri: REFERENCE_LIST_URI,
        name: "Pack List",
        creatorHandle: "creator1.bsky.social",
        purpose: "app.bsky.graph.defs#referencelist",
      });
      mockServer.addLists([referenceList]);
      mockServer.addListMembers(REFERENCE_LIST_URI, [
        createProfile({
          did: "did:plc:member1",
          handle: "member1.bsky.social",
          displayName: "Member One",
        }),
      ]);
      if (withStarterPack) {
        mockServer.addStarterPacks([
          createStarterPack({
            uri: "at://did:plc:creator1/app.bsky.graph.starterpack/coolpack",
            name: "Cool Pack",
            creatorHandle: "creator1.bsky.social",
            list: referenceList,
          }),
        ]);
      }
      return referenceList;
    }

    test("should render as a starter pack member list linking to its pack", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupReferenceList(mockServer);
      await mockServer.setup(page);
      const mockConstellation = new MockConstellation();
      mockConstellation.setBacklinks(REFERENCE_LIST_URI, [
        {
          did: "did:plc:creator1",
          collection: "app.bsky.graph.starterpack",
          rkey: "coolpack",
        },
      ]);
      await mockConstellation.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/reflist");

      const view = page.locator("#list-detail-view");
      await expect(
        view.locator('[data-testid="list-detail-creator"]'),
      ).toContainText("by @creator1.bsky.social", { timeout: 10000 });
      await expect(
        view.locator('[data-testid="list-detail-starter-pack-link"]'),
      ).toHaveAttribute(
        "href",
        "/profile/creator1.bsky.social/starter-pack/coolpack",
      );
      await expect(view.locator('[data-testid="tab-posts"]')).toHaveCount(0);
      await expect(view.locator('[data-testid="pin-list-button"]')).toHaveCount(
        0,
      );
      await expect(
        view.locator('[data-testid="subscribe-list-button"]'),
      ).toHaveCount(0);
      const rows = view.locator(".profile-list-item");
      await expect(rows).toHaveCount(1);
      await expect(rows.locator('[data-testid="follow-button"]')).toHaveCount(
        1,
      );
    });

    test("should show a plain label when no starter pack references the list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupReferenceList(mockServer, { withStarterPack: false });
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/reflist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".profile-list-item")).toHaveCount(1, {
        timeout: 10000,
      });
      await expect(
        view.locator('[data-testid="list-detail-starter-pack-link"]'),
      ).toHaveCount(0);
    });

    test("should offer opt-out only on another user's reference list", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      setupReferenceList(mockServer);
      const curateList = setupList(mockServer);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/profile/creator1.bsky.social/lists/reflist");

      const view = page.locator("#list-detail-view");
      await expect(view.locator(".context-menu-button")).toBeVisible({
        timeout: 10000,
      });
      await view.locator(".context-menu-button").click();
      await expect(
        view.locator('[data-testid="menu-action-list-opt-out"]'),
      ).toHaveAttribute("data-teststate", "opted-in");
      await page.keyboard.press("Escape");

      await page.goto(`/profile/creator1.bsky.social/lists/mylist`);
      await expect(
        view.locator('[data-testid="list-detail-name"]'),
      ).toContainText(curateList.name, { timeout: 10000 });
      await view.locator(".context-menu-button").click();
      await expect(
        view.locator('[data-testid="menu-action-list-copy-link"]'),
      ).toBeVisible();
      await expect(
        view.locator('[data-testid="menu-action-list-opt-out"]'),
      ).toHaveCount(0);
    });
  });

  test("should restore each tab's scroll position once the tab bar is stuck", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    mockServer.addListFeedItems(
      LIST_URI,
      Array.from({ length: 30 }, (_, index) =>
        createPost({
          uri: `at://did:plc:author${index + 1}/app.bsky.feed.post/p${index + 1}`,
          text: `List post #${index + 1}.`,
          authorHandle: `author${index + 1}.bsky.social`,
          authorDisplayName: `Author ${index + 1}`,
        }),
      ),
    );
    mockServer.addListMembers(
      LIST_URI,
      Array.from({ length: 30 }, (_, index) =>
        createProfile({
          did: `did:plc:member${index + 1}`,
          handle: `member${index + 1}.bsky.social`,
          displayName: `Member #${index + 1}.`,
        }),
      ),
    );
    await mockServer.setup(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    const activePanel = view.locator(".feed-container:not([hidden])");
    const tabBar = view.locator(".list-detail-tab-bar");
    const getScrollY = () => page.evaluate(() => window.scrollY);
    await expect(activePanel.locator('[data-testid="feed-item"]')).toHaveCount(
      30,
      { timeout: 10000 },
    );

    await activePanel
      .locator('[data-testid="feed-item"]')
      .filter({ hasText: "List post #20." })
      .scrollIntoViewIfNeeded();
    const postsScrollY = await getScrollY();

    // An unvisited tab opens with the tab bar stuck at the top
    await view.locator('[data-testid="tab-people"]').click();
    await expect(activePanel).toContainText("Member #1.");
    await expect
      .poll(async () => (await tabBar.boundingBox()).y)
      .toBeCloseTo(0, 0);
    expect(await getScrollY()).toBeLessThan(postsScrollY);

    await activePanel.getByText("Member #25.").scrollIntoViewIfNeeded();
    const peopleScrollY = await getScrollY();

    await view.locator('[data-testid="tab-posts"]').click();
    await expect.poll(getScrollY).toBe(postsScrollY);

    await view.locator('[data-testid="tab-people"]').click();
    await expect.poll(getScrollY).toBe(peopleScrollY);
  });

  test("should reload posts and members when pulled to refresh", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    setupList(mockServer);
    const post1 = createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/p1",
      text: "List post one",
    });
    const post2 = createPost({
      uri: "at://did:plc:author2/app.bsky.feed.post/p2",
      text: "List post two",
    });
    const member1 = createProfile({
      did: "did:plc:member1",
      handle: "member1.bsky.social",
    });
    const member2 = createProfile({
      did: "did:plc:member2",
      handle: "member2.bsky.social",
    });
    mockServer.addListFeedItems(LIST_URI, [post1]);
    mockServer.addListMembers(LIST_URI, [member1]);
    await mockServer.setup(page);
    await enableStandaloneMode(page);

    await login(page);
    await page.goto("/profile/creator1.bsky.social/lists/mylist");

    const view = page.locator("#list-detail-view");
    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(1, {
      timeout: 10000,
    });

    mockServer.addListFeedItems(LIST_URI, [post2, post1]);
    mockServer.addListMembers(LIST_URI, [member1, member2]);
    await pullToRefresh(view);

    await expect(view.locator('[data-testid="feed-item"]')).toHaveCount(2);
    await view.locator('[data-testid="tab-people"]').click();
    await expect(view.locator(".profile-list-item")).toHaveCount(2);
  });
});
