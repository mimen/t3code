#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/global-random -- A plain script around real processes and a browser.
// Photographs the same screens in two builds and says which ones changed. Both run side by side on
// the made-up data of the verify skill, so nothing here can reach a real thread or a paid model.
//
//   node scripts/fork/screens.ts <before checkout> <after checkout> <folder for the pictures>
//
// Each checkout needs its own build first: `vp build` in apps/web, then `vp pack` in apps/server.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { PNG } from "pngjs";

const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");
const launcher = NodePath.join(root, ".agents/skills/verify/launch.mjs");

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

interface App {
  readonly origin: string;
  readonly threads: Readonly<Record<string, string>>;
  readonly environmentId: string;
  readonly stop: () => Promise<void>;
}

type SignedIn = App & { readonly session: Awaited<ReturnType<BrowserContext["storageState"]>> };

interface Screen {
  readonly name: string;
  readonly size: typeof DESKTOP;
  readonly open: (page: Page, app: App) => Promise<unknown>;
  /** What has to be readable on it. Two blank pages would otherwise count as equal. */
  readonly shows: RegExp;
}

const go = (path: string) => (page: Page, app: App) => page.goto(app.origin + path);
const thread = (id: string) => (page: Page, app: App) =>
  page.goto(`${app.origin}/${app.environmentId}/${app.threads[id]}`);
const composer = (page: Page) =>
  page.locator("[contenteditable=true], textarea").filter({ visible: true }).last();
const sidebarRow = (page: Page) =>
  page.getByText("Fold the paper lanterns", { exact: true }).filter({ visible: true }).first();

const SCREENS: ReadonlyArray<Screen> = [
  { name: "home", size: DESKTOP, open: go("/"), shows: /Chief of staff/ },
  {
    name: "all-bots",
    size: DESKTOP,
    open: async (page, app) => {
      await thread("plain")(page, app);
      await composer(page).waitFor();
      await page.getByText("All bots", { exact: true }).filter({ visible: true }).first().click();
      await page.getByText("Finance", { exact: true }).filter({ visible: true }).first().click();
    },
    shows: /Finance[\s\S]*Expense Organizer/,
  },
  { name: "bot-map", size: DESKTOP, open: go("/bots/map"), shows: /Expense Organizer/ },
  { name: "inbox", size: DESKTOP, open: go("/bots/questions"), shows: /Order the paper lanterns/ },
  {
    name: "inbox-question",
    size: DESKTOP,
    open: async (page, app) => {
      await go("/bots/questions")(page, app);
      await page.getByText("Order the paper lanterns").filter({ visible: true }).first().click();
      // The page opens on this question, so only a picked answer sets it apart from the one above.
      await page.getByText("Not yet", { exact: true }).filter({ visible: true }).first().click();
    },
    shows: /They cost \$80/,
  },
  {
    name: "inbox-sign-in-task",
    size: DESKTOP,
    open: async (page, app) => {
      await go("/bots/questions")(page, app);
      await page.getByText("Sign in to the supplier").filter({ visible: true }).first().click();
    },
    shows: /Open the supplier's site/,
  },
  {
    name: "inbox-history",
    size: DESKTOP,
    open: async (page, app) => {
      await go("/bots/questions")(page, app);
      await page.getByRole("button", { name: "History" }).click();
    },
    shows: /Paint the shop door/,
  },
  { name: "today", size: DESKTOP, open: go("/bots/today"), shows: /Lanterns by noon/ },
  {
    name: "thread-question",
    size: DESKTOP,
    open: thread("expense-organizer"),
    shows: /Order forty lanterns\?/,
  },
  {
    name: "thread-menu",
    size: DESKTOP,
    open: async (page, app) => {
      await thread("plain")(page, app);
      await sidebarRow(page).click({ button: "right" });
    },
    shows: /Settle[\s\S]*Snooze|Snooze[\s\S]*Settle/,
  },
  {
    name: "command-palette",
    size: DESKTOP,
    open: async (page, app) => {
      await thread("plain")(page, app);
      await composer(page).waitFor();
      const field = page
        .getByRole("dialog")
        .getByRole("combobox")
        .or(page.getByRole("dialog").locator("input"));
      // The shortcut does nothing until the app has finished starting.
      await until("the command palette to open", async () => {
        if (await field.first().isVisible()) return true;
        await page.keyboard.press("Control+k");
        await page.waitForTimeout(400);
        return (await field.first().isVisible()) ? true : undefined;
      });
      await field.first().fill("@inv");
    },
    shows: /Invoice Sender/,
  },
  {
    name: "slash-menu",
    size: DESKTOP,
    open: async (page, app) => {
      await thread("plain")(page, app);
      await composer(page).click();
      await page.keyboard.type("/set");
    },
    shows: /\/?settle/i,
  },
  { name: "settings-bots", size: DESKTOP, open: go("/settings/bots"), shows: /Bots/ },
  { name: "settings-general", size: DESKTOP, open: go("/settings/general"), shows: /General/ },
  { name: "settings-look", size: DESKTOP, open: go("/settings/appearance"), shows: /Appearance/ },
  { name: "settings-about", size: DESKTOP, open: go("/settings/about"), shows: /SproutCode/ },
  { name: "narrow-home", size: PHONE, open: go("/"), shows: /Chief of staff/ },
  { name: "narrow-inbox", size: PHONE, open: go("/bots/questions"), shows: /Order the paper/ },
  { name: "narrow-today", size: PHONE, open: go("/bots/today"), shows: /Lanterns by noon/ },
  { name: "narrow-thread", size: PHONE, open: thread("expense-organizer"), shows: /Order forty/ },
];

