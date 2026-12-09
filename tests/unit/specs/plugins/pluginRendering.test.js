import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PluginRenderer } from "/js/plugins/pluginRendering.js";

function makeBridge() {
  const calls = [];
  const bridge = {
    handleNodeEvent(pluginId, handlerId, event) {
      calls.push({ pluginId, handlerId, event });
    },
  };
  return { bridge, calls };
}

describe("PluginRenderer:render with fresh roots", () => {
  it("creates a fresh element when given a fresh root each call", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const node = { tag: "div", attrs: { class: "x" }, text: "hi" };
    const first = renderer.createRoot().render(node);
    const second = renderer.createRoot().render(node);
    assert(first !== second);
    assert.deepEqual(first.textContent, "hi");
    assert.deepEqual(first.getAttribute("class"), "x");
  });

  it("renders <toggle-switch> directly", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({ tag: "toggle-switch" });
    assert.deepEqual(element.tagName.toLowerCase(), "toggle-switch");
  });

  it("renders <input type=checkbox> as a real checkbox", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer
      .createRoot()
      .render({ tag: "input", attrs: { type: "checkbox" } });
    assert.deepEqual(element.tagName.toLowerCase(), "input");
    assert.deepEqual(element.getAttribute("type"), "checkbox");
  });

  it("renders <plugin-profiles-list> with attrs passed through", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-profiles-list",
      attrs: { dids: "did:test:a,did:test:b" },
    });
    assert.deepEqual(element.tagName.toLowerCase(), "plugin-profiles-list");
    assert.deepEqual(element.getAttribute("dids"), "did:test:a,did:test:b");
  });

  it("stamps renderContext onto host components", () => {
    const { bridge } = makeBridge();
    const renderContext = { dataLayer: {} };
    const renderer = new PluginRenderer(bridge, "demo", renderContext);
    const profilesList = renderer.createRoot().render({
      tag: "plugin-profiles-list",
      attrs: { dids: "did:test:a" },
    });
    const postsFeed = renderer.createRoot().render({
      tag: "plugin-posts-feed",
      attrs: { uris: "at://a" },
    });
    const blobImage = renderer.createRoot().render({
      tag: "plugin-blob-image",
      attrs: { did: "did:plc:abc" },
    });
    assert(profilesList.renderContext === renderContext);
    assert(postsFeed.renderContext === renderContext);
    assert(blobImage.renderContext === renderContext);
    const plainDiv = renderer.createRoot().render({ tag: "div" });
    assert.deepEqual(plainDiv.renderContext, undefined);
  });

  it("drops disallowed attributes from <plugin-profiles-list>", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-profiles-list",
      attrs: { dids: "did:test:a", onclick: "alert(1)" },
    });
    assert(!element.hasAttribute("onclick"));
  });
});

