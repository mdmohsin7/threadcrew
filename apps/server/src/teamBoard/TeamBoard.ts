// The team's GitHub project board. GitHub keeps it, so people and agents can also change it there.
import {
  type TeamBoard as Board,
  type TeamBoardCommand,
  TeamBoardError,
  type TeamBoardItem,
  type TeamBoardSnapshot,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { moveTeamBoardItem } from "@t3tools/shared/teamBoard";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as TeamSharing from "../team/TeamSharing.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

const FRESH_FOR = 60_000;
const PAGES = 5;

export class TeamBoard extends Context.Service<
  TeamBoard,
  {
    /** Reads GitHub again about once a minute while someone listens. */
    readonly subscribe: () => Stream.Stream<TeamBoardSnapshot>;
    readonly update: (command: TeamBoardCommand) => Effect.Effect<void, TeamBoardError>;
  }
>()("t3/teamBoard/TeamBoard") {}

const Nodes = <S extends Schema.Top>(node: S) =>
  Schema.Struct({ nodes: Schema.Array(Schema.NullOr(node)) });
const Work = {
  title: Schema.String,
  url: Schema.String,
  number: Schema.Int,
  repository: Schema.Struct({ nameWithOwner: Schema.String }),
  assignees: Nodes(Schema.Struct({ login: Schema.String, avatarUrl: Schema.String })),
  labels: Schema.NullOr(Nodes(Schema.Struct({ name: Schema.String, color: Schema.String }))),
};
const Content = Schema.Union([
  Schema.Struct({
    __typename: Schema.Literal("Issue"),
    ...Work,
    closedByPullRequestsReferences: Schema.NullOr(
      Nodes(Schema.Struct({ number: Schema.Int, url: Schema.String })),
    ),
  }),
  Schema.Struct({ __typename: Schema.Literal("PullRequest"), ...Work }),
  Schema.Struct({ __typename: Schema.Literal("DraftIssue"), title: Schema.String }),
]);
const Item = Schema.Struct({
  id: Schema.String,
  isArchived: Schema.Boolean,
  fieldValueByName: Schema.NullOr(Schema.Struct({ optionId: Schema.NullOr(Schema.String) })),
  /** Null when this login cannot see the repository. */
  content: Schema.NullOr(Content),
});
const Project = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  url: Schema.String,
  field: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      options: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
    }),
  ),
  items: Schema.Struct({
    pageInfo: Schema.Struct({
      hasNextPage: Schema.Boolean,
      endCursor: Schema.NullOr(Schema.String),
    }),
    nodes: Schema.Array(Schema.NullOr(Item)),
  }),
});

const WORK = `title url number repository { nameWithOwner }
  assignees(first: 3) { nodes { login avatarUrl } }
  labels(first: 4) { nodes { name color } }`;
const ITEM = `id isArchived
  fieldValueByName(name: "Status") {
    ... on ProjectV2ItemFieldSingleSelectValue { optionId }
  }
  content {
    __typename
    ... on Issue {
      ${WORK}
      closedByPullRequestsReferences(first: 3) { nodes { number url } }
    }
    ... on PullRequest { ${WORK} }
    ... on DraftIssue { title }
  }`;
const readQuery = (owner: "organization" | "user") => `
query($login: String!, $number: Int!, $after: String) {
  owner: ${owner}(login: $login) {
    projectV2(number: $number) {
      id title url
      field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
      items(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          ${ITEM}
        }
      }
    }
  }
}`;
const MOVE = `
mutation($project: ID!, $item: ID!, $field: ID!, $column: String!, $after: ID) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field,
    value: { singleSelectOptionId: $column } }) { clientMutationId }
  updateProjectV2ItemPosition(input: { projectId: $project, itemId: $item, afterId: $after }) {
    clientMutationId
  }
}`;
const FIND = `
query($url: URI!) {
  resource(url: $url) { ... on Issue { id } ... on PullRequest { id } }
}`;
const FIND_REPOSITORY = `
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { id hasIssuesEnabled }
}`;
const CREATE = `
mutation($repository: ID!, $title: String!, $body: String!) {
  created: createIssue(input: { repositoryId: $repository, title: $title, body: $body }) {
    issue { id }
  }
}`;
const ADD = `
mutation($project: ID!, $content: ID!) {
  added: addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } }
}`;
const ADD_NOTE = `
mutation($project: ID!, $title: String!) {
  added: addProjectV2DraftIssue(input: { projectId: $project, title: $title }) {
    item: projectItem { id }
  }
}`;
const READ_ITEM = `
query($item: ID!) {
  node(id: $item) { ... on ProjectV2Item { ${ITEM} } }
}`;
const ARCHIVE = `
mutation($project: ID!, $item: ID!) {
  archiveProjectV2Item(input: { projectId: $project, itemId: $item }) { clientMutationId }
}`;

