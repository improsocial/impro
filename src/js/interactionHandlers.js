import { PostInteractionHandler } from "/js/postInteractionHandler.js";
import { ProfileInteractionHandler } from "/js/profileInteractionHandler.js";
import { FeedInteractionHandler } from "/js/feedInteractionHandler.js";
import { ListInteractionHandler } from "/js/listInteractionHandler.js";
import { StarterPackInteractionHandler } from "/js/starterPackInteractionHandler.js";

function loggedOutHandler(name) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        throw new Error(`${name}.${String(prop)} called while logged out`);
      },
    },
  );
}

export class InteractionHandlers {
  constructor({
    session,
    dataLayer,
    postComposerService,
    reportService,
    pluginService = null,
    feedFeedbackService,
  }) {
    this.postInteractionHandler = session
      ? new PostInteractionHandler(
          dataLayer,
          postComposerService,
          reportService,
          pluginService,
          feedFeedbackService,
        )
      : loggedOutHandler("postInteractionHandler");
    this.profileInteractionHandler = session
      ? new ProfileInteractionHandler(
          dataLayer,
          reportService,
          feedFeedbackService,
        )
      : loggedOutHandler("profileInteractionHandler");
    this.feedInteractionHandler = session
      ? new FeedInteractionHandler(dataLayer)
      : loggedOutHandler("feedInteractionHandler");
    this.listInteractionHandler = session
      ? new ListInteractionHandler(dataLayer)
      : loggedOutHandler("listInteractionHandler");
    this.starterPackInteractionHandler = session
      ? new StarterPackInteractionHandler(dataLayer)
      : loggedOutHandler("starterPackInteractionHandler");
  }
}
