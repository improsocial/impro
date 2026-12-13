export default {
  data() {
    return {
      permalink: (data) => `/css/${data.stylesheet.fileName}`,
    };
  },

  render(data) {
    return data.stylesheet.code;
  },
};
