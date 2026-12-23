import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { userProfile } from "../../testData.js";
import { MockServer } from "../../mockServer.js";
import { createPost } from "../../../shared/factories.js";
import {
  TEST_PLUGIN_MANIFEST,
  getComposerAltTextPluginSource,
} from "../../testPlugins.js";

const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function openEditor(
  page,
  {
    thread = false,
    failRead = false,
    failWrite = false,
    delayConfirm = false,
    customPost = null,
  } = {},
) {
  const server = new MockServer();
  const post =
    customPost ||
    createPost({
      uri: `at://${userProfile.did}/app.bsky.feed.post/edit1`,
      text: "A typoo",
      authorHandle: userProfile.handle,
      authorDisplayName: userProfile.displayName,
    });
  post.indexedAt = new Date().toISOString();
  server.addTimelinePosts([post]);
  server.addPosts([post]);
  await server.setup(page);
  const writes = [];
  let reads = 0;
  let allowConfirm = !delayConfirm;
  await page.route("**/xrpc/com.atproto.repo.getRecord*", (route) => {
    if (!route.request().url().includes("edit1")) return route.fallback();
    if (++reads === 1 && failRead) return route.abort();
    return route.fulfill({
      json: { uri: post.uri, cid: post.cid, value: post.record },
    });
  });
  await page.route("**/xrpc/com.atproto.repo.putRecord*", (route) => {
    const body = route.request().postDataJSON();
    if (body.rkey !== "edit1") return route.fallback();
    writes.push(body);
    if (writes.length === 1 && failWrite) return route.abort();
    return route.fulfill({ json: { uri: post.uri, cid: "updated" } });
  });
  await page.route("**/xrpc/app.bsky.feed.getPosts*", (route) => {
    if (!writes.length || !route.request().url().includes("edit1"))
      return route.fallback();
    if (!allowConfirm) {
      return route.fulfill({ json: { posts: [post] } });
    }
    return route.fulfill({
      json: {
        posts: [
          {
            ...post,
            cid: "updated",
            editedAt: new Date().toISOString(),
            record: writes[0].record,
          },
        ],
      },
    });
  });
  await login(page);
  await page.goto(thread ? `/profile/${userProfile.handle}/post/edit1` : "/");
  const view = page.locator(thread ? "#post-detail-view" : "#home-view");
  const menu = view.getByTestId("post-context-menu-button").first();
  await menu.click();
  await page.getByTestId("menu-action-post-edit").click();
  const dialog = page.getByTestId("edit-post-modal");
  const input = dialog.getByRole("textbox");
  await expect(input).toHaveValue(post.record.text);
  const save = dialog.getByTestId("edit-post-save");
  await expect(save).toBeDisabled();
  await input.fill("A correction");
  return {
    dialog,
    input,
    save,
    view,
    menu,
    writes,
    post,
    enableConfirm: () => {
      allowConfirm = true;
    },
  };
}

for (const thread of [false, true]) {
  test(`edit a post in the ${thread ? "thread" : "home feed"}`, async ({
    page,
  }) => {
    const { dialog, save, view, menu, writes, post } = await openEditor(page, {
      thread,
    });
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(view).toContainText("A correction");
    await expect(view.getByTestId("post-edited").first()).toBeVisible();
    expect(writes).toEqual([
      {
        repo: userProfile.did,
        collection: "app.bsky.feed.post",
        rkey: "edit1",
        swapRecord: post.cid,
        record: { ...post.record, text: "A correction" },
      },
    ]);
    await menu.click();
    await expect(page.getByTestId("menu-action-post-delete")).toBeVisible();
    await expect(page.getByTestId("menu-action-post-edit")).toHaveCount(0);
  });
}

test("edit image alt text, languages, and add content warning without removing existing", async ({
  page,
}) => {
  const post = createPost({
    uri: `at://${userProfile.did}/app.bsky.feed.post/edit1`,
    text: "Photo post",
    authorHandle: userProfile.handle,
    authorDisplayName: userProfile.displayName,
  });
  post.record.langs = ["en"];
  post.record.labels = {
    $type: "com.atproto.label.defs#selfLabels",
    values: [{ val: "nudity" }],
  };
  post.record.embed = {
    $type: "app.bsky.embed.images",
    images: [
      { alt: "Old alt", image: { $type: "blob", ref: { $link: "abc" } } },
    ],
  };
  post.embed = {
    $type: "app.bsky.embed.images#view",
    images: [{ thumb: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }],
  };

  const { dialog, input, save, writes } = await openEditor(page, {
    customPost: post,
  });
  await input.fill("Photo post");

  // Edit image alt text
  await dialog.getByTestId("edit-post-image-alt-0").click();
  const altDialog = page.locator("image-alt-text-dialog");
  await altDialog.locator("textarea").fill("Updated image description");
  await altDialog.getByTestId("alt-text-save").click();
  await expect(dialog.getByTestId("edit-post-image-alt-0")).toContainText(
    "Updated image description",
  );

  // Add French language
  await dialog.getByTestId("edit-post-languages").click();
  const langDialog = page.getByTestId("post-language-dialog");
  await langDialog.getByTestId("post-language-option-fr").click();
  await langDialog.getByTestId("post-language-done-button").click();

  // Existing adult content warning is locked; graphic-media can still be added
  await dialog.getByTestId("edit-post-labels").click();
  const labelsDialog = page.getByTestId("post-labels-dialog");
  await expect(
    labelsDialog.locator('[data-testid="post-labels-option-nudity"] input'),
  ).toBeDisabled();
  await labelsDialog.getByTestId("post-labels-option-graphic-media").click();
  await labelsDialog.getByTestId("post-labels-done").click();

  await expect(save).toBeEnabled();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0].record.embed.images[0].alt).toBe(
    "Updated image description",
  );
  expect(writes[0].record.langs).toEqual(["en", "fr"]);
  expect(writes[0].record.labels.values.map((v) => v.val)).toEqual([
    "nudity",
    "graphic-media",
  ]);
});

