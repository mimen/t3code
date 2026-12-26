import { useAtomValue } from "@effect/atom-react";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import type {
  ForkInboxSettleEntry,
  ForkInboxSettleItem,
} from "@t3tools/client-runtime/state/fork-inbox-actions";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxPullRequestTarget,
  threadLandingApproval,
  threadPullRequestEntry,
  type ThreadPullRequestProps,
  isForkInboxPullRequestUnreadable,
} from "@t3tools/client-runtime/state/fork-inbox-pull-request";
import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import { pullRequestHostAnswer } from "@t3tools/client-runtime/state/pull-requests";
import type { PullRequestDetail } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { useProjects, useThreadShell } from "../../state/entities";
import { inboxActions } from "../../state/fork-inbox-list";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom } from "../../state/server";
import {
  PullRequestMarkdown,
  PullRequestMarkdownRepository,
} from "../pull-requests/PullRequestMarkdown";
import { PullRequestMergeControls } from "../pull-requests/PullRequestMergeControls";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { type PullRequestParams, pullRequestTarget } from "../pull-requests/usePullRequestDiff";
import { usePullRequestStack } from "../pull-requests/usePullRequestStack";
import { QUESTION_CARD } from "../threads/forkQuestionPlaces";
import { InboxApproveToLand } from "./InboxApproveToLand";

/** The pull request an entry is about, or null where nothing here can read it. */
export function useInboxPullRequest(
  entry: Pick<ForkInboxEntry, "environmentId" | "threadId" | "category">,
  item: Pick<ForkInboxQuestionItem, "questions">,
) {
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const { environmentId, threadId } = entry;
  const target = forkInboxPullRequestTarget({
    entry,
    item,
    projects: useProjects(),
    configLoaded: (id) => serverConfigs.has(id),
    projectId: useThreadShell({ environmentId, threadId })?.projectId,
  });
  const params: PullRequestParams | null = target && {
    environmentId: target.environmentId,
    ...target.reference,
    ...(target.landing ? { forkLands: true } : {}),
  };
  const atom = params && composerPullRequests.detail(pullRequestTarget(params));
  const query = useEnvironmentQuery(atom);
  // T3 shows a close before the host agreed to it. Only the host's word ends the entry.
  const answer = useEnvironmentQuery(atom && pullRequestHostAnswer(atom));
  const { refresh } = query;
  const readable = target !== null;
  // A bot that rewrote the item has pushed to its pull request, so it is read afresh.
  const version = item.questions[0]?.id;
  useFocusEffect(() => {
    if (readable && version) refresh();
  });
  if (!target || !params || (!query.data && isForkInboxPullRequestUnreadable(query.failure)))
    return null;
  return {
    target,
    params,
    pr: query.data,
    // A stored answer paints first, and a closed one may have been reopened since.
    current: answer.successResult?.value ?? null,
    error: query.data ? null : query.error,
    refresh,
  };
}
type Review = NonNullable<ReturnType<typeof useInboxPullRequest>>;

/** Closes the entry once its pull request ends, on this page or anywhere else. */
export function useSettleInboxPullRequest(props: {
  readonly entry: ForkInboxSettleEntry;
  readonly item: ForkInboxSettleItem;
  readonly review: Review | null;
  readonly onClosed?: () => void;
}) {
  const { entry, item, review } = props;
  const current = review?.current ?? null;
  const [watched, setWatched] = useState(false);
  if (current?.state === "open" && !watched) setWatched(true);
  const state = current?.state;
  const settle = useEffectEvent(() => {
    if (!current) return;
    const named = review?.target.named === true;
    void inboxActions
      .settlePullRequest(entry, item, current, { named, watched })
      .then((over) => over && watched && props.onClosed?.());
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a merge or close arrives with a host read, whoever made it
  useEffect(() => {
    if (state !== undefined && state !== "open") settle();
  }, [state]);
}

/** The pull request as its author wrote it. Its code, checks and activity are on T3's own screen. */
export function InboxPullRequestCard(props: {
  readonly review: Review;
  /** The merge row continues the card. */
  readonly open: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { pr, params, error, refresh } = props.review;
  const status = pr && pullRequestStatus(pr, m);
  const number = `#${params.number}`;
  return (
    <View className={cn(QUESTION_CARD, props.open && "rounded-b-none border-b-0")}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={[pr?.title, number].filter(Boolean).join(", ")}
        className="min-h-[52px] flex-row items-center gap-2.5 px-4 active:opacity-60"
        onPress={() => navigation.dispatch(StackActions.push("PullRequest", params))}
      >
        {status ? (
          <SymbolView name={status.icon} size={17} tintColorClassName={status.tint} />
        ) : null}
        <AppText textRole="body" numberOfLines={1} className="min-w-0 flex-1 font-t3-medium">
          {pr?.title ?? params.repository}
        </AppText>
        <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
          {number}
        </AppText>
        <SymbolView
          name="arrow.up.right"
          size={12}
          weight="medium"
          tintColorClassName="accent-foreground-muted"
        />
      </Pressable>
      <View className="border-t border-border-subtle px-4 pb-5 pt-4">
        {pr ? (
          <PullRequestMarkdownRepository changeRequest={pr} params={params}>
            {pr.body.trim() ? (
              <PullRequestMarkdown markdown={pr.body} />
            ) : (
              <AppText className="text-foreground-muted">{gt`No description provided.`}</AppText>
            )}
          </PullRequestMarkdownRepository>
        ) : error ? (
          <View className="items-start gap-3">
            <AppText selectable className="text-foreground-muted">
              {error}
            </AppText>
            <Button size="compact" label={gt`Try again`} onPress={refresh} />
          </View>
        ) : (
          <AppActivityIndicator className="my-8" colorClassName="accent-icon" />
        )}
      </View>
    </View>
  );
}

/**
 * T3's own merge row, with its confirm step and the version on screen, kept above the reply box. One
 * its bot lands gets the approval instead.
 */
export function InboxPullRequestMerge(props: {
  readonly review: Review;
  readonly pr: PullRequestDetail;
  readonly approve: ((headSha: string) => Promise<boolean>) | null;
}) {
  const { review, pr, approve } = props;
  return (
    <View className="overflow-hidden rounded-b-[20px] border border-t-0 border-border bg-card">
      {review.target.landing ? (
        <InboxApproveToLand pr={pr} approve={approve} showNewest={review.refresh} />
      ) : (
        <MergeRow pr={pr} params={review.params} />
      )}
    </View>
  );
}

function MergeRow(props: { readonly pr: PullRequestDetail; readonly params: PullRequestParams }) {
  const stack = usePullRequestStack(props.params, props.pr);
  return <PullRequestMergeControls pr={props.pr} params={props.params} stack={stack} />;
}

/** Only mounted for an explicit request to approve or merge a particular PR in the thread. */
export function ThreadPullRequest(props: ThreadPullRequestProps) {
  const review = useInboxPullRequest({ ...props.thread, category: "code" }, props.request);
  const gt = useGT();
  useSettleInboxPullRequest({ ...threadPullRequestEntry(props), review });
  if (!review?.current)
    return (
      <AppText className="px-3 py-2 text-sm text-muted-foreground">
        {review && !review.error ? gt`Checking pull request…` : gt`Pull request unavailable`}
      </AppText>
    );
  if (!review.target.landing) return <MergeRow pr={review.current} params={review.params} />;
  const approve = threadLandingApproval(props, review.target, inboxActions);
  return <InboxApproveToLand pr={review.current} approve={approve} showNewest={review.refresh} />;
}
