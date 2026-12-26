import { useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";

import { isElectron } from "~/env";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import {
  hostRightPanel,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../rightPanelStore";
import { useProject, useThreadShell } from "../../state/entities";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { RightPanelTabs } from "../RightPanelTabs";
import { Button } from "../ui/button";

const FilePreviewPanel = lazy(() => import("../files/FilePreviewPanel"));

const NONE = new Set<string>();
const NO_SESSIONS = {};
const NO_LABELS = new Map<string, string>();
const noop = () => undefined;
const panelStore = () => useRightPanelStore.getState();

function getShortcutContext() {
  return {
    terminalFocus: false,
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

/** The page's own panel for one bot thread, so the thread view's tabs never show here. */
const pagePanelRef = (thread: ScopedThreadRef) =>
  scopeThreadRef(thread.environmentId, ThreadId.make(`inbox:${thread.threadId}`));

/**
 * Routes each card's panel actions (a file link, a media "open file") into a page panel of its
 * own while the page is mounted, and returns the bot thread whose panel the user acted on last.
 */
export function useInboxFilePanel(threads: ReadonlyArray<ScopedThreadRef>) {
  const [shown, setShown] = useState<ScopedThreadRef | null>(null);
  // The shown thread stays hosted after its last card is answered, while its files are open.
  const hostedKey = [
    ...new Set([...threads, ...(shown === null ? [] : [shown])].map(scopedThreadKey)),
  ].join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hosts the cards' panels in the page and follows the store to the one the user last opened
  useEffect(() => {
    const hosted = hostedKey.split("\n").flatMap((key) => parseScopedThreadKey(key) ?? []);
    const unhost = hosted.map((thread) => hostRightPanel(thread, pagePanelRef(thread)));
    const unsubscribe = useRightPanelStore.subscribe((state, previous) => {
      const acted = hosted.find((thread) => {
        const key = scopedThreadKey(pagePanelRef(thread));
        return (
          state.userActionRevisionByThreadKey[key] !== previous.userActionRevisionByThreadKey[key]
        );
      });
      if (acted) setShown(acted);
    });
    return () => {
      unsubscribe();
      for (const release of unhost) release();
    };
  }, [hostedKey]);
  return shown;
}

/** The thread view's file viewer beside the questions; full screen where the page is narrow. */
export function InboxFilePane(props: { readonly thread: ScopedThreadRef }) {
  const { thread } = props;
  const gt = useGT();
  const panelRef = pagePanelRef(thread);
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, panelRef),
  );
  const shell = useThreadShell(thread);
  const project = useProject(
    shell?.projectId === undefined ? null : scopeProjectRef(thread.environmentId, shell.projectId),
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(thread.environmentId))?.availableEditors ?? [];
  const fullScreen = useRightPanelSheetLayout();
  // Only files open here; a linked thread a card opened in its panel has no view on this page.
  const surfaces = panel.surfaces.filter(
    (surface) => surface.kind === "file" || surface.kind === "files",
  );
  const surface = surfaces.find((entry) => entry.id === panel.activeSurfaceId) ?? null;
  const workspaceRoot = shell?.worktreePath ?? project?.workspaceRoot;
  if (!panel.isOpen || surface === null) return null;
  const attachment = surface.kind === "file" ? surface.attachment : undefined;
  if (!attachment && (project === null || !workspaceRoot)) return null;
  return (
    <div
      data-testid="inbox-file-pane"
      className={fullScreen ? "absolute inset-0 z-20 flex bg-background" : "contents"}
    >
      <RightPanelTabs
        mode={fullScreen ? "sheet" : "inline"}
        keybindings={keybindings}
        getShortcutContext={getShortcutContext}
        widthStorageKey="t3code:fork-bot-questions-panel-width"
        defaultWidth={typeof window === "undefined" ? 640 : Math.floor(window.innerWidth / 2)}
        layoutControls={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Back to questions`}
            onClick={() => panelStore().close(panelRef)}
          >
            <XIcon />
          </Button>
        }
        surfaces={surfaces}
        environmentId={thread.environmentId}
        activeSurfaceId={surface.id}
        pendingSurfaceIds={NONE}
        previewSessions={NO_SESSIONS}
        desktopByTabId={NO_SESSIONS}
        terminalLabelsById={NO_LABELS}
        onActivate={(entry) => panelStore().activateSurface(panelRef, entry.id)}
        onKeepFile={(path) => panelStore().keepFile(panelRef, path)}
        onCloseSurface={(entry) => panelStore().closeSurface(panelRef, entry.id)}
        onCloseSelectedSurfaces={(entries) =>
          panelStore().closeSurfaces(
            panelRef,
            entries.map((entry) => entry.id),
          )
        }
        onCloseOtherSurfaces={(entry) => panelStore().closeOtherSurfaces(panelRef, entry.id)}
        onCloseSurfacesToRight={(entry) => panelStore().closeSurfacesToRight(panelRef, entry.id)}
        onCloseAllSurfaces={() => panelStore().closeAllSurfaces(panelRef)}
        onMoveSurfaces={(ids, targetId) => panelStore().moveSurfaces(panelRef, ids, targetId)}
        onCopyFilePath={(path) =>
          void writeTextToClipboard(
            formatFilePathForClipboard(path, resolvePathLinkTarget(path, workspaceRoot ?? "")),
          )
        }
        onAddBrowser={noop}
        onAddBrowserInProfile={noop}
        onAddTerminal={noop}
        onAddDiff={noop}
        onAddFiles={noop}
        onAddPullRequest={noop}
        onAddPullRequests={noop}
        onAddDevice={noop}
        browserAvailable={false}
        terminalAvailable={false}
        diffAvailable={false}
        filesAvailable={false}
        pullRequestAvailable={false}
        pullRequestsAvailable={false}
        deviceAvailable={false}
      >
        <Suspense fallback={null}>
          <FilePreviewPanel
            key={`${thread.environmentId}:${attachment ? `attachment:${attachment.id}` : workspaceRoot}`}
            environmentId={thread.environmentId}
            cwd={workspaceRoot ?? ""}
            projectName={project?.title ?? ""}
            projectId={project?.id}
            threadRef={thread}
            composerDraftTarget={thread}
            keybindings={keybindings}
            availableEditors={availableEditors}
            openInShortcutEnabled
            relativePath={surface.kind === "file" ? surface.relativePath : null}
            {...(attachment ? { attachment } : {})}
            revealLine={surface.kind === "file" ? (surface.revealLine ?? null) : null}
            revealRequestId={surface.kind === "file" ? surface.revealRequestId : 0}
            onOpenFile={(path, tabMode) =>
              panelStore().openFile(panelRef, path, undefined, tabMode)
            }
            onNavigateFolder={(path, folderTrail, keepSource) =>
              panelStore().navigateFolder(panelRef, surface.id, path, folderTrail, keepSource)
            }
            folderTrail={surface.folderTrail}
            onPendingChange={noop}
            selectedFilePending={false}
            workspaceMutationId={null}
          />
        </Suspense>
      </RightPanelTabs>
    </div>
  );
}
