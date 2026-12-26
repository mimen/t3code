import {
  DEFAULT_SNOOZE_PRESETS,
  type SnoozePresetSetting,
  type TimestampFormat,
} from "@t3tools/contracts/settings";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  NATURAL_SNOOZE_HINT_DELAY_MS,
  parseNaturalSnooze,
  type NaturalSnoozeReading,
  type NaturalSnoozeResult,
} from "@t3tools/client-runtime/state/fork-natural-snooze";
import { T, useGT } from "gt-react";
import { CornerDownLeftIcon } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent } from "react";
import { useClientSettings } from "../hooks/useSettings";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export interface ForkSnoozeFieldHandle {
  /** Commits the current reading if valid; otherwise surfaces the hint/error and returns false. */
  readonly commit: () => boolean;
  readonly clear: () => void;
}

export interface ForkSnoozeFieldProps {
  readonly variant: "menu" | "dialog";
  readonly onSnooze: (snoozedUntil: string) => void;
  readonly environmentId?: EnvironmentId | undefined;
  readonly presets?: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly timestampFormat?: TimestampFormat | undefined;
  readonly now?: (() => Date) | undefined;
  readonly timeZone?: string | undefined;
  readonly locale?: string | undefined;
  readonly hintDelayMs?: number | undefined;
  readonly autoFocus?: boolean | undefined;
  readonly handleRef?: React.RefObject<ForkSnoozeFieldHandle | null> | undefined;
  readonly onTextChange?: ((text: string) => void) | undefined;
}

type DisplayState =
  | { readonly kind: "empty" }
  | { readonly kind: "ok"; readonly reading: NaturalSnoozeReading }
  | { readonly kind: "pending"; readonly held: NaturalSnoozeReading | null }
  | { readonly kind: "hint"; readonly invalid: boolean }
  | { readonly kind: "past"; readonly reading: NaturalSnoozeReading; readonly invalid: boolean };

function resolveEnvPresets(
  environmentId: EnvironmentId | undefined,
  explicit: ReadonlyArray<SnoozePresetSetting> | undefined,
): ReadonlyArray<SnoozePresetSetting> {
  if (explicit) return explicit;
  if (environmentId) {
    const envPresets = appAtomRegistry.get(
      serverEnvironment.settingsValueAtom(environmentId),
    )?.snoozePresets;
    if (envPresets) return envPresets;
  }
  return DEFAULT_SNOOZE_PRESETS;
}

