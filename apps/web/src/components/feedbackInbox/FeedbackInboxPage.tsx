import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  FeedbackHold,
  FeedbackInboxCommand,
  FeedbackInboxSnapshot,
  FeedbackItem,
  ProjectId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  BanIcon,
  BugIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  LightbulbIcon,
  type LucideIcon,
  MegaphoneIcon,
  MessageSquareIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { FeedbackSourcesDialog } from "./FeedbackSourcesDialog";
import { ProjectSelect } from "./ProjectSelect";
import { useFeedbackInboxes } from "./useFeedbackInboxes";

export function FeedbackInboxPage() {
  const gt = useGT();
  const inboxes = useFeedbackInboxes();
  return (
    <SidebarInset
      {...workspaceAreaProps("feedback", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <WorkspaceBreadcrumb ariaLabel={gt`Feedback`} className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">
              <T context="page listing feedback customers sent">Feedback</T>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both bg-background">
        {inboxes.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MegaphoneIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Feedback lives in a team workspace</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Switch to your team's workspace to see it.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          inboxes.map((inbox) =>
            inbox.snapshot ? (
              <Inbox
                key={inbox.environmentId}
                environmentId={inbox.environmentId}
                snapshot={inbox.snapshot}
                team={inboxes.length > 1 ? inbox.team : null}
              />
            ) : inbox.failed ? (
              <p
                key={inbox.environmentId}
                role="alert"
                className="px-4 py-8 text-center text-sm text-muted-foreground"
              >
                <T>Could not load feedback.</T>
              </p>
            ) : null,
          )
        )}
      </div>
    </SidebarInset>
  );
}

const TABS = ["new", "picked-up", "dismissed"] as const;
type Tab = (typeof TABS)[number];

const tabOf = ({ status }: FeedbackItem): Tab =>
  status === "open" || status === "sorting"
    ? "new"
    : status === "dismissed"
      ? "dismissed"
      : "picked-up";

