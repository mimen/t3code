import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import { FORK_TEXT_GENERATION_DEFAULT_FALLBACKS } from "@t3tools/contracts/forkTextGeneration";
import { TextGenerationError } from "@t3tools/contracts";
import type { ModelSelection } from "@t3tools/contracts";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { ServerProvider } from "@t3tools/contracts";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ManagedServerProvider } from "@t3tools/provider-core/server/snapshot";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as Quiescence from "@t3tools/shared/Quiescence";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect } from "vite-plus/test";

import * as Calls from "../../testkit/story/Calls.ts";
import * as StubAdapter from "../../testkit/story/StubAdapter.ts";
import * as ServerConfig from "../config.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TextGeneration from "./TextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";

const makeStaticSnapshot = (snapshot: ServerProvider): ManagedServerProvider => ({
  resolveMaintenance: () =>
    Effect.succeed({ provider: snapshot.driver, packageName: null, update: null }),
  getSnapshot: Effect.succeed(snapshot),
  refresh: Effect.succeed(snapshot),
  streamChanges: Stream.empty,
  applyUsageLimits: () => Effect.void,
});

const makeProviderInstance = (input: {
  readonly instanceId: string;
  readonly driver: string;
  readonly calls: ModelSelection[];
  readonly failWith?: string;
  readonly replyJson?: string;
  readonly investigatesCheckout?: boolean;
  readonly snapshot?: Partial<ServerProvider>;
}): ProviderInstance => {
  const instanceId = ProviderInstanceId.make(input.instanceId);
  const driver = ProviderDriverKind.make(input.driver);
  const snapshot: ServerProvider = {
    instanceId,
    driver,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    version: null,
    checkedAt: "1970-01-01T00:00:00Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...input.snapshot,
  };
  const runner: TextGenerationOperations.Runner = (request) =>
    Effect.sync(() => {
      input.calls.push(request.modelSelection);
    }).pipe(
      Effect.andThen(
        input.failWith !== undefined
          ? Effect.fail(
              new TextGenerationError({ operation: request.operation, detail: input.failWith }),
            )
          : TextGenerationOperations.decodeJsonReply(
              request,
              input.instanceId,
              input.replyJson ?? JSON.stringify({ title: `Title from ${input.instanceId}` }),
            ),
      ),
    );
  return {
    instanceId,
    driverKind: driver,
    continuationIdentity: { driverKind: driver, continuationKey: instanceId },
    displayName: undefined,
    enabled: snapshot.enabled,
    snapshot: makeStaticSnapshot(snapshot),
    orchestrationAdapter: StubAdapter.make({
      key: instanceId,
      config: { driver },
      calls: Calls.make(Quiescence.makeController().tracker),
      turns: new Map(),
    }),
    ...(input.investigatesCheckout === undefined
      ? {}
      : { investigatesCheckout: input.investigatesCheckout }),
    textGeneration: TextGenerationOperations.fromRunner(
      input.instanceId,
      input.investigatesCheckout === false
        ? TextGenerationOperations.withoutInvestigation(input.instanceId, runner)
        : runner,
    ),
  };
};

const makeService = (input: {
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly settings?: Partial<ServerSettings>;
  readonly httpClient?: HttpClient.HttpClient;
}) => {
  const registryLayer = Layer.effect(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
    Effect.map(ProviderInstanceRegistry.ProviderInstanceRegistry, (empty) =>
      ProviderInstanceRegistry.ProviderInstanceRegistry.of({
        ...empty,
        listInstances: Effect.succeed(input.instances),
        getInstance: (id) =>
          Effect.succeed(input.instances.find((instance) => instance.instanceId === id)),
      }),
    ),
  ).pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty));

  const sourceControlLayer = Layer.effect(
    SourceControlProviderRegistry.SourceControlProviderRegistry,
    SourceControlProviderRegistry.makeWithProviders([]),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer)),
        TestSourceControlHost.layer(),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3code-fork-textgen-test-" }),
      ),
    ),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

  return TextGeneration.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        registryLayer,
        TextGenerators.layer.pipe(
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              input.httpClient ?? HttpClient.make(() => Effect.die("unexpected http request")),
            ),
          ),
          Layer.provide(NodeServices.layer),
          Layer.provide(NodeCrypto.layer),
        ),
        sourceControlLayer,
        ProviderInstallationGate.layer,
      ).pipe(
        Layer.provideMerge(
          ServerSettingsService.layerTest({
            providerInstances: {
              [ProviderInstanceId.make("antigravity")]: {
                driver: ProviderDriverKind.make("antigravity"),
                enabled: true,
                config: {},
              },
              ...input.settings?.providerInstances,
            },
            ...input.settings,
          }),
        ),
      ),
    ),
  );
};

