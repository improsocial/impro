import { html, render } from "/js/lib/lit-html.js";
import { Component } from "/js/components/component.js";
import { POST_LANGUAGES } from "/js/languages.js";
import { scrollLocks } from "/js/scrollLocks.js";
import { closeWithAnimation, resetScrollOnBlur } from "/js/dialogHelpers.js";
import { enableDragToDismiss } from "/js/dragHelpers.js";
import { effect } from "/js/signals.js";
import {
  computeAnchoredPosition,
  getVisibleViewport,
  handleTypeaheadKeydown,
  openTypeaheadPopover,
} from "/js/utils.js";
import { typeaheadProfileTemplate } from "/js/templates/profileTypeahead.template.js";
import {
  parseQueryIntoAdvancedState,
  serializeAdvancedState,
} from "/js/searchFilters.js";
import "/js/components/app-icon.js";

const EXTRA_FIELD_PLACEHOLDERS = {
  author: "@alice.bsky.social",
  mentions: "@alice.bsky.social",
  domain: "example.com",
  url: "https://example.com/post",
  tag: "photography",
};

const TRAILING_TOKEN_RE = /\S*$/;

function authorTypeaheadQuery(value) {
  return value.match(TRAILING_TOKEN_RE)[0].replace(/^@/, "");
}

function authorTypeaheadTemplate({ profiles, activeIndex, onSelect }) {
  return html`<div
    class="typeahead-dropdown"
    data-testid="advanced-search-author-typeahead"
    role="listbox"
    @mousedown=${(event) => event.preventDefault()}
  >
    ${profiles.map(
      (profile, index) => html`
        <button
          type="button"
          role="option"
          aria-selected=${index === activeIndex ? "true" : "false"}
          class="search-typeahead-row typeahead-dropdown-row ${index ===
          activeIndex
            ? "is-active"
            : ""}"
          data-testid="advanced-search-author-typeahead-result"
          @click=${() => onSelect(profile)}
        >
          ${typeaheadProfileTemplate(profile)}
        </button>
      `,
    )}
  </div>`;
}

class AdvancedSearchDialog extends Component {
  static tagName = "advanced-search-dialog";

  connectedCallback() {
    if (this.initialized) return;
    this.setAttribute("data-dialog-wrapper", "");
    this.scrollLock = null;
    if (!this.dataLayer) {
      throw new Error("advanced-search-dialog requires a dataLayer property");
    }
    this._state ??= parseQueryIntoAdvancedState("", {});
    this._authorTypeahead = null;
    this.innerHTML = "";
    this._disposeRender = effect(() => this.render());
    this.initialized = true;
  }

  setInitialState({ query = "", filters = {} } = {}) {
    this._state = parseQueryIntoAdvancedState(query, filters);
    if (this.initialized) {
      this.render();
    }
  }

  _updateField(patch) {
    this._state = { ...this._state, ...patch };
    this.render();
  }

  _addFilterRow() {
    const next = [
      ...(this._state.extraFilters || []),
      { field: "author", mode: "include", value: "" },
    ];
    this._updateField({ extraFilters: next });
  }

  _updateFilterRow(index, patch) {
    const next = (this._state.extraFilters || []).map((row, idx) =>
      idx === index ? { ...row, ...patch } : row,
    );
    this._updateField({ extraFilters: next });
  }

  _handleFilterValueInput(index, value) {
    if (this._state.extraFilters[index].field === "author") {
      const query = authorTypeaheadQuery(value);
      this._authorTypeahead = query
        ? { rowIndex: index, activeIndex: 0 }
        : null;
      this._loadAuthorTypeahead(query);
    }
    this._updateFilterRow(index, { value });
  }

  _handleFilterValueKeydown(event, index, profiles) {
    if (this._authorTypeahead?.rowIndex !== index || profiles.length === 0) {
      return;
    }
    handleTypeaheadKeydown(event, {
      count: profiles.length,
      activeIndex: this._authorTypeahead.activeIndex,
      onHighlight: (activeIndex) => {
        this._authorTypeahead = { rowIndex: index, activeIndex };
        this.render();
      },
      onSelect: (activeIndex) =>
        this._selectAuthor(index, profiles[activeIndex]),
      onClose: () => this._closeAuthorTypeahead(),
    });
  }

  _selectAuthor(index, profile) {
    const value = this._state.extraFilters[index].value.replace(
      TRAILING_TOKEN_RE,
      `@${profile.handle}`,
    );
    this._authorTypeahead = null;
    this._loadAuthorTypeahead("");
    this._updateFilterRow(index, { value });
  }

