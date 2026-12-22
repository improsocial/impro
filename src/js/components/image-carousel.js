import { Component } from "/js/components/component.js";
import { html, render } from "/js/lib/lit-html.js";
import { classnames, isSafari } from "/js/utils.js";
import { cdnImageUrl } from "/js/dataHelpers.js";
import "/js/components/lightbox-image-group.js";
import "/js/components/app-icon.js";

const MIN_ASPECT_RATIO = 2 / 3;
const MAX_ASPECT_RATIO = 3 / 2;
const ITEM_GAP_PX = 8;

const DRAG_THRESHOLD = 3;
const FLICK_DECAY = 0.85;
const FLICK_MIN_VELOCITY = 0.1;
const ADVANCE_THRESHOLD = 0.15;
const FRAME_MS = 1000 / 60;
const SETTLE_DURATION = 700;
const OVERSCROLL_RESISTANCE = 0.4;
const BOUNCE_DURATION = 700;

function easeOutExpo(t, b, c, d) {
  return t === d ? b + c : c * (-Math.pow(2, (-10 * t) / d) + 1) + b;
}

function tween(start, end, duration) {
  return function run(cb, done) {
    let ts;
    let frame;

    frame = (function tick(last) {
      return requestAnimationFrame((t) => {
        if (ts === undefined) ts = t;
        const te = t - ts;
        const next = Math.round(easeOutExpo(te, start, end - start, duration));
        if (
          (end > start
            ? next < end && last <= end
            : next > end && last >= end) &&
          te <= duration
        ) {
          frame = tick(next);
          cb(next);
        } else {
          cb(end);
          done?.();
        }
      });
    })(start);

    return function stop() {
      cancelAnimationFrame(frame);
    };
  };
}

function whichByDistance(widths, currentIndex, distance, direction, itemCount) {
  let remaining = distance;
  let i = currentIndex;

  while (remaining > 0 && i >= 0 && i < itemCount) {
    const w = (widths[i] ?? 0) + ITEM_GAP_PX;
    if (remaining > w) {
      remaining -= w;
      i -= direction;
    } else if (remaining > w * ADVANCE_THRESHOLD) {
      i -= direction;
      break;
    } else {
      break;
    }
  }

  return Math.max(0, Math.min(i, itemCount - 1));
}

function clampAspectRatio(rawRatio) {
  if (!Number.isFinite(rawRatio) || rawRatio <= 0) {
    return { ratio: 1, isCropped: false };
  }
  const ratio = Math.min(
    MAX_ASPECT_RATIO,
    Math.max(MIN_ASPECT_RATIO, rawRatio),
  );
  return { ratio, isCropped: ratio !== rawRatio };
}

export class ImageCarousel extends Component {
  static tagName = "image-carousel";

  connectedCallback() {
    if (this._initialized) return;
    this._initialized = true;
    this.currentIndex = 0;
    if (!Array.isArray(this._images)) this._images = [];
    this.render();
    this._scroller = this.querySelector(".carousel-scroller");
    this._disposers = [];
    if (this._scroller) {
      this._disposers.push(
        this._bindScroll(),
        this._bindKeyboard(),
        this._bindPointerDrag(),
      );
      if (isSafari()) {
        this._disposers.push(this._bindWheel());
      }
    }
  }

  disconnectedCallback() {
    this._disposers?.forEach((dispose) => dispose());
    this._disposers = [];
    this._cancelPointerDrag = null;
  }

  set images(value) {
    this._images = Array.isArray(value) ? value : [];
    if (this._initialized) {
      this._cancelPointerDrag?.();
      this.currentIndex = 0;
      this.render();
    }
  }

  get images() {
    return this._images ?? [];
  }

  get _slides() {
    return this.querySelectorAll('[data-testid="carousel-slide"]');
  }

