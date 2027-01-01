import { getRKey, parseUri, hasValidHandle } from "/js/dataHelpers.js";
import { isNil, unique } from "/js/utils.js";
import { APP_HOST, NOTIFICATION_ACTIVITY_MAX_POSTS } from "/js/config.js";

function encodePathSegment(segment) {
  return encodeURIComponent(segment).replace(/%3A/g, ":").replace(/%40/g, "@");
}

function profileIdentifier(profile) {
  return hasValidHandle(profile) ? profile.handle : profile.did;
}

export function linkToHashtag(hashtag) {
  return `/hashtag/${encodePathSegment(hashtag)}`;
}

export function linkToProfile(profile) {
  return `/profile/${encodePathSegment(profileIdentifier(profile))}`;
}

export function linkToProfileByDid(did) {
  return `/profile/${encodePathSegment(did)}`;
}

export function linkToLabeler(labeler) {
  return linkToProfile(labeler.creator);
}

export function linkToLabelerLikes(profile) {
  return `${linkToProfile(profile)}/labeler/liked-by`;
}

export function linkToPost(post) {
  return `/profile/${encodePathSegment(profileIdentifier(post.author))}/post/${encodePathSegment(getRKey(post))}`;
}

export function linkToPostFromUri(postUri) {
  const { repo, rkey } = parseUri(postUri);
  return `/profile/${encodePathSegment(repo)}/post/${encodePathSegment(rkey)}`;
}

export function linkToPostLikes(post) {
  return `/profile/${encodePathSegment(profileIdentifier(post.author))}/post/${encodePathSegment(getRKey(post))}/likes`;
}

export function linkToPostQuotes(post) {
  return `/profile/${encodePathSegment(profileIdentifier(post.author))}/post/${encodePathSegment(getRKey(post))}/quotes`;
}

export function linkToPostReposts(post) {
  return `/profile/${encodePathSegment(profileIdentifier(post.author))}/post/${encodePathSegment(getRKey(post))}/reposts`;
}

export function linkToProfileFollowers(profile) {
  return `/profile/${encodePathSegment(profileIdentifier(profile))}/followers`;
}

export function linkToProfileFollowing(profile) {
  return `/profile/${encodePathSegment(profileIdentifier(profile))}/following`;
}

export function linkToProfileKnownFollowers(profile) {
  return `/profile/${encodePathSegment(profileIdentifier(profile))}/known-followers`;
}

export function linkToFeed(feedGenerator) {
  return `/profile/${encodePathSegment(profileIdentifier(feedGenerator.creator))}/feed/${encodePathSegment(
    getRKey(feedGenerator),
  )}`;
}

export function linkToList(list) {
  return `/profile/${encodePathSegment(profileIdentifier(list.creator))}/lists/${encodePathSegment(
    getRKey(list),
  )}`;
}

export function linkToListFromUri(listUri) {
  const { repo, rkey } = parseUri(listUri);
  return `/profile/${encodePathSegment(repo)}/lists/${encodePathSegment(rkey)}`;
}

export function linkToStarterPack(starterPack) {
  const creator = profileIdentifier(starterPack.creator);
  const rkey = getRKey(starterPack);
  return `/profile/${encodePathSegment(creator)}/starter-pack/${encodePathSegment(rkey)}`;
}

export function linkToSearchPostsByProfile(profile) {
  const query = new URLSearchParams();
  query.set("author", hasValidHandle(profile) ? profile.handle : profile.did);
  query.set("tab", "top");
  return `/search?${query.toString()}`;
}

export function linkToSearchOwnPosts() {
  const query = new URLSearchParams();
  query.set("from", "me");
  query.set("tab", "top");
  return `/search?${query.toString()}`;
}

export function linkToNotificationActivity(postUris) {
  const query = new URLSearchParams();
  query.set(
    "posts",
    unique(postUris).slice(0, NOTIFICATION_ACTIVITY_MAX_POSTS).join(","),
  );
  return `/notifications/activity?${query.toString()}`;
}

function getPermalinkOrigin() {
  return "https://bsky.app";
}

export function getPermalinkForPost(post) {
  return getPermalinkOrigin() + linkToPost(post);
}

export function getPermalinkForProfile(profile) {
  return getPermalinkOrigin() + linkToProfile(profile);
}

export function getPermalinkForHashtag(hashtag) {
  return getPermalinkOrigin() + linkToHashtag(hashtag);
}

export function getPermalinkForFeed(feedGenerator) {
  return getPermalinkOrigin() + linkToFeed(feedGenerator);
}

export function getPermalinkForFeedUri(feedUri) {
  const { repo, rkey } = parseUri(feedUri);
  return `${getPermalinkOrigin()}/profile/${encodePathSegment(repo)}/feed/${encodePathSegment(rkey)}`;
}

export function getPermalinkForList(list) {
  return getPermalinkOrigin() + linkToList(list);
}

export function getPermalinkForStarterPack(starterPack) {
  const creator = profileIdentifier(starterPack.creator);
  const rkey = getRKey(starterPack);
  return `${getPermalinkOrigin()}/starter-pack/${encodePathSegment(creator)}/${encodePathSegment(rkey)}`;
}

export function getPermalinkForConvo(convoId) {
  return `${getPermalinkOrigin()}/messages/${encodePathSegment(convoId)}`;
}

export function linkToGroupChatDetails(convoId) {
  return `/messages/${encodePathSegment(convoId)}/settings`;
}

export function linkToPluginSettings(pluginId) {
  return `/plugin/${encodePathSegment(pluginId)}/settings`;
}

export function linkToCommunityPlugin(pluginId) {
  return `/plugins/community/${encodePathSegment(pluginId)}`;
}

export function getPermalinkForCommunityPlugin(pluginId) {
  return `https://${APP_HOST}${linkToCommunityPlugin(pluginId)}`;
}

export function linkToLogin({ query = {} } = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (isNil(value)) continue;
    params.set(key, String(value));
  }
  const { pathname, search, hash } = window.location;
  if (pathname !== "/login" && pathname !== "/") {
    params.set("returnTo", pathname + search + hash);
  }
  const queryString = params.toString();
  return queryString ? "/login?" + queryString : "/login";
}

export function validateReturnToParam(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/")) {
    return null;
  }
  const { origin } = window.location;
  let parsed = null;
  try {
    parsed = new URL(raw, origin);
  } catch {
    return null;
  }
  if (parsed.origin !== origin) {
    return null;
  }
  const normalized = parsed.pathname + parsed.search + parsed.hash;
  if (normalized.startsWith("//")) {
    return null;
  }
  return normalized;
}
