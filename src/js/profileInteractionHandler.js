import { haptics } from "/js/haptics.js";
import { showToast } from "/js/toasts.js";
import { confirmModal } from "/js/modals/confirm.modal.js";
import { getDisplayName } from "/js/dataHelpers.js";
import { noop } from "/js/utils.js";
import "/js/components/post-notifications-dialog.js";

export class ProfileInteractionHandler {
  constructor(dataLayer, reportService, feedFeedbackService) {
    this.dataLayer = dataLayer;
    this.reportService = reportService;
    this.feedFeedbackService = feedFeedbackService;
    this._postNotificationsDialog = null;
  }

  async handleFollow(
    profile,
    doFollow,
    { feedAttribution = null, fromPostUri = null } = {},
  ) {
    if (doFollow) {
      try {
        haptics.impactMedium();
        await this.dataLayer.mutations.followProfile(profile);
        showToast(`Following ${getDisplayName(profile)}`);
        if (feedAttribution) {
          this.feedFeedbackService
            .sendFollow(feedAttribution, fromPostUri)
            .catch(noop);
        }
      } catch (error) {
        console.error(error);
        showToast("Failed to follow account", { style: "error" });
      }
    } else {
      const confirmed = await confirmModal(
        `Are you sure you want to unfollow ${getDisplayName(profile)}?`,
        {
          title: "Unfollow?",
          confirmButtonText: "Unfollow",
        },
      );
      if (!confirmed) return;
      haptics.impactMedium();
      try {
        await this.dataLayer.mutations.unfollowProfile(profile);
        showToast(`No longer following ${getDisplayName(profile)}`);
      } catch (error) {
        console.error(error);
        showToast("Failed to unfollow account", { style: "error" });
      }
    }
  }

