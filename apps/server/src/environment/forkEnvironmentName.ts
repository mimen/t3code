import { EnvironmentName } from "@t3tools/contracts";
import { type ServerSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";

const isEnvironmentName = Schema.is(EnvironmentName);

// The settings writer drops unknown fields. Carry the old name over in that same write.
export function migrateForkEnvironmentName(
  settings: ServerSettings,
  legacy: unknown,
): ServerSettings {
  if (settings.environmentName !== "" || typeof legacy !== "string") return settings;
  const name = legacy.trim();
  return name && isEnvironmentName(name) ? { ...settings, environmentName: name } : settings;
}
