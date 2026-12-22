import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { resolveThreadNeed, type ThreadNeed } from "@t3tools/client-runtime/state/thread-status";
import type { RuntimeRequestId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { useDelegatedUnderParent, useQuietThreadShells } from "~/state/entities";
import { useWorkspaces } from "~/state/workspaces";
import { useUiStateStore } from "~/uiStateStore";
import { useSnoozeWakeClock } from "../Sidebar.logic";

export interface ThreadNeedingYou {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly need: ThreadNeed;
  readonly requestId: RuntimeRequestId | null;
  readonly since: string;
}

/** Threads in the open workspace that wait on a person, longest wait first. */
export function useThreadsNeedingYou(): ReadonlyArray<ThreadNeedingYou> {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const hiddenEnvironmentIds = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  const { excludedEnvironmentIds } = useWorkspaces();
  const now = new Date(useSnoozeWakeClock(threads)).toISOString();
  return filterVisibleThreadListThreads(threads, { delegatedUnderParent })
    .flatMap((thread) => {
      const need = resolveThreadNeed(thread);
      if (
        need === null ||
        thread.settledOverride === "settled" ||
        excludedEnvironmentIds.has(thread.environmentId) ||
        hiddenEnvironmentIds.includes(thread.environmentId) ||
        effectiveSnoozed(thread, { now })
      ) {
        return [];
      }
      const request = thread.source.pendingRuntimeRequest;
      const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      return [
        {
          key: `${threadKey}:${request?.id ?? need}`,
          thread,
          need,
          requestId: request?.id ?? null,
          since:
            request == null
              ? (resolveThreadActivityTimestamp(thread) ?? "")
              : DateTime.formatIso(request.createdAt),
        },
      ];
    })
    .toSorted((left, right) => left.since.localeCompare(right.since));
}
