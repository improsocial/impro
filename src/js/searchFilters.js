import { POST_LANGUAGES } from "/js/languages.js";

export const FILTER_PARAM_KEYS = [
  "author",
  "mentions",
  "domain",
  "url",
  "tag",
  "excludeAuthor",
  "excludeMentions",
  "excludeDomain",
  "excludeUrl",
  "excludeTag",
  "lang",
  "since",
  "until",
  "replies",
  "media",
  "video",
  "following",
  "from",
];

const EXTRA_FIELD_MAP = {
  include: {
    author: "author",
    mentions: "mentions",
    domain: "domain",
    url: "url",
    tag: "tag",
  },
  exclude: {
    author: "excludeAuthor",
    mentions: "excludeMentions",
    domain: "excludeDomain",
    url: "excludeUrl",
    tag: "excludeTag",
  },
};

const MULTI_VALUE_TO_V2 = {
  author: "authors",
  mentions: "mentions",
  domain: "domains",
  url: "urls",
  tag: "hashtags",
  excludeAuthor: "excludeAuthors",
  excludeMentions: "excludeMentions",
  excludeDomain: "excludeDomains",
  excludeUrl: "excludeUrls",
  excludeTag: "excludeHashtags",
};

const FIELD_MARKERS = {
  author: "@",
  mentions: "@",
  tag: "#",
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LANGUAGE_NAME_BY_CODE = new Map(
  POST_LANGUAGES.map((lang) => [lang.code2, lang.name]),
);

export function tokenizeSearchQuery(raw) {
  if (typeof raw !== "string" || !raw) return [];
  const tokens = [];
  let i = 0;
  const n = raw.length;
  while (i < n) {
    if (/\s/.test(raw[i])) {
      i++;
      continue;
    }
    const start = i;
    if (raw[i] === "(") {
      let depth = 0;
      while (i < n) {
        if (raw[i] === "(") depth++;
        else if (raw[i] === ")") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        i++;
      }
      tokens.push(raw.slice(start, i));
      continue;
    }
    let buf = "";
    while (i < n && !/\s/.test(raw[i]) && raw[i] !== "(") {
      if (raw[i] === '"') {
        buf += raw[i++];
        while (i < n && raw[i] !== '"') buf += raw[i++];
        if (i < n) buf += raw[i++];
      } else {
        buf += raw[i++];
      }
    }
    if (buf) tokens.push(buf);
  }
  return tokens;
}

export function readSearchFiltersFromUrl(searchParams) {
  const filters = {};
  if (!searchParams) return filters;
  for (const key of FILTER_PARAM_KEYS) {
    const value = searchParams.get(key);
    if (typeof value === "string" && value && value !== "undefined") {
      filters[key] = value;
    }
  }
  return filters;
}

export function writeSearchFiltersToUrl(url, filters) {
  for (const key of FILTER_PARAM_KEYS) {
    url.searchParams.delete(key);
  }
  if (!filters || typeof filters !== "object") return url;
  for (const key of FILTER_PARAM_KEYS) {
    const value = filters[key];
    if (typeof value === "string" && value) {
      url.searchParams.set(key, value);
    }
  }
  return url;
}

export function pickActiveSearchFilters(filters) {
  const active = {};
  if (!filters || typeof filters !== "object") return active;
  for (const key of FILTER_PARAM_KEYS) {
    const value = filters[key];
    if (typeof value === "string" && value) {
      active[key] = value;
    }
  }
  return active;
}

export function countActiveSearchFilters(filters) {
  if (!filters || typeof filters !== "object") return 0;
  return FILTER_PARAM_KEYS.filter((key) => Boolean(filters[key])).length;
}

export function hasActiveSearchFilters(filters) {
  return countActiveSearchFilters(filters) > 0;
}

export function serializeSearchFiltersKey(query, filters) {
  const base = query ?? "";
  if (!hasActiveSearchFilters(filters)) return base;
  const parts = [];
  for (const key of FILTER_PARAM_KEYS) {
    if (filters[key]) {
      parts.push(`${key}=${filters[key]}`);
    }
  }
  return `${base}|${parts.join("&")}`;
}

function getRecentSearchEntryKey(entry) {
  return serializeSearchFiltersKey(
    entry?.q,
    pickActiveSearchFilters(entry?.filters),
  );
}

export function withoutRecentSearch(searches, q, filters = {}) {
  const entryKey = serializeSearchFiltersKey(
    q,
    pickActiveSearchFilters(filters),
  );
  return searches.filter(
    (entry) => getRecentSearchEntryKey(entry) !== entryKey,
  );
}

function isSimpleNegatableWord(word) {
  return (
    Boolean(word) &&
    !/\s/.test(word) &&
    !word.includes('"') &&
    !word.includes(":") &&
    !word.startsWith("(")
  );
}

export function parseQueryIntoAdvancedState(query = "", filters = {}) {
  const words = [];
  const exactPhrases = [];
  const negatedWords = [];
  let fromMe = false;

  for (const token of tokenizeSearchQuery(query)) {
    if (token === "from:me") {
      fromMe = true;
      continue;
    }
    if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
      exactPhrases.push(token.slice(1, -1));
      continue;
    }
    if (token.startsWith("-") && token.length > 1 && !token.includes(":")) {
      negatedWords.push(token.slice(1));
      continue;
    }
    words.push(token);
  }

  const extraFilters = [];
  for (const mode of ["include", "exclude"]) {
    for (const field of Object.keys(EXTRA_FIELD_MAP[mode])) {
      const paramKey = EXTRA_FIELD_MAP[mode][field];
      const raw = filters?.[paramKey];
      if (!raw) continue;
      for (const value of raw.split(/\s+/).filter(Boolean)) {
        extraFilters.push({ field, mode, value });
      }
    }
  }

  let replies = "all";
  if (filters?.replies === "none") replies = "none";
  else if (filters?.replies === "only") replies = "only";

  let media = "all";
  if (filters?.media === "true") media = "media";
  else if (filters?.video === "true") media = "video";

  let authorMode = "anyone";
  if (fromMe || filters?.from === "me") authorMode = "me";
  else if (filters?.following === "true") authorMode = "following";

  return {
    words: words.join(" "),
    exactPhrase: exactPhrases.join(" "),
    negatedWords: negatedWords.join(" "),
    since: filters?.since && DATE_RE.test(filters.since) ? filters.since : "",
    until: filters?.until && DATE_RE.test(filters.until) ? filters.until : "",
    language: filters?.lang || "",
    media,
    replies,
    authorMode,
    extraFilters,
  };
}

