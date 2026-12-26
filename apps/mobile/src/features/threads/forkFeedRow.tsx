import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ComponentProps, ReactNode } from "react";

import { CommaDraftCard } from "./CommaDraftCard";
import { ForkQuestionMark, ForkQuestionRow } from "./ForkQuestionCard";

type Passages = ComponentProps<typeof ForkQuestionMark>["passages"];
type FeedRow = ComponentProps<typeof ForkQuestionRow>["row"] & { readonly id: string };
type FeedProps = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot?: string | null | undefined;
};

/** fork: inbox, comma-drafts. Draws a feed row with its question's mark and card, or a draft's card. */
export const renderForkFeedRow =
  <Info extends { readonly item: FeedRow }, Props>(
    passages: Passages,
    render: (info: Info, props: Props) => ReactNode,
  ) =>
  (info: Info, props: Props & FeedProps) => {
    const row = info.item;
    const only =
      row.type === "activity-group" && row.activities?.length === 1
        ? row.activities[0]?.projectedItem
        : undefined;
    return (
      <>
        <ForkQuestionMark passages={passages} rowId={row.id} />
        <ForkQuestionRow
          row={row}
          explained={passages.explained}
          workspaceRoot={props.workspaceRoot ?? null}
        >
          {only?.item.type === "comma_draft" ? (
            <CommaDraftCard
              threadId={props.threadId}
              environmentId={props.environmentId}
              projectedItem={only}
            />
          ) : (
            render(info, props)
          )}
        </ForkQuestionRow>
      </>
    );
  };
