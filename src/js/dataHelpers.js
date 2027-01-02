import {
  isNil,
  unique,
  minBy,
  normalizeUrl,
  truncateGraphemes,
  isValidDid,
  isValidRkey,
  arrayOrEmpty,
} from "/js/utils.js";
import {
  CDN_URL,
  FOLLOWING_FEED_URI,
  IN_APP_LINK_DOMAINS,
  LIVE_ALLOWED_SERVICES,
  LOGGED_OUT_FEED_URI,
} from "/js/config.js";
import {
  hasActiveSearchFilters,
  pickActiveSearchFilters,
  withoutRecentSearch,
} from "/js/searchFilters.js";

export const INVALID_HANDLE = "handle.invalid";
export const MISSING_HANDLE = "missing.invalid";

export function isModerationList(list) {
  return list?.purpose === "app.bsky.graph.defs#modlist";
}

export function isReferenceList(list) {
  return list?.purpose === "app.bsky.graph.defs#referencelist";
}

export function isCurateList(list) {
  return list?.purpose === "app.bsky.graph.defs#curatelist";
}

export function hasValidHandle(profile) {
  return (
    !!profile.handle &&
    profile.handle !== INVALID_HANDLE &&
    profile.handle !== MISSING_HANDLE
  );
}

const CDN_PREFIXES = new Set([
  "avatar",
  "avatar_thumbnail",
  "banner",
  "feed_thumbnail",
  "feed_fullsize",
]);

export function buildCdnUrl(prefix, did, cid, format = "jpeg") {
  if (!CDN_PREFIXES.has(prefix)) {
    throw new Error(`Invalid CDN prefix: ${prefix}`);
  }
  return `${CDN_URL}/img/${prefix}/plain/${did}/${cid}@${format}`;
}

const BSKY_CDN_URL = "https://cdn.bsky.app";
const BSKY_CDN_HOSTNAME = new URL(BSKY_CDN_URL).hostname;

export function cdnImageUrl(url) {
  if (CDN_URL === BSKY_CDN_URL || !url) return url;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname !== BSKY_CDN_HOSTNAME) return url;
  const cdn = new URL(CDN_URL);
  parsed.protocol = cdn.protocol;
  parsed.host = cdn.host;
  return parsed.href;
}

function blobCdnUrl(prefix, did, blob) {
  const cid = blob?.ref?.$link ?? null;
  if (!cid) return null;
  return buildCdnUrl(prefix, did, cid);
}

export function createStatusView({ did, cid, record }) {
  const external = record.embed.external;
  const expiresAt = new Date(
    Date.parse(record.createdAt) + record.durationMinutes * 60 * 1000,
  ).toISOString();
  return {
    $type: "app.bsky.actor.defs#statusView",
    status: record.status,
    record,
    uri: `at://${did}/app.bsky.actor.status/self`,
    cid,
    embed: {
      $type: "app.bsky.embed.external#view",
      external: {
        uri: external.uri,
        title: external.title,
        description: external.description,
        ...(external.thumb
          ? {
              thumb: buildCdnUrl(
                "feed_thumbnail",
                did,
                external.thumb.ref.$link,
              ),
            }
          : {}),
      },
    },
    isActive: true,
    expiresAt,
  };
}

// A profileViewDetailed-shaped object assembled from the raw
// app.bsky.actor.profile record, for when the appview is unreachable.
// Appview-computed fields (counts, viewer, labels, associated) are absent.
export function buildProfileFromRecord({ did, handle, record }) {
  const value = record?.value ?? {};
  return {
    did,
    handle,
    displayName: value.displayName ?? null,
    description: value.description ?? null,
    avatar: blobCdnUrl("avatar", did, value.avatar),
    banner: blobCdnUrl("banner", did, value.banner),
    pinnedPost: value.pinnedPost ?? null,
    createdAt: value.createdAt ?? null,
    labels: [],
    isPartial: true,
  };
}

export function avatarThumbnailUrl(avatarUrl) {
  if (!avatarUrl) {
    console.warn("avatarUrl is null");
    return "";
  }
  return avatarUrl.replace(
    "/img/avatar/plain/",
    "/img/avatar_thumbnail/plain/",
  );
}

export function parseUri(uri) {
  // e.g. at://did:plc:p572wxnsuoogcrhlfrlizlrb/app.bsky.feed.repost/3m47r3v7spm2b
  // -> { repo: "did:plc:p572wxnsuoogcrhlfrlizlrb", rkey: "3m47r3v7spm2b", collection: "app.bsky.feed.repost" }
  const [repo, collection, rkey] = uri.replace("at://", "").split("/");
  return { repo, collection, rkey };
}

export function buildUri({ repo, collection, rkey }) {
  return `at://${repo}/${collection}/${rkey}`;
}

export function isListFeed(feedURI) {
  return feedURI.includes("/app.bsky.graph.list/");
}

export function isFollowingFeedUri(feedURI) {
  return feedURI === FOLLOWING_FEED_URI;
}

export function getFeedTypeFromUri(feedURI) {
  if (isFollowingFeedUri(feedURI)) {
    return "timeline";
  }
  if (isListFeed(feedURI)) {
    return "list";
  }
  return "feed";
}

// The `value` used in savedFeedsPrefV2 for a hydrated pinned item
export function valueForPinnedItem(item) {
  return item.type === "timeline" ? FOLLOWING_FEED_URI : item.data.uri;
}

// The atproto-proxy value that routes app.bsky.feed.sendInteractions (and
// post-seen tracking) to a specific feed generator's own service, so
// algorithmic feeds actually receive the signal instead of it silently
// going nowhere useful.
export function getFeedGeneratorProxyUrl(feedGenerator) {
  if (!feedGenerator?.did) {
    return null;
  }
  return `${feedGenerator.did}#bsky_fg`;
}

export function getFeedSource(feedGenerator) {
  if (
    !feedGenerator?.acceptsInteractions &&
    feedGenerator?.uri !== LOGGED_OUT_FEED_URI
  ) {
    return null;
  }
  const feedProxyUrl = getFeedGeneratorProxyUrl(feedGenerator);
  if (!feedProxyUrl) {
    return null;
  }
  return { feedUri: feedGenerator.uri, feedProxyUrl, viewContext: "feed" };
}

export function getFeedItemAttribution(feedSource, feedItem) {
  return {
    ...feedSource,
    feedContext: feedItem.feedContext ?? null,
    reqId: feedItem.reqId ?? null,
  };
}

export function buildFeedInteraction(
  item,
  event,
  { feedContext, reqId, viewContext },
) {
  return {
    item,
    event,
    ...(feedContext != null ? { feedContext } : {}),
    ...(reqId != null ? { reqId } : {}),
    ...(viewContext != null ? { viewContext } : {}),
  };
}

export function getRKey(record) {
  return record.uri.split("/").pop();
}
export function getIsLiked(post) {
  return !!post.viewer?.like;
}
export function getQuotedPost(post) {
  const embed = post.embeds ? post.embeds[0] : post.embed;
  if (!embed) {
    return null;
  }
  if (embed.$type === "app.bsky.embed.record#view") {
    return embed.record;
  }
  if (embed.$type === "app.bsky.embed.recordWithMedia#view") {
    return embed.record.record;
  }
  return null;
}

