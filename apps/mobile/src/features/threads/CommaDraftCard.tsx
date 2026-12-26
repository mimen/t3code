// fork: comma-drafts. A draft the agent placed in Comma, edited and sent from the thread.
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  forkCommaDraftState,
  type ForkCommaDraftAction,
  type ForkCommaDraftPlatform,
} from "@t3tools/contracts/forkCommaDrafts";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { T, msg, useGT, useMessages } from "gt-react-native";
import { type ComponentRef, useEffect, useEffectEvent, useRef, useState } from "react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  commaDraftEdits,
  commaDraftBusy,
  commaDraftEdit,
  commaDraftAfterAction,
  commaDraftClosedLabel,
  commaDraftFailureLine,
  commaDraftFields,
  commaDraftMovedLine,
  forkBotDraftClarificationMessage,
  isForkCommaDraftSnoozed,
} from "@t3tools/client-runtime/state/fork-bots";
import { commaDraftErrorMessage } from "@t3tools/client-runtime/state/fork-inbox-actions";
import { forkPhoneNumber } from "@t3tools/client-runtime/state/fork-inbox-text";
import { cn } from "../../lib/cn";
import * as Dialog from "../../components/ui/Dialog";
import { refreshForkWaiting, useForkReply } from "../../state/fork-inbox";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentScope } from "../../state/session";
import { Linking, Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useCardTyping } from "../../state/fork-card-typing";
import { scopedThreadKey } from "../../lib/scopedEntities";

import { InboxTintedText } from "../inbox/InboxTint";
import { CommaConversation } from "./CommaConversation";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { useThreadListNow } from "./use-thread-list-now";

type CommaDraftItem = Extract<OrchestrationV2TurnItem, { readonly type: "comma_draft" }>;

export function CommaServiceIcon(props: {
  readonly platform: ForkCommaDraftPlatform;
  readonly size: number;
}) {
  switch (props.platform) {
    case "imessage":
      return (
        <Svg width={props.size} height={props.size} viewBox="0 0 24 24">
          <Path
            fill="#34C759"
            d="M5.285 0A5.273 5.273 0 0 0 0 5.285v13.43A5.273 5.273 0 0 0 5.285 24h13.43A5.273 5.273 0 0 0 24 18.715V5.285A5.273 5.273 0 0 0 18.715 0ZM12 4.154a8.809 7.337 0 0 1 8.809 7.338A8.809 7.337 0 0 1 12 18.828a8.809 7.337 0 0 1-2.492-.303A8.656 7.337 0 0 1 5.93 19.93a9.929 7.337 0 0 0 1.54-2.155 8.809 7.337 0 0 1-4.279-6.283A8.809 7.337 0 0 1 12 4.154"
          />
        </Svg>
      );
    case "gmail":
      return (
        <Svg width={props.size} height={props.size} viewBox="52 42 88 66">
          <Path fill="#4285F4" d="M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6" />
          <Path fill="#34A853" d="M120 108h14c3.32 0 6-2.69 6-6V59l-20 15" />
          <Path fill="#FBBC04" d="M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2" />
          <Path fill="#EA4335" d="M72 74V48l24 18 24-18v26L96 92" />
          <Path fill="#C5221F" d="M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2" />
        </Svg>
      );
    case "slack":
      return (
        <Svg width={props.size} height={props.size} viewBox="0 0 122.8 122.8">
          <Path
            fill="#E01E5A"
            d="M25.8 77.6c0 7.1-5.8 12.9-12.9 12.9S0 84.7 0 77.6s5.8-12.9 12.9-12.9h12.9v12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77.6z"
          />
          <Path
            fill="#36C5F0"
            d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"
          />
          <Path
            fill="#2EB67D"
            d="M97 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H97V45.2zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V12.9C64.7 5.8 70.5 0 77.6 0s12.9 5.8 12.9 12.9v32.3z"
          />
          <Path
            fill="#ECB22E"
            d="M77.6 97c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V97h12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77.6z"
          />
        </Svg>
      );
  }
}

/** The Inbox gives a draft a page, whose bar holds everything but the message and its Send. */
interface DraftPage {
  readonly onSend: (action: ForkCommaDraftAction) => void;
  /** What it said before its bot rewrote it. The new words are tinted until they are edited. */
  readonly before?: string | null;
  /** Its bot is rewriting it. */
  readonly held?: boolean;
}

