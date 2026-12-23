import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentPresentations } from "~/state/presentation";
import { useWorkspaces } from "~/state/workspaces";

const teamBoardsAtom = Atom.make(
  (get): ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly team: string }> =>
    [...get(environmentPresentations.serverConfigsAtom)].flatMap(([environmentId, config]) => {
      const { teamBoard, teamWorkspace } = config.environment.capabilities;
      return teamBoard === true && teamWorkspace !== undefined
        ? [{ environmentId, team: teamWorkspace }]
        : [];
    }),
).pipe(Atom.withLabel("team-boards"));

/** The teams in the workspace being shown that follow a board. */
export function useTeamBoards() {
  const { excludedEnvironmentIds } = useWorkspaces();
  return useAtomValue(teamBoardsAtom).filter(
    ({ environmentId }) => !excludedEnvironmentIds.has(environmentId),
  );
}
