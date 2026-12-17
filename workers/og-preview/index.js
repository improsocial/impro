import {
  createPublicApiClient,
  createRegistryClient,
  isPersonVisit,
  previewForPath,
} from "./preview.js";
import { rewritePage } from "./rewritePage.js";

const fetchJson = createPublicApiClient({ timeoutMs: 2500 });
const fetchRegistry = createRegistryClient({ timeoutMs: 2500 });

export default {
  async fetch(request, env, ctx) {
    ctx.passThroughOnException();
    if (request.method !== "GET" || isPersonVisit(request)) {
      return fetch(request);
    }
    const url = new URL(request.url);
    const [page, preview] = await Promise.all([
      fetch(request),
      previewForPath(url.pathname, { fetchJson, fetchRegistry }).catch(
        () => null,
      ),
    ]);
    const isHtml = page.headers.get("content-type")?.startsWith("text/html");
    if (!preview || !page.ok || !isHtml) return page;
    return rewritePage(page, preview, `${url.origin}${url.pathname}`);
  },
};
