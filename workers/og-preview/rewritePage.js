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
  const { type, pageTitle, title, description, images, card } = preview;
  const extraTags = [
    metaTag("property", "og:url", pageUrl),
    metaTag("property", "og:site_name", APP_NAME),
  ].join("");
  const rewriter = new HTMLRewriter()
    .on("title", {
      element: (element) =>
        element.setInnerContent(`${pageTitle} on ${APP_NAME}`),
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
  if (images === null) return rewriter.transform(page);
  const imageTags = images
    .map(
      (url) =>
        metaTag("property", "og:image", url) +
        metaTag("name", "twitter:image", url),
    )
    .join("");
  return rewriter
    .on('meta[property="og:image"]', {
      element: (element) => element.replace(imageTags, { html: true }),
    })
    .on(
      'meta[name="twitter:image"], meta[property="og:image:width"], meta[property="og:image:height"]',
      removeElement,
    )
    .on('meta[name="twitter:card"]', setContentOrRemove(card))
    .transform(page);
}
