import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { PostEditHistoryModal } from "/js/modals/postEditHistory.modal.js";
import { ApiError } from "/js/api.js";
import { createPost } from "../../../shared/factories.js";
import { makeTestDataLayer, waitFor } from "../../testHelpers.js";

describe("PostEditHistoryModal", () => {
  let post;
  let versions;
  let pendingRequests;
  let dataLayer;

  beforeEach(() => {
    document.body.innerHTML = "";
    post = createPost({
      uri: "at://did:plc:alice/app.bsky.feed.post/abc",
      text: "Edited text",
    });
    versions = [post, createPost({ uri: post.uri, text: "Original text" })];
    pendingRequests = [];
    dataLayer = makeTestDataLayer({
      api: {
        getPostVersions: () =>
          new Promise((resolve, reject) => {
            pendingRequests.push({ resolve, reject });
          }),
      },
    });
  });

  function query(testId) {
    return document.querySelector(
      `[data-testid="post-edit-history-modal"] [data-testid="${testId}"]`,
    );
  }

  function queryItems() {
    return document.querySelectorAll('[data-testid="post-edit-history-item"]');
  }

  function closeModal() {
    document.querySelector('[data-testid="post-edit-history-modal"]').close();
  }

  it("shows the loading state until the first load resolves", async () => {
    PostEditHistoryModal.open({ post, dataLayer });
    assert(query("post-edit-history-loading") !== null);

    pendingRequests[0].resolve({ uri: post.uri, versions });
    await waitFor(() => queryItems().length === 2);

    assert(query("post-edit-history-loading") === null);
  });

  it("shows cached versions immediately on reopen and refreshes them", async () => {
    PostEditHistoryModal.open({ post, dataLayer });
    pendingRequests[0].resolve({ uri: post.uri, versions });
    await waitFor(() => queryItems().length === 2);
    closeModal();

    PostEditHistoryModal.open({ post, dataLayer });

    assert(query("post-edit-history-loading") === null);
    assert.deepEqual(queryItems().length, 2);
    assert.deepEqual(pendingRequests.length, 2);

    pendingRequests[1].resolve({
      uri: post.uri,
      versions: [createPost({ uri: post.uri, text: "Newest" }), ...versions],
    });
    await waitFor(() => queryItems().length === 3);
  });

  it("keeps cached versions visible when the refresh fails", async () => {
    dataLayer.dataStore.$postVersions.set(post.uri, versions);
    PostEditHistoryModal.open({ post, dataLayer });

    pendingRequests[0].reject(
      new ApiError({ status: 500, statusText: "Server Error" }),
    );
    await waitFor(
      () =>
        dataLayer.requests.statusStore.getError(
          "loadPostVersions-" + post.uri,
        ) !== null,
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));

    assert(query("post-edit-history-error") === null);
    assert.deepEqual(queryItems().length, 2);
  });

  it("shows an error with a retry when the first load fails", async () => {
    PostEditHistoryModal.open({ post, dataLayer });
    pendingRequests[0].reject(
      new ApiError({ status: 500, statusText: "Server Error" }),
    );
    await waitFor(() => query("post-edit-history-error") !== null);

    query("post-edit-history-retry").click();
    await waitFor(() => query("post-edit-history-loading") !== null);

    pendingRequests[1].resolve({ uri: post.uri, versions });
    await waitFor(() => queryItems().length === 2);

    assert(query("post-edit-history-error") === null);
  });

  it("shows the empty state when the post has no versions", async () => {
    PostEditHistoryModal.open({ post, dataLayer });
    pendingRequests[0].resolve({ uri: post.uri, versions: [] });
    await waitFor(() => query("empty-state") !== null);
  });
});
