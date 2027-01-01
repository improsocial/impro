const TID_ALPHABET = "234567abcdefghijklmnopqrstuvwxyz";

export function createTid(dateString) {
  let tid = BigInt(new Date(dateString).getTime()) * 1000n;
  tid = tid << 10n;
  let result = "";
  for (let i = 0; i < 13; i++) {
    const remainder = tid % 32n;
    result = TID_ALPHABET[Number(remainder)] + result;
    tid = tid / 32n;
  }
  return result;
}

function createTestUserMember() {
  return {
    did: "did:plc:testuser123",
    handle: "testuser.bsky.social",
    displayName: "Test User",
    avatar: "",
    viewer: { muted: false, blockedBy: false },
    labels: [],
    createdAt: "2025-01-01T00:00:00.000Z",
  };
}

export function createConvo({
  id,
  otherMember,
  lastMessage,
  status = "accepted",
  unreadCount = 0,
  muted = false,
}) {
  return {
    id,
    rev: "rev" + id,
    members: [createTestUserMember(), otherMember],
    status,
    unreadCount,
    muted,
    lastMessage: lastMessage || undefined,
  };
}

export function createGroupConvo({
  id,
  name,
  otherMembers,
  lastMessage,
  status = "accepted",
  unreadCount = 0,
  lockStatus = "unlocked",
  memberCount,
  ownerDid,
  muted = false,
}) {
  let members = [createTestUserMember(), ...otherMembers];
  if (ownerDid) {
    members = members.map((member) => ({
      ...member,
      kind: {
        $type: "chat.bsky.actor.defs#groupConvoMember",
        role: member.did === ownerDid ? "owner" : "standard",
      },
    }));
  }
  return {
    id,
    rev: "rev" + id,
    members,
    status,
    unreadCount,
    muted,
    lastMessage: lastMessage || undefined,
    kind: {
      $type: "chat.bsky.convo.defs#groupConvo",
      name,
      memberCount: memberCount ?? otherMembers.length + 1,
      memberLimit: 100,
      lockStatus,
      createdAt: "2025-01-01T00:00:00.000Z",
    },
  };
}

export function createGroupConvoMember({
  profile,
  role = "standard",
  addedBy,
}) {
  return {
    ...profile,
    kind: {
      $type: "chat.bsky.actor.defs#groupConvoMember",
      role,
      ...(addedBy ? { addedBy } : {}),
    },
  };
}

export function createMessageLog({ convoId, message, relatedProfiles }) {
  return {
    $type: "chat.bsky.convo.defs#logCreateMessage",
    rev: "rev-log-" + message.id,
    convoId,
    message,
    relatedProfiles: relatedProfiles || [],
  };
}

export function createDeleteMessageLog({ convoId, message }) {
  return {
    $type: "chat.bsky.convo.defs#logDeleteMessage",
    rev: "rev-log-delete-" + message.id,
    convoId,
    message,
  };
}

export function createSystemMessageLog({
  convoId,
  logType,
  message,
  relatedProfiles,
}) {
  return {
    $type: `chat.bsky.convo.defs#${logType}`,
    rev: "rev-log-" + message.id,
    convoId,
    message,
    relatedProfiles: relatedProfiles || [],
  };
}

export function createSystemMessage({ id, dataType, data = {}, sentAt }) {
  return {
    $type: "chat.bsky.convo.defs#systemMessageView",
    id,
    rev: "rev" + id,
    sentAt: sentAt || "2025-01-15T12:00:00.000Z",
    data: {
      $type: `chat.bsky.convo.defs#${dataType}`,
      ...data,
    },
  };
}

export function createMessage({
  id,
  text,
  senderDid,
  sentAt,
  embed,
  replyTo,
  facets = [],
}) {
  return {
    $type: "chat.bsky.convo.defs#messageView",
    id,
    rev: "rev" + id,
    text,
    facets,
    sender: { did: senderDid },
    sentAt: sentAt || "2025-01-15T12:00:00.000Z",
    reactions: [],
    ...(embed ? { embed } : {}),
    ...(replyTo ? { replyTo } : {}),
  };
}

