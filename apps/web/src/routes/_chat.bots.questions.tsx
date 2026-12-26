import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { InboxPage } from "../components/inbox/InboxPage";

// fork: bots
export const Route = createFileRoute("/_chat/bots/questions")({
  /** An entry to open, by the id the list gives it. */
  validateSearch: Schema.toStandardSchemaV1(
    Schema.Struct({ item: Schema.optional(Schema.String) }),
  ),
  component: () => <InboxPage initial={Route.useSearch().item} />,
});
