import { Signal, SignalSet } from "/js/signals.js";
import { truncateGraphemes } from "/js/utils.js";

const MAX_ALT_TEXT_LENGTH = 2000;

function normalizeAltText(text) {
  if (typeof text !== "string") return "";
  return truncateGraphemes(text.trim(), MAX_ALT_TEXT_LENGTH);
}

function requireAltText(method, text) {
  if (typeof text !== "string") {
    throw new Error(`${method} requires text to be a string`);
  }
  return normalizeAltText(text);
}

export class PluginComposerDispatcher {
  constructor({ getImageAddedListeners }) {
    this._getImageAddedListeners = getImageAddedListeners;
    this._composer = null;
    this._postingDisabledPlugins = new SignalSet();
    this.$postingDisabled = new Signal.Computed(
      () => this._postingDisabledPlugins.size > 0,
    );
  }

  attach(composer) {
    if (this._composer) this.detach(this._composer);
    this._session = new AbortController();
    this._composer = composer;
    return this._session.signal;
  }

  detach(composer) {
    if (this._composer !== composer) return;
    this._session.abort();
    this._session = null;
    this._composer = null;
    this._postingDisabledPlugins.clear();
  }

  hasImageAddedListeners() {
    return this._getImageAddedListeners().length > 0;
  }

  async runImageAdded(context) {
    const results = await Promise.all(
      this._getImageAddedListeners().map(async ([pluginId, handler]) => {
        try {
          const result = await handler(context);
          return normalizeAltText(result?.altText);
        } catch (error) {
          console.error(
            `Plugin ${pluginId} post-composer-image-added handler failed:`,
            error,
          );
          return "";
        }
      }),
    );
    return results.find((altText) => altText !== "") ?? null;
  }

  async getImage(imageId) {
    if (!this._composer) return null;
    return this._composer.getPluginImage(imageId);
  }

  setImageAltText(imageId, text, revision) {
    const altText = requireAltText("setImageAltText", text);
    if (!this._composer) return false;
    return this._composer.setImageAltText(imageId, altText, revision);
  }

  setAltTextInput(imageId, text, revision) {
    const altText = requireAltText("setAltTextInput", text);
    if (!this._composer) return false;
    return this._composer.setAltTextInput(imageId, altText, revision);
  }

  setPostingDisabled(pluginId, disabled) {
    if (!disabled) {
      this.clearPostingDisabled(pluginId);
      return;
    }
    if (!this._composer) return;
    this._postingDisabledPlugins.add(pluginId);
  }

  clearPostingDisabled(pluginId) {
    this._postingDisabledPlugins.delete(pluginId);
  }
}
