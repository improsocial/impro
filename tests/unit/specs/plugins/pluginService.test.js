import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  PluginService,
  PermissionsDeclinedError,
} from "/js/plugins/pluginService.js";
import { PluginInstance } from "/js/plugins/pluginBridge.js";
import { effect } from "/js/signals.js";
import { EventEmitter } from "/js/eventEmitter.js";
import { HiddenFeedItemsStore } from "/js/dataLayer/hiddenFeedItemsStore.js";
import { Constellation } from "/js/constellation.js";
import {
  INSTALLED_PLUGINS_PREF_TYPE,
  PLUGIN_SETTINGS_PREF_TYPE,
} from "/js/privateDataPreferences.js";
import {
  makeTestPluginPreferencesProvider,
  respondToConfirm,
  storedInstalledPlugins,
  storedPluginSettings,
  waitFor,
  makeTestDataLayer,
} from "../../testHelpers.js";

async function confirmInstall(installing) {
  await respondToConfirm(true);
  return installing;
}

function makeDataLayer(provider) {
  return makeTestDataLayer({ preferencesProvider: provider });
}

// A real PluginService, wired to a real PluginBridge — for tests that drive
// the bridge's registration targets and host-call handlers directly.
async function makeServiceWithRealBridge({
  provider,
  session = null,
  dataLayer,
  hiddenFeedItemsStore,
  router = null,
  constellation,
  feedFeedbackService = null,
} = {}) {
  const preferencesProvider =
    provider ?? (await makeTestPluginPreferencesProvider()).provider;
  const serviceDataLayer = dataLayer ?? makeDataLayer(preferencesProvider);
  return new PluginService(
    session,
    serviceDataLayer,
    hiddenFeedItemsStore ?? new HiddenFeedItemsStore(),
    router,
    constellation ?? new Constellation(),
    undefined,
    feedFeedbackService,
  );
}

// Build a PluginService with its async-heavy dependencies replaced by
// inert fakes so we can exercise the install/update orchestration logic
// without spinning up sandbox iframes or real fetches.
async function makeService({
  remoteListings = [],
  localListings = null,
  liveManifests = {},
  liveManifestsByRepo = {},
  installedPlugins = [],
  pluginSettings = {},
} = {}) {
  const { server, provider } = await makeTestPluginPreferencesProvider({
    installedPlugins,
    pluginSettings,
  });
  const service = await makeServiceWithRealBridge({ provider });
  const loadCalls = [];
  const reloadCalls = [];
  const unloadCalls = [];
  const reconcileCalls = [];
  service.pluginBridge = {
    isLoaded: () => false,
    unloadPlugin: (id) => {
      unloadCalls.push(id);
    },
    loadPlugin: async (id, version, repo) => {
      loadCalls.push({ id, version, repo });
    },
    reloadPlugin: async (id, version, repo) => {
      reloadCalls.push({ id, version, repo });
    },
    loadPlugins: async (entries) => ({
      loadedPlugins: entries,
      erroredPlugins: [],
    }),
    $loadStatuses: { get: () => ({ loading: false, error: null }) },
  };
  service.remoteRegistry = {
    getListing: async (id) =>
      remoteListings.find((listing) => listing.id === id) ?? null,
    getListings: async () => remoteListings,
  };
  service.localPluginsEnabled = localListings != null;
  service.localRegistry = localListings
    ? {
        getListings: async () => localListings,
        getListing: async (id) =>
          localListings.find((listing) => listing.id === id) ?? null,
      }
    : null;
  service.sourceProvider = {
    getLiveManifest: async (id) => {
      if (!liveManifests[id]) throw new Error(`no manifest for ${id}`);
      return liveManifests[id];
    },
    getLiveManifestFromRepo: async (repo) => {
      if (!liveManifestsByRepo[repo]) {
        throw new Error(`no manifest for ${repo}`);
      }
      return liveManifestsByRepo[repo];
    },
    getCacheUrls: async (id, version, repo) => [
      `https://cache.test/${id}/${version}/${repo}`,
    ],
  };
  service.pluginCache = {
    reconcile: async (urls) => {
      reconcileCalls.push(urls);
    },
  };
  const binaryCacheClearCalls = [];
  service.binaryCache = {
    clear: async (pluginId) => {
      binaryCacheClearCalls.push(pluginId);
    },
  };
  return {
    service,
    server,
    provider,
    loadCalls,
    reloadCalls,
    unloadCalls,
    reconcileCalls,
    binaryCacheClearCalls,
  };
}

describe("installPlugin", () => {
  it("persists manifest metadata and loads the plugin", async () => {
    const { service, server, loadCalls } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          author: "ow",
          description: "the first",
        },
      },
    });
    await confirmInstall(service.installPlugin("alpha"));
    assert.deepEqual(storedInstalledPlugins(server), [
      {
        id: "alpha",
        name: "Alpha",
        version: "1.0.0",
        author: "ow",
        description: "the first",
        repo: "ow/alpha",
        enabled: true,
        permissions: {},
      },
    ]);
    assert.deepEqual(loadCalls, [
      { id: "alpha", version: "1.0.0", repo: "ow/alpha" },
    ]);
  });

  it("$pluginsInfo reflects newly installed plugin synchronously", async () => {
    const { service } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          author: "ow",
          description: "the first",
        },
      },
    });
    assert.deepEqual(service.$pluginsInfo.get(), []);
    await confirmInstall(service.installPlugin("alpha"));
    const info = service.$pluginsInfo.get();
    assert.deepEqual(info.length, 1);
    assert.deepEqual(info[0].id, "alpha");
    assert.deepEqual(info[0].name, "Alpha");
    assert.deepEqual(info[0].version, "1.0.0");
    assert.deepEqual(info[0].enabled, true);
  });

  it("throws and rolls back the preference entry when load fails", async () => {
    const { service, server } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: { id: "alpha", name: "Alpha", version: "1.0.0" },
      },
    });
    service.pluginBridge.loadPlugin = async () => {
      throw new Error("boom");
    };
    let caught = null;
    try {
      await confirmInstall(service.installPlugin("alpha"));
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("boom"));
    assert.deepEqual(storedInstalledPlugins(server), []);
  });

  it("rejects when the plugin is not in the remote registry", async () => {
    const { service } = await makeService();
    let caught = null;
    try {
      await service.installPlugin("alpha");
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("unknown plugin"));
  });

  it("aborts install when the permission prompt is declined", async () => {
    const { service, server, loadCalls } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          permissions: { fetch: ["https://api.example.com/*"] },
        },
      },
    });
    const installing = service.installPlugin("alpha");
    await respondToConfirm(false);
    let caught = null;
    try {
      await installing;
    } catch (e) {
      caught = e;
    }
    assert(caught instanceof PermissionsDeclinedError);
    assert.deepEqual(storedInstalledPlugins(server), []);
    assert.deepEqual(loadCalls, []);
  });

  it("prompts on install even when manifest has no permissions", async () => {
    const { service, server, loadCalls } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: { id: "alpha", name: "Alpha", version: "1.0.0" },
      },
    });
    const installing = service.installPlugin("alpha");
    await waitFor(() =>
      document.querySelector(
        '[data-testid="install-prompt"][data-teststate="no-permissions"]',
      ),
    );
    await respondToConfirm(false);
    let caught = null;
    try {
      await installing;
    } catch (e) {
      caught = e;
    }
    assert(caught instanceof PermissionsDeclinedError);
    assert.deepEqual(storedInstalledPlugins(server), []);
    assert.deepEqual(loadCalls, []);
  });
});

describe("updatePlugin", () => {
  it("refreshes name/description/author/version from the live manifest", async () => {
    const { service, server, reloadCalls } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          author: "ow",
          description: "the first",
        },
      },
    });
    await confirmInstall(service.installPlugin("alpha"));

    service.sourceProvider.getLiveManifest = async () => ({
      id: "alpha",
      name: "Alpha Renamed",
      version: "1.1.0",
      author: "ow2",
      description: "new description",
    });

    const result = await service.updatePlugin("alpha");
    assert.deepEqual(result, { updated: true, version: "1.1.0" });
    assert.deepEqual(storedInstalledPlugins(server)[0], {
      id: "alpha",
      name: "Alpha Renamed",
      version: "1.1.0",
      author: "ow2",
      description: "new description",
      repo: "ow/alpha",
      enabled: true,
      permissions: {},
    });
    assert.deepEqual(reloadCalls, [
      { id: "alpha", version: "1.1.0", repo: "ow/alpha" },
    ]);
  });

  it("updates a disabled provider without loading it until enabled", async () => {
    const { service, server, loadCalls, reloadCalls } = await makeService({
      installedPlugins: [
        { id: "alpha", version: "1.0.0", repo: "ow/alpha", enabled: false },
      ],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.1.0",
          services: ["mute"],
        },
      },
    });

    await service.updatePlugin("alpha");
    const [plugin] = storedInstalledPlugins(server);
    assert.equal(plugin.version, "1.1.0");
    assert.equal(plugin.enabled, false);
    assert.deepEqual(reloadCalls, []);
    assert.deepEqual(loadCalls, []);

    await service.enablePlugin("alpha");
    assert.deepEqual(loadCalls, [
      { id: "alpha", version: "1.1.0", repo: "ow/alpha" },
    ]);
  });

  it("does nothing when live manifest is not newer", async () => {
    const { service, server, reloadCalls } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: { id: "alpha", name: "Alpha", version: "1.0.0" },
      },
    });
    await confirmInstall(service.installPlugin("alpha"));

    const result = await service.updatePlugin("alpha");
    assert.deepEqual(result, { updated: false });
    assert.deepEqual(storedInstalledPlugins(server)[0].version, "1.0.0");
    assert.deepEqual(reloadCalls.length, 0);
  });

  it("does not prompt when no new permissions were added", async () => {
    const { service } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          permissions: { fetch: ["https://api.example.com/*"] },
        },
      },
    });
    const installing = service.installPlugin("alpha");
    await respondToConfirm(true);
    await installing;
    service.sourceProvider.getLiveManifest = async () => ({
      id: "alpha",
      name: "Alpha",
      version: "1.1.0",
      permissions: { fetch: ["https://api.example.com/*"] },
    });

    const result = await service.updatePlugin("alpha");
    assert.deepEqual(result, { updated: true, version: "1.1.0" });
  });

  it("aborts update and keeps old version when the prompt is declined", async () => {
    const { service, server, reloadCalls } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          permissions: { fetch: ["https://api.example.com/*"] },
        },
      },
    });
    const installing = service.installPlugin("alpha");
    await respondToConfirm(true);
    await installing;
    service.sourceProvider.getLiveManifest = async () => ({
      id: "alpha",
      name: "Alpha",
      version: "1.1.0",
      permissions: {
        fetch: ["https://api.example.com/*", "https://newhost.com/*"],
      },
    });

    const updating = service.updatePlugin("alpha");
    await respondToConfirm(false);
    let caught = null;
    try {
      await updating;
    } catch (e) {
      caught = e;
    }
    assert(caught instanceof PermissionsDeclinedError);
    assert.deepEqual(storedInstalledPlugins(server)[0].version, "1.0.0");
    assert.deepEqual(storedInstalledPlugins(server)[0].permissions, {
      fetch: ["https://api.example.com/*"],
    });
    assert.deepEqual(reloadCalls.length, 0);
  });

  it("persists updated permissions when the prompt is accepted", async () => {
    const { service, server } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          permissions: { fetch: ["https://api.example.com/*"] },
        },
      },
    });
    const installing = service.installPlugin("alpha");
    await respondToConfirm(true);
    await installing;
    service.sourceProvider.getLiveManifest = async () => ({
      id: "alpha",
      name: "Alpha",
      version: "1.1.0",
      permissions: {
        fetch: ["https://api.example.com/*", "https://newhost.com/*"],
      },
    });

    const updating = service.updatePlugin("alpha");
    await respondToConfirm(true);
    await updating;
    assert.deepEqual(storedInstalledPlugins(server)[0].permissions, {
      fetch: ["https://api.example.com/*", "https://newhost.com/*"],
    });
  });
});

