import { html } from "/js/lib/lit-html.js";
import { formatRelativeTime } from "/js/utils.js";
import { linkToProfile } from "/js/navigation.js";
import { profileBadgesTemplate } from "/js/templates/profileBadges.template.js";
import { pronounBadgeTemplate } from "/js/templates/pronounBadge.template.js";
import { getDisplayName } from "/js/dataHelpers.js";
import { handleTemplate } from "/js/templates/handle.template.js";

export function postHeaderTextTemplate({
  author,
  timestamp,
  editedAt,
  onClickEdited = null,
  isEditPending = false,
  onClickEditPending = null,
  includeTime = true,
  includeHandle = true,
  enableProfileLink = true,
  enableHandleLink = enableProfileLink,
  includePronouns = false,
}) {
  return html`<div class="post-header-text">
    ${enableProfileLink
      ? html`<a
          href="${linkToProfile(author)}"
          class="post-name"
          data-testid="post-author-name"
          data-hover-did=${author.did}
          >${getDisplayName(author)}</a
        >`
      : html`<span class="post-name" data-testid="post-author-name"
          >${getDisplayName(author)}</span
        >`}${profileBadgesTemplate({ profile: author })}${includePronouns
      ? pronounBadgeTemplate({ profile: author })
      : ""}
    ${includeHandle
      ? enableHandleLink
        ? html`<a
            href="${linkToProfile(author)}"
            class="post-username"
            data-testid="post-author-handle"
            data-hover-did=${author.did}
            >${handleTemplate(author.handle)}</a
          >`
        : html`<span class="post-username" data-testid="post-author-handle"
            >${handleTemplate(author.handle)}</span
          >`
      : ""}
    ${includeTime
      ? html`<span class="post-separator">·</span
          ><span class="post-time" data-testid="post-time"
            >${formatRelativeTime(timestamp)}</span
          >`
      : ""}
    ${editedAt
      ? html`<span class="post-separator">·</span>${onClickEdited
            ? html`<button
                type="button"
                class="post-time post-edited-button"
                data-testid="post-edited"
                @click=${(event) => {
                  event.stopPropagation();
                  event.preventDefault();
                  onClickEdited();
                }}
              >
                Edited
              </button>`
            : html`<span class="post-time" data-testid="post-edited"
                >Edited</span
              >`}`
      : isEditPending
        ? html`<span class="post-separator">·</span
            ><button
              type="button"
              class="post-time post-edited-button"
              data-testid="post-edit-unconfirmed"
              @click=${(event) => {
                event.stopPropagation();
                event.preventDefault();
                onClickEditPending?.();
              }}
            >
              Edit pending
            </button>`
        : ""}
  </div>`;
}
