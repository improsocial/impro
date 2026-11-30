const PUBLIC_API_URL = "https://public.api.bsky.app";
const DESCRIPTION_MAX_LENGTH = 300;
const HIDDEN_LABELS = new Set(["!hide", "!takedown", "!no-unauthenticated"]);
const NO_IMAGE_LABELS = new Set(["porn", "sexual", "nudity", "graphic-media"]);

const PREVIEWER_USER_AGENT_PARTS = [
  "bot",
  "crawler",
  "spider",
  "preview",
  "facebookexternalhit",
  "whatsapp",
  "signal",
  "mastodon",
  "bluesky",
  "embedly",
  "iframely",
];

export function isPersonVisit(request) {
  const userAgent = (request.headers.get("user-agent") ?? "").toLowerCase();
  return (
    request.headers.get("sec-fetch-mode") === "navigate" &&
    !PREVIEWER_USER_AGENT_PARTS.some((part) => userAgent.includes(part))
  );
}

export function createPublicApiClient({ timeoutMs }) {
  return async function fetchJson(method, params) {
    const url = `${PUBLIC_API_URL}/xrpc/${method}?${new URLSearchParams(params)}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    return response.ok ? response.json() : null;
  };
}

function hasLabel(subjects, labelValues) {
  return subjects.some((subject) =>
    (subject.labels ?? []).some((label) => labelValues.has(label.val)),
  );
}

function clip(text) {
  const characters = Array.from(text.trim());
  if (characters.length <= DESCRIPTION_MAX_LENGTH) return characters.join("");
  return (
    characters
      .slice(0, DESCRIPTION_MAX_LENGTH - 1)
      .join("")
      .trimEnd() + "…"
  );
}

function displayTitle(actor) {
  const displayName = actor.displayName?.trim();
  return displayName ? `${displayName} (@${actor.handle})` : `@${actor.handle}`;
}

function embedPicture(embed) {
  if (!embed) return null;
  if (embed.images?.length) {
    return { url: embed.images[0].fullsize, alt: embed.images[0].alt || null };
  }
  if (embed.thumbnail) return { url: embed.thumbnail, alt: embed.alt || null };
  if (embed.external?.thumb) return { url: embed.external.thumb, alt: null };
  if (embed.media) return embedPicture(embed.media);
  return null;
}

function avatarPicture(actor) {
  return actor.avatar ? { url: actor.avatar, alt: null } : null;
}

async function profilePreview(actor, fetchJson) {
  const profile = await fetchJson("app.bsky.actor.getProfile", { actor });
  if (!profile || hasLabel([profile], HIDDEN_LABELS)) return null;
  const picture = hasLabel([profile], NO_IMAGE_LABELS)
    ? null
    : avatarPicture(profile);
  return {
    type: "profile",
    title: displayTitle(profile),
    description: clip(profile.description ?? ""),
    image: picture,
    largeImage: false,
  };
}

async function postPreview(actor, rkey, fetchJson) {
  const data = await fetchJson("app.bsky.feed.getPostThread", {
    uri: `at://${actor}/app.bsky.feed.post/${rkey}`,
    depth: "0",
    parentHeight: "0",
  });
  const post = data?.thread?.post;
  if (!post || hasLabel([post, post.author], HIDDEN_LABELS)) return null;
  const embeddedPicture = embedPicture(post.embed);
  const picture = hasLabel([post, post.author], NO_IMAGE_LABELS)
    ? null
    : (embeddedPicture ?? avatarPicture(post.author));
  return {
    type: "article",
    title: displayTitle(post.author),
    description: clip(post.record?.text ?? ""),
    image: picture,
    largeImage: !!picture && picture === embeddedPicture,
  };
}

export async function previewForPath(pathname, fetchJson) {
  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment));
  if (segments[0] !== "profile") return null;
  if (segments.length === 2) return profilePreview(segments[1], fetchJson);
  if (segments.length === 4 && segments[2] === "post") {
    return postPreview(segments[1], segments[3], fetchJson);
  }
  return null;
}
