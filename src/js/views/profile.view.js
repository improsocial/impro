import { html, render } from "/js/lib/lit-html.js";
import { haptics } from "/js/haptics.js";
import { resolveDidFromHandleOrDid } from "/js/atproto.js";
import { wait, TabScrollMemory, StickyFixer } from "/js/utils.js";
import { Signal, ReactiveStore } from "/js/signals.js";
import {
  doHideAuthorOnUnauthenticated,
  isLabelerProfile,
} from "/js/dataHelpers.js";
import { profileCardTemplate } from "/js/templates/profileCard.template.js";
import { floatingComposeButtonTemplate } from "/js/templates/floatingComposeButton.template.js";
import { postFeedTemplate } from "/js/templates/postFeed.template.js";
import { labelerSettingsTemplate } from "/js/templates/labelerSettings.template.js";
import { ApiError } from "/js/api.js";
import {
  bindToPage,
  pageEffect,
  bindPageTitle,
  onPageShow,
} from "/js/router.js";
import { AUTHOR_FEED_PAGE_SIZE, BSKY_LABELER_DID } from "/js/config.js";
import { showToast } from "/js/toasts.js";
import { deviceState } from "/js/deviceState.js";
import "/js/components/tab-bar.js";
import "/js/components/app-icon.js";
import { feedGeneratorListTemplate } from "/js/templates/feedGeneratorList.template.js";
import { listListTemplate } from "/js/templates/listList.template.js";
import { starterPackListTemplate } from "/js/templates/starterPackList.template.js";
import {
  linkToStarterPack,
  linkToSearchPostsByProfile,
  linkToSearchOwnPosts,
} from "/js/navigation.js";
import "/js/components/starter-pack-wizard-dialog.js";
import "/js/components/edit-profile-dialog.js";
import "/js/components/add-to-lists-dialog.js";
import "/js/components/add-to-starter-packs-dialog.js";
import "/js/components/go-live-dialog.js";
import "/js/components/edit-live-dialog.js";
import "/js/components/pull-to-refresh.js";
import { tryAgainButtonTemplate } from "/js/templates/tryAgainButton.template.js";

