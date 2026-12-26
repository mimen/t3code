// A stand-in coding agent, spoken to the way T3 Code speaks to any agent (ACP over stdin). It costs
// nothing. "use <tool> <json>" makes it call one of T3 Code's own agent tools and repeat the answer.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

const model = {
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: "made-up",
  options: [{ value: "made-up", name: "Made up" }],
};
const servers = new Map();
let sessions = 0;
const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const say = (sessionId, text) =>
  send({
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    },
  });

/** One tool call through the bridge program T3 Code gives every agent, with this session's credential. */
async function useTool(server, name, args) {
  const bridge = NodeChildProcess.spawn(server.command, server.args, {
    env: {
      ...process.env,
      ...Object.fromEntries((server.env ?? []).map((entry) => [entry.name, entry.value])),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const answers = new Map();
  NodeReadline.createInterface({ input: bridge.stdout }).on("line", (text) => {
    const message = JSON.parse(text);
    answers.get(message.id)?.(message);
  });
  const tell = (message) =>
    bridge.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const ask = (id, method, params) =>
    new Promise((done, fail) => {
      answers.set(id, done);
      setTimeout(() => fail(new Error(`T3 Code's bridge never answered ${method}`)), 20_000);
      tell({ id, method, params });
    });
  try {
    await ask(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "made-up", version: "1" },
    });
    tell({ method: "notifications/initialized" });
    const body = await ask(2, "tools/call", { name, arguments: args });
    const words = body.result?.content?.map((part) => part.text ?? "").join(" ");
    const refused = body.error !== undefined || body.result?.isError === true;
    return `${refused ? "TOOL REFUSED" : "TOOL ANSWERED"} ${(words ?? JSON.stringify(body)).slice(0, 400)}`;
  } finally {
    bridge.kill();
  }
}

for await (const line of NodeReadline.createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  if (method === "initialize")
    send({
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "made-up", version: "1.0.0" },
        agentCapabilities: { mcpCapabilities: { http: true, sse: false } },
        authMethods: [],
      },
    });
  else if (method === "session/new") {
    const sessionId = `made-up-${process.pid}-${++sessions}`;
    servers.set(sessionId, params?.mcpServers ?? []);
    send({ id, result: { sessionId, configOptions: [model] } });
  } else if (method === "session/set_config_option")
    send({ id, result: { configOptions: [model] } });
  else if (method === "session/prompt") {
    const text = (params?.prompt ?? []).map((part) => part?.text ?? "").join("\n");
    const [, tool, args] = /\buse (t3_\w+) (\{.*\})/.exec(text) ?? [];
    const own = (servers.get(params.sessionId) ?? []).find((server) => server.name === "t3-code");
    if (!tool) say(params.sessionId, "Hello from the made-up agent.");
    else if (!own) say(params.sessionId, "TOOL REFUSED T3 Code gave this agent no tools");
    else
      say(
        params.sessionId,
        await useTool(own, tool, JSON.parse(args)).catch((error) => `TOOL REFUSED ${error}`),
      );
    send({ id, result: { stopReason: "end_turn" } });
  } else send({ id, error: { code: -32601, message: "Method not found" } });
}
