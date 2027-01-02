import { Signal, ComputedMap } from "/js/signals.js";
import { arrayOrEmpty, isNil } from "/js/utils.js";
import { isRecordNotFoundError, isSpaceNotFoundError } from "/js/api.js";
import { readGifHistory, readSearchHistory } from "/js/dataHelpers.js";
import { hasActiveSearchFilters } from "/js/searchFilters.js";

export const INSTALLED_PLUGIN_COLLECTION = "social.impro.installedPlugin";
export const PLUGIN_SETTINGS_COLLECTION = "social.impro.pluginSettings";
export const HIDDEN_POST_COLLECTION = "social.impro.hiddenPost";
export const SEARCH_HISTORY_COLLECTION = "social.impro.searchHistory";
export const GIF_HISTORY_COLLECTION = "social.impro.gifHistory";
export const MIGRATION_COLLECTION = "social.impro.migration";

const SELF_KEY = "self";
const APPLY_WRITES = "com.atproto.space.applyWrites";
const MAX_WRITES_PER_REQUEST = 200;
const LIST_PAGE_SIZE = 1000;
const MIGRATION_VERSION = 1;

function withoutEmptyFields(object) {
  return Object.fromEntries(
    Object.entries(object).filter(([, value]) => !isNil(value)),
  );
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function encodeRecordKey(value) {
  const encoded = value.replace(/[^A-Za-z0-9._:-]/gu, (char) =>
    [...new TextEncoder().encode(char)]
      .map((byte) => `~${byte.toString(16).toUpperCase().padStart(2, "0")}`)
      .join(""),
  );
  return encoded === "." || encoded === ".."
    ? encoded.replaceAll(".", "~2E")
    : encoded;
}

function collectionWrites(collection, existingRecords, desired) {
  const existing = new Map(
    existingRecords.map((record) => [record.rkey, record.value]),
  );
  const writes = [];
  for (const { rkey, value } of desired) {
    const record = { $type: collection, ...value };
    const current = existing.get(rkey);
    if (!current) {
      writes.push({
        $type: `${APPLY_WRITES}#create`,
        collection,
        rkey,
        value: record,
      });
    } else if (canonicalJson(current) !== canonicalJson(record)) {
      writes.push({
        $type: `${APPLY_WRITES}#update`,
        collection,
        rkey,
        value: record,
      });
    }
  }
  return writes;
}

function installedPluginRecords(plugins) {
  return plugins.map((plugin) => ({
    rkey: encodeRecordKey(plugin.id),
    value: withoutEmptyFields(plugin),
  }));
}

function isInstalledPluginRecord(record) {
  return typeof record.value?.id === "string";
}

function installedPluginsFromRecords(records) {
  return records.map(({ value: { $type, order, ...plugin } }) => plugin);
}

function searchHistoryFromRecord(value) {
  return readSearchHistory({
    searches: arrayOrEmpty(value?.searches).map((entry) => {
      const { searchedAt, ...search } = entry ?? {};
      return { ...search, ts: Date.parse(searchedAt) || 0 };
    }),
    profiles: value?.profiles,
  });
}

function searchHistoryRecordValue({ searches, profiles }) {
  return {
    searches: searches.map(({ ts, filters, ...search }) =>
      withoutEmptyFields({
        ...search,
        filters: hasActiveSearchFilters(filters) ? filters : null,
        searchedAt: new Date(ts).toISOString(),
      }),
    ),
    profiles,
  };
}

export class SpacePrivateDataSource {
  constructor(api, cachedState) {
    this.api = api;
    this.$installedPlugins = cachedState.$privateInstalledPlugins;
    this.$hiddenPostUris = cachedState.$privateHiddenPostUris;
    this._$allPluginSettings = cachedState.$privatePluginSettings;
    this._$migrationVersion = cachedState.$privateDataMigrationVersion;
    this.$pluginSettings = new ComputedMap(
      (pluginId) => this._$allPluginSettings.get()?.[pluginId] ?? null,
    );
    this.$pluginSettingsLoaded = new ComputedMap(
      () => this._$allPluginSettings.get() !== null,
    );
    this._pendingPluginSettingsRefresh = null;
    this.$searchHistory = new Signal.State(null);
    this.$gifHistory = new Signal.State(null);
    this._queues = new Map();
  }

  // Serialize refreshes and edits within a collection so older reads can't undo writes.
  _queue(collection, operation) {
    const previous = this._queues.get(collection) ?? Promise.resolve();
    const result = previous.then(operation);
    this._queues.set(
      collection,
      result.catch(() => {}),
    );
    return result;
  }

  loadInstalledPlugins() {
    return this._queue(INSTALLED_PLUGIN_COLLECTION, async () => {
      const records = await this._listInstalledPluginRecords();
      this.$installedPlugins.set(installedPluginsFromRecords(records));
    });
  }

  loadPluginSettings(pluginId) {
    return this.refreshPluginSettings();
  }

  refreshPluginSettings() {
    this._pendingPluginSettingsRefresh ??= this._queue(
      PLUGIN_SETTINGS_COLLECTION,
      async () => {
        const records = await this._listRecords(PLUGIN_SETTINGS_COLLECTION);
        this._$allPluginSettings.set(
          Object.fromEntries(
            records
              .filter(({ value }) => typeof value?.pluginId === "string")
              .map(({ value }) => [value.pluginId, value.data]),
          ),
        );
      },
    ).finally(() => {
      this._pendingPluginSettingsRefresh = null;
    });
    return this._pendingPluginSettingsRefresh;
  }

  _setStoredPluginSettings(pluginId, data) {
    const all = this._$allPluginSettings.get();
    if (!all) return;
    const next = { ...all };
    if (isNil(data)) {
      delete next[pluginId];
    } else {
      next[pluginId] = data;
    }
    this._$allPluginSettings.set(next);
  }

  async loadHiddenPosts() {
    try {
      await this._queue(HIDDEN_POST_COLLECTION, async () => {
        const records = await this._listRecords(HIDDEN_POST_COLLECTION);
        this.$hiddenPostUris.set(
          records
            .map((record) => record.value?.subject)
            .filter((subject) => typeof subject === "string"),
        );
      });
    } catch (error) {
      if (this.$hiddenPostUris.get() === null) {
        this.$hiddenPostUris.set([]);
      }
      throw error;
    }
  }

  loadSearchHistory() {
    return this._queue(SEARCH_HISTORY_COLLECTION, async () => {
      const record = await this._getRecord(SEARCH_HISTORY_COLLECTION, SELF_KEY);
      this.$searchHistory.set(searchHistoryFromRecord(record?.value));
    });
  }

  loadGifHistory() {
    return this._queue(GIF_HISTORY_COLLECTION, async () => {
      const record = await this._getRecord(GIF_HISTORY_COLLECTION, SELF_KEY);
      this.$gifHistory.set(readGifHistory(record?.value.gifs));
    });
  }

  // A targeted write can't populate a list we haven't loaded yet.
  _mergeInstalledPlugins(plugins, removedIds = []) {
    const current = this.$installedPlugins.get();
    if (!current) return null;
    const byId = new Map(current.map((plugin) => [plugin.id, plugin]));
    for (const id of removedIds) byId.delete(id);
    for (const plugin of plugins) byId.set(plugin.id, plugin);
    const next = [...byId.values()];
    this.$installedPlugins.set(next);
    return next;
  }

  addInstalledPlugin(plugin) {
    return this._queue(INSTALLED_PLUGIN_COLLECTION, async () => {
      await this._applyWrites(
        collectionWrites(
          INSTALLED_PLUGIN_COLLECTION,
          [],
          installedPluginRecords([plugin]),
        ),
      );
      return this._mergeInstalledPlugins([plugin]);
    });
  }

  removeInstalledPlugin(pluginId) {
    return this._queue(INSTALLED_PLUGIN_COLLECTION, async () => {
      try {
        await this.api.deletePrivateSpaceRecord(
          INSTALLED_PLUGIN_COLLECTION,
          encodeRecordKey(pluginId),
        );
      } catch (error) {
        if (!isRecordNotFoundError(error)) throw error;
      }
      return this._mergeInstalledPlugins([], [pluginId]);
    });
  }

  updateInstalledPlugins(pluginIds, update, { skipMissing = false } = {}) {
    return this._queue(INSTALLED_PLUGIN_COLLECTION, async () => {
      const ids = [...new Set(pluginIds)];
      const results = await Promise.all(
        ids.map(async (id) => {
          const record = await this._getRecord(
            INSTALLED_PLUGIN_COLLECTION,
            encodeRecordKey(id),
          );
          if (record?.value?.id === id) return record;
          if (!record && skipMissing) return null;
          throw new Error(`Plugin not installed: ${id}`);
        }),
      );
      const removedIds = ids.filter((id, index) => !results[index]);
      const records = results.filter(Boolean);
      const plugins = installedPluginsFromRecords(records).map((plugin) =>
        update(plugin),
      );
      await this._applyWrites(
        collectionWrites(
          INSTALLED_PLUGIN_COLLECTION,
          records,
          installedPluginRecords(plugins),
        ),
      );
      return this._mergeInstalledPlugins(plugins, removedIds);
    });
  }

  setPluginSettings(pluginId, data) {
    return this._queue(PLUGIN_SETTINGS_COLLECTION, async () => {
      await this.api.putPrivateSpaceRecord(
        PLUGIN_SETTINGS_COLLECTION,
        encodeRecordKey(pluginId),
        { pluginId, data },
      );
      this._setStoredPluginSettings(pluginId, data);
      return data;
    });
  }

  clearPluginSettings(pluginId) {
    return this._queue(PLUGIN_SETTINGS_COLLECTION, async () => {
      await this.api.deletePrivateSpaceRecord(
        PLUGIN_SETTINGS_COLLECTION,
        encodeRecordKey(pluginId),
      );
      this._setStoredPluginSettings(pluginId, null);
    });
  }

  addHiddenPost(postUri) {
    return this._queue(HIDDEN_POST_COLLECTION, async () => {
      await this.api.putPrivateSpaceRecord(
        HIDDEN_POST_COLLECTION,
        encodeRecordKey(postUri),
        { subject: postUri, createdAt: new Date().toISOString() },
      );
      const uris = this.$hiddenPostUris.get();
      if (uris && !uris.includes(postUri)) {
        this.$hiddenPostUris.set([...uris, postUri]);
      }
      return this.$hiddenPostUris.get();
    });
  }

  updateSearchHistory(update) {
    return this._queue(SEARCH_HISTORY_COLLECTION, async () => {
      const record = await this._getRecord(SEARCH_HISTORY_COLLECTION, SELF_KEY);
      const next = update(searchHistoryFromRecord(record?.value));
      await this.api.putPrivateSpaceRecord(
        SEARCH_HISTORY_COLLECTION,
        SELF_KEY,
        searchHistoryRecordValue(next),
      );
      const history = readSearchHistory(next);
      this.$searchHistory.set(history);
      return history;
    });
  }

  updateGifHistory(update) {
    return this._queue(GIF_HISTORY_COLLECTION, async () => {
      const record = await this._getRecord(GIF_HISTORY_COLLECTION, SELF_KEY);
      const next = update(readGifHistory(record?.value.gifs));
      await this.api.putPrivateSpaceRecord(GIF_HISTORY_COLLECTION, SELF_KEY, {
        gifs: next,
      });
      const gifs = readGifHistory(next);
      this.$gifHistory.set(gifs);
      return gifs;
    });
  }

  async importFrom(preferencesSource) {
    if (this._$migrationVersion.get() >= MIGRATION_VERSION) return;
    const marker = await this._getRecord(MIGRATION_COLLECTION, SELF_KEY);
    if (marker?.value.version >= MIGRATION_VERSION) {
      this._$migrationVersion.set(marker.value.version);
      return;
    }

    const [
      ,
      pluginRecords,
      settingsRecords,
      hiddenRecords,
      searchRecord,
      gifRecord,
    ] = await Promise.all([
      preferencesSource.loadInstalledPlugins(),
      this._listInstalledPluginRecords(),
      this._listRecords(PLUGIN_SETTINGS_COLLECTION),
      this._listRecords(HIDDEN_POST_COLLECTION),
      this._getRecord(SEARCH_HISTORY_COLLECTION, SELF_KEY),
      this._getRecord(GIF_HISTORY_COLLECTION, SELF_KEY),
    ]);
    const installedPlugins = preferencesSource.$installedPlugins.get();
    const hiddenPostUris = preferencesSource.$hiddenPostUris.get();
    const migration = {
      version: MIGRATION_VERSION,
      migratedAt: new Date().toISOString(),
    };
    const existingHiddenKeys = new Set(
      hiddenRecords.map((record) => record.rkey),
    );
    const settings = installedPlugins
      .map((plugin) => ({
        pluginId: plugin.id,
        data: preferencesSource.$pluginSettings.get(plugin.id),
      }))
      .filter(({ data }) => !isNil(data));

    const dataWrites = this._applyWrites([
      ...collectionWrites(
        INSTALLED_PLUGIN_COLLECTION,
        pluginRecords,
        installedPluginRecords(installedPlugins),
      ),
      ...collectionWrites(
        PLUGIN_SETTINGS_COLLECTION,
        settingsRecords,
        settings.map((value) => ({
          rkey: encodeRecordKey(value.pluginId),
          value,
        })),
      ),
      ...collectionWrites(
        HIDDEN_POST_COLLECTION,
        hiddenRecords,
        hiddenPostUris
          .map((uri) => ({
            rkey: encodeRecordKey(uri),
            value: { subject: uri, createdAt: migration.migratedAt },
          }))
          .filter(({ rkey }) => !existingHiddenKeys.has(rkey)),
      ),
      ...collectionWrites(
        SEARCH_HISTORY_COLLECTION,
        searchRecord ? [searchRecord] : [],
        [
          {
            rkey: SELF_KEY,
            value: searchHistoryRecordValue(
              preferencesSource.$searchHistory.get(),
            ),
          },
        ],
      ),
      ...collectionWrites(
        GIF_HISTORY_COLLECTION,
        gifRecord ? [gifRecord] : [],
        [
          {
            rkey: SELF_KEY,
            value: { gifs: preferencesSource.$gifHistory.get() },
          },
        ],
      ),
    ]);
    await Promise.all([
      dataWrites,
      preferencesSource.setSpaceMigration(migration),
    ]);
    await this.api.putPrivateSpaceRecord(
      MIGRATION_COLLECTION,
      SELF_KEY,
      migration,
    );
    this._$migrationVersion.set(MIGRATION_VERSION);
  }

  async _applyWrites(writes) {
    for (let i = 0; i < writes.length; i += MAX_WRITES_PER_REQUEST) {
      await this.api.applyPrivateSpaceWrites(
        writes.slice(i, i + MAX_WRITES_PER_REQUEST),
      );
    }
  }

  async _listInstalledPluginRecords() {
    const records = await this._listRecords(INSTALLED_PLUGIN_COLLECTION);
    return records.filter(isInstalledPluginRecord);
  }

  async _getRecord(collection, rkey) {
    try {
      const { value } = await this.api.getPrivateSpaceRecord(collection, rkey);
      return { collection, rkey, value };
    } catch (error) {
      if (isRecordNotFoundError(error) || isSpaceNotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }

  async _listRecords(collection) {
    const records = [];
    let cursor = null;
    try {
      do {
        const page = await this.api.listPrivateSpaceRecords(collection, {
          limit: LIST_PAGE_SIZE,
          cursor,
        });
        records.push(...page.records);
        cursor = page.cursor ?? null;
      } while (cursor);
    } catch (error) {
      if (!isSpaceNotFoundError(error)) throw error;
    }
    return records;
  }
}
