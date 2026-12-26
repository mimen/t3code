import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { forkCanResumeThreadSubscription } from "./forkLiveSubagentReload.ts";

const makeProjection = (statuses: ReadonlyArray<string>): OrchestrationV2ThreadProjection =>
  ({
    subagents: statuses.map((status, index) => ({ id: `sub-${index}`, status })),
  }) as unknown as OrchestrationV2ThreadProjection;

describe("forkCanResumeThreadSubscription", () => {
  it("forces a full snapshot on warm reopen or reconnect when prior state has an active subagent", () => {
    const withActive = Option.some(makeProjection(["running"]));
    expect(forkCanResumeThreadSubscription(withActive, withActive, false)).toBe(false);
  });

  it("allows resume on a cold HTTP open even when the fresh HTTP snapshot has an active subagent", () => {
    const freshWithActive = Option.some(makeProjection(["running"]));
    expect(forkCanResumeThreadSubscription(Option.none(), freshWithActive, false)).toBe(true);
  });

  it("allows resume on warm reopen or reconnect when all prior subagents are settled", () => {
    const settled = Option.some(makeProjection(["completed", "failed"]));
    expect(forkCanResumeThreadSubscription(settled, settled, false)).toBe(true);
  });

  it("disables resume when latest data is absent or forceSnapshot is set", () => {
    const settled = Option.some(makeProjection(["completed"]));
    expect(forkCanResumeThreadSubscription(settled, Option.none(), false)).toBe(false);
    expect(forkCanResumeThreadSubscription(settled, settled, true)).toBe(false);
  });
});
