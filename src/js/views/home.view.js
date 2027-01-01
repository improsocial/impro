import { html, render, repeat } from "/js/lib/lit-html.js";
import { haptics } from "/js/haptics.js";
import { linkToProfile } from "/js/navigation.js";
import { postFeedTemplate } from "/js/templates/postFeed.template.js";
import { headerTemplate } from "/js/templates/header.template.js";
import "/js/components/app-icon.js";
import { floatingComposeButtonTemplate } from "/js/templates/floatingComposeButton.template.js";
import "/js/components/tab-bar.js";
import { PostSeenObserver } from "/js/postSeenObserver.js";
import {
  APP_NAME,
  APP_FULL_NAME,
  FEED_PAGE_SIZE,
  FOLLOWING_FEED_URI,
  LOGGED_OUT_FEED_URI,
} from "/js/config.js";
import {
  bindToPage,
  pageEffect,
  bindPageTitle,
  bindDocumentTitle,
  onPageShow,
  onPageHide,
} from "/js/router.js";
import { showToast } from "/js/toasts.js";
import { Signal, ReactiveStore, SignalSet } from "/js/signals.js";
import {
  getFeedGeneratorProxyUrl,
  getFeedTypeFromUri,
} from "/js/dataHelpers.js";
import { TabScrollMemory, StickyFixer, noop } from "/js/utils.js";
import "/js/components/pull-to-refresh.js";
import { tryAgainButtonTemplate } from "/js/templates/tryAgainButton.template.js";

const requestIdle =
  window.requestIdleCallback?.bind(window) ??
  ((callback) => setTimeout(callback, 200));

const cancelIdle =
  window.cancelIdleCallback?.bind(window) ?? ((handle) => clearTimeout(handle));