describe("PluginRenderer:root reconciliation", () => {
  it("returns the same element across renders when the tag matches", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const first = root.render({ tag: "div", text: "a" });
    const second = root.render({ tag: "div", text: "b" });
    assert(first === second);
    assert.deepEqual(second.textContent, "b");
  });

  it("replaces the element when the tag changes", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const first = root.render({ tag: "div" });
    const second = root.render({ tag: "span" });
    assert(first !== second);
    assert.deepEqual(second.tagName.toLowerCase(), "span");
  });

  it("patches attributes in place", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "input",
      attrs: { type: "text", value: "one", placeholder: "old" },
    });
    root.render({
      tag: "input",
      attrs: { type: "text", value: "two" },
    });
    assert.deepEqual(element.getAttribute("value"), "two");
    assert(!element.hasAttribute("placeholder"));
  });

  it("preserves the value of a focused input across re-render", () => {
    document.body.innerHTML = "";
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const input = root.render({
      tag: "input",
      attrs: { type: "text", value: "initial" },
    });
    document.body.appendChild(input);
    input.focus();
    input.value = "user-typed";
    root.render({
      tag: "input",
      attrs: { type: "text", value: "stale-from-worker" },
    });
    assert.deepEqual(input.value, "user-typed");
    assert(document.activeElement === input);
  });

  it("preserves a dirty input's live value across an ordinary re-render", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const input = root.render({
      tag: "input",
      attrs: { type: "text", value: "default" },
    });
    // User edits the field (dirties the control); a patch must not clobber it.
    input.value = "user-edited";
    root.render({
      tag: "input",
      attrs: { type: "text", value: "default" },
    });
    assert.deepEqual(input.value, "user-edited");
  });

  it("rebuilds a fresh element after reset(), discarding dirty state", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const input = root.render({
      tag: "input",
      attrs: { type: "text", value: "default" },
    });
    input.value = "user-edited";
    root.reset();
    const rebuilt = root.render({
      tag: "input",
      attrs: { type: "text", value: "default" },
    });
    assert(rebuilt !== input);
    assert.deepEqual(rebuilt.value, "default");
  });

  it("reuses matching children and patches their text in place", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "div",
      children: [
        { tag: "span", text: "one" },
        { tag: "span", text: "two" },
      ],
    });
    const firstChild = element.children[0];
    const secondChild = element.children[1];
    root.render({
      tag: "div",
      children: [
        { tag: "span", text: "ONE" },
        { tag: "span", text: "two" },
      ],
    });
    assert(element.children[0] === firstChild);
    assert(element.children[1] === secondChild);
    assert.deepEqual(firstChild.textContent, "ONE");
  });

  it("appends new children and removes dropped ones", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "div",
      children: [{ tag: "span", text: "a" }],
    });
    root.render({
      tag: "div",
      children: [
        { tag: "span", text: "a" },
        { tag: "span", text: "b" },
      ],
    });
    assert.deepEqual(element.children.length, 2);
    root.render({ tag: "div", children: [] });
    assert.deepEqual(element.children.length, 0);
  });

  it("dispatches the updated handlerId after a re-render without leaking listeners", () => {
    const { bridge, calls } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const button = root.render({
      tag: "button",
      events: { click: "h1" },
    });
    root.render({ tag: "button", events: { click: "h2" } });
    button.dispatchEvent(new Event("click"));
    assert.deepEqual(calls.length, 1);
    assert.deepEqual(calls[0].handlerId, "h2");
  });

  it("stops dispatching when an event handler is removed", () => {
    const { bridge, calls } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const button = root.render({
      tag: "button",
      events: { click: "h1" },
    });
    root.render({ tag: "button" });
    button.dispatchEvent(new Event("click"));
    assert.deepEqual(calls.length, 0);
  });

  it("clears stale text when the new node has neither text nor children", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({ tag: "div", text: "hi" });
    root.render({ tag: "div" });
    assert.deepEqual(element.textContent, "");
  });

  it("renders both text and children with text as a leading text node", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "button",
      text: "Applying",
      children: [{ tag: "div", attrs: { class: "loading-spinner" } }],
    });
    assert.deepEqual(element.childNodes.length, 2);
    assert.deepEqual(element.firstChild.nodeType, 3);
    assert.deepEqual(element.firstChild.textContent, "Applying");
    assert.deepEqual(element.children.length, 1);
    assert.deepEqual(element.children[0].tagName.toLowerCase(), "div");
    assert.deepEqual(
      element.children[0].getAttribute("class"),
      "loading-spinner",
    );
  });

  it("patches from text-only to text-plus-children, preserving spinner child", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({ tag: "button", text: "Apply" });
    assert.deepEqual(element.textContent, "Apply");
    root.render({
      tag: "button",
      text: "Applying",
      children: [{ tag: "div", attrs: { class: "loading-spinner" } }],
    });
    assert.deepEqual(element.children.length, 1);
    assert.deepEqual(element.firstChild.nodeType, 3);
    assert.deepEqual(element.firstChild.textContent, "Applying");
    assert.deepEqual(
      element.children[0].getAttribute("class"),
      "loading-spinner",
    );
  });

  it("patches from text-plus-children back to text-only, removing the child", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "button",
      text: "Applying",
      children: [{ tag: "div", attrs: { class: "loading-spinner" } }],
    });
    root.render({ tag: "button", text: "Apply" });
    assert.deepEqual(element.children.length, 0);
    assert.deepEqual(element.textContent, "Apply");
  });

  it("updates the leading text node in place when children stay stable", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "button",
      text: "Applying",
      children: [{ tag: "div", attrs: { class: "loading-spinner" } }],
    });
    const originalSpinner = element.children[0];
    root.render({
      tag: "button",
      text: "Working",
      children: [{ tag: "div", attrs: { class: "loading-spinner" } }],
    });
    assert.deepEqual(element.firstChild.textContent, "Working");
    assert(element.children[0] === originalSpinner);
  });

  it("removes the leading text node while keeping element children", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "button",
      text: "Applying",
      children: [{ tag: "div", attrs: { class: "loading-spinner" } }],
    });
    root.render({
      tag: "button",
      children: [{ tag: "div", attrs: { class: "loading-spinner" } }],
    });
    assert.deepEqual(element.childNodes.length, 1);
    assert.deepEqual(element.children.length, 1);
    assert.deepEqual(
      element.children[0].getAttribute("class"),
      "loading-spinner",
    );
  });

  it("replaces a child whose tag no longer matches", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "div",
      children: [{ tag: "span", text: "x" }],
    });
    const oldChild = element.children[0];
    root.render({
      tag: "div",
      children: [{ tag: "button", text: "x" }],
    });
    assert(element.children[0] !== oldChild);
    assert.deepEqual(element.children[0].tagName.toLowerCase(), "button");
  });
});

