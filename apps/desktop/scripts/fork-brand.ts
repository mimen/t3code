import type { Rolldown } from "vite-plus/pack";
import { brandModule } from "../../../scripts/fork/brand.cjs";

export const desktopBrand: Rolldown.Plugin = {
  name: "sproutcode:desktop",
  transform(source, id) {
    const file = id.replaceAll("\\", "/");
    if (!file.includes("/apps/desktop/src/") || !source.includes("T3 Code")) return null;
    // Keep the migration paths, CLI ownership marker and GT source hashes intact.
    if (/\/(DesktopUserData|DesktopLegacyLocalStorage|DesktopCliShim)\.ts$/.test(file)) return null;
    if (source.includes('from "gt-i18n"')) return null;
    return { code: brandModule(source, id), map: null };
  },
};
