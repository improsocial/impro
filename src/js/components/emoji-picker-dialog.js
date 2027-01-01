import { Component } from "/js/components/component.js";
import { scrollLocks } from "/js/scrollLocks.js";
import {
  computeAnchoredPosition,
  getVisibleViewport,
  isIOS,
  isSafari,
} from "/js/utils.js";

let loadPickerPromise = null;

function loadPickerComponent() {
  loadPickerPromise ??= import("/js/lib/emoji-picker-element.js").catch(
    (error) => {
      loadPickerPromise = null;
      console.error("Failed to load emoji-picker-element", error);
    },
  );
  return loadPickerPromise;
}

const EMOJI_FONT_FAMILY =
  '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const EMOJI_TEST_CANVAS_SIZE = 16;
const EMOJI_VERSION_TEST_EMOJI = [
  ["🫫", 18],
  ["🫪", 17],
  ["🫩", 16],
  ["🫨", 15.1],
  ["🫠", 14],
  ["🥲", 13.1],
  ["🥻", 12.1],
  ["🥰", 11],
  ["🤩", 5],
  ["👱‍♀️", 4],
  ["🤣", 3],
  ["👁️‍🗨️", 2],
  ["😀", 1],
];

function averageEmojiColor(emoji, color) {
  const size = EMOJI_TEST_CANVAS_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return null;
  }
  context.textBaseline = "top";
  context.font = `100px ${EMOJI_FONT_FAMILY}`;
  context.fillStyle = color;
  context.scale(size / 100, size / 100);
  context.fillText(emoji, 0, 0);
  const pixels = context.getImageData(0, 0, size, size).data;
  const sums = [0, 0, 0, 0];
  for (let i = 0; i < pixels.length; i++) {
    sums[i % 4] += pixels[i];
  }
  return sums.map((sum) => Math.round(sum / (size * size))).join(",");
}

function isColorEmojiSupported(emoji) {
  const black = averageEmojiColor(emoji, "#000");
  const white = averageEmojiColor(emoji, "#fff");
  return black !== null && black === white && !black.startsWith("0,0,0,");
}

// The built-in emoji picker version detection isn't working on ios safari,
// so use our own custom method
function appleEmojiVersion() {
  if (!isIOS() && !isSafari()) {
    return null;
  }
  const supported = EMOJI_VERSION_TEST_EMOJI.find(([emoji]) =>
    isColorEmojiSupported(emoji),
  );
  return supported ? supported[1] : null;
}

class EmojiPickerDialog extends Component {
  static tagName = "emoji-picker-dialog";

  connectedCallback() {
    if (this._initialized) {
      return;
    }
    loadPickerComponent();
    this.scrollLock = null;
    this.isOpen = false;
    this._initialized = true;
  }

  disconnectedCallback() {
    this.close();
  }

  open(anchor) {
    if (this.isOpen) {
      return;
    }
    this._anchor = anchor ?? this;
    const dialog = document.createElement("dialog");
    dialog.className = "emoji-picker-dialog-host";
    const picker = document.createElement("emoji-picker");
    const emojiVersion = appleEmojiVersion();
    if (emojiVersion !== null) {
      picker.setAttribute("emoji-version", String(emojiVersion));
    }
    picker.style.visibility = "hidden";
    dialog.appendChild(picker);
    dialog.addEventListener("emoji-click", this._handleEmojiClick);
    dialog.addEventListener("click", (event) => {
      // A click whose target is the dialog itself means the backdrop was clicked
      if (event.target === event.currentTarget) {
        this.close();
      }
    });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.close();
    });
    dialog.addEventListener("close", () => this._finishClose(dialog), {
      once: true,
    });
    document.body.appendChild(dialog);
    dialog.showModal();
    this.scrollLock ??= scrollLocks.acquire({ target: this });
    this.isOpen = true;
    this._dialog = dialog;
    this._picker = picker;
    loadPickerComponent().then(() => {
      if (this._picker === picker) {
        this._positionPicker();
      }
    });
    this._reposition = () => this._positionPicker();
    window.addEventListener("resize", this._reposition);
  }

  close() {
    if (!this.isOpen) {
      return;
    }
    window.removeEventListener("resize", this._reposition);
    this._reposition = null;
    this._picker = null;
    const dialog = this._dialog;
    if (dialog?.open) {
      dialog.close();
    } else {
      this._finishClose(dialog);
    }
  }

  _finishClose(dialog) {
    dialog?.remove();
    this._dialog = null;
    this._anchor = null;
    this.scrollLock?.release();
    this.scrollLock = null;
    this.isOpen = false;
  }

  // Position the picker as a fixed-viewport overlay so it can't fall off
  // small screens. Prefers placing it above the anchor and flips below when
  // there isn't room; when neither side fits, the picker shrinks to the
  // larger side.
  _positionPicker() {
    const dialog = this._dialog;
    const picker = this._picker;
    if (!dialog || !picker) {
      return;
    }
    picker.style.height = "";
    const anchor = (this._anchor ?? this).getBoundingClientRect();
    const dialogRect = dialog.getBoundingClientRect();
    const { x, y, maxHeight, placement } = computeAnchoredPosition(
      anchor,
      dialogRect,
      getVisibleViewport(),
      { prefer: "top", offset: 8, padding: 8 },
    );
    picker.style.height = dialogRect.height > maxHeight ? `${maxHeight}px` : "";
    dialog.style.top = `${y}px`;
    dialog.style.left = `${x}px`;
    dialog.dataset.placement = placement;
    picker.style.visibility = "";
  }

  _handleEmojiClick = (event) => {
    this.dispatchEvent(
      new CustomEvent("select", { detail: { emoji: event.detail.unicode } }),
    );
  };
}

EmojiPickerDialog.register();
