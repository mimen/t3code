import { FORK_TEXT_GENERATION_DEFAULT_FALLBACKS } from "@t3tools/contracts/forkTextGeneration";
import { DEFAULT_TEXT_GENERATION_MODEL } from "@t3tools/contracts";
import type { ModelSelection } from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import * as Equal from "effect/Equal";
import { T, useGT } from "gt-react";
import { ArrowUpIcon, XIcon } from "lucide-react";

import { getTextGenerationModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { useTextGenerationTargets } from "../../textGenerators";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

/** fork: text-generation-fallbacks. Ordered backup models for titles and other generated text. */
export function ForkTextGenerationFallbacksRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { scope, environment } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["forkTextGenerationFallbacks"]);
  const providersByEnvironment = useEnvironmentProviders();
  const environmentId = environment?.environmentId ?? null;
  const serverProviders =
    (environment?.serverConfig
      ? providersByEnvironment.get(environment.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const fallbacks = settings.forkTextGenerationFallbacks;
  const targets = useTextGenerationTargets({
    environmentId,
    settings,
    providers: serverProviders.filter((provider) => provider.supportsTextGeneration !== false),
    projectId: null,
    selections: fallbacks,
  });

  if (scope.kind !== "all" && scope.kind !== "environment") return null;

  const save = (next: ReadonlyArray<ModelSelection>) =>
    updateSettings({ forkTextGenerationFallbacks: next });
  const replace = (index: number, fallback: ModelSelection) =>
    save(fallbacks.map((entry, at) => (at === index ? fallback : entry)));
  const firstEntry = targets.entries.find((entry) => entry.enabled && entry.isAvailable);
  const firstModel =
    firstEntry?.models.find((model) => model.supportsTextGeneration !== false)?.slug ??
    DEFAULT_TEXT_GENERATION_MODEL;

  return (
    <SettingsRow
      {...setting("fork-text-generation-fallbacks")}
      description={gt`Tried in order when the primary model is unavailable, out of usage, or fails.`}
      serverScoped
      mixed={mixed}
      settingKeys={["forkTextGenerationFallbacks"]}
      resetAction={
        !mixed && Equal.equals(fallbacks, FORK_TEXT_GENERATION_DEFAULT_FALLBACKS) ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset text generation fallbacks to default`}
            onClick={() => save(FORK_TEXT_GENERATION_DEFAULT_FALLBACKS)}
          />
        )
      }
      control={
        firstEntry === undefined ? null : (
          <Button
            size="compact"
            variant="outline"
            onClick={() =>
              save([...fallbacks, { instanceId: firstEntry.instanceId, model: firstModel }])
            }
          >
            <T>Add model</T>
          </Button>
        )
      }
    >
      {fallbacks.length > 0 ? (
        <ol className="flex flex-col gap-1.5 pt-3 pb-3">
          {fallbacks.map((fallback, index) => {
            const entry = targets.entries.find(
              (candidate) => candidate.instanceId === fallback.instanceId,
            );
            return (
              <li
                // oxlint-disable-next-line react/no-array-index-key -- The same model can be listed twice, and rows hold no state.
                key={`${index}:${fallback.instanceId}:${fallback.model}`}
                className="flex items-center gap-1.5 text-sm"
              >
                <span className="w-4 text-muted-foreground tabular-nums">{index + 1}</span>
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <ProviderModelPicker
                    environmentId={environmentId}
                    activeInstanceId={fallback.instanceId}
                    model={fallback.model}
                    lockedProvider={null}
                    instanceEntries={targets.entries}
                    modelOptionsByInstance={getTextGenerationModelOptionsByInstance(
                      settings,
                      targets.providers,
                      fallback.instanceId,
                      fallback.model,
                    )}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    onInstanceModelChange={(instanceId, model) =>
                      replace(index, pickModelSelection(fallback, instanceId, model))
                    }
                  />
                  {entry ? (
                    <TraitsPicker
                      provider={entry.driverKind}
                      models={entry.models}
                      model={fallback.model}
                      modelOptions={fallback.options ?? []}
                      allowPromptInjectedEffort={false}
                      includePlanAgent={selectsPlanAgent(fallback.options)}
                      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                      onModelOptionsChange={(nextOptions) =>
                        replace(
                          index,
                          createModelSelection(fallback.instanceId, fallback.model, nextOptions),
                        )
                      }
                    />
                  ) : null}
                </span>
                {index === 0 ? null : (
                  <Button
                    size="icon-micro"
                    variant="ghost"
                    aria-label={gt`Move up`}
                    onClick={() =>
                      save([
                        ...fallbacks.slice(0, index - 1),
                        fallback,
                        fallbacks[index - 1]!,
                        ...fallbacks.slice(index + 1),
                      ])
                    }
                  >
                    <ArrowUpIcon />
                  </Button>
                )}
                <Button
                  size="icon-micro"
                  variant="ghost"
                  aria-label={gt({ context: "take an entry off a list" })`Remove`}
                  onClick={() => save(fallbacks.filter((_, at) => at !== index))}
                >
                  <XIcon />
                </Button>
              </li>
            );
          })}
        </ol>
      ) : null}
    </SettingsRow>
  );
}
