import { forkBotShellReport } from "@t3tools/contracts/forkBots";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
} from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";

/** Another thread's agent sent this message, here or over a link; not the user, not a schedule. */
export const isForkAgentSentMessage = (
  message: Pick<OrchestrationV2ConversationMessage, "senderThreadId" | "linkedSender">,
) => message.senderThreadId !== undefined || message.linkedSender !== undefined;

/** Mirrors `isForkAgentSentMessage` for the shell query's run alias. */
export const isForkAgentSentShellRun = (sql: SqlClient.SqlClient, alias: string) => {
  const run = sql.literal(alias);
  return sql`EXISTS (
    SELECT 1 FROM orchestration_v2_projection_messages sent
    WHERE sent.message_id = json_extract(${run}.payload_json, '$.userMessageId')
      AND (
        json_extract(sent.payload_json, '$.senderThreadId') IS NOT NULL
        OR json_extract(sent.payload_json, '$.linkedSender') IS NOT NULL
      )
  )`;
};

/** The shell shows the run that blocks the queue in place of a later one, so its sender counts then. */
export const isForkLatestRunAgentSent = (
  row: {
    readonly blocking_run_id: string | null;
    readonly blocking_run_agent_sent: number;
    readonly latest_run_id: string | null;
    readonly latest_run_agent_sent: number;
  },
  shownRunId: string | null,
) =>
  (shownRunId === row.blocking_run_id && shownRunId !== row.latest_run_id
    ? row.blocking_run_agent_sent
    : row.latest_run_agent_sent) === 1;

/** What a thread's shell carries for bots. */
export const forkBotShell = (
  thread: Pick<
    OrchestrationV2AppThread,
    | "botId"
    | "botReport"
    | "botReply"
    | "botChatAt"
    | "botLimit"
    | "ownerBotThreadId"
    | "coOwnerBotThreadIds"
    | "lineage"
  >,
  latestRunAgentSent = false,
) => ({
  ...(latestRunAgentSent ? { latestRunAgentSent: true } : {}),
  ...(thread.botId ? { botId: thread.botId } : {}),
  ...(thread.botReport ? { botReport: forkBotShellReport(thread.botReport) } : {}),
  ...(!thread.botId && thread.lineage.relationshipToParent !== "subagent" && thread.ownerBotThreadId
    ? {
        ownerBotThreadId: thread.ownerBotThreadId,
        ...(thread.coOwnerBotThreadIds?.length
          ? { coOwnerBotThreadIds: thread.coOwnerBotThreadIds }
          : {}),
      }
    : {}),
  ...(thread.botReply ? { botReply: thread.botReply } : {}),
  ...(thread.botChatAt ? { botChatAt: thread.botChatAt } : {}),
  ...(thread.botLimit ? { botLimit: thread.botLimit } : {}),
});

/** The Chief of staff bot thread, the one place an unprompted picker is urgent enough to push. */
export const CHIEF_OF_STAFF_THREAD_ID = "900fb89d-b896-40cd-abb5-a46c6da89ab5";
