import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  CommandId,
  type EnvironmentId,
  MessageId,
  RuntimeRequestId,
  ThreadId,
  type TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  ForkCommaDraftAction,
  ForkCommaDraftActInput,
  ForkCommaDraftActResult,
} from "@t3tools/contracts/forkCommaDrafts";
import type { ForkInboxAct } from "@t3tools/contracts/forkInbox";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import type { ForkInboxLand, ForkUpdateRating } from "@t3tools/contracts/forkInboxFacts";
import type { ForkOfferTimes } from "@t3tools/contracts/forkCalendar";
import type { ForkInboxTalkRun, ForkInboxTalkSend } from "@t3tools/contracts/forkInboxTalk";
import { forkInboxReply } from "@t3tools/contracts/forkBots";
import {
  type ForkPullRequestState,
  forkPullRequestEnding,
  forkPullRequestEnds,
} from "@t3tools/contracts/forkInboxPullRequest";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type {
  ProviderInteractionMode,
  ProviderUserInputAnswers,
  RuntimeMode,
  UserInputAttachments,
} from "@t3tools/contracts/providerPolicy";
import type { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SecretRequestAnswerInput } from "@t3tools/contracts/secretRequest";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { thrownErrorMessage } from "../errors/index.ts";
import { scopeThreadRef } from "../environment/scoped.ts";
import type {
  CancelQueuedRunInput,
  DismissThreadUserInputInput,
  InterruptThreadTurnInput,
  RespondToThreadUserInputInput,
  StartThreadTurnInput,
  ThreadCommandInput,
} from "../operations/commands.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import {
  type CommaDraftEdit,
  commaDraftFields,
  commaDraftMovedLine,
  FORK_BOT_DISMISS_TEXT,
} from "./forkBots.ts";
import { type ForkInboxBriefingEntry, forkInboxBriefingId } from "./forkInboxBriefings.ts";
import { forkInboxUpdateId } from "./forkInboxAtoms.ts";
import type { ForkInboxTalkItem } from "./forkInboxExchange.ts";
import {
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxUpdateEntry,
  forkInboxVersionId,
} from "./forkInboxList.ts";
import type {
  ForkInboxMessage,
  ForkInboxOutcome,
  ForkInboxSession,
  ForkInboxSubmissionKind,
  ForkInboxSubmitted,
} from "./forkInboxSession.ts";
import {
  type ForkInboxDraftItem,
  type ForkInboxQuestionItem,
  type ForkInboxSecretItem,
  forkInboxThreadBrief,
} from "./forkInboxText.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "./runtime.ts";

type Target = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

interface MessageJob extends Target {
  readonly type: "message";
  readonly commandId: CommandId;
  readonly messageId: MessageId;
  readonly text: string;
  /** The item these words are about, which they leave open. */
  readonly talk?: ForkInboxTalkSend | undefined;
  readonly attachments: readonly ChatAttachment[];
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}
interface ActJob extends Target {
  readonly type: "act";
  readonly commandId: CommandId;
  readonly change: ForkInboxAct["change"];
}

/**
 * What a submission does, as plain data. Its ids are chosen when it is made, so the server knows a
 * repeat of it for the same command and runs it once.
 */
export type ForkInboxJob =
  | (Target & {
      readonly type: "answer";
      readonly commandId: CommandId;
      readonly requestId: RuntimeRequestId;
      readonly answers: ProviderUserInputAnswers;
      readonly attachmentsByQuestionId?: UserInputAttachments | undefined;
      readonly modelSelection?: ModelSelection | undefined;
      readonly forkLand?: ForkInboxLand | undefined;
      readonly forkOffer?: ForkOfferTimes | undefined;
      /** It turns the question down, so what was typed as an answer was not sent. */
      readonly dismisses?: true;
    })
  | (Target & {
      readonly type: "dismiss";
      readonly commandId: CommandId;
      readonly requestId: RuntimeRequestId;
      readonly forkRevision?: number | undefined;
    })
  | (Target & {
      readonly type: "draft";
      readonly turnItemId: TurnItemId;
      readonly expected: NonNullable<ForkCommaDraftActInput["expected"]>;
      readonly action: ForkCommaDraftAction;
      readonly recipientName: string;
    })
  | (Target & { readonly type: "decline"; readonly turnItemId: TurnItemId })
  | MessageJob
  | {
      readonly type: "acknowledge";
      readonly batches: readonly { readonly reply?: MessageJob; readonly read: ActJob }[];
    };

export const forkInboxJobMachines = (job: ForkInboxJob): readonly EnvironmentId[] =>
  job.type === "acknowledge"
    ? job.batches.map(({ read }) => read.environmentId)
    : [job.environmentId];

export interface ForkInboxNotice {
  readonly type: "error" | "success";
  readonly title: string;
  readonly description?: string;
  /** A thread the notice offers to open. */
  readonly thread?: ScopedThreadRef;
}

type Run<Input, A = unknown> = (value: {
  readonly environmentId: EnvironmentId;
  readonly input: Input;
}) => Promise<AtomCommandResult<A, unknown>>;