export function createProfile({
  did,
  handle,
  displayName,
  description,
  avatar,
  banner,
  followersCount,
  followsCount,
  postsCount,
  associated,
  viewer,
  labels,
  status,
  verification,
  pronouns,
  links,
}) {
  return {
    did,
    handle,
    displayName,
    description: description || "",
    avatar: avatar || "",
    banner: banner || "",
    viewer: { muted: false, blockedBy: false, ...viewer },
    labels: labels || [],
    createdAt: "2025-01-01T00:00:00.000Z",
    ...(associated ? { associated } : {}),
    ...(followersCount !== undefined ? { followersCount } : {}),
    ...(followsCount !== undefined ? { followsCount } : {}),
    ...(postsCount !== undefined ? { postsCount } : {}),
    ...(status ? { status } : {}),
    ...(verification ? { verification } : {}),
    ...(pronouns ? { pronouns } : {}),
    ...(links ? { links } : {}),
  };
}

// An app.bsky.actor.defs#profileLinkView, as it arrives on profile views
export function createProfileLinkView({ did, rkey, url, title, icon, labels }) {
  return {
    uri: `at://${did}/app.bsky.actor.link/${rkey}`,
    cid: `bafyrei${rkey}`,
    url,
    ...(title ? { title } : {}),
    ...(icon ? { icon } : {}),
    ...(labels ? { labels } : {}),
  };
}

// A hydrated app.bsky.actor.defs#statusView, as it arrives on profile views
export function createLiveStatusView({
  did,
  url = "https://www.twitch.tv/testuser",
  title = "Test Stream",
  createdAt = "2025-01-15T12:00:00.000Z",
  durationMinutes = 60,
  expiresAt,
  isDisabled = false,
  embed,
  thumb,
}) {
  // Pass expiresAt: null to omit the field entirely
  const computedExpiresAt =
    expiresAt ??
    new Date(Date.parse(createdAt) + durationMinutes * 60 * 1000).toISOString();
  return {
    status: "app.bsky.actor.status#live",
    uri: `at://${did}/app.bsky.actor.status/self`,
    cid: "bafyreilivestatus",
    record: {
      $type: "app.bsky.actor.status",
      status: "app.bsky.actor.status#live",
      createdAt,
      durationMinutes,
    },
    embed:
      embed !== undefined
        ? embed
        : {
            $type: "app.bsky.embed.external#view",
            external: {
              uri: url,
              title,
              description: "",
              ...(thumb ? { thumb } : {}),
            },
          },
    isActive: true,
    ...(expiresAt === null ? {} : { expiresAt: computedExpiresAt }),
    isDisabled,
  };
}

export function createFeedGenerator({
  uri,
  displayName,
  creatorHandle,
  description,
  avatar = "",
  acceptsInteractions = false,
}) {
  const creatorDid = uri.split("/")[2];
  return {
    uri,
    cid: "bafyreitest" + uri.split("/").pop(),
    did: `did:web:feed.${creatorHandle}`,
    creator: {
      did: creatorDid,
      handle: creatorHandle,
      displayName: creatorHandle.split(".")[0],
      avatar: "",
      viewer: { muted: false, blockedBy: false },
      labels: [],
      createdAt: "2025-01-01T00:00:00.000Z",
    },
    displayName,
    description: description || "",
    avatar,
    acceptsInteractions,
    likeCount: 10,
    indexedAt: "2025-01-01T00:00:00.000Z",
    labels: [],
    viewer: {},
  };
}

export function createTrend({
  topic,
  displayName,
  link,
  postCount = 100,
  status,
  category,
  startedAt = "2025-01-01T00:00:00.000Z",
  actors = [],
}) {
  return {
    topic,
    displayName: displayName ?? topic,
    link: link ?? `/search?q=${encodeURIComponent(topic)}`,
    startedAt,
    postCount,
    status,
    category,
    actors,
  };
}

