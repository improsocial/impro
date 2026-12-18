import { html, keyed, render } from "/js/lib/lit-html.js";
import "/js/components/app-icon.js";
import { headerTemplate } from "/js/templates/header.template.js";
import { avatarTemplate } from "/js/templates/avatar.template.js";
import { profileBadgesTemplate } from "/js/templates/profileBadges.template.js";
import { classnames, TabScrollMemory, StickyFixer } from "/js/utils.js";
import { getDisplayName, MISSING_HANDLE } from "/js/dataHelpers.js";
import { Signal, ReactiveStore, SignalSet } from "/js/signals.js";
import { linkToProfile, linkToProfileByDid } from "/js/navigation.js";
import { smallPostTemplate } from "/js/templates/smallPost.template.js";
import {
  bindToPage,
  pageEffect,
  bindPageTitle,
  onPageShow,
} from "/js/router.js";
import { fillableIconTemplate } from "/js/templates/fillableIcon.template.js";
import "/js/components/container-link.js";
import "/js/components/tab-bar.js";
import "/js/components/advanced-search-dialog.js";
import {
  readSearchFiltersFromUrl,
  writeSearchFiltersToUrl,
  hasActiveSearchFilters,
  countActiveSearchFilters,
  serializeSearchFiltersKey,
  describeActiveFilters,
} from "/js/searchFilters.js";
import { profileListTemplate } from "/js/templates/profileList.template.js";
import { starterPackListTemplate } from "/js/templates/starterPackList.template.js";
import { feedGeneratorListTemplate } from "/js/templates/feedGeneratorList.template.js";
import { paginatedListTemplate } from "/js/templates/paginatedList.template.js";
import { handleTemplate } from "/js/templates/handle.template.js";

