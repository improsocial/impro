import { html, render } from "/js/lib/lit-html.js";
import { Component } from "/js/components/component.js";
import { classnames, graphemeCount } from "/js/utils.js";
import { scrollLocks } from "/js/scrollLocks.js";
import { closeWithAnimation, resetScrollOnBlur } from "/js/dialogHelpers.js";
import { enableDragToDismiss } from "/js/dragHelpers.js";
import "/js/components/app-icon.js";

class ImageAltTextDialog extends Component {
  static tagName = "image-alt-text-dialog";

  #editRevision = 0;

  connectedCallback() {
    if (this.initialized) {
      return;
    }
    this.setAttribute("data-dialog-wrapper", "");
    this.scrollLock = null;
    this._generating = false;
    this._userEdited = false;
    this.innerHTML = "";
    this.render();
    this.initialized = true;
  }

  set value(value) {
    this._value = value;
    if (this.initialized) {
      this.render();
    }
  }

  get value() {
    return this._value || "";
  }

  set placeholder(value) {
    this._placeholder = value;
    if (this.initialized) {
      this.render();
    }
  }

  get placeholder() {
    return this._placeholder || "Alt text";
  }

  render() {
    const currentCharCount = graphemeCount(this.value);
    const maxChars = 2000;
    const charCountPercentage = Math.min(
      Math.round((currentCharCount / maxChars) * 100),
      100,
    );
    const isAboveCharLimit = currentCharCount > maxChars;

    render(
      html`<dialog
        class="image-alt-text-dialog bottom-sheet bottom-sheet-stacked"
        autofocus
        @click=${(e) => {
          if (e.target === e.currentTarget) {
            this.close();
          }
        }}
        @cancel=${(event) => {
          event.preventDefault();
          this.close();
        }}
        @close=${() => {
          this.scrollLock?.release();
          this.scrollLock = null;
          this.dispatchEvent(new CustomEvent("alt-text-dialog-closed"));
        }}
      >
        <div class="image-alt-text-dialog-content">
          <div class="image-alt-text-dialog-header">
            <h2>Add alt text</h2>
            <button
              class="dialog-close-button"
              aria-label="Close"
              data-testid="alt-text-close"
              @click=${() => this.close()}
            >
              <app-icon icon="close-line"></app-icon>
            </button>
          </div>
          <div class="image-alt-text-dialog-body sheet-scroll-region">
            ${this.imageUrl
              ? html`<div class="image-alt-text-dialog-image-container">
                  <img src="${this.imageUrl}" alt="Preview" />
                </div>`
              : ""}
            <div class="image-alt-text-dialog-input-container">
              <textarea
                class="image-alt-text-dialog-textarea"
                placeholder=${this.placeholder}
                .value=${this.value}
                @input=${(e) => {
                  this._userEdited = true;
                  this.#editRevision++;
                  this.value = e.target.value;
                  this.render();
                }}
                maxlength="2000"
              ></textarea>
            </div>
          </div>
          <div class="image-alt-text-dialog-footer">
            <div
              class=${classnames("word-count", {
                overflow: isAboveCharLimit,
              })}
            >
              <span class="word-count-text"
                >${maxChars - currentCharCount}</span
              >
              <div class="word-count-indicator">
                <div
                  class="word-count-indicator-bar"
                  style="height: ${charCountPercentage}%"
                ></div>
              </div>
            </div>
            <div class="image-alt-text-dialog-footer-buttons">
              ${this.onGenerateAltText
                ? html`<button
                    class="rounded-button rounded-button-secondary"
                    data-testid="alt-text-generate"
                    @click=${() => this._handleGenerate()}
                    .disabled=${this._generating}
                  >
                    ${this._generating ? "Generating…" : "Generate"}
                  </button>`
                : ""}
              <button
                class="rounded-button rounded-button-primary"
                data-testid="alt-text-save"
                @click=${() => this.save()}
                .disabled=${isAboveCharLimit || this._generating}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      </dialog>`,
      this,
    );
  }

  open() {
    this.scrollLock ??= scrollLocks.acquire({ target: this });
    const dialog = this.querySelector(".image-alt-text-dialog");
    if (dialog?.open) return;
    dialog.showModal();
    this.querySelector(".image-alt-text-dialog-textarea")?.focus({
      preventScroll: true,
    });

    enableDragToDismiss(dialog, {
      onDismiss: () => this.close(),
      ignoreTouchTarget: (element) =>
        element.closest("button, textarea") !== null,
    });

    resetScrollOnBlur(
      dialog,
      this.querySelector(".image-alt-text-dialog-body"),
    );
  }

  close() {
    return closeWithAnimation(this.querySelector(".image-alt-text-dialog"));
  }

  async _handleGenerate() {
    if (!this.onGenerateAltText || this._generating) return;
    const editRevision = this.#editRevision;
    this._generating = true;
    this.render();
    try {
      const generated = await this.onGenerateAltText();
      if (
        this.isConnected &&
        this.#editRevision === editRevision &&
        typeof generated === "string" &&
        generated.trim()
      ) {
        this._userEdited = true;
        this.value = generated.trim();
      }
    } finally {
      this._generating = false;
      this.render();
    }
  }

  save() {
    this.dispatchEvent(
      new CustomEvent("alt-text-saved", {
        detail: {
          altText: this.value,
        },
      }),
    );
    this.close();
  }

  disconnectedCallback() {
    this.scrollLock?.release();
    this.scrollLock = null;
  }
}

ImageAltTextDialog.register();
