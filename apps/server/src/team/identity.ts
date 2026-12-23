import { TeamHostKey, type TeamLogin, TrimmedNonEmptyString } from "@t3tools/contracts";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as oauth from "oauth4webapi";

const Name = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const Https = Schema.String.check(
  Schema.makeFilter((value) => URL.canParse(value) && new URL(value).protocol === "https:"),
);
/** A GitHub project board, as its page address reads. */
export const BOARD_ADDRESS =
  /^https:\/\/github\.com\/(orgs|users)\/([A-Za-z0-9-]+)\/projects\/(\d+)$/;
const Settings = Schema.Struct({
  name: Schema.optionalKey(Name),
  owner: Schema.optionalKey(Name),
  fullAccess: Schema.optionalKey(Schema.Boolean),
  board: Schema.optionalKey(Schema.String.check(Schema.isPattern(BOARD_ADDRESS))),
  sandboxImage: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/))),
  oidc: Schema.optionalKey(
    Schema.Struct({
      issuer: Https,
      clientId: TrimmedNonEmptyString,
      clientSecret: TrimmedNonEmptyString,
      redirectUri: Https,
      /** For a provider that proves every address itself but omits `email_verified`. */
      trustEmail: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  hub: Schema.optionalKey(
    Schema.Struct({
      origin: Schema.String.check(
        Schema.makeFilter((value) => {
          if (!URL.canParse(value)) return false;
          const url = new URL(value);
          return (
            url.origin === value &&
            (url.protocol === "https:" ||
              (url.protocol === "http:" && isLocalLoopbackHost(url.hostname)))
          );
        }),
      ),
      key: TeamHostKey,
    }),
  ),
}).check(Schema.makeFilter((value) => !(value.hub && (value.oidc || value.fullAccess))));
const decodeSettings = Schema.decodeEffect(Schema.fromJsonString(Settings));
const invalidSettings = () => new TeamConfigurationError({});
export const settings = Effect.gen(function* () {
  const path = yield* Config.String("THREADCREW_TEAM_CONFIG").pipe(Config.withDefault(""));
  if (!path) return Settings.make({});
  const fs = yield* FileSystem.FileSystem;
  const contents = yield* fs.readFileString(path);
  return yield* decodeSettings(contents, {
    onExcessProperty: "error",
  }).pipe(Effect.mapError(invalidSettings));
});
class TeamConfigurationError extends Schema.TaggedError<TeamConfigurationError>()(
  "TeamConfigurationError",
  {},
) {}

/** `reason` is for the server log only and never holds a token, code or address. */
export class LoginDenied extends Schema.TaggedError<LoginDenied>()("LoginDenied", {
  reason: Schema.String,
}) {}
const denied = (reason: string) => new LoginDenied({ reason });
const isLoginDenied = Schema.is(LoginDenied);
const failed = (cause: unknown) => {
  if (isLoginDenied(cause)) return cause;
  if (cause instanceof oauth.AuthorizationResponseError) return denied("provider refused sign-in");
  if (cause instanceof oauth.ResponseBodyError) return denied(`token request: ${cause.error}`);
  if (cause instanceof oauth.OperationProcessingError) {
    return denied(`${cause.code ?? "response"}: ${cause.message}`);
  }
  return denied("could not reach the provider");
};

export function makeLogin(config: typeof Settings.Type.oidc) {
  const pending = new Map<string, { nonce: string; verifier: string; expires: number }>();
  let provider: oauth.AuthorizationServer | undefined;
  return Effect.fn("TeamSharing.login")(function* (input: TeamLogin) {
    if (!config) return yield* denied("sign-in is not configured");
    const now = yield* Clock.currentTimeMillis;
    for (const [id, item] of pending) if (item.expires <= now) pending.delete(id);
    const challenge = input.type === "finish" ? pending.get(input.state) : undefined;
    if (input.type === "finish") {
      if (!challenge) return yield* denied("unknown or expired attempt");
      pending.delete(input.state);
    }
    return yield* Effect.tryPromise({
      try: async (signal) => {
        const issuer = new URL(config.issuer);
        const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) };
        const server = (provider ??= await oauth.processDiscoveryResponse(
          issuer,
          await oauth.discoveryRequest(issuer, options),
        ));
        if (!server.authorization_endpoint || !server.authorization_endpoint.startsWith("https://"))
          throw denied("no https authorization endpoint");
        if (input.type === "start") {
          const state = oauth.generateRandomState();
          const nonce = oauth.generateRandomNonce();
          const verifier = oauth.generateRandomCodeVerifier();
          const url = new URL(server.authorization_endpoint);
          const params = {
            client_id: config.clientId,
            redirect_uri: config.redirectUri,
            response_type: "code",
            scope: "openid email",
            state,
            nonce,
            code_challenge_method: "S256",
            code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
          };
          for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
          if (pending.size >= 256) throw denied("too many attempts in progress");
          pending.set(state, { nonce, verifier, expires: now + 300000 });
          return { url: url.href, state };
        }
        if (!challenge) throw denied("unknown or expired attempt");
        const client = { client_id: config.clientId };
        const parameters = oauth.validateAuthResponse(
          server,
          client,
          new URLSearchParams({
            state: input.state,
            code: input.code,
            ...(input.iss ? { iss: input.iss } : {}),
          }),
          input.state,
        );
        const response = await oauth.authorizationCodeGrantRequest(
          server,
          client,
          oauth.ClientSecretBasic(config.clientSecret),
          parameters,
          config.redirectUri,
          challenge.verifier,
          options,
        );
        const tokens = await oauth.processAuthorizationCodeResponse(server, client, response, {
          expectedNonce: challenge.nonce,
          requireIdToken: true,
        });
        await oauth.validateApplicationLevelSignature(server, response, options);
        const claims = oauth.getValidatedIdTokenClaims(tokens);
        if (typeof claims?.email !== "string" || !claims.email) throw denied("no email claim");
        if (
          claims.email_verified !== true &&
          !(config.trustEmail && claims.email_verified === undefined)
        )
          throw denied(
            claims.email_verified === undefined
              ? "email_verified is missing"
              : "email not verified",
          );
        return { issuer: claims.iss, subject: claims.sub, email: claims.email.toLowerCase() };
      },
      catch: failed,
    });
  });
}