describe("PluginRenderer:plugin-icon", () => {
  it("renders <plugin-icon> as <app-icon> with the icon attribute passed through", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-icon",
      attrs: { icon: "bell" },
    });
    assert.deepEqual(element.tagName.toLowerCase(), "app-icon");
    assert.deepEqual(element.getAttribute("icon"), "bell");
  });

  it("drops disallowed attributes from <plugin-icon>", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-icon",
      attrs: { icon: "bell", onclick: "alert(1)" },
    });
    assert(!element.hasAttribute("onclick"));
    assert.deepEqual(element.getAttribute("icon"), "bell");
  });
});

describe("PluginRenderer:plugin-blob-image", () => {
  it("renders <plugin-blob-image> and passes did/cid/alt/cdn-prefix attrs", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-blob-image",
      attrs: {
        did: "did:plc:abc",
        cid: "bafkreiabcdefghijklmnopqrstuvwxyz234567",
        alt: ":blobcat:",
        "cdn-prefix": "feed_thumbnail",
      },
    });
    assert.deepEqual(element.tagName.toLowerCase(), "plugin-blob-image");
    assert.deepEqual(element.getAttribute("did"), "did:plc:abc");
    assert.deepEqual(
      element.getAttribute("cid"),
      "bafkreiabcdefghijklmnopqrstuvwxyz234567",
    );
    assert.deepEqual(element.getAttribute("alt"), ":blobcat:");
    assert.deepEqual(element.getAttribute("cdn-prefix"), "feed_thumbnail");
  });

  it("does not accept src or onclick on <plugin-blob-image>", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-blob-image",
      attrs: {
        did: "did:plc:abc",
        src: "https://evil.example.com/track.gif",
        onclick: "alert(1)",
      },
    });
    assert(!element.hasAttribute("src"));
    assert(!element.hasAttribute("onclick"));
  });

  it("does not allow <img> tags from plugin trees", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "img",
      attrs: { src: "https://evil.example.com/track.gif" },
    });
    // Disallowed tags fall back to <span> and the src attribute is not on the allowlist.
    assert.deepEqual(element.tagName.toLowerCase(), "span");
    assert(!element.hasAttribute("src"));
  });
});

