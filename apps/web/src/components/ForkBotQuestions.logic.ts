import {
  type ForkBotAskItem,
  type ForkBotItem,
  forkBotItemDueMs,
  isForkBotAskItem,
  isForkBotItemSnoozed,
  type OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import { create } from "zustand";

interface CardSource {
  readonly environmentId: string;
  readonly threadId: string;
  readonly botId: string;
}

interface PickerSource extends CardSource {
  readonly createdAt: string;
  readonly questions: ReadonlyArray<{ readonly header: string; readonly question: string }>;
}

/** An open Comma draft a bot wrote, which goes out or not with the card it sits on. */
interface DraftSource extends CardSource {
  readonly turnItemId: string;
  readonly createdAt: string;
  readonly text: string;
}

/** A queue item a bot reported, with its thread. */
export interface ForkBotLoggedItem extends CardSource {
  readonly item: ForkBotItem;
}

/** A logged decide the user can answer here, because it carries its question and options. */
export type ForkBotLoggedAsk<I extends ForkBotLoggedItem> = I & { readonly item: ForkBotAskItem };

interface CardExtras<D extends DraftSource> {
  readonly due: number | null;
  readonly followUpTo: string | null;
  readonly drafts: readonly D[];
}

export type ForkBotCard<
  P extends PickerSource,
  I extends ForkBotLoggedItem,
  D extends DraftSource,
> =
  | (P & { readonly kind: "picker" } & CardExtras<D>)
  | (ForkBotLoggedAsk<I> & { readonly kind: "item" } & CardExtras<D>)
  | (D & { readonly kind: "draft" } & CardExtras<D>);

const key = (environmentId: string, id: string) => `${environmentId}\n${id}`;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a picker names the item by id, so "ADS-3" matches "ADS-3: ship it?" but not "ADS-30". */
export function pickerNamesItem(picker: PickerSource, id: string): boolean {
  const pattern = new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(id)}(?![A-Za-z0-9])`);
  return picker.questions.some(
    (question) => pattern.test(question.header) || pattern.test(question.question),
  );
}

/**
 * Cards grouped by bot thread: one per open picker, unnamed logged ask, and draft no later picker
 * takes. Due cards first, then follow-ups to answers given here, then sidebar order. Unquestioned
 * decides are only counted, in `olderAsks`, and `do` items stay out.
 */
export function buildForkBotCards<
  P extends PickerSource,
  I extends ForkBotLoggedItem,
  D extends DraftSource,
>(
  pickers: readonly P[],
  items: readonly I[],
  drafts: readonly D[],
  input: {
    /** Bot threads keyed `environmentId\nthreadId`, in sidebar order. */
    readonly sidebarOrder: readonly string[];
    readonly answeredBots: ReadonlyMap<string, AnsweredBot>;
    readonly answeredItems: ReadonlySet<string>;
    readonly nowMs: number;
  },
) {
  const sameThread = (left: CardSource, right: CardSource) =>
    left.environmentId === right.environmentId && left.threadId === right.threadId;
  const dueOf = (item: ForkBotItem) => (item.due === undefined ? null : forkBotItemDueMs(item.due));
  const followUpTo = (source: CardSource) =>
    input.answeredBots.get(key(source.environmentId, source.botId))?.header ?? null;
  const namedByPicker = (entry: I) =>
    pickers.some((picker) => sameThread(entry, picker) && pickerNamesItem(picker, entry.item.id));
  const unanswered = items.filter(
    (entry) => entry.item.kind === "decide" && !input.answeredItems.has(forkBotItemKey(entry)),
  );
  const snoozed = unanswered
    .filter((entry) => isForkBotItemSnoozed(entry.item, input.nowMs))
    .toSorted(
      (left, right) =>
        Date.parse(left.item.snoozedUntil ?? "") - Date.parse(right.item.snoozedUntil ?? ""),
    );
  const open = unanswered.filter(
    (entry) => !isForkBotItemSnoozed(entry.item, input.nowMs) && !namedByPicker(entry),
  );

  const pickerOf = (draft: D) => {
    const after = pickers.filter(
      (picker) =>
        sameThread(picker, draft) && Date.parse(picker.createdAt) >= Date.parse(draft.createdAt),
    );
    return after.toSorted((left, right) => left.createdAt.localeCompare(right.createdAt))[0];
  };
  const draftsOf = new Map<P | undefined, D[]>();
  for (const draft of drafts) {
    const picker = pickerOf(draft);
    draftsOf.set(picker, [...(draftsOf.get(picker) ?? []), draft]);
  }

  const pickerCards = pickers.map((picker) => {
    const dues = items.flatMap((entry) =>
      sameThread(entry, picker) && pickerNamesItem(picker, entry.item.id)
        ? (dueOf(entry.item) ?? [])
        : [],
    );
    return {
      ...picker,
      kind: "picker" as const,
      due: dues.length > 0 ? Math.min(...dues) : null,
      followUpTo: followUpTo(picker),
      drafts: draftsOf.get(picker) ?? [],
    };
  });
  const draftCards = (draftsOf.get(undefined) ?? []).map((draft) => ({
    ...draft,
    kind: "draft" as const,
    due: null,
    followUpTo: followUpTo(draft),
    drafts: [draft],
  }));
  const itemCards = open.flatMap((entry) =>
    isForkBotAskItem(entry.item)
      ? [
          {
            ...(entry as ForkBotLoggedAsk<I>),
            kind: "item" as const,
            due: dueOf(entry.item),
            followUpTo: followUpTo(entry),
            drafts: [],
          },
        ]
      : [],
  );

  const position = new Map(input.sidebarOrder.map((threadKey, index) => [threadKey, index]));
  const sorted = [...pickerCards, ...itemCards, ...draftCards]
    .map((card) => ({
      card,
      tier: card.due !== null ? 0 : card.followUpTo !== null ? 1 : 2,
      position: position.get(key(card.environmentId, card.threadId)) ?? Infinity,
      createdAt: card.kind === "picker" ? card.createdAt : "",
    }))
    .toSorted(
      (left, right) =>
        left.tier - right.tier ||
        (left.card.due ?? 0) - (right.card.due ?? 0) ||
        (left.tier === 1 ? 0 : left.position - right.position) ||
        left.createdAt.localeCompare(right.createdAt),
    )
    .map(({ card }) => card as ForkBotCard<P, I, D>);

  // Each bot thread's cards in a group, placed where its first card sorts.
  const groups = new Map<string, Array<ForkBotCard<P, I, D>>>();
  for (const card of sorted) {
    const threadKey = key(card.environmentId, card.threadId);
    groups.set(threadKey, [...(groups.get(threadKey) ?? []), card]);
  }
  return {
    groups: [...groups.values()],
    /** Decides logged before they carried a question, which their bot has to ask again. */
    olderAsks: open.filter((entry) => !isForkBotAskItem(entry.item)),
    /** Asks the user snoozed past `nowMs`, which have no card: soonest to return first. */
    snoozed,
  };
}

/**
 * Cards in the order the page already shows them, new ones at the bottom, so nothing moves under
 * the user. `order` keeps keys of cards that left, so a card handed back after a failed send
 * returns to its place. Each run of one bot thread's cards is a group.
 */
export function holdForkBotCardOrder<C extends CardSource>(
  shown: readonly string[],
  cards: readonly C[],
  cardKey: (card: C) => string,
) {
  const byKey = new Map(cards.map((card) => [cardKey(card), card]));
  const shownSet = new Set(shown);
  const order = [...shown, ...[...byKey.keys()].filter((cardKey) => !shownSet.has(cardKey))];
  const groups: C[][] = [];
  for (const cardKey of order) {
    const card = byKey.get(cardKey);
    if (card === undefined) continue;
    const last = groups.at(-1);
    if (
      last &&
      key(last[0]!.environmentId, last[0]!.threadId) === key(card.environmentId, card.threadId)
    ) {
      last.push(card);
    } else {
      groups.push([card]);
    }
  }
  return { order, groups };
}

/** An option the bot marked as its pick, which the card lists first. */
export function recommendedFirst<T extends { readonly label: string }>(options: readonly T[]) {
  const recommended = (option: T) => /\(recommended\)/i.test(option.label);
  return options.toSorted((left, right) => Number(recommended(right)) - Number(recommended(left)));
}

/** A logged ask as the one question its card shows, headed by the bot's id for it. */
export function forkBotAskQuestion(item: ForkBotAskItem): OrchestrationV2UserInputQuestion {
  return {
    id: item.id,
    header: item.id,
    question: item.question,
    options: item.options,
    ...(item.multiSelect === undefined ? {} : { multiSelect: item.multiSelect }),
    allowCustomAnswer: true,
  };
}

/** The line that answers a logged ask: the bot reads which item it settles from the id. */
export function forkBotItemAnswer(id: string, answer: string | readonly string[]) {
  return `${id}: ${typeof answer === "string" ? answer.trim() : answer.join(", ")}`;
}

interface BatchedAnswer {
  readonly text: string;
  /** Called once the batch went out, with the error when it did not. */
  readonly settle: (error: string | null) => void;
}

/**
 * Answers to one bot thread that arrive within `windowMs` of each other leave as one message, one
 * answer per line, so the bot wakes once for all of them.
 */
export function createForkBotAnswerBatcher(windowMs: number) {
  const batches = new Map<
    string,
    { readonly answers: readonly BatchedAnswer[]; readonly timer: ReturnType<typeof setTimeout> }
  >();
  return (
    threadKey: string,
    answer: BatchedAnswer,
    send: (text: string) => Promise<string | null>,
  ) => {
    const batch = batches.get(threadKey);
    if (batch) clearTimeout(batch.timer);
    const answers = [...(batch?.answers ?? []), answer];
    const timer = setTimeout(() => {
      batches.delete(threadKey);
      void send(answers.map((queued) => queued.text).join("\n")).then((error) => {
        for (const queued of answers) queued.settle(error);
      });
    }, windowMs);
    batches.set(threadKey, { answers, timer });
  };
}

interface AnsweredBot {
  /** The answered card's first question header, or the item id, which a follow-up names. */
  readonly header: string;
}

/**
 * What this tab answered in the view. A card leaves the moment it is submitted and comes back with
 * the error only if the answer fails to send; a bot's next picker reads as a follow-up.
 */
export const useForkBotQuestionsSession = create<{
  readonly answeredBots: ReadonlyMap<string, AnsweredBot>;
  readonly answeredRequests: ReadonlySet<string>;
  readonly answeredItems: ReadonlySet<string>;
  /** Logged asks answered and waiting in a batch to go out, already off the page. */
  readonly sendingItems: ReadonlySet<string>;
  readonly answeredDrafts: ReadonlySet<string>;
  /** The user's edits and Send or Don't send pick, by draft key, kept while a card is away. */
  readonly draftChoices: ReadonlyMap<string, ForkBotDraftChoice & { readonly base: string }>;
  /** Send failures, by request, item, or draft key. */
  readonly errors: ReadonlyMap<string, string>;
}>(() => ({
  answeredBots: new Map(),
  answeredRequests: new Set(),
  answeredItems: new Set(),
  sendingItems: new Set(),
  answeredDrafts: new Set(),
  draftChoices: new Map(),
  errors: new Map(),
}));

const withoutKey = <T>(collection: ReadonlyMap<string, T>, itemKey: string) => {
  const next = new Map(collection);
  next.delete(itemKey);
  return next;
};
const withoutMember = (collection: ReadonlySet<string>, itemKey: string) => {
  const next = new Set(collection);
  next.delete(itemKey);
  return next;
};

interface PickerAnswer {
  readonly environmentId: string;
  readonly botId: string;
  readonly requestId: string;
  readonly questions: ReadonlyArray<{ readonly header: string }>;
}

/** Takes the picker off the page as the answer leaves. */
export function markForkBotQuestionAnswered(question: PickerAnswer) {
  const requestKey = forkBotRequestKey(question);
  useForkBotQuestionsSession.setState((state) => ({
    answeredRequests: new Set(state.answeredRequests).add(requestKey),
    errors: withoutKey(state.errors, requestKey),
  }));
}

/** The answer landed, so the bot's next picker reads as a follow-up; or it failed and the card returns. */
export function settleForkBotQuestion(question: PickerAnswer, error: string | null) {
  const requestKey = forkBotRequestKey(question);
  useForkBotQuestionsSession.setState((state) =>
    error === null
      ? {
          answeredBots: new Map(state.answeredBots).set(
            key(question.environmentId, question.botId),
            { header: question.questions[0]?.header ?? "" },
          ),
        }
      : {
          answeredRequests: withoutMember(state.answeredRequests, requestKey),
          errors: new Map(state.errors).set(requestKey, error),
        },
  );
}

export function markForkBotItemSending(entry: ForkBotLoggedItem) {
  const itemKey = forkBotItemKey(entry);
  useForkBotQuestionsSession.setState((state) => ({
    sendingItems: new Set(state.sendingItems).add(itemKey),
    errors: withoutKey(state.errors, itemKey),
  }));
}

/** The batch carrying this answer went out, or failed and hands the card back with the error. */
export function settleForkBotItem(entry: ForkBotLoggedItem, error: string | null) {
  const itemKey = forkBotItemKey(entry);
  useForkBotQuestionsSession.setState((state) => {
    const sendingItems = withoutMember(state.sendingItems, itemKey);
    if (error !== null) {
      return { sendingItems, errors: new Map(state.errors).set(itemKey, error) };
    }
    return {
      sendingItems,
      answeredBots: new Map(state.answeredBots).set(key(entry.environmentId, entry.botId), {
        header: entry.item.id,
      }),
      answeredItems: new Set(state.answeredItems).add(itemKey),
    };
  });
}

export const forkBotRequestKey = (question: {
  readonly environmentId: string;
  readonly requestId: string;
}) => key(question.environmentId, question.requestId);

/** Includes the question, so a bot that asks again under the same id gets a fresh card. */
export const forkBotItemKey = (entry: ForkBotLoggedItem) =>
  [entry.environmentId, entry.threadId, entry.item.id, entry.item.question ?? ""].join("\n");

export const forkBotDraftKey = (draft: {
  readonly environmentId: string;
  readonly turnItemId: string;
}) => key(draft.environmentId, draft.turnItemId);

export interface ForkBotDraftChoice {
  readonly text: string;
  /** `null` until the user picks Send or Don't send. */
  readonly send: boolean | null;
}

/** The user's choice for a draft; a new text from Comma starts it over. */
export function forkBotDraftChoice(
  choices: ReadonlyMap<string, ForkBotDraftChoice & { readonly base: string }>,
  draft: DraftSource,
): ForkBotDraftChoice {
  const stored = choices.get(forkBotDraftKey(draft));
  return stored !== undefined && stored.base === draft.text
    ? stored
    : { text: draft.text, send: null };
}

export function setForkBotDraftChoice(draft: DraftSource, change: Partial<ForkBotDraftChoice>) {
  useForkBotQuestionsSession.setState((state) => ({
    draftChoices: new Map(state.draftChoices).set(forkBotDraftKey(draft), {
      ...forkBotDraftChoice(state.draftChoices, draft),
      ...change,
      base: draft.text,
    }),
  }));
}

/** Takes a card's drafts off the page as they go out. */
export function markForkBotDraftsSubmitted(drafts: readonly DraftSource[], cardKey: string) {
  useForkBotQuestionsSession.setState((state) => ({
    answeredDrafts: new Set([...state.answeredDrafts, ...drafts.map(forkBotDraftKey)]),
    errors: withoutKey(state.errors, cardKey),
  }));
}

/** Hands back the drafts that did not go out, with the error on their card. */
export function returnForkBotDrafts(
  drafts: readonly DraftSource[],
  cardKey: string,
  error: string,
) {
  const returned = new Set(drafts.map(forkBotDraftKey));
  useForkBotQuestionsSession.setState((state) => ({
    answeredDrafts: new Set([...state.answeredDrafts].filter((draft) => !returned.has(draft))),
    errors: new Map(state.errors).set(cardKey, error),
  }));
}
