import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GIF_HISTORY_COLLECTION,
  HIDDEN_POST_COLLECTION,
  INSTALLED_PLUGIN_COLLECTION,
  MIGRATION_COLLECTION,
  PLUGIN_SETTINGS_COLLECTION,
  SEARCH_HISTORY_COLLECTION,
  SpacePrivateDataSource,
} from "/js/privateData.js";
import { ApiError } from "/js/api.js";
import { createCachedState } from "/js/dataLayer/cachedState.js";
import { Signal, SignalMap } from "/js/signals.js";
import { addRecentGif, addRecentSearch } from "/js/dataHelpers.js";
import { createGif } from "../../shared/factories.js";
import { makeTestDataLayer } from "../testHelpers.js";

const SPACE = "at:space/did:plc:me/social.impro.private/self";

function notFound(name) {
  const error = new ApiError({ status: 400, data: { error: name } });
  return error;
}

function makeFakeSpace({ exists = true, pageSize = 100 } = {}) {
  const space = {
    exists,
    records: new Map(),
    readCalls: [],
    writeCalls: [],
  };
  const keyOf = (collection, rkey) => `${collection}/${rkey}`;
  const uriOf = (collection, rkey) => `${SPACE}/${collection}/${rkey}`;
  const requireSpace = () => {
    if (!space.exists) throw notFound("SpaceNotFound");
  };
  const put = (collection, rkey, value) => {
    space.exists = true;
    space.records.set(keyOf(collection, rkey), structuredClone(value));
  };
  space.seed = (collection, rkey, value) =>
    put(collection, rkey, { $type: collection, ...value });
  space.get = (collection, rkey) =>
    space.records.get(keyOf(collection, rkey)) ?? null;
  space.api = {
    async getPrivateSpaceRecord(collection, rkey) {
      space.readCalls.push({ type: "get", collection, rkey });
      requireSpace();
      const value = space.get(collection, rkey);
      if (!value) throw notFound("RecordNotFound");
      return { uri: uriOf(collection, rkey), cid: "cid", value };
    },
    async listPrivateSpaceRecords(collection, { cursor = null } = {}) {
      space.readCalls.push({ type: "list", collection });
      requireSpace();
      const all = [...space.records.entries()]
        .filter(([key]) => key.startsWith(`${collection}/`))
        .map(([key, value]) => ({
          collection,
          rkey: key.slice(collection.length + 1),
          cid: "cid",
          value: structuredClone(value),
        }));
      const start = cursor ? Number(cursor) : 0;
      const end = start + pageSize;
      return {
        records: all.slice(start, end),
        cursor: end < all.length ? String(end) : undefined,
      };
    },
    async putPrivateSpaceRecord(collection, rkey, record) {
      space.writeCalls.push({ type: "put", collection, rkey });
      put(collection, rkey, { $type: collection, ...record });
    },
    async deletePrivateSpaceRecord(collection, rkey) {
      space.writeCalls.push({ type: "delete", collection, rkey });
      if (!space.exists) return;
      space.records.delete(keyOf(collection, rkey));
    },
    async applyPrivateSpaceWrites(writes) {
      space.writeCalls.push({ type: "applyWrites", writes });
      for (const write of writes) {
        if (write.$type.endsWith("#delete")) {
          space.records.delete(keyOf(write.collection, write.rkey));
        } else {
          put(write.collection, write.rkey, write.value);
        }
      }
    },
  };
  return space;
}

function makeSource(space, cachedState = createCachedState(null)) {
  return new SpacePrivateDataSource(space.api, cachedState);
}

