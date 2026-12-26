import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";
import { SnoozeMenu } from "./chat/ForkInboxSnooze";
import { CustomSnoozeDialog } from "./CustomSnoozeDialog";
import { requestCustomSnooze } from "./customSnoozeDialogStore";
import { ForkSnoozeField } from "./ForkSnoozeField";

// Tue, Dec 22, 2026 at 2:00 PM PST
const FIXED_NOW = () => new Date("2026-12-22T22:00:00.000Z");
const PST = "America/Los_Angeles";

describe("ForkSnoozeField", () => {
  it("shows the reading in words and snoozes until exactly what is shown on Enter", async () => {
    const onSnooze = vi.fn();
    await using _screen = await render(
      <ForkSnoozeField
        variant="dialog"
        now={FIXED_NOW}
        timeZone={PST}
        locale="en-US"
        timestampFormat="12-hour"
        onSnooze={onSnooze}
      />,
    );

    const input = page.getByRole("textbox", { name: "Snooze until" });
    await expect.element(input).toHaveValue("");
    await userEvent.click(input);
    await userEvent.keyboard("{Enter}");
    expect(onSnooze).not.toHaveBeenCalled();

    await userEvent.fill(input, "tomorrow 9am");
    await expect.element(page.getByText("Wed, Dec 23, 9:00 AM")).toBeVisible();

    await userEvent.keyboard("{Enter}");
    expect(onSnooze).toHaveBeenCalledTimes(1);
    expect(onSnooze).toHaveBeenCalledWith("2026-12-23T17:00:00.000Z");
  });

  it("holds the previous reading dimmed while editing and reveals the hint after a pause", async () => {
    const onSnooze = vi.fn();
    await using _screen = await render(
      <ForkSnoozeField
        variant="dialog"
        now={FIXED_NOW}
        timeZone={PST}
        locale="en-US"
        timestampFormat="12-hour"
        hintDelayMs={120}
        onSnooze={onSnooze}
      />,
    );

    const input = page.getByRole("textbox", { name: "Snooze until" });
    await userEvent.fill(input, "tomorrow 9am");
    await expect.element(page.getByText("Wed, Dec 23, 9:00 AM")).toBeVisible();

    // Break the parse mid-edit: previous reading stays visible dimmed before the pause fires.
    await userEvent.fill(input, "tomorrow zzz");
    await expect.element(page.getByText("Wed, Dec 23, 9:00 AM")).toBeVisible();

    // After the pause delay, the hint replaces the dimmed reading.
    await expect.element(page.getByText('Try "tomorrow 9am", "mon", "in 3 days"')).toBeVisible();

    await userEvent.click(input);
    await userEvent.keyboard("{Enter}");
    expect(onSnooze).not.toHaveBeenCalled();
  });

  it("refuses past times and unparseable text on Enter", async () => {
    const onSnooze = vi.fn();
    await using _screen = await render(
      <ForkSnoozeField
        variant="dialog"
        now={FIXED_NOW}
        timeZone={PST}
        locale="en-US"
        timestampFormat="12-hour"
        hintDelayMs={120}
        onSnooze={onSnooze}
      />,
    );

    const input = page.getByRole("textbox", { name: "Snooze until" });
    await userEvent.fill(input, "yesterday");
    await userEvent.keyboard("{Enter}");
    expect(onSnooze).not.toHaveBeenCalled();
    await expect.element(page.getByText(/is in the past/i)).toBeVisible();

    await userEvent.fill(input, "someday maybe");
    await expect.element(page.getByText('Try "tomorrow 9am", "mon", "in 3 days"')).toBeVisible();
    await userEvent.keyboard("{Enter}");
    expect(onSnooze).not.toHaveBeenCalled();
  });

  it("works inside SnoozeMenu alongside preset choices and closes on Enter", async () => {
    const onSnooze = vi.fn();
    await using _screen = await render(
      <div className="p-8">
        <SnoozeMenu
          environmentId={EnvironmentId.make("env-test")}
          disabled={false}
          snooze={onSnooze}
        />
      </div>,
    );

    await userEvent.click(page.getByRole("button", { name: "Snooze" }));
    const input = page.getByRole("textbox", { name: "Snooze until" });
    await expect.element(input).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: /Custom/ })).toBeVisible();

    await userEvent.fill(input, "in 3 days");
    await userEvent.keyboard("{Enter}");

    expect(onSnooze).toHaveBeenCalledTimes(1);
    const [until] = onSnooze.mock.calls[0] as [string];
    expect(Date.parse(until)).toBeGreaterThan(Date.parse("2026-01-01T00:00:00.000Z"));
    await expect.element(input).not.toBeInTheDocument();
  });

  it("commits natural-language input from CustomSnoozeDialog and keeps date/duration fallback", async () => {
    const pending = requestCustomSnooze();
    await using _screen = await render(<CustomSnoozeDialog />, { router: "/" });

    const input = page.getByRole("textbox", { name: "Snooze until" });
    await expect.element(input, { timeout: 5_000 }).toBeVisible();
    await userEvent.fill(input, "in 3 days");
    await userEvent.keyboard("{Enter}");

    const result = await pending;
    expect(result).not.toBeNull();
    expect(Date.parse(result!.snoozedUntil)).toBeGreaterThan(
      Date.parse("2026-01-01T00:00:00.000Z"),
    );
  });
});