export function isBlockingUser(blockedQuote) {
  return blockedQuote.author.viewer?.blockedBy;
}

export function isBlockedByViewer(blockedPost) {
  return !!blockedPost.author?.viewer?.blocking;
}

export function getBlockedQuote(post) {
  const quotedPost = getQuotedPost(post);
  if (!quotedPost) {
    return null;
  }
  if (quotedPost.$type === "app.bsky.embed.record#viewBlocked") {
    return quotedPost;
  }
  return null;
}

export function getMutedQuote(post) {
  const quotedPost = getQuotedPost(post);
  if (!quotedPost) {
    return null;
  }
  // Note - using a custom property here
  if (quotedPost.author?.viewer?.muted || quotedPost.hasMutedWord) {
    return true;
  }
  return false;
}

export function isMutedPost(post) {
  return post.author?.viewer?.muted || post.viewer?.hasMutedWord;
}

export function embedViewRecordToPostView(viewRecord) {
  return {
    uri: viewRecord.uri,
    cid: viewRecord.cid,
    author: viewRecord.author,
    record: viewRecord.value,
    embed: viewRecord.embeds?.[0],
    labels: viewRecord.labels,
    likeCount: viewRecord.likeCount,
    replyCount: viewRecord.replyCount,
    repostCount: viewRecord.repostCount,
    quoteCount: viewRecord.quoteCount,
    indexedAt: viewRecord.indexedAt,
  };
}

export function createEmbedFromPost(post) {
  const embed = {
    $type: "app.bsky.embed.record#viewRecord",
    author: { ...post.author },
    value: { ...post.record },
    uri: post.uri,
    cid: post.cid,
    indexedAt: post.indexedAt,
    labels: post.labels,
    likeCount: post.likeCount,
    replyCount: post.replyCount,
    repostCount: post.repostCount,
    quoteCount: post.quoteCount,
  };
  if (post.embed) {
    embed.embeds = [post.embed];
  }
  return embed;
}

export function createThreadViewPostFromPost(post) {
  return {
    $type: "app.bsky.feed.defs#threadViewPost",
    post: { ...post },
  };
}

// Transforms a flat list of posts into a nested threadViewPost chain
export function createNestedThreadViewPost(posts) {
  let current = null;
  for (const post of posts.toReversed()) {
    current = {
      $type: "app.bsky.feed.defs#threadViewPost",
      post,
      replies: current ? [current] : [],
    };
  }
  return current;
}

export function insertReplyIntoThread(node, parentUri, reply) {
  if (!node.post || !node.replies) {
    return node;
  }
  if (node.post.uri === parentUri) {
    return { ...node, replies: [reply, ...node.replies] };
  }
  let didChange = false;
  const replies = node.replies.map((child) => {
    const updatedChild = insertReplyIntoThread(child, parentUri, reply);
    if (updatedChild !== child) {
      didChange = true;
    }
    return updatedChild;
  });
  return didChange ? { ...node, replies } : node;
}

export function flattenParents(postThread) {
  const parents = [];
  let current = postThread.parent;
  while (current) {
    parents.unshift(current);
    current = current.parent;
  }
  return parents;
}

function isThreadViewPost(node) {
  return node?.$type === "app.bsky.feed.defs#threadViewPost" && !!node.post;
}

// The contiguous run of posts by the thread's original poster starting at the root
function getOpThreadRun(postThread) {
  const chain = [...flattenParents(postThread), postThread];
  if (!chain.every(isThreadViewPost)) {
    return null;
  }
  const root = chain[0];
  const mainPostReplyRoot = getReplyRootFromPost(postThread.post);
  if (root.post.record?.reply || root.post.uri !== mainPostReplyRoot.uri) {
    return null;
  }
  const opDid = root.post.author?.did;
  if (!opDid) {
    return null;
  }
  const run = [root];
  let chainIndex = 1;
  while (
    chainIndex < chain.length &&
    chain[chainIndex].post.author?.did === opDid
  ) {
    run.push(chain[chainIndex]);
    chainIndex++;
  }
  if (chainIndex < chain.length) {
    // This means the run ends above the main post.
    // The replies of the last post aren't loaded,
    // so if it has any we just bail
    const lastRunNode = run[run.length - 1];
    if ((lastRunNode.post.replyCount ?? 0) !== 1) {
      return null;
    }
    return run;
  }
  let current = postThread;
  while (true) {
    const replies = current.replies;
    if (!replies) {
      if ((current.post.replyCount ?? 0) > 0) {
        return null;
      }
      return run;
    }
    const opReplies = replies.filter(
      (reply) => isThreadViewPost(reply) && reply.post.author?.did === opDid,
    );
    if (opReplies.length === 0) {
      return run;
    }
    const next = minBy(opReplies, (reply) => getRKey(reply.post));
    run.push(next);
    current = next;
  }
}

export function getPostNumberingForPostThread(postThread) {
  const numbering = new Map();
  const opThreadRun = getOpThreadRun(postThread);
  if (!opThreadRun || opThreadRun.length < 2) {
    return numbering;
  }
  opThreadRun.forEach((node, index) => {
    numbering.set(node.post.uri, {
      index: index + 1,
      count: opThreadRun.length,
    });
  });
  return numbering;
}

export function getParentPosts(postThread) {
  return flattenParents(postThread)
    .map((parent) => parent.post)
    .filter(Boolean);
}

export function replaceTopParent(postThread, newParent) {
  let current = postThread.parent;
  if (!current) {
    throw new Error("No parent found");
  }
  // If the immediate parent has no parent, it is the top
  if (!current.parent) {
    return { ...postThread, parent: newParent };
  }
  // Otherwise, traverse to find the parent whose parent is the top
  while (current.parent?.parent) {
    current = current.parent;
  }
  current.parent = newParent;
  return postThread;
}

export function getReplyPosts(postThread) {
  if (!postThread.replies) {
    return [];
  }
  return postThread.replies.map((reply) => reply.post).filter(Boolean);
}

export function getReplyRootFromPost(post) {
  // If the post is not a reply, return the post itself
  return post.record?.reply?.root ?? { uri: post.uri, cid: post.cid };
}

export function getNestedReplyPosts(postThread) {
  if (!postThread.replies) {
    return [];
  }
  const posts = [];
  for (const reply of postThread.replies) {
    if (reply.post) {
      posts.push(reply.post);
    }
    posts.push(...getNestedReplyPosts(reply));
  }
  return posts;
}

function updateNested(objOrArray, updater) {
  if (Array.isArray(objOrArray)) {
    return objOrArray.map((item) => updateNested(item, updater));
  } else if (objOrArray !== null && typeof objOrArray === "object") {
    // Apply updater to the object itself before recursing
    const updated = updater(objOrArray);
    // If updater returns a different object, stop recursion
    if (updated !== objOrArray) {
      return updated;
    }
    const newObj = {};
    for (let key in objOrArray) {
      if (Object.prototype.hasOwnProperty.call(objOrArray, key)) {
        newObj[key] = updateNested(objOrArray[key], updater);
      }
    }
    return newObj;
  } else {
    return objOrArray;
  }
}

export function replaceBlockedQuote(post, fullBlockedQuote) {
  return updateNested(post, (obj) => {
    if (
      obj.$type === "app.bsky.embed.record#viewBlocked" &&
      obj.uri === fullBlockedQuote.uri
    ) {
      return fullBlockedQuote;
    }
    return obj;
  });
}

