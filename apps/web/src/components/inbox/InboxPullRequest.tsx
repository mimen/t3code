import type {
  ForkInboxSettleEntry,
  ForkInboxSettleItem,
} from "@t3tools/client-runtime/state/fork-inbox-actions";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  type ForkInboxPullRequestTarget,
  forkInboxPullRequestTarget,
  threadLandingApproval,
  threadPullRequestEntry,
  type ThreadPullRequestProps,
  isForkInboxPullRequestUnreadable,
} from "@t3tools/client-runtime/state/fork-inbox-pull-request";
import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import { pullRequestHostAnswer } from "@t3tools/client-runtime/state/pull-requests";
import type { ForkPullRequestState } from "@t3tools/contracts/forkInboxPullRequest";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "../../env";
import { useProjects, useServerConfigs, useThreadShell } from "../../state/entities";
import { inboxThreadRef } from "../../state/forkInbox";
import { pullRequestEnvironment } from "../../state/pullRequests";
import { useEnvironmentQuery } from "../../state/query";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { PullRequestDetailPanel } from "../pullRequest/PullRequestDetailPanel";
import { Button } from "../ui/button";
import { InboxApproveToLand } from "./InboxApproveToLand";
import { useInboxActions, type InboxActions } from "./useInboxActions";

/** The pull request an entry is about, or null where nothing here can read it. */
export function useInboxPullRequest(
  entry: Pick<ForkInboxEntry, "environmentId" | "threadId" | "category">,
  item: Pick<ForkInboxQuestionItem, "questions">,
) {
  const serverConfigs = useServerConfigs();
  const target = forkInboxPullRequestTarget({
    entry,
    item,
    projects: useProjects(),
    configLoaded: (environmentId) => serverConfigs.has(environmentId),
    projectId: useThreadShell(inboxThreadRef(entry))?.projectId,
  });
  // The panel's own read, under the same key, without the close it shows before the host agreed.
  const query = useEnvironmentQuery(
    target &&
      pullRequestHostAnswer(
        pullRequestEnvironment.detail({
          environmentId: target.environmentId,
          input: { ...target.reference, allowStale: false },
        }),
      ),
  );
  const version = item.questions[0]?.id;
  const read = useRef(version);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a bot that rewrote the item has pushed to its pull request, so the host is asked again
  useEffect(() => {
    if (read.current === version) return;
    read.current = version;
    query.refresh();
  }, [version, query]);
  if (!target || (!query.data && isForkInboxPullRequestUnreadable(query.failure))) return null;
  return {
    target,
    // A stored answer paints first, and a closed one may have been reopened since.
    failed: !!query.failure,
    refresh: query.refresh,
    current: query.isSuccess && !query.isPending ? query.data : null,
  };
}

const shortcutContext = () => ({
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  isWeb: !isElectron,
  isDesktop: isElectron,
});

/** T3's own pull request panel. The entry above it already names the pull request. */
export function InboxPullRequestPanel(props: {
  target: ForkInboxPullRequestTarget;
  onEnded?: (pullRequest: ForkPullRequestState) => void;
  /** Approves a version its bot lands. Null where that is not allowed, left out once it is closed. */
  onApprove?: ((headSha: string) => Promise<boolean>) | null;
}) {
  const { target, onEnded, onApprove } = props;
  return (
    <PullRequestDetailPanel
      environmentId={target.environmentId}
      reference={target.reference}
      // Checking out is for work on it, which its bot does.
      context="thread"
      startCondensed
      landing={target.landing && { approve: onApprove }}
      shortcutsEnabled={false}
      getShortcutContext={shortcutContext}
      onActed={(_action, phase, reply) => {
        if (phase === "done" && reply) onEnded?.(reply);
      }}
    />
  );
}

/** Closes the entry once its pull request ends, on this page or anywhere else. */
export function useSettleInboxPullRequest(props: {
  entry: ForkInboxSettleEntry;
  item: ForkInboxSettleItem;
  review: ReturnType<typeof useInboxPullRequest>;
  actions: Pick<InboxActions, "settlePullRequest">;
  onClosed?: () => void;
}) {
  const { entry, item, review, actions } = props;
  const current = review?.current ?? null;
  const [watched, setWatched] = useState(false);
  if (current?.state === "open" && !watched) setWatched(true);
  const settle = (pullRequest: ForkPullRequestState) => {
    const named = review?.target.named === true;
    void actions
      .settlePullRequest(entry, item, pullRequest, { named, watched })
      .then((over) => over && watched && props.onClosed?.());
  };
  const state = current?.state;
  const settleCurrent = useEffectEvent(() => current && settle(current));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a merge or close made elsewhere arrives with a host read, not a click
  useEffect(() => {
    if (state !== undefined && state !== "open") settleCurrent();
  }, [state]);
  return settle;
}

/** Only mounted for an explicit request to approve or merge a particular PR in the thread. */
export function ThreadPullRequest(props: ThreadPullRequestProps) {
  const review = useInboxPullRequest({ ...props.thread, category: "code" }, props.request);
  const inboxActions = useInboxActions();
  const gt = useGT();
  const openPullRequest = useOpenPrLink(inboxThreadRef(props.thread));
  useSettleInboxPullRequest({
    ...threadPullRequestEntry(props),
    review,
    actions: inboxActions,
  });
  if (!review?.current)
    return (
      <span className="text-xs text-muted-foreground">
        {review && !review.failed ? gt`Checking pull request…` : gt`Pull request unavailable`}
      </span>
    );
  // Its panel merges the version on screen, with a confirm step and the stack it belongs to.
  if (!review.target.landing)
    return (
      <Button size="xs" onClick={(event) => openPullRequest(event, review.target.url)}>
        {gt`Open the PR review`}
      </Button>
    );
  const approve = threadLandingApproval(props, review.target, inboxActions);
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <a
        className="text-xs text-muted-foreground underline"
        href={review.target.url}
        target="_blank"
        rel="noreferrer"
      >
        #{review.current.number} {review.current.headSha?.slice(0, 7)}
      </a>
      <InboxApproveToLand
        shown={review.current}
        approve={approve}
        showNewest={async () => review.refresh()}
      />
    </div>
  );
}
