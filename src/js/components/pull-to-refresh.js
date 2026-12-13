import { Component, getChildrenFragment } from "/js/components/component.js";
import {
  hasTextSelection,
  SNAP_BACK_EASING,
  SNAP_BACK_MS,
} from "/js/dragHelpers.js";
import { haptics } from "/js/haptics.js";
import { isStandalonePWA, prefersReducedMotion } from "/js/utils.js";

const RUBBER_BAND_COEFFICIENT = 0.55;
const THRESHOLD_PX = 100;
const HOLD_PX = 60;

function rubberBand(distance, dimension) {
  return (
    (1 - 1 / ((distance * RUBBER_BAND_COEFFICIENT) / dimension + 1)) * dimension
  );
}

class PullToRefresh extends Component {
  static tagName = "pull-to-refresh";

  connectedCallback() {
    if (!this._initialized) {
      this._render();
      this._initialized = true;
    }
    if (!isStandalonePWA()) return;
    this._tracking = false;
    this._pulling = false;
    this._triggered = false;
    this._refreshing = false;
    this.addEventListener("touchstart", this._handleTouchStart, {
      passive: true,
    });
    this.addEventListener("touchmove", this._handleTouchMove, {
      passive: false,
    });
    this.addEventListener("touchend", this._handleTouchEnd);
    this.addEventListener("touchcancel", this._handleTouchEnd);
  }

  disconnectedCallback() {
    this.removeEventListener("touchstart", this._handleTouchStart);
    this.removeEventListener("touchmove", this._handleTouchMove);
    this.removeEventListener("touchend", this._handleTouchEnd);
    this.removeEventListener("touchcancel", this._handleTouchEnd);
    clearTimeout(this._settleTimer);
    this._tracking = false;
    this._pulling = false;
    if (!this._refreshing) {
      this._indicator.classList.remove("is-refreshing");
      this._setOffset(0, { animate: false });
    }
  }

  _render() {
    const children = getChildrenFragment(this);
    this._indicator = document.createElement("div");
    this._indicator.classList.add("pull-to-refresh-indicator");
    this._indicator.setAttribute("aria-hidden", "true");
    const progress = document.createElement("div");
    progress.classList.add("pull-to-refresh-progress");
    const spinner = document.createElement("div");
    spinner.classList.add("loading-spinner");
    this._indicator.append(progress, spinner);
    this._content = document.createElement("div");
    this._content.classList.add("pull-to-refresh-content");
    this._content.appendChild(children);
    this.append(this._indicator, this._content);
  }

  _setOffset(offset, { animate }) {
    const transition =
      animate && !prefersReducedMotion()
        ? `transform ${SNAP_BACK_MS}ms ${SNAP_BACK_EASING}, opacity ${SNAP_BACK_MS}ms ${SNAP_BACK_EASING}`
        : "none";
    this._content.style.transition = transition;
    this._indicator.style.transition = transition;
    this._content.style.transform = offset > 0 ? `translateY(${offset}px)` : "";
    this._indicator.style.transform =
      offset > 0 ? `translateY(${offset / 2}px)` : "";
    this._indicator.style.opacity =
      offset > 0 ? String(Math.min(1, offset / THRESHOLD_PX)) : "";
  }

  _handleTouchStart = (event) => {
    if (this._refreshing || event.touches.length > 1) return;
    if (window.scrollY > 0) return;
    if (event.target.closest("dialog")) return;
    if (hasTextSelection()) return;
    const touch = event.touches[0];
    this._tracking = true;
    this._pulling = false;
    this._triggered = false;
    this._startX = touch.clientX;
    this._startY = touch.clientY;
  };

  _handleTouchMove = (event) => {
    if (!this._tracking) return;
    const touch = event.touches[0];
    const deltaY = touch.clientY - this._startY;
    const deltaX = touch.clientX - this._startX;
    if (!this._pulling) {
      if (deltaX === 0 && deltaY === 0) return;
      if (deltaY <= 0 || Math.abs(deltaX) >= deltaY) {
        this._tracking = false;
        return;
      }
      this._pulling = true;
      clearTimeout(this._settleTimer);
      this._indicator.classList.remove("is-refreshing");
    }
    event.preventDefault();
    const offset = rubberBand(Math.max(0, deltaY), window.innerHeight);
    this._indicator.style.setProperty(
      "--pull-progress",
      String(Math.min(1, offset / THRESHOLD_PX)),
    );
    this._setOffset(offset, { animate: false });
    if (offset >= THRESHOLD_PX && !this._triggered) {
      this._triggered = true;
      haptics.impactLight();
      this._refresh();
    }
  };

  _handleTouchEnd = () => {
    if (!this._tracking) return;
    this._tracking = false;
    if (!this._pulling) return;
    this._pulling = false;
    if (this._refreshing) {
      this._setOffset(HOLD_PX, { animate: true });
    } else {
      this._settle();
    }
  };

  async _refresh() {
    this._refreshing = true;
    this._indicator.classList.add("is-refreshing");
    try {
      await this.onRefresh();
    } catch (error) {
      console.warn("Pull to refresh failed", error);
    } finally {
      this._refreshing = false;
      if (!this._pulling) this._settle();
    }
  }

  _settle() {
    this._setOffset(0, { animate: true });
    clearTimeout(this._settleTimer);
    this._settleTimer = setTimeout(() => {
      this._indicator.classList.remove("is-refreshing");
    }, SNAP_BACK_MS);
  }
}

PullToRefresh.register();
