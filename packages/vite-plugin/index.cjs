/**
 * For projects without `"type": "module"`, where Vite may load the config as
 * CommonJS, which can't `require` an ES module. Vite accepts a promise as a
 * plugin, so this loads the real one and passes it on.
 */
module.exports = function pointEdit(options) {
  return import("./dist/index.js").then((plugin) => plugin.default(options));
};
