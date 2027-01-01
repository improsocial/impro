import { wait, throttle } from "/js/utils.js";

function isVisible(element) {
  return (
    element.getBoundingClientRect().top < window.innerHeight &&
    element.getBoundingClientRect().bottom > 0
  );
}

export class PostSeenObserver {
  constructor(feedFeedbackService, feedProxyUrl, { verbose = false } = {}) {
    this.verbose = verbose;
    this.feedFeedbackService = feedFeedbackService;
    this.feedProxyUrl = feedProxyUrl;
    this.observedElements = []; // { postUri, el, attribution }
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
        await this.feedFeedbackService.sendSeen(
          { feedProxyUrl: this.feedProxyUrl, ...attribution },
          postUri,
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
