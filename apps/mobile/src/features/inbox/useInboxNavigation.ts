import { StackActions, useNavigation } from "@react-navigation/native";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import { MessageId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { requestThreadMessageJump } from "../threads/threadMessageJump";

type Place = Pick<ForkInboxEntry, "environmentId" | "threadId" | "key" | "type"> & {
  readonly reported?: true | undefined;
  readonly startedThreadId?: ForkInboxEntry["startedThreadId"];
};

export function useInboxNavigation() {
  const navigation = useNavigation();
  const openThread = ({ environmentId, threadId }: ScopedThreadRef) =>
    navigation.dispatch(StackActions.push("Thread", { environmentId, threadId }));
  return {
    navigation,
    openThread,
    /** Updates the page when one is open already, so a list beside it does not stack pages. */
    openEntry: (item: string) => navigation.navigate("ForkInboxItem", { item }),
    /** An unread report, by its id. */
    openReport: (report: string) =>
      navigation.navigate("ForkInboxItem", { item: report, report: true }),
    /** The past reports of a bot, or one of them. */
    openPastReports: (
      {
        environmentId,
        threadId,
        botId,
      }: Pick<ForkInboxEntry, "environmentId" | "threadId" | "botId">,
      report?: string,
    ) =>
      navigation.dispatch(
        StackActions.push("ForkInboxPastReports", {
          environmentId,
          threadId,
          botId,
          ...(report === undefined ? {} : { report }),
        }),
      ),
    /** From a question to its report, on top of it, so the way back leads to the question. */
    openReportOver: (report: string) =>
      navigation.dispatch(StackActions.push("ForkInboxItem", { item: report, report: true })),
    /** From a report to a question that is answered on its own page, with the report under it. */
    openEntryOver: (item: string) =>
      navigation.dispatch(StackActions.push("ForkInboxItem", { item, over: true })),
    openUpdates: (only: string | null, act?: "reply") =>
      navigation.navigate("ForkInboxUpdates", {
        ...(only === null ? {} : { only }),
        ...(act ? { act } : {}),
      }),
    /** Opens the bot's thread where this was asked, or at `itemId`, what the bot did about it. */
    showInChat(entry: Place, itemId?: string) {
      const { environmentId } = entry;
      if (entry.startedThreadId && itemId === undefined)
        return openThread({ environmentId, threadId: entry.startedThreadId });
      // A reported item was never a message. Its thread opens where the bot last spoke.
      if (!entry.reported && entry.type !== "wait")
        requestThreadMessageJump(
          scopedThreadKey(environmentId, entry.threadId),
          MessageId.make(itemId ?? (entry.type === "question" ? `item:${entry.key}` : entry.key)),
        );
      openThread({ environmentId, threadId: entry.threadId });
    },
  };
}
