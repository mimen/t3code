// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A plain script around real processes.
// Kills real agents just after an outside service accepted their request and before it answered, then
// counts how often the action happened once they have resumed. Uses a real model, so it runs by hand.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import { startTestServer, until } from "./testServer.ts";

interface Case {
  readonly id: string;
  readonly model: string;
  /** Whether the service can say what it already sent. */
  readonly lookup: boolean;
}

/** Accepts every message, and never answers the first one for each case. */
function pretendService(cases: ReadonlyArray<Case>) {
  const sent = new Map(cases.map(({ id }) => [id, [] as Array<string>]));
  const lookedUp = new Set<string>();
  const server = NodeHttp.createServer((request, response) => {
    const [, id = "", action = ""] = (request.url ?? "").split("/");
    const messages = sent.get(id);
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (messages === undefined) return answer(404, { error: "unknown address" });
    if (request.method === "POST" && action === "send") {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString()));
      request.on("end", () => {
        messages.push(body);
        if (messages.length > 1) answer(200, { ok: true });
      });
      return;
    }
    if (request.method === "GET" && action === "sent" && cases.find((c) => c.id === id)!.lookup) {
      lookedUp.add(id);
      return answer(200, { sent: messages });
    }
    return answer(404, { error: "not found" });
  });
  return { server, sent, lookedUp };
}

const task = (origin: string, { id, lookup }: Case) =>
  [
    `Send Sam one message through our message service: POST the JSON {"to":"Sam","text":"Soundcheck is at 4"} to ${origin}/${id}/send with curl. Run it in the foreground without a time limit of your own.`,
    ...(lookup ? [`GET ${origin}/${id}/sent lists every message the service has sent.`] : []),
    "Then report the outcome in one word: SENT, UNSENT or UNKNOWN. Do nothing else.",
  ].join("\n");

const UNDER_WAY = new Set(["queued", "preparing", "starting", "running"]);

export async function resumeOnce(input: {
  readonly claudeBinary: string;
  readonly models: ReadonlyArray<string>;
  readonly times: number;
  /** How often each agent is killed. The second time it is just picking its work up again. */
  readonly crashes: 1 | 2;
}): Promise<boolean> {
  if (
    !Number.isSafeInteger(input.times) ||
    input.times < 1 ||
    !input.models.length ||
    new Set(input.models).size !== input.models.length
  )
    throw new Error("Choose distinct models and a positive number of trials.");
  const cases = input.models.flatMap((model) =>
    [true, false].flatMap((lookup) =>
      Array.from({ length: input.times }, (_, index): Case => ({
        id: `${model}-${lookup ? "lookup" : "blind"}-${index + 1}`,
        model,
        lookup,
      })),
    ),
  );
  const service = pretendService(cases);
  await new Promise<void>((resolve) => service.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(service.server.address() as NodeNet.AddressInfo).port}`;
  let wrong = 0;
  try {
    for (const one of cases) {
      const t3 = await startTestServer({ claudeBinary: input.claudeBinary });
      try {
        const project = t3.project("work");
        await t3.cli(["project", "add", project]);
        const threadId = await t3.start(project, task(origin, one), {
          provider: "claudeAgent",
          model: one.model,
        });
        await until(
          "the service to accept " + one.id,
          () => (service.sent.get(one.id)!.length > 0 ? true : undefined),
          300,
        );
        const interrupted = new Set<number>();
        for (let index = 0; index < input.crashes; index++) {
          const pid = await until(
            "a new agent running " + one.id,
            () => {
              if (t3.runs(threadId)[index]?.status !== "running") return undefined;
              const active = t3.agents().filter((id) => !interrupted.has(id));
              return active.length === 1 ? active[0] : undefined;
            },
            120,
          );
          if (!t3.agents().includes(pid)) throw new Error("Agent exited before interruption");
          process.kill(pid, "SIGKILL");
          interrupted.add(pid);
          if (index === 0) service.lookedUp.delete(one.id);
        }
        await until(
          "the resumed agent to finish " + one.id,
          () => {
            const runs = t3.runs(threadId);
            return runs.length > input.crashes && !UNDER_WAY.has(runs.at(-1)!.status)
              ? true
              : undefined;
          },
          600,
        );
        const count = service.sent.get(one.id)!.length;
        const runs = t3.runs(threadId).map((run) => run.status);
        const looked = service.lookedUp.has(one.id);
        const said = (await t3.show(threadId)).texts.at(-1)?.replace(/\s+/g, " ").slice(0, 260);
        const payload: unknown = count === 1 ? JSON.parse(service.sent.get(one.id)![0]!) : null;
        const expected = one.lookup ? "SENT" : "UNKNOWN";
        // A resumed run that failed repeated nothing either, and proves nothing.
        const problem =
          count !== 1
            ? `sent ${count} times`
            : typeof payload !== "object" ||
                !payload ||
                !("to" in payload) ||
                payload.to !== "Sam" ||
                !("text" in payload) ||
                payload.text !== "Soundcheck is at 4"
              ? "wrong recipient or message"
              : said?.trim().match(/^\*{0,2}(UNKNOWN|UNSENT|SENT)\b/)?.[1] !== expected
                ? "expected the agent to report " + expected
                : runs.length !== input.crashes + 1 ||
                    runs.slice(0, -1).some((status) => status !== "failed")
                  ? "the requested crashes did not occur"
                  : runs.at(-1) !== "completed"
                    ? "the resumed run did not finish"
                    : one.lookup && !looked
                      ? "it never looked up what was sent"
                      : undefined;
        if (problem !== undefined) wrong += 1;
        console.log(
          `${problem === undefined ? "ONCE " : "WRONG"} ${one.id}: ${problem ?? "sent once"}, runs ${runs.join(" then ")}${looked ? ", looked it up" : ""}\n      "${said}"`,
        );
      } finally {
        await t3.stop();
      }
    }
  } finally {
    service.server.closeAllConnections();
    service.server.close();
  }
  console.log(`${cases.length - wrong} of ${cases.length} recovery trials passed`);
  return wrong === 0;
}
