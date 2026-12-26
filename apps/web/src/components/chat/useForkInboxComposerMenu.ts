import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatComposerModelMention } from "@t3tools/client-runtime/composer-model-mentions";
import {
  collectInlineContextIds,
  formatInlineContextReference,
} from "../../lib/composerContextReferences";
import {
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ProviderInstanceId } from "@t3tools/contracts";
import type { ServerProvider } from "@t3tools/contracts";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { isTriggerAtPromptStart, serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";

import {
  collapseExpandedComposerCursor,
  detectComposerTrigger,
  expandCollapsedComposerCursor,
  extendReplacementRangeForTrailingSpace,
  isPathSuggestionCurrent,
  replaceTextRange,
} from "../../composer-logic";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { threadHasStarted } from "../../lib/chatThreadActions";
import {
  reviewCommentContextReference,
  threadContextReference,
} from "../../lib/composerContextRecords";
import { type AppModelOption, getAppModelOptionsForInstance } from "../../modelSelection";
import { readThreadShell, useProject, useThreadShell } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { buildPullRequestReferenceContext } from "../pullRequest/pullRequestDetail.logic";
import type { ComposerCommandItem } from "./ComposerCommandMenu";
import { resolveComposerMenuActiveItemId } from "./composerMenuHighlight";
import { getComposerPromptInjectionState } from "./composerProviderState";
import { useComposerMenuItems } from "./useComposerMenuItems";
import { useComposerProviderModel } from "./useComposerProviderModel";
import { useComposerTriggerState } from "./useComposerTriggerState";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const NO_PROVIDER_SKILLS: ServerProvider["skills"] = [];
const NO_PROVIDER_SLASH_COMMANDS: ServerProvider["slashCommands"] = [];

/** Full `@` mention (threads, models, files), `$`/`:` skill, `/` command, and `#` PR menu for Inbox composers. */
export function useForkInboxComposerMenu(input: {
  readonly draftId: DraftId;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly value: string;
  readonly cursor: number;
  readonly disabled: boolean;
  readonly editorRef: RefObject<ComposerPromptEditorHandle | null>;
  readonly promptRef: RefObject<string>;
  readonly onChange: (value: string) => void;
  readonly onCursorChange: (cursor: number) => void;
  readonly providersOverride?: ReadonlyArray<ServerProvider> | undefined;
}) {
  const {
    draftId,
    environmentId,
    threadId,
    value,
    cursor,
    disabled,
    editorRef,
    promptRef,
    onChange,
    onCursorChange,
    providersOverride,
  } = input;

  const suggestionListId = useId();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const thread = useThreadShell(threadRef);
  const project = useProject(thread ? scopeProjectRef(environmentId, thread.projectId) : null);
  const gitCwd = thread?.worktreePath ?? project?.workspaceRoot ?? null;
  const settings = useEnvironmentSettings(environmentId);
  const providersByEnvironment = useEnvironmentProviders();
  const providerStatuses =
    providersOverride ?? providersByEnvironment.get(environmentId) ?? NO_PROVIDERS;
  const linkedEnvironments = useLinkedEnvironments(environmentId);

  const threadModelSelection = thread?.modelSelection ?? null;
  const projectModelSelection = project?.defaultModelSelection ?? null;
  const {
    providerInstanceEntries,
    selectedProviderEntry,
    selectedInstanceId,
    selectedProvider,
    selectedModel,
  } = useComposerProviderModel({
    providerStatuses,
    settings,
    activeProjectId: project?.id ?? null,
    threadRef,
    threadModelSelection,
    projectModelSelection,
    promptInjectionState: getComposerPromptInjectionState(value),
    threadStarted: threadHasStarted(thread),
    candidateInstanceIds: [
      threadModelSelection?.instanceId,
      thread?.runtime?.providerInstanceId,
      projectModelSelection?.instanceId,
    ],
    lockedProvider: null,
    lockedInstanceId: threadModelSelection?.instanceId ?? thread?.runtime?.providerInstanceId,
  });

  const selectedProviderStatus = selectedProviderEntry?.snapshot ?? null;
  const selectedProviderSkills = selectedProviderStatus
    ? resolveProviderSkillsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SKILLS;
  const selectedProviderSlashCommands = selectedProviderStatus
    ? resolveProviderSlashCommandsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SLASH_COMMANDS;

  const { refresh: refreshWorkspaceSnapshotOnTyping, scanning: workspaceSkillsScanning } =
    useProviderWorkspaceSnapshotRefresh({
      environmentId: providersOverride ? null : environmentId,
      gitCwd,
      instanceId: selectedProviderEntry?.instanceId,
    });

  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of providerInstanceEntries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(
        settings,
        entry,
        entry.instanceId === selectedInstanceId ? selectedModel : null,
      ),
    );
  }

  const {
    trigger: composerTrigger,
    setTrigger: setComposerTrigger,
    followCaret: followComposerTrigger,
    resolveTrigger: resolveComposerTrigger,
    dismissTrigger: dismissComposerTrigger,
  } = useComposerTriggerState(() => null);

  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [highlightedSearchKey, setHighlightedSearchKey] = useState<string | null>(null);
  const selectLockRef = useRef(false);

  const pullRequestRepository = sourceControlClients.repositorySelector(
    project?.repositoryIdentity,
  );
  const slashCommandAtPromptStart =
    composerTrigger?.kind === "slash-command" && isTriggerAtPromptStart(value, composerTrigger);

  const {
    items: rawMenuItems,
    isLoading: isMenuLoading,
    emptyState: menuEmptyState,
  } = useComposerMenuItems({
    composerTrigger: disabled ? null : composerTrigger,
    environmentId,
    linkedEnvironments,
    gitCwd,
    activeThreadId: threadId,
    pullRequestProjectId: project?.id ?? null,
    pullRequestRepository: pullRequestRepository ?? null,
    threadPullRequests: thread?.pullRequests,
    sideChatAvailable: false,
    sideChatDisabledReason: null,
    freshSessionAvailable: false,
    settleAvailable: false,
    compactSlashCommandAvailable: false,
    slashCommandAtPromptStart,
    selectedProvider,
    selectedProviderSkills,
    selectedProviderSlashCommands,
    showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
    workspaceSkillsScanning,
    questionAttachmentTarget: draftId,
    modelMentions: { instanceEntries: providerInstanceEntries, modelOptionsByInstance },
  });

  // Thread-bar-only built-in commands (/model picker, /side, /fork, /clear, /secret) have no
  // modal in the Inbox; keep provider slash commands and skills.
  const menuItems =
    composerTrigger?.kind === "slash-command"
      ? rawMenuItems.filter((item) => item.type !== "slash-command")
      : rawMenuItems;

  const menuOpen = !disabled && Boolean(composerTrigger);
  const menuSearchKey = composerTrigger
    ? `${suggestionListId}:${composerTrigger.kind}:${composerTrigger.query.trim().toLowerCase()}`
    : null;
  const activeMenuItemId = resolveComposerMenuActiveItemId({
    items: menuItems,
    highlightedItemId,
    currentSearchKey: menuSearchKey,
    highlightedSearchKey,
  });
  const activeMenuItem = menuItems.find((item) => item.id === activeMenuItemId) ?? null;

  const menuItemsRef = useRef(menuItems);
  const activeMenuItemRef = useRef(activeMenuItem);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes latest menu items for synchronous editor key handlers
  useLayoutEffect(() => {
    menuItemsRef.current = menuItems;
    activeMenuItemRef.current = activeMenuItem;
  });

  const readSnapshot = () => {
    const editorSnapshot = editorRef.current?.readSnapshot();
    if (editorSnapshot) return editorSnapshot;
    const expandedCursor = expandCollapsedComposerCursor(value, cursor, false);
    return {
      value: promptRef.current,
      cursor,
      expandedCursor,
      contextIds: collectInlineContextIds(promptRef.current),
    };
  };

  const resolveActiveTrigger = () => {
    const snapshot = readSnapshot();
    const trigger = resolveComposerTrigger(
      detectComposerTrigger(snapshot.value, snapshot.expandedCursor),
    );
    return { snapshot, trigger };
  };

  const applyReplacement = (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    expectedText?: string,
  ) => {
    const currentText = promptRef.current;
    const safeStart = Math.max(0, Math.min(currentText.length, rangeStart));
    const safeEnd = Math.max(safeStart, Math.min(currentText.length, rangeEnd));
    if (expectedText !== undefined && currentText.slice(safeStart, safeEnd) !== expectedText) {
      return false;
    }
    const next = replaceTextRange(currentText, safeStart, safeEnd, replacement);
    const nextCursor = collapseExpandedComposerCursor(next.text, next.cursor, false);
    const nextExpandedCursor = expandCollapsedComposerCursor(next.text, nextCursor, false);
    promptRef.current = next.text;
    onChange(next.text);
    onCursorChange(nextCursor);
    setComposerTrigger(detectComposerTrigger(next.text, nextExpandedCursor));
    window.requestAnimationFrame(() => {
      if (promptRef.current !== next.text) return;
      editorRef.current?.focusAt(nextCursor);
    });
    return true;
  };

  const selectItem = (item: ComposerCommandItem) => {
    if (disabled || selectLockRef.current) return;
    selectLockRef.current = true;
    window.requestAnimationFrame(() => {
      selectLockRef.current = false;
    });
    const { snapshot, trigger } = resolveActiveTrigger();
    if (!trigger) return;

    if (item.type === "path") {
      if (!isPathSuggestionCurrent(item.searchTarget, trigger, environmentId, gitCwd)) return;
      const replacement = `${serializeComposerFileLink(item.path)} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      if (
        applyReplacement(
          trigger.rangeStart,
          end,
          replacement,
          snapshot.value.slice(trigger.rangeStart, end),
        )
      ) {
        setHighlightedItemId(null);
      }
      return;
    }

    if (item.type === "provider-slash-command") {
      const replacement = `/${item.command.name} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      if (
        applyReplacement(
          trigger.rangeStart,
          end,
          replacement,
          snapshot.value.slice(trigger.rangeStart, end),
        )
      ) {
        setHighlightedItemId(null);
      }
      return;
    }

    if (item.type === "skill") {
      const replacement = `$${item.skill.name} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      if (
        applyReplacement(
          trigger.rangeStart,
          end,
          replacement,
          snapshot.value.slice(trigger.rangeStart, end),
        )
      ) {
        setHighlightedItemId(null);
      }
      return;
    }

    if (item.type === "thread") {
      if (trigger.kind !== "path") return;
      const shell = readThreadShell(item.thread);
      if (!shell) return;
      const record = threadContextRecord(item.thread, shell.title);
      const replacement = `${formatInlineContextReference(threadContextReference(record))} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      if (
        applyReplacement(
          trigger.rangeStart,
          end,
          replacement,
          snapshot.value.slice(trigger.rangeStart, end),
        )
      ) {
        useComposerDraftStore.getState().addThreadContexts(draftId, [record], {
          appendReference: false,
        });
        setHighlightedItemId(null);
      }
      return;
    }

    if (item.type === "model") {
      if (trigger.kind !== "path") return;
      const replacement = `${formatComposerModelMention(item.instanceId, item.model)} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      if (
        applyReplacement(
          trigger.rangeStart,
          end,
          replacement,
          snapshot.value.slice(trigger.rangeStart, end),
        )
      ) {
        setHighlightedItemId(null);
      }
      return;
    }

    if (item.type === "pull-request") {
      if (
        trigger.kind !== "pull-request" ||
        !menuItemsRef.current.some((candidate) => candidate.id === item.id)
      ) {
        return;
      }
      const comment = buildPullRequestReferenceContext(item.pullRequest);
      const replacement = `${formatInlineContextReference(reviewCommentContextReference(comment))} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      if (
        applyReplacement(
          trigger.rangeStart,
          end,
          replacement,
          snapshot.value.slice(trigger.rangeStart, end),
        )
      ) {
        useComposerDraftStore.getState().addReviewComment(threadRef, comment, {
          appendReference: false,
        });
        setHighlightedItemId(null);
      }
    }
  };

  const nudgeHighlight = (direction: "ArrowDown" | "ArrowUp") => {
    const items = menuItemsRef.current;
    if (items.length === 0) return;
    const currentId = activeMenuItemRef.current?.id ?? null;
    const index = currentId ? items.findIndex((item) => item.id === currentId) : -1;
    const nextIndex =
      direction === "ArrowDown"
        ? index < 0 || index >= items.length - 1
          ? 0
          : index + 1
        : index <= 0
          ? items.length - 1
          : index - 1;
    setHighlightedItemId(items[nextIndex]?.id ?? null);
    setHighlightedSearchKey(menuSearchKey);
  };

  const handleMenuCommandKey = (key: string, event: KeyboardEvent) => {
    if (event.isComposing) return false;
    const { trigger } = resolveActiveTrigger();
    if (!trigger) return false;
    if (key === "Escape") {
      dismissComposerTrigger(trigger);
      setHighlightedItemId(null);
      return true;
    }
    if (menuItemsRef.current.length === 0) return false;
    if (key === "ArrowDown" || key === "ArrowUp") {
      nudgeHighlight(key);
      return true;
    }
    if (key === "Tab" || (key === "Enter" && !event.shiftKey)) {
      const chosen = activeMenuItemRef.current ?? menuItemsRef.current[0];
      if (chosen) {
        selectItem(chosen);
        return true;
      }
    }
    return false;
  };

  const handleEditorChange = (
    nextValue: string,
    nextCursor: number,
    expandedCursor: number,
    textChanged: boolean,
  ) => {
    onCursorChange(nextCursor);
    if (textChanged) {
      promptRef.current = nextValue;
      onChange(nextValue);
    }
    const candidate = disabled ? null : detectComposerTrigger(nextValue, expandedCursor);
    if (textChanged) {
      setComposerTrigger(candidate);
      if (candidate?.kind === "skill" || candidate?.kind === "slash-command") {
        refreshWorkspaceSnapshotOnTyping();
      }
    } else {
      followComposerTrigger(candidate);
    }
  };

  const isPathQueryActive = () => resolveActiveTrigger().trigger?.kind === "path";

  return {
    suggestionListId,
    threadRef,
    projectId: project?.id ?? null,
    gitCwd,
    skills: selectedProviderSkills,
    menuOpen,
    menuItems,
    isMenuLoading,
    menuEmptyState,
    triggerKind: composerTrigger?.kind ?? null,
    activeMenuItemId,
    onHighlightedItemChange: (itemId: string | null) => {
      setHighlightedItemId(itemId);
      setHighlightedSearchKey(menuSearchKey);
    },
    onSelect: selectItem,
    onDismiss: () => {
      dismissComposerTrigger(resolveActiveTrigger().trigger);
      setHighlightedItemId(null);
    },
    handleMenuCommandKey,
    handleEditorChange,
    isPathQueryActive,
  };
}
