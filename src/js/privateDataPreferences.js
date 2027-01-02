import { arrayOrEmpty } from "/js/utils.js";
import { ComputedMap, Signal } from "/js/signals.js";
import { readGifHistory, readSearchHistory } from "/js/dataHelpers.js";

export const HIDDEN_POSTS_PREF_TYPE =
  "app.bsky.actor.defs#improHiddenPostsPref";
export const PLUGIN_SETTINGS_PREF_TYPE =
  "app.bsky.actor.defs#improPluginSettingsPref";
export const INSTALLED_PLUGINS_PREF_TYPE =
  "app.bsky.actor.defs#improInstalledPluginsPref";
export const SEARCH_HISTORY_PREF_TYPE =
  "app.bsky.actor.defs#improSearchHistoryPref";
export const GIF_HISTORY_PREF_TYPE = "app.bsky.actor.defs#improGifHistoryPref";
export const SPACE_MIGRATION_PREF_TYPE =
  "app.bsky.actor.defs#improSpaceMigrationPref";

function getPreference(preferences, type) {
  return preferences.obj.find((preference) => preference.$type === type);
}

function withPreferenceFields(preferences, type, fields) {
  const clone = preferences.clone();
  const existing = getPreference(clone, type);
  if (existing) {
    Object.assign(existing, fields);
  } else {
    clone.obj.push({ $type: type, ...fields });
  }
  return clone;
}

function isPluginSettingsPreference(preference, pluginId) {
  return (
    preference.$type === PLUGIN_SETTINGS_PREF_TYPE &&
    preference.pluginId === pluginId
  );
}

const installedPluginsEntry = {
  read: (preferences) =>
    arrayOrEmpty(
      getPreference(preferences, INSTALLED_PLUGINS_PREF_TYPE)?.plugins,
    ),
  write: (preferences, plugins) =>
    withPreferenceFields(preferences, INSTALLED_PLUGINS_PREF_TYPE, { plugins }),
};

const hiddenPostsEntry = {
  read: (preferences) =>
    arrayOrEmpty(getPreference(preferences, HIDDEN_POSTS_PREF_TYPE)?.items),
  write: (preferences, items) =>
    withPreferenceFields(preferences, HIDDEN_POSTS_PREF_TYPE, { items }),
};

const searchHistoryEntry = {
  read: (preferences) => {
    const preference = getPreference(preferences, SEARCH_HISTORY_PREF_TYPE);
    return readSearchHistory({
      searches: preference?.searches,
      profiles: preference?.profiles,
    });
  },
  write: (preferences, { searches, profiles }) =>
    withPreferenceFields(preferences, SEARCH_HISTORY_PREF_TYPE, {
      searches,
      profiles,
    }),
};

const gifHistoryEntry = {
  read: (preferences) =>
    readGifHistory(getPreference(preferences, GIF_HISTORY_PREF_TYPE)?.gifs),
  write: (preferences, gifs) =>
    withPreferenceFields(preferences, GIF_HISTORY_PREF_TYPE, { gifs }),
};

const spaceMigrationEntry = {
  read: (preferences) => {
    const preference = getPreference(preferences, SPACE_MIGRATION_PREF_TYPE);
    if (!preference) return null;
    return { version: preference.version, migratedAt: preference.migratedAt };
  },
  write: (preferences, { version, migratedAt }) =>
    withPreferenceFields(preferences, SPACE_MIGRATION_PREF_TYPE, {
      version,
      migratedAt,
    }),
};

function pluginSettingsEntry(pluginId) {
  return {
    read: (preferences) =>
      preferences.obj.find((preference) =>
        isPluginSettingsPreference(preference, pluginId),
      )?.data ?? null,
    write: (preferences, data) => {
      const clone = preferences.clone();
      const existing = clone.obj.find((preference) =>
        isPluginSettingsPreference(preference, pluginId),
      );
      if (existing) {
        existing.data = data;
      } else {
        clone.obj.push({ $type: PLUGIN_SETTINGS_PREF_TYPE, pluginId, data });
      }
      return clone;
    },
  };
}

export class PreferencesPrivateDataSource {
  constructor(preferencesProvider) {
    this.preferencesProvider = preferencesProvider;
    const read = (entry) => {
      const preferences = preferencesProvider.$preferences.get();
      return preferences ? entry.read(preferences) : null;
    };
    this.$installedPlugins = new Signal.Computed(() =>
      read(installedPluginsEntry),
    );
    this.$pluginSettingsLoaded = new ComputedMap(
      () => preferencesProvider.$preferences.get() !== null,
    );
    this.$pluginSettings = new ComputedMap((pluginId) =>
      read(pluginSettingsEntry(pluginId)),
    );
    this.$hiddenPostUris = new Signal.Computed(() => read(hiddenPostsEntry));
    this.$searchHistory = new Signal.Computed(() => read(searchHistoryEntry));
    this.$gifHistory = new Signal.Computed(() => read(gifHistoryEntry));
    this.$spaceMigration = new Signal.Computed(() => read(spaceMigrationEntry));
  }

  async loadInstalledPlugins() {
    await this.preferencesProvider.revalidatePreferences();
  }

  async loadPluginSettings(pluginId) {
    await this.preferencesProvider.revalidatePreferences();
  }

  async loadHiddenPosts() {
    await this.preferencesProvider.revalidatePreferences();
  }

  async loadSearchHistory() {
    await this.preferencesProvider.revalidatePreferences();
  }

  async loadGifHistory() {
    await this.preferencesProvider.revalidatePreferences();
  }

  addInstalledPlugin(plugin) {
    return this._update(installedPluginsEntry, (plugins) => [
      ...plugins,
      plugin,
    ]);
  }

  removeInstalledPlugin(pluginId) {
    return this._update(installedPluginsEntry, (plugins) =>
      plugins.filter((plugin) => plugin.id !== pluginId),
    );
  }

  updateInstalledPlugins(pluginIds, update, { skipMissing = false } = {}) {
    const ids = new Set(pluginIds);
    return this._update(installedPluginsEntry, (plugins) => {
      if (!skipMissing) {
        const installed = new Set(plugins.map((plugin) => plugin.id));
        for (const id of ids) {
          if (!installed.has(id)) {
            throw new Error(`Plugin not installed: ${id}`);
          }
        }
      }
      return plugins.map((plugin) =>
        ids.has(plugin.id) ? update(plugin) : plugin,
      );
    });
  }

  setPluginSettings(pluginId, data) {
    return this._update(pluginSettingsEntry(pluginId), () => data);
  }

  async clearPluginSettings(pluginId) {
    await this.preferencesProvider.updatePreferences((preferences) => {
      const clone = preferences.clone();
      clone.obj = clone.obj.filter(
        (preference) => !isPluginSettingsPreference(preference, pluginId),
      );
      return clone;
    });
  }

  addHiddenPost(postUri) {
    return this._update(hiddenPostsEntry, (uris) => [...uris, postUri]);
  }

  updateSearchHistory(update) {
    return this._update(searchHistoryEntry, update);
  }

  updateGifHistory(update) {
    return this._update(gifHistoryEntry, update);
  }

  setSpaceMigration(migration) {
    return this._update(spaceMigrationEntry, () => migration);
  }

  async _update(entry, update) {
    const preferences = await this.preferencesProvider.updatePreferences(
      (preferences) =>
        entry.write(preferences, update(entry.read(preferences))),
    );
    return entry.read(preferences);
  }
}
