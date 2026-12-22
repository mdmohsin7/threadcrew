import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  type FeedbackInboxError,
  type FeedbackInboxSnapshot,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  TextGenerationError,
  ThreadId,
} from "@t3tools/contracts";
import type {
  FeedbackSortInput,
  FeedbackSortResult,
} from "@t3tools/provider-core/server/textGeneration";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { makeScheduledTaskDepsLayer } from "../../testkit/ScheduledTaskHarness.ts";
import * as FeedbackInbox from "./FeedbackInbox.ts";

const makeProvider = (id: string, auth: ServerProvider["auth"]["status"]): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: auth },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [
    { slug: "other", name: "Other", isCustom: false, capabilities: null },
    { slug: "usual", name: "Usual", isCustom: false, isDefault: true, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
});

/** Nobody has set a default model, as on a new server, and the first account is signed out. */
const layerProviders = Layer.effect(
  ProviderRegistry.ProviderRegistry,
  Effect.map(Effect.service(ProviderRegistry.ProviderRegistry), (empty) =>
    ProviderRegistry.ProviderRegistry.of({
      ...empty,
      getProviders: Effect.succeed([
        makeProvider("signed-out", "unauthenticated"),
        makeProvider("codex", "authenticated"),
      ]),
    }),
  ),
).pipe(Layer.provide(ProviderRegistry.layerEmpty));

const bug: FeedbackSortResult = {
  kind: "bug",
  title: "Checkout fails",
  summary: "Paying shows an error.",
  actionable: true,
  project: 1,
  sameAs: 0,
};

/** `sort` stands in for the model. Everything else is the real service. */
const withInbox = (
  sort: (input: FeedbackSortInput) => FeedbackSortResult | null,
  body: (
    launched: ReadonlyArray<ThreadLaunch.ThreadLaunchInput>,
  ) => Effect.Effect<void, FeedbackInboxError, FeedbackInbox.FeedbackInbox | Scope.Scope>,
) => {
  const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
  const layerDeps = makeScheduledTaskDepsLayer({
    decorateLaunch: (real) => ({
      ...real,
      launch: (input) => {
        launched.push(input);
        return real.launch(input);
      },
    }),
  });
  const textGeneration = TextGenerationOperations.fromRunner("FeedbackInboxTest", (request) =>
    Effect.fail(new TextGenerationError({ operation: request.operation, detail: "unused" })),
  );
  const layerTextGeneration = Layer.succeed(TextGeneration.TextGeneration, {
    ...textGeneration,
    sortFeedback: (input) => {
      const result = sort(input);
      return result === null
        ? Effect.fail(new TextGenerationError({ operation: "sortFeedback", detail: "down" }))
        : Effect.succeed(result);
    },
  });
  return Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const projects = yield* ProjectService.ProjectService;
    yield* projects.create({
      commandId: CommandId.make("create-project"),
      projectId: ProjectId.make("project-1"),
      title: "Shop",
      workspaceRoot: yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-feedback-" }),
      defaultModelSelection: null,
    });
    yield* body(launched).pipe(
      Effect.provide(
        FeedbackInbox.layer.pipe(Layer.provide(Layer.merge(layerTextGeneration, layerProviders))),
      ),
    );
  }).pipe(Effect.provide(Layer.merge(layerDeps, NodeServices.layer)), Effect.scoped);
};

const addSource = Effect.fn("addSource")(function* (autoPickUp = true) {
  const inbox = yield* FeedbackInbox.FeedbackInbox;
  const { linkPath } = yield* inbox.update({
    type: "add-source",
    name: "Support",
    projectId: null,
    autoPickUp,
  });
  const [, , , hookId = "", token = ""] = (linkPath ?? "").split("/");
  return { hookId, token };
});

const send = Effect.fn("send")(function* (
  source: { readonly hookId: string; readonly token: string },
  bodyText: string,
) {
  const inbox = yield* FeedbackInbox.FeedbackInbox;
  return yield* inbox.deliver({
    ...source,
    request: { method: "POST", path: "", query: "", headers: {}, bodyText },
  });
});

const whenSorted = (count: number) =>
  Effect.gen(function* () {
    const inbox = yield* FeedbackInbox.FeedbackInbox;
    const settled = (list: FeedbackInboxSnapshot) =>
      list.items.length === count && list.items.every((item) => item.status !== "sorting");
    return yield* inbox
      .subscribe()
      .pipe(Stream.filter(settled), Stream.runHead, Effect.map(Option.getOrThrow));
  });

