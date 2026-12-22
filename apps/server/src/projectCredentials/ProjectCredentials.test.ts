import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectCredentials from "./ProjectCredentials.ts";

const shop = ProjectId.make("shop");
const saved: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "client-a": { AWS_ACCESS_KEY_ID: "key-a", AWS_REGION: "ap-south-1" },
  "client-b": { AWS_ACCESS_KEY_ID: "key-b" },
  shop: { DATABASE_URL: "postgres://shop", ANTHROPIC_API_KEY: "the-shop-pays" },
};

/** Stands in for `sops` and `creds`; the files hold what SOPS leaves readable. */
const layerProcesses = Layer.succeed(
  ProcessRunner.ProcessRunner,
  ProcessRunner.ProcessRunner.of({
    run: ({ command, args }) => {
      const name = args.at(-1)?.split("/").at(-1)?.replace(".env", "") ?? "";
      return Effect.succeed({
        stdout: command === "sops" ? JSON.stringify(saved[name]) : "",
        stderr: "",
        code: 0 as ProcessRunner.ProcessRunOutput["code"],
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      });
    },
  }),
);

it.effect("gives a project's agents only what it turned on, and never a login by chance", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-credentials-" });
    yield* fileSystem.makeDirectory(`${directory}/bin`);
    yield* fileSystem.makeDirectory(`${directory}/secrets`);
    yield* fileSystem.writeFileString(`${directory}/bin/creds`, "");
    for (const [name, values] of Object.entries(saved)) {
      const lines = Object.keys(values).map((key) => `${key}=ENC[AES256_GCM,data:x]`);
      yield* fileSystem.writeFileString(
        `${directory}/secrets/${name}.env`,
        [...lines, "sops_version=3.13.3"].join("\n"),
      );
    }
    yield* Effect.gen(function* () {
      const credentials = yield* ProjectCredentials.ProjectCredentials;
      const select = (name: string, selected = true) =>
        credentials.update({ type: "select", projectId: shop, name, selected });
      const variables = Effect.map(
        Effect.suspend(() => credentials.forProject(shop)),
        (values) =>
          Object.fromEntries(
            Object.entries(values).map(([key, value]) => [key, Redacted.value(value)]),
          ),
      );
      assert.deepEqual(yield* variables, {});

      yield* select("client-a");
      yield* select("shop");
      // The agent's own provider must not start billing the shop's key.
      assert.deepEqual(yield* variables, {
        AWS_ACCESS_KEY_ID: "key-a",
        AWS_REGION: "ap-south-1",
        DATABASE_URL: "postgres://shop",
      });
      assert.deepEqual(yield* credentials.forProject(ProjectId.make("other")), {});
      const listed = yield* credentials.list(shop);
      assert.deepEqual(listed.selected, ["client-a", "shop"]);
      assert.deepEqual(listed.credentials.at(-1), {
        name: "shop",
        keys: ["DATABASE_URL", "ANTHROPIC_API_KEY"],
        withheld: ["ANTHROPIC_API_KEY"],
      });

      yield* select("client-b");
      const conflict = yield* Effect.flip(variables);
      assert.equal(conflict.reason, "conflict");
      yield* select("client-b", false);

      yield* fileSystem.remove(`${directory}/secrets/client-a.env`);
      const missing = yield* Effect.flip(variables);
      assert.equal(missing.reason, "missing");
    }).pipe(
      Effect.provide(
        ProjectCredentials.layer.pipe(
          Layer.provide(layerProcesses),
          Layer.provide(SqlitePersistence.layerMemory),
          Layer.provide(
            Layer.succeed(HostProcess.Environment, { THREADCREW_CREDENTIALS_DIR: directory }),
          ),
        ),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
