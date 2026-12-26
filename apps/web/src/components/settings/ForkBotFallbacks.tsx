import { deriveProviderInstanceEntries } from "../../providerInstances";
import { DEFAULT_MODEL } from "@t3tools/contracts";
import { FORK_BOT_DEFAULT_FALLBACKS } from "@t3tools/contracts/forkBots";
import type { ModelSelection } from "@t3tools/contracts";
import type { ServerProvider } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { T, useGT } from "gt-react";
import { ArrowUpIcon, XIcon } from "lucide-react";

import { getTextGenerationModelOptionsByInstance } from "../../modelSelection";
import { useEnvironmentProviders } from "../../state/environments";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
} from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

/** fork: bots. Where bots run while their own subscription is limited, first choice first. */
export function ForkBotFallbacksRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { environment } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const providersByEnvironment = useEnvironmentProviders();
  const providers =
    (environment ? providersByEnvironment.get(environment.environmentId) : undefined) ??
    NO_PROVIDERS;
  const entries = deriveProviderInstanceEntries(providers);
  const fallbacks = settings.forkBotFallbacks;
  const save = (next: ReadonlyArray<ModelSelection>) => updateSettings({ forkBotFallbacks: next });
  const replace = (index: number, fallback: ModelSelection) =>
    save(fallbacks.map((entry, at) => (at === index ? fallback : entry)));
  const firstEntry = entries.find((entry) => entry.enabled && entry.isAvailable);
  const firstModel = firstEntry?.models[0]?.slug ?? DEFAULT_MODEL;
  return (
    <SettingsRow
      {...setting("fork-bot-fallbacks")}
      description={gt`Where a bot runs until its own subscription takes runs again, first choice first. With nothing here, its work waits.`}
      serverScoped
      settingKeys={["forkBotFallbacks"]}
      resetAction={
        Equal.equals(fallbacks, FORK_BOT_DEFAULT_FALLBACKS) ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset where bots run when limited`}
            onClick={() => save(FORK_BOT_DEFAULT_FALLBACKS)}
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
      <ol className="flex flex-col gap-1.5 pt-3 pb-3">
        {fallbacks.map((fallback, index) => (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- The same model can be listed twice, and rows hold no state.
            key={`${index}:${fallback.instanceId}:${fallback.model}`}
            className="flex items-center gap-1.5 text-sm"
          >
            <span className="w-4 text-muted-foreground tabular-nums">{index + 1}</span>
            <span className="min-w-0 flex-1">
              <ProviderModelPicker
                environmentId={environment?.environmentId ?? null}
                activeInstanceId={fallback.instanceId}
                model={fallback.model}
                lockedProvider={null}
                instanceEntries={entries}
                modelOptionsByInstance={getTextGenerationModelOptionsByInstance(
                  settings,
                  providers,
                  fallback.instanceId,
                  fallback.model,
                )}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onInstanceModelChange={(instanceId, model) => replace(index, { instanceId, model })}
              />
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
        ))}
      </ol>
    </SettingsRow>
  );
}
