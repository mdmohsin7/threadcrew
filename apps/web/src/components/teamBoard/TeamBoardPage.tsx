import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type TeamBoard,
  type TeamBoardCommand,
  TeamBoardError,
  type TeamBoardItem,
  type TeamBoardMove,
} from "@t3tools/contracts";
import { moveTeamBoardItem } from "@t3tools/shared/teamBoard";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  CircleDotIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  PlusIcon,
  RefreshCwIcon,
  SquareKanbanIcon,
  StickyNoteIcon,
} from "lucide-react";
import { type CSSProperties, useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  CardThreads,
  LinkThreadDialog,
  StartThreadButton,
  type ThreadsByWork,
  useThreadsByWork,
} from "./CardThreads";
import { NewIssueButton } from "./NewIssueButton";
import { useTeamBoards } from "./useTeamBoards";

const isTeamBoardError = Schema.is(TeamBoardError);
type Move = Omit<TeamBoardMove, "type">;

export function TeamBoardPage() {
  const gt = useGT();
  const boards = useTeamBoards();
  return (
    <SidebarInset
      {...workspaceAreaProps("board", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <WorkspaceBreadcrumb ariaLabel={gt`Board`} className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">
              <T context="page with the team's kanban board of planned work">Board</T>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {boards.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SquareKanbanIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>The board lives in a team workspace</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Switch to your team's workspace to see it.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          boards.map(({ environmentId, team }) => (
            <BoardSection
              key={environmentId}
              environmentId={environmentId}
              team={boards.length > 1 ? team : null}
            />
          ))
        )}
      </div>
    </SidebarInset>
  );
}

