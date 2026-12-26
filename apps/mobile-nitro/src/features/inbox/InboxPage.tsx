import { useAtomValue } from "@effect/atom-react";
import type { ForkInboxSubject } from "@t3tools/client-runtime/state/fork-inbox-actions";
import { forkInboxVersionId } from "@t3tools/client-runtime/state/fork-inbox-list";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { forkInboxReply } from "@t3tools/contracts/forkBots";
import { msg } from "gt-i18n";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { readComposerDraft } from "../../state/composerDrafts.ts";
import { inboxActions, inboxMessageDraftKey, inboxSession } from "../../state/forkInboxList.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { type HeaderMenu, NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useThreadContentInsets } from "../thread/embedWidth.ts";
import { InboxReplyBox, inboxReplyFiles } from "./InboxReplyBox.tsx";
import { InboxSwipedPage } from "./InboxSwipe.tsx";
import type { InboxTalkState } from "./InboxTalk.tsx";

type Measured = { getFrameInWindow(): { readonly y: number; readonly height: number } };
/** One line of the question is not enough to have seen it. */
const SEEN = 40;

/** Whether the choices are still below what is on screen, and the way down to them. */
export function useOptionsBelow(enabled: boolean) {
  const card = useRef<Measured | null>(null);
  const foot = useRef<Measured | null>(null);
  const [below, setBelow] = useState(false);
  const [turn, setTurn] = useState(0);
  const measure = () => {
    const bottom = foot.current?.getFrameInWindow().y;
    if (!enabled || bottom === undefined) return;
    // The list draws the choices only as they come near, so without a view they are below.
    const frame = card.current?.getFrameInWindow();
    setBelow(!frame || frame.height === 0 || frame.y > bottom - SEEN);
  };
  const latest = useRef(measure);
  useEffect(() => {
    latest.current = measure;
  });
  // The page has to be laid out before the first look, and a picture above can still grow.
  useEffect(() => {
    if (!enabled) return;
    const timers = [400, 1_500].map((ms) => setTimeout(() => latest.current(), ms));
    return () => timers.forEach(clearTimeout);
  }, [enabled]);
  return {
    enabled,
    below: enabled && below,
    onScroll: measure,
    show: () => setTurn(turn + 1),
    // The list only moves to an anchor that changed, so each turn nudges it by less than a pixel.
    anchor: turn > 0 ? { key: "options", alignment: (turn % 2) / 10_000 } : undefined,
    cardRef: (view: Measured | null) => {
      card.current = view;
    },
    footRef: (view: Measured | null) => {
      foot.current = view;
    },
  };
}
type OptionsBelow = ReturnType<typeof useOptionsBelow>;

