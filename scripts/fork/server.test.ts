// oxlint-disable t3code/no-test-timeout-or-unreasoned-skip -- A real server and its agents take longer than the unit ceiling to start.
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { FEATURES } from "./features.ts";
import { startTestServer, until, type TestServer } from "./testServer.ts";

// One real server for the whole file: starting it is most of the time these take.
describe("the fork's jobs run in a real server", () => {
  let server: TestServer;
  let project: string;
  beforeAll(async () => {
    server = await startTestServer({ legacyName: "  Studio Mac  " });
    project = server.project("work");
    await server.cli(["project", "add", project]);
  }, 90_000);
  afterAll(() => server?.stop());

  it("starts every job of the fork", async () => {
    const [line] = await until("the fork's jobs", () => {
      const said = server.logged("fork jobs running");
      return said.length > 0 ? said : undefined;
    });
    const missing = FEATURES.flatMap((feature) => feature.jobs ?? []).filter(
      (job) => !new RegExp(`\\b${job}\\b`).test(line!),
    );
    expect(missing).toEqual([]);
  });

  it("migrates the saved name on startup before the first settings edit", () => {
    expect(server.settings().environmentName).toBe("Studio Mac");
    expect(server.settings()).not.toHaveProperty("forkEnvironmentName");
  });

  it.runIf(HostProcess.Platform.defaultValue() === "darwin")(
    "checks that its file watches still hear",
    async () => {
      const [line] = await until("the check to start", () => {
        const said = server.logged("file watches are checked");
        return said.length > 0 ? said : undefined;
      });
      expect(line).toContain("file watches are checked");
    },
  );

  it("tells the assigner's thread about a new thread", async () => {
    const assigner = await server.start(project, "Assign threads");
    server.updateSettings({ forkNewThreadNotifyThreadId: assigner });
    const created = await server.start(project, "Plan the trip");
    // Once its own run has ended the server is plainly at work, and the notice was due before that.
    await until("the new thread to finish", () =>
      server.runs(created)[0]?.status === "completed" ? true : undefined,
    );
    const notice = await until(
      "the notice",
      async () => (await server.show(assigner)).texts.find((text) => text.includes(created)),
      15,
    ).catch(() => "no notice");
    expect(notice).toContain("Plan the trip");
  }, 150_000);

  it("brings back an agent whose process is killed mid-turn", async (test) => {
    const before = new Set(server.agents());
    const thread = await server.start(project, "A long answer", {
      provider: "forkReplay",
      model: "bench-stream",
    });
    // A launch record can precede the first turn. Wait for Replay to stream into
    // this thread so the test cannot kill a provider probe or a starting session.
    const agent = await until("the first Replay response", async () => {
      const { texts } = await server.show(thread);
      if (!texts.some((text) => text.includes("Step 1:"))) return undefined;
      const started = server.agents().filter((pid) => !before.has(pid));
      return started.length === 1 && server.runs(thread)[0]?.status === "running"
        ? started[0]
        : undefined;
    });
    expect(server.agents()).toContain(agent);
    process.kill(agent, "SIGKILL");
    await until("the killed run to be marked failed", () =>
      server.runs(thread)[0]?.status === "failed" ? true : undefined,
    );
    const resumes = () => server.runs(thread).slice(1);
    const waits = () => {
      const said = server.logged("crash resume");
      return said.length > 0 && said.every((line) => line.includes("crash resume waiting"));
    };
    await until("a resume, or word of one", () => resumes()[0] ?? (waits() || undefined)).catch(
      () => undefined,
    );
    if (waits()) await until("the resume", () => resumes()[0]).catch(() => undefined);
    // Holding a resume back is right for as long as other work swamps the machine, which can be
    // longer than a test should wait. ForkCrashResume.story.ts proves what follows such a wait.
    test.skip(
      waits() && resumes().length === 0,
      "other work swamps this machine, so the resume rightly still waits",
    );
    const resumed = await until("the resume to run", () =>
      resumes()[0]?.status === "running" ? server.runs(thread) : undefined,
    ).catch(() => server.runs(thread));
    expect(
      resumed.map((run) => run.status),
      server.logged("crash resume").join("\n"),
    ).toEqual(["failed", "running"]);
    expect(resumed[1]!.prompt).toContain("process stopped unexpectedly");
  }, 300_000);
});
