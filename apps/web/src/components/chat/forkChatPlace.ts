import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

/** Where in a thread the user asked to go from another page, until its timeline gets there. */
export const useForkChatPlace = create<{
  readonly place: { readonly threadRef: ScopedThreadRef; readonly itemId: string } | null;
}>(() => ({ place: null }));

export const showInChat = (threadRef: ScopedThreadRef, itemId: string) =>
  useForkChatPlace.setState({ place: { threadRef, itemId } });