async function until<A>(
  what: string,
  read: () => Promise<A | undefined> | A | undefined,
  seconds = 60,
) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await NodeTimersPromises.setTimeout(200);
  }
  throw new Error(`Waited ${seconds} s for ${what}`);
}

const today = () => {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

async function start(checkout: string, port: number): Promise<App> {
  const child = NodeChildProcess.spawn(process.execPath, [launcher, String(port)], {
    cwd: checkout,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => (said += chunk.toString()));
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  let home = "";
  // Stopping this script must not leave its servers behind.
  const orphaned = () => child.kill("SIGTERM");
  process.once("exit", orphaned);
  const stop = async () => {
    process.off("exit", orphaned);
    child.kill("SIGTERM");
    await exited;
    if (/\/t3-[^/]+$/.test(home)) NodeFS.rmSync(home, { recursive: true, force: true });
  };
  try {
    await until("the app to start", () => {
      if (child.exitCode !== null) throw new Error(`The app stopped: ${said.slice(-800)}`);
      return said.includes("ready on") ? true : undefined;
    });
    home = /home (\S+)/.exec(said)![1]!;
    const origin = `http://127.0.0.1:${port}`;
    const threads = JSON.parse(/threads (\{.*\})/.exec(said)![1]!) as Record<string, string>;
    const environment = (await (await fetch(`${origin}/.well-known/t3/environment`)).json()) as {
      readonly environmentId: string;
    };
    const cli = async (...args: ReadonlyArray<string>) =>
      (
        await execFile(
          process.execPath,
          [NodePath.join(checkout, "apps/server/dist/bin.mjs"), ...args, "--base-dir", home],
          { cwd: home, env: { PATH: process.env.PATH ?? "", HOME: home } },
        )
      ).stdout;
    /** Has a bot use one of T3 Code's own tools, and returns what the tool said. */
    const use = async (bot: string, tool: string, input: unknown) => {
      const show = () => cli("thread", "show", threads[bot]!, "--messages", "20", "--json");
      const before = await show();
      const count = (text: string) => text.split(/TOOL (?:ANSWERED|REFUSED)/).length;
      await cli("thread", "send", threads[bot]!, `use ${tool} ${JSON.stringify(input)}`);
      const after = await until(`${bot} to use ${tool}`, async () => {
        const now = await show();
        return count(now) > count(before) ? now : undefined;
      });
      const answer = /TOOL (?:ANSWERED|REFUSED)(?![\s\S]*TOOL (?:ANSWERED|REFUSED))[\s\S]{0,400}/;
      const text = answer.exec(after)![0];
      if (text.startsWith("TOOL REFUSED")) throw new Error(`${tool} for ${bot}: ${text}`);
      return text;
    };
    const question = {
      header: "Lanterns",
      question: "Order forty lanterns?",
      title: "Order the paper lanterns",
      context: "They cost $80.",
      options: [
        { label: "Order", description: "Buy them" },
        { label: "Wait", description: "Not yet" },
      ],
    };
    // One after another, because the Inbox lists them in the order they were asked.
    const asked = await use("expense-organizer", "t3_ask_user", { questions: [question] });
    await use("invoice-sender", "t3_ask_user", {
      questions: [
        {
          task: true,
          manualAuth: true,
          header: "Supplier",
          question: "Sign in to the supplier",
          title: "Sign in to the supplier",
          context: "Open the supplier's site and sign in once.",
          options: [],
        },
      ],
    });
    await use("bot-doctor", "t3_ask_user", {
      questions: [
        {
          ...question,
          header: "Door",
          question: "Paint the shop door red?",
          title: "Paint the shop door",
          context: "The paint is already here.",
        },
      ],
    });
    const requestId = /fork:inbox:[^"\\\s]+/.exec(asked)?.[0];
    if (requestId === undefined) throw new Error(`No request id in: ${asked}`);
    // The verify skill's bots have not signed up for a report, and only such a bot may write Today.
    const chief = NodePath.join(home, "bots/chief-of-staff.md");
    NodeFS.writeFileSync(
      chief,
      NodeFS.readFileSync(chief, "utf8").replace("---\n", "---\nreports:\n  - Today\n"),
    );
    await use("chief-of-staff", "t3_bot_status", {
      status: "Today is ready",
      today: {
        day: today(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        headline: "Lanterns by noon",
        summary: "One order holds up the shop.",
        lines: [
          {
            id: "order",
            section: "priority",
            title: "Decide on the lantern order",
            why: "The supplier closes early.",
            links: [{ threadId: threads["expense-organizer"], key: requestId }],
          },
        ],
        schedule: [{ title: "Open the shop", start: "09:00", end: "10:00" }],
      },
    });
    return { origin, threads, environmentId: environment.environmentId, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Times and ids differ between two runs of one build, so they are blanked before the picture. */
const blank = async (page: Page) => {
  await page.addStyleTag({
    content:
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
  });
  await page.evaluate(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const time =
      /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?\b|\bjust now\b|\bnow\b|\b\d+\s?(?:ms|s|m|min|h|sec|seconds?|minutes?)\b(?:\s\d+s)?(?: ago)?|\b127\.0\.0\.1:\d+|\/tmp\/t3-\w+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) {
      const text = node.nodeValue ?? "";
      if (time.test(text)) node.nodeValue = text.replace(time, "00");
      time.lastIndex = 0;
    }
    for (const field of document.querySelectorAll("input"))
      if (time.test(field.value)) field.value = field.value.replace(time, "00");
  });
};

async function photograph(browser: Browser, app: SignedIn, screen: Screen): Promise<Buffer> {
  const context = await browser.newContext({
    viewport: screen.size,
    reducedMotion: "reduce",
    storageState: app.session,
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    await screen.open(page, app);
    await until(
      `${screen.name} to show ${String(screen.shows)}`,
      async () => (screen.shows.test(await page.locator("body").innerText()) ? true : undefined),
      45,
    ).catch(async (error: unknown) => {
      const text = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 400);
      throw new Error(`${String(error)}. It shows: ${text}`);
    });
    await page.evaluate(() => document.fonts.ready);
    // Parts of a page arrive late, so it counts as finished once two pictures in a row are equal.
    let last: Buffer | undefined;
    return await until(
      `${screen.name} to stop changing`,
      async () => {
        await blank(page);
        const picture = await page.screenshot();
        const still = last?.equals(picture) === true;
        last = picture;
        if (still) return picture;
        await page.waitForTimeout(600);
        return undefined;
      },
      45,
    );
  } finally {
    await context.close();
  }
}

/** Signs in and answers one question the way a person does, so History has something in it. */
async function signIn(browser: Browser, app: App): Promise<SignedIn> {
  const context = await browser.newContext({ viewport: DESKTOP });
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  await page.goto(`${app.origin}/proof-sign-in`);
  await page.waitForLoadState("load");
  await page.goto(`${app.origin}/bots/questions`);
  await page.getByText("Paint the shop door").filter({ visible: true }).first().click();
  await page.getByText("Not yet").filter({ visible: true }).first().click();
  await page.waitForTimeout(500);
  const send = page.getByRole("button", { name: /^(Send|Answer|Submit|Confirm)/ });
  if (await send.first().isVisible()) await send.first().click();
  // An answer can be undone for a few seconds, and only then moves to History.
  await page.waitForTimeout(8_000);
  const session = await context.storageState();
  await context.close();
  return { ...app, session };
}

/** How many pixels differ by more than the smoothing of a letter's edge. */
function changedPixels(before: Buffer, after: Buffer) {
  const [a, b] = [PNG.sync.read(before), PNG.sync.read(after)];
  if (a.width !== b.width || a.height !== b.height) return { changed: a.width * a.height, diff: b };
  const diff = new PNG({ width: a.width, height: a.height });
  let changed = 0;
  for (let at = 0; at < a.data.length; at += 4) {
    const differs = [0, 1, 2].some(
      (part) => Math.abs(a.data[at + part]! - b.data[at + part]!) > 24,
    );
    if (differs) changed += 1;
    const shade = differs ? [230, 0, 60] : [0, 1, 2].map((part) => 200 + b.data[at + part]! / 5);
    diff.data.set([...shade, 255], at);
  }
  return { changed, diff };
}

/** A few pixels of antialiasing differ from run to run. A changed word is a few hundred. */
const TOLERATED_PIXELS = 40;
/** More pages at once would slow each other down until one misses its text. */
const AT_ONCE = 4;

/** The web build an app serves. Its file name changes with its content. */
async function webBuild(app: App): Promise<string> {
  const page = await (await fetch(app.origin)).text();
  const [, script] = /src="([^"]+\.js)"/.exec(page) ?? [];
  if (script === undefined) throw new Error(`${app.origin} serves no web app`);
  return NodePath.basename(script);
}

async function main([before, after, folder]: ReadonlyArray<string>) {
  if (before === undefined || after === undefined || folder === undefined)
    throw new Error("Usage: screens.ts <before checkout> <after checkout> <folder>");
  NodeFS.mkdirSync(folder, { recursive: true });
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => process.exit(130));
  const port = 20_000 + 2 * Math.floor(Math.random() * 12_000);
  const started = await Promise.allSettled([
    start(NodePath.resolve(before), port),
    start(NodePath.resolve(after), port + 1),
  ]);
  const apps = started.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []));
  let browser: Browser | undefined;
  let wrong = 0;
  try {
    for (const one of started) if (one.status === "rejected") throw one.reason;
    const [was, now] = await Promise.all(apps.map(webBuild));
    console.log(`Before serves ${was}, after serves ${now}`);
    if (was === now) console.log("That is the same web app twice, so only the server can differ.");
    browser = await chromium.launch();
    const chrome = browser;
    const signedIn = await Promise.all(apps.map((app) => signIn(chrome, app)));
    const look = async (screen: Screen) => {
      const pictures = await Promise.allSettled(
        signedIn.map((app) => photograph(chrome, app, screen)),
      );
      const [a, b] = pictures.map((one) => (one.status === "fulfilled" ? one.value : undefined));
      if (a === undefined || b === undefined) {
        const why = pictures.flatMap((one) =>
          one.status === "rejected" ? [String(one.reason)] : [],
        );
        return { same: false, line: `UNSEEN  ${screen.name}: ${why.join("; ")}` };
      }
      NodeFS.writeFileSync(NodePath.join(folder, `${screen.name}.before.png`), a);
      NodeFS.writeFileSync(NodePath.join(folder, `${screen.name}.after.png`), b);
      const { changed, diff } = changedPixels(a, b);
      const same = changed <= TOLERATED_PIXELS;
      const marked = NodePath.join(folder, `${screen.name}.diff.png`);
      if (same) NodeFS.rmSync(marked, { force: true });
      else NodeFS.writeFileSync(marked, PNG.sync.write(diff));
      return { same, line: `${same ? "SAME   " : "CHANGED"} ${screen.name}: ${changed} pixels` };
    };
    for (let at = 0; at < SCREENS.length; at += AT_ONCE)
      for (const { same, line } of await Promise.all(SCREENS.slice(at, at + AT_ONCE).map(look))) {
        if (!same) wrong += 1;
        console.log(line);
      }
  } finally {
    await browser?.close();
    await Promise.all(apps.map((app) => app.stop()));
  }
  console.log(`${SCREENS.length - wrong} of ${SCREENS.length} screens look the same`);
  return wrong === 0;
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url))
  process.exit((await main(process.argv.slice(2))) ? 0 : 1);
