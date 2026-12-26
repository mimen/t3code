import { LegendList } from "@legendapp/list/react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  type ForkInboxBriefingEntry,
  forkInboxBriefingDate,
  forkInboxBriefingId,
  forkInboxBriefingPage,
  forkInboxBriefingReply,
  forkInboxBriefingSubject,
  groupForkInboxBriefings,
  forkInboxStopId,
  forkInboxStopsAround,
} from "@t3tools/client-runtime/state/fork-inbox-briefings";
import {
  forkInboxBotKey,
  forkInboxEntryId,
  groupForkInbox,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useLocale } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { COMPOSER_BOTTOM_GUTTER, useComposerBottomInset } from "../../components/ComposerSurface";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AppText } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import {
  inboxActions,
  useForkInbox,
  useForkPastReports,
  useForkReportRequests,
  useInboxBots,
} from "../../state/fork-inbox-list";
import { useEnvironmentScope } from "../../state/session";
import { ThreadHtmlRender } from "../threads/HtmlRenderWebView";
import { useInboxRequestCount } from "./InboxFacts";
import { InboxItemError, InboxJumpButton, useInboxStamp } from "./InboxItemParts";
import { inboxGroupingAtom } from "./InboxList";
import { InboxPageFrame } from "./InboxPageFrame";
import { InboxMessageReply } from "./InboxReplyBox";
import { InboxReportRequests, InboxRequestReply } from "./InboxReportRequests";
import { InboxHeading, InboxReportRow } from "./InboxRow";
import { InboxToast } from "./InboxToast";
import { useInboxNavigation } from "./useInboxNavigation";
import { InboxSwipe } from "./InboxSwipe";
import { useInboxStep, useInboxTurn } from "./useInboxStep";
import { useReportPlaces } from "./useReportPlaces";

/** What a page keeps clear at each side of its own accord. */
const PAGE_GUTTER = 8;
/** As tall as the reply box beside it at rest. */
const DONE_HEIGHT = 48;

const toast = (bottom: number) => <InboxToast bottom={bottom} />;

/** An unread report, opened from the list. */
export function InboxReportItem({ id }: { readonly id: string }) {
  const gt = useGT();
  const inbox = useForkInbox();
  const grouping = useAtomValue(inboxGroupingAtom);
  const step = useInboxStep();
  const turnTo = useInboxTurn();
  const { navigation, openPastReports } = useInboxNavigation();
  // One finished elsewhere, or followed by a newer issue, stays open to read.
  const [seen, setSeen] = useState<ForkInboxBriefingEntry | null>(null);
  const { briefings } = inbox;
  const live = briefings.find((briefing) => forkInboxBriefingId(briefing) === id);
  if (live && live !== seen) setSeen(live);
  const report = live ?? (seen && forkInboxBriefingId(seen) === id ? seen : null);
  const onBack = () => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate("Home"));
  if (!report)
    return (
      <InboxPageFrame
        bot={gt`Inbox`}
        kind=""
        title=""
        version={id}
        onBack={onBack}
        renderFloating={toast}
      >
        {inbox.reach.pending ? (
          <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
        ) : (
          <AppText className="px-1 text-foreground-muted">{gt`This is no longer open.`}</AppText>
        )}
      </InboxPageFrame>
    );
  const requests = groupForkInbox(inbox.open, grouping, inbox.nowMs).flatMap(
    ({ entries }) => entries,
  );
  const { previous, next } = forkInboxStopsAround(requests, briefings, report);
  return (
    <InboxSwipe id={id} previous={previous} next={next} onOpen={turnTo}>
      <Report
        key={id}
        report={report}
        nowMs={inbox.nowMs}
        actions={[step("previous", previous), step("next", next)]}
        version={JSON.stringify([
          id,
          previous && forkInboxStopId(previous),
          next && forkInboxStopId(next),
        ])}
        onBack={onBack}
        onPast={() => openPastReports(report)}
        onDone={
          live &&
          (() => {
            Keyboard.dismiss();
            inboxActions.finishBriefing(live);
            // The next one down, as after an answer. After the last one, the list.
            if (next) turnTo(next);
            else onBack();
          })
        }
      />
    </InboxSwipe>
  );
}

