import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import type { NavigationAction } from "../../ui/NavigationBar.tsx";

let offered: { readonly id: string; readonly choose: (index: number) => void } | null = null;

/** A route's params stay plain data, so what choosing a picture does waits here for its viewer. */
export function offerPictureChoice(id: string, choose: (index: number) => void) {
  offered = { id, choose };
}

/** The viewer's Choose button, when its pictures are the options of a question. */
export function useForkPictureChoice(id: string | undefined) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  return (
    page: number,
  ): {
    readonly actions?: {
      readonly items: ReadonlyArray<NavigationAction>;
      readonly onSelect: (id: string) => void;
    };
  } =>
    id === undefined
      ? {}
      : {
          actions: {
            items: [{ id: "choose", title: m(msg("Choose")), systemImage: "checkmark" }],
            onSelect: () => {
              if (offered?.id === id) offered.choose(page);
              navigation.goBack();
            },
          },
        };
}
