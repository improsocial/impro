import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GIF_HISTORY_PREF_TYPE,
  HIDDEN_POSTS_PREF_TYPE,
  INSTALLED_PLUGINS_PREF_TYPE,
  PLUGIN_SETTINGS_PREF_TYPE,
  SEARCH_HISTORY_PREF_TYPE,
  SPACE_MIGRATION_PREF_TYPE,
  PreferencesPrivateDataSource,
} from "/js/privateDataPreferences.js";
import {
  addRecentSearch,
  addRecentSearchProfile,
  createMinimalGifObject,
} from "/js/dataHelpers.js";
import { createGif } from "../../shared/factories.js";
import { makeTestPreferencesProvider } from "../testHelpers.js";

const emptyHistory = { searches: [], profiles: [] };

describe("PreferencesPrivateDataSource", () => {
  async function makeSource(preferences = [], options = {}) {
    const { provider, server } = await makeTestPreferencesProvider({
      preferences,
      ...options,
    });
    return { source: new PreferencesPrivateDataSource(provider), server };
  }

  function storedOfType(server, type) {
    return server.stored.filter((pref) => pref.$type === type);
  }

  it("refreshes cached values and shares concurrent loads across types", async () => {
    const { source, server } = await makeSource();
    server.stored = [
      { $type: INSTALLED_PLUGINS_PREF_TYPE, plugins: [{ id: "alpha" }] },
      { $type: PLUGIN_SETTINGS_PREF_TYPE, pluginId: "alpha", data: { x: 1 } },
    ];
    await Promise.all([
      source.loadInstalledPlugins(),
      source.loadPluginSettings("alpha"),
      source.loadHiddenPosts(),
      source.loadSearchHistory(),
      source.loadGifHistory(),
    ]);
    assert.equal(server.getCalls, 1);
    assert.deepEqual(source.$installedPlugins.get(), [{ id: "alpha" }]);
    assert.deepEqual(source.$pluginSettings.get("alpha"), { x: 1 });

    server.stored = [];
    await source.loadPluginSettings("alpha");
    assert.equal(server.getCalls, 2);
    assert.equal(source.$pluginSettings.get("alpha"), null);
  });

  it("reads empty values when nothing is stored", async () => {
    const { source } = await makeSource();
    assert.deepEqual(source.$installedPlugins.get(), []);
    assert.deepEqual(source.$pluginSettings.get("my-plugin"), null);
    assert.deepEqual(source.$hiddenPostUris.get(), []);
    assert.deepEqual(source.$searchHistory.get(), emptyHistory);
    assert.deepEqual(source.$gifHistory.get(), []);
  });

  it("reads each item from its preference entry", async () => {
    const plugins = [{ id: "alpha", version: "1.0.0", enabled: true }];
    const uri = "at://did:plc:a/app.bsky.feed.post/1";
    const history = {
      searches: [{ q: "cats", ts: 1 }],
      profiles: ["did:plc:a"],
    };
    const gifs = [createMinimalGifObject(createGif({ id: "g1" }))];
    const { source } = await makeSource([
      { $type: INSTALLED_PLUGINS_PREF_TYPE, plugins },
      { $type: PLUGIN_SETTINGS_PREF_TYPE, pluginId: "alpha", data: { a: 1 } },
      { $type: HIDDEN_POSTS_PREF_TYPE, items: [uri] },
      { $type: SEARCH_HISTORY_PREF_TYPE, ...history },
      { $type: GIF_HISTORY_PREF_TYPE, gifs },
    ]);
    assert.deepEqual(source.$installedPlugins.get(), plugins);
    assert.deepEqual(source.$pluginSettings.get("alpha"), { a: 1 });
    assert.deepEqual(source.$pluginSettings.get("beta"), null);
    assert.deepEqual(source.$hiddenPostUris.get(), [uri]);
    assert.deepEqual(source.$searchHistory.get(), {
      searches: [{ q: "cats", ts: 1, filters: {} }],
      profiles: ["did:plc:a"],
    });
    assert.deepEqual(source.$gifHistory.get(), gifs);
  });

  it("hands out cleaned search and GIF history", async () => {
    const { source } = await makeSource([
      {
        $type: SEARCH_HISTORY_PREF_TYPE,
        searches: [{ q: "cats", ts: "soon" }, null, { q: "" }],
        profiles: "not a list",
      },
      { $type: GIF_HISTORY_PREF_TYPE, gifs: [{ id: "broken" }] },
    ]);
    assert.deepEqual(source.$searchHistory.get(), {
      searches: [{ q: "cats", ts: 0, filters: {} }],
      profiles: [],
    });
    assert.deepEqual(source.$gifHistory.get(), []);
  });

  it("passes the cleaned value to updates and stores the result", async () => {
    const { source, server } = await makeSource([
      { $type: SEARCH_HISTORY_PREF_TYPE, searches: [null], profiles: [] },
    ]);
    const result = await source.updateSearchHistory((history) =>
      addRecentSearchProfile(history, "did:plc:a"),
    );
    assert.deepEqual(result, { searches: [], profiles: ["did:plc:a"] });
    assert.deepEqual(storedOfType(server, SEARCH_HISTORY_PREF_TYPE), [
      {
        $type: SEARCH_HISTORY_PREF_TYPE,
        searches: [],
        profiles: ["did:plc:a"],
      },
    ]);
  });

  it("waits for a load instead of reading empty", async () => {
    const { source } = await makeSource(
      [{ $type: HIDDEN_POSTS_PREF_TYPE, items: ["at://x"] }],
      { loaded: false },
    );
    assert.equal(source.$hiddenPostUris.get(), null);
    await source.loadHiddenPosts();
    assert.deepEqual(source.$hiddenPostUris.get(), ["at://x"]);
  });

  it("applies updates to the stored value and returns the result", async () => {
    const { source, server } = await makeSource([
      {
        $type: INSTALLED_PLUGINS_PREF_TYPE,
        plugins: [{ id: "alpha", enabled: true }],
      },
    ]);
    const result = await source.addInstalledPlugin({
      id: "beta",
      enabled: false,
    });
    const expected = [
      { id: "alpha", enabled: true },
      { id: "beta", enabled: false },
    ];
    assert.deepEqual(result, expected);
    assert.deepEqual(storedOfType(server, INSTALLED_PLUGINS_PREF_TYPE), [
      { $type: INSTALLED_PLUGINS_PREF_TYPE, plugins: expected },
    ]);
    assert.deepEqual(server.putCalls, 1);
  });

  it("creates entries on first write and leaves other preferences alone", async () => {
    const saved = { $type: "app.bsky.actor.defs#savedFeedsPrefV2", items: [] };
    const { source, server } = await makeSource([saved]);
    await source.addHiddenPost("at://x");
    await source.updateSearchHistory((history) =>
      addRecentSearchProfile(addRecentSearch(history, "cats"), "did:plc:a"),
    );
    await source.updateGifHistory(() => []);
    assert.deepEqual(server.stored[0], saved);
    assert.deepEqual(storedOfType(server, HIDDEN_POSTS_PREF_TYPE), [
      { $type: HIDDEN_POSTS_PREF_TYPE, items: ["at://x"] },
    ]);
    assert.deepEqual(storedOfType(server, SEARCH_HISTORY_PREF_TYPE).length, 1);
    assert.deepEqual(storedOfType(server, GIF_HISTORY_PREF_TYPE), [
      { $type: GIF_HISTORY_PREF_TYPE, gifs: [] },
    ]);
  });

  it("reads and records the space migration", async () => {
    const { source, server } = await makeSource();
    assert.equal(source.$spaceMigration.get(), null);
    const migration = { version: 1, migratedAt: "2027-01-02T00:00:00.000Z" };
    await source.setSpaceMigration(migration);
    assert.deepEqual(source.$spaceMigration.get(), migration);
    assert.deepEqual(storedOfType(server, SPACE_MIGRATION_PREF_TYPE), [
      { $type: SPACE_MIGRATION_PREF_TYPE, ...migration },
    ]);
  });

  it("appends hidden posts", async () => {
    const { source } = await makeSource([
      { $type: HIDDEN_POSTS_PREF_TYPE, items: ["at://a"] },
    ]);
    assert.deepEqual(await source.addHiddenPost("at://b"), [
      "at://a",
      "at://b",
    ]);
  });

  it("keeps settings for multiple plugins isolated", async () => {
    const { source, server } = await makeSource();
    await source.setPluginSettings("plugin-a", { a: 1 });
    await source.setPluginSettings("plugin-b", { b: 2 });
    assert.deepEqual(await source.setPluginSettings("plugin-a", { a: 2 }), {
      a: 2,
    });
    assert.deepEqual(source.$pluginSettings.get("plugin-b"), { b: 2 });
    assert.deepEqual(storedOfType(server, PLUGIN_SETTINGS_PREF_TYPE).length, 2);
  });

  it("clears settings for a single plugin", async () => {
    const { source } = await makeSource();
    await source.setPluginSettings("plugin-a", { a: 1 });
    await source.setPluginSettings("plugin-b", { b: 2 });
    await source.clearPluginSettings("plugin-a");
    assert.deepEqual(source.$pluginSettings.get("plugin-a"), null);
    assert.deepEqual(source.$pluginSettings.get("plugin-b"), { b: 2 });
  });
});
