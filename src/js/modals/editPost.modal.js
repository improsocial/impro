import { html } from "/js/lib/lit-html.js";
import { Modal } from "/js/modals/modal.js";
import {
  editSecondsLeft,
  editText,
  PostEditError,
  PostEditLockedError,
} from "/js/postEdit.js";
import { graphemeCount } from "/js/utils.js";

export class EditPostModal extends Modal {
  get attributes() {
    return { "data-testid": "edit-post-modal", "aria-label": "Edit post" };
  }

  get dragToDismiss() {
    return false;
  }

  canDismiss() {
    return !this.pending;
  }

  async open() {
    this.text = this.options.post.record.text;
    const result = super.open();
    const timer = setInterval(() => {
      if (!this.closing) this.update();
      if (!editSecondsLeft(this.options.post)) clearInterval(timer);
    }, 1000);
    try {
      return await result;
    } finally {
      clearInterval(timer);
    }
  }

  async save() {
    if (this.pending || this.locked || !editSecondsLeft(this.options.post))
      return;
    this.error = "";
    this.pending = true;
    this.update();
    try {
      await this.options.onSave(this.text);
      this.dismiss(true);
    } catch (error) {
      this.pending = false;
      this.locked = error instanceof PostEditLockedError;
      this.error =
        error instanceof PostEditError
          ? error.message
          : "Could not prepare the edit. Try saving again.";
      this.update();
    }
  }

  render({ dismiss, update, props: { post } }) {
    const seconds = editSecondsLeft(post);
    const remaining = 300 - graphemeCount(this.text);
    const unchanged = this.text === post.record.text;
    let warning = "";
    if (!unchanged) {
      try {
        editText(post.record, this.text);
      } catch (error) {
        warning = error.message;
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
          .value=${this.text}
          ?readonly=${this.pending || this.locked || !seconds}
          @input=${(event) => {
            this.error = "";
            this.text = event.target.value;
            update();
          }}
        ></textarea>
        <div class="edit-post-status">
          <span
            >${this.pending
              ? "Confirming edit…"
              : this.locked
                ? ""
                : !seconds
                  ? "Editing time expired."
                  : warning ||
                    `One edit · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} left`}</span
          >
          <span aria-label="Characters remaining">${remaining}</span>
        </div>
        <div role="alert">${this.error}</div>
        <div class="modal-dialog-buttons">
          <button
            class="modal-dialog-button cancel-button"
            ?disabled=${this.pending}
            @click=${() => dismiss(false)}
          >
            ${this.locked || !seconds ? "Close" : "Cancel"}
          </button>
          <button
            class="modal-dialog-button primary-button"
            data-testid="edit-post-save"
            ?disabled=${unchanged ||
            warning ||
            this.pending ||
            this.locked ||
            !seconds}
            @click=${() => this.save()}
          >
            Save
          </button>
        </div>
      </div>
    `;
  }
}