export function createList({
  uri,
  name,
  creatorHandle,
  description,
  avatar = "",
  purpose = "app.bsky.graph.defs#curatelist",
  referenceListOptOut,
}) {
  const creatorDid = uri.split("/")[2];
  return {
    uri,
    cid: "bafyreitest" + uri.split("/").pop(),
    creator: {
      did: creatorDid,
      handle: creatorHandle,
      displayName: creatorHandle.split(".")[0],
      avatar: "",
      viewer: { muted: false, blockedBy: false },
      labels: [],
      createdAt: "2025-01-01T00:00:00.000Z",
    },
    name,
    purpose,
    ...(description ? { description } : {}),
    avatar,
    indexedAt: "2025-01-01T00:00:00.000Z",
    labels: [],
    viewer: referenceListOptOut ? { referenceListOptOut } : {},
  };
}

export function createStarterPack({
  uri,
  name,
  creatorHandle,
  description,
  list,
  feeds,
  listItemsSample,
}) {
  const creatorDid = uri.split("/")[2];
  const rkey = uri.split("/").pop();
  const listUri = `at://${creatorDid}/app.bsky.graph.list/${rkey}`;
  const fullView = {};
  if (list) {
    fullView.list =
      list === true
        ? createList({
            uri: listUri,
            name,
            creatorHandle,
            purpose: "app.bsky.graph.defs#referencelist",
          })
        : list;
  }
  if (feeds) {
    fullView.feeds = feeds;
  }
  if (listItemsSample) {
    fullView.listItemsSample = listItemsSample.map((profile) => ({
      uri: `${listUri}/item-${profile.did}`,
      subject: profile,
    }));
  }
  return {
    uri,
    cid: "bafyreitest" + rkey,
    record: {
      $type: "app.bsky.graph.starterpack",
      name,
      description: description || "",
      list: fullView.list?.uri ?? listUri,
      createdAt: "2025-01-01T00:00:00.000Z",
    },
    creator: {
      did: creatorDid,
      handle: creatorHandle,
      displayName: creatorHandle.split(".")[0],
      avatar: "",
      viewer: { muted: false, blockedBy: false },
      labels: [],
      createdAt: "2025-01-01T00:00:00.000Z",
    },
    listItemCount: 3,
    joinedWeekCount: 0,
    joinedAllTimeCount: 0,
    indexedAt: "2025-01-01T00:00:00.000Z",
    labels: [],
    ...fullView,
  };
}

export function createNotification({
  reason,
  author,
  reasonSubject,
  uri,
  isRead = false,
  indexedAt = "2025-01-15T12:00:00.000Z",
  record,
  starterPack,
}) {
  return {
    uri: uri || `at://${author.did}/app.bsky.feed.like/notif-${Date.now()}`,
    cid: "bafyreinotif" + Math.random().toString(36).slice(2),
    author,
    reason,
    reasonSubject: reasonSubject || "",
    record: record || {},
    isRead,
    indexedAt,
    labels: [],
    ...(starterPack ? { starterPack } : {}),
  };
}

export function createLabelerView({
  did,
  handle,
  displayName,
  labelDefinitions = [],
  creator,
  likeCount,
  viewer,
}) {
  return {
    ...(likeCount !== undefined ? { likeCount } : {}),
    ...(viewer ? { viewer } : {}),
    uri: `at://${did}/app.bsky.labeler.service/self`,
    cid: `bafyreilabeler${did.split(":").pop()}`,
    creator: creator || {
      did,
      handle,
      displayName,
      avatar: "",
      viewer: { muted: false, blockedBy: false },
      labels: [],
      createdAt: "2025-01-01T00:00:00.000Z",
    },
    policies: {
      labelValueDefinitions: labelDefinitions,
    },
    labels: [],
  };
}

