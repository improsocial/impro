import { Component, getChildrenFragment } from "/js/components/component.js";
import { html, render } from "/js/lib/lit-html.js";
import { ImageLoader, prefersReducedMotion } from "/js/utils.js";
import { SNAP_BACK_MS, SNAP_BACK_EASING } from "/js/dragHelpers.js";
import { enablePinchZoom } from "/js/zoomHelpers.js";
import { scrollLocks } from "/js/scrollLocks.js";
import { closeWithAnimation } from "/js/dialogHelpers.js";
import "/js/components/app-icon.js";

const SWIPE_LOCK_PX = 8;
const SWIPE_GAP_PX = 24;
const SWIPE_DISTANCE_RATIO = 0.2;
const SWIPE_MAX_THRESHOLD_PX = 80;
const SWIPE_FLICK_VELOCITY = 0.35;
const SWIPE_FLICK_MIN_DISTANCE_PX = 15;
const SWIPE_VELOCITY_WINDOW_MS = 100;
const SWIPE_MIN_VELOCITY_DT_MS = 15;
const SWIPE_EDGE_RESISTANCE = 0.25;
const SWIPE_IGNORE_SELECTOR =
  ".lightbox-close, .lightbox-nav, .lightbox-alt-text, button";

// Enables horizontal swipe navigation between lightbox slides while yielding
// to pinch-to-zoom, zoomed panning, and vertical drags.
function enableSwipeNavigation(
  dialog,
  { getImageCount, getCurrentIndex, isZoomed, onNavigate, onSwipeEnd },
) {
  const activePointers = new Set();
  let hadMultiTouch = false;
  let tracking = false;
  let locked = false;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let currentDx = 0;
  let samples = [];
  let settleTimer = null;
  let settleCleanup = null;

  const getStage = () => dialog.querySelector(".lightbox-stage");
  const getTrack = () => dialog.querySelector(".lightbox-track");

  const cancelSettle = () => {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    if (settleCleanup) {
      settleCleanup();
      settleCleanup = null;
    }
  };

  const resetTrackImmediately = () => {
    cancelSettle();
    const track = getTrack();
    if (!track) return;
    track.style.transition = "";
    track.style.transform = "";
    delete track.dataset.swiping;
  };

  const pushSample = (x) => {
    const t = performance.now();
    samples.push({ x, t });
    while (samples.length > 1 && t - samples[0].t > SWIPE_VELOCITY_WINDOW_MS) {
      samples.shift();
    }
  };

  const getVelocityX = () => {
    if (samples.length < 2) return 0;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const dt = last.t - first.t;
    if (dt < SWIPE_MIN_VELOCITY_DT_MS) return 0;
    return (last.x - first.x) / dt;
  };

  const animateTrackTo = (targetX, onDone) => {
    const track = getTrack();
    if (!track) {
      onDone();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      cancelSettle();
      onDone();
    };
    const onTransitionEnd = (e) => {
      if (e.target === track && e.propertyName === "transform") {
        finish();
      }
    };
    track.addEventListener("transitionend", onTransitionEnd);
    settleCleanup = () => {
      track.removeEventListener("transitionend", onTransitionEnd);
    };
    settleTimer = setTimeout(finish, SNAP_BACK_MS + 50);
    track.style.transition = `transform ${SNAP_BACK_MS}ms ${SNAP_BACK_EASING}`;
    track.style.transform = `translate3d(${targetX}px, 0, 0)`;
  };

  const onPointerDown = (event) => {
    if (getImageCount() <= 1 || event.button > 0) return;
    if (event.target.closest?.(SWIPE_IGNORE_SELECTOR)) return;

    activePointers.add(event.pointerId);
    if (activePointers.size > 1) {
      hadMultiTouch = true;
      if (locked) {
        resetTrackImmediately();
      }
      tracking = false;
      locked = false;
      activePointerId = null;
      return;
    }

    if (hadMultiTouch || isZoomed()) return;

    cancelSettle();
    tracking = true;
    locked = false;
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    currentDx = 0;
    samples = [];
    pushSample(startX);
  };

  const onPointerMove = (event) => {
    if (!tracking || event.pointerId !== activePointerId) return;
    if (hadMultiTouch || isZoomed()) {
      if (locked) {
        resetTrackImmediately();
      }
      tracking = false;
      locked = false;
      activePointerId = null;
      return;
    }

    const dx = event.clientX - startX;
    const dy = event.clientY - startY;

    if (!locked) {
      if (Math.abs(dx) < SWIPE_LOCK_PX && Math.abs(dy) < SWIPE_LOCK_PX) {
        return;
      }
      if (Math.abs(dy) >= Math.abs(dx)) {
        tracking = false;
        activePointerId = null;
        return;
      }
      locked = true;
      const track = getTrack();
      if (track) {
        track.dataset.swiping = "true";
        track.style.transition = "none";
      }
    }

    currentDx = dx;
    pushSample(event.clientX);

    const currentIndex = getCurrentIndex();
    const atStart = dx > 0 && currentIndex === 0;
    const atEnd = dx < 0 && currentIndex === getImageCount() - 1;
    const effectiveDx = atStart || atEnd ? dx * SWIPE_EDGE_RESISTANCE : dx;
    const track = getTrack();
    if (track) {
      track.style.transform = `translate3d(${effectiveDx}px, 0, 0)`;
    }
  };

  const finishPointer = (event, cancelled) => {
    activePointers.delete(event.pointerId);
    const isActive = tracking && event.pointerId === activePointerId;
    const wasLocked = isActive && locked;

    if (isActive) {
      tracking = false;
      locked = false;
      activePointerId = null;
    }

    if (activePointers.size === 0) {
      hadMultiTouch = false;
    }

    if (!wasLocked) return;

    onSwipeEnd();

    const dx = currentDx;
    const vx = getVelocityX();
    const stageWidth = getStage()?.getBoundingClientRect().width ?? 0;
    const thresholdPx =
      stageWidth > 0
        ? Math.min(SWIPE_MAX_THRESHOLD_PX, stageWidth * SWIPE_DISTANCE_RATIO)
        : SWIPE_MAX_THRESHOLD_PX;
    const step = dx < 0 ? 1 : -1;
    const targetIndex = getCurrentIndex() + step;
    const canNavigate = targetIndex >= 0 && targetIndex < getImageCount();
    const passesDistance = Math.abs(dx) > thresholdPx;
    const passesFlick =
      Math.abs(dx) > SWIPE_FLICK_MIN_DISTANCE_PX &&
      Math.sign(vx) === Math.sign(dx) &&
      Math.abs(vx) > SWIPE_FLICK_VELOCITY;
    const shouldCommit =
      !cancelled && canNavigate && (passesDistance || passesFlick);

    if (prefersReducedMotion() || stageWidth === 0) {
      resetTrackImmediately();
      if (shouldCommit) {
        onNavigate(step);
      }
      return;
    }

    if (shouldCommit) {
      animateTrackTo(-step * (stageWidth + SWIPE_GAP_PX), () => {
        resetTrackImmediately();
        onNavigate(step);
      });
    } else {
      animateTrackTo(0, () => {
        resetTrackImmediately();
      });
    }
  };

  const onPointerUp = (event) => finishPointer(event, false);
  const onPointerCancel = (event) => finishPointer(event, true);

  dialog.addEventListener("pointerdown", onPointerDown);
  dialog.addEventListener("pointermove", onPointerMove);
  dialog.addEventListener("pointerup", onPointerUp);
  dialog.addEventListener("pointercancel", onPointerCancel);

  return {
    cancel() {
      tracking = false;
      locked = false;
      activePointerId = null;
      resetTrackImmediately();
    },
    cleanup() {
      resetTrackImmediately();
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointermove", onPointerMove);
      dialog.removeEventListener("pointerup", onPointerUp);
      dialog.removeEventListener("pointercancel", onPointerCancel);
    },
  };
}

