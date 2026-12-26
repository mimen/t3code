import { Image } from "expo-image";
import type { ComponentProps } from "react";

import type { T3Wordmark as UpstreamWordmark } from "./T3Wordmark";

/** fork: branding. The sprout, which the build's brand step puts where upstream draws its wordmark. */
export function T3Wordmark(props: ComponentProps<typeof UpstreamWordmark>) {
  const size = Math.max(14, props.height);
  return (
    <Image
      accessible={false}
      accessibilityIgnoresInvertColors
      source={require("../../../../assets/sprout/icon.png")}
      style={{ width: size, height: size }}
    />
  );
}
