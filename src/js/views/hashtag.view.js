import { html, render } from "/js/lib/lit-html.js";
import { postFeedTemplate } from "/js/templates/postFeed.template.js";
import { headerTemplate } from "/js/templates/header.template.js";
import "/js/components/tab-bar.js";
import "/js/components/pull-to-refresh.js";
import "/js/components/context-menu.js";
import "/js/components/context-menu-item.js";
import "/js/components/context-menu-item-group.js";
import { HASHTAG_FEED_PAGE_SIZE } from "/js/config.js";
import { pageEffect, bindPageTitle, onPageShow } from "/js/router.js";
import { Signal, ReactiveStore } from "/js/signals.js";
import {
  TabScrollMemory,
  StickyFixer,
  canShareUrl,
  shareUrl,
} from "/js/utils.js";
import { getPermalinkForHashtag } from "/js/navigation.js";
import { showToast } from "/js/toasts.js";

function hashtagMenuTemplate({ hashtagLink }) {
  return html`<button
      class="context-menu-button"
      data-testid="hashtag-menu-button"
      @click=${function (event) {
        const contextMenu = this.nextElementSibling;
        contextMenu.open(event.clientX, event.clientY);
      }}
    >
      <span>...</span>
    </button>
    <context-menu>
      <context-menu-item-group>
        <context-menu-item
          data-testid="menu-action-hashtag-open-in-bsky"
          icon="open-line"
          @click=${() => {
            window.open(hashtagLink, "_blank");
          }}
        >
          Open in bsky.app
        </context-menu-item>
        ${canShareUrl()
          ? html`
              <context-menu-item
                data-testid="menu-action-hashtag-share-via"
                icon="share-up-line"
                @click=${() => shareUrl(hashtagLink)}
              >
                Share via...
              </context-menu-item>
            `
          : null}
        <context-menu-item
          data-testid="menu-action-hashtag-copy-link"
          icon="link-line"
          @click=${() => {
            navigator.clipboard.writeText(hashtagLink);
            showToast("Link copied to clipboard", { style: "success" });
          }}
        >
          Copy link to hashtag
        </context-menu-item>
      </context-menu-item-group>
    </context-menu>`;
}

export default async function hashtagView({
  root,
  params,
  context: {
    auth,
    dataLayer,
    isAuthenticated,
    pluginService,
    interactionHandlers,
  },
}) {
  await auth.requireAuth();

  const hashtag = params.tag;

  const sortOptions = [
    { value: "top", label: "Top" },
    { value: "latest", label: "Latest" },
  ];

  const state = new ReactiveStore("hashtagView");
  state.$currentSort = new Signal.State("top");

  const { postInteractionHandler } = interactionHandlers;

  const feedScroll = new TabScrollMemory();

  async function scrollAndReloadFeed() {
    if (window.scrollY > 0) {
      window.scrollTo({ top: -1, behavior: "smooth" });
    }
    await loadCurrentFeed({ reload: true });
  }

  async function handleTabClick(sortValue) {
    const currentSort = state.$currentSort.get();
    if (sortValue === currentSort) {
      scrollAndReloadFeed();
      return;
    }
    // Switch sort, restoring its saved scroll position
    const switched = await feedScroll.switch(currentSort, sortValue, () => {
      state.$currentSort.set(sortValue);
    });
    if (!switched) return;
    // Load feed if not cached
    const hashtagKey = `${hashtag}-${sortValue}`;
    const feed = dataLayer.derived.$hydratedHashtagFeeds.get(hashtagKey);
    if (!feed) {
      await loadCurrentFeed();
    }
  }

  bindPageTitle(root, () => `#${hashtag}`);

  pageEffect(root, () => {
    const currentUser = dataLayer.derived.$currentUser.get();
    const currentSort = state.$currentSort.get();
    render(
      html`<div id="hashtag-view">
        <main>
          ${headerTemplate({
            title: `#${hashtag}`,
            rightItemTemplate: () =>
              hashtagMenuTemplate({
                hashtagLink: getPermalinkForHashtag(hashtag),
              }),
            bottomItemTemplate: () => html`
              <tab-bar
                .tabs=${sortOptions}
                active-tab=${currentSort}
                full-width
                @tab-click=${(event) => handleTabClick(event.detail)}
              ></tab-bar>
            `,
          })}
          <pull-to-refresh
            .onRefresh=${() => loadCurrentFeed({ reload: true })}
          >
            ${sortOptions.map((sort) => {
              const feed = dataLayer.derived.$hydratedHashtagFeeds.get(
                `${hashtag}-${sort.value}`,
              );
              return html`<div
                class="feed-container"
                ?hidden=${currentSort !== sort.value}
              >
                ${postFeedTemplate({
                  feed,
                  currentUser,
                  isAuthenticated,
                  postInteractionHandler,
                  enableFeedFeedback: false,
                  onLoadMore: () => loadCurrentFeed(),
                  pluginService,
                })}
              </div>`;
            })}
          </pull-to-refresh>
        </main>
      </div>`,
      root,
    );
  });

  const fixedHeader = new StickyFixer(() => root.querySelector("header"));
  onPageShow(root, () => fixedHeader.start());

  async function loadCurrentFeed({ reload = false } = {}) {
    await dataLayer.requests.loadHashtagFeed(
      hashtag,
      state.$currentSort.get(),
      {
        reload,
        limit: HASHTAG_FEED_PAGE_SIZE,
      },
    );
  }

  function loadPageData() {
    loadCurrentFeed({ reload: true });
  }

  onPageShow(root, ({ action }) => {
    if (action === "restore") return;
    loadPageData();
  });
}
