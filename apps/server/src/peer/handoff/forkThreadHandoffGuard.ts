import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ChatAttachment } from "@t3tools/contracts";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ThreadHandoff,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { isPullRequestWatchTask } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

const BOT_HANDOFF_REFUSAL = "Bot threads stay on their machine and cannot be moved.";

const BACKGROUND_WORK_STILL_RUNS =
  "Background commands or monitors are still running in this thread. Move it once they finish, or stop them and move it.";

/** Refuses moving fork bot threads, whose identity, inbox and schedules stay on their host. */
export const forkRefuseThreadHandoff = (
  thread: Pick<OrchestrationV2AppThread, "botId">,
): string | undefined => (thread.botId != null ? BOT_HANDOFF_REFUSAL : undefined);

/**
 * Why commands and monitors keep a thread here: they outlive their turn and still change the
 * checkout a move would pack. Undefined while subagents run, which T3's own check names.
 */
export const forkBackgroundWork = <E, R>(
  threads: {
    readonly getThreadShell: (
      threadId: ThreadId,
    ) => Effect.Effect<Pick<OrchestrationV2ThreadShell, "pendingBackgroundTasks"> | null, E, R>;
  },
  threadId: ThreadId,
) =>
  threads.getThreadShell(threadId).pipe(
    Effect.map((shell) => {
      const tasks = shell?.pendingBackgroundTasks ?? [];
      return tasks.every((task) => task.kind !== "subagent") &&
        tasks.some((task) => !isPullRequestWatchTask(task))
        ? BACKGROUND_WORK_STILL_RUNS
        : undefined;
    }),
    Effect.orElseSucceed(() => undefined),
  );

type Handoff<State> = Extract<OrchestrationV2ThreadHandoff, { readonly state: State }>;

/** A move that ended before it began, with why. */
export const forkFailedMove = (
  { acceptedAt: _a, projectId: _p, continuationPrompt: _c, ...handoff }: Handoff<"pending">,
  lastError: string,
): Handoff<"failed"> => ({ ...handoff, state: "failed", lastError });

const MAX_IMPORTED_MESSAGE_CHARS = 200_000;
const MAX_LISTED_ATTACHMENTS = 5;

/** Preserves attachment-only messages and notes dropped attachments within the 200k import limit. */
const forkFormatImportedMessageText = (
  text: string,
  attachments: ReadonlyArray<Pick<ChatAttachment, "name">>,
): string | null => {
  const trimmed = text.trim();
  if (trimmed === "" && attachments.length === 0) return null;
  if (attachments.length === 0) return text.slice(0, MAX_IMPORTED_MESSAGE_CHARS);
  const shown = attachments.slice(0, MAX_LISTED_ATTACHMENTS).map((attachment) => attachment.name);
  const overflow = attachments.length - shown.length;
  const list = overflow > 0 ? `${shown.join(", ")}, and ${overflow} more` : shown.join(", ");
  const noun = attachments.length === 1 ? "attachment" : "attachments";
  const note = `[${attachments.length} ${noun} stayed on the source machine: ${list}]`;
  if (trimmed === "") return note.slice(0, MAX_IMPORTED_MESSAGE_CHARS);
  const budget = Math.max(0, MAX_IMPORTED_MESSAGE_CHARS - note.length - 2);
  return `${text.slice(0, budget)}\n\n${note}`;
};

/** Messages as the import takes them. One with neither words nor attachments keeps its empty text. */
export const forkWithAttachmentNotes = <
  Message extends {
    readonly text: string;
    readonly attachments: ReadonlyArray<Pick<ChatAttachment, "name">>;
  },
>(
  messages: ReadonlyArray<Message>,
) =>
  messages.map((message) => ({
    ...message,
    text: forkFormatImportedMessageText(message.text, message.attachments) ?? "",
  }));

const forkLinkGoneMessage = (label: string): string =>
  `The link to ${label} is gone; a copy of this thread may already be running there. Re-link and try again, or dismiss to continue here.`;

export const forkLinkGone = <Id, E>(
  links: { readonly get: (id: Id) => Effect.Effect<Option.Option<unknown>, E> },
  handoff: {
    readonly confirmingImport?: boolean;
    readonly environmentId: Id;
    readonly label: string;
  },
  failureCode?: string,
): Effect.Effect<string | undefined> =>
  handoff.confirmingImport !== true
    ? Effect.undefined
    : failureCode === "capability_denied"
      ? Effect.succeed(forkLinkGoneMessage(handoff.label))
      : links.get(handoff.environmentId).pipe(
          Effect.orElseSucceed(() => Option.none()),
          Effect.map((found) =>
            Option.isNone(found) ? forkLinkGoneMessage(handoff.label) : undefined,
          ),
        );

export const forkRefusedHandoffOptions = <
  Link extends { readonly environmentId: EnvironmentId; readonly label: string },
>(
  links: ReadonlyArray<Link>,
  reason: string,
) =>
  links.map((link) => ({
    environmentId: link.environmentId,
    label: link.label,
    projectId: null,
    reason,
  }));

const MAX_SCHEDULE_NOTICE_CHARS = 4_000;
const MAX_SCHEDULE_PROMPT_CHARS = 240;

/** Builds a bounded notice describing enabled schedules bound to a moving thread. */
const forkScheduleHandoffNotice = (
  sqlOpt: Option.Option<SqlClient.SqlClient>,
  threadId: ThreadId,
): Effect.Effect<string> => {
  if (Option.isNone(sqlOpt)) return Effect.succeed("");
  const sql = sqlOpt.value;
  return sql<{
    readonly task_id: string;
    readonly title: string;
    readonly prompt: string;
    readonly schedule_json: string;
  }>`
    SELECT task_id, title, prompt, schedule_json
    FROM scheduled_tasks
    WHERE thread_id = ${threadId} AND enabled = 1
    ORDER BY task_id
  `.pipe(
    Effect.map((rows) => {
      if (rows.length === 0) return "";
      const items = rows.map((row) => {
        const prompt = row.prompt.replaceAll(/\s+/g, " ").trim();
        const clipped =
          prompt.length > MAX_SCHEDULE_PROMPT_CHARS
            ? `${prompt.slice(0, MAX_SCHEDULE_PROMPT_CHARS - 1)}…`
            : prompt;
        return `- ${row.title} (${row.task_id}, schedule ${row.schedule_json}): ${clipped}`;
      });
      const raw = [
        "\n\nScheduled tasks on the source machine were disabled by this move. Recreate them here if you have permission, or tell the user if you cannot:",
        ...items,
      ].join("\n");
      return raw.length > MAX_SCHEDULE_NOTICE_CHARS
        ? `${raw.slice(0, MAX_SCHEDULE_NOTICE_CHARS - 1)}…`
        : raw;
    }),
    Effect.orElseSucceed(() => ""),
  );
};

/** Reads those notices, or nothing where no database is provided. */
export const forkScheduleNotices = Effect.map(
  Effect.serviceOption(SqlClient.SqlClient),
  (sql) => (threadId: ThreadId) => forkScheduleHandoffNotice(sql, threadId),
);

export const forkBuildContinuationPrompt = (
  continuation: string,
  lfsNotice: string,
  scheduleNotice: string,
): string => {
  const suffix = `${lfsNotice}${scheduleNotice}`;
  const budget = Math.max(0, 120_000 - suffix.length);
  return `${continuation.slice(0, budget)}${suffix}`;
};
