// Shared by Metro, Vite and the desktop packager. Call only on first-party UI source,
// never on user content, wire data, filenames or a dependency's compiled output.
function brandText(source) {
  return source
    .replaceAll("T3%20Code", "SproutCode")
    .replace(
      /(?<!fork of |based on |upstream )\bT3[ -]Code\b(?! to the T3 team| for GitHub| contributors| team\b| SnapShots|\.app\b|\.exe\b)(?: \((?:Fork|mimen)\))?/g,
      "SproutCode",
    );
}

function brandModule(source, filename) {
  if (!source.includes("T3") || /\.(?:test|spec|fixture)\./.test(filename)) return source;
  // GT translations use opaque hash keys. Branding runs after extraction, on
  // static messages only, so the tracked catalogs remain identical to upstream.
  return brandText(source);
}

exports.brandText = brandText;
exports.brandModule = brandModule;
