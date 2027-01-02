import { OAUTH_SCOPES } from "../../src/oauthScopes.js";
import { userProfile } from "./testData.js";

const PRIVATE_SPACE_COLLECTIONS = [
  "social.impro.gifHistory",
  "social.impro.hiddenPost",
  "social.impro.installedPlugin",
  "social.impro.migration",
  "social.impro.pluginSettings",
  "social.impro.searchHistory",
];

function grantedScope(did) {
  const collections = PRIVATE_SPACE_COLLECTIONS.map(
    (collection) => `collection=${collection}`,
  ).join("&");
  return OAUTH_SCOPES.replace(
    "include:social.impro.authPrivateData",
    `space:social.impro.private?authority=${did}&skey=self&${collections}&manage=create`,
  );
}

export async function login(page) {
  const oauthSession = {
    did: userProfile.did,
    serviceEndpoint: "https://fake.bsky.social",
    accessToken: "mock-access-token",
    refreshToken: "mock-refresh-token",
    expiresAt: Date.now() + 3600000 * 24,
    clientId: "https://localhost/oauth-client-metadata.json",
    authServerMetadata: {
      token_endpoint: `https://fake.bsky.social/oauth/token`,
    },
    scope: grantedScope(userProfile.did),
    requestedScope: OAUTH_SCOPES,
  };
  await page.addInitScript((session) => {
    if (localStorage.getItem("oauth_accounts") !== null) return;
    localStorage.setItem(
      "oauth_session:" + session.did,
      JSON.stringify(session),
    );
    localStorage.setItem(
      "oauth_accounts",
      JSON.stringify([
        { did: session.did, handle: null, pdsUrl: session.serviceEndpoint },
      ]),
    );
    localStorage.setItem("oauth_current_did", session.did);
  }, oauthSession);
}

// Seed multi-account storage directly. The first entry becomes the current
// account. Seeds on the first page load only; otherwise the init script would
// re-seed on every navigation and undo an in-test account switch.
// Per-account options: `needsReauth: true` skips the session blob (the account
// shows as needing re-auth), `expired: true` writes a blob whose access token
// is already past its expiry so the first request triggers a refresh.
export async function loginWithAccounts(page, accounts) {
  await page.addInitScript(
    ({ accountsArg, requestedScopeArg }) => {
      if (sessionStorage.getItem("test-accounts-seeded") === "true") return;
      sessionStorage.setItem("test-accounts-seeded", "true");
      const accountEntries = [];
      for (const account of accountsArg) {
        if (!account.needsReauth) {
          const session = {
            did: account.did,
            serviceEndpoint: "https://fake.bsky.social",
            accessToken: "mock-access-token",
            refreshToken: "mock-refresh-token",
            expiresAt: account.expired
              ? Date.now() - 1000
              : Date.now() + 3600000 * 24,
            clientId: "https://localhost/oauth-client-metadata.json",
            authServerMetadata: {
              token_endpoint: "https://fake.bsky.social/oauth/token",
            },
            scope: account.grantedScope,
            requestedScope: requestedScopeArg,
          };
          localStorage.setItem(
            "oauth_session:" + account.did,
            JSON.stringify(session),
          );
        }
        accountEntries.push({
          did: account.did,
          handle: account.handle ?? null,
          pdsUrl: "https://fake.bsky.social",
        });
      }
      localStorage.setItem("oauth_accounts", JSON.stringify(accountEntries));
      localStorage.setItem("oauth_current_did", accountsArg[0].did);
    },
    {
      accountsArg: accounts.map((account) => ({
        ...account,
        grantedScope: grantedScope(account.did),
      })),
      requestedScopeArg: OAUTH_SCOPES,
    },
  );
}

// Replace the Web Share API with a recorder; read calls via getSharedData.
export async function stubShareSheet(page) {
  await page.addInitScript(() => {
    window.__sharedData = [];
    Object.defineProperty(Navigator.prototype, "share", {
      value: async (data) => {
        window.__sharedData.push(data);
      },
      configurable: true,
    });
  });
}

export async function disableShareSheet(page) {
  await page.addInitScript(() => {
    delete Navigator.prototype.share;
  });
}

export async function getSharedData(page) {
  return page.evaluate(() => window.__sharedData);
}

export async function enableStandaloneMode(page) {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "standalone", {
      value: true,
      configurable: true,
    });
  });
}

export async function pullToRefresh(view) {
  await view.locator(".pull-to-refresh-content").evaluate((content) => {
    const dispatch = (type, clientY) => {
      const touch = new Touch({
        identifier: 1,
        target: content,
        clientX: 100,
        clientY,
      });
      content.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: type === "touchend" ? [] : [touch],
          changedTouches: [touch],
        }),
      );
    };
    dispatch("touchstart", 100);
    dispatch("touchmove", 110);
    dispatch("touchmove", 500);
    dispatch("touchend", 500);
  });
}
