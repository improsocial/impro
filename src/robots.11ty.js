import { APP_HOST } from "./js/config.js";

export default {
  data() {
    return {
      permalink: "/robots.txt",
    };
  },

  render({ isProductionHost }) {
    const lines = ["User-agent: *", "Allow: /"];
    if (isProductionHost) {
      lines.push("", `Sitemap: https://${APP_HOST}/sitemap.xml`);
    }
    return lines.join("\n") + "\n";
  },
};
