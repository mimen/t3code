import { cn } from "../../lib/utils";
import type { ForkBotRowView } from "./forkBotRow";

// Under the icon of the row above: see INDENT in forkBotRow.ts.
const RAIL_START = ["start-8.75", "start-14.75", "start-21.25", "start-27.75"] as const;

/** One row's piece of a guide line: a rounded elbow, and the line on to the next row unless last. */
export function ForkRailBranch(props: {
  readonly last: boolean | undefined;
  readonly className: string | undefined;
  readonly elbowClassName: string;
}) {
  return (
    <>
      {props.last ? null : (
        <span className={cn("absolute inset-y-0 w-px bg-current", props.className)} />
      )}
      <span
        className={cn(
          "absolute top-0 rounded-es border-s border-b border-current",
          props.elbowClassName,
          props.className,
        )}
      />
    </>
  );
}

/**
 * The guide line beside an indented bot row, drawn like the thread group outline: a line that
 * branches into the row with a rounded elbow and ends at the last child.
 */
export function ForkBotRail(props: {
  readonly bot: Pick<ForkBotRowView, "indent" | "rail" | "toggle">;
}) {
  const { indent, rail, toggle } = props.bot;
  if (indent === 0) return null;
  const start = RAIL_START[indent - 1] ?? RAIL_START.at(-1);
  return (
    <>
      {/* One opacity group: the line and the elbow share pixels, and two translucent layers add up. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 text-sidebar-foreground opacity-20"
      >
        {RAIL_START.slice(0, indent - 1).map((outer, level) =>
          rail?.outer[level] ? (
            <span key={outer} className={cn("absolute inset-y-0 w-px bg-current", outer)} />
          ) : null,
        )}
        {/* Meets the middle of the title line. */}
        <ForkRailBranch
          last={rail?.last}
          className={start}
          elbowClassName={cn("h-3.5", toggle ? "w-1" : "w-2")}
        />
      </span>
      {toggle ? (
        // The thread card clips its own overflow, so the chevron sits beside it.
        <span className={cn("absolute top-0 z-20 ms-1 flex h-7 items-center", start)}>
          {toggle}
        </span>
      ) : null}
    </>
  );
}