export default async function profileView({
  root,
  router,
  params,
  layout,
  context: {
    identityResolver,
    dataLayer,
    postComposerService,
    isAuthenticated,
    pluginService,
    interactionHandlers,
    auth,
  },
}) {
  const canEditProfileLinks =
    isAuthenticated && (await auth.hasScope("repo:app.bsky.actor.link"));

  function getAuthorFeeds({ isCurrentUser, isLabeler }) {
    return [
      { feedType: "posts", name: "Posts" },
      isAuthenticated ? { feedType: "replies", name: "Replies" } : null,
      isLabeler ? null : { feedType: "media", name: "Media" },
      isLabeler ? null : { feedType: "videos", name: "Videos" },
      isCurrentUser ? { feedType: "likes", name: "Likes" } : null,
    ].filter(Boolean);
  }

  const state = new ReactiveStore("profileView");
  state.$activeTab = new Signal.State("posts");

  const { handleOrDid } = params;
  const profileDid = await resolveDidFromHandleOrDid(
    handleOrDid,
    identityResolver,
  );

  const { postInteractionHandler, profileInteractionHandler } =
    interactionHandlers;

  function openMembershipDialog(tagName, profile) {
    const dialog = document.createElement(tagName);
    dialog.profile = profile;
    dialog.dataLayer = dataLayer;
    dialog.profileInteractionHandler = profileInteractionHandler;
    dialog.addEventListener("dialog-closed", () => {
      dialog.remove();
    });
    document.body.appendChild(dialog);
    dialog.open();
  }

  function handleGoLive(profile) {
    const liveStatus = dataLayer.derived.$actorLiveStatus.get(profile.did);
    const dialog = document.createElement("go-live-dialog");
    dialog.dataLayer = dataLayer;
    // Prefill url from old status if present
    if (liveStatus?.state === "inactive" && !liveStatus.isDisabled) {
      dialog.initialUrl = liveStatus?.record?.embed?.external?.uri ?? "";
    }
    dialog.addEventListener("close", () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.open();
  }

  function handleEditLive(profile) {
    const liveStatus = dataLayer.derived.$actorLiveStatus.get(profile.did);
    const dialog = document.createElement("edit-live-dialog");
    dialog.dataLayer = dataLayer;
    dialog.liveStatus = liveStatus;
    dialog.addEventListener("close", () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.open();
  }

  async function handleEditProfile(profile) {
    haptics.impactLight();
    const dialog = document.createElement("edit-profile-dialog");
    dialog.addEventListener("profile-save", (event) =>
      handleSaveProfile(
        profile,
        event.detail.profileUpdates,
        event.detail.successCallback,
        event.detail.errorCallback,
      ),
    );
    dialog.addEventListener("edit-profile-closed", () => {
      dialog.remove();
    });
    root.querySelector("main").appendChild(dialog);
    dialog.setProfile(profile);
    dialog.open();
    if (!canEditProfileLinks) return;
    dialog.enableProfileLinks();
    try {
      dialog.setProfileLinks(await dataLayer.requests.loadOwnProfileLinks());
    } catch (error) {
      console.warn("Failed to load profile links", error);
      dialog.setProfileLinksFailed();
    }
  }

  async function handleSaveProfile(
    profile,
    profileUpdates,
    successCallback,
    errorCallback,
  ) {
    try {
      await dataLayer.mutations.updateProfile(profile, profileUpdates);
      showToast("Profile updated");
      successCallback();
    } catch (error) {
      errorCallback(error);
    }
  }

  async function scrollAndReloadFeed() {
    if (window.scrollY > 0) {
      window.scrollTo({ top: -1, behavior: "smooth" });
    }
    await loadAuthorFeed({ reload: true });
  }

  const tabScroll = new TabScrollMemory({
    minScrollY: () => fixedTabBar.getStuckScrollY(),
  });

  async function handleTabClick(tab) {
    const currentTab = state.$activeTab.get();
    if (tab === currentTab) {
      if (tab === "feeds") {
        scrollAndReloadActorFeeds();
      } else if (tab === "lists") {
        scrollAndReloadActorLists();
      } else if (tab === "starter-packs") {
        scrollAndReloadActorStarterPacks();
      } else {
        scrollAndReloadFeed();
      }
      return;
    }
    const switched = await tabScroll.switch(currentTab, tab, () =>
      state.$activeTab.set(tab),
    );
    if (!switched) return;
    // Load feed if needed
    if (tab === "feeds") {
      if (!dataLayer.derived.$actorFeeds.get(profileDid)) {
        await loadActorFeeds();
      }
    } else if (tab === "lists") {
      if (!dataLayer.derived.$actorLists.get(profileDid)) {
        await loadActorLists();
      }
    } else if (tab === "starter-packs") {
      if (!dataLayer.derived.$actorStarterPacks.get(profileDid)) {
        await loadActorStarterPacks();
      }
    } else {
      const isFeedTab = tab !== "labeler-settings";
      if (isFeedTab && !dataLayer.hasCachedAuthorFeed(profileDid, tab)) {
        await loadAuthorFeed();
      }
    }
  }

  async function handleLabelerSettingsClick(labelerDid, label, visibility) {
    try {
      await dataLayer.mutations.updateLabelerSetting({
        labelerDid,
        label,
        visibility,
      });
    } catch (error) {
      console.error(error);
      showToast("Failed to update labeler setting", { style: "error" });
    }
  }

  function actorFeedsTemplate({ actorFeeds, onLoadMore, currentUserDid }) {
    return feedGeneratorListTemplate({
      feedGenerators: actorFeeds?.feeds,
      cursor: actorFeeds?.cursor,
      currentUserDid,
      emptyMessage: "No custom feeds.",
      onLoadMore,
    });
  }

  function isNotFoundError(error) {
    return error instanceof ApiError && error.status === 400;
  }

  function getNotFoundMessage(notFoundError) {
    if (
      notFoundError.data.message ===
      "Error: actor must be a valid did or a handle"
    )
      return "Invalid handle";
    if (notFoundError.data.error === "AccountTakedown")
      return "Account has been suspended";
    if (notFoundError.data.error === "AccountDeactivated")
      return "Account is deactivated";
    return "Profile not found";
  }

  function profileErrorTemplate({ error }) {
    if (isNotFoundError(error)) {
      const message = getNotFoundMessage(error);
      return html`<div class="error-state" data-testid="profile-not-found">
        <h3>Not Found</h3>
        <div>${message}</div>
        ${tryAgainButtonTemplate()}
      </div>`;
    }
    console.error(error);
    return html`<div class="error-state" data-testid="profile-error">
      <div>There was an error loading the profile.</div>
      ${tryAgainButtonTemplate()}
    </div>`;
  }

  function profileUnavailableTemplate() {
    return html`
      <div class="error-state" data-testid="profile-sign-in-required">
        <h1>Sign-In Required</h1>
        <p>
          This account has requested that users sign in to view their profile.
        </p>
        <button
          class="rounded-button rounded-button-secondary-inverted"
          @click=${() => window.router.back()}
        >
          Go back
        </button>
      </div>
    `;
  }

  function profileTemplate({
    profile,
    isLabeler,
    labelerInfo,
    currentUser,
    activeTab,
  }) {
    try {
      if (!isAuthenticated && doHideAuthorOnUnauthenticated(profile)) {
        return profileUnavailableTemplate();
      }
      const isBlocking = !!profile.viewer?.blocking;
      const isBlockedBy = !!profile.viewer?.blockedBy;
      const profileChatStatus = dataLayer.derived.$profileChatStatus.get(
        profile.did,
      );
      const isCurrentUser = currentUser?.did === profile.did;
      const liveStatus = dataLayer.derived.$actorLiveStatus.get(profile.did);
      const handleLinkHidden = deviceState.$handleLinkHidden.get();
      let authorFeedsToShow = getAuthorFeeds({ isCurrentUser, isLabeler });
      const feedGenCount = profile.associated?.feedgens || 0;
      if (feedGenCount > 0) {
        authorFeedsToShow = [
          ...authorFeedsToShow,
          { feedType: "feeds", name: "Feeds" },
        ];
      }
      const starterPacksCount = profile.associated?.starterPacks || 0;
      if (isCurrentUser || starterPacksCount > 0) {
        authorFeedsToShow = [
          ...authorFeedsToShow,
          { feedType: "starter-packs", name: "Starter Packs" },
        ];
      }
      const listsCount = profile.associated?.lists || 0;
      if (listsCount > 0) {
        authorFeedsToShow = [
          ...authorFeedsToShow,
          { feedType: "lists", name: "Lists" },
        ];
      }
      let isDefaultLabeler = profile.did === BSKY_LABELER_DID;
      let isSubscribed = false;
      let labelerSettings = null;
      let isAdultContentEnabled = false;
      if (isLabeler) {
        const preferences = dataLayer.derived.$preferences.get();
        isSubscribed = isDefaultLabeler
          ? true
          : preferences?.isSubscribedToLabeler(profile.did);
        labelerSettings = dataLayer.derived.$labelerSettings.get(profile.did);
        isAdultContentEnabled = preferences?.isAdultContentEnabled() ?? false;
      }
      return html`
        <div class="profile-container">
          ${profileCardTemplate({
            profile,
            identityResolver,
            isAuthenticated,
            isCurrentUser,
            profileChatStatus,
            isLabeler,
            showSubscribeButton: !isDefaultLabeler,
            labelerInfo,
            isSubscribed,
            showLabelerLikes: !isDefaultLabeler,
            isLabelerLikePending: isLabeler
              ? dataLayer.derived.$isLabelerLikePending.get(profile.did)
              : false,
            onClickLikeLabeler: (labelerInfo, doLike) =>
              profileInteractionHandler.handleLabelerLike(labelerInfo, doLike),
            activitySubscription: profile.viewer?.activitySubscription ?? null,
            showHandleLink: !handleLinkHidden,
            onClickPostNotifications: (profile) =>
              profileInteractionHandler.handlePostNotificationSubscription(
                profile,
              ),
            onClickChat: async (profile) => {
              if (!profileChatStatus || !profileChatStatus.canChat) {
                // This should never happen
                return;
              }
              if (profileChatStatus.convo) {
                window.router.go(`/messages/${profileChatStatus.convo.id}`);
              } else {
                const convo = await dataLayer.declarative.ensureConvoForProfile(
                  profile.did,
                );
                window.router.go(`/messages/${convo.id}`);
              }
            },
            onClickFollow: (profile, doFollow) =>
              profileInteractionHandler.handleFollow(profile, doFollow),
            onClickMute: (profile, doMute) =>
              profileInteractionHandler.handleMute(profile, doMute),
            onClickMuteReposts: (profile, doMute) =>
              profileInteractionHandler.handleMuteReposts(profile, doMute),
            onClickBlock: async (profile, doBlock) => {
              await profileInteractionHandler.handleBlock(profile, doBlock);
              if (!doBlock) {
                // wait for the app view to process that the block has been lifted, then reload the feed
                // We could do some fancier logic here but this is a good enough solution for now.
                await wait(2000);
                loadAuthorFeed();
                preloadHiddenFeeds({ isCurrentUser, isLabeler });
              }
            },
            onClickSubscribe: (profile, doSubscribe, labelerInfo) =>
              profileInteractionHandler.handleSubscribe(
                profile,
                doSubscribe,
                labelerInfo,
              ),
            onClickReport: (profile) =>
              profileInteractionHandler.handleReport(profile),
            onClickAddToLists: (profile) =>
              openMembershipDialog("add-to-lists-dialog", profile),
            onClickAddToStarterPacks: (profile) =>
              openMembershipDialog("add-to-starter-packs-dialog", profile),
            onClickEditProfile: () => handleEditProfile(profile),
            onClickGoLive: () => handleGoLive(profile),
            onClickEditLive: () => handleEditLive(profile),
            liveStatus,
            pluginService,
            isFollowPending: dataLayer.derived.$isFollowPending.get(
              profile.did,
            ),
            isBlockPending: dataLayer.derived.$isBlockPending.get(profile.did),
          })}
          ${isBlocking || isBlockedBy
            ? html`<div class="feed">
                <div
                  class="feed-end-message"
                  data-testid="profile-posts-hidden"
                >
                  Posts hidden
                </div>
              </div>`
            : html`
                <div class="profile-tab-bar" data-scroll-lock-sticky>
                  <tab-bar
                    .tabs=${[
                      ...(isLabeler
                        ? [{ value: "labeler-settings", label: "Labels" }]
                        : []),
                      ...authorFeedsToShow.map((feedInfo) => ({
                        value: feedInfo.feedType,
                        label: feedInfo.name,
                      })),
                    ]}
                    active-tab=${activeTab}
                    @tab-click=${(event) => handleTabClick(event.detail)}
                  ></tab-bar>
                </div>
                ${isLabeler
                  ? html`<div
                      class="labeler-settings-pane"
                      ?hidden=${activeTab !== "labeler-settings"}
                    >
                      ${labelerSettingsTemplate({
                        labelerInfo,
                        profile,
                        isSubscribed,
                        labelerSettings,
                        isAdultContentEnabled,
                        onClick: (label, visibility) =>
                          handleLabelerSettingsClick(
                            profile.did,
                            label,
                            visibility,
                          ),
                      })}
                    </div>`
                  : null}
                ${authorFeedsToShow.map((feedInfo) => {
                  if (feedInfo.feedType === "feeds") {
                    const actorFeeds =
                      dataLayer.derived.$actorFeeds.get(profileDid);
                    return html`<div
                      class="feed-container"
                      ?hidden=${activeTab !== "feeds"}
                    >
                      ${actorFeedsTemplate({
                        actorFeeds,
                        onLoadMore: () => loadActorFeeds(),
                        currentUserDid: currentUser?.did,
                      })}
                    </div>`;
                  }
                  if (feedInfo.feedType === "starter-packs") {
                    const actorStarterPacks =
                      dataLayer.derived.$actorStarterPacks.get(profileDid);
                    return html`<div
                      class="feed-container"
                      ?hidden=${activeTab !== "starter-packs"}
                    >
                      ${starterPackListTemplate({
                        starterPacks: actorStarterPacks?.starterPacks ?? null,
                        cursor: actorStarterPacks?.cursor ?? null,
                        currentUser,
                        onLoadMore: () => loadActorStarterPacks(),
                        emptyTemplate: isCurrentUser
                          ? html`<div
                              class="feed-end-message starter-pack-empty-state"
                              data-testid="empty-state"
                            >
                              <div>You haven't created a starter pack yet!</div>
                              ${createStarterPackButtonTemplate({
                                label: "Create a starter pack",
                                showPlusIcon: false,
                                testId: "starter-pack-create-button",
                                onClick: () =>
                                  handleCreateStarterPack({ currentUser }),
                              })}
                            </div>`
                          : null,
                        footerTemplate: isCurrentUser
                          ? html`<div class="starter-pack-create-footer">
                              ${createStarterPackButtonTemplate({
                                label: "Create another",
                                showPlusIcon: true,
                                testId: "starter-pack-create-another",
                                onClick: () =>
                                  handleCreateStarterPack({ currentUser }),
                              })}
                            </div>`
                          : null,
                      })}
                    </div>`;
                  }
                  if (feedInfo.feedType === "lists") {
                    const actorLists =
                      dataLayer.derived.$actorLists.get(profileDid);
                    return html`<div
                      class="feed-container"
                      ?hidden=${activeTab !== "lists"}
                    >
                      ${listListTemplate({
                        lists: actorLists?.lists,
                        cursor: actorLists?.cursor,
                        onLoadMore: () => loadActorLists(),
                      })}
                    </div>`;
                  }
                  const feedURI = `${profileDid}-${feedInfo.feedType}`;
                  const authorFeed =
                    dataLayer.derived.$hydratedAuthorFeeds.get(feedURI);
                  return html`<div
                    class="feed-container"
                    ?hidden=${activeTab !== feedInfo.feedType}
                  >
                    ${postFeedTemplate({
                      feed: authorFeed,
                      currentUser,
                      isAuthenticated,
                      postInteractionHandler,
                      onLoadMore: () => loadAuthorFeed(),
                      pluginService,
                      showEndMessage: true,
                    })}
                  </div>`;
                })}
              `}
        </div>
      `;
    } catch (error) {
      console.error("error", error);
      return profileErrorTemplate({ error });
    }
  }

  function profileSkeletonTemplate() {
    return html`<div class="profile-container">
      <div
        class="profile-card profile-card-skeleton loading-block"
        data-testid="profile-card-skeleton"
      >
        <div class="profile-banner-container"></div>
        <div class="profile-header">
          <div class="profile-top-row">
            <div class="avatar">
              <div class="avatar-image-frame skeleton-animate"></div>
            </div>
            <div
              class="rounded-button profile-card-skeleton-button skeleton-animate"
            ></div>
          </div>
          <div class="profile-info">
            <div class="profile-name">
              &#8203;<span
                class="profile-card-skeleton-line profile-card-skeleton-name-line skeleton-animate"
              ></span>
            </div>
            <div class="profile-handle-row">
              <div class="profile-handle">
                &#8203;<span
                  class="profile-card-skeleton-line skeleton-line-shorter skeleton-animate"
                ></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  bindToPage(root, layout, "active-nav-click", (event) => {
    event.preventDefault();
    scrollAndReloadFeed();
  });

  bindPageTitle(root, () => {
    const profile = dataLayer.derived.$hydratedDetailedProfiles.get(profileDid);
    if (!profile) return null;
    if (profile.displayName) {
      return `${profile.displayName} (@${profile.handle})`;
    }
    return `@${profile.handle}`;
  });

  pageEffect(root, () => {
    const profile = dataLayer.derived.$hydratedDetailedProfiles.get(profileDid);
    const currentUser = dataLayer.derived.$currentUser.get();
    const profileRequestStatus = dataLayer.requests.statusStore.$statuses.get(
      "loadDetailedProfile-" + profileDid,
    );
    const isLabeler = profile && isLabelerProfile(profile);
    const labelerInfo = isLabeler
      ? dataLayer.derived.$labelerInfo.get(profile.did)
      : null;
    // If labeler, require labeler info to be loaded
    const isCurrentUserLoaded = !isAuthenticated ? true : !!currentUser;
    const isLoaded =
      profile && isCurrentUserLoaded && (isLabeler ? !!labelerInfo : true);
    const activeTab = state.$activeTab.get();
    render(
      html`<div id="profile-view">
        <main style="position: relative;">
          <button class="floating-back-button" @click=${() => router.back()}>
            <app-icon icon="arrow-left-line"></app-icon>
          </button>
          ${isAuthenticated && isLoaded && !profileRequestStatus.error
            ? html`<button
                class="floating-search-button"
                aria-label="Search posts"
                data-testid="profile-search-posts-button"
                @click=${() =>
                  window.router.go(
                    currentUser.did === profile.did
                      ? linkToSearchOwnPosts()
                      : linkToSearchPostsByProfile(profile),
                  )}
              >
                <app-icon icon="search-line"></app-icon>
              </button>`
            : null}
          <pull-to-refresh .onRefresh=${() => refreshProfile()}>
            ${(() => {
              if (profileRequestStatus.error) {
                return profileErrorTemplate({
                  error: profileRequestStatus.error,
                });
              } else if (isLoaded) {
                return profileTemplate({
                  profile,
                  isLabeler,
                  labelerInfo,
                  currentUser,
                  activeTab,
                });
              } else {
                return profileSkeletonTemplate();
              }
            })()}
          </pull-to-refresh>
        </main>
        ${isAuthenticated
          ? floatingComposeButtonTemplate({
              disabled: !currentUser,
              onClick: () => {
                haptics.impactLight();
                postComposerService.composePost({ currentUser });
              },
            })
          : ""}
      </div>`,
      root,
    );
  });

  const fixedTabBar = new StickyFixer(() =>
    root.querySelector(".profile-tab-bar"),
  );
  onPageShow(root, () => fixedTabBar.start());

  async function loadAuthorFeed({ reload = false } = {}) {
    const activeTab = state.$activeTab.get();
    if (
      activeTab === "labeler-settings" ||
      activeTab === "feeds" ||
      activeTab === "lists" ||
      activeTab === "starter-packs"
    ) {
      return;
    }
    await dataLayer.requests.loadNextAuthorFeedPage(profileDid, activeTab, {
      reload,
      limit: AUTHOR_FEED_PAGE_SIZE + 1,
    });
  }

  async function loadActorFeeds({ reload = false } = {}) {
    await dataLayer.requests.loadActorFeeds(profileDid, { reload });
  }

  async function scrollAndReloadActorFeeds() {
    if (window.scrollY > 0) {
      window.scrollTo({ top: -1, behavior: "smooth" });
    }
    await loadActorFeeds({ reload: true });
  }

  async function loadActorLists({ reload = false } = {}) {
    await dataLayer.requests.loadActorLists(profileDid, { reload });
  }

  async function loadActorStarterPacks({ reload = false } = {}) {
    await dataLayer.requests.loadActorStarterPacks(profileDid, { reload });
  }

  async function scrollAndReloadActorStarterPacks() {
    if (window.scrollY > 0) {
      window.scrollTo({ top: -1, behavior: "smooth" });
    }
    await loadActorStarterPacks({ reload: true });
  }

  function createStarterPackButtonTemplate({
    label,
    showPlusIcon,
    testId,
    onClick,
  }) {
    return html`<button
      class="rounded-button rounded-button-primary starter-pack-create-button"
      data-testid=${testId}
      @click=${onClick}
    >
      ${showPlusIcon ? html`<app-icon icon="plus-line"></app-icon>` : ""}
      ${label}
    </button>`;
  }

  function handleCreateStarterPack({ currentUser }) {
    const dialog = document.createElement("starter-pack-wizard-dialog");
    dialog.dataLayer = dataLayer;
    dialog.addEventListener("starter-pack-create", async (event) => {
      const { data, successCallback, errorCallback } = event.detail;
      try {
        const starterPack = await dataLayer.mutations.createStarterPack(data);
        successCallback();
        showToast("Starter pack created", { style: "success" });
        window.router.go(
          linkToStarterPack({ ...starterPack, creator: currentUser }),
        );
      } catch (error) {
        errorCallback(error);
      }
    });
    dialog.addEventListener("dialog-closed", () => {
      dialog.remove();
    });
    root.querySelector("main").appendChild(dialog);
    dialog.open();
  }

  async function scrollAndReloadActorLists() {
    if (window.scrollY > 0) {
      window.scrollTo({ top: -1, behavior: "smooth" });
    }
    await loadActorLists({ reload: true });
  }

  async function preloadHiddenFeeds({ isCurrentUser, isLabeler }) {
    const activeTab = state.$activeTab.get();
    const feedsToPreload = getAuthorFeeds({
      isCurrentUser,
      isLabeler,
    }).filter((feed) => feed.feedType !== activeTab);
    for (const feed of feedsToPreload) {
      try {
        await dataLayer.requests.loadNextAuthorFeedPage(
          profileDid,
          feed.feedType,
          {
            limit: AUTHOR_FEED_PAGE_SIZE + 1,
          },
        );
      } catch (error) {
        console.warn(`Failed to preload ${feed.feedType} feed`, error);
      }
    }
  }

  async function reloadActiveTab() {
    const activeTab = state.$activeTab.get();
    if (activeTab === "labeler-settings") {
      await dataLayer.requests.loadLabelerInfo(profileDid);
    } else if (activeTab === "feeds") {
      await loadActorFeeds({ reload: true });
    } else if (activeTab === "lists") {
      await loadActorLists({ reload: true });
    } else if (activeTab === "starter-packs") {
      await loadActorStarterPacks({ reload: true });
    } else {
      await loadAuthorFeed({ reload: true });
    }
  }

  async function refreshProfile() {
    await Promise.all([loadProfile(), reloadActiveTab()]);
  }

  async function loadProfile() {
    await dataLayer.requests.loadDetailedProfile(profileDid);
    return dataLayer.derived.$hydratedDetailedProfiles.get(profileDid);
  }

  async function loadPageData() {
    const profile = await loadProfile();
    if (!profile) {
      return;
    }
    const isLabeler = isLabelerProfile(profile);
    if (isLabelerProfile(profile)) {
      state.$activeTab.set("labeler-settings");
      dataLayer.requests.loadLabelerInfo(profile.did);
    }
    const currentUserDid = isAuthenticated ? dataLayer.api.session.did : null;
    const isCurrentUser = profile.did === currentUserDid;
    if (!profile.viewer?.blocking && !profile.viewer?.blockedBy) {
      loadAuthorFeed({ reload: true });
      preloadHiddenFeeds({ isCurrentUser, isLabeler });
    }
    // Load chat status
    if (isAuthenticated && !isCurrentUser) {
      dataLayer.requests
        .loadProfileChatStatus(profile.did)
        .catch((error) =>
          console.warn("Failed to load profile chat status:", error),
        );
    }
  }

  loadPageData().catch((error) => console.error(error));
}
