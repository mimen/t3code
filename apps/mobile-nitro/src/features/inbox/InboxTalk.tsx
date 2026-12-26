import { useAtomValue } from "@effect/atom-react";
import {
  forkInboxAgo,
  forkInboxBefore,
  forkInboxElapsed,
  forkInboxExchange,
  forkInboxNewsLabel,
  forkInboxNoteLabel,
  type ForkInboxSaid,
  type ForkInboxTalkItem,
} from "@t3tools/client-runtime/state/fork-inbox-exchange";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import type { ForkInboxTalkRun } from "@t3tools/contracts/forkInboxTalk";
import { msg } from "gt-i18n";
import { type ReactNode, useState } from "react";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { useSecondClock } from "../../lib/useSecondClock.ts";
import { clearComposerDraft, setComposerDraftText } from "../../state/composerDrafts.ts";
import { clearDraftAttachments } from "../../state/composerAttachments.ts";
import { type InboxBots, inboxActions, inboxSession } from "../../state/forkInboxList.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ForkBotIcon } from "../home/ForkBotIcon.tsx";
import { MessageMarkdown } from "../thread/MessageMarkdown.tsx";
import { InboxOptionPicture, optionPicture } from "./InboxOptionPicture.tsx";
import { useInboxNavigation } from "./useInboxNavigation.ts";
import { inboxReplyFiles } from "./InboxReplyBox.tsx";

type Entry = ForkInboxEntry | ForkInboxHistoryEntry;
const THUMB = 52;
const OPEN_HEIGHT = 380;

/** The item behind an entry, which stays the same when its bot replaces a draft with another. */
export const talkAbout = (
  entry: Parameters<typeof forkInboxEntryId>[0],
  item: ForkInboxTalkItem | null,
) => forkInboxEntryId({ ...entry, key: item?.forkTalk?.id ?? entry.key });

