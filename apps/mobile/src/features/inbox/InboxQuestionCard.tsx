import { isPendingUserInputOptionSelected } from "@t3tools/client-runtime/state/pending-user-input";
import { recommendedOption } from "@t3tools/client-runtime/work-log/thread-feed";
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { cn } from "../../lib/cn";
import { filePreviewKey } from "../../lib/filePreviewGallery";
import { questionPicture, QuestionPicture, useQuestionImages } from "../threads/forkQuestionImages";
import {
  AnswerButton,
  QUESTION_CARD,
  QuestionBody,
  QuestionMarkdown,
} from "../threads/ForkQuestionCard";
import type { InboxQuestion } from "./useInboxQuestion";

/** An option that is one picture shows it as wide as the card, and the pictures open as a set. */
export function useInboxPictures(
  { single, draft, select, place }: InboxQuestion,
  /** The page shows something else in place of the options. */
  replaced = false,
) {
  const images = useQuestionImages(place);
  const pictures = new Map(
    (single && !single.forkTask && !replaced ? single.options : []).flatMap((option) => {
      const picture = option.preview ? questionPicture(option.preview, place) : null;
      const label = recommendedOption(option).label;
      return picture
        ? [[option.value ?? option.label.trim(), { ...picture, name: label }] as const]
        : [];
    }),
  );
  return {
    pictures,
    viewer: images.viewer,
    open(value: string) {
      const picture = pictures.get(value);
      if (!picture) return;
      images.open({
        ...picture,
        gallery: [...pictures.values()],
        forkChoose: (chosen) => {
          const found = [...pictures].find(
            ([, each]) => filePreviewKey(each) === filePreviewKey(chosen),
          );
          const option = found && isPendingUserInputOptionSelected(single!, draft, found[0]);
          if (found && !option) select(single!, found[0]);
        },
      });
    },
  };
}

/** What is asked and what can be picked. `children` close the card. */
export function InboxQuestionCard(props: {
  readonly question: InboxQuestion;
  readonly asked: InboxQuestion["request"]["questions"][number];
  readonly images: ReturnType<typeof useInboxPictures>;
  /** The card runs on into what is below it. */
  readonly openEnded?: boolean;
  readonly children?: ReactNode;
}) {
  const { question, asked, images } = props;
  const { width } = useWindowDimensions();
  const cardWidth = Math.min(width, 720) - 32;
  return (
    <View className={cn(QUESTION_CARD, props.openEnded && "rounded-b-none border-b-0 pb-1")}>
      <QuestionBody
        question={asked}
        draft={question.drafts[asked.id]}
        disabled={!question.answerable}
        stopped={question.stopped}
        onSelect={(value) => question.select(asked, value)}
        renderPreview={(preview, value) => {
          const shown = images.pictures.get(value);
          return shown ? (
            <View className="pb-2">
              <QuestionPicture
                picture={shown}
                width={cardWidth - 34}
                label={shown.name}
                onPress={() => images.open(value)}
              />
            </View>
          ) : (
            <View className="pb-2 pl-8">
              <QuestionMarkdown value={preview} {...question.place} />
            </View>
          );
        }}
      />
      {props.children}
    </View>
  );
}

export function InboxAnswerButton({ question }: { readonly question: InboxQuestion }) {
  return (
    <AnswerButton
      sending={false}
      answered={question.answers !== null}
      ready={question.ready}
      onPress={question.submit}
    />
  );
}

/** The foot of a card, with the way to send at its end. */
export function InboxAnswerRow(props: {
  readonly question: InboxQuestion;
  readonly children?: ReactNode;
}) {
  return (
    <View className="mt-2 min-h-[60px] flex-row items-center justify-end gap-2 border-t border-border bg-subtle px-2.5 py-2">
      {props.children}
      <InboxAnswerButton question={props.question} />
    </View>
  );
}
