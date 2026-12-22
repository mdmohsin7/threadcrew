import * as Schema from "effect/Schema";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const TEAM_API = "/api/team";
const Id = Schema.String.check(Schema.isUUID());
const Name = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const Invite = Schema.String.check(Schema.isPattern(/^tc_invite_[A-Za-z0-9_-]{43}$/));
const ViewerToken = Schema.String.check(Schema.isPattern(/^tc_viewer_[A-Za-z0-9_-]{43}$/));
export const TeamHostKey = Schema.String.check(Schema.isPattern(/^tc_host_[A-Za-z0-9_-]{43}$/));
export const isTeamInvite = Schema.is(Invite);
export const isTeamViewerToken = Schema.is(ViewerToken);
export const TeamSession = Schema.Struct({ token: ViewerToken, expiresAt: Schema.Number });
/** A full-access member spends this once on /pair, like any other pairing link. */
export const TeamPairing = Schema.Struct({ pairing: TrimmedNonEmptyString });
export const TeamRedeem = Schema.Struct({ invite: Invite });
export const TeamLogin = Schema.Union([
  Schema.Struct({ type: Schema.Literal("start") }),
  Schema.Struct({
    type: Schema.Literal("finish"),
    state: Schema.String,
    code: Schema.String,
    iss: Schema.optionalKey(Schema.String),
    invite: Schema.optionalKey(Invite),
  }),
]);
export type TeamLogin = typeof TeamLogin.Type;
export const TeamChallenge = Schema.Struct({ url: Schema.String, state: Schema.String });
const TeamAudience = Schema.Union([
  Schema.Struct({ type: Schema.Literal("private") }),
  Schema.Struct({ type: Schema.Literal("team") }),
  Schema.Struct({
    type: Schema.Literal("selected"),
    memberIds: Schema.Array(Id).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  }),
]);
export const TeamAdminCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("workspace"),
    hostId: Schema.optionalKey(Id),
    threadId: Schema.optionalKey(ThreadId),
  }),
  Schema.Struct({
    type: Schema.Literal("control"),
    threadId: ThreadId,
    createdAt: Schema.String,
    memberId: Schema.NullOr(Id),
  }),
  Schema.Struct({ type: Schema.Literal("dashboard") }),
  Schema.Struct({ type: Schema.Literal("list") }),
  Schema.Struct({
    type: Schema.Literal("invite"),
    name: Name,
    email: Schema.optionalKey(
      TrimmedNonEmptyString.check(
        Schema.isMaxLength(254),
        Schema.isPattern(/^[^@\s]+@[^@\s]+\.[^@\s]+$/),
      ),
    ),
  }),
  Schema.Struct({ type: Schema.Literal("remove"), memberId: Id }),
  Schema.Struct({ type: Schema.Literal("device"), memberId: Id }),
  Schema.Struct({ type: Schema.Literal("revoke"), deviceId: Id }),
  Schema.Struct({ type: Schema.Literal("role"), memberId: Id, contributor: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("host"), name: Name, owner: Name }),
  Schema.Struct({ type: Schema.Literal("disconnect"), hostId: Id }),
  Schema.Struct({ type: Schema.Literal("review"), proposalId: Id, approve: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal("share"),
    threadId: ThreadId,
    audience: TeamAudience,
    createdAt: Schema.optionalKey(Schema.String),
  }),
]);
export type TeamAdminCommand = typeof TeamAdminCommand.Type;

