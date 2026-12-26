import type { EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { Image, Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useImageAssetUrlState } from "../../state/assets.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { imageLoaderFor, svgImageLoaderFor } from "../../ui/RemoteImage.tsx";
import { useTheme } from "../../ui/theme.ts";
import type { ImageGalleryItem } from "../files/FilePreviews.tsx";
import { markdownParts } from "../markdown/markdownDocument.ts";
import {
  buildMessageImageGallery,
  type MessageImageContext,
} from "../thread/messageImageSource.ts";
import { cachedImageDimensions, rememberImageDimensions } from "../thread/ViewedImages.tsx";

const TALLEST = 320;
const SVG_PIXEL_SIZE = 1_200;

/** The picture an option's preview is, loaded the way a picture in chat is. */
export function optionPicture(
  preview: string,
  label: string,
  context: MessageImageContext,
): ImageGalleryItem | null {
  const images = markdownParts(preview).flatMap((part) =>
    part.kind === "image" ? [part.image] : [],
  );
  const [item] = buildMessageImageGallery(images, context).items;
  return item ? { ...item, title: label } : null;
}

/** What an option looks like, as wide as its card. Cropped only when it is very tall. */
export function InboxOptionPicture(props: {
  readonly environmentId: EnvironmentId;
  readonly picture: ImageGalleryItem;
  readonly width: number;
  readonly onPress: () => void;
}) {
  const { picture } = props;
  return "resource" in picture ? (
    <AssetPicture {...props} resource={picture.resource} />
  ) : (
    <Frame {...props} image={imageLoaderFor(picture.url)} size={undefined} failed={false} />
  );
}

function AssetPicture(
  props: Parameters<typeof InboxOptionPicture>[0] & {
    readonly resource: Extract<ImageGalleryItem, { resource: unknown }>["resource"];
  },
) {
  const { environmentId, resource } = props;
  const state = useImageAssetUrlState(environmentId, resource);
  const svg = "path" in resource && /\.svg$/i.test(resource.path ?? "");
  const bitmap = !svg && state._tag === "Success" ? imageLoaderFor(state.url) : null;
  const key = `${environmentId}:${JSON.stringify(resource)}`;
  const known = state._tag === "Success" ? state.imageDimensions : undefined;
  rememberImageDimensions(key, known);
  return (
    <Frame
      {...props}
      image={
        bitmap ??
        (svg && state._tag === "Success" ? svgImageLoaderFor(state.url, SVG_PIXEL_SIZE) : null)
      }
      size={known ?? cachedImageDimensions(key)}
      failed={state._tag === "Failure"}
    />
  );
}

function Frame(props: {
  readonly picture: ImageGalleryItem;
  readonly width: number;
  readonly image: ReturnType<typeof imageLoaderFor> | null;
  readonly size: { readonly width: number; readonly height: number } | undefined;
  readonly failed: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { width, size } = props;
  const height = Math.min(
    size && size.width > 0 ? (width * size.height) / size.width : (width * 9) / 16,
    TALLEST,
  );
  return (
    <View
      layout={{ width, height, alignItems: "center", justifyContent: "center", overflow: "hidden" }}
      style={{ background: theme.codeBackground, cornerRadius: 12 }}
    >
      {props.image ? (
        <Image image={props.image} resizeMode="cover" layout={{ width, height }} />
      ) : props.failed ? (
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Image unavailable"))}
        </Text>
      ) : (
        <ActivityIndicator />
      )}
      <MenuOverlay
        items={[]}
        onSelect={() => {}}
        accessibilityTitle={props.picture.title}
        onPress={props.onPress}
      />
    </View>
  );
}
