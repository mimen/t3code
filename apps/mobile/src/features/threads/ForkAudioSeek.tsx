import { useGT } from "gt-react-native";
import { useRef } from "react";
import { View, type GestureResponderEvent } from "react-native";

const STEP_SECONDS = 5;

/** The time a touch at `x` on a track `width` wide seeks to. */
export function forkSeekSeconds(x: number, width: number, duration: number): number {
  if (!(width > 0) || !(duration > 0)) return 0;
  return Math.min(1, Math.max(0, x / width)) * duration;
}

/**
 * Fork: a touch target laid over the inline audio player's progress bar, so a tap or a drag
 * seeks, with a thumb on the 4pt bar at the top of its parent. It draws nothing until the clip
 * has a duration, which is when the player can seek.
 */
export function ForkAudioSeek(props: {
  readonly duration: number;
  readonly currentTime: number;
  readonly onSeek: (seconds: number) => void;
}) {
  const gt = useGT();
  const width = useRef(0);
  const { duration, onSeek } = props;
  if (!(duration > 0)) return null;
  const currentTime = Math.min(duration, Math.max(0, props.currentTime));
  // ponytail: every move event seeks; throttle here if long tracks stutter while dragging.
  const seek = (event: GestureResponderEvent) =>
    onSeek(forkSeekSeconds(event.nativeEvent.locationX, width.current, duration));
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={gt`Seek audio`}
      accessibilityValue={{ min: 0, max: Math.floor(duration), now: Math.floor(currentTime) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) =>
        onSeek(
          Math.min(
            duration,
            Math.max(
              0,
              currentTime +
                (event.nativeEvent.actionName === "increment" ? STEP_SECONDS : -STEP_SECONDS),
            ),
          ),
        )
      }
      onLayout={(event) => {
        width.current = event.nativeEvent.layout.width;
      }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={seek}
      onResponderMove={seek}
      // Inside the parent's bounds, where touches land: it covers the bar and the time under it.
      className="absolute inset-0"
    >
      <View
        pointerEvents="none"
        className="absolute h-3 w-3 rounded-full bg-foreground-muted"
        style={{ top: -4, marginLeft: -6, left: `${(currentTime / duration) * 100}%` }}
      />
    </View>
  );
}