/** What each app brings: its commands, its stores, and its way to tell the user something. */
export interface ForkInboxClient {
  readonly respond: Run<RespondToThreadUserInputInput>;
  readonly dismiss: Run<DismissThreadUserInputInput>;
  readonly startTurn: Run<StartThreadTurnInput>;
  readonly actOnInbox: Run<ThreadCommandInput & { readonly change: ForkInboxAct["change"] }>;
  readonly snoozeQuestion: Run<
    ThreadCommandInput & {
      readonly requestId: RuntimeRequestId;
      readonly revision: number;
      readonly snoozedUntil: string | null;
    }
  >;
  readonly snoozeItem: Run<
    ThreadCommandInput & { readonly itemId: string; readonly snoozedUntil: string | null }
  >;
  readonly actOnDraft: Run<ForkCommaDraftActInput, ForkCommaDraftActResult>;
  readonly answerSecret: Run<SecretRequestAnswerInput>;
  /** An edit to a draft that Comma does not have yet, in an app that keeps one. */
  readonly readDraftEdit?:
    | ((environmentId: EnvironmentId, item: ForkInboxDraftItem) => CommaDraftEdit | null)
    | undefined;
  /** The times as the user changed them on a calendar, or undefined where they did not. */
  readonly readTimes?:
    | ((target: Target, item: ForkInboxQuestionItem) => ForkOfferTimes["windows"] | undefined)
    | undefined;
  readonly interruptTurn: Run<InterruptThreadTurnInput>;
  readonly cancelQueuedRun: Run<CancelQueuedRunInput>;
  readonly scheduleTask: Run<ScheduledTaskUpsertInput>;
  readonly readThread: (ref: ScopedThreadRef) => EnvironmentThreadShell | null;
  readonly refresh: (environmentId: EnvironmentId) => Promise<void>;
  readonly readItem: (entry: ForkInboxEntry) => Promise<ForkInboxItemResult | null>;
  readonly newId: () => string;
  readonly messages: M;
  readonly notify: (notice: ForkInboxNotice) => void;
  /** The server took it: what the app kept in case it did not can go. */
  readonly onSent?: ((job: ForkInboxJob, closes: readonly string[]) => void) | undefined;
  readonly creationSource?: StartThreadTurnInput["creationSource"];
  /** The session keeps what finds no connection, so there is nothing to report about it yet. */
  readonly holds?: boolean;
}

const TAKE_BACK =
  "I take back what I chose here. Stop acting on it and undo what you can. Tell me about anything you can't undo. The question is open again in my Inbox, so don't ask it a second time.";

const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);

/** Why Comma did not take an action, in its own words, or null when the failure was not its. */
export const commaDraftErrorMessage = (failure: unknown): string | null =>
  typeof failure === "object" &&
  failure !== null &&
  "_tag" in failure &&
  failure._tag === "ForkCommaDraftError" &&
  "message" in failure &&
  typeof failure.message === "string"
    ? failure.message
    : null;

const SENT: ForkInboxOutcome = { type: "sent" };
const refused = (error: string): ForkInboxOutcome => ({ type: "refused", error });

function forkInboxOutcomeOf(
  result: AtomCommandResult<unknown, unknown>,
  explain: (failure: unknown) => string,
): ForkInboxOutcome {
  if (result._tag === "Success") return SENT;
  if (isAtomCommandInterrupted(result)) return { type: "unknown", error: explain(null) };
  const failure = squashAtomCommandFailure(result);
  const error = explain(failure);
  if (isAtomCommandOutcomeUnknown(result)) return { type: "unknown", error };
  return { type: isUnavailable(failure) ? "unreached" : "refused", error };
}

/** Runs one submission. Running the same one again repeats nothing the server already did. */
async function runForkInboxJob(
  client: ForkInboxClient,
  job: ForkInboxJob,
): Promise<ForkInboxOutcome> {
  const m = client.messages;
  const explain = (failure: unknown) =>
    thrownErrorMessage(failure, m) ?? m(msg("Failed to send the answer."));
  switch (job.type) {
    case "answer": {
      const { environmentId, type: _type, dismisses: _dismisses, ...input } = job;
      return forkInboxOutcomeOf(
        await client.respond({ environmentId, input: withoutUndefined(input) }),
        explain,
      );
    }
    case "dismiss": {
      const { environmentId, type: _type, ...input } = job;
      return forkInboxOutcomeOf(await client.dismiss({ environmentId, input }), explain);
    }
    case "decline":
      return forkInboxOutcomeOf(
        await client.answerSecret({
          environmentId: job.environmentId,
          input: {
            threadId: job.threadId,
            turnItemId: job.turnItemId,
            answer: { type: "decline" },
          },
        }),
        explain,
      );
    case "message":
      return forkInboxOutcomeOf(
        await client.startTurn({
          environmentId: job.environmentId,
          input: {
            commandId: job.commandId,
            threadId: job.threadId,
            message: {
              messageId: job.messageId,
              role: "user",
              text: job.text,
              attachments: job.attachments,
            },
            runtimeMode: job.runtimeMode,
            interactionMode: job.interactionMode,
            ...(job.talk ? { forkInboxTalk: job.talk } : {}),
            ...(client.holds ? { resendAfterSocketLoss: false } : {}),
            dispatchMode: "auto",
          },
        }),
        explain,
      );
    case "draft": {
      const result = await client.actOnDraft({
        environmentId: job.environmentId,
        input: {
          threadId: job.threadId,
          turnItemId: job.turnItemId,
          expected: job.expected,
          action: job.action,
        },
      });
      if (result._tag !== "Success")
        return forkInboxOutcomeOf(
          result,
          (failure) =>
            commaDraftErrorMessage(failure) ?? m(msg("Could not reach Comma. Try again.")),
        );
      const name = job.recipientName;
      if (result.value.moved)
        return refused(
          `${commaDraftMovedLine(result.value.moved, m)}. ${m(msg("Nothing was sent."))}`,
        );
      if (result.value.outcome === "changed")
        return refused(
          m(
            msg`The draft to ${{ name }} was edited in Comma. Check the new text and submit again.`,
          ),
        );
      return result.value.outcome === "gone"
        ? refused(m(msg`The draft to ${{ name }} is no longer in Comma.`))
        : SENT;
    }
    case "acknowledge": {
      for (const { reply, read } of job.batches) {
        const said = reply ? await runForkInboxJob(client, reply) : SENT;
        if (said.type !== "sent") return said;
        const { environmentId, threadId, commandId, change } = read;
        const outcome = forkInboxOutcomeOf(
          await client.actOnInbox({ environmentId, input: { threadId, commandId, change } }),
          explain,
        );
        await client.refresh(environmentId);
        // A reply that went out must not be offered again because the update stayed unread.
        if (outcome.type !== "sent" && !reply) return outcome;
      }
      return SENT;
    }
  }
}

