import { html } from "/js/lib/lit-html.js";
import {
  avatarThumbnailUrl,
  cdnImageUrl,
  getLabelNameAndDescription,
} from "/js/dataHelpers.js";
import { linkToLabeler } from "/js/navigation.js";
import "/js/components/plugin-slot.js";
import { LABELER_AVATAR_FALLBACK_URL } from "/js/avatarFallbacks.js";

export function authorBadgesTemplate({ badgeLabels, did, pluginService }) {
  return html`<div class="author-badges">
    ${badgeLabels?.length ? labelBadgesTemplate({ badgeLabels }) : ""}
    ${pluginService
      ? html`<plugin-slot
          name="author-badges"
          context-did=${did ?? ""}
          .pluginService=${pluginService}
        ></plugin-slot>`
      : ""}
  </div>`;
}

function labelBadgesTemplate({ badgeLabels }) {
  return html`<div class="label-badges" data-testid="label-badges">
    ${badgeLabels.map(({ labelDefinition, labeler }) => {
      const { name: displayName } = getLabelNameAndDescription(labelDefinition);
      return html`<a
        class="label-badge"
        data-testid="label-badge"
        href="${linkToLabeler(labeler)}"
      >
        <img
          class="label-badge-image"
          data-testid="label-badge-image"
          src="${labeler.creator?.avatar
            ? cdnImageUrl(avatarThumbnailUrl(labeler.creator.avatar))
            : LABELER_AVATAR_FALLBACK_URL}"
          alt="${labeler.creator?.handle ?? "Labeler avatar"}"
        />
        <span class="label-badge-text" data-testid="label-badge-text"
          >${displayName}</span
        >
      </a>`;
    })}
  </div>`;
}
