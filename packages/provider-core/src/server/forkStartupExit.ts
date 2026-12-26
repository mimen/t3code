// Before init the SDK exit is wrapped, and the provider session may still say ready.
export function forkStartupExit(
  error: object,
  known: string | undefined,
  category: string | undefined,
) {
  const sdk = "cause" in error ? error.cause : undefined;
  const killed =
    typeof sdk === "object" &&
    sdk !== null &&
    "errorClass" in sdk &&
    sdk.errorClass === "process_killed_by_signal";
  return { known, category, ...(killed ? { processExited: true as const } : {}) };
}
