import { parseNaturalSnooze } from "@t3tools/client-runtime/state/fork-natural-snooze";
import { msg } from "gt-i18n";

import { m } from "../../i18n/messages.ts";
import { alert, prompt } from "../../ui/uikit.ts";

/**
 * Natural-language snooze prompt for mobile-nitro: parses phrases like "tomorrow 9am", "mon",
 * or "in 3 days" using the shared client-runtime parser. Returns an ISO timestamp or undefined.
 */
export async function chooseNaturalSnooze(): Promise<string | undefined> {
  let initialValue = "";
  while (true) {
    const entered = await prompt({
      title: m(msg("Snooze until")),
      message: m(msg('Try "tomorrow 9am", "mon", "in 3 days", or "jan 5".')),
      placeholder: m(msg("tomorrow 9am")),
      initialValue,
      confirmText: m(msg({ context: "verb, confirm button" })`Snooze`),
    });
    if (entered === undefined) return undefined;
    const trimmed = entered.trim();
    if (!trimmed) return undefined;
    const parsed = parseNaturalSnooze(trimmed, { now: new Date(), partial: false });
    if (parsed.kind === "ok") return parsed.reading.snoozedUntil;
    initialValue = trimmed;
    alert(
      m(msg("Could not snooze")),
      parsed.kind === "past"
        ? m(msg("Choose a date and time in the future."))
        : m(msg('Try "tomorrow 9am", "mon", or "in 3 days".')),
    );
  }
}
