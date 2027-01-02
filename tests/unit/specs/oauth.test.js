import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { MockFetch, installFakeIndexedDB } from "../testHelpers.js";
import {
  OauthClient,
  Session,
  TokenRefreshError,
  HandleNotFoundError,
  InvalidAuthUrlError,
} from "/js/oauth.js";
import { IdentityResolver } from "/js/atproto.js";
import { readAuthDebugLog } from "/js/errorLogs.js";

describe("oauth", () => {
  async function generateTestKeypair() {
    const keyPair = await globalThis.crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    const publicJwk = await globalThis.crypto.subtle.exportKey(
      "jwk",
      keyPair.publicKey,
    );
    return { privateKey: keyPair.privateKey, publicJwk };
  }

  async function loadClient(options = {}) {
    return await OauthClient.load({
      clientId: "https://app.example.com/client-metadata.json",
      redirectUri: "https://app.example.com/callback",
      assertionUrl: null,
      ...options,
    });
  }

  function getStoredKeypair() {
    return fakeIdb.records.get("keypair");
  }

  function mockResponse({
    ok = true,
    status = 200,
    statusText = "OK",
    body = {},
    text = "",
    headers = {},
  } = {}) {
    return {
      ok,
      status,
      statusText,
      headers: {
        get: (name) => headers[name] ?? null,
      },
      json: async () => body,
      text: async () => text,
    };
  }

  async function buildClient(options = {}) {
    const dpopKeypair = await generateTestKeypair();
    return new OauthClient({
      clientId: "https://app.example.com/client-metadata.json",
      redirectUri: "https://app.example.com/callback",
      assertionUrl: null,
      dpopKeypair,
      // Own resolver per client, so no identity is cached across tests.
      identityResolver: new IdentityResolver(),
      ...options,
    });
  }

  function writeSession(overrides = {}) {
    const sessionData = {
      accessToken: "at",
      refreshToken: "rt",
      expiresAt: Date.now() + 3600000,
      did: "did:plc:test",
      scope: "atproto",
      serviceEndpoint: "https://pds.example.com",
      authServerUrl: "https://auth.example.com",
      authServerMetadata: {
        token_endpoint: "https://auth.example.com/token",
      },
      clientId: "https://app.example.com/client-metadata.json",
      assertionUrl: null,
      ...overrides,
    };
    localStorage.setItem(
      `oauth_session:${sessionData.did}`,
      JSON.stringify(sessionData),
    );
    const accountsRaw = localStorage.getItem("oauth_accounts");
    const accounts = accountsRaw ? JSON.parse(accountsRaw) : [];
    if (!accounts.some((entry) => entry.did === sessionData.did)) {
      accounts.push({
        did: sessionData.did,
        handle: null,
        pdsUrl: sessionData.serviceEndpoint,
      });
      localStorage.setItem("oauth_accounts", JSON.stringify(accounts));
    }
    localStorage.setItem("oauth_current_did", sessionData.did);
    return sessionData;
  }

  const TOKEN_URL = "https://auth.example.com/token";
  const PDS_URL = "https://pds.example.com/";

  const ORIGINAL_REFRESH_BACKOFF_MS = Session.refreshBackoffMs;

  let fakeIdb;

  beforeEach(() => {
    globalThis.fetch = new MockFetch();
    fakeIdb = installFakeIndexedDB();
    Session.refreshBackoffMs = 0;
  });

  afterEach(() => {
    globalThis.localStorage.clear();
    delete globalThis.fetch;
    delete globalThis.indexedDB;
    Session.refreshBackoffMs = ORIGINAL_REFRESH_BACKOFF_MS;
  });

  describe("error classes", () => {
    it("TokenRefreshError has name, message, and extends Error", () => {
      const err = new TokenRefreshError("refresh failed");
      assert.deepEqual(err.name, "TokenRefreshError");
      assert.deepEqual(err.message, "refresh failed");
      assert(err instanceof Error);
    });

    it("HandleNotFoundError has name, message, and extends Error", () => {
      const err = new HandleNotFoundError("handle missing");
      assert.deepEqual(err.name, "HandleNotFoundError");
      assert.deepEqual(err.message, "handle missing");
      assert(err instanceof Error);
    });

    it("InvalidAuthUrlError has name, message, and extends Error", () => {
      const err = new InvalidAuthUrlError("bad url");
      assert.deepEqual(err.name, "InvalidAuthUrlError");
      assert.deepEqual(err.message, "bad url");
      assert(err instanceof Error);
    });
  });

  describe("OauthClient.load", () => {
    it("should generate a non-extractable keypair and persist it to IndexedDB", async () => {
      const client = await loadClient();
      assert(client instanceof OauthClient);
      assert.deepEqual(
        client.clientId,
        "https://app.example.com/client-metadata.json",
      );
      const stored = getStoredKeypair();
      assert(stored !== undefined);
      assert.deepEqual(stored.privateKey.extractable, false);
      assert.deepEqual(stored.privateKey.usages, ["sign"]);
      assert.deepEqual(stored.publicJwk.kty, "EC");
      assert.deepEqual(stored.publicJwk.crv, "P-256");
    });

    it("should reuse the existing keypair from IndexedDB", async () => {
      await loadClient();
      const firstStored = getStoredKeypair();
      const secondClient = await loadClient();
      assert.deepEqual(getStoredKeypair(), firstStored);
      assert.deepEqual(
        secondClient.dpopRequests.dpopKeypair.privateKey,
        firstStored.privateKey,
      );
    });

    it("should generate a fresh in-memory keypair when storage is unavailable", async () => {
      globalThis.indexedDB = {
        open() {
          const request = { onsuccess: null, onerror: null };
          queueMicrotask(() => {
            request.error = new Error("idb unavailable");
            request.onerror?.();
          });
          return request;
        },
      };
      const client = await loadClient();
      assert(client.dpopRequests.dpopKeypair.privateKey !== undefined);
      assert.deepEqual(client.dpopRequests.dpopKeypair.publicJwk.kty, "EC");
    });
  });

  describe("OauthClient.getSession", () => {
    it("should return null when no session saved", async () => {
      const client = await buildClient();
      const session = await client.getSession();
      assert.deepEqual(session, null);
    });

    it("should return a Session exposing did and serviceEndpoint", async () => {
      const client = await buildClient();
      writeSession({
        did: "did:plc:abc",
        serviceEndpoint: "https://pds.example.com",
      });
      const session = await client.getSession();
      assert(session !== null);
      assert.deepEqual(session.did, "did:plc:abc");
      assert.deepEqual(session.serviceEndpoint, "https://pds.example.com");
    });
  });

  describe("OauthClient.removeAccount", () => {
    it("should remove the current session and clear the current did", async () => {
      const client = await buildClient();
      writeSession({ did: "did:plc:test" });
      await client.removeAccount();
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:test"),
        null,
      );
      assert.deepEqual(localStorage.getItem("oauth_current_did"), null);
      assert.deepEqual(localStorage.getItem("oauth_accounts"), null);
    });

    it("should be a no-op when no session exists", async () => {
      const client = await buildClient();
      await client.removeAccount();
      assert.deepEqual(localStorage.getItem("oauth_current_did"), null);
    });
  });

  describe("OauthClient.handleCallback", () => {
    function writeInFlight(requestId, overrides = {}) {
      const inFlightData = {
        codeVerifier: "code-verifier-123",
        did: "did:plc:test",
        handle: "test.bsky.social",
        serviceEndpoint: "https://pds.example.com",
        authServerUrl: "https://auth.example.com",
        authServerMetadata: {
          token_endpoint: "https://auth.example.com/token",
        },
        redirectUri: "https://app.example.com/callback",
        assertionUrl: null,
        createdAt: Date.now(),
        ...overrides,
      };
      localStorage.setItem(
        `oauth_in_flight_${requestId}`,
        JSON.stringify(inFlightData),
      );
    }

    it("should throw when code is missing", async () => {
      const client = await buildClient();
      let threw = null;
      try {
        await client.handleCallback({ code: null, state: "state" });
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(threw.message.includes("Missing code or state"));
    });

    it("should throw when state is missing", async () => {
      const client = await buildClient();
      let threw = null;
      try {
        await client.handleCallback({ code: "abc", state: null });
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(threw.message.includes("Missing code or state"));
    });

    it("should throw when no in-flight data for requestId", async () => {
      const client = await buildClient();
      const state = encodeURIComponent(
        JSON.stringify({ requestId: "nonexistent" }),
      );
      let threw = null;
      try {
        await client.handleCallback({ code: "abc", state });
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(threw.message.includes("No in-flight data"));
    });

    it("should throw on issuer mismatch", async () => {
      const client = await buildClient();
      writeInFlight("req1");
      const state = encodeURIComponent(JSON.stringify({ requestId: "req1" }));
      let threw = null;
      try {
        await client.handleCallback({
          code: "abc",
          state,
          iss: "https://attacker.example.com",
        });
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(threw.message.includes("Issuer mismatch"));
    });

    it("should throw DID mismatch when token sub differs from in-flight did", async () => {
      const client = await buildClient();
      writeInFlight("req1", { did: "did:plc:expected" });
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "at",
        refresh_token: "rt",
        expires_in: 3600,
        sub: "did:plc:different",
        scope: "atproto",
      });
      const state = encodeURIComponent(JSON.stringify({ requestId: "req1" }));
      let threw = null;
      try {
        await client.handleCallback({
          code: "abc",
          state,
          iss: "https://auth.example.com",
        });
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(threw.message.includes("DID mismatch"));
    });

    it("should throw when token exchange returns a non-ok response", async () => {
      const client = await buildClient();
      writeInFlight("req1");
      globalThis.fetch.__intercept(TOKEN_URL, async () =>
        mockResponse({
          ok: false,
          status: 400,
          text: "invalid_grant",
        }),
      );
      const state = encodeURIComponent(JSON.stringify({ requestId: "req1" }));
      let threw = null;
      try {
        await client.handleCallback({
          code: "abc",
          state,
          iss: "https://auth.example.com",
        });
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(threw.message.includes("Token exchange failed"));
    });

    it("should save session and clear the matching in-flight entry on success", async () => {
      const client = await buildClient();
      writeInFlight("req1", { did: "did:plc:test" });
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "new-at",
        refresh_token: "new-rt",
        expires_in: 3600,
        sub: "did:plc:test",
        scope: "atproto",
      });
      const state = encodeURIComponent(JSON.stringify({ requestId: "req1" }));
      const session = await client.handleCallback({
        code: "abc",
        state,
        iss: "https://auth.example.com",
      });
      assert(session !== null);
      assert.deepEqual(session.did, "did:plc:test");
      assert.deepEqual(session.serviceEndpoint, "https://pds.example.com");
      assert.deepEqual(localStorage.getItem("oauth_in_flight_req1"), null);
      const stored = JSON.parse(
        localStorage.getItem("oauth_session:did:plc:test"),
      );
      assert.deepEqual(stored.accessToken, "new-at");
      assert.deepEqual(stored.refreshToken, "new-rt");
      assert.deepEqual(stored.did, "did:plc:test");
      assert.deepEqual(
        stored.clientId,
        "https://app.example.com/client-metadata.json",
      );
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:test",
      );
    });
  });

  describe("confidential client assertions", () => {
    const AUTH_SERVER_METADATA = {
      issuer: "https://auth.example.com",
      token_endpoint: "https://auth.example.com/token",
      revocation_endpoint: "https://auth.example.com/revoke",
    };
    const REVOKE_URL = "https://auth.example.com/revoke";
    const ASSERTION_URL = "/oauth/assertion";

    function interceptAssertion() {
      globalThis.fetch.__interceptJson(ASSERTION_URL, {
        assertion: "signed-assertion",
      });
    }

    function bodyParams(call) {
      return new URLSearchParams(call.options.body);
    }

    function tokenParams() {
      const tokenCall = globalThis.fetch.calls.find((call) =>
        call.url.includes("/token"),
      );
      return bodyParams(tokenCall);
    }

    async function refreshSession(assertionUrl, clientOptions = {}) {
      const client = await buildClient(clientOptions);
      writeSession({ authServerMetadata: AUTH_SERVER_METADATA, assertionUrl });
      const session = await client.getSession();
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "new-at",
        refresh_token: "new-rt",
        expires_in: 3600,
      });
      await session.refreshToken();
    }

    it("attaches a fresh assertion to refresh requests", async () => {
      interceptAssertion();
      await refreshSession(ASSERTION_URL);
      const assertionCall = globalThis.fetch.calls.find(
        (call) => call.url === ASSERTION_URL,
      );
      assert.deepEqual(JSON.parse(assertionCall.options.body), {
        aud: "https://auth.example.com",
      });
      const params = tokenParams();
      assert.deepEqual(params.get("client_assertion"), "signed-assertion");
      assert.deepEqual(
        params.get("client_assertion_type"),
        "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      );
    });

    it("refreshes with the session's endpoint rather than the client's", async () => {
      const sessionUrl = "https://session.example/oauth/assertion";
      globalThis.fetch.__interceptJson(sessionUrl, {
        assertion: "session-assertion",
      });
      await refreshSession(sessionUrl, {
        assertionUrl: "https://client.example/oauth/assertion",
      });
      const assertionFetches = globalThis.fetch.calls.filter((call) =>
        call.url.endsWith("/oauth/assertion"),
      );
      assert.deepEqual(
        assertionFetches.map((call) => call.url),
        [sessionUrl],
      );
      assert.deepEqual(
        tokenParams().get("client_assertion"),
        "session-assertion",
      );
    });

    it("sends no assertion for a session without an assertion endpoint", async () => {
      await refreshSession(null, { assertionUrl: ASSERTION_URL });
      assert(
        !globalThis.fetch.calls.some((call) => call.url === ASSERTION_URL),
      );
      assert.deepEqual(tokenParams().get("client_assertion"), null);
    });

    it("attaches an assertion from the session's endpoint to revocation requests", async () => {
      interceptAssertion();
      const client = await buildClient();
      writeSession({
        authServerMetadata: AUTH_SERVER_METADATA,
        assertionUrl: ASSERTION_URL,
      });
      globalThis.fetch.__interceptJson(REVOKE_URL, {});
      await client.revoke("did:plc:test");
      const revokeCall = globalThis.fetch.calls.find((call) =>
        call.url.includes("/revoke"),
      );
      const params = bodyParams(revokeCall);
      assert.deepEqual(params.get("token"), "rt");
      assert.deepEqual(params.get("client_assertion"), "signed-assertion");
    });

    it("fails refresh when the assertion endpoint errors", async () => {
      globalThis.fetch.__intercept(ASSERTION_URL, async () =>
        mockResponse({ ok: false, status: 501 }),
      );
      await assert.rejects(
        refreshSession(ASSERTION_URL),
        /Token refresh failed \(network\)/,
      );
    });
  });

  describe("Session.fetch token refresh", () => {
    async function getLoadedSession({ expiresAt }) {
      const client = await buildClient();
      writeSession({ expiresAt });
      return await client.getSession();
    }

    it("should refresh token when within 60s of expiry", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "new-at",
        refresh_token: "new-rt",
        expires_in: 3600,
      });
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      const response = await session.fetch("https://pds.example.com/xrpc/foo");
      assert(response.ok);
      assert(globalThis.fetch.calls[0].url.includes("/token"));
      const stored = JSON.parse(
        localStorage.getItem("oauth_session:did:plc:test"),
      );
      assert.deepEqual(stored.accessToken, "new-at");
      assert.deepEqual(stored.refreshToken, "new-rt");
    });

    it("should log refresh start and success with token suffixes", async (t) => {
      t.mock.method(console, "info", () => {});
      localStorage.setItem("debug-auth", "true");
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "new-at",
        refresh_token: "refresh-token-abc123",
        expires_in: 3600,
      });
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      await session.fetch("https://pds.example.com/xrpc/foo");
      const entries = readAuthDebugLog().filter((entry) =>
        entry.event.startsWith("oauth-refresh-"),
      );
      assert.deepEqual(
        entries.map((entry) => [entry.event, entry.usedToken, entry.newToken]),
        [
          ["oauth-refresh-start", "rt", undefined],
          ["oauth-refresh-success", "rt", "abc123"],
        ],
      );
    });

    it("should pass a timeout signal to the refresh request", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "new-at",
        refresh_token: "new-rt",
        expires_in: 3600,
      });
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      await session.fetch("https://pds.example.com/xrpc/foo");
      const tokenCall = globalThis.fetch.calls.find((call) =>
        call.url.includes("/token"),
      );
      assert(tokenCall.options.signal instanceof AbortSignal);
      assert(!tokenCall.options.signal.aborted);
    });

    it("should not refresh when token has plenty of time left", async () => {
      const session = await getLoadedSession({
        expiresAt: Date.now() + 3600000,
      });
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      await session.fetch("https://pds.example.com/xrpc/foo");
      assert(
        !globalThis.fetch.calls.some((call) => call.url.includes("/token")),
      );
    });

    it("should deduplicate concurrent refresh requests", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "new-at",
        refresh_token: "new-rt",
        expires_in: 3600,
      });
      globalThis.fetch.__interceptJson(PDS_URL, {});
      await Promise.all([
        session.fetch("https://pds.example.com/xrpc/a"),
        session.fetch("https://pds.example.com/xrpc/b"),
        session.fetch("https://pds.example.com/xrpc/c"),
      ]);
      const tokenCalls = globalThis.fetch.calls.filter((call) =>
        call.url.includes("/token"),
      );
      assert.deepEqual(tokenCalls.length, 1);
    });

    describe("across tabs", () => {
      // Fake Web Locks API: runs callbacks one at a time, like an exclusive lock
      function installFakeLocks() {
        let tail = Promise.resolve();
        const requestedNames = [];
        Object.defineProperty(navigator, "locks", {
          configurable: true,
          value: {
            request(name, callback) {
              requestedNames.push(name);
              const result = tail.then(() => callback({ name }));
              tail = result.catch(() => {});
              return result;
            },
          },
        });
        return requestedNames;
      }

      // Each client keeps its own Session, like a separate tab
      async function loadTabSessions(count, { expiresAt }) {
        writeSession({ expiresAt });
        const sessions = [];
        for (let i = 0; i < count; i++) {
          const client = await buildClient();
          sessions.push(await client.getSession());
        }
        return sessions;
      }

      function interceptRotatingTokenEndpoint() {
        const usedRefreshTokens = [];
        globalThis.fetch.__intercept(TOKEN_URL, async (url, options) => {
          usedRefreshTokens.push(
            new URLSearchParams(options.body).get("refresh_token"),
          );
          return mockResponse({
            body: {
              access_token: "new-at",
              refresh_token: "new-rt",
              expires_in: 3600,
            },
          });
        });
        return usedRefreshTokens;
      }

      function authHeadersFor(path) {
        return globalThis.fetch.calls
          .filter((call) => call.url.includes(path))
          .map((call) => call.options.headers.Authorization);
      }

      afterEach(() => {
        delete navigator.locks;
      });

      it("should use tokens another tab already refreshed instead of refreshing again", async () => {
        const [session] = await loadTabSessions(1, {
          expiresAt: Date.now() + 30000,
        });
        writeSession({
          accessToken: "other-tab-at",
          refreshToken: "other-tab-rt",
          expiresAt: Date.now() + 3600000,
        });
        const usedRefreshTokens = interceptRotatingTokenEndpoint();
        globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
        await session.fetch("https://pds.example.com/xrpc/foo");
        assert.deepEqual(usedRefreshTokens, []);
        assert.deepEqual(authHeadersFor("/xrpc/foo"), ["DPoP other-tab-at"]);
      });

      it("should spend the refresh token only once when tabs refresh concurrently", async () => {
        installFakeLocks();
        const sessions = await loadTabSessions(3, {
          expiresAt: Date.now() + 30000,
        });
        const usedRefreshTokens = interceptRotatingTokenEndpoint();
        globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
        await Promise.all(
          sessions.map((session, i) =>
            session.fetch(`https://pds.example.com/xrpc/tab${i}`),
          ),
        );
        assert.deepEqual(usedRefreshTokens, ["rt"]);
        assert.deepEqual(
          sessions.map((_, i) => authHeadersFor(`/xrpc/tab${i}`)[0]),
          ["DPoP new-at", "DPoP new-at", "DPoP new-at"],
        );
      });

      it("should hold a per-account lock while refreshing", async () => {
        const requestedNames = installFakeLocks();
        const [session] = await loadTabSessions(1, {
          expiresAt: Date.now() + 30000,
        });
        interceptRotatingTokenEndpoint();
        globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
        await session.fetch("https://pds.example.com/xrpc/foo");
        assert.deepEqual(requestedNames, ["oauth-refresh:did:plc:test"]);
      });
    });

    it("should throw TokenRefreshError on non-500 refresh failure", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__intercept(TOKEN_URL, async () =>
        mockResponse({ ok: false, status: 400, text: "invalid_grant" }),
      );
      globalThis.fetch.__interceptJson(PDS_URL, {});
      let threw = null;
      try {
        await session.fetch("https://pds.example.com/xrpc/foo");
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof TokenRefreshError);
    });

    it("should retry refresh once on 500 error", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      let refreshCount = 0;
      globalThis.fetch.__intercept(TOKEN_URL, async () => {
        refreshCount++;
        if (refreshCount === 1) {
          return mockResponse({
            ok: false,
            status: 500,
            text: "server error",
          });
        }
        return mockResponse({
          body: {
            access_token: "new-at",
            refresh_token: "new-rt",
            expires_in: 3600,
          },
        });
      });
      globalThis.fetch.__interceptJson(PDS_URL, {});
      await session.fetch("https://pds.example.com/xrpc/foo");
      assert.deepEqual(refreshCount, 2);
    });

    it("should not throw TokenRefreshError when network errors exhaust retries", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__intercept(TOKEN_URL, async () => {
        throw new TypeError("network down");
      });
      globalThis.fetch.__interceptJson(PDS_URL, {});
      let threw = null;
      try {
        await session.fetch("https://pds.example.com/xrpc/foo");
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(!(threw instanceof TokenRefreshError));
      assert(threw.message.includes("network"));
      // 3 attempts total: initial + 2 retries
      const tokenCalls = globalThis.fetch.calls.filter((call) =>
        call.url.includes("/token"),
      );
      assert.deepEqual(tokenCalls.length, 3);
    });

    it("should not throw TokenRefreshError when 5xx exhausts retries", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__intercept(TOKEN_URL, async () =>
        mockResponse({ ok: false, status: 503, text: "unavailable" }),
      );
      globalThis.fetch.__interceptJson(PDS_URL, {});
      let threw = null;
      try {
        await session.fetch("https://pds.example.com/xrpc/foo");
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert(!(threw instanceof TokenRefreshError));
      assert(threw.message.includes("server"));
    });

    it("should not adopt tokens another tab stored when refresh fails with invalid_grant", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__intercept(TOKEN_URL, async () => {
        const stored = JSON.parse(
          localStorage.getItem("oauth_session:did:plc:test"),
        );
        localStorage.setItem(
          "oauth_session:did:plc:test",
          JSON.stringify({
            ...stored,
            accessToken: "rotated-at",
            refreshToken: "rotated-rt",
            expiresAt: Date.now() + 3600000,
          }),
        );
        return mockResponse({
          ok: false,
          status: 400,
          body: { error: "invalid_grant" },
        });
      });
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      let threw = null;
      try {
        await session.fetch("https://pds.example.com/xrpc/foo");
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof TokenRefreshError);
      assert.deepEqual(
        globalThis.fetch.calls.filter((call) => call.url.includes("/xrpc/foo")),
        [],
      );
    });

    it("should throw TokenRefreshError on invalid_grant returned after a DPoP nonce retry", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      let refreshCount = 0;
      globalThis.fetch.__intercept(TOKEN_URL, async () => {
        refreshCount++;
        if (refreshCount === 1) {
          return mockResponse({
            ok: false,
            status: 400,
            body: { error: "use_dpop_nonce" },
            headers: { "DPoP-Nonce": "fresh-nonce" },
          });
        }
        return mockResponse({
          ok: false,
          status: 400,
          body: { error: "invalid_grant" },
        });
      });
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      let threw = null;
      try {
        await session.fetch("https://pds.example.com/xrpc/foo");
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof TokenRefreshError);
      assert.deepEqual(refreshCount, 2);
    });

    it("should throw TokenRefreshError on invalid_grant", async () => {
      const session = await getLoadedSession({ expiresAt: Date.now() + 30000 });
      globalThis.fetch.__intercept(TOKEN_URL, async () =>
        mockResponse({
          ok: false,
          status: 400,
          body: { error: "invalid_grant" },
        }),
      );
      globalThis.fetch.__interceptJson(PDS_URL, {});
      let threw = null;
      try {
        await session.fetch("https://pds.example.com/xrpc/foo");
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof TokenRefreshError);
    });
  });

  describe("DPoP nonce retry", () => {
    async function getLoadedSession() {
      const client = await buildClient();
      writeSession();
      return await client.getSession();
    }

    it("should retry once when response is 401 with use_dpop_nonce", async () => {
      const session = await getLoadedSession();
      let callCount = 0;
      globalThis.fetch.__intercept(PDS_URL, async () => {
        callCount++;
        if (callCount === 1) {
          return mockResponse({
            ok: false,
            status: 401,
            body: { error: "use_dpop_nonce" },
            headers: { "DPoP-Nonce": "fresh-nonce" },
          });
        }
        return mockResponse({ body: { ok: true } });
      });
      const response = await session.fetch("https://pds.example.com/xrpc/foo");
      assert.deepEqual(globalThis.fetch.calls.length, 2);
      assert(response.ok);
    });

    it("should attach the error body to the response after a nonce retry", async () => {
      const session = await getLoadedSession();
      let callCount = 0;
      globalThis.fetch.__intercept(PDS_URL, async () => {
        callCount++;
        if (callCount === 1) {
          return mockResponse({
            ok: false,
            status: 401,
            body: { error: "use_dpop_nonce" },
            headers: { "DPoP-Nonce": "fresh-nonce" },
          });
        }
        return mockResponse({
          ok: false,
          status: 401,
          body: { error: "use_dpop_nonce" },
        });
      });
      const response = await session.fetch("https://pds.example.com/xrpc/foo");
      assert.deepEqual(globalThis.fetch.calls.length, 2);
      assert.deepEqual(response.data, { error: "use_dpop_nonce" });
    });

    it("should not retry when 401 without use_dpop_nonce error", async () => {
      const session = await getLoadedSession();
      globalThis.fetch.__intercept(PDS_URL, async () =>
        mockResponse({
          ok: false,
          status: 401,
          body: { error: "invalid_token" },
        }),
      );
      const response = await session.fetch("https://pds.example.com/xrpc/foo");
      assert.deepEqual(globalThis.fetch.calls.length, 1);
      assert(!response.ok);
    });

    describe("invalid proof", () => {
      const REPLAYED_RESPONSE = {
        ok: false,
        status: 401,
        body: { error: "invalid_dpop_proof", message: "DPoP proof replayed" },
      };

      function decodeJti(proof) {
        const payload = JSON.parse(
          atob(proof.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
        );
        return payload.jti;
      }

      it("should retry a GET once with a freshly signed proof", async () => {
        const session = await getLoadedSession();
        let callCount = 0;
        globalThis.fetch.__intercept(PDS_URL, async () => {
          callCount++;
          if (callCount === 1) return mockResponse(REPLAYED_RESPONSE);
          return mockResponse({ body: { ok: true } });
        });
        const response = await session.fetch(
          "https://pds.example.com/xrpc/foo",
        );
        assert(response.ok);
        assert.deepEqual(globalThis.fetch.calls.length, 2);
        const [firstJti, secondJti] = globalThis.fetch.calls.map((call) =>
          decodeJti(call.options.headers.DPoP),
        );
        assert.notDeepEqual(firstJti, secondJti);
      });

      it("should retry a GET only once", async () => {
        const session = await getLoadedSession();
        globalThis.fetch.__intercept(PDS_URL, async () =>
          mockResponse(REPLAYED_RESPONSE),
        );
        const response = await session.fetch(
          "https://pds.example.com/xrpc/foo",
        );
        assert(!response.ok);
        assert.deepEqual(globalThis.fetch.calls.length, 2);
      });

      it("should retry a GET whose proof failed the iat check", async () => {
        const session = await getLoadedSession();
        let callCount = 0;
        globalThis.fetch.__intercept(PDS_URL, async () => {
          callCount++;
          if (callCount === 1) {
            return mockResponse({
              ok: false,
              status: 401,
              body: {
                error: "invalid_dpop_proof",
                message:
                  'Failed to verify DPoP proof: "iat" claim timestamp check failed (too far in the past)',
              },
            });
          }
          return mockResponse({ body: { ok: true } });
        });
        const response = await session.fetch(
          "https://pds.example.com/xrpc/foo",
        );
        assert(response.ok);
        assert.deepEqual(globalThis.fetch.calls.length, 2);
      });

      it("should not retry a POST", async () => {
        const session = await getLoadedSession();
        globalThis.fetch.__intercept(PDS_URL, async () =>
          mockResponse(REPLAYED_RESPONSE),
        );
        const response = await session.fetch(
          "https://pds.example.com/xrpc/foo",
          { method: "POST" },
        );
        assert(!response.ok);
        assert.deepEqual(globalThis.fetch.calls.length, 1);
      });
    });

    it("should send the nonce from an earlier page load's response", async () => {
      const firstSession = await getLoadedSession();
      globalThis.fetch.__intercept(PDS_URL, async () =>
        mockResponse({
          body: { ok: true },
          headers: { "DPoP-Nonce": "saved-nonce" },
        }),
      );
      await firstSession.fetch("https://pds.example.com/xrpc/foo");

      const reloadedSession = await getLoadedSession();
      await reloadedSession.fetch("https://pds.example.com/xrpc/foo");
      const proof = globalThis.fetch.calls.at(-1).options.headers.DPoP;
      const payload = JSON.parse(
        atob(proof.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      );
      assert.deepEqual(payload.nonce, "saved-nonce");
      assert.deepEqual(globalThis.fetch.calls.length, 2);
    });

    it("should attach DPoP proof header to outgoing fetch", async () => {
      const session = await getLoadedSession();
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      await session.fetch("https://pds.example.com/xrpc/foo");
      const receivedHeaders = globalThis.fetch.calls[0].options.headers;
      assert(receivedHeaders.DPoP);
      assert.deepEqual(receivedHeaders.Authorization, "DPoP at");
      // DPoP proof is a JWT: header.payload.signature
      assert.deepEqual(receivedHeaders.DPoP.split(".").length, 3);
    });
  });

  describe("OauthClient.getAuthorizationUrl", () => {
    it("should throw HandleNotFoundError when handle does not resolve", async () => {
      const client = await buildClient();
      globalThis.fetch.__interceptJson(/resolveHandle/, { did: null });
      globalThis.fetch.__interceptJson("https://", {});
      let threw = null;
      try {
        await client.getAuthorizationUrl("unknown.bsky.social");
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof HandleNotFoundError);
    });

    const AUTH_SERVER_URL = "https://auth.example.com";
    const PAR_URL = "https://auth.example.com/par";
    const AUTHORIZE_URL = "https://auth.example.com/authorize";
    const REQUEST_URI = "urn:ietf:params:oauth:request_uri:abc123";

    function mockAuthorizationFlow({
      handle = "user.bsky.social",
      did = "did:plc:test",
      serviceEndpoint = "https://pds.example.com",
      authorizationServers = [AUTH_SERVER_URL],
      authorizationEndpoint = AUTHORIZE_URL,
      issuer = AUTH_SERVER_URL,
      tokenEndpoint = TOKEN_URL,
      alsoKnownAs = ["at://" + handle],
    } = {}) {
      const authServerMetadata = {
        issuer,
        authorization_endpoint: authorizationEndpoint,
        pushed_authorization_request_endpoint: PAR_URL,
        token_endpoint: tokenEndpoint,
      };
      globalThis.fetch.__interceptJson(/resolveHandle/, { did });
      globalThis.fetch.__interceptJson(/plc\.directory/, {
        alsoKnownAs,
        service: [{ id: "#atproto_pds", serviceEndpoint }],
      });
      // These two are fetched with a URL object, so they need regex matchers.
      globalThis.fetch.__interceptJson(/oauth-protected-resource/, {
        authorization_servers: authorizationServers,
      });
      globalThis.fetch.__interceptJson(
        /oauth-authorization-server/,
        authServerMetadata,
      );
      globalThis.fetch.__interceptJson(PAR_URL, {
        request_uri: REQUEST_URI,
        expires_in: 300,
      });
      return { handle, did, serviceEndpoint, authServerMetadata };
    }

    function readInFlightEntry() {
      const keys = [];
      for (let i = 0; i < globalThis.localStorage.length; i++) {
        const key = globalThis.localStorage.key(i);
        if (key.startsWith("oauth_in_flight_")) keys.push(key);
      }
      assert.deepEqual(keys.length, 1);
      return {
        requestId: keys[0].slice("oauth_in_flight_".length),
        data: JSON.parse(globalThis.localStorage.getItem(keys[0])),
      };
    }

    function readParParams() {
      const parCall = globalThis.fetch.calls.find(
        (call) => String(call.url) === PAR_URL,
      );
      assert(parCall !== undefined);
      return new URLSearchParams(parCall.options.body);
    }

    async function sha256Base64Url(value) {
      const digest = await globalThis.crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(value),
      );
      return btoa(String.fromCharCode(...new Uint8Array(digest)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=/g, "");
    }

    it("should return the authorization endpoint with client_id and the PAR request_uri", async () => {
      const client = await buildClient();
      mockAuthorizationFlow();

      const authUrl = new URL(
        await client.getAuthorizationUrl("user.bsky.social"),
      );

      assert.deepEqual(authUrl.origin + authUrl.pathname, AUTHORIZE_URL);
      assert.deepEqual(
        authUrl.searchParams.get("client_id"),
        "https://app.example.com/client-metadata.json",
      );
      assert.deepEqual(authUrl.searchParams.get("request_uri"), REQUEST_URI);
    });

    it("should store in-flight data for the resolved identity and PDS", async () => {
      const client = await buildClient();
      mockAuthorizationFlow();

      await client.getAuthorizationUrl("user.bsky.social");

      const { requestId, data } = readInFlightEntry();
      assert(requestId.length > 0);
      assert.deepEqual(data.did, "did:plc:test");
      assert.deepEqual(data.handle, "user.bsky.social");
      assert.deepEqual(data.serviceEndpoint, "https://pds.example.com");
      assert.deepEqual(data.authServerUrl, AUTH_SERVER_URL);
      assert.deepEqual(data.authServerMetadata.token_endpoint, TOKEN_URL);
      assert.deepEqual(data.redirectUri, "https://app.example.com/callback");
      assert(typeof data.codeVerifier === "string");
      assert(data.codeVerifier.length > 0);
    });

    it("should carry the in-flight PDS endpoint through to the created session", async () => {
      const client = await buildClient();
      mockAuthorizationFlow();
      await client.getAuthorizationUrl("user.bsky.social");
      const { requestId } = readInFlightEntry();
      globalThis.fetch.__interceptJson(TOKEN_URL, {
        access_token: "at",
        refresh_token: "rt",
        expires_in: 3600,
        sub: "did:plc:test",
        scope: "atproto",
      });

      const session = await client.handleCallback({
        code: "code",
        state: encodeURIComponent(JSON.stringify({ requestId })),
        iss: AUTH_SERVER_URL,
      });

      assert.deepEqual(session.serviceEndpoint, "https://pds.example.com");
      assert.deepEqual(
        client.listAccounts()[0].pdsUrl,
        "https://pds.example.com",
      );
    });

    describe("assertion endpoint in confidential mode", () => {
      const CURRENT_URL = "https://current.example/oauth/assertion";

      function assertionFetches() {
        return globalThis.fetch.calls
          .map((call) => String(call.url))
          .filter((url) => url.endsWith("/oauth/assertion"));
      }

      // After mockAuthorizationFlow: its regex routes must see the URL-object
      // metadata fetches before these string-prefix routes do
      function mockAssertionsAndToken() {
        globalThis.fetch.__interceptJson(CURRENT_URL, {
          assertion: `from ${CURRENT_URL}`,
        });
        globalThis.fetch.__interceptJson(TOKEN_URL, {
          access_token: "at",
          refresh_token: "rt",
          expires_in: 3600,
          sub: "did:plc:test",
          scope: "atproto",
        });
      }

      it("signs PAR and the token exchange with the current endpoint and records it on the session", async () => {
        const client = await buildClient({ assertionUrl: CURRENT_URL });
        mockAuthorizationFlow();
        mockAssertionsAndToken();
        await client.getAuthorizationUrl("user.bsky.social");
        const { requestId } = readInFlightEntry();

        await client.handleCallback({
          code: "code",
          state: encodeURIComponent(JSON.stringify({ requestId })),
          iss: AUTH_SERVER_URL,
        });

        assert.deepEqual(assertionFetches(), [CURRENT_URL, CURRENT_URL]);
        assert.deepEqual(
          readParParams().get("client_assertion"),
          `from ${CURRENT_URL}`,
        );
        const stored = JSON.parse(
          localStorage.getItem("oauth_session:did:plc:test"),
        );
        assert.deepEqual(stored.assertionUrl, CURRENT_URL);
      });
    });

    it("should send a PKCE challenge derived from the stored code verifier", async () => {
      const client = await buildClient();
      mockAuthorizationFlow();

      await client.getAuthorizationUrl("user.bsky.social");

      const { data } = readInFlightEntry();
      const parParams = readParParams();
      assert.deepEqual(parParams.get("code_challenge_method"), "S256");
      assert.deepEqual(
        parParams.get("code_challenge"),
        await sha256Base64Url(data.codeVerifier),
      );
      assert.notDeepEqual(parParams.get("code_challenge"), data.codeVerifier);
    });

    it("should send PAR params matching the client and requested handle", async () => {
      const client = await buildClient();
      mockAuthorizationFlow();

      await client.getAuthorizationUrl("user.bsky.social");

      const { requestId } = readInFlightEntry();
      const parParams = readParParams();
      assert.deepEqual(
        parParams.get("client_id"),
        "https://app.example.com/client-metadata.json",
      );
      assert.deepEqual(parParams.get("response_type"), "code");
      assert.deepEqual(parParams.get("response_mode"), "query");
      assert.deepEqual(
        parParams.get("redirect_uri"),
        "https://app.example.com/callback",
      );
      assert.deepEqual(parParams.get("scope"), "atproto");
      assert.deepEqual(parParams.get("login_hint"), "user.bsky.social");
      assert.deepEqual(JSON.parse(decodeURIComponent(parParams.get("state"))), {
        requestId,
      });
    });

    it("should pass through a custom scope and merge caller state into the state param", async () => {
      const client = await buildClient();
      mockAuthorizationFlow();

      await client.getAuthorizationUrl("user.bsky.social", {
        scope: "atproto transition:generic",
        state: { addAccount: true },
      });

      const { requestId } = readInFlightEntry();
      const parParams = readParParams();
      assert.deepEqual(parParams.get("scope"), "atproto transition:generic");
      assert.deepEqual(JSON.parse(decodeURIComponent(parParams.get("state"))), {
        requestId,
        addAccount: true,
      });
    });

    it("should throw when the PDS does not advertise exactly one authorization server", async () => {
      for (const authorizationServers of [
        [],
        [AUTH_SERVER_URL, "https://other.example.com"],
        null,
      ]) {
        globalThis.fetch = new MockFetch();
        const client = await buildClient();
        mockAuthorizationFlow({ authorizationServers });
        let threw = null;
        try {
          await client.getAuthorizationUrl("user.bsky.social");
        } catch (error) {
          threw = error;
        }
        assert.deepEqual(
          threw?.message,
          "Expected exactly one authorization server",
        );
      }
    });

    it("should throw InvalidAuthUrlError when the authorization endpoint is unparseable", async () => {
      const client = await buildClient();
      mockAuthorizationFlow({ authorizationEndpoint: "not a url" });
      let threw = null;
      try {
        await client.getAuthorizationUrl("user.bsky.social");
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof InvalidAuthUrlError);
    });

    it("should throw InvalidAuthUrlError when the authorization endpoint is not HTTPS", async () => {
      const client = await buildClient();
      mockAuthorizationFlow({
        authorizationEndpoint: "http://auth.example.com/authorize",
      });
      let threw = null;
      try {
        await client.getAuthorizationUrl("user.bsky.social");
      } catch (error) {
        threw = error;
      }
      assert(threw instanceof InvalidAuthUrlError);
    });

    async function getAuthorizationUrlError(client, handle) {
      try {
        await client.getAuthorizationUrl(handle);
      } catch (error) {
        return error;
      }
      return null;
    }

    for (const [label, overrides] of [
      [
        "the issuer differs from the authorization server",
        {
          issuer: "https://other.example.com",
        },
      ],
      [
        "the token endpoint is not HTTPS",
        {
          tokenEndpoint: "http://auth.example.com/token",
        },
      ],
      [
        "the authorization server URL is not HTTPS",
        {
          authorizationServers: ["http://auth.example.com"],
          issuer: "http://auth.example.com",
        },
      ],
    ]) {
      it(`should throw InvalidAuthUrlError and skip PAR when ${label}`, async () => {
        const client = await buildClient();
        mockAuthorizationFlow(overrides);
        const threw = await getAuthorizationUrlError(
          client,
          "user.bsky.social",
        );
        assert(threw instanceof InvalidAuthUrlError);
        assert(
          !globalThis.fetch.calls.some((call) => String(call.url) === PAR_URL),
        );
      });
    }

    it("should resolve the identity from the DID document rather than slingshot", async () => {
      const client = await buildClient();
      globalThis.fetch.__interceptJson(/slingshot/, {
        did: "did:plc:attacker",
        handle: "user.bsky.social",
        pds: "https://evil.example.com",
      });
      mockAuthorizationFlow();
      await client.getAuthorizationUrl("user.bsky.social");
      const { data } = readInFlightEntry();
      assert.deepEqual(data.did, "did:plc:test");
      assert.deepEqual(data.serviceEndpoint, "https://pds.example.com");
      assert(
        !globalThis.fetch.calls.some((call) =>
          String(call.url).includes("slingshot"),
        ),
      );
    });

    it("should reject a DID document that doesn't claim the handle", async () => {
      const client = await buildClient();
      mockAuthorizationFlow({ alsoKnownAs: ["at://someone-else.example.com"] });
      const threw = await getAuthorizationUrlError(client, "user.bsky.social");
      assert(threw !== null);
      assert(
        !globalThis.fetch.calls.some((call) => String(call.url) === PAR_URL),
      );
    });

    it("should match the DID document's handle case-insensitively", async () => {
      const client = await buildClient();
      mockAuthorizationFlow();
      await client.getAuthorizationUrl("User.Bsky.Social");
      assert.deepEqual(readInFlightEntry().data.did, "did:plc:test");
    });
  });

  async function runCallback(
    client,
    {
      requestId,
      sub,
      handle = "user.bsky.social",
      serviceEndpoint = "https://pds.example.com",
      authServerUrl = "https://auth.example.com",
      tokenUrl = `https://auth.example.com/token/${requestId}`,
      accessToken = "at-" + sub,
      refreshToken = "rt-" + sub,
      expiresIn = 3600,
      createdAt = Date.now(),
      requestedScope = "atproto",
    } = {},
  ) {
    const inFlightData = {
      codeVerifier: "verifier-" + requestId,
      did: sub,
      handle,
      serviceEndpoint,
      authServerUrl,
      authServerMetadata: { token_endpoint: tokenUrl },
      redirectUri: "https://app.example.com/callback",
      assertionUrl: null,
      requestedScope,
      createdAt,
    };
    localStorage.setItem(
      `oauth_in_flight_${requestId}`,
      JSON.stringify(inFlightData),
    );
    globalThis.fetch.__interceptJson(tokenUrl, {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: expiresIn,
      sub,
      scope: "atproto",
    });
    const state = encodeURIComponent(JSON.stringify({ requestId }));
    return await client.handleCallback({
      code: "code-" + requestId,
      state,
      iss: authServerUrl,
    });
  }

  describe("multi-account storage and indexing", () => {
    it("records the requested scope on the session and the account", async () => {
      const client = await buildClient();
      await runCallback(client, {
        requestId: "r1",
        sub: "did:plc:alice",
        requestedScope: "atproto rpc:a",
      });
      const session = await client.getSession("did:plc:alice");
      assert.equal(session.requestedScope, "atproto rpc:a");
      assert.equal(client.listAccounts()[0].requestedScope, "atproto rpc:a");
    });

    it("two callbacks for different subs produce two retrievable sessions", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      const alice = await client.getSession("did:plc:alice");
      const bob = await client.getSession("did:plc:bob");
      assert(alice !== null);
      assert(bob !== null);
      assert.deepEqual(alice.did, "did:plc:alice");
      assert.deepEqual(bob.did, "did:plc:bob");
      const accounts = client.listAccounts();
      assert.deepEqual(accounts.length, 2);
    });

    it("callback for known did updates the index entry rather than duplicating", async () => {
      const client = await buildClient();
      await runCallback(client, {
        requestId: "r1",
        sub: "did:plc:alice",
        handle: "alice.old",
        serviceEndpoint: "https://pds-old.example.com",
      });
      await runCallback(client, {
        requestId: "r2",
        sub: "did:plc:alice",
        handle: "alice.new",
        serviceEndpoint: "https://pds-new.example.com",
      });
      const accounts = client.listAccounts();
      assert.deepEqual(accounts.length, 1);
      assert.deepEqual(accounts[0].handle, "alice.new");
      assert.deepEqual(accounts[0].pdsUrl, "https://pds-new.example.com");
    });

    it("callback for known did overwrites the stored session blob", async () => {
      const client = await buildClient();
      await runCallback(client, {
        requestId: "r1",
        sub: "did:plc:alice",
        accessToken: "old-at",
      });
      await runCallback(client, {
        requestId: "r2",
        sub: "did:plc:alice",
        accessToken: "new-at",
      });
      const stored = JSON.parse(
        localStorage.getItem("oauth_session:did:plc:alice"),
      );
      assert.deepEqual(stored.accessToken, "new-at");
    });

    it("index order is preserved when re-authing an existing did", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      await runCallback(client, {
        requestId: "r3",
        sub: "did:plc:alice",
        handle: "alice.updated",
      });
      const accounts = client.listAccounts();
      assert.deepEqual(accounts.length, 2);
      assert.deepEqual(accounts[0].did, "did:plc:alice");
      assert.deepEqual(accounts[0].handle, "alice.updated");
      assert.deepEqual(accounts[1].did, "did:plc:bob");
    });

    it("listAccounts returns empty array when no accounts stored", async () => {
      const client = await buildClient();
      assert.deepEqual(client.listAccounts(), []);
    });

    it("listAccounts entries include handle and pdsUrl from in-flight data", async () => {
      const client = await buildClient();
      await runCallback(client, {
        requestId: "r1",
        sub: "did:plc:alice",
        handle: "alice.bsky.social",
        serviceEndpoint: "https://pds.example.com",
      });
      const accounts = client.listAccounts();
      assert.deepEqual(accounts[0].did, "did:plc:alice");
      assert.deepEqual(accounts[0].handle, "alice.bsky.social");
      assert.deepEqual(accounts[0].pdsUrl, "https://pds.example.com");
    });
  });

  describe("current account pointer", () => {
    it("getSession() returns most recent login; switchToAccount changes it", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      const current = await client.getSession();
      assert.deepEqual(current.did, "did:plc:bob");
      client.switchToAccount("did:plc:alice");
      const afterSwitch = await client.getSession();
      assert.deepEqual(afterSwitch.did, "did:plc:alice");
    });

    it("getSession() returns null when no current did set", async () => {
      const client = await buildClient();
      assert.deepEqual(await client.getSession(), null);
    });

    it("getSession(unknownDid) returns null", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      assert.deepEqual(await client.getSession("did:plc:bob"), null);
    });

    it("switchToAccount(unknownDid) throws and does not change current", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      let threw = null;
      try {
        client.switchToAccount("did:plc:nobody");
      } catch (error) {
        threw = error;
      }
      assert(threw !== null);
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:alice",
      );
    });

    it("switchToAccount(currentDid) is a no-op", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      client.switchToAccount("did:plc:alice");
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:alice",
      );
    });
  });

  describe("multi-account removeAccount", () => {
    it("removeAccount(nonCurrent) removes that account and leaves current intact", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      // current is bob
      await client.removeAccount("did:plc:alice");
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:alice"),
        null,
      );
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:bob",
      );
      assert(localStorage.getItem("oauth_session:did:plc:bob") !== null);
      assert.deepEqual(client.listAccounts().length, 1);
      assert.deepEqual(client.listAccounts()[0].did, "did:plc:bob");
    });

    it("removeAccount(current) with others present rolls current to first remaining", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      // current is bob
      await client.removeAccount("did:plc:bob");
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:alice",
      );
      assert.deepEqual(localStorage.getItem("oauth_session:did:plc:bob"), null);
    });

    it("removeAccount() no-arg with current set behaves like removeAccount(current)", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      await client.removeAccount();
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:alice",
      );
    });

    it("removeAccount of last account clears the current did key", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await client.removeAccount("did:plc:alice");
      assert.deepEqual(localStorage.getItem("oauth_current_did"), null);
      assert.deepEqual(localStorage.getItem("oauth_accounts"), null);
    });

    it("removeAccount(unknownDid) is a no-op", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await client.removeAccount("did:plc:nobody");
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:alice",
      );
      assert(localStorage.getItem("oauth_session:did:plc:alice") !== null);
    });

    it("removeAccount() with no current set is a no-op", async () => {
      const client = await buildClient();
      await client.removeAccount();
      assert.deepEqual(localStorage.getItem("oauth_current_did"), null);
    });
  });

  describe("soft logout (revoke)", () => {
    it("revoke removes the session blob but keeps the account entry and current did", async () => {
      const client = await buildClient();
      await runCallback(client, {
        requestId: "r1",
        sub: "did:plc:alice",
        handle: "alice.bsky.social",
      });
      await client.revoke("did:plc:alice");
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:alice"),
        null,
      );
      const accounts = client.listAccounts();
      assert.deepEqual(accounts.length, 1);
      assert.deepEqual(accounts[0].did, "did:plc:alice");
      assert.deepEqual(accounts[0].handle, "alice.bsky.social");
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:alice",
      );
    });

    it("revoke() no-arg targets the current did", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      // current is bob
      await client.revoke();
      assert.deepEqual(localStorage.getItem("oauth_session:did:plc:bob"), null);
      assert(localStorage.getItem("oauth_session:did:plc:alice") !== null);
      assert.deepEqual(client.listAccounts().length, 2);
    });

    it("revoke with no current did is a no-op", async () => {
      const client = await buildClient();
      await client.revoke();
      assert.deepEqual(localStorage.getItem("oauth_current_did"), null);
      assert.deepEqual(localStorage.getItem("oauth_accounts"), null);
    });

    it("revoke evicts the cached session so getSession returns null", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      assert((await client.getSession("did:plc:alice")) !== null);
      await client.revoke("did:plc:alice");
      assert.deepEqual(await client.getSession("did:plc:alice"), null);
    });

    it("listAccounts marks accounts without a session blob as needsReauth", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      await client.revoke("did:plc:alice");
      const accounts = client.listAccounts();
      const alice = accounts.find((entry) => entry.did === "did:plc:alice");
      const bob = accounts.find((entry) => entry.did === "did:plc:bob");
      assert.deepEqual(alice.needsReauth, true);
      assert.deepEqual(bob.needsReauth, false);
    });

    it("listAccounts exposes the stored scope per account", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      writeSession({ did: "did:plc:carol", scope: "atproto rpc:custom" });
      const accounts = client.listAccounts();
      const alice = accounts.find((entry) => entry.did === "did:plc:alice");
      const carol = accounts.find((entry) => entry.did === "did:plc:carol");
      assert.deepEqual(alice.scope, "atproto");
      assert.deepEqual(carol.scope, "atproto rpc:custom");
    });

    it("handleCallback after revoke restores the session and clears needsReauth", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await client.revoke("did:plc:alice");
      await runCallback(client, { requestId: "r2", sub: "did:plc:alice" });
      assert(localStorage.getItem("oauth_session:did:plc:alice") !== null);
      assert.deepEqual(
        localStorage.getItem("oauth_current_did"),
        "did:plc:alice",
      );
      const accounts = client.listAccounts();
      assert.deepEqual(accounts.length, 1);
      assert.deepEqual(accounts[0].needsReauth, false);
      assert((await client.getSession("did:plc:alice")) !== null);
    });
  });

  describe("multi-account session refresh", () => {
    it("refresh on a non-current account writes to the correct keyed slot", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      // bob is current; refresh alice manually
      const alice = await client.getSession("did:plc:alice");
      // Force expiry (persisted, since refresh re-reads storage)
      alice.sessionData.expiresAt = Date.now() + 30000;
      alice.save();
      // Reset MockFetch so the new intercept isn't shadowed by the initial
      // exchange route registered during runCallback.
      globalThis.fetch = new MockFetch();
      globalThis.fetch.__interceptJson(
        alice.sessionData.authServerMetadata.token_endpoint,
        {
          access_token: "alice-new-at",
          refresh_token: "alice-new-rt",
          expires_in: 3600,
        },
      );
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      await alice.fetch("https://pds.example.com/xrpc/foo");
      const aliceStored = JSON.parse(
        localStorage.getItem("oauth_session:did:plc:alice"),
      );
      assert.deepEqual(aliceStored.accessToken, "alice-new-at");
      const bobStored = JSON.parse(
        localStorage.getItem("oauth_session:did:plc:bob"),
      );
      assert.deepEqual(bobStored.accessToken, "at-did:plc:bob");
    });
  });

  describe("multi-account in-flight cleanup", () => {
    it("completing one callback preserves another concurrent in-flight blob", async () => {
      const client = await buildClient();
      // Pre-seed a concurrent in-flight blob for another flow
      localStorage.setItem(
        "oauth_in_flight_concurrent",
        JSON.stringify({
          codeVerifier: "v",
          did: "did:plc:other",
          handle: "other",
          serviceEndpoint: "https://pds.example.com",
          authServerUrl: "https://auth.example.com",
          authServerMetadata: { token_endpoint: TOKEN_URL },
          redirectUri: "https://app.example.com/callback",
          createdAt: Date.now(),
        }),
      );
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      assert.deepEqual(localStorage.getItem("oauth_in_flight_r1"), null);
      assert(localStorage.getItem("oauth_in_flight_concurrent") !== null);
    });

    it("callback removes stale in-flight entries older than 10 minutes", async () => {
      const client = await buildClient();
      localStorage.setItem(
        "oauth_in_flight_old",
        JSON.stringify({
          codeVerifier: "v",
          createdAt: Date.now() - 11 * 60 * 1000,
        }),
      );
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      assert.deepEqual(localStorage.getItem("oauth_in_flight_old"), null);
    });

    it("callback removes multiple stale in-flight entries in one pass", async () => {
      const client = await buildClient();
      const staleAt = Date.now() - 11 * 60 * 1000;
      for (const suffix of ["a", "b", "c", "d"]) {
        localStorage.setItem(
          `oauth_in_flight_old_${suffix}`,
          JSON.stringify({ codeVerifier: "v", createdAt: staleAt }),
        );
      }
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      for (const suffix of ["a", "b", "c", "d"]) {
        assert.deepEqual(
          localStorage.getItem(`oauth_in_flight_old_${suffix}`),
          null,
        );
      }
    });

    it("callback preserves fresh in-flight entries for unrelated flows", async () => {
      const client = await buildClient();
      localStorage.setItem(
        "oauth_in_flight_fresh",
        JSON.stringify({
          codeVerifier: "v",
          createdAt: Date.now() - 60 * 1000,
        }),
      );
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      assert(localStorage.getItem("oauth_in_flight_fresh") !== null);
    });

    it("callback succeeds with no stale entries present", async () => {
      const client = await buildClient();
      const session = await runCallback(client, {
        requestId: "r1",
        sub: "did:plc:alice",
      });
      assert(session !== null);
    });
  });

  describe("DPoP sanity across accounts", () => {
    it("two accounts share the same DPoP public key", async () => {
      const client = await buildClient();
      await runCallback(client, { requestId: "r1", sub: "did:plc:alice" });
      await runCallback(client, { requestId: "r2", sub: "did:plc:bob" });
      globalThis.fetch.__interceptJson(PDS_URL, { ok: true });
      const alice = await client.getSession("did:plc:alice");
      await alice.fetch("https://pds.example.com/xrpc/foo");
      const aliceProof = globalThis.fetch.calls.at(-1).options.headers.DPoP;
      const bob = await client.getSession("did:plc:bob");
      await bob.fetch("https://pds.example.com/xrpc/foo");
      const bobProof = globalThis.fetch.calls.at(-1).options.headers.DPoP;
      const aliceJwk = JSON.parse(
        atob(aliceProof.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")),
      ).jwk;
      const bobJwk = JSON.parse(
        atob(bobProof.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")),
      ).jwk;
      assert.deepEqual(aliceJwk.x, bobJwk.x);
      assert.deepEqual(aliceJwk.y, bobJwk.y);
    });
  });

  describe("OauthClient.revoke (server-side)", () => {
    const REVOCATION_URL = "https://auth.example.com/revoke";

    function writeSessionWithRevocation(did) {
      writeSession({
        did,
        refreshToken: "rt-" + did,
        authServerMetadata: {
          token_endpoint: "https://auth.example.com/token",
          revocation_endpoint: REVOCATION_URL,
        },
      });
    }

    it("revoke posts to revocation_endpoint with the refresh token", async () => {
      const client = await buildClient();
      writeSessionWithRevocation("did:plc:alice");
      globalThis.fetch.__interceptJson(REVOCATION_URL, {});
      await client.revoke("did:plc:alice");
      const revokeCall = globalThis.fetch.calls.find((entry) =>
        entry.url.startsWith(REVOCATION_URL),
      );
      assert(revokeCall !== undefined);
      assert.deepEqual(revokeCall.options.method, "POST");
      const body = new URLSearchParams(revokeCall.options.body);
      assert.deepEqual(body.get("token"), "rt-did:plc:alice");
      assert.deepEqual(body.get("token_type_hint"), "refresh_token");
      assert.deepEqual(
        body.get("client_id"),
        "https://app.example.com/client-metadata.json",
      );
      assert(revokeCall.options.headers.DPoP !== undefined);
      // Local state is still cleared.
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:alice"),
        null,
      );
    });

    it("removeAccount also revokes server-side before clearing", async () => {
      const client = await buildClient();
      writeSessionWithRevocation("did:plc:alice");
      globalThis.fetch.__interceptJson(REVOCATION_URL, {});
      await client.removeAccount("did:plc:alice");
      const revokeCall = globalThis.fetch.calls.find((entry) =>
        entry.url.startsWith(REVOCATION_URL),
      );
      assert(revokeCall !== undefined);
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:alice"),
        null,
      );
      assert.deepEqual(localStorage.getItem("oauth_accounts"), null);
    });

    it("clears local state even when the revocation request fails", async () => {
      const client = await buildClient();
      writeSessionWithRevocation("did:plc:alice");
      globalThis.fetch.__intercept(REVOCATION_URL, async () => ({
        ok: false,
        status: 500,
        statusText: "Server Error",
        headers: { get: () => null },
        json: async () => ({ error: "server_error" }),
        text: async () => "boom",
      }));
      await client.revoke("did:plc:alice");
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:alice"),
        null,
      );
    });

    it("swallows network errors from the revocation request", async () => {
      const client = await buildClient();
      writeSessionWithRevocation("did:plc:alice");
      globalThis.fetch.__intercept(REVOCATION_URL, async () => {
        throw new Error("network down");
      });
      let threw = null;
      try {
        await client.revoke("did:plc:alice");
      } catch (error) {
        threw = error;
      }
      assert.deepEqual(threw, null);
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:alice"),
        null,
      );
    });

    it("skips the revocation call when no revocation_endpoint is advertised", async () => {
      const client = await buildClient();
      writeSession({ did: "did:plc:alice" }); // no revocation_endpoint in fixture
      await client.revoke("did:plc:alice");
      const revokeCall = globalThis.fetch.calls.find((entry) =>
        entry.url.includes("/revoke"),
      );
      assert.deepEqual(revokeCall, undefined);
      assert.deepEqual(
        localStorage.getItem("oauth_session:did:plc:alice"),
        null,
      );
    });
  });
});
