import {
  CommandId,
  MessageId,
  type AuthSessionId,
  type TeamAction,
  type TeamAdminCommand,
  type TeamAdminResult,
  type TeamView,
  type TeamQuery,
  type TeamMember,
  type TeamSession,
  type TeamLogin,
  type TeamChallenge,
  type TeamPoll,
  type TeamBatch,
  type TeamDashboard,
  type TeamRead,
  type ThreadId,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as Bridge from "./bridge.ts";
import { makeSandbox } from "./sandbox.ts";
import * as Identity from "./identity.ts";

export const enabled = Config.String("THREADCREW_TEAM_SHARING").pipe(
  Config.withDefault(""),
  Config.map((value) => value === "1"),
);
/** Unreadable settings already stop `layer`, so here they only mean no team. */
export const workspaceName = Effect.gen(function* () {
  if (!(yield* enabled)) return undefined;
  const settings = yield* Identity.settings;
  return settings.fullAccess ? (settings.name ?? DEFAULT_NAME) : undefined;
}).pipe(Effect.orElseSucceed(() => undefined));
/** The GitHub project board the team follows. */
export const board = Effect.gen(function* () {
  if ((yield* workspaceName) === undefined) return undefined;
  const [, kind, login, number] =
    Identity.BOARD_ADDRESS.exec((yield* Identity.settings).board ?? "") ?? [];
  if (login === undefined) return undefined;
  const owner: "organization" | "user" = kind === "orgs" ? "organization" : "user";
  return { owner, login, number: Number(number) };
}).pipe(Effect.orElseSucceed(() => undefined));
const DEFAULT_NAME = "Team";
const DAY = 86_400_000;
const NEVER = 253402300799000;
const ACTION_LOG_LIMIT = 10_000;
const encodeTargets = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
export class TeamSharingError extends Schema.TaggedError<TeamSharingError>()("TeamSharingError", {
  reason: Schema.Literals(["denied", "missing", "storage", "offline"]),
  cause: Schema.optional(Schema.Defect()),
}) {}
type Result<T> = Effect.Effect<T, TeamSharingError>;
type Session = typeof TeamSession.Type;
type Read = typeof TeamRead.Type;
type Proposal = TeamDashboard["proposals"][number];
type Host = TeamDashboard["hosts"][number];
type Updated = { readonly updated: true };
/** Full-access sign-in. The HTTP route turns it into a pairing link for this member. */
type Admitted = { readonly memberId: string; readonly name: string };
const updated = { updated: true } as const;
type TeamActor = { readonly sessionId: AuthSessionId; readonly subject: string };
export class TeamSharing extends Context.Service<
  TeamSharing,
  {
    readonly oidc: boolean;
    readonly fullAccess: boolean;
    /** The person behind a session, on a server the whole team signs in to. */
    readonly memberName: (session: TeamActor) => Effect.Effect<string | undefined>;
    /** Logs who acted on a thread. A failed write never fails the action itself. */
    readonly record: (
      session: TeamActor,
      action: TeamAction,
      threadId: ThreadId,
    ) => Effect.Effect<void>;
    readonly admin: (command: TeamAdminCommand) => Result<TeamAdminResult>;
    readonly redeem: (invite: string) => Result<Session | Admitted>;
    readonly login: (input: TeamLogin) => Result<Session | Admitted | typeof TeamChallenge.Type>;
    readonly logout: (token: string) => Result<Updated>;
    readonly read: (token: string, input: Read) => Result<TeamView>;
    readonly write: (token: string, hostId: string, query: TeamQuery) => Result<Updated>;
    readonly poll: (key: string, input: TeamPoll) => Result<TeamBatch>;
  }
>()("t3/team/TeamSharing") {}
const isTeamSharingError = Schema.is(TeamSharingError);
const failure = (cause: unknown) =>
  isTeamSharingError(cause) ? cause : new TeamSharingError({ reason: "storage", cause });
const denied = new TeamSharingError({ reason: "denied" });
const missing = new TeamSharingError({ reason: "missing" });
const offline = new TeamSharingError({ reason: "offline" });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const settings = yield* Identity.settings;
  const { hub, oidc } = settings;
  const fullAccess = settings.fullAccess === true;
  const auth = Identity.makeLogin(oidc);
  const broker = yield* Bridge.makeBroker;
  const orchestrator = yield* Effect.serviceOption(Orchestrator.OrchestratorV2);
  const hash = (credential: string) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(credential))
      .pipe(Effect.map(Base64Url.encode));
  const issue = (kind: "invite" | "viewer" | "host") =>
    random
      .randomBytes(32)
      .pipe(Effect.map((bytes) => "tc_" + kind + "_" + Base64Url.encode(bytes)));
  // A machine switching hubs or rotating its link starts with no exports.
  const space = hub ? yield* hash(hub.origin + " " + hub.key) : "local";
  const nodeId = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_members (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, credential_hash TEXT NOT NULL UNIQUE,
     status TEXT NOT NULL CHECK (status IN ('pending','active')),expires_at INTEGER NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_shares(thread_id TEXT NOT NULL,created_at TEXT NOT NULL,audience TEXT NOT NULL,PRIMARY KEY(thread_id,audience))`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_node(singleton INTEGER PRIMARY KEY,node_id TEXT NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_profiles(member_id TEXT PRIMARY KEY,email TEXT UNIQUE,issuer TEXT,subject TEXT,role_id TEXT, UNIQUE(issuer,subject))`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_devices(id TEXT PRIMARY KEY,member_id TEXT NOT NULL,credential_hash TEXT NOT NULL UNIQUE,pending INTEGER NOT NULL,expires_at INTEGER NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_grants(space TEXT NOT NULL,thread_id TEXT NOT NULL,created_at TEXT NOT NULL,audience TEXT NOT NULL,PRIMARY KEY(space,thread_id,audience))`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_hosts(id TEXT PRIMARY KEY,name TEXT NOT NULL,owner TEXT NOT NULL,credential_hash TEXT UNIQUE NOT NULL,node_id TEXT UNIQUE)`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_audit(seq INTEGER PRIMARY KEY,space TEXT NOT NULL,action TEXT NOT NULL,subject TEXT NOT NULL,at INTEGER NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_proposals(id TEXT PRIMARY KEY,space TEXT NOT NULL,thread_id TEXT NOT NULL,birth TEXT NOT NULL,member_id TEXT NOT NULL,role_id TEXT NOT NULL,body TEXT NOT NULL,at INTEGER NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS threadcrew_actions(seq INTEGER PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,thread_id TEXT NOT NULL,at INTEGER NOT NULL)`;
        const [node] = yield* sql<{
          id: string;
        }>`SELECT node_id AS id FROM threadcrew_node WHERE singleton=1`;
        if (node) return node.id;
        // Migrate the original single-device pilot once. Never revive a deleted device on restart.
        yield* sql`INSERT INTO threadcrew_devices SELECT id,id,credential_hash,status='pending',expires_at FROM threadcrew_members`;
        yield* sql`INSERT INTO threadcrew_profiles(member_id) SELECT id FROM threadcrew_members`;
        yield* sql`INSERT INTO threadcrew_grants SELECT 'local',thread_id,created_at,audience FROM threadcrew_shares`;
        yield* sql`DELETE FROM threadcrew_shares`;
        const id = yield* random.uuidV4();
        yield* sql`INSERT INTO threadcrew_node VALUES(1,${id})`;
        return id;
      }),
    )
    .pipe(Effect.mapError(failure));
  const audit = Effect.fn("TeamSharing.audit")(function* (action: string, subject: string) {
    const now = yield* Clock.currentTimeMillis;
    yield* sql`INSERT INTO threadcrew_audit(space,action,subject,at) VALUES(${space},${action},${subject},${now})`;
  });
  const actorName = Effect.fn("TeamSharing.actorName")(function* (session: TeamActor) {
    const memberId = EnvironmentAuth.teamMemberId(session.subject) ?? null;
    const [person] = yield* sql<{ name: string | null }>`SELECT COALESCE(
      (SELECT name FROM threadcrew_members WHERE id=${memberId}),
      (SELECT client_label FROM auth_sessions WHERE session_id=${session.sessionId})) AS name`;
    return person?.name ?? settings.owner ?? "Owner";
  });
  const memberName: TeamSharing["Service"]["memberName"] = (session) =>
    fullAccess ? actorName(session).pipe(Effect.orElseSucceed(() => undefined)) : Effect.undefined;
  const record: TeamSharing["Service"]["record"] = Effect.fn("TeamSharing.record")(
    function* (session, action, threadId) {
      const now = yield* Clock.currentTimeMillis;
      const actor = yield* actorName(session);
      yield* sql`INSERT INTO threadcrew_actions(actor,action,thread_id,at) VALUES(${actor},${action},${threadId},${now})`;
      yield* sql`DELETE FROM threadcrew_actions WHERE seq<=(SELECT MAX(seq) FROM threadcrew_actions)-${ACTION_LOG_LIMIT}`;
    },
    sql.withTransaction,
    Effect.ignore({ log: true }),
  );
  const roster = Effect.fn("TeamSharing.roster")(function* () {
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{
      memberId: string;
      name: string;
      status: "active" | "pending";
      expiresAt: number;
      roleId: string | null;
    }>`SELECT m.id AS memberId,m.name,m.status,m.expires_at AS expiresAt,p.role_id AS roleId
    FROM threadcrew_members m JOIN threadcrew_profiles p ON p.member_id=m.id WHERE m.expires_at>${now}
    AND (p.email IS NOT NULL)=${oidc ? 1 : 0} AND (p.issuer IS NULL OR p.issuer=${oidc?.issuer ?? null}) ORDER BY m.name,m.id`;
    return rows.map((row) => ({ ...row, contributor: row.roleId !== null }));
  });
  const authenticate = Effect.fn("TeamSharing.authenticate")(function* (token: string) {
    if (hub) return yield* denied;
    const now = yield* Clock.currentTimeMillis;
    const [device] = yield* sql<{
      memberId: string;
    }>`SELECT member_id AS memberId FROM threadcrew_devices WHERE credential_hash=${yield* hash(token)} AND pending=0 AND expires_at>${now}`;
    if (!device) return yield* denied;
    const member = (yield* roster()).find(
      (m) => m.memberId === device.memberId && m.status === "active",
    );
    if (!member) return yield* denied;
    return member;
  });
  const activate = Effect.fn("TeamSharing.activate")(
    function* (
      invite: string | undefined,
      identity?: { issuer: string; subject: string; email: string },
    ) {
      if (hub || Boolean(oidc) !== Boolean(identity)) return yield* denied;
      const now = yield* Clock.currentTimeMillis;
      let memberId: string;
      if (invite) {
        const [row] = yield* sql<{
          memberId: string;
        }>`DELETE FROM threadcrew_devices WHERE credential_hash=${yield* hash(invite)}
       AND pending=1 AND expires_at>${now} RETURNING member_id AS memberId`;
        if (!row) return yield* denied;
        memberId = row.memberId;
        const linked =
          yield* sql`UPDATE threadcrew_profiles SET issuer=${identity?.issuer ?? null},subject=${identity?.subject ?? null}
       WHERE member_id=${memberId} AND email IS ${identity?.email ?? null} AND subject IS NULL RETURNING member_id`;
        if (!linked.length) return yield* denied;
      } else {
        if (!identity) return yield* denied;
        // The verified address is the invitation, so a full-access member needs no code.
        if (fullAccess)
          yield* sql`UPDATE threadcrew_profiles SET issuer=${identity.issuer},subject=${identity.subject} WHERE email=${identity.email} AND subject IS NULL`;
        const [row] = yield* sql<{
          id: string;
        }>`SELECT member_id AS id FROM threadcrew_profiles WHERE issuer=${identity.issuer} AND subject=${identity.subject} AND email=${identity.email}`;
        if (!row) return yield* denied;
        memberId = row.id;
      }
      const expiresAt = fullAccess ? NEVER : now + 30 * DAY;
      const [live] = yield* sql<{
        name: string;
      }>`UPDATE threadcrew_members SET status='active',expires_at=${expiresAt} WHERE id=${memberId} AND expires_at>${now} RETURNING name`;
      if (!live) return yield* denied;
      if (fullAccess) {
        yield* audit("joined", memberId);
        return { memberId, name: live.name };
      }
      const token = yield* issue("viewer");
      yield* sql`INSERT INTO threadcrew_devices VALUES(${yield* random.uuidV4()},${memberId},${yield* hash(token)},0,${expiresAt})`;
      yield* audit("joined", memberId);
      return { token, expiresAt };
    },
    sql.withTransaction,
    Effect.mapError(failure),
  );
  const login = Effect.fn("TeamSharing.login")(function* (input: TeamLogin) {
    if (hub) return yield* denied;
    const result = yield* auth(input).pipe(
      Effect.tapError(({ reason }) => Effect.logWarning("Team sign-in refused", { reason })),
      Effect.mapError(() => denied),
    );
    if ("url" in result && result.url !== undefined)
      return { url: result.url, state: result.state };
    if (input.type !== "finish") return yield* denied;
    return yield* activate(input.invite, result).pipe(
      Effect.tapError(({ reason }) => Effect.logWarning("Team sign-in not admitted", { reason })),
    );
  });
  const logout = Effect.fn("TeamSharing.logout")(
    function* (token: string) {
      const [row] = yield* sql<{
        id: string;
      }>`DELETE FROM threadcrew_devices WHERE credential_hash=${yield* hash(token)} AND pending=0 RETURNING id`;
      if (row) yield* audit("signed-out", row.id);
      return updated;
    },
    sql.withTransaction,
    Effect.mapError(failure),
  );
  const visible = (
    memberId: string,
  ) => sql`FROM threadcrew_grants s JOIN orchestration_v2_projection_threads t
    ON t.thread_id=s.thread_id AND t.created_at=s.created_at
    WHERE s.space=${space} AND t.archived_at IS NULL AND t.deleted_at IS NULL AND s.audience IN ('*',${memberId})`;
  const sandbox = yield* makeSandbox(
    settings.sandboxImage,
    (lease) =>
      Effect.gen(function* () {
        const members = hub
          ? (yield* Bridge.contact(hub, { nodeId, verify: lease.view.revision })).members
          : yield* roster();
        if (
          !members.some(
            (m) =>
              m.memberId === lease.view.memberId &&
              m.roleId === lease.roleId &&
              m.status === "active",
          )
        )
          return false;
        return (
          (yield* sql`SELECT 1 ${visible(lease.view.memberId)} AND t.thread_id=${lease.view.threadId} AND t.created_at=${lease.birth}`)
            .length > 0
        );
      }),
    audit,
  );
  const proposals = (
    memberId?: string,
    threadId?: ThreadId,
  ) => sql<Proposal>`SELECT p.id AS proposalId,p.thread_id AS threadId,p.member_id AS memberId,p.body AS text,p.at AS createdAt
   FROM threadcrew_proposals p JOIN orchestration_v2_projection_threads t ON t.thread_id=p.thread_id AND t.created_at=p.birth
   WHERE p.space=${space} AND t.archived_at IS NULL AND t.deleted_at IS NULL
   AND (${memberId ?? null} IS NULL OR p.member_id=${memberId ?? null}) AND (${threadId ?? null} IS NULL OR p.thread_id=${threadId ?? null}) ORDER BY p.at`;
  const serve = Effect.fn("TeamSharing.serve")(
    function* (member: TeamMember, query: TeamQuery) {
      const { memberId } = member;
      const now = yield* Clock.currentTimeMillis;
      if (member.expiresAt <= now || member.status !== "active") return yield* denied;
      if (query.type === "list") {
        const threads = yield* sql<{
          threadId: ThreadId;
          title: string;
          updatedAt: string;
          status: string;
          pending: number;
        }>`
       SELECT t.thread_id AS threadId,t.title,t.updated_at AS updatedAt,
       (SELECT COUNT(*) FROM threadcrew_proposals p WHERE p.space=${space} AND p.member_id=${memberId}
         AND p.thread_id=t.thread_id AND p.birth=t.created_at) AS pending,
       COALESCE((SELECT r.status FROM orchestration_v2_projection_runs r WHERE r.thread_id=t.thread_id ORDER BY r.ordinal DESC LIMIT 1),'idle') AS status
       ${visible(memberId)} ORDER BY t.updated_at DESC,t.thread_id`;
        const active = sandbox.status();
        return {
          threads:
            active && active.memberId === memberId && member.contributor
              ? threads.map((t) =>
                  t.threadId === active.threadId ? { ...t, controlRevision: active.revision } : t,
                )
              : threads,
        };
      }
      const { threadId } = query;
      const [allowed] = yield* sql<{
        birth: string;
      }>`SELECT t.created_at AS birth ${visible(memberId)} AND t.thread_id=${threadId}`;
      if (!allowed) return yield* missing;
      if (query.type === "run" || query.type === "release") {
        const control = sandbox.forMember(member, threadId, allowed.birth, now);
        if (!control || control.revision !== query.revision) return yield* denied;
        yield* audit(
          query.type === "run" ? "sandbox-run" : "sandbox-release",
          memberId + " / " + threadId + " / " + query.revision,
        );
        if (query.type === "release") yield* sandbox.release();
        else if (!(yield* sandbox.submit(control, query.text))) return yield* denied;
        return updated;
      }
      if (query.type === "propose") {
        if (!member.contributor || !member.roleId) return yield* denied;
        const id = yield* random.uuidV4();
        const rows =
          yield* sql`INSERT INTO threadcrew_proposals SELECT ${id},${space},${threadId},${allowed.birth},${memberId},${member.roleId},${query.text},${now}
       WHERE (SELECT COUNT(*) FROM threadcrew_proposals WHERE space=${space} AND member_id=${memberId})<10 RETURNING id`;
        if (!rows.length) return yield* denied;
        yield* audit("proposed", id);
        return updated;
      }
      if (query.type === "withdraw") {
        const rows =
          yield* sql`DELETE FROM threadcrew_proposals WHERE id=${query.proposalId} AND space=${space} AND thread_id=${threadId} AND member_id=${memberId} RETURNING id`;
        if (!rows.length) return yield* missing;
        yield* audit("withdrawn", query.proposalId);
        return updated;
      }
      // Only text from delivered conversation turns. Never serialize a host projection or attachment.
      const messages = yield* sql<{ role: "user" | "assistant"; text: string; createdAt: string }>`
      SELECT m.role, substr(json_extract(m.payload_json, '$.text'), 1, 16000) AS text, m.created_at AS createdAt
      FROM orchestration_v2_projection_messages m
      JOIN orchestration_v2_projection_runs r ON r.run_id = m.run_id AND r.thread_id = m.thread_id
      WHERE m.thread_id = ${threadId} AND m.role IN ('user', 'assistant')
        AND r.status IN ('running', 'waiting', 'completed') AND m.message_id NOT LIKE 'async-answer:%'
        AND EXISTS (
          SELECT 1 FROM orchestration_v2_projection_turn_items i
          WHERE i.thread_id = m.thread_id AND i.run_id = m.run_id
            AND i.type IN ('user_message', 'assistant_message') AND json_valid(i.payload_json)
            AND json_extract(i.payload_json, '$.messageId') = +m.message_id AND i.status <> 'pending'
        )
      ORDER BY m.created_at DESC, m.message_id DESC LIMIT 50`;

      const control = sandbox.forMember(member, threadId, allowed.birth, now);
      return {
        messages: [...messages].reverse(),
        proposals: yield* proposals(memberId, threadId),
        ...(control ? { control } : {}),
      };
    },
    sql.withTransaction,
    Effect.mapError(failure),
  );

  const remote = hub ? yield* Bridge.startConnector(hub, nodeId, serve) : undefined;
  const hosts = Effect.fn("TeamSharing.hosts")(function* () {
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* sql<
      Omit<Host, "online">
    >`SELECT id AS hostId,name,owner FROM threadcrew_hosts ORDER BY name,id`;
    return rows.map((row) => ({ ...row, online: broker.online(row.hostId, now) }));
  });
  // Only the guarded admin command can supply this identity. The hub owner receives the team
  // audience and explicit individual grants from another machine, never its private grant list.
  const owner: TeamMember = {
    memberId: nodeId,
    name: settings.owner ?? "Team owner",
    expiresAt: NEVER,
    status: "active",
    roleId: null,
    contributor: false,
  };
  const actor = (token: string | null) =>
    token === null ? Effect.succeed(owner) : authenticate(token);
  const poll = Effect.fn("TeamSharing.poll")(function* (key: string, input: TeamPoll) {
    if (hub || input.nodeId === nodeId) return yield* denied;
    const credential = yield* hash(key);
    const [host] = yield* sql<{
      id: string;
      node: string | null;
    }>`SELECT id,node_id AS node FROM threadcrew_hosts WHERE credential_hash=${credential}`;
    if (!host || (host.node && host.node !== input.nodeId)) return yield* denied;
    if (!host.node) {
      const linked =
        yield* sql`UPDATE OR IGNORE threadcrew_hosts SET node_id=${input.nodeId} WHERE id=${host.id} AND (node_id IS NULL OR node_id=${input.nodeId}) RETURNING id`;
      if (!linked.length) return yield* denied;
    }
    const work = yield* broker.poll(host.id, input);
    if (
      !(yield* sql`SELECT 1 FROM threadcrew_hosts WHERE id=${host.id} AND node_id=${input.nodeId}`)
        .length
    )
      return yield* denied;
    const members = [owner, ...(yield* roster())];
    return {
      members,
      work:
        work && members.some((m) => m.memberId === work.memberId && m.status === "active")
          ? work
          : null,
    };
  }, Effect.mapError(failure));

  const request = Effect.fn("TeamSharing.request")(function* (
    token: string | null,
    hostId: string,
    query: TeamQuery,
  ) {
    if (hostId === nodeId)
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          return yield* serve(yield* actor(token), query);
        }),
      );
    const member = yield* actor(token);
    if (
      (query.type === "propose" || query.type === "run" || query.type === "release") &&
      !member.contributor
    )
      return yield* denied;
    const answer = yield* broker.ask(hostId, member.memberId, query);
    if (!answer) return yield* missing;
    const current = yield* actor(token);
    if (
      current.memberId !== member.memberId ||
      !(yield* sql`SELECT 1 FROM threadcrew_hosts WHERE id=${hostId}`).length
    )
      return yield* denied;
    return answer;
  }, Effect.mapError(failure));
  const write = Effect.fn("TeamSharing.write")(function* (
    token: string,
    hostId: string,
    query: TeamQuery,
  ) {
    if (
      query.type !== "propose" &&
      query.type !== "withdraw" &&
      query.type !== "run" &&
      query.type !== "release"
    )
      return yield* denied;
    const result = yield* request(token, hostId, query);
    if (!("updated" in result)) return yield* missing;
    return updated;
  });
  const read = Effect.fn("TeamSharing.read")(function* (
    token: string | null,
    input: Read,
  ): Effect.fn.Return<TeamView, TeamSharingError> {
    if (input.threadId) {
      const result = yield* request(token, input.hostId ?? nodeId, {
        type: "detail",
        threadId: input.threadId,
      });
      if (!("messages" in result)) return yield* missing;
      return input.workspace ? result : { messages: result.messages };
    }
    const local = yield* request(token, nodeId, { type: "list" });
    if (!("threads" in local)) return yield* missing;
    if (!input.workspace)
      return {
        threads: local.threads.map(({ threadId, title, updatedAt }) => ({
          threadId,
          title,
          updatedAt,
        })),
      };
    const machines = yield* hosts().pipe(Effect.mapError(failure));
    const others = yield* Effect.forEach(
      machines,
      (host) =>
        Effect.gen(function* () {
          const result = host.online
            ? yield* request(token, host.hostId, { type: "list" }).pipe(Effect.option)
            : undefined;
          const answer = result && Option.isSome(result) ? result.value : null;
          if (!answer || !("threads" in answer))
            return { host: { ...host, online: false }, threads: [] };
          return { host, threads: answer.threads.map((t) => ({ ...t, hostId: host.hostId })) };
        }),
      { concurrency: 8 },
    );
    const current = yield* actor(token).pipe(Effect.mapError(failure));
    const threads = [
      ...local.threads.map((t) => ({ ...t, hostId: nodeId })),
      ...others.flatMap((r) => r.threads),
    ];
    return {
      threads: threads.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      canPropose: current.contributor,
      hosts: [
        {
          hostId: nodeId,
          name: settings.name ?? DEFAULT_NAME,
          owner: settings.owner ?? "Owner",
          online: true,
        },
        ...others.map((r) => r.host),
      ],
    };
  });

  const review = Effect.fn("TeamSharing.review")(function* (id: string, approve: boolean) {
    const verified =
      approve && hub
        ? (yield* Bridge.contact(hub, { nodeId, verify: id }).pipe(Effect.mapError(() => offline)))
            .members
        : null;
    const proposal = yield* sql.withTransaction(
      Effect.gen(function* () {
        const [item] = yield* sql<{
          threadId: ThreadId;
          memberId: string;
          roleId: string;
          birth: string;
          text: string;
        }>`DELETE FROM threadcrew_proposals WHERE id=${id} AND space=${space}
       RETURNING thread_id AS threadId,member_id AS memberId,role_id AS roleId,birth,body AS text`;
        if (!item) return yield* missing;
        if (approve) {
          const member = (verified ?? (yield* roster())).find((m) => m.memberId === item.memberId);
          if (
            !member ||
            member.status !== "active" ||
            !member.contributor ||
            member.roleId !== item.roleId ||
            member.expiresAt <= (yield* Clock.currentTimeMillis)
          )
            return yield* denied;
          const allowed =
            yield* sql`SELECT 1 ${visible(item.memberId)} AND t.thread_id=${item.threadId} AND t.created_at=${item.birth}`;
          if (!allowed.length) return yield* missing;
          if (orchestrator._tag === "None") return yield* offline;
        }
        yield* audit(approve ? "approved" : "dismissed", id);
        return item;
      }),
    );
    if (approve && orchestrator._tag === "Some") {
      yield* orchestrator.value
        .dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          threadId: proposal.threadId,
          commandId: CommandId.make("team:" + id),
          messageId: MessageId.make("team:" + id),
          text: proposal.text,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        })
        .pipe(Effect.tapError(() => audit("dispatch-failed", id)));
    }
    return updated;
  }, Effect.mapError(failure));
  const update = Effect.fn("TeamSharing.update")(
    function* (command: Exclude<TeamAdminCommand, { type: "review" | "workspace" }>) {
      const now = yield* Clock.currentTimeMillis;
      if (
        hub &&
        command.type !== "dashboard" &&
        command.type !== "list" &&
        command.type !== "control" &&
        command.type !== "share"
      )
        return yield* denied;
      yield* sql`DELETE FROM threadcrew_devices WHERE expires_at<=${now}`;
      yield* sql`DELETE FROM threadcrew_members WHERE expires_at<=${now}`;
      yield* sql`DELETE FROM threadcrew_profiles WHERE member_id NOT IN (SELECT id FROM threadcrew_members)`;
      yield* sql`DELETE FROM threadcrew_grants WHERE space='local' AND audience<>'*' AND audience NOT IN (SELECT id FROM threadcrew_members)`;
      const members = remote ? remote(now) : yield* roster();
      if (members) {
        const roles = encodeTargets(members.flatMap((m) => (m.roleId ? [m.roleId] : [])));
        yield* sql`DELETE FROM threadcrew_proposals WHERE space=${space} AND role_id NOT IN (SELECT value FROM json_each(${roles}))`;
        if (remote) {
          const ids = encodeTargets(members.map((m) => m.memberId));
          yield* sql`DELETE FROM threadcrew_grants WHERE space=${space} AND audience<>'*' AND audience NOT IN (SELECT value FROM json_each(${ids}))`;
        }
      }
      switch (command.type) {
        case "list":
        case "dashboard": {
          const shares = yield* sql<
            TeamDashboard["shares"][number]
          >`SELECT s.thread_id AS threadId,CASE WHEN s.audience='*' THEN 'team' ELSE 'selected' END AS audience,NULLIF(s.audience,'*') AS memberId
        FROM threadcrew_grants s JOIN orchestration_v2_projection_threads t ON t.thread_id=s.thread_id AND t.created_at=s.created_at
        WHERE s.space=${space} AND t.deleted_at IS NULL ORDER BY s.thread_id,s.audience`;
          if (command.type === "list") return { members: members ?? [], shares };
          const rows = yield* sql<{
            threadId: ThreadId;
            title: string;
            updatedAt: string;
            createdAt: string;
            provider: string;
            mode: string;
            model: string | null;
            archived: number;
          }>`
         SELECT t.thread_id AS threadId,t.title,t.updated_at AS updatedAt,t.created_at AS createdAt,t.default_provider AS provider,t.runtime_mode AS mode,json_extract(t.payload_json,'$.modelSelection.model') AS model,t.archived_at IS NOT NULL AS archived
         FROM orchestration_v2_projection_threads t WHERE t.deleted_at IS NULL AND (t.archived_at IS NULL OR EXISTS (
          SELECT 1 FROM threadcrew_grants s WHERE s.space=${space} AND s.thread_id=t.thread_id AND s.created_at=t.created_at))
         ORDER BY t.updated_at DESC,t.thread_id`;
          const devices = hub
            ? []
            : yield* sql<{
                deviceId: string;
                memberId: string;
                expiresAt: number;
                pending: number;
              }>`SELECT id AS deviceId,member_id AS memberId,expires_at AS expiresAt,pending FROM threadcrew_devices ORDER BY expires_at`;
          const events = yield* sql<{
            seq: number;
            action: string;
            subject: string;
            at: number;
          }>`SELECT seq,action,subject,at FROM threadcrew_audit WHERE space=${space} ORDER BY seq DESC LIMIT 100`;
          const control = sandbox.status();
          const actions = yield* sql<NonNullable<TeamDashboard["actions"]>[number]>`
            SELECT a.seq,a.actor,a.action,a.thread_id AS threadId,t.title,a.at FROM threadcrew_actions a
            LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id=a.thread_id ORDER BY a.seq DESC LIMIT 200`;
          return {
            fullAccess,
            actions,
            ...(control === undefined ? {} : { control }),
            members: members ?? [],
            shares,
            threads: rows.map((t) => ({ ...t, archived: Boolean(t.archived) })),
            hosts: hub ? [] : yield* hosts(),
            oidc: Boolean(oidc),
            satellite: Boolean(hub),
            connected: members !== null,
            devices: devices.map((d) => ({ ...d, pending: Boolean(d.pending) })),
            audit: events,
            proposals: yield* proposals(),
          };
        }
        case "host": {
          const hostId = yield* random.uuidV4();
          const key = yield* issue("host");
          yield* sql`INSERT INTO threadcrew_hosts(id,name,owner,credential_hash) VALUES(${hostId},${command.name},${command.owner},${yield* hash(key)})`;
          yield* audit("host-added", hostId);
          return { hostId, key };
        }
        case "disconnect": {
          yield* sql`DELETE FROM threadcrew_hosts WHERE id=${command.hostId}`;
          yield* broker.disconnect(command.hostId);
          yield* audit("host-removed", command.hostId);
          return updated;
        }
        case "invite":
        case "device": {
          const memberId = command.type === "invite" ? yield* random.uuidV4() : command.memberId;
          const invite = yield* issue("invite");
          const expiresAt = now + (fullAccess ? 30 : 1) * DAY;
          if (command.type === "invite") {
            if (Boolean(oidc) !== Boolean(command.email)) return yield* denied;
            yield* sql`INSERT INTO threadcrew_members VALUES(${memberId},${command.name},${memberId},'pending',${expiresAt})`;
            yield* sql`INSERT INTO threadcrew_profiles(member_id,email) VALUES(${memberId},${command.email?.toLowerCase() ?? null})`;
          } else if (
            oidc ||
            !members?.some((m) => m.memberId === memberId && m.status === "active")
          )
            return yield* denied;
          yield* sql`INSERT INTO threadcrew_devices VALUES(${yield* random.uuidV4()},${memberId},${yield* hash(invite)},1,${expiresAt})`;
          yield* audit(command.type === "invite" ? "invited" : "device-invited", memberId);
          return { invite, memberId, expiresAt };
        }
        case "revoke": {
          yield* sql`DELETE FROM threadcrew_devices WHERE id=${command.deviceId}`;
          yield* audit("device-revoked", command.deviceId);
          return updated;
        }
        case "role":
        case "remove": {
          const id = command.memberId;
          if (sandbox.status()?.memberId === id) yield* sandbox.release();
          yield* sql`DELETE FROM threadcrew_proposals WHERE space=${space} AND member_id=${id}`;
          if (command.type === "remove") {
            yield* sql`DELETE FROM threadcrew_devices WHERE member_id=${id}`;
            yield* sql`DELETE FROM threadcrew_profiles WHERE member_id=${id}`;
            yield* sql`DELETE FROM threadcrew_members WHERE id=${id}`;
            yield* sql`DELETE FROM threadcrew_grants WHERE space=${space} AND audience=${id}`;
            yield* audit("member-removed", id);
          } else {
            yield* sql`UPDATE threadcrew_profiles SET role_id=${command.contributor ? yield* random.uuidV4() : null} WHERE member_id=${id}`;
            yield* audit(command.contributor ? "contributor" : "viewer", id);
          }
          return updated;
        }
        case "control": {
          const { threadId, createdAt, memberId } = command;
          if (memberId === null) {
            if (sandbox.status()?.threadId !== threadId) return yield* missing;
            yield* sandbox.release();
            yield* audit("sandbox-stop", threadId);
          } else {
            const member = members?.find(
              (m) =>
                m.memberId === memberId &&
                m.status === "active" &&
                m.contributor &&
                m.expiresAt > now,
            );
            if (
              !member ||
              !(yield* sql`SELECT 1 ${visible(memberId)} AND t.thread_id=${threadId} AND t.created_at=${createdAt}`)
                .length
            )
              return yield* denied;
            yield* audit("sandbox-assigned", memberId + " / " + threadId);
            if (!(yield* sandbox.assign(member, threadId, createdAt))) return yield* denied;
          }
          return updated;
        }
        case "share": {
          const { threadId, audience } = command;
          if (sandbox.status()?.threadId === threadId) yield* sandbox.release();
          yield* sql`DELETE FROM threadcrew_grants WHERE space=${space} AND thread_id=${threadId}`;
          yield* sql`DELETE FROM threadcrew_proposals WHERE space=${space} AND thread_id=${threadId}`;
          yield* audit(audience.type, threadId);
          if (audience.type === "private") return updated;
          if (!members) return yield* offline;
          const targets = audience.type === "team" ? ["*"] : [...new Set(audience.memberIds)];
          if (
            targets.some(
              (id) => id !== "*" && !members.some((m) => m.memberId === id && m.expiresAt > now),
            )
          )
            return yield* missing;
          const rows = yield* sql`INSERT INTO threadcrew_grants(space,thread_id,created_at,audience)
        SELECT ${space},t.thread_id,t.created_at,target.value FROM orchestration_v2_projection_threads t,json_each(${encodeTargets(targets)}) target
        WHERE t.thread_id=${threadId} AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND (${command.createdAt ?? null} IS NULL OR t.created_at=${command.createdAt ?? null}) RETURNING audience`;
          if (rows.length !== targets.length) return yield* missing;
          for (const id of targets) if (id !== "*") yield* audit("grant", threadId + " / " + id);
          return updated;
        }
      }
    },
    sql.withTransaction,
    Effect.mapError(failure),
  );
  const admin: TeamSharing["Service"]["admin"] = (command) =>
    command.type === "workspace"
      ? hub
        ? Effect.fail(denied)
        : read(null, { ...command, workspace: true }).pipe(Effect.map((view) => ({ view })))
      : command.type === "review"
        ? review(command.proposalId, command.approve)
        : update(command);
  return TeamSharing.of({
    oidc: Boolean(oidc && !hub),
    fullAccess,
    memberName,
    record,
    admin,
    read,
    write,
    poll,
    login,
    logout,
    redeem: Effect.fn("TeamSharing.redeem")((invite: string) => activate(invite)),
  });
});
export const layer = Layer.effect(TeamSharing, make);
const disabled = () => Effect.fail(denied);
export const serverLayer = Layer.unwrap(
  Effect.gen(function* () {
    return (yield* enabled)
      ? layer
      : Layer.succeed(
          TeamSharing,
          TeamSharing.of({
            oidc: false,
            fullAccess: false,
            memberName: Effect.fn("TeamSharing.memberName")(() => Effect.undefined),
            record: Effect.fn("TeamSharing.record")(() => Effect.void),
            admin: disabled,
            read: disabled,
            write: disabled,
            poll: disabled,
            login: disabled,
            logout: disabled,
            redeem: disabled,
          }),
        );
  }),
);
