// The RPCs the fork adds to rpc.ts, behind one import there.
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  ForkBotQuestionsError,
  ForkBotQuestionsInput,
  ForkBotQuestionsResult,
} from "./forkBotQuestions.ts";
import { ForkBotQueueResult, ForkBotsListResult } from "./forkBots.ts";
import {
  ForkCommaDraftActInput,
  ForkCommaDraftActResult,
  ForkCommaDraftError,
  ForkCommaDraftHistoryInput,
  ForkCommaDraftHistoryResult,
} from "./forkCommaDrafts.ts";
import {
  ForkInboxBriefingsInput,
  ForkInboxBriefingsResult,
  ForkInboxHistoryResult,
  ForkInboxItemInput,
  ForkInboxItemResult,
  ForkInboxListResult,
  ForkInboxReadError,
} from "./forkInboxList.ts";

export const METHODS = {
  // Bot files, and the queue of what bots wait on the user for.
  forkBotsList: "fork.bots.list",
  forkBotQueue: "fork.bots.queue",
  forkBotQuestions: "fork.bots.questions",
  forkInboxList: "fork.inbox.list",
  forkInboxItem: "fork.inbox.item",
  forkInboxHistory: "fork.inbox.history",
  forkInboxBriefings: "fork.inbox.briefings",
  forkCommaDraftHistory: "fork.commaDrafts.history",
  forkCommaDraftAct: "fork.commaDrafts.act",
} as const;

const WsForkBotsListRpc = Rpc.make(METHODS.forkBotsList, {
  payload: Schema.Struct({}),
  success: ForkBotsListResult,
  error: EnvironmentAuthorizationError,
});

const WsForkBotQueueRpc = Rpc.make(METHODS.forkBotQueue, {
  payload: Schema.Struct({}),
  success: ForkBotQueueResult,
  error: EnvironmentAuthorizationError,
});

const WsForkBotQuestionsRpc = Rpc.make(METHODS.forkBotQuestions, {
  payload: ForkBotQuestionsInput,
  success: ForkBotQuestionsResult,
  error: Schema.Union([ForkBotQuestionsError, EnvironmentAuthorizationError]),
});

const WsForkInboxListRpc = Rpc.make(METHODS.forkInboxList, {
  payload: Schema.Struct({}),
  success: ForkInboxListResult,
  error: Schema.Union([ForkInboxReadError, EnvironmentAuthorizationError]),
});
const WsForkInboxItemRpc = Rpc.make(METHODS.forkInboxItem, {
  payload: ForkInboxItemInput,
  success: ForkInboxItemResult,
  error: Schema.Union([ForkInboxReadError, EnvironmentAuthorizationError]),
});
const WsForkInboxHistoryRpc = Rpc.make(METHODS.forkInboxHistory, {
  payload: Schema.Struct({}),
  success: ForkInboxHistoryResult,
  error: Schema.Union([ForkInboxReadError, EnvironmentAuthorizationError]),
});
const WsForkInboxBriefingsRpc = Rpc.make(METHODS.forkInboxBriefings, {
  payload: ForkInboxBriefingsInput,
  success: ForkInboxBriefingsResult,
  error: Schema.Union([ForkInboxReadError, EnvironmentAuthorizationError]),
});

const WsForkCommaDraftHistoryRpc = Rpc.make(METHODS.forkCommaDraftHistory, {
  payload: ForkCommaDraftHistoryInput,
  success: ForkCommaDraftHistoryResult,
  error: Schema.Union([ForkCommaDraftError, EnvironmentAuthorizationError]),
});

const WsForkCommaDraftActRpc = Rpc.make(METHODS.forkCommaDraftAct, {
  payload: ForkCommaDraftActInput,
  success: ForkCommaDraftActResult,
  error: Schema.Union([ForkCommaDraftError, EnvironmentAuthorizationError]),
});

export const RPCS = [
  WsForkBotsListRpc,
  WsForkBotQueueRpc,
  WsForkBotQuestionsRpc,
  WsForkInboxListRpc,
  WsForkInboxItemRpc,
  WsForkInboxHistoryRpc,
  WsForkInboxBriefingsRpc,
  WsForkCommaDraftHistoryRpc,
  WsForkCommaDraftActRpc,
] as const;
