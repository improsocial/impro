import { html, render } from "/js/lib/lit-html.js";
import { resolveDidFromHandleOrDid } from "/js/atproto.js";
import { Signal, ReactiveStore } from "/js/signals.js";
import {
  classnames,
  TabScrollMemory,
  StickyFixer,
  canShareUrl,
  shareUrl,
} from "/js/utils.js";
import {
  avatarThumbnailUrl,
  cdnImageUrl,
  isCurateList,
  isModerationList,
  isReferenceList,
} from "/js/dataHelpers.js";
import { postFeedTemplate } from "/js/templates/postFeed.template.js";
import { profileListTemplate } from "/js/templates/profileList.template.js";
import { headerTemplate } from "/js/templates/header.template.js";
import "/js/components/tab-bar.js";
import { fillableIconTemplate } from "/js/templates/fillableIcon.template.js";
import { richTextTemplate } from "/js/templates/richText.template.js";
import {
  bindToPage,
  pageEffect,
  bindPageTitle,
  onPageShow,
} from "/js/router.js";
import {
  linkToProfile,
  linkToStarterPack,
  getPermalinkForList,
} from "/js/navigation.js";
import { FEED_PAGE_SIZE } from "/js/config.js";
import { showToast } from "/js/toasts.js";
import "/js/components/infinite-scroll-container.js";
import "/js/components/context-menu.js";
import "/js/components/context-menu-item.js";
import "/js/components/context-menu-item-group.js";
import "/js/components/edit-list-details-dialog.js";
import "/js/components/manage-list-members-dialog.js";
import "/js/components/pull-to-refresh.js";
import { LIST_AVATAR_FALLBACK_URL } from "/js/avatarFallbacks.js";
import { handleTemplate } from "/js/templates/handle.template.js";