export default async function searchView({
  root,
  layout,
  context: { dataLayer, isAuthenticated, pluginService, interactionHandlers },
}) {
  function getUrlQuery() {
    return (new URLSearchParams(window.location.search).get("q") ?? "").trim();
  }

  const initialQuery = getUrlQuery();
  const initialFilters = isAuthenticated
    ? readSearchFiltersFromUrl(new URLSearchParams(window.location.search))
    : {};
  const state = new ReactiveStore("searchView");
  state.$activeTab = new Signal.State("top");
  state.$inputValue = new Signal.State(initialQuery);
  state.$committedQuery = new Signal.State(initialQuery);
  state.$filters = new Signal.State(initialFilters);
  state.$stagedAuthorMode = new Signal.State(null);
  state.$showTypeahead = new Signal.State(false);
  state.$recentProfilesLoading = new Signal.State(true);
  state.$visitedTabs = new SignalSet();

  const tabScroll = new TabScrollMemory();
  const loadedTabs = new Set();

  const TAB_LOADERS = {
    profiles: (query) =>
      dataLayer.requests.loadProfileSearch(query, { limit: 25 }),
    top: (query, filters) =>
      dataLayer.requests.loadPostSearchTop(query, { limit: 25, filters }),
    latest: (query, filters) =>
      dataLayer.requests.loadPostSearchLatest(query, { limit: 25, filters }),
    feeds: (query) => dataLayer.requests.loadFeedSearch(query, { limit: 15 }),
    starterPacks: (query) =>
      dataLayer.requests.loadStarterPackSearch(query, { limit: 25 }),
  };

  const TAB_STATUS_PREFIXES = {
    profiles: "loadProfileSearch-",
    top: "loadPostSearchTop-",
    latest: "loadPostSearchLatest-",
    feeds: "loadFeedSearch-",
    starterPacks: "loadStarterPackSearch-",
  };

  function getTabStatusKey(tab, query, filters) {
    if (tab === "top" || tab === "latest") {
      return (
        TAB_STATUS_PREFIXES[tab] + serializeSearchFiltersKey(query, filters)
      );
    }
    return TAB_STATUS_PREFIXES[tab] + query;
  }

  function loadTabIfNeeded(tab) {
    const query = state.$committedQuery.get();
    const filters = state.$filters.get();
    const hasFilters = hasActiveSearchFilters(filters);
    if (!query && !hasFilters) return;
    if (!isAuthenticated) {
      tab = "profiles";
    } else if (!query && hasFilters && tab !== "top" && tab !== "latest") {
      tab = "top";
      state.$activeTab.set("top");
    }
    if (loadedTabs.has(tab)) return;
    loadedTabs.add(tab);
    TAB_LOADERS[tab](query, filters)
      .then(() => {
        if (
          dataLayer.requests.statusStore.getError(
            getTabStatusKey(tab, query, filters),
          )
        ) {
          loadedTabs.delete(tab);
        }
      })
      .catch((error) => {
        loadedTabs.delete(tab);
        console.error("Failed to load search results", error);
      });
  }

  function loadTypeahead(query) {
    dataLayer.requests
      .loadSearchTypeahead(query, { limit: 8 })
      .catch((error) => console.warn("Typeahead search failed", error));
  }

  function resetSearchState({ keepFilters = false } = {}) {
    state.$inputValue.set("");
    state.$showTypeahead.set(false);
    state.$committedQuery.set("");
    if (!keepFilters) {
      state.$filters.set({});
      state.$stagedAuthorMode.set(null);
    }
    loadedTabs.clear();
    tabScroll.clear();
    state.$visitedTabs.clear();
    const url = new URL(window.location);
    url.searchParams.delete("q");
    if (!keepFilters) {
      writeSearchFiltersToUrl(url, {});
    }
    window.history.replaceState({}, "", url);
    dataLayer.requests.loadSearchTypeahead("");
    dataLayer.requests.loadProfileSearch("");
    if (isAuthenticated) {
      dataLayer.requests.loadPostSearchTop("");
      dataLayer.requests.loadPostSearchLatest("");
      dataLayer.requests.loadFeedSearch("");
    }
    if (isAuthenticated) {
      dataLayer.requests.loadStarterPackSearch("");
    }
  }

  function handleInput(value) {
    const trimmed = value.trim();
    if (!trimmed) {
      resetSearchState({ keepFilters: true });
      state.$inputValue.set(value);
      if (hasActiveSearchFilters(state.$filters.get())) {
        loadTabIfNeeded(state.$activeTab.get());
      }
      return;
    }
    state.$inputValue.set(value);
    state.$showTypeahead.set(true);
    loadTypeahead(trimmed);
  }

  function applySearchAndFilters(query, filters) {
    const trimmed = (query || "").trim();
    const nextFilters = filters || {};
    const hasFilters = hasActiveSearchFilters(nextFilters);
    if (!trimmed && !hasFilters) {
      resetSearchState();
      return;
    }
    if (trimmed && isAuthenticated) {
      dataLayer.mutations
        .addRecentSearch(trimmed, nextFilters)
        .catch(console.warn);
    }
    state.$inputValue.set(trimmed);
    state.$showTypeahead.set(false);
    state.$committedQuery.set(trimmed);
    state.$filters.set(nextFilters);
    state.$stagedAuthorMode.set(null);
    const url = new URL(window.location);
    if (trimmed) {
      url.searchParams.set("q", trimmed);
    } else {
      url.searchParams.delete("q");
    }
    writeSearchFiltersToUrl(url, nextFilters);
    window.history.replaceState({}, "", url);
    loadedTabs.clear();
    tabScroll.clear();
    state.$visitedTabs.clear();
    if (
      !trimmed &&
      hasFilters &&
      state.$activeTab.get() !== "top" &&
      state.$activeTab.get() !== "latest"
    ) {
      state.$activeTab.set("top");
    }
    loadTabIfNeeded(state.$activeTab.get());
    root.querySelector(".search-input")?.blur();
  }

  function withStagedAuthor(filters) {
    const stagedAuthorMode = state.$stagedAuthorMode.get();
    if (!stagedAuthorMode) return filters;
    const next = { ...filters };
    delete next.from;
    delete next.following;
    if (stagedAuthorMode === "me") {
      next.from = "me";
    } else {
      next.following = "true";
    }
    return next;
  }

  function getFiltersWithStagedAuthor() {
    return withStagedAuthor(state.$filters.get());
  }

  function commitSearch() {
    applySearchAndFilters(
      state.$inputValue.get(),
      getFiltersWithStagedAuthor(),
    );
  }

  function openFiltersDialog() {
    if (!isAuthenticated) return;
    const dialog = document.createElement("advanced-search-dialog");
    dialog.setInitialState({
      query: state.$inputValue.get(),
      filters: getFiltersWithStagedAuthor(),
    });
    dialog.addEventListener("advanced-search-apply", (e) => {
      applySearchAndFilters(e.detail.query, e.detail.filters);
      dialog.remove();
    });
    dialog.addEventListener("advanced-search-dialog-closed", () => {
      dialog.remove();
    });
    document.body.appendChild(dialog);
    dialog.open();
  }

  function toggleAuthorFilter(authorMode) {
    const query = state.$inputValue.get();
    if (!query.trim() && !hasActiveSearchFilters(state.$filters.get())) {
      state.$stagedAuthorMode.set(
        state.$stagedAuthorMode.get() === authorMode ? null : authorMode,
      );
      return;
    }
    const next = { ...getFiltersWithStagedAuthor() };
    const wasActive =
      authorMode === "me" ? next.from === "me" : next.following === "true";
    delete next.from;
    delete next.following;
    if (!wasActive) {
      delete next.author;
      if (authorMode === "me") {
        next.from = "me";
      } else {
        next.following = "true";
      }
    }
    applySearchAndFilters(query, next);
  }

  function removeFilterKey(key) {
    const next = { ...state.$filters.get() };
    delete next[key];
    applySearchAndFilters(state.$inputValue.get(), next);
  }

  function handleClearSearch() {
    resetSearchState();
    root.querySelector(".search-input")?.focus();
  }

  function handleRecentSearchSelect(entry) {
    const hasSavedAuthor =
      entry.filters.author || entry.filters.from || entry.filters.following;
    applySearchAndFilters(
      entry.q,
      hasSavedAuthor ? entry.filters : withStagedAuthor(entry.filters),
    );
  }

  function handleRecentSearchRemove(entry) {
    dataLayer.mutations
      .removeRecentSearch(entry.q, entry.filters)
      .catch(console.warn);
  }

  function handleRecentProfileRecord(did) {
    if (!isAuthenticated) return;
    dataLayer.mutations.addRecentSearchProfile(did).catch(console.warn);
  }

  function handleRecentProfileRemove(did) {
    dataLayer.mutations.removeRecentSearchProfile(did).catch(console.warn);
  }

  function isRecentProfileVisible(profile) {
    if (!profile) return false;
    if (profile.viewer?.blocking || profile.viewer?.blockedBy) return false;
    if (profile.handle === MISSING_HANDLE) return false;
    if ((profile.labels ?? []).some((label) => label.val === "!takendown")) {
      return false;
    }
    return true;
  }

  async function hydrateAndPruneRecentProfiles() {
    try {
      if (!isAuthenticated) return;
      try {
        await dataLayer.preferencesProvider.requirePreferences();
      } catch (error) {
        console.warn("Failed to load recent search profiles", error);
        return;
      }
      const entries = dataLayer.derived.$recentSearchProfiles.get() ?? [];
      if (entries.length === 0) return;
      const dids = entries.map((entry) => entry.did);
      try {
        await dataLayer.declarative.ensureProfiles(dids);
      } catch (error) {
        console.warn("Failed to load recent search profiles", error);
        return;
      }
      const hydrated = dataLayer.derived.$recentSearchProfiles.get() ?? [];
      const fetchedDids = new Set(dids);
      const prunedDids = hydrated
        .filter(
          (entry) =>
            fetchedDids.has(entry.did) &&
            !isRecentProfileVisible(entry.profile),
        )
        .map((entry) => entry.did);
      if (prunedDids.length > 0) {
        dataLayer.mutations
          .removeRecentSearchProfiles(prunedDids)
          .catch(console.warn);
      }
    } finally {
      state.$recentProfilesLoading.set(false);
    }
  }

  function loadPageData() {
    const query = new URLSearchParams(window.location.search);
    const tab = query.get("tab");
    if (tab && (tab !== "starterPacks" || isAuthenticated)) {
      state.$activeTab.set(tab === "posts" ? "top" : tab);
    }
    const urlFilters = isAuthenticated ? readSearchFiltersFromUrl(query) : {};
    state.$filters.set(urlFilters);
    const q = getUrlQuery();
    if (q || hasActiveSearchFilters(urlFilters)) {
      state.$inputValue.set(q);
      state.$showTypeahead.set(false);
      state.$committedQuery.set(q);
      loadedTabs.clear();
      tabScroll.clear();
      state.$visitedTabs.clear();
      loadTabIfNeeded(state.$activeTab.get());
    }
    hydrateAndPruneRecentProfiles();
  }

  function handleTabChange(tab) {
    if (tab === state.$activeTab.get()) {
      if (window.scrollY > 0) {
        window.scrollTo({ top: -1, behavior: "smooth" });
      }
      return;
    }
    const currentTab = state.$activeTab.get();
    tabScroll.switch(currentTab, tab, () => {
      state.$visitedTabs.add(currentTab);
      state.$activeTab.set(tab);
      loadTabIfNeeded(tab);
    });
  }

  async function loadMoreProfiles() {
    const cursor = dataLayer.derived.$profileSearchCursor.get();
    if (!cursor) return;
    await dataLayer.requests.loadProfileSearch(state.$committedQuery.get(), {
      limit: 25,
      cursor,
    });
  }

  async function loadMoreTopPosts() {
    const cursor = dataLayer.derived.$postSearchCursorTop.get();
    if (!cursor) return;
    await dataLayer.requests.loadPostSearchTop(state.$committedQuery.get(), {
      limit: 25,
      cursor,
      filters: state.$filters.get(),
    });
  }

  async function loadMoreLatestPosts() {
    const cursor = dataLayer.derived.$postSearchCursorLatest.get();
    if (!cursor) return;
    await dataLayer.requests.loadPostSearchLatest(state.$committedQuery.get(), {
      limit: 25,
      cursor,
      filters: state.$filters.get(),
    });
  }

  async function loadMoreFeeds() {
    const cursor = dataLayer.derived.$feedSearchCursor.get();
    if (!cursor) return;
    await dataLayer.requests.loadFeedSearch(state.$committedQuery.get(), {
      limit: 15,
      cursor,
    });
  }

  async function loadMoreStarterPacks() {
    const cursor = dataLayer.derived.$starterPackSearchCursor.get();
    if (!cursor) return;
    await dataLayer.requests.loadStarterPackSearch(
      state.$committedQuery.get(),
      { limit: 25, cursor },
    );
  }

  const {
    postInteractionHandler,
    feedInteractionHandler,
    profileInteractionHandler,
  } = interactionHandlers;

  function typeaheadTemplate({ query, profiles, onCommit }) {
    return html`<div class="search-typeahead">
      <button
        class="search-typeahead-row search-typeahead-search-row"
        data-testid="search-typeahead-search-row"
        @click=${() => onCommit()}
      >
        <div class="search-typeahead-icon">
          <app-icon icon="search-line"></app-icon>
        </div>
        <div class="search-typeahead-text">${query}</div>
      </button>
      ${profiles === null
        ? html`<div class="search-typeahead-loading">
            <div class="loading-spinner"></div>
          </div>`
        : profiles.map(
            (profile) => html`
              <container-link
                class="search-typeahead-row clickable"
                data-testid="search-typeahead-result"
                href=${linkToProfile(profile)}
                @click=${() => handleRecentProfileRecord(profile.did)}
              >
                ${avatarTemplate({ author: profile, clickAction: "none" })}
                <div class="search-typeahead-text">
                  <div class="search-typeahead-name">
                    ${getDisplayName(profile)}${profileBadgesTemplate({
                      profile,
                    })}
                  </div>
                  <div class="search-typeahead-handle">
                    ${handleTemplate(profile.handle)}
                  </div>
                </div>
              </container-link>
            `,
          )}
    </div>`;
  }

  function recentSearchRowTemplate(entry) {
    const q = entry.q;
    const filterCount = countActiveSearchFilters(entry.filters);
    return html`<div class="search-recent-row" data-testid="search-recent-row">
      <button
        type="button"
        class="search-typeahead-row search-recent-row-button"
        data-testid="search-recent-row-button"
        @click=${() => handleRecentSearchSelect(entry)}
      >
        <div class="search-typeahead-icon">
          <app-icon icon="search-line"></app-icon>
        </div>
        <div class="search-typeahead-text">${q}</div>
        ${filterCount > 0
          ? html`<div
              class="search-recent-filter-count"
              data-testid="search-recent-filter-count"
            >
              ${filterCount} ${filterCount === 1 ? "filter" : "filters"}
            </div>`
          : ""}
      </button>
      <button
        type="button"
        class="icon-button search-recent-remove-button"
        data-testid="search-recent-remove-button"
        aria-label="Remove ${q}"
        @mousedown=${(event) => event.preventDefault()}
        @click=${(event) => {
          event.stopPropagation();
          handleRecentSearchRemove(entry);
        }}
      >
        <app-icon icon="close-line"></app-icon>
      </button>
    </div>`;
  }

  function recentProfileTileTemplate(profile) {
    return html`<container-link
      class="search-recent-profile clickable"
      data-testid="search-recent-profile"
      href=${linkToProfileByDid(profile.did)}
      @click=${() => handleRecentProfileRecord(profile.did)}
    >
      ${avatarTemplate({ author: profile, clickAction: "none" })}
      <div class="search-recent-profile-name">
        ${getDisplayName(profile)}${profileBadgesTemplate({ profile })}
      </div>
      <button
        type="button"
        class="embed-preview-close-button search-recent-profile-remove"
        data-testid="search-recent-profile-remove"
        aria-label="Remove ${getDisplayName(profile)}"
        @click=${(event) => {
          event.stopPropagation();
          handleRecentProfileRemove(profile.did);
        }}
      >
        <app-icon icon="close-line"></app-icon>
      </button>
    </container-link>`;
  }

  function recentProfileSkeletonTemplate() {
    return html`<div
      class="search-recent-profile search-recent-profile-skeleton"
      data-testid="search-recent-profile-skeleton"
    >
      <div
        class="skeleton-avatar skeleton-animate search-recent-profile-skeleton-avatar"
      ></div>
      <div class="search-recent-profile-name">
        &#8203;<span
          class="skeleton-line-shorter skeleton-animate search-recent-profile-skeleton-name-line"
        ></span>
      </div>
    </div>`;
  }

  function recentSearchesTemplate({ terms, profileItems }) {
    return html`<div class="search-landing" data-testid="search-recent">
      <div class="search-recent-heading">Recent searches</div>
      ${profileItems.length > 0
        ? html`<div class="search-recent-profiles">
            ${profileItems.map((item) =>
              keyed(
                item.did,
                item.profile
                  ? recentProfileTileTemplate(item.profile)
                  : recentProfileSkeletonTemplate(),
              ),
            )}
          </div>`
        : ""}
      ${terms.map((entry) => recentSearchRowTemplate(entry))}
    </div>`;
  }

  function searchLoadingTemplate() {
    return html`<div
      class="feed-loading-indicator loading-block"
      data-testid="search-loading"
    >
      <div class="loading-spinner"></div>
    </div>`;
  }

  function postSearchResultsTemplate({
    status,
    postSearchResults,
    postSearchHasMore,
    onLoadMore,
    currentUser,
  }) {
    if (!postSearchResults && status.loading) {
      return searchLoadingTemplate();
    }
    if (status.error) {
      return html`<div class="search-status-message error">
        Failed to search posts
        ${status.error.message ? html`(${status.error.message})` : ""}.
      </div>`;
    }
    if (!postSearchResults || postSearchResults.length === 0) {
      return html`<div class="search-status-message" data-testid="empty-state">
        No posts found.
      </div>`;
    }
    return paginatedListTemplate({
      items: postSearchResults,
      renderItem: (post) =>
        html`<div class="feed-item" data-post-uri="${post.uri}">
          ${smallPostTemplate({
            post,
            currentUser,
            isAuthenticated,
            showReplyToLabel: !!post.record?.reply,
            replyToAuthor: post.record?.reply?.parentAuthor ?? null,
            isUserPost: currentUser?.did === post.author?.did,
            postInteractionHandler,
            pluginService,
          })}
        </div>`,
      hasMore: postSearchHasMore,
      onLoadMore,
    });
  }

  function profileSearchResultsTemplate({
    status,
    profileSearchResults,
    profileSearchHasMore,
    currentUser,
  }) {
    if (!profileSearchResults && status.loading) {
      return searchLoadingTemplate();
    }
    if (status.error) {
      return html`<div class="search-status-message error">
        Failed to search profiles
        ${status.error.message ? html`(${status.error.message})` : ""}.
      </div>`;
    }
    if (!profileSearchResults || profileSearchResults.length === 0) {
      return html`<div class="search-status-message" data-testid="empty-state">
        No profiles found.
      </div>`;
    }
    return profileListTemplate({
      profiles: profileSearchResults,
      hasMore: profileSearchHasMore,
      onLoadMore: loadMoreProfiles,
      isAuthenticated,
      currentUserDid: currentUser?.did ?? null,
      profileInteractionHandler,
      pluginService,
    });
  }

  function feedSearchResultsTemplate({
    status,
    feedSearchResults,
    feedSearchCursor,
    preferences,
    currentUser,
  }) {
    if (!feedSearchResults && status.loading) {
      return searchLoadingTemplate();
    }
    if (status.error) {
      return html`<div class="search-status-message error">
        Failed to search feeds
        ${status.error.message ? html`(${status.error.message})` : ""}.
      </div>`;
    }
    return feedGeneratorListTemplate({
      feedGenerators: feedSearchResults ?? [],
      cursor: feedSearchCursor,
      currentUserDid: currentUser?.did ?? null,
      onLoadMore: () => loadMoreFeeds(),
      emptyMessage: "No feeds found.",
      showDescription: true,
      rightItemTemplate: (feedGenerator) =>
        pinFeedButtonTemplate({
          feedGenerator,
          isPinned: preferences.isFeedPinned(feedGenerator.uri),
        }),
    });
  }

  function pinFeedButtonTemplate({ feedGenerator, isPinned }) {
    return html`<button
      class=${classnames("rounded-button pin-feed-button", {
        "rounded-button-primary": !isPinned,
        pinned: isPinned,
      })}
      data-testid="pin-feed-button"
      data-teststate=${isPinned ? "pinned" : "not-pinned"}
      @click=${(e) => {
        e.stopPropagation();
        feedInteractionHandler.handlePinFeed(feedGenerator.uri, !isPinned);
      }}
    >
      ${fillableIconTemplate({ icon: "pin", filled: isPinned })}
      ${isPinned ? "Unpin" : "Pin"}
    </button>`;
  }

  function starterPackSearchResultsTemplate({
    status,
    starterPackSearchResults,
    starterPackSearchCursor,
    currentUser,
  }) {
    if (!starterPackSearchResults && status.loading) {
      return searchLoadingTemplate();
    }
    if (status.error) {
      return html`<div class="search-status-message error">
        Failed to search starter packs
        ${status.error.message ? html`(${status.error.message})` : ""}.
      </div>`;
    }
    return starterPackListTemplate({
      starterPacks: starterPackSearchResults ?? [],
      cursor: starterPackSearchCursor,
      currentUser,
      onLoadMore: () => loadMoreStarterPacks(),
      emptyMessage: "No starter packs found.",
      itemTestId: "starter-pack-search-result",
    });
  }

  function getPanelTemplate(tab, committedQuery, filters, currentUser) {
    const status = dataLayer.requests.statusStore.$statuses.get(
      getTabStatusKey(tab, committedQuery, filters),
    );
    switch (tab) {
      case "top":
        return html`<div
          class="search-results-panel search-post-results search-post-results-top"
        >
          ${postSearchResultsTemplate({
            status,
            postSearchResults: dataLayer.derived.$postSearchResultsTop.get(),
            postSearchHasMore: !!dataLayer.derived.$postSearchCursorTop.get(),
            onLoadMore: loadMoreTopPosts,
            currentUser,
          })}
        </div>`;
      case "latest":
        return html`<div
          class="search-results-panel search-post-results search-post-results-latest"
        >
          ${postSearchResultsTemplate({
            status,
            postSearchResults: dataLayer.derived.$postSearchResultsLatest.get(),
            postSearchHasMore:
              !!dataLayer.derived.$postSearchCursorLatest.get(),
            onLoadMore: loadMoreLatestPosts,
            currentUser,
          })}
        </div>`;
      case "feeds":
        return html`<div class="search-results-panel">
          ${feedSearchResultsTemplate({
            status,
            feedSearchResults: dataLayer.derived.$feedSearchResults.get(),
            feedSearchCursor: dataLayer.derived.$feedSearchCursor.get(),
            preferences: dataLayer.derived.$preferences.get(),
            currentUser,
          })}
        </div>`;
      case "starterPacks":
        return html`<div class="search-results-panel">
          ${starterPackSearchResultsTemplate({
            status,
            starterPackSearchResults:
              dataLayer.derived.$starterPackSearchResults.get(),
            starterPackSearchCursor:
              dataLayer.derived.$starterPackSearchCursor.get(),
            currentUser,
          })}
        </div>`;
      default:
        return html`<div class="search-results-panel">
          ${profileSearchResultsTemplate({
            status,
            profileSearchResults: dataLayer.derived.$profileSearchResults.get(),
            profileSearchHasMore:
              !!dataLayer.derived.$profileSearchCursor.get(),
            currentUser,
          })}
        </div>`;
    }
  }

  loadPageData();

  bindToPage(root, layout, "active-nav-click", () => {
    loadPageData();
  });

  bindPageTitle(root, () => "Search");

  pageEffect(root, () => {
    const currentUser = dataLayer.derived.$currentUser.get();
    const inputValue = state.$inputValue.get();
    const showTypeahead = state.$showTypeahead.get();
    const committedQuery = state.$committedQuery.get();
    const filters = state.$filters.get();
    const stagedAuthorMode = state.$stagedAuthorMode.get();
    const hasFilters = hasActiveSearchFilters(filters);
    const activeTab = state.$activeTab.get();
    const trimmedInput = inputValue.trim();
    const mode =
      !trimmedInput && !hasFilters
        ? "placeholder"
        : showTypeahead
          ? "typeahead"
          : "results";

    let bodyTemplate;
    if (mode === "typeahead") {
      bodyTemplate = typeaheadTemplate({
        query: trimmedInput,
        profiles: dataLayer.derived.$searchTypeaheadResults.get(),
        onCommit: commitSearch,
      });
    } else if (mode === "results") {
      const shownTab = isAuthenticated ? activeTab : "profiles";
      const searchTabs = isAuthenticated
        ? trimmedInput
          ? ["top", "latest", "profiles", "feeds", "starterPacks"]
          : ["top", "latest"]
        : ["profiles"];
      bodyTemplate = html`<div class="search-tab-panels">
        ${searchTabs.map(
          (tab) =>
            html`<div class="search-tab-panel" ?hidden=${tab !== shownTab}>
              ${tab === shownTab || state.$visitedTabs.has(tab)
                ? getPanelTemplate(tab, committedQuery, filters, currentUser)
                : null}
            </div>`,
        )}
      </div>`;
    } else {
      const recentTerms = isAuthenticated
        ? dataLayer.derived.$recentSearchTerms.get()
        : [];
      const recentProfilesLoading = state.$recentProfilesLoading.get();
      const recentProfileItems = (
        (isAuthenticated
          ? dataLayer.derived.$recentSearchProfiles.get()
          : null) ?? []
      )
        .map((entry) => ({
          did: entry.did,
          profile: isRecentProfileVisible(entry.profile) ? entry.profile : null,
          pending: !entry.profile && recentProfilesLoading,
        }))
        .filter((item) => item.profile || item.pending);
      const awaitingPreferences =
        isAuthenticated &&
        recentProfilesLoading &&
        dataLayer.derived.$preferences.get() === null;
      if (awaitingPreferences) {
        bodyTemplate = null;
      } else if (recentTerms.length > 0 || recentProfileItems.length > 0) {
        bodyTemplate = recentSearchesTemplate({
          terms: recentTerms,
          profileItems: recentProfileItems,
        });
      } else {
        bodyTemplate = html`<div
          class="empty-state"
          data-testid="search-placeholder"
        >
          <div class="empty-state-icon">
            <app-icon icon="search-line"></app-icon>
          </div>
          <div>
            ${isAuthenticated
              ? "Start typing to search for users, posts, and feeds."
              : html`Start typing to search for users.<br />Sign in to search
                  for posts.`}
          </div>
        </div>`;
      }
    }

    render(
      html`<div id="search-view">
        ${headerTemplate({
          title: "Search",
          leftButton: "menu",
          onClickMenuButton: () => layout.openSidebar(),
          showMenuButtonAvatar: isAuthenticated,
          menuButtonUser: currentUser,
          bottomItemTemplate: () => {
            const activeChips = isAuthenticated
              ? describeActiveFilters(filters)
              : [];
            const isFromMeActive =
              filters.from === "me" || stagedAuthorMode === "me";
            const isFollowingActive =
              filters.following === "true" || stagedAuthorMode === "following";
            return html`
              <div
                class=${classnames("search-input-container", {
                  "has-filters-button": isAuthenticated,
                })}
              >
                <app-icon icon="search-line"></app-icon>
                <input
                  class="search-input"
                  type="search"
                  name="search"
                  aria-label="Search"
                  autocapitalize="none"
                  autocomplete="off"
                  autocorrect="off"
                  enterkeyhint="search"
                  spellcheck="false"
                  placeholder=${isAuthenticated
                    ? "Search for users, posts, and feeds"
                    : "Search for users"}
                  .value=${inputValue}
                  @input=${(event) => {
                    // Prevent events from being picked up by password manager extensions
                    event.stopPropagation();
                    handleInput(event.target.value);
                  }}
                  @keydown=${(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitSearch();
                    }
                  }}
                />
                ${inputValue.length > 0
                  ? html`
                      <button
                        class="search-clear-button"
                        @click=${() => handleClearSearch()}
                      >
                        <app-icon icon="close-line"></app-icon>
                      </button>
                    `
                  : ""}
                ${isAuthenticated
                  ? html`
                      <button
                        class="search-filters-icon-button"
                        data-testid="search-filters-button"
                        aria-label="Search filters"
                        @click=${() => openFiltersDialog()}
                      >
                        <app-icon icon="sliders-line"></app-icon>
                      </button>
                      <div class="search-filter-bar">
                        <button
                          class=${classnames("search-filter-chip", {
                            active: isFromMeActive,
                          })}
                          data-testid="search-filter-from-me"
                          data-teststate=${isFromMeActive
                            ? "active"
                            : "inactive"}
                          @click=${() => toggleAuthorFilter("me")}
                        >
                          Author: Me
                        </button>
                        <button
                          class=${classnames("search-filter-chip", {
                            active: isFollowingActive,
                          })}
                          data-testid="search-filter-following"
                          data-teststate=${isFollowingActive
                            ? "active"
                            : "inactive"}
                          @click=${() => toggleAuthorFilter("following")}
                        >
                          Author: Following
                        </button>
                        ${activeChips.map(
                          (chip) => html`
                            <button
                              class="search-filter-chip active"
                              @click=${() => removeFilterKey(chip.key)}
                            >
                              <span>${chip.label}</span>
                              <app-icon icon="close-line"></app-icon>
                            </button>
                          `,
                        )}
                      </div>
                    `
                  : ""}
                ${mode === "results" && isAuthenticated
                  ? html`
                      <tab-bar
                        .tabs=${trimmedInput
                          ? [
                              { value: "top", label: "Top" },
                              { value: "latest", label: "Latest" },
                              { value: "profiles", label: "People" },
                              { value: "feeds", label: "Feeds" },
                              { value: "starterPacks", label: "Starter Packs" },
                            ]
                          : [
                              { value: "top", label: "Top" },
                              { value: "latest", label: "Latest" },
                            ]}
                        active-tab=${activeTab}
                        @tab-click=${(event) => handleTabChange(event.detail)}
                      ></tab-bar>
                    `
                  : ""}
              </div>
            `;
          },
        })}
        <main>
          <div class="search-results-container">${bodyTemplate}</div>
        </main>
      </div>`,
      root,
    );
  });

  const fixedHeader = new StickyFixer(() => root.querySelector("header"));
  onPageShow(root, () => fixedHeader.start());
}
