import { describe, it, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { smallPostTemplate } from "/js/templates/smallPost.template.js";
import { post } from "../../testData.js";
import { render } from "/js/lib/lit-html.js";
import { makeTestPluginService } from "../../testHelpers.js";

const noop = () => {};
const currentUser = { did: "did:plc:test" };
const postInteractionHandler = {
  handleLike: noop,
  handleRepost: noop,
  handleQuotePost: noop,
  handleBookmark: noop,
  handleHidePost: noop,
  handleMuteAuthor: noop,
  handleBlockAuthor: noop,
  handleDeletePost: noop,
  handleReport: noop,
};

const pluginService = makeTestPluginService();

const baseProps = {
  currentUser,
  isAuthenticated: true,
  postInteractionHandler,
  pluginService,
};

describe("smallPostTemplate", () => {
  it("should render the post container", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(container.querySelector("[data-testid='small-post']") !== null);
  });

  it("should render post with avatar", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(container.querySelector("[data-testid='avatar']") !== null);
  });

  it("should render post with author name", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(
      container.querySelector("[data-testid='post-author-name']") !== null,
    );
  });

  it("should render post text content", () => {
    const postWithText = {
      ...post,
      record: { ...post.record, text: "Hello small world!" },
    };
    const result = smallPostTemplate({
      post: postWithText,
      ...baseProps,
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    render(result, container);
    assert(container.textContent.includes("Hello small world!"));
    container.remove();
  });

  it("should render the context menu button in the header instead of the action bar", () => {
    const result = smallPostTemplate({ post, ...baseProps });
    const container = document.createElement("div");
    render(result, container);
    const moreButton = container.querySelector(
      "[data-testid='post-context-menu-button']",
    );
    assert(moreButton.closest(".small-post-header") !== null);
  });

  it("should render post action bar", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    render(result, container);
    assert(container.querySelector("[data-testid='reply-button']") !== null);
    assert(container.querySelector("[data-testid='repost-button']") !== null);
    assert(container.querySelector("[data-testid='bookmark-button']") !== null);
    container.remove();
  });
});

describe("smallPostTemplate - rich text", () => {
  it("should truncate long URLs in post text", () => {
    const url = "https://example.com/very/long/path/to/some/page";
    const text = "See " + url;
    const postWithLongUrl = {
      ...post,
      record: {
        ...post.record,
        text,
        facets: [
          {
            index: { byteStart: 4, byteEnd: 4 + url.length },
            features: [{ $type: "app.bsky.richtext.facet#link", uri: url }],
          },
        ],
      },
    };
    const result = smallPostTemplate({
      post: postWithLongUrl,
      ...baseProps,
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    render(result, container);
    const link = container.querySelector("a[href='" + url + "']");
    assert(link !== null);
    assert(link.textContent.endsWith("..."));
    assert(link.textContent.length < url.length);
    container.remove();
  });
});

describe("smallPostTemplate - header clicks", () => {
  function renderWithHeaderHandler(onClickHeader) {
    const container = document.createElement("div");
    render(smallPostTemplate({ post, ...baseProps, onClickHeader }), container);
    return container;
  }

  function click(element) {
    const event = new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(event);
    return event;
  }

  it("should call onClickHeader and prevent navigation when clicking the header", () => {
    const onClickHeader = mock.fn();
    const container = renderWithHeaderHandler(onClickHeader);
    const event = click(container.querySelector("[data-testid='post-time']"));
    assert.equal(onClickHeader.mock.callCount(), 1);
    assert(event.defaultPrevented);
  });

  it("should not call onClickHeader when clicking the author link", () => {
    const onClickHeader = mock.fn();
    const container = renderWithHeaderHandler(onClickHeader);
    click(container.querySelector("[data-testid='post-author-name']"));
    assert.equal(onClickHeader.mock.callCount(), 0);
  });

  it("should call onClickHeader instead of linking when clicking the handle", () => {
    const onClickHeader = mock.fn();
    const container = renderWithHeaderHandler(onClickHeader);
    const handle = container.querySelector(
      "[data-testid='post-author-handle']",
    );
    assert.equal(handle.closest("a"), null);
    const event = click(handle);
    assert.equal(onClickHeader.mock.callCount(), 1);
    assert(event.defaultPrevented);
  });

  it("should link the handle to the profile without onClickHeader", () => {
    const container = renderWithHeaderHandler(null);
    const handle = container.querySelector(
      "[data-testid='post-author-handle']",
    );
    assert.equal(handle.tagName, "A");
  });

  it("should not call onClickHeader when clicking the context menu button", () => {
    const onClickHeader = mock.fn();
    const container = renderWithHeaderHandler(onClickHeader);
    click(container.querySelector("[data-testid='post-context-menu-button']"));
    assert.equal(onClickHeader.mock.callCount(), 0);
  });

  it("should not prevent header clicks without onClickHeader", () => {
    const container = renderWithHeaderHandler(null);
    const event = click(container.querySelector("[data-testid='post-time']"));
    assert(!event.defaultPrevented);
  });
});

describe("smallPostTemplate - pinned posts", () => {
  it("should show pinned label when isPinned is true", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      isPinned: true,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(container.querySelector("[data-testid='pinned-label']") !== null);
  });

  it("should not show pinned label when isPinned is false", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      isPinned: false,
    });
    const container = document.createElement("div");
    render(result, container);
    assert.deepEqual(
      container.querySelector("[data-testid='pinned-label']"),
      null,
    );
  });
});