describe("SpacePrivateDataSource", () => {
  it("starts with nothing loaded", () => {
    const source = makeSource(makeFakeSpace());
    assert.equal(source.$installedPlugins.get(), null);
    assert.equal(source.$hiddenPostUris.get(), null);
    assert.equal(source.$searchHistory.get(), null);
    assert.equal(source.$gifHistory.get(), null);
    assert.equal(source.$pluginSettingsLoaded.get("alpha"), false);
  });

  it("loads empty values when the space doesn't exist yet", async () => {
    const source = makeSource(makeFakeSpace({ exists: false }));
    await source.loadInstalledPlugins();
    await source.loadHiddenPosts();
    await source.loadSearchHistory();
    await source.loadGifHistory();
    await source.loadPluginSettings("alpha");
    assert.deepEqual(source.$installedPlugins.get(), []);
    assert.deepEqual(source.$hiddenPostUris.get(), []);
    assert.deepEqual(source.$searchHistory.get(), {
      searches: [],
      profiles: [],
    });
    assert.deepEqual(source.$gifHistory.get(), []);
    assert.equal(source.$pluginSettings.get("alpha"), null);
    assert.equal(source.$pluginSettingsLoaded.get("alpha"), true);
  });

  it("rethrows other errors", async () => {
    const space = makeFakeSpace();
    space.api.listPrivateSpaceRecords = async () => {
      throw notFound("InvalidRequest");
    };
    const source = makeSource(space);
    await assert.rejects(source.loadInstalledPlugins(), ApiError);
  });

  describe("installed plugins", () => {
    it("loads plugins across pages and ignores legacy order values", async () => {
      const space = makeFakeSpace({ pageSize: 1 });
      space.seed(INSTALLED_PLUGIN_COLLECTION, "beta", {
        id: "beta",
        enabled: false,
        order: 1,
      });
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", {
        id: "alpha",
        enabled: true,
        order: 0,
      });
      const source = makeSource(space);
      await source.loadInstalledPlugins();
      assert.deepEqual(source.$installedPlugins.get(), [
        { id: "beta", enabled: false },
        { id: "alpha", enabled: true },
      ]);
    });

    it("installs without reading or treating a partial list as loaded", async () => {
      const space = makeFakeSpace({ exists: false });
      const source = makeSource(space);
      await source.addInstalledPlugin({
        id: "alpha",
        enabled: true,
        author: null,
      });
      assert.deepEqual(space.readCalls, []);
      assert.deepEqual(space.get(INSTALLED_PLUGIN_COLLECTION, "alpha"), {
        $type: INSTALLED_PLUGIN_COLLECTION,
        id: "alpha",
        enabled: true,
      });
      assert.equal(source.$installedPlugins.get(), null);
      await source.loadInstalledPlugins();
      assert.deepEqual(source.$installedPlugins.get(), [
        { id: "alpha", enabled: true },
      ]);
    });

    it("adds and removes by key without fetching or rewriting other plugins", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", { id: "alpha" });
      space.seed(INSTALLED_PLUGIN_COLLECTION, "beta", { id: "beta" });
      await source.loadInstalledPlugins();
      space.readCalls.length = 0;
      space.seed(INSTALLED_PLUGIN_COLLECTION, "other", { id: "other" });
      await source.addInstalledPlugin({ id: "gamma" });
      assert.deepEqual(
        source.$installedPlugins.get().map((p) => p.id),
        ["alpha", "beta", "gamma"],
      );
      await source.removeInstalledPlugin("beta");
      assert.deepEqual(space.readCalls, []);
      assert.equal(space.writeCalls.length, 2);
      assert.equal(space.writeCalls[0].writes.length, 1);
      assert.equal(space.writeCalls[0].writes[0].rkey, "gamma");
      assert.equal(space.writeCalls[1].rkey, "beta");
      assert.equal(space.get(INSTALLED_PLUGIN_COLLECTION, "beta"), null);
      assert.equal(space.get(INSTALLED_PLUGIN_COLLECTION, "other").id, "other");
      assert.deepEqual(
        source.$installedPlugins.get().map((p) => p.id),
        ["alpha", "gamma"],
      );
    });

    it("reads each target once, keeps remote changes and batches edits", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      for (const id of ["alpha", "beta", "gamma"]) {
        space.seed(INSTALLED_PLUGIN_COLLECTION, id, { id, enabled: true });
      }
      await source.loadInstalledPlugins();
      space.readCalls.length = 0;
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", {
        id: "alpha",
        enabled: true,
        version: "2.0.0",
      });
      await source.updateInstalledPlugins(
        ["alpha", "gamma", "alpha"],
        (plugin) => ({
          ...plugin,
          enabled: false,
        }),
      );
      assert.deepEqual(
        space.readCalls,
        ["alpha", "gamma"].map((rkey) => ({
          type: "get",
          collection: INSTALLED_PLUGIN_COLLECTION,
          rkey,
        })),
      );
      assert.equal(space.writeCalls.length, 1);
      assert.deepEqual(
        space.writeCalls[0].writes.map((write) => write.rkey),
        ["alpha", "gamma"],
      );
      assert.equal(
        space.get(INSTALLED_PLUGIN_COLLECTION, "alpha").version,
        "2.0.0",
      );
      assert.deepEqual(source.$installedPlugins.get(), [
        { id: "alpha", enabled: false, version: "2.0.0" },
        { id: "beta", enabled: true },
        { id: "gamma", enabled: false },
      ]);
    });

    it("rejects missing targets for disable but skips them when syncing repos", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      const layer = makeTestDataLayer({ privateData: source });
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", { id: "alpha" });
      space.seed(INSTALLED_PLUGIN_COLLECTION, "missing", { id: "missing" });
      await layer.declarative.ensureInstalledPlugins();
      space.records.delete(`${INSTALLED_PLUGIN_COLLECTION}/missing`);
      space.readCalls.length = 0;

      await assert.rejects(
        layer.mutations.setPluginsDisabled(["alpha", "missing"]),
        /missing/,
      );
      assert.deepEqual(space.writeCalls, []);
      await layer.mutations.updateInstalledPluginRepos(
        new Map([
          ["alpha", "owner/alpha"],
          ["missing", "owner/missing"],
        ]),
      );
      assert.equal(
        space.get(INSTALLED_PLUGIN_COLLECTION, "alpha").repo,
        "owner/alpha",
      );
      assert.equal(space.get(INSTALLED_PLUGIN_COLLECTION, "missing"), null);
      assert.deepEqual(await layer.declarative.ensureInstalledPlugins(), [
        { id: "alpha", repo: "owner/alpha" },
      ]);
      assert(!space.readCalls.some((call) => call.type === "list"));
    });

    it("keeps the loaded list intact on a failed write and allows retry", async (t) => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", {
        id: "alpha",
        enabled: true,
      });
      const layer = makeTestDataLayer({ privateData: source });
      await layer.declarative.ensureInstalledPlugins();
      t.mock.method(
        space.api,
        "applyPrivateSpaceWrites",
        async () => {
          throw new Error("offline");
        },
        { times: 1 },
      );
      await assert.rejects(
        layer.mutations.setPluginDisabled("alpha"),
        /offline/,
      );
      assert.equal(source.$installedPlugins.get()[0].enabled, true);
      await layer.mutations.setPluginDisabled("alpha");
      assert.equal(source.$installedPlugins.get()[0].enabled, false);
      assert.equal(
        space.readCalls.filter((call) => call.type === "list").length,
        1,
      );
    });

    it("serializes overlapping edits to the same plugin", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", {
        id: "alpha",
        enabled: true,
      });
      await source.loadInstalledPlugins();
      await Promise.all([
        source.updateInstalledPlugins(["alpha"], (plugin) => ({
          ...plugin,
          enabled: false,
        })),
        source.updateInstalledPlugins(["alpha"], (plugin) => ({
          ...plugin,
          version: "2",
        })),
      ]);
      assert.deepEqual(source.$installedPlugins.get(), [
        { id: "alpha", enabled: false, version: "2" },
      ]);
      assert.equal(
        space.get(INSTALLED_PLUGIN_COLLECTION, "alpha").enabled,
        false,
      );
    });

    it("sends nothing when no plugin changed", async () => {
      const space = makeFakeSpace();
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", {
        id: "alpha",
        enabled: true,
      });
      const source = makeSource(space);
      await source.updateInstalledPlugins(["alpha"], (plugin) => plugin);
      assert.deepEqual(space.writeCalls, []);
    });

    it("uses the same encoded key for install, update, settings and removal", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      const id = "owner/ré po~";
      await source.addInstalledPlugin({ id, enabled: true });
      await source.updateInstalledPlugins([id], (plugin) => ({
        ...plugin,
        enabled: false,
      }));
      await source.setPluginSettings(id, { a: 1 });
      const rkey = "owner~2Fr~C3~A9~20po~7E";
      assert.equal(space.get(INSTALLED_PLUGIN_COLLECTION, rkey).enabled, false);
      assert.deepEqual(space.get(PLUGIN_SETTINGS_COLLECTION, rkey).data, {
        a: 1,
      });
      await source.removeInstalledPlugin(id);
      assert.equal(space.get(INSTALLED_PLUGIN_COLLECTION, rkey), null);
    });
  });

  describe("plugin settings", () => {
    it("loads, sets and clears a plugin's settings", async () => {
      const space = makeFakeSpace();
      space.seed(PLUGIN_SETTINGS_COLLECTION, "alpha", {
        pluginId: "alpha",
        data: { a: 1 },
      });
      const source = makeSource(space);
      await source.loadPluginSettings("alpha");
      assert.deepEqual(source.$pluginSettings.get("alpha"), { a: 1 });

      assert.deepEqual(await source.setPluginSettings("alpha", { a: 2 }), {
        a: 2,
      });
      assert.deepEqual(space.get(PLUGIN_SETTINGS_COLLECTION, "alpha"), {
        $type: PLUGIN_SETTINGS_COLLECTION,
        pluginId: "alpha",
        data: { a: 2 },
      });

      await source.clearPluginSettings("alpha");
      assert.equal(space.get(PLUGIN_SETTINGS_COLLECTION, "alpha"), null);
      assert.equal(source.$pluginSettings.get("alpha"), null);
    });
  });

  describe("plugin settings cache", () => {
    it("loads every plugin's settings with one shared request", async () => {
      const space = makeFakeSpace();
      space.seed(PLUGIN_SETTINGS_COLLECTION, "alpha", {
        pluginId: "alpha",
        data: { a: 1 },
      });
      space.seed(PLUGIN_SETTINGS_COLLECTION, "beta", {
        pluginId: "beta",
        data: { b: 2 },
      });
      let listCalls = 0;
      const list = space.api.listPrivateSpaceRecords;
      space.api.listPrivateSpaceRecords = (...args) => {
        listCalls++;
        return list(...args);
      };
      const source = makeSource(space);
      await Promise.all([
        source.loadPluginSettings("alpha"),
        source.loadPluginSettings("beta"),
        source.refreshPluginSettings(),
      ]);
      assert.equal(listCalls, 1);
      assert.deepEqual(source.$pluginSettings.get("alpha"), { a: 1 });
      assert.deepEqual(source.$pluginSettings.get("beta"), { b: 2 });
      assert.equal(source.$pluginSettingsLoaded.get("gamma"), true);
      assert.equal(source.$pluginSettings.get("gamma"), null);
    });

    it("keeps settings in cached state for the next session", async () => {
      const space = makeFakeSpace();
      space.seed(PLUGIN_SETTINGS_COLLECTION, "alpha", {
        pluginId: "alpha",
        data: { a: 1 },
      });
      const cachedState = createCachedState(null);
      await new SpacePrivateDataSource(
        space.api,
        cachedState,
      ).refreshPluginSettings();
      const next = new SpacePrivateDataSource(space.api, cachedState);
      assert.equal(next.$pluginSettingsLoaded.get("alpha"), true);
      assert.deepEqual(next.$pluginSettings.get("alpha"), { a: 1 });
    });

    it("applies writes to loaded settings and leaves unloaded ones alone", async () => {
      const space = makeFakeSpace();
      const unloaded = makeSource(space);
      await unloaded.setPluginSettings("alpha", { a: 1 });
      assert.equal(unloaded.$pluginSettingsLoaded.get("alpha"), false);

      const loaded = makeSource(space);
      await loaded.refreshPluginSettings();
      await loaded.setPluginSettings("beta", { b: 2 });
      assert.deepEqual(loaded.$pluginSettings.get("alpha"), { a: 1 });
      assert.deepEqual(loaded.$pluginSettings.get("beta"), { b: 2 });
      await loaded.clearPluginSettings("alpha");
      assert.equal(loaded.$pluginSettings.get("alpha"), null);
      assert.deepEqual(loaded.$pluginSettings.get("beta"), { b: 2 });
    });
  });

  describe("hidden posts", () => {
    it("loads the hidden post subjects", async () => {
      const space = makeFakeSpace();
      space.seed(HIDDEN_POST_COLLECTION, "a", {
        subject: "at://a",
        createdAt: "2027-01-01T00:00:00.000Z",
      });
      space.seed(HIDDEN_POST_COLLECTION, "broken", { createdAt: "x" });
      const source = makeSource(space);
      await source.loadHiddenPosts();
      assert.deepEqual(source.$hiddenPostUris.get(), ["at://a"]);
    });

    it("writes one record per post, keyed by its encoded URI", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      await source.loadHiddenPosts();
      await source.addHiddenPost("at://a");
      await source.addHiddenPost("at://a");
      const record = space.get(HIDDEN_POST_COLLECTION, "at:~2F~2Fa");
      assert.equal(record.subject, "at://a");
      assert.equal(space.records.size, 1);
      assert.deepEqual(source.$hiddenPostUris.get(), ["at://a"]);
    });

    it("keeps a post hidden when a refresh is already in flight", async () => {
      const space = makeFakeSpace();
      const cachedState = createCachedState(null);
      cachedState.$privateHiddenPostUris.set(["at://a"]);
      const source = makeSource(space, cachedState);
      const pending = Promise.withResolvers();
      space.api.listPrivateSpaceRecords = () => pending.promise;

      const refresh = source.loadHiddenPosts();
      const hide = source.addHiddenPost("at://b");
      await new Promise(setImmediate);
      assert.equal(space.writeCalls.length, 0);
      pending.resolve({ records: [{ value: { subject: "at://a" } }] });
      await Promise.all([refresh, hide]);

      assert.deepEqual(source.$hiddenPostUris.get(), ["at://a", "at://b"]);
      assert.equal(
        space.get(HIDDEN_POST_COLLECTION, "at:~2F~2Fb").subject,
        "at://b",
      );
    });

    it("runs a queued hide even if the initial refresh fails", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      space.api.listPrivateSpaceRecords = async () => {
        throw new Error("offline");
      };
      const refresh = source.loadHiddenPosts();
      const hide = source.addHiddenPost("at://b");
      await assert.rejects(refresh, /offline/);
      await hide;
      assert.deepEqual(source.$hiddenPostUris.get(), ["at://b"]);
    });

    it("falls back to no hidden posts when the first load fails", async () => {
      const space = makeFakeSpace();
      space.api.listPrivateSpaceRecords = async () => {
        throw new Error("offline");
      };
      const source = makeSource(space);
      await assert.rejects(source.loadHiddenPosts(), /offline/);
      assert.deepEqual(source.$hiddenPostUris.get(), []);
    });

    it("keeps the loaded list when a later load fails", async () => {
      const space = makeFakeSpace();
      space.seed(HIDDEN_POST_COLLECTION, "a", {
        subject: "at://a",
        createdAt: "2027-01-01T00:00:00.000Z",
      });
      const source = makeSource(space);
      await source.loadHiddenPosts();
      space.api.listPrivateSpaceRecords = async () => {
        throw new Error("offline");
      };
      await assert.rejects(source.loadHiddenPosts(), /offline/);
      assert.deepEqual(source.$hiddenPostUris.get(), ["at://a"]);
    });

    it("leaves an unloaded list unloaded", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      await source.addHiddenPost("at://a");
      assert.equal(source.$hiddenPostUris.get(), null);
    });
  });

  describe("search history", () => {
    it("keeps a search and a profile added at the same time", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      const { mutations } = makeTestDataLayer({ privateData: source });
      await Promise.all([
        mutations.addRecentSearch("cats"),
        mutations.addRecentSearchProfile("did:plc:cat"),
      ]);

      const history = source.$searchHistory.get();
      assert.deepEqual(
        history.searches.map(({ q }) => q),
        ["cats"],
      );
      assert.deepEqual(history.profiles, ["did:plc:cat"]);
      await source.loadSearchHistory();
      assert.deepEqual(source.$searchHistory.get(), history);
    });

    it("continues after a failed save without blocking GIF history", async (t) => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      const started = Promise.withResolvers();
      const pending = Promise.withResolvers();
      t.mock.method(
        space.api,
        "putPrivateSpaceRecord",
        () => {
          started.resolve();
          return pending.promise;
        },
        { times: 1 },
      );

      const first = source.updateSearchHistory((h) =>
        addRecentSearch(h, "cats"),
      );
      await started.promise;
      const next = source.updateSearchHistory((h) =>
        addRecentSearch(h, "dogs"),
      );
      const refresh = source.loadSearchHistory();
      await source.updateGifHistory((gifs) => addRecentGif(gifs, createGif()));
      assert.equal(source.$searchHistory.get(), null);
      assert.equal(source.$gifHistory.get().length, 1);

      pending.reject(new Error("offline"));
      await assert.rejects(first, /offline/);
      await Promise.all([next, refresh]);
      assert.deepEqual(
        source.$searchHistory.get().searches.map(({ q }) => q),
        ["dogs"],
      );
    });

    it("converts timestamps and filters to and from the record", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      await source.updateSearchHistory((history) =>
        addRecentSearch(addRecentSearch(history, "cats"), "dogs", {
          following: "true",
        }),
      );
      const record = space.get(SEARCH_HISTORY_COLLECTION, "self");
      assert.deepEqual(
        record.searches.map((search) => Object.keys(search).sort()),
        [
          ["filters", "q", "searchedAt"],
          ["q", "searchedAt"],
        ],
      );
      assert(!Number.isNaN(Date.parse(record.searches[0].searchedAt)));

      const reloaded = makeSource(space);
      await reloaded.loadSearchHistory();
      const { searches } = reloaded.$searchHistory.get();
      assert.deepEqual(
        searches.map(({ q, filters }) => ({ q, filters })),
        [
          { q: "dogs", filters: { following: "true" } },
          { q: "cats", filters: {} },
        ],
      );
      assert(searches[0].ts > 0);
      assert(!("searchedAt" in searches[0]));
    });

    it("cleans malformed stored entries", async () => {
      const space = makeFakeSpace();
      space.seed(SEARCH_HISTORY_COLLECTION, "self", {
        searches: [null, { q: "cats", searchedAt: "not a date" }],
        profiles: "nope",
      });
      const source = makeSource(space);
      await source.loadSearchHistory();
      assert.deepEqual(source.$searchHistory.get(), {
        searches: [{ q: "cats", ts: 0, filters: {} }],
        profiles: [],
      });
    });
  });

  describe("GIF history", () => {
    it("keeps overlapping GIF saves in newest-first order", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      await Promise.all(
        ["first", "second"].map((id) =>
          source.updateGifHistory((gifs) =>
            addRecentGif(gifs, createGif({ id })),
          ),
        ),
      );
      const gifs = source.$gifHistory.get();
      assert.deepEqual(
        gifs.map(({ id }) => id),
        ["second", "first"],
      );
      assert.deepEqual(space.get(GIF_HISTORY_COLLECTION, "self").gifs, gifs);
    });

    it("stores and reloads recent GIFs", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      const gif = createGif({ id: "g1" });
      const result = await source.updateGifHistory((gifs) =>
        addRecentGif(gifs, gif),
      );
      assert.deepEqual(
        result.map((entry) => entry.id),
        ["g1"],
      );
      const reloaded = makeSource(space);
      await reloaded.loadGifHistory();
      assert.deepEqual(reloaded.$gifHistory.get(), result);
      assert.equal(
        space.get(GIF_HISTORY_COLLECTION, "self").$type,
        GIF_HISTORY_COLLECTION,
      );
    });
  });
  describe("importing from preferences", () => {
    const gif = createGif({ id: "g1" });

    function makePreferencesSource() {
      return {
        loadCount: 0,
        $installedPlugins: new Signal.State(null),
        $hiddenPostUris: new Signal.State(null),
        $pluginSettings: new SignalMap(),
        $searchHistory: new Signal.State(null),
        $gifHistory: new Signal.State(null),
        spaceMigration: null,
        async setSpaceMigration(migration) {
          this.spaceMigration = migration;
        },
        async loadInstalledPlugins() {
          this.loadCount++;
          this.$installedPlugins.set([
            { id: "alpha", enabled: true },
            { id: "beta", enabled: false },
          ]);
          this.$pluginSettings.set("alpha", { color: "blue" });
          this.$pluginSettings.set("beta", null);
          this.$hiddenPostUris.set(["at://a", "at://b"]);
          this.$searchHistory.set({
            searches: [{ q: "cats", ts: 1000, filters: {} }],
            profiles: ["did:plc:x"],
          });
          this.$gifHistory.set([gif]);
        },
      };
    }

    it("copies everything into the space and writes the marker", async () => {
      const space = makeFakeSpace({ exists: false });
      const source = makeSource(space);
      await source.importFrom(makePreferencesSource());

      await source.loadInstalledPlugins();
      await source.loadHiddenPosts();
      await source.loadPluginSettings("alpha");
      await source.loadSearchHistory();
      await source.loadGifHistory();
      assert.deepEqual(source.$installedPlugins.get(), [
        { id: "alpha", enabled: true },
        { id: "beta", enabled: false },
      ]);
      assert.deepEqual(source.$hiddenPostUris.get().sort(), [
        "at://a",
        "at://b",
      ]);
      assert.deepEqual(source.$pluginSettings.get("alpha"), { color: "blue" });
      assert.equal(space.get(PLUGIN_SETTINGS_COLLECTION, "beta"), null);
      assert.deepEqual(source.$searchHistory.get(), {
        searches: [{ q: "cats", ts: 1000, filters: {} }],
        profiles: ["did:plc:x"],
      });
      assert.deepEqual(source.$gifHistory.get(), [gif]);
      assert.equal(space.get(MIGRATION_COLLECTION, "self").version, 1);
    });

    it("writes the marker after the data", async () => {
      const space = makeFakeSpace();
      const source = makeSource(space);
      await source.importFrom(makePreferencesSource());
      assert.equal(space.writeCalls[0].type, "applyWrites");
      assert.equal(space.writeCalls.at(-1).collection, MIGRATION_COLLECTION);
    });

    it("skips the import once the marker exists", async () => {
      const space = makeFakeSpace();
      space.seed(MIGRATION_COLLECTION, "self", {
        version: 1,
        migratedAt: "2027-01-01T00:00:00.000Z",
      });
      const preferences = makePreferencesSource();
      const source = makeSource(space);
      await source.importFrom(preferences);
      assert.equal(preferences.loadCount, 0);
      assert.deepEqual(space.writeCalls, []);
    });

    it("reads the space while refreshing preferences", async () => {
      const space = makeFakeSpace();
      const preferences = makePreferencesSource();
      const gate = Promise.withResolvers();
      const load = preferences.loadInstalledPlugins;
      preferences.loadInstalledPlugins = async function () {
        await gate.promise;
        await load.call(this);
      };
      const importing = makeSource(space).importFrom(preferences);
      await new Promise(setImmediate);
      assert.deepEqual(space.readCalls.map((call) => call.collection).sort(), [
        GIF_HISTORY_COLLECTION,
        HIDDEN_POST_COLLECTION,
        INSTALLED_PLUGIN_COLLECTION,
        MIGRATION_COLLECTION,
        PLUGIN_SETTINGS_COLLECTION,
        SEARCH_HISTORY_COLLECTION,
      ]);
      gate.resolve();
      await importing;
    });

    it("sets the preferences flag without waiting for the data writes", async () => {
      const space = makeFakeSpace();
      const preferences = makePreferencesSource();
      const gate = Promise.withResolvers();
      const applyWrites = space.api.applyPrivateSpaceWrites;
      space.api.applyPrivateSpaceWrites = async (writes) => {
        await gate.promise;
        await applyWrites(writes);
      };
      const importing = makeSource(space).importFrom(preferences);
      await new Promise(setImmediate);
      assert.equal(preferences.spaceMigration.version, 1);
      assert.equal(space.get(MIGRATION_COLLECTION, "self"), null);
      gate.resolve();
      await importing;
      assert.equal(space.get(MIGRATION_COLLECTION, "self").version, 1);
    });

    it("records the migration in preferences before writing the marker", async () => {
      const space = makeFakeSpace();
      const preferences = makePreferencesSource();
      let markerAtFlag = "unset";
      preferences.setSpaceMigration = async function (migration) {
        markerAtFlag = space.get(MIGRATION_COLLECTION, "self");
        this.spaceMigration = migration;
      };
      await makeSource(space).importFrom(preferences);
      assert.equal(markerAtFlag, null);
      assert.equal(preferences.spaceMigration.version, 1);
      assert.equal(
        preferences.spaceMigration.migratedAt,
        space.get(MIGRATION_COLLECTION, "self").migratedAt,
      );
    });

    it("skips the marker read in later sessions after migrating", async () => {
      const space = makeFakeSpace();
      const cachedState = createCachedState(null);
      await makeSource(space, cachedState).importFrom(makePreferencesSource());
      space.readCalls.length = 0;
      space.writeCalls.length = 0;

      await makeSource(space, cachedState).importFrom(makePreferencesSource());
      assert.deepEqual(space.readCalls, []);
      assert.deepEqual(space.writeCalls, []);
    });

    it("skips the marker read in later sessions after finding it", async () => {
      const space = makeFakeSpace();
      space.seed(MIGRATION_COLLECTION, "self", {
        version: 1,
        migratedAt: "2027-01-01T00:00:00.000Z",
      });
      const cachedState = createCachedState(null);
      await makeSource(space, cachedState).importFrom(makePreferencesSource());
      space.readCalls.length = 0;

      await makeSource(space, cachedState).importFrom(makePreferencesSource());
      assert.deepEqual(space.readCalls, []);
    });

    it("finishes an interrupted import without duplicating records", async () => {
      const space = makeFakeSpace();
      const preferences = makePreferencesSource();
      await makeSource(space).importFrom(preferences);
      space.records.delete(`${MIGRATION_COLLECTION}/self`);
      space.writeCalls.length = 0;

      await makeSource(space).importFrom(preferences);
      assert.deepEqual(
        space.writeCalls.map((call) => call.type),
        ["put"],
      );
      assert.equal(space.get(MIGRATION_COLLECTION, "self").version, 1);
    });

    it("imports into a space that already has records", async () => {
      const space = makeFakeSpace();
      space.seed(HIDDEN_POST_COLLECTION, "at:~2F~2Fa", {
        subject: "at://a",
        createdAt: "2026-12-01T00:00:00.000Z",
      });
      space.seed(INSTALLED_PLUGIN_COLLECTION, "alpha", {
        id: "alpha",
        enabled: false,
        order: 0,
      });
      await makeSource(space).importFrom(makePreferencesSource());
      const [{ writes }] = space.writeCalls;
      const keysFor = (collection) =>
        writes
          .filter((write) => write.collection === collection)
          .map((write) => [write.$type.split("#")[1], write.rkey]);
      assert.deepEqual(keysFor(HIDDEN_POST_COLLECTION), [
        ["create", "at:~2F~2Fb"],
      ]);
      assert.deepEqual(keysFor(INSTALLED_PLUGIN_COLLECTION), [
        ["update", "alpha"],
        ["create", "beta"],
      ]);
    });

    it("splits large imports into batches", async () => {
      const space = makeFakeSpace();
      const preferences = makePreferencesSource();
      const load = preferences.loadInstalledPlugins;
      preferences.loadInstalledPlugins = async function () {
        await load.call(this);
        this.$hiddenPostUris.set(
          Array.from({ length: 450 }, (_, i) => `at://post/${i}`),
        );
      };
      await makeSource(space).importFrom(preferences);
      const batches = space.writeCalls.filter(
        (call) => call.type === "applyWrites",
      );
      assert.deepEqual(
        batches.map((call) => call.writes.length),
        [200, 200, 55],
      );
    });
  });
});
