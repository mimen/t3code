import {
  forkInboxLabel,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { nextPastedTextFileName } from "@t3tools/client-runtime/text-paste";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useLayoutEffect, type ComponentProps, type ReactNode } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import {
  type ComposerMediaSource,
  convertPastedImagesToAttachments,
  createPastedTextComposerAttachment,
} from "../../lib/composerImages";
import { loadResizeImageAttachments } from "../../state/preferences";
import { questionReplies } from "../../state/fork-question-replies";
import {
  pickQuestionAttachments,
  startQuestionImagePreparation,
} from "../../state/question-attachment-preparation";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
} from "../../state/use-composer-drafts";
import { type ForkQuestions, useForkQuestionAnswer } from "../../state/use-fork-questions";
import { useThreadListActions } from "../home/useThreadListActions";
import { ThreadComposer, type ThreadComposerProps } from "./ThreadComposer";
import { threadTakesListActions } from "@t3tools/client-runtime/state/thread-list";

type Props = ThreadComposerProps & {
  readonly questions: ForkQuestions | undefined;
  /** A command about the thread, such as `/settle`, can run now. */
  readonly canRunThreadCommand: boolean;
};

/** The thread's composer. While a question is attached, what it holds is the answer to it. */
export function ForkReplyComposer({ questions, canRunThreadCommand, ...props }: Props) {
  const gt = useGT();
  const { settleThread } = useThreadListActions();
  const settles = canRunThreadCommand && threadTakesListActions(props.selectedThread);
  const attached = questions?.draftKey ? questions.attached : null;
  const answer = useForkQuestionAnswer(questions ?? null, attached);
  const files = useReplyFiles(questions?.draftKey ?? null, props.serverConfig);
  const { editorRef } = props;
  const setComposer = questions?.setComposer;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets a card in the conversation focus the native editor
  useLayoutEffect(() => {
    setComposer?.({ focus: () => editorRef?.current?.focus() });
    return () => setComposer?.(null);
  }, [setComposer, editorRef]);
  if (!questions?.ref || !questions.draftKey || !attached) {
    const ref = questions?.ref;
    return (
      <ThreadComposer
        {...props}
        onSettleThread={settles ? () => void settleThread(props.selectedThread) : undefined}
        onChangeDraftMessage={(text) => {
          if (ref) questionReplies.noteMessageTyping(ref, true);
          props.onChangeDraftMessage(text);
        }}
        onSendMessage={async (...args) => {
          const sent = await props.onSendMessage(...args);
          if (ref && sent !== null) questionReplies.noteMessageTyping(ref, false);
          return sent;
        }}
      />
    );
  }
  const { draftKey, conflict } = questions;
  const sending = questions.sending.has(attached.requestId);
  const task = attached.questions[0]!.forkTask;
  const hasReply = !!answer.draft?.customAnswer?.trim() || !!answer.draft?.attachmentCount;
  return (
    <ThreadComposer
      {...props}
      draftKey={draftKey}
      placeholder={gt`Type your reply`}
      promptSuggestion={null}
      compactBeforeSend={null}
      onFreshSession={undefined}
      onForkLatest={undefined}
      onSettleThread={undefined}
      offersSideChat={false}
      hasCompactableConversation={false}
      queueCount={0}
      activeThreadBusy={false}
      redirectsApproval={false}
      canStopThread={false}
      onResumeQueue={null}
      sendBlockedReason={
        conflict
          ? gt`This question changed or closed`
          : sending
            ? gt`Submitting...`
            : !questions.canOperate
              ? gt`This connection cannot submit answers.`
              : null
      }
      onChangeDraftMessage={(text) => {
        setComposerDraftText(draftKey, text);
        questions.onReplyChange();
      }}
      onPickDraftMedia={(source) => files.pick(source)}
      onPickDraftFiles={() => files.pick("files")}
      onNativePasteImages={files.pasteImages}
      onNativePasteText={files.pasteText}
      onRemoveDraftImage={(id) => removeComposerDraftAttachment(draftKey, id)}
      forkReply={{
        settingsDraftKey: props.draftKey,
        ready: task ? hasReply : answer.ready,
        bar: <ReplyBar questions={questions} attached={attached} />,
        send: async () => {
          // An answer needs no thread run to follow, so the conversation comes back into view.
          if (await answer.submit(task ? false : undefined)) Keyboard.dismiss();
        },
      }}
    />
  );
}

function BarControl(props: {
  readonly icon: "chevron.left" | "chevron.right" | "xmark";
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      className="size-[44px] items-center justify-center active:opacity-60"
      onPress={props.onPress}
    >
      <SymbolView
        name={props.icon}
        size={14}
        weight="semibold"
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}

/** The question a reply goes to, and the way out of replying to it. */
export function ForkReplyTarget(props: {
  readonly topic: string;
  readonly onShow: () => void;
  readonly onClear: () => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <View className="flex-row items-center pl-4 pr-1">
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt`Goes to the question`}
        className="min-h-[44px] min-w-0 flex-1 flex-row items-center gap-2 active:opacity-60"
        onPress={props.onShow}
      >
        <SymbolView
          name="arrow.turn.down.right"
          size={14}
          tintColorClassName="accent-adaptive-indigo-600-300"
        />
        <AppText
          textRole="footnote"
          numberOfLines={1}
          className="shrink font-t3-medium text-adaptive-indigo-600-300"
        >
          {gt`Reply to ${{ topic: props.topic }}`}
        </AppText>
      </Pressable>
      {props.children}
      <BarControl icon="xmark" label={gt`Stop replying to this question`} onPress={props.onClear} />
    </View>
  );
}

