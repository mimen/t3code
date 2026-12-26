import "~/index.css";

import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { ServerProvider } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { DraftId } from "../../composerDraftStore";
import { ComposerSurface, composerMainSurfaceClassName } from "./ComposerSurface";
import { ForkInboxComposer } from "./ForkInboxComposer";

const ENV_ID = EnvironmentId.make("environment-local");
const THREAD_ID = ThreadId.make("thread:inbox-composer-test");
const DRAFT_ID = DraftId.make("environment-local:fork-inbox:test");

const TEST_PROVIDERS: ReadonlyArray<ServerProvider> = [
  {
    driver: ProviderDriverKind.make("claudeAgent"),
    instanceId: ProviderInstanceId.make("claudeAgent"),
    displayName: "Claude Code",
    enabled: true,
    installed: true,
    version: "2.1.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-22T20:00:00.000Z",
    models: [
      {
        slug: "claude-opus-5-6",
        name: "Claude Opus 5.6",
        shortName: "Opus 5.6",
        isCustom: false,
        capabilities: null,
      },
    ],
    skills: [
      {
        name: "review-pr",
        displayName: "Review PR",
        description: "Audit a pull request before merge",
        path: "/skills/review-pr/SKILL.md",
        enabled: true,
      },
    ],
    slashCommands: [
      {
        name: "compact",
        description: "Compact conversation history",
      },
    ],
  },
];

function Harness(props: { readonly onSubmit?: () => void }) {
  const [value, setValue] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <div className="flex h-120 w-96 flex-col justify-end p-4">
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <form
            ref={formRef}
            data-chat-composer-form="true"
            data-chat-composer-main-surface="true"
            className={composerMainSurfaceClassName("flex items-end gap-1 py-1.5 pe-2")}
          >
            <div className="min-w-0 flex-1">
              <ForkInboxComposer
                compact={false}
                autoFocus
                draftId={DRAFT_ID}
                environmentId={ENV_ID}
                threadId={THREAD_ID}
                ariaLabel="Reply to Scheduler"
                placeholder="Reply to Scheduler"
                value={value}
                onChange={setValue}
                composerFormRef={formRef}
                providersOverride={TEST_PROVIDERS}
                {...(props.onSubmit ? { onSubmit: props.onSubmit } : {})}
              />
            </div>
          </form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      <output data-testid="composer-value">{value}</output>
    </div>
  );
}

describe("ForkInboxComposer mentions and skills", () => {
  it("opens @ model mentions and inserts a model token on Enter without submitting", async () => {
    const onSubmit = vi.fn();
    await using screen = await render(<Harness onSubmit={onSubmit} />);

    const textbox = screen.getByRole("textbox", { name: "Reply to Scheduler" });
    await expect.element(textbox).toBeVisible();
    await userEvent.click(textbox);
    await userEvent.keyboard("ask @opus");

    const modelOption = page.getByRole("option", { name: /Opus 5\.6/i });
    await expect.element(modelOption).toBeVisible();

    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByTestId("composer-value"))
      .toHaveTextContent("ask model:claudeAgent/claude-opus-5-6");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("opens $ skills and inserts the skill chip token, and dismisses with Escape", async () => {
    await using screen = await render(<Harness />);

    const textbox = screen.getByRole("textbox", { name: "Reply to Scheduler" });
    await expect.element(textbox).toBeVisible();
    await userEvent.click(textbox);
    await userEvent.keyboard("run $rev");

    const skillOption = page.getByRole("option", { name: /Review PR/i });
    await expect.element(skillOption).toBeVisible();

    await userEvent.click(skillOption);
    await expect.element(screen.getByTestId("composer-value")).toHaveTextContent("run $review-pr");

    await userEvent.keyboard("$rev");
    await expect.element(page.getByRole("option", { name: /Review PR/i })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("option", { name: /Review PR/i })).not.toBeInTheDocument();
  });

  it("offers provider slash commands on / without thread-bar built-ins like /model", async () => {
    await using screen = await render(<Harness />);

    const textbox = screen.getByRole("textbox", { name: "Reply to Scheduler" });
    await expect.element(textbox).toBeVisible();
    await userEvent.click(textbox);
    await userEvent.keyboard("/");

    const skillSlash = page.getByRole("option", { name: /\/skill:Review PR/i });
    await expect.element(skillSlash).toBeVisible();
    await expect.element(page.getByRole("option", { name: /^\/model\b/i })).not.toBeInTheDocument();

    await userEvent.click(skillSlash);
    await expect.element(screen.getByTestId("composer-value")).toHaveTextContent("$review-pr");
  });
});
