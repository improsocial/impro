import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { html, render } from "/js/lib/lit-html.js";
import { starterPackListTemplate } from "/js/templates/starterPackList.template.js";

function renderList(props) {
  const container = document.createElement("div");
  render(
    starterPackListTemplate({
      cursor: null,
      currentUser: { did: "did:plc:me" },
      onLoadMore: null,
      ...props,
    }),
    container,
  );
  return container;
}

function makeStarterPack(rkey, { description = "" } = {}) {
  return {
    uri: `at://did:plc:me/app.bsky.graph.starterpack/${rkey}`,
    record: { name: `Pack ${rkey}`, description },
    creator: { did: "did:plc:me", handle: "me.test" },
  };
}

describe("starterPackListTemplate", () => {
  it("renders a row per starter pack", () => {
    const container = renderList({
      starterPacks: [makeStarterPack("a"), makeStarterPack("b")],
    });
    assert.equal(
      container.querySelectorAll("[data-testid='starter-pack-list-item']")
        .length,
      2,
    );
  });

  it("renders the description only when the record has one", () => {
    const container = renderList({
      starterPacks: [
        makeStarterPack("a", { description: "Great people" }),
        makeStarterPack("b"),
      ],
    });
    const items = container.querySelectorAll(
      "[data-testid='starter-pack-list-item']",
    );
    assert.equal(
      items[0].querySelector(".feeds-list-item-description").textContent,
      "Great people",
    );
    assert.equal(items[1].querySelector(".feeds-list-item-description"), null);
  });

  it("renders the standard list skeleton rows", () => {
    const container = renderList({ starterPacks: null });
    assert.equal(
      container.querySelectorAll("[data-testid='feeds-list-item-skeleton']")
        .length,
      10,
    );
  });

  it("renders the caller's empty state and footer templates", () => {
    const emptyTemplate = html`<button data-testid="starter-pack-create-button">
      Create
    </button>`;
    const footerTemplate = html`<button
      data-testid="starter-pack-create-another"
    >
      Create another
    </button>`;
    const empty = renderList({
      starterPacks: [],
      emptyTemplate,
      footerTemplate,
    });
    assert(empty.querySelector("[data-testid='starter-pack-create-button']"));
    assert.equal(
      empty.querySelector("[data-testid='starter-pack-create-another']"),
      null,
    );
    const filled = renderList({
      starterPacks: [makeStarterPack("a")],
      emptyTemplate,
      footerTemplate,
    });
    assert(filled.querySelector("[data-testid='starter-pack-create-another']"));
    assert.equal(
      filled.querySelector("[data-testid='starter-pack-create-button']"),
      null,
    );
  });

  it("shows the plain empty message without an empty template", () => {
    const container = renderList({ starterPacks: [] });
    const empty = container.querySelector("[data-testid='empty-state']");
    assert(empty !== null);
    assert.equal(empty.querySelector("button"), null);
  });
});
