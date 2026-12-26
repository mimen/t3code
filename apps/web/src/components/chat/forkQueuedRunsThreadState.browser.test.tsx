import { RunId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";

import { useForkQueuedRunsThreadState } from "./forkQueuedRunsThreadState";

function Harness(props: { readonly threadKey: string }) {
  const { showAll, setShowAll, busyRunId, setBusyRunIdForThread } = useForkQueuedRunsThreadState(
    props.threadKey,
  );
  return (
    <div>
      <span data-testid="busy">{busyRunId ?? "none"}</span>
      <span data-testid="expanded">{String(showAll)}</span>
      <button
        type="button"
        onClick={() => setBusyRunIdForThread(props.threadKey, RunId.make("run-a"))}
      >
        lock
      </button>
      <button type="button" onClick={() => setShowAll(true)}>
        expand
      </button>
    </div>
  );
}

it("scopes busyRunId and showAll per threadKey across unkeyed thread switches", async () => {
  await using screen = await render(<Harness threadKey="env-1:thread-a" />);
  await page.getByRole("button", { name: "lock" }).click();
  await page.getByRole("button", { name: "expand" }).click();
  await expect.element(page.getByTestId("busy")).toHaveTextContent("run-a");
  await expect.element(page.getByTestId("expanded")).toHaveTextContent("true");

  // Switch unkeyed to Thread B: neither busyRunId nor showAll may leak.
  await screen.rerender(<Harness threadKey="env-1:thread-b" />);
  await expect.element(page.getByTestId("busy")).toHaveTextContent("none");
  await expect.element(page.getByTestId("expanded")).toHaveTextContent("false");

  // Round-trip back to Thread A: Thread A's in-flight busyRunId is still preserved.
  await screen.rerender(<Harness threadKey="env-1:thread-a" />);
  await expect.element(page.getByTestId("busy")).toHaveTextContent("run-a");
});