export function createPost({
  uri,
  text,
  authorHandle,
  authorDisplayName,
  authorAvatar,
  replyCount = 0,
  repostCount = 0,
  likeCount = 5,
  quoteCount = 0,
  reply,
  embed,
  recordEmbed,
  labels,
  authorLabels,
  recordLabels,
  viewer,
  authorViewer,
  authorStatus,
  loggedOut = false,
  threadgate,
}) {
  const did = uri.split("/")[2];
  return {
    uri,
    cid: "bafyreitest" + uri.split("/").pop(),
    author: {
      did,
      handle: authorHandle,
      displayName: authorDisplayName,
      avatar: authorAvatar || "",
      ...(loggedOut
        ? {}
        : { viewer: { muted: false, blockedBy: false, ...authorViewer } }),
      labels: authorLabels || [],
      createdAt: "2025-01-01T00:00:00.000Z",
      ...(authorStatus ? { status: authorStatus } : {}),
    },
    record: {
      $type: "app.bsky.feed.post",
      text,
      createdAt: "2025-01-01T00:00:00.000Z",
      langs: ["en"],
      ...(reply ? { reply } : {}),
      ...(recordEmbed ? { embed: recordEmbed } : {}),
      ...(recordLabels
        ? {
            labels: {
              $type: "com.atproto.label.defs#selfLabels",
              values: recordLabels.map((val) => ({ val })),
            },
          }
        : {}),
    },
    replyCount,
    repostCount,
    likeCount,
    quoteCount,
    ...(embed ? { embed } : {}),
    indexedAt: "2025-01-01T00:00:00.000Z",
    ...(loggedOut ? {} : { viewer: { ...viewer } }),
    labels: labels || [],
    ...(threadgate ? { threadgate } : {}),
  };
}

export function createFeedItem({
  post,
  feedContext = "test-context",
  reqId,
  reply,
  reason,
  opThreadPostIndex,
  opThreadPostCount,
}) {
  return {
    post,
    ...(reply ? { reply } : {}),
    ...(reason ? { reason } : {}),
    feedContext,
    ...(reqId !== undefined ? { reqId } : {}),
    ...(opThreadPostIndex !== undefined ? { opThreadPostIndex } : {}),
    ...(opThreadPostCount !== undefined ? { opThreadPostCount } : {}),
  };
}

export function createThreadViewPost({ post, parent, replies }) {
  return {
    $type: "app.bsky.feed.defs#threadViewPost",
    post,
    ...(parent ? { parent } : {}),
    ...(replies ? { replies } : {}),
  };
}

export function createGif({
  id = "gif-1",
  title = "dancing cat",
  contentDescription = "a cat dancing",
  url = `https://static.klipy.com/ii/abc/def/${id}.gif`,
  width = 498,
  height = 280,
  mp4Slug = `${id}-mp4`,
  webmSlug = `${id}-webm`,
} = {}) {
  const basePath = url.slice(0, url.lastIndexOf("/") + 1);
  return {
    created: 1700000000,
    hasaudio: false,
    id,
    media_formats: {
      preview: {
        url: `${basePath}${id}-preview.jpg`,
        dims: [width, height],
        duration: 0,
        size: 1000,
      },
      gif: { url, dims: [width, height], duration: 0, size: 100000 },
      tinygif: {
        url: `${basePath}${id}-tiny.gif`,
        dims: [Math.round(width / 2), Math.round(height / 2)],
        duration: 0,
        size: 20000,
      },
      ...(mp4Slug
        ? {
            mp4: {
              url: `${basePath}${mp4Slug}.mp4`,
              dims: [width, height],
              duration: 1,
              size: 50000,
            },
          }
        : {}),
      ...(webmSlug
        ? {
            webm: {
              url: `${basePath}${webmSlug}.webm`,
              dims: [width, height],
              duration: 1,
              size: 40000,
            },
          }
        : {}),
    },
    tags: [],
    title,
    content_description: contentDescription,
    itemurl: url,
    hascaption: false,
    flags: "",
    url,
  };
}
