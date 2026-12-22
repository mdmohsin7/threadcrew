import {
  AuthStandardClientScopes,
  isTeamViewerToken,
  TEAM_API,
  TeamAdminCommand,
  TeamRead,
  TeamLogin,
  TeamPoll,
  TeamWrite,
  TeamHostKey,
  TeamRedeem,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as Access from "./access.ts";
import * as TeamSharing from "./TeamSharing.ts";

const headers = { "cache-control": "no-store" };
const reject = (status: number) => HttpServerResponse.empty({ status, headers });
const respond = (value: unknown) => HttpServerResponse.json(value, { headers });
const onFailure = (error: TeamSharing.TeamSharingError) =>
  Effect.succeed(reject(error.reason === "storage" ? 500 : error.reason === "missing" ? 404 : 403));

const body = (request: HttpServerRequest.HttpServerRequest, size = 32_768) =>
  request.json.pipe(Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(size)));

const isHostKey = Schema.is(TeamHostKey);
const decodeAdmin = Schema.decodeUnknownEffect(TeamAdminCommand);
const decodeRedeem = Schema.decodeUnknownEffect(TeamRedeem);
const decodeRead = Schema.decodeUnknownEffect(TeamRead);

const admin = HttpRouter.add(
  "POST",
  `${TEAM_API}/admin`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // The host normally prefers a browser cookie over an explicit bearer credential.
    if (request.headers.cookie || !EnvironmentAuth.parseBearerToken(request)) return reject(403);
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
    if (
      session._tag === "None" ||
      !AuthStandardClientScopes.every((scope) => session.value.scopes.includes(scope))
    ) {
      return reject(403);
    }
    const command = yield* body(request).pipe(Effect.flatMap(decodeAdmin), Effect.option);
    if (command._tag === "None") return reject(400);
    const service = yield* TeamSharing.TeamSharing;
    const result = yield* service.admin(command.value);
    if (command.value.type === "remove") yield* Access.revokeMember(command.value.memberId);
    return yield* respond(result);
  }).pipe(
    Effect.catchTags({ TeamSharingError: onFailure }),
    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, () => Effect.succeed(reject(500))),
  ),
);

const admit = <T extends object>(
  result: T | { readonly memberId: string; readonly name: string },
) =>
  "memberId" in result
    ? Access.pairMember(result).pipe(
        Effect.flatMap(respond),
        Effect.orElseSucceed(() => reject(500)),
      )
    : respond(result);

const redeem = HttpRouter.add(
  "POST",
  `${TEAM_API}/redeem`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const data = yield* body(request).pipe(Effect.flatMap(decodeRedeem), Effect.option);
    if (data._tag === "None") return reject(400);
    const service = yield* TeamSharing.TeamSharing;
    return yield* service.redeem(data.value.invite).pipe(Effect.flatMap(admit));
  }).pipe(Effect.catchTags({ TeamSharingError: onFailure })),
);

const read = HttpRouter.add(
  "POST",
  `${TEAM_API}/read`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const token = EnvironmentAuth.parseBearerToken(request);
    if (!isTeamViewerToken(token)) return reject(403);
    const data = yield* body(request).pipe(Effect.flatMap(decodeRead), Effect.option);
    if (data._tag === "None") return reject(400);
    const service = yield* TeamSharing.TeamSharing;
    return yield* service.read(token, data.value).pipe(Effect.flatMap(respond));
  }).pipe(Effect.catchTags({ TeamSharingError: onFailure })),
);

const login = HttpRouter.add(
  "POST",
  `${TEAM_API}/login`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const input = yield* body(request).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(TeamLogin)),
      Effect.option,
    );
    if (input._tag === "None") return reject(400);
    const service = yield* TeamSharing.TeamSharing;
    return yield* service.login(input.value).pipe(Effect.flatMap(admit));
  }).pipe(Effect.catchTags({ TeamSharingError: onFailure })),
);
const bridge = HttpRouter.add(
  "POST",
  `${TEAM_API}/bridge`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const key = EnvironmentAuth.parseBearerToken(request);
    if (!isHostKey(key)) return reject(403);
    const input = yield* body(request, 6_000_000).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(TeamPoll)),
      Effect.option,
    );
    if (input._tag === "None") return reject(400);
    const service = yield* TeamSharing.TeamSharing;
    return yield* service.poll(key, input.value).pipe(Effect.flatMap(respond));
  }).pipe(Effect.catchTags({ TeamSharingError: onFailure })),
);
const write = HttpRouter.add(
  "POST",
  `${TEAM_API}/write`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const token = EnvironmentAuth.parseBearerToken(request);
    if (!isTeamViewerToken(token)) return reject(403);
    const input = yield* body(request).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(TeamWrite)),
      Effect.option,
    );
    if (input._tag === "None") return reject(400);
    const service = yield* TeamSharing.TeamSharing;
    return yield* service
      .write(token, input.value.hostId, input.value.query)
      .pipe(Effect.flatMap(respond));
  }).pipe(Effect.catchTags({ TeamSharingError: onFailure })),
);
const logout = HttpRouter.add(
  "POST",
  `${TEAM_API}/logout`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const token = EnvironmentAuth.parseBearerToken(request);
    if (!isTeamViewerToken(token)) return reject(403);
    const service = yield* TeamSharing.TeamSharing;
    return yield* service.logout(token).pipe(Effect.flatMap(respond));
  }).pipe(Effect.catchTags({ TeamSharingError: onFailure })),
);
const options = HttpRouter.add(
  "POST",
  `${TEAM_API}/options`,
  Effect.gen(function* () {
    const service = yield* TeamSharing.TeamSharing;
    return yield* respond({ oidc: service.oidc, fullAccess: service.fullAccess });
  }),
);
export const routes = Layer.mergeAll(options, admin, redeem, read, login, bridge, write, logout);
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    return (yield* TeamSharing.enabled) ? routes : Layer.empty;
  }),
);
