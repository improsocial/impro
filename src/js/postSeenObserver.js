import { wait, throttle } from "/js/utils.js";
import { getFeedItemAttribution } from "/js/dataHelpers.js";

function isVisible(element) {
  return (
    element.getBoundingClientRect().top < window.innerHeight &&
    element.getBoundingClientRect().bottom > 0
  );
}

export class PostSeenObserver {
  constructor(feedFeedbackService, feedSource, { verbose = false } = {}) {
    this.verbose = verbose;
    this.feedFeedbackService = feedFeedbackService;
    this.feedSource = feedSource;
    this.observedElements = new Map(); // postUri -> { el, attribution }
    this.seenPosts = new Set();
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

  async checkIntersection(el, postUri) {
    if (this.seenPosts.has(postUri)) {
      return;
    }
    if (isVisible(el)) {
      // Must be visible for >=1 second to be considered seen
      await wait(1000);
      const current = this.observedElements.get(postUri);
      if (
        !this.connected ||
        current?.el !== el ||
        this.seenPosts.has(postUri) ||
        !isVisible(el)
      ) {
        return;
      }
      const { attribution } = current;
      if (this.verbose) {
        console.debug("sending interaction seen", postUri, attribution);
      }
      try {
        await this.feedFeedbackService.sendSeen(attribution, postUri);
        this.seenPosts.add(postUri);
      } catch (error) {
        // pass
      }
    }
  }

  checkAllIntersections() {
    this.observedElements.forEach(({ el }, postUri) => {
      this.checkIntersection(el, postUri);
    });
  }

  handleScroll() {
    this.checkAllIntersections();
  }

  register(el, postUri, attribution) {
    this.observedElements.set(postUri, { el, attribution });
    // check intersections immediately - this is similar to how the intersection observer works
    this.checkIntersection(el, postUri);
  }

  registerFeedItems(container, feedItems) {
    this.observedElements.clear();
    const feedItemsByPostUri = new Map(
      feedItems.map((feedItem) => [feedItem.post.uri, feedItem]),
    );
    container
      .querySelectorAll(
        `.feed-item[data-feed-generator-uri="${this.feedSource.feedUri}"]`,
      )
      .forEach((element) => {
        const feedItem = feedItemsByPostUri.get(element.dataset.postUri);
        if (feedItem) {
          this.register(
            element,
            feedItem.post.uri,
            getFeedItemAttribution(this.feedSource, feedItem),
          );
        }
      });
  }
}
