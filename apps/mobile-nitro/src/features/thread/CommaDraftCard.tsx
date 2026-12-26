// fork: comma-drafts. apps/mobile's CommaDraftCard: a draft the agent placed in Comma.
import {
  commaDraftAfterAction,
  commaDraftBusy,
  commaDraftClosedLabel,
  commaDraftEdit,
  commaDraftEdits,
  commaDraftFailureLine,
  commaDraftFields,
  commaDraftMovedLine,
  forkBotDraftClarificationMessage,
  isForkCommaDraftSnoozed,
} from "@t3tools/client-runtime/state/fork-bots";
import { commaDraftErrorMessage } from "@t3tools/client-runtime/state/fork-inbox-actions";
import { forkPhoneNumber } from "@t3tools/client-runtime/state/fork-inbox-text";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  forkCommaDraftState,
  type ForkCommaDraftAction,
  type ForkCommaDraftPlatform,
} from "@t3tools/contracts/forkCommaDrafts";
import { refreshInbox, sendInboxMessage } from "../../state/forkInbox.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { prompt } from "../../ui/uikit.ts";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { msg } from "gt-i18n";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Image, Text, TextInput, type TextInputRef, View } from "nitro-ui-renderer";
import type { ImageLoader } from "nitro-ui-renderer/hybrids";

import { useMessages } from "../../i18n/messages.ts";
import { openUrl } from "../../platform/native.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { useThreadListNow } from "../../state/threadList.ts";
import { chooseCustomSnooze } from "../home/threadListActions.ts";
import { Button } from "../../ui/Button.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import gmail from "./commaIcons/gmail.svg";
import imessage from "./commaIcons/imessage.svg";
import slack from "./commaIcons/slack.svg";
import { Card, RequestError, RequestNote } from "./RequestCards.tsx";

import { CommaConversation } from "./CommaConversation.tsx";

type CommaDraftItem = Extract<OrchestrationV2TurnItem, { readonly type: "comma_draft" }>;

const SERVICE_ICON: Record<ForkCommaDraftPlatform, ImageLoader> = { imessage, gmail, slack };
const SAVE_AFTER_TYPING_MS = 1500;

export function ServiceIcon(props: {
  readonly platform: ForkCommaDraftPlatform;
  readonly size: number;
}) {
  return (
    <Image
      image={SERVICE_ICON[props.platform]}
      resizeMode="contain"
      layout={{ width: props.size, height: props.size }}
    />
  );
}

/** The Inbox gives a draft a page, whose bar holds everything but the message and its Send. */
interface DraftPage {
  readonly onSend: (action: ForkCommaDraftAction) => void;
  /** Its bot is rewriting it. */
  readonly held?: boolean;
}

export function CommaDraftCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly page?: DraftPage;
}) {
  const { item } = props.projectedItem;
  if (item.type !== "comma_draft") return null;
  if (
    props.projectedItem.visibility !== "local" ||
    props.projectedItem.sourceThreadId !== item.threadId
  )
    return <RequestNote>{item.recipientName + " · " + item.text}</RequestNote>;
  return <CommaDraft environmentId={props.environmentId} item={item} page={props.page} />;
}

type CardAction = ForkCommaDraftAction | { readonly type: "reply"; readonly text: string };

