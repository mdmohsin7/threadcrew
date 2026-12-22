import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, FeedbackInboxSnapshot } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { useWorkspaces } from "~/state/workspaces";

interface TeamInbox {
  readonly environmentId: EnvironmentId;
  readonly team: string;
  /** Null until the first list arrives, and when it cannot be read. */
  readonly snapshot: FeedbackInboxSnapshot | null;
  readonly failed: boolean;
}

const feedbackInboxesAtom = Atom.make((get): ReadonlyArray<TeamInbox> =>
  [...get(environmentPresentations.serverConfigsAtom)].flatMap(([environmentId, config]) => {
    const team = config.environment.capabilities.teamWorkspace;
    if (team === undefined) return [];
    const result = get(serverEnvironment.feedbackInboxLive({ environmentId, input: {} }));
    return [
      {
        environmentId,
        team,
        snapshot: AsyncResult.getOrElse(result, () => null),
        failed: result._tag === "Failure",
      },
    ];
  }),
).pipe(Atom.withLabel("feedback-inboxes"));

/** The feedback of each team in the workspace being shown. */
export function useFeedbackInboxes(): ReadonlyArray<TeamInbox> {
  const { excludedEnvironmentIds } = useWorkspaces();
  return useAtomValue(feedbackInboxesAtom).filter(
    (inbox) => !excludedEnvironmentIds.has(inbox.environmentId),
  );
}
