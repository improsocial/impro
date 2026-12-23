import { html } from "/js/lib/lit-html.js";
import { Modal } from "/js/modals/modal.js";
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
  #versions = [];
  #isLoading = true;
  #error = "";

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

  async #loadVersions() {
    this.#isLoading = true;
    this.#error = "";
    this.update?.();
    try {
      const data = await this.options.fetchVersions();
      this.#versions = Array.isArray(data?.versions) ? data.versions : [];
    } catch (error) {
      this.#error = error?.message || "Could not load edit history.";
    } finally {
      this.#isLoading = false;
      if (!this.closing) {
        this.update?.();
      }
    }
  }

  open() {
    const result = super.open();
    void this.#loadVersions();
    return result;
  }

  render({ dismiss }) {
    const versions = this.#versions;
    return html`
      <div class="modal-dialog-content post-edit-history-content">
        <h2 class="modal-dialog-title">Edit history</h2>
        <div class="post-edit-history-list sheet-scroll-region">
          ${this.#isLoading
            ? html`<div class="post-edit-history-state">
                <div class="loading-spinner"></div>
                <span>Loading edit history…</span>
              </div>`
            : this.#error
              ? html`<div class="post-edit-history-state" role="alert">
                  <p class="edit-post-error">${this.#error}</p>
                  <button
                    type="button"
                    class="rounded-button rounded-button-secondary"
                    @click=${() => this.#loadVersions()}
                  >
                    Retry
                  </button>
                </div>`
              : versions.length === 0
                ? html`<div class="post-edit-history-state">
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
        <div class="modal-dialog-buttons">
          <button
            class="modal-dialog-button cancel-button"
            @click=${() => dismiss(false)}
          >
            Close
          </button>
        </div>
      </div>
    `;
  }
}
