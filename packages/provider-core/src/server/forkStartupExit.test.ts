import { expect, it } from "vite-plus/test";
import { makeProviderFailure } from "./failure.ts";

it("distinguishes a killed agent during startup from a launch configuration failure", () => {
  const failure = (errorClass: string) =>
    makeProviderFailure({
      cause: {
        _tag: "ClaudeCodeStartupExitError",
        message: "Exited before init",
        cause: { errorClass },
      },
    });
  expect(failure("process_killed_by_signal")).toMatchObject({
    code: "process_exited",
    message: "Exited before init",
  });
  expect(failure("process_exited_nonzero").code).toBeNull();
});
