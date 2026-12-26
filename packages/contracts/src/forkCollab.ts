import type { ThreadId } from "./baseSchemas.ts";

/**
 * A thread's owning bots. The first sits in `ownerBotThreadId`, as it did when a thread had one
 * owner, so stored threads and older clients keep working. The order carries no meaning.
 */
interface ForkOwned {
  readonly ownerBotThreadId?: ThreadId | null | undefined;
  readonly coOwnerBotThreadIds?: ReadonlyArray<ThreadId> | undefined;
}

export const forkOwnerThreadIds = (thread: ForkOwned): ReadonlyArray<ThreadId> =>
  thread.ownerBotThreadId
    ? [thread.ownerBotThreadId, ...(thread.coOwnerBotThreadIds ?? [])]
    : (thread.coOwnerBotThreadIds ?? []);

export function forkOwnerFields(owners: ReadonlyArray<ThreadId>) {
  const [first = null, ...rest] = new Set(owners);
  return { ownerBotThreadId: first, coOwnerBotThreadIds: rest };
}

export const editForkOwners = (
  thread: ForkOwned,
  edit: { readonly change: "add" | "remove"; readonly ownerBotThreadId: ThreadId },
) =>
  forkOwnerFields(
    edit.change === "add"
      ? [...forkOwnerThreadIds(thread), edit.ownerBotThreadId]
      : forkOwnerThreadIds(thread).filter((id) => id !== edit.ownerBotThreadId),
  );

/** Bots collaborate on a thread that two or more of them own. */
export const isForkCollab = (thread: ForkOwned) => forkOwnerThreadIds(thread).length > 1;

const COLLAB_NOTE = "fork-collab:";
/** Inbox notes about one collab share this prefix, so only one of them waits at a time. */
export const forkCollabNotePrefix = (threadId: ThreadId) => `${COLLAB_NOTE}${threadId}:`;
export const isForkCollabNote = (messageId: string) => messageId.startsWith(COLLAB_NOTE);
