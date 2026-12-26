import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { AttachmentUploadState } from "./attachmentUploadState";
import { forkRetryAttachmentUpload } from "./forkAttachmentUploadRetry";

const envId = EnvironmentId.make("env-1");

describe("forkRetryAttachmentUpload", () => {
  it("forces a real re-upload while preserving previous ready state when local file bytes exist", () => {
    const setUploadState = vi.fn();
    const clearUploadState = vi.fn();
    const startAttachmentUpload = vi.fn();
    const refreshExpiredAttachmentUploads = vi.fn(async () => {});
    const ready: AttachmentUploadState = {
      status: "ready",
      environmentId: envId,
      attachmentId: "att-old",
    };
    const failed: AttachmentUploadState = {
      status: "failed",
      environmentId: envId,
      previous: ready,
      reason: "Uploaded attachment could not be verified.",
    };
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    const image = { id: "img-1", type: "file" as const, file } as never;

    forkRetryAttachmentUpload({ environmentId: envId, image }, failed, {
      setUploadState,
      clearUploadState,
      startAttachmentUpload,
      refreshExpiredAttachmentUploads,
    });

    expect(setUploadState).toHaveBeenCalledWith("img-1", ready);
    expect(clearUploadState).not.toHaveBeenCalled();
    expect(startAttachmentUpload).toHaveBeenCalledWith({
      environmentId: envId,
      image,
      force: true,
    });
    expect(refreshExpiredAttachmentUploads).not.toHaveBeenCalled();
  });

  it("re-runs verification instead of silently marking ready when local file bytes are absent", () => {
    const setUploadState = vi.fn();
    const clearUploadState = vi.fn();
    const startAttachmentUpload = vi.fn();
    const refreshExpiredAttachmentUploads = vi.fn(async () => {});
    const ready: AttachmentUploadState = {
      status: "ready",
      environmentId: envId,
      attachmentId: "att-persisted",
    };
    const failed: AttachmentUploadState = {
      status: "failed",
      environmentId: envId,
      previous: ready,
      reason: "Uploaded attachment could not be verified.",
    };
    const image = { id: "img-2", type: "file" as const, file: null } as never;

    forkRetryAttachmentUpload({ environmentId: envId, image }, failed, {
      setUploadState,
      clearUploadState,
      startAttachmentUpload,
      refreshExpiredAttachmentUploads,
    });

    expect(setUploadState).toHaveBeenCalledWith("img-2", ready);
    expect(startAttachmentUpload).not.toHaveBeenCalled();
    expect(refreshExpiredAttachmentUploads).toHaveBeenCalledWith({
      environmentId: envId,
      images: [image],
    });
  });
});