function BoardSection({
  environmentId,
  team,
}: {
  readonly environmentId: EnvironmentId;
  readonly team: string | null;
}) {
  const gt = useGT();
  const result = useAtomValue(serverEnvironment.teamBoardLive({ environmentId, input: {} }));
  const snapshot = AsyncResult.getOrElse(result, () => null);
  const canChange = useAtomValue(serverEnvironment.updateTeamBoard.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateTeamBoard, { reportFailure: false });
  const threadsByWork = useThreadsByWork(environmentId);
  // Moves GitHub has not answered yet, so a card stays where it was dropped.
  const [moves, setMoves] = useState<ReadonlyArray<Move>>([]);
  const [busy, setBusy] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  if (snapshot === null || (snapshot.board === null && snapshot.problem === null)) {
    return result._tag === "Failure" ? <Problem problem="unavailable" /> : null;
  }
  if (snapshot.board === null) return <Problem problem={snapshot.problem ?? "unavailable"} />;

  const board = moves.reduce(moveTeamBoardItem, snapshot.board);
  const send = async (input: TeamBoardCommand) => {
    const outcome = await update({ environmentId, input });
    const done = outcome._tag !== "Failure";
    if (outcome._tag === "Failure" && !isAtomCommandInterrupted(outcome)) {
      const error = squashAtomCommandFailure(outcome);
      const reason = isTeamBoardError(error) ? error.reason : null;
      if (reason === "unplaced") {
        toastManager.add({
          type: "warning",
          title: gt`The issue was created, but could not be put in its column`,
          description: gt`If its card does not show up within a minute, add its GitHub link here.`,
        });
        return true;
      }
      if (input.type === "create-issue") {
        toastManager.add({
          type: "error",
          title: gt`The issue was not created`,
          description:
            reason === "missing" || reason === "access"
              ? gt`The server's GitHub login cannot create issues in this repository.`
              : gt`GitHub did not confirm it. Check that the issue is not there before you try again.`,
        });
        return false;
      }
      toastManager.add({
        type: "error",
        title: gt`The board did not change`,
        description:
          reason === "missing"
            ? gt`GitHub has no such issue or pull request, or the server cannot see it.`
            : gt`GitHub did not accept it. Try again.`,
      });
    }
    return done;
  };
  const move = async (next: Move) => {
    setMoves((current) => [...current, next]);
    await send({ type: "move", ...next });
    setMoves((current) => current.filter((entry) => entry !== next));
  };
  const drop = ({ active, over }: DragEndEvent) => {
    setDraggedId(null);
    const itemId = String(active.id);
    if (over === null || over.id === active.id) return;
    const target = board.items.find(({ id }) => id === over.id);
    const columnId = target === undefined ? String(over.id) : target.columnId;
    if (columnId === null || columnId === UNSORTED) return;
    void move({ itemId, columnId, beforeItemId: target?.id ?? null });
  };

  const known = new Set(board.columns.map(({ id }) => id));
  const unsorted = board.items.filter(({ columnId }) => columnId === null || !known.has(columnId));
  const dragged = board.items.find(({ id }) => id === draggedId);
  const cardProps = { board, canChange, environmentId, threadsByWork, onMove: move, onSend: send };
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 pt-4 sm:px-6">
        <h2 className="min-w-0 truncate text-sm font-medium">
          {team === null ? board.title : `${team} · ${board.title}`}
        </h2>
        {snapshot.problem === null ? null : (
          <span role="status" className="truncate text-xs text-muted-foreground">
            <T>Could not reach GitHub. This may be out of date.</T>
          </span>
        )}
        {board.truncated ? (
          <span className="truncate text-xs text-muted-foreground">
            <T>Only the first cards are shown. Open the board on GitHub for the rest.</T>
          </span>
        ) : null}
        <div className="ms-auto flex items-center gap-1">
          {canChange ? (
            <NewIssueButton environmentId={environmentId} board={board} onSend={send} />
          ) : null}
          {canChange ? (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Refresh`}
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void send({ type: "refresh" }).then(() => setBusy(false));
                  }}
                />
              }
              label={gt`Refresh`}
            >
              <RefreshCwIcon />
            </SharedTooltipTrigger>
          ) : null}
          <Button
            size="sm"
            variant="ghost-muted"
            render={<a href={board.url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon />
            <T>Open on GitHub</T>
          </Button>
        </div>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={({ active }) => setDraggedId(String(active.id))}
        onDragCancel={() => setDraggedId(null)}
        onDragEnd={drop}
      >
        <div className="flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto p-4 sm:snap-none sm:px-6">
          {unsorted.length > 0 ? (
            <Column {...cardProps} id={UNSORTED} name={gt`Not sorted`} items={unsorted} />
          ) : null}
          {board.columns.map((column) => (
            <Column
              {...cardProps}
              key={column.id}
              id={column.id}
              name={column.name}
              items={board.items.filter(({ columnId }) => columnId === column.id)}
            />
          ))}
        </div>
        <DragOverlay dropAnimation={null}>
          {dragged === undefined ? null : (
            <div className="rounded-lg border bg-card px-3 py-2.5 text-sm shadow-lg">
              <span className="line-clamp-3 wrap-anywhere">{dragged.title}</span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </section>
  );
}

const UNSORTED = "unsorted";

function Problem({ problem }: { readonly problem: "access" | "unavailable" }) {
  const gt = useGT();
  return (
    <p
      role="alert"
      className="mx-auto max-w-md px-4 py-16 text-center text-sm text-muted-foreground"
    >
      {problem === "access"
        ? gt`The server's GitHub login cannot open this board. Run "gh auth refresh -s project" on the server, and check the board's address.`
        : gt`Could not load the board from GitHub. It tries again every minute.`}
    </p>
  );
}

interface CardContext {
  readonly board: TeamBoard;
  readonly canChange: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadsByWork: ThreadsByWork;
  readonly onMove: (move: Move) => Promise<void>;
  readonly onSend: (command: TeamBoardCommand) => Promise<boolean>;
}

function Column({
  id,
  name,
  items,
  ...context
}: CardContext & {
  readonly id: string;
  readonly name: string;
  readonly items: ReadonlyArray<TeamBoardItem>;
}) {
  const gt = useGT();
  const { setNodeRef, isOver } = useDroppable({ id, disabled: id === UNSORTED });
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const value = text.trim();
    if (value === "" || busy) return;
    setBusy(true);
    const done = await context.onSend({ type: "add", text: value, columnId: id });
    setBusy(false);
    if (!done) return;
    setText("");
    setAdding(false);
  };
  return (
    <section
      ref={setNodeRef}
      aria-label={name}
      data-testid="board-column"
      className={cn(
        "flex max-h-full w-[85vw] max-w-80 shrink-0 snap-center flex-col rounded-xl bg-muted sm:w-auto sm:min-w-52 sm:flex-1",
        isOver && "ring-2 ring-ring ring-inset",
      )}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 ps-3 pe-1.5 text-sm">
        <h3 className="truncate font-medium">{name}</h3>
        <span className="text-muted-foreground tabular-nums">{items.length}</span>
        {context.canChange && id !== UNSORTED ? (
          <div className="ms-auto">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Add to ${name}`}
              aria-expanded={adding}
              onClick={() => setAdding(!adding)}
            >
              <PlusIcon />
            </Button>
          </div>
        ) : null}
      </header>
      {adding ? (
        <form
          className="flex shrink-0 flex-col gap-2 px-2 pb-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <Input
            autoFocus
            size="sm"
            value={text}
            disabled={busy}
            aria-label={gt`GitHub link or a title`}
            placeholder={gt`GitHub link or a title`}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setAdding(false);
            }}
          />
          <div className="flex gap-1">
            <Button type="submit" size="xs" disabled={busy || text.trim() === ""}>
              <T context="button, puts a card on the board">Add</T>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setAdding(false)}>
              <T>Cancel</T>
            </Button>
          </div>
        </form>
      ) : null}
      <ul className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {items.map((item) => (
          <Card key={item.id} item={item} {...context} />
        ))}
      </ul>
    </section>
  );
}