  render() {
    const numImages = this.images.length;
    render(
      html`
        <div
          class=${classnames("image-carousel-container", {
            "is-draggable": numImages > 1,
          })}
          role="group"
          aria-roledescription="carousel"
          aria-label=${`Image gallery, ${numImages} images`}
          data-testid="image-carousel-container"
        >
          <div class="carousel-scroller">
            ${this.images.map((image, index) => {
              const rawRatio = image.aspectRatio
                ? image.aspectRatio.width / image.aspectRatio.height
                : 1;
              const { ratio, isCropped } = clampAspectRatio(rawRatio);
              const ariaLabel =
                image.alt && image.alt.length > 0
                  ? image.alt
                  : `Image ${index + 1} of ${numImages}`;
              const isActive = index === this.currentIndex;
              return html`
                <button
                  type="button"
                  class="carousel-slide"
                  data-testid="carousel-slide"
                  data-teststate=${isActive ? "active" : "inactive"}
                  data-index=${index}
                  role="group"
                  aria-roledescription="slide"
                  aria-label=${ariaLabel}
                  tabindex=${isActive ? "0" : "-1"}
                  style=${`aspect-ratio: ${ratio};`}
                  @click=${(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    this._openLightbox(index);
                  }}
                >
                  <img
                    class="carousel-image"
                    src=${cdnImageUrl(image.thumb)}
                    data-lightbox-src=${cdnImageUrl(
                      image.fullsize ?? image.thumb,
                    )}
                    alt=${image.alt ?? ""}
                    loading="lazy"
                    draggable="false"
                  />
                  ${numImages > 1
                    ? html`<span
                        class="carousel-counter"
                        data-testid="carousel-counter"
                        aria-hidden="true"
                        >${index + 1}/${numImages}</span
                      >`
                    : ""}
                  ${image.alt
                    ? html`<span
                        class="alt-indicator"
                        data-testid="image-alt-badge"
                        >ALT</span
                      >`
                    : ""}
                  ${isCropped
                    ? html`<span
                        class="crop-indicator"
                        data-testid="image-crop-badge"
                        aria-label="Image cropped"
                      >
                        <app-icon icon="crop-indicator"></app-icon>
                      </span>`
                    : ""}
                </button>
              `;
            })}
          </div>
        </div>
      `,
      this,
    );
  }

  _openLightbox(index) {
    const images = Array.from(this.querySelectorAll("img.carousel-image"));
    const lightboxDialog = document.createElement("lightbox-dialog");
    lightboxDialog.images = images;
    lightboxDialog.currentIndex = index;
    lightboxDialog.addEventListener("close", () => {
      lightboxDialog.remove();
    });
    document.body.appendChild(lightboxDialog);
    lightboxDialog.open();
  }

  _getSlideWidths() {
    return Array.from(this._slides, (slide) => slide.offsetWidth);
  }

  _getOffsetForIndex(index) {
    const widths = this._getSlideWidths();
    let offset = 0;
    for (let i = 0; i < index; i += 1) {
      offset += widths[i] + ITEM_GAP_PX;
    }
    return offset;
  }

