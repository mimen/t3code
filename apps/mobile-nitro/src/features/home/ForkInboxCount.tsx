import { msg } from "gt-i18n";
import { Text } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";

export function ForkInboxCount({
  count,
  color,
}: {
  readonly count: number | undefined;
  readonly color: string;
}) {
  const m = useMessages();
  if (!count) return null;
  return (
    <Text fontSize={12} fontWeight="medium" color={color}>
      {m(msg("Inbox")) + " " + count}
    </Text>
  );
}