test("clicking Edited opens the edit history dialog newest first", async ({
  page,
}) => {
  const server = new MockServer();
  const original = createPost({
    uri: `at://${userProfile.did}/app.bsky.feed.post/hist1`,
    text: "Original text",
    authorHandle: userProfile.handle,
    authorDisplayName: userProfile.displayName,
  });
  const current = {
    ...original,
    cid: "v2",
    editedAt: new Date().toISOString(),
    record: { ...original.record, text: "Edited text" },
  };
  server.addTimelinePosts([current]);
  await server.setup(page);
  await page.route("**/xrpc/app.bsky.feed.getPostVersions*", (route) => {
    return route.fulfill({
      json: { uri: current.uri, versions: [current, original] },
    });
  });
  await login(page);
  await page.goto("/");
  await page.getByTestId("post-edited").first().click();
  const modal = page.getByTestId("post-edit-history-modal");
  await expect(modal).toBeVisible();
  const items = modal.getByTestId("post-edit-history-item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Current");
  await expect(items.nth(0).locator(".post-edit-history-text")).toHaveText(
    "Edited text",
  );
  await expect(items.nth(1)).toContainText("Original");
  await expect(items.nth(1).locator(".post-edit-history-text")).toHaveText(
    "Original text",
  );
});

test("edit history falls back to public AppView on 403 ScopeMissingError", async ({
  page,
}) => {
  const server = new MockServer();
  const original = createPost({
    uri: `at://${userProfile.did}/app.bsky.feed.post/histfallback`,
    text: "First draft",
    authorHandle: userProfile.handle,
    authorDisplayName: userProfile.displayName,
  });
  const current = {
    ...original,
    cid: "v2",
    editedAt: new Date().toISOString(),
    record: { ...original.record, text: "Second draft" },
  };
  server.addTimelinePosts([current]);
  await server.setup(page);
  await page.route("**/xrpc/app.bsky.feed.getPostVersions*", (route) => {
    if (route.request().url().startsWith("https://public.api.bsky.app/")) {
      return route.fulfill({
        json: { uri: current.uri, versions: [current, original] },
      });
    }
    return route.fulfill({
      status: 403,
      json: {
        error: "ScopeMissingError",
        message: 'Missing required scope "rpc:app.bsky.feed.getPostVersions"',
      },
    });
  });
  await login(page);
  await page.goto("/");
  await page.getByTestId("post-edited").first().click();
  const modal = page.getByTestId("post-edit-history-modal");
  await expect(modal).toBeVisible();
  const items = modal.getByTestId("post-edit-history-item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Second draft");
  await expect(items.nth(1)).toContainText("First draft");
});

