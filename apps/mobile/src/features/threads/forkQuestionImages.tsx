import { PresentationSource } from "../../components/ui/NativePresentation";
import { filePreviewSourceIdentifier } from "../../lib/filePreviewGallery";
import { useImageAssetUrlState } from "../../state/assets";
import { classifyMarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import type { AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";

import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import type { FilePreviewItem } from "../../components/ui/FilePreviewModal.types";
import { normalizeNativeMarkdownUrl } from "../../lib/markdownLinks";
import { markdownImageSources } from "../../lib/markdownImageSources";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import type { MarkdownImageRenderer } from "../../native/SelectableMarkdownText.types";
import {
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "./ThreadMarkdownImage";

interface Place {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
}

/** The picture a piece of question text shows, loaded the way a picture in chat is. */
export function questionPicture(markdown: string, place: Place): FilePreviewItem | null {
  const [href] = markdownImageSources(markdown);
  const media =
    href === undefined ? null : resolveMarkdownMediaPreview(href, { ...place, imageEmbed: true });
  return media?.kind === "image" ? media.source : null;
}

/** Draws the pictures in question text as chat does, and opens them in chat's viewer. */
export function useQuestionImages(place: Place) {
  const [opened, setOpened] = useState<FilePreviewSource | null>(null);
  const renderImage: MarkdownImageRenderer = ({ href, alt }) => {
    const source = classifyMarkdownImageSource(href, place.workspaceRoot);
    const media = resolveMarkdownMediaPreview(href, { ...place, imageEmbed: true });
    if (source._tag === "Direct")
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(source.uri)}
          sourceKey={source.uri}
          unavailable={false}
          alt={alt}
          actionsSource={media?.source.actionsSource}
          onPressPreview={setOpened}
        />
      );
    const resource: AssetResource | undefined =
      media?.kind === "image" && "resource" in media.source ? media.source.resource : undefined;
    if (media?.kind !== "image" || resource?._tag !== "media-file")
      return <ThreadMarkdownImageUnavailable alt={alt} />;
    return (
      <ThreadMarkdownImage
        environmentId={place.environmentId}
        resource={resource}
        alt={alt}
        srcFragment={media.source.srcFragment}
        actionsSource={media.source.actionsSource}
        onPressPreview={setOpened}
      />
    );
  };
  const viewer = <FilePreviewModal source={opened} onRequestClose={() => setOpened(null)} />;
  return {
    renderImage,
    open: setOpened,
    viewer,
    withViewer: (text: ReactNode) => (
      <>
        {text}
        {viewer}
      </>
    ),
  };
}

const TALLEST = 320;

/** What an option looks like, as wide as its card. Cropped only when it is very tall. */
export function QuestionPicture(props: {
  readonly picture: FilePreviewItem;
  readonly width: number;
  /** Cropped to its width, as a small one beside others. */
  readonly square?: boolean;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { picture, width } = props;
  const remote = "resource" in picture ? picture : null;
  const asset = useImageAssetUrlState(remote?.environmentId ?? null, remote?.resource ?? null);
  const uri = "uri" in picture ? picture.uri : asset._tag === "Success" ? asset.url : null;
  const [aspect, setAspect] = useState(16 / 9);
  const [failed, setFailed] = useState<string | null>(null);
  const lost = asset._tag === "Failure" && remote !== null;
  return (
    <PresentationSource identifier={filePreviewSourceIdentifier(picture)}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={props.label}
        accessibilityHint={gt`Opens the picture full screen`}
        // No pressed fade: the viewer puts back the opacity it finds while the finger is down.
        className="overflow-hidden rounded-xl bg-md-code-bg"
        style={{ width, height: props.square ? width : Math.min(width / aspect, TALLEST) }}
        onPress={props.onPress}
      >
        {uri === null || failed === uri ? (
          <View className="flex-1 items-center justify-center">
            {lost || failed !== null ? (
              <AppText textRole="footnote" className="text-foreground-muted">
                {gt`Image unavailable`}
              </AppText>
            ) : null}
          </View>
        ) : (
          <Image
            source={{ uri }}
            contentFit="cover"
            cachePolicy="memory-disk"
            accessible={false}
            style={{ width: "100%", height: "100%" }}
            onLoad={({ source }) => {
              if (source.width > 0 && source.height > 0) setAspect(source.width / source.height);
            }}
            onError={() => setFailed(uri)}
          />
        )}
      </Pressable>
    </PresentationSource>
  );
}
