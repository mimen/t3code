// fork: inbox. Re-issues a thread's MCP credential when reusing an already-attached warm session
// after another provider replaced or cleared the thread's live MCP session.
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import type * as McpGateway from "../mcp/McpGateway.ts";

interface SessionCredentialEntry {
  readonly attachedThreadIds: ReadonlySet<ThreadId>;
  readonly mcpCredentialIdByThread: ReadonlyMap<ThreadId, string>;
}

interface PreparedCredential {
  readonly mcpCredentialId: string | undefined;
  readonly issued: boolean;
}

export const reprepareDriftedMcpCredential = Effect.fn(
  "ProviderSessionManagerV2.reprepareDriftedMcpCredential",
)(function* <Entry extends SessionCredentialEntry, Prepared extends PreparedCredential>(
  deps: {
    readonly sessions: Ref.Ref<Map<string, Entry>>;
    readonly mcpSessions: McpProviderSessions.McpProviderSessions["Service"];
    readonly mcpGateway: Option.Option<McpGateway.McpGateway["Service"]>;
    readonly prepareMcpSession: (
      threadId: ThreadId,
      providerInstanceId: ProviderInstanceId,
    ) => Effect.Effect<Prepared>;
  },
  target: {
    readonly key: string;
    readonly threadId: ThreadId;
    readonly providerInstanceId: ProviderInstanceId;
  },
  onPrepared: (prepared: Prepared) => void,
) {
  const entry = (yield* Ref.get(deps.sessions)).get(target.key);
  if (entry?.attachedThreadIds.has(target.threadId) !== true) return;
  const currentMcp = yield* deps.mcpSessions.read(target.threadId);
  if (
    currentMcp !== undefined &&
    currentMcp.providerInstanceId === target.providerInstanceId &&
    entry.mcpCredentialIdByThread.get(target.threadId) === currentMcp.providerSessionId
  ) {
    return;
  }
  const prepared = yield* deps.prepareMcpSession(target.threadId, target.providerInstanceId);
  onPrepared(prepared);
  if (prepared.mcpCredentialId === undefined) return;
  const mcpCredentialId = prepared.mcpCredentialId;
  const recorded = yield* Ref.modify(deps.sessions, (current) => {
    const live = current.get(target.key);
    if (live === undefined || !live.attachedThreadIds.has(target.threadId)) {
      return [false, current] as const;
    }
    const mcpCredentialIdByThread = new Map(live.mcpCredentialIdByThread);
    mcpCredentialIdByThread.set(target.threadId, mcpCredentialId);
    const updated = new Map(current);
    updated.set(target.key, { ...live, mcpCredentialIdByThread });
    return [true, updated] as const;
  });
  if (!recorded && Option.isSome(deps.mcpGateway)) {
    yield* deps.mcpGateway.value.revokeCredential(mcpCredentialId);
  }
});
