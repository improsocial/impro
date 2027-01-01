import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import "/js/components/container-link.js";

describe("container-link", () => {
  let originalRouter;
  let go;
  let link;

  beforeEach(() => {
    originalRouter = window.router;
    go = mock.fn();
    window.router = { go };
    link = document.createElement("container-link");
    link.setAttribute("href", "/profile/alice.test/post/1");
    document.body.appendChild(link);
  });

  afterEach(() => {
    link.remove();
    window.router = originalRouter;
  });

  it("navigates with no navigation state by default", () => {
    link.click();
    assert.deepEqual(go.mock.calls[0].arguments, [
      "/profile/alice.test/post/1",
      { navigationState: null },
    ]);
  });

  it("passes its navigation state to the router", () => {
    link.navigationState = { from: "feed" };
    link.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    assert.deepEqual(go.mock.calls[0].arguments, [
      "/profile/alice.test/post/1",
      { navigationState: { from: "feed" } },
    ]);
  });
});