describe("FeedbackInbox", () => {
  it.effect("starts a planning agent for a bug, once per message", () =>
    withInbox(
      () => bug,
      (launched) =>
        Effect.gen(function* () {
          const inbox = yield* FeedbackInbox.FeedbackInbox;
          const source = yield* addSource();
          // Ids can be past what a double holds.
          const report = (id: string) =>
            `{"id":${id},"from":"Ann <ann@example.com>","subject":"Help","html":"<style>p{}</style><p>Paying <b>fails</b></p>{{body.from}}"}`;
          assert.strictEqual(yield* send(source, report("1562834123456789101")), "accepted");
          assert.strictEqual(yield* send(source, report("1562834123456789101")), "duplicate");
          assert.strictEqual(yield* send(source, report("1562834123456789102")), "accepted");
          assert.strictEqual(yield* send(source, "{}"), "ignored");

          const { items } = yield* whenSorted(2);
          assert.deepStrictEqual(
            items.map(({ sender, title, status }) => ({ sender, title, status })),
            [1, 2].map(() => ({
              sender: "Ann <ann@example.com>",
              title: "Checkout fails",
              status: "picked-up" as const,
            })),
          );
          const [launch] = launched;
          assert.strictEqual(launched.length, 2);
          assert.strictEqual(launch?.interactionMode, "plan");
          assert.deepStrictEqual(launch?.modelSelection, {
            instanceId: ProviderInstanceId.make("codex"),
            model: "usual",
          });
          assert.strictEqual(launch?.runtimeMode, "approval-required");
          assert.include(launch?.initialMessage?.text, "Paying fails");
          const item = items[0];
          assert.strictEqual((yield* inbox.read(item?.id ?? "")).text.startsWith("Help"), true);
        }),
    ),
  );

  it.effect("starts nothing for what is not a clear bug or request", () => {
    const answers: Record<string, FeedbackSortResult | null> = {
      question: { ...bug, kind: "question" },
      spam: { ...bug, kind: "spam" },
      vague: { ...bug, actionable: false },
      broken: null,
    };
    return withInbox(
      (input) => answers[input.text] ?? null,
      (launched) =>
        Effect.gen(function* () {
          const source = yield* addSource();
          for (const text of Object.keys(answers)) yield* send(source, `{"text":"${text}"}`);
          const { items } = yield* whenSorted(4);
          const result = new Set(items.map((item) => `${item.kind} ${item.status} ${item.hold}`));
          assert.deepStrictEqual(
            result,
            new Set([
              "question open null",
              "spam dismissed null",
              "bug open unclear",
              "null open unsorted",
            ]),
          );
          assert.strictEqual(launched.length, 0);
        }),
    );
  });

  it.effect("joins a repeat report to the thread already on it", () =>
    withInbox(
      (input) => ({ ...bug, sameAs: input.known.length }),
      (launched) =>
        Effect.gen(function* () {
          const source = yield* addSource();
          yield* send(source, `{"text":"first"}`);
          const first = yield* whenSorted(1);
          yield* send(source, `{"text":"second"}`);
          const both = yield* whenSorted(2);
          assert.deepStrictEqual(both.items.map((item) => item.status).toSorted(), [
            "duplicate",
            "picked-up",
          ]);
          assert.strictEqual(
            both.items.every((item) => item.threadId === first.items[0]?.threadId),
            true,
          );
          assert.strictEqual(launched.length, 1);
        }),
    ),
  );

  it.effect("waits for a person when a source does not start agents, and lets them act once", () =>
    withInbox(
      () => bug,
      (launched) =>
        Effect.gen(function* () {
          const inbox = yield* FeedbackInbox.FeedbackInbox;
          yield* send(yield* addSource(false), `{"text":"broken"}`);
          const [item] = (yield* whenSorted(1)).items;
          assert.strictEqual(item?.hold, "manual");
          const itemId = item?.id ?? "";
          const started = yield* Effect.all(
            [
              inbox.update({ type: "pick-up", itemId }, "Ann"),
              inbox.update({ type: "pick-up", itemId }, "Bo"),
            ],
            { concurrency: 2 },
          );
          assert.strictEqual(started.filter((result) => result.threadId !== undefined).length, 1);
          assert.strictEqual(launched.length, 1);
          yield* inbox.update({ type: "reopen", itemId });
          yield* inbox.update({ type: "pick-up", itemId }, "Bo");
          const [again] = (yield* whenSorted(1)).items;
          assert.strictEqual(again?.handledBy, "Bo");
          // A new attempt is a new thread, not the one it was taken off.
          assert.notStrictEqual(
            launched[1]?.threadId,
            launched[0]?.threadId ?? ThreadId.make("none"),
          );
        }),
    ),
  );

  it.effect("accepts only the current link and slows a flood", () =>
    withInbox(
      () => ({ ...bug, kind: "other" }),
      () =>
        Effect.gen(function* () {
          const inbox = yield* FeedbackInbox.FeedbackInbox;
          const old = yield* addSource();
          const renewed = yield* inbox.update({ type: "renew-link", sourceId: old.hookId });
          const source = { hookId: old.hookId, token: renewed.linkPath?.split("/").at(-1) ?? "" };
          assert.strictEqual(yield* send(old, `{"text":"hi"}`), "not_found");
          for (let sent = 0; sent < 60; sent++) {
            assert.strictEqual(yield* send(source, `{"text":"${sent}"}`), "accepted");
          }
          assert.strictEqual(yield* send(source, `{"text":"more"}`), "rate_limited");
          yield* inbox.update({ type: "remove-source", sourceId: old.hookId });
          assert.strictEqual(yield* send(source, `{"text":"gone"}`), "not_found");
        }),
    ),
  );
});