/** The page every entry shares: whose it is, what can be done with it, what it is about. */
export function InboxPage(props: {
  readonly bot: string;
  readonly kind: string;
  readonly title: string;
  readonly facts?: ReactNode;
  readonly actions?: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly icon: string;
    readonly onPress: () => void;
  }>;
  readonly menus?: ReadonlyArray<HeaderMenu>;
  readonly children: ReactNode;
  readonly reply?: ReactNode;
  /** What was said about the entry, on the reply box. */
  readonly talk?: ReactNode;
  /** Stays above the reply box while the page scrolls under it. */
  readonly pinned?: ReactNode;
  readonly options?: OptionsBelow;
}) {
  const m = useMessages();
  const theme = useTheme();
  const sides = useThreadContentInsets();
  const { options, actions } = props;
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: props.bot, ...(props.kind ? { subtitle: props.kind } : {}) }}
        {...(actions?.length
          ? {
              actions: {
                items: actions.map(({ id, title, icon }) => ({ id, title, systemImage: icon })),
                onSelect: (id) => actions.find((action) => action.id === id)?.onPress(),
              },
            }
          : {})}
        {...(props.menus?.length ? { menus: props.menus } : {})}
      />
      <InboxSwipedPage>
        <View layout={{ flex: 1, paddingLeft: sides.left, paddingRight: sides.right }}>
          <ScrollPage
            lazy
            gap={14}
            paddingHorizontal={16}
            paddingTop={8}
            paddingBottom={props.pinned ? 0 : 16}
            background={theme.screen}
            safeArea={false}
            forkAnchor={options?.anchor}
            onForkScroll={options?.enabled ? options.onScroll : undefined}
            bottomAccessory={
              <View
                ref={options?.footRef}
                layout={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: 0,
                }}
                // A pinned row is where the page ends, so nothing shows through under it.
                {...(props.pinned ? { style: { background: theme.screen } } : {})}
              >
                {options?.below ? (
                  <View
                    layout={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: -56,
                      flexDirection: "row",
                      justifyContent: "center",
                    }}
                  >
                    <GlassSurface
                      cornerRadius={22}
                      interactive
                      layout={{
                        height: 44,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        paddingHorizontal: 20,
                      }}
                    >
                      <Icon name="arrow.down" size={15} color={theme.foreground} />
                      <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
                        {m(msg("Show options"))}
                      </Text>
                      <MenuOverlay
                        items={[]}
                        onSelect={() => {}}
                        accessibilityTitle={m(msg("Show options"))}
                        onPress={options.show}
                      />
                    </GlassSurface>
                  </View>
                ) : null}
                {props.pinned ? (
                  <View layout={{ paddingHorizontal: 16 }}>{props.pinned}</View>
                ) : null}
                {props.talk}
                {props.reply}
              </View>
            }
          >
            <View key="title" layout={{ gap: 4 }}>
              <Text fontSize={20} lineHeight={27} fontWeight="medium" color={theme.foreground}>
                {props.title}
              </Text>
              {props.facts}
            </View>
            {props.children}
          </ScrollPage>
        </View>
      </InboxSwipedPage>
    </View>
  );
}

export function InboxNote(props: { readonly children: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={14} lineHeight={20} color={theme.muted} numberOfLines={0}>
      {props.children}
    </Text>
  );
}

export function InboxItemError({ entry }: { readonly entry: ForkInboxSubject }) {
  const theme = useTheme();
  const error = useAtomValue(inboxSession.stateAtom, (state) =>
    state.errors.get(forkInboxVersionId(entry)),
  );
  return error ? (
    <Text fontSize={14} lineHeight={20} color={theme.danger} numberOfLines={0}>
      {error}
    </Text>
  ) : null;
}

/** The reply box where the entry is not itself a question: it writes to the bot about it. */
export function InboxMessageReply(props: {
  readonly entry: ForkInboxSubject;
  readonly bot: string;
  readonly onSent?: () => void;
  /** How the message names what it is about. */
  readonly write?: (reply: string) => string;
  /** Keeps the item open and goes back and forth about it, where the server can. */
  readonly talk?: InboxTalkState | null;
  readonly draftKey?: string;
}) {
  const { entry, talk } = props;
  const { environmentId, threadId } = entry;
  const thread = useAtomValue(environmentThreadShells.threadShellAtom({ environmentId, threadId }));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const draftKey = props.draftKey ?? inboxMessageDraftKey(forkInboxVersionId(entry));
  // A deleted thread has nobody left to write to.
  if (!thread) return null;
  return (
    <InboxReplyBox
      environmentId={environmentId}
      bot={props.bot}
      draftKey={draftKey}
      disabled={!canOperate}
      onStop={talk?.onStop}
      onSend={() =>
        void (talk
          ? talk.say(draftKey, readComposerDraft(draftKey).text).then((sent) => {
              if (sent) props.onSent?.();
            })
          : inboxReplyFiles(draftKey, environmentId).then((attachments) => {
              if (attachments === null) return;
              const { text } = readComposerDraft(draftKey);
              inboxActions.reply(entry, {
                text: props.write ? props.write(text) : forkInboxReply(entry.title, text),
                attachments,
              });
              props.onSent?.();
            }))
      }
    />
  );
}
