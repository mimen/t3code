// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- The undo window belongs to a screen, outside an Effect runtime.

import type { ChatAttachment } from "@t3tools/contracts";
import type { ProviderUserInputAnswers } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { ForkInboxEntry } from "./forkInboxList.ts";

/** How long an answer waits before it leaves, so it can be taken back. */
const FORK_INBOX_UNDO_WINDOW_MS = 6_000;

export type ForkInboxSubmissionKind =
  | "answer"
  | "dismiss"
  | "send"
  | "reply"
  | "thread"
  | "more"
  | "less"
  | "done";

/** What the user did with a question, for whoever still shows it. */
export interface ForkInboxSubmitted {
  readonly kind: "answer" | "dismiss";
  readonly about: Pick<
    ForkInboxEntry,
    "environmentId" | "threadId" | "key" | "itemId" | "version" | "title"
  >;
  readonly answers?: ProviderUserInputAnswers | undefined;
  readonly at: string;
}

export interface ForkInboxPending {
  readonly id: string;
  readonly closes: readonly string[];
  readonly kind: ForkInboxSubmissionKind;
  readonly label: string;
  /** The undo window is over, and it waits for its machine to come back. */
  readonly held?: true;
}

/**
 * How one attempt ended. `unreached` never left this device. `unknown` may have arrived, so it is
 * only ever repeated as the same command, which the server runs once.
 */
export type ForkInboxOutcome =
  | { readonly type: "sent" }
  | {
      readonly type: "refused" | "unreached" | "unknown";
      readonly error: string | null;
    };

/** Words the user typed about an item. They leave at once and stay on screen until they are there. */
export interface ForkInboxMessage {
  /** The item, by `forkInboxTalkId`. */
  readonly about: string;
  readonly messageId: string;
  readonly text: string;
  readonly at: string;
  readonly attachments?: readonly ChatAttachment[] | undefined;
}
export interface ForkInboxOutgoing extends ForkInboxMessage {
  /** The submission that carries it. */
  readonly id: string;
  /** `held` waits for its machine. `failed` waits for the user. */
  readonly phase: "sending" | "held" | "failed" | "sent";
  readonly error?: string | undefined;
  /** It certainly never arrived, so it can be changed and sent as something new. */
  readonly editable: boolean;
}

export interface ForkInboxSubmission<Job> {
  readonly message?: ForkInboxMessage | undefined;
  readonly kind: ForkInboxSubmissionKind;
  readonly label: string;
  /** What it closes, by version. It leaves the list now and comes back if this does not go through. */
  readonly closes: readonly string[];
  /** The entry stays open on the server, as a draft does while its bot reads a reply. */
  readonly staysOpen?: boolean | undefined;
  /** Kept with the first of what it closes. */
  readonly submitted?: ForkInboxSubmitted | undefined;
  /** Resolves once the list was read again after the attempt. */
  readonly dispatch: () => Promise<ForkInboxOutcome>;
  /** The same submission as data, so it outlives the app. Without it, it lives in memory only. */
  readonly job?: Job | undefined;
}

export interface ForkInboxSavedSubmission<Job> {
  readonly message?: ForkInboxMessage | undefined;
  readonly id: string;
  readonly kind: ForkInboxSubmissionKind;
  readonly label: string;
  readonly closes: readonly string[];
  readonly staysOpen?: boolean | undefined;
  readonly submitted?: ForkInboxSubmitted | undefined;
  readonly job: Job;
  /** It was handed to the connection at least once, so it can no longer be taken back. */
  readonly attempted: boolean;
}

export interface ForkInboxSessionState {
  /** Versions of entries this client closed. */
  readonly closed: ReadonlySet<string>;
  /** What this client did with a question, by version, for as long as it was not undone or refused. */
  readonly submitted: ReadonlyMap<string, ForkInboxSubmitted>;
  /** Why an entry came back, by version. */
  readonly errors: ReadonlyMap<string, string>;
  /** What can still be taken back, oldest first. */
  readonly pending: readonly ForkInboxPending[];
  /** The entry an undo brought back, for the page to open again. */
  readonly returned: string | null;
  /** What the user wrote about items, oldest first. */
  readonly outgoing: readonly ForkInboxOutgoing[];
}

interface Waiting<Job> {
  readonly submission: ForkInboxSubmission<Job>;
  timer: ReturnType<typeof setTimeout> | null;
  phase: "window" | "held" | "sending" | "failed";
  attempted: boolean;
  error?: string | undefined;
  /** An attempt got no reply, so the server may have it. */
  uncertain?: boolean;
}

const isEditable = <Job>({ phase, attempted, uncertain }: Waiting<Job>) =>
  !uncertain && (phase === "failed" || (phase === "held" && !attempted));

/** The item may be read a moment after its list was, so what was sent stays known for a while. */
const SENT_KEPT = 20;

