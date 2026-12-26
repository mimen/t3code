import {
  BotIcon,
  BotMessageSquareIcon,
  CalendarClockIcon,
  InboxIcon,
  FolderTreeIcon,
  MessageSquareTextIcon,
  PinIcon,
  RadioTowerIcon,
} from "lucide-react";
import type { Msg } from "gt-react";
import {
  type ComponentType,
  createContext,
  createElement,
  type ReactNode,
  use,
  useLayoutEffect,
} from "react";

import { useClientSettings } from "../../hooks/useSettings";
import {
  type DefaultStoredLayout,
  type ForkBotRowItemId,
  resolveSidebarRowLayout,
  type SidebarRowItemId,
  type SidebarRowLayout,
  type StoredSidebarRowLayout,
} from "../sidebar/sidebarRowLayout";

/** A row layout the thread-row editor can edit other than the thread rows' own. */
export interface ForkRowLayoutTarget {
  readonly stored: StoredSidebarRowLayout;
  readonly defaults: DefaultStoredLayout;
  readonly save: (layout: SidebarRowLayout) => void;
  /** Names that differ from the thread rows', such as the title as "Bot name". */
  /** An encoded `msg()` label. */
  readonly label: (id: SidebarRowItemId) => string | Msg | undefined;
  readonly Preview: ComponentType<{ readonly layout: SidebarRowLayout }>;
}

const ForkRowLayoutTargetContext = createContext<ForkRowLayoutTarget | null>(null);
export const useForkRowLayoutTarget = () => use(ForkRowLayoutTargetContext);

// Each editor is a modal dialog, so at most one is open. Its many controls all save through
// upstream's one function, which asks here whose layout is being edited.
let edited: ForkRowLayoutTarget | null = null;

/** Lets the thread-row editor inside it edit `target` instead. */
export function ForkRowLayoutTargetProvider(props: {
  readonly target: ForkRowLayoutTarget;
  readonly children: ReactNode;
}) {
  const { target } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- names the open editor's layout for saves made outside React
  useLayoutEffect(() => {
    edited = target;
    return () => {
      if (edited === target) edited = null;
    };
  }, [target]);
  return createElement(ForkRowLayoutTargetContext, { value: target }, props.children);
}

/** False while the editor is on the thread rows' own layout. */
export function saveEditedForkLayout(layout: SidebarRowLayout): boolean {
  edited?.save(layout);
  return edited !== null;
}

/** The layout the editor shows and the picture that goes with it. */
export function useEditedLayout(ThreadPreview: ForkRowLayoutTarget["Preview"]) {
  const target = useForkRowLayoutTarget();
  const threadLayout = useClientSettings((settings) => settings.sidebarRowLayout);
  return {
    layout: resolveSidebarRowLayout(target?.stored ?? threadLayout, target?.defaults),
    Preview: target?.Preview ?? ThreadPreview,
  };
}

export const FORK_BOT_ITEM_ICONS: Record<ForkBotRowItemId | "pin" | "owner", typeof BotIcon> = {
  pin: PinIcon,
  owner: BotMessageSquareIcon,
  botIcon: BotIcon,
  botAsks: InboxIcon,
  botStatus: MessageSquareTextIcon,
  botNextRun: CalendarClockIcon,
  botGroup: FolderTreeIcon,
  botHubReport: RadioTowerIcon,
};
