import { html } from "/js/lib/lit-html.js";
import { Modal } from "/js/modals/modal.js";
import { effect } from "/js/signals.js";
import { getEditableImages, getSelfLabelValues } from "/js/dataHelpers.js";
import { formatFullTimestamp, getNameForLanguageCode } from "/js/utils.js";

function versionLabel(index, total) {
  if (index === 0) {
    return "Current";
  }
  if (index === total - 1) {
    return "Original";
  }
  return "Previous";
}

function renderVersionText(text) {
  // prettier-ignore
  return html`<p class="post-edit-history-text">${text}</p>`;
}

export class PostEditHistoryModal extends Modal {
  #versions = null;
  #isLoading = false;
  #error = null;

  get className() {
    return "bottom-sheet text-modal post-edit-history-modal";
  }

  get attributes() {
    return {
      "data-testid": "post-edit-history-modal",
      "aria-label": "Edit history",
    };
  }

  get scrollContainerSelector() {
    return ".post-edit-history-list";
  }

  #loadVersions() {
    const { dataLayer, post } = this.options;
    dataLayer.requests.loadPostVersions(post.uri).catch(() => {});
  }

  async open() {
    const { dataLayer, post } = this.options;
    this.#loadVersions();
    const dispose = effect(() => {
      const status = dataLayer.requests.statusStore.$statuses.get(
        "loadPostVersions-" + post.uri,
      );
      this.#versions = dataLayer.derived.$postVersions.get(post.uri);
      this.#isLoading = status.loading;
      this.#error = status.error;
      if (!this.closing) {
        this.update?.();
      }
    });
    try {
      return await super.open();
    } finally {
      dispose();
    }
  }

  render({ dismiss }) {
    const versions = this.#versions;
    const showError = !versions && !this.#isLoading && this.#error;
    return html`
      <div class="modal-dialog-content post-edit-history-content">
        <button
          class="dialog-close-button dialog-close-button-floating"
          data-testid="post-edit-history-close"
          aria-label="Close"
          @click=${() => dismiss(false)}
        >
          <app-icon icon="close-line"></app-icon>
        </button>
        <h2 class="modal-dialog-title">Edit history</h2>
        <div class="post-edit-history-list sheet-scroll-region">
          ${showError
            ? html`<div
                class="post-edit-history-state"
                role="alert"
                data-testid="post-edit-history-error"
              >
                <p class="edit-post-error">
                  ${this.#error.message || "Could not load edit history."}
                </p>
                <button
                  type="button"
                  class="rounded-button rounded-button-secondary"
                  data-testid="post-edit-history-retry"
                  @click=${() => this.#loadVersions()}
                >
                  Retry
                </button>
              </div>`
            : !versions
              ? html`<div
                  class="post-edit-history-state loading-block"
                  data-testid="post-edit-history-loading"
                >
                  <div class="loading-spinner"></div>
                </div>`
              : versions.length === 0
                ? html`<div
                    class="post-edit-history-state"
                    data-testid="empty-state"
                  >
                    No edit history found.
                  </div>`
                : versions.map((version, index) => {
                    const images = getEditableImages(
                      version.record,
                      version.embed,
                    );
                    const langs = Array.isArray(version.record?.langs)
                      ? version.record.langs
                      : [];
                    const labels = getSelfLabelValues(version.record?.labels);
                    const timestamp = version.editedAt || version.indexedAt;
                    return html`<article
                      class="post-edit-history-item"
                      data-testid="post-edit-history-item"
                    >
                      <div class="post-edit-history-meta">
                        <span class="post-edit-history-badge"
                          >${versionLabel(index, versions.length)}</span
                        >
                        ${timestamp
                          ? html`<span class="post-time"
                              >${formatFullTimestamp(timestamp)}</span
                            >`
                          : null}
                      </div>
                      ${version.record?.text
                        ? renderVersionText(version.record.text)
                        : null}
                      ${images.some((image) => image.alt)
                        ? html`<ul class="post-edit-history-alts">
                            ${images.map(
                              (image, imageIndex) =>
                                html`<li>
                                  <strong>Image ${imageIndex + 1} alt:</strong>
                                  ${image.alt || "(none)"}
                                </li>`,
                            )}
                          </ul>`
                        : null}
                      ${langs.length > 0 || labels.length > 0
                        ? html`<div class="post-edit-history-chips">
                            ${langs.map(
                              (code) =>
                                html`<span class="post-edit-history-chip"
                                  >${getNameForLanguageCode(code)}</span
                                >`,
                            )}
                            ${labels.map(
                              (label) =>
                                html`<span
                                  class="post-edit-history-chip is-warning"
                                  >${label}</span
                                >`,
                            )}
                          </div>`
                        : null}
                    </article>`;
                  })}
        </div>
      </div>
    `;
  }
}