test("alt text plugin Generate button works inside Edit post", async ({
  page,
}) => {
  const server = new MockServer();
  server.installedPlugins = [
    {
      ...TEST_PLUGIN_MANIFEST,
      enabled: true,
      permissions: { actions: ["composer"] },
    },
  ];
  server.localPluginSource = getComposerAltTextPluginSource();

  const post = createPost({
    uri: `at://${userProfile.did}/app.bsky.feed.post/edit1`,
    text: "Photo post",
    authorHandle: userProfile.handle,
    authorDisplayName: userProfile.displayName,
  });
  post.indexedAt = new Date().toISOString();
  post.record.embed = {
    $type: "app.bsky.embed.images",
    images: [
      { alt: "Old alt", image: { $type: "blob", ref: { $link: "bafyedit" } } },
    ],
  };
  post.embed = {
    $type: "app.bsky.embed.images#view",
    images: [{ thumb: `data:image/png;base64,${pngBase64}` }],
  };
  server.addTimelinePosts([post]);
  server.addPosts([post]);
  await server.setup(page);

  const writes = [];
  await page.route("**/xrpc/com.atproto.sync.getBlob*", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(pngBase64, "base64"),
    });
  });
  await page.route("**/xrpc/com.atproto.repo.getRecord*", (route) => {
    if (!route.request().url().includes("edit1")) return route.fallback();
    return route.fulfill({
      json: { uri: post.uri, cid: post.cid, value: post.record },
    });
  });
  await page.route("**/xrpc/com.atproto.repo.putRecord*", (route) => {
    const body = route.request().postDataJSON();
    if (body.rkey !== "edit1") return route.fallback();
    writes.push(body);
    return route.fulfill({ json: { uri: post.uri, cid: "updated" } });
  });
  await page.route("**/xrpc/app.bsky.feed.getPosts*", (route) => {
    if (!writes.length || !route.request().url().includes("edit1"))
      return route.fallback();
    return route.fulfill({
      json: {
        posts: [
          {
            ...post,
            cid: "updated",
            editedAt: new Date().toISOString(),
            record: writes[0].record,
          },
        ],
      },
    });
  });

  await login(page);
  await page.goto("/");
  await page
    .locator("#home-view")
    .getByTestId("post-context-menu-button")
    .first()
    .click();
  await page.getByTestId("menu-action-post-edit").click();
  const dialog = page.getByTestId("edit-post-modal");
  await dialog.getByTestId("edit-post-image-alt-0").click();

  const altDialog = page.locator("image-alt-text-dialog");
  await expect(
    altDialog.locator('[data-testid="plugin-generate-alt"]'),
  ).toBeVisible({
    timeout: 10000,
  });
  await altDialog.locator('[data-testid="plugin-generate-alt"]').click();
  await expect(
    altDialog.locator(".image-alt-text-dialog-textarea"),
  ).toHaveValue("Draft replacing Old alt", { timeout: 10000 });
  await altDialog.getByTestId("alt-text-save").click();
  await expect(dialog.getByTestId("edit-post-image-alt-0")).toContainText(
    "Draft replacing Old alt",
  );
  await dialog.getByTestId("edit-post-save").click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0].record.embed.images[0].alt).toBe("Draft replacing Old alt");
});

test("hides Edit post when account is younger than 7 days", async ({
  page,
}) => {
  const server = new MockServer();
  const post = createPost({
    uri: `at://${userProfile.did}/app.bsky.feed.post/newacct1`,
    text: "Brand new account post",
    authorHandle: userProfile.handle,
    authorDisplayName: userProfile.displayName,
  });
  post.indexedAt = new Date().toISOString();
  server.addTimelinePosts([post]);
  await server.setup(page);
  await page.route("**/xrpc/app.bsky.actor.getProfile*", (route) => {
    const url = decodeURIComponent(route.request().url());
    if (!url.includes(userProfile.did) && !url.includes(userProfile.handle)) {
      return route.fallback();
    }
    return route.fulfill({
      json: {
        ...userProfile,
        createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      },
    });
  });
  await login(page);
  await page.goto("/");
  await page
    .locator("#home-view")
    .getByTestId("post-context-menu-button")
    .first()
    .click();
  await expect(page.getByTestId("menu-action-post-delete")).toBeVisible();
  await expect(page.getByTestId("menu-action-post-edit")).toHaveCount(0);
});

test("a failed read keeps the edit retryable without issuing a write", async ({
  page,
}) => {
  const { dialog, input, save, writes } = await openEditor(page, {
    failRead: true,
  });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("Try saving again");
  await expect(input).toBeEditable();
  await expect(input).toHaveValue("A correction");
  await expect(save).toBeEnabled();
  expect(writes).toHaveLength(0);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(1);
});

test("a failed write keeps the edit retryable", async ({ page }) => {
  const { dialog, input, save, writes } = await openEditor(page, {
    failWrite: true,
  });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("Try saving again");
  await expect(input).toBeEditable();
  await expect(input).toHaveValue("A correction");
  await expect(save).toBeEnabled();
  expect(writes).toHaveLength(1);
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

test("an unconfirmed edit after write shows Edit pending and confirms read-only", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const origSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, delay, ...args) =>
      origSetTimeout(fn, delay === 1000 ? 5 : delay, ...args);
  });
  const { dialog, input, save, writes, menu, enableConfirm } = await openEditor(
    page,
    { delayConfirm: true },
  );
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("not confirmed");
  await expect(input).not.toBeEditable();
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Close" }).click();

  await expect(page.getByTestId("post-edit-unconfirmed").first()).toBeVisible();
  await menu.click();
  await expect(page.getByTestId("menu-action-post-edit")).toHaveCount(0);
  await expect(
    page.getByTestId("menu-action-post-check-pending-edit"),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  enableConfirm();
  await page.getByTestId("post-edit-unconfirmed").first().click();
  await expect(page.getByTestId("post-edited").first()).toBeVisible();
  await expect(page.getByTestId("post-edit-unconfirmed")).toHaveCount(0);
  await expect(page.locator("#home-view")).toContainText("A correction");
  expect(writes).toHaveLength(1);
});

test("expiry while editing disables Save and keeps the text available to copy", async ({
  page,
}) => {
  const { post, dialog, input, save, writes } = await openEditor(page);
  await expect(save).toBeEnabled();
  await page.clock.setFixedTime(new Date(Date.parse(post.indexedAt) + 290000));
  await expect(save).toBeDisabled();
  await expect(dialog).toContainText("Editing time expired");
  await expect(input).toHaveValue("A correction");
  await dialog.getByRole("button", { name: "Close" }).click();
  expect(writes).toHaveLength(0);
});
