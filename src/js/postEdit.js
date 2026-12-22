import {
  getByteIndex,
  getByteLength,
  graphemeCount,
  sliceByByte,
} from "/js/utils.js";

const EDIT_WINDOW = 5 * 60 * 1000;

// Leave time for network transit and modest clock skew before the AppView cutoff.
const SAFETY_MARGIN = 10_000;
const STORAGE_KEY = "impro.recentPostEdits";

// A stale AppView response may lack editedAt. Remember attempted writes
// across refetches and reloads in this tab, without storing the post text.
function loadRecentEdits() {
  try {
    return new Map(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY)));
  } catch {
    return new Map();
  }
}
const recentEdits = loadRecentEdits();

export function rememberPostWrite(post) {
  const now = Date.now();
  for (const [uri, expires] of recentEdits) {
    if (expires <= now) {
      recentEdits.delete(uri);
    }
  }
  recentEdits.set(post.uri, Date.parse(post.indexedAt) + EDIT_WINDOW);
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([...recentEdits]),
    );
  } catch {
    // The in-memory guard still works when storage is unavailable.
  }
}

export function editSecondsLeft(post, now = Date.now()) {
  const start = Date.parse(post.indexedAt);
  if (
    !Number.isFinite(start) ||
    post.editedAt ||
    recentEdits.get(post.uri) > now ||
    !post.cid ||
    typeof post.record?.text !== "string"
  ) {
    return 0;
  }
  return Math.max(
    0,
    Math.ceil((start + EDIT_WINDOW - SAFETY_MARGIN - now) / 1000),
  );
}

export class PostEditError extends Error {}
export class PostEditLockedError extends PostEditError {}

// AppView allows moving facet indices, but the features and their order
// must survive unchanged. Never resolve handles again or recreate embeds.
export function editText(record, text) {
  if (!text.trim() || text === record.text) {
    throw new PostEditError("Enter new post text.");
  }
  if (graphemeCount(text) > 300 || getByteLength(text) > 3000) {
    throw new PostEditError("Shorten the post before saving.");
  }
  const result = { ...record, text };
  if (!record.facets?.length) {
    return result;
  }

  // Impro can group facets by type. Match them in text order but keep
  // the original array order in the record sent to the PDS.
  const ordered = record.facets
    .map((facet, position) => ({ facet, position }))
    .sort((a, b) => a.facet.index.byteStart - b.facet.index.byteStart);
  const labels = ordered.map(({ facet: { index } }) =>
    sliceByByte(record.text, index.byteStart, index.byteEnd),
  );
  // Require a unique ordered match. Compare the earliest possible placement
  // with the latest, including when a mention occurs more than once.
  const invalid = () =>
    new PostEditError(
      "Keep existing links, mentions and tags unchanged and in order.",
    );
  let end = text.length;
  const starts = [];
  for (let i = labels.length - 1; i >= 0; i--) {
    const label = labels[i];
    if (!label || label.length > end) {
      throw invalid();
    }
    end = text.lastIndexOf(label, end - label.length);
    if (end < 0) {
      throw invalid();
    }
    starts[i] = end;
  }
  let cursor = 0;
  result.facets = [];
  ordered.forEach(({ facet, position }, i) => {
    const start = text.indexOf(labels[i], cursor);
    if (start !== starts[i]) {
      throw invalid();
    }
    cursor = start + labels[i].length;
    result.facets[position] = {
      ...facet,
      index: {
        ...facet.index,
        byteStart: getByteIndex(text, start),
        byteEnd: getByteIndex(text, cursor),
      },
    };
  });
  return result;
}