export function ForkSnoozeField({
  variant,
  onSnooze,
  environmentId,
  presets: explicitPresets,
  timestampFormat: explicitTimestampFormat,
  now: nowProvider,
  timeZone,
  locale: explicitLocale,
  hintDelayMs: explicitHintDelayMs,
  autoFocus,
  handleRef,
  onTextChange,
}: ForkSnoozeFieldProps) {
  const gt = useGT();
  const id = useId();
  const statusId = `${id}-status`;
  const formattingLocale = useFormattingLocale();
  const settingsTimestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const locale = explicitLocale ?? formattingLocale;
  const timestampFormat = explicitTimestampFormat ?? settingsTimestampFormat;
  const hintDelayMs = explicitHintDelayMs ?? NATURAL_SNOOZE_HINT_DELAY_MS;
  const presets = resolveEnvPresets(environmentId, explicitPresets);

  const [text, setText] = useState("");
  const [state, setState] = useState<DisplayState>({ kind: "empty" });
  const inputRef = useRef<HTMLInputElement>(null);
  const heldReadingRef = useRef<NaturalSnoozeReading | null>(null);
  const lastResultRef = useRef<NaturalSnoozeResult>({ kind: "empty" });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the pending idle hint timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const currentNow = () => (nowProvider ? nowProvider() : new Date());

  const evaluate = (nextText: string, partial: boolean): NaturalSnoozeResult =>
    parseNaturalSnooze(nextText, {
      now: currentNow(),
      ...(timeZone ? { timeZone } : {}),
      ...(locale ? { locale } : {}),
      timestampFormat,
      presets,
      partial,
    });

  const handleChange = (nextText: string) => {
    clearTimer();
    setText(nextText);
    onTextChange?.(nextText);

    const parsed = evaluate(nextText, true);
    lastResultRef.current = parsed;

    if (parsed.kind === "empty") {
      heldReadingRef.current = null;
      setState({ kind: "empty" });
      return;
    }

    if (parsed.kind === "ok") {
      heldReadingRef.current = parsed.reading;
      setState({ kind: "ok", reading: parsed.reading });
      return;
    }

    // Hold the last valid reading dimmed while typing a half-finished word; reveal hint/past after a pause.
    setState({ kind: "pending", held: heldReadingRef.current });
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const settled = evaluate(nextText, true);
      lastResultRef.current = settled;
      if (settled.kind === "ok") {
        heldReadingRef.current = settled.reading;
        setState({ kind: "ok", reading: settled.reading });
      } else if (settled.kind === "past") {
        heldReadingRef.current = null;
        setState({ kind: "past", reading: settled.reading, invalid: false });
      } else if (settled.kind === "unparseable") {
        heldReadingRef.current = null;
        setState({ kind: "hint", invalid: false });
      }
    }, hintDelayMs);
  };

  const commit = (): boolean => {
    clearTimer();
    if (!text.trim()) return false;

    // Commit the exact reading currently shown on screen when valid and still in the future.
    if (state.kind === "ok") {
      if (state.reading.start.getTime() > currentNow().getTime()) {
        onSnooze(state.reading.snoozedUntil);
        return true;
      }
      heldReadingRef.current = null;
      setState({ kind: "past", reading: state.reading, invalid: true });
      inputRef.current?.focus();
      return false;
    }

    const latest = lastResultRef.current;
    if (latest.kind === "past") {
      heldReadingRef.current = null;
      setState({ kind: "past", reading: latest.reading, invalid: true });
    } else {
      heldReadingRef.current = null;
      setState({ kind: "hint", invalid: true });
    }
    inputRef.current?.focus();
    return false;
  };

  const clear = () => {
    clearTimer();
    heldReadingRef.current = null;
    lastResultRef.current = { kind: "empty" };
    setText("");
    setState({ kind: "empty" });
  };

  useImperativeHandle(handleRef, () => ({ commit, clear }));

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (variant === "menu") {
      const { key, shiftKey, ctrlKey, altKey, metaKey } = event;
      const emptyHorizontal =
        (key === "ArrowLeft" || key === "ArrowRight") &&
        !(shiftKey || ctrlKey || altKey || metaKey) &&
        event.currentTarget.value === "";
      if (!emptyHorizontal && key !== "ArrowDown" && key !== "ArrowUp" && key !== "Escape") {
        event.stopPropagation();
      }
    }

    if (event.key === "Enter") {
      if (variant === "dialog" && !text.trim()) {
        return;
      }
      event.preventDefault();
      commit();
    }
  };

  const isInvalid =
    (state.kind === "hint" && state.invalid) || (state.kind === "past" && state.invalid);
  const placeholder = gt`tomorrow 9am, mon, in 3 days`;

  const statusContent = (() => {
    if (state.kind === "ok") {
      const rowContent = (
        <>
          <span className="min-w-0 truncate font-medium text-foreground tabular-nums">
            {state.reading.label}
          </span>
          <span className="shrink-0 text-muted-foreground">{state.reading.relative}</span>
          {state.reading.ambiguous ? (
            <span className="shrink-0 text-warning-foreground">
              {gt`not ${{ date: state.reading.ambiguous.otherLabel }}`}
            </span>
          ) : null}
          {variant === "menu" ? (
            <CornerDownLeftIcon
              aria-hidden
              className="ms-auto size-3 shrink-0 text-muted-foreground"
            />
          ) : null}
        </>
      );
      if (variant === "menu") {
        return (
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-sm bg-accent/60 px-1.5 py-1 text-left text-xs transition-colors hover:bg-accent"
            onClick={(event) => {
              event.stopPropagation();
              commit();
            }}
          >
            {rowContent}
          </button>
        );
      }
      return (
        <div className="flex items-center gap-1.5 rounded-md bg-accent/50 px-2 py-1 text-xs">
          {rowContent}
        </div>
      );
    }

    if (state.kind === "pending") {
      if (state.held) {
        return (
          <div className="flex items-center gap-1.5 px-1.5 py-0.5 text-xs text-muted-foreground opacity-55">
            <span className="min-w-0 truncate tabular-nums">{state.held.label}</span>
            <span className="shrink-0">{state.held.relative}</span>
          </div>
        );
      }
      return (
        <p className="px-1.5 py-0.5 text-xs text-muted-foreground">
          <T>Press Enter once a time is shown</T>
        </p>
      );
    }

    if (state.kind === "past") {
      return (
        <p
          role="status"
          className={cn(
            "px-1.5 py-0.5 text-xs",
            state.invalid ? "text-destructive-foreground" : "text-warning-foreground",
          )}
        >
          {gt`${{ when: state.reading.label }} is in the past. Choose a future time.`}
        </p>
      );
    }

    if (state.kind === "hint") {
      return (
        <p
          role="status"
          className={cn(
            "px-1.5 py-0.5 text-xs",
            state.invalid ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          <T>Try &quot;tomorrow 9am&quot;, &quot;mon&quot;, &quot;in 3 days&quot;</T>
        </p>
      );
    }

    return (
      <p className="px-1.5 py-0.5 text-xs text-muted-foreground">
        {variant === "menu" ? (
          <T>Type a time, or pick below</T>
        ) : (
          <T>Type a day or time, or pick below</T>
        )}
      </p>
    );
  })();

  if (variant === "dialog") {
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>
          <T>Snooze until</T>
        </Label>
        <Input
          ref={inputRef}
          id={id}
          type="text"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          aria-describedby={statusId}
          aria-invalid={isInvalid || undefined}
          placeholder={placeholder}
          value={text}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <div id={statusId} aria-live="polite" className="min-h-6">
          {statusContent}
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex w-68 max-w-full flex-col gap-1.5 px-1.5 pt-1 pb-1.5"
      onClick={(event) => event.stopPropagation()}
    >
      <Input
        ref={inputRef}
        id={id}
        size="compact"
        type="text"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        aria-label={gt`Snooze until`}
        aria-describedby={statusId}
        aria-invalid={isInvalid || undefined}
        placeholder={placeholder}
        value={text}
        onChange={(event) => handleChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div id={statusId} aria-live="polite" className="min-h-6">
        {statusContent}
      </div>
    </div>
  );
}