/** A report open to read: the page scrolls between its bar and the reply box. */
function Report(props: {
  readonly report: ForkInboxBriefingEntry;
  readonly nowMs: number;
  readonly actions?: readonly AppBarAction[];
  readonly version: string;
  readonly onBack: () => void;
  readonly onPast?: () => void;
  /** Absent where there is nothing left to finish. */
  readonly onDone?: (() => void) | undefined;
}) {
  const { report, onDone, onPast } = props;
  const { environmentId, threadId } = report;
  const gt = useGT();
  const stamp = useInboxStamp(props.nowMs);
  const { colors } = useControlTheme();
  const { openThread, openEntryOver } = useInboxNavigation();
  const bots = useInboxBots();
  const bot = bots.name(forkInboxBotKey(report));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const bottomInset = useComposerBottomInset();
  const editor = useRef<ComposerEditorHandle | null>(null);
  const { requests, open } = useForkReportRequests(report);
  const places = useReportPlaces(
    requests.map(({ id }) => id),
    open,
  );
  const { jump } = places;
  const countLabel = useInboxRequestCount();
  const [replyId, setReplyId] = useState<string | null>(null);
  const replyTo = requests.find((request) => request.state === "open" && request.id === replyId);
  // A box that goes away does not say it lost the focus, so what is kept is which one has it.
  const box = replyTo?.id ?? "report";
  const [focusedBox, setFocusedBox] = useState<string | null>(null);
  const onFocusChange = (focused: boolean) => setFocusedBox(focused ? box : null);
  const subject = forkInboxBriefingSubject(report);
  return (
    <InboxPageFrame
      bot={bot}
      kind={gt({ context: "a page a bot wrote to be read" })`Report`}
      title={report.report}
      version={props.version}
      scrollRef={jump.ref}
      onScroll={jump.onScroll}
      {...(props.actions ? { actions: props.actions } : {})}
      menus={[
        {
          title: gt`More actions`,
          icon: "ellipsis",
          separateBackground: true,
          items: [
            {
              id: "thread",
              title: gt`Open thread`,
              icon: "arrow.up.right",
              onPress: () => openThread({ environmentId, threadId }),
            },
          ],
        },
      ]}
      onBack={props.onBack}
      facts={
        <View className="flex-row flex-wrap items-center justify-between gap-x-4">
          <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
            {stamp(report.at)}
          </AppText>
          {onPast ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={12}
              className="active:opacity-60"
              onPress={onPast}
            >
              <AppText textRole="footnote" className="font-t3-medium text-primary-text">
                {gt`Past reports`}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      }
      renderReply={(onHeight) => (
        <View
          className="flex-row items-end"
          onLayout={({ nativeEvent }) => onHeight(nativeEvent.layout.height)}
        >
          <View className="min-w-0 flex-1">
            {replyTo?.state === "open" ? (
              <InboxRequestReply
                key={replyTo.item.requestId}
                request={replyTo}
                bot={bot}
                editorRef={editor}
                onShow={() => places.show(replyTo.id)}
                onClear={() => setReplyId(null)}
                onAnswered={() => {
                  setReplyId(null);
                  places.onAnswered(replyTo.id);
                }}
                onSaid={() => places.onSaid(replyTo.id)}
                onFocusChange={onFocusChange}
              />
            ) : (
              <InboxMessageReply
                entry={subject}
                bot={bot}
                write={(reply) => forkInboxBriefingReply(report, reply)}
                onHeight={() => {}}
                onFocusChange={onFocusChange}
                editorRef={editor}
              />
            )}
          </View>
          {onDone && focusedBox !== box ? (
            <Pressable
              accessibilityRole="button"
              disabled={!canOperate}
              className={cn(
                "-ml-1 mr-3 items-center justify-center rounded-full bg-primary px-5 active:opacity-70",
                !canOperate && "opacity-45",
              )}
              style={{ height: DONE_HEIGHT, marginBottom: bottomInset + COMPOSER_BOTTOM_GUTTER }}
              onPress={onDone}
            >
              <AppText textRole="body" className="font-t3-medium text-primary-foreground">
                {gt({ context: "a task the user finished" })`Done`}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      )}
      renderFloating={(bottom) => (
        <InboxToast
          bottom={bottom}
          reading={report}
          above={
            jump.below && open.length > 0 ? (
              <InboxJumpButton counts label={countLabel(open.length)} onPress={jump.show} />
            ) : null
          }
        />
      )}
    >
      <InboxItemError entry={{ ...report, key: report.id }} />
      <InboxItemError entry={subject} />
      <View className="px-1">
        <View style={{ marginHorizontal: -PAGE_GUTTER }}>
          <ThreadHtmlRender
            forkPage
            environmentId={environmentId}
            threadId={threadId}
            render={forkInboxBriefingPage(report)}
            frameWidth={0}
            iconColor={colors["--color-icon-subtle"]}
          />
        </View>
      </View>
      <InboxReportRequests
        requests={requests}
        bots={bots}
        bot={bot}
        onOpen={(entry) => openEntryOver(forkInboxEntryId(entry))}
        nowMs={props.nowMs}
        replyTo={replyTo?.id ?? null}
        onReply={(id) => {
          setReplyId(id);
          editor.current?.focus();
        }}
        onAnswered={(id) => {
          places.onAnswered(id);
          // The Undo is under the keyboard, and `Keyboard.dismiss` does not reach the native editor.
          Keyboard.dismiss();
          editor.current?.blur();
        }}
        places={places}
      />
    </InboxPageFrame>
  );
}

type PastReports = Pick<ForkInboxBriefingEntry, "environmentId" | "threadId" | "botId"> & {
  /** The one that is open. */
  readonly report?: string;
};

/** One bot's past reports, newest first, under the name of each. */
export function InboxPastReportsScreen({ route }: StaticScreenProps<PastReports>) {
  const gt = useGT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const { nowMs } = useForkInbox();
  const bots = useInboxBots();
  const { navigation, openPastReports } = useInboxNavigation();
  const { report: openId } = route.params;
  const { briefings, pending, failed } = useForkPastReports(route.params);
  const onBack = () => navigation.goBack();
  const open = briefings.find((briefing) => forkInboxBriefingId(briefing) === openId);
  if (open) return <Report report={open} nowMs={nowMs} version={openId!} onBack={onBack} />;
  const lines = groupForkInboxBriefings(briefings).flatMap(({ report, issues }) => [
    { id: `series:${report}`, report, count: issues.length },
    ...issues.map((briefing) => ({ id: forkInboxBriefingId(briefing), briefing })),
  ]);
  return (
    <>
      <AppBar
        title={bots.name(forkInboxBotKey(route.params))}
        subtitle={gt`Past reports`}
        onBack={onBack}
      />
      <ScreenContent>
        {lines.length === 0 ? (
          <View className="flex-1 items-center justify-center bg-screen">
            {pending ? (
              <AppActivityIndicator
                colorClassName="accent-icon-muted"
                accessibilityLabel={gt`Loading past reports…`}
              />
            ) : (
              <AppText className="text-foreground-muted">
                {failed ? gt`Could not load past reports.` : gt`No past reports.`}
              </AppText>
            )}
          </View>
        ) : (
          <LegendList
            data={lines}
            keyExtractor={(line) => line.id}
            getItemType={(line) => ("briefing" in line ? "briefing" : "series")}
            estimatedItemSize={76}
            recycleItems
            renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
            contentInsetAdjustmentBehavior="automatic"
            className="bg-screen"
            contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
            renderItem={({ item: line }) =>
              "briefing" in line ? (
                <InboxReportRow
                  title={forkInboxBriefingDate(line.briefing.at, { nowMs, locale, weekday: true })}
                  takeaway={line.briefing.takeaway}
                  onPress={() => openPastReports(line.briefing, line.id)}
                />
              ) : (
                <InboxHeading label={line.report} count={line.count} />
              )
            }
          />
        )}
        <InboxToast bottom={insets.bottom + 16} />
      </ScreenContent>
    </>
  );
}
