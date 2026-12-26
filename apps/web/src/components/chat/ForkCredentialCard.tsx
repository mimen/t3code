import type { SecretRequestItem } from "@t3tools/client-runtime/secret-request";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEnvironmentScope } from "../../state/session";
import { SecretRequestCard } from "./SecretRequestCard";
import { forkCredentialKey } from "./forkInboxCredentials";

export function ForkCredentialCard({
  item,
  environmentId,
}: {
  readonly item: SecretRequestItem;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (!canOperate)
    return <p role="status" className="text-sm text-muted-foreground">{gt`Limited permissions`}</p>;
  return (
    <SecretRequestCard
      key={forkCredentialKey({ environmentId, threadId: item.threadId, turnItemId: item.id })}
      item={item}
      visibility="local"
      environmentId={environmentId}
    />
  );
}
