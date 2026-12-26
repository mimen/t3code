import * as Dialog from "./Dialog";
import { requireNativeModule } from "expo";
import { useMessages, msg, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import type {
  FilePreviewImage,
  FilePreviewItem,
  FilePreviewModalProps,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";
import { FilePreviewSession } from "./FilePreviewSession";
import { useControlTheme } from "./useControlTheme"; // fork: inbox

export type {
  FilePreviewItem,
  FilePreviewSource,
  ResolvedFilePreviewSource,
} from "./FilePreviewModal.types";

const NativeControls = requireNativeModule<{
  presentFile(
    uri: string,
    name: string,
    sourceIdentifier: string,
    identifier: string,
  ): Promise<void>;
  presentFiles(
    uris: readonly (string | null)[],
    names: readonly string[],
    selectedIndex: number,
    sourceIdentifiers: readonly string[],
    identifier: string,
  ): Promise<void>;
  updateFile(identifier: string, index: number, uri: string | null): Promise<void>;
  dismissFile(identifier: string): Promise<void>;
  isFilePreviewFinished(identifier: string): boolean;
  // fork: inbox. Absent in an app from before the viewer could choose.
  offerFileChoice?(identifier: string, title: string, color: string, textColor: string): void;
  addListener(
    event: "filePreviewChoose",
    listener: (event: { readonly identifier: string; readonly index: number }) => void,
  ): { remove(): void };
}>("T3NativeControls");

// Null tells the viewer an image failed; undefined means its URL has not arrived yet.
const nativeUri = (image: FilePreviewImage) => (image.failed ? null : image.uri);

function NativeFilePreview(props: FilePreviewViewerProps) {
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const gt = useGT();
  const identifier = useId();
  // Later URLs reach the native presentation through updateFile instead of presenting again.
  const [presented] = useState(props.source);
  const delivered = useRef<(string | null | undefined)[]>([]);
  const onRequestClose = useEffectEvent(props.onRequestClose);
  // fork: inbox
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
  const onPresent = useEffectEvent((isFinished: () => boolean) => props.onPresent?.(isFinished));
  const onOpenError = useEffectEvent((error: unknown) => {
    if (props.onOpenError) props.onOpenError(error);
    else
      Dialog.alert(gt`Could not open preview`, gt`The file could not be loaded. Please try again.`);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- presents the native file preview and dismisses it on cleanup
  useEffect(() => {
    let canceled = false;
    let presentation: Promise<void>;
    // Images hand over before every URL resolves; other files must download first so Quick Look can refuse them.
    if (presented.kind === "image") {
      const { images, selectedIndex } = presented;
      delivered.current = images.map((image) => image.uri);
      presentation = NativeControls.presentFiles(
        images.map((image) => image.uri ?? null),
        images.map(
          (image) =>
            image.name ?? readMessages()(msg({ context: "noun, preview window title" })`Preview`),
        ),
        selectedIndex,
        images.map((image) => image.sourceIdentifier ?? ""),
        identifier,
      );
    } else {
      const { uri, name, sourceIdentifier } = presented;
      presentation = NativeControls.presentFile(
        uri,
        name ?? readMessages()(msg({ context: "noun, preview window title" })`Preview`),
        sourceIdentifier ?? "",
        identifier,
      );
    }
    onPresent(() => NativeControls.isFilePreviewFinished(identifier));
    void presentation
      .catch((error: unknown) => {
        if (!canceled) onOpenError(error);
      })
      .finally(() => {
        if (!canceled) onRequestClose();
      });
    return () => {
      canceled = true;
      void NativeControls.dismissFile(identifier).catch(() => undefined);
    };
  }, [presented, identifier]);

  const images = props.source.kind === "image" ? props.source.images : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands image URLs that resolve after opening to the native viewer
  useEffect(() => {
    images?.forEach((image, index) => {
      const uri = nativeUri(image);
      if (uri === undefined || delivered.current[index] === uri) return;
      delivered.current[index] = uri;
      void NativeControls.updateFile(identifier, index, uri).catch(() => undefined);
    });
  }, [images, identifier]);

  return null;
}

/** Shows images, PDFs and documents full screen in the native viewer (Android: FilePreviewModal.android.tsx). */
export function FilePreviewModal(props: FilePreviewModalProps) {
  return <FilePreviewSession {...props} progressiveGallery Viewer={NativeFilePreview} />;
}
