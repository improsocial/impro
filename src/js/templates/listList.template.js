import { html } from "/js/lib/lit-html.js";
import {
  avatarThumbnailUrl,
  cdnImageUrl,
  isModerationList,
} from "/js/dataHelpers.js";
import { linkToList } from "/js/navigation.js";
import "/js/components/container-link.js";
import { paginatedListTemplate } from "/js/templates/paginatedList.template.js";
import { LIST_AVATAR_FALLBACK_URL } from "/js/avatarFallbacks.js";

function listItemTemplate({ list }) {
  return html`
    <container-link
      class="feeds-list-item clickable"
      data-testid="feeds-list-item-list"
      href=${linkToList(list)}
    >
      <div class="feeds-list-item-avatar">
        <img
          src=${list.avatar
            ? cdnImageUrl(avatarThumbnailUrl(list.avatar))
            : LIST_AVATAR_FALLBACK_URL}
          alt=${list.name}
          class="feed-avatar"
        />
      </div>
      <div class="feeds-list-item-content">
        <div class="feeds-list-item-title">${list.name}</div>
        ${list.creator
          ? html`<div class="feeds-list-item-creator">
              ${isModerationList(list) ? "Moderation list" : "List"} by
              @${list.creator.handle}
            </div>`
          : ""}
        ${list.description
          ? // prettier-ignore
            html`<div class="feeds-list-item-description">${list.description}</div>`
          : ""}
      </div>
    </container-link>
  `;
}

export function listListTemplate({ lists, cursor, onLoadMore }) {
  return paginatedListTemplate({
    items: lists,
    renderItem: (list) => listItemTemplate({ list }),
    hasMore: !!cursor,
    onLoadMore,
    emptyMessage: "No lists.",
  });
}
