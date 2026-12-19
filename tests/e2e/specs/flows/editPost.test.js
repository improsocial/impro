import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { userProfile } from "../../testData.js";
import { MockServer } from "../../mockServer.js";
import { createPost } from "../../../shared/factories.js";

async function openEditor(
  page,
  { thread = false, failRead = false, failWrite = false } = {},
) {
  const server = new MockServer();
  const post = createPost({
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
    if (failWrite) return route.abort();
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
  return { dialog, input, save, view, menu, writes, post };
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

test("a lost write response locks the editor and suppresses a second edit after reload", async ({
  page,
}) => {
  const { dialog, input, save, writes, menu } = await openEditor(page, {
    failWrite: true,
  });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("may have saved");
  await expect(input).not.toBeEditable();
  await expect(input).toHaveValue("A correction");
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.reload();
  await menu.click();
  await expect(page.getByTestId("menu-action-post-delete")).toBeVisible();
  await expect(page.getByTestId("menu-action-post-edit")).toHaveCount(0);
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
