import { useGT } from "gt-react";
import { AuthOrchestrationOperateScope, AuthProvidersManageScope } from "@t3tools/contracts";
import { isManagedDriverAllowed } from "@t3tools/contracts";
import type { ForkSignInTarget } from "@t3tools/client-runtime/state/thread-requests";
import { useEnvironment, useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { ProviderAuthenticationSection } from "../settings/ProviderAuthenticationSection";
export function ForkInboxSignIn(inbox: ForkSignInTarget) {
  const gt = useGT();
  const { environmentId } = inbox.threadRef;
  const environment = useEnvironment(environmentId);
  const provider = useEnvironmentProviders()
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
      <p role="status" className="py-2 text-sm text-muted-foreground">
        {permitted ? gt`Provider settings are unavailable` : gt`Limited permissions`}
      </p>
    );
  return (
    <div className="my-2 rounded-lg border bg-background p-3 text-sm">
      <div className="font-medium">
        {provider.displayName ?? provider.driver} · {environment.label}
      </div>
      <ProviderAuthenticationSection
        key={inbox.instanceId}
        environmentId={environmentId}
        environmentLabel={environment.label}
        instanceId={provider.instanceId}
        provider={provider}
        readOnly={false}
        inbox={inbox}
      />
    </div>
  );
}

// Provider authentication can render a form of its own. Keep it outside the message form.
