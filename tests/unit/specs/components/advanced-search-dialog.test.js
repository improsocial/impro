import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import "/js/components/advanced-search-dialog.js";
import { makeTestDataLayer } from "../../testHelpers.js";
import { createProfile } from "../../../shared/factories.js";

describe("advanced-search-dialog", () => {
  const alice = createProfile({
    did: "did:plc:alice",
    handle: "alice.test",
    displayName: "Alice",
  });
  const alicia = createProfile({
    did: "did:plc:alicia",
    handle: "alicia.test",
    displayName: "Alicia",
  });

  async function flush() {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  async function mount({ actors = [alice, alicia] } = {}) {
    const searchProfilesTypeahead = mock.fn(async () => ({ actors }));
    const dataLayer = makeTestDataLayer({ api: { searchProfilesTypeahead } });
    await dataLayer.preferencesProvider.fetchPreferences();
    const element = document.createElement("advanced-search-dialog");
    element.dataLayer = dataLayer;
    document.body.appendChild(element);
    return { element, searchProfilesTypeahead };
  }

  function addFilterRow(element) {
    element.querySelector("[data-testid='advanced-search-add-filter']").click();
  }

  function valueInput(element) {
    return element.querySelector("[data-testid='advanced-search-extra-input']");
  }

  function fieldSelect(element) {
    return element.querySelector("select[aria-label='Filter field']");
  }

  async function type(element, value) {
    const field = valueInput(element);
    field.value = value;
    field.dispatchEvent(new window.InputEvent("input", { bubbles: true }));
    await flush();
  }

  function pressKey(element, key) {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    valueInput(element).dispatchEvent(event);
    return event;
  }

  function typeahead(element) {
    return element.querySelector(
      "[data-testid='advanced-search-author-typeahead']",
    );
  }

  function results(element) {
    return [
      ...element.querySelectorAll(
        "[data-testid='advanced-search-author-typeahead-result']",
      ),
    ];
  }

  function submit(element) {
    const applied = [];
    element.addEventListener("advanced-search-apply", (event) =>
      applied.push(event.detail),
    );
    element
      .querySelector("form")
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
    return applied;
  }

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("shows profile suggestions while typing in an author filter", async () => {
    const { element, searchProfilesTypeahead } = await mount();
    addFilterRow(element);

    await type(element, "@ali");

    assert.deepEqual(searchProfilesTypeahead.mock.calls[0].arguments[0], "ali");
    assert(typeahead(element) !== null);
    assert.deepEqual(results(element).length, 2);
    assert(results(element)[0].textContent.includes("Alice"));
  });

  it("renders the suggestions in a popover inside the dialog", async () => {
    const { element } = await mount();
    addFilterRow(element);

    await type(element, "ali");

    const host = typeahead(element).closest(".typeahead-popover-host");
    assert(host.parentElement === element.querySelector("dialog"));
  });

  describe("popover placement", () => {
    async function openAt({ top, bottom }, contentHeight) {
      const { element } = await mount();
      addFilterRow(element);
      await type(element, "ali");
      valueInput(element).getBoundingClientRect = () => ({
        top,
        bottom,
        left: 20,
        width: 300,
      });
      Object.defineProperty(typeahead(element), "scrollHeight", {
        value: contentHeight,
      });
      window.dispatchEvent(new window.Event("resize"));
      return typeahead(element).closest(".typeahead-popover-host");
    }

    it("opens above the input when the suggestions fit", async () => {
      const host = await openAt({ top: 500, bottom: 540 }, 200);

      assert.deepEqual(host.dataset.placement, "top");
      assert.deepEqual(host.style.top, `${500 - 4 - 200}px`);
    });

    it("opens below the input when there is more room below", async () => {
      const host = await openAt({ top: 100, bottom: 140 }, 200);

      assert.deepEqual(host.dataset.placement, "bottom");
      assert.deepEqual(host.style.top, "144px");
    });

    it("limits the height to the space on the chosen side", async () => {
      const host = await openAt({ top: 100, bottom: 140 }, 5000);

      assert.deepEqual(
        host.style.maxHeight,
        `${window.innerHeight - 140 - 4 - 8}px`,
      );
    });
  });

  it("removes the suggestions popover when the dialog is disconnected", async () => {
    const { element } = await mount();
    addFilterRow(element);
    await type(element, "ali");

    element.remove();

    assert.deepEqual(document.querySelector(".typeahead-popover-host"), null);
  });

  it("searches only the last author being typed", async () => {
    const { element, searchProfilesTypeahead } = await mount();
    addFilterRow(element);

    await type(element, "@bob.test ali");

    assert.deepEqual(searchProfilesTypeahead.mock.calls[0].arguments[0], "ali");
  });

  it("replaces the last author with the selected handle", async () => {
    const { element } = await mount();
    addFilterRow(element);
    await type(element, "@bob.test ali");

    results(element)[1].click();
    await flush();

    assert.deepEqual(valueInput(element).value, "@bob.test @alicia.test");
    assert.deepEqual(typeahead(element), null);
  });

  it("selects the highlighted suggestion with the arrow keys and Enter without submitting", async () => {
    const { element } = await mount();
    addFilterRow(element);
    await type(element, "ali");
    const applied = [];
    element.addEventListener("advanced-search-apply", (event) =>
      applied.push(event.detail),
    );

    pressKey(element, "ArrowDown");
    await flush();
    assert.deepEqual(results(element)[1].getAttribute("aria-selected"), "true");

    const enter = pressKey(element, "Enter");
    await flush();

    assert(enter.defaultPrevented);
    assert.deepEqual(valueInput(element).value, "@alicia.test");
    assert.deepEqual(applied, []);
  });

  it("closes the suggestions on Escape", async () => {
    const { element } = await mount();
    addFilterRow(element);
    await type(element, "ali");

    pressKey(element, "Escape");
    await flush();

    assert.deepEqual(typeahead(element), null);
    assert.deepEqual(valueInput(element).value, "ali");
  });

  it("closes the suggestions when the input loses focus", async () => {
    const { element } = await mount();
    addFilterRow(element);
    await type(element, "ali");

    valueInput(element).dispatchEvent(new window.FocusEvent("blur"));
    await flush();

    assert.deepEqual(typeahead(element), null);
  });

  it("does not search profiles for non-author filters", async () => {
    const { element, searchProfilesTypeahead } = await mount();
    addFilterRow(element);
    const select = fieldSelect(element);
    select.value = "domain";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
    await flush();

    await type(element, "example.com");

    assert.deepEqual(searchProfilesTypeahead.mock.calls.length, 0);
    assert.deepEqual(typeahead(element), null);
  });

  it("applies the selected author as a search filter", async () => {
    const { element } = await mount();
    element.close = () => {};
    addFilterRow(element);
    await type(element, "ali");
    results(element)[0].click();
    await flush();

    const applied = submit(element);

    assert.deepEqual(applied.length, 1);
    assert.deepEqual(applied[0].filters.author, "alice.test");
  });
});