describe("PluginRenderer:custom element observedAttributes", () => {
  it("passes through attrs declared in a custom element's observedAttributes", () => {
    // plugin-icon declares observedAttributes = ["icon"] — verifies the
    // observedAttributes lookup is what allows `icon` through now that it
    // has been removed from the global ALLOWED_ATTRS list.
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-icon",
      attrs: { icon: "bell" },
    });
    assert.deepEqual(element.getAttribute("icon"), "bell");
  });

  it("drops custom attrs that aren't in observedAttributes", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-icon",
      attrs: { icon: "bell", "secret-mode": "on" },
    });
    assert.deepEqual(element.getAttribute("icon"), "bell");
    assert(!element.hasAttribute("secret-mode"));
  });

  it("does not scope a custom attr from one component onto another", () => {
    // `dids` is observed by plugin-profiles-list but not by plugin-icon —
    // it should not leak across tags.
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "plugin-icon",
      attrs: { icon: "bell", dids: "did:test:a" },
    });
    assert(!element.hasAttribute("dids"));
  });

  it("removes a custom attr on patch when it's dropped from the new tree", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "plugin-icon",
      attrs: { icon: "bell" },
    });
    root.render({ tag: "plugin-icon", attrs: {} });
    assert(!element.hasAttribute("icon"));
  });
});

describe("PluginRenderer:custom element refresh", () => {
  it("calls refresh() on custom elements during patch", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const first = root.render({ tag: "plugin-icon" });
    let calls = 0;
    first.refresh = () => {
      calls++;
    };
    root.render({ tag: "plugin-icon" });
    assert.deepEqual(calls, 1);
    root.render({ tag: "plugin-icon" });
    assert.deepEqual(calls, 2);
  });

  it("does not call refresh on built-in tags", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const first = root.render({ tag: "div" });
    let called = false;
    // `refresh` on a plain element should never be invoked.
    first.refresh = () => {
      called = true;
    };
    root.render({ tag: "div" });
    assert.deepEqual(called, false);
  });
});

describe("PluginRenderer:anchor tags", () => {
  it("renders <a> with safe https href and forces target/rel", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "a",
      attrs: { href: "https://example.com/page" },
      text: "click",
    });
    assert.deepEqual(element.tagName.toLowerCase(), "a");
    assert.deepEqual(element.getAttribute("href"), "https://example.com/page");
    assert.deepEqual(element.getAttribute("target"), "_blank");
    assert.deepEqual(element.getAttribute("rel"), "noopener noreferrer");
  });

  it("strips non-https href schemes on create", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    for (const href of [
      "http://example.com",
      "javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "mailto:a@b.co",
      "ftp://example.com",
      "//example.com",
      "/relative",
      "not a url",
    ]) {
      const element = renderer
        .createRoot()
        .render({ tag: "a", attrs: { href }, text: "x" });
      assert(!element.hasAttribute("href"), `should reject href: ${href}`);
      assert.deepEqual(element.getAttribute("target"), "_blank");
      assert.deepEqual(element.getAttribute("rel"), "noopener noreferrer");
    }
  });

  it("ignores plugin-supplied target and rel attributes", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "a",
      attrs: {
        href: "https://example.com",
        target: "_self",
        rel: "opener",
      },
    });
    assert.deepEqual(element.getAttribute("target"), "_blank");
    assert.deepEqual(element.getAttribute("rel"), "noopener noreferrer");
  });

  it("shows the external link warning modal when an external <a> is clicked", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "a",
      attrs: { href: "https://example.com/page" },
      text: "click",
    });
    document.body.appendChild(element);
    const event = new Event("click", { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    assert(event.defaultPrevented, "click should be prevented");
    const dialog = document.querySelector(".external-link-warning-modal");
    assert(dialog, "warning modal should be rendered");
    dialog.remove();
    element.remove();
  });

  it("skips the warning modal for hrefs the plugin may open", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo", null, (url) =>
      url.startsWith("https://allowed.example/"),
    );
    const root = renderer.createRoot();
    const allowed = root.render({
      tag: "a",
      attrs: { href: "https://allowed.example/page" },
      text: "click",
    });
    document.body.appendChild(allowed);
    const event = new Event("click", { bubbles: true, cancelable: true });
    allowed.dispatchEvent(event);
    assert(!event.defaultPrevented, "click should not be prevented");
    assert.deepEqual(
      document.querySelector(".external-link-warning-modal"),
      null,
    );
    allowed.remove();

    const other = renderer.createRoot().render({
      tag: "a",
      attrs: { href: "https://other.example/page" },
      text: "click",
    });
    document.body.appendChild(other);
    const otherEvent = new Event("click", { bubbles: true, cancelable: true });
    other.dispatchEvent(otherEvent);
    assert(otherEvent.defaultPrevented);
    const dialog = document.querySelector(".external-link-warning-modal");
    assert(dialog);
    dialog.remove();
    other.remove();
  });

  it("removes href on patch when it becomes unsafe", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      tag: "a",
      attrs: { href: "https://example.com/a" },
    });
    root.render({
      tag: "a",
      attrs: { href: "javascript:alert(1)" },
    });
    assert(!element.hasAttribute("href"));
  });
});