const ReadAnswer = Schema.Struct({
  owner: Schema.NullOr(Schema.Struct({ projectV2: Schema.NullOr(Project) })),
});
const ItemAnswer = Schema.Struct({ node: Item });
const FindAnswer = Schema.Struct({
  resource: Schema.NullOr(Schema.Struct({ id: Schema.optionalKey(Schema.String) })),
});
const FindRepositoryAnswer = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({ id: Schema.String, hasIssuesEnabled: Schema.Boolean })),
});
const CreateAnswer = Schema.Struct({
  created: Schema.Struct({ issue: Schema.Struct({ id: Schema.String }) }),
});
const AddAnswer = Schema.Struct({
  added: Schema.Struct({ item: Schema.Struct({ id: Schema.String }) }),
});
const Answer = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.optionalKey(Schema.Unknown),
    errors: Schema.optionalKey(
      Schema.Array(Schema.Struct({ type: Schema.optionalKey(Schema.String) })),
    ),
  }),
);
const decodeAnswer = Schema.decodeUnknownEffect(Answer);
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const isTeamBoardError = Schema.is(TeamBoardError);
const unavailable = (cause: unknown) =>
  isTeamBoardError(cause) ? cause : new TeamBoardError({ reason: "unavailable", cause });
const NO_ACCESS = new Set(["INSUFFICIENT_SCOPES", "FORBIDDEN", "NOT_FOUND"]);
const isNoAccess = ({ type }: { readonly type?: string }) =>
  type !== undefined && NO_ACCESS.has(type);
const GITHUB_WORK = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:issues|pull)\/\d+/;

const toItem = (node: typeof Item.Type): ReadonlyArray<TeamBoardItem> => {
  const { content } = node;
  if (content === null || node.isArchived) return [];
  const card = { id: node.id, columnId: node.fieldValueByName?.optionId ?? null };
  if (content.__typename === "DraftIssue") {
    return [
      {
        ...card,
        kind: "note",
        title: content.title,
        url: null,
        repository: null,
        number: null,
        assignees: [],
        labels: [],
        pullRequests: [],
      },
    ];
  }
  const present = <A>(nodes: ReadonlyArray<A | null> | undefined) =>
    (nodes ?? []).filter((value) => value !== null);
  return [
    {
      ...card,
      kind: content.__typename === "Issue" ? "issue" : "pull-request",
      title: content.title,
      url: content.url,
      repository: content.repository.nameWithOwner,
      number: content.number,
      assignees: present(content.assignees.nodes),
      labels: present(content.labels?.nodes),
      pullRequests:
        content.__typename === "Issue"
          ? present(content.closedByPullRequestsReferences?.nodes)
          : [],
    },
  ];
};

