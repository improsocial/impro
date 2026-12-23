import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import "/js/components/image-carousel.js";

describe("image-carousel", () => {
  function makeImages(count, { withAlt = false } = {}) {
    const images = [];
    for (let i = 0; i < count; i += 1) {
      images.push({
        thumb: `https://example.com/${i}.jpg`,
        fullsize: `https://example.com/${i}-full.jpg`,
        alt: withAlt ? `image ${i}` : "",
        aspectRatio: { width: 4, height: 3 },
      });
    }
    return images;
  }

  function createCarousel(images) {
    const el = document.createElement("image-carousel");
    el.images = images;
    document.body.appendChild(el);
    return el;
  }

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("ImageCarousel rendering", () => {
    it("renders a carousel container with ARIA group + label", () => {
      const el = createCarousel(makeImages(5));
      const container = el.querySelector(
        '[data-testid="image-carousel-container"]',
      );
      assert(container !== null);
      assert.deepEqual(container.getAttribute("role"), "group");
      assert.deepEqual(
        container.getAttribute("aria-roledescription"),
        "carousel",
      );
      assert.deepEqual(
        container.getAttribute("aria-label"),
        "Image gallery, 5 images",
      );
    });

    it("renders one slide per image with slide ARIA + tabindex juggling", () => {
      const el = createCarousel(makeImages(3));
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      assert.deepEqual(slides.length, 3);
      assert.deepEqual(slides[0].getAttribute("data-teststate"), "active");
      assert.deepEqual(slides[0].getAttribute("tabindex"), "0");
      assert.deepEqual(slides[1].getAttribute("data-teststate"), "inactive");
      assert.deepEqual(slides[1].getAttribute("tabindex"), "-1");
      assert.deepEqual(slides[0].getAttribute("aria-roledescription"), "slide");
    });

    it("falls back to 'Image N of M' when no alt text", () => {
      const el = createCarousel(makeImages(2));
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      assert.deepEqual(slides[0].getAttribute("aria-label"), "Image 1 of 2");
    });

    it("uses alt text as slide aria-label when provided", () => {
      const el = createCarousel(makeImages(2, { withAlt: true }));
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      assert.deepEqual(slides[0].getAttribute("aria-label"), "image 0");
    });

    it("renders a per-slide counter 'i/N' on each slide when multiple images", () => {
      const el = createCarousel(makeImages(7));
      const counters = el.querySelectorAll('[data-testid="carousel-counter"]');
      assert.deepEqual(counters.length, 7);
      assert.deepEqual(counters[0].textContent, "1/7");
      assert.deepEqual(counters[3].textContent, "4/7");
      assert.deepEqual(counters[6].textContent, "7/7");
    });

    it("omits per-slide counters when there is only one image", () => {
      const el = createCarousel(makeImages(1));
      const counters = el.querySelectorAll('[data-testid="carousel-counter"]');
      assert.deepEqual(counters.length, 0);
    });

    it("renders ALT badge only when alt text present", () => {
      const el = createCarousel(makeImages(3, { withAlt: true }));
      const altBadges = el.querySelectorAll('[data-testid="image-alt-badge"]');
      assert.deepEqual(altBadges.length, 3);
    });

    it("omits ALT badge when alt text empty", () => {
      const el = createCarousel(makeImages(3));
      const altBadges = el.querySelectorAll('[data-testid="image-alt-badge"]');
      assert.deepEqual(altBadges.length, 0);
    });

    it("clamps slide aspect-ratio to [2/3, 3/2] and flags cropped slides with the crop badge", () => {
      const el = createCarousel([
        {
          thumb: "https://example.com/wide.jpg",
          fullsize: "https://example.com/wide.jpg",
          alt: "",
          aspectRatio: { width: 4, height: 1 },
        },
        {
          thumb: "https://example.com/normal.jpg",
          fullsize: "https://example.com/normal.jpg",
          alt: "",
          aspectRatio: { width: 4, height: 3 },
        },
        {
          thumb: "https://example.com/tall.jpg",
          fullsize: "https://example.com/tall.jpg",
          alt: "",
          aspectRatio: { width: 1, height: 4 },
        },
      ]);
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      // 4:1 (4.0) clamps down to 3/2
      assert.deepEqual(slides[0].style.aspectRatio, String(3 / 2));
      // 4:3 (~1.33) is in range, untouched
      assert.deepEqual(slides[1].style.aspectRatio, String(4 / 3));
      // 1:4 (0.25) clamps up to 2/3
      assert.deepEqual(slides[2].style.aspectRatio, String(2 / 3));
      // Only the two out-of-range slides get a crop badge
      const cropBadges = el.querySelectorAll(
        '[data-testid="image-crop-badge"]',
      );
      assert.deepEqual(cropBadges.length, 2);
    });
  });

  describe("ImageCarousel interaction", () => {
    it("updates active slide on arrow key", () => {
      const el = createCarousel(makeImages(4));
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      slides[0].focus();
      el.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
      assert.deepEqual(el.currentIndex, 1);
      assert.deepEqual(slides[1].getAttribute("data-teststate"), "active");
      assert.deepEqual(slides[1].getAttribute("tabindex"), "0");
      assert.deepEqual(slides[0].getAttribute("data-teststate"), "inactive");
      assert.deepEqual(slides[0].getAttribute("tabindex"), "-1");
    });

    it("clamps arrow key navigation at boundaries", () => {
      const el = createCarousel(makeImages(3));
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      slides[0].focus();
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
      assert.deepEqual(el.currentIndex, 0);
    });

    it("ignores arrow keys when focus is outside the carousel", () => {
      const el = createCarousel(makeImages(3));
      const outsideButton = document.createElement("button");
      document.body.appendChild(outsideButton);
      outsideButton.focus();
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
      assert.deepEqual(el.currentIndex, 0);
    });

    it("opens a lightbox-dialog when a slide is clicked", () => {
      const el = createCarousel(makeImages(2));
      const slide = el.querySelectorAll('[data-testid="carousel-slide"]')[1];
      slide.click();
      const dialog = document.querySelector("lightbox-dialog");
      assert(dialog !== null);
      assert.deepEqual(dialog.currentIndex, 1);
      dialog.remove();
    });

    it("adds is-draggable only when there are multiple images", () => {
      const single = createCarousel(makeImages(1));
      assert(
        !single
          .querySelector('[data-testid="image-carousel-container"]')
          .classList.contains("is-draggable"),
      );
      const multi = createCarousel(makeImages(3));
      assert(
        multi
          .querySelector('[data-testid="image-carousel-container"]')
          .classList.contains("is-draggable"),
      );
    });

    it("scrolls horizontally on mouse drag, advances on release, and suppresses click", () => {
      const el = createCarousel(makeImages(4));
      const scroller = el.querySelector(".carousel-scroller");
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      slides.forEach((slide) => {
        Object.defineProperty(slide, "offsetWidth", { value: 200 });
      });
      Object.defineProperty(scroller, "scrollWidth", { value: 824 });
      Object.defineProperty(scroller, "clientWidth", { value: 300 });

      const origRaf = globalThis.requestAnimationFrame;
      const origCancelRaf = globalThis.cancelAnimationFrame;
      let now = 0;
      globalThis.requestAnimationFrame = (cb) => {
        now += 1000;
        cb(now);
        return 1;
      };
      globalThis.cancelAnimationFrame = () => {};

      try {
        scroller.dispatchEvent(
          new window.MouseEvent("mousedown", {
            button: 0,
            clientX: 200,
            bubbles: true,
            cancelable: true,
          }),
        );
        window.dispatchEvent(
          new window.MouseEvent("mousemove", {
            clientX: 100,
            bubbles: true,
            cancelable: true,
          }),
        );
        assert(scroller.classList.contains("is-dragging"));
        assert.equal(scroller.scrollLeft, 100);

        window.dispatchEvent(
          new window.MouseEvent("mouseup", {
            button: 0,
            clientX: 100,
            bubbles: true,
          }),
        );
        assert(!scroller.classList.contains("is-dragging"));
        assert.equal(el.currentIndex, 1);

        slides[0].click();
        assert.equal(document.querySelector("lightbox-dialog"), null);
      } finally {
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancelRaf;
      }
    });

    it("does not drag below threshold and allows opening lightbox", () => {
      const el = createCarousel(makeImages(3));
      const scroller = el.querySelector(".carousel-scroller");
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');

      scroller.dispatchEvent(
        new window.MouseEvent("mousedown", {
          button: 0,
          clientX: 100,
          bubbles: true,
          cancelable: true,
        }),
      );
      window.dispatchEvent(
        new window.MouseEvent("mousemove", {
          clientX: 98,
          bubbles: true,
          cancelable: true,
        }),
      );
      assert(!scroller.classList.contains("is-dragging"));
      window.dispatchEvent(
        new window.MouseEvent("mouseup", {
          button: 0,
          clientX: 98,
          bubbles: true,
        }),
      );

      slides[0].click();
      const dialog = document.querySelector("lightbox-dialog");
      assert(dialog !== null);
      dialog.remove();
    });

    it("applies rubber-band transform on overscroll and clears on bounce", () => {
      const el = createCarousel(makeImages(3));
      const scroller = el.querySelector(".carousel-scroller");
      const slides = el.querySelectorAll('[data-testid="carousel-slide"]');
      slides.forEach((slide) => {
        Object.defineProperty(slide, "offsetWidth", { value: 200 });
      });
      Object.defineProperty(scroller, "scrollWidth", { value: 616 });
      Object.defineProperty(scroller, "clientWidth", { value: 300 });

      const origRaf = globalThis.requestAnimationFrame;
      const origCancelRaf = globalThis.cancelAnimationFrame;
      const frames = [];
      globalThis.requestAnimationFrame = (cb) => {
        frames.push(cb);
        return frames.length;
      };
      globalThis.cancelAnimationFrame = () => {};

      try {
        scroller.dispatchEvent(
          new window.MouseEvent("mousedown", {
            button: 0,
            clientX: 100,
            bubbles: true,
            cancelable: true,
          }),
        );
        window.dispatchEvent(
          new window.MouseEvent("mousemove", {
            clientX: 150,
            bubbles: true,
            cancelable: true,
          }),
        );
        assert.equal(scroller.style.transform, "translateX(20px)");

        window.dispatchEvent(
          new window.MouseEvent("mouseup", {
            button: 0,
            clientX: 150,
            bubbles: true,
          }),
        );
        // Run bounce animation to completion
        let safety = 0;
        while (frames.length > 0 && safety++ < 20) {
          const cb = frames.shift();
          cb(1000 * safety);
        }
        assert.equal(scroller.style.transform, "");
        assert.equal(el.currentIndex, 0);
      } finally {
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancelRaf;
      }
    });
  });
});