describe("loadEnabledPlugins", () => {
  it("only loads entries marked enabled", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: false },
      ],
    });
    const loadPluginsCalls = [];
    service.pluginBridge.loadPlugins = async (entries) => {
      loadPluginsCalls.push(entries);
      return { loadedPlugins: entries, erroredPlugins: [] };
    };
    await service.loadEnabledPlugins();
    assert.deepEqual(loadPluginsCalls.length, 1);
    assert.deepEqual(
      loadPluginsCalls[0].map((entry) => entry.id),
      ["a"],
    );
  });

  it("reports every plugin as loading until the initial load completes", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
      ],
    });
    service.pluginBridge.loadPlugins = async (entries) => ({
      loadedPlugins: entries,
      erroredPlugins: [],
    });
    assert.deepEqual(service.getPluginLoadStatus("a").loading, true);
    await service.loadEnabledPlugins();
    assert.deepEqual(service.getPluginLoadStatus("a").loading, false);
  });

  it("marks the initial load complete even when loading throws", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
      ],
    });
    service.pluginBridge.loadPlugins = async () => {
      throw new Error("boom");
    };
    await assert.rejects(service.loadEnabledPlugins(), /boom/);
    assert.deepEqual(service.getPluginLoadStatus("a").loading, false);
  });

  it("skips __LOCAL entries when localPluginsEnabled is false", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b__LOCAL", version: "1.0.0", repo: null, enabled: true },
      ],
    });
    const loadPluginsCalls = [];
    service.pluginBridge.loadPlugins = async (entries) => {
      loadPluginsCalls.push(entries);
      return { loadedPlugins: entries, erroredPlugins: [] };
    };
    await service.loadEnabledPlugins();
    assert.deepEqual(
      loadPluginsCalls[0].map((entry) => entry.id),
      ["a"],
    );
  });

  it("loads __LOCAL entries when localPluginsEnabled is true", async () => {
    const { service } = await makeService({
      localListings: [],
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b__LOCAL", version: "1.0.0", repo: null, enabled: true },
      ],
    });
    const loadPluginsCalls = [];
    service.pluginBridge.loadPlugins = async (entries) => {
      loadPluginsCalls.push(entries);
      return { loadedPlugins: entries, erroredPlugins: [] };
    };
    await service.loadEnabledPlugins();
    assert.deepEqual(
      loadPluginsCalls[0].map((entry) => entry.id),
      ["a", "b__LOCAL"],
    );
  });

  it("keeps plugins enabled when the bridge reports they errored", async () => {
    const { service, server } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: true },
      ],
    });
    service.pluginBridge.loadPlugins = async () => ({
      loadedPlugins: [],
      erroredPlugins: [{ pluginId: "b", error: new Error("nope") }],
    });
    await service.loadEnabledPlugins();
    assert.deepEqual(
      storedInstalledPlugins(server).find((entry) => entry.id === "b").enabled,
      true,
    );
    assert.deepEqual(
      storedInstalledPlugins(server).find((entry) => entry.id === "a").enabled,
      true,
    );
  });

  it("shows one error toast per distinct load-error message", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: true },
        { id: "c", version: "1.0.0", repo: "ow/c", enabled: true },
      ],
    });
    service.pluginBridge.loadPlugins = async () => ({
      loadedPlugins: [],
      erroredPlugins: [
        { pluginId: "a", error: new Error("Could not fetch plugin source") },
        { pluginId: "b", error: new Error("Could not fetch plugin source") },
        { pluginId: "c", error: new Error("Could not fetch plugin manifest") },
      ],
    });
    document.body.innerHTML = "";
    await service.loadEnabledPlugins();
    const toasts = [...document.body.querySelectorAll('[data-testid="toast"]')];
    assert.deepEqual(
      toasts.map((toast) => toast.textContent.trim()),
      [
        "Failed to load plugin(s): a, b - Could not fetch plugin source",
        "Failed to load plugin(s): c - Could not fetch plugin manifest",
      ],
    );
    document.body.innerHTML = "";
  });

  it("with ?disable-plugins, disables all enabled plugins in one save and skips loading", async () => {
    const { service, server } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: false },
        { id: "c", version: "1.0.0", repo: "ow/c", enabled: true },
      ],
    });
    const loadPluginsCalls = [];
    service.pluginBridge.loadPlugins = async (entries) => {
      loadPluginsCalls.push(entries);
      return { loadedPlugins: entries, erroredPlugins: [] };
    };
    window.history.replaceState({}, "", "http://localhost/?disable-plugins");
    try {
      await service.loadEnabledPlugins();
    } finally {
      window.history.replaceState({}, "", "http://localhost/");
    }
    assert.deepEqual(loadPluginsCalls.length, 0);
    assert.deepEqual(server.putCalls, 1);
    assert.deepEqual(storedInstalledPlugins(server), [
      { id: "a", version: "1.0.0", repo: "ow/a", enabled: false },
      { id: "b", version: "1.0.0", repo: "ow/b", enabled: false },
      { id: "c", version: "1.0.0", repo: "ow/c", enabled: false },
    ]);
  });

  it("with ?disable-plugins and no enabled plugins, performs no save and no load", async () => {
    const { service, server } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: false },
      ],
    });
    const loadPluginsCalls = [];
    service.pluginBridge.loadPlugins = async (entries) => {
      loadPluginsCalls.push(entries);
      return { loadedPlugins: entries, erroredPlugins: [] };
    };
    window.history.replaceState({}, "", "http://localhost/?disable-plugins");
    try {
      await service.loadEnabledPlugins();
    } finally {
      window.history.replaceState({}, "", "http://localhost/");
    }
    assert.deepEqual(loadPluginsCalls.length, 0);
    assert.deepEqual(server.putCalls, 0);
  });

  it("reconciles cache against all installed (including disabled)", async () => {
    const { service, reconcileCalls } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: false },
      ],
    });
    await service.loadEnabledPlugins();
    assert.deepEqual(reconcileCalls.length, 1);
    assert.deepEqual(reconcileCalls[0], [
      "https://cache.test/a/1.0.0/ow/a",
      "https://cache.test/b/1.0.0/ow/b",
    ]);
  });
});

describe("loadEnabledPlugins with revalidated preferences", () => {
  const pluginA = { id: "a", version: "1.0.0", repo: "ow/a", enabled: true };
  const pluginB = { id: "b", version: "1.0.0", repo: "ow/b", enabled: true };

  it("serves cached loadData during startup and picks up refreshed settings", async () => {
    const { provider, api } = await makeTestPluginPreferencesProvider({
      installedPlugins: [pluginA],
      pluginSettings: { a: { color: "blue" } },
    });
    const service = await makeServiceWithRealBridge({ provider });
    const loadData = service.pluginBridge._hostCallHandlers.get("loadData");
    const refresh = Promise.withResolvers();
    api.getPreferences = () => refresh.promise;
    const revalidation = provider.revalidatePreferences();
    try {
      const result = await Promise.race([
        loadData({ pluginId: "a" }),
        new Promise((resolve) => setImmediate(() => resolve("blocked"))),
      ]);
      assert.deepEqual(result, { color: "blue" });
    } finally {
      refresh.resolve([
        { $type: INSTALLED_PLUGINS_PREF_TYPE, plugins: [pluginA] },
        {
          $type: PLUGIN_SETTINGS_PREF_TYPE,
          pluginId: "a",
          data: { color: "red" },
        },
      ]);
      await revalidation;
    }
    assert.deepEqual(service._dataLayer.derived.$pluginSettings.get("a"), {
      color: "red",
    });
  });

  // Loads `initialPlugins` from already-loaded preferences while a
  // revalidation that returns `revalidatedPlugins` is in flight; the
  // revalidation lands once the initial plugins have been requested.
  async function loadWithRevalidation({ initialPlugins, revalidatedPlugins }) {
    const context = await makeService({ installedPlugins: initialPlugins });
    const { service, server, provider } = context;
    const loadPluginsCalls = [];
    let releaseRevalidation = null;
    const revalidationReleased = new Promise((resolve) => {
      releaseRevalidation = resolve;
    });
    service.pluginBridge.loadPlugins = async (entries) => {
      loadPluginsCalls.push(entries.map((entry) => entry.id));
      releaseRevalidation();
      return { loadedPlugins: entries, erroredPlugins: [] };
    };
    const getPreferences = provider.api.getPreferences;
    provider.api.getPreferences = async () => {
      await revalidationReleased;
      return getPreferences();
    };
    server.stored = [
      { $type: INSTALLED_PLUGINS_PREF_TYPE, plugins: revalidatedPlugins },
    ];
    const revalidation = service._dataLayer.requests.loadInstalledPlugins();
    await service.loadEnabledPlugins();
    await revalidation;
    return { ...context, loadPluginsCalls };
  }

  it("loads plugins that the revalidated preferences enable", async () => {
    const { loadPluginsCalls, unloadCalls } = await loadWithRevalidation({
      initialPlugins: [pluginA],
      revalidatedPlugins: [pluginA, pluginB],
    });
    assert.deepEqual(loadPluginsCalls, [["a"], ["b"]]);
    assert.deepEqual(unloadCalls, []);
  });

  it("unloads plugins that the revalidated preferences no longer enable", async () => {
    const { loadPluginsCalls, unloadCalls } = await loadWithRevalidation({
      initialPlugins: [pluginA, pluginB],
      revalidatedPlugins: [pluginA, { ...pluginB, enabled: false }],
    });
    assert.deepEqual(loadPluginsCalls, [["a", "b"], []]);
    assert.deepEqual(unloadCalls, ["b"]);
  });

  it("reloads plugins whose version changed", async () => {
    const { loadPluginsCalls, unloadCalls } = await loadWithRevalidation({
      initialPlugins: [pluginA],
      revalidatedPlugins: [{ ...pluginA, version: "2.0.0" }],
    });
    assert.deepEqual(loadPluginsCalls, [["a"], ["a"]]);
    assert.deepEqual(unloadCalls, ["a"]);
  });

  it("reconciles the cache against the revalidated plugins", async () => {
    const { reconcileCalls } = await loadWithRevalidation({
      initialPlugins: [pluginA],
      revalidatedPlugins: [pluginA, pluginB],
    });
    assert.deepEqual(reconcileCalls.at(-1), [
      "https://cache.test/a/1.0.0/ow/a",
      "https://cache.test/b/1.0.0/ow/b",
    ]);
  });

  it("does nothing more when the revalidated preferences match", async () => {
    const { loadPluginsCalls, unloadCalls, reconcileCalls } =
      await loadWithRevalidation({
        initialPlugins: [pluginA],
        revalidatedPlugins: [pluginA],
      });
    assert.deepEqual(loadPluginsCalls, [["a"]]);
    assert.deepEqual(unloadCalls, []);
    assert.deepEqual(reconcileCalls.length, 1);
  });
});

describe("getPreviewPlugins", () => {
  it("re-fires reactive readers when a plugin finishes loading", async () => {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "a", name: "A", version: "1.0.0", repo: "ow/a", enabled: true },
      ],
    });
    const service = await makeServiceWithRealBridge({
      provider,
      router: { go: () => {} },
    });
    service.isPreviewMode = true;
    const seen = [];
    const dispose = effect(() => {
      seen.push(service.getPreviewPlugins().map((plugin) => plugin.id));
    });
    try {
      assert.deepEqual(seen, [[]]);
      service.pluginBridge.$loadedPlugins.set("a", { pluginId: "a" });
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      assert.deepEqual(seen.at(-1), ["a"]);
    } finally {
      dispose();
    }
  });

  it("returns nothing outside preview mode", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "a", name: "A", version: "1.0.0", repo: "ow/a", enabled: true },
      ],
    });
    service.pluginBridge.isLoaded = () => true;
    assert.deepEqual(service.getPreviewPlugins(), []);
  });
});

describe("uninstallPlugin", () => {
  it("unloads, removes preference, clears settings, and reconciles", async () => {
    const { service, server, unloadCalls, reconcileCalls } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: true },
      ],
      pluginSettings: { a: { color: "red" }, b: { color: "blue" } },
    });
    await service.uninstallPlugin("a");
    assert.deepEqual(unloadCalls, ["a"]);
    assert.deepEqual(
      storedInstalledPlugins(server).map((entry) => entry.id),
      ["b"],
    );
    assert.deepEqual(storedPluginSettings(server), { b: { color: "blue" } });
    // Cache should be reconciled against the remaining plugin only
    assert.deepEqual(reconcileCalls.length, 1);
    assert.deepEqual(reconcileCalls[0], ["https://cache.test/b/1.0.0/ow/b"]);
  });

  it("also clears device-local plugin data", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
      ],
    });
    service.localDataStore.set("a", { keys: [{ id: "k1", secret: "shh" }] });
    assert.notDeepEqual(service.localDataStore.get("a"), null);
    await service.uninstallPlugin("a");
    assert.deepEqual(service.localDataStore.get("a"), null);
  });
});

describe("enablePlugin", () => {
  it("flips enabled and loads the plugin", async () => {
    const { service, server, loadCalls } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: false },
      ],
    });
    await service.enablePlugin("a");
    assert.deepEqual(storedInstalledPlugins(server)[0].enabled, true);
    assert.deepEqual(loadCalls, [{ id: "a", version: "1.0.0", repo: "ow/a" }]);
  });

  it("rolls back to disabled when load fails", async () => {
    const { service, server } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: false },
      ],
    });
    service.pluginBridge.loadPlugin = async () => {
      throw new Error("boom");
    };
    let caught = null;
    try {
      await service.enablePlugin("a");
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("boom"));
    assert.deepEqual(storedInstalledPlugins(server)[0].enabled, false);
  });
});

describe("reloadPlugins", () => {
  it("reloads only enabled plugins", async () => {
    const { service, reloadCalls } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: false },
      ],
    });
    await service.reloadPlugins();
    assert.deepEqual(
      reloadCalls.map((call) => call.id),
      ["a"],
    );
  });

  it("disables plugins that throw and re-throws the first failure", async () => {
    const { service, server } = await makeService({
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: true },
      ],
    });
    service.pluginBridge.reloadPlugin = async (id) => {
      if (id === "b") throw new Error("b broke");
    };
    let caught = null;
    try {
      await service.reloadPlugins();
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("b broke"));
    assert.deepEqual(
      storedInstalledPlugins(server).find((entry) => entry.id === "b").enabled,
      false,
    );
    assert.deepEqual(
      storedInstalledPlugins(server).find((entry) => entry.id === "a").enabled,
      true,
    );
  });
});

describe("checkForUpdates", () => {
  it("populates $availableUpdates with plugins whose live version is newer", async () => {
    const { service } = await makeService({
      liveManifests: {
        a: { id: "a", name: "A", version: "2.0.0" },
        b: { id: "b", name: "B", version: "1.0.0" },
      },
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: true },
      ],
    });
    const updates = await service.checkForUpdates();
    assert.deepEqual([...updates.entries()], [["a", "2.0.0"]]);
    assert.deepEqual(service.$availableUpdates.get(), updates);
  });

  it("skips plugins whose live manifest fails to fetch", async () => {
    const { service } = await makeService({
      liveManifests: {
        a: { id: "a", name: "A", version: "2.0.0" },
        // b intentionally missing — getLiveManifest will throw
      },
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: true },
      ],
    });
    const updates = await service.checkForUpdates();
    assert.deepEqual([...updates.keys()], ["a"]);
  });
});

