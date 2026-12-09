import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { withContentSecurityPolicy } from "../../../build-support/contentSecurityPolicy.js";

function sha256(content) {
  return `'sha256-${crypto.createHash("sha256").update(content).digest("base64")}'`;
}

function readPolicy(html) {
  const matches = [
    ...html.matchAll(
      /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/g,
    ),
  ];
  assert.equal(matches.length, 1);
  return Object.fromEntries(
    matches[0][1].split("; ").map((directive) => {
      const [name, ...values] = directive.split(" ");
      return [name, values];
    }),
  );
}

const page = (body) =>
  `<!doctype html>\n<html>\n<head>\n<meta charset="UTF-8" />\n<title>x</title>\n</head>\n<body>${body}</body>\n</html>`;

describe("withContentSecurityPolicy", () => {
  it("allows same-origin scripts plus the hash of each inline script", () => {
    const first = "\n  window.env = {};\n";
    const second = "import('/js/theme.js');";
    const html = withContentSecurityPolicy(
      page(
        `<script>${first}</script><script type="module">${second}</script><script type="module" src="/js/boot.js"></script>`,
      ),
    );
    const policy = readPolicy(html);
    assert.deepEqual(policy["script-src"], [
      "'self'",
      sha256(first),
      sha256(second),
    ]);
    assert.deepEqual(policy["object-src"], ["'none'"]);
    assert.deepEqual(policy["base-uri"], ["'self'"]);
  });

  it("places the policy ahead of every script, right after the charset", () => {
    const html = withContentSecurityPolicy(page("<script>1</script>"));
    const charsetEnd = html.indexOf('<meta charset="UTF-8" />') + 24;
    assert.equal(
      html.indexOf('<meta http-equiv="Content-Security-Policy"'),
      charsetEnd + 1,
    );
  });

  it("replaces an existing policy when run again", () => {
    const once = withContentSecurityPolicy(page("<script>1</script>"));
    const twice = withContentSecurityPolicy(
      once.replace("<script>1</script>", "<script>2</script>"),
    );
    assert.deepEqual(readPolicy(twice)["script-src"], ["'self'", sha256("2")]);
  });
});
