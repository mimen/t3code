import { forkBotSymbol } from "@t3tools/client-runtime/state/fork-bots-section";
import type { AppSymbolName } from "../../components/ui/AppSymbol";

export function botSymbol(icon: string | undefined): AppSymbolName {
  const symbol = forkBotSymbol(icon);
  return symbol ? { ios: symbol, android: "build" } : "robot";
}
