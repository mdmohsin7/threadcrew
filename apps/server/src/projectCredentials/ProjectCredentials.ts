// Logins and secrets a project's agents get, from the credentials repository on this machine.
import {
  type ProjectCredentialsCommand,
  ProjectCredentialsError,
  type ProjectCredentialsResult,
  type ProjectCredentialsSnapshot,
  type ProjectId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProcessRunner from "../processRunner.ts";

const EXTENSION = ".env";
const COMMAND_TIMEOUT = "30 seconds";

/**
 * A provider's own keys and settings would change which account pays for the agent or how it runs,
 * so an app that needs one gets it through `creds run` instead.
 */
const WITHHELD =
  /^(?:(?:ANTHROPIC|CLAUDE|OPENAI|CODEX|GEMINI|GOOGLE_GENAI|XAI|GROK|CURSOR|OPENROUTER|OPENCODE|KIRO|T3|T3CODE|THREADCREW|NODE|LD|DYLD|GIT|SOPS)_.*|GOOGLE_API_KEY|PATH|HOME|USER|SHELL|TMPDIR|BASH_ENV|ENV)$/u;

type Variables = Readonly<Record<string, Redacted.Redacted<string>>>;

export class ProjectCredentials extends Context.Service<
  ProjectCredentials,
  {
    readonly list: (
      projectId: ProjectId,
    ) => Effect.Effect<ProjectCredentialsSnapshot, ProjectCredentialsError>;
    /** `actor` is the team member's name, kept in the repository's history. */
    readonly update: (
      command: ProjectCredentialsCommand,
      actor?: string | undefined,
    ) => Effect.Effect<ProjectCredentialsResult, ProjectCredentialsError>;
    /** The variables of everything the project has turned on. */
    readonly forProject: (
      projectId: ProjectId,
    ) => Effect.Effect<Variables, ProjectCredentialsError>;
  }
>()("t3/projectCredentials/ProjectCredentials") {}

const decodeValues = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number]))),
);
const encodeValues = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const decodeAwsIdentity = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ Account: Schema.String })),
);