const Thread = Schema.Struct({
  pending: Schema.optionalKey(Schema.Number),
  controlRevision: Schema.optionalKey(Id),
  threadId: ThreadId,
  title: Schema.String,
  updatedAt: Schema.String,
});
const Host = Schema.Struct({ hostId: Id, name: Name, owner: Name, online: Schema.Boolean });
const Device = Schema.Struct({
  deviceId: Id,
  memberId: Id,
  expiresAt: Schema.Number,
  pending: Schema.Boolean,
});
export const TeamMember = Schema.Struct({
  memberId: Id,
  name: Name,
  status: Schema.Literals(["pending", "active"]),
  expiresAt: Schema.Number,
  contributor: Schema.Boolean,
  roleId: Schema.NullOr(Id),
});
export type TeamMember = typeof TeamMember.Type;
const roster = {
  members: Schema.Array(TeamMember),
  shares: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      audience: Schema.Literals(["team", "selected"]),
      memberId: Schema.NullOr(Id),
    }),
  ),
};
export const TeamAction = Schema.Literals([
  "started",
  "prompted",
  "plan-approved",
  "approved",
  "declined",
  "answered",
  "stopped",
  "reverted",
  "archived",
  "deleted",
]);
export type TeamAction = typeof TeamAction.Type;
const Prompt = TrimmedNonEmptyString.check(Schema.isMaxLength(4000));
const Proposal = Schema.Struct({
  proposalId: Id,
  threadId: ThreadId,
  memberId: Id,
  text: Prompt,
  createdAt: Schema.Number,
});
export const TeamControl = Schema.Struct({
  threadId: ThreadId,
  memberId: Id,
  revision: Id,
  expiresAt: Schema.Number,
  state: Schema.Literals(["ready", "running", "completed", "failed"]),
  prompt: Schema.String,
  output: Schema.String,
});
export type TeamControl = typeof TeamControl.Type;
const control = Schema.optionalKey(Schema.NullOr(TeamControl));
export const TeamDashboard = Schema.Struct({
  ...roster,
  control,
  threads: Schema.Array(
    Schema.Struct({
      ...Thread.fields,
      archived: Schema.Boolean,
      createdAt: Schema.String,
      provider: Schema.String,
      mode: Schema.String,
      model: Schema.NullOr(Schema.String),
    }),
  ),
  devices: Schema.Array(Device),
  hosts: Schema.Array(Host),
  connected: Schema.Boolean,
  satellite: Schema.Boolean,
  oidc: Schema.Boolean,
  /** Members sign in to the whole app instead of the shared-thread viewer. */
  fullAccess: Schema.optionalKey(Schema.Boolean),
  actions: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        seq: Schema.Number,
        actor: Schema.String,
        action: TeamAction,
        threadId: ThreadId,
        title: Schema.NullOr(Schema.String),
        at: Schema.Number,
      }),
    ),
  ),
  proposals: Schema.Array(Proposal),
  audit: Schema.Array(
    Schema.Struct({
      seq: Schema.Number,
      action: Schema.String,
      subject: Schema.String,
      at: Schema.Number,
    }),
  ),
});
export type TeamDashboard = typeof TeamDashboard.Type;
export class TeamAdminError extends Schema.TaggedError<TeamAdminError>()("TeamAdminError", {
  reason: Schema.Literals(["denied", "missing", "storage", "offline"]),
}) {}

const Messages = Schema.Array(
  Schema.Struct({
    role: Schema.Literals(["user", "assistant"]),
    text: Schema.String,
    createdAt: Schema.String,
  }),
);
const status = Schema.String;
export const TeamQuery = Schema.Union([
  Schema.Struct({ type: Schema.Literal("list") }),
  Schema.Struct({ type: Schema.Literal("detail"), threadId: ThreadId }),
  Schema.Struct({ type: Schema.Literal("propose"), threadId: ThreadId, text: Prompt }),
  Schema.Struct({ type: Schema.Literal("run"), threadId: ThreadId, revision: Id, text: Prompt }),
  Schema.Struct({ type: Schema.Literal("release"), threadId: ThreadId, revision: Id }),
  Schema.Struct({ type: Schema.Literal("withdraw"), threadId: ThreadId, proposalId: Id }),
]);
export type TeamQuery = typeof TeamQuery.Type;
export const TeamRead = Schema.Struct({
  threadId: Schema.optionalKey(ThreadId),
  hostId: Schema.optionalKey(Id),
  workspace: Schema.optionalKey(Schema.Boolean),
});
export const TeamWrite = Schema.Struct({ hostId: Id, query: TeamQuery });
export const TeamAnswer = Schema.Union([
  Schema.Struct({ threads: Schema.Array(Schema.Struct({ ...Thread.fields, status })) }),
  Schema.Struct({ messages: Messages, proposals: Schema.Array(Proposal), control }),
  Schema.Struct({ updated: Schema.Literal(true) }),
]);
export type TeamAnswer = typeof TeamAnswer.Type;
export const TeamView = Schema.Union([
  Schema.Struct({
    threads: Schema.Array(
      Schema.Struct({
        ...Thread.fields,
        hostId: Schema.optionalKey(Id),
        status: Schema.optionalKey(status),
      }),
    ),
    hosts: Schema.optionalKey(Schema.Array(Host)),
    canPropose: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    messages: Messages,
    proposals: Schema.optionalKey(Schema.Array(Proposal)),
    control,
  }),
]);
export type TeamView = typeof TeamView.Type;

const Work = Schema.Struct({ id: Id, memberId: Id, query: TeamQuery });
export const TeamPoll = Schema.Struct({
  nodeId: Id,
  reply: Schema.optionalKey(Schema.Struct({ id: Id, answer: Schema.NullOr(TeamAnswer) })),
  verify: Schema.optionalKey(Id),
});
export type TeamPoll = typeof TeamPoll.Type;
export const TeamBatch = Schema.Struct({
  members: Schema.Array(TeamMember),
  work: Schema.NullOr(Work),
});
export type TeamBatch = typeof TeamBatch.Type;

export const TeamAdminResult = Schema.Union([
  Schema.Struct({ view: TeamView }),
  TeamDashboard,
  Schema.Struct(roster),
  Schema.Struct({ invite: Invite, memberId: Id, expiresAt: Schema.Number }),
  Schema.Struct({ key: TeamHostKey, hostId: Id }),
  Schema.Struct({ updated: Schema.Literal(true) }),
]);
export type TeamAdminResult = typeof TeamAdminResult.Type;
