import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { isValidElement, type ReactElement } from "react";
import { expect, it, vi } from "vite-plus/test";

vi.mock("./ThreadInlineFilePreview", () => ({ ThreadInlineFilePreview: () => null }));
vi.mock("./ThreadMarkdownVideo", async () => ({
  ThreadMediaVisibleContext: (await import("react")).createContext(false),
}));
vi.mock("react-native", () => ({ View: () => null }));
vi.mock("gt-react-native", () => ({ useGT: () => String.raw }));

const { forkSeekSeconds } = await import("./ForkAudioSeek");
const { forkQuestionAudioProps } = await import("./forkQuestionAudio");

const input = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("thread-1"),
  workspaceRoot: "/repo",
};

it("renders an embedded audio file in the message player", () => {
  const onOpen = vi.fn();
  const { renderImage } = forkQuestionAudioProps("![Demo](/music/demo.mp3)", input, onOpen);
  const element = renderImage?.({ href: "/music/demo.mp3", alt: "Demo", title: null });
  if (!isValidElement(element)) throw new Error("expected an audio player");
  const player = (element as ReactElement<{ children: ReactElement<never> }>).props
    .children as ReactElement<{ source: unknown; onOpen: () => void }>;

  expect(player.props.source).toMatchObject({
    name: "demo.mp3",
    resource: { _tag: "media-file", threadId: input.threadId, path: "/music/demo.mp3" },
  });
  player.props.onOpen();
  expect(onOpen).toHaveBeenCalledWith("/music/demo.mp3");
});

it("links an audio embed inside a sentence, as a message does", () => {
  const { fileEmbedLabel } = forkQuestionAudioProps(
    "Hear ![Demo](/music/demo.mp3)",
    input,
    vi.fn(),
  );
  expect(fileEmbedLabel?.("/music/demo.mp3", false)).toBe("demo.mp3");
  expect(fileEmbedLabel?.("/music/demo.mp3", true)).toBeNull();
});

it("leaves images and text-only questions to the default renderer", () => {
  expect(forkQuestionAudioProps("Sign this demo?", input, vi.fn())).toEqual({});
  const props = forkQuestionAudioProps("![Cover](/music/cover.png)", input, vi.fn());
  expect(props.renderImage?.({ href: "/music/cover.png", alt: "Cover", title: null })).toBeNull();
  expect(props.fileEmbedLabel?.("/music/cover.png", false)).toBeNull();
});

it("maps a touch on the progress bar to a time in the clip", () => {
  expect(forkSeekSeconds(70, 140, 200)).toBe(100);
  expect(forkSeekSeconds(-12, 140, 200)).toBe(0);
  expect(forkSeekSeconds(999, 140, 200)).toBe(200);
  expect(forkSeekSeconds(70, 0, 200)).toBe(0);
});