export function markBlockedQuoteNotFound(post, uri) {
  return updateNested(post, (obj) => {
    if (obj.$type === "app.bsky.embed.record#viewBlocked" && obj.uri === uri) {
      return { ...obj, $type: "app.bsky.embed.record#viewNotFound", uri };
    }
    return obj;
  });
}

export function isBlockedPost(post) {
  return post.$type === "app.bsky.feed.defs#blockedPost";
}

export function createBlockedPost({ uri, author }) {
  return {
    $type: "app.bsky.feed.defs#blockedPost",
    uri,
    author,
    blocked: true,
  };
}

export function isNotFoundPost(post) {
  return post.$type === "app.bsky.feed.defs#notFoundPost";
}

export function createNotFoundPost(uri) {
  return {
    $type: "app.bsky.feed.defs#notFoundPost",
    uri,
  };
}

const UNAVAILABLE_POST_TYPE = "__unavailablePost";

export function isUnavailablePost(post) {
  return post.$type === UNAVAILABLE_POST_TYPE;
}

export function createUnavailablePost(uri) {
  return {
    $type: UNAVAILABLE_POST_TYPE,
    uri,
  };
}

export function isEmptyPost(post) {
  return isBlockedPost(post) || isNotFoundPost(post) || isUnavailablePost(post);
}

export function isPostView(post) {
  return post.$type === "app.bsky.feed.defs#postView";
}

const POST_EDIT_WINDOW = 5 * 60 * 1000;
// Leave time for network transit and modest clock skew before the AppView cutoff
const POST_EDIT_SAFETY_MARGIN = 10_000;
export const MIN_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_ALT_TEXT_LENGTH = 2000;
export const MAX_POST_LANGUAGES = 3;

export function isAccountOldEnoughToEdit(account, now = Date.now()) {
  const created = Date.parse(account?.createdAt);
  if (!Number.isFinite(created)) {
    return true;
  }
  return now - created >= MIN_ACCOUNT_AGE_MS;
}

export function editSecondsLeft(post, now = Date.now(), account = null) {
  const start = Date.parse(post.indexedAt);
  if (
    !Number.isFinite(start) ||
    post.editedAt ||
    post.viewer?.hasEdited ||
    post.viewer?.hasUnconfirmedEdit ||
    !post.cid ||
    typeof post.record?.text !== "string" ||
    !isAccountOldEnoughToEdit(account ?? post.author, now)
  ) {
    return 0;
  }
  return Math.max(
    0,
    Math.ceil(
      (start + POST_EDIT_WINDOW - POST_EDIT_SAFETY_MARGIN - now) / 1000,
    ),
  );
}

export function getEditableImages(record, viewEmbed = null) {
  const recordEmbed = record?.embed;
  if (!recordEmbed || typeof recordEmbed !== "object") {
    return [];
  }
  let recordImages = null;
  let viewImages = null;
  if (
    recordEmbed.$type === "app.bsky.embed.images" &&
    Array.isArray(recordEmbed.images)
  ) {
    recordImages = recordEmbed.images;
    if (Array.isArray(viewEmbed?.images)) {
      viewImages = viewEmbed.images;
    }
  } else if (
    recordEmbed.$type === "app.bsky.embed.recordWithMedia" &&
    recordEmbed.media?.$type === "app.bsky.embed.images" &&
    Array.isArray(recordEmbed.media.images)
  ) {
    recordImages = recordEmbed.media.images;
    if (Array.isArray(viewEmbed?.media?.images)) {
      viewImages = viewEmbed.media.images;
    }
  }
  if (!recordImages) {
    return [];
  }
  return recordImages.map((image, index) => ({
    index,
    alt: typeof image?.alt === "string" ? image.alt : "",
    thumb: viewImages?.[index]?.thumb || viewImages?.[index]?.fullsize || null,
    blobCid:
      image?.image?.ref?.$link ||
      (typeof image?.image?.ref === "string" ? image.image.ref : null),
  }));
}

export function applyEditableImageAlts(record, sanitizedAlts) {
  if (record?.embed?.$type === "app.bsky.embed.images") {
    return {
      ...record,
      embed: {
        ...record.embed,
        images: record.embed.images.map((image, index) => ({
          ...image,
          alt: sanitizedAlts[index],
        })),
      },
    };
  }
  if (
    record?.embed?.$type === "app.bsky.embed.recordWithMedia" &&
    record.embed.media?.$type === "app.bsky.embed.images"
  ) {
    return {
      ...record,
      embed: {
        ...record.embed,
        media: {
          ...record.embed.media,
          images: record.embed.media.images.map((image, index) => ({
            ...image,
            alt: sanitizedAlts[index],
          })),
        },
      },
    };
  }
  return record;
}

export function areSelfLabelsAdditive(existingLabels, nextValues) {
  const existing = getSelfLabelValues(existingLabels);
  const requested = Array.isArray(nextValues) ? nextValues : [];
  return existing.every((label) => requested.includes(label));
}

export function isSelfOrFollowing(profile, userDid) {
  return profile.did === userDid || profile.viewer?.following;
}

export function getReplyAuthors(reply) {
  return {
    parentAuthor: reply?.parent?.author,
    grandparentAuthor: reply?.grandparentAuthor,
    rootAuthor: reply?.root?.author,
  };
}

export function getRootUri(feedItem) {
  const reply = feedItem.reply;
  if (reply && reply.root) {
    return reply.root.uri;
  }
  return feedItem.post.uri;
}

export function isAccountLabel(label) {
  return !label.uri.endsWith("/app.bsky.actor.profile/self");
}

export function getPostLabels(post) {
  const authorLabels = (post.author?.labels || []).filter(isAccountLabel);
  const postLabels = post.labels || [];
  return [...authorLabels, ...postLabels];
}

export function isPostUri(uri) {
  if (typeof uri !== "string" || !uri.startsWith("at://")) return false;
  const parts = uri.slice("at://".length).split("/");
  if (parts.length !== 3) return false;
  const [repo, collection, rkey] = parts;
  return (
    collection === "app.bsky.feed.post" && isValidDid(repo) && isValidRkey(rkey)
  );
}

export function getPostUrisFromNotifications(notifications) {
  const postUris = [];
  const pushPostUri = (uri) => {
    if (isPostUri(uri)) {
      postUris.push(uri);
    }
  };

  for (const notification of notifications) {
    // For likes and reposts, fetch the post
    if (notification.reason === "like" || notification.reason === "repost") {
      pushPostUri(notification.reasonSubject);
    }
    // For replies, mentions and quotes, fetch the post and the parent post(s)
    else if (
      notification.reason === "reply" ||
      notification.reason === "mention" ||
      notification.reason === "quote"
    ) {
      pushPostUri(notification.uri);
      pushPostUri(notification.reasonSubject);
      pushPostUri(notification.record?.reply?.parent?.uri);
      pushPostUri(notification.record?.reply?.root?.uri);
    } else if (notification.reason === "subscribed-post") {
      pushPostUri(notification.uri);
    } else if (
      notification.reason === "like-via-repost" ||
      notification.reason === "repost-via-repost"
    ) {
      // Note, this is a post uri, not a repost uri.
      // That way, if we delete the repost, the post will still be available to display / navigate to.
      pushPostUri(notification.record.subject.uri);
    }
  }
  return unique(postUris);
}