describe("checkForUpdatesIfStale", () => {
  async function makeCountingService(options) {
    const result = await makeService(options);
    let registryFetches = 0;
    const getListings = result.service.remoteRegistry.getListings;
    result.service.remoteRegistry.getListings = async () => {
      registryFetches++;
      return getListings();
    };
    return { ...result, registryFetches: () => registryFetches };
  }

  const installedOutdated = {
    liveManifests: { a: { id: "a", name: "A", version: "2.0.0" } },
    installedPlugins: [
      { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
    ],
  };

  it("sets $checkingForUpdates while the check runs", async () => {
    const { service } = await makeCountingService(installedOutdated);
    const getListings = service.remoteRegistry.getListings;
    let releaseRegistry;
    let registryRequested;
    const requested = new Promise((resolve) => {
      registryRequested = resolve;
    });
    service.remoteRegistry.getListings = async () => {
      registryRequested();
      await new Promise((resolve) => {
        releaseRegistry = resolve;
      });
      return getListings();
    };
    const pending = service.checkForUpdatesIfStale();
    await requested;
    assert.equal(service.$checkingForUpdates.get(), true);
    releaseRegistry();
    await pending;
    assert.equal(service.$checkingForUpdates.get(), false);
  });

  it("does nothing when no plugins are installed", async () => {
    const { service, registryFetches } = await makeCountingService();
    await service.checkForUpdatesIfStale();
    assert.equal(registryFetches(), 0);
    assert.equal(service.$availableUpdates.get(), null);
  });

  it("checks on first call", async () => {
    const { service } = await makeCountingService(installedOutdated);
    await service.checkForUpdatesIfStale();
    assert.deepEqual(
      [...service.$availableUpdates.get().entries()],
      [["a", "2.0.0"]],
    );
  });

  it("skips a check within the interval and rechecks after it", async (t) => {
    let now = 1_000_000;
    t.mock.method(Date, "now", () => now);
    const { service, registryFetches } =
      await makeCountingService(installedOutdated);
    await service.checkForUpdatesIfStale();
    now += 60_000;
    await service.checkForUpdatesIfStale();
    assert.equal(registryFetches(), 1);
    now += 5 * 60_000;
    await service.checkForUpdatesIfStale();
    assert.equal(registryFetches(), 2);
  });

  it("counts a manual check toward the interval", async () => {
    const { service, registryFetches } =
      await makeCountingService(installedOutdated);
    await service.checkForUpdates();
    await service.checkForUpdatesIfStale();
    assert.equal(registryFetches(), 1);
  });

  it("retries on the next call after a failed registry fetch", async () => {
    const { service, registryFetches } =
      await makeCountingService(installedOutdated);
    const getListings = service.remoteRegistry.getListings;
    service.remoteRegistry.getListings = async () => {
      await getListings();
      throw new Error("registry down");
    };
    await assert.rejects(service.checkForUpdatesIfStale());
    service.remoteRegistry.getListings = getListings;
    await service.checkForUpdatesIfStale();
    assert.equal(registryFetches(), 2);
    assert.deepEqual([...service.$availableUpdates.get().keys()], ["a"]);
  });
});

describe("updateAllPlugins", () => {
  it("returns empty buckets when there are no available updates", async () => {
    const { service } = await makeService();
    const result = await service.updateAllPlugins();
    assert.deepEqual(result, { updated: [], failed: [], declined: [] });
  });

  it("partitions results into updated and failed buckets", async () => {
    const { service } = await makeService({
      liveManifests: {
        a: { id: "a", name: "A", version: "2.0.0" },
        b: { id: "b", name: "B", version: "2.0.0" },
      },
      installedPlugins: [
        { id: "a", version: "1.0.0", repo: "ow/a", enabled: true },
        { id: "b", version: "1.0.0", repo: "ow/b", enabled: true },
      ],
    });
    await service.checkForUpdates();
    // Make b's reload fail; a should still update successfully.
    service.pluginBridge.reloadPlugin = async (id) => {
      if (id === "b") throw new Error("reload failed");
    };
    const result = await service.updateAllPlugins();
    assert.deepEqual(result.updated, ["a"]);
    assert.deepEqual(result.failed, ["b"]);
  });
});

describe("$pluginsInfo", () => {
  it("hides __LOCAL plugins when localPluginsEnabled is false", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "alpha", name: "Alpha", version: "1.0.0", enabled: true },
        { id: "gamma__LOCAL", name: "Gamma", version: "0.1.0", enabled: true },
      ],
    });
    const info = service.$pluginsInfo.get();
    assert.deepEqual(info.length, 1);
    assert.deepEqual(info[0].id, "alpha");
  });

  it("flags hasSystemSettings from granted fetch origins", async () => {
    const { service } = await makeService({
      installedPlugins: [
        { id: "alpha", name: "Alpha", version: "1.0.0", enabled: true },
        {
          id: "beta",
          name: "Beta",
          version: "1.0.0",
          enabled: true,
          userGrantedFetchOrigins: ["https://api.example.com/*"],
        },
      ],
    });
    const info = service.$pluginsInfo.get();
    assert.equal(
      info.find((plugin) => plugin.id === "alpha").hasSystemSettings,
      false,
    );
    assert.equal(
      info.find((plugin) => plugin.id === "beta").hasSystemSettings,
      true,
    );
  });

  it("does not flag hasSystemSettings for stored origins that can't be normalized", async () => {
    const { service } = await makeService({
      installedPlugins: [
        {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          enabled: true,
          userGrantedFetchOrigins: ["https://*/*", 42],
        },
      ],
    });
    // Otherwise the settings link would point at an empty system section
    assert.equal(service.$pluginsInfo.get()[0].hasSystemSettings, false);
  });

  it("includes __LOCAL plugins when localPluginsEnabled is true", async () => {
    const { service } = await makeService({
      localListings: [],
      installedPlugins: [
        { id: "alpha", name: "Alpha", version: "1.0.0", enabled: true },
        { id: "gamma__LOCAL", name: "Gamma", version: "0.1.0", enabled: true },
      ],
    });
    const info = service.$pluginsInfo.get();
    assert.deepEqual(info.length, 2);
  });

  it("lists only loaded plugins as previewing, and only in preview mode", async () => {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "alpha", name: "Alpha", version: "1.0.0", enabled: true },
        { id: "beta", name: "Beta", version: "1.0.0", enabled: true },
      ],
    });
    const service = await makeServiceWithRealBridge({
      provider,
      router: { go: () => {} },
    });
    service.pluginBridge.$loadedPlugins.set("alpha", { pluginId: "alpha" });

    assert.deepEqual(service.getPreviewPlugins(), []);

    service.isPreviewMode = true;
    assert.deepEqual(
      service.getPreviewPlugins().map((plugin) => plugin.id),
      ["alpha"],
    );
  });
});

describe("registry listings loader/selector", () => {
  it("returns null from the selector before the loader runs", async () => {
    const { service } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha", name: "Alpha" }],
    });
    assert.deepEqual(service.$registryListings.get(), null);
  });

  it("merges remote + local listings and marks installed entries", async () => {
    const { service } = await makeService({
      remoteListings: [
        { id: "alpha", repo: "ow/alpha", name: "Alpha" },
        { id: "beta", repo: "ow/beta", name: "Beta" },
      ],
      localListings: [{ id: "gamma__LOCAL", name: "Gamma" }],
      installedPlugins: [
        { id: "alpha", version: "1.0.0", repo: "ow/alpha", enabled: true },
      ],
    });
    await service.loadRegistryListings();
    const listings = service.$registryListings.get();
    assert.deepEqual(listings.length, 3);
    const byId = Object.fromEntries(
      listings.map((listing) => [listing.id, listing]),
    );
    assert.deepEqual(byId.alpha.installed, true);
    assert.deepEqual(byId.beta.installed, false);
    assert.deepEqual(byId.gamma__LOCAL.installed, false);
  });

  it("reflects updated install state on subsequent selector reads", async () => {
    const { service } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha", name: "Alpha" }],
    });
    await service.loadRegistryListings();
    assert.deepEqual(service.$registryListings.get()[0].installed, false);
    await service._dataLayer.mutations.addInstalledPlugin({
      id: "alpha",
      version: "1.0.0",
      repo: "ow/alpha",
      enabled: true,
    });
    assert.deepEqual(service.$registryListings.get()[0].installed, true);
  });

  it("updates installed plugin repo when remote listing repo changes", async () => {
    const { service, server } = await makeService({
      remoteListings: [{ id: "alpha", repo: "newowner/alpha", name: "Alpha" }],
      installedPlugins: [
        {
          id: "alpha",
          version: "1.0.0",
          repo: "oldowner/alpha",
          enabled: true,
        },
      ],
    });
    await service.loadRegistryListings();
    assert.deepEqual(storedInstalledPlugins(server)[0].repo, "newowner/alpha");
  });

  it("does not rewrite installed repos when listings match", async () => {
    const { service, server, provider } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha", name: "Alpha" }],
      installedPlugins: [
        { id: "alpha", version: "1.0.0", repo: "ow/alpha", enabled: true },
      ],
    });
    const before = provider.$preferences.get();
    await service.loadRegistryListings();
    assert.equal(server.putCalls, 0);
    assert.equal(provider.$preferences.get(), before);
  });

  it("sorts listings alphabetically by name, ignoring case", async () => {
    const { service } = await makeService({
      remoteListings: [
        { id: "gamma", repo: "ow/gamma", name: "gamma" },
        { id: "alpha", repo: "ow/alpha", name: "Alpha" },
      ],
      localListings: [{ id: "beta__LOCAL", name: "Beta" }],
    });
    await service.loadRegistryListings();
    const listings = service.$registryListings.get();
    assert.deepEqual(
      listings.map((listing) => listing.name),
      ["Alpha", "Beta", "gamma"],
    );
  });

  it("returns only remote listings when localRegistry is absent", async () => {
    const { service } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha", name: "Alpha" }],
    });
    await service.loadRegistryListings();
    const listings = service.$registryListings.get();
    assert.deepEqual(listings.length, 1);
    assert.deepEqual(listings[0].id, "alpha");
  });
});

describe("installUnregisteredPlugin", () => {
  it("installs from a github.com URL using manifest metadata", async () => {
    const { service, server, loadCalls } = await makeService({
      liveManifestsByRepo: {
        "ow/alpha": {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
          author: "ow",
          description: "the first",
        },
      },
    });
    const result = await confirmInstall(
      service.installUnregisteredPlugin("https://github.com/ow/alpha"),
    );
    assert.deepEqual(result, { id: "alpha", name: "Alpha" });
    assert.deepEqual(storedInstalledPlugins(server), [
      {
        id: "alpha",
        name: "Alpha",
        version: "1.0.0",
        author: "ow",
        description: "the first",
        repo: "ow/alpha",
        enabled: true,
        permissions: {},
      },
    ]);
    assert.deepEqual(loadCalls, [
      { id: "alpha", version: "1.0.0", repo: "ow/alpha" },
    ]);
  });

  it("strips .git and extra path segments from the URL", async () => {
    const { service, server } = await makeService({
      liveManifestsByRepo: {
        "ow/alpha": { id: "alpha", name: "Alpha", version: "1.0.0" },
      },
    });
    await confirmInstall(
      service.installUnregisteredPlugin(
        "https://github.com/ow/alpha.git/tree/main",
      ),
    );
    assert.deepEqual(storedInstalledPlugins(server)[0].repo, "ow/alpha");
  });

  it("installs from a tangled.org URL using a tangled repo spec", async () => {
    const { service, server, loadCalls } = await makeService({
      liveManifestsByRepo: {
        "tangled:@ow.example.com/alpha": {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
        },
      },
    });
    const result = await confirmInstall(
      service.installUnregisteredPlugin(
        "https://tangled.org/@ow.example.com/alpha",
      ),
    );
    assert.deepEqual(result, { id: "alpha", name: "Alpha" });
    assert.deepEqual(
      storedInstalledPlugins(server)[0].repo,
      "tangled:@ow.example.com/alpha",
    );
    assert.deepEqual(loadCalls, [
      {
        id: "alpha",
        version: "1.0.0",
        repo: "tangled:@ow.example.com/alpha",
      },
    ]);
  });

  it("accepts tangled.sh URLs", async () => {
    const { service, server } = await makeService({
      liveManifestsByRepo: {
        "tangled:@ow.example.com/alpha": {
          id: "alpha",
          name: "Alpha",
          version: "1.0.0",
        },
      },
    });
    await confirmInstall(
      service.installUnregisteredPlugin(
        "https://tangled.sh/@ow.example.com/alpha",
      ),
    );
    assert.deepEqual(
      storedInstalledPlugins(server)[0].repo,
      "tangled:@ow.example.com/alpha",
    );
  });

  it("rejects URLs from unsupported hosts", async () => {
    const { service, server } = await makeService();
    let caught = null;
    try {
      await service.installUnregisteredPlugin("https://example.com/ow/alpha");
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("Invalid repo URL"));
    assert.deepEqual(storedInstalledPlugins(server), []);
  });

  it("rejects malformed URL strings", async () => {
    const { service } = await makeService();
    let caught = null;
    try {
      await service.installUnregisteredPlugin("not a url");
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("Invalid repo URL"));
  });

  it("throws when manifest is missing required fields", async () => {
    const { service, server } = await makeService();
    service.sourceProvider.getLiveManifestFromRepo = async () => {
      throw new Error('missing required field "version"');
    };
    let caught = null;
    try {
      await service.installUnregisteredPlugin("https://github.com/ow/alpha");
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("Failed to fetch manifest"));
    assert.deepEqual(storedInstalledPlugins(server), []);
  });

  it("rejects when the plugin id is already installed", async () => {
    const { service, server } = await makeService({
      liveManifestsByRepo: {
        "ow/alpha": { id: "alpha", name: "Alpha", version: "1.0.0" },
      },
      installedPlugins: [
        {
          id: "alpha",
          name: "Alpha",
          version: "0.9.0",
          repo: "ow/alpha",
          enabled: true,
        },
      ],
    });
    let caught = null;
    try {
      await service.installUnregisteredPlugin("https://github.com/ow/alpha");
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("already installed"));
    assert.deepEqual(storedInstalledPlugins(server).length, 1);
  });

  it("rolls back the preference entry when load fails", async () => {
    const { service, server } = await makeService({
      liveManifestsByRepo: {
        "ow/alpha": { id: "alpha", name: "Alpha", version: "1.0.0" },
      },
    });
    service.pluginBridge.loadPlugin = async () => {
      throw new Error("boom");
    };
    let caught = null;
    try {
      await confirmInstall(
        service.installUnregisteredPlugin("https://github.com/ow/alpha"),
      );
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("boom"));
    assert.deepEqual(storedInstalledPlugins(server), []);
  });

  it("rejects when the plugin id is already in the remote registry", async () => {
    const { service, server } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifestsByRepo: {
        "someone/alpha-fork": {
          id: "alpha",
          name: "Alpha Fork",
          version: "1.0.0",
        },
      },
    });
    let caught = null;
    try {
      await service.installUnregisteredPlugin(
        "https://github.com/someone/alpha-fork",
      );
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("in the registry"));
    assert.deepEqual(storedInstalledPlugins(server), []);
  });

  it("rejects when the plugin id is in the local registry", async () => {
    const { service, server } = await makeService({
      localListings: [{ id: "alpha", repo: "ow/alpha-local" }],
      liveManifestsByRepo: {
        "someone/alpha-fork": {
          id: "alpha",
          name: "Alpha Fork",
          version: "1.0.0",
        },
      },
    });
    let caught = null;
    try {
      await service.installUnregisteredPlugin(
        "https://github.com/someone/alpha-fork",
      );
    } catch (error) {
      caught = error;
    }
    assert(caught?.message.includes("in the registry"));
    assert.deepEqual(storedInstalledPlugins(server), []);
  });
});

