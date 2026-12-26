import type { PullRequestDetailView } from "@t3tools/contracts";
import { cloneElement, type ComponentProps, type ReactElement } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import type { PullRequestDetailPanel } from "./PullRequestDetailPanel";

export function testInboxLanding(
  setup: () => void,
  panel: () => ReactElement<ComponentProps<typeof PullRequestDetailPanel>>,
  shown: { detail: PullRequestDetailView | null },
  detail: PullRequestDetailView,
) {
  it("approves only the version shown in the Inbox and leaves merging to the bot", async () => {
    setup();
    const headSha = "a".repeat(40);
    shown.detail = {
      ...detail,
      headSha,
      mergeability: "mergeable",
      mergeCapabilities: { merge: false, squash: true, rebase: false },
      capabilities: { ...detail.capabilities, actions: ["merge"], mergeMethods: ["squash"] },
      viewerPermissions: { ...detail.viewerPermissions, actions: ["merge"] },
    };
    const approve = vi.fn(async (_sha: string) => true);
    const view = () => cloneElement(panel(), { landing: { approve } });
    await using screen = await render(view());
    await expect
      .element(screen.getByRole("button", { name: "Approve to land" }), { timeout: 5_000 })
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Squash and merge" }))
      .not.toBeInTheDocument();
    shown.detail = { ...shown.detail, headSha: "b".repeat(40) };
    await screen.rerender(view());
    await screen.getByRole("button", { name: "Approve to land" }).click();
    expect(approve).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Confirm approval?" }).click();
    expect(approve).toHaveBeenCalledExactlyOnceWith(headSha);
  });
}
