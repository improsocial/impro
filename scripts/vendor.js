import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY_DIR = path.join(ROOT_DIR, "clientLibs");
const VENDOR_DIR = path.join(ROOT_DIR, "src/js/lib");

const entryFileNames = fs
  .readdirSync(ENTRY_DIR)
  .filter((fileName) => fileName.endsWith(".js"));

for (const fileName of entryFileNames) {
  const outfile = path.join(VENDOR_DIR, fileName);
  await esbuild.build({
    entryPoints: [path.join(ENTRY_DIR, fileName)],
    absWorkingDir: ROOT_DIR,
    bundle: true,
    format: "esm",
    outfile,
    logLevel: "warning",
  });
  console.log(`Wrote ${path.relative(process.cwd(), outfile)}`);
}