/** Its bot sent it back. The same mark in the list and under the title. */
export function InboxNews({ news }: { readonly news: string | undefined }) {
  const theme = useTheme();
  const label = forkInboxNewsLabel(news, useMessages());
  if (!label) return null;
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View
        layout={{ width: 7, height: 7 }}
        style={{ background: theme.primary, cornerRadius: 3.5 }}
      />
      <Text fontSize={14} color={theme.primaryText} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** What was said about an item, and everything a page needs to go on with it. */
export function useInboxTalk(input: {
  readonly entry: Entry;
  readonly item: ForkInboxTalkItem | null;
  readonly detail: ForkInboxItemResult | null;
  readonly bots: InboxBots;
  readonly nowMs: number;
  /** Where the user writes about it, for words that come back to be edited. */
  readonly draftKey: string;
}) {
  const { entry, item, detail, draftKey } = input;
  const about = talkAbout(entry, item);
  const outgoing = useAtomValue(inboxSession.stateAtom, (state) => state.outgoing);
  const exchange = forkInboxExchange(
    item,
    outgoing.filter((message) => message.about === about),
  );
  const run = detail?.talkRun;
  return {
    working: exchange.workingSince !== null,
    before: item && forkInboxBefore(item),
    onStop: run ? () => void inboxActions.stop(entry, run) : undefined,
    /** Sends what the box holds and empties it, handing the item to its bot. */
    say: async (key: string, text: string): Promise<boolean> => {
      const attachments = await inboxReplyFiles(key, entry.environmentId);
      if (!item || attachments === null) return false;
      inboxActions.say(entry, item, text, { text, attachments });
      clearDraftAttachments(key, entry.environmentId);
      clearComposerDraft(key);
      return true;
    },
    block:
      exchange.latest.length > 0 ? (
        <InboxTalk
          entry={entry}
          exchange={exchange}
          arrived={item?.forkTalk?.waitingSince !== undefined}
          run={run}
          bots={input.bots}
          nowMs={input.nowMs}
          onEdit={(text) => setComposerDraftText(draftKey, text)}
        />
      ) : null,
  };
}
export type InboxTalkState = ReturnType<typeof useInboxTalk>;

function Yours(props: { readonly said: ForkInboxSaid; readonly onEdit: (text: string) => void }) {
  const { said } = props;
  const { outgoing } = said;
  const m = useMessages();
  const theme = useTheme();
  const action = (label: string, onPress: () => void) => (
    <Pressable layout={{ minHeight: 32, justifyContent: "center" }} onPress={onPress}>
      <Text fontSize={14} color={theme.primaryText}>
        {label}
      </Text>
    </Pressable>
  );
  return (
    <View layout={{ alignSelf: "flex-end", alignItems: "flex-end", maxWidth: "82%", gap: 4 }}>
      {said.attachments.map(({ id, name }) => (
        <Text key={id} fontSize={14} color={theme.muted} numberOfLines={1}>
          {name}
        </Text>
      ))}
      {said.text ? (
        <View
          layout={{ paddingHorizontal: 14, paddingVertical: 8 }}
          style={{ background: theme.userBubble, cornerRadius: 20 }}
        >
          <Text fontSize={16} lineHeight={23} color={theme.userBubbleForeground} numberOfLines={0}>
            {said.text}
          </Text>
        </View>
      ) : null}
      {outgoing?.phase === "failed" || outgoing?.phase === "held" ? (
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <Text
            fontSize={14}
            color={outgoing.phase === "failed" ? theme.danger : theme.muted}
            numberOfLines={2}
            layout={{ flexShrink: 1 }}
          >
            {outgoing.phase === "held"
              ? m(msg("Waiting to send"))
              : (outgoing.error ?? m(msg("This was not sent.")))}
          </Text>
          {outgoing.phase === "failed"
            ? action(m(msg("Try again")), () => inboxSession.retry(outgoing.id))
            : null}
          {outgoing.editable
            ? action(m(msg("Edit")), () => {
                const text = inboxSession.recall(outgoing.id);
                if (text !== null) props.onEdit(text);
              })
            : null}
        </View>
      ) : null}
    </View>
  );
}

function Theirs(props: {
  readonly entry: Entry;
  readonly bots: InboxBots;
  readonly when: string;
  readonly end?: ReactNode;
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const key = forkInboxBotKey(props.entry);
  return (
    <View layout={{ flexDirection: "row", gap: 10 }}>
      <View layout={{ height: 20, justifyContent: "center" }}>
        <ForkBotIcon bot={props.bots.of(key)} size={18} />
      </View>
      <View layout={{ flex: 1, gap: 2 }}>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            fontSize={14}
            fontWeight="medium"
            color={theme.foreground}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {props.bots.name(key)}
          </Text>
          <Text fontSize={14} color={theme.muted}>
            {props.when}
          </Text>
        </View>
        {props.children}
      </View>
      {props.end}
    </View>
  );
}

function Pictures(props: { readonly said: ForkInboxSaid; readonly entry: Entry }) {
  const theme = useTheme();
  const { navigation } = useInboxNavigation();
  const { environmentId, threadId } = props.entry;
  const { before, after } = props.said.pictures;
  if (after.length === 0) return null;
  const thumb = (url: string) => {
    const picture = optionPicture(`![](<${url}>)`, "", {
      environmentId,
      threadId,
      workspaceRoot: null,
    });
    return picture ? (
      <InboxOptionPicture
        key={url}
        environmentId={environmentId}
        picture={picture}
        width={THUMB}
        onPress={() =>
          navigation.push("ImagePreview", {
            environmentId,
            title: picture.title,
            items: [picture],
            initialIndex: 0,
          })
        }
      />
    ) : null;
  };
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6 }}>
      {before ? thumb(before) : null}
      {before ? <Icon name="chevron.right" size={12} color={theme.muted} /> : null}
      {after.slice(0, 5).map(thumb)}
    </View>
  );
}

/** What T3 knows of the bot's work: that it has the item, since when, and the step if it named one. */
function Working(props: {
  readonly since: string;
  readonly arrived: boolean;
  readonly run: ForkInboxTalkRun | undefined;
  readonly entry: Entry;
  readonly bots: InboxBots;
}) {
  const m = useMessages();
  const theme = useTheme();
  const time = forkInboxElapsed(props.since, useSecondClock(true));
  return (
    <Theirs
      entry={props.entry}
      bots={props.bots}
      when={
        !props.arrived
          ? m(msg("Sending"))
          : props.run?.started === false
            ? m(msg("Finishing other work first"))
            : m(msg`Working for ${{ time }}`)
      }
      end={<ActivityIndicator layout={{ width: 20, height: 20 }} />}
    >
      {props.run?.step ? (
        <Text fontSize={16} lineHeight={23} color={theme.foreground} numberOfLines={1}>
          {props.run.step}
        </Text>
      ) : null}
    </Theirs>
  );
}