describe("PluginRenderer:union node model", () => {
  const TEXT = Node.TEXT_NODE;

  it("renders interleaved text and element children in order", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [
        { type: "text", value: "before " },
        {
          type: "element",
          tag: "em",
          attrs: {},
          events: {},
          children: [{ type: "text", value: "middle" }],
        },
        { type: "text", value: " after" },
      ],
    });
    const kinds = Array.from(element.childNodes).map((child) => child.nodeType);
    assert.deepEqual(kinds, [TEXT, Node.ELEMENT_NODE, TEXT]);
    assert.deepEqual(element.childNodes[0].nodeValue, "before ");
    assert.deepEqual(element.childNodes[1].tagName.toLowerCase(), "em");
    assert.deepEqual(element.childNodes[1].textContent, "middle");
    assert.deepEqual(element.childNodes[2].nodeValue, " after");
  });

  it("renders a bare text node at the root", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const node = renderer.createRoot().render({ type: "text", value: "hello" });
    assert.deepEqual(node.nodeType, TEXT);
    assert.deepEqual(node.nodeValue, "hello");
  });

  it("patches a text node's value in place across renders", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const first = root.render({ type: "text", value: "one" });
    const second = root.render({ type: "text", value: "two" });
    assert(first === second);
    assert.deepEqual(second.nodeValue, "two");
  });

  it("patches a text child's value without recreating the node", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [{ type: "text", value: "a" }],
    });
    const textNode = element.firstChild;
    root.render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [{ type: "text", value: "b" }],
    });
    assert(element.firstChild === textNode);
    assert.deepEqual(textNode.nodeValue, "b");
  });

  it("replaces a text child with an element child when the kind changes", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [{ type: "text", value: "x" }],
    });
    assert.deepEqual(element.firstChild.nodeType, TEXT);
    root.render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [
        { type: "element", tag: "em", attrs: {}, events: {}, children: [] },
      ],
    });
    assert.deepEqual(element.firstChild.nodeType, Node.ELEMENT_NODE);
    assert.deepEqual(element.firstChild.tagName.toLowerCase(), "em");
  });

  it("inserts and removes text children at the tail", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [{ type: "text", value: "a" }],
    });
    root.render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [
        { type: "text", value: "a" },
        { type: "text", value: "b" },
      ],
    });
    assert.deepEqual(element.childNodes.length, 2);
    assert.deepEqual(element.textContent, "ab");
    root.render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [{ type: "text", value: "a" }],
    });
    assert.deepEqual(element.childNodes.length, 1);
    assert.deepEqual(element.textContent, "a");
  });
});

describe("PluginRenderer:legacy normalization", () => {
  it("converts a legacy leading-text node into a text child", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "span",
      attrs: {},
      text: "before ",
      children: [{ tag: "em", text: "middle" }],
      events: {},
    });
    assert.deepEqual(element.childNodes[0].nodeType, Node.TEXT_NODE);
    assert.deepEqual(element.childNodes[0].nodeValue, "before ");
    assert.deepEqual(element.childNodes[1].tagName.toLowerCase(), "em");
    assert.deepEqual(element.childNodes[1].textContent, "middle");
  });
});

