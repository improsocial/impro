import { pageEffect, bindPageTitle, onPageShow } from "/js/router.js";
import { paginatedListTemplate } from "/js/templates/paginatedList.template.js";
import { html, render } from "/js/lib/lit-html.js";
import { headerTemplate } from "/js/templates/header.template.js";
import { formatRelativeTime } from "/js/utils.js";
import {
  getConvoPreviewText,
  getDisplayName,
  getGroupConvoDetails,
  getGroupConvoOwner,
  MISSING_HANDLE,
} from "/js/dataHelpers.js";
import {
  avatarPlaceholderTemplate,
  avatarTemplate,
} from "/js/templates/avatar.template.js";
import { avatarGroupTemplate } from "/js/templates/avatarGroup.template.js";
import { profileBadgesTemplate } from "/js/templates/profileBadges.template.js";
import { knownFollowersSummaryTemplate } from "/js/templates/knownFollowersSummary.template.js";
import { showToast } from "/js/toasts.js";
import "/js/components/container-link.js";
import "/js/components/infinite-scroll-container.js";
import "/js/components/pull-to-refresh.js";
import { tryAgainButtonTemplate } from "/js/templates/tryAgainButton.template.js";
import { handleTemplate } from "/js/templates/handle.template.js";

export default async function chatRequestsView({
  root,
  router,
  layout,
  context: { auth, dataLayer },
}) {
  await auth.requireAuth();

  async function handleAccept(convo) {
    try {
      await dataLayer.mutations.acceptConvo(convo);
      // on accept, navigate to the chat detail page
      window.router.go(`/messages/${convo.id}`);
    } catch (error) {
      console.error(error);
      showToast("Failed to accept chat request", { style: "error" });
    }
  }

  async function handleReject(convo) {
    try {
      await dataLayer.mutations.rejectConvo(convo);
    } catch (error) {
      console.error(error);
      showToast("Failed to reject chat request", { style: "error" });
    }
  }

  function requestItemTemplate({ convo }) {
    const groupDetails = getGroupConvoDetails(convo);
    const currentUser = dataLayer.derived.$currentUser.get();
    const lastMessage = convo.lastMessage;
    const otherMembers = convo.members.filter(
      (member) => member.did !== currentUser?.did,
    );
    const otherMember = groupDetails ? null : otherMembers[0];
    const timeAgo = lastMessage ? formatRelativeTime(lastMessage.sentAt) : "";
    const messagePreview = lastMessage
      ? getConvoPreviewText(lastMessage, {
          currentUser,
          convo,
          profiles: dataLayer.derived.$convoProfiles.get(convo.id),
        })
      : "No messages yet";
    const canAccept = !groupDetails || groupDetails.lockStatus === "unlocked";

    return html`
      <div
        class="chat-request-item"
        data-testid=${groupDetails
          ? "request-item-group"
          : "request-item-direct"}
      >
        <container-link
          class="chat-request-header"
          href=${`/messages/${convo.id}`}
        >
          <div class="convo-avatar">
            ${(() => {
              if (groupDetails) {
                return avatarGroupTemplate({ authors: otherMembers });
              }
              return otherMember
                ? avatarTemplate({ author: otherMember })
                : avatarPlaceholderTemplate();
            })()}
          </div>
          <div class="convo-content">
            <div class="convo-header">
              <div class="convo-name">
                ${groupDetails
                  ? groupDetails.name
                  : html`${getDisplayName(otherMember)}${profileBadgesTemplate({
                      profile: otherMember,
                    })}`}
              </div>
              ${timeAgo ? html`<div class="convo-time">${timeAgo}</div>` : ""}
            </div>
            <div class="convo-handle">
              ${!groupDetails &&
              otherMember?.handle &&
              otherMember?.handle !== MISSING_HANDLE
                ? handleTemplate(otherMember.handle)
                : ""}
            </div>
            <div class="convo-preview">${messagePreview}</div>
            ${(() => {
              if (!groupDetails) {
                return html`<div class="chat-request-follow-status">
                  ${knownFollowersSummaryTemplate({
                    profile: otherMember,
                    showPlaceholder: true,
                  })}
                </div>`;
              }
              const groupOwner = getGroupConvoOwner(convo);
              return groupOwner
                ? html`<div
                    class="chat-request-follow-status"
                    data-testid="request-invited-by"
                  >
                    ${getDisplayName(groupOwner)} added you
                  </div>`
                : "";
            })()}
          </div>
        </container-link>
        <div class="chat-request-actions">
          ${canAccept
            ? html`<button
                class="chat-request-button accept"
                data-testid="chat-request-accept-button"
                @click=${(e) => {
                  e.stopPropagation();
                  handleAccept(convo);
                }}
              >
                Accept
              </button>`
            : ""}
          <button
            class="chat-request-button reject"
            data-testid="chat-request-reject-button"
            @click=${(e) => {
              e.stopPropagation();
              handleReject(convo);
            }}
          >
            Reject
          </button>
        </div>
      </div>
    `;
  }

  function requestSkeletonTemplate() {
    return html`<div class="loading-block">
      ${Array.from({ length: 3 }).map(
        () => html`
          <div class="chat-request-item skeleton">
            <div class="chat-request-header">
              <div class="convo-avatar">
                <div class="convo-skeleton-avatar skeleton-animate"></div>
              </div>
              <div class="convo-content">
                <div class="convo-header">
                  <div class="convo-skeleton-name skeleton-animate"></div>
                  <div class="convo-skeleton-time skeleton-animate"></div>
                </div>
                <div class="convo-skeleton-handle skeleton-animate"></div>
                <div class="convo-skeleton-preview skeleton-animate"></div>
              </div>
            </div>
            <div class="chat-request-actions">
              <div class="chat-request-skeleton-button skeleton-animate"></div>
              <div class="chat-request-skeleton-button skeleton-animate"></div>
            </div>
          </div>
        `,
      )}
    </div>`;
  }

  function requestsTemplate({ requests, hasMore }) {
    return paginatedListTemplate({
      items: requests,
      renderItem: (convo) => requestItemTemplate({ convo }),
      hasMore,
      onLoadMore: () => dataLayer.requests.loadConvoRequestList(),
      emptyMessage: "No chat requests",
      containerClass: "chat-requests-list",
    });
  }

  function requestsErrorTemplate({ error }) {
    console.error(error);
    return html`<div class="error-state" data-testid="chat-requests-error">
      <div>There was an error loading chat requests.</div>
      ${tryAgainButtonTemplate()}
    </div>`;
  }

  bindPageTitle(root, () => "Chat request inbox");

  pageEffect(root, () => {
    const chatRequests = dataLayer.derived.$convoRequestList.get();
    const requestsStatus = dataLayer.requests.statusStore.$statuses.get(
      "loadConvoRequestList",
    );
    const cursor = dataLayer.derived.$convoRequestListCursor.get();
    const hasMore = !!cursor;

    render(
      html`<div id="chat-requests-view">
        ${headerTemplate({
          title: "Chat requests",
          showLoadingSpinner: requestsStatus.loading && !!chatRequests,
          backButtonFallbackRoute: "/messages",
        })}
        <main class="chat-requests-main">
          <pull-to-refresh
            .onRefresh=${() =>
              dataLayer.requests.loadConvoRequestList({ reload: true })}
          >
            ${(() => {
              if (requestsStatus.error) {
                return requestsErrorTemplate({
                  error: requestsStatus.error,
                });
              } else if (chatRequests) {
                return requestsTemplate({
                  requests: chatRequests,
                  hasMore,
                });
              } else {
                return requestSkeletonTemplate();
              }
            })()}
          </pull-to-refresh>
        </main>
      </div>`,
      root,
    );
  });

  function loadPageData() {
    dataLayer.requests.loadConvoRequestList({ reload: true });
  }

  onPageShow(root, ({ action }) => {
    if (action === "restore") return;
    loadPageData();
  });
}
