// Checks launch to Chief of staff, cold start, bot group alignment, and Inbox delivery (proof job bots).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

// proof runs this with a home folder of its own; the browser and its driver are in the real one.
const real = NodeOS.userInfo().homedir;
process.env.PLAYWRIGHT_BROWSERS_PATH ??= NodePath.join(real, "Library/Caches/ms-playwright");
const { chromium } = await import(
  NodePath.join(real, ".cache/proof/tools/node_modules/playwright-core/index.mjs")
);
const pictures = NodePath.join(process.env.WORK, "pictures");
NodeFS.mkdirSync(pictures, { recursive: true });
const wrong = [];
const right = (what, ok, saw) => {
  if (ok) console.log(what);
  else wrong.push(`${what} (it was ${JSON.stringify(saw)?.slice(0, 200)})`);
};
const port = 20_000 + 2 * Math.floor(Math.random() * 12_000);
const app = NodeChildProcess.spawn(
  process.execPath,
  [".agents/skills/verify/launch.mjs", String(port)],
  {
    stdio: ["ignore", "pipe", "inherit"],
  },
);
let said = "";
app.stdout.on("data", (chunk) => (said += chunk));
const until = async (test, seconds) => {
  for (let i = 0; i < seconds * 5; i += 1) {
    if (await test()) return true;
    await new Promise((done) => setTimeout(done, 200));
  }
  return false;
};
let browser;
try {
  if (
    !(await until(() => said.includes("ready on") || app.exitCode !== null, 60)) ||
    app.exitCode !== null
  )
    throw new Error(`the app didn't start: ${said.slice(-600)}`);
  const threads = JSON.parse(/threads (\{.*\})/.exec(said)[1]);
  browser = await chromium.launch();
  const visit = async (path) => {
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage();
    await page.goto(`http://127.0.0.1:${port}${path}`);
    return page;
  };
  const chief = (page) => page.url().endsWith(threads["chief-of-staff"]);

  const page = await visit("/proof-sign-in");
  right(
    "the app opens to the Chief of staff",
    await until(() => chief(page), 15),
    new URL(page.url()).pathname,
  );
  const cold = await visit("/proof-cold-start");
  await until(() => chief(cold), 15);
  await cold.waitForTimeout(1500);
  await cold.screenshot({ path: NodePath.join(pictures, "cold-start.png") });
  right(
    "and still does when the machines take 5 seconds to appear",
    chief(cold),
    new URL(cold.url()).pathname,
  );

  // Where each name starts, read off the screen. A group that starts further right than the lone bot
  // above it looks like that bot's child, whatever the code calls it.
  await page
    .getByText("All bots", { exact: true })
    .or(page.getByText("Show all"))
    .first()
    .click({ timeout: 3000 })
    .catch(() => undefined);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: NodePath.join(pictures, "bots.png") });
  const start = async (name) => {
    const box = await page
      .getByText(name, { exact: true })
      .filter({ visible: true })
      .first()
      .boundingBox({ timeout: 4000 })
      .catch(() => null);
    return box ? Math.round(box.x) : null;
  };
  const [lone, group] = [await start("Bot Doctor"), await start("Finance")];
  right(
    "a group of bots doesn't look nested under the bot above it",
    lone !== null && group !== null && group <= lone + 4,
    { "Bot Doctor starts at": lone, "Finance starts at": group },
  );

  await page.goto(
    `http://127.0.0.1:${port}/${new URL(page.url()).pathname.split("/")[1]}/${threads["expense-organizer"]}`,
  );
  const box = page.locator("[contenteditable=true], textarea").filter({ visible: true }).last();
  await box.click({ timeout: 15_000 });
  const ask = {
    questions: [
      {
        header: "Lanterns",
        question: "Order forty lanterns?",
        title: "Order the paper lanterns",
        context: "They cost $80.",
        options: [
          { label: "Order", description: "Buy them" },
          { label: "Wait", description: "Not yet" },
        ],
      },
    ],
  };
  await page.keyboard.insertText(`/here use t3_ask_user ${JSON.stringify(ask)}`);
  await page.waitForTimeout(800);
  // Enter can be swallowed while the composer is still catching up, so it is pressed until the words leave.
  await until(async () => {
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    return !(await box.innerText({ timeout: 1000 }).catch(() => "")).includes("t3_ask_user");
  }, 10);
  await until(
    async () => /TOOL (ANSWERED|REFUSED)/.test(await page.locator("body").innerText()),
    30,
  );
  await page.waitForTimeout(1000);
  await page.screenshot({ path: NodePath.join(pictures, "asked.png") });
  const answer = /TOOL (ANSWERED|REFUSED)[^\n]*/.exec(await page.locator("body").innerText())?.[0];
  right(
    "an agent's request is accepted",
    answer?.startsWith("TOOL ANSWERED"),
    answer ?? "the agent never answered",
  );
  const openedInbox = await page
    .getByText("Inbox", { exact: true })
    .filter({ visible: true })
    .first()
    .click({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  await page.waitForTimeout(1500);
  await page.screenshot({ path: NodePath.join(pictures, "inbox.png") });
  const inbox = await page.locator("body").innerText();
  right(
    "and it is in the Inbox",
    openedInbox && /Order (the paper|forty) lanterns/.test(inbox),
    openedInbox ? inbox.slice(0, 160) : "no Inbox tab",
  );
} finally {
  await browser?.close();
  app.kill("SIGTERM");
}
if (wrong.length) {
  console.error(`NOT TRUE: ${wrong.join("; ")}`);
  process.exit(1);
}
process.exit(0);
