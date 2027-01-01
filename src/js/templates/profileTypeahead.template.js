import { html } from "/js/lib/lit-html.js";
import { getDisplayName } from "/js/dataHelpers.js";
import { linkToProfile } from "/js/navigation.js";
import { avatarTemplate } from "/js/templates/avatar.template.js";
import { profileBadgesTemplate } from "/js/templates/profileBadges.template.js";
import { handleTemplate } from "/js/templates/handle.template.js";
import "/js/components/app-icon.js";
import "/js/components/container-link.js";

export function typeaheadProfileTemplate(profile) {
  return html`${avatarTemplate({ author: profile, clickAction: "none" })}
    <div class="typeahead-profile-text">
      <div class="typeahead-profile-name">
        ${getDisplayName(profile)}${profileBadgesTemplate({ profile })}
      </div>
      <div
        class="typeahead-profile-handle"
        data-testid="typeahead-profile-handle"
      >
        ${handleTemplate(profile.handle)}
      </div>
    </div>`;
}

export function profileSearchTypeaheadTemplate({
  query,
  profiles,
  isDropdown,
  onCommit,
  onSelectProfile,
}) {
  const rowClass = isDropdown
    ? "search-typeahead-row typeahead-dropdown-row"
    : "search-typeahead-row";
  return html`<div
    class="search-typeahead ${isDropdown
      ? "typeahead-dropdown typeahead-dropdown-below"
      : ""}"
    data-testid="search-typeahead"
    @mousedown=${(event) => {
      if (isDropdown) event.preventDefault();
    }}
  >
    <button
      type="button"
      class=${rowClass}
      data-testid="search-typeahead-search-row"
      @click=${onCommit}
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
              class="${rowClass} clickable"
              data-testid="search-typeahead-result"
              href=${linkToProfile(profile)}
              @click=${() => onSelectProfile(profile.did)}
            >
              ${typeaheadProfileTemplate(profile)}
            </container-link>
          `,
        )}
  </div>`;
}
