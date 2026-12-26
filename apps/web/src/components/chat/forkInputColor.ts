import { useGT } from "gt-react";
import { resolveThreadStatusPresentation } from "../sidebar/SidebarThreadRow";

/** The color the thread list gives a thread that waits on an answer. */
export function useForkInputColor() {
  return (
    resolveThreadStatusPresentation(useGT(), {
      status: "input",
      goal: false,
      woke: false,
      unread: false,
    })?.className ?? ""
  );
}
