import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bundleCss } from "../../../build-support/bundleCss.js";

describe("bundleCss", () => {
  let dir;

  const write = (name, css) => fs.writeFileSync(path.join(dir, name), css);
  const bundle = (options = {}) =>
    bundleCss({
      entryPoint: path.join(dir, "style.css"),
      cacheSalt: "first",
      isDev: false,
      ...options,
    });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-css-"));
    write("style.css", '@import "./base.css";\n@import "./post.css";');
    write("base.css", "/* base */ .title { display: block; }");
    write(
      "post.css",
      '.title { display: flex; background: url("/img/title.svg"); }',
    );
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("inlines imports in cascade order and minifies production CSS", async () => {
    const { fileName, code } = await bundle();
    assert.match(fileName, /^style\.[0-9a-f]{10}\.css$/);
    assert.doesNotMatch(code, /@import|\/\* base \*\//);
    assert.match(code, /display:block.*display:flex/);
    assert(code.includes("/img/title.svg"));
  });

  it("hashes the emitted CSS and the cache salt", async () => {
    const original = await bundle();
    write("base.css", ".title{display:block}");
    assert.deepEqual(await bundle(), original);
    write("base.css", ".title{display:grid}");
    const changed = await bundle();
    assert.notEqual(changed.fileName, original.fileName);
    const salted = await bundle({ cacheSalt: "second" });
    assert.notEqual(salted.fileName, changed.fileName);
    assert.equal(salted.code, changed.code);
  });

  it("keeps one readable stylesheet at a stable development URL", async () => {
    const { fileName, code } = await bundle({ isDev: true });
    assert.equal(fileName, "style.css");
    assert.doesNotMatch(code, /@import/);
    assert.match(code, /display: block;[\s\S]*display: flex;/);
  });
});
