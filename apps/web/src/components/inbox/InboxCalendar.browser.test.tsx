import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ForkCalendar } from "@t3tools/contracts/forkCalendar";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useForkTimes } from "../../state/forkTimes";
import { InboxCalendar } from "./InboxCalendar";

const NOW = Date.parse("2040-01-02T17:00:00Z");
const calendar: ForkCalendar = {
  minutes: 30,
  timeZone: "UTC",
  readAt: "2040-01-02T16:30:00.000Z",
  from: "2040-01-02",
  to: "2040-01-13",
  events: [
    { title: "Pottery class", start: "2040-01-04T14:00", end: "2040-01-04T15:00" },
    { title: "Half marathon", start: "2040-01-07", end: "2040-01-08" },
  ],
  offers: [
    { start: "2040-01-03T13:00", end: "2040-01-03T14:00", best: true },
    { start: "2040-01-05T10:00", end: "2040-01-05T11:30" },
  ],
};
const entry = {
  environmentId: EnvironmentId.make("mac"),
  threadId: ThreadId.make("scheduler"),
} as ForkInboxEntry;
const item = {
  requestId: RuntimeRequestId.make("fork:inbox:calendar-test:0"),
  questions: [{ id: "decision-1", forkCalendar: calendar }],
} as unknown as ForkInboxQuestionItem;

function Card({ onWrite }: { onWrite: Parameters<typeof InboxCalendar>[0]["onWrite"] }) {
  return (
    <div className="flex h-160 w-200 flex-col">
      <InboxCalendar
        calendar={calendar}
        times={useForkTimes(entry, item)}
        nowMs={NOW}
        disabled={false}
        onWrite={onWrite}
      />
    </div>
  );
}

it("adds, moves, stretches and removes times by pointer and keys, and hands over what is left", async () => {
  const onWrite = vi.fn();
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Card onWrite={onWrite} />
    </RegistryContext.Provider>,
  );
  const time = (name: string) => page.getByRole("button", { name, exact: true });
  const grid = document.querySelector<HTMLElement>("[data-inbox-calendar-grid]")!;
  /** A point on the grid, by column and hour. */
  const at = (column: number, hour: number) => ({
    x: ((column + 0.5) / 7) * grid.clientWidth,
    y: (hour / 24) * grid.clientHeight,
  });
  const drag = (from: ReturnType<typeof at>, to: ReturnType<typeof at>) =>
    userEvent.dragAndDrop(grid, grid, {
      sourcePosition: from,
      targetPosition: to,
      force: true,
    });

  await expect.element(page.getByText("January 2 to 8")).toBeVisible();
  await expect.element(page.getByText("1:30 PM")).toBeVisible();

  // Over the class, which the user may do and the bot may not.
  await drag(at(2, 14.5), at(2, 16.06));
  await expect
    .element(time("Wednesday, January 4, 2:30 to 4 PM. Over Pottery class"))
    .toBeInTheDocument();
  await time("Tuesday, January 3, 1 to 2 PM. Best time").click();
  await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}{ArrowRight}{ArrowLeft}{ArrowDown}");
  await expect.element(time("Tuesday, January 3, 1:15 to 2:30 PM. Best time")).toHaveFocus();
  await userEvent.keyboard("{Delete}");
  await expect
    .element(time("Tuesday, January 3, 1:15 to 2:30 PM. Best time"))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.element(time("Tuesday, January 3, 1:15 to 2:30 PM. Best time")).toBeInTheDocument();

  // Nothing past the days that were read.
  await page.getByRole("button", { name: "Week after" }).click();
  await expect.element(page.getByText("January 9 to 15")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Week after" })).toBeDisabled();
  await drag(at(6, 12), at(6, 13));
  await page.getByRole("button", { name: "3 more in Jan 2 to 8" }).click();

  await page.getByRole("button", { name: "Draft message" }).click();
  expect(onWrite).toHaveBeenCalledExactlyOnceWith(
    [
      { start: "2040-01-03T13:15", end: "2040-01-03T14:30" },
      { start: "2040-01-04T14:30", end: "2040-01-04T16:00" },
      { start: "2040-01-05T10:00", end: "2040-01-05T11:30" },
    ],
    ["Tue, Jan 3, 1:15 to 2:30 PM", "Wed, Jan 4, 2:30 to 4 PM", "Thu, Jan 5, 10 to 11:30 AM"],
  );
});
