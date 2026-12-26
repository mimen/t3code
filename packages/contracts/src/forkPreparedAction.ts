import * as Schema from "effect/Schema";
import { canonicalJsonDigest } from "./canonicalDigest.ts";
import { PositiveInt, RuntimeRequestId } from "./baseSchemas.ts";

// No terminal input, invisible formatting, generated sign-in links or literal credentials.
const visible = Schema.String.check(
  Schema.isMaxLength(768),
  Schema.isPattern(/^[!-~][ -~]*$/),
  Schema.makeFilter(
    (value) =>
      !/[^ -~]|https?:\/\/|\b(?:bearer|password|secret|token|passphrase|api[-_]?key|authorization|otp|pin)(?:\s+|=|:)|(?:^|\s)[A-Za-z0-9_]*(?:TOKEN|PASSWORD|SECRET|API_KEY)=|(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w-]{12,}/i.test(
        value,
      ),
    { expected: "one printable line without credentials or URLs" },
  ),
);

export const ForkPreparedAction = Schema.Struct({
  command: visible,
  cwd: visible.check(Schema.isPattern(/^\//)),
  verify: Schema.optional(visible),
  expiresAt: Schema.optional(
    Schema.String.check(
      Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/),
      Schema.makeFilter((value) => Number.isFinite(Date.parse(value))),
    ),
  ),
});
export type ForkPreparedAction = typeof ForkPreparedAction.Type;

export const ForkInboxActionTarget = Schema.Struct({
  requestId: RuntimeRequestId,
  revision: PositiveInt,
});

// Older servers ignore extra write fields. Never put an executable line on the wire.
export const forkPreparedActionData = (action: ForkPreparedAction) =>
  "t3-inbox-" + canonicalJsonDigest(action);
