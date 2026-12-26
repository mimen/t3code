import {
  forkSignInInput,
  type ForkSignInTarget,
} from "@t3tools/client-runtime/state/thread-requests";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";

import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";

export type { ForkSignInTarget };

/** A sign-in the Inbox asked for says which question it answers. */
export const forkStartFor =
  <At extends { readonly input: object }, Result>(
    inbox: ForkSignInTarget | undefined,
    start: (at: At) => Result,
  ) =>
  (at: At) =>
    start({ ...at, input: { ...at.input, ...forkSignInInput(inbox) } });

/** Where the Inbox asks for a sign-in the provider already has, another account can answer it. */
export function ForkChangeAccount(props: {
  readonly canSignIn: boolean;
  readonly signInDisabled: boolean;
  readonly methodActions: MenuAction[];
  readonly onMenuAction: (id: string) => void;
}) {
  const label = useGT()`Change account`;
  if (!props.canSignIn) return null;
  if (props.methodActions.length > 1 && !props.signInDisabled)
    return (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        title={label}
        actions={props.methodActions}
        onPressAction={({ nativeEvent }) => props.onMenuAction(nativeEvent.event)}
      >
        <ControlPill variant="primary" label={label} accessibilityLabel={label} />
      </Menu>
    );
  return (
    <ControlPill
      variant="primary"
      label={label}
      accessibilityLabel={label}
      disabled={props.signInDisabled}
      onPress={() => props.onMenuAction("change")}
    />
  );
}
