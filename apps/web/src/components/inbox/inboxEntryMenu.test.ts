import { describe, expect, it } from "vite-plus/test";

import { buildInboxEntryMenuItems, type InboxEntryMenuState } from "./inboxEntryMenu";

const PRESETS = [
  {
    id: "in-1-hour",
    label: "In 1 hour",
    whenLabel: "5:00 PM",
    snoozedUntil: "2026-12-23T01:00:00.000Z",
  },
] as const;

const baseThread: InboxEntryMenuState["thread"] = {
  loaded: true,
  isBotThread: true,
  isHandedOff: false,
  canPopout: false,
  isPoppedOut: false,
  isPinned: false,
  isSettled: false,
  isRunning: false,
  hasCompletedRun: true,
  branch: null,
  hasPath: true,
  supports: { pinning: true, settlement: true },
};

describe("buildInboxEntryMenuItems", () => {
  it("groups Inbox item triage above thread actions and copy, without archive on bot threads", () => {
    const items = buildInboxEntryMenuItems({
      canOperate: true,
      canTriage: true,
      item: {
        canSnooze: true,
        snoozePresets: PRESETS,
        canTakeBack: false,
        canStartThread: true,
        canDismiss: true,
      },
      thread: baseThread,
    });

    expect(items.map((item) => item.id)).toEqual([
      "snooze",
      "start-thread",
      "dismiss",
      "open-thread",
      "pin",
      "settle",
      "mark-unread",
      "bot:here",
      "copy-thread",
      "copy",
    ]);
    expect(items.find((item) => item.id === "open-thread")?.separatorBefore).toBe(true);
    expect(items.find((item) => item.id === "copy-thread")?.separatorBefore).toBe(true);
    expect(items.find((item) => item.id === "snooze")?.children?.map((c) => c.id)).toEqual([
      "snooze:in-1-hour",
      "snooze:custom",
    ]);
    expect(items.find((item) => item.id === "copy")?.children?.map((c) => c.id)).toEqual([
      "copy-thread-id",
      "copy-path",
    ]);
  });

  it("offers Take back and Archive thread for a handed-off user thread", () => {
    const items = buildInboxEntryMenuItems({
      canOperate: true,
      canTriage: true,
      item: {
        canSnooze: true,
        snoozePresets: PRESETS,
        canTakeBack: true,
        canStartThread: false,
        canDismiss: true,
      },
      thread: {
        ...baseThread,
        isBotThread: false,
        isHandedOff: true,
        isPinned: true,
        isSettled: true,
        branch: "fork/fix",
        canPopout: true,
      },
    });

    expect(items.map((item) => item.id)).toEqual([
      "snooze",
      "take-back",
      "dismiss",
      "open-thread",
      "popout",
      "unpin",
      "unsettle",
      "mark-unread",
      "copy-thread",
      "copy",
      "archive",
    ]);
    expect(items.find((item) => item.id === "archive")?.separatorBefore).toBe(true);
    expect(items.find((item) => item.id === "copy")?.children?.map((c) => c.id)).toEqual([
      "copy-thread-id",
      "copy-branch",
      "copy-path",
    ]);
  });

  it("locks mutations when read-only while keeping Open thread, Mark unread, and Copy enabled", () => {
    const items = buildInboxEntryMenuItems({
      canOperate: false,
      canTriage: false,
      item: {
        snoozedDetail: "Tomorrow 9:00 AM",
        canSnooze: true,
        snoozePresets: PRESETS,
        canTakeBack: false,
        canStartThread: true,
        canDismiss: true,
      },
      thread: baseThread,
    });

    const disabledById = Object.fromEntries(
      items.map((item) => [item.id, item.disabled === true] as const),
    );
    expect(disabledById).toEqual({
      wake: true,
      snooze: true,
      "start-thread": true,
      dismiss: true,
      "open-thread": false,
      pin: true,
      settle: true,
      "mark-unread": false,
      "bot:here": true,
      "copy-thread": false,
      copy: false,
    });
  });

  it("builds a thread-only menu for History and Update rows", () => {
    const items = buildInboxEntryMenuItems({
      canOperate: true,
      canTriage: true,
      thread: baseThread,
    });

    expect(items.map((item) => item.id)).toEqual([
      "open-thread",
      "pin",
      "settle",
      "mark-unread",
      "bot:here",
      "copy-thread",
      "copy",
    ]);
    expect(items[0]?.separatorBefore).toBeUndefined();
  });
});