describe("PluginRenderer:inline styles", () => {
  it("applies serialized styles via setProperty on create", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: { class: "strut" },
      styles: { height: "0.68333em", "vertical-align": "-0.08333em" },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("height"), "0.68333em");
    assert.deepEqual(
      element.style.getPropertyValue("vertical-align"),
      "-0.08333em",
    );
  });

  it("still rejects a raw `style` attribute", (t) => {
    t.mock.method(console, "warn", () => {});
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: { style: "color: red" },
      events: {},
      children: [],
    });
    assert(!element.hasAttribute("style"));
  });

  it("drops values containing a resource function", (t) => {
    t.mock.method(console, "warn", () => {});
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: {
        background: 'url("https://evil.test/x.png")',
        color: "red",
      },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("background"), "");
    assert.deepEqual(element.style.getPropertyValue("color"), "red");
  });

  it("drops values containing a backslash (blocks CSS-escape url() smuggling)", (t) => {
    t.mock.method(console, "warn", () => {});
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: {
        background: "\\75rl(https://evil.test/x)",
        color: "red",
      },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("background"), "");
    assert.deepEqual(element.style.getPropertyValue("color"), "red");
  });

  it("drops resource functions inside custom property values", (t) => {
    t.mock.method(console, "warn", () => {});
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { "--bg": "url(https://evil.test/x)" },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("--bg"), "");
  });

  it("drops values exceeding the max length", (t) => {
    t.mock.method(console, "warn", () => {});
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { color: "a".repeat(129), background: "blue" },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("color"), "");
    assert.deepEqual(element.style.getPropertyValue("background"), "blue");
  });

  it("caps the number of declarations per node", (t) => {
    t.mock.method(console, "warn", () => {});
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const styles = {};
    for (let i = 0; i < 100; i++) styles[`--v${i}`] = `${i}px`;
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      styles,
      events: {},
      children: [],
    });
    // Only the first 64 declarations survive normalization.
    assert.deepEqual(element.style.getPropertyValue("--v0"), "0px");
    assert.deepEqual(element.style.getPropertyValue("--v63"), "63px");
    assert.deepEqual(element.style.getPropertyValue("--v64"), "");
  });

  it("permits !important", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { color: "red !important" },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyPriority("color"), "important");
  });

  it("updates changed style values in place on patch", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { height: "1em", color: "red" },
      events: {},
      children: [],
    });
    root.render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { height: "2em", color: "red" },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("height"), "2em");
    assert.deepEqual(element.style.getPropertyValue("color"), "red");
  });

  it("removes style declarations that are absent from the new tree", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { height: "1em", color: "red" },
      events: {},
      children: [],
    });
    root.render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { height: "1em" },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("height"), "1em");
    assert.deepEqual(element.style.getPropertyValue("color"), "");
  });

  it("removes a previously applied style when its new value is invalid", (t) => {
    t.mock.method(console, "warn", () => {});
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { background: "red" },
      events: {},
      children: [],
    });
    root.render({
      type: "element",
      tag: "span",
      attrs: {},
      styles: { background: 'url("https://evil.test/x.png")' },
      events: {},
      children: [],
    });
    assert.deepEqual(element.style.getPropertyValue("background"), "");
  });
});

describe("PluginRenderer:malformed and oversized nodes", () => {
  it("renders an empty span when the whole tree is malformed", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const node = renderer.createRoot().render(null);
    assert.deepEqual(node.nodeType, Node.ELEMENT_NODE);
    assert.deepEqual(node.tagName.toLowerCase(), "span");
    assert.deepEqual(node.childNodes.length, 0);
  });

  it("drops a text child whose value is not a string", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [
        { type: "text", value: { toString: () => "nope" } },
        { type: "text", value: "ok" },
      ],
    });
    assert.deepEqual(element.childNodes.length, 1);
    assert.deepEqual(element.textContent, "ok");
  });

  it("drops a child with an unknown node type", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [
        { type: "comment", value: "x" },
        { type: "text", value: "kept" },
      ],
    });
    assert.deepEqual(element.childNodes.length, 1);
    assert.deepEqual(element.textContent, "kept");
  });

  it("ignores attrs, events, and children on a text node", () => {
    const { bridge, calls } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const node = renderer.createRoot().render({
      type: "text",
      value: "plain",
      attrs: { onclick: "alert(1)" },
      events: { click: "h1" },
      children: [{ type: "text", value: "nested" }],
    });
    assert.deepEqual(node.nodeType, Node.TEXT_NODE);
    assert.deepEqual(node.nodeValue, "plain");
    assert(typeof node.setAttribute !== "function");
    assert.deepEqual(calls.length, 0);
  });

  it("truncates children beyond the per-element limit", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const children = Array.from({ length: 1050 }, () => ({
      type: "text",
      value: "x",
    }));
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children,
    });
    assert.deepEqual(element.childNodes.length, 1000);
  });

  it("drops a text node that exceeds the max text length", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "span",
      attrs: {},
      events: {},
      children: [
        { type: "text", value: "z".repeat(16 * 1024 + 1) },
        { type: "text", value: "kept" },
      ],
    });
    assert.deepEqual(element.childNodes.length, 1);
    assert.deepEqual(element.textContent, "kept");
  });

  it("stops descending past the max depth", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    let node = { type: "text", value: "deep" };
    for (let level = 0; level < 70; level++) {
      node = {
        type: "element",
        tag: "span",
        attrs: {},
        events: {},
        children: [node],
      };
    }
    // Should not throw; the subtree past the limit is dropped.
    const element = renderer.createRoot().render(node);
    assert.deepEqual(element.tagName.toLowerCase(), "span");
  });
});

