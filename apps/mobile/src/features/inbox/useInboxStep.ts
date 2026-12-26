import {
  forkInboxStopId,
  isForkInboxBriefing,
  type ForkInboxStop,
} from "@t3tools/client-runtime/state/fork-inbox-briefings";
import { useGT } from "gt-react-native";
import { Keyboard } from "react-native";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { useInboxNavigation } from "./useInboxNavigation";

/** Turns the page to a request or a report, by an arrow, a swipe or because one was closed. */
export function useInboxTurn() {
  const { openEntry, openReport } = useInboxNavigation();
  return (to: ForkInboxStop) => {
    Keyboard.dismiss();
    if (isForkInboxBriefing(to)) openReport(forkInboxStopId(to));
    else openEntry(forkInboxStopId(to));
  };
}

/** The arrows of a page, which follow the list: the requests, and then the reports. */
export function useInboxStep() {
  const gt = useGT();
  const turnTo = useInboxTurn();
  return (way: "previous" | "next", to: ForkInboxStop | undefined): AppBarAction => ({
    icon: way === "previous" ? "chevron.up" : "chevron.down",
    accessibilityLabel: way === "previous" ? gt`Previous item` : gt`Next item`,
    disabled: !to,
    separateBackground: false,
    onPress: () => to && turnTo(to),
  });
}