const withoutUndefined = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };

/** Runs a submission left by an earlier start of the app, and tells what became of it if it failed. */
export async function replayForkInboxJob(
  client: ForkInboxClient,
  job: ForkInboxJob,
  submission: { readonly label: string; readonly closes: readonly string[] },
) {
  const outcome = await runForkInboxJob(client, job).catch((cause: unknown): ForkInboxOutcome => ({
    type: "unknown",
    error: thrownErrorMessage(cause, client.messages) ?? null,
  }));
  if (outcome.type === "sent") client.onSent?.(job, submission.closes);
  if (outcome.type === "sent" || outcome.type === "refused")
    for (const environmentId of new Set(forkInboxJobMachines(job)))
      await client.refresh(environmentId);
  return outcome;
}

/** Something ready to send, or what makes it ready, which can still find a reason not to. */
type Ready<T> = T | (() => Promise<T | { readonly error: string }>);

export interface ForkInboxPreparedAnswer {
  readonly answers: ProviderUserInputAnswers;
  readonly attachmentsByQuestionId?: UserInputAttachments;
  readonly modelSelection?: ModelSelection;
}
export interface ForkInboxPreparedReply {
  readonly text: string;
  readonly attachments: readonly ChatAttachment[];
}

/** What a message about an entry needs of it, open or closed. */
export type ForkInboxSubject = Pick<
  ForkInboxEntry,
  "environmentId" | "threadId" | "key" | "version" | "title"
>;

/** Per-session sets so React re-renders keep server-confirmed ratings without leaking across sessions. */
const settledBySession = new WeakMap<object, Set<string>>();
const ratedBySession = new WeakMap<object, Set<string>>();
const sessionSet = (map: WeakMap<object, Set<string>>, session: object) => {
  let set = map.get(session);
  if (set === undefined) {
    set = new Set<string>();
    map.set(session, set);
  }
  return set;
};

type OpenItem = ForkInboxQuestionItem | ForkInboxDraftItem | ForkInboxSecretItem;

/** What closing a request for an ended pull request needs. A thread's own card has no Inbox entry. */
export type ForkInboxSettleEntry = Pick<
  ForkInboxEntry,
  "environmentId" | "threadId" | "key" | "title" | "createdAt"
>;
export type ForkInboxSettleItem = Pick<ForkInboxQuestionItem, "requestId" | "questions" | "status">;

/**
 * What the user can do to an Inbox entry. Everything names the request and version on screen, and the
 * server refuses it once that is no longer the open one, so an answer lands once or comes back.
 */