export function serializeAdvancedState(state) {
  const parts = [];
  if (state.words?.trim()) {
    parts.push(state.words.trim());
  }
  const exact = state.exactPhrase?.trim() || "";
  if (exact) {
    parts.push(exact.includes('"') ? exact : `"${exact}"`);
  }
  for (const rawWord of (state.negatedWords || "").trim().split(/\s+/)) {
    if (!rawWord) continue;
    const bare = rawWord.replace(/^-+/, "");
    parts.push(isSimpleNegatableWord(bare) ? `-${bare}` : rawWord);
  }

  const tokens = tokenizeSearchQuery(parts.join(" "));
  const fromMeInQuery = tokens.includes("from:me");
  const cleanQuery = tokens.filter((t) => t !== "from:me").join(" ");

  const filters = {};
  const valuesByKey = new Map();
  for (const row of state.extraFilters || []) {
    const field = row?.field;
    const mode = row?.mode === "exclude" ? "exclude" : "include";
    const paramKey = EXTRA_FIELD_MAP[mode]?.[field];
    if (!paramKey) continue;
    const marker = FIELD_MARKERS[field];
    const values = (row.value || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((v) => (marker && v.startsWith(marker) ? v.slice(1) : v))
      .filter(Boolean);
    if (values.length === 0) continue;
    let set = valuesByKey.get(paramKey);
    if (!set) {
      set = new Set();
      valuesByKey.set(paramKey, set);
    }
    for (const v of values) set.add(v);
  }
  for (const [key, set] of valuesByKey) {
    filters[key] = [...set].join(" ");
  }

  if (state.language) filters.lang = state.language;
  if (state.since && DATE_RE.test(state.since)) filters.since = state.since;
  if (state.until && DATE_RE.test(state.until)) filters.until = state.until;
  if (state.replies === "none") filters.replies = "none";
  else if (state.replies === "only") filters.replies = "only";
  if (state.media === "media") filters.media = "true";
  else if (state.media === "video") filters.video = "true";
  if (state.authorMode === "following") filters.following = "true";
  else if (state.authorMode === "me" || fromMeInQuery) filters.from = "me";

  return { query: cleanQuery, filters };
}

export function buildSearchPostsV2Params(query = "", filters = null) {
  const params = {};
  const f = filters || {};

  for (const [filterKey, apiKey] of Object.entries(MULTI_VALUE_TO_V2)) {
    const raw = f[filterKey];
    if (!raw) continue;
    const values = raw.split(/\s+/).filter(Boolean);
    if (values.length > 0) {
      params[apiKey] = values;
    }
  }

  if (f.lang) params.languages = [f.lang];
  if (f.since) params.since = f.since;
  if (f.until) params.until = f.until;
  if (f.media === "true") params.hasMedia = true;
  if (f.video === "true") params.hasVideo = true;
  if (f.following === "true") params.following = true;
  if (f.replies === "none") params.excludeReplies = true;
  else if (f.replies === "only") params.repliesOnly = true;

  let finalQuery = (query || "").trim();
  if (f.from === "me" && !tokenizeSearchQuery(finalQuery).includes("from:me")) {
    finalQuery = finalQuery ? `${finalQuery} from:me` : "from:me";
  }
  if (finalQuery) {
    params.query = finalQuery;
  }

  return params;
}

export function buildSearchPostsV1Params(query = "", filters = null) {
  const params = {};
  const f = filters || {};

  let finalQuery = (query || "").trim();
  if (f.from === "me" && !tokenizeSearchQuery(finalQuery).includes("from:me")) {
    finalQuery = finalQuery ? `${finalQuery} from:me` : "from:me";
  }
  if (finalQuery) params.q = finalQuery;

  const first = (val) => val?.split(/\s+/).filter(Boolean)[0];
  if (f.author) params.author = first(f.author);
  if (f.mentions) params.mentions = first(f.mentions);
  if (f.domain) params.domain = first(f.domain);
  if (f.url) params.url = first(f.url);
  if (f.tag) params.tag = f.tag.split(/\s+/).filter(Boolean);
  if (f.lang) params.lang = f.lang;
  if (f.since) params.since = f.since;
  if (f.until) params.until = f.until;

  return params;
}

export function describeActiveFilters(filters = {}) {
  const chips = [];
  if (filters.media === "true") {
    chips.push({ key: "media", label: "Has media" });
  }
  if (filters.video === "true") {
    chips.push({ key: "video", label: "Has video" });
  }
  if (filters.replies === "none") {
    chips.push({ key: "replies", label: "No replies" });
  } else if (filters.replies === "only") {
    chips.push({ key: "replies", label: "Replies only" });
  }
  if (filters.lang) {
    const langName = LANGUAGE_NAME_BY_CODE.get(filters.lang) || filters.lang;
    chips.push({ key: "lang", label: `Lang: ${langName}` });
  }
  if (filters.since) {
    chips.push({ key: "since", label: `Since ${filters.since}` });
  }
  if (filters.until) {
    chips.push({ key: "until", label: `Until ${filters.until}` });
  }
  const listLabels = [
    ["author", "From"],
    ["mentions", "Mentions"],
    ["domain", "Domain"],
    ["url", "URL"],
    ["tag", "Tag"],
    ["excludeAuthor", "Exclude author"],
    ["excludeMentions", "Exclude mentions"],
    ["excludeDomain", "Exclude domain"],
    ["excludeUrl", "Exclude URL"],
    ["excludeTag", "Exclude tag"],
  ];
  for (const [key, prefix] of listLabels) {
    if (filters[key]) {
      chips.push({ key, label: `${prefix}: ${filters[key]}` });
    }
  }
  return chips;
}