export default async function listDetailView({
  root,
  params,
  context: {
    dataLayer,
    identityResolver,
    isAuthenticated,
    pluginService,
    interactionHandlers,
  },
}) {
  const { handleOrDid, rkey } = params;

  const profileDid = await resolveDidFromHandleOrDid(
    handleOrDid,
    identityResolver,
  );
  const listUri = `at://${profileDid}/app.bsky.graph.list/${rkey}`;

  const {
    postInteractionHandler,
    listInteractionHandler,
    profileInteractionHandler,
    starterPackInteractionHandler,
  } = interactionHandlers;

  const state = new ReactiveStore("listDetailView");
  state.$activeTab = new Signal.State("posts");

  const tabScroll = new TabScrollMemory({
    minScrollY: () => fixedTabBar.getStuckScrollY(),
  });

  function handleTabClick(tab) {
    const currentTab = state.$activeTab.get();
    if (tab === currentTab) return;
    tabScroll.switch(currentTab, tab, () => state.$activeTab.set(tab));
  }

  function listSubscriptionButtonTemplate({ list, listInteractionHandler }) {
    const isMuted = !!list.viewer?.muted;
    const isBlocked = !!list.viewer?.blocked;
    const isSubscribed = isMuted || isBlocked;
    const teststate = isMuted
      ? "muted"
      : isBlocked
        ? "blocked"
        : "not-subscribed";
    return html`
      <button
        class=${classnames("rounded-button", "subscribe-list-button", {
          "rounded-button-primary": !isSubscribed,
          subscribed: isSubscribed,
        })}
        data-testid="subscribe-list-button"
        data-teststate=${teststate}
        @click=${function (e) {
          if (isMuted) {
            listInteractionHandler.handleUnmuteList(list);
            return;
          }
          if (isBlocked) {
            listInteractionHandler.handleUnblockList(list);
            return;
          }
          const menu = this.nextElementSibling;
          menu.open(e.clientX, e.clientY);
        }}
      >
        ${isMuted ? "Unmute list" : isBlocked ? "Unblock list" : "Subscribe"}
      </button>
      <context-menu>
        <context-menu-item
          data-testid="menu-action-list-mute"
          icon="speaker-slash-line"
          @click=${() => listInteractionHandler.handleMuteList(list)}
        >
          Mute accounts
        </context-menu-item>
        <context-menu-item
          data-testid="menu-action-list-block"
          icon="user-x-line"
          @click=${() => listInteractionHandler.handleBlockList(list)}
        >
          Block accounts
        </context-menu-item>
      </context-menu>
    `;
  }

  bindPageTitle(root, () => {
    return dataLayer.derived.$lists.get(listUri)?.name ?? null;
  });

  pageEffect(root, () => {
    const showLessInteractions =
      dataLayer.derived.$showLessInteractions.get(listUri);
    const hiddenPostUris = showLessInteractions.map(
      (interaction) => interaction.item,
    );
    const currentUser = dataLayer.derived.$currentUser.get();
    const list = dataLayer.derived.$lists.get(listUri);
    const listCreator = list?.creator;
    const preferences = dataLayer.derived.$preferences.get();
    const isPinned = preferences?.isFeedPinned(listUri) ?? false;
    const feed = dataLayer.derived.$hydratedFeeds.get(listUri);
    const membersEntry = dataLayer.derived.$listMembers.get(listUri);
    const members = membersEntry?.members ?? null;
    const hasMoreMembers = membersEntry?.cursor != null;
    const activeTab = state.$activeTab.get();
    const isCurate = isCurateList(list);
    const isModeration = isModerationList(list);
    const isReference = isReferenceList(list);
    const isCurrentUserList = listCreator?.did === currentUser?.did;
    const starterPackUri = isReference
      ? dataLayer.derived.$starterPackUriForList.get(listUri)
      : null;
    const showOptOut = isAuthenticated && !isCurrentUserList && isReference;
    const isOptedOut = !!list?.viewer?.referenceListOptOut;
    const listPermalink = list ? getPermalinkForList(list) : null;
    render(
      html`<div id="list-detail-view">
        ${headerTemplate({
          rightItemTemplate: list
            ? () => html`
                ${!isAuthenticated
                  ? ""
                  : isCurate
                    ? html`<button
                        class=${classnames("pin-feed-button", {
                          pinned: isPinned,
                        })}
                        data-testid="pin-list-button"
                        data-teststate=${isPinned ? "pinned" : "not-pinned"}
                        @click=${() =>
                          listInteractionHandler.handlePinList(
                            listUri,
                            !isPinned,
                          )}
                      >
                        ${fillableIconTemplate({
                          icon: "pin",
                          filled: isPinned,
                        })}
                      </button>`
                    : isModeration
                      ? listSubscriptionButtonTemplate({
                          list,
                          listInteractionHandler,
                        })
                      : ""}
                <button
                  class="context-menu-button"
                  @click=${function (e) {
                    const contextMenu = this.nextElementSibling;
                    contextMenu.open(e.clientX, e.clientY);
                  }}
                >
                  <span>...</span>
                </button>
                <context-menu>
                  <context-menu-item-group>
                    <context-menu-item
                      data-testid="menu-action-list-open-in-bsky"
                      icon="open-line"
                      @click=${() => {
                        window.open(listPermalink, "_blank");
                      }}
                    >
                      Open in bsky.app
                    </context-menu-item>
                    ${canShareUrl()
                      ? html`
                          <context-menu-item
                            data-testid="menu-action-list-share-via"
                            icon="share-up-line"
                            @click=${() => shareUrl(listPermalink)}
                          >
                            Share via...
                          </context-menu-item>
                        `
                      : null}
                    <context-menu-item
                      data-testid="menu-action-list-copy-link"
                      icon="link-line"
                      @click=${() => {
                        navigator.clipboard.writeText(listPermalink);
                        showToast("Link copied to clipboard", {
                          style: "success",
                        });
                      }}
                    >
                      Copy link to list
                    </context-menu-item>
                  </context-menu-item-group>
                  ${showOptOut
                    ? html`<context-menu-item-group>
                        <context-menu-item
                          data-testid="menu-action-list-opt-out"
                          data-teststate=${isOptedOut
                            ? "opted-out"
                            : "opted-in"}
                          icon=${isOptedOut ? "undo-line" : "user-x-line"}
                          @click=${() =>
                            isOptedOut
                              ? handleUndoOptOut(list)
                              : handleOptOut(list)}
                        >
                          ${isOptedOut
                            ? "Undo opt-out"
                            : "Opt out of starter pack"}
                        </context-menu-item>
                      </context-menu-item-group>`
                    : ""}
                  ${isCurrentUserList && isReference
                    ? starterPackUri
                      ? html`<context-menu-item-group>
                          <context-menu-item
                            data-testid="menu-action-list-open-starter-pack"
                            icon="edit-pen-2-line"
                            @click=${() =>
                              window.router.go(
                                linkToStarterPack({
                                  uri: starterPackUri,
                                  creator: listCreator,
                                }),
                              )}
                          >
                            Edit starter pack
                          </context-menu-item>
                        </context-menu-item-group>`
                      : ""
                    : isCurrentUserList
                      ? html`<context-menu-item
                            data-testid="menu-action-list-add-people"
                            icon="user-plus-line"
                            @click=${() => handleAddPeople(list)}
                          >
                            Add people to list
                          </context-menu-item>
                          <context-menu-item-group>
                            <context-menu-item
                              data-testid="menu-action-list-edit"
                              icon="edit-pen-2-line"
                              @click=${() => handleEditList(list)}
                            >
                              Edit list details
                            </context-menu-item>
                            <context-menu-item
                              data-testid="menu-action-list-delete"
                              icon="delete-bin-line"
                              @click=${() => handleDeleteList(list)}
                            >
                              Delete list
                            </context-menu-item>
                          </context-menu-item-group>`
                      : ""}
                </context-menu>
              `
            : null,
        })}
        ${!list
          ? html`<main>
              <div
                class="list-detail-header loading-block"
                data-testid="list-detail-loading"
              >
                <div class="list-detail-avatar skeleton-animate"></div>
                <div class="list-detail-header-text">
                  <div class="list-detail-name">
                    &#8203;<span
                      class="detail-header-skeleton-line detail-header-skeleton-name-line skeleton-animate"
                    ></span>
                  </div>
                  <div class="list-detail-creator">
                    &#8203;<span
                      class="detail-header-skeleton-line skeleton-line-shorter skeleton-animate"
                    ></span>
                  </div>
                </div>
              </div>
            </main>`
          : html`<main>
              <pull-to-refresh .onRefresh=${() => refreshList(list)}>
                <div
                  class="list-detail-header"
                  data-testid="list-detail-header"
                >
                  ${list.avatar
                    ? html`<img
                        class="list-detail-avatar"
                        src=${cdnImageUrl(avatarThumbnailUrl(list.avatar))}
                        alt=${list.name}
                      />`
                    : html`<img
                        class="list-detail-avatar"
                        src=${LIST_AVATAR_FALLBACK_URL}
                        alt=${list.name}
                      />`}
                  <div class="list-detail-header-text">
                    <div
                      class="list-detail-name"
                      data-testid="list-detail-name"
                    >
                      ${list.name}
                    </div>
                    ${listCreator
                      ? html`<div
                          class="list-detail-creator"
                          data-testid="list-detail-creator"
                        >
                          ${isModeration
                            ? "Moderation list"
                            : isReference
                              ? starterPackUri
                                ? html`<a
                                    href=${linkToStarterPack({
                                      uri: starterPackUri,
                                      creator: listCreator,
                                    })}
                                    data-testid="list-detail-starter-pack-link"
                                    >Starter pack</a
                                  >`
                                : "Starter pack"
                              : "List"}
                          by
                          ${isCurrentUserList
                            ? "you"
                            : handleTemplate(listCreator.handle)}
                        </div>`
                      : ""}
                  </div>
                </div>
                ${list.description
                  ? html`<div
                      class="list-detail-description"
                      data-testid="list-detail-description"
                    >
                      ${richTextTemplate({
                        text: list.description,
                        facets: list.descriptionFacets ?? [],
                      })}
                    </div>`
                  : ""}
                ${isCurate
                  ? html`<div
                      class="list-detail-tab-bar"
                      data-scroll-lock-sticky
                    >
                      <tab-bar
                        .tabs=${[
                          { value: "posts", label: "Posts" },
                          { value: "people", label: "People" },
                        ]}
                        active-tab=${activeTab}
                        full-width
                        @tab-click=${(event) => handleTabClick(event.detail)}
                      ></tab-bar>
                    </div>`
                  : html`<hr />`}
                <div
                  class="list-tab-content"
                  data-testid="list-tab-content"
                  data-teststate=${activeTab}
                >
                  ${isCurate
                    ? html`<div
                        class="feed-container"
                        ?hidden=${activeTab !== "posts"}
                      >
                        ${postFeedTemplate({
                          feed,
                          currentUser,
                          isAuthenticated,
                          hiddenPostUris,
                          onLoadMore: () => loadFeed(),
                          postInteractionHandler,
                          pluginService,
                          showEndMessage: true,
                        })}
                        ${feed?.feed?.length === 0 && isCurrentUserList
                          ? html`<button
                              class="rounded-button rounded-button-primary list-empty-add-people-button"
                              data-testid="list-empty-add-people-button"
                              @click=${() => handleAddPeople(list)}
                            >
                              <app-icon icon="user-plus-line"></app-icon> Add
                              people to list
                            </button>`
                          : ""}
                      </div>`
                    : ""}
                  <div
                    class="feed-container"
                    ?hidden=${isCurate && activeTab === "posts"}
                  >
                    ${profileListTemplate({
                      profiles: members,
                      hasMore: hasMoreMembers,
                      onLoadMore: () => loadMembers(),
                      emptyMessage: "This list has no members.",
                      isAuthenticated,
                      currentUserDid: currentUser?.did ?? null,
                      profileInteractionHandler,
                      pluginService,
                      ...(isModeration ? { rightItemTemplate: null } : {}),
                    })}
                    ${members?.length === 0 && isCurrentUserList
                      ? html`<button
                          class="rounded-button rounded-button-primary list-empty-add-people-button"
                          data-testid="list-empty-add-people-button"
                          @click=${() => handleAddPeople(list)}
                        >
                          <app-icon icon="user-plus-line"></app-icon> Add people
                          to list
                        </button>`
                      : ""}
                  </div>
                </div>
              </pull-to-refresh>
            </main>`}
      </div>`,
      root,
    );
  });

  const fixedHeader = new StickyFixer(() => root.querySelector("header"));
  onPageShow(root, () => fixedHeader.start());
  const fixedTabBar = new StickyFixer(() =>
    root.querySelector(".list-detail-tab-bar"),
  );
  onPageShow(root, () => fixedTabBar.start());

  async function handleOptOut(list) {
    const optedOut = await starterPackInteractionHandler.handleOptOut(list);
    if (optedOut) loadMembers({ reload: true }).catch(console.warn);
  }

  async function handleUndoOptOut(list) {
    const undone = await starterPackInteractionHandler.handleUndoOptOut(list);
    if (undone) loadMembers({ reload: true }).catch(console.warn);
  }

  async function handleDeleteList(list) {
    const deleted = await listInteractionHandler.handleDeleteList(list);
    if (!deleted) return;
    const fallbackRoute = list.creator ? linkToProfile(list.creator) : "/";
    window.router.back({ fallbackRoute });
  }

  function handleAddPeople(list) {
    const dialog = document.createElement("manage-list-members-dialog");
    dialog.dataLayer = dataLayer;
    dialog.list = list;
    let reloadTimeout = null;
    dialog.addEventListener("dialog-closed", () => {
      clearTimeout(reloadTimeout);
      dialog.remove();
    });
    dialog.addEventListener("members-changed", () => {
      if (!isCurateList(list) || userHasScrolled) return;
      clearTimeout(reloadTimeout);
      reloadTimeout = setTimeout(() => {
        if (userHasScrolled) return;
        loadFeed({ reload: true });
      }, 1000); // 1 sec delay for appview update
    });
    root.querySelector("main").appendChild(dialog);
    dialog.open();
  }

  async function handleEditList(list) {
    const dialog = document.createElement("edit-list-details-dialog");
    dialog.addEventListener("list-save", async (event) => {
      const { listUpdates, successCallback, errorCallback } = event.detail;
      try {
        await dataLayer.mutations.updateList(list, listUpdates);
        showToast("List updated");
        successCallback();
      } catch (error) {
        errorCallback(error);
      }
    });
    dialog.addEventListener("edit-list-details-closed", () => {
      dialog.remove();
    });
    root.querySelector("main").appendChild(dialog);
    dialog.setList(list);
    dialog.open();
  }

  async function loadFeed({ reload = false } = {}) {
    await dataLayer.requests.loadNextFeedPage(
      { type: "list", uri: listUri },
      { reload, limit: FEED_PAGE_SIZE + 1 },
    );
  }

  async function loadMembers({ reload = false } = {}) {
    await dataLayer.requests.loadListMembers(listUri, { reload });
  }

  async function refreshList(list) {
    await Promise.all([
      dataLayer.requests.loadList(listUri),
      loadMembers({ reload: true }),
      isCurateList(list) ? loadFeed({ reload: true }) : null,
    ]);
  }

  async function loadPageData() {
    await dataLayer.requests.loadList(listUri);
    const list = dataLayer.derived.$lists.get(listUri);
    const requests = [loadMembers({ reload: true })];
    if (isReferenceList(list)) {
      requests.push(
        dataLayer.requests.loadStarterPackUriForList(list).catch(console.warn),
      );
    } else if (isCurateList(list) && !dataLayer.hasCachedFeed(listUri)) {
      requests.push(loadFeed({ reload: true }));
    }
    await Promise.all(requests);
  }

  let userHasScrolled = false;
  const markUserScrolled = () => {
    userHasScrolled = true;
  };
  bindToPage(root, window, "touchmove", markUserScrolled);
  bindToPage(root, window, "wheel", markUserScrolled);
  bindToPage(root, window, "keydown", markUserScrolled);

  const resetUserScrolled = () => {
    userHasScrolled = false;
  };
  onPageShow(root, resetUserScrolled);

  onPageShow(root, ({ action }) => {
    if (action === "restore") return;
    loadPageData();
  });
}
