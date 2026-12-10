import { APP_HOST } from "./js/config.js";

const SITEMAP_PATHS = ["/", "/plugins/community"];

export default {
  data() {
    return {
      permalink: (data) => (data.isProductionHost ? "/sitemap.xml" : false),
    };
  },

  render() {
    const urls = SITEMAP_PATHS.map(
      (path) => `  <url><loc>https://${APP_HOST}${path}</loc></url>`,
    ).join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
  },
};
