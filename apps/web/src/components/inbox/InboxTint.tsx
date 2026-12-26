import { forkInboxTint } from "@t3tools/client-runtime/state/fork-inbox-exchange";
import { type ReactNode, useEffect, useRef } from "react";

const NAME = "t3-inbox-tint";

/** Markdown as it reads, so that marks and links never count as changed words. */
const plain = (markdown: string) =>
  markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*+]|\d+\.|#+|>)\s+/gm, "")
    .replace(/[*_`~]/g, "");

function freshRanges(root: HTMLElement, before: string): Range[] {
  const nodes: { readonly node: Text; readonly start: number }[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as Text, start: text.length });
    // Two blocks never read as one word.
    text += `${node.textContent ?? ""}\n`;
  }
  const ranges: Range[] = [];
  let at = 0;
  for (const part of forkInboxTint(plain(before), text)) {
    const end = at + part.text.length;
    if (part.fresh)
      for (const { node, start } of nodes) {
        const from = Math.max(at, start) - start;
        const to = Math.min(end, start + node.length) - start;
        if (from >= to) continue;
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        ranges.push(range);
      }
    at = end;
  }
  return ranges;
}

/** Tints what its text says that `before` did not, without touching the text itself. */
export function InboxTint(props: { before: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { before } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser's highlight registry paints text nodes that the markdown renderer owns and replaces
  useEffect(() => {
    const root = ref.current;
    if (before === null || !root || !("highlights" in CSS)) return;
    const paint = () => CSS.highlights.set(NAME, new Highlight(...freshRanges(root, before)));
    paint();
    const observer = new MutationObserver(paint);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      CSS.highlights.delete(NAME);
    };
  }, [before]);
  return (
    <div ref={ref} data-inbox-tint={before === null ? undefined : ""}>
      {props.children}
    </div>
  );
}
