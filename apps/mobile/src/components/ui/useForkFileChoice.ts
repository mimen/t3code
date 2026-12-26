import { requireNativeModule } from "expo";
import { msg, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";

import type { FilePreviewItem, FilePreviewViewerProps } from "./FilePreviewModal.types";
import { useControlTheme } from "./useControlTheme";

const NativeControls = requireNativeModule<{
  /** Absent in an app from before the viewer could choose. */
  offerFileChoice?(identifier: string, title: string, color: string, textColor: string): void;
  addListener(
    event: "filePreviewChoose",
    listener: (event: { readonly identifier: string; readonly index: number }) => void,
  ): { remove(): void };
}>("T3NativeControls");

/** Offers the native viewer's Choose button. Call it before the effect that opens the viewer. */
export function useForkFileChoice(identifier: string, props: FilePreviewViewerProps) {
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const chosen = useEffectEvent((index: number) => {
    const picture = props.source.kind === "image" ? props.source.images[index] : undefined;
    if (picture) props.forkChoose?.(picture as FilePreviewItem);
  });
  const chooses = props.forkChoose !== undefined;
  const { colors } = useControlTheme();
  const readColors = useEffectEvent(
    () => [colors["--color-primary"], colors["--color-primary-foreground"]] as const,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- offers the choice before the viewer opens, and hears which picture it was made on
  useEffect(() => {
    if (!chooses || !NativeControls.offerFileChoice) return;
    NativeControls.offerFileChoice(
      identifier,
      readMessages()(msg({ context: "verb, picks the picture on screen" })`Choose`),
      ...readColors(),
    );
    const subscription = NativeControls.addListener("filePreviewChoose", (event) => {
      if (event.identifier === identifier) chosen(event.index);
    });
    return () => subscription.remove();
  }, [chooses, identifier]);
}
