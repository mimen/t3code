import type { ThreadId } from "@t3tools/contracts";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { threadHtmlRenderAttachmentIds } from "../attachmentStore.ts";

const decodeToolItem = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      toolName: Schema.NullOr(Schema.String),
      output: Schema.optional(Schema.Unknown),
    }),
  ),
);

/**
 * The page `html_render` returned in this thread under that id. A script can publish and report in
 * one tool call, before either is in the thread, so the session's own record is asked first.
 */
export const findForkBriefingRender =
  (
    sql: SqlClient.SqlClient | undefined,
    sessions: McpProviderSessions.McpProviderSessions["Service"] | undefined,
  ) =>
  (threadId: ThreadId, attachmentId: string) =>
    Effect.gen(function* () {
      const recorded = yield* sessions?.findHtmlRender(threadId, attachmentId) ?? Effect.undefined;
      if (recorded || !sql) return recorded;
      // Tool outputs fill gigabytes in a long thread. Every rendered page sets inline_work_output.
      const rows = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS payload FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId} AND type = 'dynamic_tool' AND inline_work_output = 1
          AND instr(payload_json, ${attachmentId}) > 0`.pipe(NodeSqliteClient.readOnly);
      for (const { payload } of rows) {
        const item = Option.getOrUndefined(decodeToolItem(payload));
        if (!item) continue;
        const render = htmlRenderFromToolItem(item);
        if (
          render?.attachmentId === attachmentId &&
          threadHtmlRenderAttachmentIds(threadId, [item]).includes(attachmentId)
        )
          return render;
      }
      return undefined;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("bots: report page lookup failed", { cause }).pipe(
          Effect.as<HtmlRenderReference | undefined>(undefined),
        ),
      ),
    );
