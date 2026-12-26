import { forkInboxHistory } from "@t3tools/contracts/forkInbox";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/** Fork: a decision card as thread find reads it, or undefined for an ordinary question. */
export const forkInboxDocument = Effect.fnUntraced(function* <Document, E, R>(
  row: { readonly item: OrchestrationV2TurnItem; readonly payload: string },
  document: Document,
  parse: (
    item: OrchestrationV2TurnItem,
    context: string,
  ) => Effect.Effect<ReadonlyArray<string>, E, R>,
) {
  const inbox = forkInboxHistory(row.item);
  if (inbox === undefined) return undefined;
  return {
    ...document,
    segments: [
      inbox.question,
      inbox.answer,
      inbox.reason ?? "",
      inbox.work?.summary ?? "",
      ...inbox.revisions.flatMap((revision) => revision.lines),
      inbox.topic ?? inbox.detailTitle ?? "",
      ...(yield* parse(row.item, inbox.context)),
      ...inbox.options,
    ],
    sourceLength: row.payload.length,
  };
});
