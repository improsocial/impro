import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  editSecondsLeft,
  editText,
  PostEditError,
  PostEditLockedError,
} from "/js/postEdit.js";
import { Api, ApiError } from "/js/api.js";
import { Mutations } from "/js/dataLayer/mutations.js";

const did = "did:plc:alice";
let nextId = 0;
function fixture() {
  const post = {
    uri: `at://${did}/app.bsky.feed.post/abc${nextId++}`,
    author: { did },
    cid: "old",
    indexedAt: new Date().toISOString(),
    record: { text: "helo" },
  };
  const api = {
    session: { did },
    getRecord: async () => ({ cid: post.cid, value: post.record }),
    updatePost: async () => ({ cid: "new" }),
  };
  const store = new Map([[post.uri, post]]);
  const editedPosts = new Set();
  const mutations = new Mutations(api, {
    $posts: store,
    $editedPosts: editedPosts,
  });
  return { post, api, mutations, store, editedPosts };
}

describe("editSecondsLeft", () => {
  it("uses a ten-second margin before five minutes and allows one edit only", () => {
    const { post } = fixture();
    const start = Date.parse(post.indexedAt);
    assert.equal(editSecondsLeft(post, start), 290);
    assert.equal(editSecondsLeft(post, start + 289999), 1);
    assert.equal(editSecondsLeft(post, start + 290000), 0);
    assert.equal(editSecondsLeft({ ...post, indexedAt: "bad" }), 0);
    assert.equal(editSecondsLeft({ ...post, editedAt: post.indexedAt }), 0);
    assert.equal(
      editSecondsLeft({ ...post, viewer: { hasEdited: true } }, start),
      0,
    );
  });
});

describe("editText", () => {
  it("preserves original fields and offsets repeated facets in UTF-8", () => {
    const facet = (start) => ({
      index: { byteStart: start, byteEnd: start + 2 },
      features: [{ $type: "app.bsky.richtext.facet#tag", tag: "a" }],
    });
    const record = {
      text: "#a #a",
      facets: [facet(0), facet(3)],
      embed: { images: [] },
      reply: { parent: { uri: "p" } },
      langs: ["en"],
      createdAt: "original",
      extra: 1,
    };
    const text = "😃 #a é #a";
    assert.deepEqual(editText(record, text), {
      ...record,
      text,
      facets: [facet(5), facet(11)],
    });
    assert.equal(record.facets[0].index.byteStart, 0);
    for (const bad of ["#a", "#a #a #a", "#x #a"]) {
      assert.throws(() => editText(record, bad), PostEditError);
    }
  });

  it("rejects empty, unchanged and oversized text", () => {
    for (const text of [
      " ",
      "old",
      "x".repeat(301),
      "a" + "\u0301".repeat(1500),
    ]) {
      assert.throws(() => editText({ text: "old" }, text), PostEditError);
    }
  });

  it("preserves feature order when a mention precedes a link stored first", () => {
    const link = {
      index: { byteStart: 3, byteEnd: 7 },
      features: [{ uri: "https://example.com" }],
    };
    const mention = {
      index: { byteStart: 0, byteEnd: 2 },
      features: [{ did }],
    };
    const record = { text: "@a site", facets: [link, mention] };
    assert.deepEqual(editText(record, "Hi @a site").facets, [
      { ...link, index: { byteStart: 6, byteEnd: 10 } },
      { ...mention, index: { byteStart: 3, byteEnd: 5 } },
    ]);
  });

  it("lets facets change order in the text while keeping their array order", () => {
    const link = {
      index: { byteStart: 3, byteEnd: 7 },
      features: [{ uri: "https://example.com" }],
    };
    const mention = {
      index: { byteStart: 0, byteEnd: 2 },
      features: [{ did }],
    };
    const record = { text: "@a site", facets: [link, mention] };
    assert.deepEqual(editText(record, "site by @a").facets, [
      { ...link, index: { byteStart: 0, byteEnd: 4 } },
      { ...mention, index: { byteStart: 8, byteEnd: 10 } },
    ]);
  });

  it("keeps same-text facets in their original relative order", () => {
    const first = {
      index: { byteStart: 0, byteEnd: 4 },
      features: [{ uri: "https://one.example" }],
    };
    const second = {
      index: { byteStart: 5, byteEnd: 9 },
      features: [{ uri: "https://two.example" }],
    };
    const tag = {
      index: { byteStart: 10, byteEnd: 12 },
      features: [{ tag: "a" }],
    };
    const record = { text: "here here #a", facets: [second, tag, first] };
    assert.deepEqual(editText(record, "#a here, here").facets, [
      { ...second, index: { byteStart: 9, byteEnd: 13 } },
      { ...tag, index: { byteStart: 0, byteEnd: 2 } },
      { ...first, index: { byteStart: 3, byteEnd: 7 } },
    ]);
  });

  it("matches a facet whose text is contained in another facet's text", () => {
    const short = {
      index: { byteStart: 0, byteEnd: 2 },
      features: [{ tag: "a" }],
    };
    const long = {
      index: { byteStart: 3, byteEnd: 6 },
      features: [{ tag: "ab" }],
    };
    const record = { text: "#a #ab", facets: [short, long] };
    assert.deepEqual(editText(record, "#ab then #a").facets, [
      { ...short, index: { byteStart: 9, byteEnd: 11 } },
      { ...long, index: { byteStart: 0, byteEnd: 3 } },
    ]);
    for (const bad of ["#ab #ab", "#ab", "#a #a #ab"]) {
      assert.throws(() => editText(record, bad), PostEditError);
    }
  });
});