describe("getFilteredFeedItems", () => {
  const feedURI = "at://did:test/app.bsky.feed.generator/test";

  function addFilter(service, pluginId, invoke) {
    const entry = { pluginId, invoke };
    service.registries.feedFilters.add(entry);
    return entry;
  }

  it("returns an empty object when no filters are registered", async () => {
    const { service } = await makeService();
    const result = await service.getFilteredFeedItems(feedURI, { feed: [] });
    assert.deepEqual(result, {});
  });

  it("passes feed.feed (not the wrapper) to each filter", async () => {
    const { service } = await makeService();
    const feedItems = [{ post: { uri: "p1" } }];
    let captured = null;
    addFilter(service, "alpha", async (_uri, items) => {
      captured = items;
      return {};
    });

    await service.getFilteredFeedItems(feedURI, { feed: feedItems });

    assert.deepEqual(captured, feedItems);
  });

  it("merges hide verdicts from multiple filters", async () => {
    const { service } = await makeService();
    addFilter(service, "alpha", async () => ({ p1: false }));
    addFilter(service, "beta", async () => ({ p2: false }));

    const result = await service.getFilteredFeedItems(feedURI, { feed: [] });

    assert.deepEqual(result, { p1: false, p2: false });
  });

  it("ignores non-false verdicts", async () => {
    const { service } = await makeService();
    addFilter(service, "alpha", async () => ({
      p1: true,
      p2: false,
      p3: null,
      p4: { hidden: true },
    }));

    const result = await service.getFilteredFeedItems(feedURI, { feed: [] });

    assert.deepEqual(result, { p2: false });
  });

  it("does not let one filter's keep override another filter's hide", async () => {
    const { service } = await makeService();
    addFilter(service, "alpha", async () => ({ p1: false, p2: true }));
    addFilter(service, "beta", async () => ({ p1: true, p2: false }));

    const result = await service.getFilteredFeedItems(feedURI, { feed: [] });

    assert.deepEqual(result, { p1: false, p2: false });
  });

  it("continues past filters that throw", async () => {
    const { service } = await makeService();
    addFilter(service, "alpha", async () => {
      throw new Error("boom");
    });
    addFilter(service, "beta", async () => ({ p1: false }));

    const originalError = console.error;
    console.error = () => {};
    let result;
    try {
      result = await service.getFilteredFeedItems(feedURI, { feed: [] });
    } finally {
      console.error = originalError;
    }

    assert.deepEqual(result, { p1: false });
  });

  it("skips filters that return null or non-object values", async () => {
    const { service } = await makeService();
    addFilter(service, "alpha", async () => null);
    addFilter(service, "beta", async () => "not-an-object");
    addFilter(service, "gamma", async () => ({ p1: false }));

    const result = await service.getFilteredFeedItems(feedURI, { feed: [] });

    assert.deepEqual(result, { p1: false });
  });
});

describe("feed filter integration", () => {
  async function makeHarness(
    getFilteredFeedItems,
    { initialLoadComplete = true } = {},
  ) {
    const { provider } = await makeTestPluginPreferencesProvider();
    const dataLayer = makeDataLayer(provider);
    const hiddenFeedItemsStore = new HiddenFeedItemsStore();
    const service = await makeServiceWithRealBridge({
      provider,
      dataLayer,
      hiddenFeedItemsStore,
    });
    service.getFilteredFeedItems = getFilteredFeedItems;
    if (initialLoadComplete) service._completeInitialLoad();
    return { service, dataLayer, hiddenFeedItemsStore };
  }

  async function flush() {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it("merges appended pages into the hidden-items store", async () => {
    let call = 0;
    const { dataLayer, hiddenFeedItemsStore } = await makeHarness(async () => {
      call += 1;
      return call === 1 ? { p1: false } : { p2: false };
    });
    dataLayer.emit("feedLoaded", {
      feedURI: "f",
      feed: {},
      reload: false,
    });
    await flush();
    dataLayer.emit("feedLoaded", {
      feedURI: "f",
      feed: {},
      reload: false,
    });
    await flush();
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("f"), {
      p1: false,
      p2: false,
    });
  });

  it("defers filtering a page until the initial plugin load completes", async () => {
    const { service, dataLayer, hiddenFeedItemsStore } = await makeHarness(
      async () => ({ p1: false }),
      { initialLoadComplete: false },
    );

    dataLayer.emit("feedLoaded", {
      feedURI: "f",
      feed: {},
      reload: false,
    });
    await flush();
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("f"), {});

    service._completeInitialLoad();
    await flush();
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("f"), { p1: false });
  });

  it("replaces on reload", async () => {
    let call = 0;
    const { dataLayer, hiddenFeedItemsStore } = await makeHarness(async () => {
      call += 1;
      return call === 1 ? { p1: false } : { p2: false };
    });
    dataLayer.emit("feedLoaded", {
      feedURI: "f",
      feed: {},
      reload: false,
    });
    await flush();
    dataLayer.emit("feedLoaded", {
      feedURI: "f",
      feed: {},
      reload: true,
    });
    await flush();
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("f"), { p2: false });
  });

  it("targets a specific feed on refresh request", async () => {
    const invocations = [];
    const { service, dataLayer, hiddenFeedItemsStore } = await makeHarness(
      async (uri) => {
        invocations.push(uri);
        return { [`x-${uri}`]: false };
      },
    );
    dataLayer.dataStore.$feeds.set("a", { feed: [] });
    dataLayer.dataStore.$feeds.set("b", { feed: [] });
    await service.refreshFeedFilters("a");
    await flush();
    assert.deepEqual(invocations, ["a"]);
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("a"), { "x-a": false });
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("b"), {});
  });

  it("refreshes all cached feeds when no URI is supplied", async () => {
    const invocations = [];
    const { service, dataLayer, hiddenFeedItemsStore } = await makeHarness(
      async (uri) => {
        invocations.push(uri);
        return { [`x-${uri}`]: false };
      },
    );
    dataLayer.dataStore.$feeds.set("a", { feed: [] });
    dataLayer.dataStore.$feeds.set("b", { feed: [] });
    await service.refreshFeedFilters();
    await flush();
    assert.deepEqual(new Set(invocations), new Set(["a", "b"]));
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("a"), { "x-a": false });
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("b"), { "x-b": false });
  });

  it("keeps home and detail hidden items separate", async () => {
    let call = 0;
    const { dataLayer, hiddenFeedItemsStore } = await makeHarness(async () => {
      call += 1;
      return call === 1 ? { p1: false } : { p2: false };
    });
    dataLayer.emit("homeFeedLoaded", {
      feedURI: "f",
      feed: {},
      reload: false,
    });
    await flush();
    dataLayer.emit("feedLoaded", {
      feedURI: "f",
      feed: {},
      reload: true,
    });
    await flush();
    assert.deepEqual(hiddenFeedItemsStore.homeFeeds.get("f"), { p1: false });
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("f"), { p2: false });
  });

  it("refreshes a feed in both home and detail stores", async () => {
    const { service, dataLayer, hiddenFeedItemsStore } = await makeHarness(
      async (uri) => ({ [`x-${uri}`]: false }),
    );
    dataLayer.dataStore.$homeFeeds.set("a", { feed: [] });
    dataLayer.dataStore.$feeds.set("a", { feed: [] });
    await service.refreshFeedFilters("a");
    await flush();
    assert.deepEqual(hiddenFeedItemsStore.homeFeeds.get("a"), { "x-a": false });
    assert.deepEqual(hiddenFeedItemsStore.feeds.get("a"), { "x-a": false });
  });
});

// The dispatcher's own behavior is covered in pluginRichTextDispatcher.test.js;
// these cover the bridge wiring and the facade rich-text elements read through.
describe("rich text wiring", () => {
  function registerTransform(service, plugin, message) {
    return service.pluginBridge._registrationTargets.get("richTextTransform")(
      plugin,
      { target: "richTextTransform", handlerId: 3, ...message },
    );
  }

  it("registers the plugin's transform with the dispatcher", async () => {
    const service = await makeServiceWithRealBridge();
    const calls = [];
    registerTransform(
      service,
      {
        pluginId: "alpha",
        call: (handlerId, batch) => {
          calls.push({ handlerId, batch });
          return Promise.resolve(
            batch.map(({ tokens }) => ({ value: tokens })),
          );
        },
      },
      { handlesFacetTypes: ["blue.moji.richtext.facet"] },
    );
    assert.deepEqual(
      [...service.getClaimedFacetTypes()],
      ["blue.moji.richtext.facet"],
    );

    const tokens = [{ type: "text", value: "hello" }];
    await service.transformRichTextTokens(tokens, {
      surface: "largePost",
      uri: "at://did:test/app.bsky.feed.post/1",
      did: "did:test",
      numberOfLines: null,
      source: { text: "hello", facets: [] },
    });
    assert.deepEqual(calls.length, 1);
    assert.deepEqual(calls[0].handlerId, 3);
    assert.deepEqual(calls[0].batch[0].tokens, tokens);
  });

  it("exposes the dispatcher's version signal, which a registration bumps", async () => {
    const service = await makeServiceWithRealBridge();
    assert.equal(
      service.$richTextTransformsVersion,
      service.richTextDispatcher.$version,
    );
    const versionBefore = service.$richTextTransformsVersion.get();
    const dispose = registerTransform(service, {
      pluginId: "alpha",
      call: () => {},
    });
    assert.notEqual(service.$richTextTransformsVersion.get(), versionBefore);
    const versionAfterRegister = service.$richTextTransformsVersion.get();
    dispose();
    assert.notEqual(
      service.$richTextTransformsVersion.get(),
      versionAfterRegister,
    );
    assert.deepEqual([...service.getClaimedFacetTypes()], []);
  });

  it("mounts node tokens through the emitting plugin's renderer", async () => {
    const service = await makeServiceWithRealBridge();
    const host = document.createElement("div");
    const element = service.renderRichTextNodeToken(
      {
        type: "inline",
        pluginId: "alpha",
        node: { tag: "code", attrs: {}, text: "x", children: [], events: {} },
      },
      host,
    );
    assert.deepEqual(element.localName, "code");
    assert.deepEqual(element.textContent, "x");
  });
});

// The dispatcher's own behavior is covered in pluginSlotDispatcher.test.js; these
// cover the bridge wiring and the facade the slot element reads through.
describe("slot wiring", () => {
  function registerSlot(service, plugin, message = {}) {
    return service.pluginBridge._registrationTargets.get("slot")(plugin, {
      target: "slot",
      name: "author-badges",
      handlerId: 7,
      ...message,
    });
  }

  it("registers the plugin's slot handler with the dispatcher", async () => {
    const service = await makeServiceWithRealBridge();
    const calls = [];
    registerSlot(
      service,
      {
        pluginId: "alpha",
        call: (handlerId, payload) => {
          calls.push({ handlerId, payload });
          return Promise.resolve([{ value: null }]);
        },
      },
      { cacheKey: ["did"], batch: true },
    );
    const [registration] =
      service.slotDispatcher.getRegistrations("author-badges");
    assert.deepEqual(registration.pluginId, "alpha");
    assert.deepEqual(registration.cacheKey, ["did"]);

    await registration.request({ did: "did:one", uri: "at://a" });
    // The message's batch flag reached the dispatcher (payloads arrive as an
    // array), and only the declared cacheKey fields reach the plugin
    assert.deepEqual(calls, [{ handlerId: 7, payload: [{ did: "did:one" }] }]);
  });

  it("exposes the dispatcher's registrations and slot signal", async () => {
    const service = await makeServiceWithRealBridge();
    const dispose = registerSlot(service, {
      pluginId: "alpha",
      call: () => Promise.resolve([]),
    });
    assert.deepEqual(service.getSlotRegistrations("author-badges").length, 1);
    assert.equal(service.$slots, service.slotDispatcher.$slots);
    assert.deepEqual(service.$slots.get("author-badges").length, 1);
    dispose();
    assert.deepEqual(service.getSlotRegistrations("author-badges"), []);
  });

  it("routes the refreshSlot host method to the calling plugin's slot", async () => {
    const service = await makeServiceWithRealBridge();
    registerSlot(service, {
      pluginId: "alpha",
      call: () => Promise.resolve([{ value: null }]),
    });
    const [registration] =
      service.slotDispatcher.getRegistrations("author-badges");
    const context = { did: "did:one" };
    await registration.request(context);
    const versionBefore = registration.versionFor(context);

    service.pluginBridge._hostCallHandlers.get("refreshSlot")(
      { pluginId: "alpha" },
      { name: "author-badges", keys: [context] },
    );
    assert.notEqual(registration.versionFor(context), versionBefore);
  });
});

