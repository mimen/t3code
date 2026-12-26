import { TODAY_TABS } from "@t3tools/client-runtime/state/fork-today";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { TodayPage } from "../components/today/TodayPage";

// fork: today
export const Route = createFileRoute("/_chat/bots/today")({
  validateSearch: Schema.toStandardSchemaV1(
    Schema.Struct({
      view: Schema.optional(Schema.Literals(TODAY_TABS)),
      insight: Schema.optional(Schema.String),
      item: Schema.optional(Schema.String),
    }),
  ),
  component: () => <TodayPage {...Route.useSearch()} />,
});
