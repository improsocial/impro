import {
  isInvalidSwapError,
  isRecordNotFoundError,
  isRetryableError,
} from "/js/api.js";
import {
  parseUri,
  buildUri,
  hasDisableEmbeddingRule,
  createNotFoundPost,
  createStatusView,
  createNestedThreadViewPost,
  addFeedItemToFeed,
  pinPostInFeed,
  unpinPostInFeed,
  valueForPinnedItem,
  buildCdnUrl,
  getReplyRootFromPost,
  insertReplyIntoThread,
  MAX_DETACHED_EMBEDDING_URIS,
  createDetachedQuote,
  createEmbedFromPost,
  replaceQuotedPost,
  MAX_HIDDEN_REPLIES,
  sanitizePronouns,
  isSameProfileLink,
  editSecondsLeft,
  isAccountOldEnoughToEdit,
  MAX_ALT_TEXT_LENGTH,
  MAX_POST_LANGUAGES,
  getEditableImages,
  applyEditableImageAlts,
  areSelfLabelsAdditive,
  buildSelfLabels,
  getSelfLabelValues,
} from "/js/dataHelpers.js";
import { POST_LANGUAGE_CODES } from "/js/languages.js";
import {
  addPostLanguagesToHistory,
  batch,
  getByteLength,
  graphemeCount,
  isNil,
  getCurrentTimestamp,
  truncateGraphemes,
  wait,
} from "/js/utils.js";
import {
  fetchAndCompressLinkCardImage,
  fetchLinkFavicon,
} from "/js/embedHelpers.js";
import { getFacetsFromText, moveFacetsToText } from "/js/facetHelpers.js";
import { PostCreator } from "/js/postCreator.js";
import { untrack } from "/js/signals.js";
import { generateTid } from "/js/atproto.js";

export class DetachedQuoteLimitError extends Error {
  constructor() {
    super(
      `Posts can have at most ${MAX_DETACHED_EMBEDDING_URIS} detached quotes`,
    );
    this.name = "DetachedQuoteLimitError";
  }
}

export class HiddenReplyLimitError extends Error {
  constructor() {
    super(`Threads can have at most ${MAX_HIDDEN_REPLIES} hidden replies`);
    this.name = "HiddenReplyLimitError";
  }
}

export class PostEditError extends Error {}
export class PostEditLockedError extends PostEditError {}

