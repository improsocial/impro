import { test, expect } from "../../base.js";
import { login, enableStandaloneMode, pullToRefresh } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import {
  createConvo,
  createGroupConvo,
  createMessage,
  createProfile,
  createSystemMessage,
} from "../../../shared/factories.js";

function createRequester() {
  return createProfile({
    did: "did:plc:requester1",
    handle: "requester.bsky.social",
    displayName: "Requester One",
  });
}

function createGroupInvite({ requester, lockStatus = "unlocked" }) {
  return createGroupConvo({
    id: "group-req-1",
    name: "Book Club",
    otherMembers: [requester],
    ownerDid: requester.did,
    status: "request",
    lockStatus,
    lastMessage: createSystemMessage({
      id: "sys-req-1",
      dataType: "systemMessageDataAddMember",
      data: { member: { did: "did:plc:testuser123" } },
    }),
  });
}

test.describe("Chat requests view", () => {
  test("should display group chat invites alongside direct requests", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    const directRequest = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hey, can we chat?",
        senderDid: requester.did,
      }),
    });
    const groupInvite = createGroupInvite({ requester });
    mockServer.addConvos([directRequest, groupInvite]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    await expect(requestsView.locator(".chat-request-item")).toHaveCount(2, {
      timeout: 10000,
    });

    const directItem = requestsView.locator(
      '[data-testid="request-item-direct"]',
    );
    await expect(directItem).toContainText("Requester One");

    const groupItem = requestsView.locator(
      '[data-testid="request-item-group"]',
    );
    await expect(groupItem.locator(".convo-name")).toContainText("Book Club");
    await expect(groupItem.locator(".convo-preview")).toContainText(
      "Test User was added to the group",
    );
    await expect(
      groupItem.locator('[data-testid="request-invited-by"]'),
    ).toContainText("Requester One added you");
    await expect(
      groupItem.locator(".chat-request-button.accept"),
    ).toBeVisible();
    await expect(
      groupItem.locator(".chat-request-button.reject"),
    ).toBeVisible();
  });

  test("should omit the inviter line when the group owner has left", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    const groupInvite = createGroupInvite({ requester });
    // No member carries the owner role once the owner has left
    groupInvite.members = groupInvite.members.map((member) => ({
      ...member,
      kind: { ...member.kind, role: "standard" },
    }));
    mockServer.addConvos([groupInvite]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    const groupItem = requestsView.locator(
      '[data-testid="request-item-group"]',
    );
    await expect(groupItem).toHaveCount(1, { timeout: 10000 });
    await expect(
      groupItem.locator('[data-testid="request-invited-by"]'),
    ).toHaveCount(0);
  });

  test("should navigate to the conversation when clicking the request header", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    const directRequest = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hey, can we chat?",
        senderDid: requester.did,
      }),
    });
    mockServer.addConvos([directRequest]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    const directItem = requestsView.locator(
      '[data-testid="request-item-direct"]',
    );
    await expect(directItem).toHaveCount(1, { timeout: 10000 });

    await directItem.locator(".chat-request-header").click();

    const chatDetailView = page.locator("#chat-detail-view");
    await expect(
      chatDetailView.locator('[data-testid="header-title"]'),
    ).toContainText("Requester One", { timeout: 10000 });
  });

  test("should accept a group invite and navigate to the group conversation", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    mockServer.addConvos([createGroupInvite({ requester })]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    const groupItem = requestsView.locator(
      '[data-testid="request-item-group"]',
    );
    await expect(groupItem).toHaveCount(1, { timeout: 10000 });

    await groupItem.locator(".chat-request-button.accept").click();

    const chatDetailView = page.locator("#chat-detail-view");
    await expect(
      chatDetailView.locator('[data-testid="header-title"]'),
    ).toContainText("Book Club", { timeout: 10000 });
    await expect(
      chatDetailView.locator('[data-testid="header-subtitle"]'),
    ).toContainText("2 members");
  });

  test("should reject a group invite and remove it from the list", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    mockServer.addConvos([createGroupInvite({ requester })]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    const groupItem = requestsView.locator(
      '[data-testid="request-item-group"]',
    );
    await expect(groupItem).toHaveCount(1, { timeout: 10000 });

    await groupItem.locator(".chat-request-button.reject").click();

    await expect(requestsView.locator(".chat-request-item")).toHaveCount(0, {
      timeout: 10000,
    });
    await expect(
      requestsView.locator('[data-testid="empty-state"]'),
    ).toBeVisible();
  });

  test("should not offer accept for a locked group invite", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    mockServer.addConvos([
      createGroupInvite({ requester, lockStatus: "locked" }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    const groupItem = requestsView.locator(
      '[data-testid="request-item-group"]',
    );
    await expect(groupItem).toHaveCount(1, { timeout: 10000 });
    await expect(groupItem.locator(".chat-request-button.accept")).toHaveCount(
      0,
    );
    await expect(
      groupItem.locator(".chat-request-button.reject"),
    ).toBeVisible();
  });

  test("should show verification and automated account badges on request names", async ({
    page,
  }) => {
    const mockServer = new MockServer();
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
        id: "convo-req-1",
        otherMember: bot,
        status: "request",
        lastMessage: createMessage({
          id: "msg-req-1",
          text: "Beep",
          senderDid: bot.did,
        }),
      }),
    ]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const name = page.locator("#chat-requests-view .convo-name");
    await expect(name).toContainText("Bot", { timeout: 10000 });
    await expect(
      name.locator('[data-testid="verification-badge"]'),
    ).toBeVisible();
    await expect(
      name.locator('[data-testid="automated-account-badge"]'),
    ).toBeVisible();
  });

  test("should display Chat requests header and request items", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createProfile({
      did: "did:plc:requester1",
      handle: "requester.bsky.social",
      displayName: "Requester One",
      viewer: {
        knownFollowers: {
          count: 2,
          followers: [
            createProfile({
              did: "did:plc:alice1",
              handle: "alice.bsky.social",
              displayName: "Alice",
            }),
          ],
        },
      },
    });
    const requestConvo = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hey, can we chat?",
        senderDid: requester.did,
      }),
    });
    mockServer.addConvos([requestConvo]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    await expect(
      requestsView.locator('[data-testid="header-title"]'),
    ).toBeVisible({ timeout: 10000 });

    await expect(requestsView.locator(".chat-request-item")).toHaveCount(1, {
      timeout: 10000,
    });
    await expect(requestsView).toContainText("Requester One");
    await expect(requestsView).toContainText("@requester.bsky.social");
    await expect(requestsView).toContainText("Hey, can we chat?");
    const followStatus = requestsView.locator(".chat-request-follow-status");
    await expect(
      followStatus.locator('[data-testid="known-followers-summary"]'),
    ).toContainText("Followed by Alice and 1 other");
    await expect(followStatus.locator(".known-followers-avatar")).toHaveCount(
      1,
    );

    // Should show accept and reject buttons
    await expect(
      requestsView.locator('[data-testid="chat-request-accept-button"]'),
    ).toBeVisible();
    await expect(
      requestsView.locator('[data-testid="chat-request-reject-button"]'),
    ).toBeVisible();
  });

  test("should accept a chat request and navigate to the conversation", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createProfile({
      did: "did:plc:requester1",
      handle: "requester.bsky.social",
      displayName: "Requester One",
    });
    const requestConvo = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hey, can we chat?",
        senderDid: requester.did,
      }),
    });
    mockServer.addConvos([requestConvo]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    await expect(requestsView.locator(".chat-request-item")).toHaveCount(1, {
      timeout: 10000,
    });

    await requestsView.locator(".chat-request-button.accept").click();

    // Should navigate to the chat detail view
    const chatDetailView = page.locator("#chat-detail-view");
    await expect(
      chatDetailView.locator('[data-testid="header-title"]'),
    ).toContainText("Requester One", { timeout: 10000 });
  });

  test("should reject a chat request and remove it from the list", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createProfile({
      did: "did:plc:requester1",
      handle: "requester.bsky.social",
      displayName: "Requester One",
    });
    const requestConvo = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hey, can we chat?",
        senderDid: requester.did,
      }),
    });
    mockServer.addConvos([requestConvo]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    await expect(requestsView.locator(".chat-request-item")).toHaveCount(1, {
      timeout: 10000,
    });

    await requestsView.locator(".chat-request-button.reject").click();

    // Request should be removed and empty state shown
    await expect(requestsView.locator(".chat-request-item")).toHaveCount(0, {
      timeout: 10000,
    });
    await expect(
      requestsView.locator('[data-testid="empty-state"]'),
    ).toBeVisible();
  });

  test("should show an old request buried past the first page of convos", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    // 30 accepted convos with recent activity fill the first listConvos page,
    // pushing the older request past it
    const acceptedConvos = Array.from({ length: 30 }, (_, index) =>
      createConvo({
        id: `convo-accepted-${index}`,
        otherMember: createProfile({
          did: `did:plc:friend${index}`,
          handle: `friend${index}.bsky.social`,
          displayName: `Friend ${index}`,
        }),
        status: "accepted",
        lastMessage: createMessage({
          id: `msg-accepted-${index}`,
          text: "Recent message",
          senderDid: `did:plc:friend${index}`,
          sentAt: "2025-01-15T12:00:00.000Z",
        }),
      }),
    );
    const oldRequest = createConvo({
      id: "convo-req-old",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-old",
        text: "Hello from a while ago",
        senderDid: requester.did,
        sentAt: "2024-06-01T12:00:00.000Z",
      }),
    });
    mockServer.addConvos([...acceptedConvos, oldRequest]);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    const directItem = requestsView.locator(
      '[data-testid="request-item-direct"]',
    );
    await expect(directItem).toHaveCount(1, { timeout: 10000 });
    await expect(directItem).toContainText("Hello from a while ago");
  });

  test("should load more requests when scrolling to the bottom", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    // More requests than one page (limit 30)
    const requestConvos = Array.from({ length: 35 }, (_, index) =>
      createConvo({
        id: `convo-req-${index}`,
        otherMember: createProfile({
          did: `did:plc:requester${index}`,
          handle: `requester${index}.bsky.social`,
          displayName: `Requester ${index}`,
        }),
        status: "request",
        lastMessage: createMessage({
          id: `msg-req-${index}`,
          text: `Request number ${index}`,
          senderDid: `did:plc:requester${index}`,
        }),
      }),
    );
    mockServer.addConvos(requestConvos);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    const requestItems = requestsView.locator(
      '[data-testid="request-item-direct"]',
    );
    await expect(requestItems).toHaveCount(30, { timeout: 10000 });

    await requestItems.last().scrollIntoViewIfNeeded();

    await expect(requestItems).toHaveCount(35, { timeout: 10000 });
  });

  test("should navigate back to chat list when clicking back", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const requester = createProfile({
      did: "did:plc:requester1",
      handle: "requester.bsky.social",
      displayName: "Requester One",
    });
    const requestConvo = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
      lastMessage: createMessage({
        id: "msg-req-1",
        text: "Hey, can we chat?",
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
    await inboxButton.click();

    const requestsView = page.locator("#chat-requests-view");
    await expect(
      requestsView.locator('[data-testid="header-title"]'),
    ).toBeVisible({ timeout: 10000 });

    await requestsView.locator('[data-testid="back-button"]').click();

    await expect(
      page.locator('#chat-view [data-testid="header-title"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should show empty state when there are no chat requests", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    await expect(
      requestsView.locator('[data-testid="header-title"]'),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      requestsView.locator('[data-testid="empty-state"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test("should display error state when chat requests fail to load", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    // Override listConvos to return error
    await page.route("**/xrpc/chat.bsky.convo.listConvos*", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "InternalServerError" }),
      }),
    );

    await login(page);
    await page.goto("/messages/inbox");

    const requestsView = page.locator("#chat-requests-view");
    await expect(
      requestsView.locator('[data-testid="chat-requests-error"]'),
    ).toBeVisible({ timeout: 10000 });
  });

  test.describe("Logged-out behavior", () => {
    test("should redirect to /login when not authenticated", async ({
      page,
    }) => {
      const loggedOutMockServer = new MockServer();
      await loggedOutMockServer.setup(page);

      await page.goto("/messages/inbox");

      await expect(page).toHaveURL(/\/login(\?|$)/, { timeout: 10000 });
    });
  });

  test("should not show the header spinner while loading more requests", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.addConvos(
      Array.from({ length: 35 }, (_, i) =>
        createConvo({
          id: `convo-req-${i}`,
          otherMember: createProfile({ did: `did:plc:requester${i}` }),
          status: "request",
        }),
      ),
    );
    const releasePages = mockServer.holdListConvos({ onlyWithCursor: true });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/messages/inbox");

    const view = page.locator("#chat-requests-view");
    const feedLoadingIndicator = view.locator(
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
    await expect(view.locator('[data-testid="loading-spinner"]')).toHaveCount(
      0,
    );

    releasePages();
    await expect(view.locator(".chat-request-item")).toHaveCount(35, {
      timeout: 10000,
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
        status: "request",
      }),
    ]);
    await mockServer.setup(page);
    await enableStandaloneMode(page);

    await login(page);
    await page.goto("/messages/inbox");

    const view = page.locator("#chat-requests-view");
    await expect(view.locator(".chat-request-item")).toHaveCount(1, {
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

  test("should reload requests when pulled to refresh", async ({ page }) => {
    const mockServer = new MockServer();
    const requester = createRequester();
    const directRequest = createConvo({
      id: "convo-req-1",
      otherMember: requester,
      status: "request",
    });
    mockServer.addConvos([directRequest]);
    await mockServer.setup(page);
    await enableStandaloneMode(page);

    await login(page);
    await page.goto("/messages/inbox");

    const view = page.locator("#chat-requests-view");
    await expect(view.locator(".chat-request-item")).toHaveCount(1, {
      timeout: 10000,
    });

    mockServer.addConvos([createGroupInvite({ requester })]);
    await pullToRefresh(view);

    await expect(view.locator(".chat-request-item")).toHaveCount(2);
  });
});