/** Names the question the composer is answering. Without it, the composer sends to the thread. */
export function ReplyBar({
  questions,
  attached,
}: {
  readonly questions: ForkQuestions;
  readonly attached: ThreadPendingUserInput;
}) {
  const gt = useGT();
  const { conflict, position } = questions;
  const notice =
    conflict &&
    {
      revised: gt`This question changed while you were writing`,
      answered: gt`Already answered somewhere else. Your reply was not sent`,
      closed: gt`This question was closed. Your reply was not sent`,
    }[conflict];
  return (
    <View>
      <ForkReplyTarget
        topic={forkInboxLabel(attached) ?? ""}
        onShow={() => questions.show(attached.requestId)}
        onClear={questions.onClear}
      >
        {position.total > 1 && (!conflict || conflict === "revised") ? (
          <View className="flex-row items-center">
            <BarControl
              icon="chevron.left"
              label={gt`Previous question`}
              onPress={() => questions.onStep(-1)}
            />
            <AppText
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className="tabular-nums text-foreground-muted"
            >
              {gt`${{ index: position.index + 1 }} of ${{ total: position.total }}`}
            </AppText>
            <BarControl
              icon="chevron.right"
              label={gt`Next question`}
              onPress={() => questions.onStep(1)}
            />
          </View>
        ) : null}
      </ForkReplyTarget>
      {notice ? (
        <View
          accessibilityLiveRegion="polite"
          className="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2"
        >
          <AppText textRole="footnote" className="min-w-0 shrink text-warning-foreground">
            {notice}
          </AppText>
          <Button
            size="compact"
            label={conflict === "revised" ? gt`Reply to the new version` : gt`Move to message`}
            onPress={() =>
              conflict === "revised"
                ? questions.onUseNewVersion()
                : questions.onMoveToMessage(attached.requestId)
            }
          />
        </View>
      ) : null}
    </View>
  );
}

/** Files go beside an answer rather than into its text, unlike a message's. */
export function useReplyFiles(
  draftKey: string | null,
  serverConfig: ComponentProps<typeof ThreadComposer>["serverConfig"],
) {
  const gt = useGT();
  const maxUploadBytes = serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes;
  const report = (error: string | null, rejected: number) => {
    if (error || rejected > 0)
      Dialog.alert(gt`Could not attach file`, error ?? gt`Too many attachments.`);
  };
  const scope = (key: string) => ({
    // The question keeps a file picked for it even if the composer has moved on.
    isActive: () => true,
    append: (attachments: Parameters<typeof appendComposerDraftAttachments>[1]) =>
      appendComposerDraftAttachments(key, attachments),
  });
  return {
    pick: async (kind: ComposerMediaSource | "files") => {
      if (draftKey === null) return;
      const picked = await settlePromise(async () =>
        pickQuestionAttachments({
          key: draftKey,
          kind,
          maxUploadBytes,
          resizeImages: await loadResizeImageAttachments(),
          ...scope(draftKey),
        }),
      );
      if (AsyncResult.isFailure(picked)) Dialog.alert(gt`Could not attach file`, gt`Try again.`);
      else report(picked.value.error, picked.value.rejected);
    },
    pasteImages: async (uris: ReadonlyArray<string>) => {
      if (draftKey === null || uris.length === 0) return false;
      const preparation = startQuestionImagePreparation(draftKey);
      const pasted = await settlePromise(async () =>
        preparation.complete(
          await convertPastedImagesToAttachments({
            uris,
            resizeImages: await loadResizeImageAttachments(),
          }),
          scope(draftKey),
        ),
      );
      preparation.finish();
      if (AsyncResult.isFailure(pasted)) {
        Dialog.alert(gt`Could not paste image`, gt`Try again.`);
        return false;
      }
      report(pasted.value.error, pasted.value.rejected);
      return pasted.value.error === null && pasted.value.rejected === 0;
    },
    pasteText: async (paste: { readonly text: string }) => {
      if (draftKey === null || maxUploadBytes === undefined) return false;
      const attached = await settlePromise(async () =>
        createPastedTextComposerAttachment({
          text: paste.text,
          name: nextPastedTextFileName(
            getComposerDraftSnapshot(draftKey).attachments.map(({ name }) => name),
          ),
          maxBytes: clampFileAttachmentUploadBytes(maxUploadBytes),
        }),
      );
      if (AsyncResult.isFailure(attached)) {
        Dialog.alert(gt`Could not attach pasted text`, gt`Try again.`);
        return false;
      }
      const rejected = appendComposerDraftAttachments(draftKey, [attached.value]);
      report(null, rejected);
      return rejected === 0;
    },
  };
}