describe("smallPostTemplate - reposts", () => {
  it("should show repost label when repostAuthor is provided", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      repostAuthor: {
        displayName: "Reposter Name",
        handle: "reposter.bsky.social",
      },
    });
    const container = document.createElement("div");
    render(result, container);
    const repostLabel = container.querySelector("[data-testid='repost-label']");
    assert(repostLabel !== null);
  });

  it("should show 'Reposted by you' when repostAuthor is the current user", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      repostAuthor: {
        did: "did:plc:test",
        displayName: "Reposter Name",
        handle: "reposter.bsky.social",
      },
    });
    const container = document.createElement("div");
    render(result, container);
    const repostLabel = container.querySelector("[data-testid='repost-label']");
    assert(repostLabel !== null);
    const text = repostLabel.textContent.replace(/\s+/g, " ").trim();
    assert(
      text.includes("Reposted by you"),
      `expected "Reposted by you" in "${text}"`,
    );
    assert(
      !text.includes("Reposter Name"),
      `did not expect display name in "${text}"`,
    );
  });

  it("should not show repost label when no repostAuthor", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert.deepEqual(
      container.querySelector("[data-testid='repost-label']"),
      null,
    );
  });
});

describe("smallPostTemplate - reply context", () => {
  it("should render reply context line-in when replyContext is parent", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      replyContext: "parent",
    });
    const container = document.createElement("div");
    render(result, container);
    assert(container.querySelector(".reply-context-line-in") !== null);
  });

  it("should render reply context line-out when replyContext is root", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      replyContext: "root",
    });
    const container = document.createElement("div");
    render(result, container);
    assert(container.querySelector(".reply-context-line-out") !== null);
  });

  it("should render both lines when replyContext is parent", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      replyContext: "parent",
    });
    const container = document.createElement("div");
    render(result, container);
    assert(container.querySelector(".reply-context-line-in") !== null);
    assert(container.querySelector(".reply-context-line-out") !== null);
  });
});

