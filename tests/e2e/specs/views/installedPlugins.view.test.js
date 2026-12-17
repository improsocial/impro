import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import {
  TEST_PLUGIN_ID,
  TEST_PLUGIN_MANIFEST,
  getNoSettingsPluginSource,
} from "../../testPlugins.js";

function seedInstalled(mockServer) {
  mockServer.installedPlugins = [{ ...TEST_PLUGIN_MANIFEST, enabled: false }];
}

const REMOTE_ID = "remote-themes";
const REMOTE_REGISTRY_ENTRY = {
  id: REMOTE_ID,
  name: "Remote Themes",
  author: "alice",
  repo: "alice/remote-themes",
  description: "Adds extra themes",
};

function seedRemoteInstalled(mockServer, { installedVersion, liveVersion }) {
  mockServer.registryEntries = [REMOTE_REGISTRY_ENTRY];
  mockServer.installedPlugins = [
    {
      id: REMOTE_ID,
      name: REMOTE_REGISTRY_ENTRY.name,
      author: REMOTE_REGISTRY_ENTRY.author,
      description: REMOTE_REGISTRY_ENTRY.description,
      repo: REMOTE_REGISTRY_ENTRY.repo,
      version: installedVersion,
      enabled: false,
    },
  ];
  mockServer.liveManifest = {
    id: REMOTE_ID,
    name: REMOTE_REGISTRY_ENTRY.name,
    version: liveVersion,
  };
}

