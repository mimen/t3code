import { ForkTodayInput } from "@t3tools/contracts/forkToday";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isToday } from "../../../orchestration-v2/ForkToday.ts";
import { ForkBots } from "../../../orchestration-v2/ForkBots.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(ForkTodayInput));
const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const checkedToday = Effect.fn("ForkToday.checked")(function* (
  botId: string,
  page: ForkTodayInput | undefined | null,
) {
  if (page === undefined) return undefined;
  const bots = yield* ForkBots;
  const reports = yield* bots.readReports(botId);
  if (!reports.includes("Today")) return yield* refuse("This bot is not assigned Today.");
  if (page === null) return null;
  if (!isToday(page, yield* DateTime.now))
    return yield* refuse("Use today's date in the specified time zone.");
  const json = yield* encode(page).pipe(Effect.mapError(() => refuse("Invalid Today page.")));
  if (Buffer.byteLength(json) > 16_384) return yield* refuse("Shorten Today to 16 KiB or less.");
  if (
    page.schedule?.some(({ start, end }) => start >= end) ||
    page.upcoming?.some(({ day }) => day <= page.day)
  )
    return yield* refuse("Use increasing start and end times, and only future days for upcoming.");
  if (!page.lines.length) return page;
  if (!bots.todaySources) return yield* refuse("Today needs access to the Inbox.");
  const { rows, threads } = yield* bots.todaySources.pipe(
    Effect.mapError(() => refuse("Could not check the Inbox.")),
  );
  const ids = new Set<string>();
  const lines = [];
  for (const line of page.lines) {
    if (ids.has(line.id)) return yield* refuse("Give each Today line a distinct id.");
    ids.add(line.id);
    if (line.threadId && !threads.has(line.threadId))
      return yield* refuse(`Unknown bot thread for ${line.id}.`);
    if (!line.threadId && !line.links.length)
      return yield* refuse(`Link ${line.id} to an Inbox item or a bot thread.`);
    const links = [];
    for (const { threadId, key } of line.links) {
      const row = rows.find(
        (item) =>
          item.threadId === threadId &&
          (item.itemId === key || item.key === key || item.talk?.id === key),
      );
      if (!row || row.snoozedUntil)
        return yield* refuse(
          `Recheck ${line.id}. ${key} is not an available Inbox item in that thread.`,
        );
      links.push({ threadId, key: row.itemId ?? row.talk?.id ?? row.key });
    }
    lines.push({ ...line, links });
  }
  return { ...page, lines };
});
