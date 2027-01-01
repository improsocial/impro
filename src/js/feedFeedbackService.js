import { buildFeedInteraction } from "/js/dataHelpers.js";

const BATCH_TIMEOUT = 2000;

function shallowEqual(a, b) {
  return (
    Object.keys(a).every((key) => a[key] === b[key]) &&
    Object.keys(b).every((key) => a[key] === b[key])
  );
}

class InteractionsDispatch {
  constructor(api, feedProxyUrl) {
    this.feedProxyUrl = feedProxyUrl;
    this.queue = [];
    this.api = api;
    this.inFlight = false;
    this.sentInteractions = [];
    this._endWait = null;
  }

  async sendInteraction(interaction, { flush }) {
    const alreadySentOrQueued = [
      ...this.sentInteractions,
      ...this.queue.map((item) => item.interaction),
    ].some((other) => shallowEqual(other, interaction));
    if (alreadySentOrQueued) {
      return;
    }
    return new Promise((resolve, reject) => {
      this.queue.push({
        interaction,
        resolve,
        reject,
        flush,
        keepalive: false,
      });
      this._wake();
    });
  }

  flush({ keepalive }) {
    for (const item of this.queue) {
      item.flush = true;
      item.keepalive ||= keepalive;
    }
    this._wake();
  }

  _wake() {
    if (this._endWait && this.queue.some((item) => item.flush)) {
      this._endWait();
    } else {
      this.process();
    }
  }

  async process() {
    if (this.inFlight) return;
    if (this.queue.length === 0) return;
    this.inFlight = true;
    if (!this.queue.some((item) => item.flush)) {
      await new Promise((resolve) => {
        this._endWait = resolve;
        setTimeout(resolve, BATCH_TIMEOUT);
      });
      this._endWait = null;
    }
    const batch = this.queue;
    this.queue = [];
    const keepalive = batch.some((item) => item.keepalive);
    try {
      const interactions = batch.map((item) => item.interaction);
      await this.api.sendInteractions(interactions, this.feedProxyUrl, {
        keepalive,
      });
      this.sentInteractions.push(...interactions);
      batch.forEach((item) => item.resolve());
    } catch (error) {
      console.warn(
        "Failed to send interactions to feed proxy url",
        this.feedProxyUrl,
      );
      batch.forEach((item) => item.reject(error));
    }
    this.inFlight = false;
    // process next batch if there are any remaining interactions
    if (this.queue.length > 0) {
      this.process();
    }
  }
}

export class FeedFeedbackService {
  constructor(api) {
    this.api = api;
    this._dispatches = new Map();
  }

  sendRequestLess(attribution, postUri) {
    return this._send(attribution, postUri, "app.bsky.feed.defs#requestLess", {
      flush: true,
    });
  }

  sendRequestMore(attribution, postUri) {
    return this._send(attribution, postUri, "app.bsky.feed.defs#requestMore", {
      flush: true,
    });
  }

  flushOnPageHide() {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        this.flushAll({ keepalive: true });
      }
    });
  }

  flushAll({ keepalive }) {
    for (const dispatch of this._dispatches.values()) {
      dispatch.flush({ keepalive });
    }
  }

  sendSeen(attribution, postUri) {
    return this._send(
      attribution,
      postUri,
      "app.bsky.feed.defs#interactionSeen",
    );
  }

  sendLike(attribution, postUri) {
    return this._send(
      attribution,
      postUri,
      "app.bsky.feed.defs#interactionLike",
    );
  }

  sendRepost(attribution, postUri) {
    return this._send(
      attribution,
      postUri,
      "app.bsky.feed.defs#interactionRepost",
    );
  }

  sendReply(attribution, postUri) {
    return this._send(
      attribution,
      postUri,
      "app.bsky.feed.defs#interactionReply",
    );
  }

  sendFollow(attribution, postUri) {
    return this._send(
      attribution,
      postUri,
      "app.bsky.feed.defs#interactionFollow",
    );
  }

  sendQuote(attribution, postUri) {
    return this._send(
      attribution,
      postUri,
      "app.bsky.feed.defs#interactionQuote",
    );
  }

  _send(
    { feedProxyUrl, feedContext, reqId, viewContext },
    postUri,
    event,
    { flush } = { flush: false },
  ) {
    let dispatch = this._dispatches.get(feedProxyUrl);
    if (!dispatch) {
      dispatch = new InteractionsDispatch(this.api, feedProxyUrl);
      this._dispatches.set(feedProxyUrl, dispatch);
    }
    return dispatch.sendInteraction(
      buildFeedInteraction(postUri, event, { feedContext, reqId, viewContext }),
      { flush },
    );
  }
}
