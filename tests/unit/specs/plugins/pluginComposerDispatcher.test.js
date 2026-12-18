import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { PluginComposerDispatcher } from "/js/plugins/pluginComposerDispatcher.js";

describe("PluginComposerDispatcher", () => {
  const context = { imageId: "img-1" };

  function makeDispatcher(listeners = []) {
    return new PluginComposerDispatcher({
      getImageAddedListeners: () => listeners,
    });
  }

  function makeComposer() {
    return {
      getPluginImage: async (imageId) => ({ imageId, revision: 0 }),
      setImageAltText: mock.fn(() => true),
      setAltTextInput: mock.fn(() => true),
    };
  }

  describe("runImageAdded", () => {
    beforeEach(() => {
      mock.method(console, "error", () => {});
    });

    afterEach(() => {
      mock.restoreAll();
    });

    it("resolves null when there are no listeners", async () => {
      const dispatcher = makeDispatcher();
      assert.equal(dispatcher.hasImageAddedListeners(), false);
      assert.equal(await dispatcher.runImageAdded(context), null);
    });

    it("uses the first non-empty result in listener order, trimmed", async () => {
      const dispatcher = makeDispatcher([
        ["alpha", async () => ({ altText: "   " })],
        ["beta", async () => ({ altText: "  A small orange cat  " })],
        ["gamma", async () => ({ altText: "Another description" })],
      ]);
      assert.equal(
        await dispatcher.runImageAdded(context),
        "A small orange cat",
      );
    });

    it("waits for every listener before resolving", async () => {
      let resolveSlow = null;
      const dispatcher = makeDispatcher([
        ["alpha", async () => ({ altText: "Fast" })],
        [
          "beta",
          () =>
            new Promise((resolve) => {
              resolveSlow = resolve;
            }),
        ],
      ]);
      let settled = false;
      const running = dispatcher.runImageAdded(context).then((altText) => {
        settled = true;
        return altText;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(settled, false);
      resolveSlow({ altText: null });
      assert.equal(await running, "Fast");
    });

    it("caps alt text at 2000 characters", async () => {
      const dispatcher = makeDispatcher([
        ["alpha", async () => ({ altText: "x".repeat(2500) })],
      ]);
      const altText = await dispatcher.runImageAdded(context);
      assert.equal(altText.length, 2000);
    });

    it("skips listeners that throw or return a non-string", async () => {
      const dispatcher = makeDispatcher([
        [
          "alpha",
          async () => {
            throw new Error("boom");
          },
        ],
        ["beta", async () => ({ altText: 42 })],
        ["gamma", async () => ({ altText: "Fallback alt" })],
      ]);
      assert.equal(await dispatcher.runImageAdded(context), "Fallback alt");
    });
  });

  describe("composer actions", () => {
    it("report no image and unapplied writes when no composer is attached", async () => {
      const dispatcher = makeDispatcher();
      assert.equal(await dispatcher.getImage("img-1"), null);
      assert.equal(dispatcher.setImageAltText("img-1", "A cat", null), false);
      assert.equal(dispatcher.setAltTextInput("img-1", "A cat", null), false);
    });

    it("forward to the attached composer until it detaches", async () => {
      const dispatcher = makeDispatcher();
      const composer = makeComposer();
      dispatcher.attach(composer);
      assert.deepEqual(await dispatcher.getImage("img-1"), {
        imageId: "img-1",
        revision: 0,
      });
      assert.equal(dispatcher.setImageAltText("img-1", " A cat ", 4), true);
      assert.deepEqual(composer.setImageAltText.mock.calls[0].arguments, [
        "img-1",
        "A cat",
        4,
      ]);
      dispatcher.detach(composer);
      assert.equal(await dispatcher.getImage("img-1"), null);
      assert.equal(dispatcher.setAltTextInput("img-1", "A cat", null), false);
      assert.equal(composer.setAltTextInput.mock.callCount(), 0);
    });

    it("reject non-string text", () => {
      const dispatcher = makeDispatcher();
      dispatcher.attach(makeComposer());
      assert.throws(
        () => dispatcher.setImageAltText("img-1", null, null),
        /requires text to be a string/,
      );
    });
  });

  describe("posting disabled", () => {
    it("stays disabled while any plugin has the flag on", () => {
      const dispatcher = makeDispatcher();
      dispatcher.attach(makeComposer());
      dispatcher.setPostingDisabled("alpha", true);
      dispatcher.setPostingDisabled("beta", true);
      dispatcher.setPostingDisabled("alpha", false);
      assert.equal(dispatcher.$postingDisabled.get(), true);
      dispatcher.setPostingDisabled("beta", false);
      assert.equal(dispatcher.$postingDisabled.get(), false);
    });

    it("clears every flag when the composer detaches", () => {
      const dispatcher = makeDispatcher();
      const composer = makeComposer();
      dispatcher.attach(composer);
      dispatcher.setPostingDisabled("alpha", true);
      dispatcher.detach(composer);
      assert.equal(dispatcher.$postingDisabled.get(), false);
    });

    it("ignores the flag when no composer is attached", () => {
      const dispatcher = makeDispatcher();
      dispatcher.setPostingDisabled("alpha", true);
      assert.equal(dispatcher.$postingDisabled.get(), false);
    });
  });
});
