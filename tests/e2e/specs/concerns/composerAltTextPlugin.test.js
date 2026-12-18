import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import {
  TEST_PLUGIN_MANIFEST,
  getComposerAltTextPluginSource,
} from "../../testPlugins.js";

const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function installComposerAltTextPlugin(mockServer, permissions) {
  mockServer.installedPlugins = [
    { ...TEST_PLUGIN_MANIFEST, enabled: true, permissions },
  ];
  mockServer.localPluginSource = getComposerAltTextPluginSource();
}

async function openComposerWithImage(page) {
  await login(page);
  await page.goto("/");
  await expect(page.locator("#home-view")).toBeVisible({ timeout: 10000 });
  await page.locator('[data-testid="sidebar-compose-button"]').click();

  const composer = page.locator("post-composer .post-composer");
  await expect(composer).toBeVisible({ timeout: 10000 });
  await composer.locator(".rich-text-input").click();
  await page.keyboard.type("my cat");
  await composer.locator(".media-picker-input").setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(pngBase64, "base64"),
  });
  await expect(
    composer.locator('[data-testid="composer-image-preview-item"]'),
  ).toHaveCount(1, { timeout: 10000 });
  return composer;
}

test.describe("Composer alt-text plugin flow", () => {
  test("hook fills in alt text, blocking Post while it runs", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    installComposerAltTextPlugin(mockServer, { actions: ["composer"] });
    await mockServer.setup(page);

    const composer = await openComposerWithImage(page);
    const submitButton = composer.locator(
      '[data-testid="composer-submit-button"]',
    );
    const busyIndicator = composer.locator(
      '[data-testid="composer-image-busy"]',
    );

    await expect(busyIndicator).toBeVisible();
    await expect(submitButton).toBeDisabled();

    await expect(
      composer.locator('[data-testid="composer-image-alt"]'),
    ).toHaveAttribute("alt", "Hook alt for my cat", { timeout: 10000 });
    await expect(busyIndicator).toHaveCount(0);
    await expect(submitButton).toBeEnabled();
  });

  test("dialog button drafts alt text that is saved only on Save", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    installComposerAltTextPlugin(mockServer, { actions: ["composer"] });
    await mockServer.setup(page);

    const composer = await openComposerWithImage(page);
    const image = composer.locator('[data-testid="composer-image-alt"]');
    await expect(image).toHaveAttribute("alt", "Hook alt for my cat", {
      timeout: 10000,
    });

    await image.click();
    const dialog = page.locator("image-alt-text-dialog");
    const textarea = dialog.locator(".image-alt-text-dialog-textarea");
    await expect(textarea).toHaveValue("Hook alt for my cat");

    await dialog.locator('[data-testid="plugin-generate-alt"]').click();
    await expect(textarea).toHaveValue("Draft replacing Hook alt for my cat");
    await expect(image).toHaveAttribute("alt", "Hook alt for my cat");

    await dialog.locator('[data-testid="alt-text-save"]').click();
    await expect(image).toHaveAttribute(
      "alt",
      "Draft replacing Hook alt for my cat",
    );
  });

  test("a plugin without the composer scope gets neither the event nor the actions", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    installComposerAltTextPlugin(mockServer, {});
    await mockServer.setup(page);

    const composer = await openComposerWithImage(page);
    await expect(
      composer.locator('[data-testid="composer-image-busy"]'),
    ).toHaveCount(0);

    await composer.locator('[data-testid="composer-image-alt"]').click();
    const dialog = page.locator("image-alt-text-dialog");
    const textarea = dialog.locator(".image-alt-text-dialog-textarea");
    await textarea.fill("Typed by hand");
    await dialog.locator('[data-testid="plugin-generate-alt"]').click();
    await dialog.locator('[data-testid="alt-text-save"]').click();
    await expect(
      composer.locator('[data-testid="composer-image-alt"]'),
    ).toHaveAttribute("alt", "Typed by hand");
  });
});
