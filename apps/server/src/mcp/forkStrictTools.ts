import * as Tool from "effect/ai/Tool";

/** fork: strict-thread-target. Tools that act on the calling thread unless told otherwise. */
const STRICT_TOOLS: ReadonlySet<string> = new Set([
  "link_pull_request",
  "link_pull_requests",
  "list_thread_pull_requests",
  "t3_pending_request",
  "t3_queue",
  "t3_thread_configure",
  "t3_thread_send_attachments",
  "t3_thread_transfer",
  "t3_thread_update",
  "t3_worktree_list",
  "unlink_pull_request",
  "unlink_pull_requests",
  "unwatch_pull_request",
  "watch_pull_request",
]);

/** A misplaced target key, however deep, is refused instead of falling back to the calling thread. */
export const withStrictTargets = (tools: Readonly<Record<string, Tool.Any>>) =>
  Object.values(tools).map((tool): Tool.Any =>
    STRICT_TOOLS.has(tool.name) ? tool.annotate(Tool.Strict, true) : tool,
  );
