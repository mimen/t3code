import type { EnvironmentId } from "@t3tools/contracts";

import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  ComposerThreadTarget,
} from "../composerDraftStore";
import type { AttachmentUploadState } from "./attachmentUploadState";

/**
 * Handles retrying an attachment that previously failed send-time verification (or lost its
 * ready state on the same environment). Local files force a real re-upload while keeping
 * `previous` in state so the superseded server upload is cleaned up; persisted/restored
 * attachments with `file: null` re-run verification instead of silently flipping to `"ready"`.
 */
export function forkRetryAttachmentUpload(
  input: {
    readonly environmentId: EnvironmentId;
    readonly image: ComposerImageAttachment | ComposerFileAttachment;
    readonly draftTarget?: ComposerThreadTarget;
  },
  previous: AttachmentUploadState | undefined,
  deps: {
    readonly setUploadState: (id: string, state: AttachmentUploadState) => void;
    readonly clearUploadState: (id: string) => void;
    readonly startAttachmentUpload: (input: {
      readonly environmentId: EnvironmentId;
      readonly image: ComposerImageAttachment | ComposerFileAttachment;
      readonly draftTarget?: ComposerThreadTarget;
      readonly force?: boolean;
    }) => void;
    readonly refreshExpiredAttachmentUploads: (input: {
      readonly environmentId: EnvironmentId;
      readonly images: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
      readonly draftTarget?: ComposerThreadTarget;
    }) => Promise<void>;
  },
): void {
  if (
    previous?.status === "failed" &&
    previous.previous?.status === "ready" &&
    previous.previous.environmentId === input.environmentId
  ) {
    deps.setUploadState(input.image.id, previous.previous);
    if (input.image.file) {
      deps.startAttachmentUpload({ ...input, force: true });
    } else {
      void deps.refreshExpiredAttachmentUploads({
        environmentId: input.environmentId,
        images: [input.image],
        ...(input.draftTarget !== undefined ? { draftTarget: input.draftTarget } : {}),
      });
    }
    return;
  }
  if (previous && "previous" in previous && previous.previous) {
    deps.setUploadState(input.image.id, previous.previous);
  } else {
    deps.clearUploadState(input.image.id);
  }
  deps.startAttachmentUpload(input);
}
