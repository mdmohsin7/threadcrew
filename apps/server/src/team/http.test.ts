import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  TEAM_API,
  TeamBatch,
  TeamDashboard,
  TeamPairing,
  TeamView,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { HttpRouter } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as TeamSharing from "./TeamSharing.ts";
import * as TeamHttp from "./http.ts";

const services = EnvironmentAuth.layer.pipe(
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "threadcrew-test-" })),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeInvitation = Schema.decodeUnknownSync(
  Schema.Struct({ invite: Schema.String, memberId: Schema.String }),
);
const decodeBatch = Schema.decodeUnknownSync(TeamBatch);
const decodeHost = Schema.decodeUnknownSync(
  Schema.Struct({ hostId: Schema.String, key: Schema.String }),
);
const decodeDashboard = Schema.decodeUnknownSync(TeamDashboard);
const decodeView = Schema.decodeUnknownSync(TeamView);
const decodePairing = Schema.decodeUnknownSync(TeamPairing);
const decodeSession = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }));

it.effect("keeps the dashboard disabled and does not create team tables without opt-in", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const team = yield* TeamSharing.TeamSharing;
    expect(yield* team.admin({ type: "dashboard" }).pipe(Effect.flip)).toMatchObject({
      reason: "denied",
    });
    expect(
      yield* sql`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'threadcrew_%'`,
    ).toEqual([]);
  }).pipe(
    Effect.provide(
      TeamSharing.serverLayer.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);

it.effect("limits team viewers to published history and revokes existing credentials", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const { handler, dispose } = HttpRouter.toWebHandler(
      TeamHttp.routes.pipe(
        HttpRouter.provideRequest(TeamSharing.layer),
        Layer.provideMerge(Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth)),
        Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
        Layer.provideMerge(
          Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer, NodeCrypto.layer),
        ),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const clockContext = Context.make(Clock.Clock, yield* Clock.Clock);
    const post = (path: string, token: string, body: unknown, status = 200) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`http://localhost${TEAM_API}/${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: json(body),
          }),
          clockContext,
        );
        expect(response.status, path).toBe(status);
        expect(response.headers.get("cache-control")).toBe("no-store");
        return status === 200 ? ((await response.json()) as unknown) : await response.text();
      });
    const owner = (yield* auth.issueSession()).token;
    const narrow = (yield* auth.issueSession({ scopes: ["orchestration:read"] })).token;
    const invite = (name: string) =>
      post("admin", owner, { type: "invite", name }).pipe(Effect.map(decodeInvitation));
    const redeem = (code: string) =>
      post("redeem", "", { invite: code }).pipe(Effect.map(decodeSession));
    const share = (audience: unknown, status = 200) =>
      post("admin", owner, { type: "share", threadId: "shared", audience }, status);
    const at = "2026-01-01T00:00:00.000Z";
    for (const id of ["private", "shared"]) {
      yield* sql`INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json
      ) VALUES (${id}, 'private-project', ${id}, 'codex', 'full-access', 'default', ${at}, ${at}, '{}')`;
    }
    yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES ('run','shared',1,'codex','completed',${at},'{}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_messages
      (message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
      VALUES ('msg','shared','run','assistant',0,${at},${at},'{"text":"visible","attachments":["hidden"]}')`;
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items
      (turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
      VALUES ('item','shared','run',1,'assistant_message','completed',${at},'{"messageId":"msg"}')`;

    yield* post("admin", narrow, { type: "list" }, 403);
    const a = yield* invite("Alex");
    const b = yield* invite("Sam");
    const alex = (yield* redeem(a.invite)).token;
    const sam = (yield* redeem(b.invite)).token;
    const deviceInvite = () =>
      post("admin", owner, { type: "device", memberId: a.memberId }).pipe(
        Effect.map(decodeInvitation),
      );
    const tablet = (yield* redeem((yield* deviceInvite()).invite)).token;
    expect(tablet).not.toBe(alex);
    const devices = decodeDashboard(yield* post("admin", owner, { type: "dashboard" })).devices;
    expect(devices.filter((d) => d.memberId === a.memberId)).toHaveLength(2);
    const cancelled = yield* deviceInvite();
    const pending = decodeDashboard(
      yield* post("admin", owner, { type: "dashboard" }),
    ).devices.find((d) => d.pending);
    yield* post("admin", owner, { type: "revoke", deviceId: pending?.deviceId });
    yield* post("redeem", "", { invite: cancelled.invite }, 403);
    yield* post("read", tablet, {});
    yield* post("redeem", "", { invite: a.invite }, 403);
    const roster = yield* post("admin", owner, { type: "list" });
    expect(json(roster)).not.toMatch(/tc_(invite|viewer)_|credential_hash/);
    yield* share({ type: "selected", memberIds: [] }, 400);
    yield* post("admin", alex, { type: "list" }, 403);
    yield* post("read", owner, {}, 403);
    expect(yield* post("read", alex, {})).toEqual({ threads: [] });
    yield* share({ type: "selected", memberIds: [a.memberId] });
    const workspace = decodeView(yield* post("read", alex, { workspace: true }));
    const hostId = "hosts" in workspace ? workspace.hosts?.[0]?.hostId : undefined;
    expect(hostId).toBeDefined();
    const machine = decodeHost(
      yield* post("admin", owner, { type: "host", name: "Laptop", owner: "Sam" }),
    );
    const nodeId = "b29251ce-a5de-4001-8be0-1e6a153cedc8";
    const hello = { nodeId, verify: nodeId };
    yield* post("bridge", alex, hello, 403);
    yield* post("bridge", machine.key, hello);
    yield* post("bridge", machine.key, { ...hello, nodeId: a.memberId }, 403);
    const duplicate = decodeHost(
      yield* post("admin", owner, { type: "host", name: "Other", owner: "Sam" }),
    );
    yield* post("bridge", duplicate.key, hello, 403);
    yield* post("admin", owner, { type: "disconnect", hostId: duplicate.hostId });
    const [combined] = yield* Effect.all(
      [
        post("read", alex, { workspace: true }),
        Effect.gen(function* () {
          const { work } = decodeBatch(yield* post("bridge", machine.key, { nodeId }));
          expect(work).toMatchObject({ memberId: a.memberId, query: { type: "list" } });
          expect(json(work)).not.toContain(alex);
          yield* post("bridge", machine.key, {
            nodeId,
            reply: {
              id: work?.id,
              answer: {
                threads: [
                  { threadId: "shared", title: "Remote", updatedAt: at, status: "completed" },
                ],
              },
            },
          });
        }),
      ],
      { concurrency: 2 },
    );
    expect(combined).toMatchObject({
      threads: [
        { hostId, threadId: "shared", title: "shared" },
        { hostId: machine.hostId, threadId: "shared", title: "Remote" },
      ],
    });
    yield* post("admin", owner, { type: "disconnect", hostId: machine.hostId });
    yield* post("bridge", machine.key, hello, 403);
    yield* post("read", alex, { workspace: true, threadId: "shared", hostId: machine.hostId }, 404);
    const submit = (token: string, status = 200) =>
      post(
        "write",
        token,
        { hostId, query: { type: "propose", threadId: "shared", text: "sample proposal" } },
        status,
      );
    yield* submit(alex, 403);
    yield* post("admin", owner, { type: "role", memberId: a.memberId, contributor: true });
    // Approval-free execution requires a separate isolated worker, even for contributors.
    const assign = { type: "control", threadId: "shared", createdAt: at, memberId: a.memberId };
    yield* post("admin", alex, assign, 403);
    yield* post("admin", owner, assign, 403);
    yield* post(
      "write",
      alex,
      { hostId, query: { type: "run", threadId: "shared", revision: a.memberId, text: "denied" } },
      403,
    );
    yield* submit(sam, 404);
    yield* submit(tablet);
    const pendingReview = decodeDashboard(yield* post("admin", owner, { type: "dashboard" }));
    expect(pendingReview.proposals).toMatchObject([
      { memberId: a.memberId, text: "sample proposal" },
    ]);
    expect(json(pendingReview.audit)).not.toContain("sample proposal");
    const proposalId = pendingReview.proposals[0]!.proposalId;
    yield* post(
      "write",
      sam,
      { hostId, query: { type: "withdraw", threadId: "shared", proposalId } },
      404,
    );
    yield* post("admin", alex, { type: "review", proposalId, approve: true }, 403);
    yield* post("write", alex, {
      hostId,
      query: { type: "withdraw", threadId: "shared", proposalId },
    });
    yield* post("admin", owner, { type: "review", proposalId, approve: true }, 404);
    yield* submit(alex);
    yield* post("admin", owner, { type: "role", memberId: a.memberId, contributor: false });
    expect(decodeDashboard(yield* post("admin", owner, { type: "dashboard" })).proposals).toEqual(
      [],
    );
    const dashboard = yield* post("admin", owner, { type: "dashboard" });
    expect(dashboard).toMatchObject({
      threads: [
        { threadId: "private", archived: false },
        { threadId: "shared", archived: false },
      ],
      shares: [{ threadId: "shared", audience: "selected", memberId: a.memberId }],
    });
    expect(json(dashboard)).not.toMatch(/tc_(invite|viewer)_|credential_hash|private-project/);
    yield* post("admin", narrow, { type: "dashboard" }, 403);
    yield* post("admin", alex, { type: "dashboard" }, 403);
    expect(yield* post("read", alex, {})).toEqual({
      threads: [{ threadId: "shared", title: "shared", updatedAt: at }],
    });
    expect(yield* post("read", sam, {})).toEqual({ threads: [] });
    expect(yield* post("read", sam, { threadId: "shared" }, 404)).toEqual(
      yield* post("read", sam, { threadId: "absent" }, 404),
    );
    yield* post("read", alex, { threadId: "private" }, 404);
    yield* share(
      { type: "selected", memberIds: [b.memberId, "3816f360-ff93-47d2-a39a-5e6e4bb19bed"] },
      404,
    );
    yield* post("read", sam, { threadId: "shared" }, 404);
    expect(yield* post("read", alex, { threadId: "shared" })).toEqual({
      messages: [{ role: "assistant", text: "visible", createdAt: at }],
    });
    yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'rolled_back' WHERE run_id = 'run'`;
    expect(yield* post("read", alex, { threadId: "shared" })).toEqual({ messages: [] });
    yield* share({ type: "team" });
    yield* post("read", sam, { threadId: "shared" });
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = ${at} WHERE thread_id = 'shared'`;
    expect(yield* post("read", sam, {})).toEqual({ threads: [] });
    yield* post("read", sam, { threadId: "shared" }, 404);
    expect(yield* post("admin", owner, { type: "dashboard" })).toMatchObject({
      threads: [
        { threadId: "private", archived: false },
        { threadId: "shared", archived: true },
      ],
    });
    yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at = NULL WHERE thread_id = 'shared'`;
    yield* share({ type: "private" });
    yield* post("read", alex, { threadId: "shared" }, 404);
    yield* share({ type: "selected", memberIds: [a.memberId] });
    yield* sql`UPDATE orchestration_v2_projection_threads SET created_at = '2026-02-01T00:00:00.000Z' WHERE thread_id = 'shared'`;
    yield* post("read", alex, { threadId: "shared" }, 404);
    expect(yield* post("admin", owner, { type: "dashboard" })).toMatchObject({ shares: [] });
    yield* share({ type: "selected", memberIds: [a.memberId] });
    yield* post("admin", owner, { type: "remove", memberId: a.memberId });
    yield* post("read", alex, {}, 403);
    yield* post("read", tablet, {}, 403);
    const replacement = yield* redeem((yield* invite("Alex")).invite);
    expect(yield* post("read", replacement.token, {})).toEqual({ threads: [] });
    yield* post("logout", replacement.token, {});
    yield* post("read", replacement.token, {}, 403);
    const unclaimed = yield* invite("Pending");
    yield* TestClock.adjust("1 day");
    yield* post("redeem", "", { invite: unclaimed.invite }, 403);
    yield* TestClock.adjust("30 days");
    yield* post("read", sam, {}, 403);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("signs a full-access member in to the app and cuts off every device on removal", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* fs.makeTempFileScoped();
    yield* fs.writeFileString(config, json({ owner: "Mo", fullAccess: true }));
    const team = yield* Layer.build(
      TeamSharing.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: { THREADCREW_TEAM_CONFIG: config } })),
        ),
      ),
    );
    const teams = Context.get(team, TeamSharing.TeamSharing);
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const { handler, dispose } = HttpRouter.toWebHandler(
      TeamHttp.routes.pipe(
        HttpRouter.provideRequest(Layer.succeed(TeamSharing.TeamSharing, teams)),
        Layer.provideMerge(Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth)),
        Layer.provideMerge(
          Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer, NodeCrypto.layer),
        ),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const clockContext = Context.make(Clock.Clock, yield* Clock.Clock);
    const post = (path: string, token: string, body: unknown, status = 200) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`http://localhost${TEAM_API}/${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: json(body),
          }),
          clockContext,
        );
        expect(response.status, path).toBe(status);
        return status === 200 ? ((await response.json()) as unknown) : null;
      });
    const pair = (credential: string) =>
      auth.exchangeBootstrapCredentialForAccessToken(credential, undefined, {
        deviceType: "desktop",
      });
    const owner = (yield* auth.issueSession({ label: "Mo" })).token;
    const join = Effect.fn("test.join")(function* (name: string) {
      const invited = decodeInvitation(yield* post("admin", owner, { type: "invite", name }));
      const { pairing } = decodePairing(yield* post("redeem", "", { invite: invited.invite }));
      yield* post("redeem", "", { invite: invited.invite }, 403);
      return { memberId: invited.memberId, pairing };
    });
    const alex = yield* join("Alex");
    const sam = yield* join("Sam");
    const laptop = (yield* pair(alex.pairing)).access_token;
    const samLaptop = (yield* pair(sam.pairing)).access_token;
    const subject = EnvironmentAuth.teamMemberSubject(alex.memberId);
    const session = (yield* auth.listSessions()).find((s) => s.subject === subject)!;
    expect(session.client.label).toBe("Alex");
    const phone = (yield* pair(
      (yield* auth.issuePairingCredential({ label: "Phone" }, undefined, subject)).credential,
    )).access_token;
    const unspent = yield* auth.issuePairingCredential({}, undefined, subject);

    expect(yield* teams.memberName(session)).toBe("Alex");
    yield* teams.record(session, "plan-approved", ThreadId.make("fix"));
    const { actions } = decodeDashboard(yield* post("admin", laptop, { type: "dashboard" }));
    expect(actions).toMatchObject([{ actor: "Alex", action: "plan-approved", threadId: "fix" }]);

    yield* post("admin", samLaptop, { type: "remove", memberId: alex.memberId });
    yield* post("admin", laptop, { type: "list" }, 403);
    yield* post("admin", phone, { type: "list" }, 403);
    expect(yield* pair(unspent.credential).pipe(Effect.flip)).toBeDefined();
    yield* post("admin", samLaptop, { type: "list" });
    // The log keeps the name it was written with.
    expect(
      decodeDashboard(yield* post("admin", owner, { type: "dashboard" })).actions,
    ).toMatchObject([{ actor: "Alex" }]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(services, NodeServices.layer, NodeCrypto.layer)),
  ),
);
