import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import "/js/components/plugin-blob-image.js";
import { CDN_URL } from "/js/config.js";
import { makeTestDataLayer, waitFor } from "../../testHelpers.js";
import { createProfile } from "../../../shared/factories.js";

describe("plugin-blob-image", () => {
  const VALID_CID =
    "bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
  let didCounter = 0;

  function uniqueDid() {
    didCounter++;
    return `did:plc:test${didCounter.toString().padStart(6, "0")}xxxxxxx`;
  }

  async function flush() {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  let dataLayer;
  let getProfiles;

  function makeElement({ did, cid, alt, cdnPrefix }) {
    const element = document.createElement("plugin-blob-image");
    element.renderContext = { dataLayer };
    if (did !== undefined) element.setAttribute("did", did);
    if (cid !== undefined) element.setAttribute("cid", cid);
    if (alt !== undefined) element.setAttribute("alt", alt);
    if (cdnPrefix !== undefined) element.setAttribute("cdn-prefix", cdnPrefix);
    document.body.appendChild(element);
    return element;
  }

  beforeEach(() => {
    document.body.innerHTML = "";
    getProfiles = mock.fn(async () => []);
    dataLayer = makeTestDataLayer({ api: { getProfiles } });
  });

  describe("input validation", () => {
    it("renders the alt fallback when did is missing", async () => {
      const element = makeElement({
        cid: VALID_CID,
        alt: ":blobcat:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();
      assert(element.querySelector("img") === null);
      const fallback = element.querySelector(".blob-image-fallback");
      assert(fallback !== null);
      assert.deepEqual(fallback.textContent, ":blobcat:");
    });

    it("renders the alt fallback when cid is malformed", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: "not-a-cid",
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();
      assert(element.querySelector("img") === null);
      assert(element.querySelector(".blob-image-fallback") !== null);
    });

    it("renders the alt fallback for a bogus DID method", async () => {
      const element = makeElement({
        did: "did:evil:x",
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();
      assert(element.querySelector("img") === null);
      assert(element.querySelector(".blob-image-fallback") !== null);
    });

    it("falls back when cdn-prefix is missing", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":x:",
      });
      await flush();
      assert(element.querySelector("img") === null);
      assert(element.querySelector(".blob-image-fallback") !== null);
    });

    it("falls back when cdn-prefix is not allowlisted", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "../secrets",
      });
      await flush();
      assert(element.querySelector("img") === null);
      assert(element.querySelector(".blob-image-fallback") !== null);
    });
  });

  describe("URL construction", () => {
    it("builds a bsky CDN URL from did/cid/cdn-prefix", async () => {
      const did = uniqueDid();
      const element = makeElement({
        did,
        cid: VALID_CID,
        alt: "avatar",
        cdnPrefix: "avatar_thumbnail",
      });
      await flush();
      const img = element.querySelector("img");
      assert(img !== null);
      assert.deepEqual(
        img.getAttribute("src"),
        `${CDN_URL}/img/avatar_thumbnail/plain/${did}/${VALID_CID}@jpeg`,
      );
      assert.deepEqual(img.getAttribute("alt"), "avatar");
    });
  });

  describe("error handling", () => {
    it("shows fallback on image error", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();

      const img = element.querySelector("img");
      assert(img !== null);
      img.dispatchEvent(new window.Event("error"));
      await flush();
      assert(element.querySelector("img") === null);
      assert(element.querySelector(".blob-image-fallback") !== null);
    });
  });

  describe("attribute changes", () => {
    it("re-renders when did changes", async () => {
      const didA = uniqueDid();
      const didB = uniqueDid();
      const element = makeElement({
        did: didA,
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();
      assert(element.querySelector("img").getAttribute("src").includes(didA));

      element.setAttribute("did", didB);
      await flush();
      assert(element.querySelector("img").getAttribute("src").includes(didB));
    });

    it("updates the rendered alt text when alt changes", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":old:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();

      element.setAttribute("alt", ":new:");
      await flush();
      assert.deepEqual(
        element.querySelector("img").getAttribute("alt"),
        ":new:",
      );
    });

    it("keeps the fallback when only alt changes after a load error", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":old:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();

      element.querySelector("img").dispatchEvent(new window.Event("error"));
      await flush();
      assert(element.querySelector("img") === null);

      element.setAttribute("alt", ":new:");
      await flush();
      assert(element.querySelector("img") === null);
      const fallback = element.querySelector(".blob-image-fallback");
      assert(fallback !== null);
      assert.deepEqual(fallback.textContent, ":new:");
    });

    it("clears the error state so a fixed cid stops showing the fallback", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();

      element.querySelector("img").dispatchEvent(new window.Event("error"));
      await flush();
      assert(element.querySelector("img") === null);

      element.setAttribute("cid", VALID_CID.replace("bafk", "bafy"));
      await flush();
      assert(element.querySelector("img") !== null);
    });
  });

  describe("did:web", () => {
    const WEB_DID = "did:web:alice.example.com";

    it("renders a did:web the host already has a profile for without a lookup", async () => {
      dataLayer.dataStore.setDetailedProfile(createProfile({ did: WEB_DID }));
      const element = makeElement({
        did: WEB_DID,
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();
      assert(
        element.querySelector("img").getAttribute("src").includes(WEB_DID),
      );
      assert.deepEqual(getProfiles.mock.callCount(), 0);
    });

    it("checks an unknown did:web with the appview and renders once found", async () => {
      getProfiles.mock.mockImplementation(async (dids) =>
        dids.map((did) => createProfile({ did })),
      );
      const element = makeElement({
        did: WEB_DID,
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      assert(element.querySelector("img") === null);
      await flush();
      await waitFor(() => element.querySelector("img") !== null);
      assert.deepEqual(getProfiles.mock.calls[0].arguments[0], [WEB_DID]);
      assert(
        element.querySelector("img").getAttribute("src").includes(WEB_DID),
      );
    });

    it("never builds a CDN URL for a did:web the appview doesn't know", async () => {
      const element = makeElement({
        did: "did:web:secret-data.evil.example",
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await waitFor(() => getProfiles.mock.callCount() === 1);
      await flush();
      assert(element.querySelector("img") === null);
      assert(element.querySelector(".blob-image-fallback") !== null);
    });

    it("falls back when the appview lookup fails", async () => {
      getProfiles.mock.mockImplementation(async () => {
        throw new Error("network down");
      });
      const element = makeElement({
        did: WEB_DID,
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await waitFor(() => getProfiles.mock.callCount() === 1);
      await flush();
      assert(element.querySelector("img") === null);
      assert(element.querySelector(".blob-image-fallback") !== null);
    });

    it("checks a did:web set after mount", async () => {
      const element = makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();
      assert.deepEqual(getProfiles.mock.callCount(), 0);

      element.setAttribute("did", "did:web:unknown.example");
      await waitFor(() => getProfiles.mock.callCount() === 1);
      await flush();
      assert(element.querySelector("img") === null);
    });

    it("doesn't look up did:plc", async () => {
      makeElement({
        did: uniqueDid(),
        cid: VALID_CID,
        alt: ":x:",
        cdnPrefix: "feed_thumbnail",
      });
      await flush();
      assert.deepEqual(getProfiles.mock.callCount(), 0);
    });
  });
});
