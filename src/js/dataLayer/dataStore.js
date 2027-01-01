import { Signal, SignalMap, SignalSet, ReactiveStore } from "/js/signals.js";
import { isNil } from "/js/utils.js";
import {
  getQuotedPost,
  embedViewRecordToPostView,
  getPostNumberingForPostThread,
} from "/js/dataHelpers.js";

// The store saves canonical data from the server. Patches are layered on top of this.
export class DataStore extends ReactiveStore {
  constructor(sessionState, cachedState) {
    super("dataStore");
    this.sessionState = sessionState;
    // Signals restored from the previous session
    this.$currentUser = cachedState.$currentUser;
    this.$pinnedItems = cachedState.$pinnedItems;
    // Single-value signals
    this.$profileSearchResults = new Signal.State(null);
    this.$chatRecipientSearchResults = new Signal.State(null);
    this.$searchTypeaheadResults = new Signal.State(null);
    this.$sidebarSearchTypeaheadResults = new Signal.State(null);
    this.$mentionTypeaheadResults = new Signal.State(null);
    this.$authorFilterTypeaheadResults = new Signal.State(null);
    this.$feedSearchResults = new Signal.State(null);
    this.$starterPackSearchResults = new Signal.State(null);
    this.$notifications = new Signal.State(null);
    this.$mentionNotifications = new Signal.State(null);
    this.$notificationsLastSeenAt = new Signal.State(null);
    this.$bookmarks = new Signal.State(null);
    this.$drafts = new Signal.State(null);
    this.$convoList = new Signal.State(null);
    this.$convoRequestList = new Signal.State(null);
    this.$chatActorStatus = new Signal.State(null);
    this.$blockedProfiles = new Signal.State(null);
    this.$mutedProfiles = new Signal.State(null);
    this.$latestProfileSearchRequestTime = new Signal.State(null);
    this.$latestChatRecipientSearchRequestTime = new Signal.State(null);
    this.$latestSearchTypeaheadRequestTime = new Signal.State(null);
    this.$latestSidebarSearchTypeaheadRequestTime = new Signal.State(null);
    this.$latestMentionTypeaheadRequestTime = new Signal.State(null);
    this.$latestAuthorFilterTypeaheadRequestTime = new Signal.State(null);
    this.$latestFeedSearchRequestTime = new Signal.State(null);
    this.$latestStarterPackSearchRequestTime = new Signal.State(null);
    this.$trends = new Signal.State(null);
    this.$postSearchResultsTop = new Signal.State(null);
    this.$postSearchResultsLatest = new Signal.State(null);
    this.$latestPostSearchRequestTimeTop = new Signal.State(null);
    this.$latestPostSearchRequestTimeLatest = new Signal.State(null);
    this.$gifResults = new Signal.State(null);
    this.$latestGifRequestTime = new Signal.State(null);
    // Keyed signals
    this.$showLessInteractions = new SignalMap();
    this.$showMoreInteractions = new SignalMap();
    this.$feeds = new SignalMap();
    this.$homeFeeds = new SignalMap();
    this.$posts = new SignalMap();
    this.$embeddedPosts = new SignalMap();
    this.$postThreads = new SignalMap();
    this.$postThreadOthers = new SignalMap();
    // uri -> { index, count }
    this.$postNumbering = new SignalMap();
    this.$profiles = new SignalMap();
    this.$detailedProfiles = new SignalMap();
    // did -> statusView, normalized from profiles
    this.$profileStatuses = new SignalMap();
    this.$authorFeeds = new SignalMap();
    this.$unavailablePosts = new SignalMap();
    this.$editedPosts = new SignalSet();
    this.$unconfirmedEdits = new SignalSet();
    this.$postVersions = new SignalMap();
    this.$reposts = new SignalMap();
    this.$convos = new SignalMap();
    this.$convoMemberLists = new SignalMap();
    this.$convoMessages = new SignalMap();
    this.$messages = new SignalMap();
    this.$postLikes = new SignalMap();
    this.$postQuotes = new SignalMap();
    this.$postReposts = new SignalMap();
    this.$feedGenerators = new SignalMap();
    this.$lists = new SignalMap();
    this.$starterPacks = new SignalMap();
    this.$referenceListOptOuts = new SignalMap();
    this.$starterPackUrisByList = new SignalMap();
    this.$listMembers = new SignalMap();
    this.$actorFeeds = new SignalMap();
    this.$actorLists = new SignalMap();
    this.$actorStarterPacks = new SignalMap();
    this.$popularFeeds = new Signal.State(null);
    this.$suggestedFeeds = new Signal.State(null);
    this.$listsWithMembershipByActor = new SignalMap();
    this.$starterPacksWithMembershipByActor = new SignalMap();
    this.$hashtagFeeds = new SignalMap();
    this.$profileFollowers = new SignalMap();
    this.$profileFollows = new SignalMap();
    this.$knownFollowers = new SignalMap();
    this.$profileChatStatus = new SignalMap();
    this.$labelerInfo = new SignalMap();
    this.$joinLinkPreviewsByCode = new SignalMap();
  }

