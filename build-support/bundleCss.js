import { createHash } from "node:crypto";
import { build } from "esbuild";

export async function bundleCss({
  entryPoint = "src/css/style.css",
  isDev = false,
  cacheSalt = "",
} = {}) {
  const { outputFiles } = await build({
    entryPoints: [entryPoint],
    bundle: true,
    minify: !isDev,
    external: ["/img/*"],
    write: false,
  });
  const code = outputFiles[0].text;
  if (isDev) return { code, fileName: "style.css" };

  const hash = createHash("sha256")
    .update(cacheSalt)
    .update(code)
    .digest("hex")
    .slice(0, 10);
  return { code, fileName: `style.${hash}.css` };
}
