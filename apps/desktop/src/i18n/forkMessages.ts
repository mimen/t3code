import { m as translate, type Msg } from "gt-i18n";
import { brandText } from "../../../../scripts/fork/brand.cjs";

// GT looks up the original message by its hash. Never rewrite substituted paths,
// server responses or user labels while branding the English fallback.
export function m<T extends string | Msg | null | undefined>(
  message: T,
  values?: Record<string, unknown>,
): T extends string | Msg ? string : T;
export function m(message: string | Msg | null | undefined, values?: Record<string, unknown>) {
  if (message == null) return message;
  if (typeof message === "string") return brandText(translate(message));
  const tree =
    typeof message.tree === "string"
      ? brandText(message.tree)
      : message.tree.map((node) => (typeof node === "string" ? brandText(node) : node));
  return translate({ ...message, tree }, values);
}