export function createForkInboxActions(
  client: ForkInboxClient,
  session: ForkInboxSession<ForkInboxJob>,
) {
  // Read at each use: a client outside React changes language without making new actions.
  const m = ((...message: Parameters<M>) => client.messages(...message)) as M;
  const commandId = () => CommandId.make(client.newId());
  const refOf = (entry: Target) => scopeThreadRef(entry.environmentId, entry.threadId);

  /** Why a command did not go through, or null when it did. */
  const failure = (result: AtomCommandResult<unknown, unknown>) =>
    failureOf(
      forkInboxOutcomeOf(
        result,
        (cause) => thrownErrorMessage(cause, m) ?? m(msg("Failed to send the answer.")),
      ),
    );
  const failureOf = (outcome: ForkInboxOutcome) => (outcome.type === "sent" ? null : outcome.error);
  const settled = sessionSet(settledBySession, session);
  /** Updates whose rating the server has, so taking back a later change of it is not enough. */
  const rated = sessionSet(ratedBySession, session);

  const submit = (
    subject: { readonly label: string; readonly closes: readonly string[] },
    kind: ForkInboxSubmissionKind,
    ready: Ready<ForkInboxJob>,
    options: {
      readonly message?: ForkInboxMessage;
      readonly staysOpen?: boolean;
      readonly submitted?: ForkInboxSubmitted | undefined;
      readonly onSent?: (() => void) | undefined;
      readonly settled?: (outcome: ForkInboxOutcome) => Promise<void>;
    } = {},
  ) => {
    // A second try sends the very same command, so what was prepared once stays prepared.
    let prepared = typeof ready === "function" ? null : ready;
    return session.submit({
      ...subject,
      kind,
      staysOpen: options.staysOpen,
      message: options.message,
      submitted: options.submitted,
      ...(prepared ? { job: prepared } : {}),
      dispatch: async () => {
        let outcome: ForkInboxOutcome;
        try {
          const job = prepared ?? (typeof ready === "function" ? await ready() : ready);
          if (!("error" in job)) prepared = job;
          outcome = "error" in job ? refused(job.error) : await runForkInboxJob(client, job);
          if (outcome.type === "sent" && !("error" in job)) {
            options.onSent?.();
            client.onSent?.(job, subject.closes);
          }
        } catch (cause) {
          outcome = refused(thrownErrorMessage(cause, m) ?? m(msg("Failed to send the answer.")));
        }
        await options.settled?.(outcome);
        return outcome;
      },
    });
  };

  const submitEntry = (
    entry: ForkInboxSubject,
    kind: ForkInboxSubmissionKind,
    ready: Ready<ForkInboxJob>,
    options?: Pick<
      NonNullable<Parameters<typeof submit>[3]>,
      "staysOpen" | "onSent" | "message" | "submitted"
    >,
  ) => {
    const closes = options?.message ? [] : [forkInboxVersionId(entry)];
    submit({ label: entry.title, closes }, kind, ready, {
      ...options,
      settled: async (outcome) => {
        if (client.holds && (outcome.type === "unreached" || outcome.type === "unknown")) return;
        await client.refresh(entry.environmentId);
        // The user has moved on, and a changed entry comes back as another version of itself.
        const error = failureOf(outcome);
        if (error !== null)
          client.notify({
            type: "error",
            title: m(msg`Not sent: ${{ title: entry.title }}`),
            description: error,
          });
      },
    });
  };

  const submitted = (
    { environmentId, threadId, key, itemId, version, title }: ForkInboxEntry,
    kind: ForkInboxSubmitted["kind"],
    answers?: ProviderUserInputAnswers,
  ): ForkInboxSubmitted => ({
    kind,
    about: withoutUndefined({ environmentId, threadId, key, itemId, version, title }),
    ...(answers ? { answers } : {}),
    // oxlint-disable-next-line effecttsgo/global-date -- when the user did it, outside Effect
    at: new Date().toISOString(),
  });

  const then =
    <T extends object>(ready: Ready<T>, make: (value: T) => ForkInboxJob | { error: string }) =>
    async () => {
      const value = typeof ready === "function" ? await ready() : ready;
      return "error" in value ? (value as { readonly error: string }) : make(value as T);
    };
  /** Data stays data, so the client can store it. */
  const map = <T extends object>(
    ready: Ready<T>,
    make: (value: T) => ForkInboxJob | { error: string },
  ): Ready<ForkInboxJob> => {
    if (typeof ready === "function") return then(ready, make);
    const made = make(ready);
    return "error" in made ? async () => made : made;
  };

  const message = (
    entry: Target,
    text: string,
    attachments: readonly ChatAttachment[] = [],
    messageId = MessageId.make(client.newId()),
  ): MessageJob | { readonly error: string } => {
    const thread = client.readThread(refOf(entry));
    if (!thread) return { error: m(msg("Thread unavailable")) };
    return {
      type: "message",
      environmentId: entry.environmentId,
      threadId: entry.threadId,
      commandId: commandId(),
      messageId,
      text,
      attachments,
      runtimeMode: thread.runtimeMode,
      interactionMode: thread.interactionMode,
    };
  };
  const say = async (entry: Target, text: string) => {
    const job = message(entry, text);
    return "error" in job ? job.error : failureOf(await runForkInboxJob(client, job));
  };

  const readJob = (target: Target, updateIds: readonly string[]): ActJob => ({
    type: "act",
    ...target,
    commandId: commandId(),
    change: { type: "acknowledge", updateIds },
  });

  const decline = (environmentId: EnvironmentId, item: ForkInboxSecretItem): ForkInboxJob => ({
    type: "decline",
    environmentId,
    threadId: item.threadId,
    turnItemId: item.id,
  });

  const draft = (
    environmentId: EnvironmentId,
    item: ForkInboxDraftItem,
    action: ForkCommaDraftAction,
  ): ForkInboxJob => ({
    type: "draft",
    environmentId,
    threadId: item.threadId,
    turnItemId: item.id,
    expected: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
    action,
    recipientName: item.recipientName,
  });

  /**
   * A bot waits only so long for a secret, so putting it off closes this card and wakes the bot at
   * that time to ask again. The wake is set first: without it, nothing would.
   */
  const putOffSecret = async (entry: ForkInboxEntry, item: ForkInboxSecretItem, until: string) => {
    const thread = client.readThread(refOf(entry));
    if (!thread) return m(msg("Thread unavailable"));
    const label = item.label.replace(/\s+/g, " ");
    const scheduled = failure(
      await client.scheduleTask({
        environmentId: entry.environmentId,
        input: {
          title: m(msg`Ask again: ${{ label }}`),
          prompt: `[T3 Code: the user put off entering "${label}" until now. If you still need it, ask again with request_secret, the same way as before, and continue what was waiting on it. Reason you gave: ${item.reason}]`,
          enabled: true,
          schedule: { type: "once", runAt: until },
          projectId: thread.projectId,
          threadId: entry.threadId,
          threadMode: "continue",
          workspaceStrategy: { type: "root" },
          modelSelection: thread.modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
        },
      }),
    );
    if (scheduled !== null) return scheduled;
    const told = await say(
      entry,
      forkInboxReply(
        item.label,
        `Not now. T3 wakes you at ${until} to ask me again. Leave this until then, and do anything else that does not need it.`,
      ),
    );
    if (told !== null) return told;
    // The message can end the run that was waiting, which closes the card before this does.
    await runForkInboxJob(client, decline(entry.environmentId, item));
    return null;
  };

  /** What an entry asks for, read for something done to it from its row. */
  const openItem = async (entry: ForkInboxEntry): Promise<OpenItem | null> => {
    const item = (await client.readItem(entry))?.item;
    return item?.type === "user_input_request" ||
      item?.type === "comma_draft" ||
      item?.type === "secret_request"
      ? item
      : null;
  };

  /** What a phone still holds of an edit, which it saves to Comma only when the page closes. */
  const unsavedDraftText = (environmentId: EnvironmentId, item: ForkInboxDraftItem) => {
    const { text } = commaDraftFields(item, client.readDraftEdit?.(environmentId, item) ?? null);
    return text.trim() && text !== item.text ? text : undefined;
  };

  const talkOf = (
    entry: ForkInboxSubject,
    item: ForkInboxTalkItem,
  ): Omit<ForkInboxTalkSend, "text"> => {
    const revision =
      item.type === "comma_draft"
        ? (item.forkTalk?.drafts?.length ?? 0) + 1
        : item.questions[0]?.forkRevision;
    const reported = item.type === "comma_draft" ? undefined : item.questions[0]?.forkReportItemId;
    return {
      requestId: RuntimeRequestId.make(item.type === "comma_draft" ? item.id : entry.key),
      ...(revision ? { revision } : {}),
      ...(reported ? { itemId: reported } : {}),
    };
  };

  const actions = {
    /**
     * Sends the user's words about an item to its bot. The item stays open, and is with the bot
     * until it did something with them.
     */
    say(
      entry: ForkInboxSubject,
      item: ForkInboxTalkItem,
      text: string,
      ready: Ready<ForkInboxPreparedReply>,
    ) {
      const messageId = MessageId.make(client.newId());
      const edited =
        item.type === "comma_draft" ? unsavedDraftText(entry.environmentId, item) : undefined;
      const times = item.type === "comma_draft" ? undefined : client.readTimes?.(entry, item);
      const talk = {
        ...talkOf(entry, item),
        ...(edited === undefined ? {} : { draftText: edited }),
        ...(times ? { times } : {}),
      };
      const attachments = typeof ready === "function" ? undefined : ready.attachments;
      submitEntry(
        entry,
        "reply",
        map(ready, (prepared) => {
          const job = message(
            entry,
            forkInboxReply(entry.title, prepared.text),
            prepared.attachments,
            messageId,
          );
          return "error" in job ? job : { ...job, talk: { ...talk, text: prepared.text } };
        }),
        {
          message: {
            about: forkInboxEntryId({ ...entry, key: item.forkTalk?.id ?? entry.key }),
            messageId,
            text: text.trim(),
            // oxlint-disable-next-line effecttsgo/global-date -- a client stamps what it shows, outside Effect
            at: new Date().toISOString(),
            ...(attachments?.length ? { attachments } : {}),
          },
        },
      );
      const bot = client.readThread(refOf(entry))?.title?.trim();
      client.notify({
        type: "success",
        title: bot ? m(msg`With ${{ bot }}`) : m(msg("With the agent")),
        description: entry.title,
      });
    },

    /** Stops the bot's work on an item, which then comes back as it was. */
    async stop(entry: ForkInboxSubject, run: ForkInboxTalkRun) {
      const { environmentId, threadId } = entry;
      const { runId } = run;
      const error = failure(
        run.started
          ? await client.interruptTurn({ environmentId, input: { threadId, runId } })
          : await client.cancelQueuedRun({ environmentId, input: { threadId, runId } }),
      );
      if (error !== null)
        client.notify({ type: "error", title: m(msg("Could not stop it")), description: error });
      void client.refresh(environmentId);
    },

    /** The user has the item in front of them, so it is no longer marked in the list. */
    async seen(entry: ForkInboxEntry) {
      const { environmentId, threadId } = entry;
      await client.actOnInbox({
        environmentId,
        input: {
          threadId,
          change: { type: "seen", requestId: RuntimeRequestId.make(entry.key) },
        },
      });
      void client.refresh(environmentId);
    },

    /** Opens an item again that its bot settled from what the user typed, and stops the bot. */
    async undoSettled(entry: ForkInboxSubject, item: ForkInboxTalkItem) {
      const job = message(entry, forkInboxReply(entry.title, TAKE_BACK));
      const error =
        "error" in job
          ? job.error
          : failureOf(
              await runForkInboxJob(client, {
                ...job,
                talk: { ...talkOf(entry, item), text: "", undo: true },
              }),
            );
      await client.refresh(entry.environmentId);
      client.notify(
        error === null
          ? { type: "success", title: m(msg("Back in your Inbox")), description: entry.title }
          : { type: "error", title: m(msg("Could not take it back")), description: error },
      );
      return error === null;
    },

    answer(
      entry: ForkInboxEntry,
      requestId: RuntimeRequestId,
      ready: Ready<ForkInboxPreparedAnswer>,
      /** What was picked, where `ready` still has to work out what to send. */
      picked = typeof ready === "function" ? undefined : ready.answers,
    ) {
      submitEntry(
        entry,
        "answer",
        map(ready, (prepared) => ({
          type: "answer",
          environmentId: entry.environmentId,
          threadId: entry.threadId,
          commandId: commandId(),
          requestId,
          ...prepared,
        })),
        { submitted: submitted(entry, "answer", picked) },
      );
    },

    /**
     * Hands the bot the times to offer, which sends nobody anything. It goes out as any answer does:
     * after the undo window, once, and when its machine is back.
     */
    offerTimes(
      entry: ForkInboxEntry,
      item: ForkInboxQuestionItem,
      windows: ForkOfferTimes["windows"],
      /** The same times in words, for whoever still shows the question. */
      labels: readonly string[],
    ) {
      const question = item.questions[0];
      if (!question?.forkRevision || windows.length === 0) return;
      submitEntry(
        entry,
        "answer",
        {
          type: "answer",
          environmentId: entry.environmentId,
          threadId: entry.threadId,
          commandId: commandId(),
          requestId: item.requestId,
          answers: {},
          forkOffer: { revision: question.forkRevision, windows },
        },
        { submitted: submitted(entry, "answer", { [question.id]: [...labels] }) },
      );
    },

    /**
     * Closes a request whose pull request is merged or closed. That cannot be undone, so it leaves
     * at once. The server closes a request one time, so a repeat, or its own check, tells the bot
     * nothing twice. Resolves whether the request is over.
     */
    async settlePullRequest(
      entry: ForkInboxSettleEntry,
      item: ForkInboxSettleItem,
      pullRequest: ForkPullRequestState,
      /** `watched` when it was open on this page, so the user is told how it ended. */
      seen: { readonly named: boolean; readonly watched: boolean },
    ): Promise<boolean> {
      const question = item.questions[0];
      const id = forkInboxEntryId(entry);
      if (
        !question ||
        item.status !== "waiting" ||
        settled.has(id) ||
        !forkPullRequestEnds(pullRequest, { named: seen.named, askedAt: entry.createdAt })
      )
        return false;
      settled.add(id);
      const outcome = await runForkInboxJob(client, {
        type: "answer",
        environmentId: entry.environmentId,
        threadId: entry.threadId,
        commandId: commandId(),
        requestId: item.requestId,
        answers: { [question.id]: forkPullRequestEnding(pullRequest) },
      });
      const over = outcome.type === "sent" || outcome.type === "refused";
      // Out of reach, the bot's own machine or the next look does it.
      if (!over) settled.delete(id);
      await client.refresh(entry.environmentId);
      if (over && seen.watched) {
        const number = String(pullRequest.number);
        client.notify({
          type: "success",
          title:
            pullRequest.state === "merged"
              ? m(msg`Merged #${{ number }}`)
              : m(msg`Closed #${{ number }} without merging`),
          description: entry.title,
        });
      }
      return over;
    },

    /**
     * Approves one version of a pull request that its bot lands. T3 merges nothing. The user already
     * confirmed it and reads the reply in place, so it leaves at once. Resolves whether it went
     * through. A refusal says why, and the page reads the pull request again.
     */
    async approveLanding(
      entry: Pick<ForkInboxEntry, "environmentId" | "threadId" | "title">,
      item: Pick<ForkInboxQuestionItem, "requestId">,
      land: ForkInboxLand,
    ): Promise<boolean> {
      const outcome = await runForkInboxJob(client, {
        type: "answer",
        environmentId: entry.environmentId,
        threadId: entry.threadId,
        commandId: commandId(),
        requestId: item.requestId,
        answers: {},
        forkLand: land,
      });
      await client.refresh(entry.environmentId);
      const number = String(land.number);
      if (outcome.type === "sent") {
        client.notify({
          type: "success",
          title: m(msg`Approved #${{ number }} to land`),
          description: entry.title,
        });
        return true;
      }
      client.notify({
        type: "error",
        title:
          outcome.type === "unknown"
            ? m(msg`Not sure #${{ number }} was approved`)
            : m(msg`#${{ number }} was not approved`),
        ...(outcome.error ? { description: outcome.error } : {}),
      });
      return false;
    },

    /** Sends a message about an entry that is not a question. The draft or secret stays open. */
    reply(entry: ForkInboxSubject, ready: Ready<ForkInboxPreparedReply>, onSent?: () => void) {
      submitEntry(
        entry,
        "reply",
        map(ready, ({ text, attachments }) => message(entry, text, attachments)),
        { staysOpen: true, onSent },
      );
    },

    dismiss(entry: ForkInboxEntry, item: OpenItem) {
      const { environmentId } = entry;
      if (item.type === "secret_request")
        return submitEntry(entry, "dismiss", decline(environmentId, item));
      if (item.type === "comma_draft")
        return submitEntry(entry, "dismiss", draft(environmentId, item, { type: "discard" }));
      const target = {
        environmentId,
        threadId: item.threadId,
        commandId: commandId(),
        requestId: item.requestId,
      };
      submitEntry(
        entry,
        "dismiss",
        item.responseMode === "message"
          ? { ...target, type: "dismiss", forkRevision: item.questions[0]?.forkRevision }
          : // A live picker blocks its run, so it needs an answer rather than a dismissal.
            {
              ...target,
              type: "answer",
              dismisses: true,
              answers: Object.fromEntries(
                item.questions.map(({ id }) => [id, FORK_BOT_DISMISS_TEXT]),
              ),
            },
        { submitted: submitted(entry, "dismiss") },
      );
    },

    sendDraft(entry: ForkInboxEntry, item: ForkInboxDraftItem, action: ForkCommaDraftAction) {
      submitEntry(entry, "send", draft(entry.environmentId, item, action));
    },

    async snooze(
      entry: ForkInboxEntry,
      item: OrchestrationV2TurnItem | null,
      snoozedUntil: string | null,
    ) {
      const { environmentId, threadId } = entry;
      let ok = true;
      if (entry.reported && entry.itemId) {
        const input = { threadId, itemId: entry.itemId, snoozedUntil };
        const error = failure(await client.snoozeItem({ environmentId, input }));
        if (error !== null) {
          ok = false;
          client.notify({
            type: "error",
            title: m(msg("Could not snooze it")),
            description: error,
          });
        }
      } else if (item?.type === "comma_draft") {
        const error = failureOf(
          await runForkInboxJob(
            client,
            draft(environmentId, item, { type: "snooze", snoozedUntil }),
          ),
        );
        if (error) {
          ok = false;
          client.notify({ type: "error", title: error });
        }
      } else if (item?.type === "secret_request") {
        if (!snoozedUntil) return false;
        const error = await putOffSecret(entry, item, snoozedUntil);
        if (error) ok = false;
        client.notify(
          error
            ? { type: "error", title: m(msg("Could not snooze it")), description: error }
            : {
                type: "success",
                title: m(msg("The bot will ask again then")),
                description: entry.title,
              },
        );
      } else if (item?.type === "user_input_request") {
        const revision = item.questions[0]?.forkRevision;
        if (!revision) return false;
        const input = { threadId, requestId: item.requestId, revision, snoozedUntil };
        const error = failure(await client.snoozeQuestion({ environmentId, input }));
        if (error !== null) {
          ok = false;
          client.notify({
            type: "error",
            title: m(msg("Could not snooze it")),
            description: error,
          });
        }
      } else {
        return false;
      }
      void client.refresh(environmentId);
      return ok;
    },

    /** Opens a thread of the user's own on the request, which waits for them once it has read up. */
    async startThread(entry: ForkInboxEntry, item: OpenItem, brief: string) {
      const bot = client.readThread(refOf(entry));
      if (!bot) return false;
      const { environmentId } = entry;
      const { modelSelection, runtimeMode, interactionMode, projectId } = bot;
      const threadId = ThreadId.make(client.newId());
      const report = (error: string) =>
        client.notify({
          type: "error",
          title: m(msg("Could not start a thread")),
          description: error,
        });
      const started = failure(
        await client.startTurn({
          environmentId,
          input: {
            threadId,
            message: {
              messageId: MessageId.make(client.newId()),
              role: "user",
              text: brief,
              attachments: [],
            },
            modelSelection,
            titleSeed: entry.title,
            runtimeMode,
            interactionMode,
            ...(client.creationSource ? { creationSource: client.creationSource } : {}),
            bootstrap: {
              createThread: {
                projectId,
                title: entry.title,
                modelSelection,
                runtimeMode,
                interactionMode,
                branch: null,
                worktreePath: null,
                // oxlint-disable-next-line effecttsgo/global-date -- a client stamps the thread it starts, outside Effect
                createdAt: new Date().toISOString(),
              },
            },
          },
        }),
      );
      if (started !== null) {
        report(started);
        return false;
      }
      // Secrets stay in the list: only their own card can collect the credential.
      const handedId =
        item.type === "user_input_request"
          ? item.requestId
          : item.type === "comma_draft"
            ? RuntimeRequestId.make(item.id)
            : null;
      const handed =
        handedId === null
          ? null
          : failure(
              await client.actOnInbox({
                environmentId,
                input: {
                  threadId: entry.threadId,
                  change: {
                    type: "hand_off",
                    requestId: handedId,
                    startedThreadId: threadId,
                  },
                },
              }),
            );
      if (handed !== null) report(handed);
      else
        client.notify({
          type: "success",
          title: m(msg("Thread started")),
          description: entry.title,
          thread: scopeThreadRef(environmentId, threadId),
        });
      void client.refresh(environmentId);
      return handed === null;
    },

    /** From the history: asks the question anew, and tells the bot to stop acting on the answer. */
    async takeBackAnswer(entry: ForkInboxSubject, item: ForkInboxQuestionItem) {
      const { environmentId, threadId } = entry;
      const error =
        failure(
          await client.actOnInbox({
            environmentId,
            input: { threadId, change: { type: "reopen", requestId: item.requestId } },
          }),
        ) ??
        (await say(entry, forkInboxReply(item.questions[0]?.question ?? entry.title, TAKE_BACK)));
      await client.refresh(environmentId);
      client.notify(
        error === null
          ? { type: "success", title: m(msg("Back in your Inbox")), description: entry.title }
          : { type: "error", title: m(msg("Could not take it back")), description: error },
      );
      return error === null;
    },

    async takeBack(entry: ForkInboxEntry) {
      const error = failure(
        await client.actOnInbox({
          environmentId: entry.environmentId,
          input: {
            threadId: entry.threadId,
            change: {
              type: "hand_off",
              requestId: entry.key as RuntimeRequestId,
              startedThreadId: null,
            },
          },
        }),
      );
      if (error !== null) {
        client.notify({
          type: "error",
          title: m(msg("Could not take it back")),
          description: error,
        });
      }
      void client.refresh(entry.environmentId);
      return error === null;
    },

    acknowledge(updates: readonly ForkInboxUpdateEntry[], label: string, reply?: string) {
      const byThread = new Map<string, ForkInboxUpdateEntry[]>();
      for (const update of updates) {
        const key = `${update.environmentId}\n${update.threadId}`;
        byThread.set(key, [...(byThread.get(key) ?? []), update]);
      }
      const batches = [...byThread.values()].map((batch) => {
        const [{ environmentId, threadId }] = batch as [ForkInboxUpdateEntry];
        const said = reply ? message({ environmentId, threadId }, reply) : undefined;
        const read = readJob(
          { environmentId, threadId },
          batch.map(({ id }) => id),
        );
        return { said, read };
      });
      const failed = batches.flatMap(({ said }) => (said && "error" in said ? [said] : []))[0];
      submit(
        { label, closes: updates.map(forkInboxUpdateId) },
        reply ? "reply" : "answer",
        failed
          ? async () => failed
          : {
              type: "acknowledge",
              batches: batches.map(({ said, read }) =>
                said ? { reply: said as MessageJob, read } : { read },
              ),
            },
      );
    },

    /** Clears an update and tells the bots to send more or less like it. Rating it again replaces that. */
    rate(update: ForkInboxUpdateEntry, rating: ForkUpdateRating, reason?: string) {
      const id = forkInboxUpdateId(update);
      session.undo(id);
      const read: ActJob = {
        type: "act",
        environmentId: update.environmentId,
        threadId: update.threadId,
        commandId: commandId(),
        change: { type: "rate", updateId: update.id, rating, ...(reason ? { reason } : {}) },
      };
      submit(
        { label: update.text, closes: [id] },
        rating,
        { type: "acknowledge", batches: [{ read }] },
        { onSent: () => void rated.add(id) },
      );
    },

    /** Takes a rating back, sent or not. The update is unread again once this resolves true. */
    async unrate(update: ForkInboxUpdateEntry) {
      const id = forkInboxUpdateId(update);
      if (session.undo(id) && !rated.has(id)) return true;
      const { environmentId, threadId } = update;
      const error = failure(
        await client.actOnInbox({
          environmentId,
          input: { threadId, change: { type: "rate", updateId: update.id, rating: null } },
        }),
      );
      await client.refresh(environmentId);
      if (error === null) rated.delete(id);
      else
        client.notify({
          type: "error",
          title: m(msg("Could not take it back")),
          description: error,
        });
      return error === null;
    },
    finishBriefing(briefing: ForkInboxBriefingEntry) {
      const { environmentId, threadId, id } = briefing;
      submit({ label: briefing.report, closes: [forkInboxBriefingId(briefing)] }, "done", {
        type: "acknowledge",
        batches: [{ read: readJob({ environmentId, threadId }, [id]) }],
      });
    },
    async snoozeEntry(entry: ForkInboxEntry, snoozedUntil: string | null) {
      const item = entry.reported ? null : ((await client.readItem(entry))?.item ?? null);
      return await actions.snooze(entry, item, snoozedUntil);
    },
    async dismissEntry(entry: ForkInboxEntry) {
      const item = await openItem(entry);
      if (item) actions.dismiss(entry, item);
      return item !== null;
    },
    async startThreadForEntry(entry: ForkInboxEntry, botName: string) {
      const item = await openItem(entry);
      return item
        ? actions.startThread(entry, item, forkInboxThreadBrief(entry, botName, item))
        : false;
    },
    async wake(entry: ForkInboxEntry) {
      await actions.snoozeEntry(entry, null);
    },
  };
  return actions;
}
export type ForkInboxActions = ReturnType<typeof createForkInboxActions>;
