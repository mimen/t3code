import type { EnvironmentId } from "@t3tools/contracts";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Fork from "../operations/forkCommands.ts";
import { type AtomCommandScheduler, createEnvironmentCommand } from "./runtime.ts";

type WithReceipt<D> = <I, A, E, R>(
  execute: (input: I) => Effect.Effect<A, E, R>,
) => (
  input: I,
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
) => Effect.Effect<{ readonly value: A; readonly dispatched: D | undefined }, E, R>;

/** The thread commands only the fork has, queued with upstream's for the same thread. */
export function forkThreadCommands<R, E, D>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | SecureRandom.SecureRandom | R, E>,
  queue: {
    readonly scheduler: AtomCommandScheduler;
    readonly concurrency: {
      readonly mode: "serial";
      readonly key: (target: { environmentId: string; input: { threadId: string } }) => string;
    };
  },
  withShellReceipt: WithReceipt<D>,
) {
  return {
    setBot: createEnvironmentCommand(runtime, {
      label: "environment-data:commands:thread:set-bot",
      execute: withShellReceipt(Fork.setThreadBot),
      ...queue,
    }),
    editOwner: createEnvironmentCommand(runtime, {
      label: "environment-data:commands:thread:edit-owner",
      execute: withShellReceipt(Fork.editThreadOwner),
      ...queue,
    }),
    snoozeBotItem: createEnvironmentCommand(runtime, {
      label: "environment-data:commands:thread:snooze-bot-item",
      execute: Fork.snoozeThreadBotItem,
      ...queue,
    }),
    snoozeUserInput: createEnvironmentCommand(runtime, {
      label: "environment-data:commands:thread:snooze-user-input",
      execute: Fork.snoozeThreadUserInput,
      ...queue,
    }),
    actOnInbox: createEnvironmentCommand(runtime, {
      label: "environment-data:commands:thread:act-on-inbox",
      execute: Fork.actOnThreadInbox,
      ...queue,
    }),
  };
}