function Inbox({
  environmentId,
  snapshot,
  team,
}: {
  readonly environmentId: EnvironmentId;
  readonly snapshot: FeedbackInboxSnapshot;
  readonly team: string | null;
}) {
  const gt = useGT();
  const canManage = useAtomValue(
    serverEnvironment.updateFeedbackInbox.permissionAtom(environmentId),
  );
  const [tab, setTab] = useState<Tab>("new");
  const [managing, setManaging] = useState(false);
  // What was new stays listed until the tab changes. Removing it would slide the next row's
  // Pick up button under the pointer.
  const [seenNew, setSeenNew] = useState<ReadonlySet<string>>(new Set());
  const unseen = snapshot.items.filter((item) => tabOf(item) === "new" && !seenNew.has(item.id));
  if (unseen.length > 0) setSeenNew(new Set([...seenNew, ...unseen.map((item) => item.id)]));

  const rows = snapshot.items
    .filter((item) => tabOf(item) === tab || (tab === "new" && seenNew.has(item.id)))
    .toSorted((left, right) => right.receivedAt.localeCompare(left.receivedAt));
  const newCount = snapshot.items.filter((item) => tabOf(item) === "new").length;
  const sourcesDialog = managing ? (
    <FeedbackSourcesDialog
      environmentId={environmentId}
      sources={snapshot.sources}
      onClose={() => setManaging(false)}
    />
  ) : null;

  // The dialog stays in one place, or the first message would close it with its one-time link.
  if (snapshot.items.length === 0) {
    const waiting = snapshot.sources.length > 0;
    return (
      <>
        {sourcesDialog}
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MegaphoneIcon />
            </EmptyMedia>
            <EmptyTitle>{waiting ? gt`No feedback yet` : gt`Bring feedback in`}</EmptyTitle>
            <EmptyDescription>
              {waiting
                ? gt`New messages show up here by themselves.`
                : gt`Connect your website or any app that can send a webhook. Clear bugs and requests go to an agent, which plans a change for you to approve.`}
            </EmptyDescription>
          </EmptyHeader>
          {canManage ? (
            <EmptyContent>
              <Button
                size="sm"
                variant={waiting ? "outline" : "default"}
                onClick={() => setManaging(true)}
              >
                {waiting ? gt`Sources` : gt`Add a source`}
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      </>
    );
  }

  return (
    <>
      {sourcesDialog}
      <section className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 py-6 sm:px-6 sm:py-8">
        {team === null ? null : <h2 className="text-sm font-medium">{team}</h2>}
        <div className="flex flex-wrap items-center gap-1">
          {TABS.map((item) => (
            <Button
              key={item}
              size="sm"
              variant={tab === item ? "secondary" : "ghost"}
              aria-pressed={tab === item}
              onClick={() => {
                setTab(item);
                setSeenNew(new Set());
              }}
            >
              {item === "new" ? gt`New` : item === "picked-up" ? gt`Picked up` : gt`Dismissed`}
              {item === "new" && newCount > 0 ? (
                <span className="text-muted-foreground tabular-nums">{newCount}</span>
              ) : null}
            </Button>
          ))}
          {canManage ? (
            <div className="ms-auto">
              <Button size="sm" variant="ghost-muted" onClick={() => setManaging(true)}>
                <Settings2Icon />
                <T context="places feedback comes from">Sources</T>
              </Button>
            </div>
          ) : null}
        </div>
        {rows.length > 0 ? (
          <ul aria-label={gt`Feedback`} className="flex flex-col gap-3">
            {rows.map((item) => (
              <Row
                key={item.id}
                environmentId={environmentId}
                item={item}
                canManage={canManage}
                muted={tab === "new" && tabOf(item) !== "new"}
              />
            ))}
          </ul>
        ) : (
          <p className="py-16 text-center text-sm text-muted-foreground">
            {tab === "new"
              ? gt`Nothing new to look at`
              : tab === "picked-up"
                ? gt`Nothing picked up yet`
                : gt`Nothing dismissed`}
          </p>
        )}
      </section>
    </>
  );
}

const KINDS: Record<
  NonNullable<FeedbackItem["kind"]>,
  { readonly icon: LucideIcon; readonly label: string; readonly className: string }
> = {
  bug: { icon: BugIcon, label: msg("Bug"), className: "text-destructive-foreground" },
  feature: { icon: LightbulbIcon, label: msg("Feature request"), className: "text-primary" },
  question: { icon: CircleHelpIcon, label: msg("Question"), className: "text-muted-foreground" },
  other: { icon: MessageSquareIcon, label: msg("Other"), className: "text-muted-foreground" },
  spam: { icon: BanIcon, label: msg("Spam"), className: "text-muted-foreground" },
};
const UNSORTED = {
  icon: CircleDashedIcon,
  label: msg("Not sorted yet"),
  className: "text-muted-foreground",
};

const HOLDS: Record<FeedbackHold, string | null> = {
  manual: null,
  unclear: msg("Too vague for an agent to start by itself."),
  unsorted: msg("Could not sort this one."),
  limit: msg("Today's limit for automatic work is reached."),
  "no-project": msg("Choose the project it belongs to."),
  "no-model": msg("Choose a default model for this project in Settings first."),
  "start-failed": msg("Could not start an agent. Try again."),
};

function Row({
  environmentId,
  item,
  canManage,
  muted,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: FeedbackItem;
  readonly canManage: boolean;
  readonly muted: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const update = useAtomCommand(serverEnvironment.updateFeedbackInbox, { reportFailure: false });
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [chosenProject, setChosenProject] = useState<ProjectId | null>(null);
  const kind = item.kind === null ? UNSORTED : KINDS[item.kind];
  const isNew = tabOf(item) === "new";
  const projectId = chosenProject ?? item.projectId;
  const projectTitle = projects.find((project) => project.id === item.projectId)?.title ?? null;
  const hold = item.hold === null ? null : HOLDS[item.hold];
  const send = async (input: FeedbackInboxCommand) => {
    setBusy(true);
    setFailed(false);
    const result = await update({ environmentId, input });
    setBusy(false);
    setFailed(result._tag === "Failure" && !isAtomCommandInterrupted(result));
  };
  const KindIcon = kind.icon;
  return (
    <li
      data-testid="feedback-item"
      className={cn(
        "flex gap-3 rounded-xl border px-4 py-3.5 text-sm",
        muted ? "border-transparent" : "bg-card shadow-xs/5",
      )}
    >
      <SharedTooltipTrigger
        render={
          <span
            role="img"
            aria-label={messages(kind.label)}
            className={cn("flex h-5 shrink-0 items-center self-start", kind.className)}
          />
        }
        label={messages(kind.label)}
      >
        <KindIcon aria-hidden className="size-3.5" />
      </SharedTooltipTrigger>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <div className="flex items-baseline gap-3">
            <button
              type="button"
              aria-expanded={expanded}
              dir={textDirection(item.title)}
              className={cn(
                "min-w-0 flex-1 cursor-pointer rounded-sm text-start wrap-anywhere outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                muted ? "text-muted-foreground" : "font-medium",
              )}
              onClick={() => setExpanded(!expanded)}
            >
              {item.title}
            </button>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              <RelativeTimeLabel timestamp={item.receivedAt} />
            </span>
          </div>
          <div className="truncate text-xs leading-5 text-muted-foreground" dir="auto">
            {[item.sender, item.sourceName, projectTitle].filter(Boolean).join(" · ")}
          </div>
        </div>
        {item.summary !== "" && !muted ? (
          <p className="wrap-anywhere text-muted-foreground" dir={textDirection(item.summary)}>
            {item.summary}
          </p>
        ) : null}
        {expanded ? <Original environmentId={environmentId} itemId={item.id} /> : null}
        {isNew ? (
          <>
            {item.status === "sorting" ? (
              <p role="status" className="text-xs text-muted-foreground">
                <T>Sorting…</T>
              </p>
            ) : hold === null ? null : (
              <p className="text-xs text-muted-foreground">{messages(hold)}</p>
            )}
            {canManage && item.status === "open" ? (
              <div className="flex flex-wrap items-center gap-2">
                {item.projectId === null || item.hold === "no-project" ? (
                  <div className="w-44">
                    <ProjectSelect
                      environmentId={environmentId}
                      value={projectId}
                      emptyLabel={gt`Choose a project`}
                      onChange={setChosenProject}
                    />
                  </div>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || projectId === null}
                  onClick={() =>
                    void send({
                      type: "pick-up",
                      itemId: item.id,
                      ...(projectId === null ? {} : { projectId }),
                    })
                  }
                >
                  <T context="button, starts an agent on this feedback">Pick up</T>
                </Button>
                {item.hold === "unsorted" || item.hold === "limit" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void send({ type: "sort", itemId: item.id })}
                  >
                    <T>Sort again</T>
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost-muted"
                  disabled={busy}
                  onClick={() => void send({ type: "dismiss", itemId: item.id })}
                >
                  <T context="button, puts this feedback aside">Dismiss</T>
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span role="status" className="me-auto text-xs text-muted-foreground">
              <Outcome item={item} />
            </span>
            {canManage ? (
              <Button
                size="sm"
                variant="ghost-muted"
                disabled={busy}
                onClick={() => void send({ type: "reopen", itemId: item.id })}
              >
                <T context="button, moves feedback back to the new ones">Move to new</T>
              </Button>
            ) : null}
            {item.threadId === null ? null : (
              <Button
                size="sm"
                variant="outline"
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(scopeThreadRef(environmentId, item.threadId))}
                  />
                }
              >
                <T>Open thread</T>
              </Button>
            )}
          </div>
        )}
        {failed && hold === null ? (
          <p role="alert" className="text-xs text-destructive">
            <T>That did not work. Try again.</T>
          </p>
        ) : null}
      </div>
    </li>
  );
}

function Outcome({ item }: { readonly item: FeedbackItem }) {
  const name = item.handledBy;
  if (item.status === "duplicate") return <T>Already being worked on</T>;
  if (item.status === "picked-up") {
    return name === null ? (
      <T>Picked up automatically</T>
    ) : (
      <T>
        Picked up by <Var>{name}</Var>
      </T>
    );
  }
  if (name !== null) {
    return (
      <T>
        Dismissed by <Var>{name}</Var>
      </T>
    );
  }
  return item.kind === "spam" ? <T>Looked like spam</T> : <T>Dismissed</T>;
}

function Original(props: { readonly environmentId: EnvironmentId; readonly itemId: string }) {
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.feedbackInboxText({
      environmentId: props.environmentId,
      input: { itemId: props.itemId },
    }),
  );
  if (error !== null) {
    return (
      <p role="alert" className="text-xs text-muted-foreground">
        <T>Could not load the message.</T>
      </p>
    );
  }
  return data === null ? null : (
    <div
      dir={textDirection(data.text) ?? "auto"}
      className="max-h-80 overflow-auto rounded-md bg-muted px-3 py-2 whitespace-pre-wrap wrap-anywhere"
    >
      {data.text}
    </div>
  );
}
