import { Component } from "/js/components/component.js";
import { computeAnchoredPosition, getVisibleViewport } from "/js/utils.js";

export class FloatingCard extends Component {
  static tagName = "floating-card";

  #anchorRect = null;
  #observer = null;
  #rafId = 0;

  connectedCallback() {
    if (this._initialized) return;
    this._initialized = true;
    this.setAttribute("popover", "manual");
    const s = this.style;
    s.position = "fixed";
    s.top = "0";
    s.left = "0";
    s.right = "auto";
    s.bottom = "auto";
    s.margin = "0";
    s.padding = "0";
    s.border = "none";
    s.background = "transparent";
    s.overflow = "visible";
    if (!s.width) s.width = "300px";
    s.height = "auto";
    this.dataset.state = "closed";
  }

  disconnectedCallback() {
    this.#stopObserving();
    if (this.#rafId) cancelAnimationFrame(this.#rafId);
    this.#rafId = 0;
  }

  get isOpen() {
    return this.matches(":popover-open");
  }

  open(anchorRect) {
    if (anchorRect) this.#anchorRect = anchorRect;
    if (!this.isOpen) {
      this.style.visibility = "hidden";
      this.showPopover();
      this.dataset.state = "open";
    }
    this.#startObserving();
    this.#scheduleReposition();
  }

  reposition(anchorRect) {
    if (anchorRect) this.#anchorRect = anchorRect;
    this.#scheduleReposition();
  }

  close() {
    this.#stopObserving();
    if (this.isOpen) this.hidePopover();
    this.dataset.state = "closed";
  }

  #scheduleReposition() {
    if (this.#rafId) return;
    this.#rafId = requestAnimationFrame(() => {
      this.#rafId = 0;
      if (!this.isOpen || !this.#anchorRect) return;
      const rect = this.getBoundingClientRect();
      const { x, y, maxWidth, maxHeight, placement } = computeAnchoredPosition(
        this.#anchorRect,
        {
          width: rect.width || parseFloat(this.style.width) || 300,
          height: rect.height || 200,
        },
        getVisibleViewport(),
      );
      this.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      this.style.maxWidth = `${maxWidth}px`;
      this.style.maxHeight = `${maxHeight}px`;
      this.dataset.placement = placement;
      this.style.visibility = "";
    });
  }

  #startObserving() {
    if (this.#observer) return;
    this.#observer = new MutationObserver(() => this.#scheduleReposition());
    this.#observer.observe(this, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  #stopObserving() {
    this.#observer?.disconnect();
    this.#observer = null;
  }
}

FloatingCard.register();