describe("smallPostTemplate - reply-to label", () => {
  it("should not render reply-to-author label when showReplyToLabel is false", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      showReplyToLabel: false,
      replyToAuthor: { displayName: "Alice", handle: "alice.bsky.social" },
    });
    const container = document.createElement("div");
    render(result, container);
    assert.deepEqual(container.querySelector(".reply-to-author"), null);
  });

  it("should render 'Replied to [display name]' when replyToAuthor is provided", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      showReplyToLabel: true,
      replyToAuthor: { displayName: "Alice", handle: "alice.bsky.social" },
    });
    const container = document.createElement("div");
    render(result, container);
    const label = container.querySelector(".reply-to-author");
    assert(label !== null);
    const text = label.textContent.replace(/\s+/g, " ").trim();
    assert(
      text.includes("Replied to Alice"),
      `expected "Replied to Alice" in "${text}"`,
    );
  });

  it("should fall back to handle when replyToAuthor has no displayName", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      showReplyToLabel: true,
      replyToAuthor: { handle: "alice.bsky.social" },
    });
    const container = document.createElement("div");
    render(result, container);
    const label = container.querySelector(".reply-to-author");
    assert(label !== null);
    const text = label.textContent.replace(/\s+/g, " ").trim();
    assert(
      text.includes("Replied to alice.bsky.social"),
      `expected "Replied to alice.bsky.social" in "${text}"`,
    );
  });

  it("should render 'Replied to you' when replyToAuthor is the current user", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      showReplyToLabel: true,
      replyToAuthor: {
        did: "did:plc:test",
        displayName: "Reply Author Name",
        handle: "replyauthor.bsky.social",
      },
    });
    const container = document.createElement("div");
    render(result, container);
    const label = container.querySelector(".reply-to-author");
    assert(label !== null);
    const text = label.textContent.replace(/\s+/g, " ").trim();
    assert(
      text.includes("Replied to you"),
      `expected "Replied to you" in "${text}"`,
    );
    assert(
      !text.includes("Reply Author Name"),
      `did not expect display name in "${text}"`,
    );
  });

  it("should render 'Replied to a post' when replyToAuthor is missing", () => {
    const result = smallPostTemplate({
      post: post,
      ...baseProps,
      showReplyToLabel: true,
    });
    const container = document.createElement("div");
    render(result, container);
    const label = container.querySelector(".reply-to-author");
    assert(label !== null);
    const text = label.textContent.replace(/\s+/g, " ").trim();
    assert.deepEqual(text, "Replied to a post");
  });
});

describe("smallPostTemplate - reply hidden by you label", () => {
  function hiddenReplyInThreadOf(rootDid) {
    const rootUri = `at://${rootDid}/app.bsky.feed.post/root`;
    return {
      ...post,
      isHidden: true,
      isHiddenByThreadgate: true,
      record: {
        ...post.record,
        reply: {
          root: { uri: rootUri, cid: "cid-root" },
          parent: { uri: rootUri, cid: "cid-root" },
        },
      },
    };
  }

  function renderPost(post) {
    const container = document.createElement("div");
    render(smallPostTemplate({ post, ...baseProps }), container);
    return container;
  }

  it("should show the label to the thread author", () => {
    const container = renderPost(hiddenReplyInThreadOf(currentUser.did));
    assert(
      container.querySelector("[data-testid='hidden-reply-label']") !== null,
    );
  });

  it("should not show the label to other viewers", () => {
    const container = renderPost(hiddenReplyInThreadOf("did:plc:someone"));
    assert.equal(
      container.querySelector("[data-testid='hidden-reply-label']"),
      null,
    );
  });
});

