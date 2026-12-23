import { html } from "/js/lib/lit-html.js";
import {
  noop,
  classnames,
  formatFullTimestamp,
  formatLargeNumber,
} from "/js/utils.js";
import {
  isBlockedPost,
  isNotFoundPost,
  isUnavailablePost,
  doHideAuthorOnUnauthenticated,
} from "/js/dataHelpers.js";
import "/js/components/app-icon.js";
import { avatarTemplate } from "/js/templates/avatar.template.js";
import "/js/components/plugin-rich-text.js";
import { postEmbedTemplate } from "/js/templates/postEmbed.template.js";
import {
  postActionBarSkeletonTemplate,
  postActionBarTemplate,
} from "/js/templates/postActionBar.template.js";
import {
  postContextMenuButtonSkeletonTemplate,
  postContextMenuButtonTemplate,
} from "/js/templates/postContextMenuButton.template.js";
import { postHeaderTextTemplate } from "/js/templates/postHeaderText.template.js";
import { authorBadgesTemplate } from "/js/templates/labelBadges.template.js";
import { blockedPostTemplate } from "/js/templates/blockedPost.template.js";
import { whoCanReplyBadgeTemplate } from "/js/templates/whoCanReplyBadge.template.js";
import { postNumberBadgeTemplate } from "/js/templates/postNumberBadge.template.js";
import { moderationWarningTemplate } from "/js/templates/moderationWarning.template.js";
import { WhoCanReplyModal } from "/js/modals/whoCanReply.modal.js";
import { notFoundPostTemplate } from "/js/templates/notFoundPost.template.js";
import { unavailablePostTemplate } from "/js/templates/unavailablePost.template.js";
import {
  linkToPostLikes,
  linkToPostQuotes,
  linkToPostReposts,
} from "/js/navigation.js";
import "/js/components/lightbox-image-group.js";

function signInRequiredPostTemplate() {
  return html`<div
    class="post small-post"
    data-testid="post-tombstone-sign-in-required"
  >
    <div class="missing-post-indicator">
      <app-icon icon="lock-line"></app-icon> Sign-in required
    </div>
  </div> `;
}

function mutedWarningTemplate({ post, children }) {
  if (post.viewer?.hasMutedWord) {
    return html`<moderation-warning
      label="Post hidden by muted word"
      data-teststate="muted-word"
      icon-style="closed-eye"
      >${children}</moderation-warning
    > `;
  } else if (post.viewer?.isHidden) {
    return html`<moderation-warning
      label="Post hidden by you"
      data-teststate="hidden"
      icon-style="closed-eye"
      >${children}</moderation-warning
    > `;
  }
  return children;
}

function lockedContentWarningTemplate({ post, lockedContentLabel, children }) {
  if (!lockedContentLabel) {
    return children;
  }
  return moderationWarningTemplate({
    className: "post-content-warning",
    label: lockedContentLabel.label,
    labelDefinition: lockedContentLabel.labelDefinition,
    labeler: lockedContentLabel.labeler,
    noOverride: true,
    isAuthorLabel: lockedContentLabel.label.uri === post.author?.did,
    children,
  });
}

function followButtonTemplate({ profile, isFollowPending, onClick }) {
  const isFollowing = !!profile.viewer?.following;
  const isFollowedBy = !!profile.viewer?.followedBy;
  return html`<button
    @click=${() => onClick(profile, !isFollowing)}
    class=${classnames(
      "rounded-button profile-following-button large-post-follow-button",
      {
        "rounded-button-secondary-inverted": !isFollowing,
      },
    )}
    data-testid="follow-button"
    data-teststate=${isFollowing
      ? "following"
      : isFollowedBy
        ? "follow-back"
        : "follow"}
    ?disabled=${isFollowPending}
  >
    ${isFollowing
      ? "Following"
      : isFollowedBy
        ? html`<app-icon icon="plus-line"></app-icon> Follow back`
        : html`<app-icon icon="plus-line"></app-icon> Follow`}
  </button>`;
}

