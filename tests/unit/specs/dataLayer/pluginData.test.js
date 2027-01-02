import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PLUGIN_SETTINGS_PREF_TYPE } from "/js/privateDataPreferences.js";
import {
  makeTestDataLayer,
  makeTestPluginPreferencesProvider,
  storedInstalledPlugins,
  storedPluginSettings,
} from "../../testHelpers.js";

function makeDataLayer(provider) {
  return makeTestDataLayer({ preferencesProvider: provider });
}

describe("installed plugins", () => {
  it("ignores a late plugin list when a write has already refreshed it", async (t) => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const layer = makeDataLayer(provider);
    const previous = server.stored;
    const pending = Promise.withResolvers();
    t.mock.method(provider.api, "getPreferences", () => pending.promise, {
      times: 1,
    });
    const refresh = layer.requests.loadInstalledPlugins();
    const loading = layer.declarative.ensureInstalledPlugins({
      awaitRevalidation: true,
    });

    server.stored = [];
    await layer.mutations.setVerificationBadgesHidden(true);
    pending.resolve(previous);
    await refresh;
    assert.deepEqual(await loading, []);
    assert.deepEqual(layer.derived.$installedPlugins.get(), []);
  });

  it("loads installed plugins from preferences", async () => {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);
    assert.deepEqual(dataLayer.derived.$installedPlugins.get(), [
      { id: "a", enabled: true },
    ]);
  });

  it("updates just the requested plugins in one preferences write", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a" }, { id: "b" }, { id: "c" }],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.updateInstalledPluginRepos(
      new Map([
        ["a", "owner/a"],
        ["c", "owner/c"],
        ["removed", "owner/removed"],
      ]),
    );
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", repo: "owner/a" },
      { id: "b" },
      { id: "c", repo: "owner/c" },
    ]);
    assert.equal(server.putCalls, 1);
  });

  it("$installedPlugins updates after a mutation", async () => {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);

    await dataLayer.mutations.addInstalledPlugin({ id: "b", enabled: false });
    assert.deepEqual(dataLayer.derived.$installedPlugins.get(), [
      { id: "a", enabled: true },
      { id: "b", enabled: false },
    ]);

    await dataLayer.mutations.setPluginEnabled("b");
    assert.deepEqual(dataLayer.derived.$installedPlugins.get(), [
      { id: "a", enabled: true },
      { id: "b", enabled: true },
    ]);
  });
  it("addInstalledPlugin appends and saves", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.addInstalledPlugin({ id: "b", enabled: false });
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: true },
      { id: "b", enabled: false },
    ]);
    assert.deepEqual(server.putCalls, 1);
  });

  it("removeInstalledPlugin removes by id and saves", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "a", enabled: true },
        { id: "b", enabled: false },
      ],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.removeInstalledPlugin("a");
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "b", enabled: false },
    ]);
    assert.deepEqual(server.putCalls, 1);
  });

  it("removeInstalledPlugin is a no-op when id is absent", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.removeInstalledPlugin("missing");
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: true },
    ]);
  });
});

describe("updateInstalledPlugin", () => {
  it("applies updateFunc to the matching entry only", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "a", enabled: true, version: "1.0.0" },
        { id: "b", enabled: false, version: "1.0.0" },
      ],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.updateInstalledPlugin("a", (entry) => ({
      ...entry,
      version: "2.0.0",
    }));
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: true, version: "2.0.0" },
      { id: "b", enabled: false, version: "1.0.0" },
    ]);
  });

  it("throws when the plugin is not installed", async () => {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);
    let caught = null;
    try {
      await dataLayer.mutations.updateInstalledPlugin(
        "missing",
        (entry) => entry,
      );
    } catch (error) {
      caught = error;
    }
    assert(caught instanceof Error);
    assert(caught.message.includes("missing"));
  });

  it("setPluginDisabled flips enabled to false", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.setPluginDisabled("a");
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: false },
    ]);
  });

  it("setPluginEnabled flips enabled to true", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: false }],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.setPluginEnabled("a");
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: true },
    ]);
  });

  it("setPluginsDisabled flips enabled to false for each given id in one save", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "a", enabled: true },
        { id: "b", enabled: true },
        { id: "c", enabled: true },
      ],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.setPluginsDisabled(["a", "c"]);
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: false },
      { id: "b", enabled: true },
      { id: "c", enabled: false },
    ]);
    assert.deepEqual(server.putCalls, 1);
  });

  it("setPluginsDisabled is a no-op (no save) for an empty list", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.setPluginsDisabled([]);
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: true },
    ]);
    assert.deepEqual(server.putCalls, 0);
  });

  it("setPluginsDisabled throws when any id is not installed", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      installedPlugins: [{ id: "a", enabled: true }],
    });
    const dataLayer = makeDataLayer(provider);
    let caught = null;
    try {
      await dataLayer.mutations.setPluginsDisabled(["a", "missing"]);
    } catch (error) {
      caught = error;
    }
    assert(caught instanceof Error);
    assert(caught.message.includes("missing"));
    // Should not have mutated state when any id is invalid
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", enabled: true },
    ]);
  });
});

