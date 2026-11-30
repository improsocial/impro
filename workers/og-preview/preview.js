const PUBLIC_API_URL = "https://public.api.bsky.app";
const HIDE_EMBED_LABELS = new Set([
  "nudity",
  "porn",
  "sexual",
  "sexual-figurative",
  "graphic-media",
  "self-harm",
  "sensitive",
]);
const PROFILE_REQUIRES_AUTH_DESCRIPTION =
  "This profile requires authentication to view.";
const POST_REQUIRES_AUTH_DESCRIPTION =
  "This author has chosen to make their posts visible only to people who are signed in.";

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

function hiddenByModerators(...subjects) {
  return subjects.some((subject) =>
    (subject.labels ?? []).some((label) => !label.neg && label.val === "!hide"),
  );
}

function requiresAuth(actor) {
  return (actor.labels ?? []).some(
    (label) => label.src === actor.did && label.val === "!no-unauthenticated",
  );
}

function embedHidden(post) {
  return (
    (post.labels ?? []).some(
      (label) => !label.neg && HIDE_EMBED_LABELS.has(label.val),
    ) ||
    (post.record?.labels?.values ?? []).some((label) =>
      HIDE_EMBED_LABELS.has(label.val),
    )
  );
}

function displayTitle(actor) {
  return actor.displayName
    ? `${actor.displayName} (@${actor.handle})`
    : `@${actor.handle}`;
}

function mediaThumbs(media) {
  if (media.$type === "app.bsky.embed.images#view") {
    return media.images.map((image) => image.thumb);
  }
  if (media.$type === "app.bsky.embed.gallery#view") {
    return media.items
      .filter(
        (item) =>
          item.$type === "app.bsky.embed.gallery#viewImage" && item.thumbnail,
      )
      .map((item) => item.thumbnail);
  }
  if (media.$type === "app.bsky.embed.video#view" && media.thumbnail) {
    return [media.thumbnail];
  }
  return [];
}

function postThumbs(post) {
  const embed = post.embed;
  if (!embed || embedHidden(post)) return [];
  if (embed.$type === "app.bsky.embed.recordWithMedia#view") {
    return mediaThumbs(embed.media);
  }
  return mediaThumbs(embed);
}

function avatarThumbnail(avatarUrl) {
  return avatarUrl.replace(
    "/img/avatar/plain/",
    "/img/avatar_thumbnail/plain/",
  );
}

async function profilePreview(actor, fetchJson) {
  const profile = await fetchJson("app.bsky.actor.getProfile", { actor });
  if (!profile || hiddenByModerators(profile)) return null;
  const preview = {
    type: "profile",
    pageTitle: `@${profile.handle}`,
    title: displayTitle(profile),
  };
  if (requiresAuth(profile)) {
    return {
      ...preview,
      description: PROFILE_REQUIRES_AUTH_DESCRIPTION,
      images: [],
      card: null,
    };
  }
  return {
    ...preview,
    description: profile.description || null,
    images: profile.banner ? [profile.banner] : [],
    card: profile.banner
      ? "summary_large_image"
      : profile.avatar
        ? "summary"
        : null,
  };
}

async function postPreview(actor, rkey, fetchJson) {
  const data = await fetchJson("app.bsky.feed.getPostThread", {
    uri: `at://${actor}/app.bsky.feed.post/${rkey}`,
    depth: "0",
    parentHeight: "0",
  });
  const post = data?.thread?.post;
  if (!post || hiddenByModerators(post, post.author)) return null;
  const preview = {
    type: "article",
    pageTitle: `@${post.author.handle}`,
    title: displayTitle(post.author),
  };
  if (requiresAuth(post.author)) {
    return {
      ...preview,
      description: POST_REQUIRES_AUTH_DESCRIPTION,
      images: [],
      card: "summary",
    };
  }
  const thumbs = postThumbs(post);
  if (thumbs.length > 0) {
    return {
      ...preview,
      description: post.record.text || null,
      images: thumbs,
      card: "summary_large_image",
    };
  }
  return {
    ...preview,
    description: post.record.text || null,
    images: post.author.avatar ? [avatarThumbnail(post.author.avatar)] : [],
    card: "summary",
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
