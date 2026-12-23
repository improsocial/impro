const BOOT_CACHE_PREFIX = "impro_boot_cache_v1:";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getKey(did) {
  return `${BOOT_CACHE_PREFIX}${did}`;
}

export function readBootCache(did) {
  if (!did || typeof localStorage === "undefined") {
    return null;
  }
  try {
    const raw = localStorage.getItem(getKey(did));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    if (
      typeof parsed.updatedAt === "number" &&
      Date.now() - parsed.updatedAt > MAX_AGE_MS
    ) {
      localStorage.removeItem(getKey(did));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeBootCachePatch(did, patch) {
  if (
    !did ||
    !patch ||
    typeof patch !== "object" ||
    Array.isArray(patch) ||
    typeof localStorage === "undefined"
  ) {
    return;
  }
  try {
    const existing = readBootCache(did) ?? {};
    const next = {
      ...existing,
      ...patch,
      updatedAt: Date.now(),
    };
    localStorage.setItem(getKey(did), JSON.stringify(next));
  } catch {
    // Ignore storage quota or restricted storage errors
  }
}

export function clearBootCache(did) {
  if (!did || typeof localStorage === "undefined") {
    return;
  }
  try {
    localStorage.removeItem(getKey(did));
  } catch {
    // Ignore storage errors
  }
}
