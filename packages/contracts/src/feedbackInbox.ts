import * as Schema from "effect/Schema";

import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const SourceName = TrimmedNonEmptyString.check(Schema.isMaxLength(100));

export const FeedbackKind = Schema.Literals(["bug", "feature", "question", "other", "spam"]);
export type FeedbackKind = typeof FeedbackKind.Type;

export const FeedbackStatus = Schema.Literals([
  "sorting",
  "open",
  "picked-up",
  "duplicate",
  "dismissed",
]);
export type FeedbackStatus = typeof FeedbackStatus.Type;

/** Why an open bug or feature request has no agent on it yet. */
export const FeedbackHold = Schema.Literals([
  "unsorted",
  "unclear",
  "manual",
  "no-project",
  "no-model",
  "start-failed",
  "limit",
]);
export type FeedbackHold = typeof FeedbackHold.Type;

const sourceSettings = {
  name: SourceName,
  /** Null lets sorting choose the project. */
  projectId: Schema.NullOr(ProjectId),
  /** Clear bugs and feature requests start a thread by themselves. */
  autoPickUp: Schema.Boolean,
};

export const FeedbackSource = Schema.Struct({
  id: Id,
  ...sourceSettings,
  lastReceivedAt: Schema.NullOr(Schema.String),
});
export type FeedbackSource = typeof FeedbackSource.Type;

export const FeedbackItem = Schema.Struct({
  id: Id,
  sourceName: Schema.String,
  sender: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  /** Null until it is sorted. */
  kind: Schema.NullOr(FeedbackKind),
  status: FeedbackStatus,
  hold: Schema.NullOr(FeedbackHold),
  projectId: Schema.NullOr(ProjectId),
  threadId: Schema.NullOr(ThreadId),
  /** The team member who picked it up or dismissed it. Null when it happened by itself. */
  handledBy: Schema.NullOr(Schema.String),
  receivedAt: Schema.String,
});
export type FeedbackItem = typeof FeedbackItem.Type;

export const FeedbackInboxSnapshot = Schema.Struct({
  sources: Schema.Array(FeedbackSource),
  items: Schema.Array(FeedbackItem),
});
export type FeedbackInboxSnapshot = typeof FeedbackInboxSnapshot.Type;

const itemId = { itemId: Id };
const sourceId = { sourceId: Id };
export const FeedbackInboxCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("add-source"),
    ...sourceSettings,
  }),
  Schema.Struct({ type: Schema.Literal("update-source"), ...sourceId, ...sourceSettings }),
  Schema.Struct({ type: Schema.Literal("renew-link"), ...sourceId }),
  Schema.Struct({ type: Schema.Literal("remove-source"), ...sourceId }),
  Schema.Struct({
    type: Schema.Literal("pick-up"),
    ...itemId,
    projectId: Schema.optionalKey(ProjectId),
  }),
  Schema.Struct({ type: Schema.Literal("dismiss"), ...itemId }),
  Schema.Struct({ type: Schema.Literal("reopen"), ...itemId }),
  Schema.Struct({ type: Schema.Literal("sort"), ...itemId }),
]);
export type FeedbackInboxCommand = typeof FeedbackInboxCommand.Type;

export const FeedbackInboxResult = Schema.Struct({
  /** The new link's path. The server keeps only its hash, so it is shown once. */
  linkPath: Schema.optionalKey(Schema.String),
  /** The thread a pick-up started. */
  threadId: Schema.optionalKey(ThreadId),
});
export type FeedbackInboxResult = typeof FeedbackInboxResult.Type;

export const FeedbackInboxReadInput = Schema.Struct(itemId);
export const FeedbackInboxReadResult = Schema.Struct({ text: Schema.String });

export class FeedbackInboxError extends Schema.TaggedError<FeedbackInboxError>()(
  "FeedbackInboxError",
  {
    reason: Schema.Literals(["missing", "storage", "no-project", "no-model", "start-failed"]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Feedback inbox request failed: ${this.reason}.`;
  }
}