test.describe("Installed plugins view", () => {
  test("lists installed plugins with manifest info", async ({ page }) => {
    const mockServer = new MockServer();
    seedInstalled(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const view = page.locator("#installed-plugins-view");
    await expect(view.locator('[data-testid="header-title"]')).toBeVisible({
      timeout: 10000,
    });

    const items = view.locator(".plugin-list-item");
    await expect(items.first()).toBeVisible({ timeout: 10000 });
    await expect(items).toHaveCount(1);
    await expect(items.first().locator(".plugin-list-item-name")).toContainText(
      "Test Plugin",
    );
  });

  test("shows empty state when no plugins are installed", async ({ page }) => {
    const mockServer = new MockServer();
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const view = page.locator("#installed-plugins-view");
    await expect(view.locator('[data-testid="empty-state"]')).toBeVisible({
      timeout: 10000,
    });
    await expect(view.locator(".plugin-list-item")).toHaveCount(0);
  });

  test("enabling a plugin shows the Settings link", async ({ page }) => {
    const mockServer = new MockServer();
    seedInstalled(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const sampleItem = page.locator(".plugin-list-item", {
      hasText: "Test Plugin",
    });
    await expect(sampleItem).toBeVisible({ timeout: 10000 });
    await expect(sampleItem.locator(".plugin-settings-link")).toHaveCount(0);

    await sampleItem.locator(".plugin-toggle").click();

    await expect(sampleItem.locator(".plugin-settings-link")).toBeVisible({
      timeout: 10000,
    });
  });

  test("shows the Settings link for a plugin whose only settings are system-owned", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    mockServer.localPluginSource = getNoSettingsPluginSource();
    await mockServer.setup(page);
    await login(page);
    mockServer.installedPlugins = [
      {
        ...TEST_PLUGIN_MANIFEST,
        enabled: true,
        permissions: { userFetch: true },
        userGrantedFetchOrigins: ["https://api.example.com/*"],
      },
    ];

    await page.goto("/plugins/installed");
    const sampleItem = page.locator(".plugin-list-item", {
      hasText: "Test Plugin",
    });
    await expect(sampleItem.locator(".plugin-settings-link")).toBeVisible({
      timeout: 10000,
    });
  });

  test("uninstall button removes the plugin after confirmation", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    seedInstalled(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const sampleItem = page.locator(".plugin-list-item", {
      hasText: "Test Plugin",
    });
    await expect(sampleItem).toBeVisible({ timeout: 10000 });

    await sampleItem.locator(".plugin-uninstall-button").click();

    const dialog = page.locator("dialog.confirm-modal");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-testid="modal-title"]')).toBeVisible();
    await dialog.locator(".confirm-button").click();

    await expect(page.locator('[data-testid="toast"]')).toBeVisible();
    await expect(page.locator(".plugin-list-item")).toHaveCount(0);
    await expect(
      page.locator('#installed-plugins-view [data-testid="empty-state"]'),
    ).toBeVisible();
  });

  test("uninstall button does nothing when cancelled", async ({ page }) => {
    const mockServer = new MockServer();
    seedInstalled(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const sampleItem = page.locator(".plugin-list-item", {
      hasText: "Test Plugin",
    });
    await expect(sampleItem).toBeVisible({ timeout: 10000 });
    await sampleItem.locator(".plugin-uninstall-button").click();

    const dialog = page.locator("dialog.confirm-modal");
    await dialog.locator(".cancel-button").click();

    await expect(sampleItem).toBeVisible();
    await expect(page.locator(".plugin-list-item")).toHaveCount(1);
  });

  test("shows up-to-date status on entry", async ({ page }) => {
    const mockServer = new MockServer();
    seedRemoteInstalled(mockServer, {
      installedVersion: "1.0.0",
      liveVersion: "1.0.0",
    });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const view = page.locator("#installed-plugins-view");
    const status = view.locator('[data-testid="plugin-update-status"]');
    await expect(status).toHaveAttribute("data-teststate", "up-to-date", {
      timeout: 10000,
    });
    await expect(
      view.locator('[data-testid="plugin-update-all-button"]'),
    ).toHaveCount(0);
    await expect(view.locator(".plugin-update-button")).toHaveCount(0);
  });

  test("clicking up-to-date status re-checks for updates", async ({ page }) => {
    const mockServer = new MockServer();
    seedRemoteInstalled(mockServer, {
      installedVersion: "1.0.0",
      liveVersion: "1.0.0",
    });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const view = page.locator("#installed-plugins-view");
    const status = view.locator('[data-testid="plugin-update-status"]');
    await expect(status).toHaveAttribute("data-teststate", "up-to-date", {
      timeout: 10000,
    });

    mockServer.liveManifest = { ...mockServer.liveManifest, version: "1.0.1" };
    await status.click();

    await expect(
      view.locator('[data-testid="plugin-update-all-button"]'),
    ).toBeVisible({ timeout: 10000 });
    await expect(view.locator(".plugin-update-button")).toHaveCount(1);
  });

  test("entering the view surfaces per-plugin Update button", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    seedRemoteInstalled(mockServer, {
      installedVersion: "1.0.0",
      liveVersion: "1.0.1",
    });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const view = page.locator("#installed-plugins-view");
    await expect(
      view.locator('[data-testid="plugin-update-all-button"]'),
    ).toBeVisible({ timeout: 10000 });
    await expect(page.locator('[data-testid="toast"]')).toHaveCount(0);

    const sampleItem = view.locator(".plugin-list-item", {
      hasText: "Remote Themes",
    });
    const updateButton = sampleItem.locator(".plugin-update-button");
    await expect(updateButton).toBeVisible();
    await updateButton.click();

    await expect(page.locator('[data-testid="toast"]').last()).toContainText(
      "Updated Remote Themes to v1.0.1",
    );
    await expect(sampleItem.locator(".plugin-update-button")).toHaveCount(0);
    await expect(
      view.locator('[data-testid="plugin-update-all-button"]'),
    ).toHaveCount(0);
    await expect(
      view.locator('[data-testid="plugin-update-status"]'),
    ).toHaveAttribute("data-teststate", "up-to-date");
  });

  test("Update all updates every outdated plugin", async ({ page }) => {
    const mockServer = new MockServer();
    seedRemoteInstalled(mockServer, {
      installedVersion: "1.0.0",
      liveVersion: "1.0.1",
    });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const view = page.locator("#installed-plugins-view");
    const updateAllButton = view.locator(
      '[data-testid="plugin-update-all-button"]',
    );
    await expect(updateAllButton).toBeVisible({ timeout: 10000 });

    await updateAllButton.click();

    await expect(page.locator('[data-testid="toast"]').last()).toContainText(
      "Updated 1 plugin",
    );
    await expect(view.locator(".plugin-update-button")).toHaveCount(0);
    await expect(updateAllButton).toHaveCount(0);
    await expect(
      view.locator('[data-testid="plugin-update-status"]'),
    ).toHaveAttribute("data-teststate", "up-to-date");
  });

  test("enabling a plugin via toggle navigates to settings link", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    seedInstalled(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const sampleItem = page.locator(".plugin-list-item", {
      hasText: "Test Plugin",
    });
    await expect(sampleItem).toBeVisible({ timeout: 10000 });
    await sampleItem.locator(".plugin-toggle").click();
    await sampleItem.locator(".plugin-settings-link").click();

    await expect(page).toHaveURL(`/plugin/${TEST_PLUGIN_ID}/settings`, {
      timeout: 10000,
    });
  });

  test("clicking a remote plugin's info opens its community page", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    seedRemoteInstalled(mockServer, {
      installedVersion: "1.0.0",
      liveVersion: "1.0.0",
    });
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const sampleItem = page.locator(".plugin-list-item", {
      hasText: "Remote Themes",
    });
    await expect(sampleItem).toBeVisible({ timeout: 10000 });
    await sampleItem.locator(".plugin-list-item-info").click();

    await expect(page).toHaveURL(`/plugins/community/${REMOTE_ID}`, {
      timeout: 10000,
    });
    await expect(page.locator("#community-plugin-listing-view")).toBeVisible();
  });

  test("a local plugin's info is not a community page link", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    seedInstalled(mockServer);
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const sampleItem = page.locator(".plugin-list-item", {
      hasText: "Test Plugin",
    });
    await expect(sampleItem).toBeVisible({ timeout: 10000 });
    await expect(sampleItem.locator("a.plugin-list-item-info")).toHaveCount(0);
  });

  test("restores scroll position when navigating back", async ({ page }) => {
    const mockServer = new MockServer();
    mockServer.registryEntries = [REMOTE_REGISTRY_ENTRY];
    mockServer.installedPlugins = [];
    for (let i = 1; i <= 30; i++) {
      mockServer.installedPlugins.push({
        id: `remote-plugin-${i}`,
        name: `Remote Plugin ${i}`,
        author: "alice",
        description: `Plugin number ${i}`,
        repo: `alice/remote-plugin-${i}`,
        version: "1.0.0",
        enabled: false,
      });
    }
    await mockServer.setup(page);

    await login(page);
    await page.goto("/plugins/installed");

    const lastItem = page.locator(".plugin-list-item", {
      hasText: "Remote Plugin 30",
    });
    await expect(lastItem).toBeVisible({ timeout: 10000 });
    await lastItem.scrollIntoViewIfNeeded();
    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBeGreaterThan(0);

    await lastItem.locator("a.plugin-list-item-info").click();
    await expect(page.locator("#community-plugin-listing-view")).toBeVisible({
      timeout: 10000,
    });

    await page.goBack();
    await expect(page.locator("#installed-plugins-view")).toBeVisible({
      timeout: 10000,
    });
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 })
      .toBe(scrollY);
  });
});
