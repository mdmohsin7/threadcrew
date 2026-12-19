import {
  isTeamInvite,
  isTeamViewerToken,
  TEAM_API,
  type TeamAdminCommand,
  ThreadId,
} from "@t3tools/contracts";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import * as Console from "effect/Console";
import * as Runtime from "effect/Runtime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { Argument, Command, Flag, GlobalFlag } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { type CliAuthLocationFlags, projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { printJson, reportThreadErrors, ThreadServerNotRunningError } from "./thread.ts";

class TeamCommandError extends Schema.TaggedError<TeamCommandError>()("TeamCommandError", {
  message: Schema.String,
}) {
  override readonly [Runtime.errorReported] = false;
}

const isTeamCommandError = Schema.is(TeamCommandError);
const reportTeamError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isTeamCommandError(error) ? Console.error(error.message) : Effect.void,
    ),
  );

const post = Effect.fn("cli.team.post")(
  function* (origin: string, action: "admin" | "redeem" | "read", body: unknown, token?: string) {
    const client = yield* HttpClient.HttpClient;
    const request = yield* HttpClientRequest.post(`${origin}${TEAM_API}/${action}`).pipe(
      HttpClientRequest.bodyJson(body),
    );
    const response = yield* client.execute(
      token ? HttpClientRequest.bearerToken(request, token) : request,
    );
    if (response.status !== 200) {
      return yield* new TeamCommandError({
        message:
          response.status === 403
            ? "Access denied. Check the credential and its expiry."
            : response.status === 404
              ? "Unavailable. Check the thread, membership and THREADCREW_TEAM_SHARING setting."
              : `Team request failed (HTTP ${response.status}).`,
      });
    }
    yield* printJson(yield* response.json);
  },
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
  Effect.timeout("15 seconds"),
  Effect.mapError((error) =>
    isTeamCommandError(error)
      ? error
      : new TeamCommandError({
          message:
            "No valid team response. Check the server address and connection before retrying.",
        }),
  ),
);

const admin = Effect.fn("cli.team.admin")(
  function* (flags: CliAuthLocationFlags, command: TeamAdminCommand) {
    const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
      quietLogs: true,
    });
    const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
    if (Option.isNone(running))
      return yield* new ThreadServerNotRunningError({ baseDir: config.baseDir });
    const { origin } = running.value;
    return yield* Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const session = yield* Effect.acquireRelease(
        auth.issueSession({
          subject: "cli",
          label: "Team administration",
          ttl: Duration.minutes(1),
        }),
        ({ sessionId }) => auth.revokeSession(sessionId).pipe(Effect.ignore({ log: true })),
      );
      yield* post(origin, "admin", command, session.token);
    }).pipe(
      Effect.scoped,
      Effect.provide(EnvironmentAuth.layerRuntime.pipe(Layer.provide(ServerConfig.layer(config)))),
    );
  },
  reportThreadErrors,
  reportTeamError,
);

const viewer = Effect.fn("cli.team.viewer")(function* (
  url: string,
  action: "redeem" | "read",
  threadId?: string,
  hostId?: string,
) {
  const endpoint = URL.canParse(url) ? new URL(url) : null;
  if (
    !endpoint ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== "/" ||
    endpoint.search ||
    endpoint.hash ||
    !(
      endpoint.protocol === "https:" ||
      (endpoint.protocol === "http:" && isLocalLoopbackHost(endpoint.hostname))
    )
  ) {
    return yield* new TeamCommandError({
      message: "Use an HTTPS server origin or HTTP on localhost.",
    });
  }
  const stdio = yield* Stdio.Stdio;
  const credential = (yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)).trim();
  if (action === "redeem" && isTeamInvite(credential)) {
    return yield* post(endpoint.origin, action, { invite: credential });
  }
  if (action === "read" && isTeamViewerToken(credential)) {
    return yield* post(endpoint.origin, action, { threadId, hostId, workspace: true }, credential);
  }
  return yield* new TeamCommandError({
    message: "Pipe the raw team credential to standard input.",
  });
}, reportTeamError);

