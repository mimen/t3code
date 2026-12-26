// launch.mjs <port>: built server and web app on a throwaway home (/proof-sign-in, /proof-cold-start).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const port = Number(process.argv[2]);
const here = NodeURL.fileURLToPath(new URL(".", import.meta.url));
const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-"));
const userdata = NodePath.join(home, "userdata");
const bots = NodePath.join(home, "bots");
const work = NodePath.join(home, "work", "Lantern shop");
for (const folder of [userdata, bots, work]) NodeFS.mkdirSync(folder, { recursive: true });
const git = (...args) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=Made Up", "-c", "user.email=a@example.invalid", ...args],
    {
      cwd: work,
    },
  );
NodeFS.writeFileSync(NodePath.join(work, "README.md"), "# Lantern shop\n");
git("init", "--quiet", "--initial-branch=main");
git("add", "--all");
git("commit", "--quiet", "--message", "Start");

// "Finance" has no lead, which is the shape that once looked nested under the bot above it.
const BOTS = [
  { id: "chief-of-staff", name: "Chief of staff", title: "Chief of staff" },
  { id: "bot-doctor", name: "Bot Doctor", title: "Bot Doctor", asks: 1 },
  {
    id: "expense-organizer",
    name: "Expense Organizer",
    title: "Expenses",
    group: "Finance",
    asks: 1,
  },
  { id: "invoice-sender", name: "Invoice Sender", title: "Invoices", group: "Finance", asks: 1 },
];
for (const bot of BOTS)
  NodeFS.writeFileSync(
    NodePath.join(bots, `${bot.id}.md`),
    `---\nname: ${bot.name}\n${bot.group ? `group: ${bot.group}\n` : ""}---\n\nA made-up bot.\n`,
  );
const off = [
  "codex",
  "claudeAgent",
  "cursor",
  "muse",
  "pi",
  "opencode",
  "antigravity",
  "grok",
  "kiro",
  "fx",
];
NodeFS.writeFileSync(
  NodePath.join(userdata, "settings.json"),
  JSON.stringify({
    forkBotsDirectory: bots,
    defaultModelSelection: { instanceId: "madeup", model: "made-up" },
    providerInstances: {
      ...Object.fromEntries(off.map((driver) => [driver, { driver, enabled: false }])),
      madeup: {
        driver: "acpRegistry",
        displayName: "Made up",
        enabled: true,
        config: {
          source: "local",
          commandPath: process.execPath,
          commandArgs: [NodePath.join(here, "agent.mjs")],
        },
      },
    },
  }),
);

const freePort = () =>
  new Promise((done) => {
    const server = NodeNet.createServer().listen(0, "127.0.0.1", () => {
      const { port: free } = server.address();
      server.close(() => done(free));
    });
  });
const inner = await freePort();
const origin = `http://127.0.0.1:${inner}`;
const bin = NodePath.resolve("apps/server/dist/bin.mjs");
const env = {
  PATH: process.env.PATH,
  HOME: home,
  TMPDIR: NodeOS.tmpdir(),
  T3CODE_NO_BROWSER: "1",
  T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
};
const server = NodeChildProcess.spawn(
  process.execPath,
  [bin, "--mode", "web", "--host", "127.0.0.1", "--port", String(inner), "--base-dir", home],
  { env, stdio: ["ignore", "inherit", "inherit"] },
);
const stop = () => server.kill("SIGTERM");
process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});
process.on("exit", stop);
server.on("exit", (code) => process.exit(code ?? 1));

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
for (let tries = 0; ; tries += 1) {
  if ((await fetch(`${origin}/.well-known/t3/environment`).catch(() => null))?.ok) break;
  if (tries > 300) throw new Error("the built server never answered");
  await wait(200);
}
const cli = (...args) =>
  NodeChildProcess.execFileSync(process.execPath, [bin, ...args, "--base-dir", home], {
    env,
    encoding: "utf8",
  }).trim();
