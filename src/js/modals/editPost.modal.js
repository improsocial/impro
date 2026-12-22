import { html } from "/js/lib/lit-html.js";
import { Modal } from "/js/modals/modal.js";
import { editSecondsLeft } from "/js/dataHelpers.js";
import { PostEditError, PostEditLockedError } from "/js/dataLayer/mutations.js";
import { moveFacetsToText } from "/js/facetHelpers.js";
import { getByteLength, graphemeCount } from "/js/utils.js";

export class EditPostModal extends Modal {
  #text = "";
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

  async open() {
    this.#text = this.options.post.record.text;
    const result = super.open();
    const timer = setInterval(() => {
      if (!this.closing) {
        this.update();
      }
      if (!editSecondsLeft(this.options.post)) {
        clearInterval(timer);
      }
    }, 1000);
    try {
      return await result;
    } finally {
      clearInterval(timer);
    }
  }

  async save() {
    if (
      this.#isPending ||
      this.#isLocked ||
      !editSecondsLeft(this.options.post)
    ) {
      return;
    }
    this.#error = "";
    this.#isPending = true;
    this.update();
    try {
      await this.options.onSave(this.#text);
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

  render({ dismiss, update, props: { post } }) {
    const seconds = editSecondsLeft(post);
    const isPending = this.#isPending;
    const isLocked = this.#isLocked;
    const remaining = 300 - graphemeCount(this.#text);
    const unchanged = this.#text === post.record.text;
    let warning = "";
    if (!unchanged) {
      if (!this.#text.trim()) {
        warning = "Enter new post text.";
      } else if (remaining < 0 || getByteLength(this.#text) > 3000) {
        warning = "Shorten the post before saving.";
      } else if (
        post.record.facets?.length &&
        !moveFacetsToText(post.record.facets, post.record.text, this.#text)
      ) {
        warning = "Keep existing links, mentions and tags unchanged.";
      }
    }
    return html`
      <div class="modal-dialog-content edit-post-content">
        <h2 class="modal-dialog-title">Edit post</h2>
        <textarea
          aria-label="Post text"
          rows="6"
          autofocus
          dir="auto"
          .value=${this.#text}
          ?readonly=${isPending || isLocked || !seconds}
          @input=${(event) => {
            this.#error = "";
            this.#text = event.target.value;
            update();
          }}
        ></textarea>
        <div class="edit-post-status">
          <span
            >${isPending
              ? "Confirming edit…"
              : isLocked
                ? ""
                : !seconds
                  ? "Editing time expired."
                  : warning ||
                    `One edit · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} left`}</span
          >
          <span
            class="edit-post-remaining ${remaining < 0 ? "is-overflow" : ""}"
            aria-label="Characters remaining"
            >${remaining}</span
          >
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
