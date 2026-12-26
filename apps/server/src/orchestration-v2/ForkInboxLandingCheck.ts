import type { ForkInboxLand } from "@t3tools/contracts/forkInboxFacts";
import { forkInboxPullRequest } from "@t3tools/contracts/forkInboxPullRequest";
import type { OrchestrationV2Command } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import { LandingHeadChecked } from "./ForkInboxLanding.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

type ProjectShell = Effect.Success<
  ReturnType<ProjectService.ProjectService["Service"]["listShells"]>
>[number];

/** The project here that can read a pull request, or undefined where only another machine can. */
export function pullRequestReference(url: string, known: ReadonlyArray<ProjectShell>) {
  const link = sourceControlDefinitions.parseChangeRequestUrl(url)?.link;
  if (!link) return undefined;
  const reads = (
    test: "isChangeRequestInRepository" | "canReadChangeRequestOnHost",
    { repositoryIdentity: identity }: ProjectShell,
  ) =>
    identity?.provider !== undefined &&
    sourceControlDefinitions.get(identity.provider)[test](identity, link);
  const project =
    known.find((candidate) => reads("isChangeRequestInRepository", candidate)) ??
    known.find((candidate) => reads("canReadChangeRequestOnHost", candidate));
  return (
    project && {
      projectId: project.id,
      host: link.authority ?? link.host,
      repository: link.repository,
      number: link.number,
    }
  );
}

const landUrl = ({ repository, number, host }: ForkInboxLand) =>
  forkInboxPullRequest(
    {
      question: "",
      forkFacts: { pullRequest: { repository, number, ...(host ? { host } : {}) } },
    },
    "code",
    sourceControlDefinitions,
  )?.url;

/**
 * Asks the host whether the version the user approved is still the one it would land. Where no
 * project here can read it, the pin is what protects it: a landing command refuses a moved head.
 */
const checkLandingHead = Effect.fn("ForkInboxLanding.checkHead")(function* (land: ForkInboxLand) {
  const projects = yield* ProjectService.ProjectService;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const unreadable = "Could not check the pull request, so nothing was approved. Try again.";
  const known = yield* projects.listShells().pipe(Effect.mapError(() => unreadable));
  const url = landUrl(land);
  const reference = url && pullRequestReference(url, known);
  if (!reference) return;
  // Not the summary: GitHub's leaves the head out. The held detail may be older than the push.
  yield* pullRequests.invalidate({ reference });
  const { state, headSha } = yield* pullRequests
    .detail({ ...reference, allowStale: false })
    .pipe(Effect.mapError(() => unreadable));
  if (state !== "open")
    return yield* Effect.fail(`#${land.number} is already ${state}, so nothing was approved.`);
  if (headSha === undefined) return yield* Effect.fail(unreadable);
  if (headSha.toLowerCase() !== land.headSha)
    return yield* Effect.fail(
      `#${land.number} has new commits, so nothing was approved. Look at the new version and approve that one.`,
    );
});

/** Lets a command through. An approval to land goes on only once the host agreed on its head. */
export const checksLanding =
  (command: OrchestrationV2Command) =>
  <A, E, R>(dispatch: Effect.Effect<A, E, R>) => {
    const land = command.type === "runtime-request.respond" ? command.forkLand : undefined;
    const { commandId, type: commandType } = command;
    const check = Effect.gen(function* () {
      if (!land) return false;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      // A repeat of an approval the server took gets the same reply, whatever happened since.
      if (!(yield* threads.hasReceipt(commandId))) yield* checkLandingHead(land);
      return true;
    }).pipe(
      Effect.mapError(
        (cause) => new Orchestrator.OrchestratorDispatchError({ commandId, commandType, cause }),
      ),
    );
    return dispatch.pipe(Effect.provideServiceEffect(LandingHeadChecked, check));
  };

/** The same dispatch, with an approval to land checked on its way in. */
export const landingChecked =
  <Rest extends ReadonlyArray<unknown>, A, E, R>(
    dispatch: (command: OrchestrationV2Command, ...rest: Rest) => Effect.Effect<A, E, R>,
  ) =>
  (command: OrchestrationV2Command, ...rest: Rest) =>
    dispatch(command, ...rest).pipe(checksLanding(command));
