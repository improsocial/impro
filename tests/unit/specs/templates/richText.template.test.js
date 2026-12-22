import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  richTextTemplate,
  richTextTokensTemplate,
} from "/js/templates/richText.template.js";
import { render, html } from "/js/lib/lit-html.js";
import { tokenizeRichText } from "/js/richTextHelpers.js";

describe("richTextTemplate", () => {
  it("should render plain text", () => {
    const result = richTextTemplate({
      text: "Hello world",
      facets: [],
    });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert(richText !== null);
    assert(richText.textContent.includes("Hello world"));
  });

  it("should render text with link facet without truncating by default", () => {
    const text = "Check out example.com";
    const facets = [
      {
        index: { byteStart: 10, byteEnd: 21 },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: "https://example.com",
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets });
    const container = document.createElement("div");
    render(result, container);
    const link = container.querySelector("a");
    assert(link !== null);
    assert(link.getAttribute("href").startsWith("https://example.com"));
    assert.equal(link.getAttribute("target"), "_blank");
    assert.equal(link.getAttribute("rel"), "noopener noreferrer");
    assert.deepEqual(link.textContent, "example.com");
  });

  it("should not truncate long link text by default", () => {
    const url = "https://example.com/very/long/path/to/page";
    const text = "See " + url;
    const facets = [
      {
        index: { byteStart: 4, byteEnd: 4 + url.length },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: url,
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets });
    const container = document.createElement("div");
    render(result, container);
    const link = container.querySelector("a");
    assert(link !== null);
    assert.deepEqual(link.getAttribute("href"), url);
    assert.deepEqual(link.textContent, url);
  });

  it("should truncate long link text when truncateUrls is true", () => {
    const url = "https://example.com/very/long/path/to/page";
    const text = "See " + url;
    const facets = [
      {
        index: { byteStart: 4, byteEnd: 4 + url.length },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: url,
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets, truncateUrls: true });
    const container = document.createElement("div");
    render(result, container);
    const link = container.querySelector("a");
    assert(link !== null);
    assert.deepEqual(link.getAttribute("href"), url);
    assert.deepEqual(link.textContent, "example.com/very/long/pa...");
  });

  it("should not truncate short link text when truncateUrls is true", () => {
    const url = "https://example.com/short";
    const text = "See " + url;
    const facets = [
      {
        index: { byteStart: 4, byteEnd: 4 + url.length },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: url,
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets, truncateUrls: true });
    const container = document.createElement("div");
    render(result, container);
    const link = container.querySelector("a");
    assert.deepEqual(link.textContent, "example.com/short");
  });

  it("should render text with mention facet", () => {
    const text = "Hello @user";
    const facets = [
      {
        index: { byteStart: 6, byteEnd: 11 },
        features: [
          {
            $type: "app.bsky.richtext.facet#mention",
            did: "did:plc:123",
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets });
    const container = document.createElement("div");
    render(result, container);
    const link = container.querySelector("a");
    assert(link !== null);
    assert(link.getAttribute("href").includes("did:plc:123"));
    assert.equal(link.getAttribute("target"), null);
    assert.deepEqual(link.textContent, "@user");
  });

  it("should render text with tag facet", () => {
    const text = "Hello #world";
    const facets = [
      {
        index: { byteStart: 6, byteEnd: 12 },
        features: [
          {
            $type: "app.bsky.richtext.facet#tag",
            tag: "world",
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets });
    const container = document.createElement("div");
    render(result, container);
    const link = container.querySelector("a");
    assert(link !== null);
    assert(link.getAttribute("href").includes("world"));
    assert.equal(link.getAttribute("target"), null);
    assert.deepEqual(link.textContent, "#world");
  });

  it("should render text with multiple facets", () => {
    const text = "Hello @user check out #tag";
    const facets = [
      {
        index: { byteStart: 6, byteEnd: 11 },
        features: [
          {
            $type: "app.bsky.richtext.facet#mention",
            did: "did:plc:123",
          },
        ],
      },
      {
        index: { byteStart: 22, byteEnd: 26 },
        features: [
          {
            $type: "app.bsky.richtext.facet#tag",
            tag: "tag",
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets });
    const container = document.createElement("div");
    render(result, container);
    const links = container.querySelectorAll("a");
    assert.deepEqual(links.length, 2);
  });

  it("should preserve newlines in multiline text", () => {
    const text = "Line one\nLine two\nLine three";
    const result = richTextTemplate({ text, facets: [] });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert.deepEqual(richText.textContent, text);
  });

  it("should render a facet that spans multiple lines", () => {
    const url = "https://example.com";
    const text = `before\n${url}\nafter`;
    const facets = [
      {
        index: { byteStart: 7, byteEnd: 7 + url.length },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: url,
          },
        ],
      },
    ];
    const result = richTextTemplate({ text, facets });
    const container = document.createElement("div");
    render(result, container);
    const link = container.querySelector("a");
    assert(link !== null);
    assert.deepEqual(link.textContent, url);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert.deepEqual(richText.textContent, text);
  });

  it("should mark emoji-only text as enlarged", () => {
    const result = richTextTemplate({ text: "😀", facets: [] });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert(richText.classList.contains("rich-text"));
    assert(richText.classList.contains("rich-text-emoji-only"));
    assert.deepEqual(richText.getAttribute("data-teststate"), "emoji-only");
  });

  it("should not mark emoji text with a facet as enlarged", () => {
    const facets = [
      {
        index: { byteStart: 0, byteEnd: 4 },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: "https://example.com",
          },
        ],
      },
    ];
    const result = richTextTemplate({ text: "😀", facets });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert(richText.classList.contains("rich-text"));
    assert(!richText.classList.contains("rich-text-emoji-only"));
    assert.deepEqual(richText.getAttribute("data-teststate"), null);
  });

  it("should render a facet with an unknown type as plain text", (t) => {
    t.mock.method(console, "warn", () => {});
    const text = "before unknown after";
    const facets = [
      {
        index: { byteStart: 7, byteEnd: 14 },
        features: [{ $type: "com.example.facet#mystery" }],
      },
    ];
    const result = richTextTemplate({ text, facets });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert.deepEqual(richText.textContent, text);
    assert.deepEqual(container.querySelector("a"), null);
  });
});

describe("richTextTokensTemplate", () => {
  function renderTokenAsElement(token) {
    const element = document.createElement(token.node.tag);
    element.textContent = token.node.text ?? "";
    return element;
  }

  it("renders inline tokens inside the rich text flow", () => {
    const result = richTextTokensTemplate({
      tokens: [
        { type: "text", value: "use " },
        {
          type: "inline",
          pluginId: "p1",
          node: { tag: "code", text: "npm i" },
        },
        { type: "text", value: " now" },
      ],
      renderNodeToken: renderTokenAsElement,
    });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    const code = richText.querySelector("code");
    assert(code !== null);
    assert.deepEqual(code.textContent, "npm i");
    assert.deepEqual(richText.textContent, "use npm i now");
  });

  it("wraps block tokens and trims the adjoining newlines", () => {
    const result = richTextTokensTemplate({
      tokens: [
        { type: "text", value: "before\n" },
        {
          type: "block",
          pluginId: "p1",
          node: { tag: "pre", text: "const a = 1;" },
        },
        { type: "text", value: "\nafter" },
      ],
      renderNodeToken: renderTokenAsElement,
    });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    const block = richText.querySelector(".rich-text-block");
    assert(block !== null);
    assert.deepEqual(block.querySelector("pre").textContent, "const a = 1;");
    // The newlines flanking the block are trimmed so the pre-wrap text
    // doesn't add gaps around it.
    assert.deepEqual(richText.textContent, "before" + "const a = 1;" + "after");
  });

  it("does not mark a stream containing node tokens as enlarged", () => {
    const result = richTextTokensTemplate({
      tokens: [
        {
          type: "inline",
          pluginId: "p1",
          node: { tag: "img", text: "" },
        },
      ],
      renderNodeToken: renderTokenAsElement,
    });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert(!richText.classList.contains("rich-text-emoji-only"));
  });

  it("skips inline/block tokens the renderer returns null for", () => {
    const result = richTextTokensTemplate({
      tokens: [
        { type: "text", value: "hello" },
        { type: "inline", node: { tag: "code", text: "x" } },
      ],
    });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert.deepEqual(richText.textContent, "hello");
    assert.deepEqual(richText.querySelector("code"), null);
  });
});

describe("richTextTokensTemplate suffix", () => {
  it("appends the suffix after the text, separated by a space", () => {
    const tokens = tokenizeRichText({ text: "Hello world", facets: [] });
    const result = richTextTokensTemplate({
      tokens,
      suffix: html`<span data-testid="suffix">2/3</span>`,
    });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-testid='rich-text']");
    assert.equal(richText.textContent, "Hello world 2/3");
    assert(richText.querySelector("[data-testid='suffix']") !== null);
    assert.equal(richText.lastElementChild.dataset.testid, "suffix");
  });

  it("keeps the suffix inside an emoji-only wrapper", () => {
    const tokens = tokenizeRichText({ text: "🎉", facets: [] });
    const result = richTextTokensTemplate({
      tokens,
      suffix: html`<span data-testid="suffix">2/3</span>`,
    });
    const container = document.createElement("div");
    render(result, container);
    const richText = container.querySelector("[data-teststate='emoji-only']");
    assert(richText !== null);
    assert(richText.querySelector("[data-testid='suffix']") !== null);
  });
});

describe("richTextTemplate link warnings", () => {
  let container = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    document
      .querySelectorAll(".external-link-warning-modal")
      .forEach((dialog) => dialog.remove());
  });

  function clickLink({ label, uri }) {
    const text = `See ${label}`;
    const facets = [
      {
        index: {
          byteStart: 4,
          byteEnd: 4 + new TextEncoder().encode(label).length,
        },
        features: [{ $type: "app.bsky.richtext.facet#link", uri }],
      },
    ];
    render(richTextTemplate({ text, facets }), container);
    const event = new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    container.querySelector("a").dispatchEvent(event);
    return {
      prevented: event.defaultPrevented,
      modal: document.querySelector(".external-link-warning-modal"),
    };
  }

  it("shows the warning when the label is a different domain", () => {
    const { prevented, modal } = clickLink({
      label: "example.com",
      uri: "https://evil.example/page",
    });
    assert(prevented);
    assert(modal !== null);
    assert.equal(
      modal.querySelector("[data-testid='external-link-warning-href']").href,
      "https://evil.example/page",
    );
  });

  it("shows the warning when an external link has a non-URL label", () => {
    const { prevented, modal } = clickLink({
      label: "click here",
      uri: "https://example.com/page",
    });
    assert(prevented);
    assert(modal !== null);
  });

  it("shows the warning when a full URL label points elsewhere", () => {
    const { prevented, modal } = clickLink({
      label: "https://example.com/page",
      uri: "https://evil.example/page",
    });
    assert(prevented);
    assert(modal !== null);
  });

  it("does not warn when the label matches the link's domain", () => {
    const { prevented, modal } = clickLink({
      label: "Example.com/very/lo...",
      uri: "https://example.com/very/long/path",
    });
    assert(!prevented);
    assert.equal(modal, null);
  });

  it("does not warn for an in-app link with a non-URL label", () => {
    const { prevented, modal } = clickLink({
      label: "this post",
      uri: "https://bsky.app/profile/alice.test/post/123",
    });
    assert(!prevented);
    assert.equal(modal, null);
  });

  it("warns for an in-app link labeled as another domain", () => {
    const { prevented, modal } = clickLink({
      label: "example.com",
      uri: "https://bsky.app/profile/alice.test",
    });
    assert(prevented);
    assert(modal !== null);
  });
});
