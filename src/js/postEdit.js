import {
  getByteIndex,
  getByteLength,
  graphemeCount,
  sliceByByte,
} from "/js/utils.js";

const EDIT_WINDOW = 5 * 60 * 1000;

// Leave time for network transit and modest clock skew before the AppView cutoff.
const SAFETY_MARGIN = 10_000;

export function editSecondsLeft(post, now = Date.now()) {
  const start = Date.parse(post.indexedAt);
  if (
    !Number.isFinite(start) ||
    post.editedAt ||
    post.viewer?.hasEdited ||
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

  // Impro can group facets by type. Keep the original array order
  // in the record sent to the PDS.
  const invalid = () =>
    new PostEditError("Keep existing links, mentions and tags unchanged.");
  const positionsByLabel = new Map();
  record.facets
    .map((facet, position) => ({ facet, position }))
    .sort(
      (first, second) =>
        first.facet.index.byteStart - second.facet.index.byteStart,
    )
    .forEach(({ facet, position }) => {
      const label = sliceByByte(
        record.text,
        facet.index.byteStart,
        facet.index.byteEnd,
      );
      if (!label) {
        throw invalid();
      }
      positionsByLabel.set(label, [
        ...(positionsByLabel.get(label) ?? []),
        position,
      ]);
    });
  const labels = [...positionsByLabel.keys()].sort(
    (first, second) => second.length - first.length,
  );
  const claimedRanges = [];
  result.facets = [];
  for (const label of labels) {
    const positions = positionsByLabel.get(label);
    const starts = [];
    let start = text.indexOf(label);
    while (start >= 0) {
      const end = start + label.length;
      if (
        !claimedRanges.some((range) => start < range.end && range.start < end)
      ) {
        starts.push(start);
      }
      start = text.indexOf(label, start + 1);
    }
    if (starts.length !== positions.length) {
      throw invalid();
    }
    positions.forEach((position, i) => {
      const facet = record.facets[position];
      const range = { start: starts[i], end: starts[i] + label.length };
      claimedRanges.push(range);
      result.facets[position] = {
        ...facet,
        index: {
          ...facet.index,
          byteStart: getByteIndex(text, range.start),
          byteEnd: getByteIndex(text, range.end),
        },
      };
    });
  }
  return result;
}