class LightboxDialog extends Component {
  static tagName = "lightbox-dialog";

  connectedCallback() {
    if (this._initialized) {
      return;
    }
    this.setAttribute("data-dialog-wrapper", "");
    this.innerHTML = "";
    this.hideAltText = this.getAttribute("hide-alt-text") === "true";
    this.imageShape = this.getAttribute("image-shape");
    this.currentIndex = this.currentIndex || 0;
    this.images = this.images || [];
    this.isOpen = false;
    this.scrollLock = null;
    this._imageLoader = this._imageLoader || new ImageLoader();
    this._swipeControl = null;
    this._suppressNextClick = false;
    this._suppressClickTimer = null;
    this.render();
    this._initialized = true;
  }

  _getImageSrc(img) {
    const fullsizeSrc = img.dataset.lightboxSrc;
    const thumbSrc = img.src;
    const hasFullsize = fullsizeSrc && fullsizeSrc !== thumbSrc;
    const fullsizeReady =
      hasFullsize && this._imageLoader.isLoaded(fullsizeSrc);
    return {
      src: fullsizeReady ? fullsizeSrc : thumbSrc,
      fullsizeSrc,
      hasFullsize,
      fullsizeReady,
    };
  }

  _clearSuppressClick() {
    this._suppressNextClick = false;
    clearTimeout(this._suppressClickTimer);
    this._suppressClickTimer = null;
  }

