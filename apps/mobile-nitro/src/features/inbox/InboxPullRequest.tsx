import { useAtomValue } from "@effect/atom-react";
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
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useIsFocused } from "../../lib/screenState.ts";
import type { DetailRoutes } from "../../routes.ts";
import { formatQueryError, pullRequests } from "../../state/forge.ts";
import { inboxActions } from "../../state/forkInboxList.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  environmentProjects,
  environmentThreadShells,
  projectAtomOrNone,
} from "../../state/threads.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ForgeMarkdown, ForgeMediaContext } from "../forge/ForgeMarkdown.tsx";
import { usePullRequestAction } from "../pull-requests/pullRequestActions.ts";
import { type PullRequestParams, pullRequestTarget } from "../pull-requests/pullRequestDiff.ts";
import {
  MergeControls,
  OverviewContext,
  type OverviewContextValue,
} from "../pull-requests/PullRequestOverview.tsx";
import { usePullRequestPermissions } from "../pull-requests/pullRequestPermissions.ts";
import { pullRequestStatus, toneColor } from "../pull-requests/pullRequestPresentation.ts";
import { usePullRequestStack } from "../pull-requests/pullRequestStack.ts";
import { InboxApproveToLand } from "./InboxApproveToLand.tsx";
import { InboxCard } from "./InboxCard.tsx";

const NO_DETAIL = Atom.make(AsyncResult.initial<PullRequestDetail, never>(false));

/** The pull request an entry is about, or null where nothing here can read it. */
export function useInboxPullRequest(
  entry: Pick<ForkInboxEntry, "environmentId" | "threadId" | "category">,
  item: Pick<ForkInboxQuestionItem, "questions">,
) {
  const { environmentId, threadId } = entry;
  const serverConfigs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const projectId = useAtomValue(
    environmentThreadShells.threadShellAtom({ environmentId, threadId }),
    (thread) => thread?.projectId,
  );
  const { category } = entry;
  const target = useMemo(
    () =>
      forkInboxPullRequestTarget({
        entry: { environmentId, category },
        item,
        projects,
        configLoaded: (id) => serverConfigs.has(id),
        projectId,
      }),
    [environmentId, category, item, projects, serverConfigs, projectId],
  );
  const params = useMemo<PullRequestParams | null>(
    () =>
      target && {
        environmentId: target.environmentId,
        ...target.reference,
        title: `#${target.reference.number}`,
        ...(target.landing ? { forkLands: true } : {}),
      },
    [target],
  );
  const atom = useMemo(
    () => (params ? pullRequests.detail(pullRequestTarget(params)) : NO_DETAIL),
    [params],
  );
  const result = useAtomValue(atom);
  // T3 shows a close before the host agreed to it. Only the host's word ends the entry.
  const answer = useAtomValue(pullRequestHostAnswer(atom));
  const focused = useIsFocused();
  const version = item.questions[0]?.id;
  useEffect(() => {
    if (focused && atom !== NO_DETAIL) appAtomRegistry.refresh(atom);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a bot that rewrote the item has pushed to its pull request, so it is read afresh
  }, [focused, atom, version]);
  const pr = AsyncResult.getOrElse(result, () => null);
  const failure = result._tag === "Failure" && pr === null ? result.cause : null;
  if (
    !target ||
    !params ||
    (failure !== null && isForkInboxPullRequestUnreadable(Cause.squash(failure)))
  )
    return null;
  return {
    target,
    params,
    pr,
    // A stored answer paints first, and a closed one may have been reopened since.
    current: answer._tag === "Success" && !answer.waiting ? answer.value : null,
    error: failure === null ? null : formatQueryError(failure),
    refresh: () => appAtomRegistry.refresh(atom),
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
  useEffect(() => {
    if (state !== undefined && state !== "open") settle();
  }, [state]);
}

/** The pull request as its author wrote it. Its code, checks and activity are on T3's own screen. */
export function InboxPullRequestCard(props: { readonly review: Review }) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { pr, params, error, refresh } = props.review;
  const project = useAtomValue(projectAtomOrNone(params.environmentId, params.projectId));
  const cwd = project?.workspaceRoot;
  const media = useMemo(
    () =>
      cwd === undefined
        ? null
        : { environmentId: params.environmentId, cwd, repository: params.repository },
    [cwd, params],
  );
  const status = pr && pullRequestStatus(pr);
  return (
    <InboxCard>
      <Pressable
        onPress={() => navigation.push("PullRequest", params)}
        layout={{
          minHeight: 52,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
        }}
      >
        {status ? (
          <Icon name={status.icon} size={17} color={toneColor(theme, status.tone)} />
        ) : null}
        <Text
          fontSize={16}
          fontWeight="medium"
          color={theme.foreground}
          numberOfLines={1}
          layout={{ flex: 1 }}
        >
          {pr?.title ?? params.repository}
        </Text>
        <Text fontSize={14} color={theme.muted}>
          {`#${params.number}`}
        </Text>
        <Icon name="arrow.up.right" size={12} color={theme.muted} />
      </Pressable>
      <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
      <View layout={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 20 }}>
        {pr ? (
          <ForgeMediaContext.Provider value={media}>
            {pr.body.trim() ? (
              <ForgeMarkdown text={pr.body} />
            ) : (
              <Text fontSize={14} color={theme.muted}>
                {m(msg("No description provided."))}
              </Text>
            )}
          </ForgeMediaContext.Provider>
        ) : error === null ? (
          <ActivityIndicator />
        ) : (
          <View layout={{ gap: 12, alignItems: "flex-start" }}>
            <Text fontSize={14} lineHeight={20} color={theme.muted} numberOfLines={0}>
              {error}
            </Text>
            <Button compact label={m(msg("Try again"))} onPress={refresh} />
          </View>
        )}
      </View>
    </InboxCard>
  );
}