const KIND_ICONS = {
  issue: CircleDotIcon,
  "pull-request": PullRequestGlyph.pullRequest,
  note: StickyNoteIcon,
};

function Card({ item, ...context }: CardContext & { readonly item: TeamBoardItem }) {
  const gt = useGT();
  const draggable = useDraggable({ id: item.id, disabled: !context.canChange });
  const droppable = useDroppable({ id: item.id });
  const Icon = KIND_ICONS[item.kind];
  return (
    <li
      ref={(node) => {
        draggable.setNodeRef(node);
        droppable.setNodeRef(node);
      }}
      {...draggable.listeners}
      data-testid="board-card"
      className={cn(
        "group flex flex-col gap-1.5 rounded-lg border bg-card px-3 py-2.5 text-sm shadow-xs/5",
        draggable.isDragging && "opacity-40",
        droppable.isOver && !draggable.isDragging && "border-t-2 border-t-ring",
      )}
    >
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {item.repository === null
            ? gt`Note`
            : `${item.repository.slice(item.repository.indexOf("/") + 1)} #${item.number}`}
        </span>
        {context.canChange ? (
          <span className="flex shrink-0">
            <StartThreadButton environmentId={context.environmentId} item={item} />
            <CardMenu item={item} {...context} />
          </span>
        ) : null}
      </div>
      {item.url === null ? (
        <span dir={textDirection(item.title)} className="wrap-anywhere">
          {item.title}
        </span>
      ) : (
        <a
          href={item.url}
          target="_blank"
          rel="noreferrer"
          draggable={false}
          dir={textDirection(item.title)}
          className="rounded-sm wrap-anywhere outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {item.title}
        </a>
      )}
      {item.labels.length > 0 || item.pullRequests.length > 0 || item.assignees.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {item.labels.map((label) => (
            <Badge
              key={label.name}
              size="sm"
              variant="label"
              style={{ "--label": `#${label.color}` } as CSSProperties}
            >
              {label.name}
            </Badge>
          ))}
          {item.pullRequests.map((pullRequest) => (
            <Badge
              key={pullRequest.url}
              size="sm"
              variant="outline"
              render={<a href={pullRequest.url} target="_blank" rel="noreferrer" />}
            >
              <PullRequestGlyph.pullRequest />#{pullRequest.number}
            </Badge>
          ))}
          <span className="ms-auto flex -space-x-1">
            {item.assignees.map((person) => (
              <img
                key={person.login}
                src={person.avatarUrl}
                alt={person.login}
                className="size-4.5 rounded-full border border-card"
              />
            ))}
          </span>
        </div>
      ) : null}
      <CardThreads item={item} threadsByWork={context.threadsByWork} />
    </li>
  );
}

function CardMenu({
  item,
  board,
  environmentId,
  threadsByWork,
  onMove,
  onSend,
}: CardContext & { readonly item: TeamBoardItem }) {
  const gt = useGT();
  const [linking, setLinking] = useState(false);
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Options for ${item.title}`}
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Move to</T>
            </MenuGroupLabel>
            {board.columns.map((column) => (
              <MenuItem
                key={column.id}
                disabled={column.id === item.columnId}
                onClick={() =>
                  void onMove({ itemId: item.id, columnId: column.id, beforeItemId: null })
                }
              >
                {column.name}
              </MenuItem>
            ))}
          </MenuGroup>
          <MenuSeparator />
          {item.url === null ? null : (
            <MenuItem onClick={() => setLinking(true)}>
              <T>Link a thread</T>
            </MenuItem>
          )}
          <MenuItem onClick={() => void onSend({ type: "remove", itemId: item.id })}>
            <T>Take off the board</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      {linking ? (
        <LinkThreadDialog
          environmentId={environmentId}
          item={item}
          threadsByWork={threadsByWork}
          onClose={() => setLinking(false)}
        />
      ) : null}
    </>
  );
}