export function CommaDraftCard(props: {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly page?: DraftPage;
}) {
  const { item } = props.projectedItem;
  if (item.type !== "comma_draft") return null;
  const local =
    props.projectedItem.visibility === "local" &&
    props.projectedItem.sourceThreadId === props.threadId &&
    item.threadId === props.threadId;
  return (
    <CommaDraft environmentId={props.environmentId} item={item} local={local} page={props.page} />
  );
}

function CommaDraft(props: {
  readonly local: boolean;
  readonly page: DraftPage | undefined;
  readonly environmentId: EnvironmentId;
  readonly item: CommaDraftItem;
}) {
  const { item } = props;
  const m = useMessages();
  const act = useAtomCommand(serverEnvironment.actOnCommaDraft, {
    label: "act on comma draft",
    reportFailure: false,
  });
  const permitted = useAtomValue(
    serverEnvironment.actOnCommaDraft.permissionAtom(props.environmentId),
  );
  const canAct = permitted && props.local;
  const canReply = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const reply = useForkReply(props.environmentId, item.threadId);
  const busyAtom = commaDraftBusy(props.environmentId, item);
  const edits = commaDraftEdits(props.environmentId, item);
  const busy = useAtomValue(busyAtom);
  const [error, setError] = useState<string | null>(null);
  const [editedInComma, setEditedInComma] = useState(false);
  const [viewing, setViewing] = useState(false);
  // Both surfaces can be mounted at once, so share the guard before dispatch.
  const run = async (action: ForkCommaDraftAction) => {
    if (!canAct || appAtomRegistry.get(busyAtom)) return;
    appAtomRegistry.set(busyAtom, true);
    setError(null);
    const result = await act({
      environmentId: props.environmentId,
      input: {
        threadId: item.threadId,
        turnItemId: item.id,
        expected: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
        action,
      },
    }).finally(() => {
      appAtomRegistry.set(busyAtom, false);
    });
    if (result._tag === "Success") {
      appAtomRegistry.update(edits, (edit) =>
        commaDraftAfterAction(item, action, result.value, edit),
      );
      refreshForkWaiting(props.environmentId);
      setEditedInComma(result.value.outcome === "changed" && result.value.moved === undefined);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    setError(
      commaDraftErrorMessage(squashAtomCommandFailure(result)) ??
        m(msg("Could not reach Comma. Try again.")),
    );
  };

  if (item.draftStatus !== "open") {
    const sent = item.draftStatus === "sent";
    const state = forkCommaDraftState(item);
    const unnamed = state === "unknown" || state === "replied" || state === "replaced";
    return (
      <View className="mb-3 gap-2 px-1">
        <View className="min-h-[44px] flex-row items-center gap-2">
          <CommaServiceIcon platform={item.platform} size={14} />
          <View className="flex-1">
            <Text className="font-sans text-sm text-foreground-muted" numberOfLines={2}>
              {commaDraftClosedLabel(item, m)}
            </Text>
            {unnamed ? (
              <Text className="font-sans text-xs text-foreground-muted" numberOfLines={1}>
                {item.recipientName}
              </Text>
            ) : null}
          </View>
          {state === "unknown" ? (
            <Pressable
              accessibilityRole="link"
              className="min-h-[44px] min-w-[44px] items-center justify-center"
              onPress={() => void Linking.openURL(item.url)}
            >
              <Text className="font-sans text-sm text-primary-text">
                <T>Check in Comma</T>
              </Text>
            </Pressable>
          ) : null}
          {sent ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-[44px] min-w-[44px] items-center justify-center"
              onPress={() => setViewing((open) => !open)}
            >
              <Text className="font-sans text-sm text-primary-text">
                {viewing ? <T>Hide</T> : <T>View</T>}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              className="min-h-[44px] min-w-[44px] items-center justify-center"
              disabled={busy || !canAct}
              onPress={() => void run({ type: "restore" })}
            >
              <Text className="font-sans text-sm text-primary-text">
                {state === "replied" ? <T>Reopen draft</T> : <T>Restore</T>}
              </Text>
            </Pressable>
          )}
        </View>
        {sent && viewing ? (
          <Text selectable className="pl-6 font-sans text-sm text-foreground-muted">
            {item.text}
          </Text>
        ) : null}
        {error !== null ? (
          <Text accessibilityRole="alert" className="font-sans text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <OpenDraft
      key={JSON.stringify([
        props.environmentId,
        item.threadId,
        item.id,
        item.draftId,
        item.draftUpdatedAt,
        item.conversationId,
      ])}
      environmentId={props.environmentId}
      page={props.page}
      edits={edits}
      item={item}
      busy={busy || props.page?.held === true}
      canAct={canAct}
      error={error}
      editedInComma={editedInComma}
      onAction={run}
      onClarify={
        canReply && props.local
          ? (value) => {
              if (!value.trim() || appAtomRegistry.get(busyAtom)) return;
              appAtomRegistry.set(busyAtom, true);
              setError(null);
              void reply(forkBotDraftClarificationMessage(item, value)).finally(() => {
                appAtomRegistry.set(busyAtom, false);
              });
            }
          : undefined
      }
    />
  );
}

function OpenDraft(props: {
  readonly page: DraftPage | undefined;
  readonly environmentId: EnvironmentId;
  readonly edits: ReturnType<typeof commaDraftEdits>;
  readonly item: CommaDraftItem;
  readonly busy: boolean;
  readonly canAct: boolean;
  readonly error: string | null;
  readonly editedInComma: boolean;
  readonly onAction: (action: ForkCommaDraftAction) => Promise<void>;
  readonly onClarify: ((value: string) => void) | undefined;
}) {
  const { item, page } = props;
  const recipient = /^[+\d(]|@/.test(item.recipientName)
    ? forkPhoneNumber(item.recipientName)
    : item.recipientName.trim().split(/\s+/)[0];
  const m = useMessages();
  const gt = useGT();
  const edit = useAtomValue(props.edits);
  const { text, subject } = commaDraftFields(item, props.canAct ? edit : null);
  const latest = () => commaDraftFields(item, appAtomRegistry.get(props.edits));
  const update = (change: { text: string } | { subject: string }) => {
    if (!props.canAct) return;
    appAtomRegistry.update(props.edits, (edit) => commaDraftEdit(item, change, edit));
  };
  const disabled = props.busy || !props.canAct;
  const sent = useRef(false);
  const keepEdit = useEffectEvent(() => {
    const body = latest().text;
    if (page && !sent.current && props.canAct && body !== item.text && body.trim().length > 0)
      void props.onAction({ type: "save", text: body });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving a page without sending saves the edited text to Comma, as leaving the field does in a thread
  useEffect(() => () => keepEdit(), []);
  const [snoozing, setSnoozing] = useState(false);
  const before = page?.before ?? null;
  const [marked, setMarked] = useState(before !== null);
  const sendRef = useRef<ComponentRef<typeof View>>(null);
  const typing = useCardTyping(
    scopedThreadKey(props.environmentId, item.threadId),
    item.id,
    sendRef,
  );
  const now = Date.parse(useThreadListNow([{ snoozedUntil: item.forkSnoozedUntil ?? null }]));
  const snoozed = isForkCommaDraftSnoozed(item, now);
  const failure = commaDraftFailureLine(item, m);
  const moved = commaDraftMovedLine(item.moved, m);

  return (
    <View
      className={cn(
        "gap-3 rounded-[20px] border border-border p-4",
        page ? "bg-card" : "mb-3 bg-card-alt",
      )}
    >
      <View className="flex-row items-center gap-3">
        <CommaServiceIcon platform={item.platform} size={28} />
        <View className="flex-1">
          <Text className="font-t3-medium text-base text-foreground">{item.recipientName}</Text>
          {item.recipientAddress !== "" && item.recipientAddress !== item.recipientName ? (
            <Text className="font-sans text-xs text-foreground-muted">
              {forkPhoneNumber(item.recipientAddress)}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="link"
          className="min-h-[44px] min-w-[44px] items-center justify-center"
          onPress={() => void Linking.openURL(item.url)}
        >
          <Text className="font-sans text-sm text-primary-text">
            <T>Open in Comma</T>
          </Text>
        </Pressable>
      </View>
      {/* Comma shows a conversation beside a draft, and a failed send already took this one. */}
      {props.canAct && failure === null ? (
        <CommaConversation environmentId={props.environmentId} item={item} />
      ) : null}
      {item.subject !== undefined ? (
        <TextInput
          accessibilityLabel={gt`Subject`}
          value={subject}
          onChangeText={(subject) => update({ subject })}
          editable={!disabled}
          onFocus={typing.start}
          onBlur={typing.stop}
        />
      ) : null}
      {before !== null && marked && text === item.text ? (
        // A native text box has no marks, so the words are only read until they are touched.
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={m(msg`Message to ${{ name: item.recipientName }}`)}
          accessibilityHint={gt`Edits the message`}
          disabled={disabled}
          className="min-h-24 rounded-2xl border border-input-border bg-input px-3.5 py-3"
          onPress={() => setMarked(false)}
        >
          <InboxTintedText before={before} text={text} className="text-base" />
        </Pressable>
      ) : (
        <TextInput
          autoFocus={before !== null && !marked}
          accessibilityLabel={m(msg`Message to ${{ name: item.recipientName }}`)}
          value={text}
          onChangeText={(text) => update({ text })}
          editable={!disabled}
          multiline
          className="min-h-24"
          onFocus={typing.start}
          onContentSizeChange={typing.reveal}
          onBlur={() => {
            typing.stop();
            // On a page Send can follow at once, and a save would make it one for an older version.
            if (disabled || page) return;
            const body = latest().text;
            if (body !== item.text && body.trim().length > 0) {
              void props.onAction({ type: "save", text: body });
            }
          }}
        />
      )}
      {item.attachments.length > 0 ? (
        <Text className="font-sans text-xs text-foreground-muted">
          {item.attachments.join(", ")}
        </Text>
      ) : null}
      {failure !== null ? (
        <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-danger-foreground">
          {failure}
        </Text>
      ) : null}
      {moved !== null ? (
        <Text accessibilityLiveRegion="polite" className="font-sans text-xs text-foreground-muted">
          {moved}
        </Text>
      ) : null}
      {props.error !== null ? (
        <Text accessibilityRole="alert" className="font-sans text-sm text-danger-foreground">
          {props.error}
        </Text>
      ) : props.editedInComma ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>Edited in Comma</T>
        </Text>
      ) : null}
      <View ref={sendRef} collapsable={false}>
        <Button
          label={
            failure !== null
              ? gt`Try again`
              : recipient
                ? gt`Send to ${{ name: recipient }}`
                : gt`Send`
          }
          tone="primary"
          fullWidth
          disabled={disabled || text.trim().length === 0}
          onPress={() => {
            const action: ForkCommaDraftAction = {
              type: "send",
              text,
              seenMovedAt: item.moved?.at ?? null,
              ...(item.subject !== undefined && subject !== item.subject ? { subject } : {}),
            };
            if (page) {
              sent.current = true;
              page.onSend(action);
            } else void props.onAction(action);
          }}
        />
      </View>
      {page ? null : (
        <>
          {props.onClarify && (
            <Button
              label={gt`Reply to agent`}
              disabled={props.busy}
              fullWidth
              onPress={() =>
                Dialog.prompt({
                  title: gt`Reply to agent`,
                  message: item.recipientName || item.recipientAddress,
                  initialValue: "",
                  confirmText: gt`Reply to agent`,
                  onConfirm: (value) => props.onClarify?.(value),
                })
              }
            />
          )}
          <Button
            label={snoozed ? gt`Wake now` : gt`Snooze`}
            tone="secondary"
            fullWidth
            disabled={disabled}
            onPress={() => {
              if (snoozed) void props.onAction({ type: "snooze", snoozedUntil: null });
              else setSnoozing(true);
            }}
          />
          {snoozing && !disabled && (
            <CustomSnoozeSheet
              onClose={() => setSnoozing(false)}
              onSnooze={(snoozedUntil) => void props.onAction({ type: "snooze", snoozedUntil })}
            />
          )}
          <Button
            label={gt`Discard`}
            tone="secondary"
            fullWidth
            disabled={disabled}
            onPress={() => void props.onAction({ type: "discard" })}
          />
        </>
      )}
    </View>
  );
}