// Plugin pages are registered at runtime rather than declared in the
// manifest, so these cover the bridge wiring and what the page view reads.
describe("page wiring", () => {
  function makeRecordingRouter() {
    const paths = [];
    return { paths, router: { go: (path) => paths.push(path) } };
  }

  async function makeServiceWithRouter(router = makeRecordingRouter().router) {
    return await makeServiceWithRealBridge({ router });
  }

  function registerPage(service, plugin, message = {}) {
    return service.pluginBridge._registrationTargets.get("page")(plugin, {
      target: "page",
      id: "dashboard",
      title: "Dashboard",
      displayHandlerId: 5,
      ...message,
    });
  }

  function makePlugin(pluginId = "alpha", call = () => Promise.resolve(null)) {
    return { pluginId, call };
  }

  it("exposes a registered page and invokes its display handler", async () => {
    const service = await makeServiceWithRouter();
    const calls = [];
    registerPage(
      service,
      makePlugin("alpha", (handlerId) => {
        calls.push(handlerId);
        return Promise.resolve({ tag: "div" });
      }),
    );
    const page = service.getPage("alpha", "dashboard");
    assert.deepEqual(page.pluginId, "alpha");
    assert.deepEqual(page.pageId, "dashboard");
    assert.deepEqual(page.title, "Dashboard");
    // Registering must not invoke display on its own
    assert.deepEqual(calls, []);
    assert.deepEqual(await page.customContent.display(), { tag: "div" });
    assert.deepEqual(calls, [5]);
  });

  it("keeps pages of the same plugin separate and scoped by plugin id", async () => {
    const service = await makeServiceWithRouter();
    registerPage(service, makePlugin("alpha"), { id: "one", title: "One" });
    registerPage(service, makePlugin("alpha"), { id: "two", title: "Two" });
    registerPage(service, makePlugin("beta"), { id: "one", title: "Beta One" });
    assert.deepEqual(service.getPage("alpha", "one").title, "One");
    assert.deepEqual(service.getPage("alpha", "two").title, "Two");
    assert.deepEqual(service.getPage("beta", "one").title, "Beta One");
    assert.deepEqual(service.getPage("alpha", "three"), null);
  });

  function registerSidebarItem(service, plugin, message = {}) {
    return service.pluginBridge._registrationTargets.get("sidebarItem")(
      plugin,
      {
        target: "sidebarItem",
        id: "dashboard-item",
        icon: "document-line",
        activeIcon: "document",
        title: "Dashboard",
        handlerId: 6,
        ...message,
      },
    );
  }

  it("resolves the sidebar item a page declares", async () => {
    const service = await makeServiceWithRouter();
    registerSidebarItem(service, makePlugin("alpha"), { id: "other" });
    registerSidebarItem(service, makePlugin("alpha"));
    registerPage(service, makePlugin("alpha"), {
      sidebarItemId: "dashboard-item",
    });
    const entry = service.getPageSidebarItem("alpha", "dashboard");
    assert.deepEqual(entry.id, "dashboard-item");
    assert.deepEqual(entry.activeIconElement.getAttribute("icon"), "document");
  });

  it("resolves no sidebar item when the page declares none or it's missing", async () => {
    const service = await makeServiceWithRouter();
    registerSidebarItem(service, makePlugin("alpha"));
    registerPage(service, makePlugin("alpha"), { id: "plain" });
    registerPage(service, makePlugin("alpha"), {
      id: "dangling",
      sidebarItemId: "missing",
    });
    assert.deepEqual(service.getPageSidebarItem("alpha", "plain"), null);
    assert.deepEqual(service.getPageSidebarItem("alpha", "dangling"), null);
    assert.deepEqual(service.getPageSidebarItem("alpha", "unknown"), null);
  });

  it("only resolves sidebar items registered by the page's own plugin", async () => {
    const service = await makeServiceWithRouter();
    registerSidebarItem(service, makePlugin("beta"));
    registerPage(service, makePlugin("alpha"), {
      sidebarItemId: "dashboard-item",
    });
    assert.deepEqual(service.getPageSidebarItem("alpha", "dashboard"), null);
  });

  it("defaults a missing title to null", async () => {
    const service = await makeServiceWithRouter();
    registerPage(service, makePlugin(), { title: undefined });
    assert.deepEqual(service.getPage("alpha", "dashboard").title, null);
  });

  it("rejects page ids that aren't URL-safe", async () => {
    const service = await makeServiceWithRouter();
    for (const id of ["Dashboard", "a/b", "a b", "a?b", "", 7, null]) {
      assert.deepEqual(
        registerPage(service, makePlugin(), { id }),
        null,
        `expected ${JSON.stringify(id)} to be rejected`,
      );
    }
    assert.deepEqual(service.$pages.size, 0);
  });

  it("replaces an earlier registration of the same id", async () => {
    const service = await makeServiceWithRouter();
    registerPage(service, makePlugin(), { title: "First" });
    registerPage(service, makePlugin(), { title: "Second" });
    assert.deepEqual(service.$pages.size, 1);
    assert.deepEqual(service.getPage("alpha", "dashboard").title, "Second");
  });

  it("disposes only its own entry, not a replacement", async () => {
    const service = await makeServiceWithRouter();
    const disposeFirst = registerPage(service, makePlugin(), {
      title: "First",
    });
    registerPage(service, makePlugin(), { title: "Second" });
    disposeFirst();
    assert.deepEqual(service.getPage("alpha", "dashboard").title, "Second");
  });

  it("removes the page when its registration is disposed", async () => {
    const service = await makeServiceWithRouter();
    const dispose = registerPage(service, makePlugin());
    dispose();
    assert.deepEqual(service.getPage("alpha", "dashboard"), null);
  });

  it("bumps the page's customContent refresh signal", async () => {
    const service = await makeServiceWithRouter();
    registerPage(service, makePlugin());
    const { customContent } = service.getPage("alpha", "dashboard");
    assert.deepEqual(customContent.$refresh.get(), null);

    service.pluginBridge._hostCallHandlers.get("refreshPage")(
      { pluginId: "alpha" },
      { pageId: "dashboard", reset: true },
    );
    assert.deepEqual(customContent.$refresh.get(), { reset: true });
  });

  it("defaults refreshPage's reset flag to false and requires a pageId", async () => {
    const service = await makeServiceWithRouter();
    registerPage(service, makePlugin());
    const { customContent } = service.getPage("alpha", "dashboard");
    const refreshPage =
      service.pluginBridge._hostCallHandlers.get("refreshPage");

    refreshPage({ pluginId: "alpha" }, { pageId: "dashboard" });
    assert.deepEqual(customContent.$refresh.get(), { reset: false });
    assert.throws(() => refreshPage({ pluginId: "alpha" }, {}), /pageId/);
  });

  it("signals a fresh value on every refresh so repeats still notify", async () => {
    const service = await makeServiceWithRouter();
    registerPage(service, makePlugin());
    const { customContent } = service.getPage("alpha", "dashboard");
    const refreshPage =
      service.pluginBridge._hostCallHandlers.get("refreshPage");

    refreshPage({ pluginId: "alpha" }, { pageId: "dashboard" });
    const first = customContent.$refresh.get();
    refreshPage({ pluginId: "alpha" }, { pageId: "dashboard" });
    assert.notEqual(customContent.$refresh.get(), first);
  });

  it("ignores a refresh for a page that is not registered", async () => {
    const service = await makeServiceWithRouter();
    const refreshPage =
      service.pluginBridge._hostCallHandlers.get("refreshPage");
    refreshPage({ pluginId: "alpha" }, { pageId: "missing" });
  });

  it("routes openPage to the calling plugin's own page path", async () => {
    const { paths, router } = makeRecordingRouter();
    const service = await makeServiceWithRouter(router);
    const openPage = service.pluginBridge._hostCallHandlers.get("openPage");
    openPage({ pluginId: "alpha" }, { pageId: "dashboard" });
    assert.deepEqual(paths, ["/plugin/alpha/pages/dashboard"]);
  });

  it("encodes the plugin id in the openPage path and requires a pageId", async () => {
    const { paths, router } = makeRecordingRouter();
    const service = await makeServiceWithRouter(router);
    const openPage = service.pluginBridge._hostCallHandlers.get("openPage");
    openPage({ pluginId: "alpha/../beta" }, { pageId: "dashboard" });
    assert.deepEqual(paths, ["/plugin/alpha%2F..%2Fbeta/pages/dashboard"]);
    assert.throws(() => openPage({ pluginId: "alpha" }, {}), /pageId/);
  });

  it("reports the plugin's load status", async () => {
    const service = await makeServiceWithRouter();
    service.$initialLoadComplete.set(true);
    assert.deepEqual(service.getPluginLoadStatus("alpha"), {
      loading: false,
      error: null,
    });
    service.pluginBridge.$loading.set("alpha", true);
    assert.deepEqual(service.getPluginLoadStatus("alpha"), {
      loading: true,
      error: null,
    });
    const error = new Error("boom");
    service.pluginBridge.$loading.set("alpha", false);
    service.pluginBridge.$pluginLoadingErrors.set("alpha", error);
    assert.deepEqual(service.getPluginLoadStatus("alpha"), {
      loading: false,
      error,
    });
  });
});

describe("data host method wiring", () => {
  it("registers the PluginDataProvider methods on the bridge", async () => {
    const service = await makeServiceWithRealBridge();
    for (const name of [
      "getPost",
      "getProfile",
      "getDetailedProfile",
      "getKnownFollowers",
      "getPostThread",
      "getList",
      "getFeedGenerator",
      "getCurrentUser",
      "getCurrentUserProfile",
      "getRecord",
      "getBacklinks",
      "xrpcQuery",
    ]) {
      assert(
        service.pluginBridge._hostCallHandlers.has(name),
        `expected host method "${name}" to be registered`,
      );
    }
  });

  // The provider's permission callback is wired to the service's real
  // grant lookup - exercise the privateData gate end to end.
  it("xrpcQuery enforces privateData through the service's granted permissions", async () => {
    async function makeXrpcService(permissions) {
      const { provider } = await makeTestPluginPreferencesProvider({
        installedPlugins: [
          { id: "test-plugin", version: "1.0.0", enabled: true, permissions },
        ],
      });
      const dataLayer = Object.assign(makeDataLayer(provider), {
        api: {
          appViewRequest: async () => ({ status: 200, data: { mutes: [] } }),
        },
      });
      const service = await makeServiceWithRealBridge({
        provider,
        session: { did: "did:plc:me", handle: "me.test" },
        dataLayer,
      });
      return service.pluginBridge._hostCallHandlers.get("xrpcQuery");
    }

    const denied = await makeXrpcService({});
    await assert.rejects(
      denied(
        { pluginId: "test-plugin" },
        { nsid: "app.bsky.graph.getMutes", params: {} },
      ),
      /"privateData" action permission/,
    );

    const granted = await makeXrpcService({ actions: ["privateData"] });
    assert.deepEqual(
      await granted(
        { pluginId: "test-plugin" },
        { nsid: "app.bsky.graph.getMutes", params: {} },
      ),
      { ok: true, status: 200, data: { mutes: [] } },
    );
  });
});