/** What a client that keeps submissions across restarts and lost connections supplies. */
export interface ForkInboxHolding<Job> {
  /** Resolves once stored. Nothing is sent before what it would take to repeat it is stored. */
  readonly save: (submissions: readonly ForkInboxSavedSubmission<Job>[]) => Promise<void>;
  /** Whether the machines it goes to are connected. */
  readonly reachable: (job: Job) => boolean;
  readonly replay: (
    job: Job,
    submission: { readonly label: string; readonly closes: readonly string[] },
  ) => Promise<ForkInboxOutcome>;
  /** Whether any version it closed is still open in the list as last read. */
  readonly stillOpen: (closes: readonly string[]) => boolean;
  readonly retryMs?: number;
}

const EMPTY: ForkInboxSessionState = {
  closed: new Set(),
  submitted: new Map(),
  errors: new Map(),
  pending: [],
  returned: null,
  outgoing: [],
};

const withSubmitted = (
  known: ForkInboxSessionState["submitted"],
  made: readonly Pick<ForkInboxSubmission<never>, "closes" | "submitted">[],
) =>
  new Map([
    ...known,
    ...made.flatMap(({ closes: [id], submitted }) =>
      id !== undefined && submitted ? [[id, submitted] as const] : [],
    ),
  ]);

/**
 * Submissions wait out the undo window in the order they were made. Each leaves once: undoing takes
 * it out, and flushing sends whatever still waits. With `holding`, one that finds no connection
 * waits for it rather than coming back, and one the app closed on is sent at the next start.
 */
