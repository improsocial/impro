import { createCanvas } from "canvas";
import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { userProfile } from "../../testData.js";
import { MockServer } from "../../mockServer.js";
import { OAUTH_SCOPES } from "../../../../src/oauthScopes.js";
import {
  createProfile,
  createProfileLinkView,
} from "../../../shared/factories.js";

// A detailed pattern that exceeds the profile limit at full JPEG quality.
function largeProfileImage(width, height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = (x * y) % 256;
      image.data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toBuffer("image/png");
}

test.describe("Edit profile flow", () => {
  test("should open edit dialog, update display name and description, and save", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "Original description",
      followersCount: 10,
      followsCount: 5,
      postsCount: 3,
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="profile-name"]'),
    ).toContainText("Test User", { timeout: 10000 });

    // Click the "Edit Profile" button
    await profileView.locator('[data-testid="edit-profile-button"]').click();

    // Wait for the dialog to appear
    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Verify fields are pre-populated
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toHaveValue("Test User");
    await expect(
      dialog.locator('[data-testid="edit-profile-description"]'),
    ).toHaveValue("Original description");

    // Clear and type new display name
    await dialog
      .locator('[data-testid="edit-profile-display-name"]')
      .fill("Updated User");

    // Clear and type new description
    await dialog
      .locator('[data-testid="edit-profile-description"]')
      .fill("Updated description");

    // Click Save
    await dialog.locator('[data-testid="edit-profile-save-button"]').click();

    // Verify the toast shows success
    await expect(page.locator('[data-testid="toast"]')).toBeVisible({
      timeout: 5000,
    });

    // Verify the profile view reflects the updated name
    await expect(
      profileView.locator('[data-testid="profile-name"]'),
    ).toContainText("Updated User", { timeout: 10000 });
  });

  test("should not allow saving when no changes are made", async ({ page }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "My description",
      followersCount: 10,
      followsCount: 5,
      postsCount: 3,
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Save button should be disabled when no changes are made
    await expect(
      dialog.locator('[data-testid="edit-profile-save-button"]'),
    ).toBeDisabled();
  });

  test("should show character count overflow for display name", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "",
      followersCount: 10,
      followsCount: 5,
      postsCount: 3,
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Type a display name that exceeds the 64 character limit
    const longName = "A".repeat(65);
    await dialog
      .locator('[data-testid="edit-profile-display-name"]')
      .fill(longName);

    // The character count should show overflow styling
    await expect(
      dialog.locator(".form-dialog-char-count.overflow"),
    ).toBeVisible();

    // Save button should be disabled
    await expect(
      dialog.locator('[data-testid="edit-profile-save-button"]'),
    ).toBeDisabled();
  });

  test("should close dialog when cancel is clicked", async ({ page }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "",
      followersCount: 10,
      followsCount: 5,
      postsCount: 3,
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Click Cancel
    await dialog.locator('[data-testid="edit-profile-cancel-button"]').click();

    // Dialog should be closed
    await expect(dialog.locator(".form-dialog[open]")).toHaveCount(0, {
      timeout: 5000,
    });

    // Profile should remain unchanged
    await expect(
      profileView.locator('[data-testid="profile-name"]'),
    ).toContainText("Test User");
  });

  test("should open context menu with upload option when clicking avatar", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "",
      avatar: "http://localhost/mock-avatar.jpg",
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Click avatar preview to open context menu
    await dialog.locator(".form-dialog-avatar-preview").click();

    // Context menu should appear with "Upload from Files" and "Remove Avatar"
    const menu = dialog.locator(".edit-profile-avatar-menu");
    await expect(
      menu.locator('[data-testid="menu-action-avatar-upload"]'),
    ).toBeVisible({ timeout: 5000 });
    await expect(
      menu.locator('[data-testid="menu-action-avatar-remove"]'),
    ).toBeVisible();
  });

  test("should not show remove option when no avatar exists", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "",
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Click avatar preview to open context menu
    await dialog.locator(".form-dialog-avatar-preview").click();

    // Context menu should only have "Upload from Files"
    const menu = dialog.locator(".edit-profile-avatar-menu");
    await expect(
      menu.locator('[data-testid="menu-action-avatar-upload"]'),
    ).toBeVisible({ timeout: 5000 });
    await expect(
      menu.locator('[data-testid="menu-action-avatar-remove"]'),
    ).toHaveCount(0);
  });

  for (const [field, preview, width, height] of [
    ["avatar", ".form-dialog-avatar-preview", 1200, 1200],
    ["banner", ".edit-profile-banner-preview", 1920, 640],
  ]) {
    test(`should compress a large ${field} to the profile upload limit`, async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(createProfile(userProfile));
      await mockServer.setup(page);
      await login(page);
      await page.goto(`/profile/${userProfile.did}`);
      await page.getByTestId("edit-profile-button").click();

      const dialog = page.locator("edit-profile-dialog");
      await dialog.locator(preview).click();
      const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        dialog.getByTestId(`menu-action-${field}-upload`).click(),
      ]);
      await chooser.setFiles({
        name: `${field}.png`,
        mimeType: "image/png",
        buffer: largeProfileImage(width, height),
      });
      // The cropper sizes its canvas once the selected image has loaded.
      await expect(dialog.locator("image-cropper canvas")).toHaveAttribute(
        "width",
        /[1-9]\d*/,
      );
      await dialog.getByRole("button", { name: "Apply" }).click();

      const [upload] = await Promise.all([
        page.waitForRequest("**/xrpc/com.atproto.repo.uploadBlob*"),
        dialog.getByTestId("edit-profile-save-button").click(),
      ]);
      const size = upload.postDataBuffer().length;
      expect(size).toBeGreaterThan(0);
      expect(size).toBeLessThanOrEqual(1_000_000);
      await expect(page.getByTestId("toast")).toHaveText("Profile updated");
    });
  }

  test("should remove avatar via context menu and save", async ({ page }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "",
      avatar: "http://localhost/mock-avatar.jpg",
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Avatar image should be visible in the preview
    await expect(
      dialog.locator(
        ".form-dialog-avatar-preview img:not(.form-dialog-avatar-placeholder)",
      ),
    ).toBeVisible();

    // Click avatar preview to open context menu
    await dialog.locator(".form-dialog-avatar-preview").click();

    // Click "Remove Avatar"
    const menu = dialog.locator(".edit-profile-avatar-menu");
    await menu.locator('[data-testid="menu-action-avatar-remove"]').click();

    // Avatar image should be removed from the preview (placeholder may still exist)
    await expect(
      dialog.locator(
        ".form-dialog-avatar-preview img:not(.form-dialog-avatar-placeholder)",
      ),
    ).toHaveCount(0);

    // Save
    await dialog.locator('[data-testid="edit-profile-save-button"]').click();

    await expect(page.locator('[data-testid="toast"]')).toBeVisible({
      timeout: 5000,
    });
  });

  test("should remove banner via context menu and save", async ({ page }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "",
      banner: "http://localhost/mock-banner.jpg",
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Banner image should be visible in the preview
    await expect(
      dialog.locator(".edit-profile-banner-preview img"),
    ).toBeVisible();

    // Click banner preview to open context menu
    await dialog.locator(".edit-profile-banner-preview").click();

    // Click "Remove Banner"
    const menu = dialog.locator(".edit-profile-banner-menu");
    await menu.locator('[data-testid="menu-action-banner-remove"]').click();

    // Banner image should be removed from the preview
    await expect(
      dialog.locator(".edit-profile-banner-preview img"),
    ).toHaveCount(0);

    // Save
    await dialog.locator('[data-testid="edit-profile-save-button"]').click();

    await expect(page.locator('[data-testid="toast"]')).toBeVisible({
      timeout: 5000,
    });
  });

  test("should return to edit dialog when canceling the image cropper", async ({
    page,
  }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "Original description",
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);
    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    // Click avatar preview to open context menu
    await dialog.locator(".form-dialog-avatar-preview").click();

    // Click "Upload from Files" to trigger file picker
    const menu = dialog.locator(".edit-profile-avatar-menu");

    // Set a file on the hidden file input to trigger the cropper
    const [fileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      menu.locator('[data-testid="menu-action-avatar-upload"]').click(),
    ]);

    await fileChooser.setFiles({
      name: "test-image.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFklEQVQYV2P8/5+hnoEIwDiqEF8oAABkvQMBzcSaKwAAAABJRU5ErkJggg==",
        "base64",
      ),
    });

    // Wait for cropper to appear
    await expect(dialog.locator("image-cropper")).toBeVisible({
      timeout: 5000,
    });

    // Click Cancel on the cropper
    await dialog
      .locator('[data-testid="edit-profile-crop-cancel-button"]')
      .click();

    // The edit dialog should still be visible with the original fields
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toHaveValue("Test User");
    await expect(
      dialog.locator('[data-testid="edit-profile-description"]'),
    ).toHaveValue("Original description");

    // The cropper should be gone
    await expect(dialog.locator("image-cropper")).toHaveCount(0);
  });

  test("should show error when save fails", async ({ page }) => {
    const mockServer = new MockServer();
    const currentUser = createProfile({
      did: userProfile.did,
      handle: userProfile.handle,
      displayName: "Test User",
      description: "Original description",
      followersCount: 10,
      followsCount: 5,
      postsCount: 3,
    });
    mockServer.addProfile(currentUser);
    await mockServer.setup(page);

    await login(page);

    // Override the putRecord route to return an error
    await page.route("**/xrpc/com.atproto.repo.putRecord*", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "InternalServerError" }),
      }),
    );

    await page.goto(`/profile/${userProfile.did}`);

    const profileView = page.locator("#profile-view");
    await expect(
      profileView.locator('[data-testid="edit-profile-button"]'),
    ).toBeVisible({ timeout: 10000 });

    await profileView.locator('[data-testid="edit-profile-button"]').click();

    const dialog = page.locator("edit-profile-dialog");
    await expect(
      dialog.locator('[data-testid="edit-profile-display-name"]'),
    ).toBeVisible({ timeout: 5000 });

    await dialog
      .locator('[data-testid="edit-profile-display-name"]')
      .fill("New Name");

    await dialog.locator('[data-testid="edit-profile-save-button"]').click();

    // Error message should appear in the dialog
    await expect(
      dialog.locator('[data-testid="form-dialog-error"]'),
    ).toBeVisible({ timeout: 5000 });
  });

  test.describe("Profile links", () => {
    function createUserWithLinks() {
      return createProfile({
        did: userProfile.did,
        handle: userProfile.handle,
        displayName: "Test User",
        description: "My description",
        links: [
          createProfileLinkView({
            did: userProfile.did,
            rkey: "link1",
            url: "https://example.com/first",
            title: "First",
          }),
          createProfileLinkView({
            did: userProfile.did,
            rkey: "link2",
            url: "https://example.com/second",
            title: "Second",
          }),
        ],
      });
    }

    async function openEditor(page) {
      await login(page);
      await page.goto(`/profile/${userProfile.did}`);
      const profileView = page.locator("#profile-view");
      await expect(
        profileView.locator('[data-testid="profile-link"]'),
      ).toHaveCount(2, { timeout: 10000 });
      await profileView.locator('[data-testid="edit-profile-button"]').click();
      const dialog = page.locator("edit-profile-dialog");
      await expect(
        dialog.locator('[data-testid="edit-profile-link"]'),
      ).toHaveCount(2, { timeout: 5000 });
      return { profileView, dialog };
    }

    test("should add a link and show it on the profile", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(createUserWithLinks());
      mockServer.externalLinkCards.set("https://example.net/shop", {
        title: "Example Shop | The best shop",
        description: "",
      });
      await mockServer.setup(page);
      const { profileView, dialog } = await openEditor(page);

      await dialog
        .locator('[data-testid="edit-profile-add-link-button"]')
        .click();
      const urlInput = dialog.locator('[data-testid="edit-profile-link-url"]');
      await expect(urlInput).toBeFocused();

      await urlInput.fill("bit.ly/abc");
      await dialog
        .locator('[data-testid="edit-profile-link-done-button"]')
        .click();
      await expect(
        dialog.locator('[data-testid="edit-profile-link-error"]'),
      ).toHaveAttribute("data-teststate", "shortener");

      await urlInput.fill("example.net/shop");
      await expect(
        dialog.locator('[data-testid="edit-profile-link-title"]'),
      ).toHaveValue("Example Shop");
      await dialog
        .locator('[data-testid="edit-profile-link-done-button"]')
        .click();

      const editorLinks = dialog.locator('[data-testid="edit-profile-link"]');
      await expect(editorLinks).toHaveCount(3);
      await expect(editorLinks.nth(2)).toContainText("Example Shop");

      await dialog.locator('[data-testid="edit-profile-save-button"]').click();
      await expect(page.locator('[data-testid="toast"]')).toBeVisible({
        timeout: 5000,
      });

      const profileLinks = profileView.locator('[data-testid="profile-link"]');
      await expect(profileLinks).toHaveCount(3);
      await expect(profileLinks.nth(2)).toHaveAttribute(
        "href",
        "https://example.net/shop",
      );
      await expect(profileLinks.nth(2)).toContainText("Example Shop");
    });

    test("should remove a link and delete its record", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(createUserWithLinks());
      await mockServer.setup(page);
      const { profileView, dialog } = await openEditor(page);

      await dialog
        .locator('[data-testid="edit-profile-link-edit-button"]')
        .first()
        .click();
      await dialog
        .locator('[data-testid="edit-profile-link-remove-button"]')
        .click();
      await expect(
        dialog.locator('[data-testid="edit-profile-link"]'),
      ).toHaveCount(1);

      await dialog.locator('[data-testid="edit-profile-save-button"]').click();
      await expect(page.locator('[data-testid="toast"]')).toBeVisible({
        timeout: 5000,
      });

      const profileLinks = profileView.locator('[data-testid="profile-link"]');
      await expect(profileLinks).toHaveCount(1);
      await expect(profileLinks.first()).toContainText("Second");
      expect(mockServer.deletedProfileLinkUris).toEqual([
        `at://${userProfile.did}/app.bsky.actor.link/link1`,
      ]);
    });

    test("should hide the links editor when the session lacks the link scope", async ({
      page,
    }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(createUserWithLinks());
      await mockServer.setup(page);
      await login(page, {
        scope: OAUTH_SCOPES.split(" ")
          .filter((scope) => !scope.startsWith("repo:app.bsky.actor.link"))
          .join(" "),
      });
      await page.goto(`/profile/${userProfile.did}`);

      const profileView = page.locator("#profile-view");
      await expect(
        profileView.locator('[data-testid="profile-link"]'),
      ).toHaveCount(2, { timeout: 10000 });
      await profileView.locator('[data-testid="edit-profile-button"]').click();
      const dialog = page.locator("edit-profile-dialog");
      await expect(
        dialog.locator('[data-testid="edit-profile-display-name"]'),
      ).toBeVisible({ timeout: 5000 });
      await expect(
        dialog.locator('[data-testid="edit-profile-links"]'),
      ).toHaveCount(0);
    });

    test("should reorder links by dragging", async ({ page }) => {
      const mockServer = new MockServer();
      mockServer.addProfile(createUserWithLinks());
      await mockServer.setup(page);
      const { profileView, dialog } = await openEditor(page);

      const handles = dialog.locator(
        '[data-testid="edit-profile-link-drag-handle"]',
      );
      await handles.nth(0).hover();
      const firstBox = await handles.nth(0).boundingBox();
      const secondBox = await handles.nth(1).boundingBox();
      await page.mouse.down();
      await page.mouse.move(
        firstBox.x + firstBox.width / 2,
        secondBox.y + secondBox.height,
        { steps: 10 },
      );
      await page.mouse.up();

      const editorLinks = dialog.locator('[data-testid="edit-profile-link"]');
      await expect(editorLinks.nth(0)).toContainText("Second");

      await dialog.locator('[data-testid="edit-profile-save-button"]').click();
      await expect(page.locator('[data-testid="toast"]')).toBeVisible({
        timeout: 5000,
      });

      const profileLinks = profileView.locator('[data-testid="profile-link"]');
      await expect(profileLinks.nth(0)).toContainText("Second");
      await expect(profileLinks.nth(1)).toContainText("First");
      expect(mockServer.deletedProfileLinkUris).toEqual([]);
    });
  });
});