describe("action host methods", () => {
  const feedbackPlugin = { pluginId: "test-plugin" };
  const postUri = "at://did:plc:author/app.bsky.feed.post/1";
  const feedUri = "at://did:plc:feedgen/app.bsky.feed.generator/cool-feed";

  async function makeService({
    feedItem = null,
    feedGenerator = null,
    hydratedProfiles = {},
    permissions = { actions: ["mute", "block", "feedFeedback"] },
  } = {}) {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "test-plugin", version: "1.0.0", enabled: true, permissions },
      ],
    });
    const calls = {
      showLess: [],
      sentLess: [],
      sentMore: [],
      mute: [],
      unmute: [],
      block: [],
      unblock: [],
    };
    const settingsDataLayer = makeDataLayer(provider);
    const dataLayer = Object.assign(new EventEmitter(), {
      declarative: settingsDataLayer.declarative,
      dataStore: {
        $feeds: {
          get: (uri) =>
            uri === feedUri && feedItem ? { feed: [feedItem] } : null,
        },
        $homeFeeds: { get: () => null },
      },
      derived: {
        $installedPlugins: settingsDataLayer.derived.$installedPlugins,
        $feedGenerators: {
          get: (uri) => (uri === feedUri ? feedGenerator : null),
        },
        $hydratedDetailedProfiles: { get: () => null },
        $hydratedProfiles: { get: (did) => hydratedProfiles[did] ?? null },
      },
      mutations: {
        recordShowLess: (...args) => calls.showLess.push(args),
        muteProfile: async (profile) => calls.mute.push(profile),
        unmuteProfile: async (profile) => calls.unmute.push(profile),
        blockProfile: async (profile) => calls.block.push(profile),
        unblockProfile: async (profile) => calls.unblock.push(profile),
      },
      declarative: {
        ensureProfile: async (did) => hydratedProfiles[did] ?? { did },
      },
    });
    const session = { did: "did:plc:me", handle: "me.test" };
    const feedFeedbackService = {
      sendRequestLess: async (...args) => calls.sentLess.push(args),
      sendRequestMore: async (...args) => calls.sentMore.push(args),
    };
    const service = await makeServiceWithRealBridge({
      provider,
      session,
      dataLayer,
      feedFeedbackService,
    });
    return { service, calls };
  }

  function getHandler(service, name) {
    return service.pluginBridge._hostCallHandlers.get(name);
  }

  it("showLessLikeThis resolves feedContext, reqId and proxy from the feed", async () => {
    const { service, calls } = await makeService({
      feedItem: { post: { uri: postUri }, feedContext: "ctx", reqId: "req-1" },
      feedGenerator: { uri: feedUri, did: "did:web:feed.example" },
    });
    await getHandler(service, "showLessLikeThis")(feedbackPlugin, {
      postUri,
      feedUri,
    });
    assert.deepEqual(calls.showLess, [[postUri, feedUri]]);
    assert.deepEqual(calls.sentLess, [
      [
        {
          feedContext: "ctx",
          reqId: "req-1",
          feedProxyUrl: "did:web:feed.example#bsky_fg",
        },
        postUri,
      ],
    ]);
  });

  it("showLessLikeThis and showMoreLikeThis reject when feedUri is missing", async () => {
    const { service, calls } = await makeService();
    await assert.rejects(
      getHandler(service, "showLessLikeThis")(feedbackPlugin, { postUri }),
      /requires a feedUri/,
    );
    await assert.rejects(
      getHandler(service, "showMoreLikeThis")(feedbackPlugin, { postUri }),
      /requires a feedUri/,
    );
    assert.deepEqual(calls.showLess, []);
    assert.deepEqual(calls.sentLess, []);
    assert.deepEqual(calls.sentMore, []);
  });

  it("both methods reject when postUri is missing", async () => {
    const { service, calls } = await makeService();
    await assert.rejects(
      getHandler(service, "showLessLikeThis")(feedbackPlugin, { feedUri }),
      /requires a postUri/,
    );
    await assert.rejects(
      getHandler(service, "showMoreLikeThis")(feedbackPlugin, { feedUri }),
      /requires a postUri/,
    );
    assert.deepEqual(calls.showLess, []);
    assert.deepEqual(calls.sentLess, []);
    assert.deepEqual(calls.sentMore, []);
  });

  it("muteActor and blockActor reject when did is missing", async () => {
    const { service } = await makeService();
    await assert.rejects(
      getHandler(service, "muteActor")({ pluginId: "test-plugin" }, {}),
      /muteActor requires a did/,
    );
    await assert.rejects(
      getHandler(service, "blockActor")({ pluginId: "test-plugin" }, {}),
      /blockActor requires a did/,
    );
  });

  it("showLessLikeThis with an uncached feed still resolves the generator proxy", async () => {
    const { service, calls } = await makeService({
      feedGenerator: { uri: feedUri, did: "did:web:feed.example" },
    });
    await getHandler(service, "showLessLikeThis")(feedbackPlugin, {
      postUri,
      feedUri,
    });
    assert.deepEqual(calls.sentLess, [
      [
        {
          feedContext: null,
          reqId: null,
          feedProxyUrl: "did:web:feed.example#bsky_fg",
        },
        postUri,
      ],
    ]);
  });

  it("showLessLikeThis records but does not send without a feed proxy", async () => {
    const { service, calls } = await makeService();
    await getHandler(service, "showLessLikeThis")(feedbackPlugin, {
      postUri,
      feedUri,
    });
    assert.deepEqual(calls.showLess, [[postUri, feedUri]]);
    assert.deepEqual(calls.sentLess, []);
  });

  it("showMoreLikeThis resolves attribution the same way", async () => {
    const { service, calls } = await makeService({
      feedItem: { post: { uri: postUri }, feedContext: "ctx" },
      feedGenerator: { uri: feedUri, did: "did:web:feed.example" },
    });
    await getHandler(service, "showMoreLikeThis")(feedbackPlugin, {
      postUri,
      feedUri,
    });
    assert.deepEqual(calls.sentMore, [
      [
        {
          feedContext: "ctx",
          reqId: null,
          feedProxyUrl: "did:web:feed.example#bsky_fg",
        },
        postUri,
      ],
    ]);
  });

  it("both methods require the feedFeedback action permission", async () => {
    const { service, calls } = await makeService({
      permissions: { actions: ["mute"] },
    });
    for (const name of ["showLessLikeThis", "showMoreLikeThis"]) {
      await assert.rejects(
        getHandler(service, name)(feedbackPlugin, { postUri, feedUri }),
        /"feedFeedback" action permission/,
      );
    }
    assert.deepEqual(calls.showLess, []);
    assert.deepEqual(calls.sentLess, []);
    assert.deepEqual(calls.sentMore, []);
  });

  it("muteActor routes the mute flag to muteProfile and unmuteProfile", async () => {
    const did = "did:plc:target";
    const profile = { did, handle: "target.example" };
    const { service, calls } = await makeService({
      hydratedProfiles: { [did]: profile },
      permissions: { actions: ["mute"] },
    });
    const mutePlugin = { pluginId: "test-plugin" };
    await getHandler(service, "muteActor")(mutePlugin, { did, mute: true });
    await getHandler(service, "muteActor")(mutePlugin, { did, mute: false });
    assert.deepEqual(calls.mute, [profile]);
    assert.deepEqual(calls.unmute, [profile]);
  });

  it("blockActor routes the block flag to blockProfile and unblockProfile", async () => {
    const did = "did:plc:target";
    const { service, calls } = await makeService({
      permissions: { actions: ["block"] },
    });
    const blockPlugin = { pluginId: "test-plugin" };
    await getHandler(service, "blockActor")(blockPlugin, { did, block: true });
    await getHandler(service, "blockActor")(blockPlugin, { did, block: false });
    assert.deepEqual(calls.block, [{ did }]);
    assert.deepEqual(calls.unblock, [{ did }]);
  });

  it("muteActor and blockActor require their action permissions", async () => {
    const { service, calls } = await makeService({
      permissions: { actions: ["feedFeedback"] },
    });
    const plugin = { pluginId: "test-plugin" };
    const did = "did:plc:target";
    await assert.rejects(
      getHandler(service, "muteActor")(plugin, { did }),
      /"mute" action permission/,
    );
    await assert.rejects(
      getHandler(service, "blockActor")(plugin, { did }),
      /"block" action permission/,
    );
    assert.deepEqual(calls.mute, []);
    assert.deepEqual(calls.block, []);
  });

  it("denies actions for a plugin with no installed-plugin entry", async () => {
    const { service, calls } = await makeService();
    await assert.rejects(
      getHandler(service, "muteActor")(
        { pluginId: "not-installed" },
        { did: "did:plc:x" },
      ),
      /"mute" action permission/,
    );
    assert.deepEqual(calls.mute, []);
  });

  it("all action methods reject when signed out", async () => {
    const service = await makeServiceWithRealBridge();
    const allActionsPlugin = {
      pluginId: "test-plugin",
      permissions: { actions: ["mute", "block", "feedFeedback"] },
    };
    const argsByMethod = {
      muteActor: { did: "did:plc:target" },
      blockActor: { did: "did:plc:target" },
      showLessLikeThis: { postUri, feedUri },
      showMoreLikeThis: { postUri, feedUri },
    };
    for (const [name, args] of Object.entries(argsByMethod)) {
      await assert.rejects(
        getHandler(service, name)(allActionsPlugin, args),
        /Not signed in/,
      );
    }
  });
});

describe("getRecord host method", () => {
  function jsonResponse(status, body) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    };
  }

  const VALID_COLLECTION = "blue.moji.collection.item";
  const VALID_RKEY = "blobcat";

  let didCounter = 0;
  function uniqueDid() {
    didCounter++;
    return `did:plc:test${didCounter.toString().padStart(6, "0")}`;
  }

  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function stubFetch(handler) {
    const calls = [];
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      return handler(url);
    };
    return { calls };
  }

  it("fetches the record from Slingshot", async () => {
    const service = await makeServiceWithRealBridge();
    const did = uniqueDid();
    const record = {
      uri: `at://${did}/${VALID_COLLECTION}/${VALID_RKEY}`,
      cid: "bafyfake",
      value: { name: "blobcat" },
    };
    const { calls } = stubFetch(async () => jsonResponse(200, record));
    const handler = service.pluginBridge._hostCallHandlers.get("getRecord");
    const result = await handler(null, {
      repo: did,
      collection: VALID_COLLECTION,
      rkey: VALID_RKEY,
    });
    assert.deepEqual(result, record);
    const url = new URL(calls[0]);
    assert.deepEqual(url.origin, "https://slingshot.microcosm.blue");
    assert.deepEqual(url.pathname, "/xrpc/com.atproto.repo.getRecord");
    assert.deepEqual(url.searchParams.get("repo"), did);
    assert.deepEqual(url.searchParams.get("collection"), VALID_COLLECTION);
    assert.deepEqual(url.searchParams.get("rkey"), VALID_RKEY);
  });

  it("returns null on RecordNotFound", async () => {
    const service = await makeServiceWithRealBridge();
    const did = uniqueDid();
    stubFetch(async () =>
      jsonResponse(400, { error: "RecordNotFound", message: "gone" }),
    );
    const handler = service.pluginBridge._hostCallHandlers.get("getRecord");
    const result = await handler(null, {
      repo: did,
      collection: VALID_COLLECTION,
      rkey: VALID_RKEY,
    });
    assert.deepEqual(result, null);
  });

  it("rejects on other errors so the plugin can retry", async () => {
    const service = await makeServiceWithRealBridge();
    const did = uniqueDid();
    stubFetch(async () => jsonResponse(502, null));
    const handler = service.pluginBridge._hostCallHandlers.get("getRecord");
    let caught = null;
    try {
      await handler(null, {
        repo: did,
        collection: VALID_COLLECTION,
        rkey: VALID_RKEY,
      });
    } catch (e) {
      caught = e;
    }
    assert(caught !== null);
  });

  it("rejects invalid repo/collection/rkey inputs without hitting the network", async () => {
    const service = await makeServiceWithRealBridge();
    let fetched = false;
    globalThis.fetch = async () => {
      fetched = true;
      return jsonResponse(200, {});
    };
    const handler = service.pluginBridge._hostCallHandlers.get("getRecord");
    const invalidInputs = [
      { repo: "not-a-did", collection: VALID_COLLECTION, rkey: VALID_RKEY },
      { repo: "did:plc:abc", collection: "not.enough", rkey: VALID_RKEY },
      { repo: "did:plc:abc", collection: VALID_COLLECTION, rkey: "" },
      { repo: "did:plc:abc", collection: VALID_COLLECTION, rkey: "has/slash" },
    ];
    for (const inputs of invalidInputs) {
      let caught = null;
      try {
        await handler(null, inputs);
      } catch (e) {
        caught = e;
      }
      assert(
        caught !== null,
        `expected rejection for ${JSON.stringify(inputs)}`,
      );
    }
    assert.deepEqual(fetched, false);
  });
});

describe("getBacklinks host method", () => {
  const SUBJECT = "at://did:plc:test000001/app.bsky.graph.list/3laa";
  const SOURCE = "app.bsky.graph.listitem:list";

  async function makeServiceWithStubbedConstellation() {
    const calls = [];
    const constellation = {
      getLinks: async (args) => {
        calls.push(args);
        return [
          { did: "did:plc:test000002", collection: SOURCE, rkey: "3lbb" },
        ];
      },
    };
    return {
      service: await makeServiceWithRealBridge({ constellation }),
      calls,
    };
  }

  function getHandler(service) {
    return service.pluginBridge._hostCallHandlers.get("getBacklinks");
  }

  it("passes validated args through to the constellation client", async () => {
    const { service, calls } = await makeServiceWithStubbedConstellation();
    const result = await getHandler(service)(null, {
      subject: SUBJECT,
      source: SOURCE,
      limit: 50,
    });
    assert.deepEqual(calls, [{ subject: SUBJECT, source: SOURCE, limit: 50 }]);
    assert.deepEqual(result.length, 1);
  });

  it("accepts a bare did as the subject", async () => {
    const { service, calls } = await makeServiceWithStubbedConstellation();
    await getHandler(service)(null, {
      subject: "did:plc:test000001",
      source: "app.bsky.graph.follow:subject",
      limit: 10,
    });
    assert.deepEqual(calls[0].subject, "did:plc:test000001");
  });

  it("ignores a plugin-supplied timeout", async () => {
    const { service, calls } = await makeServiceWithStubbedConstellation();
    await getHandler(service)(null, {
      subject: SUBJECT,
      source: SOURCE,
      limit: 1000,
      timeout: 1,
    });
    assert.deepEqual(calls[0], {
      subject: SUBJECT,
      source: SOURCE,
      limit: 1000,
    });
  });

  // A malformed subject/source is the plugin author's problem: it comes back
  // as an upstream 400 rather than being second-guessed here.
  it("passes through subject/source syntax it doesn't recognize", async () => {
    const { service, calls } = await makeServiceWithStubbedConstellation();
    await getHandler(service)(null, {
      subject: "https://example.com/not-atproto",
      source: "not-an-nsid",
      limit: 10,
    });
    assert.deepEqual(calls[0].subject, "https://example.com/not-atproto");
    assert.deepEqual(calls[0].source, "not-an-nsid");
  });

  // A limit that isn't a positive integer under the cap would leave the
  // host's pagination loop unbounded (missing/null) or silently empty
  // (NaN, non-numeric strings), so none of them may reach constellation.
  it("rejects a limit that isn't a positive integer within the cap", async () => {
    const { service, calls } = await makeServiceWithStubbedConstellation();
    const invalidLimits = [
      undefined,
      null,
      0,
      -1,
      1.5,
      1001,
      "10",
      "abc",
      NaN,
      Infinity,
    ];
    for (const limit of invalidLimits) {
      await assert.rejects(
        (async () =>
          getHandler(service)(null, {
            subject: SUBJECT,
            source: SOURCE,
            limit,
          }))(),
        /getBacklinks: invalid limit/,
        `expected rejection for limit ${limit}`,
      );
    }
    assert.deepEqual(calls, []);
  });

  it("requires no permissions and no session", async () => {
    const { service } = await makeServiceWithStubbedConstellation();
    assert.deepEqual(service.session, null);
    assert(getHandler(service) !== undefined);
  });
});

