import { html } from "/js/lib/lit-html.js";
import {
  isBlockedPost,
  isNotFoundPost,
  isUnavailablePost,
  getDisplayName,
  doHideAuthorOnUnauthenticated,
  isThreadRootAuthor,
} from "/js/dataHelpers.js";
import { noop } from "/js/utils.js";
import { linkToPost, linkToProfile } from "/js/navigation.js";
import { avatarTemplate } from "/js/templates/avatar.template.js";
import "/js/components/plugin-rich-text.js";
import { postEmbedTemplate } from "/js/templates/postEmbed.template.js";
import { postActionBarTemplate } from "/js/templates/postActionBar.template.js";
import { postContextMenuButtonTemplate } from "/js/templates/postContextMenuButton.template.js";
import { postHeaderTextTemplate } from "/js/templates/postHeaderText.template.js";
import { fillableIconTemplate } from "/js/templates/fillableIcon.template.js";
import { authorBadgesTemplate } from "/js/templates/labelBadges.template.js";
import { blockedPostTemplate } from "/js/templates/blockedPost.template.js";
import { notFoundPostTemplate } from "/js/templates/notFoundPost.template.js";
import { unavailablePostTemplate } from "/js/templates/unavailablePost.template.js";
import { moderationWarningTemplate } from "/js/templates/moderationWarning.template.js";
import { postNumberBadgeTemplate } from "/js/templates/postNumberBadge.template.js";
import "/js/components/lightbox-image-group.js";
import "/js/components/container-link.js";
import "/js/components/collapsible-content.js";
import "/js/components/app-icon.js";

function contentWarningTemplate({
  post,
  ignoreContentWarning,
  ignoreMuteWarning,
  children,
}) {
  const contentLabel = ignoreContentWarning ? null : post.contentLabel;
  if (contentLabel && contentLabel.visibility !== "ignore") {
    const isAuthorLabel = contentLabel.label.uri === post?.author?.did;
    return moderationWarningTemplate({
      className: "post-content-warning",
      label: contentLabel.label,
      labelDefinition: contentLabel.labelDefinition,
      labeler: contentLabel.labeler,
      noOverride: contentLabel.noOverride,
      isAuthorLabel,
      children,
    });
  }
  if (!ignoreMuteWarning) {
    // stop clicks here from bubbling to the surrounding post and triggering navigation
    const stopClick = (e) => e.stopPropagation();
    if (post.viewer?.hasMutedWord) {
      return html`<moderation-warning
        class="post-muted-warning"
        label="Hidden by muted word"
        data-teststate="muted-word"
        icon-style="closed-eye"
        @click=${stopClick}
        >${children}</moderation-warning
      >`;
    }
    if (post.viewer?.isHidden) {
      return html`<moderation-warning
        class="post-muted-warning"
        label="Post hidden by you"
        data-teststate="hidden"
        icon-style="closed-eye"
        @click=${stopClick}
        >${children}</moderation-warning
      >`;
    }
  }
  return children;
}

function replyToLabelTemplate({ currentUser, replyToAuthor, replyToBlocked }) {
  let repliedTo;
  if (replyToBlocked) {
    repliedTo = "a blocked post";
  } else if (!replyToAuthor) {
    repliedTo = "a post";
  } else if (replyToAuthor.did === currentUser?.did) {
    repliedTo = "you";
  } else {
    repliedTo = html`<a href="${linkToProfile(replyToAuthor)}"
      >${getDisplayName(replyToAuthor)}</a
    >`;
  }
  return html`<div class="reply-to-author" data-testid="reply-to-label">
    <app-icon icon="corner-down-right-line"></app-icon> Replied to ${repliedTo}
  </div>`;
}

