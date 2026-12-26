import type { OrchestrationV2MessageSender } from "@t3tools/contracts/forkMessageSender";

const toSingleLine = (value: string) => value.replaceAll(/\s+/g, " ").trim();

/**
 * Prefixes a user message with the device it was sent from. The agent runs on the server's
 * machine, so browsers, permission prompts, and localhost links may not reach the user.
 * Slash commands pass through untouched because adapters parse them from the text.
 */
export function withUserDevice(text: string, sender: OrchestrationV2MessageSender | undefined) {
  if (sender === undefined || text.trimStart().startsWith("/")) return text;
  const label = toSingleLine(sender.label ?? "");
  const device = [sender.os, sender.deviceType === "unknown" ? undefined : sender.deviceType]
    .map((part) => toSingleLine(part ?? ""))
    .filter((part) => part !== "")
    .join(" ");
  const details = [device, sender.surface ?? ""].filter((part) => part !== "").join(", ");
  const source = label
    ? `"${label}"${details ? ` (${details})` : ""}`
    : details
      ? `a device (${details})`
      : "an unknown device";
  const machine = sender.sameMachine
    ? "on this machine"
    : `on another machine (${toSingleLine(sender.hostName ?? "") || "unknown host"})`;
  return `<user_device>The user sent this message from ${source} ${machine}.</user_device>\n\n${text}`;
}
