import { html, keyed } from "/js/lib/lit-html.js";
import { paginatedListTemplate } from "/js/templates/paginatedList.template.js";
import { linkToStarterPack } from "/js/navigation.js";
import "/js/components/container-link.js";
import { STARTER_PACK_AVATAR_FALLBACK_URL } from "/js/avatarFallbacks.js";
import { handleTemplate } from "/js/templates/handle.template.js";

function starterPackListItemTemplate({ starterPack, currentUser, testId }) {
  const { record, creator } = starterPack;
  const isOwner = currentUser?.did === creator.did;
  return html`<container-link
    class="feeds-list-item clickable"
    data-testid=${testId}
    href=${linkToStarterPack(starterPack)}
  >
    <div class="feeds-list-item-avatar">
      <img
        src=${STARTER_PACK_AVATAR_FALLBACK_URL}
        alt=${record.name}
        class="feed-avatar"
      />
    </div>
    <div class="feeds-list-item-content">
      <div class="feeds-list-item-title">${record.name}</div>
      <div class="feeds-list-item-creator">
        Starter pack by ${isOwner ? "you" : handleTemplate(creator.handle)}
      </div>
      ${record.description
        ? // prettier-ignore
          html`<div class="feeds-list-item-description feeds-list-item-description-clamped">${record.description}</div>`
        : ""}
    </div>
  </container-link>`;
}

export function starterPackListTemplate({
  starterPacks,
  cursor,
  currentUser,
  onLoadMore,
  emptyMessage = "No starter packs yet.",
  emptyTemplate = null,
  footerTemplate = null,
  itemTestId = "starter-pack-list-item",
}) {
  return paginatedListTemplate({
    items: starterPacks,
    renderItem: (starterPack) =>
      keyed(
        starterPack.uri,
        starterPackListItemTemplate({
          starterPack,
          currentUser,
          testId: itemTestId,
        }),
      ),
    hasMore: !!cursor,
    onLoadMore,
    emptyMessage,
    emptyTemplate,
    footerTemplate,
  });
}
