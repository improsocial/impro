import { test, expect } from "../../base.js";
import { login } from "../../helpers.js";
import { MockServer } from "../../mockServer.js";
import { createPost } from "../../../shared/factories.js";

const provider = {
  id: "feed-tools",
  name: "Feed Tools",
  repo: "alice/feed-tools",
  version: "1.0.0",
  services: ["mute"],
  enabled: true,
};

const consumer = {
  id: "moderation",
  name: "Moderation",
  repo: "bob/moderation",
  version: "1.0.0",
  permissions: { services: ["feed-tools/mute"] },
  enabled: true,
};

const providerSource = /* js */ `
  const { Plugin } = require("@impro.social/impro-plugin");
  class Fixture extends Plugin {
    onload() {
      this.registerService("mute", async ({ did }, { callerId }) => {
        await this.saveData({ did, callerId });
        return "Muted in feeds";
      });
    }
  }
  Fixture.register();
`;

const consumerSource = /* js */ `
  const { Plugin, Notice } = require("@impro.social/impro-plugin");
  class Fixture extends Plugin {
    onload() {
      this.app.on("post-context-menu", async (menu, post) => {
        const key = "feed-tools/mute";
        if (await this.hasService(key)) {
          menu.addItem(item => item.setTitle("Mute in feeds").onClick(async () => {
            new Notice(await this.callService(key, { did: post.author.did }));
          }));
        }
        menu.addItem(item => item.setTitle("Standalone action"));
      });
    }
  }
  Fixture.register();
`;

async function setup(page, installed) {
  const server = new MockServer();
  server.installedPlugins = installed;
  server.registryEntries = installed;
  server.addTimelinePosts([
    createPost({
      uri: "at://did:plc:author1/app.bsky.feed.post/abc",
      text: "A post",
      authorHandle: "author1.bsky.social",
    }),
  ]);
  await server.setup(page);
  for (const plugin of installed) {
    const base =
      "https://raw.githubusercontent.com/" + plugin.repo + "/refs/tags/1.0.0/";
    await page.route(base + "manifest.json", (route) =>
      route.fulfill({ json: plugin }),
    );
    await page.route(base + "main.js", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: plugin.id === consumer.id ? consumerSource : providerSource,
      }),
    );
  }
  await login(page);
  return server;
}

async function openMenu(page) {
  await page.goto("/");
  await page
    .locator(
      '#home-view [data-testid="feed-item"] [data-testid="post-context-menu-button"]',
    )
    .first()
    .click();
  const menu = page.locator(".post-context-menu");
  await expect(menu.getByText("Standalone action")).toBeVisible();
  return menu.getByText("Mute in feeds", { exact: true });
}

test("a menu action calls the provider and disappears when it is disabled", async ({
  page,
}) => {
  const server = await setup(page, [consumer, provider]);
  const action = await openMenu(page);
  await action.click();
  await expect(page.getByText("Muted in feeds", { exact: true })).toBeVisible();
  expect(server.pluginSettings.get(provider.id)).toEqual({
    did: "did:plc:author1",
    callerId: consumer.id,
  });
  expect(server.pluginSettings.has(consumer.id)).toBe(false);

  await page.goto("/plugins/installed");
  const row = page.locator(".plugin-list-item", { hasText: provider.name });
  const saved = page.waitForResponse((res) =>
    /com\.atproto\.space\.(putRecord|applyWrites|deleteRecord)/.test(res.url()),
  );
  await row.locator(".plugin-toggle").click();
  await saved;
  const unavailable = await openMenu(page);
  await expect(unavailable).toHaveCount(0);
});

test("a grant for another plugin with the same service name does not match", async ({
  page,
}) => {
  await setup(page, [
    { ...consumer, permissions: { services: ["other-tools/mute"] } },
    provider,
  ]);
  const unavailable = await openMenu(page);
  await expect(unavailable).toHaveCount(0);
});
