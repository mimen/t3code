import { useAtomValue } from "@effect/atom-react";
import {
  forkInboxAgo,
  forkInboxElapsed,
  type ForkInboxExchange,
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
import type { ChatAttachment } from "@t3tools/contracts";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ForkInboxTalkRun } from "@t3tools/contracts/forkInboxTalk";
import { Image } from "expo-image";
import { useGT, useLocale, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useImageAssetUrlState } from "../../state/assets";
import { useEnvironmentPresentation } from "../../state/presentation";
import { type InboxBots, inboxSession } from "../../state/fork-inbox-list";
import { ForkBotIcon } from "../threads/forkBotIcon";
import { questionPicture, QuestionPicture, useQuestionImages } from "../threads/forkQuestionImages";
import { QuestionMarkdown } from "../threads/ForkQuestionCard";
import { useVisibleSecondClock } from "../threads/use-visible-second-clock";

type Entry = ForkInboxEntry | ForkInboxHistoryEntry;
const THUMB = 52;

/** The item behind an entry, which stays the same when its bot replaces a draft with another. */
export const talkAbout = (
  entry: Parameters<typeof forkInboxEntryId>[0],
  item: ForkInboxTalkItem | null,
) => forkInboxEntryId({ ...entry, key: item?.forkTalk?.id ?? entry.key });

export function useInboxExchange(entry: Entry, item: ForkInboxTalkItem | null): ForkInboxExchange {
  const about = talkAbout(entry, item);
  const outgoing = useAtomValue(inboxSession.stateAtom, (state) => state.outgoing);
  return forkInboxExchange(
    item,
    outgoing.filter((message) => message.about === about),
  );
}

/** Its bot sent it back. The same mark in the list and under the title. */
export function InboxNews({ news }: { readonly news: string | undefined }) {
  const label = forkInboxNewsLabel(news, useMessages());
  if (!label) return null;
  return (
    <View className="flex-row items-center gap-1.5">
      <View className="size-[7px] rounded-full bg-adaptive-blue-500-400" />
      <AppText textRole="footnote" numberOfLines={1} className="text-adaptive-blue-600-400">
        {label}
      </AppText>
    </View>
  );
}

function AttachedPicture(props: {
  readonly environmentId: EnvironmentId;
  readonly file: ChatAttachment;
}) {
  const { file } = props;
  const state = useImageAssetUrlState(
    props.environmentId,
    file.type === "image" ? { _tag: "attachment", attachmentId: file.id } : null,
  );
  return state._tag === "Success" ? (
    <Image
      source={{ uri: state.url }}
      accessibilityLabel={file.name}
      contentFit="cover"
      style={{ width: THUMB, height: THUMB, borderRadius: 9 }}
    />
  ) : (
    <AppText textRole="footnote" className="text-foreground-muted">
      {file.name}
    </AppText>
  );
}