  _closeAuthorTypeahead() {
    if (!this._authorTypeahead) return;
    this._authorTypeahead = null;
    this.render();
  }

  _loadAuthorTypeahead(query) {
    this.dataLayer.requests
      .loadAuthorFilterTypeahead(query)
      .catch((error) => console.warn("Author typeahead search failed", error));
  }

  _removeFilterRow(index) {
    const next = (this._state.extraFilters || []).filter(
      (_, idx) => idx !== index,
    );
    this._updateField({ extraFilters: next });
  }

  _resetFilters() {
    this._state = {
      ...this._state,
      exactPhrase: "",
      negatedWords: "",
      since: "",
      until: "",
      language: "",
      media: "all",
      replies: "all",
      authorMode: "anyone",
      extraFilters: [],
    };
    this.render();
  }

  _hasResettableFilters() {
    const s = this._state;
    return Boolean(
      s.exactPhrase ||
      s.negatedWords ||
      s.since ||
      s.until ||
      s.language ||
      s.media !== "all" ||
      s.replies !== "all" ||
      s.authorMode !== "anyone" ||
      (s.extraFilters && s.extraFilters.length > 0),
    );
  }

  _submit() {
    const { query, filters } = serializeAdvancedState(this._state);
    this.dispatchEvent(
      new CustomEvent("advanced-search-apply", {
        detail: { query, filters },
      }),
    );
    this.close();
  }