function postActionCountsTemplate({
  repostCount,
  likeCount,
  quoteCount,
  bookmarkCount,
  post,
}) {
  if (!repostCount && !likeCount && !quoteCount && !bookmarkCount) {
    return null;
  }
  return html`
    <div class="post-action-counts">
      ${repostCount > 0
        ? html`<a href="${linkToPostReposts(post)}" class="post-action-count">
            <span class="post-action-count-num"
              >${formatLargeNumber(repostCount)}</span
            >
            <span class="post-action-count-text"
              >${repostCount === 1 ? "repost" : "reposts"}</span
            >
          </a>`
        : ""}
      ${quoteCount > 0
        ? html`<a href="${linkToPostQuotes(post)}" class="post-action-count">
            <span class="post-action-count-num"
              >${formatLargeNumber(quoteCount)}</span
            >
            <span class="post-action-count-text"
              >${quoteCount === 1 ? "quote" : "quotes"}</span
            >
          </a>`
        : ""}
      ${likeCount > 0
        ? html`<a href="${linkToPostLikes(post)}" class="post-action-count">
            <span class="post-action-count-num"
              >${formatLargeNumber(likeCount)}</span
            >
            <span class="post-action-count-text"
              >${likeCount === 1 ? "like" : "likes"}</span
            >
          </a>`
        : ""}
      ${bookmarkCount > 0
        ? html`<div class="post-action-count">
            <span class="post-action-count-num"
              >${formatLargeNumber(bookmarkCount)}</span
            >
            <span class="post-action-count-text"
              >${bookmarkCount === 1 ? "save" : "saves"}</span
            >
          </div>`
        : ""}
    </div>
  `;
}