const SVG_NS = "http://www.w3.org/2000/svg";
const HTML_NS = "http://www.w3.org/1999/xhtml";

function svgTree(pathAttrs = { d: "M0 0 L10 10" }) {
  return {
    type: "element",
    tag: "svg",
    attrs: { viewBox: "0 0 10 10", width: "10", height: "10" },
    children: [
      { type: "element", tag: "path", attrs: pathAttrs, children: [] },
    ],
  };
}

describe("PluginRenderer:svg", () => {
  it("renders <svg><path> with the SVG namespace", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render(svgTree());
    assert.deepEqual(element.namespaceURI, SVG_NS);
    assert.deepEqual(element.tagName, "svg");
    const path = element.firstChild;
    assert.deepEqual(path.namespaceURI, SVG_NS);
    assert.deepEqual(path.getAttribute("d"), "M0 0 L10 10");
  });

  it("preserves camelCase attributes like viewBox", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render(svgTree());
    assert.deepEqual(element.getAttribute("viewBox"), "0 0 10 10");
    assert(!element.hasAttribute("viewbox"));
  });

  it("replaces disallowed SVG tags with an inert <g>", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "svg",
      attrs: {},
      children: [
        { type: "element", tag: "script", attrs: {}, children: [] },
        { type: "element", tag: "foreignObject", attrs: {}, children: [] },
        { type: "element", tag: "path", attrs: { d: "M0 0" }, children: [] },
      ],
    });
    assert.deepEqual(element.childNodes.length, 3);
    const [first, second, third] = element.childNodes;
    assert.deepEqual(first.namespaceURI, SVG_NS);
    assert.deepEqual(first.tagName, "g");
    assert.deepEqual(second.tagName, "g");
    assert.deepEqual(third.tagName, "path");
  });

  it("drops disallowed SVG attributes and on* handlers", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "svg",
      attrs: { onclick: "alert(1)", xmlns: "http://evil", id: "grad" },
      children: [],
    });
    assert(!element.hasAttribute("onclick"));
    assert(!element.hasAttribute("xmlns"));
    assert(!element.hasAttribute("id"));
  });

  it("rejects url() in SVG attribute values", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "svg",
      attrs: {},
      children: [
        {
          type: "element",
          tag: "path",
          attrs: { d: "M0 0", fill: "url(https://evil.example/x.svg)" },
          children: [],
        },
      ],
    });
    const path = element.firstChild;
    assert(!path.hasAttribute("fill"));
    assert.deepEqual(path.getAttribute("d"), "M0 0");
  });

  it("caps oversized d and points attributes", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const huge = "M" + "0 ".repeat(20000);
    const element = renderer.createRoot().render({
      type: "element",
      tag: "svg",
      attrs: {},
      children: [
        { type: "element", tag: "path", attrs: { d: huge }, children: [] },
      ],
    });
    assert(!element.firstChild.hasAttribute("d"));
  });

  it("patches attribute updates on an SVG subtree", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const first = root.render(svgTree({ d: "M0 0" }));
    const second = root.render(svgTree({ d: "M1 1" }));
    assert(first === second);
    assert.deepEqual(first.firstChild.getAttribute("d"), "M1 1");
  });

  it("removes attributes that are no longer present on patch", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const first = root.render({
      type: "element",
      tag: "svg",
      attrs: { viewBox: "0 0 10 10", width: "10" },
      children: [],
    });
    root.render({
      type: "element",
      tag: "svg",
      attrs: { viewBox: "0 0 10 10" },
      children: [],
    });
    assert(!first.hasAttribute("width"));
  });

  it("keeps styles when a patch adds a disallowed style attribute", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "svg",
      styles: { "background-color": "red" },
    });
    root.render({
      type: "element",
      tag: "svg",
      attrs: { style: {} },
      styles: { "background-color": "red" },
    });
    assert.deepEqual(element.style.getPropertyValue("background-color"), "red");
  });

  it("keeps styles when a patch drops a disallowed style attribute", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    const element = root.render({
      type: "element",
      tag: "svg",
      attrs: { style: "color: blue" },
      styles: { "background-color": "red" },
    });
    root.render({
      type: "element",
      tag: "svg",
      styles: { "background-color": "red" },
    });
    assert.deepEqual(element.style.getPropertyValue("background-color"), "red");
  });

  it("allows <title>, <desc>, and role/aria attributes for a11y", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "svg",
      attrs: { role: "img", "aria-label": "square root" },
      children: [
        {
          type: "element",
          tag: "title",
          attrs: {},
          children: [{ type: "text", value: "sqrt" }],
        },
        {
          type: "element",
          tag: "desc",
          attrs: {},
          children: [{ type: "text", value: "a radical" }],
        },
      ],
    });
    assert.deepEqual(element.getAttribute("role"), "img");
    assert.deepEqual(element.getAttribute("aria-label"), "square root");
    const [title, desc] = element.childNodes;
    assert.deepEqual(title.namespaceURI, SVG_NS);
    assert.deepEqual(title.tagName, "title");
    assert.deepEqual(title.textContent, "sqrt");
    assert.deepEqual(desc.textContent, "a radical");
  });

  it("leaves existing HTML rendering unaffected", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "div",
      attrs: { class: "x" },
      children: [{ type: "text", value: "hello" }],
    });
    assert.deepEqual(element.namespaceURI, HTML_NS);
    assert.deepEqual(element.textContent, "hello");
  });
});