  async handleMute(profile, doMute) {
    if (doMute) {
      try {
        await this.dataLayer.mutations.muteProfile(profile);
        showToast("Account muted");
      } catch (error) {
        console.error(error);
        showToast("Failed to mute account", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.unmuteProfile(profile);
        showToast("Account unmuted");
      } catch (error) {
        console.error(error);
        showToast("Failed to unmute account", { style: "error" });
      }
    }
  }

  async handleMuteReposts(profile, doMute) {
    if (doMute) {
      try {
        await this.dataLayer.mutations.muteProfileReposts(profile);
        showToast("Reposts will be hidden in feeds");
      } catch (error) {
        console.error(error);
        showToast("Failed to hide reposts", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.unmuteProfileReposts(profile);
        showToast("Reposts will be shown in feeds");
      } catch (error) {
        console.error(error);
        showToast("Failed to show reposts", { style: "error" });
      }
    }
  }

  async handleBlock(profile, doBlock) {
    if (doBlock) {
      const confirmed = await confirmModal(
        "Blocked accounts cannot reply in your threads, mention you, or otherwise interact with you.",
        {
          title: "Block Account?",
          confirmButtonText: "Block",
          confirmButtonStyle: "danger",
        },
      );
      if (!confirmed) return;
      try {
        await this.dataLayer.mutations.blockProfile(profile);
        showToast("Account blocked");
      } catch (error) {
        console.error(error);
        showToast("Failed to block account", { style: "error" });
      }
    } else {
      try {
        await this.dataLayer.mutations.unblockProfile(profile);
        showToast("Account unblocked");
      } catch (error) {
        console.error(error);
        showToast("Failed to unblock account", { style: "error" });
      }
    }
  }

  async handleAddToList(profile, list) {
    try {
      await this.dataLayer.mutations.addProfileToList(profile, list);
      showToast(`Added to ${list.name}`, { style: "success" });
    } catch (error) {
      console.error(error);
      showToast("Failed to add to list", { style: "error" });
      throw error;
    }
  }

  async handleRemoveFromList(profile, list, membershipUri) {
    try {
      await this.dataLayer.mutations.removeProfileFromList(
        profile,
        list,
        membershipUri,
      );
      showToast(`Removed from ${list.name}`, { style: "success" });
    } catch (error) {
      console.error(error);
      showToast("Failed to remove from list", { style: "error" });
      throw error;
    }
  }

  async handleAddToStarterPack(profile, starterPack) {
    try {
      await this.dataLayer.mutations.addProfileToStarterPack(
        profile,
        starterPack,
      );
      showToast(`Added to ${starterPack.record.name}`, { style: "success" });
    } catch (error) {
      console.error(error);
      showToast("Failed to add to starter pack", { style: "error" });
      throw error;
    }
  }

  async handleRemoveFromStarterPack(profile, starterPack, membershipUri) {
    try {
      await this.dataLayer.mutations.removeProfileFromStarterPack(
        profile,
        starterPack,
        membershipUri,
      );
      showToast(`Removed from ${starterPack.record.name}`, {
        style: "success",
      });
    } catch (error) {
      console.error(error);
      showToast("Failed to remove from starter pack", { style: "error" });
      throw error;
    }
  }

  async handleSubscribe(profile, doSubscribe, labelerInfo) {
    if (doSubscribe) {
      haptics.impactMedium();
      try {
        await this.dataLayer.mutations.subscribeLabeler(profile, labelerInfo);
        showToast("Subscribed to labeler");
      } catch (error) {
        console.error(error);
        showToast("Failed to subscribe to labeler", { style: "error" });
      }
    } else {
      const confirmed = await confirmModal(
        `Are you sure you want to unsubscribe from ${getDisplayName(profile)}?`,
        {
          title: "Unsubscribe?",
          confirmButtonText: "Unsubscribe",
        },
      );
      if (!confirmed) return;
      haptics.impactMedium();
      try {
        await this.dataLayer.mutations.unsubscribeLabeler(profile);
        showToast("Unsubscribed from labeler");
      } catch (error) {
        console.error(error);
        showToast("Failed to unsubscribe from labeler", { style: "error" });
      }
    }
  }

  async handleLabelerLike(labelerInfo, doLike) {
    haptics.impactMedium();
    try {
      if (doLike) {
        await this.dataLayer.mutations.likeLabeler(labelerInfo);
      } else {
        await this.dataLayer.mutations.unlikeLabeler(labelerInfo);
      }
    } catch (error) {
      console.error(error);
      showToast(
        doLike ? "Failed to like labeler" : "Failed to unlike labeler",
        {
          style: "error",
        },
      );
    }
  }

  async handlePostNotificationSubscription(profile) {
    if (this._postNotificationsDialog !== null) {
      return;
    }
    return new Promise((resolve) => {
      this._postNotificationsDialog = document.createElement(
        "post-notifications-dialog",
      );
      this._postNotificationsDialog.profile = profile;
      this._postNotificationsDialog.activitySubscription =
        profile.viewer?.activitySubscription ?? null;

      this._postNotificationsDialog.addEventListener(
        "save-subscription",
        async (event) => {
          const { activitySubscription, successCallback, errorCallback } =
            event.detail;
          try {
            await this.dataLayer.mutations.updatePostNotificationSubscription(
              profile,
              activitySubscription,
            );
            const initialSub = profile.viewer?.activitySubscription;
            const wasSubscribed = initialSub?.post || initialSub?.reply;
            if (!activitySubscription.post && !activitySubscription.reply) {
              showToast(
                `You will no longer receive notifications for @${profile.handle}`,
                { style: "success" },
              );
            } else if (!wasSubscribed) {
              showToast(
                `You'll start receiving notifications for @${profile.handle}!`,
                { style: "success" },
              );
            } else {
              showToast("Changes saved", { style: "success" });
            }
            successCallback();
            resolve();
          } catch (error) {
            console.error(error);
            showToast("Failed to save notification preferences", {
              style: "error",
            });
            errorCallback(error.message || "An unexpected error occurred.");
          }
        },
      );

      this._postNotificationsDialog.addEventListener("dialog-closed", () => {
        if (this._postNotificationsDialog) {
          this._postNotificationsDialog.remove();
          this._postNotificationsDialog = null;
        }
        resolve();
      });

      document.body.appendChild(this._postNotificationsDialog);
      this._postNotificationsDialog.open();
    });
  }

  async handleReport(profile) {
    try {
      await this.reportService.openReportDialog({
        subject: profile,
        subjectType: "account",
      });
    } catch (error) {
      console.error(error);
    }
  }
}