it.effect("walks default fallbacks (helium -> sonnet -> sol) when primary fails at runtime", () =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const service = yield* makeService({
      instances: [
        makeProviderInstance({
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          calls,
          failWith: "You've hit your usage limit",
        }),
        makeProviderInstance({
          instanceId: "antigravity",
          driver: "antigravity",
          calls,
          failWith: "Antigravity quota exceeded",
        }),
        makeProviderInstance({
          instanceId: "codex",
          driver: "codex",
          calls,
        }),
      ],
    });

    const primary: ModelSelection = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5-6",
    };
    const result = yield* service.generateThreadTitle({
      cwd: "/tmp",
      message: "Regenerate this title",
      linkedContext: "",
      modelSelection: primary,
    });

    expect(result).toEqual({ title: "Title from codex" });
    // Sonnet is not tried twice; Helium is tried first, then Sol.
    expect(calls).toEqual([
      primary,
      FORK_TEXT_GENERATION_DEFAULT_FALLBACKS[0],
      FORK_TEXT_GENERATION_DEFAULT_FALLBACKS[2],
    ]);
  }),
);

it.effect("uses helium first when primary Claude usage window is already exhausted", () =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const service = yield* makeService({
      instances: [
        makeProviderInstance({
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          calls,
          snapshot: {
            usageLimits: {
              checkedAt: "1970-01-01T00:00:00Z",
              windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 100 }],
            },
          },
        }),
        makeProviderInstance({
          instanceId: "antigravity",
          driver: "antigravity",
          calls,
        }),
        makeProviderInstance({
          instanceId: "codex",
          driver: "codex",
          calls,
        }),
      ],
    });

    const result = yield* service.generateThreadTitle({
      cwd: "/tmp",
      message: "Regenerate this title",
      linkedContext: "",
      modelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-5-6",
      },
    });

    expect(result).toEqual({ title: "Title from antigravity" });
    expect(calls).toEqual([FORK_TEXT_GENERATION_DEFAULT_FALLBACKS[0]]);
  }),
);

it.effect("skips fallbacks that cannot generate text or are disabled for the project", () =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const projectId = ProjectId.make("project-1");
    const service = yield* makeService({
      instances: [
        makeProviderInstance({
          instanceId: "antigravity",
          driver: "antigravity",
          calls,
          snapshot: { supportsTextGeneration: false },
        }),
        makeProviderInstance({
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          calls,
        }),
        makeProviderInstance({
          instanceId: "codex",
          driver: "codex",
          calls,
        }),
      ],
      settings: {
        projectSettingsOverrides: {
          [projectId]: {
            providerInstances: {
              [ProviderInstanceId.make("claudeAgent")]: { enabled: false },
            },
          },
        },
      },
    });

    const result = yield* service.generateThreadTitle({
      cwd: "/tmp",
      message: "Regenerate this title",
      linkedContext: "",
      modelSelection: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-helium",
      },
      projectId,
    });

    expect(result).toEqual({ title: "Title from codex" });
    expect(calls).toEqual([FORK_TEXT_GENERATION_DEFAULT_FALLBACKS[2]]);
  }),
);

it.effect("falls back from a failing text generator to configured providers", () =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const generatorId = ProviderInstanceId.make("openrouter");
    const service = yield* makeService({
      instances: [
        makeProviderInstance({
          instanceId: "antigravity",
          driver: "antigravity",
          calls,
        }),
      ],
      settings: {
        textGenerators: {
          [generatorId]: {
            kind: "openaiCompatible",
            baseUrl: "https://openrouter.test/v1",
            apiKey: "test-key",
            enabled: true,
          },
        },
      },
      httpClient: HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
              status: 429,
              headers: { "content-type": "application/json" },
            }),
          ),
        ),
      ),
    });

    const result = yield* service.generateThreadTitle({
      cwd: "/tmp",
      message: "Regenerate this title",
      linkedContext: "",
      modelSelection: { instanceId: generatorId, model: "openai/gpt-4o-mini" },
    });

    expect(result).toEqual({ title: "Title from antigravity" });
    expect(calls).toEqual([FORK_TEXT_GENERATION_DEFAULT_FALLBACKS[0]]);
  }),
);

it.effect("skips non-investigating fallbacks for review guides", () =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const service = yield* makeService({
      instances: [
        makeProviderInstance({
          instanceId: "antigravity",
          driver: "antigravity",
          calls,
          investigatesCheckout: false,
          replyJson: JSON.stringify({ stops: [] }),
        }),
        makeProviderInstance({
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          calls,
          investigatesCheckout: true,
          failWith: "Claude usage limit",
        }),
        makeProviderInstance({
          instanceId: "codex",
          driver: "codex",
          calls,
          investigatesCheckout: true,
          replyJson: JSON.stringify({ stops: [] }),
        }),
      ],
    });

    const result = yield* service.generateReviewGuide({
      cwd: "/tmp",
      projectCwd: "/tmp",
      number: 1,
      title: "Change",
      description: "",
      baseBranch: "main",
      baseCommit: "abc",
      settledReview: "",
      modelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-5-6",
      },
    });

    expect(result).toEqual({ stops: [] });
    expect(calls).toEqual([
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-5-6",
      },
      FORK_TEXT_GENERATION_DEFAULT_FALLBACKS[2],
    ]);
  }),
);
