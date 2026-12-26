// oxlint-disable effecttsgo/global-console -- Prints the score for the fork's proof command.
import { startTestServer, until } from "./testServer.ts";

export async function resumeFleet(): Promise<boolean> {
  const server = await startTestServer();
  try {
    const project = server.project("fleet");
    await server.cli(["project", "add", project]);
    const threads: string[] = [];
    const agents = new Set<number>();
    for (let i = 0; i < 20; i++) {
      const before = new Set(server.agents());
      const thread = await server.start(project, `Long answer ${i + 1}`, {
        provider: "forkReplay",
        model: "bench-stream",
      });
      const pid = await until("a new active replay agent", () => {
        const started = server.agents().filter((pid) => !before.has(pid));
        return started.length === 1 && server.runs(thread)[0]?.status === "running"
          ? started[0]
          : undefined;
      });
      threads.push(thread);
      agents.add(pid);
    }
    // Recheck the launch records and the entire cohort before sending the first signal.
    const active = new Set(server.agents());
    if (
      agents.size !== 20 ||
      [...agents].some((pid) => !active.has(pid)) ||
      threads.some((thread) => {
        const runs = server.runs(thread);
        return runs.length !== 1 || runs[0]?.status !== "running";
      })
    ) {
      throw new Error("Expected twenty distinct active agents in the isolated server");
    }
    const start = performance.now();
    for (const pid of agents) process.kill(pid, "SIGKILL");
    let count = 0;
    try {
      await until(
        "all twenty replacement runs to start",
        () => {
          count = threads.filter((thread) => {
            const runs = server.runs(thread);
            return (
              runs.length === 2 &&
              runs[0]?.status === "failed" &&
              runs[1]?.status === "running" &&
              runs[1].prompt.includes("process stopped unexpectedly")
            );
          }).length;
          return count === 20 && server.agents().filter((pid) => !agents.has(pid)).length === 20
            ? true
            : undefined;
        },
        120,
      );
    } finally {
      console.log(`${count}/20 runs resumed once in ${Math.round(performance.now() - start)} ms`);
    }
    return true;
  } finally {
    await server.stop();
  }
}
