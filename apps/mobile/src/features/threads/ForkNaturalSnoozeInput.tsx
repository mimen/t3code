import { parseNaturalSnooze } from "@t3tools/client-runtime/state/fork-natural-snooze";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";

export function useForkNaturalSnooze(
  onSnooze: (snoozedUntil: string) => void,
  onClose: () => void,
  setError: (error: string | null) => void,
) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [value, setValue] = useState("");
  const trySubmit = () => {
    if (!value.trim()) return false;
    const parsed = parseNaturalSnooze(value, { now: new Date(), locale, partial: false });
    if (parsed.kind === "ok") {
      onSnooze(parsed.reading.snoozedUntil);
      onClose();
      return true;
    }
    setError(
      parsed.kind === "past"
        ? gt`Choose a date and time in the future.`
        : gt`Try "tomorrow 9am", "mon", or "in 3 days".`,
    );
    return true;
  };
  return {
    trySubmit,
    inputProps: {
      value,
      onChangeText: (next: string) => {
        setValue(next);
        setError(null);
      },
    },
  };
}

export function ForkNaturalSnoozeInput(props: {
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onSubmit: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [anchorNow] = useState(() => new Date());
  const parsed = parseNaturalSnooze(props.value, { now: anchorNow, locale, partial: true });

  const statusText =
    parsed.kind === "ok"
      ? `${parsed.reading.label} · ${parsed.reading.relative}`
      : parsed.kind === "past"
        ? gt`That time is in the past.`
        : parsed.kind === "unparseable"
          ? gt`Try "tomorrow 9am", "mon", or "in 3 days".`
          : null;

  return (
    <View className="gap-1.5">
      <AppTextInput
        value={props.value}
        onChangeText={props.onChangeText}
        onSubmitEditing={props.onSubmit}
        placeholder={gt`Type a time (e.g. tomorrow 9am, mon, in 3 days)`}
        returnKeyType="done"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={gt`Snooze until`}
        className="min-h-11 rounded-xl px-3 py-2 text-sm"
      />
      {statusText ? (
        <AppText
          textRole="footnote"
          className={
            parsed.kind === "ok" ? "px-1 text-foreground-secondary" : "px-1 text-danger-foreground"
          }
        >
          {statusText}
        </AppText>
      ) : null}
    </View>
  );
}
