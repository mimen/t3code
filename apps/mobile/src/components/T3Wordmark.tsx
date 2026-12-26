// fork: branding. Keep the upstream component contract for work-log rows.
import { Image } from "expo-image";
import type { ColorValue } from "react-native";

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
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
