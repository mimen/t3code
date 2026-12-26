import { OrchestratorMcpFailure } from "@t3tools/contracts";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { McpInvocationScope } from "./McpInvocationContext.ts";

/**
 * Gate scripts run unattended in the host shell without a sandbox or approval prompt,
 * so setting one requires full-access/default (and a server ceiling that permits it).
 */
export function requireGateScriptAccess(
  scope: Pick<McpInvocationScope, "runtimeModeCeiling">,
  limits: {
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
  },
): Effect.Effect<void, OrchestratorMcpFailure> {
  if (limits.runtimeMode !== "full-access") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "runtime_mode_escalation_denied",
        message: `Setting gateScript runs an unattended host shell command and requires full-access mode; this caller is limited to ${limits.runtimeMode}.`,
      }),
    );
  }
  if (scope.runtimeModeCeiling !== undefined && scope.runtimeModeCeiling !== "full-access") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "runtime_mode_escalation_denied",
        message: `Setting gateScript runs an unattended host shell command and requires full-access mode, which exceeds this environment's ${scope.runtimeModeCeiling} ceiling.`,
      }),
    );
  }
  if (limits.interactionMode !== "default") {
    return Effect.fail(
      new OrchestratorMcpFailure({
        code: "interaction_mode_escalation_denied",
        message: `Setting gateScript runs an unattended host shell command and requires default interaction mode; this caller is in ${limits.interactionMode} mode.`,
      }),
    );
  }
  return Effect.void;
}
