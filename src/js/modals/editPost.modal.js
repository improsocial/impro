import { html } from "/js/lib/lit-html.js";
import { Modal } from "/js/modals/modal.js";
import {
  editSecondsLeft,
  getEditableImages,
  getSelfLabelValues,
  isAccountOldEnoughToEdit,
} from "/js/dataHelpers.js";
import {
  buildEditedPostRecord,
  PostEditError,
  PostEditLockedError,
} from "/js/dataLayer/mutations.js";
import { ImageCompressor } from "/js/imageCompressor.js";
import { effect } from "/js/signals.js";
import { characterCounterTemplate } from "/js/templates/characterCounter.template.js";
import {
  getNameForLanguageCode,
  graphemeCount,
  readFileAsDataUrl,
} from "/js/utils.js";
import "/js/components/app-icon.js";
import "/js/components/image-alt-text-dialog.js";
import "/js/components/post-language-dialog.js";
import "/js/components/post-labels-dialog.js";

function sameList(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export class EditPostModal extends Modal {
  #text = "";
  #images = [];
  #imageIds = [];
  #imageRevisions = new Map();
  #imageAlts = [];
  #altDialog = null;
  #pluginSession = null;
  #pluginPostingDisabled = false;
  #langs = [];
  #labelValues = [];
  #lockedLabelValues = [];
  #isPending = false;
  #isLocked = false;
  #error = "";

  get className() {
    return "bottom-sheet text-modal edit-post-modal";
  }

  get attributes() {
    return { "data-testid": "edit-post-modal", "aria-label": "Edit post" };
  }

  get dragToDismiss() {
    return false;
  }

  canDismiss() {
    return !this.#isPending;
  }

  #currentChanges() {
    const changes = { text: this.#text };
    if (this.#images.length > 0) {
      changes.imageAlts = this.#imageAlts;
    }
    changes.langs = this.#langs;
    changes.labelValues = this.#labelValues;
    return changes;
  }

  #hasChanges(post) {
    if (this.#text !== post.record.text) {
      return true;
    }
    if (this.#images.some((img, i) => this.#imageAlts[i] !== img.alt)) {
      return true;
    }
    const origLangs = Array.isArray(post.record.langs) ? post.record.langs : [];
    if (!sameList(this.#langs, origLangs)) {
      return true;
    }
    const origLabels = getSelfLabelValues(post.record.labels);
    if (!sameList(this.#labelValues, origLabels)) {
      return true;
    }
    return false;
  }

  #getImageRevision(imageId) {
    return this.#imageRevisions.get(imageId) ?? 0;
  }

  #bumpImageRevision(imageId) {
    this.#imageRevisions.set(imageId, this.#getImageRevision(imageId) + 1);
  }

  async getPluginImage(imageId) {
    const session = this.#pluginSession;
    if (!session || session.aborted) {
      return null;
    }
    const index = this.#imageIds.indexOf(imageId);
    if (index === -1) {
      return null;
    }
    const image = this.#images[index];
    const revision = this.#getImageRevision(imageId);
    try {
      const rawDataUrl = await this.options.loadImageDataUrl?.(image);
      if (!rawDataUrl || session.aborted) {
        return null;
      }
      const compressed = await new ImageCompressor().compressImage(rawDataUrl, {
        maxDimension: 768,
        maxSize: 450_000,
      });
      if (session.aborted || this.#imageIds[index] !== imageId) {
        return null;
      }
      return {
        imageId,
        dataUrl: await readFileAsDataUrl(compressed.blob),
        mimeType: compressed.blob.type,
        width: compressed.width,
        height: compressed.height,
        alt: this.#imageAlts[index] || "",
        postText: this.#text,
        revision,
      };
    } catch (error) {
      console.warn("Failed to prepare image for plugins during edit", error);
      return null;
    }
  }

  setImageAltText(imageId, altText, revision) {
    const index = this.#imageIds.indexOf(imageId);
    if (index === -1) {
      return false;
    }
    if (revision !== null && revision !== this.#getImageRevision(imageId)) {
      return false;
    }
    this.#imageAlts = this.#imageAlts.map((alt, i) =>
      i === index ? altText : alt,
    );
    this.#bumpImageRevision(imageId);
    if (this.#altDialog?.imageId === imageId) {
      this.#altDialog.dialog.value = altText;
    }
    this.#error = "";
    if (!this.closing) {
      this.update();
    }
    return true;
  }

  setAltTextInput(imageId, altText, revision) {
    if (this.#altDialog?.imageId !== imageId) {
      return false;
    }
    if (revision !== null && revision !== this.#getImageRevision(imageId)) {
      return false;
    }
    this.#altDialog.dialog.value = altText;
    this.#bumpImageRevision(imageId);
    return true;
  }

  #openAltTextDialog(index) {
    const image = this.#images[index];
    const imageId = this.#imageIds[index];
    if (!image || !imageId || this.#isPending || this.#isLocked) {
      return;
    }
    const dialog = document.createElement("image-alt-text-dialog");
    dialog.imageUrl = image.thumb || "";
    dialog.imageId = imageId;
    dialog.pluginService = this.options.pluginService ?? null;
    dialog.value = this.#imageAlts[index] || "";
    this.#altDialog = { imageId, dialog };
    dialog.addEventListener("alt-text-input", () => {
      this.#bumpImageRevision(imageId);
    });
    dialog.addEventListener("alt-text-saved", (event) => {
      this.#imageAlts = this.#imageAlts.map((alt, i) =>
        i === index ? event.detail.altText.trim() : alt,
      );
      this.#bumpImageRevision(imageId);
      this.#error = "";
      this.update();
    });
    dialog.addEventListener("alt-text-dialog-closed", () => {
      if (this.#altDialog?.dialog === dialog) {
        this.#altDialog = null;
      }
      dialog.remove();
    });
    document.body.appendChild(dialog);
    dialog.open();
  }

  #openLanguageDialog() {
    if (this.#isPending || this.#isLocked) {
      return;
    }
    const dialog = document.createElement("post-language-dialog");
    dialog.currentLanguages = [...this.#langs];
    dialog.postLanguageHistory = [];
    dialog.addEventListener("select-languages", (event) => {
      this.#langs = [...event.detail.languages];
      this.#error = "";
      this.update();
    });
    dialog.addEventListener("dialog-closed", () => {
      dialog.remove();
    });
    document.body.appendChild(dialog);
    dialog.open();
  }

  #openLabelsDialog() {
    if (this.#isPending || this.#isLocked) {
      return;
    }
    const dialog = document.createElement("post-labels-dialog");
    dialog.stacked = true;
    dialog.labelValues = [...this.#labelValues];
    dialog.lockedValues = [...this.#lockedLabelValues];
    dialog.addEventListener("labels-change", (event) => {
      this.#labelValues = [...event.detail.labelValues];
      this.#error = "";
      this.update();
    });
    dialog.addEventListener("dialog-closed", () => {
      dialog.remove();
    });
    document.body.appendChild(dialog);
    dialog.open();
  }

  async open() {
    const { post, pluginService = null } = this.options;
    this.#text = post.record.text;
    this.#images = getEditableImages(post.record, post.embed);
    this.#imageIds = this.#images.map(
      (_, index) =>
        `edit-${index}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    this.#imageRevisions = new Map();
    this.#imageAlts = this.#images.map((image) => image.alt);
    this.#langs = Array.isArray(post.record.langs)
      ? [...post.record.langs]
      : [];
    const existingLabels = getSelfLabelValues(post.record.labels);
    this.#labelValues = [...existingLabels];
    this.#lockedLabelValues = [...existingLabels];
    this.#pluginPostingDisabled = false;
    let disposePostingEffect = null;
    if (pluginService?.composerDispatcher) {
      this.#pluginSession = pluginService.composerDispatcher.attach(this);
      disposePostingEffect = effect(() => {
        this.#pluginPostingDisabled =
          pluginService.composerDispatcher.$postingDisabled.get();
        if (!this.closing) {
          this.update?.();
        }
      });
    }
    const result = super.open();
    const timer = setInterval(() => {
      if (!this.closing) {
        this.update();
      }
      if (
        !editSecondsLeft(post, Date.now(), this.options.currentUser ?? null)
      ) {
        clearInterval(timer);
      }
    }, 1000);
    try {
      return await result;
    } finally {
      clearInterval(timer);
      disposePostingEffect?.();
      this.#altDialog = null;
      this.#pluginSession = null;
      this.#pluginPostingDisabled = false;
      pluginService?.composerDispatcher?.detach(this);
    }
  }

  async save() {
    const { post, currentUser = null } = this.options;
    if (
      this.#isPending ||
      this.#isLocked ||
      this.#pluginPostingDisabled ||
      !editSecondsLeft(post, Date.now(), currentUser)
    ) {
      return;
    }
    this.#error = "";
    this.#isPending = true;
    this.update();
    try {
      await this.options.onSave(this.#currentChanges());
      this.dismiss(true);
    } catch (error) {
      this.#isPending = false;
      this.#isLocked = error instanceof PostEditLockedError;
      this.#error =
        error instanceof PostEditError
          ? error.message
          : "Could not prepare the edit. Try saving again.";
      this.update();
    }
  }

  render({ dismiss, update, props: { post, currentUser = null } }) {
    const accountAllowed = isAccountOldEnoughToEdit(currentUser ?? post.author);
    const seconds = editSecondsLeft(post, Date.now(), currentUser);
    const isPending = this.#isPending;
    const isLocked = this.#isLocked;
    const charCount = graphemeCount(this.#text);
    const unchanged = !this.#hasChanges(post);
    const controlsDisabled = isPending || isLocked || !seconds;
    let warning = "";
    if (!unchanged) {
      try {
        buildEditedPostRecord(post.record, this.#currentChanges());
      } catch (error) {
        warning = error.message;
      }
    }
    const languageSummary =
      this.#langs.length > 0
        ? this.#langs.map((code) => getNameForLanguageCode(code)).join(", ")
        : "Language";
    const hasLabels = this.#labelValues.length > 0;
    const labelSummary = hasLabels
      ? `${this.#labelValues.length} ${this.#labelValues.length === 1 ? "warning" : "warnings"}`
      : "Content warning";
    return html`
      <div class="modal-dialog-content edit-post-content">
        <h2 class="modal-dialog-title">Edit post</h2>
        <textarea
          aria-label="Post text"
          rows="6"
          autofocus
          dir="auto"
          .value=${this.#text}
          ?readonly=${controlsDisabled}
          @input=${(event) => {
            this.#error = "";
            this.#text = event.target.value;
            update();
          }}
        ></textarea>
        ${this.#images.length > 0
          ? html`<div class="edit-post-images" data-testid="edit-post-images">
              ${this.#images.map((image, index) => {
                const alt = this.#imageAlts[index] || "";
                return html`<div class="edit-post-image-item">
                  ${image.thumb
                    ? html`<img src=${image.thumb} alt="" />`
                    : html`<div class="edit-post-image-placeholder">
                        <app-icon icon="image-line"></app-icon>
                      </div>`}
                  <button
                    type="button"
                    class="rounded-button rounded-button-secondary edit-post-alt-button"
                    data-testid="edit-post-image-alt-${index}"
                    ?disabled=${controlsDisabled}
                    @click=${() => this.#openAltTextDialog(index)}
                  >
                    ${alt ? `ALT: ${alt}` : "+ ALT"}
                  </button>
                </div>`;
              })}
            </div>`
          : null}
        <div class="edit-post-toolbar">
          <button
            type="button"
            class="edit-post-toolbar-button"
            data-testid="edit-post-languages"
            ?disabled=${controlsDisabled}
            @click=${() => this.#openLanguageDialog()}
          >
            <app-icon icon="globe-earth-line"></app-icon>
            <span>${languageSummary}</span>
          </button>
          <button
            type="button"
            class="edit-post-toolbar-button"
            data-testid="edit-post-labels"
            ?disabled=${controlsDisabled}
            @click=${() => this.#openLabelsDialog()}
          >
            <app-icon icon=${hasLabels ? "check" : "shield-line"}></app-icon>
            <span>${labelSummary}</span>
          </button>
        </div>
        <div class="edit-post-status">
          <span
            >${isLocked
              ? ""
              : !accountAllowed
                ? "Accounts must be at least 7 days old to edit posts."
                : !seconds
                  ? "Editing time expired."
                  : warning ||
                    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} left`}</span
          >
          ${characterCounterTemplate({ count: charCount, max: 300 })}
        </div>
        <div class="edit-post-error" role="alert">${this.#error}</div>
        <div class="modal-dialog-buttons">
          <button
            class="modal-dialog-button cancel-button"
            ?disabled=${isPending}
            @click=${() => dismiss(false)}
          >
            ${isLocked || !seconds ? "Close" : "Cancel"}
          </button>
          <button
            class="modal-dialog-button primary-button ${isPending
              ? "is-pending"
              : ""}"
            data-testid="edit-post-save"
            ?disabled=${unchanged ||
            warning ||
            isPending ||
            isLocked ||
            this.#pluginPostingDisabled ||
            !seconds}
            @click=${() => this.save()}
          >
            ${isPending
              ? html`Save
                  <div class="loading-spinner"></div>`
              : "Save"}
          </button>
        </div>
      </div>
    `;
  }
}