describe("loadLocalData/saveLocalData host methods", () => {
  function getHandler(service, name) {
    return service.pluginBridge._hostCallHandlers.get(name);
  }

  const plugin = { pluginId: "tags", permissions: {} };

  it("returns null before anything has been saved", async () => {
    const service = await makeServiceWithRealBridge();
    assert.deepEqual(getHandler(service, "loadLocalData")(plugin), null);
  });

  it("round-trips data through saveLocalData/loadLocalData", async () => {
    const service = await makeServiceWithRealBridge();
    const data = { keys: [{ id: "k1", label: "personal", secret: "shh" }] };
    getHandler(service, "saveLocalData")(plugin, { data });
    assert.deepEqual(getHandler(service, "loadLocalData")(plugin), data);
  });

  it("isolates data between plugins", async () => {
    const service = await makeServiceWithRealBridge();
    getHandler(service, "saveLocalData")(plugin, { data: { a: 1 } });
    getHandler(service, "saveLocalData")(
      { pluginId: "other", permissions: {} },
      { data: { a: 2 } },
    );
    assert.deepEqual(getHandler(service, "loadLocalData")(plugin), { a: 1 });
    assert.deepEqual(
      getHandler(service, "loadLocalData")({ pluginId: "other" }),
      { a: 2 },
    );
  });
});

describe("binaryCache host methods", () => {
  function bytes(values) {
    return new Uint8Array(values).buffer;
  }

  async function makeServiceWithBinaryCache() {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "translate", version: "1.0.0", enabled: true, permissions: {} },
      ],
    });
    const service = await makeServiceWithRealBridge({ provider });
    // The real store is Cache-API backed; these tests are about argument
    // plumbing, which pluginBinaryCache.test.js already covers directly
    // against the real class - swap in an inert fake here.
    const calls = [];
    service.binaryCache = {
      _data: new Map(),
      async get(pluginId, key) {
        calls.push(["get", pluginId, key]);
        return this._data.get(`${pluginId}:${key}`) ?? null;
      },
      async put(pluginId, key, buffer) {
        calls.push(["put", pluginId, key]);
        this._data.set(`${pluginId}:${key}`, buffer);
      },
      async delete(pluginId, key) {
        calls.push(["delete", pluginId, key]);
        this._data.delete(`${pluginId}:${key}`);
      },
      async has(pluginId, key) {
        calls.push(["has", pluginId, key]);
        return this._data.has(`${pluginId}:${key}`);
      },
      async keys(pluginId) {
        calls.push(["keys", pluginId]);
        return [...this._data.keys()]
          .filter((stored) => stored.startsWith(`${pluginId}:`))
          .map((stored) => stored.slice(pluginId.length + 1));
      },
    };
    return { service, calls };
  }

  function getHandler(service, name) {
    return service.pluginBridge._hostCallHandlers.get(name);
  }

  const plugin = { pluginId: "translate" };

  it("has reports whether a key is stored", async () => {
    const { service } = await makeServiceWithBinaryCache();
    await getHandler(service, "putBinaryCacheEntry")(plugin, {
      key: "engine",
      data: bytes([1, 2, 3]),
    });
    assert.deepEqual(
      await getHandler(service, "hasBinaryCacheEntry")(plugin, {
        key: "engine",
      }),
      true,
    );
    assert.deepEqual(
      await getHandler(service, "hasBinaryCacheEntry")(plugin, {
        key: "missing",
      }),
      false,
    );
  });

  it("lists this plugin's keys", async () => {
    const { service, calls } = await makeServiceWithBinaryCache();
    assert.deepEqual(
      await getHandler(service, "listBinaryCacheEntries")(plugin),
      [],
    );
    await getHandler(service, "putBinaryCacheEntry")(plugin, {
      key: "engine",
      data: bytes([1, 2, 3]),
    });
    await getHandler(service, "putBinaryCacheEntry")(plugin, {
      key: "model",
      data: bytes([1, 2, 3]),
    });
    assert.deepEqual(
      (await getHandler(service, "listBinaryCacheEntries")(plugin)).sort(),
      ["engine", "model"],
    );
    assert.deepEqual(
      calls.every(([, pluginId]) => pluginId === "translate"),
      true,
    );
  });

  it("round-trips bytes through put/get when permitted", async () => {
    const { service } = await makeServiceWithBinaryCache();
    await getHandler(service, "putBinaryCacheEntry")(plugin, {
      key: "engine",
      data: bytes([1, 2, 3]),
    });
    const buffer = await getHandler(service, "getBinaryCacheEntry")(plugin, {
      key: "engine",
    });
    assert.deepEqual([...new Uint8Array(buffer)], [1, 2, 3]);
  });

  it("returns null for a key that was never stored", async () => {
    const { service } = await makeServiceWithBinaryCache();
    assert.deepEqual(
      await getHandler(service, "getBinaryCacheEntry")(plugin, {
        key: "missing",
      }),
      null,
    );
  });

  it("delete removes the entry and calls are scoped to this plugin's id", async () => {
    const { service, calls } = await makeServiceWithBinaryCache();
    await getHandler(service, "putBinaryCacheEntry")(plugin, {
      key: "engine",
      data: bytes([1, 2, 3]),
    });
    await getHandler(service, "deleteBinaryCacheEntry")(plugin, {
      key: "engine",
    });
    assert.deepEqual(
      await getHandler(service, "getBinaryCacheEntry")(plugin, {
        key: "engine",
      }),
      null,
    );
    assert.deepEqual(
      calls.every(([, pluginId]) => pluginId === "translate"),
      true,
    );
  });

  it("rejects put data that isn't an ArrayBuffer", async () => {
    const { service } = await makeServiceWithBinaryCache();
    for (const data of ["AQID", new Uint8Array([1, 2, 3]), { byteLength: 3 }]) {
      await assert.rejects(
        () =>
          getHandler(service, "putBinaryCacheEntry")(plugin, {
            key: "engine",
            data,
          }),
        /must be an ArrayBuffer/,
      );
    }
  });

  it("requires a key argument", async () => {
    const { service } = await makeServiceWithBinaryCache();
    await assert.rejects(
      () => getHandler(service, "getBinaryCacheEntry")(plugin, {}),
      /key/,
    );
    await assert.rejects(
      () => getHandler(service, "hasBinaryCacheEntry")(plugin, {}),
      /key/,
    );
  });
});

describe("getPostComposerInit", () => {
  async function makeLoadedService() {
    const { service } = await makeService();
    service._completeInitialLoad();
    return service;
  }

  function addListener(service, pluginId, handler) {
    let listeners = service.registries.eventListeners.get("post-composer-open");
    if (!listeners) {
      listeners = new Map();
      service.registries.eventListeners.set("post-composer-open", listeners);
    }
    listeners.set(pluginId, handler);
  }

  it("returns null when no listeners are registered", async () => {
    const service = await makeLoadedService();
    const result = await service.getPostComposerInit({ kind: "post" });
    assert.deepEqual(result, null);
  });

  it("returns null when listeners contribute no ops and no cursor", async () => {
    const service = await makeLoadedService();
    addListener(service, "noop", async () => ({ ops: [], cursor: null }));
    addListener(service, "alsoNoop", async () => null);
    const result = await service.getPostComposerInit({ kind: "post" });
    assert.deepEqual(result, null);
  });

  it("appends text from a single listener", async () => {
    const service = await makeLoadedService();
    addListener(service, "sig", async () => ({
      ops: [{ op: "append", text: "\n\n— signed" }],
      cursor: null,
    }));
    const result = await service.getPostComposerInit({ kind: "post" });
    assert.deepEqual(result, { text: "\n\n— signed", cursor: null });
  });

  it("composes set/append/prepend across multiple listeners in order", async () => {
    const service = await makeLoadedService();
    addListener(service, "alpha", async () => ({
      ops: [{ op: "set", text: "middle" }],
      cursor: null,
    }));
    addListener(service, "beta", async () => ({
      ops: [{ op: "append", text: " end" }],
      cursor: null,
    }));
    addListener(service, "gamma", async () => ({
      ops: [{ op: "prepend", text: "start " }],
      cursor: null,
    }));
    const result = await service.getPostComposerInit({ kind: "post" });
    assert.deepEqual(result.text, "start middle end");
  });

  it("last setCursor wins; nulls do not clobber prior cursor", async () => {
    const service = await makeLoadedService();
    addListener(service, "alpha", async () => ({
      ops: [{ op: "append", text: "a" }],
      cursor: 0,
    }));
    addListener(service, "beta", async () => ({
      ops: [{ op: "append", text: "b" }],
      cursor: null,
    }));
    addListener(service, "gamma", async () => ({
      ops: [{ op: "append", text: "c" }],
      cursor: -1,
    }));
    const result = await service.getPostComposerInit({ kind: "post" });
    assert.deepEqual(result, { text: "abc", cursor: -1 });
  });

  it("ignores listeners that throw", async () => {
    const service = await makeLoadedService();
    addListener(service, "alpha", async () => {
      throw new Error("boom");
    });
    addListener(service, "beta", async () => ({
      ops: [{ op: "append", text: "ok" }],
      cursor: null,
    }));
    const originalError = console.error;
    console.error = () => {};
    let result;
    try {
      result = await service.getPostComposerInit({ kind: "post" });
    } finally {
      console.error = originalError;
    }
    assert.deepEqual(result, { text: "ok", cursor: null });
  });

  it("passes context through to each listener", async () => {
    const service = await makeLoadedService();
    let captured = null;
    addListener(service, "alpha", async (context) => {
      captured = context;
      return { ops: [], cursor: null };
    });
    const context = { kind: "reply", replyTo: { uri: "at://x" } };
    await service.getPostComposerInit(context);
    // The service normalizes the context, so absent fields arrive as
    // explicit undefined keys
    assert.deepEqual(captured, {
      kind: "reply",
      replyTo: { uri: "at://x" },
      replyRoot: undefined,
      quotedPost: undefined,
    });
  });

  it("waits for the initial plugin load before reading listeners", async () => {
    const { service } = await makeService();
    let result = null;
    const pending = service
      .getPostComposerInit({ kind: "post" })
      .then((value) => {
        result = value;
      });
    addListener(service, "late", async () => ({
      ops: [{ op: "append", text: "late" }],
      cursor: null,
    }));
    service._completeInitialLoad();
    await pending;
    assert.deepEqual(result, { text: "late", cursor: null });
  });
});

