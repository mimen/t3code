import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ServerProvider } from "@t3tools/contracts";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts";
import { isPasteAsTextShortcut } from "@t3tools/client-runtime/text-paste";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  composerFileNeedsReattach,
  composerTargetKey,
  type DraftId,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../composerDraftStore";
import { composerRequiresModifier } from "../../composer-logic";
import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { prepareImageForAttachment } from "../../lib/imageCompression";
import {
  releaseAttachmentUpload,
  releaseDraftAttachment,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { cn, isMacPlatform } from "../../lib/utils";
import { countQuestionAttachments } from "../../questionAttachments";
import { useRightPanelStore } from "../../rightPanelStore";
import { useEnvironment } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "../composerContextPresentation";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { toastManager } from "../ui/toast";
import {
  ComposerAttachButton,
  ComposerAttachInput,
  ComposerAttachmentFileList,
  ComposerAttachmentMediaRow,
  ComposerFilePreviewDialog,
} from "./ComposerAttachmentStrip";
import {
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  environmentFileAttachmentBytes,
  fileAttachmentStagingLimit,
  fileFitsUploadLimit,
  imagesToAttachBesidePastedText,
  readComposerImageBytes,
  shouldHandleComposerAttachmentPaste,
} from "./composerAttachmentFiles";
import { ComposerCommandMenu, composerSuggestionOptionId } from "./ComposerCommandMenu";
import { DeferredComposerCommandMenuLayer } from "./ComposerCommandMenuLayer";
import { ExpandedImageDialog } from "./ExpandedImageDialog";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { composerPromptTypography } from "./forkComposerTypography";
import { usePreparingComposerImages } from "./preparingComposerImages";
import { useComposerAttachmentIntake } from "./useComposerAttachmentIntake";
import { useForkInboxComposerMenu } from "./useForkInboxComposerMenu";
import { splitTransferredFiles } from "./workspaceFileDrop";

interface InboxComposerProps {
  draftId: DraftId;
  draftIds?: readonly DraftId[];
  environmentId: EnvironmentId;
  threadId: ThreadId;
  value: string;
  onChange: (value: string) => void;
  onAttach?: () => void;
  ariaLabel: string;
  placeholder: string;
  compact: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Form element used to anchor the suggestion menu and ignore inside-form clicks. */
  composerFormRef?: RefObject<HTMLFormElement | null> | undefined;
  /** Sends on the user's send shortcut. Without it, Enter only starts a new line. */
  onSubmit?: () => void;
  /** Optional provider snapshot override for browser tests. */
  providersOverride?: ReadonlyArray<ServerProvider> | undefined;
}

export function ForkInboxComposer(props: InboxComposerProps) {
  return <InboxComposerSlot key={props.draftId} {...props} />;
}

function InboxComposerSlot(props: InboxComposerProps) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState<boolean | null>(null);
  const [active, setActive] = useState(false);
  const [focusOnMount, setFocusOnMount] = useState(false);
  const draftHasFiles = useComposerDraftStore((state) => {
    const draft = state.draftsByThreadKey[props.draftId];
    return Boolean(draft && (draft.images.length > 0 || draft.files.length > 0));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mount Tiptap only for visible requests, after the route has committed.
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(Boolean(entry?.isIntersecting)),
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={host}
      className={cn(
        "min-w-0",
        props.compact
          ? "rounded-lg border border-input px-2 py-1 [--chat-composer-drawer-inset:0rem] focus-within:border-ring focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring/25"
          : "px-3 pt-1.5",
      )}
      onFocus={() => setActive(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setActive(false);
          setFocusOnMount(false);
        }
      }}
    >
      {active ||
      focusOnMount ||
      (visible !== null && (visible || props.autoFocus || draftHasFiles || props.value)) ? (
        <AnswerEditor {...props} autoFocus={Boolean(props.autoFocus || focusOnMount)} />
      ) : (
        <button
          type="button"
          aria-label={props.ariaLabel}
          disabled={props.disabled}
          onFocus={() => setFocusOnMount(true)}
          onClick={() => setFocusOnMount(true)}
          className={cn(
            composerPromptTypography,
            "block w-full text-start",
            "truncate leading-relaxed text-placeholder",
            props.compact || props.onSubmit ? "min-h-7" : "min-h-[2lh]",
          )}
        >
          {props.placeholder}
        </button>
      )}
    </div>
  );
}

