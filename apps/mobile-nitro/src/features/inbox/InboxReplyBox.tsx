import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import {
  addPastedImages,
  attachmentSendBlockReason,
  pickDraftAttachments,
  previewDraftAttachments,
  readDraftAttachments,
  removeDraftAttachment,
  uploadAttachmentsForSend,
  useAttachmentUploadStatuses,
  useDraftAttachments,
  useDraftImportsPending,
} from "../../state/composerAttachments.ts";
import { forkComposerDraftsAtom, setComposerDraftText } from "../../state/composerDrafts.ts";
import { preferencesAtom } from "../../state/preferences.ts";
import { serverEnvironment } from "../../state/server.ts";
import { ComposerEditor, type ComposerEditorHandle } from "../../ui/ComposerEditor.tsx";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { useBottomInset } from "../../ui/forkBottomInsets.ts";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useTheme } from "../../ui/theme.ts";
import { alert, dismissKeyboard } from "../../ui/uikit.ts";
import { AttachButton, AttachmentStrip } from "../thread/AttachmentStrip.tsx";

const LINE = 23;
const MAX_HEIGHT = 140;

/** A reply's files as its server knows them, or null once it said why they cannot be sent. */
export async function inboxReplyFiles(draftKey: string, environmentId: EnvironmentId) {
  const uploaded = await uploadAttachmentsForSend(environmentId, readDraftAttachments(draftKey));
  if (uploaded._tag === "Ready") return uploaded.references;
  alert(mNow(msg("Attachments are not ready")), uploaded.message);
  return null;
}

/** The composer's field, writing to a bot about one entry. */
export function InboxReplyBox(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: string;
  readonly draftKey: string;
  readonly disabled: boolean;
  readonly onSend: () => void;
  /** Stops the bot, while it works on this and there is nothing to send. */
  readonly onStop?: (() => void) | undefined;
}) {
  const { draftKey, environmentId, disabled } = props;
  const theme = useTheme();
  const m = useMessages();
  const { uiFonts } = useAppearanceTypography();
  const enterBehavior = useAtomValue(preferencesAtom, (prefs) => prefs.composerEnterBehavior);
  const capabilities = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment
    .capabilities;
  const text = useAtomValue(forkComposerDraftsAtom, ({ drafts }) => drafts[draftKey]?.text ?? "");
  const attachments = useDraftAttachments(draftKey);
  const importing = useDraftImportsPending(draftKey);
  const blocked = attachmentSendBlockReason(
    environmentId,
    attachments,
    useAttachmentUploadStatuses(),
    m,
  );
  const input = useRef<ComposerEditorHandle | null>(null);
  const displayed = useRef(text);
  const [contentHeight, setContentHeight] = useState(LINE);
  // An option tap and a sent reply also change what the native editor holds.
  useLayoutEffect(() => {
    if (displayed.current === text) return;
    displayed.current = text;
    input.current?.setDocument(
      { text, selectionStart: text.length, selectionEnd: text.length },
      [],
    );
  }, [text]);
  const written = text.trim() !== "" || attachments.length > 0;
  const ready = !disabled && !blocked && !importing && written;
  const stop = written || disabled ? undefined : props.onStop;
  const send = () => {
    if (!ready) return;
    dismissKeyboard();
    props.onSend();
  };
  const placeholder = m(msg`Reply to ${{ bot: props.bot }}`);
  return (
    <View layout={{ gap: 4, paddingHorizontal: 12, paddingTop: 8 }}>
      <AttachmentStrip
        environmentId={environmentId}
        attachments={attachments}
        queued={[]}
        enabled={!disabled}
        onRemove={(id) => removeDraftAttachment(draftKey, environmentId, id)}
        onPreview={(id) => previewDraftAttachments(attachments, id)}
        onRemoveQueued={() => {}}
        onPreviewQueued={() => {}}
      />
      {blocked ? (
        <Text fontSize={14} color={theme.danger}>
          {blocked}
        </Text>
      ) : null}
      <GlassSurface
        cornerRadius={24}
        layout={{
          minHeight: 48,
          flexDirection: "row",
          alignItems: "flex-end",
          paddingHorizontal: 2,
          paddingVertical: 2,
        }}
      >
        {capabilities?.attachmentUploads ? (
          <AttachButton
            size={44}
            enabled={!disabled}
            supportsFiles={!!capabilities.fileAttachments}
            onPick={(source) =>
              void pickDraftAttachments({
                key: draftKey,
                environmentId,
                source,
              })
            }
          />
        ) : (
          <View layout={{ width: 14 }} />
        )}
        <ComposerEditor
          layout={{ flex: 1, height: Math.min(MAX_HEIGHT, Math.max(44, contentHeight + 21)) }}
          placeholder={placeholder}
          textColor={theme.foreground}
          placeholderColor={theme.secondary}
          fontSize={16}
          font={uiFonts.regular}
          lineHeight={LINE}
          contentInsetVertical={10.5}
          editable={!disabled}
          scrollEnabled={contentHeight + 21 > MAX_HEIGHT}
          enterBehavior={enterBehavior}
          submitTitle={m(msg("Send"))}
          alternateSubmitTitle={m(msg("Send"))}
          textPasteThresholdBytes={0}
          maxInputChars={PROVIDER_SEND_TURN_MAX_INPUT_CHARS}
          onAttach={(handle) => {
            input.current = handle;
            handle.setDocument(
              { text, selectionStart: text.length, selectionEnd: text.length },
              [],
            );
            return () => {
              input.current = null;
            };
          }}
          onChange={(change) => {
            displayed.current = change.text;
            setComposerDraftText(draftKey, change.text);
          }}
          onPasteImages={(fileURLs, _loading, providerFailed) => {
            if (disabled || !capabilities?.attachmentUploads) return;
            if (fileURLs.length === 0 && !providerFailed) return;
            void addPastedImages({
              key: draftKey,
              environmentId,
              fileURLs,
              providerFailed,
              onFailure: () => {},
            });
          }}
          onSelectionChange={() => {}}
          onContentSizeChange={(_, height) => setContentHeight(height)}
          onSubmit={send}
        />
        <View layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <View
            layout={{ width: 30, height: 30, alignItems: "center", justifyContent: "center" }}
            style={{
              background: stop ? theme.danger : ready ? theme.primary : theme.composerSendDisabled,
              cornerRadius: 15,
            }}
          >
            <Icon
              name={stop ? "stop.fill" : "arrow.up"}
              size={stop ? 12 : 15}
              color={stop ? "#ffffff" : ready ? theme.primaryForeground : theme.tertiary}
            />
          </View>
          {ready || stop ? (
            <MenuOverlay
              items={[]}
              onSelect={() => {}}
              accessibilityTitle={stop ? m(msg("Stop")) : m(msg("Send"))}
              onPress={stop ?? send}
            />
          ) : null}
        </View>
      </GlassSurface>
      <View layout={{ height: Math.max(useBottomInset(), 8) }} />
    </View>
  );
}
