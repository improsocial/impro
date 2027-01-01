import { haptics } from "/js/haptics.js";
import { showToast } from "/js/toasts.js";
import { EditPostModal } from "/js/modals/editPost.modal.js";
import { PostEditUnconfirmedError } from "/js/dataLayer/mutations.js";
import { PostEditHistoryModal } from "/js/modals/postEditHistory.modal.js";
import { confirmModal } from "/js/modals/confirm.modal.js";
import { untrack } from "/js/signals.js";
import { html } from "/js/lib/lit-html.js";
import {
  buildPostgateEmbeddingRules,
  getVideoFromPost,
  MAX_DETACHED_EMBEDDING_URIS,
  MAX_HIDDEN_REPLIES,
} from "/js/dataHelpers.js";
import { isIOS, noop, readFileAsDataUrl } from "/js/utils.js";
import { fetchPostVideoFile, saveFileToDevice } from "/js/videoUtils.js";
import { VideoDownloadModal } from "/js/modals/videoDownload.modal.js";
import {
  DetachedQuoteLimitError,
  HiddenReplyLimitError,
} from "/js/dataLayer/mutations.js";
import "/js/components/post-interaction-settings-dialog.js";
import "/js/components/app-icon.js";

export class PostInteractionHandler {
  constructor(
    dataLayer,
    postComposerService,
    reportService,
    pluginService = null,
    feedFeedbackService,
  ) {
    this.dataLayer = dataLayer;
    this.postComposerService = postComposerService;
    this.reportService = reportService;
    this.pluginService = pluginService;
    this.feedFeedbackService = feedFeedbackService;
    this._interactionSettingsDialog = null;
    this._videoDownloadsInFlight = new Set();
  }

  handleEditInteractionSettings(post) {
    if (this._interactionSettingsDialog !== null) {
      return;
    }
    const dialog = document.createElement("post-interaction-settings-dialog");
    this._interactionSettingsDialog = dialog;
    const rootUri = post.record?.reply?.root?.uri ?? post.uri;
    dialog.dataLayer = this.dataLayer;
    dialog.linkLists = true;
    if (rootUri !== post.uri) {
      dialog.threadRootUri = rootUri;
    }
    dialog.threadgateAllow = post.threadgate?.record?.allow ?? null;
    dialog.postgateEmbeddingRules = buildPostgateEmbeddingRules(
      !post.viewer?.embeddingDisabled,
    );
    dialog.hydratedLists = post.threadgate?.lists ?? [];
    dialog.addEventListener("save-interaction-settings", async (event) => {
      const {
        threadgateAllow,
        threadgateDirty,
        postgateEmbeddingRules,
        postgateDirty,
        successCallback,
        errorCallback,
      } = event.detail;
      try {
        const writes = [];
        if (threadgateDirty) {
          writes.push(
            this.dataLayer.mutations.updateThreadgateAllow(
              { uri: rootUri },
              threadgateAllow,
            ),
          );
        }
        if (postgateDirty) {
          writes.push(
            this.dataLayer.mutations.updatePostgateEmbeddingRules(
              post,
              postgateEmbeddingRules,
            ),
          );
        }
        await Promise.all(writes);
        successCallback();
      } catch (error) {
        console.error(error);
        showToast("Failed to update interaction settings", {
          style: "error",
        });
        errorCallback(error.message || "An unexpected error occurred.");
      }
    });
    dialog.addEventListener("dialog-closed", () => {
      dialog.remove();
      this._interactionSettingsDialog = null;
    });
    document.body.appendChild(dialog);
    dialog.open();
  }