function sameStringList(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function buildEditedPostRecord(record, changes) {
  const normalized =
    typeof changes === "string" ? { text: changes } : changes || {};
  const nextText =
    typeof normalized.text === "string" ? normalized.text : record.text;

  if (!nextText.trim()) {
    throw new PostEditError("Enter post text.");
  }
  if (graphemeCount(nextText) > 300 || getByteLength(nextText) > 3000) {
    throw new PostEditError("Shorten the post before saving.");
  }

  let result = { ...record, text: nextText };
  let changed = nextText !== record.text;
  if (changed && record.facets?.length) {
    const movedFacets = moveFacetsToText(record.facets, record.text, nextText);
    if (!movedFacets) {
      throw new PostEditError(
        "Keep existing links, mentions and tags unchanged.",
      );
    }
    result.facets = movedFacets;
  }

  if (normalized.imageAlts !== undefined) {
    const editableImages = getEditableImages(record);
    if (
      !Array.isArray(normalized.imageAlts) ||
      normalized.imageAlts.length !== editableImages.length
    ) {
      throw new PostEditError("Image list changed. Refresh and try again.");
    }
    if (editableImages.length > 0) {
      const sanitizedAlts = normalized.imageAlts.map((alt) => {
        const trimmed = typeof alt === "string" ? alt.trim() : "";
        if (graphemeCount(trimmed) > MAX_ALT_TEXT_LENGTH) {
          throw new PostEditError(
            `Image alt text must be ${MAX_ALT_TEXT_LENGTH} characters or fewer.`,
          );
        }
        return trimmed;
      });
      const altsChanged = sanitizedAlts.some(
        (alt, index) => alt !== editableImages[index].alt,
      );
      if (altsChanged) {
        changed = true;
        result = applyEditableImageAlts(result, sanitizedAlts);
      }
    }
  }

  if (normalized.langs !== undefined) {
    if (!Array.isArray(normalized.langs)) {
      throw new PostEditError("Invalid post languages.");
    }
    const nextLangs = [...new Set(normalized.langs)];
    if (nextLangs.length > MAX_POST_LANGUAGES) {
      throw new PostEditError(`Select up to ${MAX_POST_LANGUAGES} languages.`);
    }
    for (const code of nextLangs) {
      if (!POST_LANGUAGE_CODES.has(code)) {
        throw new PostEditError("Invalid language code.");
      }
    }
    const currentLangs = Array.isArray(record.langs) ? record.langs : [];
    if (!sameStringList(currentLangs, nextLangs)) {
      changed = true;
      if (nextLangs.length > 0) {
        result = { ...result, langs: nextLangs };
      } else {
        const { langs: _removed, ...rest } = result;
        result = rest;
      }
    }
  }

  if (normalized.labelValues !== undefined) {
    if (!areSelfLabelsAdditive(record.labels, normalized.labelValues)) {
      throw new PostEditError("Existing content warnings cannot be removed.");
    }
    const existingLabels = getSelfLabelValues(record.labels);
    const mergedLabels = [
      ...new Set(
        Array.isArray(normalized.labelValues) ? normalized.labelValues : [],
      ),
    ];
    if (!sameStringList(existingLabels, mergedLabels)) {
      changed = true;
      const nextLabels = buildSelfLabels(mergedLabels);
      if (nextLabels) {
        result = { ...result, labels: nextLabels };
      }
    }
  }

  if (!changed) {
    throw new PostEditError("Make a change before saving.");
  }
  return result;
}

// Handles mutations to the data, making optimistic updates if needed.
export class Mutations {
  constructor(
    api,
    dataStore,
    sessionState,
    patchStore,
    preferencesProvider,
    labelerDefsProvider,
    identityResolver,
    draftMediaStore,
  ) {
    this.api = api;
    this.dataStore = dataStore;
    this.sessionState = sessionState;
    this.patchStore = patchStore;
    this.preferencesProvider = preferencesProvider;
    this.labelerDefsProvider = labelerDefsProvider;
    this.draftMediaStore = draftMediaStore;
    this.identityResolver = identityResolver;
    this.postCreator = new PostCreator(api, identityResolver);
  }

  async addLike(post) {
    // Optimistic update
    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "addLike",
    });
    try {
      let like;
      try {
        like = await this.api.createLikeRecord(post);
      } catch (error) {
        // Retry once on failure
        if (!isRetryableError(error)) throw error;
        like = await this.api.createLikeRecord(post);
      }
      const latestPost = this.dataStore.$posts.get(post.uri) ?? post;
      if (!latestPost.viewer?.like) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          viewer: { ...latestPost.viewer, like: like.uri },
          likeCount: latestPost.likeCount + 1,
        });
      }
      // If the "likes" feed is loaded, add the post to it.
      const currentUser = this.dataStore.$currentUser.get();
      if (currentUser) {
        const feedURI = `${currentUser.did}-likes`;
        const likedFeed = this.dataStore.$authorFeeds.get(feedURI);
        if (
          likedFeed &&
          !likedFeed.feed.some((feedItem) => feedItem.post?.uri === post.uri)
        ) {
          this.dataStore.$authorFeeds.set(feedURI, {
            feed: [{ post: post }, ...likedFeed.feed],
            cursor: likedFeed.cursor,
          });
        }
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async removeLike(post) {
    // Optimistic update
    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "removeLike",
    });
    try {
      await this.api.deleteLikeRecord(post);
      const latestPost = this.dataStore.$posts.get(post.uri) ?? post;
      if (latestPost.viewer?.like) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          viewer: { ...latestPost.viewer, like: null },
          likeCount: latestPost.likeCount - 1,
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async createRepost(post) {
    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "createRepost",
    });
    try {
      const repost = await this.api.createRepostRecord(post);
      const latestPost = this.dataStore.$posts.get(post.uri) ?? post;
      if (!latestPost.viewer?.repost) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          viewer: { ...latestPost.viewer, repost: repost.uri },
          repostCount: latestPost.repostCount + 1,
        });
      }
      // If the current user's author feed is loaded, add the repost to it.
      const currentUser = this.dataStore.$currentUser.get();
      if (currentUser) {
        const authorFeedURI = `${currentUser.did}-posts`;
        const authorFeed = this.dataStore.$authorFeeds.get(authorFeedURI);
        if (
          authorFeed &&
          !authorFeed.feed.some(
            (feedItem) =>
              feedItem.post?.uri === post.uri &&
              feedItem.reason?.$type === "app.bsky.feed.defs#reasonRepost" &&
              feedItem.reason?.by?.did === currentUser.did,
          )
        ) {
          const newFeedItem = {
            post: post,
            reason: {
              $type: "app.bsky.feed.defs#reasonRepost",
              by: currentUser,
              uri: repost.uri,
              cid: repost.cid,
              indexedAt: new Date().toISOString(),
            },
          };
          this.dataStore.$authorFeeds.set(authorFeedURI, {
            feed: addFeedItemToFeed(newFeedItem, authorFeed.feed),
            cursor: authorFeed.cursor,
          });
        }
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async deleteRepost(post) {
    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "deleteRepost",
    });
    try {
      await this.api.deleteRepostRecord(post);
      const latestPost = this.dataStore.$posts.get(post.uri) ?? post;
      if (latestPost.viewer?.repost) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          viewer: { ...latestPost.viewer, repost: null },
          repostCount: latestPost.repostCount - 1,
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async addBookmark(post) {
    // Optimistic update
    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "addBookmark",
    });
    try {
      await this.api.createBookmark(post);
      const latestPost = this.dataStore.$posts.get(post.uri) ?? post;
      if (!latestPost.viewer?.bookmarked) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          viewer: { ...latestPost.viewer, bookmarked: true },
          bookmarkCount: latestPost.bookmarkCount + 1,
        });
      }
      // If the bookmarks feed is loaded, add the post to it.
      const bookmarks = this.dataStore.$bookmarks.get();
      if (
        bookmarks &&
        !bookmarks.bookmarks.some((bookmark) => bookmark.item?.uri === post.uri)
      ) {
        this.dataStore.$bookmarks.set({
          bookmarks: [{ item: { ...post } }, ...bookmarks.bookmarks],
          cursor: bookmarks.cursor,
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async removeBookmark(post) {
    // Optimistic update
    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "removeBookmark",
    });
    try {
      await this.api.deleteBookmark(post);
      const latestPost = this.dataStore.$posts.get(post.uri) ?? post;
      if (latestPost.viewer?.bookmarked) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          viewer: { ...latestPost.viewer, bookmarked: false },
          bookmarkCount: latestPost.bookmarkCount - 1,
        });
      }
      // If the bookmarks feed is loaded, remove the post from it.
      const bookmarks = this.dataStore.$bookmarks.get();
      if (bookmarks) {
        this.dataStore.$bookmarks.set({
          bookmarks: bookmarks.bookmarks.filter(
            (bookmark) => bookmark.item?.uri !== post.uri,
          ),
          cursor: bookmarks.cursor,
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async followProfile(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "followProfile",
    });
    try {
      const follow = await this.api.createFollowRecord(profile);
      const latestProfile =
        this.dataStore.$profiles.get(profile.did) ?? profile;
      if (!latestProfile.viewer?.following) {
        this.dataStore.$profiles.set(profile.did, {
          ...latestProfile,
          viewer: { ...latestProfile.viewer, following: follow.uri },
        });
      }
      const detailed = this.dataStore.$detailedProfiles.get(profile.did);
      if (detailed && !detailed.viewer?.following) {
        this.dataStore.$detailedProfiles.set(profile.did, {
          ...detailed,
          followersCount: detailed.followersCount + 1,
          viewer: { ...detailed.viewer, following: follow.uri },
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async followAllStarterPackMembers(starterPack) {
    const currentUserDid = this.api.session.did;
    const listItems = await this.api.getAllListItems(starterPack.list.uri);
    const dids = listItems
      .map((item) => item.subject)
      .filter(
        (profile) =>
          profile.did !== currentUserDid &&
          !profile.viewer?.blocking &&
          !profile.viewer?.blockedBy &&
          !profile.viewer?.muted &&
          !profile.viewer?.mutedByList &&
          !profile.viewer?.following,
      )
      .map((profile) => profile.did);
    const writes = dids.map((did) => ({
      $type: "com.atproto.repo.applyWrites#create",
      collection: "app.bsky.graph.follow",
      rkey: generateTid(),
      value: {
        $type: "app.bsky.graph.follow",
        subject: did,
        createdAt: getCurrentTimestamp(),
        via: { uri: starterPack.uri, cid: starterPack.cid },
      },
    }));
    for (const chunk of batch(writes, 50)) {
      await this.api.applyWrites(chunk);
    }
    for (const write of writes) {
      const did = write.value.subject;
      const followUri = `at://${currentUserDid}/app.bsky.graph.follow/${write.rkey}`;
      const profile = this.dataStore.$profiles.get(did);
      if (profile && !profile.viewer?.following) {
        this.dataStore.$profiles.set(did, {
          ...profile,
          viewer: { ...profile.viewer, following: followUri },
        });
      }
      const detailed = this.dataStore.$detailedProfiles.get(did);
      if (detailed && !detailed.viewer?.following) {
        this.dataStore.$detailedProfiles.set(did, {
          ...detailed,
          followersCount: detailed.followersCount + 1,
          viewer: { ...detailed.viewer, following: followUri },
        });
      }
    }
    return dids.length;
  }

  async addProfileToList(profile, list) {
    const result = await this.api.createListItemRecord(list.uri, profile.did);
    this._patchListMembershipForActor(profile.did, list.uri, {
      uri: result.uri,
      subject: profile.did,
    });
    this._addToCachedListMembers(list.uri, profile, result.uri);
  }

  async removeProfileFromList(profile, list, membershipUri) {
    await this.api.deleteListItemRecord(membershipUri);
    this._patchListMembershipForActor(profile.did, list.uri, null);
    this._removeFromCachedListMembers(list.uri, profile);
  }

  async addProfileToStarterPack(profile, starterPack) {
    const listUri = starterPack.record.list;
    const result = await this.api.createListItemRecord(listUri, profile.did);
    this._patchStarterPackMembershipForActor(profile.did, starterPack.uri, {
      uri: result.uri,
      subject: profile.did,
    });
    this._addToCachedListMembers(listUri, profile, result.uri);
    this._adjustStarterPackListItemCount(starterPack, 1);
  }

  async removeProfileFromStarterPack(profile, starterPack, membershipUri) {
    const listUri = starterPack.record.list;
    await this.api.deleteListItemRecord(membershipUri);
    this._patchStarterPackMembershipForActor(
      profile.did,
      starterPack.uri,
      null,
    );
    this._removeFromCachedListMembers(listUri, profile);
    this._adjustStarterPackListItemCount(starterPack, -1);
  }

  _addToCachedListMembers(listUri, profile, listItemUri) {
    const cachedMembers = this.dataStore.$listMembers.get(listUri);
    if (
      cachedMembers &&
      !cachedMembers.items.some((item) => item.subject.did === profile.did)
    ) {
      this.dataStore.$listMembers.set(listUri, {
        ...cachedMembers,
        items: [{ uri: listItemUri, subject: profile }, ...cachedMembers.items],
      });
    }
  }

  _removeFromCachedListMembers(listUri, profile) {
    const cachedMembers = this.dataStore.$listMembers.get(listUri);
    if (cachedMembers) {
      this.dataStore.$listMembers.set(listUri, {
        ...cachedMembers,
        items: cachedMembers.items.filter(
          (item) => item.subject.did !== profile.did,
        ),
      });
    }
  }

  _adjustStarterPackListItemCount(starterPack, delta) {
    const adjust = (entry) => ({
      ...entry,
      listItemCount: Math.max(0, (entry.listItemCount ?? 0) + delta),
    });
    const cached = this.dataStore.$starterPacks.get(starterPack.uri);
    if (cached) {
      this.dataStore.$starterPacks.set(starterPack.uri, adjust(cached));
    }
    const creatorDid = starterPack.creator.did;
    const actorStarterPacks = this.dataStore.$actorStarterPacks.get(creatorDid);
    if (actorStarterPacks) {
      this.dataStore.$actorStarterPacks.set(creatorDid, {
        ...actorStarterPacks,
        starterPacks: actorStarterPacks.starterPacks.map((entry) =>
          entry.uri === starterPack.uri ? adjust(entry) : entry,
        ),
      });
    }
  }

  _patchListMembershipForActor(actorDid, listUri, listItem) {
    const existing = this.dataStore.$listsWithMembershipByActor.get(actorDid);
    if (!existing) return;
    this.dataStore.$listsWithMembershipByActor.set(actorDid, {
      ...existing,
      listsWithMembership: existing.listsWithMembership.map((entry) =>
        entry.list.uri === listUri
          ? { ...entry, listItem: listItem || undefined }
          : entry,
      ),
    });
  }

  _patchStarterPackMembershipForActor(actorDid, starterPackUri, listItem) {
    const existing =
      this.dataStore.$starterPacksWithMembershipByActor.get(actorDid);
    if (!existing) return;
    this.dataStore.$starterPacksWithMembershipByActor.set(actorDid, {
      ...existing,
      starterPacksWithMembership: existing.starterPacksWithMembership.map(
        (entry) =>
          entry.starterPack.uri === starterPackUri
            ? { ...entry, listItem: listItem || undefined }
            : entry,
      ),
    });
  }

  async unfollowProfile(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "unfollowProfile",
    });
    try {
      await this.api.deleteFollowRecord(profile);
      const latestProfile =
        this.dataStore.$profiles.get(profile.did) ?? profile;
      if (latestProfile.viewer?.following) {
        this.dataStore.$profiles.set(profile.did, {
          ...latestProfile,
          viewer: { ...latestProfile.viewer, following: null },
        });
      }
      const detailed = this.dataStore.$detailedProfiles.get(profile.did);
      if (detailed?.viewer?.following) {
        this.dataStore.$detailedProfiles.set(profile.did, {
          ...detailed,
          followersCount: detailed.followersCount - 1,
          viewer: { ...detailed.viewer, following: null },
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async sendShowLessInteraction(postURI, feedUri, feedContext, feedProxyUrl) {
    const showLessInteraction = {
      item: postURI,
      event: "app.bsky.feed.defs#requestLess",
      ...(feedContext != null ? { feedContext } : {}),
    };
    this.dataStore.$showLessInteractions.set(feedUri, [
      ...(this.dataStore.$showLessInteractions.get(feedUri) ?? []),
      showLessInteraction,
    ]);
    if (feedProxyUrl == null) {
      return;
    }
    try {
      await this.api.sendInteractions([showLessInteraction], feedProxyUrl);
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async sendShowMoreInteraction(postURI, feedUri, feedContext, feedProxyUrl) {
    const showMoreInteraction = {
      item: postURI,
      event: "app.bsky.feed.defs#requestMore",
      ...(feedContext != null ? { feedContext } : {}),
    };
    // Note, we don't really need to store this interaction because we don't use it in the UI (yet).
    // But, let's do it anyway for consistency.
    this.dataStore.$showMoreInteractions.set(feedUri, [
      ...(this.dataStore.$showMoreInteractions.get(feedUri) ?? []),
      showMoreInteraction,
    ]);
    if (feedProxyUrl == null) {
      return;
    }
    try {
      await this.api.sendInteractions([showMoreInteraction], feedProxyUrl);
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async pinFeed(feedUri) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "pinFeed",
      feedUri,
      entryType: "feed",
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.pinFeed(feedUri, "feed"),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
    this._addPinnedItem("feed", feedUri);
  }

  async pinList(listUri) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "pinFeed",
      feedUri: listUri,
      entryType: "list",
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.pinFeed(listUri, "list"),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
    this._addPinnedItem("list", listUri);
  }

  async unpinFeed(feedUri) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "unpinFeed",
      feedUri,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.unpinFeed(feedUri),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
    this._removePinnedItem(feedUri);
  }

  async unpinList(listUri) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "unpinFeed",
      feedUri: listUri,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.unpinFeed(listUri),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
    this._removePinnedItem(listUri);
  }

  _addPinnedItem(type, uri) {
    const pinnedItems = untrack(() => this.dataStore.$pinnedItems.get());
    if (!pinnedItems || pinnedItems.some((item) => item.data.uri === uri)) {
      return;
    }
    const data = untrack(() =>
      type === "list"
        ? this.dataStore.$lists.get(uri)
        : this.dataStore.$feedGenerators.get(uri),
    );
    if (!data) {
      return;
    }
    this.dataStore.setPinnedItems([...pinnedItems, { type, data }]);
  }

  _removePinnedItem(uri) {
    const pinnedItems = untrack(() => this.dataStore.$pinnedItems.get());
    if (!pinnedItems?.some((item) => item.data.uri === uri)) {
      return;
    }
    this.dataStore.setPinnedItems(
      pinnedItems.filter((item) => item.data.uri !== uri),
    );
  }

  async setPinnedItems(values) {
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.setPinnedItems(values),
      );
    } catch (error) {
      console.error(error);
      throw error;
    }

    // Update pinned items in memory
    const pinnedItems = untrack(() => this.dataStore.$pinnedItems.get());
    if (pinnedItems) {
      const byValue = new Map(
        pinnedItems.map((item) => [valueForPinnedItem(item), item]),
      );
      const next = values.map((value) => byValue.get(value)).filter(Boolean);
      this.dataStore.setPinnedItems(next);
    }
  }

  setSelectedFeedUri(feedUri) {
    this.sessionState.$selectedFeedUri.set(feedUri);
  }

  setTrendingHidden(hidden) {
    this.sessionState.$trendingHidden.set(hidden);
  }

  setSuggestedFeedsHidden(hidden) {
    this.sessionState.$suggestedFeedsHidden.set(hidden);
  }

  updatePostLanguageHistory(languages) {
    const history = untrack(() => this.sessionState.$postLanguageHistory.get());
    this.sessionState.$postLanguageHistory.set(
      addPostLanguagesToHistory(history, languages),
    );
  }

  async hidePost(post) {
    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "hidePost",
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.hidePost(post.uri),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      // clear patch
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async addRecentSearch(q, filters = {}) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.addRecentSearch(q, filters),
    );
  }

  async removeRecentSearch(q, filters) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "removeRecentSearch",
      q,
      filters,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.removeRecentSearch(q, filters),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
  }

  async setThreadView(view) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "setThreadView",
      view,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.setThreadView(view),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
  }

  async setVerificationBadgesHidden(hidden) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "setVerificationBadgesHidden",
      hidden,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.setVerificationBadgesHidden(hidden),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
  }

  async addRecentGif(gif) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.addRecentGif(gif),
    );
  }

  async addRecentSearchProfile(did) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.addRecentSearchProfile(did),
    );
  }

  async removeRecentSearchProfile(did) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "removeRecentSearchProfile",
      did,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.removeRecentSearchProfile(did),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
  }

  async removeRecentSearchProfiles(dids) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.removeRecentSearchProfiles(dids),
    );
  }

  async addMutedWord({ value, targets, actorTarget, expiresAt }) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.addMutedWord({
        value,
        targets,
        actorTarget,
        expiresAt,
      }),
    );
  }

  async removeMutedWord(wordId) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.removeMutedWord(wordId),
    );
  }

  async updateMutedWord(wordId, updatedFields) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.updateMutedWord(wordId, updatedFields),
    );
  }

  async updatePostInteractionSettings({
    threadgateAllowRules,
    postgateEmbeddingRules,
  }) {
    await this.preferencesProvider.updatePreferences((preferences) =>
      preferences.setPostInteractionSettings({
        threadgateAllowRules,
        postgateEmbeddingRules,
      }),
    );
  }

  async subscribeLabeler(profile, labelerInfo) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "subscribeLabeler",
      did: profile.did,
      labelerInfo,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.subscribeLabeler(profile.did),
      );
      await this.labelerDefsProvider.addLabelerDef(labelerInfo);
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
  }

  async likeLabeler(labelerInfo) {
    const did = labelerInfo.creator.did;
    const patchId = this.patchStore.addLabelerPatch(did, {
      type: "likeLabeler",
    });
    try {
      const like = await this.api.createLikeRecord(labelerInfo);
      const latest = this.dataStore.$labelerInfo.get(did) ?? labelerInfo;
      if (!latest.viewer?.like) {
        this.dataStore.$labelerInfo.set(did, {
          ...latest,
          viewer: { ...latest.viewer, like: like.uri },
          likeCount: (latest.likeCount ?? 0) + 1,
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeLabelerPatch(did, patchId);
    }
  }

  async unlikeLabeler(labelerInfo) {
    const did = labelerInfo.creator.did;
    const patchId = this.patchStore.addLabelerPatch(did, {
      type: "unlikeLabeler",
    });
    try {
      await this.api.deleteLikeRecord(labelerInfo);
      const latest = this.dataStore.$labelerInfo.get(did) ?? labelerInfo;
      if (latest.viewer?.like) {
        this.dataStore.$labelerInfo.set(did, {
          ...latest,
          viewer: { ...latest.viewer, like: null },
          likeCount: (latest.likeCount ?? 0) - 1,
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeLabelerPatch(did, patchId);
    }
  }

  async unsubscribeLabeler(profile) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "unsubscribeLabeler",
      did: profile.did,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.unsubscribeLabeler(profile.did),
      );
      await this.labelerDefsProvider.removeLabelerDef(profile.did);
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
  }

  async updateLabelerSetting({ labelerDid, label, visibility }) {
    const patchId = this.patchStore.addPreferencePatch({
      type: "setContentLabelPref",
      label,
      visibility,
      labelerDid,
    });
    try {
      await this.preferencesProvider.updatePreferences((preferences) =>
        preferences.setContentLabelPref({
          label,
          visibility,
          labelerDid,
        }),
      );
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removePreferencePatch(patchId);
    }
  }

  async muteProfile(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "muteProfile",
    });
    try {
      await this.api.muteActor(profile.did);
      this._updateStoredProfile(profile, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, muted: true, mutedOnlyReposts: false },
      }));
      const mutedProfiles = this.dataStore.$mutedProfiles.get();
      if (mutedProfiles) {
        const alreadyListed = mutedProfiles.mutes.some(
          (muted) => muted.did === profile.did,
        );
        if (!alreadyListed) {
          this.dataStore.$mutedProfiles.set({
            ...mutedProfiles,
            mutes: [profile, ...mutedProfiles.mutes],
          });
        }
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async unmuteProfile(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "unmuteProfile",
    });
    try {
      await this.api.unmuteActor(profile.did);
      this._updateStoredProfile(profile, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, muted: false, mutedOnlyReposts: false },
      }));
      const mutedProfiles = this.dataStore.$mutedProfiles.get();
      if (mutedProfiles) {
        this.dataStore.$mutedProfiles.set({
          ...mutedProfiles,
          mutes: mutedProfiles.mutes.filter(
            (muted) => muted.did !== profile.did,
          ),
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async muteProfileReposts(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "muteProfileReposts",
    });
    try {
      await this.api.muteActorReposts(profile.did);
      this._updateStoredProfile(profile, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, mutedOnlyReposts: true },
      }));
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async unmuteProfileReposts(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "unmuteProfileReposts",
    });
    try {
      await this.api.unmuteActor(profile.did);
      this._updateStoredProfile(profile, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, mutedOnlyReposts: false },
      }));
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async blockProfile(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "blockProfile",
    });
    try {
      const block = await this.api.blockActor(profile);
      this._updateStoredProfile(profile, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, blocking: block.uri },
      }));
      const blockedProfiles = this.dataStore.$blockedProfiles.get();
      if (blockedProfiles) {
        const alreadyListed = blockedProfiles.blocks.some(
          (blocked) => blocked.did === profile.did,
        );
        if (!alreadyListed) {
          this.dataStore.$blockedProfiles.set({
            ...blockedProfiles,
            blocks: [profile, ...blockedProfiles.blocks],
          });
        }
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async updatePostNotificationSubscription(profile, activitySubscription) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "updatePostNotificationSubscription",
      activitySubscription,
    });
    try {
      await this.api.putActivitySubscription(profile.did, activitySubscription);
      this._updateStoredProfile(profile, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, activitySubscription },
      }));
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async unblockProfile(profile) {
    const patchId = this.patchStore.addProfilePatch(profile.did, {
      type: "unblockProfile",
    });
    try {
      await this.api.unblockActor(profile);
      this._updateStoredProfile(profile, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, blocking: null },
      }));
      const blockedProfiles = this.dataStore.$blockedProfiles.get();
      if (blockedProfiles) {
        this.dataStore.$blockedProfiles.set({
          ...blockedProfiles,
          blocks: blockedProfiles.blocks.filter(
            (blocked) => blocked.did !== profile.did,
          ),
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeProfilePatch(profile.did, patchId);
    }
  }

  async muteModList(list) {
    try {
      await this.api.muteModList(list.uri);
      this.dataStore.$lists.set(list.uri, {
        ...list,
        viewer: { ...list.viewer, muted: true },
      });
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async unmuteModList(list) {
    try {
      await this.api.unmuteModList(list.uri);
      this.dataStore.$lists.set(list.uri, {
        ...list,
        viewer: { ...list.viewer, muted: false },
      });
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async blockModList(list) {
    try {
      const block = await this.api.blockModList(list.uri);
      this.dataStore.$lists.set(list.uri, {
        ...list,
        viewer: { ...list.viewer, blocked: block.uri },
      });
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async unblockModList(list) {
    const blockUri = list.viewer?.blocked;
    if (!blockUri) return;
    try {
      await this.api.unblockModList(blockUri);
      this.dataStore.$lists.set(list.uri, {
        ...list,
        viewer: { ...list.viewer, blocked: null },
      });
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async optOutOfReferenceList(list) {
    try {
      const created = await this.api.createReferenceListOptOutRecord(list.uri);
      await this._pollReferenceListOptOut(list.uri, true);
      this.dataStore.$referenceListOptOuts.set(list.uri, created.uri);
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async undoReferenceListOptOut(list) {
    const optOutUri = list.viewer?.referenceListOptOut;
    if (!optOutUri) return;
    try {
      try {
        await this.api.deleteReferenceListOptOutRecord(optOutUri);
      } catch (error) {
        if (!isRecordNotFoundError(error)) throw error;
      }
      await this._pollReferenceListOptOut(list.uri, false);
      this.dataStore.$referenceListOptOuts.set(list.uri, null);
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  // Check that opted out state has reached the appview
  async _pollReferenceListOptOut(listUri, expectOptedOut) {
    const maxTries = 5;
    for (let tries = 0; tries < maxTries; tries++) {
      try {
        const data = await this.api.getList(listUri, { limit: 1 });
        const isOptedOut = !!data.list?.viewer?.referenceListOptOut;
        if (isOptedOut === expectOptedOut) return true;
      } catch (error) {
        console.warn(error);
      }
      if (tries < maxTries - 1) {
        await wait(1000);
      }
    }
    return false;
  }

  async updateProfile(
    profile,
    {
      displayName,
      description,
      pronouns,
      avatarBlob,
      bannerBlob,
      removeAvatar,
      removeBanner,
      links,
      previousLinks,
    },
  ) {
    const [avatarRef, bannerRef] = await Promise.all([
      avatarBlob ? this.api.uploadBlob(avatarBlob) : null,
      bannerBlob ? this.api.uploadBlob(bannerBlob) : null,
    ]);
    const writtenLinks = links
      ? await this._writeProfileLinks(links, previousLinks)
      : null;
    const createdLinks =
      writtenLinks?.filter(
        (link) => !previousLinks.some((previous) => previous.uri === link.uri),
      ) ?? [];
    try {
      await this._putProfileRecord(writtenLinks, {
        displayName,
        description,
        pronouns,
        avatarRef,
        bannerRef,
        removeAvatar,
        removeBanner,
      });
    } catch (error) {
      await this._deleteProfileLinkRecords(createdLinks);
      throw error;
    }

    if (writtenLinks) {
      const keptUris = new Set(writtenLinks.map((link) => link.uri));
      await this._deleteProfileLinkRecords(
        previousLinks.filter((link) => link.uri && !keptUris.has(link.uri)),
      );
    }

    const sanitizedPronouns =
      pronouns !== undefined ? sanitizePronouns(pronouns) : undefined;
    const patch = { displayName, description };
    if (writtenLinks) {
      const labelsByRecord = new Map(
        (profile.links ?? []).map((linkView) => [
          `${linkView.uri} ${linkView.cid}`,
          linkView.labels,
        ]),
      );
      patch.links = writtenLinks.map((link) => {
        const labels = labelsByRecord.get(`${link.uri} ${link.cid}`);
        return {
          uri: link.uri,
          cid: link.cid,
          url: link.url,
          ...(link.title && { title: link.title }),
          ...(link.icon && {
            icon: buildCdnUrl(
              "avatar_thumbnail",
              profile.did,
              link.icon.ref.$link,
              "png",
            ),
          }),
          ...(labels && { labels }),
        };
      });
    }

    if (sanitizedPronouns !== undefined) {
      patch.pronouns = sanitizedPronouns || null;
    }
    if (avatarRef) {
      patch.avatar = buildCdnUrl("avatar", profile.did, avatarRef.ref.$link);
    } else if (removeAvatar) {
      patch.avatar = "";
    }
    if (bannerRef) {
      patch.banner = buildCdnUrl("banner", profile.did, bannerRef.ref.$link);
    } else if (removeBanner) {
      patch.banner = "";
    }

    this._updateCurrentUserProfile((existing) => ({ ...existing, ...patch }));
  }

  async _putProfileRecord(
    writtenLinks,
    {
      displayName,
      description,
      pronouns,
      avatarRef,
      bannerRef,
      removeAvatar,
      removeBanner,
    },
  ) {
    let existingRecord = {};
    let swapCid = null;
    try {
      const recordData = await this.api.getProfileRecord();
      existingRecord = recordData.value || {};
      swapCid = recordData.cid;
    } catch (error) {
      if (error.status === 400) {
        // No existing record is ok
      } else {
        throw error;
      }
    }

    const updatedRecord = { ...existingRecord };
    if (displayName !== undefined) {
      updatedRecord.displayName = displayName;
    }
    if (description !== undefined) {
      updatedRecord.description = description;
      delete updatedRecord.descriptionFacets;
    }
    const sanitizedPronouns =
      pronouns !== undefined ? sanitizePronouns(pronouns) : undefined;
    if (sanitizedPronouns) {
      updatedRecord.pronouns = sanitizedPronouns;
    } else if (sanitizedPronouns !== undefined) {
      delete updatedRecord.pronouns;
    }
    if (avatarRef) {
      updatedRecord.avatar = avatarRef;
    } else if (removeAvatar) {
      delete updatedRecord.avatar;
    }
    if (bannerRef) {
      updatedRecord.banner = bannerRef;
    } else if (removeBanner) {
      delete updatedRecord.banner;
    }

    if (writtenLinks?.length) {
      updatedRecord.links = writtenLinks.map(({ uri, cid }) => ({ uri, cid }));
    } else if (writtenLinks) {
      delete updatedRecord.links;
    }

    await this.api.putProfileRecord(updatedRecord, swapCid);
  }

  async _writeProfileLinks(links, previousLinks) {
    const previousByUri = new Map(
      previousLinks.filter((link) => link.uri).map((link) => [link.uri, link]),
    );
    const results = await Promise.allSettled(
      links.map(async (link) => {
        const previous = link.uri ? previousByUri.get(link.uri) : null;
        if (previous && isSameProfileLink(previous, link)) {
          return previous;
        }
        const uploadedIcon = await this._uploadProfileLinkIcon(link.url);
        const icon =
          uploadedIcon ?? (previous?.url === link.url ? previous.icon : null);
        const res = await this.api.createProfileLinkRecord({
          url: link.url,
          ...(link.title && { title: link.title }),
          ...(icon && { icon }),
          createdAt: getCurrentTimestamp(),
        });
        return { ...link, icon, uri: res.uri, cid: res.cid };
      }),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure) {
      await this._deleteProfileLinkRecords(
        results
          .filter((result) => result.status === "fulfilled")
          .map((result) => result.value)
          .filter((link) => !previousByUri.has(link.uri)),
      );
      throw failure.reason;
    }
    return results.map((result) => result.value);
  }

  async _uploadProfileLinkIcon(url) {
    const favicon = await fetchLinkFavicon(url);
    if (!favicon) return null;
    try {
      return await this.api.uploadBlob(favicon);
    } catch (error) {
      console.warn("Failed to upload profile link icon", error);
      return null;
    }
  }

  async _deleteProfileLinkRecords(links) {
    try {
      await Promise.all(
        links.map((link) =>
          this.api.deleteProfileLinkRecord(parseUri(link.uri).rkey),
        ),
      );
    } catch (error) {
      console.warn("Failed to delete profile link records", error);
    }
  }

  async setLiveStatus({
    linkMeta,
    durationMinutes,
    createdAt: passedCreatedAt = null,
  }) {
    const currentUser = untrack(() => this.dataStore.$currentUser.get());
    if (!currentUser) throw new Error("No current user");
    const createdAt = passedCreatedAt ?? getCurrentTimestamp();

    // Upload thumbnail (best-effort — failure here doesn't block the publish)
    let thumbBlob = null;
    if (linkMeta.image) {
      try {
        const compressed = await fetchAndCompressLinkCardImage(linkMeta.image);
        const uploaded = await this.api.uploadBlob(compressed.blob);
        thumbBlob = {
          $type: "blob",
          mimeType: uploaded.mimeType,
          ref: { $link: uploaded.ref.$link },
          size: uploaded.size,
        };
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        console.warn("Error uploading live status thumb", error);
      }
    }

    const record = {
      $type: "app.bsky.actor.status",
      status: "app.bsky.actor.status#live",
      createdAt,
      durationMinutes,
      embed: {
        $type: "app.bsky.embed.external",
        external: {
          $type: "app.bsky.embed.external#external",
          uri: linkMeta.url,
          title: linkMeta.title,
          description: linkMeta.description,
          ...(thumbBlob ? { thumb: thumbBlob } : {}),
        },
      },
    };

    let attempts = 0;
    let putResult;
    while (true) {
      let priorCid = null;
      try {
        const prior = await this.api.getStatusRecord();
        priorCid = prior.cid ?? null;
      } catch (error) {
        if (!isRecordNotFoundError(error)) throw error;
      }
      try {
        putResult = await this.api.putStatusRecord(record, priorCid);
        break;
      } catch (error) {
        if (
          isInvalidSwapError(error) &&
          attempts < 5 // retry up to 5 times
        ) {
          attempts += 1;
          continue;
        }
        throw error;
      }
    }
    const statusView = createStatusView({
      did: currentUser.did,
      cid: putResult?.cid ?? null,
      record,
    });
    this.dataStore.$profileStatuses.set(currentUser.did, statusView);
  }

  async clearLiveStatus() {
    const currentUser = untrack(() => this.dataStore.$currentUser.get());
    if (!currentUser) throw new Error("No current user");
    try {
      await this.api.deleteStatusRecord();
    } catch (error) {
      if (!isRecordNotFoundError(error)) throw error;
    }
    this.dataStore.$profileStatuses.set(currentUser.did, null);
  }

  async createList({ purpose, name, description, avatarBlob }) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const avatarRef = avatarBlob ? await this.api.uploadBlob(avatarBlob) : null;
    const resolvedDescription =
      await this._buildDescriptionWithFacets(description);
    const record = {
      purpose,
      name,
      createdAt: getCurrentTimestamp(),
    };
    this._applyDescriptionToRecord(record, resolvedDescription);
    if (avatarRef) record.avatar = avatarRef;

    const res = await this.api.createListRecord(record);

    const creator = {
      did: currentUser.did,
      handle: currentUser.handle,
      displayName: currentUser.displayName,
      avatar: currentUser.avatar,
    };
    const listView = {
      $type: "app.bsky.graph.defs#listView",
      uri: res.uri,
      cid: res.cid,
      name,
      purpose,
      description: resolvedDescription.description ?? "",
      descriptionFacets: resolvedDescription.descriptionFacets ?? [],
      avatar: avatarRef?.ref?.$link
        ? buildCdnUrl("avatar", creator.did, avatarRef.ref.$link)
        : undefined,
      creator,
      indexedAt: record.createdAt,
      listItemCount: 0,
      viewer: {},
    };
    this.dataStore.$lists.set(res.uri, listView);
    const actorLists = untrack(() =>
      this.dataStore.$actorLists.get(creator.did),
    );
    if (actorLists) {
      this.dataStore.$actorLists.set(creator.did, {
        ...actorLists,
        lists: [listView, ...actorLists.lists],
      });
    }
    return listView;
  }

  async updateList(list, { name, description, avatarBlob, removeAvatar }) {
    const rkey = list.uri.split("/").pop();
    const avatarRef = avatarBlob ? await this.api.uploadBlob(avatarBlob) : null;

    const resolvedDescription =
      description !== undefined
        ? await this._buildDescriptionWithFacets(description)
        : null;

    const recordData = await this.api.getListRecord(rkey);
    const existingRecord = recordData.value || {};
    const swapCid = recordData.cid;

    const updatedRecord = { ...existingRecord };
    if (name !== undefined) {
      updatedRecord.name = name;
    }
    if (resolvedDescription) {
      delete updatedRecord.description;
      delete updatedRecord.descriptionFacets;
      this._applyDescriptionToRecord(updatedRecord, resolvedDescription);
    }
    if (avatarRef) {
      updatedRecord.avatar = avatarRef;
    } else if (removeAvatar) {
      delete updatedRecord.avatar;
    }

    await this.api.putListRecord(rkey, updatedRecord, swapCid);

    // Update in memory
    const current = this.dataStore.$lists.get(list.uri) ?? list;
    const patched = { ...current };
    if (name !== undefined) patched.name = name;
    if (resolvedDescription) {
      patched.description = resolvedDescription.description ?? "";
      patched.descriptionFacets = resolvedDescription.descriptionFacets ?? [];
    }
    if (avatarRef?.ref?.$link && list.creator?.did) {
      patched.avatar = buildCdnUrl(
        "avatar",
        list.creator.did,
        avatarRef.ref.$link,
      );
    } else if (removeAvatar) {
      patched.avatar = "";
    }
    this.dataStore.$lists.set(list.uri, patched);
  }

  // Scans the current user's listitem records on the PDS for the ones
  // belonging to the given list. Returns [{ rkey, subjectDid }].
  async _findListItemRecords(listUri) {
    const records = [];
    let cursor = "";
    const MAX_PAGES = 100;
    let hitCap = true;
    for (let i = 0; i < MAX_PAGES; i++) {
      const res = await this.api.getListItems({ cursor, limit: 100 });
      for (const record of res.records) {
        if (record.value?.list === listUri) {
          records.push({
            rkey: parseUri(record.uri).rkey,
            subjectDid: record.value.subject,
          });
        }
      }
      cursor = res.cursor;
      if (!cursor) {
        hitCap = false;
        break;
      }
    }
    if (hitCap) {
      console.warn(
        `_findListItemRecords: stopped scanning listitems after ${MAX_PAGES} pages`,
      );
    }
    return records;
  }

  async deleteList(list) {
    const { rkey } = parseUri(list.uri);
    const listItemRecords = await this._findListItemRecords(list.uri);
    const writes = [
      ...listItemRecords.map((item) => ({
        $type: "com.atproto.repo.applyWrites#delete",
        collection: "app.bsky.graph.listitem",
        rkey: item.rkey,
      })),
      {
        $type: "com.atproto.repo.applyWrites#delete",
        collection: "app.bsky.graph.list",
        rkey,
      },
    ];
    for (const chunk of batch(writes, 10)) {
      await this.api.applyWrites(chunk);
    }
    this.dataStore.$lists.set(list.uri, null);
    this.dataStore.$listMembers.set(list.uri, null);
    if (list.creator?.did) {
      const actorLists = this.dataStore.$actorLists.get(list.creator.did);
      if (actorLists) {
        this.dataStore.$actorLists.set(list.creator.did, {
          ...actorLists,
          lists: actorLists.lists.filter((entry) => entry.uri !== list.uri),
        });
      }
    }
    for (const [
      actorDid,
      entry,
    ] of this.dataStore.$listsWithMembershipByActor.entries()) {
      if (!entry?.listsWithMembership) continue;
      const filtered = entry.listsWithMembership.filter(
        (item) => item.list.uri !== list.uri,
      );
      if (filtered.length !== entry.listsWithMembership.length) {
        this.dataStore.$listsWithMembershipByActor.set(actorDid, {
          ...entry,
          listsWithMembership: filtered,
        });
      }
    }
    this._removePinnedItem(list.uri);
    const preferences = await this.preferencesProvider.requirePreferences();
    if (preferences.isFeedPinned(list.uri)) {
      try {
        await this.preferencesProvider.updatePreferences((freshPreferences) =>
          freshPreferences.isFeedPinned(list.uri)
            ? freshPreferences.unpinFeed(list.uri)
            : freshPreferences,
        );
      } catch (error) {
        console.error(error);
      }
    }
  }

  async _buildDescriptionWithFacets(description) {
    const trimmed = (description ?? "").trim();
    if (!trimmed) return { description: null, descriptionFacets: null };
    const facets = await getFacetsFromText(trimmed, this.identityResolver);
    return {
      description: trimmed,
      descriptionFacets: facets.length > 0 ? facets : null,
    };
  }

  _applyDescriptionToRecord(record, { description, descriptionFacets }) {
    if (!description) return;
    record.description = description;
    if (descriptionFacets) record.descriptionFacets = descriptionFacets;
  }

  _buildStarterPackName(name, currentUser) {
    const trimmed = (name ?? "").trim();
    if (trimmed) return trimmed;
    const fallback = `${currentUser.displayName || currentUser.handle}'s Starter Pack`;
    return truncateGraphemes(fallback, 50);
  }

  _listItemCreateWrite({ listUri, did }) {
    return {
      $type: "com.atproto.repo.applyWrites#create",
      collection: "app.bsky.graph.listitem",
      rkey: generateTid(),
      value: {
        $type: "app.bsky.graph.listitem",
        subject: did,
        list: listUri,
        createdAt: getCurrentTimestamp(),
      },
    };
  }

  _listItemUri(rkey) {
    return `at://${this.api.session.did}/app.bsky.graph.listitem/${rkey}`;
  }

  async createStarterPack({ name, description, profiles, feeds }) {
    const currentUser = untrack(() => this.dataStore.$currentUser.get());
    if (!currentUser) throw new Error("No current user");
    const resolvedName = this._buildStarterPackName(name, currentUser);
    const resolvedDescription =
      await this._buildDescriptionWithFacets(description);
    const createdAt = getCurrentTimestamp();
    const did = currentUser.did;

    const listRkey = generateTid();
    const listUri = `at://${did}/app.bsky.graph.list/${listRkey}`;
    const listRecord = {
      $type: "app.bsky.graph.list",
      purpose: "app.bsky.graph.defs#referencelist",
      name: resolvedName,
      createdAt,
    };
    this._applyDescriptionToRecord(listRecord, resolvedDescription);

    const listItemWrites = profiles.map((profile) =>
      this._listItemCreateWrite({ listUri, did: profile.did }),
    );

    const packRkey = generateTid();
    const packUri = `at://${did}/app.bsky.graph.starterpack/${packRkey}`;
    const packRecord = {
      $type: "app.bsky.graph.starterpack",
      name: resolvedName,
      list: listUri,
      createdAt,
    };
    this._applyDescriptionToRecord(packRecord, resolvedDescription);
    if (feeds.length > 0) {
      packRecord.feeds = feeds.map((feed) => ({ uri: feed.uri }));
    }

    const writes = [
      {
        $type: "com.atproto.repo.applyWrites#create",
        collection: "app.bsky.graph.list",
        rkey: listRkey,
        value: listRecord,
      },
      ...listItemWrites,
      {
        $type: "com.atproto.repo.applyWrites#create",
        collection: "app.bsky.graph.starterpack",
        rkey: packRkey,
        value: packRecord,
      },
    ];
    const res = await this.api.applyWrites(writes);
    const results = res?.results ?? [];
    const listCid = results[0]?.cid ?? null;
    const packCid = results[writes.length - 1]?.cid ?? null;

    const creator = {
      did: currentUser.did,
      handle: currentUser.handle,
      displayName: currentUser.displayName,
      avatar: currentUser.avatar,
    };
    const listView = {
      $type: "app.bsky.graph.defs#listViewBasic",
      uri: listUri,
      cid: listCid,
      name: resolvedName,
      purpose: "app.bsky.graph.defs#referencelist",
      listItemCount: profiles.length,
      indexedAt: createdAt,
      viewer: {},
    };
    const items = listItemWrites.map((write, i) => ({
      uri: this._listItemUri(write.rkey),
      subject: profiles[i],
    }));
    const starterPackView = {
      $type: "app.bsky.graph.defs#starterPackView",
      uri: packUri,
      cid: packCid,
      record: packRecord,
      creator,
      list: listView,
      listItemsSample: items.slice(0, 12),
      feeds,
      joinedWeekCount: 0,
      joinedAllTimeCount: 0,
      indexedAt: createdAt,
    };

    this.dataStore.$starterPacks.set(packUri, starterPackView);
    this.dataStore.$starterPackUrisByList.set(listUri, packUri);
    this.dataStore.$listMembers.set(listUri, { items, cursor: null });
    const actorStarterPacks = untrack(() =>
      this.dataStore.$actorStarterPacks.get(did),
    );
    if (actorStarterPacks) {
      this.dataStore.$actorStarterPacks.set(did, {
        ...actorStarterPacks,
        starterPacks: [starterPackView, ...actorStarterPacks.starterPacks],
      });
    }
    this._updateCurrentUserProfile((profile) =>
      profile.associated
        ? {
            ...profile,
            associated: {
              ...profile.associated,
              starterPacks: (profile.associated.starterPacks ?? 0) + 1,
              lists: (profile.associated.lists ?? 0) + 1,
            },
          }
        : profile,
    );
    return starterPackView;
  }

  async updateStarterPack(starterPack, { name, description, profiles, feeds }) {
    const currentUser = untrack(() => this.dataStore.$currentUser.get());
    if (!currentUser) throw new Error("No current user");
    if (starterPack.creator.did !== currentUser.did) {
      throw new Error("Cannot edit a starter pack owned by another account");
    }
    const listUri = starterPack.list?.uri;
    if (!listUri) throw new Error("Starter pack has no list");
    const existingMembers = untrack(() =>
      this.dataStore.$listMembers.get(listUri),
    );
    const optedOutItems = (existingMembers?.items ?? []).filter(
      (item) => item.subjectOptedOut,
    );
    const optedOutDids = new Set(optedOutItems.map((item) => item.subject.did));

    const resolvedName = this._buildStarterPackName(name, currentUser);
    const resolvedDescription =
      await this._buildDescriptionWithFacets(description);

    const selectedDids = new Set(profiles.map((profile) => profile.did));
    const existingRecords = await this._findListItemRecords(listUri);
    const rkeysByDid = new Map();
    for (const record of existingRecords) {
      const rkeys = rkeysByDid.get(record.subjectDid) ?? [];
      rkeys.push(record.rkey);
      rkeysByDid.set(record.subjectDid, rkeys);
    }

    const deleteWrites = [];
    for (const [did, rkeys] of rkeysByDid) {
      const keep =
        selectedDids.has(did) ||
        did === currentUser.did ||
        optedOutDids.has(did);
      const surplus = keep ? rkeys.slice(1) : rkeys;
      for (const rkey of surplus) {
        deleteWrites.push({
          $type: "com.atproto.repo.applyWrites#delete",
          collection: "app.bsky.graph.listitem",
          rkey,
        });
      }
    }
    const createWrites = profiles
      .filter((profile) => !rkeysByDid.has(profile.did))
      .map((profile) =>
        this._listItemCreateWrite({ listUri, did: profile.did }),
      );

    for (const chunk of batch(deleteWrites, 50)) {
      await this.api.applyWrites(chunk);
    }
    for (const chunk of batch(createWrites, 50)) {
      await this.api.applyWrites(chunk);
    }

    const listRkey = parseUri(listUri).rkey;
    const listRecordData = await this.api.getListRecord(listRkey);
    const listRecord = { ...listRecordData.value, name: resolvedName };
    delete listRecord.description;
    delete listRecord.descriptionFacets;
    this._applyDescriptionToRecord(listRecord, resolvedDescription);
    await this.api.putListRecord(listRkey, listRecord, listRecordData.cid);

    const packRkey = parseUri(starterPack.uri).rkey;
    const packRecordData = await this.api.getStarterPackRecord(packRkey);
    const packRecord = {
      ...packRecordData.value,
      name: resolvedName,
      updatedAt: getCurrentTimestamp(),
    };
    delete packRecord.description;
    delete packRecord.descriptionFacets;
    delete packRecord.feeds;
    this._applyDescriptionToRecord(packRecord, resolvedDescription);
    if (feeds.length > 0) {
      packRecord.feeds = feeds.map((feed) => ({ uri: feed.uri }));
    }
    const putRes = await this.api.putStarterPackRecord(
      packRkey,
      packRecord,
      packRecordData.cid,
    );

    const createdRkeyByDid = new Map(
      createWrites.map((write) => [write.value.subject, write.rkey]),
    );
    const items = [
      ...profiles.map((profile) => ({
        uri: this._listItemUri(
          rkeysByDid.get(profile.did)?.[0] ?? createdRkeyByDid.get(profile.did),
        ),
        subject: profile,
      })),
      ...optedOutItems,
    ];
    const current =
      untrack(() => this.dataStore.$starterPacks.get(starterPack.uri)) ??
      starterPack;
    const patchedList = {
      ...current.list,
      name: resolvedName,
      listItemCount: items.length,
    };
    this.dataStore.$starterPacks.set(starterPack.uri, {
      ...current,
      cid: putRes?.cid ?? current.cid,
      record: packRecord,
      list: patchedList,
      listItemsSample: items.slice(0, 12),
      feeds,
    });
    this.dataStore.$listMembers.set(listUri, { items, cursor: null });
    const list = untrack(() => this.dataStore.$lists.get(listUri));
    if (list) {
      this.dataStore.$lists.set(listUri, {
        ...list,
        name: resolvedName,
        description: resolvedDescription.description ?? "",
        descriptionFacets: resolvedDescription.descriptionFacets ?? [],
        listItemCount: items.length,
      });
    }
    const actorStarterPacks = untrack(() =>
      this.dataStore.$actorStarterPacks.get(currentUser.did),
    );
    if (actorStarterPacks) {
      this.dataStore.$actorStarterPacks.set(currentUser.did, {
        ...actorStarterPacks,
        starterPacks: actorStarterPacks.starterPacks.map((entry) =>
          entry.uri === starterPack.uri
            ? { ...entry, record: packRecord, listItemCount: items.length }
            : entry,
        ),
      });
    }
  }

  async deleteStarterPack(starterPack) {
    const { rkey } = parseUri(starterPack.uri);
    const listUri = starterPack.list?.uri ?? null;
    const writes = [];
    if (listUri) {
      const listItemRecords = await this._findListItemRecords(listUri);
      writes.push(
        ...listItemRecords.map((item) => ({
          $type: "com.atproto.repo.applyWrites#delete",
          collection: "app.bsky.graph.listitem",
          rkey: item.rkey,
        })),
        {
          $type: "com.atproto.repo.applyWrites#delete",
          collection: "app.bsky.graph.list",
          rkey: parseUri(listUri).rkey,
        },
      );
    }
    writes.push({
      $type: "com.atproto.repo.applyWrites#delete",
      collection: "app.bsky.graph.starterpack",
      rkey,
    });
    for (const chunk of batch(writes, 50)) {
      await this.api.applyWrites(chunk);
    }

    this.dataStore.$starterPacks.set(starterPack.uri, null);
    if (listUri) {
      this.dataStore.$starterPackUrisByList.set(listUri, null);
      this.dataStore.$lists.set(listUri, null);
      this.dataStore.$listMembers.set(listUri, null);
    }
    const creatorDid = starterPack.creator?.did ?? null;
    if (creatorDid) {
      const actorStarterPacks = untrack(() =>
        this.dataStore.$actorStarterPacks.get(creatorDid),
      );
      if (actorStarterPacks) {
        this.dataStore.$actorStarterPacks.set(creatorDid, {
          ...actorStarterPacks,
          starterPacks: actorStarterPacks.starterPacks.filter(
            (entry) => entry.uri !== starterPack.uri,
          ),
        });
      }
      if (listUri) {
        const actorLists = untrack(() =>
          this.dataStore.$actorLists.get(creatorDid),
        );
        if (actorLists) {
          this.dataStore.$actorLists.set(creatorDid, {
            ...actorLists,
            lists: actorLists.lists.filter((entry) => entry.uri !== listUri),
          });
        }
      }
    }
    const searchResults = untrack(() =>
      this.dataStore.$starterPackSearchResults.get(),
    );
    if (searchResults) {
      this.dataStore.$starterPackSearchResults.set({
        ...searchResults,
        starterPacks: searchResults.starterPacks.filter(
          (entry) => entry.uri !== starterPack.uri,
        ),
      });
    }
    const listDelta = listUri ? 1 : 0;
    this._updateCurrentUserProfile((profile) =>
      profile.associated
        ? {
            ...profile,
            associated: {
              ...profile.associated,
              starterPacks: Math.max(
                0,
                (profile.associated.starterPacks ?? 0) - 1,
              ),
              lists: Math.max(0, (profile.associated.lists ?? 0) - listDelta),
            },
          }
        : profile,
    );
  }

  // A profile lives in $profiles and, once opened, $detailedProfiles; the
  // current user's is also mirrored in $currentUser. Apply a change to each
  _updateStoredProfile(profile, update) {
    const { did } = profile;
    const stored = untrack(() => this.dataStore.$profiles.get(did)) ?? profile;
    this.dataStore.$profiles.set(did, update(stored));
    const detailed = untrack(() => this.dataStore.$detailedProfiles.get(did));
    if (detailed) {
      this.dataStore.$detailedProfiles.set(did, update(detailed));
    }
    const currentUser = untrack(() => this.dataStore.$currentUser.get());
    if (currentUser?.did === did) {
      this.dataStore.$currentUser.set(update(currentUser));
    }
  }

  _updateCurrentUserProfile(update) {
    const currentUser = untrack(() => this.dataStore.$currentUser.get());
    if (!currentUser) return;
    this._updateStoredProfile(currentUser, update);
  }

  async pinPost(post) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const authorFeedURI = `${currentUser.did}-posts`;
    const pinnedRef = { uri: post.uri, cid: post.cid };

    // Optimistic update via patches on currentUser and author feed
    const userPatchId = this.patchStore.addCurrentUserPatch({
      type: "setPinnedPost",
      pinnedPost: pinnedRef,
    });
    const feedPatchId = this.patchStore.addAuthorFeedPatch(authorFeedURI, {
      type: "pinPost",
      post,
    });

    try {
      const recordData = await this.api.getProfileRecord();
      const existingRecord = recordData.value || {};
      const swapCid = recordData.cid;
      await this.api.putProfileRecord(
        { ...existingRecord, pinnedPost: pinnedRef },
        swapCid,
      );
      // Commit to dataStore
      this._updateCurrentUserProfile((user) => ({
        ...user,
        pinnedPost: pinnedRef,
      }));
      const existingFeed = this.dataStore.$authorFeeds.get(authorFeedURI);
      if (existingFeed) {
        this.dataStore.$authorFeeds.set(authorFeedURI, {
          feed: pinPostInFeed(existingFeed.feed, post),
          cursor: existingFeed.cursor,
        });
      }
    } finally {
      this.patchStore.removeCurrentUserPatch(userPatchId);
      this.patchStore.removeAuthorFeedPatch(authorFeedURI, feedPatchId);
    }
  }

  async unpinPost(post) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    if (currentUser.pinnedPost?.uri !== post.uri) {
      // Already unpinned (or a different post is pinned); nothing to do.
      return;
    }
    const authorFeedURI = `${currentUser.did}-posts`;

    const userPatchId = this.patchStore.addCurrentUserPatch({
      type: "clearPinnedPost",
    });
    const feedPatchId = this.patchStore.addAuthorFeedPatch(authorFeedURI, {
      type: "unpinPost",
      post,
    });

    try {
      const recordData = await this.api.getProfileRecord();
      const existingRecord = recordData.value || {};
      const swapCid = recordData.cid;
      const { pinnedPost: _, ...updatedRecord } = existingRecord;
      await this.api.putProfileRecord(updatedRecord, swapCid);
      // Commit to dataStore
      this._updateCurrentUserProfile(({ pinnedPost: _, ...rest }) => rest);
      const existingFeed = this.dataStore.$authorFeeds.get(authorFeedURI);
      if (existingFeed) {
        this.dataStore.$authorFeeds.set(authorFeedURI, {
          feed: unpinPostInFeed(existingFeed.feed, post),
          cursor: existingFeed.cursor,
        });
      }
    } finally {
      this.patchStore.removeCurrentUserPatch(userPatchId);
      this.patchStore.removeAuthorFeedPatch(authorFeedURI, feedPatchId);
    }
  }

  async updatePostgateEmbeddingRules(post, embeddingRules) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const { repo, rkey } = parseUri(post.uri);
    if (currentUser.did !== repo) {
      throw new Error("Only the post author can edit the postgate");
    }
    const embeddingDisabled = hasDisableEmbeddingRule(embeddingRules);
    const hasEmbeddingRules = embeddingRules?.length > 0;

    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "setEmbeddingDisabled",
      embeddingDisabled,
    });
    try {
      let priorPostgateRecord = null;
      try {
        priorPostgateRecord = await this.api.getPostgateRecord(rkey);
      } catch (error) {
        if (!isRecordNotFoundError(error)) throw error;
      }
      const doUpdate = priorPostgateRecord || hasEmbeddingRules;
      if (doUpdate) {
        const record = {
          ...priorPostgateRecord?.value,
          $type: "app.bsky.feed.postgate",
          post: post.uri,
          createdAt: getCurrentTimestamp(),
        };
        if (hasEmbeddingRules) {
          record.embeddingRules = embeddingRules;
        } else {
          delete record.embeddingRules;
        }
        await this.api.putPostgateRecord(
          rkey,
          record,
          priorPostgateRecord?.cid ?? null,
        );
      }

      const latestPost = this.dataStore.$posts.get(post.uri);
      if (latestPost) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          viewer: { ...latestPost.viewer, embeddingDisabled },
        });
      }
    } finally {
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async toggleQuoteDetachment(quotingPost, quotedPostUri, detach) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const { repo, rkey } = parseUri(quotedPostUri);
    if (currentUser.did !== repo) {
      throw new Error("Only the quoted post's author can detach quotes");
    }

    let quotedPost = detach
      ? createDetachedQuote(quotedPostUri)
      : this._getCachedQuoteEmbed(quotedPostUri);
    const patchId = quotedPost
      ? this.patchStore.addPostPatch(quotingPost.uri, {
          type: "setQuotedPost",
          quotedPost,
        })
      : null;
    try {
      let priorPostgateRecord = null;
      try {
        priorPostgateRecord = await this.api.getPostgateRecord(rkey);
      } catch (error) {
        if (!isRecordNotFoundError(error)) throw error;
      }
      const priorUris = priorPostgateRecord?.value?.detachedEmbeddingUris ?? [];
      if (priorPostgateRecord || detach) {
        let detachedEmbeddingUris;
        if (detach) {
          if (
            !priorUris.includes(quotingPost.uri) &&
            priorUris.length >= MAX_DETACHED_EMBEDDING_URIS
          ) {
            throw new DetachedQuoteLimitError();
          }
          detachedEmbeddingUris = [
            ...priorUris.filter((uri) => uri !== quotingPost.uri),
            quotingPost.uri,
          ];
        } else {
          detachedEmbeddingUris = priorUris.filter(
            (uri) => uri !== quotingPost.uri,
          );
        }
        await this.api.putPostgateRecord(
          rkey,
          {
            ...priorPostgateRecord?.value,
            $type: "app.bsky.feed.postgate",
            post: quotedPostUri,
            createdAt: getCurrentTimestamp(),
            detachedEmbeddingUris,
          },
          priorPostgateRecord?.cid ?? null,
        );
      }

      if (!quotedPost) {
        try {
          quotedPost = createEmbedFromPost(
            await this.api.getPost(quotedPostUri),
          );
        } catch (error) {
          console.warn("Failed to load re-attached quote", error);
        }
      }
      const latestPost = this.dataStore.$posts.get(quotingPost.uri);
      if (latestPost && quotedPost) {
        this.dataStore.$posts.set(
          quotingPost.uri,
          replaceQuotedPost(latestPost, quotedPost),
        );
      }
    } finally {
      if (patchId !== null) {
        this.patchStore.removePostPatch(quotingPost.uri, patchId);
      }
    }
  }

  _getCachedQuoteEmbed(postUri) {
    const post = untrack(
      () =>
        this.dataStore.$posts.get(postUri) ??
        this.dataStore.$embeddedPosts.get(postUri),
    );
    return post ? createEmbedFromPost(post) : null;
  }

  async updateThreadgateHiddenReply(reply, hide) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const rootUri = reply.record?.reply?.root?.uri;
    if (!rootUri) throw new Error("Post is not a reply");
    const { repo, rkey } = parseUri(rootUri);
    if (currentUser.did !== repo) {
      throw new Error("Only the thread author can hide replies");
    }
    if (reply.author?.did === currentUser.did) {
      throw new Error("Can't hide your own reply");
    }

    const patchId = this.patchStore.addPostPatch(rootUri, {
      type: "setThreadgateHiddenReply",
      replyUri: reply.uri,
      hidden: hide,
    });
    try {
      let priorThreadgateRecord = null;
      try {
        priorThreadgateRecord = await this.api.getThreadgateRecord(rkey);
      } catch (error) {
        if (!isRecordNotFoundError(error)) throw error;
      }
      if (!priorThreadgateRecord && !hide) return;
      const priorUris = priorThreadgateRecord?.value?.hiddenReplies ?? [];
      const otherUris = priorUris.filter((uri) => uri !== reply.uri);
      if (hide && otherUris.length >= MAX_HIDDEN_REPLIES) {
        throw new HiddenReplyLimitError();
      }
      const record = {
        ...priorThreadgateRecord?.value,
        $type: "app.bsky.feed.threadgate",
        post: rootUri,
        createdAt: getCurrentTimestamp(),
        hiddenReplies: hide ? [...otherUris, reply.uri] : otherUris,
      };
      const result = await this.api.putThreadgateRecord(
        rkey,
        record,
        priorThreadgateRecord?.cid ?? null,
      );

      const latestRootPost = this.dataStore.$posts.get(rootUri);
      if (latestRootPost) {
        this.dataStore.$posts.set(rootUri, {
          ...latestRootPost,
          threadgate: {
            uri: buildUri({
              repo,
              collection: "app.bsky.feed.threadgate",
              rkey,
            }),
            lists: [],
            ...latestRootPost.threadgate,
            cid: result.cid,
            record,
          },
        });
      }
    } finally {
      this.patchStore.removePostPatch(rootUri, patchId);
    }
  }

  async updateThreadgateAllow(post, threadgateAllow) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const { repo, rkey } = parseUri(post.uri);
    if (currentUser.did !== repo) {
      throw new Error("Only the thread author can edit the threadgate");
    }

    const patchId = this.patchStore.addPostPatch(post.uri, {
      type: "setThreadgateAllow",
      allow: threadgateAllow,
    });
    try {
      let priorThreadgateRecord = null;
      try {
        priorThreadgateRecord = await this.api.getThreadgateRecord(rkey);
      } catch (error) {
        if (!isRecordNotFoundError(error)) throw error;
      }
      const record = {
        ...priorThreadgateRecord?.value,
        $type: "app.bsky.feed.threadgate",
        post: post.uri,
        createdAt: getCurrentTimestamp(),
      };
      if (threadgateAllow === null) {
        delete record.allow;
      } else {
        record.allow = threadgateAllow;
      }
      const result = await this.api.putThreadgateRecord(
        rkey,
        record,
        priorThreadgateRecord?.cid ?? null,
      );
      const written = { record, cid: result.cid };

      const latestPost = this.dataStore.$posts.get(post.uri);
      if (latestPost) {
        this.dataStore.$posts.set(post.uri, {
          ...latestPost,
          threadgate: {
            uri: buildUri({
              repo,
              collection: "app.bsky.feed.threadgate",
              rkey,
            }),
            lists: [],
            ...latestPost.threadgate,
            cid: written.cid,
            record: written.record,
          },
        });
      }
    } finally {
      this.patchStore.removePostPatch(post.uri, patchId);
    }
  }

  async createThread({
    posts,
    replyTo,
    replyRoot,
    langs,
    threadgateAllow,
    postgateEmbeddingRules,
    signal = null,
  }) {
    const { uris, posts: hydratedPosts } = await this.postCreator.createThread({
      posts,
      replyTo,
      replyRoot,
      langs,
      threadgateAllow,
      postgateEmbeddingRules,
      signal,
    });
    if (hydratedPosts) {
      for (const post of hydratedPosts) {
        // NOTE: LEXICON DEVIATION
        post.viewer.priorityReply = true;
      }
      this.dataStore.setPosts(hydratedPosts);
      const replyToPost = replyTo
        ? this.dataStore.$posts.get(replyTo.uri)
        : null;
      if (!isNil(replyToPost?.replyCount)) {
        this.dataStore.$posts.set(replyTo.uri, {
          ...replyToPost,
          replyCount: replyToPost.replyCount + 1,
        });
      }
      const rootPost = hydratedPosts[0];
      // If it's a reply, add it under the replied-to post in every cached thread that contains it
      if (replyTo) {
        const newReply = createNestedThreadViewPost(hydratedPosts);
        for (const [uri, postThread] of [
          ...this.dataStore.$postThreads.entries(),
        ]) {
          const updatedPostThread = insertReplyIntoThread(
            postThread,
            replyTo.uri,
            newReply,
          );
          if (updatedPostThread !== postThread) {
            this.dataStore.setPostThread(uri, updatedPostThread);
          }
        }
      }
      const { repo: did } = parseUri(rootPost.uri);
      const rootFeedURI = replyTo ? `${did}-replies` : `${did}-posts`;
      const rootFeed = this.dataStore.$authorFeeds.get(rootFeedURI);
      if (rootFeed) {
        this.dataStore.$authorFeeds.set(rootFeedURI, {
          feed: addFeedItemToFeed({ post: rootPost }, rootFeed.feed),
          cursor: rootFeed.cursor,
        });
      }
      // Later thread posts are self-replies, so they go in the replies tab
      const repliesFeedURI = `${did}-replies`;
      for (const post of hydratedPosts.slice(1)) {
        const repliesFeed = this.dataStore.$authorFeeds.get(repliesFeedURI);
        if (repliesFeed) {
          this.dataStore.$authorFeeds.set(repliesFeedURI, {
            feed: addFeedItemToFeed({ post }, repliesFeed.feed),
            cursor: repliesFeed.cursor,
          });
        }
      }
    }
    return { uris, posts: hydratedPosts };
  }

  async editPost(post, changes) {
    const currentUser =
      untrack(() => this.dataStore.$currentUser?.get?.()) ?? post.author;
    if (!isAccountOldEnoughToEdit(currentUser)) {
      throw new PostEditLockedError(
        "Accounts must be at least 7 days old to edit posts.",
      );
    }
    const hasEdited = untrack(() => this.dataStore.$editedPosts.has(post.uri));
    if (
      hasEdited ||
      !editSecondsLeft(post, Date.now(), currentUser) ||
      post.author.did !== this.api.session.did
    ) {
      throw new PostEditLockedError("This post can no longer be edited.");
    }
    let original;
    try {
      original = await this.api.getRecord(post.uri);
    } catch (cause) {
      throw new PostEditError(
        "Could not load the original post. Try saving again.",
        { cause },
      );
    }
    const conflict = "The post changed. Refresh before editing again.";
    if (original.cid !== post.cid) {
      throw new PostEditLockedError(conflict);
    }
    const record = buildEditedPostRecord(original.value, changes);
    if (!editSecondsLeft(post, Date.now(), currentUser)) {
      throw new PostEditLockedError("Editing time expired.");
    }

    let saved;
    try {
      saved = await this.api.updatePost(post, record);
    } catch (cause) {
      if (isInvalidSwapError(cause)) {
        throw new PostEditLockedError(conflict);
      }
      throw new PostEditError("Could not save the edit. Try saving again.", {
        cause,
      });
    }

    this.dataStore.$editedPosts.add(post.uri);
    // Wait for appview update
    for (let attempt = 0; attempt < 15; attempt++) {
      if (attempt) {
        await wait(1000);
      }
      let updated;
      try {
        updated = await this.api.getPost(post.uri);
      } catch {
        continue;
      }
      if (saved.cid && updated.cid === saved.cid && updated.uri === post.uri) {
        this.dataStore.$unconfirmedEdits?.delete(post.uri);
        this.dataStore.$posts.set(post.uri, updated);
        return updated;
      }
    }
    this.dataStore.$unconfirmedEdits?.set(post.uri, {
      savedCid: saved.cid || null,
      previousCid: post.cid || null,
      editedAt: Date.now(),
    });
    throw new PostEditLockedError(
      "Your server saved the edit. Bluesky has not confirmed it. Refresh to check the post.",
    );
  }

  async confirmPendingPostEdit(post) {
    const pending = untrack(() =>
      this.dataStore.$unconfirmedEdits?.get(post.uri),
    );
    const updated = await this.api.getPost(post.uri);
    const confirmed =
      Boolean(pending?.savedCid && updated.cid === pending.savedCid) ||
      Boolean(updated.editedAt) ||
      Boolean(pending?.previousCid && updated.cid !== pending.previousCid);
    if (confirmed) {
      this.dataStore.$unconfirmedEdits?.delete(post.uri);
      this.dataStore.$posts.set(post.uri, updated);
      return { status: "confirmed", post: updated };
    }
    if (!pending || Date.now() - pending.editedAt > 6 * 60 * 1000) {
      this.dataStore.$unconfirmedEdits?.delete(post.uri);
      return { status: "rejected", post: updated };
    }
    return { status: "pending", post: updated };
  }

  async deletePost(post) {
    // no optimistic update
    await this.api.deletePost(post);
    const parentUri = post.record.reply?.parent.uri;
    const parentPost = parentUri ? this.dataStore.$posts.get(parentUri) : null;
    if (!isNil(parentPost?.replyCount)) {
      this.dataStore.$posts.set(parentUri, {
        ...parentPost,
        replyCount: Math.max(0, parentPost.replyCount - 1),
      });
    }
    // Replace the post with a not found post.
    // This *should* remove the post from all relevant places in the UI.
    this.dataStore.$posts.set(post.uri, createNotFoundPost(post.uri));
  }

  async createMessage(convoId, { text, facets, replyTo, embed }) {
    // no optimistic update
    const res = await this.api.sendMessage(convoId, {
      text,
      facets,
      replyTo,
      embed,
    });
    this.dataStore.$messages.set(res.id, res);
    // Add the new message to the chat messages array in the dataStore
    const convoMessages = this.dataStore.$convoMessages.get(convoId);
    const alreadyIngested = convoMessages?.messages.some(
      (message) => message.id === res.id,
    );
    if (convoMessages && !alreadyIngested) {
      this.dataStore.$convoMessages.set(convoId, {
        messages: [res, ...convoMessages.messages],
        cursor: convoMessages.cursor,
      });
    }
    // Update the last message in the convo
    const convo = this.dataStore.$convos.get(convoId);
    if (convo) {
      this.dataStore.$convos.set(convoId, {
        ...convo,
        lastMessage: {
          $type: "chat.bsky.convo.defs#messageView",
          ...res,
        },
      });
    }
    return res;
  }

  async createGroupChat(name, memberDids) {
    const res = await this.api.createGroupChat(name, memberDids);
    this.dataStore.setConvo(res.convo);
    return res.convo;
  }

  async requestJoinGroupChat(code) {
    const res = await this.api.requestJoinGroupChat(code);
    const preview = this.dataStore.$joinLinkPreviewsByCode.get(code);
    if (
      preview?.$type === "chat.bsky.group.defs#joinLinkPreviewView" &&
      preview.code === code
    ) {
      const updatedPreview = { ...preview };
      if (res.status === "joined" && res.convo) {
        updatedPreview.convo = res.convo;
      } else {
        updatedPreview.viewer = {
          ...(preview.viewer ?? {}),
          requestedAt: getCurrentTimestamp(),
        };
      }
      this.dataStore.$joinLinkPreviewsByCode.set(code, updatedPreview);
    }
    if (res.status === "joined" && res.convo) {
      this.dataStore.setConvo(res.convo);
    }
    return res;
  }

  async acceptConvo(convo) {
    await this.api.acceptConvo(convo.id);

    // Create updated convo with accepted status
    const updatedConvo = {
      ...convo,
      status: "accepted",
    };

    this.dataStore.setConvo(updatedConvo);

    return updatedConvo;
  }

  async leaveConvo(convo) {
    const convoId = convo.id;
    await this.api.leaveConvo(convoId);
    this.dataStore.$convos.set(convoId, null);
    const list = this.dataStore.$convoList.get();
    if (list) {
      this.dataStore.$convoList.set({
        convos: list.convos.filter((listConvo) => listConvo.id !== convoId),
        cursor: list.cursor,
      });
    }
  }

  async rejectConvo(convo) {
    const convoId = convo.id;
    await this.api.leaveConvo(convoId);
    this.dataStore.$convos.set(convoId, null);
    const requestList = this.dataStore.$convoRequestList.get();
    if (requestList) {
      this.dataStore.$convoRequestList.set({
        convos: requestList.convos.filter(
          (listConvo) => listConvo.id !== convoId,
        ),
        cursor: requestList.cursor,
      });
    }
  }

  async setConvoMuted(convo, muted) {
    const convoId = convo.id;
    const patchId = this.patchStore.addConvoPatch(convoId, {
      type: "setConvoMuted",
      muted,
    });
    try {
      if (muted) {
        await this.api.muteConvo(convoId);
      } else {
        await this.api.unmuteConvo(convoId);
      }
      const latest = this.dataStore.$convos.get(convoId);
      if (latest) {
        this.dataStore.$convos.set(convoId, { ...latest, muted });
      }
    } finally {
      this.patchStore.removeConvoPatch(convoId, patchId);
    }
  }

  async setThreadMuted(post, muted) {
    const rootUri = getReplyRootFromPost(post).uri;
    const patchId = this.patchStore.addThreadMutePatch(rootUri, {
      type: "setThreadMuted",
      muted,
    });
    try {
      if (muted) {
        await this.api.muteThread(rootUri);
      } else {
        await this.api.unmuteThread(rootUri);
      }
      this._updatePostsByThreadRoot(rootUri, (stored) => ({
        ...stored,
        viewer: { ...stored.viewer, threadMuted: muted },
      }));
    } finally {
      this.patchStore.removeThreadMutePatch(rootUri, patchId);
    }
  }

  async markConvoAsRead(convoId) {
    await this.api.markConvoAsRead(convoId);
    const latest = this.dataStore.$convos.get(convoId);
    if (latest) {
      this.dataStore.$convos.set(convoId, {
        ...latest,
        unreadCount: 0,
      });
    }
  }

  async addMessageReaction(convoId, messageId, emoji) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const patchId = this.patchStore.addMessagePatch(messageId, {
      type: "addReaction",
      reaction: {
        createdAt: getCurrentTimestamp(),
        sender: { did: currentUser.did },
        value: emoji,
      },
    });
    try {
      const message = await this.api.addMessageReaction(
        convoId,
        messageId,
        emoji,
      );
      this.dataStore.$messages.set(messageId, message);
      // Update the last reaction in the convo
      const convo = this.dataStore.$convos.get(convoId);
      if (convo) {
        this.dataStore.$convos.set(convoId, {
          ...convo,
          lastReaction: {
            $type: "chat.bsky.convo.defs#messageAndReactionView",
            message: message,
            reaction: message.reactions[0],
          },
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeMessagePatch(messageId, patchId);
    }
  }

  async removeMessageReaction(convoId, messageId, emoji) {
    const currentUser = this.dataStore.$currentUser.get();
    if (!currentUser) throw new Error("No current user");
    const patchId = this.patchStore.addMessagePatch(messageId, {
      type: "removeReaction",
      currentUserDid: currentUser.did,
      value: emoji,
    });
    try {
      const message = await this.api.removeMessageReaction(
        convoId,
        messageId,
        emoji,
      );
      this.dataStore.$messages.set(messageId, message);
      // Update the last reaction in the convo
      const convo = this.dataStore.$convos.get(convoId);
      if (convo) {
        this.dataStore.$convos.set(convoId, {
          ...convo,
          lastReaction: null,
        });
      }
    } catch (error) {
      console.error(error);
      throw error;
    } finally {
      this.patchStore.removeMessagePatch(messageId, patchId);
    }
  }

  async createDraft({ draft, media }) {
    const res = await this.api.createDraft(draft);
    await this._saveDraftMedia(media);
    this._invalidateCachedDrafts();
    return res.id;
  }

  async updateDraft({ draftId, draft, media, pruneLocalRefs }) {
    await this.api.updateDraft(draftId, draft);
    await this._saveDraftMedia(media);
    await this._deleteDraftMedia(pruneLocalRefs);
    this._invalidateCachedDrafts();
  }

  async _saveDraftMedia(media) {
    const storedMedia = this.draftMediaStore.$media.get();
    for (const { path, source } of media) {
      if (storedMedia[path]) continue;
      try {
        await this.draftMediaStore.save(path, source);
      } catch (error) {
        console.error("Failed to save draft media locally", error);
      }
    }
  }

  async _deleteDraftMedia(localRefs) {
    for (const key of localRefs) {
      try {
        await this.draftMediaStore.delete(key);
      } catch (error) {
        console.error("Failed to delete draft media", error);
      }
    }
  }

  // Delete the cached drafts list so the next dialog open refetches it
  _invalidateCachedDrafts() {
    if (untrack(() => this.dataStore.$drafts.get()) !== null) {
      this.dataStore.$drafts.set(null);
    }
  }

  async deleteDraft({ draftId, localRefs }) {
    await this.api.deleteDraft(draftId);
    await this._deleteDraftMedia(localRefs);
    const data = untrack(() => this.dataStore.$drafts.get());
    if (data) {
      this.dataStore.$drafts.set({
        ...data,
        drafts: data.drafts.filter((draftView) => draftView.id !== draftId),
      });
    }
  }

  _updatePostsByThreadRoot(rootUri, updateFunc) {
    for (const post of this.dataStore.$posts.values()) {
      if (post?.viewer && getReplyRootFromPost(post).uri === rootUri) {
        this.dataStore.$posts.set(post.uri, updateFunc(post));
      }
    }
  }
}