  _getActiveIndexFromScroll() {
    const widths = this._getSlideWidths();
    const scrollLeft = this._scroller.scrollLeft;
    let cumulative = 0;
    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < widths.length; i += 1) {
      const distance = Math.abs(cumulative - scrollLeft);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = i;
      }
      cumulative += widths[i] + ITEM_GAP_PX;
    }
    return bestIndex;
  }

  _updateCurrentIndex(index) {
    if (index === this.currentIndex) return;
    this.currentIndex = index;
    this.render();
  }

  _bindScroll() {
    const onScrollEnd = () => {
      const index = this._getActiveIndexFromScroll();
      this._updateCurrentIndex(index);
    };
    this._scroller.addEventListener("scrollend", onScrollEnd);
    return () => this._scroller.removeEventListener("scrollend", onScrollEnd);
  }

  _bindKeyboard() {
    const onKeyDown = (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      if (!this.contains(document.activeElement)) return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      const nextIndex = Math.max(
        0,
        Math.min(this.images.length - 1, this.currentIndex + offset),
      );
      if (nextIndex === this.currentIndex) return;
      this._cancelPointerDrag?.();
      this._updateCurrentIndex(nextIndex);
      this._scroller.scrollTo({
        left: this._getOffsetForIndex(nextIndex),
        behavior: "smooth",
      });
      const slide = this._slides[nextIndex];
      if (slide) slide.focus({ preventScroll: true });
    };
    this.addEventListener("keydown", onKeyDown);
    return () => this.removeEventListener("keydown", onKeyDown);
  }

  _bindPointerDrag() {
    const scroller = this._scroller;
    let isDragging = false;
    let isMouseDown = false;
    let startX = 0;
    let dragScrollLeft = 0;
    let delta = 0;
    let prevDelta = 0;
    let velo = 0;
    let t = 0;
    let stopTween = null;
    let localIndex = this.currentIndex;
    let overscrollX = 0;
    let suppressClickTimer = null;
    let activeSuppressClick = null;

    const clearSuppressClick = () => {
      if (suppressClickTimer !== null) {
        clearTimeout(suppressClickTimer);
        suppressClickTimer = null;
      }
      if (activeSuppressClick) {
        window.removeEventListener("click", activeSuppressClick, {
          capture: true,
        });
        activeSuppressClick = null;
      }
    };

    const clearOverscroll = () => {
      overscrollX = 0;
      scroller.style.transform = "";
    };

    const cancel = () => {
      stopTween?.();
      stopTween = null;
      isMouseDown = false;
      isDragging = false;
      scroller.classList.remove("is-dragging", "is-settling");
      clearOverscroll();
      clearSuppressClick();
    };
    this._cancelPointerDrag = cancel;

    const onDragStart = (event) => {
      if (event.target?.closest?.("img, a")) {
        event.preventDefault();
      }
    };

    const onMouseDown = (event) => {
      if (
        this.images.length <= 1 ||
        event.button !== 0 ||
        event.defaultPrevented
      )
        return;

      if (stopTween) {
        stopTween();
        stopTween = null;
        scroller.classList.remove("is-settling");
      }
      clearOverscroll();

      isMouseDown = true;
      isDragging = false;
      localIndex = this.currentIndex;
      startX = event.clientX;
      dragScrollLeft = scroller.scrollLeft;
      delta = 0;
      prevDelta = 0;
      velo = 0;
      t = event.timeStamp;
    };

    const onMouseMove = (event) => {
      if (!isMouseDown) return;

      const x = event.clientX - startX;
      if (!isDragging && Math.abs(x) < DRAG_THRESHOLD) return;

      if (!isDragging) {
        isDragging = true;
        scroller.classList.add("is-dragging");
        if (scroller.contains(document.activeElement)) {
          document.activeElement?.blur?.();
        }
        window.getSelection?.()?.removeAllRanges();
      }

      event.preventDefault();

      const elapsed = event.timeStamp - t || 1;
      prevDelta = delta;
      delta = x;
      velo = (delta - prevDelta) / (elapsed * FRAME_MS);
      t = event.timeStamp;

      const desiredScroll = dragScrollLeft - delta;
      const maxScroll = Math.max(
        0,
        scroller.scrollWidth - scroller.clientWidth,
      );

      if (desiredScroll < 0) {
        scroller.scrollLeft = 0;
        overscrollX = desiredScroll * OVERSCROLL_RESISTANCE;
        scroller.style.transform = `translateX(${-overscrollX}px)`;
      } else if (desiredScroll > maxScroll) {
        scroller.scrollLeft = maxScroll;
        overscrollX = (desiredScroll - maxScroll) * OVERSCROLL_RESISTANCE;
        scroller.style.transform = `translateX(${-overscrollX}px)`;
      } else {
        scroller.scrollLeft = desiredScroll;
        if (overscrollX !== 0) clearOverscroll();
        localIndex = this._getActiveIndexFromScroll();
      }
    };

    const onMouseUp = () => {
      if (!isMouseDown) return;

      const wasDragging = isDragging;
      isMouseDown = false;
      isDragging = false;
      scroller.classList.remove("is-dragging");

      if (!wasDragging) return;

      clearSuppressClick();
      const suppressClick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        clearSuppressClick();
      };
      activeSuppressClick = suppressClick;
      window.addEventListener("click", suppressClick, {
        once: true,
        capture: true,
      });
      suppressClickTimer = setTimeout(clearSuppressClick, 0);

      if (overscrollX !== 0) {
        const targetIndex = overscrollX > 0 ? this.images.length - 1 : 0;
        const fromOverscroll = overscrollX;
        stopTween = tween(
          fromOverscroll,
          0,
          BOUNCE_DURATION,
        )(
          (v) => {
            scroller.style.transform = `translateX(${-v}px)`;
          },
          () => {
            stopTween = null;
            clearOverscroll();
            this._updateCurrentIndex(targetIndex);
          },
        );
        return;
      }

      let v = Math.abs(velo);
      let restingDistance = 0;
      while (v > FLICK_MIN_VELOCITY) {
        v *= FLICK_DECAY;
        restingDistance += v;
      }

      const direction = delta < 0 ? -1 : 1;
      const totalDistance = Math.abs(delta) + restingDistance;
      const targetIndex = whichByDistance(
        this._getSlideWidths(),
        localIndex,
        totalDistance,
        direction,
        this.images.length,
      );

      const maxScroll = Math.max(
        0,
        scroller.scrollWidth - scroller.clientWidth,
      );
      const from = scroller.scrollLeft;
      const to = Math.max(
        0,
        Math.min(this._getOffsetForIndex(targetIndex), maxScroll),
      );

      if (from === to) {
        this._updateCurrentIndex(targetIndex);
        return;
      }

      scroller.classList.add("is-settling");
      stopTween = tween(
        from,
        to,
        SETTLE_DURATION,
      )(
        (value) => {
          scroller.scrollLeft = value;
        },
        () => {
          stopTween = null;
          scroller.classList.remove("is-settling");
          this._updateCurrentIndex(targetIndex);
        },
      );
    };

    scroller.addEventListener("mousedown", onMouseDown);
    scroller.addEventListener("dragstart", onDragStart);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);

    return () => {
      scroller.removeEventListener("mousedown", onMouseDown);
      scroller.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      cancel();
      this._cancelPointerDrag = null;
    };
  }

  _bindWheel() {
    const onWheel = (event) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      this._cancelPointerDrag?.();
      this._scroller.scrollLeft += event.deltaX;
      this._updateCurrentIndex(this._getActiveIndexFromScroll());
    };
    this._scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => this._scroller.removeEventListener("wheel", onWheel);
  }
}

ImageCarousel.register();
