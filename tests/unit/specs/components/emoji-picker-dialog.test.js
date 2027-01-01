import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import "/js/components/emoji-picker-dialog.js";

describe("emoji-picker-dialog", () => {
  function connectElement(element) {
    const container = document.createElement("div");
    container.className = "page-visible";
    container.appendChild(element);
    document.body.appendChild(container);
    return container;
  }

  function getHostDialog() {
    return document.body.querySelector("dialog.emoji-picker-dialog-host");
  }

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("EmojiPickerDialog - initial state", () => {
    it("should start closed with no host dialog in the DOM", () => {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      assert.deepEqual(element.isOpen, false);
      assert.deepEqual(getHostDialog(), null);
    });
  });

  describe("EmojiPickerDialog - placement", () => {
    function openAt(anchorRect, pickerHeight) {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      const anchor = document.createElement("button");
      anchor.getBoundingClientRect = () => ({ left: 20, ...anchorRect });
      document.body.appendChild(anchor);
      element.open(anchor);
      const host = getHostDialog();
      host.getBoundingClientRect = () => ({
        width: 300,
        height: pickerHeight,
      });
      window.dispatchEvent(new window.Event("resize"));
      return host;
    }

    it("opens above the anchor when the picker fits", () => {
      const host = openAt({ top: 500, bottom: 530 }, 400);

      assert.deepEqual(host.dataset.placement, "top");
      assert.deepEqual(host.style.top, `${500 - 8 - 400}px`);
    });

    it("opens below the anchor when there is more room below", () => {
      const host = openAt({ top: 50, bottom: 80 }, 400);

      assert.deepEqual(host.dataset.placement, "bottom");
      assert.deepEqual(host.style.top, "88px");
    });

    it("shrinks the picker when it fits on neither side", () => {
      const host = openAt({ top: 300, bottom: 330 }, 5000);

      assert.deepEqual(
        host.querySelector("emoji-picker").style.height,
        `${window.innerHeight - 330 - 8 - 8}px`,
      );
    });
  });

  describe("EmojiPickerDialog - open / close", () => {
    it("should append a top-level host dialog containing an emoji-picker on open()", () => {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      element.open();
      assert.deepEqual(element.isOpen, true);
      const host = getHostDialog();
      assert(host !== null, "host dialog should be in the body");
      assert.deepEqual(host.parentElement, document.body);
      assert(host.querySelector("emoji-picker") !== null);
      // The picker should NOT live inside the <emoji-picker-dialog> element.
      assert.deepEqual(element.querySelector("emoji-picker"), null);
    });

    it("should remove the host dialog and flip isOpen on close()", async () => {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      element.open();
      await element.close();
      assert.deepEqual(element.isOpen, false);
      assert.deepEqual(getHostDialog(), null);
    });

    it("should be a no-op when open() is called twice in a row", () => {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      element.open();
      element.open();
      assert.deepEqual(
        document.body.querySelectorAll("dialog.emoji-picker-dialog-host")
          .length,
        1,
      );
    });
  });

  describe("EmojiPickerDialog - emoji version", () => {
    const IPHONE_USER_AGENT =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";
    const CHROME_USER_AGENT =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
    const COLOR_EMOJI = [180, 120, 43, 186];
    const originalUserAgent = Object.getOwnPropertyDescriptor(
      navigator,
      "userAgent",
    );
    const originalGetContext = window.HTMLCanvasElement.prototype.getContext;

    function setUserAgent(userAgent) {
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        value: userAgent,
      });
    }

    function stubCanvas(renderEmoji) {
      window.HTMLCanvasElement.prototype.getContext = function () {
        const canvas = this;
        const context = {
          fillStyle: null,
          text: null,
          scale() {},
          fillText(text) {
            context.text = text;
          },
          getImageData() {
            const pixel = renderEmoji(context.text, context.fillStyle);
            const data = new Uint8ClampedArray(
              canvas.width * canvas.height * 4,
            );
            for (let i = 0; i < data.length; i++) {
              data[i] = pixel[i % 4];
            }
            return { data };
          },
        };
        return context;
      };
    }

    function textColor(fillStyle) {
      return fillStyle === "#000" ? [0, 0, 0, 120] : [255, 255, 255, 120];
    }

    function openPicker() {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      element.open();
      return getHostDialog().querySelector("emoji-picker");
    }

    afterEach(() => {
      window.HTMLCanvasElement.prototype.getContext = originalGetContext;
      if (originalUserAgent) {
        Object.defineProperty(navigator, "userAgent", originalUserAgent);
      } else {
        delete navigator.userAgent;
      }
    });

    it("should set the newest emoji version that renders in color on Apple devices", () => {
      setUserAgent(IPHONE_USER_AGENT);
      stubCanvas(() => COLOR_EMOJI);
      assert.deepEqual(openPicker().getAttribute("emoji-version"), "18");
    });

    it("should skip versions whose test emoji render as text-colored boxes", () => {
      setUserAgent(IPHONE_USER_AGENT);
      stubCanvas((emoji, fillStyle) =>
        emoji === "🫫" || emoji === "🫪" ? textColor(fillStyle) : COLOR_EMOJI,
      );
      assert.deepEqual(openPicker().getAttribute("emoji-version"), "16");
    });

    it("should leave detection to the picker when no test emoji renders", () => {
      setUserAgent(IPHONE_USER_AGENT);
      stubCanvas(() => [0, 0, 0, 0]);
      assert.deepEqual(openPicker().hasAttribute("emoji-version"), false);
    });

    it("should leave detection to the picker when canvas is unavailable", () => {
      setUserAgent(IPHONE_USER_AGENT);
      window.HTMLCanvasElement.prototype.getContext = () => null;
      assert.deepEqual(openPicker().hasAttribute("emoji-version"), false);
    });

    it("should leave detection to the picker on non-Apple browsers", () => {
      setUserAgent(CHROME_USER_AGENT);
      stubCanvas(() => COLOR_EMOJI);
      assert.deepEqual(openPicker().hasAttribute("emoji-version"), false);
    });
  });

  describe("EmojiPickerDialog - emoji-click forwarding", () => {
    it("should re-dispatch emoji-click as a 'select' event with the unicode", () => {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      element.open();

      let received = null;
      element.addEventListener("select", (event) => {
        received = event.detail;
      });

      const picker = getHostDialog().querySelector("emoji-picker");
      picker.dispatchEvent(
        new CustomEvent("emoji-click", {
          detail: { unicode: "🎉" },
          bubbles: true,
        }),
      );

      assert(received !== null, "select event should fire");
      assert.deepEqual(received.emoji, "🎉");
    });
  });

  describe("EmojiPickerDialog - backdrop click", () => {
    it("should close when the host dialog itself is clicked (backdrop)", async () => {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      element.open();

      const host = getHostDialog();
      host.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();

      assert.deepEqual(element.isOpen, false);
      assert.deepEqual(getHostDialog(), null);
    });

    it("should NOT close when a click originates inside the picker", () => {
      const element = document.createElement("emoji-picker-dialog");
      connectElement(element);
      element.open();

      const picker = getHostDialog().querySelector("emoji-picker");
      picker.dispatchEvent(new MouseEvent("click", { bubbles: true }));

      assert.deepEqual(element.isOpen, true);
      assert(getHostDialog() !== null);
    });
  });

  describe("EmojiPickerDialog - disconnection cleanup", () => {
    it("should close (remove host dialog, clear isOpen) when removed from the DOM", async () => {
      const element = document.createElement("emoji-picker-dialog");
      const container = connectElement(element);
      element.open();
      assert.deepEqual(element.isOpen, true);

      container.removeChild(element);
      await Promise.resolve();

      assert.deepEqual(element.isOpen, false);
      assert.deepEqual(getHostDialog(), null);
    });
  });
});
