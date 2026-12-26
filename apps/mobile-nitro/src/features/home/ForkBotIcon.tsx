import { androidBotSymbol } from "@t3tools/client-runtime/state/fork-bots-phone";
import { pierreSymbolIcons } from "../../ui/icons/pierreSymbols.ts";
import { forkBotSymbol } from "@t3tools/client-runtime/state/fork-bots-section";
import { forkSampleOwner } from "@t3tools/client-runtime/thread-row-layout";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ForkBot } from "@t3tools/contracts/forkBots";
import { useAtomValue } from "@effect/atom-react";
import { themeColorWithAlpha } from "@t3tools/shared/mobileTheme";
import { Platform } from "nitro-ui-core";
import { Text, View } from "nitro-ui-renderer";
import { type ReactNode, useState } from "react";
import { useForkBot } from "../../state/forkBots.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

export function ForkBotIcon(props: {
  readonly bot: Pick<ForkBot, "icon" | "color"> | null;
  readonly size?: number;
  readonly opacity?: number;
}) {
  const theme = useTheme();
  const symbol = forkBotSymbol(props.bot?.icon);
  return (
    <Icon
      name={
        Platform.OS === "android"
          ? androidBotSymbol(symbol, (name) => !!pierreSymbolIcons[name])
          : (symbol ?? "robot")
      }
      size={props.size ?? 16}
      color={props.bot?.color ?? theme.muted}
      opacity={props.opacity ?? 1}
    />
  );
}

/** A bot listed with the user's threads keeps its own icon there. */
export function ForkThreadBotMark(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
}) {
  return <ForkBotIcon bot={useForkBot(props.environmentId, props.botId)} />;
}

const TITLE_LAYOUT = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  gap: 8,
  flexShrink: 1,
};
/** A row's title with its bot's icon before it. */
export function ForkBotTitle(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly children: ReactNode;
}) {
  return (
    <View layout={TITLE_LAYOUT}>
      <ForkThreadBotMark environmentId={props.environmentId} botId={props.botId} />
      {props.children}
    </View>
  );
}

const CHIP_LAYOUT = {
  width: 20,
  height: 20,
  alignItems: "center" as const,
  justifyContent: "center" as const,
  borderWidth: 1,
};
const OVERLAPPING_CHIP_LAYOUT = { ...CHIP_LAYOUT, marginLeft: -4 };
const STACK_LAYOUT = { flexDirection: "row" as const };
const OWNERS_LAYOUT = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  flexShrink: 1,
  gap: 6,
  marginTop: -2,
  marginBottom: -2,
};
const OWNER_NAMES_LAYOUT = { flexDirection: "row" as const, flexShrink: 1 };
const OWNER_NAME_LAYOUT = { flexShrink: 1 };

interface OwnerProps {
  readonly environmentId: EnvironmentId;
  readonly ownerId: ThreadId;
}

function useOwner({ environmentId, ownerId }: OwnerProps) {
  const owner = useAtomValue(
    environmentThreadShells.threadShellAtom({ environmentId, threadId: ownerId }),
  );
  const bot = useForkBot(environmentId, owner?.botId ?? "") ?? forkSampleOwner(ownerId);
  const name = bot?.name ?? owner?.title;
  return name === undefined ? null : { bot, name };
}

function OwnerChip(props: OwnerProps & { readonly overlaps: boolean; readonly opacity: number }) {
  const theme = useTheme();
  const owner = useOwner(props);
  return owner === null ? null : (
    <View
      layout={props.overlaps ? OVERLAPPING_CHIP_LAYOUT : CHIP_LAYOUT}
      style={{
        background: theme.screen,
        borderColor: themeColorWithAlpha(theme.foreground, 0.15),
        cornerRadius: 10,
      }}
    >
      <ForkBotIcon bot={owner.bot} size={12} opacity={props.opacity} />
    </View>
  );
}

function OwnerName(props: OwnerProps & { readonly first: boolean; readonly color: string }) {
  const owner = useOwner(props);
  return owner === null ? null : (
    <Text
      fontSize={13}
      color={props.color}
      numberOfLines={1}
      iosRenderer="core-text"
      layout={OWNER_NAME_LAYOUT}
    >
      {props.first ? owner.name : `, ${owner.name}`}
    </Text>
  );
}

/** fork: owner-item. The bots that own a thread, stacked. A tap shows their names. */
export function ForkThreadOwners(props: {
  readonly environmentId: EnvironmentId;
  readonly ownerIds: readonly ThreadId[];
  readonly names: boolean;
  readonly color: string;
  readonly opacity: number;
}) {
  const [opened, setOpened] = useState(false);
  const { environmentId, ownerIds } = props;
  return (
    <Pressable
      isUserInteractionEnabled={!props.names}
      onPress={() => setOpened((value) => !value)}
      layout={OWNERS_LAYOUT}
    >
      <View layout={STACK_LAYOUT}>
        {ownerIds.map((ownerId, index) => (
          <OwnerChip
            key={ownerId}
            environmentId={environmentId}
            ownerId={ownerId}
            overlaps={index > 0}
            opacity={props.opacity}
          />
        ))}
      </View>
      {props.names || opened ? (
        <View layout={OWNER_NAMES_LAYOUT}>
          {ownerIds.map((ownerId, index) => (
            <OwnerName
              key={ownerId}
              environmentId={environmentId}
              ownerId={ownerId}
              first={index === 0}
              color={props.color}
            />
          ))}
        </View>
      ) : null}
    </Pressable>
  );
}

export function ForkComposerBotMark(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{
        width: 24,
        height: 24,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
      }}
      style={{ borderColor: theme.borderSubtle, cornerRadius: 12 }}
    >
      <ForkThreadBotMark {...props} />
    </View>
  );
}
