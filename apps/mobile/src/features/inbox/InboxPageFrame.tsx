import type { ReactNode, RefObject } from "react";
import { createContext, useState } from "react";
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  type ScrollViewInstance,
  View,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";

import { useComposerBottomInset } from "../../components/ComposerSurface";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { AppText } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenHeaderButton } from "../../components/ui/ScreenHeaderButton";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { InboxSwipeArea, InboxSwipedPage } from "./InboxSwipe";

/** UIKit fills the right of the bar from the screen edge inward, so the menu has to come first. */
const fromEdge = Platform.OS === "ios";

/** How much of the page's lower edge the reply box covers, for content that ends just above it. */
export const InboxCovered = createContext(0);

/** The page every entry shares: whose it is, what can be done with it, what it is about. */
export function InboxPageFrame({
  scrollRef,
  ...props
}: {
  readonly bot: string;
  readonly kind: string;
  readonly title?: string;
  readonly facts?: ReactNode;
  readonly actions?: readonly AppBarAction[];
  readonly menus?: readonly AppBarMenu[];
  readonly trailing?: ReactNode;
  /** Names what the bar offers, so its native items follow. */
  readonly version: string;
  readonly onBack: () => void;
  readonly children: ReactNode;
  readonly renderReply?: ((onHeight: (height: number) => void) => ReactNode) | undefined;
  /** What was said about the entry, on the reply box. Raised, it covers the page's lower half. */
  readonly talk?: ReactNode;
  readonly raised?: boolean;
  /** Stays above the reply box while the page scrolls under it. */
  readonly pinned?: ReactNode;
  readonly renderFloating?: ((bottom: number) => ReactNode) | undefined;
  readonly scrollRef?: RefObject<ScrollViewInstance | null>;
  readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}) {
  const [replyHeight, setReplyHeight] = useState(0);
  const [pinnedHeight, setPinnedHeight] = useState(0);
  const composerBottomInset = useComposerBottomInset();
  const [talkHeight, setTalkHeight] = useState(0);
  const covered =
    replyHeight +
    (props.pinned && !props.raised ? pinnedHeight : 0) +
    (props.talk ? talkHeight : 0);
  return (
    <>
      <AppBar
        title={props.bot}
        subtitle={props.kind}
        optionsVersion={props.version}
        onBack={props.onBack}
        {...(props.actions && !fromEdge ? { actions: props.actions } : {})}
        {...(props.menus ? { menus: props.menus } : {})}
        trailing={
          props.actions?.length && fromEdge
            ? [...props.actions]
                .reverse()
                .map(({ loading: _loading, icon, ...action }) => (
                  <ScreenHeaderButton
                    key={action.accessibilityLabel}
                    {...action}
                    icon={typeof icon === "string" ? icon : icon.ios}
                  />
                ))
            : props.trailing
        }
      />
      <ScreenContent>
        <InboxSwipedPage>
          <InboxSwipeArea>
            <NativeScrollView
              ref={scrollRef}
              className="flex-1 bg-screen"
              contentInsetAdjustmentBehavior="automatic"
              automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              onScroll={props.onScroll}
              scrollEventThrottle={32}
              contentContainerStyle={{
                width: "100%",
                maxWidth: 720,
                alignSelf: "center",
                paddingHorizontal: 16,
                paddingTop: 8,
                paddingBottom: covered + (props.pinned ? 0 : 20),
              }}
            >
              {props.title !== undefined ? (
                <View className="gap-1 px-1 pb-3.5">
                  <AppText accessibilityRole="header" textRole="title" className="font-t3-medium">
                    {props.title}
                  </AppText>
                  {props.facts}
                </View>
              ) : null}
              <InboxCovered value={covered}>{props.children}</InboxCovered>
            </NativeScrollView>
          </InboxSwipeArea>
          <KeyboardStickyView
            pointerEvents="box-none"
            style={{ position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }}
            offset={{ closed: 0, opened: composerBottomInset }}
          >
            <View
              pointerEvents="box-none"
              // A pinned row is where the page ends, so nothing shows through under it.
              className={
                props.raised
                  ? "rounded-t-[32px] border-t border-border bg-screen shadow-lg"
                  : props.pinned
                    ? "bg-screen"
                    : undefined
              }
              style={{
                position: "absolute",
                bottom: 0,
                left: 0,
                right: 0,
                maxWidth: 720,
                alignSelf: "center",
              }}
            >
              {props.pinned && !props.raised ? (
                <View
                  style={{ paddingHorizontal: 16 }}
                  onLayout={({ nativeEvent }: LayoutChangeEvent) =>
                    setPinnedHeight(nativeEvent.layout.height)
                  }
                >
                  {props.pinned}
                </View>
              ) : null}
              {props.talk ? (
                <View
                  onLayout={({ nativeEvent }: LayoutChangeEvent) =>
                    setTalkHeight(nativeEvent.layout.height)
                  }
                >
                  {props.talk}
                </View>
              ) : null}
              {props.renderReply?.(setReplyHeight)}
            </View>
          </KeyboardStickyView>
        </InboxSwipedPage>
        {props.renderFloating?.(covered + 12)}
      </ScreenContent>
    </>
  );
}