  async handleLike(post, doLike, { feedAttribution = null } = {}) {
    haptics.impactLight();
    if (doLike) {
      try {
        await this.dataLayer.mutations.addLike(post);
        if (feedAttribution) {
          this.feedFeedbackService
            .sendLike(feedAttribution, post.uri)
            .catch(noop);
        }
      } catch (error) {
        console.error(error);
        showToast("Failed to like post", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.removeLike(post);
      } catch (error) {
        console.error(error);
        showToast("Failed to unlike post", { style: "error" });
      }
    }
  }

  async handleRepost(post, doRepost, { feedAttribution = null } = {}) {
    if (doRepost) {
      try {
        haptics.impactMedium();
        await this.dataLayer.mutations.createRepost(post);
        if (feedAttribution) {
          this.feedFeedbackService
            .sendRepost(feedAttribution, post.uri)
            .catch(noop);
        }
      } catch (error) {
        console.error(error);
        showToast("Failed to repost post", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.deleteRepost(post);
      } catch (error) {
        console.error(error);
        showToast("Failed to delete repost", { style: "error" });
      }
    }
  }

  async handleBookmark(post, doBookmark) {
    haptics.impactLight();
    if (doBookmark) {
      try {
        await this.dataLayer.mutations.addBookmark(post);
        showToast("Post saved", { style: "success" });
      } catch (error) {
        console.error(error);
        showToast("Failed to bookmark post", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.removeBookmark(post);
        showToast("Removed from saved posts", {
          iconTemplate: () =>
            html`<app-icon icon="delete-bin-line"></app-icon>`,
        });
      } catch (error) {
        console.error(error);
        showToast("Failed to remove bookmark", { style: "error" });
      }
    }
  }

  async handleEditPost(post) {
    if (this.editingPost) {
      return;
    }
    this.editingPost = true;
    try {
      const currentUser = untrack(() =>
        this.dataLayer.dataStore.$currentUser.get(),
      );
      let isUnconfirmed = false;
      const saved = await EditPostModal.open({
        post,
        currentUser,
        pluginService: this.pluginService,
        loadImageDataUrl: async (image) => {
          const session = this.dataLayer.api?.session;
          if (image?.blobCid && session?.serviceEndpoint && session?.did) {
            const url = new URL(
              "/xrpc/com.atproto.sync.getBlob",
              session.serviceEndpoint,
            );
            url.searchParams.set("did", session.did);
            url.searchParams.set("cid", image.blobCid);
            const res = await fetch(url);
            if (!res.ok) {
              throw new Error(`getBlob failed: HTTP ${res.status}`);
            }
            return readFileAsDataUrl(await res.blob());
          }
          if (
            typeof image?.thumb === "string" &&
            image.thumb.startsWith("data:")
          ) {
            return image.thumb;
          }
          if (image?.thumb) {
            const res = await fetch(image.thumb);
            if (!res.ok) {
              throw new Error(`Image fetch failed: HTTP ${res.status}`);
            }
            return readFileAsDataUrl(await res.blob());
          }
          return null;
        },
        onSave: async (changes) => {
          try {
            await this.dataLayer.mutations.editPost(post, changes);
          } catch (error) {
            if (!(error instanceof PostEditUnconfirmedError)) {
              throw error;
            }
            isUnconfirmed = true;
          }
        },
      });
      if (isUnconfirmed) {
        showToast("Edit unconfirmed, refresh to check.", { style: "warning" });
      } else if (saved) {
        showToast("Post edited", { style: "success" });
      }
    } finally {
      this.editingPost = false;
    }
  }

  async handleViewEditHistory(post) {
    await PostEditHistoryModal.open({
      post,
      dataLayer: this.dataLayer,
    });
  }

  async handleDeletePost(post) {
    if (
      !(await confirmModal(
        "If you remove this post, you won't be able to recover it.",
        {
          title: "Delete this post?",
          confirmButtonStyle: "danger",
          confirmButtonText: "Delete",
        },
      ))
    ) {
      return;
    }
    try {
      await this.dataLayer.mutations.deletePost(post);
      showToast("Post deleted");
    } catch (error) {
      console.error(error);
      showToast("Failed to delete post", { style: "error" });
    }
  }

  async handlePinPost(post, doPin) {
    if (doPin) {
      try {
        await this.dataLayer.mutations.pinPost(post);
        showToast("Post pinned to your profile", { style: "success" });
      } catch (error) {
        console.error(error);
        showToast("Failed to pin post", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.unpinPost(post);
        showToast("Post unpinned");
      } catch (error) {
        console.error(error);
        showToast("Failed to unpin post", { style: "error" });
      }
    }
  }

  async handleToggleQuoteDetachment(post, quotedPostUri, doDetach) {
    if (
      doDetach &&
      !(await confirmModal(
        "This will remove your post from this quote post for all users, and replace it with a placeholder.",
        {
          title: "Detach quote post?",
          confirmButtonText: "Detach",
        },
      ))
    ) {
      return;
    }
    try {
      await this.dataLayer.mutations.toggleQuoteDetachment(
        post,
        quotedPostUri,
        doDetach,
      );
      showToast(doDetach ? "Quote detached" : "Quote re-attached", {
        style: "success",
      });
    } catch (error) {
      if (error instanceof DetachedQuoteLimitError) {
        console.warn(error);
        showToast(
          `You can detach at most ${MAX_DETACHED_EMBEDDING_URIS} quotes from a post`,
          { style: "error" },
        );
        return;
      }
      console.error(error);
      showToast(
        doDetach ? "Failed to detach quote" : "Failed to re-attach quote",
        { style: "error" },
      );
    }
  }

  async handleToggleReplyHiddenForEveryone(post, doHide) {
    if (
      doHide &&
      !(await confirmModal(
        "This reply will be hidden for everyone in your thread, and you won't be notified of any further replies to it.",
        {
          title: "Hide reply for everyone?",
          confirmButtonText: "Hide",
        },
      ))
    ) {
      return;
    }
    try {
      await this.dataLayer.mutations.updateThreadgateHiddenReply(post, doHide);
      showToast(
        doHide ? "Reply hidden for everyone" : "Reply shown for everyone",
        { style: "success" },
      );
    } catch (error) {
      if (error instanceof HiddenReplyLimitError) {
        console.warn(error);
        showToast(
          `You can hide at most ${MAX_HIDDEN_REPLIES} replies in a thread`,
          { style: "error" },
        );
        return;
      }
      console.error(error);
      showToast(doHide ? "Failed to hide reply" : "Failed to show reply", {
        style: "error",
      });
    }
  }

  async handleHidePost(post) {
    if (
      !(await confirmModal("This post will be hidden from feeds and threads.", {
        title: "Hide this post?",
        confirmButtonText: "Hide",
      }))
    ) {
      return;
    }
    try {
      await this.dataLayer.mutations.hidePost(post);
      showToast("Post hidden");
    } catch (error) {
      console.error(error);
      showToast("Failed to hide post", { style: "error" });
    }
  }

  async handleMuteAuthor(profile, doMute) {
    if (doMute) {
      try {
        await this.dataLayer.mutations.muteProfile(profile);
        showToast("Account muted");
      } catch (error) {
        console.error(error);
        showToast("Failed to mute account", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.unmuteProfile(profile);
        showToast("Account unmuted");
      } catch (error) {
        console.error(error);
        showToast("Failed to unmute account", { style: "error" });
      }
    }
  }

  async handleMuteThread(post, doMute) {
    try {
      await this.dataLayer.mutations.setThreadMuted(post, doMute);
      showToast(
        doMute
          ? "You will no longer receive notifications for this thread"
          : "You will now receive notifications for this thread",
      );
    } catch (error) {
      console.error(error);
      showToast(doMute ? "Failed to mute thread" : "Failed to unmute thread", {
        style: "error",
      });
    }
  }

  async handleBlockAuthor(profile, doBlock) {
    if (doBlock) {
      const confirmed = await confirmModal(
        "Blocked accounts cannot reply in your threads, mention you, or otherwise interact with you.",
        {
          title: "Block Account?",
          confirmButtonText: "Block",
          confirmButtonStyle: "danger",
        },
      );
      if (!confirmed) return false;
      try {
        await this.dataLayer.mutations.blockProfile(profile);
        showToast("Account blocked");
        return true;
      } catch (error) {
        console.error(error);
        showToast("Failed to block account", { style: "error" });
        return false;
      }
    } else {
      try {
        await this.dataLayer.mutations.unblockProfile(profile);
        showToast("Account unblocked");
        return true;
      } catch (error) {
        console.error(error);
        showToast("Failed to unblock account", { style: "error" });
        return false;
      }
    }
  }

  handleShowLess(post, { feedAttribution }) {
    this.dataLayer.mutations.recordShowLess(post.uri, feedAttribution.feedUri);
    this.feedFeedbackService
      .sendRequestLess(feedAttribution, post.uri)
      .catch(noop);
  }

  handleShowMore(post, { feedAttribution }) {
    this.feedFeedbackService
      .sendRequestMore(feedAttribution, post.uri)
      .catch(noop);
    showToast("Feedback sent to feed operator");
  }

  async handleReply(post, { feedAttribution = null } = {}) {
    haptics.impactLight();
    const currentUser = this.dataLayer.derived.$currentUser.get();
    if (!currentUser) {
      console.warn("handleReply: No current user");
      return;
    }
    try {
      const result = await this.postComposerService.composePost({
        currentUser,
        replyTo: post,
      });
      // Restoring a draft can change or remove the original reply target.
      if (feedAttribution && result?.replyToUri === post.uri) {
        this.feedFeedbackService
          .sendReply(feedAttribution, post.uri)
          .catch(noop);
      }
    } catch (error) {
      console.error(error);
    }
  }

  async handleQuotePost(post, { feedAttribution = null } = {}) {
    haptics.impactMedium();
    const currentUser = this.dataLayer.derived.$currentUser.get();
    if (!currentUser) {
      console.warn("handleQuotePost: No current user");
      return;
    }
    try {
      const { posts } = await this.postComposerService.composePost({
        currentUser,
        quotedPost: post,
      });
      const keptQuote = posts.some(
        (sentPost) => sentPost.quotedRecord?.uri === post.uri,
      );
      if (feedAttribution && keptQuote) {
        this.feedFeedbackService
          .sendQuote(feedAttribution, post.uri)
          .catch(noop);
      }
    } catch (error) {
      console.error(error);
    }
  }

  async handleReport(post) {
    try {
      await this.reportService.openReportDialog({
        subject: post,
        subjectType: "post",
      });
    } catch (error) {
      console.error(error);
    }
  }

  async handleDownloadVideo(post) {
    const identityResolver = this.dataLayer.identityResolver;
    if (isIOS()) {
      VideoDownloadModal.open({
        isGif: getVideoFromPost(post).presentation === "gif",
        loadFile: ({ signal, onProgress }) =>
          fetchPostVideoFile(post, identityResolver, { signal, onProgress }),
      });
      return;
    }
    const { cid } = getVideoFromPost(post);
    if (this._videoDownloadsInFlight.has(cid)) {
      return;
    }
    this._videoDownloadsInFlight.add(cid);
    showToast("Downloading video…");
    try {
      const file = await fetchPostVideoFile(post, identityResolver, {
        signal: null,
        onProgress: null,
      });
      saveFileToDevice(file);
    } catch (error) {
      console.warn("Failed to download video", error);
      showToast("Couldn't download video", { style: "error" });
    } finally {
      this._videoDownloadsInFlight.delete(cid);
    }
  }
}
