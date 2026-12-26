import type { useForkReviewCursor } from "../../state/use-fork-review-cursor";

export interface ForkInboxBarProps extends ReturnType<typeof useForkReviewCursor> {
  readonly responding?: boolean;
  readonly wakeActions: readonly {
    readonly id: string;
    readonly title: string;
    readonly disabled?: boolean;
    readonly wake: () => void;
  }[];
  readonly onLater?: ((until: string) => void) | undefined;
}
