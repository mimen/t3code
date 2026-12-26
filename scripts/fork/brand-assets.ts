// The fork has one set of artwork across channels. Keep upstream's icon exporter
// working on the originals so a regeneration cannot overwrite the pixel grid.
export const SPROUT_ASSET_PATHS = {
  developmentIconComposerProject: "assets/sprout/app-icon.icon",
  developmentIosIconPng: "assets/sprout/icon-square.png",
  developmentUniversalIconPng: "assets/sprout/icon.png",
  developmentDesktopIconPng: "assets/sprout/icon-macos.png",
  developmentWindowsIconIco: "assets/sprout/icon.ico",
  productionIconComposerProject: "assets/sprout/app-icon.icon",
  productionIosIconPng: "assets/sprout/icon-square.png",
  productionMacIconPng: "assets/sprout/icon-macos.png",
  productionLinuxIconPng: "assets/sprout/icon.png",
  productionWindowsIconIco: "assets/sprout/icon.ico",
  nightlyIconComposerProject: "assets/sprout/app-icon.icon",
  nightlyIosIconPng: "assets/sprout/icon-square.png",
  nightlyMacIconPng: "assets/sprout/icon-macos.png",
  nightlyLinuxIconPng: "assets/sprout/icon.png",
  nightlyWindowsIconIco: "assets/sprout/icon.ico",
} as const;