const NOTHING_OPEN: ReadonlySet<string> = new Set();
const nothing = () => {};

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
  const theme = useTheme();
  return (
    <View
      layout={{ borderWidth: 1, overflow: "hidden" }}
      style={{ background: theme.card, cornerRadius: 20, borderColor: theme.border }}
    >
      {review.target.landing ? (
        <InboxApproveToLand pr={pr} approve={approve} showNewest={review.refresh} />
      ) : (
        <MergeRow pr={pr} params={review.params} />
      )}
    </View>
  );
}

function MergeRow(props: { readonly pr: PullRequestDetail; readonly params: PullRequestParams }) {
  const { pr, params } = props;
  const permissions = usePullRequestPermissions(params.environmentId, pr);
  const action = usePullRequestAction(params, pr, permissions);
  const stack = usePullRequestStack(params, pr);
  const overview = useMemo<OverviewContextValue>(
    () => ({
      params,
      pr,
      permissions,
      action,
      stack,
      activity: null,
      section: "overview",
      selectSection: nothing,
      guidesEnabled: false,
      expanded: NOTHING_OPEN,
      toggleExpanded: nothing,
    }),
    [params, pr, permissions, action, stack],
  );
  return (
    <OverviewContext.Provider value={overview}>
      <MergeControls pr={pr} />
    </OverviewContext.Provider>
  );
}

/** Only mounted for an explicit request to approve or merge a particular PR in the thread. */
export function ThreadPullRequest(props: ThreadPullRequestProps) {
  const review = useInboxPullRequest({ ...props.thread, category: "code" }, props.request);
  const m = useMessages();
  const theme = useTheme();
  useSettleInboxPullRequest({ ...threadPullRequestEntry(props), review });
  if (!review?.current)
    return (
      <Text fontSize={14} color={theme.muted}>
        {review && !review.error
          ? m(msg("Checking pull request…"))
          : m(msg("Pull request unavailable"))}
      </Text>
    );
  if (!review.target.landing) return <MergeRow pr={review.current} params={review.params} />;
  const approve = threadLandingApproval(props, review.target, inboxActions);
  return <InboxApproveToLand pr={review.current} approve={approve} showNewest={review.refresh} />;
}
