import type { EnvironmentIdentificationMode } from "@t3tools/contracts/settings";
import { msg, useGT, useMessages } from "gt-react";

import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import {
  resolveEnvironmentIdentificationPillLabel,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { sproutLandscapeVariant } from "../SproutLandscape";

const labels = {
  artwork: msg("Automatic"),
  "dev-artwork": msg("Day"),
  "nightly-artwork": msg("Night"),
  pill: msg("Version pill"),
  none: msg("None"),
} satisfies Record<EnvironmentIdentificationMode, string>;

const options = (Object.keys(labels) as EnvironmentIdentificationMode[]).map(
  (key) => [key, labels[key]] as const,
);

export function useSproutHeaderOptions(mode: EnvironmentIdentificationMode) {
  const gt = useGT();
  const m = useMessages();
  const hasPill = resolveEnvironmentIdentificationPillLabel(useEnvironmentStageLabel()) !== null;
  const themeHidesArt =
    useEnvironmentIdentificationMode() === "pill" && sproutLandscapeVariant(mode) !== null;
  return {
    options: hasPill ? options : options.filter(([key]) => key !== "pill"),
    label: m(labels[mode]),
    description: themeHidesArt
      ? gt`This theme hides sidebar artwork.`
      : gt`Automatic shows the sun from 6 AM to 6 PM and the moon at night, using your local time.`,
  };
}
