// fork: branding. Shared by the NitroUI and Expo bundlers, never shipped in the app.
const path = require("node:path");
const {
  brandCatalog,
  catalogAliases,
} = require("../../../packages/client-runtime/fork/brandCatalog.cjs");
const { brandModule } = require("../../../scripts/fork/brand.cjs");

const root = path.resolve(__dirname, "../../..");
const source =
  /^(?:apps\/mobile(?:-nitro)?|packages\/(?:client-runtime|shared|contracts))\/src\/.*\.tsx?$/;
const translation = /^apps\/mobile\/src\/i18n\/translations\/[\w-]+\.json$/;

// Upstream's widgets shorten its name to "T3" in what they say.
const widget =
  /^apps\/mobile(?:-nitro)?\/src\/widgets\/[sS]ubscriptionUsage\w*(?:\.android)?\.tsx?$/;
const brandWidget = (code) => code.replace(/(?<=\b(?:Open|in) |app: ")T3(?=[ "`])/g, "SproutCode");

// Upstream's own pictures, and the 3:2 frame of its mark where the sprout is square. One that is
// gone stops the build, so a moved picture never ships as upstream's logo.
const square = ["frame({ width: height * 1.5, height })", "frame({ width: height, height })"];
const welcome = [
  ["assets/welcome-motion/mark.png", "assets/sprout/welcome.png"],
  ["assets/welcome-motion/light/mark.png", "assets/sprout/welcome.png"],
];
const swaps = {
  "apps/mobile/src/components/brandAssets.ts": [
    ["assets/dev/blueprint-web-apple-touch-180.png", "assets/sprout/icon-square.png"],
    ["assets/nightly/nightly-web-apple-touch-180.png", "assets/sprout/icon-square.png"],
    ["assets/prod/t3-black-web-apple-touch-180.png", "assets/sprout/icon-square.png"],
  ],
  "apps/mobile/src/components/ui/WelcomeIntro.tsx": welcome,
  "apps/mobile-nitro/src/features/connection/WelcomeIntro.tsx": [
    ...welcome,
    ["assets/welcome.jpg", "assets/sprout/splash-dark.png"],
  ],
  "apps/mobile/src/widgets/AgentActivity.tsx": [square],
  "apps/mobile/src/widgets/AgentActivityWidget.tsx": [square],
};
// A component the fork has its own of. The module hands out the fork's in upstream's place.
const modules = {
  "apps/mobile/src/components/T3Wordmark.tsx": 'export { T3Wordmark } from "./ForkWordmark";\n',
};
const swapped = (code, file) =>
  (swaps[file] ?? []).reduce((text, [from, to]) => {
    if (!text.includes(from))
      throw new Error(`${file} no longer has ${from}, which SproutCode replaces`);
    return text.replaceAll(from, to);
  }, code);

let mobileAliases;
function brandSource(code, filename) {
  const relative = path.relative(root, filename);
  if (translation.test(relative)) {
    mobileAliases ??= catalogAliases(require("../../mobile/src/i18n/translations/en.json"));
    return brandCatalog(code, mobileAliases);
  }
  if (!source.test(relative) || relative.endsWith("/licenses.ts")) return code;
  if (Object.hasOwn(modules, relative)) return modules[relative];
  return brandModule(swapped(widget.test(relative) ? brandWidget(code) : code, relative), filename);
}

module.exports = function sproutBrand() {
  return {
    name: "sproutcode",
    transform(code, id) {
      const result = brandSource(code, id);
      return result === code ? null : result;
    },
  };
};
module.exports.brandSource = brandSource;
module.exports.brandSwaps = swaps;
module.exports.brandModules = modules;