export function getPostUriFromRepost(repost) {
  return repost.value.subject.uri;
}

export function getPostUrisFromReposts(reposts) {
  return unique(reposts.map((repost) => getPostUriFromRepost(repost)));
}

export function galleryItemsToImages(items) {
  return (items ?? [])
    .filter(
      (item) =>
        !item.$type || item.$type === "app.bsky.embed.gallery#viewImage",
    )
    .map(({ thumbnail, ...rest }) => ({ thumb: thumbnail, ...rest }));
}

function getImagesFromMediaEmbed(embed) {
  if (embed?.$type === "app.bsky.embed.images#view") {
    return embed.images;
  }
  if (embed?.$type === "app.bsky.embed.gallery#view") {
    return galleryItemsToImages(embed.items);
  }
  return [];
}

export function getImagesFromPost(post) {
  if (post?.embed?.$type === "app.bsky.embed.recordWithMedia#view") {
    return getImagesFromMediaEmbed(post.embed.media);
  }
  return getImagesFromMediaEmbed(post?.embed);
}

export function getVideoFromPost(post) {
  if (post?.embed?.$type === "app.bsky.embed.video#view") {
    return post.embed;
  }
  if (post?.embed?.$type === "app.bsky.embed.recordWithMedia#view") {
    if (post.embed.media?.$type === "app.bsky.embed.video#view") {
      return post.embed.media;
    }
  }
  return null;
}

const CHECK_MARKS_RE = /[\u2705\u2713\u2714\u2611]/gu;
const CONTROL_CHARS_RE =
  /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const MULTIPLE_SPACES_RE = /[\s][\s\u200B]+/g;

// Strip out invalid characters to match behavior of social-app
function sanitizeDisplayName(displayName) {
  return displayName
    .replace(CHECK_MARKS_RE, "")
    .replace(CONTROL_CHARS_RE, "")
    .replace(MULTIPLE_SPACES_RE, " ")
    .trim();
}

export function canBeMessaged(profile) {
  const allowIncoming = profile.associated?.chat?.allowIncoming;
  switch (allowIncoming) {
    case "none":
      return false;
    case "all":
      return true;
    case "following":
    case undefined:
      return Boolean(profile.viewer?.followedBy);
    default:
      return false;
  }
}

export function getDisplayName(profile) {
  if (profile.displayName) {
    return sanitizeDisplayName(profile.displayName);
  }
  if (profile.handle === MISSING_HANDLE) {
    return "Deleted Account";
  } else if (profile.handle === INVALID_HANDLE) {
    return "Invalid Handle";
  }
  return profile.handle;
}

export function getLastInteraction(convo) {
  // Interaction = message or reaction
  const lastMessage = convo.lastMessage;
  const lastReaction = convo.lastReaction;
  if (!lastMessage && !lastReaction) {
    return null;
  }
  if (!lastMessage) {
    return lastReaction;
  } else if (!lastReaction) {
    return lastMessage;
  } else {
    return new Date(lastMessage.sentAt) >
      new Date(lastReaction.reaction.createdAt)
      ? lastMessage
      : lastReaction;
  }
}

export function getInteractionTimestamp(interaction) {
  switch (interaction.$type) {
    case "chat.bsky.convo.defs#messageView":
    case "chat.bsky.convo.defs#deletedMessageView":
    case "chat.bsky.convo.defs#systemMessageView":
      return interaction.sentAt;
    case "chat.bsky.convo.defs#messageAndReactionView":
      return interaction.reaction.createdAt;
    default:
      console.warn(`Unknown interaction type: ${interaction.$type}`);
      return null;
  }
}

const SYSTEM_MESSAGE_DISPLAY_TEXT = {
  "chat.bsky.convo.defs#systemMessageDataAddMember":
    "Someone was added to the group",
  "chat.bsky.convo.defs#systemMessageDataRemoveMember":
    "Someone was removed from the group",
  "chat.bsky.convo.defs#systemMessageDataMemberJoin":
    "Someone joined the group",
  "chat.bsky.convo.defs#systemMessageDataMemberLeave": "Someone left the group",
  "chat.bsky.convo.defs#systemMessageDataLockConvo": "Chat locked",
  "chat.bsky.convo.defs#systemMessageDataUnlockConvo": "Chat unlocked",
  "chat.bsky.convo.defs#systemMessageDataLockConvoPermanently": "Chat ended",
  "chat.bsky.convo.defs#systemMessageDataEditGroup": "Chat title changed",
  "chat.bsky.convo.defs#systemMessageDataCreateJoinLink": "Invite link created",
  "chat.bsky.convo.defs#systemMessageDataEditJoinLink": "Invite link edited",
  "chat.bsky.convo.defs#systemMessageDataEnableJoinLink": "Invite link enabled",
  "chat.bsky.convo.defs#systemMessageDataDisableJoinLink":
    "Invite link disabled",
};

const MEMBER_SYSTEM_MESSAGE_VERBS = {
  "chat.bsky.convo.defs#systemMessageDataAddMember": "was added to the group",
  "chat.bsky.convo.defs#systemMessageDataRemoveMember":
    "was removed from the group",
  "chat.bsky.convo.defs#systemMessageDataMemberJoin": "joined the group",
  "chat.bsky.convo.defs#systemMessageDataMemberLeave": "left the group",
};

export function getSystemMessageDisplayText(
  systemMessage,
  { memberName = null } = {},
) {
  const dataType = systemMessage.data?.$type;
  if (memberName) {
    const verb = MEMBER_SYSTEM_MESSAGE_VERBS[dataType];
    if (verb) {
      return `${memberName} ${verb}`;
    }
  }
  if (
    dataType === "chat.bsky.convo.defs#systemMessageDataEditGroup" &&
    systemMessage.data.newName
  ) {
    return `Chat title changed to ${systemMessage.data.newName}`;
  }
  return SYSTEM_MESSAGE_DISPLAY_TEXT[dataType] ?? "Chat updated";
}

function getSenderDisplayName(senderDid, { currentUser, profiles }) {
  if (senderDid === currentUser?.did) {
    return "You";
  }
  const sender = profiles.find((profile) => profile.did === senderDid);
  return sender ? getDisplayName(sender) : "Someone";
}

function getEmbedPreviewText(embed) {
  if (!embed) {
    return "";
  }
  if (embed.$type === "app.bsky.embed.record#view") {
    return "(quoted post)";
  }
  return "(embedded content)";
}

export function getConvoPreviewText(
  interaction,
  { currentUser, convo, profiles },
) {
  switch (interaction.$type) {
    case "chat.bsky.convo.defs#messageView": {
      const text = interaction.text || getEmbedPreviewText(interaction.embed);
      if (isGroupConvo(convo)) {
        const senderName = getSenderDisplayName(interaction.sender.did, {
          currentUser,
          profiles,
        });
        return `${senderName}: ${text}`;
      }
      return interaction.sender.did === currentUser?.did
        ? "You: " + text
        : text;
    }
    case "chat.bsky.convo.defs#messageAndReactionView": {
      let text = "";
      if (interaction.message) {
        text = interaction.message.text
          ? '"' + interaction.message.text + '"'
          : getEmbedPreviewText(interaction.message.embed);
      }
      const displayName = getSenderDisplayName(
        interaction.reaction.sender.did,
        { currentUser, profiles },
      );
      return `${displayName} reacted ${interaction.reaction.value} to ${text}`;
    }
    case "chat.bsky.convo.defs#deletedMessageView":
      return "Deleted message";
    case "chat.bsky.convo.defs#systemMessageView": {
      const memberDid = interaction.data?.member?.did;
      const memberProfile = memberDid
        ? profiles.find((profile) => profile.did === memberDid)
        : null;
      return getSystemMessageDisplayText(interaction, {
        memberName: memberProfile ? getDisplayName(memberProfile) : null,
      });
    }
    default:
      console.warn(`Unknown interaction type: ${interaction.$type}`);
      return "";
  }
}