  render() {
    if (!this.isOpen) {
      this.innerHTML = "";
      return;
    }
    const currentImg = this.images[this.currentIndex];
    const { src, fullsizeSrc, hasFullsize, fullsizeReady } =
      this._getImageSrc(currentImg);
    const alt = currentImg.alt;
    const hasMultiple = this.images.length > 1;
    const prevImg =
      this.currentIndex > 0 ? this.images[this.currentIndex - 1] : null;
    const nextImg =
      this.currentIndex < this.images.length - 1
        ? this.images[this.currentIndex + 1]
        : null;

    if (
      hasFullsize &&
      !fullsizeReady &&
      !this._imageLoader.hasFailed(fullsizeSrc)
    ) {
      this._imageLoader.load(fullsizeSrc).then(
        () => {
          if (this.isOpen) {
            this.render();
          }
        },
        () => {
          // Load failed or was aborted; keep showing the thumb.
        },
      );
    }

    render(
      html`
        <dialog
          class="lightbox"
          autofocus
          @click=${(e) => {
            if (this._suppressNextClick) {
              this._clearSuppressClick();
              return;
            }
            if (
              e.target === e.currentTarget ||
              e.target.classList?.contains("lightbox-stage") ||
              e.target.classList?.contains("lightbox-track") ||
              e.target.classList?.contains("lightbox-slide")
            ) {
              this.close();
            }
          }}
          @cancel=${(e) => {
            e.preventDefault();
            this.close();
          }}
          @close=${() => {
            this.scrollLock?.release();
            this.scrollLock = null;
            this._clearSuppressClick();
            this._swipeControl?.cleanup();
            this._swipeControl = null;
            this._zoomControl?.cleanup();
            this._zoomControl = null;
            document.removeEventListener("keydown", this.handleKeyDown);
            this.isOpen = false;
            this._imageLoader.abort();
            this.render();
            this.dispatchEvent(new Event("close"));
          }}
        >
          ${hasMultiple
            ? html`<div class="lightbox-counter" aria-live="polite">
                ${this.currentIndex + 1} / ${this.images.length}
              </div>`
            : ""}
          <button
            type="button"
            class="lightbox-close"
            aria-label="Close"
            @click=${(e) => {
              e.stopPropagation();
              this.close();
            }}
          >
            <app-icon icon="close-line"></app-icon>
          </button>
          ${hasMultiple
            ? html`
                <button
                  type="button"
                  class="lightbox-nav lightbox-nav-prev"
                  aria-label="Previous image"
                  @click=${(e) => {
                    e.stopPropagation();
                    this.navigate(-1);
                  }}
                  ?disabled=${this.currentIndex === 0}
                >
                  <app-icon icon="chevron-left-line"></app-icon>
                </button>
              `
            : ""}
          <div class="lightbox-stage">
            <div class="lightbox-track">
              <div class="lightbox-slide lightbox-slide-current">
                <img
                  src=${src}
                  alt=${alt}
                  draggable="false"
                  class=${this.imageShape === "circle"
                    ? "lightbox-image-circle"
                    : ""}
                />
              </div>
              ${prevImg
                ? html`<div
                    class="lightbox-slide lightbox-slide-prev"
                    aria-hidden="true"
                  >
                    <img
                      src=${this._getImageSrc(prevImg).src}
                      alt=""
                      draggable="false"
                    />
                  </div>`
                : ""}
              ${nextImg
                ? html`<div
                    class="lightbox-slide lightbox-slide-next"
                    aria-hidden="true"
                  >
                    <img
                      src=${this._getImageSrc(nextImg).src}
                      alt=""
                      draggable="false"
                    />
                  </div>`
                : ""}
            </div>
          </div>
          ${hasMultiple
            ? html`
                <button
                  type="button"
                  class="lightbox-nav lightbox-nav-next"
                  aria-label="Next image"
                  @click=${(e) => {
                    e.stopPropagation();
                    this.navigate(1);
                  }}
                  ?disabled=${this.currentIndex === this.images.length - 1}
                >
                  <app-icon icon="chevron-right-line"></app-icon>
                </button>
              `
            : ""}
          ${alt && !this.hideAltText
            ? html`<p class="lightbox-alt-text">${alt}</p>`
            : ""}
        </dialog>
      `,
      this,
    );
  }