function CommaDraft(props: {
  readonly page: DraftPage | undefined;
  readonly environmentId: EnvironmentId;
  readonly item: CommaDraftItem;
}) {
  const { item } = props;
  const theme = useTheme();
  const m = useMessages();
  const canAct = useAtomValue(
    serverEnvironment.actOnCommaDraft.permissionAtom(props.environmentId),
  );
  const canReply = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const busyAtom = commaDraftBusy(props.environmentId, item);
  const edits = commaDraftEdits(props.environmentId, item);
  const busy = useAtomValue(busyAtom);
  const [error, setError] = useState<string | null>(null);
  const [editedInComma, setEditedInComma] = useState(false);
  const [viewing, setViewing] = useState(false);

  const run = async (action: CardAction) => {
    if (appAtomRegistry.get(busyAtom) || !(action.type === "reply" ? canReply : canAct)) return;
    appAtomRegistry.set(busyAtom, true);
    setError(null);
    try {
      if (action.type === "reply") {
        const ref = { environmentId: props.environmentId, threadId: item.threadId };
        const isCurrent = () =>
          appAtomRegistry
            .get(environmentThreadDetails.timelineVisibleTurnItemsAtom(ref))
            .some(
              (row) =>
                row.visibility === "local" &&
                row.sourceThreadId === item.threadId &&
                row.item.id === item.id &&
                row.item.type === "comma_draft" &&
                row.item.draftStatus === "open" &&
                row.item.draftId === item.draftId &&
                row.item.draftUpdatedAt === item.draftUpdatedAt,
            );
        if (
          !isCurrent() ||
          !(await sendInboxMessage(ref, forkBotDraftClarificationMessage(item, action.text)))
        ) {
          setError(m(msg("Could not send the answer")));
        }
        return;
      }
      const result = await runAtomCommand(
        appAtomRegistry,
        serverEnvironment.actOnCommaDraft,
        {
          environmentId: props.environmentId,
          input: {
            threadId: item.threadId,
            turnItemId: item.id,
            expected: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
            action,
          },
        },
        { reportFailure: false },
      );
      if (result._tag === "Success") {
        appAtomRegistry.update(edits, (edit) =>
          commaDraftAfterAction(item, action, result.value, edit),
        );
        refreshInbox(props.environmentId);
        setEditedInComma(result.value.outcome === "changed" && result.value.moved === undefined);
        return;
      }
      if (isAtomCommandInterrupted(result)) return;
      setError(
        commaDraftErrorMessage(squashAtomCommandFailure(result)) ??
          m(msg("Could not reach Comma. Try again.")),
      );
    } finally {
      appAtomRegistry.set(busyAtom, false);
    }
  };

  if (item.draftStatus !== "open") {
    const sent = item.draftStatus === "sent";
    const state = forkCommaDraftState(item);
    const unnamed = state === "unknown" || state === "replied" || state === "replaced";
    const actionTarget = {
      minHeight: 44,
      minWidth: 44,
      justifyContent: "center",
      alignItems: "center",
    } as const;
    return (
      <View layout={{ gap: 8 }}>
        <View
          layout={{
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingLeft: 4,
            paddingRight: 4,
          }}
        >
          <ServiceIcon platform={item.platform} size={14} />
          <View layout={{ flex: 1 }}>
            <Text fontSize={14} color={theme.muted} numberOfLines={2}>
              {commaDraftClosedLabel(item, m)}
            </Text>
            {unnamed ? (
              <Text fontSize={12} color={theme.muted} numberOfLines={1}>
                {item.recipientName}
              </Text>
            ) : null}
          </View>
          {state === "unknown" ? (
            <Pressable layout={actionTarget} onPress={() => openUrl(item.url)}>
              <Text fontSize={14} color={theme.primary}>
                {m(msg("Check in Comma"))}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            layout={actionTarget}
            onPress={() => {
              if (sent) setViewing((open) => !open);
              else if (!busy && canAct) void run({ type: "restore" });
            }}
          >
            <Text fontSize={14} color={theme.primary}>
              {sent
                ? viewing
                  ? m(msg("Hide"))
                  : m(msg("View"))
                : state === "replied"
                  ? m(msg("Reopen draft"))
                  : m(msg("Restore"))}
            </Text>
          </Pressable>
        </View>
        {sent && viewing ? (
          <Text fontSize={14} lineHeight={20} color={theme.muted} layout={{ paddingLeft: 26 }}>
            {item.text}
          </Text>
        ) : null}
        <RequestError message={error} />
      </View>
    );
  }

  return (
    <OpenDraft
      // A new draft text from Comma or another device starts the editor over from it.
      key={JSON.stringify([
        props.environmentId,
        item.threadId,
        item.id,
        item.draftId,
        item.draftUpdatedAt,
        item.recipientAddress,
        item.conversationId,
      ])}
      item={item}
      page={props.page}
      environmentId={props.environmentId}
      edits={edits}
      canAct={canAct}
      busy={busy || props.page?.held === true}
      error={error}
      editedInComma={editedInComma}
      canReply={canReply}
      onAction={run}
    />
  );
}

function OpenDraft(props: {
  readonly page: DraftPage | undefined;
  readonly environmentId: EnvironmentId;
  readonly item: CommaDraftItem;
  readonly edits: ReturnType<typeof commaDraftEdits>;
  readonly canAct: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly editedInComma: boolean;
  readonly canReply: boolean;
  readonly onAction: (action: CardAction) => Promise<void>;
}) {
  const { item, page } = props;
  const recipient = /^[+\d(]|@/.test(item.recipientName)
    ? forkPhoneNumber(item.recipientName)
    : item.recipientName.trim().split(/\s+/)[0];
  const theme = useTheme();
  const m = useMessages();
  const disabled = props.busy || !props.canAct;
  const now = Date.parse(useThreadListNow([{ snoozedUntil: item.forkSnoozedUntil ?? null }]));
  const snoozed = isForkCommaDraftSnoozed(item, now);
  const failure = commaDraftFailureLine(item, m);
  const moved = commaDraftMovedLine(item.moved, m);
  const edit = useAtomValue(props.edits);
  const { text, subject } = commaDraftFields(item, props.canAct ? edit : null);
  const bodyInput = useRef<TextInputRef>(null);
  const subjectInput = useRef<TextInputRef>(null);
  // Nitro reads defaultValue only on mount. Another visible copy of the same draft can edit it.
  useLayoutEffect(() => {
    bodyInput.current?.setText(text);
    subjectInput.current?.setText(subject);
  }, [text, subject]);
  const latest = () => commaDraftFields(item, appAtomRegistry.get(props.edits));
  const changeFields = (patch: { text: string } | { subject: string }) => {
    if (disabled) return;
    appAtomRegistry.update(props.edits, (edit) => commaDraftEdit(item, patch, edit));
  };
  // This renderer has no blur event, so an edit saves to Comma once typing pauses.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    if (disabled) return;
    return () => {
      if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    };
  }, [disabled]);
  const editable = (edit: { proposedText: string; text: string }) =>
    disabled ? edit.text : edit.proposedText;

  const sent = useRef(false);
  const keepEdit = useEffectEvent(() => {
    const body = latest().text;
    if (page && !sent.current && props.canAct && body !== item.text && body.trim().length > 0)
      void props.onAction({ type: "save", text: body });
  });
  useEffect(() => () => keepEdit(), []);

  const scheduleSave = (next: string) => {
    // On a page Send can follow at once, and a save would make it one for an older version.
    if (page) return;
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      if (next !== item.text && next.trim().length > 0 && latest().text === next) {
        void props.onAction({ type: "save", text: next });
      }
    }, SAVE_AFTER_TYPING_MS);
  };
  const send = () => {
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    const current = latest();
    if (
      disabled ||
      bodyInput.current?.markedTextRange ||
      subjectInput.current?.markedTextRange ||
      current.text !== text ||
      current.subject !== subject
    )
      return;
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
  };
  const clarify = async () => {
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    const reply = await prompt({
      title: m(msg("Reply to agent")),
      initialValue: "",
      confirmText: m(msg("Reply to agent")),
    });
    if (reply?.trim()) await props.onAction({ type: "reply", text: reply });
    if (!disabled && text !== item.text && latest().text === text) scheduleSave(text);
  };
  const fieldStyle = {
    background: theme.inputBackground,
    cornerRadius: 16,
    borderColor: theme.inputBorder,
  };

  return (
    <Card>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <ServiceIcon platform={item.platform} size={28} />
        <View layout={{ flex: 1, gap: 2 }}>
          <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
            {item.recipientName}
          </Text>
          {item.recipientAddress !== "" && item.recipientAddress !== item.recipientName ? (
            <Text fontSize={12} color={theme.muted}>
              {forkPhoneNumber(item.recipientAddress)}
            </Text>
          ) : null}
        </View>
        <Pressable
          layout={{ minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" }}
          onPress={() => openUrl(item.url)}
        >
          <Text fontSize={14} color={theme.primary}>
            {m(msg("Open in Comma"))}
          </Text>
        </Pressable>
      </View>
      {/* Comma shows a conversation beside a draft, and a failed send already took this one. */}
      {props.canAct && failure === null ? (
        <CommaConversation environmentId={props.environmentId} item={item} />
      ) : null}
      {item.subject !== undefined ? (
        <TextInput
          placeholder={m(msg("Subject"))}
          ref={subjectInput}
          defaultValue={subject}
          onTextChanged={(change) => changeFields({ subject: change.text })}
          onBeforeTextChange={editable}
          layout={{ height: 48, paddingLeft: 14, paddingRight: 14, borderWidth: 1 }}
          style={fieldStyle}
        />
      ) : null}
      <TextInput
        ref={bodyInput}
        defaultValue={text}
        multiline
        onTextChanged={(change) => {
          if (disabled) return;
          changeFields({ text: change.text });
          if (change.markedTextRange) {
            if (saveTimer.current !== null) clearTimeout(saveTimer.current);
          } else scheduleSave(change.text);
        }}
        onBeforeTextChange={editable}
        layout={{ minHeight: 96, padding: 14, borderWidth: 1 }}
        style={fieldStyle}
      />
      {item.attachments.length > 0 ? (
        <RequestNote>{item.attachments.join(", ")}</RequestNote>
      ) : null}
      <RequestError message={failure} />
      {moved !== null ? <RequestNote>{moved}</RequestNote> : null}
      {props.error !== null ? (
        <RequestError message={props.error} />
      ) : props.editedInComma ? (
        <RequestNote>{m(msg("Edited in Comma"))}</RequestNote>
      ) : null}
      <Button
        label={
          failure !== null
            ? m(msg("Try again"))
            : recipient
              ? m(msg`Send to ${{ name: recipient }}`)
              : m(msg("Send"))
        }
        tone="primary"
        fullWidth
        disabled={disabled || text.trim().length === 0}
        onPress={send}
      />
      {page ? null : (
        <>
          {props.canReply && (
            <Button
              label={m(msg("Reply to agent"))}
              fullWidth
              disabled={props.busy}
              onPress={() => void clarify()}
            />
          )}
          <Button
            label={
              snoozed ? m(msg("Wake now")) : m(msg({ context: "verb, confirm button" })`Snooze`)
            }
            tone="secondary"
            fullWidth
            disabled={disabled}
            onPress={() => {
              if (saveTimer.current !== null) clearTimeout(saveTimer.current);
              if (snoozed) {
                void props.onAction({ type: "snooze", snoozedUntil: null });
                return;
              }
              void chooseCustomSnooze().then((snoozedUntil) => {
                if (snoozedUntil) void props.onAction({ type: "snooze", snoozedUntil });
              });
            }}
          />
          <Button
            label={m(msg("Discard"))}
            tone="secondary"
            fullWidth
            disabled={disabled}
            onPress={() => {
              if (saveTimer.current !== null) clearTimeout(saveTimer.current);
              void props.onAction({ type: "discard" });
            }}
          />
        </>
      )}
    </Card>
  );
}