export default async function homeView({
  root,
  layout,
  context: {
    dataLayer,
    feedFeedbackService,
    postComposerService,
    isAuthenticated,
    pluginService,
    interactionHandlers,
  },
}) {
  const state = new ReactiveStore("homeView");
  state.$isReloadingFeed = new Signal.State(false);
  state.$materializedFeedUris = new SignalSet();

  if (!isAuthenticated && !dataLayer.derived.$selectedFeedUri.get()) {
    dataLayer.mutations.setSelectedFeedUri(LOGGED_OUT_FEED_URI);
  }

  const postSeenObservers = new Map();

  function syncPostSeenObservers(pinnedItems) {
    if (!isAuthenticated) {
      return;
    }
    const proxyUrls = new Map();
    for (const item of pinnedItems) {
      if (!item.acceptsInteractions && item.uri !== LOGGED_OUT_FEED_URI) {
        continue;
      }
      const proxyUrl = getFeedGeneratorProxyUrl(item);
      if (proxyUrl) {
        proxyUrls.set(item.uri, proxyUrl);
      }
    }
    for (const [feedUri, observer] of postSeenObservers) {
      if (proxyUrls.get(feedUri) !== observer.feedProxyUrl) {
        observer.disconnect();
        postSeenObservers.delete(feedUri);
      }
    }
    for (const [feedUri, proxyUrl] of proxyUrls) {
      if (!postSeenObservers.has(feedUri)) {
        postSeenObservers.set(
          feedUri,
          new PostSeenObserver(feedFeedbackService, proxyUrl),
        );
      }
    }
  }

  async function handleMenuClick() {
    layout.openSidebar();
  }

  // When supported, replace with: https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollIntoViewIfNeeded
  function scrollIntoViewIfNeeded(element) {
    const isVisible =
      element.getBoundingClientRect().top < window.innerHeight &&
      element.getBoundingClientRect().bottom > 0;
    if (!isVisible) {
      element.scrollIntoView();
    }
  }

  const { postInteractionHandler } = interactionHandlers;

  async function handleShowLess(post, { feedContext, reqId }, feedGenerator) {
    dataLayer.mutations.recordShowLess(post.uri, feedGenerator.uri);
    const feedProxyUrl = getFeedGeneratorProxyUrl(feedGenerator);
    if (feedProxyUrl) {
      feedFeedbackService
        .sendRequestLess({ feedProxyUrl, feedContext, reqId }, post.uri)
        .catch(noop);
    }
    // Scroll to keep the feedback message in view (it might be hidden by the header, but that's okay)
    const feedFeedbackMessageElement = root.querySelector(
      `.feed-item[data-feed-generator-uri="${feedGenerator.uri}"] .feed-feedback-message[data-post-uri="${post.uri}"]`,
    );
    if (feedFeedbackMessageElement) {
      scrollIntoViewIfNeeded(feedFeedbackMessageElement);
    }
  }

  async function handleShowMore(post, { feedContext, reqId }, feedGenerator) {
    const feedProxyUrl = getFeedGeneratorProxyUrl(feedGenerator);
    if (feedProxyUrl) {
      feedFeedbackService
        .sendRequestMore({ feedProxyUrl, feedContext, reqId }, post.uri)
        .catch(noop);
    }
    showToast("Feedback sent to feed operator");
  }

  const feedScroll = new TabScrollMemory();

  async function scrollAndReloadFeed() {
    if (window.scrollY > 0) {
      window.scrollTo({ top: -1, behavior: "smooth" });
    }
    state.$isReloadingFeed.set(true);
    try {
      await loadCurrentFeed({ reload: true });
    } finally {
      state.$isReloadingFeed.set(false);
    }
  }

  async function handleTabClick(feedUri) {
    let currentFeedUri = dataLayer.derived.$selectedFeedUri.get();
    if (feedUri === currentFeedUri) {
      scrollAndReloadFeed();
      return;
    }
    // Switch feed, restoring its saved scroll position
    const switched = await feedScroll.switch(currentFeedUri, feedUri, () => {
      state.$materializedFeedUris.add(currentFeedUri);
      dataLayer.mutations.setSelectedFeedUri(feedUri);
    });
    if (!switched) return;
    if (!dataLayer.hasCachedHomeFeed(feedUri)) {
      await loadCurrentFeed();
    }
    // Trigger post seen checks for the new feed
    const postSeenObserver = postSeenObservers.get(feedUri);
    if (postSeenObserver) {
      postSeenObserver.checkAllIntersections();
    }
  }

  bindToPage(root, window, "select-home-feed", (event) =>
    handleTabClick(event.detail.feedUri),
  );

  function feedErrorTemplate({ feedGenerator }) {
    return html`<div class="error-state" data-testid="feed-error">
      An issue occurred when contacting the feed server.<br />
      Please let the feed owner know about this issue.<br />
      ${feedGenerator.creator
        ? html`<a
              href=${linkToProfile(feedGenerator.creator)}
              data-testid="feed-error-view-profile"
              >View profile</a
            ><br />`
        : ""}
      ${tryAgainButtonTemplate()}
    </div>`;
  }

  function welcomeCardTemplate() {
    return html`<a
      class="community-plugins-link"
      href="/plugins/community"
      data-testid="welcome-card"
    >
      <span class="community-plugins-link-icon"
        ><app-icon icon="widgets-line"></app-icon
      ></span>
      <span class="community-plugins-link-text">
        <span class="community-plugins-link-title"
          >Welcome to ${APP_NAME}!</span
        >
        <span class="community-plugins-link-subtitle"
          >Customize your experience with community plugins</span
        >
      </span>
      <span class="community-plugins-link-arrow"
        ><app-icon icon="chevron-right-line"></app-icon
      ></span>
    </a>`;
  }

  function pinnedItemsErrorTemplate() {
    return html`<div class="error-state" data-testid="pinned-items-error">
      <div>Error loading feeds</div>
      ${tryAgainButtonTemplate()}
    </div>`;
  }

  bindToPage(root, layout, "active-nav-click", (event) => {
    event.preventDefault();
    scrollAndReloadFeed();
  });

  const $currentPinnedItem = new Signal.Computed(() => {
    const pinnedItems = dataLayer.derived.$hydratedPinnedItems.get() ?? [];
    const currentFeedUri = dataLayer.derived.$selectedFeedUri.get();
    return pinnedItems.find((item) => item.uri === currentFeedUri);
  });

  if (isAuthenticated) {
    bindPageTitle(root, () => {
      return $currentPinnedItem.get()?.displayName ?? null;
    });
  } else {
    bindDocumentTitle(root, () => APP_FULL_NAME);
  }

  let materializeIdleHandle = null;

  function scheduleMaterializeFeeds(pinnedItems) {
    if (materializeIdleHandle !== null) return;
    const pending = pinnedItems
      .map((item) => item.uri)
      .filter((uri) => !state.$materializedFeedUris.has(uri));
    if (pending.length === 0) return;
    materializeIdleHandle = requestIdle(() => {
      materializeIdleHandle = null;
      for (const feedUri of pending) {
        state.$materializedFeedUris.add(feedUri);
      }
    });
  }

  function feedContentsTemplate({ item, currentUser }) {
    const feedRequestStatus = dataLayer.requests.statusStore.$statuses.get(
      "loadNextHomeFeedPage-" + item.uri,
    );
    const feed = dataLayer.derived.$hydratedHomeFeeds.get(item.uri);
    if (feedRequestStatus.error && !feed) {
      return feedErrorTemplate({ feedGenerator: item });
    }
    const hiddenPostUris = dataLayer.derived.$showLessInteractions
      .get(item.uri)
      .map((interaction) => interaction.item);
    return postFeedTemplate({
      feed,
      loadMoreError: feedRequestStatus.error,
      currentUser,
      isAuthenticated,
      feedGenerator: item,
      hiddenPostUris,
      postInteractionHandler,
      onClickShowLess: (post, attribution) =>
        handleShowLess(post, attribution, item),
      onClickShowMore: (post, attribution) =>
        handleShowMore(post, attribution, item),
      enableFeedFeedback:
        item.acceptsInteractions || item.uri === LOGGED_OUT_FEED_URI,
      onLoadMore: () => loadCurrentFeed(),
      pluginService,
      showEndMessage: true,
    });
  }

  // Map of feed items -> feed attributions for postSeenObserver
  const $feedAttributionsByFeedUri = new Signal.Computed(() => {
    const pinnedItems = dataLayer.derived.$hydratedPinnedItems.get() ?? [];
    return new Map(
      pinnedItems.map((item) => [
        item.uri,
        new Map(
          (dataLayer.derived.$hydratedHomeFeeds.get(item.uri)?.feed ?? []).map(
            (feedItem) => [
              feedItem.post.uri,
              {
                feedContext: feedItem.feedContext ?? null,
                reqId: feedItem.reqId ?? null,
              },
            ],
          ),
        ),
      ]),
    );
  });

  pageEffect(root, () => {
    const currentUser = dataLayer.derived.$currentUser.get();
    const pinnedItems = dataLayer.derived.$hydratedPinnedItems.get();
    const pinnedItemsRequestStatus =
      dataLayer.requests.statusStore.$statuses.get("loadPinnedItems");
    const currentFeedUri = dataLayer.derived.$selectedFeedUri.get();
    const currentFeedRequestStatus =
      dataLayer.requests.statusStore.$statuses.get(
        "loadNextHomeFeedPage-" + currentFeedUri,
      );
    const isLoading =
      currentFeedRequestStatus.loading &&
      state.$isReloadingFeed.get() &&
      !!dataLayer.derived.$hydratedHomeFeeds.get(currentFeedUri);
    render(
      html`<div id="home-view">
        ${headerTemplate({
          showLoadingSpinner: isLoading,
          leftButton: "menu",
          onClickMenuButton: () => handleMenuClick(),
          showMenuButtonAvatar: isAuthenticated,
          menuButtonUser: currentUser,
          rightItemTemplate: () => html`
            <a
              class="icon-button feeds-button"
              href="/feeds"
              aria-label="Feeds"
              data-testid="feeds-button"
            >
              <app-icon icon="hashtag-line"></app-icon>
            </a>
          `,
          bottomItemTemplate: () => html`
            <tab-bar
              .tabs=${(pinnedItems ?? []).map((item) => ({
                value: item.uri,
                label: item.displayName,
              }))}
              active-tab=${currentFeedUri}
              @tab-click=${(event) => handleTabClick(event.detail)}
            ></tab-bar>
          `,
        })}
        <main>
          <pull-to-refresh
            .onRefresh=${() => loadCurrentFeed({ reload: true })}
          >
            ${!isAuthenticated ? welcomeCardTemplate() : ""}
            ${!pinnedItems && pinnedItemsRequestStatus.error
              ? pinnedItemsErrorTemplate()
              : // show the selected feed's skeleton while pinned items are loading
                repeat(
                  pinnedItems ?? [{ uri: currentFeedUri }],
                  (item) => item.uri,
                  (item) => {
                    const isMaterialized =
                      item.uri === currentFeedUri ||
                      state.$materializedFeedUris.has(item.uri);
                    return html`<div
                      class="feed-container"
                      ?hidden=${currentFeedUri !== item.uri}
                    >
                      ${!pinnedItems
                        ? postFeedTemplate({ feed: null })
                        : isMaterialized
                          ? feedContentsTemplate({ item, currentUser })
                          : null}
                    </div>`;
                  },
                )}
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
    if (pinnedItems) {
      syncPostSeenObservers(pinnedItems);
    }
    if (postSeenObservers.size > 0) {
      const feedAttributionsByFeedUri = $feedAttributionsByFeedUri.get();
      root.querySelectorAll(".feed-item").forEach((feedItem) => {
        const { feedGeneratorUri, postUri } = feedItem.dataset;
        if (feedGeneratorUri) {
          const postSeenObserver = postSeenObservers.get(feedGeneratorUri);
          if (postSeenObserver) {
            const attribution = feedAttributionsByFeedUri
              .get(feedGeneratorUri)
              ?.get(postUri) ?? { feedContext: null, reqId: null };
            postSeenObserver.register(feedItem, postUri, attribution);
          }
        }
      });
    }
    if (pinnedItems) {
      scheduleMaterializeFeeds(pinnedItems);
    }
  });

  const fixedHeader = new StickyFixer(() => root.querySelector("header"));
  onPageShow(root, () => fixedHeader.start());

  async function loadCurrentFeed({ reload = false } = {}) {
    const currentFeedUri = dataLayer.derived.$selectedFeedUri.get();
    await dataLayer.requests.loadNextHomeFeedPage(
      { type: getFeedTypeFromUri(currentFeedUri), uri: currentFeedUri },
      { reload, limit: FEED_PAGE_SIZE + 1 },
    );
  }

  async function preloadHiddenFeeds(pinnedItems) {
    const currentFeedUri = dataLayer.derived.$selectedFeedUri.get();
    const itemsToPreload = pinnedItems
      .filter((item) => item.uri !== currentFeedUri)
      .slice(0, 5)
      .filter((item) => !dataLayer.hasCachedHomeFeed(item.uri));
    for (const item of itemsToPreload) {
      try {
        await dataLayer.requests.loadNextHomeFeedPage(item, {
          limit: FEED_PAGE_SIZE + 1,
        });
      } catch (error) {
        console.warn(`Failed to preload feed ${item.uri}`, error);
      }
    }
  }

  // If /intent/compose, open the post composer and redirect to root. One-time,
  // so revisiting the cached page doesn't reopen it.
  if (window.location.pathname === "/intent/compose" && isAuthenticated) {
    dataLayer.declarative.ensureCurrentUser().then((currentUser) => {
      const initialText = new URLSearchParams(window.location.search).get(
        "text",
      );
      postComposerService.composePost({
        currentUser,
        initialText,
      });
      window.history.replaceState(null, "", "/");
    });
  }

  async function loadPageData() {
    const [pinnedItems, initialFeedUri] = await Promise.all([
      dataLayer.declarative.ensurePinnedItems(),
      loadInitialFeed(),
    ]);
    preloadHiddenFeeds(pinnedItems);
    // Loading pinned items moves the selection to the first pinned item if
    // it isn't pinned or its feed couldn't be loaded
    const currentFeedUri = dataLayer.derived.$selectedFeedUri.get();
    if (
      currentFeedUri !== initialFeedUri &&
      !dataLayer.hasCachedHomeFeed(currentFeedUri)
    ) {
      await loadCurrentFeed();
    }
  }

  async function loadInitialFeed() {
    const preferences =
      await dataLayer.preferencesProvider.requirePreferences();
    if (!dataLayer.derived.$selectedFeedUri.get()) {
      dataLayer.mutations.setSelectedFeedUri(
        preferences.getPinnedFeeds()[0]?.value ?? FOLLOWING_FEED_URI,
      );
    }
    const selectedFeedUri = dataLayer.derived.$selectedFeedUri.get();
    if (!preferences.isFeedPinned(selectedFeedUri)) {
      return null;
    }
    if (!dataLayer.hasCachedHomeFeed(selectedFeedUri)) {
      await loadCurrentFeed();
    }
    return selectedFeedUri;
  }

  onPageShow(root, () => {
    loadPageData().catch((error) => console.error(error));
    for (const observer of postSeenObservers.values()) {
      observer.connect();
    }
  });

  onPageHide(root, () => {
    for (const observer of postSeenObservers.values()) {
      observer.disconnect();
    }
    if (materializeIdleHandle !== null) {
      cancelIdle(materializeIdleHandle);
      materializeIdleHandle = null;
    }
  });
}