export function getInteractionProfileDids(interaction) {
  if (!interaction) {
    return [];
  }
  return [
    interaction.sender?.did,
    interaction.message?.sender?.did,
    interaction.reaction?.sender?.did,
    interaction.data?.member?.did,
    interaction.data?.addedBy?.did,
    ...(interaction.reactions?.map((reaction) => reaction.sender?.did) ?? []),
    ...(interaction.message?.reactions?.map(
      (reaction) => reaction.sender?.did,
    ) ?? []),
  ].filter(Boolean);
}

// Group reactions by value
// Returns: [{ value, senders, count }, ...]
export function groupReactions(reactions) {
  const groups = new Map();
  for (const reaction of reactions || []) {
    const existing = groups.get(reaction.value);
    if (existing) {
      existing.senders.push(reaction.sender);
      existing.count += 1;
    } else {
      groups.set(reaction.value, {
        value: reaction.value,
        senders: [reaction.sender],
        count: 1,
      });
    }
  }
  return [...groups.values()];
}

export function getGroupConvoDetails(convo) {
  if (convo.kind?.$type === "chat.bsky.convo.defs#groupConvo") {
    return convo.kind;
  }
  return null;
}

export function isGroupConvo(convo) {
  return getGroupConvoDetails(convo) !== null;
}

export function getGroupConvoOwner(convo) {
  // The owner may have left the group, in which case there is no owner
  return (
    convo.members.find(
      (member) =>
        member.kind?.$type === "chat.bsky.actor.defs#groupConvoMember" &&
        member.kind.role === "owner",
    ) ?? null
  );
}

export function getLastInteractionTimestamp(convo) {
  const lastInteraction = getLastInteraction(convo);
  if (!lastInteraction) {
    return null;
  }
  return getInteractionTimestamp(lastInteraction);
}

export function doHideAuthorOnUnauthenticated(author) {
  const authorLabels = author.labels || [];
  return authorLabels.some((label) => label.val === "!no-unauthenticated");
}

export function isAutomatedAccount(profile) {
  const labels = profile?.labels || [];
  return labels.some((label) => label.val === "bot");
}

export function sanitizePronouns(pronouns) {
  return (pronouns ?? "").trim();
}

export function isLabelerProfile(profile) {
  return profile.associated?.labeler;
}

export function getLabelNameAndDescription(
  labelDefinition,
  preferredLang = "en",
) {
  const defaultName = labelDefinition.identifier;
  if (!labelDefinition.locales || labelDefinition.locales.length === 0) {
    return { name: defaultName, description: "" };
  }
  const locale =
    labelDefinition.locales.find((l) => l.lang === preferredLang) ||
    labelDefinition.locales[0];
  return {
    name: locale.name || defaultName,
    description: locale.description || "",
  };
}

export function getModerationWarningLabelName(labelDefinition) {
  if (
    labelDefinition.identifier === "porn" ||
    labelDefinition.identifier === "sexual"
  ) {
    return "Adult Content";
  }
  return getLabelNameAndDescription(labelDefinition).name;
}

export function isSelfLabel(label) {
  const subjectDid = label.uri.startsWith("did:")
    ? label.uri
    : parseUri(label.uri).repo;
  return label.src === subjectDid;
}

export function getLabelerForLabel(label, labelers) {
  const matchingLabeler = labelers.find(
    (labeler) => labeler.creator.did === label.src,
  );
  return matchingLabeler ?? null;
}

export function getDefinitionForLabel(label, labeler) {
  return labeler.policies.labelValueDefinitions.find(
    (definition) => definition.identifier === label.val,
  );
}

export function isBadgeLabel(labelDefinition) {
  return !(
    labelDefinition.blurs === "media" || labelDefinition.blurs === "content"
  );
}

export function getDefaultLabelSetting(labelDefinition) {
  const defaultSetting = labelDefinition.defaultSetting;
  if (!defaultSetting || !["ignore", "warn", "hide"].includes(defaultSetting)) {
    return "warn";
  }
  return defaultSetting;
}

// https://docs.bsky.app/docs/advanced-guides/moderation
export const GLOBAL_LABELS = [
  {
    identifier: "!hide",
    configurable: false,
    defaultSetting: "hide",
    blurs: "content",
    severity: "alert",
    locales: [
      {
        lang: "en",
        name: "Content Hidden",
        description: "This content has been hidden by the moderators.",
      },
    ],
  },
  {
    identifier: "!warn",
    configurable: false,
    defaultSetting: "warn",
    blurs: "content",
    severity: "alert",
    locales: [
      {
        lang: "en",
        name: "Content Warning",
        description:
          "This content has received a general warning from moderators.",
      },
    ],
  },
  // Self-label values (users can apply to their own content)
  {
    identifier: "porn",
    configurable: true,
    defaultSetting: "hide",
    blurs: "media",
    severity: "none",
    adultOnly: true,
    locales: [
      {
        lang: "en",
        name: "Adult Content",
        description: "Explicit sexual images.",
      },
    ],
  },
  {
    identifier: "sexual",
    configurable: true,
    defaultSetting: "warn",
    blurs: "media",
    severity: "none",
    adultOnly: true,
    locales: [
      {
        lang: "en",
        name: "Sexually Suggestive",
        description: "Does not include nudity.",
      },
    ],
  },
  {
    identifier: "nudity",
    configurable: true,
    defaultSetting: "ignore",
    blurs: "media",
    severity: "none",
    locales: [
      {
        lang: "en",
        name: "Non-sexual Nudity",
        description: "E.g. artistic nudes.",
      },
    ],
  },
  {
    identifier: "graphic-media",
    configurable: true,
    defaultSetting: "warn",
    blurs: "media",
    severity: "none",
    adultOnly: true,
    locales: [
      {
        lang: "en",
        name: "Graphic Media",
        description: "Explicit or potentially disturbing media.",
      },
    ],
  },
  // Legacy label (maps to graphic-media)
  {
    identifier: "gore",
    configurable: true,
    defaultSetting: "warn",
    blurs: "media",
    severity: "none",
    adultOnly: true,
    locales: [
      {
        lang: "en",
        name: "Graphic Media",
        description: "Explicit or potentially disturbing media.",
      },
    ],
  },
];

export function getGlobalLabelDefinition(labelValue) {
  return GLOBAL_LABELS.find((label) => label.identifier === labelValue) ?? null;
}

export function isGlobalLabel(labelValue) {
  return GLOBAL_LABELS.some((label) => label.identifier === labelValue);
}

export function isPinnedPost(feedItem) {
  return feedItem.reason?.$type === "app.bsky.feed.defs#reasonPin";
}

