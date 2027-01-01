import { html, render } from "/js/lib/lit-html.js";
import { resolveDidFromHandleOrDid } from "/js/atproto.js";
import {
  classnames,
  canShareUrl,
  shareUrl,
  formatLargeNumber,
} from "/js/utils.js";
import {
  avatarThumbnailUrl,
  cdnImageUrl,
  getFeedSource,
} from "/js/dataHelpers.js";
import { getPermalinkForFeed, getPermalinkForFeedUri } from "/js/navigation.js";
import { postFeedTemplate } from "/js/templates/postFeed.template.js";
import "/js/components/infinite-scroll-container.js";
import "/js/components/pull-to-refresh.js";
import { headerTemplate } from "/js/templates/header.template.js";
import { fillableIconTemplate } from "/js/templates/fillableIcon.template.js";
import "/js/components/app-icon.js";
import {
  pageEffect,
  bindPageTitle,
  onPageShow,
  onPageHide,
} from "/js/router.js";
import { PostSeenObserver } from "/js/postSeenObserver.js";
import { FEED_PAGE_SIZE } from "/js/config.js";
import { showToast } from "/js/toasts.js";
import "/js/components/context-menu.js";
import "/js/components/context-menu-item.js";
import "/js/components/context-menu-item-group.js";
import { FEED_AVATAR_FALLBACK_URL } from "/js/avatarFallbacks.js";
import { handleTemplate } from "/js/templates/handle.template.js";

function feedAvatarTemplate({ feedGenerator }) {
  return html`<img
    src=${feedGenerator.avatar
      ? cdnImageUrl(avatarThumbnailUrl(feedGenerator.avatar))
      : FEED_AVATAR_FALLBACK_URL}
    alt=""
    class="feed-avatar"
    data-testid="feed-detail-avatar"
  />`;
}

function feedAvatarSkeletonTemplate() {
  return html`<span
    class="feed-avatar feed-detail-avatar-skeleton skeleton-animate"
    data-testid="feed-detail-avatar-skeleton"
  ></span>`;
}

function feedHeaderTitleSkeletonTemplate() {
  return html`&#8203;<span
      class="skeleton-line-short skeleton-animate feed-detail-header-skeleton-line"
    ></span>`;
}

function feedHeaderSubtitleSkeletonTemplate() {
  return html`&#8203;<span
      class="skeleton-line-shorter skeleton-animate feed-detail-header-skeleton-line"
    ></span>`;
}

function feedLikeCountTemplate({ likeCount }) {
  return html`<span
    class="feed-like-count"
    data-testid="feed-like-count"
    aria-label="${likeCount} ${likeCount === 1 ? "like" : "likes"}"
    ><app-icon icon="heart"></app-icon>${formatLargeNumber(likeCount)}</span
  >`;
}

function feedSubtitleTemplate({ handle, likeCount }) {
  return html`${handle ? handleTemplate(handle) : ""}${handle && likeCount
    ? " · "
    : ""}${likeCount ? feedLikeCountTemplate({ likeCount }) : ""}`;
}

