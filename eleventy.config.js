import fs from "node:fs";
import path from "node:path";
import { isAssetPath } from "./build-support/assetPaths.js";
import { applyContentHashing } from "./build-support/contentHash.js";
import { bundleJs } from "./build-support/bundleJs.js";
import { applyContentSecurityPolicy } from "./build-support/contentSecurityPolicy.js";
import { watchLocalPlugins } from "./build-support/localPlugins.js";

const BUILD_DIR = process.env.BUILD_DIR || "build";
const DEPLOY_TARGET = process.env.DEPLOY_TARGET || "cloudflare";
const DEPLOY_DIR = path.join("deploy", DEPLOY_TARGET, "public");

// Bump to bust cache
const CACHE_SALT = "2";

export default async function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy("src/js");
  eleventyConfig.addPassthroughCopy("src/css");
  eleventyConfig.addPassthroughCopy(
    "src/img/*.{png,jpg,jpeg,ico,svg,webp,avif}",
  );
  eleventyConfig.addPassthroughCopy("src/img/shortcuts");
  eleventyConfig.addWatchTarget("src/img/icons");
  eleventyConfig.addPassthroughCopy("src/not-found.txt");
  eleventyConfig.addPassthroughCopy("src/loaded.txt");
  eleventyConfig.addPassthroughCopy("src/plugin-sandbox.html");

  if (!fs.existsSync(DEPLOY_DIR)) {
    throw new Error(
      `Unknown DEPLOY_TARGET "${DEPLOY_TARGET}" (no ${DEPLOY_DIR}/)`,
    );
  }
  // Provider-specific config files go at the root of the output
  eleventyConfig.addPassthroughCopy({ [DEPLOY_DIR]: "/" });
  eleventyConfig.addWatchTarget("impro-plugin/main.js");

  // Prevent sandbox from being treated as a template
  eleventyConfig.ignores.add("src/plugin-sandbox.html");

  const isDev = process.env.NODE_ENV !== "production";

  if (isDev) watchLocalPlugins(eleventyConfig, BUILD_DIR);

  // Send index for SPA
  eleventyConfig.setServerOptions({
    liveReload: !process.env.PLAYWRIGHT,
    onRequest: {
      "/*": function ({ url }) {
        if (fs.existsSync(path.join(BUILD_DIR, url.pathname))) {
          // will send file by default
          return null;
        }
        // ignore reload-client.js
        if (url.pathname.includes("reload-client.js")) {
          return null;
        }
        if (isAssetPath(url.pathname)) {
          return {
            status: 404,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
            body: fs.readFileSync(path.join(BUILD_DIR, "not-found.txt")),
          };
        }
        return fs.readFileSync(path.join(BUILD_DIR, "index.html"), "utf-8");
      },
    },
  });

  // Bundle JS and create content-hashed filenames and module preloads
  eleventyConfig.on("eleventy.after", async ({ dir, results }) => {
    const htmlFiles = results
      .map((result) => result.outputPath)
      .filter((outputPath) => outputPath.endsWith(".html"));
    if (!isDev) {
      await bundleJs({
        outputDir: dir.output,
        htmlFiles,
        cacheSalt: CACHE_SALT,
      });
      await applyContentHashing({
        outputDir: dir.output,
        htmlFiles,
        cacheSalt: CACHE_SALT,
      });
    }
    applyContentSecurityPolicy({ htmlFiles });
  });

  return {
    dir: {
      input: "src",
      output: BUILD_DIR,
    },
  };
}