// Normalize allow settings to array
// - null/undefined allow (or no record) -> [{ type: "everybody" }]
// - empty allow array -> [{ type: "nobody" }]
// - otherwise one entry per rule:
//   { type: "mention" | "followers" | "following" }
//   { type: "list", list: <at-uri> }
//   { type: "unknown", raw: <rule> }
export function normalizeThreadgateAllowSettings(allow) {
  if (isNil(allow)) {
    return [{ type: "everybody" }];
  }
  if (allow.length === 0) {
    return [{ type: "nobody" }];
  }
  return allow.map((rule) => {
    switch (rule.$type) {
      case "app.bsky.feed.threadgate#mentionRule":
        return { type: "mention" };
      case "app.bsky.feed.threadgate#followerRule":
        return { type: "followers" };
      case "app.bsky.feed.threadgate#followingRule":
        return { type: "following" };
      case "app.bsky.feed.threadgate#listRule":
        return { type: "list", list: rule.list };
      default:
        return { type: "unknown", raw: rule };
    }
  });
}

export function buildThreadgateAllowFromNormalized(settings) {
  if (settings.some((setting) => setting.type === "everybody")) {
    return null;
  }
  if (settings.some((setting) => setting.type === "nobody")) {
    return [];
  }
  return settings.map((setting) => {
    switch (setting.type) {
      case "mention":
        return { $type: "app.bsky.feed.threadgate#mentionRule" };
      case "followers":
        return { $type: "app.bsky.feed.threadgate#followerRule" };
      case "following":
        return { $type: "app.bsky.feed.threadgate#followingRule" };
      case "list":
        return {
          $type: "app.bsky.feed.threadgate#listRule",
          list: setting.list,
        };
      case "unknown":
        return setting.raw;
      default:
        throw new Error(`Unknown threadgate setting type: ${setting.type}`);
    }
  });
}

const DISABLE_EMBEDDING_RULE_TYPE = "app.bsky.feed.postgate#disableRule";

export function hasDisableEmbeddingRule(embeddingRules) {
  return !!embeddingRules?.some(
    (rule) => rule.$type === DISABLE_EMBEDDING_RULE_TYPE,
  );
}

export function buildPostgateEmbeddingRules(quotesEnabled) {
  return quotesEnabled ? null : [{ $type: DISABLE_EMBEDDING_RULE_TYPE }];
}

export const ADULT_SELF_LABELS = ["sexual", "nudity", "porn"];
export const OTHER_SELF_LABELS = ["graphic-media"];

export function getSelfLabelValues(labels) {
  return labels ? labels.values.map((label) => label.val) : [];
}

export function buildSelfLabels(values) {
  if (values.length === 0) {
    return null;
  }
  return {
    $type: "com.atproto.label.defs#selfLabels",
    values: values.map((val) => ({ val })),
  };
}

export function toggleSelfLabelInGroup(values, group, value) {
  const remaining = values.filter((existing) => !group.includes(existing));
  return values.includes(value) ? remaining : [...remaining, value];
}

export const MAX_DETACHED_EMBEDDING_URIS = 50;

export const MAX_HIDDEN_REPLIES = 300;

export function isThreadRootAuthor(post, did) {
  const rootUri = post.record?.reply?.root?.uri;
  return !!rootUri && parseUri(rootUri).repo === did;
}

export function createDetachedQuote(uri) {
  return { $type: "app.bsky.embed.record#viewDetached", uri, detached: true };
}

// Returns the quote embed of `post` if it embeds a post authored by `did`,
// as `{ uri, isDetached }`, or null otherwise.
export function getOwnQuoteEmbed(post, did) {
  const quotedPost = getQuotedPost(post);
  if (!quotedPost) {
    return null;
  }
  if (quotedPost.$type === "app.bsky.embed.record#viewDetached") {
    return parseUri(quotedPost.uri).repo === did
      ? { uri: quotedPost.uri, isDetached: true }
      : null;
  }
  if (
    quotedPost.$type === "app.bsky.embed.record#viewRecord" &&
    quotedPost.author?.did === did
  ) {
    return { uri: quotedPost.uri, isDetached: false };
  }
  return null;
}

export function replaceQuotedPost(post, quotedPost) {
  const embed = post.embed;
  if (embed?.$type === "app.bsky.embed.record#view") {
    return { ...post, embed: { ...embed, record: quotedPost } };
  }
  if (embed?.$type === "app.bsky.embed.recordWithMedia#view") {
    return {
      ...post,
      embed: { ...embed, record: { ...embed.record, record: quotedPost } },
    };
  }
  return post;
}

// Adds a feed item to the beginning of a feed, preserving pinned post position.
export function addFeedItemToFeed(feedItem, feed) {
  const newFeed = [];
  const pinnedPost = feed.find((item) => isPinnedPost(item));
  if (pinnedPost) {
    newFeed.push(pinnedPost);
  }
  newFeed.push(feedItem);
  newFeed.push(...feed.filter((item) => !isPinnedPost(item)));
  return newFeed;
}

// Returns a new feed with the given post pinned to the top. Any previously
// pinned item is unpinned. If the post is already in the feed it's removed
// from its old position, otherwise a new feed item is created.
export function pinPostInFeed(feed, post) {
  const reasonPin = { $type: "app.bsky.feed.defs#reasonPin" };
  const unpinned = feed
    .filter((item) => item.post?.uri !== post.uri)
    .map((item) =>
      isPinnedPost(item) ? { ...item, reason: undefined } : item,
    );
  return [{ post, reason: reasonPin }, ...unpinned];
}

// Returns a new feed with the given post unpinned. The item is left in place
// (a follow-up feed reload will move it to its natural chronological position).
export function unpinPostInFeed(feed, post) {
  return feed.map((item) =>
    isPinnedPost(item) && item.post?.uri === post.uri
      ? { ...item, reason: undefined }
      : item,
  );
}

export function canReplyToPost(post) {
  if (isBlockedPost(post) || isNotFoundPost(post) || isUnavailablePost(post)) {
    return false;
  }
  if (post.viewer?.replyDisabled) {
    return false;
  }
  return true;
}

function replaceEmbed(post, embed) {
  if (post.embeds) {
    return { ...post, embeds: [embed, ...post.embeds.slice(1)] };
  }
  return { ...post, embed };
}

function transformQuote(post, updater) {
  const embed = post.embeds ? post.embeds[0] : post.embed;
  if (!embed) return post;
  if (embed.$type === "app.bsky.embed.record#view") {
    const updated = updater(embed.record);
    if (updated === embed.record) return post;
    return replaceEmbed(post, { ...embed, record: updated });
  }
  if (embed.$type === "app.bsky.embed.recordWithMedia#view") {
    const updated = updater(embed.record.record);
    if (updated === embed.record.record) return post;
    return replaceEmbed(post, {
      ...embed,
      record: { ...embed.record, record: updated },
    });
  }
  return post;
}

// Up to two levels deep
export function transformNestedQuotes(post, transform) {
  return transformQuote(post, (quotedPost) => {
    const updatedQuote = transform(quotedPost);
    return transformQuote(updatedQuote, (nestedQuotedPost) =>
      transform(nestedQuotedPost),
    );
  });
}

export function isInAppLinkHostname(hostname) {
  return (
    hostname === window.location.hostname ||
    IN_APP_LINK_DOMAINS.includes(hostname)
  );
}