export function createForkInboxSession<Job = never>(options: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly windowMs?: number;
  readonly holding?: ForkInboxHolding<Job>;
}) {
  const { registry, holding } = options;
  const windowMs = options.windowMs ?? FORK_INBOX_UNDO_WINDOW_MS;
  const stateAtom = Atom.make<ForkInboxSessionState>(EMPTY).pipe(
    Atom.keepAlive,
    Atom.withLabel("fork-inbox:session"),
  );
  const waiting = new Map<string, Waiting<Job>>();
  const stamp = Date.now().toString(36);
  let nextId = 0;
  let stored: Promise<void> = Promise.resolve();
  let retry: ReturnType<typeof setTimeout> | null = null;

  const update = (change: (state: ForkInboxSessionState) => Partial<ForkInboxSessionState>) =>
    registry.update(stateAtom, (state) => ({ ...state, ...change(state) }));

  const publish = () => {
    update((state) => ({
      pending: Array.from(waiting).flatMap(([id, { submission, phase, attempted }]) =>
        phase === "sending" || attempted || submission.message
          ? []
          : [
              {
                id,
                kind: submission.kind,
                label: submission.label,
                closes: submission.closes,
                ...(phase === "held" ? { held: true as const } : {}),
              },
            ],
      ),
      outgoing: [
        ...state.outgoing.filter(({ id, phase }) => phase === "sent" && !waiting.has(id)),
        ...Array.from(waiting).flatMap(([id, entry]) =>
          entry.submission.message
            ? [
                {
                  ...entry.submission.message,
                  id,
                  phase: entry.phase === "window" ? ("sending" as const) : entry.phase,
                  editable: isEditable(entry),
                  ...(entry.error ? { error: entry.error } : {}),
                },
              ]
            : [],
        ),
      ],
    }));
    if (!holding) return;
    const saved = Array.from(waiting).flatMap(([id, { submission, attempted, phase }]) =>
      submission.job === undefined || phase === "failed"
        ? []
        : [
            {
              id,
              kind: submission.kind,
              label: submission.label,
              closes: submission.closes,
              ...(submission.staysOpen ? { staysOpen: true } : {}),
              ...(submission.message ? { message: submission.message } : {}),
              ...(submission.submitted ? { submitted: submission.submitted } : {}),
              job: submission.job,
              attempted,
            },
          ],
    );
    // One write at a time, so an older list never lands on a newer one.
    stored = stored.catch(() => undefined).then(() => holding.save(saved));
    // A failed write is the sender's to handle; it awaits `stored` itself.
    stored.catch(() => undefined);
  };

  const reopen = (closes: readonly string[], error: string | null) =>
    update((state) => {
      const errors = new Map(state.errors);
      for (const id of closes) {
        if (error) errors.set(id, error);
        else errors.delete(id);
      }
      return {
        closed: new Set([...state.closed].filter((id) => !closes.includes(id))),
        submitted: new Map([...state.submitted].filter(([id]) => !closes.includes(id))),
        errors,
        // A failure waits in the list. The user may be reading the next entry by now.
        returned: error === null ? (closes[0] ?? null) : state.returned,
      };
    });

  const finish = (id: string, { submission }: Waiting<Job>) => {
    waiting.delete(id);
    const { message } = submission;
    if (message)
      update((state) => ({
        outgoing: [
          ...state.outgoing,
          { ...message, id, phase: "sent" as const, editable: false },
        ].slice(-SENT_KEPT),
      }));
    publish();
    if (submission.staysOpen) return;
    // The list says what is open from here on. A failed delivery can bring a draft back.
    update((state) => ({
      closed: new Set([...state.closed].filter((closed) => !submission.closes.includes(closed))),
    }));
  };

  /** Out of reach, a returning connection resumes it. An attempt that failed also has to try again. */
  const hold = (entry: Waiting<Job>, failed: boolean) => {
    entry.phase = "held";
    publish();
    if (!failed || retry !== null || !holding) return;
    retry = setTimeout(() => {
      retry = null;
      resume();
    }, holding.retryMs ?? 15_000);
  };

  const send = async (id: string) => {
    const entry = waiting.get(id);
    if (!entry || entry.phase === "sending") return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    const { submission } = entry;
    const { job } = submission;
    const kept = holding !== undefined && job !== undefined;
    if (kept && !holding.reachable(job)) return hold(entry, false);
    const repeated = entry.attempted;
    entry.phase = "sending";
    entry.attempted = true;
    publish();
    // The mark that it may have left has to outlive the app before it leaves. Where it cannot be
    // stored, sending now still beats losing it.
    if (kept) await stored.catch(() => undefined);
    const outcome = await submission.dispatch();
    entry.uncertain ||= outcome.type === "unknown";
    if (outcome.type === "sent") return finish(id, entry);
    if (kept && outcome.type !== "refused") {
      if (outcome.type === "unreached") entry.attempted = repeated;
      return hold(entry, true);
    }
    if (submission.message) {
      entry.phase = "failed";
      entry.error = outcome.error ?? undefined;
      return publish();
    }
    // An earlier attempt with no reply can be the very thing that closed it.
    if (outcome.error === null || (kept && repeated && !holding.stillOpen(submission.closes)))
      return finish(id, entry);
    waiting.delete(id);
    publish();
    reopen(submission.closes, outcome.error);
  };

  /** Sends what waits for a connection, where there is one again. */
  function resume() {
    for (const [id, { phase }] of waiting) if (phase === "held") void send(id);
  }

  const takeBack = (id: string, entry: Waiting<Job>) => {
    if (entry.timer !== null) clearTimeout(entry.timer);
    waiting.delete(id);
    publish();
    reopen(entry.submission.closes, null);
  };
  /** Words go back to the reply box through `recall`, never through the answers' Undo. */
  const canTakeBack = ({ phase, attempted, submission }: Waiting<Job>) =>
    phase !== "sending" && !attempted && !submission.message;

  return {
    stateAtom,
    submit(submission: ForkInboxSubmission<Job>) {
      const id = `${stamp}-${++nextId}`;
      update((state) => {
        const errors = new Map(state.errors);
        for (const closed of submission.closes) errors.delete(closed);
        return {
          closed: new Set([...state.closed, ...submission.closes]),
          submitted: withSubmitted(state.submitted, [submission]),
          errors,
          returned: null,
        };
      });
      waiting.set(id, {
        submission,
        // Words are answered, not taken back: stopping the bot is their undo.
        timer: submission.message ? null : setTimeout(() => void send(id), windowMs),
        phase: "window",
        attempted: false,
      });
      publish();
      if (submission.message) void send(id);
    },
    /** Sends words again that did not go out. It is the same command, so they arrive once. */
    retry(id: string) {
      const entry = waiting.get(id);
      if (entry?.phase !== "failed") return;
      entry.error = undefined;
      entry.phase = "held";
      void send(id);
    },
    /** Drops words that did not go out, or are not out yet, and hands them back to be edited. */
    recall(id: string): string | null {
      const entry = waiting.get(id);
      if (!entry?.submission.message || !isEditable(entry)) return null;
      waiting.delete(id);
      publish();
      return entry.submission.message.text;
    },
    undoLatest() {
      const latest = [...waiting].findLast(([, entry]) => canTakeBack(entry));
      if (!latest) return false;
      takeBack(...latest);
      return true;
    },
    /** Takes back what closed only this version, unless it may have left already. */
    undo(closed: string) {
      const found = [...waiting].findLast(
        ([, entry]) =>
          canTakeBack(entry) &&
          entry.submission.closes.length === 1 &&
          entry.submission.closes[0] === closed,
      );
      if (!found) return false;
      takeBack(...found);
      return true;
    },
    flush() {
      for (const [id, { phase }] of waiting) if (phase === "window") void send(id);
    },
    resume,
    /** Takes in what an earlier run of the app left behind, and sends what it can. */
    restore(saved: readonly ForkInboxSavedSubmission<Job>[]) {
      if (!holding || saved.length === 0) return;
      const made = [...waiting];
      waiting.clear();
      for (const { id, job, attempted, ...submission } of saved)
        waiting.set(id, {
          submission: { ...submission, job, dispatch: () => holding.replay(job, submission) },
          timer: null,
          phase: "held",
          attempted,
        });
      for (const [id, entry] of made) waiting.set(id, entry);
      update((state) => ({
        closed: new Set([...state.closed, ...saved.flatMap(({ closes }) => closes)]),
        submitted: withSubmitted(state.submitted, saved),
      }));
      publish();
      resume();
    },
  };
}

export type ForkInboxSession<Job = never> = ReturnType<typeof createForkInboxSession<Job>>;
