import crypto from "node:crypto";
import fs from "node:fs";

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const CSP_META = /<meta http-equiv="Content-Security-Policy"[^>]*>\n?/i;
const CHARSET_META = /<meta charset[^>]*>/i;

function inlineScriptHashes(html) {
  const hashes = [];
  for (const [, attributes, content] of html.matchAll(INLINE_SCRIPT)) {
    if (/\bsrc\s*=/i.test(attributes)) continue;
    const digest = crypto.createHash("sha256").update(content).digest("base64");
    hashes.push(`'sha256-${digest}'`);
  }
  return [...new Set(hashes)];
}

export function buildContentSecurityPolicy(html) {
  return [
    ["script-src", "'self'", ...inlineScriptHashes(html)],
    ["worker-src", "'self'", "blob:"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
  ]
    .map((directive) => directive.join(" "))
    .join("; ");
}

export function withContentSecurityPolicy(html) {
  const withoutPolicy = html.replace(CSP_META, "");
  const meta = `<meta http-equiv="Content-Security-Policy" content="${buildContentSecurityPolicy(withoutPolicy)}" />`;
  const anchor =
    withoutPolicy.match(CHARSET_META) ?? withoutPolicy.match(/<head>/i);
  const insertAt = anchor.index + anchor[0].length;
  return (
    withoutPolicy.slice(0, insertAt) +
    "\n" +
    meta +
    withoutPolicy.slice(insertAt)
  );
}

export function applyContentSecurityPolicy({ htmlFiles }) {
  for (const htmlFile of htmlFiles) {
    const html = fs.readFileSync(htmlFile, "utf-8");
    fs.writeFileSync(htmlFile, withContentSecurityPolicy(html));
  }
}
