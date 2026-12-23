import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  type EnvironmentId,
  IssueTrackerKind,
  type ProjectId,
  type TeamBoardItem,
  type ThreadId,
  threadIssueKeyOf,
} from "@t3tools/contracts";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { SquarePenIcon } from "lucide-react";
import { useState } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { usePullRequestLinking } from "~/hooks/usePullRequestLinking";
import { cn } from "~/lib/utils";
import { useProjects, useQuietThreadShells, waitForThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { resolveThreadStatusPill } from "../Sidebar.logic";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { ThreadLinkPicker } from "../ThreadLinkPicker";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const GITHUB = IssueTrackerKind.make("github");
const SHOWN = 3;

export type ThreadsByWork = ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>>;

const issueKey = (item: TeamBoardItem) =>
  item.kind === "issue" && item.repository !== null
    ? { tracker: GITHUB, host: "github.com", scope: item.repository, key: String(item.number) }
    : null;

/** Threads by the issue or pull request they are linked to, most recently active first. */
export function useThreadsByWork(environmentId: EnvironmentId): ThreadsByWork {
  const threads = useQuietThreadShells()
    .filter((thread) => thread.environmentId === environmentId && thread.archivedAt === null)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const groups = new Map<string, Array<EnvironmentThreadShell>>();
  for (const thread of threads) {
    const keys = new Set([
      ...(thread.issues ?? []).map(threadIssueKeyOf),
      ...visibleThreadPullRequests(thread.pullRequests ?? []).map(({ url }) => url.toLowerCase()),
    ]);
    for (const key of keys) groups.set(key, [...(groups.get(key) ?? []), thread]);
  }
  return groups;
}

function threadsOn(item: TeamBoardItem, threadsByWork: ThreadsByWork) {
  const key = issueKey(item);
  const keys = [item.url, ...item.pullRequests.map(({ url }) => url)].flatMap((url) =>
    url === null ? [] : [url.toLowerCase()],
  );
  if (key !== null) keys.unshift(threadIssueKeyOf(key));
  return [...new Set(keys.flatMap((entry) => threadsByWork.get(entry) ?? []))];
}

export function CardThreads({
  item,
  threadsByWork,
}: {
  readonly item: TeamBoardItem;
  readonly threadsByWork: ThreadsByWork;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const threads = threadsOn(item, threadsByWork);
  if (threads.length === 0) return null;
  const hidden = all ? 0 : Math.max(0, threads.length - SHOWN);
  return (
    <div className="mt-1 flex flex-col gap-1.5 border-t pt-2">
      <ul aria-label={gt`Threads`} className="flex flex-col gap-1.5">
        {threads.slice(0, threads.length - hidden).map((thread) => (
          <CardThread key={thread.id} thread={thread} />
        ))}
      </ul>
      {hidden > 0 ? (
        <div>
          <Button size="micro" variant="ghost-muted" onClick={() => setAll(true)}>
            {gt`${plural(
              { count: hidden },
              {
                one: part`Show ${{ count: hidden }} more`,
                other: part`Show ${{ count: hidden }} more`,
              },
            )}`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function CardThread({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const messages = useMessages();
  const status = resolveThreadStatusPill({ thread });
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
        draggable={false}
        className="flex items-start gap-1.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className={cn(
            "mt-[5px] size-1.5 shrink-0 rounded-full",
            status?.dotClass ?? "bg-muted-foreground/40",
          )}
        />
        <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" dir="auto">
          {thread.title || gt`Untitled thread`}
        </span>
        <span className={cn("shrink-0 tabular-nums", status?.colorClass)}>
          {status === null ? (
            <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(thread)} />
          ) : (
            messages(status.label)
          )}
        </span>
      </Link>
    </li>
  );
}

/** Returns why the link failed, or null. */
function useLinkThread(environmentId: EnvironmentId) {
  const linkIssue = useAtomCommand(threadEnvironment.linkIssue, { reportFailure: false });
  const pullRequests = usePullRequestLinking(environmentId);
  return async (
    item: TeamBoardItem,
    threadId: ThreadId,
    projectId: ProjectId,
  ): Promise<unknown> => {
    const { url } = item;
    if (url === null) return null;
    const key = issueKey(item);
    if (key === null) {
      return pullRequests
        .changeLink(scopeThreadRef(environmentId, threadId), url, true)
        .then(() => null)
        .catch((error: unknown) => error);
    }
    const result = await linkIssue({
      environmentId,
      input: {
        threadId,
        ...key,
        projectId,
        url,
        displayKey: `#${key.key}`,
        title: item.title,
        source: "manual",
      },
    });
    return result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
  };
}

/** Links a thread that did not link the card's issue or pull request by itself. */
export function LinkThreadDialog({
  environmentId,
  item,
  threadsByWork,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: TeamBoardItem;
  readonly threadsByWork: ThreadsByWork;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const threads = useQuietThreadShells();
  const link = useLinkThread(environmentId);
  const [pending, setPending] = useState(false);
  const linkedIds = new Set(threadsOn(item, threadsByWork).map(({ id }) => id));
  const select = async (threadId: ThreadId) => {
    const thread = threads.find(
      (entry) => entry.environmentId === environmentId && entry.id === threadId,
    );
    setPending(true);
    const error =
      thread === undefined
        ? new Error(gt`The thread is no longer there.`)
        : await link(item, threadId, thread.projectId);
    setPending(false);
    if (error === null) return onClose();
    toastManager.add({
      type: "error",
      title: gt`Could not link the thread`,
      description: readableFailure(error, gt`The server refused it.`),
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-md" showCloseButton={false}>
        <DialogTitle className="sr-only">
          <T>Link a thread to this card</T>
        </DialogTitle>
        <ThreadLinkPicker
          environmentId={environmentId}
          pending={pending}
          isLinked={(thread) => linkedIds.has(thread.id)}
          onSelect={(threadId) => void select(threadId)}
        />
      </DialogPopup>
    </Dialog>
  );
}

const DAY = 86_400_000;
// The card each unsent draft was opened from. Emptying a draft and starting from another card
// reuses its thread, so the latest card wins.
const cardsByDraftThread = new Map<ThreadId, TeamBoardItem>();

const startPrompt = ({ kind, title, url }: TeamBoardItem) =>
  kind === "note"
    ? title
    : `${kind === "issue" ? "Work on this issue" : "Continue this pull request"}: ${title}\n${url}`;

/** Opens a draft about the card. The card is linked once the draft is sent. */
export function StartThreadButton({
  environmentId,
  item,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: TeamBoardItem;
}) {
  const gt = useGT();
  const newThread = useNewThreadHandler();
  const link = useLinkThread(environmentId);
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId && !project.archivedAt && project.isScratch !== true,
  );
  const start = async (projectId: ProjectId) => {
    const opened = await newThread(scopeProjectRef(environmentId, projectId), {
      prompt: startPrompt(item),
    }).catch(() => null);
    if (opened === null) {
      toastManager.add({ type: "error", title: gt`Could not open a thread` });
      return;
    }
    const { threadId } = opened;
    const waiting = cardsByDraftThread.has(threadId);
    cardsByDraftThread.set(threadId, item);
    if (waiting) return;
    const sent = await waitForThreadShell(scopeThreadRef(environmentId, threadId), DAY);
    const card = cardsByDraftThread.get(threadId);
    cardsByDraftThread.delete(threadId);
    if (!sent || card === undefined) return;
    const error = await link(card, threadId, projectId);
    if (error === null) return;
    toastManager.add({
      type: "error",
      title: gt`Could not link the thread`,
      description: readableFailure(error, gt`The server refused it.`),
    });
  };
  const [only] = projects;
  if (only === undefined) return null;
  const label = gt`Start a thread on ${item.title}`;
  if (projects.length === 1) {
    return (
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={label}
            onClick={() => void start(only.id)}
          />
        }
        label={gt`Start a thread`}
      >
        <SquarePenIcon />
      </SharedTooltipTrigger>
    );
  }
  return (
    <Menu>
      <MenuTrigger render={<Button size="icon-xs" variant="ghost-muted" aria-label={label} />}>
        <SquarePenIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Start a thread in</T>
          </MenuGroupLabel>
          {projects.map((project) => (
            <MenuItem key={project.id} onClick={() => void start(project.id)}>
              {project.title}
            </MenuItem>
          ))}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}
