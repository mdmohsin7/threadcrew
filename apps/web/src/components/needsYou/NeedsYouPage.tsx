import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, Var } from "gt-react";
import { CheckIcon, ClipboardListIcon, InboxIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useAllEnvironmentShellsBootstrapped, useProjects } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  threadEnvironment,
} from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { ApprovalRequest } from "../chat/ChildThreadApprovals";
import {
  RelativeTimeLabel,
  resolveThreadStatusPresentation,
  TopStatusIcon,
} from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { type ThreadNeedingYou, useThreadsNeedingYou } from "./useThreadsNeedingYou";

// Each row subscribes to its thread's detail, so only so many are drawn at once.
const PAGE_SIZE = 10;

export function NeedsYouPage() {
  const gt = useGT();
  const waiting = useThreadsNeedingYou();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const projectTitleByKey = new Map(
    useProjects().map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const [limit, setLimit] = useState(PAGE_SIZE);

  // An answered row keeps its place until the page closes. Removing it would slide the next
  // row's Approve button under the pointer.
  const waitingKeys = waiting.map((entry) => entry.key).join();
  const [previous, setPrevious] = useState({ waitingKeys, waiting });
  const [answered, setAnswered] = useState<ReadonlyArray<ThreadNeedingYou>>([]);
  if (previous.waitingKeys !== waitingKeys) {
    setPrevious({ waitingKeys, waiting });
    const isWaiting = (key: string) => waiting.some((entry) => entry.key === key);
    const gone = previous.waiting.filter(
      (entry) => entry.requestId !== null && !isWaiting(entry.key),
    );
    setAnswered((current) =>
      [...current.filter((entry) => !isWaiting(entry.key)), ...gone].slice(-PAGE_SIZE),
    );
  }

  const shownWaiting = waiting.slice(0, limit);
  const hiddenCount = waiting.length - shownWaiting.length;
  const rows = [
    ...shownWaiting.map((entry) => ({ entry, isAnswered: false })),
    ...answered.map((entry) => ({ entry, isAnswered: true })),
  ].toSorted((left, right) => left.entry.since.localeCompare(right.entry.since));

  return (
    <SidebarInset
      {...workspaceAreaProps("needs-you", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <WorkspaceBreadcrumb ariaLabel={gt`Needs you`} className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">
              <T>Needs you</T>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both bg-background">
        {rows.length > 0 ? (
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 py-6 sm:px-6 sm:py-8">
            <ul aria-label={gt`Needs you`} className="flex flex-col gap-3">
              {rows.map(({ entry, isAnswered }) => {
                const projectTitle =
                  projectTitleByKey.get(
                    `${entry.thread.environmentId}:${entry.thread.projectId}`,
                  ) ?? null;
                return isAnswered ? (
                  <AnsweredRow key={entry.key} entry={entry} projectTitle={projectTitle} />
                ) : (
                  <WaitingRow key={entry.key} entry={entry} projectTitle={projectTitle} />
                );
              })}
            </ul>
            {hiddenCount > 0 ? (
              <div className="flex justify-center">
                <Button size="sm" variant="ghost-muted" onClick={() => setLimit(limit + PAGE_SIZE)}>
                  {gt`${plural(
                    { count: hiddenCount },
                    {
                      one: part`Show ${{ count: hiddenCount }} more`,
                      other: part`Show ${{ count: hiddenCount }} more`,
                    },
                  )}`}
                </Button>
              </div>
            ) : null}
          </div>
        ) : bootstrapped ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <InboxIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Nothing needs you right now</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Approvals, questions and finished plans show up here.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
      </div>
    </SidebarInset>
  );
}

interface RowProps {
  readonly entry: ThreadNeedingYou;
  readonly projectTitle: string | null;
}

function Row(props: {
  readonly entry: ThreadNeedingYou;
  readonly icon: ReactNode;
  readonly detail: ReactNode;
  readonly aside?: ReactNode;
  readonly muted?: boolean;
  readonly children?: ReactNode;
}) {
  const { thread } = props.entry;
  return (
    <li
      data-testid={props.muted ? "needs-you-answered" : "needs-you-waiting"}
      className={cn(
        "flex gap-3 rounded-xl border px-4 py-3.5 text-sm",
        props.muted ? "border-transparent" : "bg-card shadow-xs/5",
      )}
    >
      {props.icon}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
            dir={textDirection(thread.title)}
            className={cn(
              "min-w-0 flex-1 truncate rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              props.muted ? "text-muted-foreground" : "font-medium",
            )}
          >
            {thread.title}
          </Link>
          {props.aside}
        </div>
        <div className="truncate text-xs leading-5 text-muted-foreground">{props.detail}</div>
        {props.children ? <div className="mt-3">{props.children}</div> : null}
      </div>
    </li>
  );
}

function WaitingRow({ entry, projectTitle }: RowProps) {
  const gt = useGT();
  const { thread, need } = entry;
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const status =
    need === "plan"
      ? null
      : resolveThreadStatusPresentation(gt, {
          status: need,
          goal: false,
          woke: false,
          unread: false,
        });
  const label = status?.label ?? gt`Plan ready`;
  return (
    <Row
      entry={entry}
      icon={
        <SharedTooltipTrigger
          render={
            <span
              role="img"
              aria-label={label}
              className={cn(
                "flex h-5 shrink-0 items-center self-start",
                status?.className ?? "text-primary",
              )}
            />
          }
          label={label}
        >
          {status ? (
            <TopStatusIcon icon={status.icon} />
          ) : (
            <ClipboardListIcon aria-hidden className="size-3.5 shrink-0" />
          )}
        </SharedTooltipTrigger>
      }
      detail={
        projectTitle === null ? null : <span dir={textDirection(projectTitle)}>{projectTitle}</span>
      }
      aside={
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          <RelativeTimeLabel timestamp={entry.since || null} />
        </span>
      }
    >
      {need === "approval" || need === "input" ? (
        <PendingRequest threadRef={ref} />
      ) : (
        <OpenThreadButton threadRef={ref}>
          {need === "plan"
            ? gt`Review the plan`
            : need === "request"
              ? gt`Review the guest's message`
              : gt`See what to do`}
        </OpenThreadButton>
      )}
    </Row>
  );
}

function AnsweredRow({ entry, projectTitle }: RowProps) {
  const ref = scopeThreadRef(entry.thread.environmentId, entry.thread.id);
  const request = useAtomValue(environmentThreadDetails.resolvedRequestsAtom(ref)).find(
    (candidate) => candidate.id === entry.requestId,
  );
  // The agent stopped or moved on, so nobody answered.
  if (request === undefined) return null;
  const name = request.respondedBy;
  const declined = request.decision === "decline" || request.decision === "cancel";
  return (
    <Row
      muted
      entry={entry}
      icon={
        <span className="flex h-5 shrink-0 items-center self-start text-muted-foreground">
          {declined ? (
            <XIcon aria-hidden className="size-3.5" />
          ) : (
            <CheckIcon aria-hidden className="size-3.5 text-success-foreground" />
          )}
        </span>
      }
      detail={
        <span role="status">
          {request.kind === "user_input" ? (
            name === undefined ? (
              <T context="an agent's question, now answered">Answered</T>
            ) : (
              <T>
                Answered by <Var>{name}</Var>
              </T>
            )
          ) : declined ? (
            name === undefined ? (
              <T context="an agent's request, now declined">Declined</T>
            ) : (
              <T>
                Declined by <Var>{name}</Var>
              </T>
            )
          ) : name === undefined ? (
            <T context="an agent's request, now approved">Approved</T>
          ) : (
            <T>
              Approved by <Var>{name}</Var>
            </T>
          )}
          {projectTitle === null ? null : (
            <>
              {" · "}
              <span dir={textDirection(projectTitle)}>{projectTitle}</span>
            </>
          )}
        </span>
      }
    />
  );
}

function OpenThreadButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly children: string;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      render={
        <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(props.threadRef)} />
      }
    >
      {props.children}
    </Button>
  );
}

function PendingRequest({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const own = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const fromSubagents = useAtomValue(childThreadApprovalsAtom(threadRef));
  const approval = own?.approvals[0]
    ? { thread: threadRef, approval: own.approvals[0] }
    : fromSubagents[0];
  if (approval) {
    return (
      <ApprovalRequest
        key={approval.approval.requestId}
        thread={approval.thread}
        approval={approval.approval}
        textClassName="max-h-60 rounded-md bg-muted px-3 py-2"
      />
    );
  }
  const input = own?.userInputs[0];
  const question = input?.questions[0];
  if (
    input &&
    question &&
    input.questions.length === 1 &&
    !question.multiSelect &&
    question.initialAnswer === undefined &&
    input.responseCapability !== "not_resumable"
  ) {
    return <QuickAnswer key={input.requestId} threadRef={threadRef} input={input} />;
  }
  return (
    <div className="flex flex-col items-start gap-3">
      {question ? (
        <p className="line-clamp-6 wrap-anywhere" dir={textDirection(question.question)}>
          {question.question}
        </p>
      ) : null}
      <OpenThreadButton threadRef={threadRef}>{gt`Open to answer`}</OpenThreadButton>
    </div>
  );
}

/** One question with a single answer: pick an option or type a reply. */
function QuickAnswer(props: {
  readonly threadRef: ScopedThreadRef;
  readonly input: ThreadPendingUserInput;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.threadRef;
  const question = props.input.questions[0]!;
  const canRespond = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const [reply, setReply] = useState("");
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabled = responding || !canRespond;
  const hasDescriptions = question.options.some(
    (option) => option.description && option.description !== option.label,
  );
  const send = async (draft: { selectedOptionValues?: string[]; customAnswer?: string }) => {
    const answers = buildPendingUserInputAnswers([question], { [question.id]: draft });
    if (disabled || answers === null) return;
    setResponding(true);
    setError(null);
    const result = await respond({
      environmentId,
      input: { threadId, requestId: props.input.requestId, answers },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`Failed to submit user input.`);
    }
    setResponding(false);
  };
  return (
    <div className="flex flex-col gap-3">
      <p
        className="max-h-60 overflow-auto whitespace-pre-wrap wrap-anywhere"
        dir={textDirection(question.question)}
      >
        {question.question}
      </p>
      {question.options.length > 0 ? (
        <div className={cn("flex gap-2", hasDescriptions ? "flex-col" : "flex-wrap")}>
          {question.options.map((option) => (
            <div
              key={option.value ?? option.label}
              className="flex flex-col items-start gap-x-3 gap-y-1 sm:flex-row sm:items-center"
            >
              <Button
                size="sm-multiline"
                variant="outline"
                disabled={disabled}
                onClick={() => void send({ selectedOptionValues: [option.value ?? option.label] })}
              >
                {option.label}
              </Button>
              {hasDescriptions && option.description ? (
                <span className="min-w-0 text-xs text-muted-foreground">{option.description}</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {question.allowCustomAnswer === false ? null : (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send({ customAnswer: reply });
          }}
        >
          <Input
            nativeInput
            value={reply}
            disabled={disabled}
            dir={textDirection(reply) ?? "auto"}
            aria-label={gt`Your answer`}
            placeholder={gt`Type an answer`}
            onChange={(event) => setReply(event.currentTarget.value)}
          />
          <Button type="submit" disabled={disabled || reply.trim().length === 0}>
            <T context="button, sends the typed answer">Send</T>
          </Button>
        </form>
      )}
      {error !== null ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