/** @public */
export const make = Effect.gen(function* () {
  const process = yield* VcsProcess.VcsProcess;
  const cwd = yield* HostProcess.WorkingDirectory;
  const address = yield* TeamSharing.board;
  const changes = yield* PubSub.unbounded<TeamBoardSnapshot>();
  const lock = yield* Semaphore.make(1);
  let snapshot: TeamBoardSnapshot = { board: null, problem: null };
  let ids = { project: "", field: "" };
  let readAt = Number.NEGATIVE_INFINITY;

  const call = Effect.fn("TeamBoard.call")(function* <S extends Schema.ConstraintDecoder<unknown>>(
    query: string,
    variables: Record<string, unknown>,
    schema: S,
  ) {
    const output = yield* process.run({
      operation: "TeamBoard.call",
      command: "gh",
      args: ["api", "graphql", "--input", "-"],
      cwd,
      stdin: yield* encodeRequest({ query, variables }),
      env: { GH_DEBUG: "", GH_PROMPT_DISABLED: "1" },
      // gh exits non-zero and still prints the answer when GitHub refuses part of it.
      allowNonZeroExit: true,
      maxOutputBytes: 8_000_000,
    });
    const { data, errors = [] } = yield* decodeAnswer(output.stdout);
    // A read can miss one card's repository and still be useful. A write must succeed whole.
    if (errors.length > 0 && query.includes("mutation(")) {
      return yield* new TeamBoardError({
        reason: errors.some(isNoAccess) ? "access" : "unavailable",
        cause: errors,
      });
    }
    return yield* Schema.decodeUnknownEffect(schema)(data).pipe(
      Effect.mapError((cause) =>
        errors.some(isNoAccess) ? new TeamBoardError({ reason: "access" }) : unavailable(cause),
      ),
    );
  }, Effect.mapError(unavailable));

  const readPage = Effect.fn("TeamBoard.readPage")(function* (after: string | null) {
    if (address === undefined) return yield* new TeamBoardError({ reason: "missing" });
    const { owner } = yield* call(
      readQuery(address.owner),
      { login: address.login, number: address.number, after },
      ReadAnswer,
    );
    return owner?.projectV2 ?? (yield* new TeamBoardError({ reason: "access" }));
  });

  const read = Effect.gen(function* () {
    const first = yield* readPage(null);
    const nodes = [...first.items.nodes];
    let { pageInfo } = first.items;
    for (let page = 1; page < PAGES && pageInfo.hasNextPage; page++) {
      const next = yield* readPage(pageInfo.endCursor);
      nodes.push(...next.items.nodes);
      pageInfo = next.items.pageInfo;
    }
    ids = { project: first.id, field: first.field?.id ?? "" };
    const board: Board = {
      title: first.title,
      url: first.url,
      columns: first.field?.options ?? [],
      items: nodes.flatMap((node) => (node === null ? [] : toItem(node))),
      truncated: pageInfo.hasNextPage,
    };
    return board;
  });

  const publish = (next: TeamBoardSnapshot) => {
    snapshot = next;
    return PubSub.publish(changes, next);
  };
  /** Shows a change right away and holds the next read back until GitHub's list has caught up. */
  const publishChange = Effect.fn("TeamBoard.publishChange")(function* (board: Board) {
    readAt = yield* Clock.currentTimeMillis;
    yield* publish({ ...snapshot, board });
  });
  const refresh = Effect.gen(function* () {
    readAt = yield* Clock.currentTimeMillis;
    yield* publish(
      yield* read.pipe(
        Effect.map((board): TeamBoardSnapshot => ({ board, problem: null })),
        Effect.catch((error) =>
          Effect.logWarning("Could not read the team board", error).pipe(
            Effect.as<TeamBoardSnapshot>({
              board: snapshot.board,
              problem: error.reason === "unavailable" ? "unavailable" : "access",
            }),
          ),
        ),
      ),
    );
  });
  const current = lock.withPermits(1)(
    Effect.gen(function* () {
      if ((yield* Clock.currentTimeMillis) - readAt >= FRESH_FOR) yield* refresh;
      return snapshot;
    }),
  );

  const place = Effect.fn("TeamBoard.place")(function* (
    board: Board,
    move: {
      readonly itemId: string;
      readonly columnId: string;
      readonly beforeItemId: string | null;
    },
  ) {
    const moved = moveTeamBoardItem(board, move);
    const index = moved.items.findIndex(({ id }) => id === move.itemId);
    if (index < 0) return yield* new TeamBoardError({ reason: "missing" });
    yield* call(
      MOVE,
      {
        project: ids.project,
        field: ids.field,
        item: move.itemId,
        column: move.columnId,
        after: moved.items[index - 1]?.id ?? null,
      },
      Schema.Unknown,
    );
    return moved;
  });

  /** Puts a card GitHub just made last in its column. */
  const show = Effect.fn("TeamBoard.show")(function* (
    board: Board,
    itemId: string,
    columnId: string,
  ) {
    // GitHub's list of cards lags a few seconds behind, so read the new card by itself.
    const { node } = yield* call(READ_ITEM, { item: itemId }, ItemAnswer);
    const items = [...board.items.filter(({ id }) => id !== itemId), ...toItem(node)];
    yield* publishChange(
      yield* place({ ...board, items }, { itemId, columnId, beforeItemId: null }),
    );
  });

  const update = Effect.fn("TeamBoard.update")(function* (command: TeamBoardCommand) {
    if (command.type === "refresh") return void (yield* refresh);
    if (snapshot.board === null) yield* refresh;
    const { board } = snapshot;
    if (board === null) return yield* new TeamBoardError({ reason: "unavailable" });
    if (command.type === "move") {
      yield* publishChange(yield* place(board, command));
      return;
    }
    if (command.type === "remove") {
      yield* call(ARCHIVE, { project: ids.project, item: command.itemId }, Schema.Unknown);
      const items = board.items.filter(({ id }) => id !== command.itemId);
      yield* publishChange({ ...board, items });
      return;
    }
    const { columnId } = command;
    if (command.type === "create-issue") {
      const { title, body } = command;
      const [owner, name] = command.repository.split("/");
      const { repository } = yield* call(FIND_REPOSITORY, { owner, name }, FindRepositoryAnswer);
      if (repository?.hasIssuesEnabled !== true) {
        return yield* new TeamBoardError({ reason: "missing" });
      }
      const { created } = yield* call(
        CREATE,
        { repository: repository.id, title, body },
        CreateAnswer,
      );
      yield* call(ADD, { project: ids.project, content: created.issue.id }, AddAnswer).pipe(
        Effect.flatMap(({ added }) => show(board, added.item.id, columnId)),
        // The issue exists by now, so this must not read as a reason to create it again.
        Effect.mapError((cause) => new TeamBoardError({ reason: "unplaced", cause })),
      );
      return;
    }
    const url = GITHUB_WORK.exec(command.text)?.[0];
    if (url === undefined) {
      const { added } = yield* call(
        ADD_NOTE,
        { project: ids.project, title: command.text },
        AddAnswer,
      );
      return yield* show(board, added.item.id, columnId);
    }
    const { resource } = yield* call(FIND, { url }, FindAnswer);
    if (resource?.id === undefined) return yield* new TeamBoardError({ reason: "missing" });
    const { added } = yield* call(ADD, { project: ids.project, content: resource.id }, AddAnswer);
    yield* show(board, added.item.id, columnId);
  }, lock.withPermits(1));

  return TeamBoard.of({
    subscribe: () =>
      Stream.merge(
        Stream.tick(FRESH_FOR).pipe(Stream.mapEffect(() => current)),
        Stream.fromPubSub(changes),
      ).pipe(Stream.changes),
    update,
  });
});

export const layer = Layer.effect(TeamBoard, make);