  setPosts(posts) {
    const seenQuotedPostUris = new Set();
    const setQuotedPost = (quotedPost) => {
      if (
        quotedPost?.$type !== "app.bsky.embed.record#viewRecord" ||
        seenQuotedPostUris.has(quotedPost.uri)
      ) {
        return;
      }
      seenQuotedPostUris.add(quotedPost.uri);

      const normalizedQuotedPost = embedViewRecordToPostView(quotedPost);
      this.mergeProfile(normalizedQuotedPost.author);
      this._saveStatusForProfile(normalizedQuotedPost.author);
      if (!this.$posts.has(quotedPost.uri)) {
        this.$embeddedPosts.set(quotedPost.uri, normalizedQuotedPost);
      }
      setQuotedPost(getQuotedPost(normalizedQuotedPost));
    };

    for (const post of posts) {
      this.mergeProfile(post.author);
      this._saveStatusForProfile(post.author);
      this.$posts.set(post.uri, post);
      // Delete matching embedded post, since they're only used as previews
      this.$embeddedPosts.delete(post.uri);
      setQuotedPost(getQuotedPost(post));
    }
  }

  // Merge into existing profile object if present
  mergeProfile(profile) {
    // Check for handle to prevent tombstones from overriding records
    if (!profile?.did || !profile.handle) {
      return;
    }
    const existing = this.$profiles.get(profile.did);
    const merged = existing ? { ...existing, ...profile } : profile;
    if (existing && JSON.stringify(merged) === JSON.stringify(existing)) {
      return;
    }
    this.$profiles.set(profile.did, merged);
  }

  setPostNumberingForFeed(feed) {
    for (const feedItem of feed.feed) {
      const { opThreadPostIndex: index, opThreadPostCount: count } = feedItem;
      if (!isNil(index) && !isNil(count)) {
        this.$postNumbering.set(feedItem.post.uri, { index, count });
      }
    }
  }

  setPostThread(postURI, postThread) {
    this.$postThreads.set(postURI, postThread);
    for (const [uri, numbering] of getPostNumberingForPostThread(postThread)) {
      this.$postNumbering.set(uri, numbering);
    }
  }

  _saveStatusForProfile(profile) {
    if (!profile?.did) {
      return;
    }
    this.$profileStatuses.set(profile.did, profile.status ?? null);
  }

  setDetailedProfile(profile) {
    this.$profiles.set(profile.did, profile);
    this.$detailedProfiles.set(profile.did, profile);
    this._saveStatusForProfile(profile);
  }

  setProfiles(profiles) {
    for (const profile of profiles) {
      this.mergeProfile(profile);
      this._saveStatusForProfile(profile);
    }
  }

  setFeedGenerators(feedGenerators) {
    for (const feedGenerator of feedGenerators) {
      this.$feedGenerators.set(feedGenerator.uri, feedGenerator);
    }
    this.setProfiles(
      feedGenerators.map((feedGenerator) => feedGenerator.creator),
    );
  }

  setLists(lists) {
    for (const list of lists) {
      this.$lists.set(list.uri, list);
    }
    this.setProfiles(lists.map((list) => list.creator));
  }

  setStarterPacks(starterPacks) {
    for (const starterPack of starterPacks) {
      this.$starterPacks.set(starterPack.uri, starterPack);
    }
    this.setProfiles(starterPacks.map((starterPack) => starterPack.creator));
  }

  setCurrentUser(profile) {
    this.$currentUser.set(profile);
    this._saveStatusForProfile(profile);
  }

  // Save the convo and sync convo lists if necessary
  setConvo(convo) {
    this.$convos.set(convo.id, convo);
    const isRequest = convo.status === "request";
    const destinationSignal = isRequest
      ? this.$convoRequestList
      : this.$convoList;
    const destinationList = destinationSignal.get();
    if (destinationList) {
      const inList = destinationList.convos.some(
        (listConvo) => listConvo.id === convo.id,
      );
      destinationSignal.set({
        convos: inList
          ? destinationList.convos.map((listConvo) =>
              listConvo.id === convo.id ? convo : listConvo,
            )
          : [convo, ...destinationList.convos],
        cursor: destinationList.cursor,
      });
    }
    // Remove accepted convo from the request list if it's there
    if (!isRequest) {
      const requestList = this.$convoRequestList.get();
      if (
        requestList &&
        requestList.convos.some((listConvo) => listConvo.id === convo.id)
      ) {
        this.$convoRequestList.set({
          convos: requestList.convos.filter(
            (listConvo) => listConvo.id !== convo.id,
          ),
          cursor: requestList.cursor,
        });
      }
    }
  }

  // All pinned item writes go through here so the selected feed can't dangle:
  // a selection that's no longer pinned falls back to the first pinned item.
  setPinnedItems(pinnedItems) {
    this.$pinnedItems.set(pinnedItems);
    const selectedFeedUri = this.sessionState.$selectedFeedUri.get();
    if (!selectedFeedUri) {
      return;
    }
    const isPinned = pinnedItems.some(
      (item) => item.data.uri === selectedFeedUri,
    );
    if (!isPinned) {
      this.sessionState.$selectedFeedUri.set(pinnedItems[0]?.data.uri ?? null);
    }
  }
}