describe("reads before installed plugins load", () => {
  it("ensureInstalledPlugins waits for the load instead of reading empty", async () => {
    const { provider } = await makeTestPluginPreferencesProvider(
      {
        installedPlugins: [{ id: "a", enabled: true }],
      },
      { loaded: false },
    );
    const dataLayer = makeDataLayer(provider);

    assert.deepEqual(dataLayer.derived.$installedPlugins.get(), null);
    assert.deepEqual(await dataLayer.declarative.ensureInstalledPlugins(), [
      { id: "a", enabled: true },
    ]);
  });

  it("addInstalledPlugin keeps stored plugins it hasn't loaded yet", async () => {
    const { server, provider } = await makeTestPluginPreferencesProvider(
      {
        installedPlugins: [{ id: "a", enabled: true }],
      },
      { loaded: false },
    );
    const dataLayer = makeDataLayer(provider);

    await dataLayer.mutations.addInstalledPlugin({ id: "b", enabled: true });

    assert.deepEqual(
      storedInstalledPlugins(server).map((entry) => entry.id),
      ["a", "b"],
    );
  });

  it("removeInstalledPlugin keeps stored plugins it hasn't loaded yet", async () => {
    const { server, provider } = await makeTestPluginPreferencesProvider(
      {
        installedPlugins: [
          { id: "a", enabled: true },
          { id: "b", enabled: true },
        ],
      },
      { loaded: false },
    );
    const dataLayer = makeDataLayer(provider);

    await dataLayer.mutations.removeInstalledPlugin("a");

    assert.deepEqual(
      storedInstalledPlugins(server).map((entry) => entry.id),
      ["b"],
    );
  });
});

describe("plugin settings", () => {
  it("keeps refreshed settings when a cached read overlaps revalidation", async () => {
    const { provider, api } = await makeTestPluginPreferencesProvider({
      pluginSettings: { a: { color: "red" } },
    });
    const layer = makeDataLayer(provider);
    const refresh = Promise.withResolvers();
    api.getPreferences = () => refresh.promise;
    const revalidation = provider.revalidatePreferences();
    const read = layer.declarative.ensurePluginSettings("a");
    refresh.resolve([
      {
        $type: PLUGIN_SETTINGS_PREF_TYPE,
        pluginId: "a",
        data: { color: "blue" },
      },
    ]);
    await Promise.all([read, revalidation]);
    assert.deepEqual(layer.derived.$pluginSettings.get("a"), { color: "blue" });
  });

  it("readSettingsForPlugin returns stored settings", async () => {
    const { provider } = await makeTestPluginPreferencesProvider({
      pluginSettings: { a: { color: "red" } },
    });
    const dataLayer = makeDataLayer(provider);
    assert.deepEqual(await dataLayer.declarative.ensurePluginSettings("a"), {
      color: "red",
    });
    assert.deepEqual(
      await dataLayer.declarative.ensurePluginSettings("missing"),
      null,
    );
  });

  it("writeSettingsForPlugin persists and saves", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider();
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.writePluginSettings("a", { color: "blue" });
    assert.deepEqual(storedPluginSettings(server), { a: { color: "blue" } });
    assert.deepEqual(server.putCalls, 1);
  });

  it("clearSettingsForPlugin removes settings and saves", async () => {
    const { provider, server } = await makeTestPluginPreferencesProvider({
      pluginSettings: { a: { color: "blue" }, b: { count: 2 } },
    });
    const dataLayer = makeDataLayer(provider);
    await dataLayer.mutations.clearPluginSettings("a");
    assert.deepEqual(storedPluginSettings(server), { b: { count: 2 } });
    assert.deepEqual(server.putCalls, 1);
  });
});