  render() {
    const s = this._state;
    const authorProfiles =
      this.dataLayer.derived.$authorFilterTypeaheadResults.get() ?? [];
    render(
      html`<dialog
        class="advanced-search-dialog bottom-sheet"
        autofocus
        @click=${(e) => {
          if (e.target === e.currentTarget) this.close();
        }}
        @cancel=${(e) => {
          e.preventDefault();
          this.close();
        }}
        @close=${() => {
          this.scrollLock?.release();
          this.scrollLock = null;
          this.dispatchEvent(new CustomEvent("advanced-search-dialog-closed"));
        }}
      >
        <form
          class="advanced-search-dialog-content"
          @submit=${(e) => {
            e.preventDefault();
            this._submit();
          }}
        >
          <div class="advanced-search-dialog-header">
            <button
              type="button"
              class="form-dialog-header-button advanced-search-cancel"
              data-testid="advanced-search-cancel"
              @click=${() => this.close()}
            >
              Cancel
            </button>
            <h2 class="advanced-search-dialog-title">Filters</h2>
            <button
              type="submit"
              class="rounded-button rounded-button-primary advanced-search-submit"
              data-testid="advanced-search-submit"
            >
              Search
            </button>
          </div>

          <div class="advanced-search-dialog-body sheet-scroll-region">
            <div class="advanced-search-field advanced-search-field-full">
              <label for="adv-search-words">All of these words</label>
              <div class="advanced-search-input-wrap">
                <input
                  id="adv-search-words"
                  type="text"
                  class="advanced-search-input"
                  placeholder="e.g. bluesky atproto"
                  .value=${s.words}
                  @input=${(e) => this._updateField({ words: e.target.value })}
                />
                ${s.words
                  ? html`<button
                      type="button"
                      class="advanced-search-clear"
                      aria-label="Clear words"
                      @click=${() => this._updateField({ words: "" })}
                    >
                      <app-icon icon="close-line"></app-icon>
                    </button>`
                  : ""}
              </div>
            </div>

            <div class="advanced-search-grid">
              <div class="advanced-search-field">
                <label for="adv-search-none">None of these words</label>
                <input
                  id="adv-search-none"
                  type="text"
                  class="advanced-search-input"
                  placeholder="cows pigs"
                  .value=${s.negatedWords}
                  @input=${(e) =>
                    this._updateField({ negatedWords: e.target.value })}
                />
              </div>

              <div class="advanced-search-field">
                <label for="adv-search-exact">This exact phrase</label>
                <input
                  id="adv-search-exact"
                  type="text"
                  class="advanced-search-input"
                  placeholder="what's up"
                  .value=${s.exactPhrase}
                  @input=${(e) =>
                    this._updateField({ exactPhrase: e.target.value })}
                />
              </div>

              <div class="advanced-search-field">
                <label for="adv-search-since">Since</label>
                <div class="advanced-search-date-wrap">
                  <input
                    id="adv-search-since"
                    type="date"
                    class="advanced-search-input"
                    .value=${s.since}
                    @input=${(e) =>
                      this._updateField({ since: e.target.value })}
                  />
                  ${s.since
                    ? null
                    : html`<span
                        class="advanced-search-date-placeholder"
                        aria-hidden="true"
                        >Any date</span
                      >`}
                </div>
              </div>

              <div class="advanced-search-field">
                <label for="adv-search-until">Until</label>
                <div class="advanced-search-date-wrap">
                  <input
                    id="adv-search-until"
                    type="date"
                    class="advanced-search-input"
                    .value=${s.until}
                    @input=${(e) =>
                      this._updateField({ until: e.target.value })}
                  />
                  ${s.until
                    ? null
                    : html`<span
                        class="advanced-search-date-placeholder"
                        aria-hidden="true"
                        >Any date</span
                      >`}
                </div>
              </div>

              <div class="advanced-search-field">
                <label for="adv-search-lang">Language</label>
                <select
                  id="adv-search-lang"
                  class="advanced-search-select"
                  .value=${s.language}
                  @change=${(e) =>
                    this._updateField({ language: e.target.value })}
                >
                  <option value="">No language filter</option>
                  ${POST_LANGUAGES.map(
                    (lang) =>
                      html`<option
                        value=${lang.code2}
                        ?selected=${s.language === lang.code2}
                      >
                        ${lang.name}
                      </option>`,
                  )}
                </select>
              </div>

              <div class="advanced-search-field">
                <label for="adv-search-media">Media</label>
                <select
                  id="adv-search-media"
                  class="advanced-search-select"
                  .value=${s.media}
                  @change=${(e) => this._updateField({ media: e.target.value })}
                >
                  <option value="all" ?selected=${s.media === "all"}>
                    No media filter
                  </option>
                  <option value="media" ?selected=${s.media === "media"}>
                    Has media
                  </option>
                  <option value="video" ?selected=${s.media === "video"}>
                    Has video
                  </option>
                </select>
              </div>

              <div class="advanced-search-field">
                <label for="adv-search-replies">Post type</label>
                <select
                  id="adv-search-replies"
                  class="advanced-search-select"
                  .value=${s.replies}
                  @change=${(e) =>
                    this._updateField({ replies: e.target.value })}
                >
                  <option value="all" ?selected=${s.replies === "all"}>
                    No post filter
                  </option>
                  <option value="none" ?selected=${s.replies === "none"}>
                    Exclude replies
                  </option>
                  <option value="only" ?selected=${s.replies === "only"}>
                    Replies only
                  </option>
                </select>
              </div>

              <div class="advanced-search-field">
                <label for="adv-search-author">Author</label>
                <select
                  id="adv-search-author"
                  class="advanced-search-select"
                  data-testid="advanced-search-author"
                  .value=${s.authorMode}
                  @change=${(e) =>
                    this._updateField({ authorMode: e.target.value })}
                >
                  <option value="anyone" ?selected=${s.authorMode === "anyone"}>
                    No author filter
                  </option>
                  <option
                    value="following"
                    ?selected=${s.authorMode === "following"}
                  >
                    Following
                  </option>
                  <option value="me" ?selected=${s.authorMode === "me"}>
                    Me
                  </option>
                </select>
              </div>
            </div>

            ${(s.extraFilters || []).length > 0
              ? html`<div class="advanced-search-extra-list">
                  ${s.extraFilters.map(
                    (row, idx) => html`
                      <div class="advanced-search-extra-row">
                        <select
                          aria-label="Filter field"
                          class="advanced-search-select"
                          .value=${row.field}
                          @change=${(e) =>
                            this._updateFilterRow(idx, {
                              field: e.target.value,
                            })}
                        >
                          <option
                            value="author"
                            ?selected=${row.field === "author"}
                          >
                            Author
                          </option>
                          <option
                            value="mentions"
                            ?selected=${row.field === "mentions"}
                          >
                            Mentions
                          </option>
                          <option
                            value="domain"
                            ?selected=${row.field === "domain"}
                          >
                            Domain
                          </option>
                          <option value="url" ?selected=${row.field === "url"}>
                            URL
                          </option>
                          <option value="tag" ?selected=${row.field === "tag"}>
                            Hashtag
                          </option>
                        </select>
                        <select
                          aria-label="Filter mode"
                          class="advanced-search-select"
                          .value=${row.mode}
                          @change=${(e) =>
                            this._updateFilterRow(idx, {
                              mode: e.target.value,
                            })}
                        >
                          <option
                            value="include"
                            ?selected=${row.mode === "include"}
                          >
                            includes
                          </option>
                          <option
                            value="exclude"
                            ?selected=${row.mode === "exclude"}
                          >
                            excludes
                          </option>
                        </select>
                        <div class="advanced-search-extra-value">
                          <input
                            type="text"
                            class="advanced-search-input"
                            data-testid="advanced-search-extra-input"
                            autocapitalize="none"
                            autocomplete="off"
                            autocorrect="off"
                            spellcheck="false"
                            placeholder=${EXTRA_FIELD_PLACEHOLDERS[row.field] ||
                            "Value"}
                            .value=${row.value}
                            @input=${(e) =>
                              this._handleFilterValueInput(idx, e.target.value)}
                            @keydown=${(e) =>
                              this._handleFilterValueKeydown(
                                e,
                                idx,
                                authorProfiles,
                              )}
                            @blur=${() => this._closeAuthorTypeahead()}
                          />
                        </div>
                        <button
                          type="button"
                          class="advanced-search-extra-remove"
                          aria-label="Remove filter"
                          @click=${() => this._removeFilterRow(idx)}
                        >
                          <app-icon icon="close-line"></app-icon>
                        </button>
                      </div>
                    `,
                  )}
                </div>`
              : ""}

            <div class="advanced-search-actions-row">
              <button
                type="button"
                class="advanced-search-add-filter"
                data-testid="advanced-search-add-filter"
                @click=${() => this._addFilterRow()}
              >
                <app-icon icon="plus-line"></app-icon>
                <span>Add filter</span>
              </button>
              ${this._hasResettableFilters()
                ? html`<button
                    type="button"
                    class="advanced-search-reset"
                    @click=${() => this._resetFilters()}
                  >
                    Reset filters
                  </button>`
                : ""}
            </div>
          </div>
        </form>
      </dialog>`,
      this,
    );
    this._syncAuthorTypeahead(authorProfiles);
  }