function Pictures(props: {
  readonly said: ForkInboxSaid;
  readonly entry: Entry;
  readonly images: ReturnType<typeof useQuestionImages>;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.entry;
  const { before, after } = props.said.pictures;
  if (after.length === 0) return null;
  const thumb = (url: string) => {
    const picture = questionPicture(`![](<${url}>)`, {
      environmentId,
      threadId,
      workspaceRoot: null,
    });
    return picture ? (
      <View key={url} style={{ width: THUMB, height: THUMB, overflow: "hidden", borderRadius: 9 }}>
        <QuestionPicture
          picture={picture}
          width={THUMB}
          square
          label={picture.name ?? gt`Picture`}
          onPress={() => props.images.open(picture)}
        />
      </View>
    ) : null;
  };
  return (
    <View className="mt-2 flex-row items-center gap-1.5">
      {before ? thumb(before) : null}
      {before ? (
        <SymbolView
          name="chevron.right"
          size={12}
          weight="semibold"
          tintColorClassName="accent-foreground-muted"
        />
      ) : null}
      {after.slice(0, 5).map(thumb)}
    </View>
  );
}

function Yours(props: {
  readonly said: ForkInboxSaid;
  readonly entry: Entry;
  readonly onEdit: (text: string) => void;
}) {
  const { said, entry } = props;
  const { outgoing } = said;
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(entry.environmentId);
  const machine = presentation?.entry.target.label ?? "";
  const action = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      hitSlop={10}
      className="active:opacity-60"
      onPress={onPress}
    >
      <AppText textRole="footnote" className="text-primary-text">
        {label}
      </AppText>
    </Pressable>
  );
  return (
    <View className="max-w-[82%] items-end gap-1 self-end">
      {said.attachments.length > 0 ? (
        <View className="flex-row flex-wrap justify-end gap-1.5">
          {said.attachments.map((file) => (
            <AttachedPicture key={file.id} environmentId={entry.environmentId} file={file} />
          ))}
        </View>
      ) : null}
      {said.text ? (
        <View className="rounded-[20px] bg-user-bubble px-3.5 py-2">
          <AppText selectable textRole="body" className="text-user-bubble-foreground">
            {said.text}
          </AppText>
        </View>
      ) : null}
      {outgoing?.phase === "failed" || outgoing?.phase === "held" ? (
        <View accessibilityLiveRegion="polite" className="flex-row flex-wrap justify-end gap-x-4">
          <AppText
            textRole="footnote"
            className={
              outgoing.phase === "failed" ? "text-danger-foreground" : "text-foreground-muted"
            }
          >
            {outgoing.phase === "held"
              ? gt`Sends when ${{ machine }} is back`
              : (outgoing.error ?? gt`This was not sent.`)}
          </AppText>
          {outgoing.phase === "failed"
            ? action(gt`Try again`, () => inboxSession.retry(outgoing.id))
            : null}
          {outgoing.editable
            ? action(gt`Edit`, () => {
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
  const key = forkInboxBotKey(props.entry);
  return (
    <View className="flex-row gap-2.5">
      <View className="h-5 justify-center">
        <ForkBotIcon bot={props.bots.of(key)} size={18} />
      </View>
      <View className="min-w-0 flex-1">
        <View className="h-5 flex-row items-center gap-2">
          <AppText textRole="footnote" numberOfLines={1} className="shrink font-t3-medium">
            {props.bots.name(key)}
          </AppText>
          <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
            {props.when}
          </AppText>
        </View>
        {props.children}
      </View>
      {props.end ? <View className="h-5 justify-center">{props.end}</View> : null}
    </View>
  );
}

/** What T3 knows of the bot's work: that it has the item, since when, and the step if it named one. */
function Working(props: {
  readonly since: string;
  readonly run: ForkInboxTalkRun | undefined;
  /** The server has the words. */
  readonly arrived: boolean;
  readonly entry: Entry;
  readonly bots: InboxBots;
}) {
  const gt = useGT();
  const elapsed = forkInboxElapsed(props.since, useVisibleSecondClock(true));
  return (
    <Theirs
      entry={props.entry}
      bots={props.bots}
      when={
        !props.arrived
          ? gt`Sending`
          : props.run?.started === false
            ? gt`Finishing other work first`
            : gt`Working for ${{ time: elapsed }}`
      }
      end={<AppActivityIndicator size="small" colorClassName="accent-icon-muted" />}
    >
      {props.run?.step ? (
        <AppText textRole="body" numberOfLines={1}>
          {props.run.step}
        </AppText>
      ) : null}
    </Theirs>
  );
}

/**
 * What was said about the item, on the reply box. Closed it is the last word, or the message its
 * bot is at work on. Open it is everything, over the lower half of the page.
 */
export function InboxTalk(props: {
  readonly entry: Entry;
  readonly item: ForkInboxTalkItem | null;
  readonly exchange: ForkInboxExchange;
  readonly run: ForkInboxTalkRun | undefined;
  readonly bots: InboxBots;
  readonly nowMs: number;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onEdit: (text: string) => void;
  /** Runs on in the page, under the question it is about, rather than over the page. */
  readonly inline?: boolean;
}) {
  const { entry, bots, exchange, open } = props;
  const { earlier, latest, workingSince } = exchange;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { height } = useWindowDimensions();
  const { environmentId, threadId } = entry;
  const images = useQuestionImages({ environmentId, threadId, workspaceRoot: null });
  const last = latest.at(-1);
  if (!last) return null;
  const word = (said: ForkInboxSaid, brief: boolean) =>
    said.from === "user" ? (
      <Yours key={said.id} said={said} entry={entry} onEdit={props.onEdit} />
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
        end={
          brief ? (
            <SymbolView
              name="chevron.up"
              size={13}
              weight="semibold"
              tintColorClassName="accent-foreground-muted"
            />
          ) : null
        }
      >
        {said.from === "t3" ? (
          <AppText textRole="body" className="text-foreground-muted">
            {forkInboxNoteLabel(said.note, m)}
          </AppText>
        ) : brief ? (
          <AppText textRole="body" numberOfLines={3}>
            {said.text}
          </AppText>
        ) : (
          <QuestionMarkdown
            value={said.text}
            environmentId={environmentId}
            threadId={threadId}
            workspaceRoot={null}
          />
        )}
        {brief ? null : <Pictures said={said} entry={entry} images={images} />}
      </Theirs>
    );
  const held = latest.some(({ outgoing }) => outgoing?.phase === "held");
  const working =
    workingSince && !held ? (
      <Working
        since={workingSince}
        run={props.run}
        arrived={props.item?.forkTalk?.waitingSince !== undefined}
        entry={entry}
        bots={bots}
      />
    ) : null;
  if (props.inline)
    return (
      <View className="gap-3.5 px-1 pt-3.5">
        {earlier.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            hitSlop={12}
            className="self-start active:opacity-60"
            onPress={() => props.onOpen(!open)}
          >
            <AppText textRole="footnote" className="text-foreground-muted">
              {earlier.length === 1
                ? gt`1 earlier message`
                : gt`${{ count: earlier.length }} earlier messages`}
            </AppText>
          </Pressable>
        ) : null}
        {[...(open ? earlier : []), ...latest].map((said) => word(said, false))}
        {working}
        {images.viewer}
      </View>
    );
  if (open)
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Hide what was said`}
          className="h-7 items-center justify-center"
          onPress={() => props.onOpen(false)}
        >
          <View className="h-[5px] w-9 rounded-full bg-foreground/20" />
        </Pressable>
        <ScrollView
          style={{ maxHeight: height * 0.5 }}
          contentContainerStyle={{ gap: 14, paddingHorizontal: 18, paddingBottom: 12 }}
          keyboardShouldPersistTaps="handled"
          contentOffset={{ x: 0, y: 100_000 }}
        >
          {[...earlier, ...latest].map((said) => word(said, false))}
          {working}
        </ScrollView>
        {images.viewer}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Show what was said`}
      className="mx-3 mb-1 gap-3 rounded-3xl border border-border bg-card px-3.5 pb-3 pt-2.5 shadow-lg active:opacity-80"
      onPress={() => props.onOpen(true)}
    >
      {working || last.from === "user"
        ? latest
            .filter(({ from }) => from === "user")
            .slice(-1)
            .map((said) => word(said, false))
        : word(last, true)}
      {working}
    </Pressable>
  );
}
