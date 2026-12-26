// What the fork adds to settings.ts, behind one import there.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TrimmedString } from "./baseSchemas.ts";
import { FORK_BOT_DEFAULT_FALLBACKS } from "./forkBots.ts";
import { FORK_TEXT_GENERATION_DEFAULT_FALLBACKS } from "./forkTextGeneration.ts";
import { ModelSelection } from "./modelSelection.ts";

export const ClientFields = {
  // The bot rows' own layout, stored like `sidebarRowLayout`. V2 dropped layouts saved
  // against the first, three-line default.
  forkBotRowLayoutV2: Schema.Record(Schema.String, Schema.Array(Schema.String)).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
};

export const ServerFields = {
  /** Folder of bot briefs, one `<botId>.md` each; empty turns bots off. */
  forkBotsDirectory: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Where a bot runs while its subscription is limited, in order; empty waits. */
  forkBotFallbacks: Schema.Array(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed([...FORK_BOT_DEFAULT_FALLBACKS])),
  ),
  /** The hub every bot run is posted to; empty turns posting off. */
  forkBotHubUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** The hub bearer, or an `op://` reference the server reads with `op read`. */
  forkBotHubBearer: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** The thread told of each new top-level thread; empty turns it off. */
  forkNewThreadNotifyThreadId: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Backup models tried in order when the primary text generation model is unavailable, out of usage, or fails. */
  forkTextGenerationFallbacks: Schema.Array(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed([...FORK_TEXT_GENERATION_DEFAULT_FALLBACKS])),
  ),
};

export const ServerPatchFields = {
  // Where bot briefs live, and the hub their runs are posted to.
  forkBotsDirectory: Schema.optionalKey(TrimmedString),
  forkBotFallbacks: Schema.optionalKey(Schema.Array(ModelSelection)),
  forkBotHubUrl: Schema.optionalKey(TrimmedString),
  forkBotHubBearer: Schema.optionalKey(TrimmedString),
  forkNewThreadNotifyThreadId: Schema.optionalKey(TrimmedString),
  forkTextGenerationFallbacks: Schema.optionalKey(Schema.Array(ModelSelection)),
};
