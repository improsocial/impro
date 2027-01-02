import { readdirSync, readFileSync } from "node:fs";
import { resolveTxt } from "node:dns/promises";
import { join, relative, sep } from "node:path";

const LEXICONS_DIR = new URL("../lexicons/", import.meta.url).pathname;
const SCHEMA_COLLECTION = "com.atproto.lexicon.schema";
const PLC_DIRECTORY = "https://plc.directory";

const dryRun = process.argv.includes("--dry-run");
const handle = process.env.LEXICON_HANDLE;
const appPassword = process.env.LEXICON_APP_PASSWORD;

function listLexiconFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listLexiconFiles(path);
    return entry.name.endsWith(".json") ? [path] : [];
  });
}

function nsidForPath(path) {
  return relative(LEXICONS_DIR, path)
    .replace(/\.json$/, "")
    .split(sep)
    .join(".");
}

function authorityDomain(nsid) {
  return nsid.split(".").slice(0, -1).reverse().join(".");
}

function loadLexicons() {
  return listLexiconFiles(LEXICONS_DIR).map((path) => {
    const document = JSON.parse(readFileSync(path, "utf8"));
    const expectedId = nsidForPath(path);
    if (document.id !== expectedId) {
      throw new Error(
        `${relative(LEXICONS_DIR, path)} has id ${document.id}, expected ${expectedId}`,
      );
    }
    if (document.lexicon !== 1) {
      throw new Error(`${document.id} must have "lexicon": 1`);
    }
    return document;
  });
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      `${options.method ?? "GET"} ${url} failed: ${response.status} ${JSON.stringify(body)}`,
    );
  }
  return body;
}

async function resolveAccount(accountHandle) {
  const { did } = await fetchJson(
    `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(accountHandle)}`,
  );
  const didDocument = await fetchJson(`${PLC_DIRECTORY}/${did}`);
  const pdsService = didDocument.service.find(
    (service) => service.id === "#atproto_pds",
  );
  return { did, pdsUrl: pdsService.serviceEndpoint };
}

async function lexiconDnsDid(domain) {
  try {
    const records = await resolveTxt(`_lexicon.${domain}`);
    const value = records
      .map((chunks) => chunks.join(""))
      .find((record) => record.startsWith("did="));
    return value ? value.slice("did=".length) : null;
  } catch {
    return null;
  }
}

async function checkDns(lexicons, did) {
  const domains = [
    ...new Set(lexicons.map((lexicon) => authorityDomain(lexicon.id))),
  ];
  let allMatch = true;
  for (const domain of domains) {
    const dnsDid = await lexiconDnsDid(domain);
    if (dnsDid === did) {
      console.log(`_lexicon.${domain} -> ${did}`);
    } else {
      allMatch = false;
      console.warn(
        `_lexicon.${domain} ${dnsDid ? `points at ${dnsDid}` : "is missing"}; add a TXT record "did=${did}"`,
      );
    }
  }
  return allMatch;
}

async function main() {
  if (!handle) {
    throw new Error(
      "Set LEXICON_HANDLE to the account that holds the lexicons",
    );
  }
  const lexicons = loadLexicons();
  const { did, pdsUrl } = await resolveAccount(handle);
  console.log(`Account ${handle} (${did}) on ${pdsUrl}`);

  if (dryRun) {
    for (const lexicon of lexicons) {
      console.log(`Would write ${SCHEMA_COLLECTION}/${lexicon.id}`);
    }
    await checkDns(lexicons, did);
    return;
  }

  if (!appPassword) {
    throw new Error(
      "Set LEXICON_APP_PASSWORD to an app password for the account",
    );
  }
  const session = await fetchJson(
    `${pdsUrl}/xrpc/com.atproto.server.createSession`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: did, password: appPassword }),
    },
  );

  for (const lexicon of lexicons) {
    const result = await fetchJson(
      `${pdsUrl}/xrpc/com.atproto.repo.putRecord`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessJwt}`,
        },
        body: JSON.stringify({
          repo: did,
          collection: SCHEMA_COLLECTION,
          rkey: lexicon.id,
          record: { $type: SCHEMA_COLLECTION, ...lexicon },
        }),
      },
    );
    console.log(`Wrote ${result.uri}`);
  }

  if (!(await checkDns(lexicons, did))) {
    process.exitCode = 1;
  }
}

await main();