const bearer = {
  authorization: `Bearer ${cli("auth", "session", "issue", "--token-only", "--label", "proof")}`,
};
const post = async (path, body) => {
  const answer = await fetch(origin + path, {
    method: "POST",
    headers: { ...bearer, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!answer.ok)
    throw new Error(`${path} answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`);
  return answer.json();
};

/** Sends commands the way the web app does, over its own socket. */
const connect = async () => {
  const { ticket } = await post("/api/auth/websocket-ticket");
  const socket = new WebSocket(
    `${origin.replace("http", "ws")}/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(ticket)}`,
  );
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    for (const message of [JSON.parse(String(data))].flat())
      if (message._tag === "Exit") waiting.get(String(message.requestId))?.(message.exit);
  };
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error("the socket was refused"));
  });
  let next = 0;
  return async (tag, payload) => {
    const id = String(++next);
    const exit = await new Promise((done) => {
      waiting.set(id, done);
      socket.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
    });
    if (exit._tag !== "Success")
      throw new Error(`${tag} ${payload.type ?? ""} failed: ${JSON.stringify(exit).slice(0, 400)}`);
    return exit.value;
  };
};
const uuid = () => crypto.randomUUID();
const project = await post("/api/projects/mutate", {
  type: "project.create",
  commandId: uuid(),
  projectId: uuid(),
  title: "Lantern shop",
  workspaceRoot: work,
});
const rpc = await connect();
const command = (type, fields) =>
  rpc("orchestration.dispatchCommand", { type, commandId: uuid(), ...fields });
const threads = {};
for (const bot of [...BOTS, { id: null, title: "Fold the paper lanterns" }]) {
  const threadId = uuid();
  threads[bot.id ?? "plain"] = threadId;
  await command("thread.create", {
    threadId,
    projectId: project.id,
    title: bot.title,
    modelSelection: { instanceId: "madeup", model: "made-up" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  if (bot.id) await command("thread.bot.set", { threadId, botId: bot.id });
  // Bots couldn't report before November 30.
  if (bot.asks)
    await command("thread.bot.report", {
      threadId,
      asks: bot.asks,
      status: "Waiting for a yes",
      due: true,
    }).catch((error) => console.log(String(error).slice(0, 200)));
}
NodeFS.writeFileSync(NodePath.join(home, "threads.json"), JSON.stringify(threads));

// The app asks for the list of machines without cookies, so a slow list is slow for everyone for a moment.
let listArrives = 0;
NodeHttp.createServer(async (request, response) => {
  const path = new URL(request.url, origin).pathname;
  if (path === "/proof-sign-in" || path === "/proof-cold-start") {
    const { credential } = await post("/api/auth/pairing-token", {});
    const signed = await fetch(`${origin}/api/auth/browser-session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ credential }),
    });
    listArrives = path === "/proof-cold-start" ? Date.now() + 5000 : 0;
    response.writeHead(302, { location: "/", "set-cookie": signed.headers.getSetCookie() }).end();
    return;
  }
  if (path === "/.well-known/t3/environment") await wait(Math.max(0, listArrives - Date.now()));
  const onward = NodeHttp.request(
    origin + request.url,
    { method: request.method, headers: request.headers },
    (answer) => {
      response.writeHead(answer.statusCode, answer.headers);
      answer.pipe(response);
    },
  );
  onward.on("error", () => response.destroy());
  request.pipe(onward);
})
  .on("upgrade", (request, socket, head) => {
    const onward = NodeNet.connect(inner, "127.0.0.1", () => {
      const lines = [`${request.method} ${request.url} HTTP/1.1`];
      for (let i = 0; i < request.rawHeaders.length; i += 2)
        lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
      onward.write(`${lines.join("\r\n")}\r\n\r\n`);
      onward.write(head);
      onward.pipe(socket).pipe(onward);
    });
    onward.on("error", () => socket.destroy());
    socket.on("error", () => onward.destroy());
  })
  .listen(port, "127.0.0.1", () => {
    console.log(`threads ${JSON.stringify(threads)}`);
    console.log(`ready on ${port}, home ${home}`);
  });
