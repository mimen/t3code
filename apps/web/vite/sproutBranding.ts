import * as NodeModule from "node:module";
import type { Plugin } from "vite-plus";
import { brandModule, brandText } from "../../../scripts/fork/brand.cjs";

// Vite's config bundler rewrites CJS requires of GT to file: URLs, which Node can't load.
const requireFromWeb = NodeModule.createRequire(import.meta.url);
const { brandCatalog, catalogAliases } = requireFromWeb(
  "../../../packages/client-runtime/fork/brandCatalog.cjs",
) as typeof import("../../../packages/client-runtime/fork/brandCatalog.cjs");

// GT precomputes hashes for <T> and gt, but msg() hashes its string at runtime.
// Add aliases while the catalogs are still JSON, then brand UI copy after GT.
function sproutCatalogs(): Plugin {
  let aliases: ReadonlyMap<string, string> | undefined;
  return {
    name: "sprout:catalogs",
    enforce: "pre",
    transform: {
      filter: { id: /\/apps\/web\/src\/i18n\/translations\/[\w-]+\.json$/ },
      handler(source) {
        aliases ??= catalogAliases(requireFromWeb("../src/i18n/translations/en.json"));
        return { code: brandCatalog(source, aliases), map: null };
      },
    },
  };
}

function sproutLabels(): Plugin {
  return {
    name: "sprout:branding",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler: (html) => brandText(html),
    },
    transform: {
      filter: {
        id: {
          include: [
            /\/apps\/web\/src\/.*\.tsx?$/,
            /\/packages\/client-runtime\/src\/.*\.ts$/,
            /\/packages\/shared\/src\/[^/]+Copy\.ts$/,
          ],
          exclude: [/\/state\/forkInboxActions\.ts$/, /\/forkBrand\.ts$/],
        },
      },
      handler(source, id) {
        const result = brandModule(source, id);
        if (result !== source) return { code: result, map: null };
      },
    },
  };
}

export function sproutBranding(): Plugin[] {
  return [sproutCatalogs(), sproutLabels()];
}
