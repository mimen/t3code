import { useAtomValue } from "@effect/atom-react";
import { botSymbol } from "./forkBotPlatform";
import { forkSampleOwner } from "@t3tools/client-runtime/thread-row-layout";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ForkBot } from "@t3tools/contracts/forkBots";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useThreadShell } from "../../state/entities";
import { forkBotOf } from "../../state/forkBots";
import { forkBotIconInPlace } from "./forkThreadRow";

export function ForkBotIcon(props: {
  readonly bot: Pick<ForkBot, "icon" | "color"> | null;
  readonly size?: number;
}) {
  return (
    <SymbolView
      name={botSymbol(props.bot?.icon)}
      size={props.size ?? 16}
      type="monochrome"
      {...(props.bot?.color === undefined
        ? { tintColorClassName: "accent-foreground-muted" }
        : { tintColor: props.bot.color })}
    />
  );
}

/** fork: bots. A bot listed with the user's threads keeps its own icon there. */
export function ForkThreadBotMark(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
}) {
  return <ForkBotIcon bot={useAtomValue(forkBotOf(props))} size={16} />;
}

/** A row's title with its bot's icon before it. */
export function ForkBotTitle(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="flex-row items-center gap-2">
      <ForkThreadBotMark environmentId={props.environmentId} botId={props.botId} />
      {props.children}
    </View>
  );
}

interface OwnerProps {
  readonly environmentId: EnvironmentId;
  readonly ownerId: ThreadId;
}

function useOwner({ environmentId, ownerId }: OwnerProps) {
  const owner = useThreadShell({ environmentId, threadId: ownerId });
  const file = useAtomValue(forkBotOf({ environmentId, botId: owner?.botId ?? "" }));
  const bot = file ?? forkSampleOwner(ownerId);
  const name = bot?.name ?? owner?.title;
  return name === undefined ? null : { bot, name };
}

function OwnerChip(props: OwnerProps & { readonly overlaps: boolean }) {
  const owner = useOwner(props);
  return owner === null ? null : (
    <View
      className="h-5 w-5 items-center justify-center rounded-full border border-foreground/15 bg-background"
      style={props.overlaps ? { marginLeft: -4 } : undefined}
    >
      <ForkBotIcon bot={owner.bot} size={12} />
    </View>
  );
}

function OwnerName(props: OwnerProps & { readonly first: boolean }) {
  const owner = useOwner(props);
  return owner === null ? null : `${props.first ? "" : ", "}${owner.name}`;
}

/** fork: owner-item. The bots that own a thread, stacked. A tap shows their names. */
export function ForkThreadOwners(props: {
  readonly environmentId: EnvironmentId;
  readonly ownerIds: readonly ThreadId[];
  readonly names: boolean;
  readonly textClassName: string;
  readonly interactive: boolean;
}) {
  const gt = useGT();
  const [opened, setOpened] = useState(false);
  const { environmentId, ownerIds } = props;
  return (
    <Pressable
      accessibilityLabel={gt`Show collaborators`}
      accessibilityRole="button"
      className="min-w-0 flex-row items-center gap-1.5"
      disabled={!props.interactive || props.names}
      hitSlop={6}
      onPress={() => setOpened((value) => !value)}
      style={{ marginVertical: -2 }}
    >
      <View className="flex-row">
        {ownerIds.map((ownerId, index) => (
          <OwnerChip
            key={ownerId}
            environmentId={environmentId}
            ownerId={ownerId}
            overlaps={index > 0}
          />
        ))}
      </View>
      {props.names || opened ? (
        <Text className={`shrink text-xs ${props.textClassName}`} numberOfLines={1}>
          {ownerIds.map((ownerId, index) => (
            <OwnerName
              key={ownerId}
              environmentId={environmentId}
              ownerId={ownerId}
              first={index === 0}
            />
          ))}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function ForkComposerBotMark(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
}) {
  return (
    <View className="size-6 items-center justify-center rounded-full border border-subtle">
      <ForkThreadBotMark {...props} />
    </View>
  );
}

/** The bot's icon where a card's project icon goes, for a row that shows it there. */
export function forkBotInPlace(
  row: Parameters<typeof forkBotIconInPlace>[0],
  metrics: { readonly projectIconSize: number },
) {
  const { environmentId, botId } = row.thread;
  return botId && forkBotIconInPlace(row) ? (
    <View className="items-center" style={{ width: metrics.projectIconSize }}>
      <ForkThreadBotMark environmentId={environmentId} botId={botId} />
    </View>
  ) : undefined;
}
