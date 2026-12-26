// fork: live-turn-guard — cancel open SSH password prompts when the renderer reloads or crashes.
import type { BrowserWindow } from "electron";

type DisconnectableWebContents =
  | Pick<BrowserWindow["webContents"], "on" | "removeListener">
  | {
      readonly on?: (
        event: "did-navigate" | "render-process-gone",
        listener: () => void,
      ) => unknown;
      readonly removeListener?: (
        event: "did-navigate" | "render-process-gone",
        listener: () => void,
      ) => unknown;
    };

interface DisconnectableWindow {
  readonly isDestroyed: () => boolean;
  readonly webContents?: DisconnectableWebContents | undefined;
}

/**
 * Registers main-frame navigation and crash listeners on a prompt window's `webContents` so a
 * reload or renderer crash cancels pending SSH prompts instead of wedging the host lock for 3m.
 * Guards optional `on`/`removeListener` for lightweight test doubles.
 */
export function forkWatchPromptRendererDisconnect(
  win: DisconnectableWindow,
  onDisconnect: () => void,
): () => void {
  const wc = win.webContents;
  if (typeof wc?.on !== "function" || typeof wc?.removeListener !== "function") {
    return () => {};
  }
  const handle = () => onDisconnect();
  wc.on("did-navigate", handle);
  wc.on("render-process-gone", handle);
  return () => {
    if (win.isDestroyed()) return;
    wc.removeListener?.("did-navigate", handle);
    wc.removeListener?.("render-process-gone", handle);
  };
}