describe("PluginRenderer:forged payload hardening", () => {
  it("drops attributes whose names are not valid attribute names", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      type: "element",
      tag: "div",
      attrs: { "data-<x>": "a", "aria-=": "b", "data- x": "c", "data-ok": "d" },
    });
    assert.deepEqual(
      [...element.attributes].map((attribute) => attribute.name),
      ["data-ok"],
    );
  });

  it("drops attribute values and legacy text that cannot be stringified", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const element = renderer.createRoot().render({
      tag: "div",
      attrs: { class: { toString: false }, id: "kept" },
      text: { toString: "" },
    });
    assert.deepEqual(element.hasAttribute("class"), false);
    assert.deepEqual(element.getAttribute("id"), "kept");
    assert.deepEqual(element.childNodes.length, 0);
  });

  it("keeps the forced target/rel on <a> when a plugin stops sending them", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    root.render({ tag: "a", attrs: { rel: "x", target: "_self" } });
    const element = root.render({ tag: "a", attrs: {} });
    assert.deepEqual(element.getAttribute("target"), "_blank");
    assert.deepEqual(element.getAttribute("rel"), "noopener noreferrer");
  });

  it("clears a style when it is patched to a value the browser rejects", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    root.render({ tag: "div", styles: { width: "10px" } });
    const element = root.render({ tag: "div", styles: { width: "1" } });
    assert.deepEqual(element.style.getPropertyValue("width"), "");
  });

  it("clears an SVG attribute when it is patched to an unsafe value", () => {
    const { bridge } = makeBridge();
    const renderer = new PluginRenderer(bridge, "demo");
    const root = renderer.createRoot();
    root.render({ tag: "svg", attrs: { fill: "red" } });
    const element = root.render({
      tag: "svg",
      attrs: { fill: "url(https://example.com/x.png)" },
    });
    assert.deepEqual(element.hasAttribute("fill"), false);
  });
});