export default async function feedDetailView({
  root,
  params,
  context: {
    dataLayer,
    feedFeedbackService,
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
  const feedUri = `at://${profileDid}/app.bsky.feed.generator/${rkey}`;

  const { postInteractionHandler, feedInteractionHandler } =
    interactionHandlers;

  let postSeenObserver = null;

  function syncPostSeenObserver(feedSource) {
    if (
      postSeenObserver?.feedSource.feedProxyUrl === feedSource?.feedProxyUrl
    ) {
      return;
    }
    postSeenObserver?.disconnect();
    postSeenObserver = feedSource
      ? new PostSeenObserver(feedFeedbackService, feedSource)
      : null;
  }

  bindPageTitle(root, () => {
    return dataLayer.derived.$feedGenerators.get(feedUri)?.displayName ?? null;
  });

  pageEffect(root, () => {
    const showLessInteractions =
      dataLayer.derived.$showLessInteractions.get(feedUri);
    const hiddenPostUris = showLessInteractions.map(
      (interaction) => interaction.item,
    );
    const currentUser = dataLayer.derived.$currentUser.get();
    const feedGenerator = dataLayer.derived.$feedGenerators.get(feedUri);
    const feedName = feedGenerator?.displayName || "";
    const feedAuthor = feedGenerator?.creator;
    const feedAuthorHandle = feedAuthor?.handle;
    const preferences = dataLayer.derived.$preferences.get();
    const isPinned = preferences?.isFeedPinned(feedUri) ?? false;
    const feed = dataLayer.derived.$hydratedFeeds.get(feedUri);
    const feedSource = isAuthenticated ? getFeedSource(feedGenerator) : null;
    render(
      html`<div id="feed-detail-view">
        ${headerTemplate({
          ...(feedGenerator
            ? {
                title: feedName,
                subtitle: feedSubtitleTemplate({
                  handle: feedAuthorHandle,
                  likeCount: feedGenerator.likeCount,
                }),
                avatarTemplate: () => feedAvatarTemplate({ feedGenerator }),
              }
            : {
                title: feedHeaderTitleSkeletonTemplate(),
                subtitle: feedHeaderSubtitleSkeletonTemplate(),
                avatarTemplate: () => feedAvatarSkeletonTemplate(),
              }),
          rightItemTemplate: () => {
            const feedLink = feedGenerator
              ? getPermalinkForFeed(feedGenerator)
              : getPermalinkForFeedUri(feedUri);
            return html`<button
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
                    data-testid="menu-action-feed-open-in-bsky"
                    icon="open-line"
                    @click=${() => {
                      window.open(feedLink, "_blank");
                    }}
                  >
                    Open in bsky.app
                  </context-menu-item>
                  ${canShareUrl()
                    ? html`
                        <context-menu-item
                          data-testid="menu-action-feed-share-via"
                          icon="share-up-line"
                          @click=${() => shareUrl(feedLink)}
                        >
                          Share via...
                        </context-menu-item>
                      `
                    : null}
                  <context-menu-item
                    data-testid="menu-action-feed-copy-link"
                    icon="link-line"
                    @click=${() => {
                      navigator.clipboard.writeText(feedLink);
                      showToast("Link copied to clipboard", {
                        style: "success",
                      });
                    }}
                  >
                    Copy link to feed
                  </context-menu-item>
                </context-menu-item-group>
              </context-menu>
              ${isAuthenticated
                ? html`<button
                    class=${classnames("pin-feed-button", {
                      pinned: isPinned,
                    })}
                    @click=${() =>
                      feedInteractionHandler.handlePinFeed(feedUri, !isPinned)}
                  >
                    ${fillableIconTemplate({ icon: "pin", filled: isPinned })}
                  </button>`
                : ""}`;
          },
        })}
        <main>
          <pull-to-refresh .onRefresh=${() => loadFeed({ reload: true })}>
            <div class="feed-container">
              ${postFeedTemplate({
                feed,
                currentUser,
                isAuthenticated,
                feedGenerator,
                hiddenPostUris,
                feedSource,
                onLoadMore: () => loadFeed(),
                postInteractionHandler,
                pluginService,
                showEndMessage: true,
              })}
            </div>
          </pull-to-refresh>
        </main>
      </div>`,
      root,
    );
    syncPostSeenObserver(feedSource);
    postSeenObserver?.registerFeedItems(root, feed?.feed ?? []);
  });

  async function loadFeed({ reload = false } = {}) {
    await dataLayer.requests.loadNextFeedPage(
      { type: "feed", uri: feedUri },
      { reload, limit: FEED_PAGE_SIZE + 1 },
    );
  }

  async function loadPageData() {
    if (!dataLayer.derived.$feedGenerators.get(feedUri)) {
      dataLayer.requests.loadFeedGenerator(feedUri);
    }
    if (!dataLayer.hasCachedFeed(feedUri)) {
      await loadFeed({ reload: true });
    }
  }

  onPageShow(root, ({ action }) => {
    postSeenObserver?.connect();
    if (action === "restore") return;
    loadPageData();
  });

  onPageHide(root, () => {
    postSeenObserver?.disconnect();
  });
}
