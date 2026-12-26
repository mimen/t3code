import { useAtomValue } from "@effect/atom-react";
import type {
  ForkInboxPreparedReply,
  ForkInboxSubject,
} from "@t3tools/client-runtime/state/fork-inbox-actions";
import { forkInboxVersionId } from "@t3tools/client-runtime/state/fork-inbox-list";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { forkInboxReply } from "@t3tools/contracts/forkBots";
import { useGT } from "gt-react-native";
import { type ReactNode, type RefObject, useRef } from "react";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironmentServerConfig, useThreadShell } from "../../state/entities";
import { inboxActions, inboxMessageDraftKey, inboxSession } from "../../state/fork-inbox-list";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import {
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { useReplyFiles } from "../threads/ForkReplyComposer";
import { ThreadComposer } from "../threads/ThreadComposer";
import { uploadedFiles } from "./useInboxAnswer";

const nothing = () => {};
export type InboxEditorRef = RefObject<ComposerEditorHandle | null>;

/** The thread's own composer, writing to a bot about one entry. */
export function InboxReplyBox(props: {
  readonly thread: EnvironmentThreadShell;
  readonly bot: string;
  readonly draftKey: string;
  readonly ready: boolean;
  readonly disabled: boolean;
  readonly onSend: () => void;
  /** Stops the bot, while it works on this and there is nothing to send. */
  readonly onStop?: (() => void) | undefined;
  readonly onHeightChange: (height: number) => void;
  readonly onFocusChange?: ((focused: boolean) => void) | undefined;
  /** For a page that moves the focus itself. */
  readonly editorRef?: InboxEditorRef | undefined;
  /** What the reply is to, where the page has more than one thing to reply to. */
  readonly target?: ReactNode;
}) {
  const gt = useGT();
  const { thread, draftKey } = props;
  const ownEditor = useRef<ComposerEditorHandle | null>(null);
  const editor = props.editorRef ?? ownEditor;
  const { presentation } = useEnvironmentPresentation(thread.environmentId);
  const serverConfig = useEnvironmentServerConfig(thread.environmentId);
  const files = useReplyFiles(draftKey, serverConfig);
  return (
    <ThreadComposer
      editorRef={editor}
      canOperateThread={!props.disabled}
      placeholder={gt`Reply to ${{ bot: props.bot }}`}
      promptSuggestion={null}
      bottomInset={useComposerBottomInset()}
      connectionState={presentation?.connection.phase ?? "offline"}
      environmentLabel={presentation?.entry.target.label ?? null}
      selectedThread={thread}
      hasCompactableConversation={false}
      compactBeforeSend={null}
      offersSideChat={false}
      serverConfig={serverConfig}
      queueCount={0}
      activeThreadBusy={props.onStop !== undefined}
      redirectsApproval={false}
      canStopThread={props.onStop !== undefined}
      environmentId={thread.environmentId}
      projectCwd={thread.worktreePath}
      sendBlockedReason={props.disabled ? gt`This connection cannot submit answers.` : null}
      draftKey={draftKey}
      followUpBehavior="queue"
      canSteerActiveTurn={false}
      hidden={false}
      onChangeDraftMessage={(text) => setComposerDraftText(draftKey, text)}
      onPickDraftMedia={(source) => files.pick(source)}
      onPickDraftFiles={() => files.pick("files")}
      onNativePasteImages={files.pasteImages}
      onNativePasteText={files.pasteText}
      onRemoveDraftImage={(id) => removeComposerDraftAttachment(draftKey, id)}
      onStopThread={props.onStop ?? nothing}
      onResumeQueue={null}
      onSendMessage={async () => null}
      onShowUsageLimits={nothing}
      canSwitchProvider={false}
      onHeightChange={props.onHeightChange}
      {...(props.onFocusChange ? { onEditorFocusChange: props.onFocusChange } : {})}
      forkReply={{
        settingsDraftKey: undefined,
        hidesModel: true,
        ready: props.ready,
        bar: props.target ?? null,
        send: async () => {
          // `Keyboard.dismiss` does not reach the native editor.
          editor.current?.blur();
          props.onSend();
        },
      }}
    />
  );
}

/** The reply box where the entry is not itself a question: it writes to the bot about it. */
export function InboxMessageReply(props: {
  readonly entry: ForkInboxSubject;
  readonly bot: string;
  readonly onSent?: () => void;
  /** How the message names what it is about. */
  readonly write?: (reply: string) => string;
  /** Keeps the item open and goes back and forth about it, where the server can. */
  readonly talk?:
    | {
        readonly onStop?: (() => void) | undefined;
        readonly say: (
          draftKey: string,
          words: string,
          attachments: ForkInboxPreparedReply["attachments"],
        ) => void;
      }
    | undefined;
  readonly draftKey?: string;
  readonly onHeight: (height: number) => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly editorRef?: InboxEditorRef;
}) {
  const { entry, talk } = props;
  const gt = useGT();
  const thread = useThreadShell(entry);
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const draftKey = props.draftKey ?? inboxMessageDraftKey(forkInboxVersionId(entry));
  const draft = useComposerDraft(draftKey);
  // The words stay in the box until they leave, where the page stays open. Once is enough.
  const sending = useAtomValue(inboxSession.stateAtom, (state) =>
    state.pending.some(
      ({ kind, closes }) => kind === "reply" && closes.includes(forkInboxVersionId(entry)),
    ),
  );
  if (!thread) return null;
  return (
    <InboxReplyBox
      thread={thread}
      bot={props.bot}
      draftKey={draftKey}
      ready={!sending && (draft.text.trim() !== "" || draft.attachments.length > 0)}
      disabled={!canOperate}
      onStop={talk?.onStop}
      onHeightChange={props.onHeight}
      onFocusChange={props.onFocusChange}
      editorRef={props.editorRef}
      onSend={() => {
        const attachments = uploadedFiles(draftKey, entry.environmentId);
        if (attachments === null)
          return Dialog.alert(
            gt`Attachments are not ready`,
            gt`Wait for uploads to finish, or retry failed uploads.`,
          );
        if (talk) {
          talk.say(draftKey, draft.text, attachments);
          props.onSent?.();
          return;
        }
        const text = props.write
          ? props.write(draft.text)
          : forkInboxReply(entry.title, draft.text);
        inboxActions.reply(entry, { text, attachments });
        props.onSent?.();
      }}
    />
  );
}