describe("composer wiring", () => {
  const imageContext = { imageId: "img-1", dataUrl: "data:image/jpeg;base64," };

  async function makeComposerService(pluginPermissions) {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: Object.entries(pluginPermissions).map(
        ([id, permissions]) => ({
          id,
          version: "1.0.0",
          enabled: true,
          permissions,
        }),
      ),
    });
    const service = await makeServiceWithRealBridge({ provider });
    await provider.requirePreferences();
    return service;
  }

  function addImageListener(service, pluginId, handler) {
    service.pluginBridge._registrationTargets.get("eventListener")(
      {
        pluginId,
        callWithTimeout: (timeout, handlerId, ...args) => handler(...args),
      },
      { event: "post-composer-image-added", handlerId: 1 },
    );
  }

  function getHandler(service, name) {
    return service.pluginBridge._hostCallHandlers.get(name);
  }

  function makeComposer() {
    const calls = [];
    return {
      calls,
      getPluginImage: async (imageId) => ({ imageId, revision: 2 }),
      setImageAltText: (...args) => {
        calls.push(["setImageAltText", ...args]);
        return true;
      },
      setAltTextInput: (...args) => {
        calls.push(["setAltTextInput", ...args]);
        return true;
      },
    };
  }

  it("dispatches post-composer-image-added only to plugins with the composer scope", async () => {
    const service = await makeComposerService({
      scoped: { actions: ["composer"] },
      unscoped: { actions: ["mute"] },
    });
    const received = [];
    addImageListener(service, "unscoped", async (context) => {
      received.push(["unscoped", context]);
      return { altText: "From unscoped" };
    });
    assert.equal(service.hasComposerImageListeners(), false);
    addImageListener(service, "scoped", async (context) => {
      received.push(["scoped", context]);
      return { altText: "From scoped" };
    });
    assert.equal(service.hasComposerImageListeners(), true);
    assert.equal(
      await service.getComposerImageAltText(imageContext),
      "From scoped",
    );
    assert.deepEqual(received, [["scoped", imageContext]]);
  });

  it("times out a stalled image listener and keeps other plugins' results", async (t) => {
    const service = await makeComposerService({
      stalled: { actions: ["composer"] },
      fast: { actions: ["composer"] },
    });
    const worker = { addEventListener() {}, postMessage() {} };
    const stalled = new PluginInstance("stalled", {}, worker, {});
    service.pluginBridge._registrationTargets.get("eventListener")(stalled, {
      event: "post-composer-image-added",
      handlerId: 1,
    });
    addImageListener(service, "fast", async () => ({ altText: "A cat" }));
    t.mock.method(console, "error", () => {});
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const pending = service.getComposerImageAltText(imageContext);
    assert.equal(stalled._pendingCalls.size, 1);
    t.mock.timers.tick(30_000);
    assert.equal(await pending, "A cat");
    assert.equal(stalled._pendingCalls.size, 0);
  });

  it("composer host methods require the composer action permission", async () => {
    const service = await makeComposerService({ alpha: { actions: ["mute"] } });
    const composer = makeComposer();
    service.attachComposer(composer);
    const plugin = { pluginId: "alpha", disposers: [] };
    const payload = { imageId: "img-1", text: "A cat", revision: null };
    for (const name of [
      "getComposerImage",
      "setComposerImageAltText",
      "setComposerAltTextInput",
    ]) {
      assert.throws(
        () => getHandler(service, name)(plugin, payload),
        /"composer" action permission/,
      );
    }
    assert.throws(
      () =>
        getHandler(service, "setComposerPostingDisabled")(plugin, {
          disabled: true,
        }),
      /"composer" action permission/,
    );
    assert.deepEqual(composer.calls, []);
    assert.equal(service.$composerPostingDisabled.get(), false);
  });

  it("composer host methods reach the attached composer with normalized text", async () => {
    const service = await makeComposerService({
      alpha: { actions: ["composer"] },
    });
    const composer = makeComposer();
    service.attachComposer(composer);
    const plugin = { pluginId: "alpha", disposers: [] };
    assert.deepEqual(
      await getHandler(service, "getComposerImage")(plugin, {
        imageId: "img-1",
      }),
      { imageId: "img-1", revision: 2 },
    );
    assert.equal(
      getHandler(service, "setComposerImageAltText")(plugin, {
        imageId: "img-1",
        text: "  A cat  ",
        revision: 2,
      }),
      true,
    );
    assert.equal(
      getHandler(service, "setComposerAltTextInput")(plugin, {
        imageId: "img-1",
        text: "x".repeat(2500),
        revision: null,
      }),
      true,
    );
    assert.deepEqual(composer.calls, [
      ["setImageAltText", "img-1", "A cat", 2],
      ["setAltTextInput", "img-1", "x".repeat(2000), null],
    ]);
  });

  it("clears a plugin's posting-disabled flag when the plugin unloads", async () => {
    const service = await makeComposerService({
      alpha: { actions: ["composer"] },
    });
    service.attachComposer(makeComposer());
    const plugin = { pluginId: "alpha", disposers: [] };
    const setPostingDisabled = getHandler(
      service,
      "setComposerPostingDisabled",
    );
    setPostingDisabled(plugin, { disabled: true });
    setPostingDisabled(plugin, { disabled: true });
    assert.equal(service.$composerPostingDisabled.get(), true);
    assert.equal(plugin.disposers.length, 1);
    plugin.disposers.forEach((dispose) => dispose());
    assert.equal(service.$composerPostingDisabled.get(), false);
  });
});

describe("user-granted fetch origins", () => {
  async function makeInstalledService({
    permissions = { userFetch: true },
  } = {}) {
    const { server, provider } = await makeTestPluginPreferencesProvider();
    const service = await makeServiceWithRealBridge({ provider });
    await service._dataLayer.mutations.addInstalledPlugin({
      id: "alpha",
      name: "Alpha",
      version: "1.0.0",
      author: "Someone",
      repo: "ow/alpha",
      enabled: true,
      permissions,
    });
    return { service, server };
  }

  function callRequest(service, url) {
    return service.pluginBridge._hostCallHandlers.get("requestFetchPermission")(
      { pluginId: "alpha" },
      { url },
    );
  }

  function storedEntry(server) {
    return storedInstalledPlugins(server).find(
      (plugin) => plugin.id === "alpha",
    );
  }

  it("honors a remote revocation as soon as an unrelated write sees it", async () => {
    const { service, server } = await makeInstalledService();
    const url = "https://api.example.com/v1";
    const requesting = callRequest(service, url);
    await respondToConfirm(true);
    await requesting;
    const allowed = () =>
      service.permissionsManager
        .getPermissionsForPlugin("alpha")
        .allowsFetch(url);
    assert.equal(allowed(), true);

    storedEntry(server).userGrantedFetchOrigins = [];
    await service._dataLayer.mutations.writePluginSettings("alpha", { x: 1 });
    assert.equal(allowed(), false);
  });

  it("throws for a plugin without the userFetch permission", async () => {
    const { service } = await makeInstalledService({ permissions: {} });
    await assert.rejects(
      () => callRequest(service, "https://api.example.com/v1"),
      /userFetch/,
    );
  });

  it("grants the origin when the user confirms", async () => {
    const { service, server } = await makeInstalledService();
    const requesting = callRequest(service, "https://api.example.com/v1/chat");
    await respondToConfirm(true);
    assert.equal(await requesting, true);
    assert.deepEqual(storedEntry(server).userGrantedFetchOrigins, [
      "https://api.example.com/*",
    ]);
    assert(
      service.permissionsManager
        .getPermissionsForPlugin("alpha")
        .allowsFetch("https://api.example.com/anything"),
    );
  });

  it("does not write the grant into the manifest permissions", async () => {
    const { service, server } = await makeInstalledService();
    const requesting = callRequest(service, "https://api.example.com/v1");
    await respondToConfirm(true);
    await requesting;
    // Laundering a user grant into entry.permissions would make a later
    // manifest claiming the same host diff to nothing.
    assert.deepEqual(storedEntry(server).permissions, { userFetch: true });
  });

  it("resolves true without prompting when already granted", async () => {
    const { service } = await makeInstalledService();
    const requesting = callRequest(service, "https://api.example.com/v1");
    await respondToConfirm(true);
    await requesting;
    assert.equal(
      await callRequest(service, "https://api.example.com/other"),
      true,
    );
    assert.equal(
      document.querySelector('[data-testid="fetch-permission-prompt"]'),
      null,
    );
  });

  it("resolves false without prompting for a url that can't be an origin", async () => {
    const { service } = await makeInstalledService();
    assert.equal(await callRequest(service, "http://example.com/"), false);
    assert.equal(await callRequest(service, "not a url"), false);
    assert.equal(
      document.querySelector('[data-testid="fetch-permission-prompt"]'),
      null,
    );
  });

  it("grants nothing when the user declines", async () => {
    const { service, server } = await makeInstalledService();
    const requesting = callRequest(service, "https://api.example.com/v1");
    await respondToConfirm(false);
    assert.equal(await requesting, false);
    assert.equal(storedEntry(server).userGrantedFetchOrigins, undefined);
  });

  it("prompts again after a decline", async () => {
    const { service, server } = await makeInstalledService();
    const declining = callRequest(service, "https://api.example.com/v1");
    await respondToConfirm(false);
    await declining;

    const retrying = callRequest(service, "https://api.example.com/v1");
    await respondToConfirm(true);
    assert.equal(await retrying, true);
    assert.deepEqual(storedEntry(server).userGrantedFetchOrigins, [
      "https://api.example.com/*",
    ]);
  });

  it("refuses a second request while a prompt is open", async () => {
    const { service } = await makeInstalledService();
    const first = callRequest(service, "https://api.example.com/v1");
    const second = await callRequest(service, "https://other.example.com/v1");
    assert.equal(second, false);
    await respondToConfirm(true);
    assert.equal(await first, true);
  });

  it("ignores a stored grant that isn't a normalizable origin", async () => {
    const { service } = await makeInstalledService();
    await service._dataLayer.mutations.updateInstalledPlugin(
      "alpha",
      (entry) => ({
        ...entry,
        userGrantedFetchOrigins: [
          "https://*/*",
          "http://evil.example.com/*",
          42,
        ],
      }),
    );
    const permissions =
      service.permissionsManager.getPermissionsForPlugin("alpha");
    assert.deepEqual(permissions.fetch ?? [], []);
    assert(!permissions.allowsFetch("https://evil.example.com/"));
  });

  it("merges user grants with manifest patterns", async () => {
    const { service } = await makeInstalledService({
      permissions: { userFetch: true, fetch: ["https://declared.example/*"] },
    });
    const requesting = callRequest(service, "https://granted.example/v1");
    await respondToConfirm(true);
    await requesting;
    const permissions =
      service.permissionsManager.getPermissionsForPlugin("alpha");
    assert(permissions.allowsFetch("https://declared.example/x"));
    assert(permissions.allowsFetch("https://granted.example/x"));
  });

  it("revokes a granted origin", async () => {
    const { service } = await makeInstalledService();
    const requesting = callRequest(service, "https://api.example.com/v1");
    await respondToConfirm(true);
    await requesting;
    await service.permissionsManager.revokeUserGrantedFetchOrigin(
      "alpha",
      "https://api.example.com/*",
    );
    assert.deepEqual(
      service.permissionsManager.getUserGrantedFetchOrigins("alpha"),
      [],
    );
    assert(
      !service.permissionsManager
        .getPermissionsForPlugin("alpha")
        .allowsFetch("https://api.example.com/x"),
    );
  });

  it("exposes granted origins to the plugin", async () => {
    const { service } = await makeInstalledService();
    const requesting = callRequest(service, "https://api.example.com/v1");
    await respondToConfirm(true);
    await requesting;
    const origins = await service.pluginBridge._hostCallHandlers.get(
      "getUserGrantedFetchOrigins",
    )({ pluginId: "alpha" }, {});
    assert.deepEqual(origins, ["https://api.example.com/*"]);
  });
});

describe("preview installs and userFetch", () => {
  // Preview's guarantee is "runs with nothing granted"; a plugin that can
  // prompt for origins at runtime must not slip through it.
  it("refuses to preview a plugin declaring userFetch", async () => {
    const { server, provider } = await makeTestPluginPreferencesProvider();
    const service = await makeServiceWithRealBridge({ provider });
    service.remoteRegistry = {
      getListing: async () => ({ id: "alpha", repo: "ow/alpha" }),
      getListings: async () => [{ id: "alpha", repo: "ow/alpha" }],
    };
    service.sourceProvider = {
      getLiveManifest: async () => ({
        id: "alpha",
        name: "Alpha",
        version: "1.0.0",
        permissions: { userFetch: true },
      }),
    };

    await service._installPreviewPlugin("alpha");

    assert.deepEqual(storedInstalledPlugins(server), []);
  });
});

describe("updating a plugin that adds userFetch", () => {
  it("prompts with the new scope and stores it", async () => {
    const { service, server } = await makeService({
      remoteListings: [{ id: "alpha", repo: "ow/alpha" }],
      liveManifests: {
        alpha: { id: "alpha", name: "Alpha", version: "1.0.0" },
      },
    });
    await confirmInstall(service.installPlugin("alpha"));
    service.sourceProvider.getLiveManifest = async () => ({
      id: "alpha",
      name: "Alpha",
      version: "1.1.0",
      permissions: { userFetch: true },
    });

    const updating = service.updatePlugin("alpha");
    await respondToConfirm(true);
    assert.deepEqual(await updating, { updated: true, version: "1.1.0" });
    const entry = storedInstalledPlugins(server).find(
      (plugin) => plugin.id === "alpha",
    );
    assert.deepEqual(entry.permissions, { userFetch: true });
  });
});

describe("context menu link items", () => {
  const post = { uri: "at://did:plc:author/app.bsky.feed.post/1" };

  async function makeLinkService({ permissions }) {
    const { provider } = await makeTestPluginPreferencesProvider({
      installedPlugins: [
        { id: "linker", version: "1.0.0", enabled: true, permissions },
      ],
    });
    const service = await makeServiceWithRealBridge({ provider });
    service.registries.eventListeners.set(
      "post-context-menu",
      new Map([
        [
          "linker",
          async () => [
            { title: "Plain", icon: null, url: null, handlerId: 1 },
            {
              title: "Allowed",
              icon: null,
              url: "https://pdsls.dev/" + post.uri,
              handlerId: 2,
            },
            {
              title: "Other host",
              icon: null,
              url: "https://evil.example/",
              handlerId: 3,
            },
          ],
        ],
      ]),
    );
    return service;
  }

  it("keeps link items whose url matches the open permission", async (t) => {
    t.mock.method(console, "warn", () => {});
    const service = await makeLinkService({
      permissions: { open: ["https://pdsls.dev/*"] },
    });
    const items = await service.getPostContextMenuItems(post);
    assert.deepEqual(
      items.map((item) => [item.title, item.url]),
      [
        ["Plain", null],
        ["Allowed", "https://pdsls.dev/" + post.uri],
      ],
    );
  });

  it("drops every link item without an open permission", async (t) => {
    t.mock.method(console, "warn", () => {});
    const service = await makeLinkService({
      permissions: { fetch: ["https://pdsls.dev/*"] },
    });
    const items = await service.getPostContextMenuItems(post);
    assert.deepEqual(
      items.map((item) => item.title),
      ["Plain"],
    );
  });

  it("lets permitted plugin <a> clicks through without the warning modal", async () => {
    const service = await makeLinkService({
      permissions: { open: ["https://pdsls.dev/*"] },
    });
    const element = service
      .getRenderer("linker")
      .createRoot()
      .render({ tag: "a", attrs: { href: "https://pdsls.dev/x" }, text: "x" });
    document.body.appendChild(element);
    const event = new Event("click", { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    assert(!event.defaultPrevented);
    assert.deepEqual(
      document.querySelector(".external-link-warning-modal"),
      null,
    );
    element.remove();
  });
});