export function largePostTemplate({
  post,
  currentUser,
  isAuthenticated,
  isUserPost,
  postInteractionHandler,
  onClickReply = noop,
  replyContext,
  showActionBar = true,
  showContextMenuButton = true,
  afterDelete = null,
  afterHide = null,
  afterBlock = null,
  showFollowButton = false,
  isFollowPending = false,
  onClickFollow = noop,
  postNumbering = null,
  pluginService,
}) {
  if (isBlockedPost(post)) {
    return blockedPostTemplate({ post });
  } else if (isNotFoundPost(post)) {
    return notFoundPostTemplate();
  } else if (isUnavailablePost(post)) {
    return unavailablePostTemplate();
  } else if (
    !isAuthenticated &&
    post.author &&
    doHideAuthorOnUnauthenticated(post.author)
  ) {
    return signInRequiredPostTemplate();
  }
  const embed = post.embed;
  const postText = post.record.text || "";
  const isRootPost = !post.record?.reply;
  const canEditInteractionSettings = isUserPost && isRootPost;
  const badgeLabels = post.badgeLabels ?? [];
  const contentLabel = post.contentLabel;
  const isContentLabelVisible =
    contentLabel && contentLabel.visibility !== "ignore";
  const lockedContentLabel =
    isContentLabelVisible && contentLabel.noOverride ? contentLabel : null;
  // Instead of hiding, add the content label to the badge labels
  if (isContentLabelVisible && !lockedContentLabel) {
    badgeLabels.push(contentLabel);
  }
  return html`<div class="post large-post" data-testid="large-post">
    <div class="post-content">
      <div class="post-content-top">
        <div>
          ${replyContext === "parent" || replyContext === "reply"
            ? html`<div class="reply-context-line-in"></div>`
            : ""}
          <div>${avatarTemplate({ author: post.author })}</div>
        </div>
        <div class="large-post-header-text">
          ${postHeaderTextTemplate({
            author: post.author,
            timestamp: post.indexedAt,
            includeTime: false,
            includePronouns: true,
          })}
        </div>
        <div class="large-post-header-actions">
          ${showFollowButton && post.author
            ? followButtonTemplate({
                profile: post.author,
                isFollowPending,
                onClick: (profile, doFollow) =>
                  onClickFollow(profile, doFollow),
              })
            : ""}
          ${showContextMenuButton
            ? postContextMenuButtonTemplate({
                post,
                isUserPost,
                isAuthenticated,
                currentUser,
                onClickHidePost: async (post) => {
                  await postInteractionHandler.handleHidePost(post);
                  if (afterHide) {
                    afterHide(post);
                  }
                },
                onClickMute: (profile, doMute) =>
                  postInteractionHandler.handleMuteAuthor(profile, doMute),
                onClickMuteThread: (post, doMute) =>
                  postInteractionHandler.handleMuteThread(post, doMute),
                onClickBlock: async (profile, doBlock) => {
                  const success =
                    await postInteractionHandler.handleBlockAuthor(
                      profile,
                      doBlock,
                    );
                  if (success && doBlock && afterBlock) {
                    afterBlock(post);
                  }
                },
                onClickEditPost: (post) =>
                  postInteractionHandler.handleEditPost(post),
                onClickViewEditHistory: isAuthenticated
                  ? (post) => postInteractionHandler.handleViewEditHistory(post)
                  : null,
                onClickCheckPendingEdit: isAuthenticated
                  ? (post) =>
                      postInteractionHandler.handleCheckPendingEdit(post)
                  : null,
                onClickDelete: async (post) => {
                  await postInteractionHandler.handleDeletePost(post);
                  if (afterDelete) {
                    afterDelete(post);
                  }
                },
                onClickPin: (post, doPin) =>
                  postInteractionHandler.handlePinPost(post, doPin),
                onClickEditInteractionSettings: (post) =>
                  postInteractionHandler.handleEditInteractionSettings(post),
                onClickToggleQuoteDetachment: (post, quotedPostUri, doDetach) =>
                  postInteractionHandler.handleToggleQuoteDetachment(
                    post,
                    quotedPostUri,
                    doDetach,
                  ),
                onClickToggleReplyHiddenForEveryone: (post, doHide) =>
                  postInteractionHandler.handleToggleReplyHiddenForEveryone(
                    post,
                    doHide,
                  ),
                onClickReport: (post) =>
                  postInteractionHandler.handleReport(post),
                pluginService,
              })
            : postContextMenuButtonSkeletonTemplate()}
        </div>
      </div>
      ${authorBadgesTemplate({
        badgeLabels,
        did: post.author?.did,
        pluginService,
      })}
      <div class="post-content-bottom">
        ${mutedWarningTemplate({
          post,
          children: lockedContentWarningTemplate({
            post,
            lockedContentLabel,
            children: html`<div class="post-body">
              ${postText.length > 0
                ? html`<div class="post-text">
                    <plugin-rich-text
                      .pluginService=${pluginService}
                      .text=${postText}
                      .facets=${post.record.facets}
                      .transformContext=${{
                        surface: "largePost",
                        uri: post.uri,
                        did: post.author?.did ?? null,
                      }}
                      .suffix=${postNumbering
                        ? postNumberBadgeTemplate({
                            numbering: postNumbering,
                            inline: true,
                          })
                        : null}
                      truncate-urls
                    ></plugin-rich-text>
                  </div>`
                : postNumbering
                  ? postNumberBadgeTemplate({
                      numbering: postNumbering,
                      inline: false,
                    })
                  : ""}
              ${embed
                ? html`<div class="post-embed">
                    ${postEmbedTemplate({
                      embed,
                      mediaLabel: post.mediaLabel,
                      isAuthenticated,
                      pluginService,
                    })}
                  </div>`
                : null}
            </div>`,
          }),
        })}
        <div class="post-full-timestamp">
          ${formatFullTimestamp(post.indexedAt)}
          ${post.editedAt
            ? isAuthenticated
              ? html`<span class="post-separator">·</span
                  ><button
                    type="button"
                    class="post-time post-edited-button"
                    data-testid="post-edited"
                    @click=${() =>
                      postInteractionHandler.handleViewEditHistory(post)}
                  >
                    Edited
                  </button>`
              : html`<span class="post-separator">·</span
                  ><span data-testid="post-edited">Edited</span>`
            : isUserPost && post.viewer?.hasUnconfirmedEdit
              ? html`<span class="post-separator">·</span
                  ><button
                    type="button"
                    class="post-time post-edited-button"
                    data-testid="post-edit-unconfirmed"
                    @click=${() =>
                      postInteractionHandler.handleCheckPendingEdit(post)}
                  >
                    Edit pending
                  </button>`
              : ""}
          ${isRootPost
            ? whoCanReplyBadgeTemplate({
                post,
                linkStyle: canEditInteractionSettings,
                onClick: (post) => {
                  if (canEditInteractionSettings) {
                    postInteractionHandler.handleEditInteractionSettings(post);
                  } else {
                    WhoCanReplyModal.open({ post });
                  }
                },
              })
            : null}
        </div>
        ${postActionCountsTemplate({
          repostCount: post.repostCount,
          quoteCount: post.quoteCount,
          likeCount: post.likeCount,
          bookmarkCount: post.bookmarkCount,
          post,
        })}
        ${showActionBar
          ? html`
              ${postActionBarTemplate({
                post,
                isAuthenticated,
                currentUser,
                onClickReply,
                onClickLike: (post, doLike) =>
                  postInteractionHandler.handleLike(post, doLike),
                onClickRepost: (post, doRepost) =>
                  postInteractionHandler.handleRepost(post, doRepost),
                onClickQuotePost: (post) =>
                  postInteractionHandler.handleQuotePost(post),
                onClickBookmark: (post, doBookmark) =>
                  postInteractionHandler.handleBookmark(post, doBookmark),
                onClickDownloadVideo: (post) =>
                  postInteractionHandler.handleDownloadVideo(post),
                pluginService,
              })}
            `
          : postActionBarSkeletonTemplate()}
      </div>
    </div>
  </div>`;
}