  open() {
    this.isOpen = true;
    this.handleKeyDown = this.handleKeyDown.bind(this);
    document.addEventListener("keydown", this.handleKeyDown);
    this.render();
    const dialog = this.querySelector(".lightbox");
    dialog.showModal();
    this.scrollLock ??= scrollLocks.acquire({ target: this });
    this._zoomControl = enablePinchZoom(
      this.querySelector(".lightbox-slide-current img"),
      {
        container: this.querySelector(".lightbox-stage"),
      },
    );
    this._swipeControl = enableSwipeNavigation(dialog, {
      getImageCount: () => this.images.length,
      getCurrentIndex: () => this.currentIndex,
      isZoomed: () => (this._zoomControl?.getState().scale ?? 1) > 1.001,
      onNavigate: (steps) => this.navigate(steps),
      onSwipeEnd: () => {
        this._suppressNextClick = true;
        clearTimeout(this._suppressClickTimer);
        this._suppressClickTimer = setTimeout(() => {
          this._clearSuppressClick();
        }, 0);
      },
    });
  }

  disconnectedCallback() {
    this.scrollLock?.release();
    this.scrollLock = null;
    this._clearSuppressClick();
    this._swipeControl?.cleanup();
    this._swipeControl = null;
  }

  close() {
    return closeWithAnimation(this.querySelector(".lightbox"));
  }

  navigate(steps) {
    const newIndex = this.currentIndex + steps;
    if (newIndex >= 0 && newIndex < this.images.length) {
      this._swipeControl?.cancel();
      this.currentIndex = newIndex;
      this._zoomControl?.reset();
      this.render();
    }
  }

  handleKeyDown(e) {
    if (e.key === "ArrowLeft") {
      this.navigate(-1);
    } else if (e.key === "ArrowRight") {
      this.navigate(1);
    }
  }
}

LightboxDialog.register();

class LightboxImageGroup extends Component {
  static tagName = "lightbox-image-group";

  connectedCallback() {
    if (this._initialized) {
      return;
    }
    this.hideAltText = this.getAttribute("hide-alt-text") === "true";
    this.imageShape = this.getAttribute("image-shape");
    this._children = getChildrenFragment(this);
    this.innerHTML = "";
    this.render();
    this._initialized = true;
  }

  render() {
    const images = this._children.querySelectorAll("img");
    images.forEach((img) => {
      img.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showLightbox(img);
      });
    });
    this.appendChild(this._children);
  }

  showLightbox(img) {
    const images = Array.from(this.querySelectorAll("img"));
    const initialIndex = images.indexOf(img);
    const lightboxDialog = document.createElement("lightbox-dialog");
    lightboxDialog.images = images;
    lightboxDialog.currentIndex = initialIndex;
    if (this.hideAltText) {
      lightboxDialog.setAttribute("hide-alt-text", "true");
    }
    if (this.imageShape) {
      lightboxDialog.setAttribute("image-shape", this.imageShape);
    }
    lightboxDialog.addEventListener("close", () => {
      lightboxDialog.remove();
    });
    document.body.appendChild(lightboxDialog);
    lightboxDialog.open();
  }
}

LightboxImageGroup.register();
