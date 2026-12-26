// How the fork's items read to an agent.
import { forkCommaDraftState } from "@t3tools/contracts/forkCommaDrafts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

export { withoutItemCalendar } from "../orchestration-v2/ForkInboxCalendar.ts";

export const forkCommaDraftText = (
  item: Extract<OrchestrationV2TurnItem, { readonly type: "comma_draft" }>,
) =>
  `Drafted a message to ${item.recipientName} in Comma (${forkCommaDraftState(item)}): ${item.text}`;