/** SOPS leaves names readable and encrypts the values. */
const savedKeys = (text: string) =>
  text
    .split("\n")
    .flatMap((line) => /^([A-Za-z_][A-Za-z0-9_]*)=/u.exec(line)?.[1] ?? [])
    .filter((key) => !key.startsWith("sops_"));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processes = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;
  const repository =
    environment.THREADCREW_CREDENTIALS_DIR?.trim() ||
    path.join(yield* HostProcess.HomeDirectory, "credentials");
  const command = path.join(repository, "bin", "creds");
  // Each change is a commit, and Git allows one at a time.
  const changing = yield* Semaphore.make(1);

  yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_project_credentials(
    project_id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(project_id, name))`;

  const fileOf = (name: string) => path.join(repository, "secrets", `${name}${EXTENSION}`);

  const run = Effect.fn("ProjectCredentials.run")(function* (
    executable: string,
    args: ReadonlyArray<string>,
    options?: { readonly stdin?: string; readonly actor?: string | undefined },
  ) {
    const output = yield* processes.run({
      command: executable,
      args,
      cwd: repository,
      timeout: COMMAND_TIMEOUT,
      // A login prompt would hang where nobody can see it.
      env: {
        GIT_TERMINAL_PROMPT: "0",
        ...(options?.actor === undefined ? {} : { GIT_AUTHOR_NAME: options.actor }),
      },
      ...(options?.stdin === undefined ? {} : { stdin: options.stdin }),
    });
    return output.code === 0
      ? output.stdout
      : yield* Effect.fail(`${path.basename(executable)} exited with ${output.code}`);
  });

  // Other machines change the repository too. Opening the settings brings their changes in.
  const refresh = yield* Effect.cachedWithTTL(
    changing
      .withPermits(1)(run(command, ["sync"]))
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not bring in changes to the credentials repository", { cause }),
        ),
        Effect.asVoid,
      ),
    "30 seconds",
  );

  const selectedBy = (projectId: ProjectId) =>
    sql<{ readonly name: string }>`
      SELECT name FROM threadcrew_project_credentials
      WHERE project_id = ${projectId} ORDER BY name`.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => rows.map(({ name }) => name)),
      Effect.mapError((cause) => new ProjectCredentialsError({ reason: "storage", cause })),
    );

  const list: ProjectCredentials["Service"]["list"] = Effect.fn("ProjectCredentials.list")(
    function* (projectId) {
      const selected = yield* selectedBy(projectId);
      const available = yield* fileSystem.exists(command).pipe(Effect.orElseSucceed(() => false));
      if (!available) return { available, credentials: [], selected };
      yield* refresh;
      const credentials = yield* fileSystem.readDirectory(path.join(repository, "secrets")).pipe(
        Effect.flatMap((files) =>
          Effect.forEach(
            files.filter((file) => file.endsWith(EXTENSION) && file !== EXTENSION).toSorted(),
            (file) =>
              fileSystem.readFileString(path.join(repository, "secrets", file)).pipe(
                Effect.map((text) => {
                  const keys = savedKeys(text);
                  return {
                    name: file.slice(0, -EXTENSION.length),
                    keys,
                    withheld: keys.filter((key) => WITHHELD.test(key)),
                  };
                }),
              ),
          ),
        ),
        Effect.mapError((cause) => new ProjectCredentialsError({ reason: "storage", cause })),
      );
      return { available, credentials, selected };
    },
  );

  const change = (
    credential: string,
    args: ReadonlyArray<string>,
    options: { readonly stdin?: string; readonly actor: string | undefined },
  ) =>
    changing
      .withPermits(1)(run(command, args, options))
      .pipe(
        Effect.mapError(
          (cause) => new ProjectCredentialsError({ reason: "save-failed", credential, cause }),
        ),
      );

  const update: ProjectCredentials["Service"]["update"] = Effect.fn("ProjectCredentials.update")(
    function* (input, actor) {
      const { name } = input;
      const storage = (cause: unknown) => new ProjectCredentialsError({ reason: "storage", cause });
      switch (input.type) {
        case "select":
          yield* (
            input.selected
              ? sql`INSERT INTO threadcrew_project_credentials(project_id, name)
                  VALUES (${input.projectId}, ${name}) ON CONFLICT DO NOTHING`
              : sql`DELETE FROM threadcrew_project_credentials
                  WHERE project_id = ${input.projectId} AND name = ${name}`
          ).pipe(Effect.mapError(storage));
          return {};
        case "save": {
          const stdin = yield* encodeValues(input.values).pipe(Effect.orDie);
          yield* change(name, ["save", name], { stdin, actor });
          return {};
        }
        case "unset":
          yield* change(name, ["unset", name, input.key], { actor });
          return {};
        case "remove":
          yield* change(name, ["remove", name], { actor });
          yield* sql`DELETE FROM threadcrew_project_credentials WHERE name = ${name}`.pipe(
            Effect.mapError(storage),
          );
          return {};
        case "check-aws": {
          const identity = yield* run(command, [
            "run",
            name,
            "--",
            "aws",
            "sts",
            "get-caller-identity",
            "--output",
            "json",
          ]).pipe(
            Effect.flatMap(decodeAwsIdentity),
            Effect.mapError(
              (cause) =>
                new ProjectCredentialsError({ reason: "check-failed", credential: name, cause }),
            ),
          );
          return { awsAccount: identity.Account };
        }
      }
    },
  );

  const open = Effect.fn("ProjectCredentials.open")(function* (name: string) {
    const file = fileOf(name);
    const saved = yield* fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false));
    if (!saved) return yield* new ProjectCredentialsError({ reason: "missing", credential: name });
    return yield* run("sops", ["decrypt", "--output-type", "json", file]).pipe(
      Effect.flatMap(decodeValues),
      Effect.mapError(
        (cause) => new ProjectCredentialsError({ reason: "locked", credential: name, cause }),
      ),
    );
  });

  // Fails rather than starting without a login: the agent could then act on whatever else it finds.
  const forProject: ProjectCredentials["Service"]["forProject"] = Effect.fn(
    "ProjectCredentials.forProject",
  )(function* (projectId) {
    const opened = yield* Effect.forEach(yield* selectedBy(projectId), open, {
      concurrency: "unbounded",
    });
    const variables: Record<string, Redacted.Redacted<string>> = {};
    for (const [key, value] of opened.flatMap((values) => Object.entries(values))) {
      if (WITHHELD.test(key)) continue;
      // Two logins for one service: neither may win by chance.
      if (key in variables) return yield* new ProjectCredentialsError({ reason: "conflict", key });
      variables[key] = Redacted.make(String(value));
    }
    return variables;
  });

  return ProjectCredentials.of({ list, update, forProject });
});

export const layer = Layer.effect(ProjectCredentials, make);

/** For runtimes without projects of their own, such as tests. */
export const layerNone = Layer.succeed(
  ProjectCredentials,
  ProjectCredentials.of({
    list: Effect.fn("ProjectCredentials.list")(() =>
      Effect.succeed({ available: false, credentials: [], selected: [] }),
    ),
    update: Effect.fn("ProjectCredentials.update")(() => Effect.succeed({})),
    forProject: Effect.fn("ProjectCredentials.forProject")(() => Effect.succeed({})),
  }),
);
