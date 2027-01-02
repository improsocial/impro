import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  readSearchFiltersFromUrl,
  writeSearchFiltersToUrl,
  parseQueryIntoAdvancedState,
  serializeAdvancedState,
  buildSearchPostsV2Params,
  describeActiveFilters,
  withoutRecentSearch,
} from "/js/searchFilters.js";

describe("searchFilters", () => {
  it("round-trips filters through URLSearchParams", () => {
    const url = new URL("https://impro.social/search?q=test");
    writeSearchFiltersToUrl(url, {
      following: "true",
      media: "true",
      lang: "en",
      since: "2026-01-01",
      author: "alice.bsky.social",
    });
    assert.equal(url.searchParams.get("following"), "true");
    assert.equal(url.searchParams.get("media"), "true");
    assert.equal(url.searchParams.get("lang"), "en");
    assert.equal(url.searchParams.get("since"), "2026-01-01");
    assert.equal(url.searchParams.get("author"), "alice.bsky.social");

    const parsed = readSearchFiltersFromUrl(url.searchParams);
    assert.deepEqual(parsed, {
      author: "alice.bsky.social",
      lang: "en",
      since: "2026-01-01",
      media: "true",
      following: "true",
    });
  });

  it("parses and serializes advanced search state with @/# stripping", () => {
    const state = parseQueryIntoAdvancedState(
      'hello "exact phrase" -spam -ads from:me',
      {
        author: "alice.bsky.social",
        excludeDomain: "bad.example",
        media: "true",
        replies: "none",
        since: "2026-01-01",
        lang: "en",
      },
    );
    assert.equal(state.words, "hello");
    assert.equal(state.exactPhrase, "exact phrase");
    assert.equal(state.negatedWords, "spam ads");
    assert.equal(state.authorMode, "me");
    assert.equal(state.media, "media");
    assert.equal(state.replies, "none");
    assert.equal(state.language, "en");
    assert.equal(state.since, "2026-01-01");
    assert.deepEqual(state.extraFilters, [
      { field: "author", mode: "include", value: "alice.bsky.social" },
      { field: "domain", mode: "exclude", value: "bad.example" },
    ]);

    const serialized = serializeAdvancedState({
      ...state,
      authorMode: "following",
      extraFilters: [
        { field: "author", mode: "include", value: "@alice.bsky.social" },
        { field: "tag", mode: "exclude", value: "#promo" },
      ],
    });
    assert.equal(serialized.query, 'hello "exact phrase" -spam -ads');
    assert.deepEqual(serialized.filters, {
      author: "alice.bsky.social",
      excludeTag: "promo",
      lang: "en",
      since: "2026-01-01",
      replies: "none",
      media: "true",
      following: "true",
    });
  });

  it("builds app.bsky.feed.searchPostsV2 lexicon params", () => {
    const params = buildSearchPostsV2Params("cats", {
      following: "true",
      media: "true",
      replies: "none",
      lang: "en",
      since: "2026-01-01",
      until: "2026-12-31",
      author: "alice.bsky.social bob.bsky.social",
      excludeDomain: "spam.example",
    });
    assert.deepEqual(params, {
      query: "cats",
      following: true,
      hasMedia: true,
      excludeReplies: true,
      languages: ["en"],
      since: "2026-01-01",
      until: "2026-12-31",
      authors: ["alice.bsky.social", "bob.bsky.social"],
      excludeDomains: ["spam.example"],
    });
  });

  it("appends from:me to query when author filter is me", () => {
    const params = buildSearchPostsV2Params("coffee", { from: "me" });
    assert.equal(params.query, "coffee from:me");
  });

  it("describes active filters as human-readable chips", () => {
    const chips = describeActiveFilters({
      from: "me",
      following: "true",
      media: "true",
      replies: "none",
      lang: "en",
    });
    assert.deepEqual(
      chips.map((c) => c.label),
      ["Has media", "No replies", "Lang: English"],
    );
  });
});

describe("withoutRecentSearch", () => {
  it("removes the entry with the same query and active filters", () => {
    const searches = [
      { q: "cats", ts: 1, filters: {} },
      { q: "cats", ts: 2, filters: { lang: "en" } },
      { q: "dogs", ts: 3, filters: {} },
    ];

    assert.deepEqual(withoutRecentSearch(searches, "cats", { lang: "en" }), [
      { q: "cats", ts: 1, filters: {} },
      { q: "dogs", ts: 3, filters: {} },
    ]);
  });
});
