import { APP_NAME } from "../../src/js/config.js";

function escapeAttribute(value) {
  return value.replace(
    /[&<>"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character],
  );
}

function metaTag(attribute, name, content) {
  return `<meta ${attribute}="${name}" content="${escapeAttribute(content)}" />`;
}

function setContent(value) {
  return { element: (element) => element.setAttribute("content", value) };
}

function setContentOrRemove(value) {
  return {
    element: (element) =>
      value ? element.setAttribute("content", value) : element.remove(),
  };
}

const removeElement = { element: (element) => element.remove() };

export function rewritePage(page, preview, pageUrl) {
  const { type, title, description, image, largeImage } = preview;
  const extraTags = [
    metaTag("property", "og:url", pageUrl),
    metaTag("property", "og:site_name", APP_NAME),
    image?.alt ? metaTag("property", "og:image:alt", image.alt) : "",
  ].join("");
  let rewriter = new HTMLRewriter()
    .on("title", {
      element: (element) => element.setInnerContent(`${title} · ${APP_NAME}`),
    })
    .on('meta[property="og:type"]', {
      element: (element) => {
        element.setAttribute("content", type);
        element.after(extraTags, { html: true });
      },
    })
    .on(
      'meta[property="og:title"], meta[name="twitter:title"]',
      setContent(title),
    )
    .on('meta[property="og:description"]', setContentOrRemove(description));
  if (image) {
    rewriter = rewriter
      .on(
        'meta[property="og:image"], meta[name="twitter:image"]',
        setContent(image.url),
      )
      .on(
        'meta[property="og:image:width"], meta[property="og:image:height"]',
        removeElement,
      )
      .on(
        'meta[name="twitter:card"]',
        setContent(largeImage ? "summary_large_image" : "summary"),
      );
  }
  return rewriter.transform(page);
}
