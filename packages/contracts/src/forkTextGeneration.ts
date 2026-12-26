import type { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/** Ordered backup models tried when the text generation model is unavailable, out of usage, or fails. */
export const FORK_TEXT_GENERATION_DEFAULT_FALLBACKS: ReadonlyArray<ModelSelection> = [
  {
    instanceId: ProviderInstanceId.make("antigravity"),
    model: "gemini-helium",
    options: [{ id: "thought_level", value: "low" }],
  },
  {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-sonnet-5-6",
    options: [{ id: "effort", value: "low" }],
  },
  {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.2-sol",
    options: [{ id: "reasoningEffort", value: "low" }],
  },
];