  _authorTypeaheadInput() {
    if (!this._authorTypeahead) return null;
    const row = this._state.extraFilters[this._authorTypeahead.rowIndex];
    if (row?.field !== "author") return null;
    return this.querySelectorAll("[data-testid='advanced-search-extra-input']")[
      this._authorTypeahead.rowIndex
    ];
  }

  _syncAuthorTypeahead(profiles) {
    const input = this._authorTypeaheadInput();
    if (!input || profiles.length === 0) {
      this._closeAuthorPopover();
      return;
    }
    this._authorPopover ??= openTypeaheadPopover({
      anchor: input,
      className: "advanced-search-typeahead-host",
      onReposition: () => this._positionAuthorPopover(),
    });
    const { rowIndex, activeIndex } = this._authorTypeahead;
    render(
      authorTypeaheadTemplate({
        profiles,
        activeIndex: Math.min(activeIndex, profiles.length - 1),
        onSelect: (profile) => this._selectAuthor(rowIndex, profile),
      }),
      this._authorPopover.host,
    );
    this._positionAuthorPopover();
  }

  _positionAuthorPopover() {
    const input = this._authorTypeaheadInput();
    if (!this._authorPopover || !input) return;
    const { host } = this._authorPopover;
    const rect = input.getBoundingClientRect();
    const dropdown = host.firstElementChild;
    const { x, y, maxHeight, placement } = computeAnchoredPosition(
      rect,
      {
        width: rect.width,
        height:
          dropdown.scrollHeight + dropdown.offsetHeight - dropdown.clientHeight,
      },
      getVisibleViewport(),
      { prefer: "top", offset: 4, padding: 8 },
    );
    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
    host.style.width = `${rect.width}px`;
    host.style.maxHeight = `${maxHeight}px`;
    host.dataset.placement = placement;
  }

  _closeAuthorPopover() {
    this._authorPopover?.close();
    this._authorPopover = null;
  }

  open() {
    this.scrollLock ??= scrollLocks.acquire({ target: this });
    const dialog = this.querySelector(".advanced-search-dialog");
    if (dialog?.open) return;
    dialog.showModal();

    enableDragToDismiss(dialog, {
      onDismiss: () => this.close(),
      ignoreTouchTarget: (element) =>
        element.closest("button, input, select, label") !== null,
    });

    resetScrollOnBlur(
      dialog,
      this.querySelector(".advanced-search-dialog-body"),
    );
  }

  close() {
    return closeWithAnimation(this.querySelector(".advanced-search-dialog"));
  }

  disconnectedCallback() {
    this.scrollLock?.release();
    this.scrollLock = null;
    this._disposeRender?.();
    this._disposeRender = null;
    this._closeAuthorPopover();
    this._loadAuthorTypeahead("");
    this.initialized = false;
  }
}

AdvancedSearchDialog.register();
