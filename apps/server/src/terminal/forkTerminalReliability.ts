// fork: live-turn-guard — interruptibly flush unpersisted terminal history on server shutdown.
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Semaphore from "effect/Semaphore";

interface PersistableHistory<Cursor> {
  readonly persistenceUpdate: (cursor: Cursor | undefined) => {
    readonly append: boolean;
    readonly data: string;
    readonly cursor: Cursor;
  };
}

/**
 * Writes only unpersisted buffered terminal history directly and interruptibly (bypassing
 * `persistWorker.flushKey`, which runs uninterruptibly and can deadlock on blocked writers).
 */
export const forkMakeShutdownHistoryFlusher = <H extends PersistableHistory<C>, C>(
  fileSystem: FileSystem.FileSystem,
  historyWrites: Semaphore.Semaphore,
  persistedHistory: WeakMap<H, C>,
  closedHistories: WeakSet<H>,
) =>
  Effect.fnUntraced(function* (filePath: string, history: H) {
    if (closedHistories.has(history)) return;
    const update = history.persistenceUpdate(persistedHistory.get(history));
    if (update.data.length === 0) return;
    persistedHistory.delete(history);
    yield* fileSystem
      .writeFileString(filePath, update.data, { flag: update.append ? "a" : "w" })
      .pipe(
        historyWrites.withPermits(1),
        Effect.tap(() => Effect.sync(() => persistedHistory.set(history, update.cursor))),
        Effect.timeoutOption("500 millis"),
        Effect.ignore,
      );
  });
