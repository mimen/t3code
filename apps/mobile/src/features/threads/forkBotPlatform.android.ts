import { forkBotSymbol } from "@t3tools/client-runtime/state/fork-bots-section";
import { androidBotSymbol } from "@t3tools/client-runtime/state/fork-bots-phone";
import { isAppSymbolName } from "../../components/ui/AppSymbol.android";

export function botSymbol(icon: string | undefined) {
  const name = androidBotSymbol(forkBotSymbol(icon), isAppSymbolName);
  return isAppSymbolName(name) ? name : "robot";
}
