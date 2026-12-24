/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    tailwindcss: {},
    // Neither Opera Mini nor KaiOS can run the site, and their prefixes went to every visitor.
    autoprefixer: { overrideBrowserslist: ['defaults', 'not op_mini all', 'not kaios > 0'] },
  },
};

export default config;
