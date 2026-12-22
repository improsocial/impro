import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  chooseModal,
  dismissChoiceModal,
  makeTestDataLayer,
  makeTestPluginService,
  respondToConfirm,
  stubRecordLinkResolution,
  waitFor,
} from "../../testHelpers.js";
import { ImageCompressor } from "/js/imageCompressor.js";
import { ApiError } from "/js/api.js";
import { getDraftDeviceId } from "/js/drafts.js";
import { getPrimaryPostLanguage } from "/js/utils.js";
import { LINK_CARD_SERVICE_URL } from "/js/config.js";
import { createGif } from "../../../shared/factories.js";
import "/js/components/post-composer.js";

describe("post-composer", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  async function nextFrame() {
    // The render effect flushes on requestAnimationFrame (setTimeout(0) in the
    // test env), so one tick applies pending renders.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  function connectElement(element) {
    const container = document.createElement("div");
    container.className = "page-visible";
    container.appendChild(element);
    document.body.appendChild(container);
  }

  function createPostComposer() {
    const element = document.createElement("post-composer");
    element.dataLayer = makeTestDataLayer();
    element.currentUser = {
      did: "did:plc:test",
      handle: "test.bsky.social",
      displayName: "Test User",
      avatar: null,
    };
    element.pluginService = makeTestPluginService();
    return element;
  }

  function getFirstPost(element) {
    return element.state.$posts.get()[0];
  }

  function patchFirstPost(element, patch) {
    element._updatePost(getFirstPost(element).id, patch);
  }

  function makeSelectedImage(dataUrl) {
    return {
      id: crypto.randomUUID(),
      file: {},
      dataUrl,
      alt: "",
      localRefPath: null,
    };
  }

  function makeSelectedImages(count) {
    return Array.from({ length: count }, () => makeSelectedImage("data:..."));
  }

  describe("PostComposer - rendering", () => {
    it("should render dialog element", () => {
      const element = createPostComposer();
      connectElement(element);
      const dialog = element.querySelector(".post-composer");
      assert(dialog !== null);
      assert.deepEqual(dialog.tagName, "DIALOG");
    });

    it("should render cancel button", () => {
      const element = createPostComposer();
      connectElement(element);
      const cancelButton = element.querySelector(
        ".post-composer-cancel-button",
      );
      assert(cancelButton !== null);
    });

    it("should render post button", () => {
      const element = createPostComposer();
      connectElement(element);
      const postButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert(postButton !== null);
    });

    it("should render rich-text-input", () => {
      const element = createPostComposer();
      connectElement(element);
      const richTextInput = element.querySelector("rich-text-input");
      assert(richTextInput !== null);
    });

    it("should render image picker button", () => {
      const element = createPostComposer();
      connectElement(element);
      const imageButton = element.querySelector(".image-picker-button");
      assert(imageButton !== null);
    });

    it("should render character count", () => {
      const element = createPostComposer();
      connectElement(element);
      const characterCounter = element.querySelector(".character-counter-text");
      assert(characterCounter !== null);
      assert.deepEqual(characterCounter.textContent, "300");
    });
  });

  describe("PostComposer - placeholder text", () => {
    it("should show 'What's up?' for new posts", () => {
      const element = createPostComposer();
      connectElement(element);
      const richTextInput = element.querySelector("rich-text-input");
      assert.deepEqual(richTextInput.getAttribute("placeholder"), "What's up?");
    });

    it("should show 'Write your reply' for replies", () => {
      const element = createPostComposer();
      element.replyTo = {
        author: { handle: "user.bsky.social", displayName: "User" },
        record: { text: "Original post", createdAt: new Date().toISOString() },
        indexedAt: new Date().toISOString(),
      };
      connectElement(element);
      const richTextInput = element.querySelector("rich-text-input");
      assert.deepEqual(
        richTextInput.getAttribute("placeholder"),
        "Write your reply",
      );
    });
  });

  describe("PostComposer - submit button state", () => {
    it("should use the post state for new posts", () => {
      const element = createPostComposer();
      connectElement(element);
      const postButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert.deepEqual(postButton.dataset.teststate, "post");
    });

    it("should use the reply state for replies", () => {
      const element = createPostComposer();
      element.replyTo = {
        author: { handle: "user.bsky.social", displayName: "User" },
        record: { text: "Original post", createdAt: new Date().toISOString() },
        indexedAt: new Date().toISOString(),
      };
      connectElement(element);
      const postButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert.deepEqual(postButton.dataset.teststate, "reply");
    });
  });

  describe("PostComposer - initial state", () => {
    it("should start with empty post text", () => {
      const element = createPostComposer();
      connectElement(element);
      assert.deepEqual(getFirstPost(element).text, "");
    });

    it("should not be sending initially", () => {
      const element = createPostComposer();
      connectElement(element);
      assert.deepEqual(element.state.$isSending.get(), false);
    });

    it("should have no selected images initially", () => {
      const element = createPostComposer();
      connectElement(element);
      assert.deepEqual(getFirstPost(element).images.length, 0);
    });
  });

  describe("PostComposer - character limit", () => {
    it("should show 300 remaining characters initially", () => {
      const element = createPostComposer();
      connectElement(element);
      const characterCounter = element.querySelector(".character-counter-text");
      assert.deepEqual(characterCounter.textContent, "300");
    });

    it("should add overflow class when over limit", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "x".repeat(301) });
      await nextFrame();
      const characterCounterContainer =
        element.querySelector(".character-counter");
      assert(characterCounterContainer.classList.contains("overflow"));
    });

    it("should disable post button when over limit", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "x".repeat(301) });
      await nextFrame();
      const postButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert(postButton.disabled);
    });
  });

  describe("PostComposer - open method", () => {
    it("should show the dialog when open() is called", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const dialog = element.querySelector(".post-composer");
      assert(dialog.open);
    });

    it("focuses the editor without scrolling when opened", () => {
      const element = createPostComposer();
      connectElement(element);
      const editor = element.querySelector(".rich-text-input");
      const focus = editor.focus.bind(editor);
      let options;
      editor.focus = (nextOptions) => {
        options = nextOptions;
        focus(nextOptions);
      };

      element.open();

      const richTextInput = element.querySelector("rich-text-input");
      assert(!richTextInput.hasAttribute("autofocus"));
      assert(!editor.hasAttribute("autofocus"));
      assert(element.querySelector(".post-composer").hasAttribute("autofocus"));
      assert.deepEqual(options, { preventScroll: true });
    });
  });

  describe("PostComposer - close method", () => {
    it("should close the dialog when close() is called", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      await element.close();
      const dialog = element.querySelector(".post-composer");
      assert(!dialog.open);
    });

    it("should dispatch post-composer-closed event when close() is called", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();

      let eventFired = false;
      element.addEventListener("post-composer-closed", () => {
        eventFired = true;
      });

      await element.close();
      assert(eventFired);
    });
  });

  describe("PostComposer - post language", () => {
    async function sendAndCaptureDetail(element) {
      patchFirstPost(element, { text: "Hello world" });
      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      await element.send();
      return receivedDetail;
    }

    function getLanguageButton(element) {
      return element.querySelector('[data-testid="composer-language-button"]');
    }

    it("sends the primary language by default", async () => {
      const element = createPostComposer();
      connectElement(element);
      const detail = await sendAndCaptureDetail(element);
      assert.deepEqual(detail.langs, [getPrimaryPostLanguage()]);
    });

    it("lists history entries plus the primary language in the menu", async () => {
      const element = createPostComposer();
      element.dataLayer.sessionState.$postLanguageHistory.set([
        ["ja"],
        ["en", "ja"],
      ]);
      connectElement(element);
      await nextFrame();
      const testids = [
        ...element.querySelectorAll(
          '.post-language-menu context-menu-item[data-testid^="menu-action-post-language-"]',
        ),
      ].map((item) => item.dataset.testid);
      assert.deepEqual(testids, [
        "menu-action-post-language-ja",
        "menu-action-post-language-en-ja",
        `menu-action-post-language-${getPrimaryPostLanguage()}`,
      ]);
      const primaryItem = element.querySelector(
        `[data-testid="menu-action-post-language-${getPrimaryPostLanguage()}"]`,
      );
      assert.deepEqual(primaryItem.dataset.teststate, "selected");
    });

    it("uses a language combination picked from the menu", async () => {
      const element = createPostComposer();
      element.dataLayer.sessionState.$postLanguageHistory.set([["en", "ja"]]);
      connectElement(element);
      await nextFrame();
      element
        .querySelector('[data-testid="menu-action-post-language-en-ja"] button')
        .click();
      await nextFrame();
      assert.deepEqual(
        getLanguageButton(element).textContent.trim(),
        "English, Japanese",
      );
      assert.deepEqual(
        element.querySelector('[data-testid="menu-action-post-language-en-ja"]')
          .dataset.teststate,
        "selected",
      );
      const detail = await sendAndCaptureDetail(element);
      assert.deepEqual(detail.langs, ["en", "ja"]);
    });

    it("moves the check mark when the selection changes", async () => {
      const element = createPostComposer();
      element.dataLayer.sessionState.$postLanguageHistory.set([["ja"], ["de"]]);
      connectElement(element);
      await nextFrame();
      const getItem = (code) =>
        element.querySelector(
          `[data-testid="menu-action-post-language-${code}"]`,
        );
      const checkedTestids = () =>
        [
          ...element.querySelectorAll(
            '.post-language-menu app-icon[icon="check"]',
          ),
        ].map((icon) => icon.closest("context-menu-item").dataset.testid);

      getItem("ja").querySelector("button").click();
      await nextFrame();
      assert.deepEqual(checkedTestids(), ["menu-action-post-language-ja"]);

      getItem("de").querySelector("button").click();
      await nextFrame();
      assert.deepEqual(checkedTestids(), ["menu-action-post-language-de"]);
      assert.deepEqual(getItem("ja").dataset.teststate, "unselected");
      assert.deepEqual(getItem("de").dataset.teststate, "selected");
      assert.deepEqual(getLanguageButton(element).textContent.trim(), "German");
    });

    it("applies languages chosen in the dialog", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.openPostLanguageDialog();
      const dialog = document.querySelector("post-language-dialog");
      dialog.dispatchEvent(
        new CustomEvent("select-languages", {
          detail: { languages: ["de", "fr"] },
        }),
      );
      const detail = await sendAndCaptureDetail(element);
      assert.deepEqual(detail.langs, ["de", "fr"]);
    });

    it("falls back to the primary language when the dialog returns none", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.setPostLanguages(["de"]);
      element.openPostLanguageDialog();
      document
        .querySelector("post-language-dialog")
        .dispatchEvent(
          new CustomEvent("select-languages", { detail: { languages: [] } }),
        );
      const detail = await sendAndCaptureDetail(element);
      assert.deepEqual(detail.langs, [getPrimaryPostLanguage()]);
    });

    it("resets the language when the composer is cleared", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.setPostLanguages(["ja"]);
      element.clearComposer();
      const detail = await sendAndCaptureDetail(element);
      assert.deepEqual(detail.langs, [getPrimaryPostLanguage()]);
    });

    it("saves the chosen languages in the draft snapshot", () => {
      const element = createPostComposer();
      connectElement(element);
      assert.deepEqual(element.buildDraftSnapshot().langs, null);
      element.setPostLanguages(["ja", "en"]);
      assert.deepEqual(element.buildDraftSnapshot().langs, ["ja", "en"]);
    });

    it("restores known draft languages", async () => {
      const element = createPostComposer();
      connectElement(element);
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: getDraftDeviceId(),
          deviceName: "Web",
          langs: ["ja", "not-a-language"],
          posts: [{ text: "draft" }],
        },
      });
      const detail = await sendAndCaptureDetail(element);
      assert.deepEqual(detail.langs, ["ja"]);
    });
  });

  describe("PostComposer - send method", () => {
    it("should set isSending to true when send() is called", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      // Listen for the event but don't do anything
      element.addEventListener("send-post", () => {});

      await element.send();
      assert.deepEqual(element.state.$isSending.get(), true);
    });

    it("should dispatch send-post event with post data", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });

      await element.send();
      assert.deepEqual(receivedDetail.posts[0].postText, "Hello world");
      assert.deepEqual(receivedDetail.draft, null);
    });

    it("carries restored draft fields in the send-post detail", async () => {
      const element = createPostComposer();
      connectElement(element);
      const labels = {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "porn" }],
      };
      const threadgateAllow = [
        { $type: "app.bsky.feed.threadgate#followingRule" },
      ];
      patchFirstPost(element, { text: "Hello world", labels });
      element.state.$threadgateAllow.set(threadgateAllow);

      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });

      await element.send();
      assert.deepEqual(receivedDetail.posts[0].labels, labels);
      assert.deepEqual(receivedDetail.threadgateAllow, threadgateAllow);
      assert.deepEqual(receivedDetail.postgateEmbeddingRules, null);
    });

    it("should show loading spinner when sending", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.state.$isSending.set(true);
      await nextFrame();
      const spinner = element.querySelector(".loading-spinner");
      assert(spinner !== null);
    });

    it("should disable post button when sending", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.state.$isSending.set(true);
      await nextFrame();
      const postButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert(postButton.disabled);
    });
  });

  describe("PostComposer - cancelling a send", () => {
    // Starts a send and returns the detail the service would have received.
    async function startSend(element, text = "Hello world") {
      element.handleInput(getFirstPost(element).id, {
        detail: { text, facets: [] },
      });
      let sendDetail = null;
      element.addEventListener("send-post", (e) => {
        sendDetail = e.detail;
      });
      await element.send();
      return sendDetail;
    }

    it("carries a live abort signal in the send-post detail", async () => {
      const element = createPostComposer();
      connectElement(element);
      const sendDetail = await startSend(element);
      assert(sendDetail.signal instanceof AbortSignal);
      assert.deepEqual(sendDetail.signal.aborted, false);
    });

    it("aborts the send when the composer is closed mid-send", async () => {
      const element = createPostComposer();
      connectElement(element);
      const sendDetail = await startSend(element);

      const closing = element.confirmClose();
      assert.deepEqual(sendDetail.signal.aborted, true);
      assert.deepEqual(element.state.$isSending.get(), false);
      await chooseModal("discard");
      assert.deepEqual(await closing, true);
    });

    it("leaves an editable composer when the user keeps editing", async () => {
      const element = createPostComposer();
      connectElement(element);
      const sendDetail = await startSend(element);

      const closing = element.confirmClose();
      await dismissChoiceModal();
      assert.deepEqual(await closing, false);
      assert.deepEqual(sendDetail.signal.aborted, true);
      assert.deepEqual(element.state.$isSending.get(), false);
      assert.deepEqual(getFirstPost(element).text, "Hello world");
      await nextFrame();
      const postButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert(postButton.disabled);
      assert.deepEqual(postButton.querySelector(".loading-spinner"), null);

      sendDetail.settledCallback();
      await nextFrame();
      assert(!postButton.disabled);
    });

    // The commit isn't abortable, so a cancelled send can still publish
    it("blocks a second send until the cancelled attempt settles", async () => {
      const element = createPostComposer();
      connectElement(element);
      const sendDetails = [];
      element.addEventListener("send-post", (e) => sendDetails.push(e.detail));
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "Hello world", facets: [] },
      });
      await element.send();

      const closing = element.confirmClose();
      await dismissChoiceModal();
      await closing;

      await element.send();
      assert.deepEqual(sendDetails.length, 1);

      sendDetails[0].settledCallback();
      await element.send();
      assert.deepEqual(sendDetails.length, 2);
    });

    it("closes the composer when a cancelled send publishes anyway", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const sendDetail = await startSend(element);

      const closing = element.confirmClose();
      await dismissChoiceModal();
      await closing;

      let closedEventFired = false;
      element.addEventListener("post-composer-closed", () => {
        closedEventFired = true;
      });
      await sendDetail.successCallback({ uris: ["at://did:plc:user/post/1"] });
      sendDetail.settledCallback();
      assert(closedEventFired);
    });

    it("does not show an error banner for a failure that races the cancel", async () => {
      const element = createPostComposer();
      connectElement(element);
      const sendDetail = await startSend(element);

      const closing = element.confirmClose();
      await dismissChoiceModal();
      await closing;
      sendDetail.errorCallback(new Error("network down"));
      await nextFrame();
      const banner = element.querySelector(
        '[data-testid="composer-error-banner"]',
      );
      assert.deepEqual(banner, null);
      assert.deepEqual(element.state.$errorMessage.get(), null);
    });
  });

  describe("PostComposer - send error banner", () => {
    function getBanner(element) {
      return element.querySelector('[data-testid="composer-error-banner"]');
    }

    async function sendWithError(element, error) {
      element.addEventListener("send-post", (e) => {
        e.detail.errorCallback(error);
      });
      await element.send();
      await nextFrame();
    }

    it("shows the banner and resets isSending when the send fails", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      await sendWithError(element, new Error("boom"));

      assert.deepEqual(element.state.$isSending.get(), false);
      const banner = getBanner(element);
      assert(banner !== null);
    });

    it("does not render the banner before any failure", () => {
      const element = createPostComposer();
      connectElement(element);
      assert.deepEqual(getBanner(element), null);
    });

    it("hides the banner when dismissed", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      await sendWithError(element, new Error("boom"));

      element
        .querySelector('[data-testid="composer-error-dismiss"]')
        .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      await nextFrame();
      assert.deepEqual(getBanner(element), null);
    });

    it("clears the previous error when a new send starts", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      let failNext = true;
      element.addEventListener("send-post", (e) => {
        if (failNext) e.detail.errorCallback(new Error("boom"));
      });
      await element.send();
      await nextFrame();
      assert(getBanner(element) !== null);

      failNext = false;
      await element.send();
      await nextFrame();
      assert.deepEqual(getBanner(element), null);
    });

    it("maps network failures to a connection message", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      await sendWithError(element, new TypeError("Failed to fetch"));

      assert(
        getBanner(element).textContent.includes(
          "Unable to connect. Please check your internet connection and try again.",
        ),
      );
    });

    it("maps server errors to a server-issues message", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      await sendWithError(
        element,
        new ApiError({
          status: 502,
          statusText: "Bad Gateway",
          data: null,
          headers: null,
          url: "",
        }),
      );

      assert(
        getBanner(element).textContent.includes(
          "The server appears to be experiencing issues. Please try again in a few moments.",
        ),
      );
    });

    it("shows the API error message for typed 4xx errors", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      await sendWithError(
        element,
        new ApiError({
          status: 400,
          statusText: "Bad Request",
          data: {
            error: "InvalidRequest",
            message: "could not locate record after deletion",
          },
          headers: null,
          url: "",
        }),
      );

      assert(
        getBanner(element).textContent.includes(
          "The post you are replying to has been deleted.",
        ),
      );
    });
  });

  describe("PostComposer - keyboard shortcuts", () => {
    it("should send post on Cmd+Enter", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });

      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          metaKey: true,
          bubbles: true,
        }),
      );
      await nextFrame();
      assert(receivedDetail !== null);
      assert.deepEqual(receivedDetail.posts[0].postText, "Hello world");
    });

    it("should send post on Ctrl+Enter", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      let fired = false;
      element.addEventListener("send-post", () => {
        fired = true;
      });

      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
        }),
      );
      await nextFrame();
      assert(fired);
    });

    it("should not send on Cmd+Enter when post text is empty", async () => {
      const element = createPostComposer();
      connectElement(element);

      let fired = false;
      element.addEventListener("send-post", () => {
        fired = true;
      });

      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          metaKey: true,
          bubbles: true,
        }),
      );
      await nextFrame();
      assert(!fired);
    });

    it("should not send on Cmd+Enter when over character limit", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "x".repeat(301) });

      let fired = false;
      element.addEventListener("send-post", () => {
        fired = true;
      });

      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          metaKey: true,
          bubbles: true,
        }),
      );
      await nextFrame();
      assert(!fired);
    });

    it("should not send on Cmd+Enter when already sending", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });
      element.state.$isSending.set(true);

      let count = 0;
      element.addEventListener("send-post", () => {
        count++;
      });

      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          metaKey: true,
          bubbles: true,
        }),
      );
      await nextFrame();
      assert.deepEqual(count, 0);
    });

    it("should not send on plain Enter", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello world" });

      let fired = false;
      element.addEventListener("send-post", () => {
        fired = true;
      });

      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await nextFrame();
      assert(!fired);
    });
  });

  describe("PostComposer - image selection", () => {
    it("should have file input for images and videos", () => {
      const element = createPostComposer();
      connectElement(element);
      const input = element.querySelector('input[type="file"]');
      assert(input !== null);
      assert.deepEqual(input.accept, "image/*,video/*");
      assert(input.multiple);
    });

    it("keeps the image button enabled with 9 images selected", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: makeSelectedImages(9) });
      await nextFrame();
      const imageButton = element.querySelector(".image-picker-button");
      assert(!imageButton.disabled);
    });

    it("should disable image button when 10 images are selected", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: makeSelectedImages(10) });
      await nextFrame();
      const imageButton = element.querySelector(".image-picker-button");
      assert(imageButton.disabled);
    });
  });

  describe("PostComposer - confirmClose", () => {
    it("should return true when post text is empty", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "" });
      const result = await element.confirmClose();
      assert.deepEqual(result, true);
    });
  });

  describe("PostComposer - reinitialization protection", () => {
    it("should not reinitialize when connectedCallback is called multiple times", () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Test content" });

      element.connectedCallback();

      assert.deepEqual(getFirstPost(element).text, "Test content");
    });
  });

  describe("PostComposer - applyComposerInit", () => {
    it("seeds the rich-text-input with text", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      element.applyComposerInit({ text: "Hello from a plugin", cursor: null });
      const richTextInput = element.querySelector("rich-text-input");
      assert.deepEqual(richTextInput.text, "Hello from a plugin");
      assert.deepEqual(getFirstPost(element).text, "Hello from a plugin");
    });

    it("does not seed text when text is null", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      element.applyComposerInit({ text: null, cursor: null });
      const richTextInput = element.querySelector("rich-text-input");
      assert.deepEqual(richTextInput.text, "");
      assert.deepEqual(getFirstPost(element).text, "");
    });

    it("calls setCursor on the rich-text-input when cursor is set", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();

      const richTextInput = element.querySelector("rich-text-input");
      const calls = [];
      const originalSetCursor = richTextInput.setCursor.bind(richTextInput);
      richTextInput.setCursor = (cursor) => {
        calls.push(cursor);
        originalSetCursor(cursor);
      };

      element.applyComposerInit({ text: "abcdef", cursor: 3 });
      assert.deepEqual(calls, [3]);
    });

    it("does not call setCursor when cursor is null", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();

      const richTextInput = element.querySelector("rich-text-input");
      let cursorCalled = false;
      richTextInput.setCursor = () => {
        cursorCalled = true;
      };

      element.applyComposerInit({ text: "abcdef", cursor: null });
      assert(!cursorCalled);
    });

    it("allows setting only cursor without text", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();

      const richTextInput = element.querySelector("rich-text-input");
      const calls = [];
      richTextInput.setCursor = (cursor) => calls.push(cursor);
      let setTextCalled = false;
      richTextInput.setText = () => {
        setTextCalled = true;
      };

      element.applyComposerInit({ text: null, cursor: 0 });
      assert(!setTextCalled);
      assert.deepEqual(calls, [0]);
    });

    it("does not overwrite user edits made before the init arrives", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();

      const richTextInput = element.querySelector("rich-text-input");
      richTextInput.setText("User typed this");
      element.applyComposerInit({ text: "Plugin text", cursor: null });
      assert.deepEqual(richTextInput.text, "User typed this");
    });
  });

  function makeImageFile(name = "pasted.png") {
    return new globalThis.window.File(["png-bytes"], name, {
      type: "image/png",
    });
  }

  function makeVideoFile(name = "clip.mp4") {
    return new globalThis.window.File(["mp4-bytes"], name, {
      type: "video/mp4",
    });
  }

  function makeGifFile(name = "dance.gif") {
    return new globalThis.window.File(["gif-bytes"], name, {
      type: "image/gif",
    });
  }

  function makePasteEvent(files) {
    let prevented = false;
    return {
      clipboardData: { files, items: [] },
      preventDefault: () => {
        prevented = true;
      },
      get defaultPrevented() {
        return prevented;
      },
    };
  }

  describe("PostComposer - paste media", () => {
    it("adds pasted image files to selected images", async () => {
      const element = createPostComposer();
      connectElement(element);
      const event = makePasteEvent([makeImageFile()]);
      element.handlePaste(getFirstPost(element).id, event);
      await waitFor(() => getFirstPost(element).images.length === 1);
      const selectedImages = getFirstPost(element).images;
      assert(selectedImages[0].dataUrl.startsWith("data:image/png"));
      assert(event.defaultPrevented);
    });

    it("adds multiple pasted images up to the 10-image cap", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: makeSelectedImages(8) });
      const event = makePasteEvent([
        makeImageFile("a.png"),
        makeImageFile("b.png"),
        makeImageFile("c.png"),
      ]);
      element.handlePaste(getFirstPost(element).id, event);
      await waitFor(() => getFirstPost(element).images.length === 10);
    });

    it("does not add pasted images when a video is already selected", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { video: { file: {}, status: "done" } });
      const event = makePasteEvent([makeImageFile()]);
      element.handlePaste(getFirstPost(element).id, event);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(getFirstPost(element).images.length, 0);
      assert(event.defaultPrevented);
    });

    it("ignores pastes with no files (and does not preventDefault)", () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { unresolvedFacets: [] });
      const event = makePasteEvent([]);
      element.handlePaste(getFirstPost(element).id, event);
      assert(!event.defaultPrevented);
      assert.deepEqual(getFirstPost(element).images.length, 0);
    });
  });

  function makeDragEvent(type, { files = [], hasFiles = true } = {}) {
    const event = new globalThis.window.Event(type, {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        files,
        items: [],
        types: hasFiles ? ["Files"] : ["text/plain"],
        dropEffect: "none",
      },
    });
    return event;
  }

  function dispatchOnWindow(event, target = window) {
    target.dispatchEvent(event);
    return event;
  }

  describe("PostComposer - drop media", () => {
    afterEach(() => {
      document.querySelectorAll(".toast").forEach((toast) => toast.remove());
    });

    it("adds a dropped image to the active post", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      dispatchOnWindow(makeDragEvent("drop", { files: [makeImageFile()] }));
      await waitFor(() => getFirstPost(element).images.length === 1);
      assert(
        getFirstPost(element).images[0].dataUrl.startsWith("data:image/png"),
      );
    });

    it("adds the remaining slots and shows a partial toast when too many are dropped", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      patchFirstPost(element, { images: makeSelectedImages(3) });
      const files = Array.from({ length: 12 }, (_, i) =>
        makeImageFile(`${i}.png`),
      );
      dispatchOnWindow(makeDragEvent("drop", { files }));
      await waitFor(() => getFirstPost(element).images.length === 10);
      assert(toastText().includes("Only 7 of 12 images added"));
    });

    it("shows a full-cap toast and adds nothing when 10 images are already selected", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const existingImages = makeSelectedImages(10);
      patchFirstPost(element, { images: existingImages });
      dispatchOnWindow(
        makeDragEvent("drop", { files: [makeImageFile("a.png")] }),
      );
      await waitFor(() => toastText().includes("up to 10 images"));
      assert.deepEqual(getFirstPost(element).images, existingImages);
    });

    it("gives each added image a unique id and an empty alt", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      dispatchOnWindow(
        makeDragEvent("drop", {
          files: [makeImageFile("a.png"), makeImageFile("b.png")],
        }),
      );
      await waitFor(() => getFirstPost(element).images.length === 2);
      const [first, second] = getFirstPost(element).images;
      assert(first.id);
      assert(second.id);
      assert.notEqual(first.id, second.id);
      assert.deepEqual(first.alt, "");
      assert.deepEqual(first.localRefPath, null);
    });

    it("routes a dropped video through the video processing pipeline", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const calls = [];
      element.processVideoFile = async (postId, file) => {
        calls.push({ postId, fileName: file.name });
      };
      dispatchOnWindow(
        makeDragEvent("drop", { files: [makeVideoFile("dropped.mp4")] }),
      );
      await waitFor(() => calls.length === 1);
      assert.deepEqual(calls[0].fileName, "dropped.mp4");
      assert.deepEqual(calls[0].postId, getFirstPost(element).id);
    });

    it("rejects a drop mixing images and video", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      dispatchOnWindow(
        makeDragEvent("drop", { files: [makeImageFile(), makeVideoFile()] }),
      );
      await waitFor(() => toastText().includes("multiple media types"));
      assert.deepEqual(getFirstPost(element).images.length, 0);
      assert.deepEqual(getFirstPost(element).video, null);
    });

    it("shows a toast when an unsupported file type is dropped", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const textFile = new globalThis.window.File(["hello"], "note.txt", {
        type: "text/plain",
      });
      dispatchOnWindow(makeDragEvent("drop", { files: [textFile] }));
      await waitFor(() => toastText().includes("Unsupported file type"));
      assert.deepEqual(getFirstPost(element).images.length, 0);
    });

    it("dragover with Files prevents default and sets dropEffect to copy", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const event = dispatchOnWindow(makeDragEvent("dragover"));
      assert(event.defaultPrevented);
      assert.deepEqual(event.dataTransfer.dropEffect, "copy");
    });

    it("dragover without Files does nothing", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const event = dispatchOnWindow(
        makeDragEvent("dragover", { hasFiles: false }),
      );
      assert(!event.defaultPrevented);
      assert.deepEqual(event.dataTransfer.dropEffect, "none");
    });

    it("does not add files when a drop occurs after the composer is closed", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const dialog = element.querySelector(".post-composer");
      dialog.close();
      await nextFrame();

      dispatchOnWindow(makeDragEvent("drop", { files: [makeImageFile()] }));
      await nextFrame();
      assert.deepEqual(getFirstPost(element).images.length, 0);
    });

    it("adds the file even when the drop target is outside the dialog", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const event = dispatchOnWindow(
        makeDragEvent("drop", { files: [makeImageFile()] }),
        document.body,
      );
      await waitFor(() => getFirstPost(element).images.length === 1);
      assert(event.defaultPrevented);
    });

    it("toggles the drop overlay while a file drag is over the window", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      dispatchOnWindow(makeDragEvent("dragenter"));
      await waitFor(
        () => element.querySelector(".post-composer-drop-overlay") !== null,
      );
      dispatchOnWindow(makeDragEvent("dragleave"));
      await waitFor(
        () => element.querySelector(".post-composer-drop-overlay") === null,
      );
    });
  });

  function makeLinkFacet(url) {
    return {
      index: { byteStart: 0, byteEnd: url.length },
      features: [{ $type: "app.bsky.richtext.facet#link", uri: url }],
    };
  }

  describe("PostComposer - paste links", () => {
    beforeEach(() => {
      globalThis.fetch = () => Promise.resolve({ ok: false });
    });

    afterEach(() => {
      delete globalThis.fetch;
    });

    function pasteLink(element, url, inputType = "insertFromPaste") {
      element.handleInput(getFirstPost(element).id, {
        detail: { text: url, facets: [makeLinkFacet(url)], inputType },
      });
    }

    it("attaches an external link embed immediately when a link is pasted", async () => {
      const element = createPostComposer();
      connectElement(element);
      pasteLink(element, "https://example.com/article");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://example.com/article",
      );
      assert.deepEqual(
        getFirstPost(element).external.url,
        "https://example.com/article",
      );
    });

    it("attaches an external link embed immediately when a link is dropped", () => {
      const element = createPostComposer();
      connectElement(element);
      pasteLink(element, "https://example.com/article", "insertFromDrop");
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://example.com/article",
      );
    });

    it("attaches an external link embed immediately when handleInput reports a paste (no trailing space needed)", () => {
      // Some Android keyboards insert clipboard content as a regular input
      // event instead of firing a native paste event, so this exercises the
      // handleInput fallback rather than handlePaste directly. previousFacets
      // ([]) differs from the event's facets, so the pre-existing "unchanged
      // facets + trailing space" branch can't be what triggers this - only
      // the inputType check can.
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { unresolvedFacets: [] });
      element.handleInput(getFirstPost(element).id, {
        detail: {
          text: "check this out https://example.com/article",
          facets: [makeLinkFacet("https://example.com/article")],
          inputType: "insertFromPaste",
        },
      });
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://example.com/article",
      );
    });

    it("attaches an external link embed immediately when a large chunk of text appears in one input event, even without an inputType hint", () => {
      // Some keyboards (e.g. Samsung Keyboard) don't reliably set
      // inputType: "insertFromPaste" for IME-driven clipboard inserts
      // either, so this is the keyboard-agnostic fallback: a big jump in
      // text length within a single event, regardless of what (if
      // anything) the keyboard reports.
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "", unresolvedFacets: [] });
      element.handleInput(getFirstPost(element).id, {
        detail: {
          text: "check this out https://example.com/article",
          facets: [makeLinkFacet("https://example.com/article")],
          inputType: null,
        },
      });
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://example.com/article",
      );
    });

    it("attaches an external link embed when a trailing space follows a typed link", () => {
      const element = createPostComposer();
      connectElement(element);
      const facet = makeLinkFacet("https://example.com");
      patchFirstPost(element, {
        text: "https://example.com",
        unresolvedFacets: [facet],
      });
      element.handleInput(getFirstPost(element).id, {
        detail: {
          text: "https://example.com ",
          facets: [facet],
          inputType: "insertText",
        },
      });
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://example.com",
      );
    });

    it("still waits for a trailing space when a link facet completes via a single ordinary keystroke", () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        text: "https://example.co",
        unresolvedFacets: [],
      });
      element.handleInput(getFirstPost(element).id, {
        detail: {
          text: "https://example.com",
          facets: [makeLinkFacet("https://example.com")],
          inputType: null,
        },
      });
      assert.deepEqual(getFirstPost(element).externalLinkUrl, null);
    });

    it("does not attach an external link embed for a rejected URL", async () => {
      const element = createPostComposer();
      connectElement(element);
      getFirstPost(element).rejectedLinkEmbeds.add(
        "https://example.com/article",
      );
      pasteLink(element, "https://example.com/article");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert.deepEqual(getFirstPost(element).externalLinkUrl, null);
      assert.deepEqual(getFirstPost(element).external, null);
    });

    it("does not replace an existing external link embed", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { externalLinkUrl: "https://existing.com/page" });
      pasteLink(element, "https://example.com/article");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://existing.com/page",
      );
    });

    it("attaches a quote post instead of an external link embed for post links", async () => {
      const element = createPostComposer();
      connectElement(element);
      let loadedQuoteUrl = null;
      element.loadQuotedRecordFromLink = () => {
        loadedQuoteUrl = getFirstPost(element).quotedRecordUrl;
      };
      pasteLink(element, "https://bsky.app/profile/alice.test/post/3abc");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert.deepEqual(
        loadedQuoteUrl,
        "https://bsky.app/profile/alice.test/post/3abc",
      );
      assert.deepEqual(getFirstPost(element).externalLinkUrl, null);
    });

    it("does not attach a second quote post when one is already attached", async () => {
      const element = createPostComposer();
      connectElement(element);
      let loadCalled = false;
      element.loadQuotedRecordFromLink = () => {
        loadCalled = true;
      };
      patchFirstPost(element, {
        quotedRecordUrl: "https://bsky.app/profile/bob.test/post/3xyz",
      });
      pasteLink(element, "https://bsky.app/profile/alice.test/post/3abc");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert(!loadCalled);
      assert.deepEqual(
        getFirstPost(element).quotedRecordUrl,
        "https://bsky.app/profile/bob.test/post/3xyz",
      );
    });
  });

  describe("PostComposer - record link embeds", () => {
    let element;

    beforeEach(() => {
      globalThis.fetch = () => Promise.resolve({ ok: false });
      element = createPostComposer();
      element.identityResolver = {
        resolveHandle: async () => "did:plc:creator1",
      };
      element.dataLayer = makeTestDataLayer();
      stubRecordLinkResolution(element.dataLayer);
      connectElement(element);
    });

    afterEach(() => {
      delete globalThis.fetch;
    });

    function inputLink(url) {
      const facet = makeLinkFacet(url);
      patchFirstPost(element, { unresolvedFacets: [facet] });
      element.handleInput(getFirstPost(element).id, {
        detail: { text: `check ${url} `, facets: [facet] },
      });
      // one tick for the record load to resolve, one for the render effect
      return new Promise((resolve) => setTimeout(resolve, 0)).then(nextFrame);
    }

    it("preserves quotedRecord set before connectedCallback and renders its preview", () => {
      const preSeeded = document.createElement("post-composer");
      preSeeded.dataLayer = element.dataLayer;
      preSeeded.currentUser = element.currentUser;
      preSeeded.pluginService = element.pluginService;
      preSeeded.quotedRecord = {
        $type: "app.bsky.feed.defs#generatorView",
        uri: "at://did:plc:creator1/app.bsky.feed.generator/cool-feed",
        cid: "feedcid",
        displayName: "Cool Feed",
        creator: { did: "did:plc:creator1", handle: "creator1.test" },
      };
      connectElement(preSeeded);
      assert.deepEqual(
        preSeeded.quotedRecord.$type,
        "app.bsky.feed.defs#generatorView",
      );
      assert(
        preSeeded.querySelector(
          ".post-composer-embed-preview .feed-generator-embed",
        ) !== null,
      );
    });

    it("attaches a quoted post embed from a pasted post URL", async () => {
      await inputLink("https://bsky.app/profile/creator1.test/post/3abc");
      assert.deepEqual(
        element.quotedRecord.$type,
        "app.bsky.embed.record#viewRecord",
      );
      assert.deepEqual(
        element.quotedRecord.uri,
        "at://did:plc:creator1/app.bsky.feed.post/3abc",
      );
      assert(
        element.querySelector(".post-composer-embed-preview .quoted-post") !==
          null,
      );
    });

    it("resolves DID-form URLs without handle resolution", async () => {
      element.identityResolver = {
        resolveHandle: async () => {
          throw new Error("should not be called");
        },
      };
      await inputLink(
        "https://bsky.app/profile/did:plc:creator1/feed/cool-feed",
      );
      assert.deepEqual(
        element.quotedRecord.uri,
        "at://did:plc:creator1/app.bsky.feed.generator/cool-feed",
      );
    });

    it("attaches a feed generator embed from a pasted feed URL", async () => {
      await inputLink("https://bsky.app/profile/creator1.test/feed/cool-feed");
      assert.deepEqual(
        element.quotedRecord.$type,
        "app.bsky.feed.defs#generatorView",
      );
      assert.deepEqual(
        element.quotedRecord.uri,
        "at://did:plc:creator1/app.bsky.feed.generator/cool-feed",
      );
      assert(
        element.querySelector(
          ".post-composer-embed-preview .feed-generator-embed",
        ) !== null,
      );
      assert.deepEqual(getFirstPost(element).externalLinkUrl, null);
    });

    it("attaches a list embed from a pasted list URL", async () => {
      await inputLink("https://bsky.app/profile/creator1.test/lists/cool-list");
      assert.deepEqual(
        element.quotedRecord.$type,
        "app.bsky.graph.defs#listView",
      );
      assert.deepEqual(
        element.quotedRecord.uri,
        "at://did:plc:creator1/app.bsky.graph.list/cool-list",
      );
      assert(
        element.querySelector(".post-composer-embed-preview .list-embed") !==
          null,
      );
    });

    it("attaches a starter pack embed from a bsky.app starter-pack URL", async () => {
      await inputLink("https://bsky.app/starter-pack/creator1.test/cool-pack");
      assert.deepEqual(
        element.quotedRecord.$type,
        "app.bsky.graph.defs#starterPackViewBasic",
      );
      assert.deepEqual(
        element.quotedRecord.uri,
        "at://did:plc:creator1/app.bsky.graph.starterpack/cool-pack",
      );
      assert(
        element.querySelector(
          ".post-composer-embed-preview .starter-pack-embed",
        ) !== null,
      );
    });

    it("attaches a starter pack embed from a profile starter-pack URL", async () => {
      await inputLink(
        "https://bsky.app/profile/creator1.test/starter-pack/cool-pack",
      );
      assert.deepEqual(
        element.quotedRecord.$type,
        "app.bsky.graph.defs#starterPackViewBasic",
      );
    });

    it("treats unrecognized in-app URLs as external links", async () => {
      await inputLink("https://bsky.app/profile/creator1.test/follows");
      assert.deepEqual(element.quotedRecord, null);
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://bsky.app/profile/creator1.test/follows",
      );
    });

    it("does not attach a second record embed when one is attached", async () => {
      await inputLink("https://bsky.app/profile/creator1.test/feed/cool-feed");
      await inputLink("https://bsky.app/profile/creator1.test/lists/cool-list");
      assert.deepEqual(
        element.quotedRecord.$type,
        "app.bsky.feed.defs#generatorView",
      );
      assert.deepEqual(
        getFirstPost(element).quotedRecordUrl,
        "https://bsky.app/profile/creator1.test/feed/cool-feed",
      );
    });

    it("does not start a second record load while one is pending", async () => {
      let feedLoadCount = 0;
      let listLoadCount = 0;
      element.dataLayer.declarative.ensureFeedGenerator = () => {
        feedLoadCount++;
        return new Promise(() => {});
      };
      element.dataLayer.declarative.ensureList = () => {
        listLoadCount++;
        return new Promise(() => {});
      };
      await inputLink("https://bsky.app/profile/creator1.test/feed/cool-feed");
      await inputLink("https://bsky.app/profile/creator1.test/lists/cool-list");
      assert.deepEqual(feedLoadCount, 1);
      assert.deepEqual(listLoadCount, 0);
      assert.deepEqual(
        getFirstPost(element).quotedRecordUrl,
        "https://bsky.app/profile/creator1.test/feed/cool-feed",
      );
      assert.deepEqual(element.quotedRecord, null);
    });

    it("ignores a record load that resolves after the embed was cleared", async () => {
      let resolveLoad = null;
      element.dataLayer.declarative.ensureFeedGenerator = () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        });
      await inputLink("https://bsky.app/profile/creator1.test/feed/cool-feed");
      element.handleQuotedEmbedPreviewClose(getFirstPost(element).id);
      resolveLoad({
        uri: "at://did:plc:creator1/app.bsky.feed.generator/cool-feed",
        cid: "feedcid",
        displayName: "Cool Feed",
        creator: { did: "did:plc:creator1", handle: "creator1.test" },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(element.quotedRecord, null);
      assert.deepEqual(
        element.querySelector(".post-composer-embed-preview"),
        null,
      );
    });

    it("rejects the URL when the record fails to load", async () => {
      const originalError = console.error;
      console.error = () => {};
      try {
        element.dataLayer.declarative.ensureFeedGenerator = async () => {
          throw new Error("not found");
        };
        const url = "https://bsky.app/profile/creator1.test/feed/cool-feed";
        await inputLink(url);
        assert.deepEqual(element.quotedRecord, null);
        assert.deepEqual(getFirstPost(element).quotedRecordUrl, null);
        assert(getFirstPost(element).rejectedLinkEmbeds.has(url));
      } finally {
        console.error = originalError;
      }
    });

    it("rejects a pasted post URL whose author disabled quotes", async () => {
      const ensurePost = element.dataLayer.declarative.ensurePost;
      element.dataLayer.declarative.ensurePost = async (uri) => ({
        ...(await ensurePost(uri)),
        viewer: { embeddingDisabled: true },
      });
      const url = "https://bsky.app/profile/creator1.test/post/3abc";
      await inputLink(url);
      assert.deepEqual(element.quotedRecord, null);
      assert.deepEqual(getFirstPost(element).quotedRecordUrl, null);
      assert(getFirstPost(element).rejectedLinkEmbeds.has(url));
      assert.deepEqual(
        element.querySelector(".post-composer-embed-preview"),
        null,
      );
    });

    it("clears the record embed when the preview is closed", async () => {
      await inputLink("https://bsky.app/profile/creator1.test/feed/cool-feed");
      element.handleQuotedEmbedPreviewClose(getFirstPost(element).id);
      await nextFrame();
      assert.deepEqual(element.quotedRecord, null);
      assert.deepEqual(getFirstPost(element).quotedRecordUrl, null);
      assert.deepEqual(
        element.querySelector(".post-composer-embed-preview"),
        null,
      );
    });

    it("sends the record embed as quotedRecord", async () => {
      await inputLink("https://bsky.app/profile/creator1.test/feed/cool-feed");
      patchFirstPost(element, { text: "check this feed" });
      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      await element.send();
      assert.deepEqual(
        receivedDetail.posts[0].quotedRecord,
        element.quotedRecord,
      );
    });

    it("attaches a record embed instead of an external link when pasted", async () => {
      let loadedRecordUrl = null;
      element.loadQuotedRecordFromLink = () => {
        loadedRecordUrl = getFirstPost(element).quotedRecordUrl;
      };
      const url = "https://bsky.app/profile/creator1.test/feed/cool-feed";
      element.handleInput(getFirstPost(element).id, {
        detail: {
          text: url,
          facets: [makeLinkFacet(url)],
          inputType: "insertFromPaste",
        },
      });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      assert.deepEqual(
        loadedRecordUrl,
        "https://bsky.app/profile/creator1.test/feed/cool-feed",
      );
      assert.deepEqual(getFirstPost(element).externalLinkUrl, null);
    });
  });

  describe("PostComposer - drafts", () => {
    it("renders the Drafts button for new posts", () => {
      const element = createPostComposer();
      connectElement(element);
      assert(
        element.querySelector('[data-testid="composer-drafts-button"]') !==
          null,
      );
    });

    it("renders the Drafts button for replies", () => {
      const element = createPostComposer();
      element.replyTo = {
        author: { handle: "user.bsky.social", displayName: "User" },
        record: { text: "Original post", createdAt: new Date().toISOString() },
        indexedAt: new Date().toISOString(),
      };
      connectElement(element);
      assert(
        element.querySelector('[data-testid="composer-drafts-button"]') !==
          null,
      );
    });

    it("starts clean and marks dirty on input", () => {
      const element = createPostComposer();
      connectElement(element);
      assert.deepEqual(element._isDirty, false);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      assert.deepEqual(element._isDirty, true);
    });

    it("markSaved records the draft id and key set", () => {
      const element = createPostComposer();
      connectElement(element);
      element.markSaved("draft-1", ["image:a"]);
      assert.deepEqual(element._draftId, "draft-1");
      assert.deepEqual([...element._originalLocalRefs], ["image:a"]);
    });

    it("closes without a prompt when a loaded draft is unmodified", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.mutations,
        "createDraft",
        async () => "draft-1",
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      assert.deepEqual(await element.saveDraft(), true);
      const result = await element.confirmClose();
      assert.deepEqual(result, true);
    });

    it("prompts with the save choice when there is unsaved content", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      const closing = element.confirmClose();
      await dismissChoiceModal();
      const result = await closing;
      assert.deepEqual(result, false);
    });

    it("closes when the prompt choice is discard", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      const closing = element.confirmClose();
      await chooseModal("discard");
      const result = await closing;
      assert.deepEqual(result, true);
    });

    it("saves and closes when the prompt choice is save", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const createDraft = mock.method(
        element.dataLayer.mutations,
        "createDraft",
        async () => "draft-9",
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      const closing = element.confirmClose();
      await chooseModal("save");
      const result = await closing;
      assert.deepEqual(result, true);
      assert.deepEqual(
        createDraft.mock.calls[0].arguments[0].draft.posts[0].text,
        "hello",
      );
      assert.deepEqual(element._draftId, "draft-9");
      assert.deepEqual(element._isDirty, false);
    });

    it("offers only discard when the text is over the draft limit", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "x".repeat(1001), facets: [] },
      });
      const closing = element.confirmClose();
      await respondToConfirm(true);
      const result = await closing;
      assert.deepEqual(result, true);
    });

    it("saveDraft updates in place when a draft id is set", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(element.dataLayer.mutations, "createDraft", async () => {
        throw new Error("createDraft should not be called for an update");
      });
      const updateDraft = mock.method(
        element.dataLayer.mutations,
        "updateDraft",
        async () => {},
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "edited", facets: [] },
      });
      element._draftId = "draft-1";
      element._originalLocalRefs = new Set(["image:old"]);
      const result = await element.saveDraft();
      assert.deepEqual(result, true);
      const savedArgs = updateDraft.mock.calls[0].arguments[0];
      assert.deepEqual(savedArgs.draftId, "draft-1");
      assert.deepEqual(savedArgs.pruneLocalRefs, ["image:old"]);
      assert.deepEqual([...element._originalLocalRefs], []);
    });

    it("saveDraft allows text at exactly 1000 graphemes", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.mutations,
        "createDraft",
        async () => "draft-1",
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "x".repeat(1000), facets: [] },
      });
      assert.deepEqual(await element.saveDraft(), true);
    });

    it("saveDraft surfaces the specific draft-limit error copy", async () => {
      const originalError = console.error;
      console.error = () => {};
      try {
        document.querySelectorAll(".toast").forEach((toast) => toast.remove());
        const element = createPostComposer();
        element.dataLayer = makeTestDataLayer();
        mock.method(element.dataLayer.mutations, "createDraft", async () => {
          throw new ApiError({
            status: 400,
            statusText: "Bad Request",
            data: { error: "DraftLimitReached" },
            headers: {},
            url: "",
          });
        });
        connectElement(element);
        element.handleInput(getFirstPost(element).id, {
          detail: { text: "hello", facets: [] },
        });
        assert.deepEqual(await element.saveDraft(), false);
        await waitFor(() =>
          [...document.querySelectorAll(".toast")].some((toast) =>
            toast.textContent.includes("maximum number of drafts"),
          ),
        );
      } finally {
        console.error = originalError;
      }
    });

    it("saveDraft refuses over-limit text without calling the mutation", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const createDraft = mock.method(
        element.dataLayer.mutations,
        "createDraft",
        async () => {},
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "x".repeat(1001), facets: [] },
      });
      const result = await element.saveDraft();
      assert.deepEqual(result, false);
      assert.deepEqual(createDraft.mock.callCount(), 0);
    });

    it("saveDraft surfaces failure and stays dirty", async () => {
      const originalError = console.error;
      console.error = () => {};
      try {
        const element = createPostComposer();
        element.dataLayer = makeTestDataLayer();
        mock.method(element.dataLayer.mutations, "createDraft", async () => {
          throw new Error("boom");
        });
        connectElement(element);
        element.handleInput(getFirstPost(element).id, {
          detail: { text: "hello", facets: [] },
        });
        const result = await element.saveDraft();
        assert.deepEqual(result, false);
        assert.deepEqual(element._draftId, null);
        assert.deepEqual(element._isDirty, true);
      } finally {
        console.error = originalError;
      }
    });

    it("saveDraft writes minted image keys back onto composer state", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.mutations,
        "createDraft",
        async () => "draft-1",
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "with image", facets: [] },
      });
      patchFirstPost(element, { images: [makeSelectedImage("data:a")] });
      const result = await element.saveDraft();
      assert.deepEqual(result, true);
      const image = getFirstPost(element).images[0];
      assert(image.localRefPath.startsWith("image:"));
    });

    it("stays dirty when edits land while a save is in flight", async () => {
      const element = createPostComposer();
      let resolveCreate;
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.mutations,
        "createDraft",
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve;
          }),
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      const savePromise = element.saveDraft();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello edited", facets: [] },
      });
      resolveCreate("draft-1");
      assert.deepEqual(await savePromise, true);
      assert.deepEqual(element._draftId, "draft-1");
      assert.deepEqual(element._isDirty, true);
    });

    it("does not misassign minted keys to images added during a save", async () => {
      const element = createPostComposer();
      let resolveCreate;
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.mutations,
        "createDraft",
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve;
          }),
      );
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "with image", facets: [] },
      });
      const originalImage = makeSelectedImage("data:a");
      patchFirstPost(element, { images: [originalImage] });
      const savePromise = element.saveDraft();
      const addedImage = makeSelectedImage("data:b");
      patchFirstPost(element, { images: [addedImage, originalImage] });
      resolveCreate("draft-1");
      assert.deepEqual(await savePromise, true);
      const [first, second] = getFirstPost(element).images;
      assert.deepEqual(first.localRefPath, null);
      assert(second.localRefPath.startsWith("image:"));
    });

    it("treats content as a new post after the loaded draft is deleted", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const createDraft = mock.method(
        element.dataLayer.mutations,
        "createDraft",
        async () => "draft-2",
      );
      mock.method(element.dataLayer.mutations, "updateDraft", async () => {
        throw new Error("updateDraft should not be called after deletion");
      });
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      element.markSaved("draft-1", ["image:a"]);
      element._isDirty = false;
      element.handleDraftDeleted("draft-1");
      assert.deepEqual(element._draftId, null);
      assert.deepEqual(element._originalLocalRefs, null);
      assert.deepEqual(element._isDirty, true);
      assert.deepEqual(await element.saveDraft(), true);
      assert.deepEqual(createDraft.mock.callCount(), 1);
      assert.deepEqual(element._draftId, "draft-2");
    });

    it("ignores deletions of drafts other than the loaded one", () => {
      const element = createPostComposer();
      connectElement(element);
      element.markSaved("draft-1", ["image:a"]);
      element.handleDraftDeleted("draft-2");
      assert.deepEqual(element._draftId, "draft-1");
      assert.deepEqual([...element._originalLocalRefs], ["image:a"]);
    });

    it("clearComposer resets content and draft state", () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      patchFirstPost(element, { images: [makeSelectedImage("data:a")] });
      element.markSaved("draft-1", ["image:a"]);
      element.clearComposer();
      assert.deepEqual(getFirstPost(element).text, "");
      assert.deepEqual(getFirstPost(element).images, []);
      assert.deepEqual(element._draftId, null);
      assert.deepEqual(element._originalLocalRefs, null);
      assert.deepEqual(element._isDirty, false);
      assert.deepEqual(element.querySelector("rich-text-input").text, "");
    });

    it("restoreFromDraft seeds text, external link, and quote, and ends clean", async () => {
      globalThis.fetch = () => Promise.resolve({ ok: false });
      try {
        const element = createPostComposer();
        element.dataLayer = makeTestDataLayer();
        mock.method(
          element.dataLayer.declarative,
          "ensurePost",
          async (uri) => ({
            uri,
            cid: "postcid",
            author: {
              did: "did:plc:creator1",
              handle: "creator1.test",
              displayName: "Creator One",
              avatar: null,
            },
            record: { text: "Quoted", createdAt: "2025-01-01T00:00:00Z" },
            indexedAt: "2025-01-01T00:00:00.000Z",
            labels: [],
          }),
        );
        connectElement(element);
        element.open();
        const draftView = {
          id: "draft-1",
          draft: {
            deviceId: "another-device",
            deviceName: "Web",
            posts: [
              {
                text: "restored text",
                embedExternals: [{ uri: "https://example.com/article" }],
                embedRecords: [
                  {
                    record: {
                      uri: "at://did:plc:creator1/app.bsky.feed.post/3abc",
                      cid: "postcid",
                    },
                  },
                ],
              },
            ],
          },
        };
        await element.restoreFromDraft(draftView);
        assert.deepEqual(getFirstPost(element).text, "restored text");
        assert.deepEqual(
          element.querySelector("rich-text-input").text,
          "restored text",
        );
        assert.deepEqual(
          getFirstPost(element).external.url,
          "https://example.com/article",
        );
        assert.deepEqual(
          element.quotedRecord.uri,
          "at://did:plc:creator1/app.bsky.feed.post/3abc",
        );
        assert.deepEqual(element._draftId, "draft-1");
        assert.deepEqual(element._isDirty, false);
      } finally {
        delete globalThis.fetch;
      }
    });

    describe("reply drafts", () => {
      const replyTargetUri = "at://did:plc:creator1/app.bsky.feed.post/target";

      function makeReplyTarget(uri) {
        return {
          uri,
          cid: "targetcid",
          author: {
            did: "did:plc:creator1",
            handle: "creator1.test",
            displayName: "Creator One",
            avatar: null,
          },
          record: { text: "Target", createdAt: "2025-01-01T00:00:00Z" },
          indexedAt: "2025-01-01T00:00:00.000Z",
          labels: [],
        };
      }

      function makeDraftView({ replyToUri = null, text = "draft text" } = {}) {
        return {
          id: "draft-1",
          draft: {
            deviceId: "another-device",
            deviceName: "Web",
            posts: [{ text }],
            ...(replyToUri ? { replyToUri } : {}),
          },
        };
      }

      function getSubmitState(element) {
        return element
          .querySelector('[data-testid="composer-submit-button"]')
          .getAttribute("data-teststate");
      }

      it("turns a new post into a reply to the draft's target", async () => {
        const element = createPostComposer();
        mock.method(element.dataLayer.declarative, "ensurePost", async (uri) =>
          makeReplyTarget(uri),
        );
        connectElement(element);
        element.open();
        await element.restoreFromDraft(
          makeDraftView({ replyToUri: replyTargetUri }),
        );
        assert.deepEqual(element.replyTo.uri, replyTargetUri);
        assert(element.querySelector(".reply-to") !== null);
        assert.deepEqual(getSubmitState(element), "reply");
        let receivedDetail = null;
        element.addEventListener("send-post", (e) => {
          receivedDetail = e.detail;
        });
        await element.send();
        assert.deepEqual(receivedDetail.replyTo.uri, replyTargetUri);
      });

      it("turns a reply into a new post when the draft isn't a reply", async () => {
        const element = createPostComposer();
        element.replyTo = makeReplyTarget(replyTargetUri);
        connectElement(element);
        element.open();
        await element.restoreFromDraft(makeDraftView());
        assert.deepEqual(element.replyTo, null);
        assert.deepEqual(element.querySelector(".reply-to"), null);
        assert.deepEqual(getSubmitState(element), "post");
      });

      it("restores the draft as a new post with a warning when the target can't be loaded", async () => {
        const element = createPostComposer();
        element.replyTo = makeReplyTarget(
          "at://did:plc:other/app.bsky.feed.post/other",
        );
        mock.method(element.dataLayer.declarative, "ensurePost", async () => {
          throw new Error("Post not found");
        });
        connectElement(element);
        element.open();
        await element.restoreFromDraft(
          makeDraftView({ replyToUri: replyTargetUri, text: "kept text" }),
        );
        assert.deepEqual(getFirstPost(element).text, "kept text");
        assert.deepEqual(element._draftId, "draft-1");
        assert.deepEqual(element.replyTo, null);
        assert.deepEqual(element.querySelector(".reply-to"), null);
        assert.deepEqual(getSubmitState(element), "post");
        assert(document.querySelector('[data-testid="toast"]') !== null);
      });

      it("keeps the unloaded reply target when the draft is re-saved", async () => {
        const element = createPostComposer();
        element.dataLayer = makeTestDataLayer();
        mock.method(element.dataLayer.declarative, "ensurePost", async () => {
          throw new Error("Post not found");
        });
        const updateDraft = mock.method(
          element.dataLayer.mutations,
          "updateDraft",
          async () => {},
        );
        connectElement(element);
        element.open();
        await element.restoreFromDraft(
          makeDraftView({ replyToUri: replyTargetUri }),
        );
        element.handleInput(getFirstPost(element).id, {
          detail: { text: "edited", facets: [] },
        });
        assert.deepEqual(await element.saveDraft(), true);
        const { draft } = updateDraft.mock.calls[0].arguments[0];
        assert.deepEqual(draft.replyToUri, replyTargetUri);

        element.clearComposer();
        assert.deepEqual(element.buildDraftSnapshot().replyToUri, null);
      });
    });

    it("re-saving a draft restored from another device keeps its media embeds", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const updateDraft = mock.method(
        element.dataLayer.mutations,
        "updateDraft",
        async () => {},
      );
      connectElement(element);
      const galleryItems = [
        {
          $type: "app.bsky.draft.defs#draftEmbedImage",
          alt: "an image",
          localRef: {
            $type: "app.bsky.draft.defs#draftEmbedLocalRef",
            path: "image:foreign",
          },
        },
      ];
      const videoEmbed = {
        $type: "app.bsky.draft.defs#draftEmbedVideo",
        localRef: {
          $type: "app.bsky.draft.defs#draftEmbedLocalRef",
          path: "video:video/mp4:foreign.mp4",
        },
      };
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: "another-device",
          deviceName: "Web",
          posts: [
            {
              text: "foreign media",
              embedGallery: {
                $type: "app.bsky.draft.defs#draftEmbedGallery",
                items: galleryItems,
              },
              embedVideos: [videoEmbed],
            },
          ],
        },
      });
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "foreign media edited", facets: [] },
      });
      assert.deepEqual(await element.saveDraft(), true);
      const savedArgs = updateDraft.mock.calls[0].arguments[0];
      assert.deepEqual(
        savedArgs.draft.posts[0].embedGallery.items,
        galleryItems,
      );
      assert.deepEqual(savedArgs.draft.posts[0].embedVideos, [videoEmbed]);
      assert.deepEqual(savedArgs.pruneLocalRefs, []);
    });

    it("re-saving keeps the video embed when its local bytes are missing", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const updateDraft = mock.method(
        element.dataLayer.mutations,
        "updateDraft",
        async () => {},
      );
      mock.method(
        element.dataLayer.draftMediaStore,
        "readBlob",
        async () => null,
      );
      connectElement(element);
      const videoEmbed = {
        $type: "app.bsky.draft.defs#draftEmbedVideo",
        localRef: {
          $type: "app.bsky.draft.defs#draftEmbedLocalRef",
          path: "video:video/mp4:evicted.mp4",
        },
      };
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: getDraftDeviceId(),
          deviceName: "Web",
          posts: [{ text: "video draft", embedVideos: [videoEmbed] }],
        },
      });
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "video draft edited", facets: [] },
      });
      assert.deepEqual(await element.saveDraft(), true);
      const savedArgs = updateDraft.mock.calls[0].arguments[0];
      assert.deepEqual(savedArgs.draft.posts[0].embedVideos, [videoEmbed]);
      assert.deepEqual(savedArgs.pruneLocalRefs, []);
    });

    it("composer media replaces unrestored media on save", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const updateDraft = mock.method(
        element.dataLayer.mutations,
        "updateDraft",
        async () => {},
      );
      connectElement(element);
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: "another-device",
          deviceName: "Web",
          posts: [
            {
              text: "foreign media",
              embedGallery: {
                $type: "app.bsky.draft.defs#draftEmbedGallery",
                items: [
                  {
                    $type: "app.bsky.draft.defs#draftEmbedImage",
                    localRef: {
                      $type: "app.bsky.draft.defs#draftEmbedLocalRef",
                      path: "image:foreign",
                    },
                  },
                ],
              },
            },
          ],
        },
      });
      patchFirstPost(element, { images: [makeSelectedImage("data:new")] });
      assert.deepEqual(await element.saveDraft(), true);
      const savedArgs = updateDraft.mock.calls[0].arguments[0];
      const items = savedArgs.draft.posts[0].embedGallery.items;
      assert.deepEqual(items.length, 1);
      assert(items[0].localRef.path !== "image:foreign");
      assert.deepEqual(savedArgs.pruneLocalRefs, ["image:foreign"]);
    });

    it("send includes the draft id and local refs for publish cleanup", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      element.markSaved("draft-1", ["image:a"]);
      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      await element.send();
      assert.deepEqual(receivedDetail.draft, {
        draftId: "draft-1",
        localRefs: ["image:a"],
      });
    });
  });

  describe("PostComposer - threads", () => {
    function getPosts(element) {
      return element.state.$posts.get();
    }

    it("adds a new post after the active post and focuses it", () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      const posts = getPosts(element);
      assert.deepEqual(posts.length, 2);
      assert.deepEqual(posts[1].text, "");
      assert.deepEqual(element.state.$activePostIndex.get(), 1);
      assert.deepEqual(element.querySelectorAll("rich-text-input").length, 2);
    });

    it("does not add a post while the active post is empty", () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleAddPost();
      assert.deepEqual(getPosts(element).length, 1);
    });

    it("hides the add button while the active post is empty", async () => {
      const element = createPostComposer();
      connectElement(element);
      assert.deepEqual(
        element.querySelector('[data-testid="composer-add-post-button"]'),
        null,
      );
      patchFirstPost(element, { text: "content" });
      await nextFrame();
      assert(
        element.querySelector('[data-testid="composer-add-post-button"]') !==
          null,
      );
    });

    it("inserts after the active post rather than at the end", () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first" });
      element.handleAddPost();
      const secondId = getPosts(element)[1].id;
      element._updatePost(secondId, { text: "second" });
      element.handleActivatePost(0);
      element.handleAddPost();
      const posts = getPosts(element);
      assert.deepEqual(posts.length, 3);
      assert.deepEqual(posts[0].text, "first");
      assert.deepEqual(posts[1].text, "");
      assert.deepEqual(posts[2].text, "second");
      assert.deepEqual(element.state.$activePostIndex.get(), 1);
    });

    it("shows Post All and per-post state attributes for threads", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      await nextFrame();
      const submitButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert.deepEqual(submitButton.dataset.teststate, "post-all");
      const postElements = element.querySelectorAll(
        '[data-testid="composer-post"]',
      );
      assert.deepEqual(postElements[0].dataset.teststate, "inactive");
      assert.deepEqual(postElements[1].dataset.teststate, "active");
    });

    it("removes an empty post without prompting", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      await element.handleRemovePost(getPosts(element)[1].id);
      assert.deepEqual(getPosts(element).length, 1);
      assert.deepEqual(element.state.$activePostIndex.get(), 0);
    });

    it("prompts before removing a post with content", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      const secondId = getPosts(element)[1].id;
      element._updatePost(secondId, { text: "second post" });

      const declinedRemoval = element.handleRemovePost(secondId);
      await respondToConfirm(false);
      await declinedRemoval;
      assert.deepEqual(getPosts(element).length, 2);

      const confirmedRemoval = element.handleRemovePost(secondId);
      await respondToConfirm(true);
      await confirmedRemoval;
      assert.deepEqual(getPosts(element).length, 1);
      assert.deepEqual(getPosts(element)[0].text, "first post");
      assert.deepEqual(element.state.$activePostIndex.get(), 0);
    });

    it("never removes the last remaining post", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "only post" });
      await element.handleRemovePost(getFirstPost(element).id);
      assert.deepEqual(getPosts(element).length, 1);
    });

    it("silently trims trailing empty posts on send", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      await element.send();
      assert.deepEqual(receivedDetail.posts.length, 1);
      assert.deepEqual(receivedDetail.posts[0].postText, "first post");
    });

    it("prompts to skip a mid-thread empty post", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      element._updatePost(getPosts(element)[1].id, { text: "third post" });
      element.handleActivatePost(0);
      element.handleAddPost();
      assert.deepEqual(getPosts(element).length, 3);

      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });

      const declinedSend = element.send();
      await respondToConfirm(false);
      await declinedSend;
      assert.deepEqual(receivedDetail, null);
      assert.deepEqual(element.state.$isSending.get(), false);

      const confirmedSend = element.send();
      await respondToConfirm(true);
      await confirmedSend;
      assert.deepEqual(
        receivedDetail.posts.map((post) => post.postText),
        ["first post", "third post"],
      );
    });

    it("blocks send while any non-empty post is over the limit", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      element._updatePost(getPosts(element)[1].id, { text: "x".repeat(301) });
      let fired = false;
      element.addEventListener("send-post", () => {
        fired = true;
      });
      await element.send();
      assert(!fired);
      await nextFrame();
      const submitButton = element.querySelector(
        '[data-testid="composer-submit-button"]',
      );
      assert(submitButton.disabled);
    });

    it("keeps thread text in the inputs after a structural change", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      const posts = getPosts(element);
      element._updatePost(posts[1].id, { text: "second post" });
      element._syncInputsFromState();
      element.handleActivatePost(0);
      element.handleAddPost();
      await nextFrame();
      const latestPosts = getPosts(element);
      const lastInput = element.querySelector(
        `[data-post-id="${latestPosts[2].id}"] rich-text-input`,
      );
      assert.deepEqual(lastInput.text, "second post");
    });
  });

  describe("PostComposer - addMediaFiles", () => {
    it("routes image files to addImageFiles", async () => {
      const element = createPostComposer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeImageFile()]);
      assert.deepEqual(getFirstPost(element).images.length, 1);
    });

    it("rejects mixed image and video files", async () => {
      const element = createPostComposer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [
        makeImageFile(),
        makeVideoFile(),
      ]);
      assert.deepEqual(getFirstPost(element).images.length, 0);
      assert.deepEqual(getFirstPost(element).video, null);
    });

    it("rejects a GIF mixed with still images", async () => {
      const element = createPostComposer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [
        makeImageFile(),
        makeGifFile(),
      ]);
      assert.deepEqual(getFirstPost(element).images.length, 0);
      assert.deepEqual(getFirstPost(element).video, null);
    });

    it("rejects unsupported file types without adding anything", async () => {
      const element = createPostComposer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [
        makeImageFile(),
        { name: "note.txt", type: "text/plain" },
      ]);
      assert.deepEqual(getFirstPost(element).images.length, 0);
    });

    it("returns early on empty input", async () => {
      const element = createPostComposer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, []);
      assert.deepEqual(getFirstPost(element).images.length, 0);
      assert.deepEqual(getFirstPost(element).video, null);
    });
  });

  function toastText() {
    return [...document.querySelectorAll(".toast")]
      .map((toast) => toast.textContent)
      .join(" ");
  }

  function makeGeneratorRecord() {
    return {
      $type: "app.bsky.feed.defs#generatorView",
      uri: "at://did:plc:creator1/app.bsky.feed.generator/cool-feed",
      cid: "feedcid",
      displayName: "Cool Feed",
      creator: { did: "did:plc:creator1", handle: "creator1.test" },
    };
  }

  // JSDOM can't decode video files: mint fake object URLs and fire
  // loadedmetadata (or error) on any <video> created by readVideoMetadata.
  function installVideoEnvStubs() {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalCreateElement = document.createElement;
    const controls = {
      metadataShouldFail: false,
      revokedUrls: [],
    };
    const originalImage = globalThis.Image;
    URL.createObjectURL = () => "blob:mock";
    URL.revokeObjectURL = (url) => controls.revokedUrls.push(url);
    globalThis.Image = class {
      naturalWidth = 320;
      naturalHeight = 240;
      set src(_url) {
        setTimeout(() => {
          if (controls.metadataShouldFail) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        }, 0);
      }
    };
    document.createElement = function (tagName, ...args) {
      const created = originalCreateElement.call(this, tagName, ...args);
      if (String(tagName).toLowerCase() === "video") {
        setTimeout(() => {
          if (controls.metadataShouldFail) {
            created.onerror?.();
          } else {
            created.onloadedmetadata?.();
          }
        }, 0);
      }
      return created;
    };
    controls.restore = () => {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      document.createElement = originalCreateElement;
      globalThis.Image = originalImage;
    };
    return controls;
  }

  function makeVideoDataLayer({
    statuses = [
      {
        state: "JOB_STATE_COMPLETED",
        progress: 100,
        blob: { $type: "blob", ref: "blobref" },
      },
    ],
    limits = { canUpload: true },
  } = {}) {
    let statusIndex = 0;
    const statusCalls = [];
    const dataLayer = makeTestDataLayer({
      api: {
        getVideoUploadLimits: async () => limits,
        uploadVideoBlob: async () => ({ jobId: "job-1" }),
        getVideoJobStatus: async () => {
          const status = statuses[Math.min(statusIndex++, statuses.length - 1)];
          statusCalls.push(status);
          return status;
        },
      },
    });
    dataLayer.statusCalls = statusCalls;
    return dataLayer;
  }

  function getVideoOverlay(element) {
    return element.querySelector('[data-testid="composer-video-overlay"]');
  }

  describe("PostComposer - media preview actions", () => {
    let originalRevokeObjectURL;
    let revokedUrls;

    beforeEach(() => {
      originalRevokeObjectURL = URL.revokeObjectURL;
      revokedUrls = [];
      URL.revokeObjectURL = (url) => revokedUrls.push(url);
    });

    afterEach(() => {
      URL.revokeObjectURL = originalRevokeObjectURL;
    });

    it("shows upload progress overlays on the video preview", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "uploading",
          progress: 0,
        },
      });
      await nextFrame();
      let overlay = getVideoOverlay(element);
      assert.deepEqual(overlay.dataset.teststate, "uploading");
      assert(overlay.querySelector(".loading-spinner") !== null);

      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "processing",
          progress: 0,
        },
      });
      await nextFrame();
      overlay = getVideoOverlay(element);
      assert.deepEqual(overlay.dataset.teststate, "processing");
      assert(!overlay.textContent.includes("%"));

      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "processing",
          progress: 40,
        },
      });
      await nextFrame();
      overlay = getVideoOverlay(element);
      assert.deepEqual(overlay.dataset.teststate, "processing");
      assert(overlay.textContent.includes("40%"));
    });

    it("shows the error overlay without a spinner and no overlay when done", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "error",
          error: "Too big",
        },
      });
      await nextFrame();
      let overlay = getVideoOverlay(element);
      assert.deepEqual(overlay.dataset.teststate, "error");
      assert(overlay.textContent.includes("Too big"));
      assert.deepEqual(overlay.querySelector(".loading-spinner"), null);

      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "error",
          error: null,
        },
      });
      await nextFrame();
      overlay = getVideoOverlay(element);
      assert.deepEqual(overlay.dataset.teststate, "error");
      assert.notDeepEqual(overlay.textContent.trim(), "");

      patchFirstPost(element, {
        video: { file: makeVideoFile(), previewUrl: "blob:x", status: "done" },
      });
      await nextFrame();
      assert.deepEqual(getVideoOverlay(element), null);
    });

    it("removes the video via the preview remove button", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "done",
          alt: "",
        },
        videoToken: Symbol("token"),
        draftVideoCaptions: [{ lang: "en" }],
      });
      await nextFrame();
      element
        .querySelector(".video-preview-item .image-preview-remove-button")
        .click();
      assert.deepEqual(getFirstPost(element).video, null);
      assert.deepEqual(getFirstPost(element).videoToken, null);
      assert.deepEqual(getFirstPost(element).draftVideoCaptions, null);
      assert.deepEqual(revokedUrls, ["blob:x"]);
      assert.deepEqual(element._isDirty, true);
      await nextFrame();
      assert.deepEqual(
        element.querySelector(".post-composer-video-preview"),
        null,
      );
    });

    it("removes an image via the preview remove button", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        images: [makeSelectedImage("data:a"), makeSelectedImage("data:b")],
      });
      await nextFrame();
      element.querySelector('[data-testid="composer-image-remove"]').click();
      const images = getFirstPost(element).images;
      assert.deepEqual(images.length, 1);
      assert.deepEqual(images[0].dataUrl, "data:b");
      assert.deepEqual(element._isDirty, true);
    });

    it("removes the clicked image by id when images share a data URL", async () => {
      const element = createPostComposer();
      connectElement(element);
      const images = makeSelectedImages(3);
      patchFirstPost(element, { images });
      await nextFrame();
      element
        .querySelectorAll('[data-testid="composer-image-remove"]')[1]
        .click();
      assert.deepEqual(getFirstPost(element).images, [images[0], images[2]]);
    });

    it("closes the external link preview and rejects the URL", async () => {
      const element = createPostComposer();
      connectElement(element);
      const url = "https://example.com/article";
      patchFirstPost(element, {
        externalLinkUrl: url,
        external: { url, title: url, description: "", image: "" },
      });
      await nextFrame();
      element
        .querySelector(
          ".post-composer-embed-preview .embed-preview-close-button",
        )
        .click();
      assert.deepEqual(getFirstPost(element).external, null);
      assert.deepEqual(getFirstPost(element).externalLinkUrl, null);
      assert(getFirstPost(element).rejectedLinkEmbeds.has(url));
      assert.deepEqual(element._isDirty, true);
    });

    it("closes the quoted record preview via its close button", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { quotedRecord: makeGeneratorRecord() });
      await nextFrame();
      element
        .querySelector(
          ".post-composer-embed-preview .embed-preview-close-button",
        )
        .click();
      assert.deepEqual(getFirstPost(element).quotedRecord, null);
      assert.deepEqual(element._isDirty, true);
    });

    it("removes the active thread post via its remove button", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      await nextFrame();
      element
        .querySelector(
          '[data-testid="composer-post"][data-teststate="active"] [data-testid="composer-remove-post-button"]',
        )
        .click();
      await waitFor(() => element.state.$posts.get().length === 1);
      assert.deepEqual(getFirstPost(element).text, "first post");
    });
  });

  describe("PostComposer - quotedRecord property", () => {
    it("setting quotedRecord after connect renders the preview", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.quotedRecord = makeGeneratorRecord();
      await nextFrame();
      assert.deepEqual(
        getFirstPost(element).quotedRecord.$type,
        "app.bsky.feed.defs#generatorView",
      );
      assert(
        element.querySelector(
          ".post-composer-embed-preview .feed-generator-embed",
        ) !== null,
      );
    });
  });

  describe("PostComposer - dialog chrome", () => {
    it("closes when the backdrop is clicked with no content", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(
        new globalThis.window.MouseEvent("click", { bubbles: true }),
      );
      await waitFor(() => !dialog.open);
    });

    it("dismissing the gif picker via its backdrop keeps the composer open", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer({
        api: { getFeaturedGifs: async () => ({ next: "", results: [] }) },
      });
      connectElement(element);
      element.open();
      element.querySelector('[data-testid="composer-gif-button"]').click();
      await nextFrame();
      const composerDialog = element.querySelector(".post-composer");
      const gifDialog = element.querySelector(".gif-picker-dialog");
      assert(gifDialog.open);
      gifDialog.dispatchEvent(
        new globalThis.window.MouseEvent("click", { bubbles: true }),
      );
      await waitFor(() => !gifDialog.open);
      assert(composerDialog.open);
    });

    it("closes on the dialog cancel event with no content", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const dialog = element.querySelector(".post-composer");
      dialog.dispatchEvent(new globalThis.window.Event("cancel"));
      await waitFor(() => !dialog.open);
    });

    it("closes from the Cancel button with no content", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      const dialog = element.querySelector(".post-composer");
      element.querySelector(".post-composer-cancel-button").click();
      await waitFor(() => !dialog.open);
    });

    it("stays open when the save prompt is dismissed from the Cancel button", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      element.querySelector(".post-composer-cancel-button").click();
      await dismissChoiceModal();
      await nextFrame();
      await nextFrame();
      assert(element.querySelector(".post-composer").open);
    });

    it("stays open when the file picker dispatches a cancel event", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      element
        .querySelector(".media-picker-input")
        .dispatchEvent(
          new globalThis.window.Event("cancel", { bubbles: true }),
        );
      await nextFrame();
      assert(element.querySelector(".post-composer").open);
    });
  });

  describe("PostComposer - confirmClose for replies", () => {
    function createReplyComposer() {
      const element = createPostComposer();
      element.replyTo = {
        uri: "at://did:plc:user/app.bsky.feed.post/original",
        cid: "originalcid",
        author: { handle: "user.bsky.social", displayName: "User" },
        record: { text: "Original post", createdAt: new Date().toISOString() },
        indexedAt: new Date().toISOString(),
      };
      connectElement(element);
      return element;
    }

    it("closes an empty reply without a prompt", async () => {
      const element = createReplyComposer();
      assert.deepEqual(await element.confirmClose(), true);
    });

    it("offers to discard a reply with content", async () => {
      const element = createReplyComposer();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "my reply", facets: [] },
      });
      const discardingClose = element.confirmClose();
      await chooseModal("discard");
      assert.deepEqual(await discardingClose, true);
      const dismissedClose = element.confirmClose();
      await dismissChoiceModal();
      assert.deepEqual(await dismissedClose, false);
    });

    it("saves a reply draft with its reply target", async () => {
      const element = createReplyComposer();
      const createDraft = mock.method(
        element.dataLayer.mutations,
        "createDraft",
        async () => "draft-1",
      );
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "my reply", facets: [] },
      });
      const closing = element.confirmClose();
      await chooseModal("save");
      assert.deepEqual(await closing, true);
      const { draft } = createDraft.mock.calls[0].arguments[0];
      assert.deepEqual(
        draft.replyToUri,
        "at://did:plc:user/app.bsky.feed.post/original",
      );
    });
  });

  describe("PostComposer - emoji picker", () => {
    it("opens the emoji picker from the button and toggles it closed", async () => {
      const element = createPostComposer();
      connectElement(element);
      const button = element.querySelector(".post-composer-emoji-button");
      const picker = element.querySelector("emoji-picker-dialog");
      button.click();
      assert.deepEqual(picker.isOpen, true);
      button.click();
      await nextFrame();
      assert.deepEqual(picker.isOpen, false);
    });

    it("inserts the selected emoji into the active input", async () => {
      const element = createPostComposer();
      connectElement(element);
      const richTextInput = element.querySelector("rich-text-input");
      richTextInput.setText("ab");
      element.querySelector(".post-composer-emoji-button").click();
      const picker = element.querySelector("emoji-picker-dialog");
      picker.dispatchEvent(
        new CustomEvent("select", { detail: { emoji: "😀" } }),
      );
      await nextFrame();
      assert(richTextInput.text.includes("😀"));
      assert.deepEqual(getFirstPost(element).text, richTextInput.text);
      assert.deepEqual(element._savedEmojiCursor, null);
      assert.deepEqual(picker.isOpen, false);
    });
  });

  describe("PostComposer - media picker", () => {
    it("clicks the hidden file input from the media button", () => {
      const element = createPostComposer();
      connectElement(element);
      const input = element.querySelector(".media-picker-input");
      const clickSpy = mock.fn();
      input.click = clickSpy;
      element.handleMediaButtonClick();
      assert.deepEqual(clickSpy.mock.callCount(), 1);
    });

    it("adds files from the file input change flow and clears the input", async () => {
      const element = createPostComposer();
      connectElement(element);
      const target = {
        files: [makeImageFile()],
        value: "C:\\fake\\pasted.png",
      };
      await element.handleMediaSelect({ target });
      assert.deepEqual(target.value, "");
      assert.deepEqual(getFirstPost(element).images.length, 1);
    });

    it("adding images rejects an attached external link embed", async () => {
      const element = createPostComposer();
      connectElement(element);
      const url = "https://example.com/article";
      patchFirstPost(element, {
        externalLinkUrl: url,
        external: { url, title: url, description: "", image: "" },
      });
      await element.addMediaFiles(getFirstPost(element).id, [makeImageFile()]);
      assert.deepEqual(getFirstPost(element).images.length, 1);
      assert.deepEqual(getFirstPost(element).external, null);
      assert.deepEqual(getFirstPost(element).externalLinkUrl, null);
      assert(getFirstPost(element).rejectedLinkEmbeds.has(url));
    });
  });

  describe("PostComposer - plugin image hooks", () => {
    const imagePayload = {
      dataUrl: "data:image/jpeg;base64,resized",
      mimeType: "image/jpeg",
      width: 10,
      height: 10,
    };

    function createHookedComposer(
      getComposerImageAltText,
      prepareImage = async () => imagePayload,
    ) {
      const element = createPostComposer();
      element.pluginService = makeTestPluginService({
        hasComposerImageListeners: () => true,
        getComposerImageAltText,
      });
      connectElement(element);
      element.open();
      if (prepareImage) element._prepareImagePayload = prepareImage;
      return element;
    }

    function createComposerWithImage() {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      element._prepareImagePayload = async () => imagePayload;
      const image = makeSelectedImage("data:a");
      patchFirstPost(element, { text: "Look at this", images: [image] });
      return { element, imageId: image.id };
    }

    function getSubmitButton(element) {
      return element.querySelector('[data-testid="composer-submit-button"]');
    }

    function getBusyIndicator(element) {
      return element.querySelector('[data-testid="composer-image-busy"]');
    }

    async function openImageDialog(element) {
      await nextFrame();
      element.querySelector(".image-preview-item img").click();
      return document.body.querySelector("image-alt-text-dialog");
    }

    function typeInDialog(dialog, text) {
      const textarea = dialog.querySelector(".image-alt-text-dialog-textarea");
      textarea.value = text;
      textarea.dispatchEvent(
        new globalThis.window.InputEvent("input", { bubbles: true }),
      );
    }

    it("marks the image busy and blocks Post until listeners return, then applies the alt text", async () => {
      let resolveHook = null;
      const contexts = [];
      const element = createHookedComposer((context) => {
        contexts.push(context);
        return new Promise((resolve) => {
          resolveHook = resolve;
        });
      });
      patchFirstPost(element, { text: "Look at this" });
      await element.addImageFiles(getFirstPost(element).id, [makeImageFile()]);
      await waitFor(() => resolveHook !== null);
      await nextFrame();
      const imageId = getFirstPost(element).images[0].id;
      assert.deepEqual(contexts, [
        {
          imageId,
          ...imagePayload,
          alt: "",
          postText: "Look at this",
          revision: 0,
        },
      ]);
      assert(getBusyIndicator(element) !== null);
      assert.equal(getSubmitButton(element).disabled, true);
      assert.equal(element.isSendBlocked(), true);

      resolveHook("Auto-generated alt");
      await waitFor(
        () => getFirstPost(element).images[0].alt === "Auto-generated alt",
      );
      await nextFrame();
      assert.equal(getBusyIndicator(element), null);
      assert.equal(getSubmitButton(element).disabled, false);
      assert.equal(element.isSendBlocked(), false);
    });

    it("drops the hook result when the user edited the alt text meanwhile", async () => {
      let resolveHook = null;
      const element = createHookedComposer(
        () =>
          new Promise((resolve) => {
            resolveHook = resolve;
          }),
      );
      await element.addImageFiles(getFirstPost(element).id, [makeImageFile()]);
      await waitFor(() => resolveHook !== null);
      const dialog = await openImageDialog(element);
      typeInDialog(dialog, "User typed alt");

      resolveHook("Late generated alt");
      await waitFor(() => getBusyIndicator(element) === null);
      assert.equal(dialog.value, "User typed alt");
      assert.equal(getFirstPost(element).images[0].alt, "");
    });

    it("keeps the original image private and unblocks Post if resizing fails", async (t) => {
      t.mock.method(console, "warn", () => {});
      const compress = t.mock.method(
        ImageCompressor.prototype,
        "compressImage",
        async () => {
          throw new Error("Unable to compress image");
        },
      );
      const listener = mock.fn();
      const element = createHookedComposer(listener, null);
      await element.addImageFiles(getFirstPost(element).id, [makeImageFile()]);
      await nextFrame();
      const [image] = getFirstPost(element).images;
      assert.equal(compress.mock.callCount(), 1);
      assert.equal(listener.mock.callCount(), 0);
      assert.equal(await element.getPluginImage(image.id), null);
      assert.equal(image.alt, "");
      assert.equal(getBusyIndicator(element), null);
      assert.equal(element.isSendBlocked(), false);
      assert.equal(getSubmitButton(element).disabled, false);
    });

    it("protects edits made while a dialog action prepares the image", async () => {
      const { element, imageId } = createComposerWithImage();
      const dialog = await openImageDialog(element);
      const resize = Promise.withResolvers();
      element._prepareImagePayload = () => resize.promise;
      const pending = element.getPluginImage(imageId);
      typeInDialog(dialog, "User typed while resizing");
      resize.resolve(imagePayload);
      const { revision } = await pending;
      assert.equal(
        element.setAltTextInput(imageId, "Late draft", revision),
        false,
      );
      assert.equal(
        element.setImageAltText(imageId, "Late save", revision),
        false,
      );
      assert.equal(dialog.value, "User typed while resizing");
      assert.equal(getFirstPost(element).images[0].alt, "");
    });

    for (const action of ["close", "remove", "detach"]) {
      it(`drops pending image reads and hooks on composer ${action}`, async () => {
        const listener = mock.fn();
        const resize = Promise.withResolvers();
        const element = createHookedComposer(listener, () => resize.promise);
        await element.addImageFiles(getFirstPost(element).id, [
          makeImageFile(),
        ]);
        const [image] = getFirstPost(element).images;
        const pending = element.getPluginImage(image.id);
        assert.equal(element.isSendBlocked(), true);
        if (action === "close") await element.close();
        if (action === "remove") element.remove();
        if (action === "detach") element.pluginService.detachComposer(element);
        resize.resolve(imagePayload);
        assert.equal(await pending, null);
        assert.equal(listener.mock.callCount(), 0);
        assert.equal(element.isSendBlocked(), false);
      });
    }

    it("does not run the hook when no plugin listens", async () => {
      const element = createPostComposer();
      connectElement(element);
      await element.addImageFiles(getFirstPost(element).id, [makeImageFile()]);
      await nextFrame();
      assert.equal(getBusyIndicator(element), null);
      assert.equal(element.isSendBlocked(), false);
    });

    it("blocks Post while a plugin has posting disabled", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "Hello" });
      await nextFrame();
      assert.equal(getSubmitButton(element).disabled, false);
      element.pluginService.$composerPostingDisabled.set(true);
      await nextFrame();
      assert.equal(getSubmitButton(element).disabled, true);
      assert.equal(element.isSendBlocked(), true);
    });

    it("getPluginImage returns the resized image with its alt, post text and revision", async () => {
      const { element, imageId } = createComposerWithImage();
      element.setImageAltText(imageId, "Saved alt", null);
      assert.deepEqual(await element.getPluginImage(imageId), {
        imageId,
        ...imagePayload,
        alt: "Saved alt",
        postText: "Look at this",
        revision: 1,
      });
      assert.equal(await element.getPluginImage("missing"), null);
    });

    it("setImageAltText applies only when the revision still matches", async () => {
      const { element, imageId } = createComposerWithImage();
      assert.equal(element.setImageAltText("missing", "Alt", null), false);
      assert.equal(element.setImageAltText(imageId, "First", 0), true);
      assert.equal(element.setImageAltText(imageId, "Stale", 0), false);
      assert.equal(getFirstPost(element).images[0].alt, "First");
      assert.equal(element.setImageAltText(imageId, "Forced", null), true);
      assert.equal(getFirstPost(element).images[0].alt, "Forced");
    });

    it("setImageAltText also updates the image's open dialog", async () => {
      const { element, imageId } = createComposerWithImage();
      const dialog = await openImageDialog(element);
      assert.equal(element.setImageAltText(imageId, "Background alt", 0), true);
      assert.equal(
        dialog.querySelector(".image-alt-text-dialog-textarea").value,
        "Background alt",
      );
      dialog.querySelector('[data-testid="alt-text-save"]').click();
      assert.equal(getFirstPost(element).images[0].alt, "Background alt");
    });

    it("setAltTextInput writes the open dialog only and is saved by the user", async () => {
      const { element, imageId } = createComposerWithImage();
      assert.equal(element.setAltTextInput(imageId, "Draft alt", null), false);
      const dialog = await openImageDialog(element);
      assert.equal(element.setAltTextInput(imageId, "Draft alt", 0), true);
      assert.equal(dialog.value, "Draft alt");
      assert.equal(getFirstPost(element).images[0].alt, "");
      dialog.querySelector('[data-testid="alt-text-save"]').click();
      assert.equal(getFirstPost(element).images[0].alt, "Draft alt");
    });

    it("setAltTextInput rejects a revision made stale by the user typing", async () => {
      const { element, imageId } = createComposerWithImage();
      const dialog = await openImageDialog(element);
      const { revision } = await element.getPluginImage(imageId);
      typeInDialog(dialog, "User typed alt");
      assert.equal(
        element.setAltTextInput(imageId, "Late draft", revision),
        false,
      );
      assert.equal(dialog.value, "User typed alt");
    });

    it("setAltTextInput reports false once the dialog has closed", async () => {
      const { element, imageId } = createComposerWithImage();
      const dialog = await openImageDialog(element);
      dialog.querySelector('[data-testid="alt-text-close"]').click();
      await nextFrame();
      assert.equal(element.setAltTextInput(imageId, "Draft alt", null), false);
    });

    it("mounts the plugin actions slot in the image alt-text dialog only", async () => {
      const { element, imageId } = createComposerWithImage();
      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "done",
          alt: "",
        },
      });
      const imageDialog = await openImageDialog(element);
      const slot = imageDialog.querySelector("plugin-slot");
      assert.equal(slot.getAttribute("name"), "image-alt-text-dialog:actions");
      assert.equal(slot.getAttribute("context-image-id"), imageId);
      imageDialog.querySelector('[data-testid="alt-text-close"]').click();
      await nextFrame();

      element.querySelector(".video-preview-item .alt-indicator").click();
      const videoDialog = document.body.querySelector("image-alt-text-dialog");
      assert.equal(videoDialog.querySelector("plugin-slot"), null);
    });
  });

  describe("PostComposer - alt text dialogs", () => {
    it("edits image alt text through the alt-text dialog", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: [makeSelectedImage("data:a")] });
      await nextFrame();
      element.querySelector(".image-preview-item img").click();
      const dialog = document.body.querySelector("image-alt-text-dialog");
      assert(dialog !== null);
      const textarea = dialog.querySelector(".image-alt-text-dialog-textarea");
      textarea.value = "a description";
      textarea.dispatchEvent(
        new globalThis.window.InputEvent("input", { bubbles: true }),
      );
      dialog.querySelector('[data-testid="alt-text-save"]').click();
      assert.deepEqual(getFirstPost(element).images[0].alt, "a description");
      assert.deepEqual(element._isDirty, true);
      assert.deepEqual(
        document.body.querySelector("image-alt-text-dialog"),
        null,
      );
      await nextFrame();
      assert(
        element.querySelector(".alt-indicator").classList.contains("has-alt"),
      );
    });

    it("closes the image alt-text dialog without saving on close", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: [makeSelectedImage("data:a")] });
      await nextFrame();
      element.querySelector(".image-preview-item img").click();
      const dialog = document.body.querySelector("image-alt-text-dialog");
      dialog.querySelector('[data-testid="alt-text-close"]').click();
      await nextFrame();
      assert.deepEqual(getFirstPost(element).images[0].alt, "");
      assert.deepEqual(
        document.body.querySelector("image-alt-text-dialog"),
        null,
      );
    });

    it("edits video alt text through the alt-text dialog", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        video: {
          file: makeVideoFile(),
          previewUrl: "blob:x",
          status: "done",
          alt: "",
        },
      });
      await nextFrame();
      element.querySelector(".video-preview-item .alt-indicator").click();
      const dialog = document.body.querySelector("image-alt-text-dialog");
      assert(dialog !== null);
      const textarea = dialog.querySelector(".image-alt-text-dialog-textarea");
      textarea.value = "video description";
      textarea.dispatchEvent(
        new globalThis.window.InputEvent("input", { bubbles: true }),
      );
      dialog.querySelector('[data-testid="alt-text-save"]').click();
      assert.deepEqual(getFirstPost(element).video.alt, "video description");
      assert.deepEqual(element._isDirty, true);
      assert.deepEqual(
        document.body.querySelector("image-alt-text-dialog"),
        null,
      );
    });
  });

  describe("PostComposer - GIF selection", () => {
    it("attaches a selected GIF, renders the preview, and disables the media buttons", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleGifSelected(createGif({ id: "dance" }));
      await nextFrame();
      const post = getFirstPost(element);
      assert.deepEqual(post.gif.gif.id, "dance");
      assert.deepEqual(post.gif.alt, "");
      assert.deepEqual(element._isDirty, true);
      assert(
        element.querySelector('[data-testid="composer-gif-preview"]') !== null,
      );
      assert.deepEqual(
        element.querySelector('[data-testid="composer-gif-button"]').disabled,
        true,
      );
      assert.deepEqual(
        element.querySelector(".image-picker-button").disabled,
        true,
      );
    });

    it("drops a pending link embed when a GIF is selected", () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        externalLinkUrl: "https://example.com/article",
        external: { url: "https://example.com/article", title: "t" },
      });
      element.handleGifSelected(createGif({ id: "dance" }));
      const post = getFirstPost(element);
      assert.deepEqual(post.externalLinkUrl, null);
      assert.deepEqual(post.external, null);
      assert(post.rejectedLinkEmbeds.has("https://example.com/article"));
    });

    it("removes the GIF via the remove button", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleGifSelected(createGif({ id: "dance" }));
      await nextFrame();
      element.querySelector('[data-testid="composer-gif-remove"]').click();
      assert.deepEqual(getFirstPost(element).gif, null);
      await nextFrame();
      assert.deepEqual(
        element.querySelector('[data-testid="composer-gif-preview"]'),
        null,
      );
      assert.deepEqual(
        element.querySelector('[data-testid="composer-gif-button"]').disabled,
        false,
      );
    });

    it("edits GIF alt text through the alt-text dialog with a vendor placeholder", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleGifSelected(
        createGif({ id: "dance", contentDescription: "a cat dancing" }),
      );
      await nextFrame();
      element.querySelector('[data-testid="composer-gif-alt-button"]').click();
      const dialog = document.body.querySelector("image-alt-text-dialog");
      assert(dialog !== null);
      const textarea = dialog.querySelector(".image-alt-text-dialog-textarea");
      assert.deepEqual(textarea.getAttribute("placeholder"), "a cat dancing");
      textarea.value = "my alt";
      textarea.dispatchEvent(
        new globalThis.window.InputEvent("input", { bubbles: true }),
      );
      dialog.querySelector('[data-testid="alt-text-save"]').click();
      assert.deepEqual(getFirstPost(element).gif.alt, "my alt");
      await nextFrame();
      assert.deepEqual(
        element
          .querySelector('[data-testid="composer-gif-alt-button"]')
          .getAttribute("data-teststate"),
        "set",
      );
    });

    it("publishes the GIF as a conventional external embed", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleGifSelected(createGif({ id: "dance" }));
      const latestPost = getFirstPost(element);
      element._updatePost(latestPost.id, {
        gif: { ...latestPost.gif, alt: "my alt" },
      });

      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      await element.send();
      const external = receivedDetail.posts[0].external;
      assert.deepEqual(
        external.url,
        "https://static.klipy.com/ii/abc/def/dance.gif?hh=280&ww=498&mp4=dance-mp4&webm=dance-webm",
      );
      assert.deepEqual(external.description, "Alt: my alt");
      assert.deepEqual(
        external.image,
        "https://k.gifs.bsky.app/ii/abc/def/dance-preview.jpg",
      );
    });

    it("blocks adding media files while a GIF is attached", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.handleGifSelected(createGif({ id: "dance" }));
      const post = getFirstPost(element);
      await element.addMediaFiles(post.id, [{ type: "image/png" }]);
      assert.deepEqual(getFirstPost(element).images, []);
      await element.addMediaFiles(post.id, [{ type: "video/mp4" }]);
      assert.deepEqual(getFirstPost(element).video, null);
    });

    it("restores a GIF draft external as a GIF, not a link card", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      connectElement(element);
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: getDraftDeviceId(),
          posts: [
            {
              text: "gif post",
              embedExternals: [
                {
                  $type: "app.bsky.draft.defs#draftEmbedExternal",
                  uri: "https://static.klipy.com/ii/a/b/d.gif?ww=498&hh=280&alt=a+cat",
                },
              ],
            },
          ],
        },
      });
      const post = getFirstPost(element);
      assert.deepEqual(post.externalLinkUrl, null);
      assert.deepEqual(post.gif.alt, "a cat");
      assert.deepEqual(
        post.gif.gif.media_formats.gif.url,
        "https://static.klipy.com/ii/a/b/d.gif",
      );
    });
  });

  describe("PostComposer - link embed edge cases", () => {
    it("auto-rejects new links while an external embed is attached", () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        externalLinkUrl: "https://a.com/x",
        external: { url: "https://a.com/x" },
      });
      const facet = makeLinkFacet("https://b.com/y");
      patchFirstPost(element, { unresolvedFacets: [facet] });
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "see https://b.com/y ", facets: [facet] },
      });
      assert(getFirstPost(element).rejectedLinkEmbeds.has("https://b.com/y"));
      assert.deepEqual(
        getFirstPost(element).externalLinkUrl,
        "https://a.com/x",
      );
    });

    it("clears rejected links once they are removed from the text", () => {
      const element = createPostComposer();
      connectElement(element);
      const url = "https://a.com/x";
      getFirstPost(element).rejectedLinkEmbeds.add(url);
      patchFirstPost(element, { unresolvedFacets: [makeLinkFacet(url)] });
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "no links", facets: [] },
      });
      assert(!getFirstPost(element).rejectedLinkEmbeds.has(url));
    });
  });

  describe("PostComposer - external link preview loading", () => {
    afterEach(() => {
      delete globalThis.fetch;
    });

    function setupPreview(element, url) {
      connectElement(element);
      patchFirstPost(element, { externalLinkUrl: url });
    }

    it("fills the preview from the link card service including the image", async () => {
      globalThis.fetch = async (url) => {
        if (url.startsWith(LINK_CARD_SERVICE_URL)) {
          return {
            ok: true,
            json: async () => ({
              title: "Title",
              description: "Desc",
              image: "https://img.example/pic.png",
            }),
          };
        }
        return { ok: true };
      };
      const element = createPostComposer();
      const url = "https://example.com/article";
      setupPreview(element, url);
      await element.loadExternalLinkEmbedPreview(getFirstPost(element).id);
      assert.deepEqual(getFirstPost(element).external, {
        url,
        title: "Title",
        description: "Desc",
        image: "https://img.example/pic.png",
      });
    });

    it("keeps the preview without an image when the image fails to load", async () => {
      globalThis.fetch = async (url) => {
        if (url.startsWith(LINK_CARD_SERVICE_URL)) {
          return {
            ok: true,
            json: async () => ({
              title: "Title",
              description: "Desc",
              image: "https://img.example/pic.png",
            }),
          };
        }
        throw new TypeError("network error");
      };
      const element = createPostComposer();
      const url = "https://example.com/article";
      setupPreview(element, url);
      await element.loadExternalLinkEmbedPreview(getFirstPost(element).id);
      assert.deepEqual(getFirstPost(element).external, {
        url,
        title: "Title",
        description: "Desc",
        image: "",
      });
    });

    it("falls back to the bare URL when metadata is missing", async () => {
      globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });
      const element = createPostComposer();
      const url = "https://example.com/article";
      setupPreview(element, url);
      await element.loadExternalLinkEmbedPreview(getFirstPost(element).id);
      assert.deepEqual(getFirstPost(element).external, {
        url,
        title: url,
        description: "",
        image: "",
      });
    });

    it("discards metadata that resolves after the preview is closed", async () => {
      let resolveFetch = null;
      globalThis.fetch = () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        });
      const element = createPostComposer();
      const url = "https://example.com/article";
      setupPreview(element, url);
      const loadPromise = element.loadExternalLinkEmbedPreview(
        getFirstPost(element).id,
      );
      element.handleExternalLinkEmbedPreviewClose(getFirstPost(element).id);
      resolveFetch({ ok: true, json: async () => ({ title: "Late" }) });
      await loadPromise;
      assert.deepEqual(getFirstPost(element).external, null);
    });
  });

  describe("PostComposer - join link embeds", () => {
    let element;
    const inviteUrl = "https://bsky.app/chat/PlDhtB8";
    const availablePreview = {
      $type: "chat.bsky.group.defs#joinLinkPreviewView",
      code: "PlDhtB8",
      name: "Cool Group",
      memberCount: 3,
      memberLimit: 100,
      requireApproval: false,
      owner: {
        did: "did:plc:owner",
        handle: "owner.test",
        displayName: "Owner",
        avatar: "https://cdn.bsky.app/owner-avatar.png",
      },
    };
    const unavailablePreview = {
      $type: "chat.bsky.group.defs#joinLinkPreviewNotFoundView",
      code: "PlDhtB8",
    };

    function seedPreview(preview) {
      element.dataLayer.dataStore.$joinLinkPreviewsByCode.set(
        preview.code,
        preview,
      );
    }

    beforeEach(() => {
      globalThis.fetch = () => Promise.resolve({ ok: false });
      element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.declarative,
        "ensureJoinLinkPreview",
        async (code) => {
          const existing =
            element.dataLayer.dataStore.$joinLinkPreviewsByCode.get(code);
          if (existing) return existing;
          seedPreview(availablePreview);
          return availablePreview;
        },
      );
      connectElement(element);
    });

    afterEach(() => {
      delete globalThis.fetch;
    });

    function pasteInvite() {
      element.handleInput(getFirstPost(element).id, {
        detail: {
          text: inviteUrl,
          facets: [makeLinkFacet(inviteUrl)],
          inputType: "insertFromPaste",
        },
      });
    }

    it("populates the shared preview cache and fills the external embed with social-app's shape", async () => {
      pasteInvite();
      // preliminary external set synchronously so hasContent flips on
      assert.deepEqual(getFirstPost(element).externalLinkUrl, inviteUrl);
      await waitFor(
        () =>
          element.dataLayer.dataStore.$joinLinkPreviewsByCode.get("PlDhtB8") !==
          null,
      );
      // matches social-app's outgoing shape: title=name, description="N/M", no thumb
      assert.deepEqual(getFirstPost(element).external, {
        url: inviteUrl,
        title: "Cool Group",
        description: "3/100",
        image: "",
      });
    });

    it("renders the chat join link embed card by reading the shared preview cache", async () => {
      seedPreview(availablePreview);
      pasteInvite();
      await nextFrame();
      assert(
        element.querySelector('[data-testid="join-link-embed"]'),
        "join link embed card should be rendered",
      );
      assert.equal(
        element
          .querySelector('[data-testid="join-link-embed"]')
          .getAttribute("data-teststate"),
        "available",
      );
    });

    it("renders the unavailable state when the preview resolves as not found", async () => {
      seedPreview(unavailablePreview);
      pasteInvite();
      await nextFrame();
      assert.equal(
        element
          .querySelector('[data-testid="join-link-embed"]')
          .getAttribute("data-teststate"),
        "unavailable",
      );
    });

    it("blocks send while an unavailable invite is attached", async () => {
      seedPreview(unavailablePreview);
      pasteInvite();
      assert(element.isSendBlocked());
    });

    it("does not block send while the preview is still loading", async () => {
      // Override the mock to hang so nothing lands in the cache
      mock.method(
        element.dataLayer.declarative,
        "ensureJoinLinkPreview",
        () => new Promise(() => {}),
      );
      pasteInvite();
      assert(!element.isSendBlocked());
    });

    it("clears the external embed when the join link card is closed", async () => {
      seedPreview(availablePreview);
      pasteInvite();
      await waitFor(() => getFirstPost(element).external !== null);
      element.handleExternalLinkEmbedPreviewClose(getFirstPost(element).id);
      const post = getFirstPost(element);
      assert.equal(post.external, null);
      assert.equal(post.externalLinkUrl, null);
      assert(post.rejectedLinkEmbeds.has(inviteUrl));
    });
  });

  describe("PostComposer - send lifecycle", () => {
    it("dispatches a single empty post when nothing has content", async () => {
      const element = createPostComposer();
      connectElement(element);
      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      await element.send();
      assert.deepEqual(receivedDetail.posts.length, 1);
      assert.deepEqual(receivedDetail.posts[0].postText, "");
    });

    it("re-enables sending when the errorCallback fires", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { text: "hello" });
      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      await element.send();
      assert.deepEqual(element.state.$isSending.get(), true);
      receivedDetail.errorCallback();
      assert.deepEqual(element.state.$isSending.get(), false);
    });

    it("closes the composer when the successCallback fires", async () => {
      const element = createPostComposer();
      connectElement(element);
      element.open();
      patchFirstPost(element, { text: "hello" });
      let receivedDetail = null;
      element.addEventListener("send-post", (e) => {
        receivedDetail = e.detail;
      });
      let closedEventFired = false;
      element.addEventListener("post-composer-closed", () => {
        closedEventFired = true;
      });
      await element.send();
      receivedDetail.successCallback();
      await nextFrame();
      assert(!element.querySelector(".post-composer").open);
      assert(closedEventFired);
    });
  });

  describe("PostComposer - draft snapshot", () => {
    it("serializes video file, alt, and captions into the snapshot", () => {
      const element = createPostComposer();
      connectElement(element);
      const file = makeVideoFile();
      patchFirstPost(element, {
        video: { file, alt: "v alt", previewUrl: "blob:x", status: "done" },
        draftVideoCaptions: [{ lang: "en" }],
      });
      const snapshot = element.buildDraftSnapshot();
      assert.deepEqual(snapshot.posts[0].video, {
        file,
        alt: "v alt",
        captions: [{ lang: "en" }],
      });
    });
  });

  describe("PostComposer - interaction settings", () => {
    it("renders the control for root posts but not replies", async () => {
      const element = createPostComposer();
      connectElement(element);
      await nextFrame();
      assert(
        element.querySelector(
          '[data-testid="composer-interaction-settings"]',
        ) !== null,
      );

      const replyElement = createPostComposer();
      replyElement.replyTo = {
        uri: "at://did:plc:other/app.bsky.feed.post/xyz",
        cid: "cid-xyz",
        author: { did: "did:plc:other", handle: "other.test" },
        record: { text: "parent" },
      };
      connectElement(replyElement);
      await nextFrame();
      assert(
        replyElement.querySelector(
          '[data-testid="composer-interaction-settings"]',
        ) === null,
      );
    });

    it("reflects the gate state in the control label", async () => {
      const element = createPostComposer();
      connectElement(element);
      await nextFrame();
      const control = element.querySelector(
        '[data-testid="composer-interaction-settings"]',
      );
      assert.deepEqual(control.getAttribute("data-teststate"), "open");

      element.state.$threadgateAllow.set([]);
      await nextFrame();
      assert.deepEqual(
        element
          .querySelector('[data-testid="composer-interaction-settings"]')
          .getAttribute("data-teststate"),
        "limited",
      );
    });

    it("includes threadgateAllow in the draft snapshot", () => {
      const element = createPostComposer();
      connectElement(element);
      const allow = [{ $type: "app.bsky.feed.threadgate#mentionRule" }];
      element.state.$threadgateAllow.set(allow);
      const snapshot = element.buildDraftSnapshot();
      assert.deepEqual(snapshot.threadgateAllow, allow);
    });

    it("restores threadgateAllow from a draft and clears it on clearComposer", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      connectElement(element);
      const allow = [{ $type: "app.bsky.feed.threadgate#followingRule" }];
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: "another-device",
          posts: [{ text: "restored" }],
          threadgateAllow: allow,
        },
      });
      assert.deepEqual(element.state.$threadgateAllow.get(), allow);
      element.clearComposer();
      assert.deepEqual(element.state.$threadgateAllow.get(), null);
    });

    it("applies the account default when the composer is untouched", () => {
      const element = createPostComposer();
      connectElement(element);
      element.setDefaultInteractionSettings({
        threadgateAllowRules: [],
        postgateEmbeddingRules: null,
      });
      assert.deepEqual(element.state.$threadgateAllow.get(), []);
    });

    it("does not apply the default over a restored draft's gate", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      connectElement(element);
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: "another-device",
          posts: [{ text: "restored" }],
        },
      });
      element.setDefaultInteractionSettings({
        threadgateAllowRules: [],
        postgateEmbeddingRules: null,
      });
      assert.deepEqual(element.state.$threadgateAllow.get(), null);
    });

    it("passes the loaded default to the dialog even when the seed was skipped", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      connectElement(element);
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: "another-device",
          posts: [{ text: "restored" }],
        },
      });
      element.setDefaultInteractionSettings({
        threadgateAllowRules: [],
        postgateEmbeddingRules: null,
      });
      element.openInteractionSettingsDialog();
      const dialog = document.querySelector("post-interaction-settings-dialog");
      assert.deepEqual(dialog.defaultInteractionSettings, {
        threadgateAllowRules: [],
        postgateEmbeddingRules: null,
      });
      dialog.remove();
    });

    it("does not pass a default to the dialog before one has loaded", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      connectElement(element);
      element.openInteractionSettingsDialog();
      const dialog = document.querySelector("post-interaction-settings-dialog");
      assert.deepEqual(dialog.defaultInteractionSettings, undefined);
      dialog.remove();
    });

    it("does not apply the default over a value picked via the dialog", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      connectElement(element);
      element.openInteractionSettingsDialog();
      const dialog = document.querySelector("post-interaction-settings-dialog");
      const allow = [{ $type: "app.bsky.feed.threadgate#followingRule" }];
      dialog.dispatchEvent(
        new window.CustomEvent("save-interaction-settings", {
          detail: {
            threadgateAllow: allow,
            postgateEmbeddingRules: null,
            saveAsDefault: false,
            successCallback: () => {},
            errorCallback: () => {},
          },
        }),
      );
      await nextFrame();
      element.setDefaultInteractionSettings({
        threadgateAllowRules: [],
        postgateEmbeddingRules: null,
      });
      assert.deepEqual(element.state.$threadgateAllow.get(), allow);
      dialog.remove();
    });

    function saveViaDialog(element, detail) {
      element.openInteractionSettingsDialog();
      const dialog = document.querySelector("post-interaction-settings-dialog");
      dialog.dispatchEvent(
        new window.CustomEvent("save-interaction-settings", {
          detail: {
            postgateEmbeddingRules: null,
            successCallback: () => {},
            errorCallback: () => {},
            ...detail,
          },
        }),
      );
      dialog.remove();
      return dialog;
    }

    it("writes the default preference on dialog save when saveAsDefault is set", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const updateMock = mock.method(
        element.dataLayer.mutations,
        "updatePostInteractionSettings",
        async () => {},
      );
      connectElement(element);
      let succeeded = false;
      saveViaDialog(element, {
        threadgateAllow: [],
        saveAsDefault: true,
        successCallback: () => {
          succeeded = true;
        },
      });
      await nextFrame();
      assert.deepEqual(updateMock.mock.callCount(), 1);
      assert.deepEqual(updateMock.mock.calls[0].arguments, [
        { threadgateAllowRules: [], postgateEmbeddingRules: null },
      ]);
      assert.deepEqual(element.state.$threadgateAllow.get(), []);
      assert(succeeded);
    });

    it("passes the new default to the next dialog after a successful save", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.mutations,
        "updatePostInteractionSettings",
        async () => {},
      );
      connectElement(element);
      element.setDefaultInteractionSettings({
        threadgateAllowRules: null,
        postgateEmbeddingRules: null,
      });
      saveViaDialog(element, { threadgateAllow: [], saveAsDefault: true });
      await nextFrame();
      element.openInteractionSettingsDialog();
      const dialog = document.querySelector("post-interaction-settings-dialog");
      assert.deepEqual(dialog.defaultInteractionSettings, {
        threadgateAllowRules: [],
        postgateEmbeddingRules: null,
      });
      dialog.remove();
    });

    it("does not write the preference when saveAsDefault is unset", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      const updateMock = mock.method(
        element.dataLayer.mutations,
        "updatePostInteractionSettings",
        async () => {},
      );
      connectElement(element);
      saveViaDialog(element, { threadgateAllow: [], saveAsDefault: false });
      await nextFrame();
      assert.deepEqual(updateMock.mock.callCount(), 0);
      assert.deepEqual(element.state.$threadgateAllow.get(), []);
    });

    it("still closes and keeps composer state when the default write fails", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.mutations,
        "updatePostInteractionSettings",
        async () => {
          throw new Error("Server exploded");
        },
      );
      connectElement(element);
      element.setDefaultInteractionSettings({
        threadgateAllowRules: null,
        postgateEmbeddingRules: null,
      });
      let succeeded = false;
      saveViaDialog(element, {
        threadgateAllow: [],
        saveAsDefault: true,
        successCallback: () => {
          succeeded = true;
        },
      });
      await nextFrame();
      assert(succeeded);
      assert.deepEqual(element.state.$threadgateAllow.get(), []);
      // The stored default is unchanged, so the next dialog compares against it
      element.openInteractionSettingsDialog();
      const dialog = document.querySelector("post-interaction-settings-dialog");
      assert.deepEqual(dialog.defaultInteractionSettings, {
        threadgateAllowRules: null,
        postgateEmbeddingRules: null,
      });
      dialog.remove();
    });
  });

  describe("PostComposer - self labels", () => {
    const REPLY_TO = {
      uri: "at://did:plc:other/app.bsky.feed.post/xyz",
      cid: "cid-xyz",
      author: { did: "did:plc:other", handle: "other.test" },
      record: { text: "parent" },
    };

    function getLabelsButton(element) {
      return element.querySelector('[data-testid="composer-labels-button"]');
    }

    function openLabelsDialog(element) {
      getLabelsButton(element).click();
      return document.querySelector("post-labels-dialog");
    }

    function toggleLabel(dialog, value) {
      const input = dialog.querySelector(
        `[data-testid="post-labels-option-${value}"] input`,
      );
      input.click();
    }

    afterEach(() => {
      document.querySelector("post-labels-dialog")?.remove();
    });

    it("only renders the labels button when the post has media or a link", async () => {
      const element = createPostComposer();
      connectElement(element);
      await nextFrame();
      assert.deepEqual(getLabelsButton(element), null);

      patchFirstPost(element, { images: makeSelectedImages(1) });
      await nextFrame();
      assert(getLabelsButton(element) !== null);

      patchFirstPost(element, {
        images: [],
        external: { uri: "https://example.com", title: "", description: "" },
      });
      await nextFrame();
      assert(getLabelsButton(element) !== null);
    });

    it("renders the labels button for replies with media", async () => {
      const element = createPostComposer();
      element.replyTo = REPLY_TO;
      connectElement(element);
      patchFirstPost(element, { images: makeSelectedImages(1) });
      await nextFrame();
      assert(getLabelsButton(element) !== null);
      assert.deepEqual(
        element.querySelector('[data-testid="composer-interaction-settings"]'),
        null,
      );
    });

    it("sets self labels on the post from the dialog", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: makeSelectedImages(1) });
      await nextFrame();
      assert.deepEqual(
        getLabelsButton(element).getAttribute("data-teststate"),
        "unlabeled",
      );

      const dialog = openLabelsDialog(element);
      toggleLabel(dialog, "nudity");
      toggleLabel(dialog, "graphic-media");
      await nextFrame();

      assert.deepEqual(getFirstPost(element).labels, {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "nudity" }, { val: "graphic-media" }],
      });
      assert.deepEqual(
        getLabelsButton(element).getAttribute("data-teststate"),
        "labeled",
      );
    });

    it("allows only one adult content label at a time", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: makeSelectedImages(1) });
      await nextFrame();

      const dialog = openLabelsDialog(element);
      toggleLabel(dialog, "sexual");
      await nextFrame();
      toggleLabel(dialog, "porn");
      await nextFrame();

      assert.deepEqual(getFirstPost(element).labels.values, [{ val: "porn" }]);
      assert.deepEqual(
        dialog
          .querySelector('[data-testid="post-labels-option-sexual"]')
          .getAttribute("data-teststate"),
        "unchecked",
      );
    });

    it("clears labels when the last label is unchecked", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: makeSelectedImages(1) });
      await nextFrame();

      const dialog = openLabelsDialog(element);
      toggleLabel(dialog, "porn");
      await nextFrame();
      toggleLabel(dialog, "porn");
      await nextFrame();

      assert.deepEqual(getFirstPost(element).labels, null);
    });

    it("seeds the dialog with the post's existing labels", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, {
        images: makeSelectedImages(1),
        labels: {
          $type: "com.atproto.label.defs#selfLabels",
          values: [{ val: "sexual" }],
        },
      });
      await nextFrame();

      const dialog = openLabelsDialog(element);
      assert.deepEqual(
        dialog
          .querySelector('[data-testid="post-labels-option-sexual"]')
          .getAttribute("data-teststate"),
        "checked",
      );
    });

    it("clears labels when the last media is removed", async () => {
      const element = createPostComposer();
      connectElement(element);
      const images = makeSelectedImages(2);
      const labels = {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "porn" }],
      };
      patchFirstPost(element, { images, labels });
      const postId = getFirstPost(element).id;

      element.handleRemoveImage(postId, images[0].id);
      assert.deepEqual(getFirstPost(element).labels, labels);

      element.handleRemoveImage(postId, images[1].id);
      assert.deepEqual(getFirstPost(element).labels, null);
    });

    it("keeps labels when unrestored draft images remain after removing media", () => {
      const element = createPostComposer();
      connectElement(element);
      const labels = {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "porn" }],
      };
      patchFirstPost(element, {
        gif: { gif: createGif(), alt: "" },
        unrestoredImages: [{ alt: "", localRef: { path: "missing" } }],
        labels,
      });

      element.handleRemoveGif(getFirstPost(element).id);
      assert.deepEqual(getFirstPost(element).labels, labels);
    });

    it("keeps labels when an unrestored draft video remains after removing media", () => {
      const element = createPostComposer();
      connectElement(element);
      const labels = {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "graphic-media" }],
      };
      patchFirstPost(element, {
        gif: { gif: createGif(), alt: "" },
        unrestoredVideo: { alt: "", localRef: { path: "missing" } },
        labels,
      });

      element.handleRemoveGif(getFirstPost(element).id);
      assert.deepEqual(getFirstPost(element).labels, labels);
    });

    it("keeps labels when a link remains after removing media", () => {
      const element = createPostComposer();
      connectElement(element);
      const labels = {
        $type: "com.atproto.label.defs#selfLabels",
        values: [{ val: "graphic-media" }],
      };
      patchFirstPost(element, {
        gif: { gif: createGif(), alt: "" },
        external: { uri: "https://example.com", title: "", description: "" },
        labels,
      });

      element.handleRemoveGif(getFirstPost(element).id);
      assert.deepEqual(getFirstPost(element).labels, labels);

      element.handleExternalLinkEmbedPreviewClose(getFirstPost(element).id);
      assert.deepEqual(getFirstPost(element).labels, null);
    });
  });

  describe("PostComposer - drafts button", () => {
    function createWithDialogSpy({ dataLayer = null } = {}) {
      const element = createPostComposer();
      if (dataLayer) {
        element.dataLayer = dataLayer;
      }
      element.openDraftsDialog = mock.fn();
      connectElement(element);
      return element;
    }

    it("opens the drafts dialog directly when there is no content", async () => {
      const element = createWithDialogSpy();
      await element.handleDraftsButtonClick();
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 1);
    });

    it("opens directly when the loaded draft has no unsaved changes", async () => {
      const element = createWithDialogSpy();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      element.markSaved("draft-1", []);
      element._isDirty = false;
      await element.handleDraftsButtonClick();
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 1);
    });

    it("saves then opens when Save is chosen", async () => {
      const dataLayer = makeTestDataLayer();
      const createDraft = mock.method(
        dataLayer.mutations,
        "createDraft",
        async () => "draft-1",
      );
      const element = createWithDialogSpy({ dataLayer });
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      const opening = element.handleDraftsButtonClick();
      await chooseModal("save");
      await opening;
      assert.deepEqual(createDraft.mock.callCount(), 1);
      assert.deepEqual(element._draftId, "draft-1");
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 1);
    });

    it("does not open the drafts dialog when the save fails", async () => {
      const originalError = console.error;
      console.error = () => {};
      try {
        const dataLayer = makeTestDataLayer();
        mock.method(dataLayer.mutations, "createDraft", async () => {
          throw new Error("boom");
        });
        const element = createWithDialogSpy({ dataLayer });
        element.handleInput(getFirstPost(element).id, {
          detail: { text: "hello", facets: [] },
        });
        const opening = element.handleDraftsButtonClick();
        await chooseModal("save");
        await opening;
        assert.deepEqual(element.openDraftsDialog.mock.callCount(), 0);
        assert.deepEqual(element._isDirty, true);
      } finally {
        console.error = originalError;
      }
    });

    it("discards content then opens when Discard is chosen", async () => {
      const element = createWithDialogSpy();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      const opening = element.handleDraftsButtonClick();
      await chooseModal("discard");
      await opening;
      assert.deepEqual(getFirstPost(element).text, "");
      assert.deepEqual(element._isDirty, false);
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 1);
    });

    it("keeps editing without opening when the save prompt is dismissed", async () => {
      const element = createWithDialogSpy();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      const opening = element.handleDraftsButtonClick();
      await dismissChoiceModal();
      await opening;
      assert.deepEqual(getFirstPost(element).text, "hello");
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 0);
    });

    it("confirms discarding over-limit text before opening", async () => {
      const element = createWithDialogSpy();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "x".repeat(1001), facets: [] },
      });
      const declinedOpening = element.handleDraftsButtonClick();
      await respondToConfirm(false);
      await declinedOpening;
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 0);
      assert.deepEqual(getFirstPost(element).text, "x".repeat(1001));

      const confirmedOpening = element.handleDraftsButtonClick();
      await respondToConfirm(true);
      await confirmedOpening;
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 1);
      assert.deepEqual(getFirstPost(element).text, "");
    });

    it("ignores clicks while a draft save is in flight", async () => {
      const element = createWithDialogSpy();
      element.handleInput(getFirstPost(element).id, {
        detail: { text: "hello", facets: [] },
      });
      element.state.$isSavingDraft.set(true);
      await element.handleDraftsButtonClick();
      assert.deepEqual(element.openDraftsDialog.mock.callCount(), 0);
    });
  });

  describe("PostComposer - drafts dialog wiring", () => {
    function makeDraftsDataLayer() {
      const dataLayer = makeTestDataLayer();
      dataLayer.dataStore.$drafts.set({ drafts: [], cursor: null });
      return dataLayer;
    }

    it("opens the drafts dialog and handles delete and close events", () => {
      const element = createPostComposer();
      element.dataLayer = makeDraftsDataLayer();
      connectElement(element);
      element.markSaved("draft-1", []);
      element.openDraftsDialog();
      const dialog = document.querySelector("drafts-dialog");
      assert(dialog !== null);
      assert.deepEqual(dialog.dataLayer, element.dataLayer);
      assert(dialog.querySelector("dialog").open);
      dialog.dispatchEvent(
        new CustomEvent("draft-deleted", { detail: { draftId: "draft-1" } }),
      );
      assert.deepEqual(element._draftId, null);
      dialog.dispatchEvent(new CustomEvent("dialog-closed"));
      assert.deepEqual(document.querySelector("drafts-dialog"), null);
    });

    it("restores the draft chosen from the drafts dialog", () => {
      const element = createPostComposer();
      element.dataLayer = makeDraftsDataLayer();
      connectElement(element);
      element.restoreFromDraft = mock.fn();
      element.openDraftsDialog();
      const dialog = document.querySelector("drafts-dialog");
      const draftView = { id: "draft-1", draft: { posts: [] } };
      dialog.dispatchEvent(
        new CustomEvent("draft-selected", { detail: { draftView } }),
      );
      assert.deepEqual(element.restoreFromDraft.mock.callCount(), 1);
      assert.deepEqual(
        element.restoreFromDraft.mock.calls[0].arguments[0],
        draftView,
      );
    });
  });

  describe("PostComposer - restoring draft media", () => {
    let originalWarn;

    beforeEach(() => {
      originalWarn = console.warn;
      console.warn = () => {};
    });

    afterEach(() => {
      console.warn = originalWarn;
    });

    function makeImageDraftView() {
      return {
        id: "draft-1",
        draft: {
          deviceId: getDraftDeviceId(),
          deviceName: "Web",
          posts: [
            {
              text: "with image",
              embedGallery: {
                $type: "app.bsky.draft.defs#draftEmbedGallery",
                items: [
                  {
                    $type: "app.bsky.draft.defs#draftEmbedImage",
                    alt: "pic alt",
                    localRef: {
                      $type: "app.bsky.draft.defs#draftEmbedLocalRef",
                      path: "image:abc",
                    },
                  },
                ],
              },
            },
          ],
        },
      };
    }

    it("restores draft images from the local media store", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.draftMediaStore,
        "readBlob",
        async () => new globalThis.window.Blob(["img"], { type: "image/png" }),
      );
      connectElement(element);
      await element.restoreFromDraft(makeImageDraftView());
      const image = getFirstPost(element).images[0];
      assert(image.dataUrl.startsWith("data:image/png"));
      assert.deepEqual(image.alt, "pic alt");
      assert.deepEqual(image.localRefPath, "image:abc");
      assert.deepEqual(image.file.name, "draft-image");
      assert.deepEqual(getFirstPost(element).unrestoredImages, null);
    });

    it("restores all images of a 6-image draft with ids and alt text", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.draftMediaStore,
        "readBlob",
        async () => new globalThis.window.Blob(["img"], { type: "image/png" }),
      );
      connectElement(element);
      const items = Array.from({ length: 6 }, (_, i) => ({
        $type: "app.bsky.draft.defs#draftEmbedImage",
        alt: `alt ${i}`,
        localRef: {
          $type: "app.bsky.draft.defs#draftEmbedLocalRef",
          path: `image:${i}`,
        },
      }));
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: getDraftDeviceId(),
          deviceName: "Web",
          posts: [
            {
              text: "six images",
              embedGallery: {
                $type: "app.bsky.draft.defs#draftEmbedGallery",
                items,
              },
            },
          ],
        },
      });
      const images = getFirstPost(element).images;
      assert.deepEqual(
        images.map((image) => image.localRefPath),
        items.map((item) => item.localRef.path),
      );
      assert.deepEqual(
        images.map((image) => image.alt),
        items.map((item) => item.alt),
      );
      assert.deepEqual(new Set(images.map((image) => image.id)).size, 6);
    });

    it("marks images unrestored when the local bytes are missing", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(
        element.dataLayer.draftMediaStore,
        "readBlob",
        async () => null,
      );
      connectElement(element);
      const draftView = makeImageDraftView();
      await element.restoreFromDraft(draftView);
      assert.deepEqual(getFirstPost(element).images, []);
      assert.deepEqual(
        getFirstPost(element).unrestoredImages,
        draftView.draft.posts[0].embedGallery.items,
      );
    });

    it("marks images unrestored when the read fails", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(element.dataLayer.draftMediaStore, "readBlob", async () => {
        throw new Error("idb broken");
      });
      connectElement(element);
      const draftView = makeImageDraftView();
      await element.restoreFromDraft(draftView);
      assert.deepEqual(getFirstPost(element).images, []);
      assert.deepEqual(
        getFirstPost(element).unrestoredImages,
        draftView.draft.posts[0].embedGallery.items,
      );
    });
  });

  describe("PostComposer - restoring draft quotes", () => {
    let originalWarn;

    beforeEach(() => {
      originalWarn = console.warn;
      console.warn = () => {};
    });

    afterEach(() => {
      console.warn = originalWarn;
    });

    function makeRecordDraftView(uri) {
      return {
        id: "draft-1",
        draft: {
          deviceId: "another-device",
          deviceName: "Web",
          posts: [
            {
              text: "quoting",
              embedRecords: [{ record: { uri, cid: "cid1" } }],
            },
          ],
        },
      };
    }

    function createComposerWithDeclarative(overrides = {}) {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      stubRecordLinkResolution(element.dataLayer, overrides);
      connectElement(element);
      return element;
    }

    it("restores a feed generator quote", async () => {
      const element = createComposerWithDeclarative();
      await element.restoreFromDraft(
        makeRecordDraftView(
          "at://did:plc:creator1/app.bsky.feed.generator/cool-feed",
        ),
      );
      assert.deepEqual(
        getFirstPost(element).quotedRecord.$type,
        "app.bsky.feed.defs#generatorView",
      );
    });

    it("restores a list quote", async () => {
      const element = createComposerWithDeclarative();
      await element.restoreFromDraft(
        makeRecordDraftView(
          "at://did:plc:creator1/app.bsky.graph.list/cool-list",
        ),
      );
      assert.deepEqual(
        getFirstPost(element).quotedRecord.$type,
        "app.bsky.graph.defs#listView",
      );
    });

    it("restores a starter pack quote", async () => {
      const element = createComposerWithDeclarative();
      await element.restoreFromDraft(
        makeRecordDraftView(
          "at://did:plc:creator1/app.bsky.graph.starterpack/cool-pack",
        ),
      );
      assert.deepEqual(
        getFirstPost(element).quotedRecord.$type,
        "app.bsky.graph.defs#starterPackViewBasic",
      );
    });

    it("drops a quoted post whose author disabled quotes", async () => {
      const element = createComposerWithDeclarative({
        ensurePost: async (uri) => ({
          uri,
          cid: "postcid",
          author: { did: "did:plc:creator1", handle: "creator1.test" },
          record: { text: "Original post", createdAt: "2025-01-01T00:00:00Z" },
          indexedAt: "2025-01-01T00:00:00.000Z",
          labels: [],
          viewer: { embeddingDisabled: true },
        }),
      });
      await element.restoreFromDraft(
        makeRecordDraftView("at://did:plc:creator1/app.bsky.feed.post/3abc"),
      );
      assert.deepEqual(getFirstPost(element).quotedRecord, null);
    });

    it("warns with a toast when the quoted record fails to load", async () => {
      const element = createComposerWithDeclarative({
        ensureFeedGenerator: async () => {
          throw new Error("not found");
        },
      });
      await element.restoreFromDraft(
        makeRecordDraftView(
          "at://did:plc:creator1/app.bsky.feed.generator/cool-feed",
        ),
      );
      assert.deepEqual(getFirstPost(element).quotedRecord, null);
      await waitFor(() =>
        toastText().includes("Couldn't load this draft's quoted record"),
      );
    });
  });

  describe("PostComposer - video selection and upload", () => {
    let videoEnv;
    let originalError;
    let originalWarn;

    beforeEach(() => {
      videoEnv = installVideoEnvStubs();
      originalError = console.error;
      originalWarn = console.warn;
      console.error = () => {};
      console.warn = () => {};
    });

    afterEach(() => {
      videoEnv.restore();
      console.error = originalError;
      console.warn = originalWarn;
    });

    it("uploads a selected video to done", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeVideoFile()]);
      assert.deepEqual(element._isDirty, true);
      await waitFor(() => getFirstPost(element).video?.status === "done");
      const video = getFirstPost(element).video;
      assert.deepEqual(video.jobId, "job-1");
      assert.deepEqual(video.blob, { $type: "blob", ref: "blobref" });
      assert.deepEqual(video.previewUrl, "blob:mock");
      assert.deepEqual(video.error, null);
    });

    it("uploads a selected GIF as a video with a still-image preview", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeGifFile()]);
      assert.deepEqual(getFirstPost(element).images.length, 0);
      await waitFor(() => getFirstPost(element).video?.status === "done");
      const video = getFirstPost(element).video;
      assert.deepEqual(video.file.type, "image/gif");
      assert.deepEqual(video.aspectRatio, { width: 320, height: 240 });
      await nextFrame();
      const preview = element.querySelector(".video-preview-item");
      assert(
        preview.querySelector('[data-testid="composer-video-gif-preview"]') !==
          null,
      );
      assert.deepEqual(preview.querySelector("video"), null);
    });

    it("warns and adds nothing when a GIF can't be read", async () => {
      videoEnv.metadataShouldFail = true;
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeGifFile()]);
      assert.deepEqual(getFirstPost(element).video, null);
      assert.deepEqual(getFirstPost(element).images.length, 0);
    });

    describe("with zero-delay timers", () => {
      const originalSetTimeout = globalThis.setTimeout;

      beforeEach(() => {
        globalThis.setTimeout = (fn) => originalSetTimeout(fn, 0);
      });

      afterEach(() => {
        globalThis.setTimeout = originalSetTimeout;
      });

      it("polls the processing job until completion", async () => {
        const element = createPostComposer();
        const dataLayer = makeVideoDataLayer({
          statuses: [
            { state: "JOB_STATE_PROCESSING", progress: 40 },
            {
              state: "JOB_STATE_COMPLETED",
              progress: 100,
              blob: { $type: "blob", ref: "blobref" },
            },
          ],
        });
        element.dataLayer = dataLayer;
        connectElement(element);
        await element.addMediaFiles(getFirstPost(element).id, [
          makeVideoFile(),
        ]);
        await waitFor(() => getFirstPost(element).video?.status === "done");
        assert.deepEqual(dataLayer.statusCalls.length, 2);
        assert.deepEqual(getFirstPost(element).video.progress, 100);
      });

      // The poll loop checks for an abort once per iteration, so let any
      // already-dispatched status request land before sampling the count.
      async function settlePolling() {
        for (let i = 0; i < 5; i++) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }

      function makeStuckUpload() {
        const element = createPostComposer();
        const dataLayer = makeVideoDataLayer({
          statuses: [{ state: "JOB_STATE_PROCESSING", progress: 10 }],
        });
        element.dataLayer = dataLayer;
        connectElement(element);
        return { element, dataLayer };
      }

      it("stops polling the job when the video is removed", async () => {
        const { element, dataLayer } = makeStuckUpload();
        await element.addMediaFiles(getFirstPost(element).id, [
          makeVideoFile(),
        ]);
        await waitFor(() => dataLayer.statusCalls.length >= 2);

        element.handleRemoveVideo(getFirstPost(element).id);
        await settlePolling();
        const settledCallCount = dataLayer.statusCalls.length;
        await settlePolling();
        assert.deepEqual(dataLayer.statusCalls.length, settledCallCount);
      });

      it("stops polling the job when the composer is closed", async () => {
        const { element, dataLayer } = makeStuckUpload();
        await element.addMediaFiles(getFirstPost(element).id, [
          makeVideoFile(),
        ]);
        await waitFor(() => dataLayer.statusCalls.length >= 2);

        element.remove();
        await settlePolling();
        const settledCallCount = dataLayer.statusCalls.length;
        await settlePolling();
        assert.deepEqual(dataLayer.statusCalls.length, settledCallCount);
        // A cancelled upload isn't a failure to report
        assert.deepEqual(getFirstPost(element).video.status, "processing");
        assert.deepEqual(toastText(), "");
      });
    });

    it("marks the video errored and blocks send when the upload fails", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer({
        limits: { canUpload: false, message: "No uploads allowed" },
      });
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeVideoFile()]);
      await waitFor(() => getFirstPost(element).video?.status === "error");
      assert.deepEqual(getFirstPost(element).video.error, "No uploads allowed");
      assert(toastText().includes("No uploads allowed"));
      assert.deepEqual(element.isSendBlocked(), true);
      await nextFrame();
      assert(
        element.querySelector('[data-testid="composer-submit-button"]')
          .disabled,
      );
    });

    it("rejects a video when images are already selected", async () => {
      const element = createPostComposer();
      connectElement(element);
      patchFirstPost(element, { images: [makeSelectedImage("data:a")] });
      await element.addMediaFiles(getFirstPost(element).id, [makeVideoFile()]);
      assert.deepEqual(getFirstPost(element).video, null);
      assert(toastText().includes("multiple media types"));
      assert.deepEqual(element._isDirty, false);
    });

    it("keeps only the first of multiple selected videos", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [
        makeVideoFile("a.mp4"),
        makeVideoFile("b.mp4"),
      ]);
      assert(toastText().includes("one video at a time"));
      await waitFor(() => getFirstPost(element).video?.status === "done");
      assert.deepEqual(getFirstPost(element).video.file.name, "a.mp4");
    });

    it("rejects unsupported video formats", async () => {
      const element = createPostComposer();
      connectElement(element);
      const file = new globalThis.window.File(["avi-bytes"], "clip.avi", {
        type: "video/avi",
      });
      await element.addMediaFiles(getFirstPost(element).id, [file]);
      assert.deepEqual(getFirstPost(element).video, null);
      assert(toastText().includes("Unsupported video format"));
    });

    it("surfaces metadata read failures", async () => {
      videoEnv.metadataShouldFail = true;
      const element = createPostComposer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeVideoFile()]);
      assert.deepEqual(getFirstPost(element).video, null);
      assert(toastText().includes("Could not read video file."));
    });

    it("patchSelectedVideo ignores stale tokens", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeVideoFile()]);
      await waitFor(() => getFirstPost(element).video?.status === "done");
      const result = element.patchSelectedVideo(
        getFirstPost(element).id,
        Symbol("stale"),
        { alt: "stale alt" },
      );
      assert.deepEqual(result, null);
      assert.deepEqual(getFirstPost(element).video.alt, "");
    });

    it("clearComposer revokes the video preview URL", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      connectElement(element);
      await element.addMediaFiles(getFirstPost(element).id, [makeVideoFile()]);
      await waitFor(() => getFirstPost(element).video?.status === "done");
      element.clearComposer();
      assert(videoEnv.revokedUrls.includes("blob:mock"));
      assert.deepEqual(getFirstPost(element).video, null);
    });

    it("removing a thread post revokes its video preview URL", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      connectElement(element);
      patchFirstPost(element, { text: "first post" });
      element.handleAddPost();
      const secondId = element.state.$posts.get()[1].id;
      await element.addMediaFiles(secondId, [makeVideoFile()]);
      await waitFor(() => element._getPost(secondId).video?.status === "done");
      const removal = element.handleRemovePost(secondId);
      await respondToConfirm(true);
      await removal;
      assert.deepEqual(element.state.$posts.get().length, 1);
      assert(videoEnv.revokedUrls.includes("blob:mock"));
    });

    it("restores a draft video with alt text and captions", async () => {
      const element = createPostComposer();
      element.dataLayer = makeVideoDataLayer();
      mock.method(
        element.dataLayer.draftMediaStore,
        "readBlob",
        async () => new globalThis.window.Blob(["vid"], { type: "video/mp4" }),
      );
      connectElement(element);
      const videoEmbed = {
        $type: "app.bsky.draft.defs#draftEmbedVideo",
        alt: "vid alt",
        captions: [{ lang: "en" }],
        localRef: {
          $type: "app.bsky.draft.defs#draftEmbedLocalRef",
          path: "video:video/mp4:abc.mp4",
        },
      };
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: getDraftDeviceId(),
          deviceName: "Web",
          posts: [{ text: "video draft", embedVideos: [videoEmbed] }],
        },
      });
      const postState = getFirstPost(element);
      assert(postState.video !== null);
      assert.deepEqual(postState.video.alt, "vid alt");
      assert.deepEqual(postState.video.file.name, "draft-video.mp4");
      assert.deepEqual(postState.draftVideoCaptions, [{ lang: "en" }]);
      assert.deepEqual(postState.unrestoredVideo, null);
    });

    it("marks the video unrestored when the local read fails", async () => {
      const element = createPostComposer();
      element.dataLayer = makeTestDataLayer();
      mock.method(element.dataLayer.draftMediaStore, "readBlob", async () => {
        throw new Error("idb broken");
      });
      connectElement(element);
      const videoEmbed = {
        $type: "app.bsky.draft.defs#draftEmbedVideo",
        localRef: {
          $type: "app.bsky.draft.defs#draftEmbedLocalRef",
          path: "video:video/mp4:abc.mp4",
        },
      };
      await element.restoreFromDraft({
        id: "draft-1",
        draft: {
          deviceId: getDraftDeviceId(),
          deviceName: "Web",
          posts: [{ text: "video draft", embedVideos: [videoEmbed] }],
        },
      });
      assert.deepEqual(getFirstPost(element).video, null);
      assert.deepEqual(getFirstPost(element).unrestoredVideo, videoEmbed);
      await waitFor(() =>
        toastText().includes("Couldn't restore this draft's video"),
      );
    });
  });
});
