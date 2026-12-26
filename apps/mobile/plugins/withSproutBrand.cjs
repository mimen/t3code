// fork: branding. Wrap the final worker so Uniwind, Expo, and GT still process the same inputs.
const fs = require("node:fs");
const path = require("node:path");
const { brandSource } = require("../../mobile-nitro/bundler/brand.fork.cjs");

module.exports = (config) => ({
  ...config,
  transformerPath: __filename,
  transformer: { ...config.transformer, sproutWorker: config.transformerPath },
});

module.exports.transform = (config, projectRoot, filename, data, options) => {
  const worker = require(config.sproutWorker);
  if (/\.(?:tsx?|json)$/.test(filename) && !filename.includes("node_modules/")) {
    const code = data.toString("utf8");
    const result = brandSource(code, path.resolve(projectRoot, filename));
    if (result !== code) data = Buffer.from(result);
  }
  return worker.transform(config, projectRoot, filename, data, options);
};

module.exports.getCacheKey = (config, options) => {
  const worker = require(config.sproutWorker);
  return [
    config.sproutWorker,
    worker.getCacheKey?.(config, options),
    ...[
      require.resolve("../../mobile-nitro/bundler/brand.fork.cjs"),
      require.resolve("../../../scripts/fork/brand.cjs"),
      require.resolve("../../../packages/client-runtime/fork/brandCatalog.cjs"),
      require.resolve("../src/i18n/translations/en.json"),
    ].map((file) => fs.readFileSync(file, "utf8")),
  ].join("\n");
};
