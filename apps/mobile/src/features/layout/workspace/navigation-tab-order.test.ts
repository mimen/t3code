import { describe, expect, it } from "vite-plus/test";
import {
  effectiveHiddenNavigationTabs,
  overflowNavigationTabs,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("keeps the other shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual([
      "threads",
      "inbox",
      "bots",
      "issues",
    ]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual([
      "threads",
      "inbox",
      "bots",
      "pullRequests",
    ]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", "inbox", "bots", "usage"]);
    expect(
      visibleNavigationTabs(undefined, effectiveHiddenNavigationTabs([], "threads", "issues")),
    ).toEqual(["threads", "inbox", "bots", "issues"]);
  });

  it("adds the Inbox to a saved order without dropping a tab someone chose", () => {
    const bar = (saved: readonly string[], hidden: readonly string[] = []) => {
      const absent = effectiveHiddenNavigationTabs(hidden, "threads", undefined);
      return [visibleNavigationTabs(saved, absent), overflowNavigationTabs(saved, absent)];
    };
    // Usage was never moved, so it gives up its place, also to Bots, which is newer than the order.
    expect(bar(["threads", "pullRequests", "issues", "usage"])).toEqual([
      ["threads", "inbox", "pullRequests", "bots"],
      ["usage"],
    ]);
    expect(bar(["bots", "pullRequests", "issues", "threads", "usage"])).toEqual([
      ["bots", "pullRequests", "threads", "inbox"],
      ["usage"],
    ]);
    // With every place taken by choice, the Inbox leads Settings.
    expect(bar(["usage", "threads", "bots", "pullRequests", "issues"])).toEqual([
      ["usage", "threads", "bots", "pullRequests"],
      ["inbox"],
    ]);
    // A hidden tab leaves room for it.
    expect(bar(["usage", "threads", "bots", "pullRequests", "issues"], ["bots"])).toEqual([
      ["usage", "threads", "pullRequests", "inbox"],
      [],
    ]);
    // Once placed, it stays where it was put.
    expect(bar(["threads", "bots", "pullRequests", "issues", "usage", "inbox"])[1]).toEqual([
      "inbox",
    ]);
  });
});