export function smallPostTemplate({
  post,
  currentUser,
  isAuthenticated,
  isUserPost,
  postInteractionHandler,
  replyContext,
  repostAuthor,
  ignoreContentWarning = false,
  ignoreMuteWarning = false,
  isPinned = false,
  feedContext = null,
  feedGenerator = null,
  onClickShowLess = noop,
  onClickShowMore = noop,
  enableFeedFeedback = false,
  showReplyToLabel = false,
  replyToAuthor = null,
  replyToBlocked = false,
  lazyLoadImages = false,
  postNumbering = null,
  onClickHeader = null,
  pluginService,
}) {
  if (isBlockedPost(post)) {
    return blockedPostTemplate({ post });
  } else if (isNotFoundPost(post)) {
    return notFoundPostTemplate();
  } else if (isUnavailablePost(post)) {
    return unavailablePostTemplate();
  }
  const hideUnauthenticated =
    !isAuthenticated &&
    post.author &&
    doHideAuthorOnUnauthenticated(post.author);
  const isHiddenByYou =
    !!post.isHiddenByThreadgate &&
    !!currentUser &&
    isThreadRootAuthor(post, currentUser.did);
  const postText = post.record.text || "";
  const content = html`
    <container-link
      class="post small-post clickable"
      data-testid="small-post"
      href=${linkToPost(post)}
    >
      <div class="post-content-with-space">
        <div class="post-content-left">
          ${replyContext === "parent" || replyContext === "reply"
            ? html`<div class="reply-context-line-in"></div>`
            : ""}
          <div>
            ${avatarTemplate({ author: post.author, lazyLoad: lazyLoadImages })}
          </div>
          ${replyContext === "root" || replyContext === "parent"
            ? html`<div class="reply-context-line-out-container">
                <div class="reply-context-line-out"></div>
              </div>`
            : ""}
        </div>
        <div class="post-content-right">
          ${isPinned
            ? html`<div class="pinned-label" data-testid="pinned-label">
                ${fillableIconTemplate({ icon: "pin" })} Pinned
              </div>`
            : ""}
          ${repostAuthor
            ? html`<div class="repost-label" data-testid="repost-label">
                <app-icon icon="repost"></app-icon>
                ${repostAuthor.did === currentUser?.did
                  ? "Reposted by you"
                  : html`Reposted by
                      <a href="${linkToProfile(repostAuthor)}"
                        >${getDisplayName(repostAuthor)}</a
                      >`}
              </div>`
            : ""}
          <div
            class="small-post-header"
            data-testid="small-post-header"
            @click=${onClickHeader
              ? (event) => {
                  if (event.target.closest("a, button, [role=button]")) return;
                  event.preventDefault();
                  onClickHeader();
                }
              : null}
          >
            ${postHeaderTextTemplate({
              author: post.author,
              timestamp: post.indexedAt,
              editedAt: post.editedAt,
              onClickEdited:
                isAuthenticated && post.editedAt
                  ? () => postInteractionHandler.handleViewEditHistory(post)
                  : null,
              isEditPending:
                isUserPost &&
                !post.editedAt &&
                Boolean(post.viewer?.hasUnconfirmedEdit),
              onClickEditPending: isAuthenticated
                ? () => postInteractionHandler.handleCheckPendingEdit(post)
                : null,
              enableHandleLink: !onClickHeader,
            })}
            ${postContextMenuButtonTemplate({
              post,
              isUserPost,
              isAuthenticated,
              currentUser,
              feedContext,
              feedGenerator,
              onClickShowLess,
              onClickShowMore,
              onClickHidePost: (post) =>
                postInteractionHandler.handleHidePost(post),
              onClickMute: (profile, doMute) =>
                postInteractionHandler.handleMuteAuthor(profile, doMute),
              onClickMuteThread: (post, doMute) =>
                postInteractionHandler.handleMuteThread(post, doMute),
              onClickBlock: (profile, doBlock) =>
                postInteractionHandler.handleBlockAuthor(profile, doBlock),
              onClickEditPost: (post) =>
                postInteractionHandler.handleEditPost(post),
              onClickViewEditHistory: isAuthenticated
                ? (post) => postInteractionHandler.handleViewEditHistory(post)
                : null,
              onClickCheckPendingEdit: isAuthenticated
                ? (post) => postInteractionHandler.handleCheckPendingEdit(post)
                : null,
              onClickDelete: (post) => {
                postInteractionHandler.handleDeletePost(post);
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
              enableFeedFeedback,
              pluginService,
            })}
          </div>
          ${authorBadgesTemplate({
            badgeLabels: post.badgeLabels,
            did: post.author?.did,
            pluginService,
          })}
          ${isHiddenByYou
            ? html`<div
                class="hidden-reply-label"
                data-testid="hidden-reply-label"
              >
                <app-icon icon="eye-off-line"></app-icon> Reply hidden by you
              </div>`
            : ""}
          ${showReplyToLabel
            ? replyToLabelTemplate({
                currentUser,
                replyToAuthor,
                replyToBlocked,
              })
            : ""}
          ${contentWarningTemplate({
            post,
            ignoreContentWarning,
            ignoreMuteWarning,
            children: html` <div class="post-body">
              ${hideUnauthenticated
                ? html`<div class="missing-post-indicator no-unauthenticated">
                    <app-icon icon="lock-line"></app-icon> Sign-in required
                  </div>`
                : html`${postText.length > 0
                    ? html`<collapsible-content
                        class="post-text"
                        expand-only
                        .content=${html`<plugin-rich-text
                          .pluginService=${pluginService}
                          .text=${postText}
                          .facets=${post.record.facets}
                          .transformContext=${{
                            surface: "smallPost",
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
                        ></plugin-rich-text>`}
                      ></collapsible-content>`
                    : postNumbering
                      ? postNumberBadgeTemplate({
                          numbering: postNumbering,
                          inline: false,
                        })
                      : ""}
                  ${post.embed
                    ? html`<div class="post-embed">
                        ${postEmbedTemplate({
                          embed: post.embed,
                          mediaLabel: post.mediaLabel,
                          lazyLoadImages,
                          isAuthenticated,
                          pluginService,
                        })}
                      </div>`
                    : null}`}
            </div>`,
          })}
          ${postActionBarTemplate({
            post,
            isAuthenticated,
            currentUser,
            feedGenerator,
            onClickReply: (post) => postInteractionHandler.handleReply(post),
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
        </div>
      </div>
    </container-link>
  `;

  return content;
}
