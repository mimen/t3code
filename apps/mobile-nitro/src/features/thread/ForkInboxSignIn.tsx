import { msg } from "gt-i18n";
import { Text } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { useTheme } from "../../ui/theme.ts";
import { AuthOrchestrationOperateScope, AuthProvidersManageScope } from "@t3tools/contracts";
import { isManagedDriverAllowed } from "@t3tools/contracts";
import type { ForkSignInTarget } from "@t3tools/client-runtime/state/thread-requests";
import { useAtomValue } from "@effect/atom-react";
import { environmentPresentations } from "../../state/environments.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { settingsTargetsAtom } from "../settings/EnvironmentPicker.tsx";
import { ProviderAccount } from "../settings/ProvidersScreen.tsx";
export function ForkInboxSignIn(inbox: ForkSignInTarget) {
  const m = useMessages();
  const theme = useTheme();
  const { environmentId } = inbox.threadRef;
  const environment = useAtomValue(settingsTargetsAtom).find(
    (t) => t.environmentId === environmentId,
  );
  const provider = useAtomValue(environmentPresentations.providersByEnvironmentAtom)
    .get(environmentId)
    ?.find((p) => p.instanceId === inbox.instanceId);
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const permitted = manage && operate;
  if (
    !permitted ||
    !environment?.serverConfig ||
    !provider?.enabled ||
    !provider.installed ||
    !provider.setup?.canAuthenticate ||
    !isManagedDriverAllowed(environment.serverConfig.managedPolicy, provider.driver)
  )
    return (
      <Text fontSize={14} color={theme.secondary}>
        {permitted
          ? m(msg("Configure a provider with in-app sign-in in web or desktop Settings."))
          : m(msg("Limited permissions"))}
      </Text>
    );
  return (
    <ProviderAccount
      key={inbox.instanceId}
      provider={provider}
      inbox={inbox}
      environmentId={environmentId}
      environmentLabel={environment.label}
    />
  );
}