/**
 * What was said about the item, on the reply box. Closed it is the last word, or the message its
 * bot is at work on. Open it is everything.
 */
function InboxTalk(props: {
  readonly entry: Entry;
  readonly exchange: ReturnType<typeof forkInboxExchange>;
  readonly arrived: boolean;
  readonly run: ForkInboxTalkRun | undefined;
  readonly bots: InboxBots;
  readonly nowMs: number;
  readonly onEdit: (text: string) => void;
}) {
  const { entry, bots, exchange } = props;
  const { earlier, latest, workingSince } = exchange;
  const m = useMessages();
  const theme = useTheme();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const last = latest.at(-1)!;
  const word = (said: ForkInboxSaid, brief: boolean) =>
    said.from === "user" ? (
      <Yours key={said.id} said={said} onEdit={props.onEdit} />
    ) : (
      <Theirs
        key={said.id}
        entry={entry}
        bots={bots}
        when={forkInboxAgo(said.at, {
          nowMs: Math.max(props.nowMs, Date.parse(said.at)),
          locale,
          m,
        })}
        end={brief ? <Icon name="chevron.up" size={13} color={theme.muted} /> : null}
      >
        {said.from === "t3" || brief ? (
          <Text
            fontSize={16}
            lineHeight={23}
            color={said.from === "t3" ? theme.muted : theme.foreground}
            numberOfLines={brief ? 3 : 0}
          >
            {said.from === "t3" ? forkInboxNoteLabel(said.note, m) : said.text}
          </Text>
        ) : (
          <MessageMarkdown
            threadRef={{ environmentId: entry.environmentId, threadId: entry.threadId }}
            text={said.text}
            workspaceRoot={null}
          />
        )}
        {brief ? null : <Pictures said={said} entry={entry} />}
      </Theirs>
    );
  const held = latest.some(({ outgoing }) => outgoing?.phase === "held");
  const working =
    workingSince && !held ? (
      <Working
        since={workingSince}
        arrived={props.arrived}
        run={props.run}
        entry={entry}
        bots={bots}
      />
    ) : null;
  if (open)
    return (
      <View
        layout={{ borderWidth: 1, paddingBottom: 4 }}
        style={{ background: theme.screen, borderColor: theme.border, cornerRadius: 32 }}
      >
        <Pressable
          layout={{ height: 32, alignItems: "center", justifyContent: "center" }}
          onPress={() => setOpen(false)}
        >
          <View
            layout={{ width: 36, height: 5 }}
            style={{ background: theme.tertiary, cornerRadius: 2.5 }}
          />
        </Pressable>
        <ScrollView layout={{ height: OPEN_HEIGHT }}>
          <ScrollViewContent layout={{ gap: 14, paddingHorizontal: 18, paddingBottom: 12 }}>
            {[...earlier, ...latest].map((said) => word(said, false))}
            {working}
          </ScrollViewContent>
        </ScrollView>
      </View>
    );
  const yours = latest.findLast(({ from }) => from === "user");
  const waits = working !== null || last.from === "user";
  return (
    <View layout={{ paddingHorizontal: 12, paddingBottom: 2 }}>
      <GlassSurface
        cornerRadius={24}
        layout={{ gap: 12, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12 }}
      >
        {waits ? (yours ? word(yours, false) : null) : word(last, true)}
        {working}
        {/* Words that came back have buttons of their own. */}
        {waits && yours?.outgoing ? null : (
          <MenuOverlay
            items={[]}
            onSelect={() => {}}
            accessibilityTitle={m(msg("Show what was said"))}
            onPress={() => setOpen(true)}
          />
        )}
      </GlassSurface>
    </View>
  );
}