describe("smallPostTemplate - blocked/unavailable posts", () => {
  it("should render blocked post template for blocked post", () => {
    const blockedPost = {
      $type: "app.bsky.feed.defs#blockedPost",
      uri: "blocked-uri",
      blocked: true,
    };
    const result = smallPostTemplate({
      post: blockedPost,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(
      container.querySelector("[data-testid='post-tombstone-blocked']") !==
        null,
    );
  });

  it("should render not found post template for not found post", () => {
    const notFoundPost = {
      $type: "app.bsky.feed.defs#notFoundPost",
      uri: "not-found-uri",
      notFound: true,
    };
    const result = smallPostTemplate({
      post: notFoundPost,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(
      container.querySelector("[data-testid='post-tombstone-not-found']") !==
        null,
    );
  });
});

describe("smallPostTemplate - moderation", () => {
  it("should show a moderation warning for post with muted word", () => {
    const mutedWordPost = {
      ...post,
      viewer: { ...post.viewer, hasMutedWord: true },
    };
    const result = smallPostTemplate({
      post: mutedWordPost,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    const warning = container.querySelector("moderation-warning");
    assert(warning !== null);
    assert.deepEqual(warning.getAttribute("label"), "Hidden by muted word");
  });

  it("should show a moderation warning for hidden post", () => {
    const hiddenPost = {
      ...post,
      viewer: { ...post.viewer, isHidden: true },
    };
    const result = smallPostTemplate({
      post: hiddenPost,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    const warning = container.querySelector("moderation-warning");
    assert(warning !== null);
    assert.deepEqual(warning.getAttribute("label"), "Post hidden by you");
  });

  it("should not show a moderation warning for normal post", () => {
    const normalPost = {
      ...post,
      viewer: { ...post.viewer, hasMutedWord: false, isHidden: false },
      author: { ...post.author, viewer: { muted: false } },
    };
    const result = smallPostTemplate({
      post: normalPost,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert.deepEqual(container.querySelector("moderation-warning"), null);
  });

  it("should suppress mute warning when ignoreMuteWarning is true", () => {
    const mutedWordPost = {
      ...post,
      viewer: { ...post.viewer, hasMutedWord: true },
    };
    const result = smallPostTemplate({
      post: mutedWordPost,
      ...baseProps,
      ignoreMuteWarning: true,
    });
    const container = document.createElement("div");
    render(result, container);
    assert.deepEqual(container.querySelector("moderation-warning"), null);
  });
  it("should show author info and lock message for !no-unauthenticated posts when logged out", () => {
    const restrictedPost = {
      ...post,
      author: {
        ...post.author,
        labels: [{ val: "!no-unauthenticated", src: post.author.did }],
      },
    };
    const result = smallPostTemplate({
      post: restrictedPost,
      ...baseProps,
      isAuthenticated: false,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(
      container.querySelector("[data-testid='avatar']") !== null,
      "should show avatar",
    );
    assert(
      container.querySelector("[data-testid='post-author-name']") !== null,
      "should show author name",
    );
    const messageEl = container.querySelector(
      ".missing-post-indicator.no-unauthenticated",
    );
    assert(messageEl !== null, "should have message element");
    assert(!container.querySelector(".post-text"), "should not show post text");
  });

  it("should render !no-unauthenticated posts normally when logged in", () => {
    const restrictedPost = {
      ...post,
      author: {
        ...post.author,
        labels: [{ val: "!no-unauthenticated", src: post.author.did }],
      },
    };
    const result = smallPostTemplate({
      post: restrictedPost,
      ...baseProps,
    });
    const container = document.createElement("div");
    render(result, container);
    assert(
      container.querySelector("[data-testid='small-post']") !== null,
      "should render normal post",
    );
  });
});

describe("smallPostTemplate - plugin context menu items", () => {
  afterEach(() => {
    document.body
      .querySelectorAll("context-menu")
      .forEach((menu) => menu.remove());
  });

  async function flushMicrotasks() {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  function ensurePageVisible() {
    if (!document.querySelector(".page-visible")) {
      const pageVisible = document.createElement("div");
      pageVisible.classList.add("page-visible");
      document.body.appendChild(pageVisible);
    }
  }

  async function openPostContextMenu(container) {
    ensurePageVisible();
    const moreButton = container.querySelector(
      '[data-testid="post-context-menu-button"]',
    );
    moreButton.click();
    await flushMicrotasks();
    return document.body.querySelector("context-menu.post-context-menu");
  }

  it("should render plugin-provided context menu items in the action bar", async () => {
    const customPluginService = {
      ...pluginService,
      getPostContextMenuItems: async () => [
        { title: "Custom plugin item", invoke: () => {} },
        { title: "Save to Notion", invoke: () => {} },
      ],
    };
    const result = smallPostTemplate({
      post,
      ...baseProps,
      pluginService: customPluginService,
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    render(result, container);
    const postContextMenu = await openPostContextMenu(container);
    const items = Array.from(
      postContextMenu.querySelectorAll("context-menu-item"),
    );
    const itemTexts = items.map((el) => el.textContent.trim());
    assert(
      itemTexts.includes("Custom plugin item"),
      `expected "Custom plugin item" in ${JSON.stringify(itemTexts)}`,
    );
    assert(
      itemTexts.includes("Save to Notion"),
      `expected "Save to Notion" in ${JSON.stringify(itemTexts)}`,
    );
    container.remove();
  });

  it("should invoke the plugin item callback when clicked", async () => {
    let invoked = false;
    const customPluginService = {
      ...pluginService,
      getPostContextMenuItems: async () => [
        {
          title: "Custom plugin item",
          invoke: () => {
            invoked = true;
          },
        },
      ],
    };
    const result = smallPostTemplate({
      post,
      ...baseProps,
      pluginService: customPluginService,
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    render(result, container);
    const postContextMenu = await openPostContextMenu(container);
    const items = Array.from(
      postContextMenu.querySelectorAll("context-menu-item"),
    );
    const target = items.find(
      (el) => el.textContent.trim() === "Custom plugin item",
    );
    assert(target !== null && target !== undefined);
    target.click();
    assert.deepEqual(invoked, true);
    container.remove();
  });

  it("should not render any plugin items when the registry is empty", async () => {
    const result = smallPostTemplate({
      post,
      ...baseProps,
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    render(result, container);
    const postContextMenu = await openPostContextMenu(container);
    const items = Array.from(
      postContextMenu.querySelectorAll("context-menu-item"),
    );
    const itemTexts = items.map((el) => el.textContent.trim());
    assert(
      !itemTexts.includes("Custom plugin item"),
      "plugin item should not render",
    );
    container.remove();
  });

  describe("post numbering", () => {
    afterEach(() => {
      document.body.innerHTML = "";
    });

    it("should render the badge inline in the post text", () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      render(
        smallPostTemplate({
          post,
          ...baseProps,
          postNumbering: { index: 2, count: 4 },
        }),
        container,
      );
      const badge = container.querySelector(
        ".post-text [data-testid='post-number-badge']",
      );
      assert(badge !== null);
      assert.equal(badge.textContent, "2/4");
      assert.equal(badge.getAttribute("data-teststate"), "inline");
    });

    it("should render a standalone badge when the post has no text", () => {
      const imageOnlyPost = {
        ...post,
        record: { ...post.record, text: "" },
        embed: {
          $type: "app.bsky.embed.images#view",
          images: [
            {
              thumb: "https://cdn.bsky.app/img/thumb.jpg",
              fullsize: "https://cdn.bsky.app/img/full.jpg",
              alt: "",
            },
          ],
        },
      };
      const container = document.createElement("div");
      render(
        smallPostTemplate({
          post: imageOnlyPost,
          ...baseProps,
          postNumbering: { index: 1, count: 4 },
        }),
        container,
      );
      assert(!container.querySelector(".post-text"));
      const badge = container.querySelector(
        "[data-testid='post-number-badge']",
      );
      assert(badge !== null);
      assert.equal(badge.getAttribute("data-teststate"), "standalone");
      assert(
        badge.nextElementSibling?.classList.contains("post-embed"),
        "badge should precede the embed",
      );
    });

    it("should render no badge without numbering", () => {
      const container = document.createElement("div");
      render(smallPostTemplate({ post, ...baseProps }), container);
      assert.equal(
        container.querySelector("[data-testid='post-number-badge']"),
        null,
      );
    });
  });
});

describe("smallPostTemplate - feed feedback attribution", () => {
  const feedAttribution = {
    feedProxyUrl: "did:web:feed.example#bsky_fg",
    feedContext: "ctx",
    reqId: "req-1",
    viewContext: "feed",
  };

  function renderPost(props) {
    const handleLike = mock.fn();
    const container = document.createElement("div");
    render(
      smallPostTemplate({
        post,
        ...baseProps,
        postInteractionHandler: { ...postInteractionHandler, handleLike },
        ...props,
      }),
      container,
    );
    return { container, handleLike };
  }

  it("passes its feed attribution to the like handler", () => {
    const { container, handleLike } = renderPost({ feedAttribution });
    container.querySelector("animated-button[testid='like-button']").click();
    assert.deepEqual(handleLike.mock.calls[0].arguments, [
      post,
      true,
      { feedAttribution },
    ]);
  });

  it("carries its feed attribution into the post's thread navigation", () => {
    const { container } = renderPost({ feedAttribution });
    assert.deepEqual(
      container.querySelector("[data-testid='small-post']").navigationState,
      { feedAttribution },
    );
  });

  it("passes no attribution and no navigation state without one", () => {
    const { container, handleLike } = renderPost({});
    container.querySelector("animated-button[testid='like-button']").click();
    assert.deepEqual(handleLike.mock.calls[0].arguments, [
      post,
      true,
      { feedAttribution: null },
    ]);
    assert.deepEqual(
      container.querySelector("[data-testid='small-post']").navigationState,
      null,
    );
  });
});
