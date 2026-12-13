import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import "/js/components/pull-to-refresh.js";
import { wait } from "/js/utils.js";

function touchEvent(type, { clientX = 0, clientY = 0 } = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  event.touches = [{ clientX, clientY }];
  return event;
}

describe("pull-to-refresh", () => {
  let element;
  let child;
  let refreshCount;
  let resolveRefresh;
  let originalScrollY;
  let originalMatchMedia;

  beforeEach(() => {
    originalScrollY = window.scrollY;
    originalMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === "(display-mode: standalone)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    document.body.innerHTML = "";
    refreshCount = 0;
    resolveRefresh = null;
    element = document.createElement("pull-to-refresh");
    element.innerHTML = "<div class='test-child'>Content</div>";
    element.onRefresh = () => {
      refreshCount++;
      return new Promise((resolve) => {
        resolveRefresh = resolve;
      });
    };
    document.body.appendChild(element);
    child = element.querySelector(".test-child");
  });

  afterEach(() => {
    element.remove();
    window.scrollY = originalScrollY;
    window.matchMedia = originalMatchMedia;
  });

  const content = () => element.querySelector(".pull-to-refresh-content");
  const indicator = () => element.querySelector(".pull-to-refresh-indicator");

  const pull = (path, { endType = "touchend", source = child } = {}) => {
    const [start, ...rest] = path;
    source.dispatchEvent(touchEvent("touchstart", start));
    const moves = rest.map((point) => {
      const event = touchEvent("touchmove", point);
      source.dispatchEvent(event);
      return event;
    });
    source.dispatchEvent(touchEvent(endType));
    return moves;
  };

  it("renders the indicator before the wrapped content", () => {
    const [firstChild, secondChild] = element.children;
    assert.equal(firstChild, indicator());
    assert.equal(secondChild, content());
    assert.equal(content().querySelector(".test-child").textContent, "Content");
  });

  it("ignores pulls outside a standalone PWA", () => {
    window.matchMedia = originalMatchMedia;
    element.remove();
    document.body.appendChild(element);
    const [move] = pull([{ clientY: 100 }, { clientY: 500 }]);
    assert.equal(refreshCount, 0);
    assert(!move.defaultPrevented);
  });

  it("refreshes when pulled past the threshold", () => {
    pull([{ clientY: 100 }, { clientY: 150 }, { clientY: 500 }]);
    assert.equal(refreshCount, 1);
  });

  it("holds the content down while refreshing and settles after", async () => {
    pull([{ clientY: 100 }, { clientY: 500 }]);
    assert.equal(content().style.transform, "translateY(60px)");
    assert(indicator().classList.contains("is-refreshing"));
    resolveRefresh();
    await wait(0);
    assert.equal(content().style.transform, "");
  });

  it("fills the progress ring with the pull distance", () => {
    child.dispatchEvent(touchEvent("touchstart", { clientY: 100 }));
    child.dispatchEvent(touchEvent("touchmove", { clientY: 200 }));
    const partial = Number(
      indicator().style.getPropertyValue("--pull-progress"),
    );
    assert(partial > 0 && partial < 1);
    child.dispatchEvent(touchEvent("touchmove", { clientY: 500 }));
    assert.equal(indicator().style.getPropertyValue("--pull-progress"), "1");
  });

  it("doesn't refresh on a short pull", () => {
    pull([{ clientY: 100 }, { clientY: 150 }]);
    assert.equal(refreshCount, 0);
    assert.equal(content().style.transform, "");
  });

  it("refreshes as soon as the pull passes the threshold", () => {
    child.dispatchEvent(touchEvent("touchstart", { clientY: 100 }));
    child.dispatchEvent(touchEvent("touchmove", { clientY: 500 }));
    assert.equal(refreshCount, 1);
    assert(indicator().classList.contains("is-refreshing"));
  });

  it("refreshes once per pull", () => {
    child.dispatchEvent(touchEvent("touchstart", { clientY: 100 }));
    child.dispatchEvent(touchEvent("touchmove", { clientY: 500 }));
    child.dispatchEvent(touchEvent("touchmove", { clientY: 150 }));
    child.dispatchEvent(touchEvent("touchmove", { clientY: 500 }));
    assert.equal(refreshCount, 1);
  });

  it("follows the finger while refreshing mid-pull", () => {
    child.dispatchEvent(touchEvent("touchstart", { clientY: 100 }));
    child.dispatchEvent(touchEvent("touchmove", { clientY: 500 }));
    const pulledOffset = content().style.transform;
    child.dispatchEvent(touchEvent("touchmove", { clientY: 600 }));
    assert.notEqual(content().style.transform, pulledOffset);
  });

  it("keeps refreshing when the touch is cancelled after triggering", () => {
    pull([{ clientY: 100 }, { clientY: 500 }], { endType: "touchcancel" });
    assert.equal(refreshCount, 1);
    assert.equal(content().style.transform, "translateY(60px)");
  });

  it("snaps back on release when the refresh finished mid-pull", async () => {
    child.dispatchEvent(touchEvent("touchstart", { clientY: 100 }));
    child.dispatchEvent(touchEvent("touchmove", { clientY: 500 }));
    resolveRefresh();
    await wait(0);
    assert.notEqual(content().style.transform, "");
    child.dispatchEvent(touchEvent("touchend"));
    assert.equal(content().style.transform, "");
  });

  it("prevents native scrolling while pulling", () => {
    const [move] = pull([{ clientY: 100 }, { clientY: 500 }]);
    assert(move.defaultPrevented);
  });

  it("ignores pulls when the page is scrolled down", () => {
    window.scrollY = 200;
    const [move] = pull([{ clientY: 100 }, { clientY: 500 }]);
    assert.equal(refreshCount, 0);
    assert(!move.defaultPrevented);
  });

  it("ignores upward and horizontal drags", () => {
    const [upMove] = pull([{ clientY: 500 }, { clientY: 100 }]);
    const [sideMove] = pull([
      { clientX: 0, clientY: 100 },
      { clientX: 200, clientY: 150 },
      { clientX: 200, clientY: 500 },
    ]);
    assert.equal(refreshCount, 0);
    assert(!upMove.defaultPrevented);
    assert(!sideMove.defaultPrevented);
  });

  it("ignores touches inside a dialog", () => {
    const dialog = document.createElement("dialog");
    child.appendChild(dialog);
    pull([{ clientY: 100 }, { clientY: 500 }], { source: dialog });
    assert.equal(refreshCount, 0);
  });

  it("ignores new pulls while a refresh is in flight", () => {
    pull([{ clientY: 100 }, { clientY: 500 }]);
    pull([{ clientY: 100 }, { clientY: 500 }]);
    assert.equal(refreshCount, 1);
  });

  it("stops listening once disconnected", () => {
    element.remove();
    pull([{ clientY: 100 }, { clientY: 500 }]);
    assert.equal(refreshCount, 0);
  });

  it("keeps its content when reconnected", () => {
    element.remove();
    document.body.appendChild(element);
    assert.equal(
      element.querySelectorAll(".pull-to-refresh-indicator").length,
      1,
    );
    pull([{ clientY: 100 }, { clientY: 500 }]);
    assert.equal(refreshCount, 1);
  });
});
