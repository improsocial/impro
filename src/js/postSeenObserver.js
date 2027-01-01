import { wait, throttle } from "/js/utils.js";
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
  }

  async sendInteraction(interaction) {
    if (
      this.sentInteractions.some((sentInteraction) =>
        shallowEqual(sentInteraction, interaction),
      )
    ) {
      console.warn("interaction already sent", interaction);
      return;
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ interaction, resolve, reject });
      this.process();
    });
  }

  async process() {
    if (this.inFlight) return;
    if (this.queue.length === 0) return;
    this.inFlight = true;
    await wait(BATCH_TIMEOUT);
    const batch = this.queue;
    this.queue = [];
    try {
      const interactions = batch.map((item) => item.interaction);
      await this.api.sendInteractions(interactions, this.feedProxyUrl);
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

function isVisible(element) {
  return (
    element.getBoundingClientRect().top < window.innerHeight &&
    element.getBoundingClientRect().bottom > 0
  );
}

export class PostSeenObserver {
  constructor(api, feedProxyUrl, { verbose = false } = {}) {
    this.verbose = verbose;
    this.feedProxyUrl = feedProxyUrl;
    this.observedElements = []; // { postUri, el, attribution }
    this.seenPosts = new Set();
    this.interactionsDispatch = new InteractionsDispatch(api, feedProxyUrl);
    this.throttledHandleScroll = throttle(() => {
      this.handleScroll();
    }, 100);
    this.connected = false;
    this.connect();
  }

  connect() {
    if (this.connected) {
      return;
    }
    window.addEventListener("scroll", this.throttledHandleScroll);
    this.connected = true;
  }

  disconnect() {
    if (!this.connected) {
      return;
    }
    window.removeEventListener("scroll", this.throttledHandleScroll);
    this.connected = false;
  }

  async checkIntersection(el, postUri, attribution) {
    if (this.seenPosts.has(postUri)) {
      return;
    }
    if (isVisible(el)) {
      // Must be visible for >=1 second to be considered seen
      await wait(1000);
      // check again to make sure it's still visible, and hasn't been marked seen by another checkIntersection call
      if (!isVisible(el) || this.seenPosts.has(postUri)) {
        return;
      }
      if (this.verbose) {
        console.debug("sending interaction seen", postUri, attribution);
      }
      try {
        await this.interactionsDispatch.sendInteraction(
          buildFeedInteraction(
            postUri,
            "app.bsky.feed.defs#interactionSeen",
            attribution,
          ),
        );
        this.seenPosts.add(postUri);
      } catch (error) {
        // pass
      }
    }
  }

  checkAllIntersections() {
    this.observedElements.forEach(({ postUri, el, attribution }) => {
      this.checkIntersection(el, postUri, attribution);
    });
  }

  handleScroll() {
    this.checkAllIntersections();
  }

  register(el, postUri, attribution) {
    // don't double-register
    this.observedElements = this.observedElements.filter(
      (item) => item.postUri !== postUri,
    );
    this.observedElements.push({ postUri, el, attribution });
    // check intersections immediately - this is similar to how the intersection observer works
    this.checkIntersection(el, postUri, attribution);
  }
}