// Display form of a link's host, e.g. "https://www.twitch.tv/x" -> "twitch.tv"
export function getDisplayDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function isAllowedLiveHost(url) {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return false;
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return false;
  }
  const hostname = parsedUrl.hostname.toLowerCase();
  return LIVE_ALLOWED_SERVICES.some(
    ({ domain }) => hostname === domain || hostname.endsWith("." + domain),
  );
}

export function isStatusValid(statusView) {
  if (!statusView || typeof statusView !== "object") return false;
  if (statusView.status !== "app.bsky.actor.status#live") return false;
  if (!statusView.uri || !statusView.expiresAt) return false;
  if (statusView.embed?.$type !== "app.bsky.embed.external#view") return false;
  const externalUri = statusView.embed.external?.uri;
  return !!externalUri && isAllowedLiveHost(externalUri);
}

const CHAT_INVITE_PATH_REGEX = /^\/chat\/([a-zA-Z0-9]{7,10})$/;

export function getInviteCodeFromUrl(url) {
  if (!url) return null;
  let pathname;
  try {
    const parsed = new URL(
      url.startsWith("/") ? `https://bsky.app${url}` : url,
    );
    if (!url.startsWith("/") && !isInAppLinkHostname(parsed.hostname)) {
      return null;
    }
    pathname = parsed.pathname;
  } catch {
    return null;
  }
  return pathname.match(CHAT_INVITE_PATH_REGEX)?.[1] ?? null;
}

export function isInviteLinkUrl(url) {
  return getInviteCodeFromUrl(url) !== null;
}

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]+$/;
const YOUTUBE_HOSTNAMES = [
  "www.youtube.com",
  "youtube.com",
  "m.youtube.com",
  "music.youtube.com",
];

export function parseYouTubeVideoFromUrl(url) {
  if (!url) return null;
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }
  let videoId = null;
  let isShort = false;
  if (parsedUrl.hostname === "youtu.be") {
    videoId = parsedUrl.pathname.split("/")[1];
  } else if (YOUTUBE_HOSTNAMES.includes(parsedUrl.hostname)) {
    const [, page, pathVideoId] = parsedUrl.pathname.split("/");
    isShort = page === "shorts";
    if (isShort || page === "live") {
      videoId = pathVideoId;
    } else {
      videoId = parsedUrl.searchParams.get("v");
    }
  }
  if (!videoId || !YOUTUBE_VIDEO_ID_REGEX.test(videoId)) return null;
  const startTime = parseYouTubeStartTime(parsedUrl.searchParams.get("t"));
  return { videoId, startTime, isShort };
}

function parseYouTubeStartTime(rawValue) {
  if (!rawValue) return 0;
  const match = rawValue.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!match || !(match[1] || match[2] || match[3])) return 0;
  const [, hours, minutes, seconds] = match;
  return (
    Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0)
  );
}

export function isVideoLink(url) {
  return parseYouTubeVideoFromUrl(url) !== null;
}

export function getJoinLinkCodeFromEmbed(embed) {
  if (embed?.$type === "chat.bsky.embed.joinLink#view") {
    return embed.joinLinkPreview?.code ?? null;
  }
  if (embed?.$type === "app.bsky.embed.external#view") {
    return getInviteCodeFromUrl(embed.external?.uri);
  }
  return null;
}

export function getJoinLinkCodesFromPosts(posts) {
  return (posts ?? [])
    .map((post) => getJoinLinkCodeFromEmbed(post?.embed))
    .filter(Boolean);
}

export function getJoinLinkCodesFromMessages(messages) {
  return (messages ?? [])
    .map((message) => getJoinLinkCodeFromEmbed(message?.embed))
    .filter(Boolean);
}

export function attachJoinLinkPreviewToEmbed(embed, preview) {
  if (embed?.$type === "chat.bsky.embed.joinLink#view") {
    if (preview === embed.joinLinkPreview) return null;
    return { ...embed, joinLinkPreview: preview };
  }
  if (embed?.$type === "app.bsky.embed.external#view") {
    return {
      $type: "chat.bsky.embed.joinLink#view",
      joinLinkPreview: preview,
    };
  }
  return null;
}

const JOIN_LINK_PREVIEW_TYPE = "chat.bsky.group.defs#joinLinkPreviewView";

export function isAvailableJoinLinkPreview(preview) {
  return preview?.$type === JOIN_LINK_PREVIEW_TYPE;
}

export function getPostsFromPostThread(postThread) {
  const posts = [];
  if (postThread.post) {
    posts.push(postThread.post);
  }
  posts.push(...getParentPosts(postThread));
  posts.push(...getNestedReplyPosts(postThread));
  return unique(posts, { by: "uri" });
}

export function getPostsFromFeed(feed) {
  const posts = [];
  for (const feedItem of feed.feed) {
    posts.push(feedItem.post);
    if (feedItem.reply) {
      const root = feedItem.reply.root;
      if (root.$type === "app.bsky.feed.defs#postView") {
        posts.push(root);
      }
      const parent = feedItem.reply.parent;
      if (parent.$type === "app.bsky.feed.defs#postView") {
        posts.push(parent);
      }
    }
  }
  return unique(posts, { by: "uri" });
}

export function getRepostersFromFeed(feed) {
  return feed.feed
    .map((feedItem) => feedItem.reason?.by)
    .filter((profile) => !isNil(profile));
}

export function getImagesFromDraftPost(draftPost) {
  const items = draftPost.embedGallery?.items ?? draftPost.embedImages ?? [];
  return items.filter((item) => item.localRef?.path);
}

export function getLocalRefsFromDraft(draft) {
  const refs = [];
  for (const draftPost of draft.posts ?? []) {
    for (const image of getImagesFromDraftPost(draftPost)) {
      refs.push(image.localRef.path);
    }
    for (const video of draftPost.embedVideos ?? []) {
      if (video.localRef?.path) {
        refs.push(video.localRef.path);
      }
    }
  }
  return refs;
}

export const MAX_PROFILE_LINKS = 10;
export const MAX_PROFILE_LINK_TITLE_LENGTH = 30;

// Same list as social-app
const LINK_SHORTENER_DOMAINS = [
  "aceimg.in",
  "acel.me",
  "adf.ly",
  "bit.ly",
  "bitly.com",
  "bl.ink",
  "buff.ly",
  "clck.ru",
  "cutt.ly",
  "fc-lc.xyz",
  "goo.gl",
  "goto.now",
  "is.gd",
  "link2.fm",
  "ln.run",
  "lnk.ua",
  "lnkd.in",
  "n9.cl",
  "onlylinks.cc",
  "ow.ly",
  "psee.io",
  "rb.gy",
  "rebrand.ly",
  "rg.by",
  "s.id",
  "short.do",
  "short.gy",
  "shorten.as",
  "shorten.ee",
  "shorten.is",
  "shorten.so",
  "shorten.tv",
  "shorten.world",
  "shorter.me",
  "shortn.icu",
  "shorturl.at",
  "shorturl.lt",
  "shorturl.ly",
  "slicedrve.in",
  "slnt.to",
  "smarturl.lt",
  "smarturl.my",
  "sprl.me",
  "sw.run",
  "t.co",
  "t.ly",
  "tiny.cc",
  "tinyurl.com",
  "urlr.me",
  "v.gd",
  "vdey.in",
  "videy.at",
  "videy.lt",
  "videy.my",
  "x.gd",
  "zig.ht",
];

function parseWebUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return parsed.protocol === "https:" || parsed.protocol === "http:"
    ? parsed
    : null;
}

function isShortenerLink(url) {
  const host = parseWebUrl(url)?.hostname.toLowerCase();
  if (!host) return false;
  return LINK_SHORTENER_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

function isInsecureLink(url) {
  return parseWebUrl(url)?.protocol === "http:";
}

function isShowableProfileLink(url, seenUrls) {
  if (!parseWebUrl(url)) return false;
  const normalized = normalizeUrl(url);
  if (
    !normalized ||
    seenUrls.has(normalized) ||
    isShortenerLink(normalized) ||
    isInsecureLink(normalized)
  ) {
    return false;
  }
  seenUrls.add(normalized);
  return true;
}

function profileLinkTitle(title) {
  const trimmed = title?.trim();
  if (!trimmed) return null;
  return truncateGraphemes(trimmed, MAX_PROFILE_LINK_TITLE_LENGTH).trim();
}

export function profileLinksFromViews(linkViews) {
  const links = [];
  const seenUrls = new Set();
  for (const linkView of linkViews) {
    if (links.length >= MAX_PROFILE_LINKS) break;
    if (!isShowableProfileLink(linkView.url, seenUrls)) continue;
    links.push({
      url: linkView.url,
      title: profileLinkTitle(linkView.title),
      icon: null,
      iconUrl: linkView.icon ?? null,
      uri: linkView.uri,
      cid: linkView.cid,
    });
  }
  return links;
}

export function profileLinksFromRecords(did, refs, records) {
  const recordsByUri = new Map(records.map((record) => [record.uri, record]));
  const links = [];
  const seenUrls = new Set();
  for (const ref of refs) {
    if (links.length >= MAX_PROFILE_LINKS) break;
    const record = recordsByUri.get(ref.uri);
    if (!record || !isShowableProfileLink(record.value.url, seenUrls)) {
      continue;
    }
    const icon = record.value.icon ?? null;
    links.push({
      url: record.value.url,
      title: profileLinkTitle(record.value.title),
      icon,
      iconUrl: icon
        ? buildCdnUrl("avatar_thumbnail", did, icon.ref.$link, "png")
        : null,
      uri: record.uri,
      cid: record.cid,
    });
  }
  return links;
}

function blobCid(blob) {
  return blob?.ref?.$link ?? null;
}

export function isSameProfileLink(a, b) {
  return (
    a.url === b.url &&
    a.title === b.title &&
    a.uri === b.uri &&
    blobCid(a.icon) === blobCid(b.icon)
  );
}

export function isSameProfileLinkList(a, b) {
  return (
    a.length === b.length && a.every((link, i) => isSameProfileLink(link, b[i]))
  );
}

export function getProfileLinkLabel(link) {
  return link.title || getDisplayDomain(link.url);
}

export function formatProfileLinkUrl(url) {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

export function validateProfileLinkInput(input, otherUrls) {
  const trimmed = input.trim();
  if (!trimmed) return { url: null, error: "empty" };
  if (/^http:/i.test(trimmed)) return { url: null, error: "insecure" };
  const url = normalizeUrl(trimmed);
  if (!url) return { url: null, error: "invalid" };
  if (isInsecureLink(url)) return { url, error: "insecure" };
  if (isShortenerLink(url)) return { url, error: "shortener" };
  if (otherUrls.some((otherUrl) => normalizeUrl(otherUrl) === url)) {
    return { url, error: "duplicate" };
  }
  return { url, error: null };
}

export function isValidGif(gif) {
  const tinygif = gif?.media_formats?.tinygif;
  return (
    typeof gif?.id === "string" &&
    gif.id.length > 0 &&
    typeof tinygif?.url === "string" &&
    Array.isArray(tinygif.dims) &&
    tinygif.dims.length === 2
  );
}

// Reduces a provider gif object to the fields the app reads, so stored
// recents (synced via preferences) stay small
export function createMinimalGifObject(gif) {
  const formats = gif.media_formats;
  const trimmedFormats = {};
  for (const formatName of ["gif", "tinygif"]) {
    const format = formats[formatName];
    if (format) {
      trimmedFormats[formatName] = { url: format.url, dims: format.dims };
    }
  }
  for (const formatName of ["preview", "mp4", "webm"]) {
    const format = formats[formatName];
    if (format) {
      trimmedFormats[formatName] = { url: format.url };
    }
  }
  return {
    id: gif.id,
    title: gif.title,
    content_description: gif.content_description,
    media_formats: trimmedFormats,
  };
}

const MAX_RECENT_SEARCHES = 5;
const MAX_RECENT_SEARCH_PROFILES = 10;
const MAX_RECENT_SEARCH_QUERY_LENGTH = 300;
const MAX_RECENT_GIFS = 20;

export function readSearchHistory(history) {
  return {
    searches: arrayOrEmpty(history.searches)
      .filter(
        (entry) => typeof entry?.q === "string" && entry.q.trim().length > 0,
      )
      .map((entry) => ({
        ...entry,
        ts: Number(entry.ts) || 0,
        filters: pickActiveSearchFilters(entry.filters),
      }))
      .slice(0, MAX_RECENT_SEARCHES),
    profiles: arrayOrEmpty(history.profiles)
      .filter((did) => typeof did === "string" && did.length > 0)
      .slice(0, MAX_RECENT_SEARCH_PROFILES),
  };
}

export function addRecentSearch(history, q, filters = {}) {
  const query = (q ?? "").trim().slice(0, MAX_RECENT_SEARCH_QUERY_LENGTH);
  if (!query) {
    return history;
  }
  const activeFilters = pickActiveSearchFilters(filters);
  const newEntry = { q: query, ts: Date.now() };
  if (hasActiveSearchFilters(activeFilters)) {
    newEntry.filters = activeFilters;
  }
  const searches = withoutRecentSearch(history.searches, query, activeFilters);
  return {
    ...history,
    searches: [newEntry, ...searches].slice(0, MAX_RECENT_SEARCHES),
  };
}

export function removeRecentSearch(history, q, filters = {}) {
  return {
    ...history,
    searches: withoutRecentSearch(history.searches, q, filters),
  };
}

export function addRecentSearchProfile(history, did) {
  if (typeof did !== "string" || did.length === 0) {
    return history;
  }
  const profiles = history.profiles.filter((existing) => existing !== did);
  return {
    ...history,
    profiles: [did, ...profiles].slice(0, MAX_RECENT_SEARCH_PROFILES),
  };
}

export function removeRecentSearchProfiles(history, dids) {
  const removedSet = new Set(dids);
  return {
    ...history,
    profiles: history.profiles.filter((did) => !removedSet.has(did)),
  };
}

export function readGifHistory(gifs) {
  return arrayOrEmpty(gifs).filter(isValidGif).slice(0, MAX_RECENT_GIFS);
}

export function addRecentGif(gifs, gif) {
  if (!isValidGif(gif)) {
    return gifs;
  }
  const rest = gifs.filter((entry) => entry.id !== gif.id);
  return [createMinimalGifObject(gif), ...rest].slice(0, MAX_RECENT_GIFS);
}
