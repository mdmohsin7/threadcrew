import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

const TeamBoardColumn = Schema.Struct({ id: Id, name: Schema.String });

export const TeamBoardItem = Schema.Struct({
  id: Id,
  /** Null for a card nobody has put in a column. */
  columnId: Schema.NullOr(Id),
  /** A note lives only on the board, with no issue behind it. */
  kind: Schema.Literals(["issue", "pull-request", "note"]),
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  /** `owner/repo`. Null for a note. */
  repository: Schema.NullOr(Schema.String),
  number: Schema.NullOr(Schema.Int),
  assignees: Schema.Array(Schema.Struct({ login: Schema.String, avatarUrl: Schema.String })),
  labels: Schema.Array(Schema.Struct({ name: Schema.String, color: Schema.String })),
  /** Open pull requests that will close the issue. */
  pullRequests: Schema.Array(Schema.Struct({ number: Schema.Int, url: Schema.String })),
});
export type TeamBoardItem = typeof TeamBoardItem.Type;

export const TeamBoard = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
  columns: Schema.Array(TeamBoardColumn),
  /** In board order, across all columns. */
  items: Schema.Array(TeamBoardItem),
  /** The board holds more cards than are read. */
  truncated: Schema.Boolean,
});
export type TeamBoard = typeof TeamBoard.Type;

export const TeamBoardSnapshot = Schema.Struct({
  /** The last board that could be read. */
  board: Schema.NullOr(TeamBoard),
  /** Why the latest read failed. `access` needs someone to fix the server's GitHub login. */
  problem: Schema.NullOr(Schema.Literals(["access", "unavailable"])),
});
export type TeamBoardSnapshot = typeof TeamBoardSnapshot.Type;

export const TeamBoardMove = Schema.Struct({
  type: Schema.Literal("move"),
  itemId: Id,
  columnId: Id,
  /** The card it goes above. Null puts it last in the column. */
  beforeItemId: Schema.NullOr(Id),
});
export type TeamBoardMove = typeof TeamBoardMove.Type;

export const TeamBoardCommand = Schema.Union([
  Schema.Struct({ type: Schema.Literal("refresh") }),
  TeamBoardMove,
  Schema.Struct({
    type: Schema.Literal("add"),
    /** The web address of an issue or pull request, or the title of a new note. */
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
    columnId: Id,
  }),
  Schema.Struct({
    type: Schema.Literal("create-issue"),
    /** `owner/repo`. */
    repository: Schema.String.check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/)),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
    body: Schema.String.check(Schema.isMaxLength(60_000)),
    columnId: Id,
  }),
  /** Archives the card. The issue or pull request behind it does not change. */
  Schema.Struct({ type: Schema.Literal("remove"), itemId: Id }),
]);
export type TeamBoardCommand = typeof TeamBoardCommand.Type;

export class TeamBoardError extends Schema.TaggedError<TeamBoardError>()("TeamBoardError", {
  /** `unplaced`: the issue exists on GitHub now, but its card is not where it was asked to go. */
  reason: Schema.Literals(["missing", "access", "unavailable", "unplaced"]),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return `Team board request failed: ${this.reason}.`;
  }
}
