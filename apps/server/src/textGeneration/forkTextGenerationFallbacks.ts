import type { ProjectId } from "@t3tools/contracts";
import { TextGenerationError } from "@t3tools/contracts";
import type { ModelSelection } from "@t3tools/contracts";
import type { ProviderInstanceId } from "@t3tools/contracts";
import { isProviderAvailable, isProviderTextGenerationCapable } from "@t3tools/contracts";
import {
  resolveProjectProviderInstanceEnabled,
  textGeneratorForSelection,
} from "@t3tools/contracts/settings";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import type * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type * as ServerSettings from "../serverSettings.ts";
import type * as TextGenerators from "./TextGenerators.ts";

export type TextGenerationOperation =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

const MAX_AUTOMATIC_FALLBACK_ATTEMPTS = 4;

const sameTarget = (left: ModelSelection, right: ModelSelection): boolean =>
  left.instanceId === right.instanceId && left.model === right.model;

/**
 * fork: text-generation-fallbacks.
 * Runs the requested text-generation model, then walks configured fallbacks and upstream's
 * automatic fallback whenever a candidate is unavailable, out of usage, or fails at runtime.
 */
export const generateWithTextGenerationFallbacks = Effect.fn(
  "forkTextGenerationFallbacks.generate",
)(function* <A>(input: {
  readonly operation: TextGenerationOperation;
  readonly selection: ModelSelection;
  readonly projectId: ProjectId | null | undefined;
  readonly registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"];
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
  readonly installationGate: ProviderInstallationGate.ProviderInstallationGate["Service"];
  readonly textGenerators: TextGenerators.TextGenerators["Service"];
  readonly resolveInstance: (
    instanceId: ProviderInstanceId,
  ) => Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError>;
  readonly invoke: (
    service: ProviderTextGeneration,
    modelSelection: ModelSelection,
  ) => Effect.Effect<A, TextGenerationError>;
}) {
  const {
    operation,
    selection,
    projectId,
    registry,
    serverSettings,
    installationGate,
    textGenerators,
    resolveInstance,
    invoke,
  } = input;

  const settings = yield* serverSettings.getSettings.pipe(
    Effect.mapError(
      (cause) =>
        new TextGenerationError({
          operation,
          detail: "Could not read fallback model settings.",
          cause,
        }),
    ),
  );
  const instances = yield* registry.listInstances;
  const snapshots = yield* Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
  const investigates = (instanceId: string) =>
    instances.some(
      (instance) => instance.instanceId === instanceId && instance.investigatesCheckout === true,
    );
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  const primaryGeneratorConfig = textGeneratorForSelection(settings, selection.instanceId);
  const primaryGenerator = yield* textGenerators.runner(selection.instanceId);
  const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
  const selectedDisabled = primaryGenerator === undefined && selected?.enabled === false;
  // A review guide reaches a text generator or non-investigating agent only through a fallback.
  const cannotInvestigate =
    operation === "generateReviewGuide" &&
    (primaryGenerator !== undefined ||
      (selected !== undefined && !investigates(selected.instanceId)));
  // Only a failed probe counts: a pending one is also not installed yet.
  const primaryUnusable =
    primaryGenerator !== undefined
      ? cannotInvestigate || primaryGeneratorConfig?.enabled === false
      : cannotInvestigate ||
        selectedDisabled ||
        (selected?.enabled === true &&
          (!isProviderTextGenerationCapable(selected) ||
            selected.models.find((model) => model.slug === selection.model)
              ?.supportsTextGeneration === false ||
            (selected.status === "error" &&
              (!selected.installed || selected.auth.status === "unauthenticated")))) ||
        exhaustedUsageWindow(selected, now, selection.model) !== undefined;

  const isFallbackCandidateEligible = (
    candidate: ModelSelection,
    attempted: ReadonlyArray<ModelSelection>,
  ): boolean => {
    if (attempted.some((seen) => sameTarget(seen, candidate))) return false;
    const generatorConfig = textGeneratorForSelection(settings, candidate.instanceId);
    if (generatorConfig !== undefined) {
      return operation !== "generateReviewGuide" && generatorConfig.enabled;
    }
    const provider = snapshots.find((entry) => entry.instanceId === candidate.instanceId);
    return (
      provider?.enabled === true &&
      resolveProjectProviderInstanceEnabled(settings, projectId ?? null, candidate.instanceId) &&
      provider.installed &&
      provider.auth.status !== "unauthenticated" &&
      provider.status !== "error" &&
      isProviderAvailable(provider) &&
      isProviderTextGenerationCapable(provider) &&
      provider.models.find((model) => model.slug === candidate.model)?.supportsTextGeneration !==
        false &&
      (operation !== "generateReviewGuide" || investigates(candidate.instanceId)) &&
      !exhaustedUsageWindow(provider, now, candidate.model)
    );
  };

  const runCandidate = Effect.fn("forkTextGenerationFallbacks.runCandidate")(function* (
    candidate: ModelSelection,
  ) {
    const generator = yield* textGenerators.runner(candidate.instanceId);
    if (generator !== undefined && operation !== "generateReviewGuide") {
      return yield* invoke(
        TextGenerationOperations.fromRunner("TextGenerator", generator),
        candidate,
      );
    }
    return yield* installationGate.execute(
      candidate.instanceId,
      resolveInstance(candidate.instanceId).pipe(
        Effect.flatMap((service) => invoke(service, candidate)),
      ),
    );
  });

  const tryCandidate = (
    candidate: ModelSelection,
    label: string,
  ): Effect.Effect<
    | { readonly ok: true; readonly value: A }
    | { readonly ok: false; readonly error: TextGenerationError }
  > =>
    runCandidate(candidate).pipe(
      Effect.map((value) => ({ ok: true as const, value })),
      Effect.catch((error) =>
        Effect.logWarning(label, {
          operation,
          instanceId: candidate.instanceId,
          model: candidate.model,
          detail: error.detail,
        }).pipe(Effect.as({ ok: false as const, error })),
      ),
    );

  const attempted: Array<ModelSelection> = [selection];
  let lastError: TextGenerationError | undefined;

  if (!primaryUnusable) {
    const primaryOutcome = yield* tryCandidate(
      selection,
      "Text generation model failed; trying fallbacks",
    );
    if (primaryOutcome.ok) return primaryOutcome.value;
    lastError = primaryOutcome.error;
  }

  for (const candidate of settings.forkTextGenerationFallbacks) {
    if (!isFallbackCandidateEligible(candidate, attempted)) continue;
    attempted.push(candidate);
    const outcome = yield* tryCandidate(
      candidate,
      "Text generation fallback failed; trying next fallback",
    );
    if (outcome.ok) return outcome.value;
    lastError = outcome.error;
  }

  const pickAutomaticFallback = (sameInstance: boolean) =>
    fallbackTextGenerationModelSelection(
      settings.providerInstances,
      (instanceId, _driver, model) => {
        const candidate: ModelSelection = { instanceId, model };
        return (
          (sameInstance ? model !== selection.model : instanceId !== selection.instanceId) &&
          isFallbackCandidateEligible(candidate, attempted)
        );
      },
      { defaultModelSelection: settings.defaultModelSelection },
    );

  for (let step = 0; step < MAX_AUTOMATIC_FALLBACK_ATTEMPTS; step += 1) {
    // Another instance first; the rejected instance's other models only when none qualifies.
    const candidate = pickAutomaticFallback(false) ?? pickAutomaticFallback(true);
    if (candidate === null) break;
    attempted.push(candidate);
    const outcome = yield* tryCandidate(
      candidate,
      "Automatic text generation fallback failed; trying next fallback",
    );
    if (outcome.ok) return outcome.value;
    lastError = outcome.error;
  }

  if (lastError !== undefined) {
    return yield* lastError;
  }
  if (cannotInvestigate) {
    return yield* new TextGenerationError({
      operation,
      detail:
        "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
    });
  }
  if (selectedDisabled) {
    return yield* new TextGenerationError({
      operation,
      detail:
        "No text generation provider is available. Enable a provider that can generate text in Settings → Providers.",
    });
  }
  return yield* runCandidate(selection);
});
