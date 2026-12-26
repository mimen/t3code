import { forkSqueezePrompt } from "@t3tools/client-runtime/state/fork-bots";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isSettleComposerCommand } from "@t3tools/shared/composerTrigger";
import { trimMessageText } from "@t3tools/shared/model";
import { type RefObject, useEffect } from "react";

import { composerDraftContext } from "../../state/composerDrafts.ts";
import { questionReplies } from "../../state/forkQuestionReplies.ts";
import { globalVoiceSession } from "../voice/voiceSession.ts";
import type { Dictation } from "./dictation.ts";
import type { ForkComposerReply } from "./ForkReplyBar.tsx";
import type { resolveComposerSendPresentation } from "./sendPresentation.ts";

export type { ForkComposerReply };
type SendState = Parameters<typeof resolveComposerSendPresentation>[0];

/** fork: inbox. An answer waits for no turn and no queue, so its button only says Send. */
export const FORK_REPLY_SENDS_NOW: Partial<SendState> = { running: false, deliveryDeferred: false };

/** fork: inbox. After each keystroke. A question that arrives now leaves a message being typed alone. */
export function noteComposerTyping(
  threadRef: ScopedThreadRef,
  reply: ForkComposerReply | null,
  isMessage: boolean,
) {
  if (isMessage) questionReplies.noteMessageTyping(threadRef, true);
  reply?.onChange();
}

/** What the composer sends besides its draft: an answer to a question, /settle, or the squeeze prompt. */
export function useForkComposerSends(
  now: {
    readonly reply: ForkComposerReply | null;
    readonly dictation: Pick<Dictation, "sendQueued">;
    readonly sendBlocked: boolean;
    /** Not whether the reply is ready: a dictated answer lands before a render knows that. */
    readonly canSendNow: boolean;
    readonly attachmentsCurrent: () => boolean;
  },
  composer: {
    readonly draftKey: string;
    readonly draftRef: RefObject<string>;
    readonly editor: RefObject<{ readonly blur: () => void } | null>;
    readonly clearDraft: () => void;
    readonly sendInFlightRef: RefObject<boolean>;
    readonly setSendInFlight: (inFlight: boolean) => void;
    readonly setError: (error: string | null) => void;
  },
  /** Set while the message box sends to its thread, and not to an approval or a queued message. */
  inThread:
    | {
        readonly hasContent: boolean;
        readonly attachments: readonly unknown[];
        readonly settleThread: (() => void) | undefined;
      }
    | false
    | undefined,
  sendText: (text: string) => Promise<unknown>,
) {
  const { reply, attachmentsCurrent } = now;
  const { draftRef, sendInFlightRef, setSendInFlight, setError } = composer;
  const free = () => now.canSendNow && !sendInFlightRef.current && attachmentsCurrent();
  const alone = async (send: () => Promise<unknown>) => {
    if (!free()) return;
    sendInFlightRef.current = true;
    setSendInFlight(true);
    try {
      await send();
    } finally {
      sendInFlightRef.current = false;
      setSendInFlight(false);
    }
  };
  // As the composer does for its own draft: the transcript can still reach the editable answer.
  const waiting = now.dictation.sendQueued && now.sendBlocked ? reply?.draftKey : undefined;
  useEffect(() => {
    if (waiting !== undefined) globalVoiceSession.cancelPendingSend(waiting);
  }, [waiting]);
  return {
    /** True when a tap on Send was not for the message box. */
    sendsElsewhere: () => {
      if (reply) {
        void alone(async () => {
          setError(null);
          const failure = await reply.send();
          if (failure === null) composer.editor.current?.blur();
          else setError(failure || null);
        });
        return true;
      }
      const text = trimMessageText(draftRef.current);
      const settles =
        inThread &&
        inThread.settleThread &&
        inThread.attachments.length === 0 &&
        isSettleComposerCommand(text) &&
        composerDraftContext(composer.draftKey, text).length === 0;
      if (!settles || !free()) return false;
      setError(null);
      composer.clearDraft();
      inThread.settleThread?.();
      return true;
    },
    /** Set while an empty message box can offer it. */
    squeeze:
      inThread && !inThread.hasContent && now.canSendNow && !now.dictation.sendQueued
        ? () => {
            if (draftRef.current === "") void alone(() => sendText(forkSqueezePrompt));
          }
        : null,
  };
}