function AnswerEditor({
  draftId,
  draftIds,
  threadId,
  environmentId,
  compact,
  disabled = false,
  value,
  onChange,
  onAttach,
  ariaLabel,
  placeholder,
  autoFocus,
  onSubmit,
  providersOverride,
}: InboxComposerProps) {
  const gt = useGT();
  const editor = useRef<ComposerPromptEditorHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLDivElement | null>(null);
  const [cursor, setCursor] = useState(value.length);
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const { resolvedTheme } = useTheme();
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const richTextEnabled = useEnvironmentSettings(environmentId, (s) => s.composerRichTextEnabled);
  const { images, files, threadContexts } = useComposerThreadDraft(draftId);
  const key = composerTargetKey(draftId);
  const preparing = usePreparingComposerImages(key);
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const serverConfig = useEnvironment(environmentId)?.serverConfig ?? null;
  const supportsAttachmentUploads = serverConfig !== null;
  const maxFileAttachmentBytes = environmentFileAttachmentBytes(
    serverConfig,
    Option.getOrNull(usePreparedConnection(environmentId)),
  );
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown: supportsAttachmentUploads,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
  });
  const promptRef = useRef(value);
  const imagesRef = useRef(images);
  const filesRef = useRef(files);
  const blocked = useRef(disabled);
  const pasteAsTextUntil = useRef(0);

  const menu = useForkInboxComposerMenu({
    draftId,
    environmentId,
    threadId,
    value,
    cursor,
    disabled,
    editorRef: editor,
    promptRef,
    onChange,
    onCursorChange: setCursor,
    providersOverride,
  });
  const threadDraft = useComposerThreadDraft(menu.threadRef);
  const openPrLink = useOpenPrLink(menu.threadRef);
  const contextRecords = composerContextRecordsFromDraft({
    terminalContexts: [],
    reviewComments: threadDraft.reviewComments,
    previewAnnotations: threadDraft.previewAnnotations,
    threadContexts,
    environmentContexts: [],
    images,
    files,
    environmentId,
    uploadsByImageId,
  });
  const contextActions = {
    environmentId,
    ...(menu.projectId ? { projectId: menu.projectId } : {}),
    ...(menu.gitCwd ? { cwd: menu.gitCwd } : {}),
    expandImage: (imageId: string) => {
      const index = images.findIndex((entry) => entry.id === imageId);
      if (index >= 0) {
        setPreview({
          images: images.map((entry) => ({ src: entry.previewUrl, name: entry.name })),
          index,
        });
      }
    },
    expandVideo: () => {},
    openFile: (id: string) => setFileId(id),
    openMention: (path: string) => useRightPanelStore.getState().openFile(menu.threadRef, path),
    openPullRequest: (event: React.MouseEvent<HTMLElement>, url: string) => openPrLink(event, url),
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attachment intake reads the latest committed draft during asynchronous pastes.
  useLayoutEffect(() => {
    promptRef.current = value;
    imagesRef.current = images;
    filesRef.current = files;
    blocked.current = disabled;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus requested by the clarification action after the editor mounts.
  useLayoutEffect(() => {
    if (autoFocus) editor.current?.focusAtEnd();
  }, [autoFocus]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- send staged files to the environment that owns this question.
  useEffect(() => {
    if (!supportsAttachmentUploads || disabled) return;
    for (const image of [...images, ...files]) {
      if (
        image.type === "file" &&
        (composerFileNeedsReattach(image) ||
          !fileFitsUploadLimit(image, maxFileAttachmentBytes, environmentId))
      )
        continue;
      startAttachmentUpload({ environmentId, image, draftTarget: draftId });
    }
  }, [
    images,
    files,
    draftId,
    environmentId,
    maxFileAttachmentBytes,
    supportsAttachmentUploads,
    disabled,
  ]);

  const { addComposerAttachments, removeComposerImage, foldPastedText } =
    useComposerAttachmentIntake({
      activeThreadId: threadId,
      activePendingProgress: null,
      activePendingIsResponding: disabled,
      pendingUserInputs: [],
      supportsQuestionAttachments: supportsAttachmentUploads,
      isLiteralPendingAnswer: false,
      projectSelectionRequired: false,
      questionAttachmentTarget: draftId,
      attachmentTargetKey: key,
      attachmentDraftTarget: draftId,
      fileStagingLimit,
      promptRef,
      composerImagesRef: imagesRef,
      composerFilesRef: filesRef,
      composerEditorRef: editor,
      isRevertingCheckpointRef: blocked,
      setThreadError: (_, error) => {
        if (error) toastManager.add({ type: "error", title: error });
      },
      countReservedAttachments: () => countQuestionAttachments(draftIds ?? [draftId]),
      addComposerImage: (image) => useComposerDraftStore.getState().addImages(draftId, [image]),
      addComposerImagesToDraft: (items) =>
        useComposerDraftStore.getState().addImages(draftId, items),
      addComposerFilesToDraft: (items) =>
        useComposerDraftStore.getState().addFiles(draftId, items, { appendReference: false }),
      removeComposerImageFromDraft: (id) => {
        releaseAttachmentUpload(id);
        useComposerDraftStore.getState().removeImage(draftId, id);
      },
      // Answers carry their attachments separately from their text.
      insertAttachmentReferences: () => false,
    });
  const removeFile = (id: string) => {
    if (disabled) return;
    const file = files.find((entry) => entry.id === id);
    if (file) releaseDraftAttachment(file);
    useComposerDraftStore.getState().removeFile(draftId, id);
  };
  const pick = (selected: File[]) => {
    if (!selected.length || disabled) return;
    if (!supportsAttachmentUploads) {
      toastManager.add({
        type: "error",
        title: gt`This server does not support file attachments.`,
      });
      return;
    }
    onAttach?.();
    void addComposerAttachments(selected, { skipImageInlineChip: true });
  };
  const file = files.find((entry) => entry.id === fileId);
  const attachmentProps = {
    environmentId,
    attachmentDraftTarget: draftId,
    canOperateThread: !disabled,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
    onRemoveFile: removeFile,
  };
  return (
    <div
      ref={setMenuAnchor}
      className="min-w-0"
      onKeyDownCapture={(event) => {
        pasteAsTextUntil.current = isPasteAsTextShortcut(event, isMacPlatform(navigator.platform))
          ? Date.now() + 1000
          : 0;
      }}
      onDragOverCapture={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = disabled ? "none" : "copy";
      }}
      onDropCapture={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.stopPropagation();
        pick(splitTransferredFiles(event.dataTransfer).files);
      }}
    >
      <DeferredComposerCommandMenuLayer open={menu.menuOpen} anchor={menuAnchor}>
        <ComposerCommandMenu
          listId={menu.suggestionListId}
          items={menu.menuItems}
          resolvedTheme={resolvedTheme}
          isLoading={menu.isMenuLoading}
          triggerKind={menu.triggerKind}
          emptyStateText={menu.menuEmptyState}
          activeItemId={menu.activeMenuItemId}
          onHighlightedItemChange={menu.onHighlightedItemChange}
          onSelect={menu.onSelect}
        />
      </DeferredComposerCommandMenuLayer>
      {(images.length > 0 || preparing.length > 0) && (
        <ComposerAttachmentMediaRow
          {...attachmentProps}
          images={images}
          expandedImages={images}
          preparingImages={preparing}
          videos={[]}
          pendingSnapShotAnimations={[]}
          pendingSnapShotIds={[]}
          uncommittedSnapShotIds={[]}
          nonPersistedImageIds={[]}
          snapShotAnimations={false}
          onExpandImage={setPreview}
          onSaveImageEdit={async (id, source) => {
            const prepared = await prepareImageForAttachment(
              source,
              PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
              { resize: readResizeImageAttachments() },
            ).catch(() => null);
            if (!prepared?.ok) return null;
            await readComposerImageBytes(prepared.file);
            if (blocked.current) return null;
            const store = useComposerDraftStore.getState();
            releaseAttachmentUpload(id);
            if (!store.replaceImageFile(draftId, id, prepared.file)) return null;
            const saved = store.getComposerDraft(draftId)?.images.find((image) => image.id === id);
            return saved ? { src: saved.previewUrl, file: saved.file } : null;
          }}
          onFileOpen={(entry) => setFileId(entry.id)}
          onRemoveImage={removeComposerImage}
        />
      )}
      {files.length > 0 && (
        <ComposerAttachmentFileList
          {...attachmentProps}
          files={files}
          resolvedTheme={resolvedTheme}
          fileStagingLimit={fileStagingLimit}
          onPreviewFile={setFileId}
        />
      )}
      {file && (
        <ComposerFilePreviewDialog
          file={file}
          onRemove={removeFile}
          onPreviewFileIdChange={setFileId}
        />
      )}
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 py-0.5">
          <ComposerContextActionsContext value={contextActions}>
            <ComposerPromptEditorTiptap
              editorRef={editor}
              draftKey={key}
              answeringQuestion
              ariaLabel={ariaLabel}
              suggestionListId={menu.suggestionListId}
              activeSuggestionId={
                menu.menuOpen && menu.activeMenuItemId
                  ? composerSuggestionOptionId(menu.suggestionListId, menu.activeMenuItemId)
                  : undefined
              }
              isPathQueryActive={menu.isPathQueryActive}
              value={value}
              cursor={cursor}
              richTextEnabled={richTextEnabled}
              contextRecords={contextRecords}
              skills={menu.skills}
              disabled={disabled}
              placeholder={placeholder}
              className={
                compact
                  ? "min-h-[calc(1lh+--spacing(2))] max-h-32"
                  : onSubmit
                    ? "min-h-[1lh] max-h-60"
                    : ""
              }
              onCommandKeyDown={(key, event) => {
                if (menu.handleMenuCommandKey(key, event)) return true;
                if (key !== "Enter" || !onSubmit || event.shiftKey || event.isComposing)
                  return false;
                if (
                  composerRequiresModifier(sendShortcut, value) &&
                  !event.metaKey &&
                  !event.ctrlKey
                )
                  return false;
                onSubmit();
                return true;
              }}
              onChange={(text, position, expandedCursor, _, __, changed) => {
                menu.handleEditorChange(text, position, expandedCursor, changed);
              }}
              onPaste={(event, readClipboard) => {
                if (disabled) return;
                const transfer = splitTransferredFiles(event.clipboardData);
                if (clipboardImageNotReady({ types: event.clipboardData.types, ...transfer })) {
                  event.preventDefault();
                  event.stopPropagation();
                  toastManager.add({
                    type: "error",
                    title: gt`The pasted image has not finished copying. Paste again in a moment.`,
                  });
                  return;
                }
                const pasted = transfer.files;
                const plainText = event.clipboardData.getData("text/plain");
                const html = pasted.length
                  ? clipboardHtmlImageContent(event.clipboardData.getData("text/html"))
                  : "none";
                const bypassAutoAttachment = Date.now() < pasteAsTextUntil.current;
                pasteAsTextUntil.current = 0;
                const input = { files: pasted, plainText, bypassAutoAttachment };
                if (
                  pasted.length &&
                  shouldHandleComposerAttachmentPaste({
                    ...input,
                    htmlIsOnlyImage: html === "only-image",
                  })
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  pick(pasted);
                  return;
                }
                pick(
                  imagesToAttachBesidePastedText({
                    ...input,
                    htmlHasImageAndText: html === "image-and-text",
                  }),
                );
                const paste = readClipboard(bypassAutoAttachment);
                if (
                  supportsAttachmentUploads &&
                  !paste.context &&
                  foldPastedText(paste.text, bypassAutoAttachment)
                ) {
                  onAttach?.();
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
            />
          </ComposerContextActionsContext>
        </div>
        {!disabled && supportsAttachmentUploads && (
          <>
            <ComposerAttachInput ref={picker} onPickFiles={pick} />
            <ComposerAttachButton onOpenPicker={() => picker.current?.click()} />
          </>
        )}
      </div>
    </div>
  );
}
