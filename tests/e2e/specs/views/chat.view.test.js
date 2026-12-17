import { test, expect } from "../../base.js";
import { login, enableStandaloneMode, pullToRefresh } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import {
  createConvo,
  createGroupConvo,
  createLiveStatusView,
  createMessage,
  createProfile,
  createSystemMessage,
} from "../../../shared/factories.js";

test.describe("Chat view", () => {
  test("should display Chats header and conversation list", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const otherMember = createProfile({
      did: "did:plc:alice1",
      handle: "alice.bsky.social",
      displayName: "Alice",
    });
    const lastMessage = createMessage({
      id: "msg-1",
      text: "Hey, how are you?",
      senderDid: otherMember.did,
      sentAt: "2025-01-15T12:00:00.000Z",
    });
    const convo = createConvo({
      id: "convo-1",
      otherMember,
      lastMessage,
    });
    mockServer.addConvos([convo]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(chatView.locator('[data-testid="header-title"]')).toBeVisible({
      timeout: 10000,
    });

    await expect(chatView.locator(".convo-item")).toHaveCount(1, {
      timeout: 10000,
    });
    await expect(chatView.locator(".convo-name")).toContainText("Alice");
    await expect(chatView.locator(".convo-handle")).toContainText(
      "@alice.bsky.social",
    );
    await expect(chatView.locator(".convo-preview")).toContainText(
      "Hey, how are you?",
    );
  });

  test("should show verification and automated account badges on convo names", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const alice = createProfile({
      did: "did:plc:alice1",
      handle: "alice.bsky.social",
      displayName: "Alice",
    });
    const bot = createProfile({
      did: "did:plc:bot1",
      handle: "bot.bsky.social",
      displayName: "Bot",
      labels: [{ val: "bot" }],
      verification: {
        verifiedStatus: "valid",
        trustedVerifierStatus: "none",
      },
    });
    mockServer.addConvos([
      createConvo({
        id: "convo-1",
        otherMember: alice,
        lastMessage: createMessage({
          id: "msg-1",
          text: "Hi",
          senderDid: alice.did,
          sentAt: "2025-01-15T12:00:00.000Z",
        }),
      }),
      createConvo({
        id: "convo-2",
        otherMember: bot,
        lastMessage: createMessage({
          id: "msg-2",
          text: "Beep",
          senderDid: bot.did,
          sentAt: "2025-01-15T11:00:00.000Z",
        }),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    const names = chatView.locator(".convo-name");
    await expect(names).toHaveCount(2, { timeout: 10000 });
    for (const testid of ["verification-badge", "automated-account-badge"]) {
      await expect(
        names.nth(0).locator(`[data-testid="${testid}"]`),
      ).toHaveCount(0);
      await expect(
        names.nth(1).locator(`[data-testid="${testid}"]`),
      ).toBeVisible();
    }
  });

  test("should display multiple conversations", async ({ page }) => {
    const mockServer = new MockServer();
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
    const convo1 = createConvo({
      id: "convo-1",
      otherMember: alice,
      lastMessage: createMessage({
        id: "msg-1",
        text: "Hello from Alice",
        senderDid: alice.did,
      }),
    });
    const convo2 = createConvo({
      id: "convo-2",
      otherMember: bob,
      lastMessage: createMessage({
        id: "msg-2",
        text: "Hello from Bob",
        senderDid: bob.did,
      }),
    });
    mockServer.addConvos([convo1, convo2]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(chatView.locator(".convo-item")).toHaveCount(2, {
      timeout: 10000,
    });
    await expect(chatView).toContainText("Alice");
    await expect(chatView).toContainText("Bob");
  });

  test("should navigate to conversation detail when clicking a conversation", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const alice = createProfile({
      did: "did:plc:alice1",
      handle: "alice.bsky.social",
      displayName: "Alice",
    });
    const convo = createConvo({
      id: "convo-1",
      otherMember: alice,
      lastMessage: createMessage({
        id: "msg-1",
        text: "Hey, how are you?",
        senderDid: alice.did,
      }),
    });
    mockServer.addConvos([convo]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(chatView.locator(".convo-item")).toHaveCount(1, {
      timeout: 10000,
    });

    await chatView.locator(".convo-item").first().click();

    const chatDetailView = page.locator("#chat-detail-view");
    await expect(
      chatDetailView.locator('[data-testid="header-title"]'),
    ).toContainText("Alice", { timeout: 10000 });
  });

  test("should navigate to chat requests when clicking the header inbox button", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    const inboxButton = chatView.locator('[data-testid="inbox-button"]');
    await expect(inboxButton).toBeVisible({ timeout: 10000 });
    await expect(inboxButton).toHaveAttribute("data-teststate", "read");
    await expect(inboxButton.locator('[data-testid="unread-dot"]')).toHaveCount(
      0,
    );

    await inboxButton.click();

    const requestsView = page.locator("#chat-requests-view");
    await expect(
      requestsView.locator('[data-testid="header-title"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should show an unread dot on the inbox button when unread requests exist", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createProfile({
      did: "did:plc:requester1",
      handle: "requester.bsky.social",
      displayName: "Requester",
    });
    const requestConvo = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      unreadCount: 1,
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hi there!",
        senderDid: requester.did,
      }),
    });
    mockServer.addConvos([requestConvo]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    const inboxButton = chatView.locator('[data-testid="inbox-button"]');
    await expect(inboxButton).toBeVisible({ timeout: 10000 });
    await expect(inboxButton).toHaveAttribute("data-teststate", "unread", {
      timeout: 10000,
    });
    await expect(
      inboxButton.locator('[data-testid="unread-dot"]'),
    ).toBeVisible();
  });

  test("should keep request conversations out of the main list", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createProfile({
      did: "did:plc:requester1",
      handle: "requester.bsky.social",
      displayName: "Requester",
    });
    const requestConvo = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hi there!",
        senderDid: requester.did,
      }),
    });
    mockServer.addConvos([requestConvo]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(chatView.locator('[data-testid="empty-state"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(chatView.locator(".convo-item")).toHaveCount(0);
  });

  test.describe("Group conversations", () => {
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

    test("should display a group conversation with name, avatar stack, and sender-prefixed preview", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const groupConvo = createGroupConvo({
        id: "group-1",
        name: "Book Club",
        otherMembers: [alice, bob],
        lastMessage: createMessage({
          id: "msg-1",
          text: "Chapter 3 tonight?",
          senderDid: alice.did,
        }),
      });
      mockServer.addConvos([groupConvo]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/messages");

      const chatView = page.locator("#chat-view");
      const groupItem = chatView.locator('[data-testid="convo-item-group"]');
      await expect(groupItem).toHaveCount(1, { timeout: 10000 });
      await expect(groupItem.locator(".convo-name")).toContainText("Book Club");
      await expect(
        groupItem.locator('[data-testid="avatar-group"]'),
      ).toBeVisible();
      await expect(groupItem.locator(".convo-preview")).toContainText(
        "Alice: Chapter 3 tonight?",
      );
      await expect(groupItem.locator(".convo-handle")).toHaveText("");
    });

    test("should stack at most four member avatars", async ({ page }) => {
      const mockServer = new MockServer();
      const carol = createProfile({
        did: "did:plc:carol1",
        handle: "carol.bsky.social",
        displayName: "Carol",
      });
      const dave = createProfile({
        did: "did:plc:dave1",
        handle: "dave.bsky.social",
        displayName: "Dave",
      });
      const eve = createProfile({
        did: "did:plc:eve1",
        handle: "eve.bsky.social",
        displayName: "Eve",
      });
      const groupConvo = createGroupConvo({
        id: "group-1",
        name: "Book Club",
        otherMembers: [alice, bob, carol, dave, eve],
        lastMessage: createMessage({
          id: "msg-1",
          text: "Hello",
          senderDid: alice.did,
        }),
      });
      mockServer.addConvos([groupConvo]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/messages");

      const stack = page.locator('[data-testid="avatar-group"]');
      await expect(stack).toBeVisible({ timeout: 10000 });
      await expect(stack.locator(".avatar-group-item")).toHaveCount(4);
    });

    test("should display direct and group conversations together", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const directConvo = createConvo({
        id: "convo-1",
        otherMember: alice,
        lastMessage: createMessage({
          id: "msg-1",
          text: "Hello from Alice",
          senderDid: alice.did,
        }),
      });
      const groupConvo = createGroupConvo({
        id: "group-1",
        name: "Book Club",
        otherMembers: [alice, bob],
        lastMessage: createMessage({
          id: "msg-2",
          text: "Hello group",
          senderDid: bob.did,
        }),
      });
      mockServer.addConvos([directConvo, groupConvo]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/messages");

      const chatView = page.locator("#chat-view");
      await expect(
        chatView.locator('[data-testid="convo-item-direct"]'),
      ).toHaveCount(1, { timeout: 10000 });
      await expect(
        chatView.locator('[data-testid="convo-item-group"]'),
      ).toHaveCount(1);
    });

    test("should display a system message preview with the member's name", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const groupConvo = createGroupConvo({
        id: "group-1",
        name: "Book Club",
        otherMembers: [alice, bob],
        lastMessage: createSystemMessage({
          id: "sys-1",
          dataType: "systemMessageDataMemberLeave",
          data: { member: { did: bob.did } },
        }),
      });
      mockServer.addConvos([groupConvo]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/messages");

      const chatView = page.locator("#chat-view");
      const groupItem = chatView.locator('[data-testid="convo-item-group"]');
      await expect(groupItem).toHaveCount(1, { timeout: 10000 });
      await expect(groupItem.locator(".convo-preview")).toContainText(
        "Bob left the group",
      );
    });

    test("should fall back to anonymous system message previews for unknown members", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      const groupConvo = createGroupConvo({
        id: "group-1",
        name: "Book Club",
        otherMembers: [alice, bob],
        lastMessage: createSystemMessage({
          id: "sys-1",
          dataType: "systemMessageDataMemberLeave",
          data: { member: { did: "did:plc:stranger1" } },
        }),
      });
      mockServer.addConvos([groupConvo]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/messages");

      const chatView = page.locator("#chat-view");
      const groupItem = chatView.locator('[data-testid="convo-item-group"]');
      await expect(groupItem).toHaveCount(1, { timeout: 10000 });
      await expect(groupItem.locator(".convo-preview")).toContainText(
        "Someone left the group",
      );
    });

    test("should keep group invites out of the main list", async ({ page }) => {
      const mockServer = new MockServer();
      const groupInvite = createGroupConvo({
        id: "group-req-1",
        name: "Book Club",
        otherMembers: [alice, bob],
        status: "request",
        lastMessage: createMessage({
          id: "msg-1",
          text: "Welcome!",
          senderDid: alice.did,
        }),
      });
      mockServer.addConvos([groupInvite]);
      await mockServer.setup(page);

      await login(page);
      await page.goto("/messages");

      // The invite is still a request, so the main list stays empty
      const chatView = page.locator("#chat-view");
      await expect(chatView.locator('[data-testid="empty-state"]')).toBeVisible(
        {
          timeout: 10000,
        },
      );
    });
  });

  test("should display empty state when there are no conversations", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(chatView.locator('[data-testid="header-title"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(chatView.locator('[data-testid="empty-state"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(chatView.locator(".convo-item")).toHaveCount(0);
  });

  test("should open the new chat dialog from the header button", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    const newChatButton = chatView.locator('[data-testid="new-chat-button"]');
    await expect(newChatButton).toBeVisible({ timeout: 10000 });
    await newChatButton.click();

    const dialog = page.locator('[data-testid="new-chat-dialog"]');
    await expect(dialog).toBeVisible({ timeout: 10000 });
    await expect(
      dialog.locator('[data-testid="new-chat-search-input"]'),
    ).toBeVisible();
    await expect(dialog.locator('[data-testid="empty-state"]')).toBeVisible();

    await dialog.locator('[data-testid="new-chat-dialog-close"]').click();
    await expect(dialog).not.toBeVisible();
  });

  test("should open the post composer from the sidebar compose button", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const composeButton = page.locator(
      '[data-testid="sidebar-compose-button"]',
    );
    await expect(composeButton).toBeVisible({ timeout: 10000 });
    await composeButton.click();

    await expect(page.locator("post-composer .post-composer")).toBeVisible({
      timeout: 10000,
    });
  });

  test("should show a FAB instead of the header button on mobile viewports", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(chatView.locator('[data-testid="header-title"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(
      chatView.locator('[data-testid="new-chat-button"]'),
    ).toBeHidden();

    const fab = chatView.locator('[data-testid="new-chat-fab"]');
    await expect(fab).toBeVisible();
    await fab.click();

    await expect(page.locator('[data-testid="new-chat-dialog"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should hide the FAB on desktop viewports", async ({ page }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(
      chatView.locator('[data-testid="new-chat-button"]'),
    ).toBeVisible({ timeout: 10000 });
    await expect(chatView.locator('[data-testid="new-chat-fab"]')).toBeHidden();
  });

  test("should open the new chat dialog from the empty state button", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    const emptyStateButton = chatView.locator(
      '[data-testid="new-chat-button-empty-state"]',
    );
    await expect(emptyStateButton).toBeVisible({ timeout: 10000 });
    await emptyStateButton.click();

    await expect(page.locator('[data-testid="new-chat-dialog"]')).toBeVisible({
      timeout: 10000,
    });
  });

  test("should display error state when conversations fail to load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.failListConvos();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(
      chatView.locator('[data-testid="convo-list-error"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should keep the conversation list and show a toast when a refresh fails", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addConvos([
      createConvo({
        id: "convo-1",
        otherMember: createProfile({ did: "did:plc:alice1" }),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    await expect(chatView.locator(".convo-item")).toHaveCount(1, {
      timeout: 10000,
    });

    mockServer.failListConvos();
    await page.locator('[data-testid="sidebar-nav-chat"]').click();

    await expect(page.locator('[data-testid="toast"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(chatView.locator(".convo-item")).toHaveCount(1);
    await expect(
      chatView.locator('[data-testid="convo-list-error"]'),
    ).toHaveCount(0);
  });

  test("should show an inline retry when loading more conversations fails", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addConvos(
      Array.from({ length: 35 }, (_, i) =>
        createConvo({
          id: `convo-${i}`,
          otherMember: createProfile({ did: `did:plc:member${i}` }),
        }),
      ),
    );
    mockServer.failListConvos({ onlyWithCursor: true });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    const loadMoreError = chatView.locator(
      '[data-testid="convo-list-load-more-error"]',
    );
    await loadMoreError.scrollIntoViewIfNeeded({ timeout: 10000 });
    await expect(loadMoreError).toBeVisible();
    await expect(chatView.locator(".convo-item")).toHaveCount(30);

    mockServer.clearListConvosFailure();
    await loadMoreError.locator(".try-again-button").click();

    await expect(chatView.locator(".convo-item")).toHaveCount(35, {
      timeout: 10000,
    });
    await expect(loadMoreError).toHaveCount(0);
  });

  test("should not show the header spinner while loading more conversations", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addConvos(
      Array.from({ length: 35 }, (_, i) =>
        createConvo({
          id: `convo-${i}`,
          otherMember: createProfile({ did: `did:plc:member${i}` }),
        }),
      ),
    );
    const releasePages = mockServer.holdListConvos({ onlyWithCursor: true });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages");

    const chatView = page.locator("#chat-view");
    const feedLoadingIndicator = chatView.locator(
      '[data-testid="feed-loading-indicator"]',
    );
    const pageRequest = page.waitForRequest((request) =>
      /listConvos.*[?&]cursor=\d/.test(request.url()),
    );
    await feedLoadingIndicator.scrollIntoViewIfNeeded({ timeout: 10000 });
    await pageRequest;
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(feedLoadingIndicator).toBeVisible();
    await expect(
      chatView.locator('[data-testid="loading-spinner"]'),
    ).toHaveCount(0);

    releasePages();
    await expect(chatView.locator(".convo-item")).toHaveCount(35, {
      timeout: 10000,
    });
  });

  test.describe("Live status", () => {
    function createLiveMember({ status } = {}) {
      return createProfile({
        did: "did:plc:liveuser1",
        handle: "liveuser.bsky.social",
        displayName: "Live User",
        ...(status ? { status } : {}),
      });
    }

    async function seedProfileAndGoto(page, did, path) {
      await page.goto(`/profile/${did}`);
      await expect(page.locator('[data-testid="profile-name"]')).toBeVisible({
        timeout: 10000,
      });
      await page.evaluate((target) => window.router.load(target), path);
    }

    test("shows the live ring and badge on the convo row for a live participant", async ({
      page,
    }) => {
      const liveStatus = createLiveStatusView({
        did: "did:plc:liveuser1",
        url: "https://www.twitch.tv/liveuser",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });
      const liveMember = createLiveMember({ status: liveStatus });
      const mockServer = new MockServer();
      mockServer.addProfile(liveMember);
      mockServer.addConvos([
        createConvo({
          id: "convo-live-1",
          otherMember: liveMember,
          lastMessage: createMessage({
            id: "msg-1",
            text: "Hi",
            senderDid: liveMember.did,
          }),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await seedProfileAndGoto(page, liveMember.did, "/messages");

      const chatView = page.locator("#chat-view");
      const row = chatView.locator('[data-testid="convo-item-direct"]');
      await expect(row).toHaveCount(1, { timeout: 10000 });
      await expect(
        row.locator('[data-testid="avatar"] .avatar-live'),
      ).toBeVisible();
      await expect(row.locator('[data-testid="live-badge"]')).toBeVisible();
    });

    test("shows no live ring or badge on the convo row for an expired status", async ({
      page,
    }) => {
      const expiredStatus = createLiveStatusView({
        did: "did:plc:liveuser1",
        url: "https://www.twitch.tv/liveuser",
        expiresAt: "2025-01-15T13:00:00.000Z",
      });
      const expiredMember = createLiveMember({ status: expiredStatus });
      const mockServer = new MockServer();
      mockServer.addProfile(expiredMember);
      mockServer.addConvos([
        createConvo({
          id: "convo-expired-1",
          otherMember: expiredMember,
          lastMessage: createMessage({
            id: "msg-1",
            text: "Hi",
            senderDid: expiredMember.did,
          }),
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await seedProfileAndGoto(page, expiredMember.did, "/messages");

      const chatView = page.locator("#chat-view");
      const row = chatView.locator('[data-testid="convo-item-direct"]');
      await expect(row).toHaveCount(1, { timeout: 10000 });
      await expect(
        row.locator('[data-testid="avatar"] .avatar-live'),
      ).toHaveCount(0);
      await expect(row.locator('[data-testid="live-badge"]')).toHaveCount(0);
    });

    test("shows the live ring and badge on the chat detail header for a live participant, and not on the pre-chat info panel", async ({
      page,
    }) => {
      const liveStatus = createLiveStatusView({
        did: "did:plc:liveuser1",
        url: "https://www.twitch.tv/liveuser",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      });
      const liveMember = createLiveMember({ status: liveStatus });
      const mockServer = new MockServer();
      mockServer.addProfile(liveMember);
      // No lastMessage so the empty state renders the info panel
      mockServer.addConvos([
        createConvo({
          id: "convo-live-1",
          otherMember: liveMember,
        }),
      ]);
      await mockServer.setup(page);

      await login(page);
      await seedProfileAndGoto(page, liveMember.did, "/messages/convo-live-1");

      const chatDetail = page.locator("#chat-detail-view");
      const header = chatDetail.locator('[data-testid="header"]');
      await expect(
        header.locator('[data-testid="header-title"]'),
      ).toContainText("Live User", { timeout: 10000 });
      await expect(
        header.locator('[data-testid="avatar"] .avatar-live'),
      ).toBeVisible();
      await expect(header.locator('[data-testid="live-badge"]')).toBeVisible();

      const infoPanel = chatDetail.locator('[data-testid="chat-info-panel"]');
      await expect(infoPanel).toBeVisible({ timeout: 10000 });
      await expect(
        infoPanel.locator('[data-testid="avatar"] .avatar-live'),
      ).toHaveCount(0);
      await expect(infoPanel.locator('[data-testid="live-badge"]')).toHaveCount(
        0,
      );
    });
  });

  test.describe("Logged-out behavior", () => {
    test("should redirect to /login when not authenticated", async ({
      page,
    }) => {
      const loggedOutMockServer = new MockServer();
      await loggedOutMockServer.setup(page);

      await page.goto("/messages");

      await expect(page).toHaveURL(/\/login(\?|$)/, { timeout: 10000 });
    });
  });

  test("should not show the header spinner when pulled to refresh", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addConvos([
      createConvo({
        id: "convo-1",
        otherMember: createProfile({ did: "did:plc:member1" }),
      }),
    ]);
    await mockServer.setup(page);
    await enableStandaloneMode(page);

    await login(page);
    await page.goto("/messages");

    const view = page.locator("#chat-view");
    await expect(view.locator(".convo-item")).toHaveCount(1, {
      timeout: 10000,
    });

    const releaseListConvos = mockServer.holdListConvos();
    const reloadRequest = page.waitForRequest((request) =>
      request.url().includes("listConvos"),
    );
    await pullToRefresh(view);
    await reloadRequest;
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );

    await expect(
      view.locator(".pull-to-refresh-indicator.is-refreshing"),
    ).toHaveCount(1);
    await expect(view.locator('[data-testid="loading-spinner"]')).toHaveCount(
      0,
    );

    releaseListConvos();
    await expect(
      view.locator(".pull-to-refresh-indicator.is-refreshing"),
    ).toHaveCount(0, { timeout: 10000 });
  });

  test("should reload conversations when pulled to refresh", async ({
    page,
  }) => {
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
    const mockServer = new MockServer();
    mockServer.addConvos([createConvo({ id: "convo-1", otherMember: alice })]);
    await mockServer.setup(page);
    await enableStandaloneMode(page);

    await login(page);
    await page.goto("/messages");

    const view = page.locator("#chat-view");
    await expect(view.locator(".convo-item")).toHaveCount(1, {
      timeout: 10000,
    });

    mockServer.addConvos([createConvo({ id: "convo-2", otherMember: bob })]);
    await pullToRefresh(view);

    await expect(view.locator(".convo-item")).toHaveCount(2);
  });
});
