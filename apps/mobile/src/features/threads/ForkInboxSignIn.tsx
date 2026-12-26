import { T } from "gt-react-native";
import { AppText } from "../../components/ui/AppText";
import { AuthOrchestrationOperateScope, AuthProvidersManageScope } from "@t3tools/contracts";
import { isManagedDriverAllowed } from "@t3tools/contracts";
import type { ForkSignInTarget } from "@t3tools/client-runtime/state/thread-requests";
import { useAtomValue } from "@effect/atom-react";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironments } from "../../state/environments";
import { ProviderAccount } from "../settings/SettingsProviderAccountsRouteScreen";
export function ForkInboxSignIn(inbox: ForkSignInTarget) {
  const { environmentId } = inbox.threadRef;
  const environment = useEnvironments().environments.find((t) => t.environmentId === environmentId);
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
      <AppText textRole="footnote" className="text-foreground-secondary">
        {permitted ? (
          <T>Configure a provider with in-app sign-in in web or desktop Settings.</T>
        ) : (
          <T>Limited permissions</T>
        )}
      </AppText>
    );
  return (
    <ProviderAccount
      key={inbox.instanceId}
      provider={provider}
      inbox={inbox}
      environment={{ ...environment, serverConfig: environment.serverConfig }}
      divider={false}
    />
  );
}
