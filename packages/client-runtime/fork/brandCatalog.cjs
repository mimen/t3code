const { hashContent } = require("gt-i18n/internal");
const { brandText } = require("../../../scripts/fork/brand.cjs");

// Precompiled calls use the upstream hash. Runtime calls hash the branded
// source tree. Serve the same translation under both without editing catalogs.
function catalogAliases(english) {
  const aliases = new Map();
  const format = { $format: "MESSAGE_TREE" };
  for (const [key, tree] of Object.entries(english)) {
    const original = JSON.stringify(tree);
    const branded = brandText(original);
    if (original !== branded && hashContent(tree, format) === key) {
      aliases.set(key, hashContent(JSON.parse(branded), format));
    }
  }
  return aliases;
}

function brandCatalog(json, aliases) {
  const catalog = JSON.parse(brandText(json));
  for (const [original, alias] of aliases) {
    if (Object.hasOwn(catalog, original)) catalog[alias] = catalog[original];
  }
  return JSON.stringify(catalog);
}

exports.catalogAliases = catalogAliases;
exports.brandCatalog = brandCatalog;