describe("Api.updatePost", () => {
  it("rejects another author's post, missing swap CID or wrong collection", async () => {
    const { post, api } = fixture();
    api.request = () => assert.fail("unexpected request");
    for (const invalid of [
      { ...post, cid: null },
      { ...post, uri: post.uri.replace("alice", "other") },
      { ...post, uri: post.uri.replace("feed.post", "feed.like") },
    ]) {
      await assert.rejects(
        Api.prototype.updatePost.call(api, invalid, post.record),
        /Invalid post/,
      );
    }
  });
});

describe("Mutations.editPost", () => {
  it("does not write if the post changed or expired during the read", async () => {
    const { post, api, mutations } = fixture();
    api.updatePost = () => assert.fail("unexpected update");
    api.getRecord = async () => ({ cid: "different" });
    await assert.rejects(mutations.editPost(post, "hello"), /changed/);
    api.getRecord = async () => {
      post.indexedAt = new Date(0).toISOString();
      return { cid: post.cid, value: post.record };
    };
    await assert.rejects(mutations.editPost(post, "hello"), /expired/);
  });

  it("reports a concurrent save without changing the store", async () => {
    const { post, api, mutations, store } = fixture();
    api.updatePost = async () => {
      throw new ApiError({ status: 400, data: { error: "InvalidSwap" } });
    };
    await assert.rejects(mutations.editPost(post, "hello"), /changed/);
    assert.equal(store.get(post.uri), post);
  });

  it("leaves the post editable after a failed write so a retry can save", async (t) => {
    const { post, api, mutations, store, editedPosts } = fixture();
    const updated = { ...post, cid: "new", record: { text: "hello" } };
    t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
    let writes = 0;
    api.updatePost = async () => {
      writes++;
      if (writes === 1) {
        throw new TypeError("network");
      }
      return { cid: "new" };
    };
    api.getPost = async () => updated;
    await assert.rejects(mutations.editPost(post, "hello"), (error) => {
      assert(error instanceof PostEditError);
      assert(!(error instanceof PostEditLockedError));
      return true;
    });
    assert(!editedPosts.has(post.uri));
    assert.equal(await mutations.editPost(post, "hello"), updated);
    assert.equal(writes, 2);
    assert.equal(store.get(post.uri), updated);
  });

  it("does not write again when a retry finds the failed write was saved", async () => {
    const { post, api, mutations } = fixture();
    let writes = 0;
    api.updatePost = async () => {
      writes++;
      api.getRecord = async () => ({ cid: "new", value: post.record });
      throw new TypeError("network");
    };
    await assert.rejects(mutations.editPost(post, "hello"), /Try saving again/);
    await assert.rejects(mutations.editPost(post, "hello"), /changed/);
    assert.equal(writes, 1);
  });

  it("retries stale and transient reads and publishes only the confirmed CID", async (t) => {
    const { post, api, mutations, store, editedPosts } = fixture();
    const updated = { ...post, cid: "new", record: { text: "hello" } };
    let calls = 0;
    t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
    api.getPost = async () => {
      assert.equal(store.get(post.uri), post);
      calls++;
      if (calls === 1) {
        throw new TypeError("network");
      }
      if (calls === 2) {
        throw new ApiError({ status: 400, data: { error: "InvalidRequest" } });
      }
      return calls === 3 ? post : updated;
    };
    assert.equal(await mutations.editPost(post, "hello"), updated);
    assert.equal(store.get(post.uri), updated);
    assert(editedPosts.has(post.uri));
    await assert.rejects(mutations.editPost(updated, "second"), /no longer/);
  });

  it("unconfirmed write never replaces the cached post or repeats the write", async (t) => {
    const { post, api, mutations, store } = fixture();
    t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
    let writes = 0;
    api.updatePost = async () => {
      writes++;
      return { cid: "new" };
    };
    api.getPost = async () => post;
    await assert.rejects(mutations.editPost(post, "hello"), /not confirmed/);
    await assert.rejects(mutations.editPost(post, "again"), /no longer/);
    assert.equal(writes, 1);
    assert.equal(store.get(post.uri), post);
  });
});