const threadId = Argument.String("thread").pipe(
  Argument.withDescription("Thread ID from t3 thread list."),
  Argument.withSchema(ThreadId),
);
const origin = Argument.String("origin");
export const teamCommand = Command.make("team").pipe(
  Command.withDescription("Manage team members, machines and shared threads. Results are JSON."),
  Command.withSubcommands([
    Command.make("dashboard", projectLocationFlags).pipe(
      Command.withDescription(
        "Show local team access, connected machines, pending proposals and recent changes.",
      ),
      Command.withHandler((flags) => admin(flags, { type: "dashboard" })),
    ),
    Command.make("host", {
      ...projectLocationFlags,
      name: Argument.String("name"),
      owner: Argument.String("owner"),
    }).pipe(
      Command.withDescription(
        "Register an outbound machine and print its private connection key once.",
      ),
      Command.withHandler((flags) =>
        admin(flags, { type: "host", name: flags.name, owner: flags.owner }),
      ),
    ),
    Command.make("disconnect", { ...projectLocationFlags, id: Argument.String("host-id") }).pipe(
      Command.withDescription("Revoke a machine's connection key."),
      Command.withHandler((flags) => admin(flags, { type: "disconnect", hostId: flags.id })),
    ),
    Command.make("device", { ...projectLocationFlags, id: Argument.String("member-id") }).pipe(
      Command.withDescription("Create a second one-time device code for an active member."),
      Command.withHandler((flags) => admin(flags, { type: "device", memberId: flags.id })),
    ),
    Command.make("list", projectLocationFlags).pipe(
      Command.withDescription("List members, pending invitations and shares."),
      Command.withHandler((flags) => admin(flags, { type: "list" })),
    ),
    Command.make("invite", {
      ...projectLocationFlags,
      name: Argument.String("name"),
      email: Flag.String("email").pipe(Flag.optional),
    }).pipe(
      Command.withDescription("Create a one-time invitation valid for 24 hours."),
      Command.withHandler((flags) =>
        admin(flags, {
          type: "invite",
          name: flags.name,
          ...(Option.isSome(flags.email) ? { email: flags.email.value } : {}),
        }),
      ),
    ),
    Command.make("remove", {
      ...projectLocationFlags,
      memberId: Argument.String("member-id"),
    }).pipe(
      Command.withDescription("Cancel an invitation or revoke a viewer and remove their grants."),
      Command.withHandler((flags) => admin(flags, { type: "remove", memberId: flags.memberId })),
    ),
    Command.make("share", {
      ...projectLocationFlags,
      threadId,
      everyone: Flag.Boolean("everyone").pipe(
        Flag.withDescription("Share with every current and future viewer."),
        Flag.withDefault(false),
      ),
      memberIds: Flag.String("member").pipe(
        Flag.withDescription("Member ID from t3 team list. Repeat for each viewer."),
        Flag.atLeast(0),
      ),
    }).pipe(
      Command.withDescription(
        "Replace access to recent and future message text. Use --everyone or repeat --member <id>.",
      ),
      Command.withHandler((flags) =>
        (flags.everyone ? flags.memberIds.length > 0 : flags.memberIds.length === 0)
          ? Effect.fail(
              new TeamCommandError({
                message: "Choose either --everyone or one or more --member IDs.",
              }),
            ).pipe(reportTeamError)
          : admin(flags, {
              type: "share",
              threadId: flags.threadId,
              audience: flags.everyone
                ? { type: "team" }
                : { type: "selected", memberIds: flags.memberIds },
            }),
      ),
    ),
    Command.make("private", { ...projectLocationFlags, threadId }).pipe(
      Command.withDescription("Withdraw the thread from all team viewers."),
      Command.withHandler((flags) =>
        admin(flags, { type: "share", threadId: flags.threadId, audience: { type: "private" } }),
      ),
    ),
    Command.make("join", { origin }).pipe(
      Command.withDescription("Read one invitation from stdin and return a private viewer token."),
      Command.withHandler((flags) => viewer(flags.origin, "redeem")),
    ),
    Command.make("view", {
      origin,
      host: Flag.String("host").pipe(Flag.optional),
      thread: Flag.String("thread").pipe(Flag.optional),
    }).pipe(
      Command.withDescription(
        "Read a viewer token from stdin to list threads or read --thread <id>.",
      ),
      Command.withHandler((flags) =>
        viewer(
          flags.origin,
          "read",
          Option.getOrUndefined(flags.thread),
          Option.getOrUndefined(flags.host),
        ),
      ),
    ),
  ]),
);
