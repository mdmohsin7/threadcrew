import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectAreas, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { useAtomCommand } from "./use-atom-command";

interface ProjectMember {
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
}

// Servers outside a team may not store areas, so only team servers offer them.
const areasByEnvironmentAtom = Atom.make(
  (get): ReadonlyMap<EnvironmentId, ProjectAreas> =>
    new Map(
      [...get(environmentPresentations.serverConfigsAtom)].flatMap(([environmentId, config]) =>
        config.environment.capabilities.teamWorkspace === undefined
          ? []
          : [[environmentId, config.settings.projectAreas] as const],
      ),
    ),
).pipe(Atom.withLabel("project-areas-by-environment"));

/** Areas match by name across team servers, so one area can hold projects from several. */
export function useProjectAreas() {
  const byEnvironment = useAtomValue(areasByEnvironmentAtom);
  const save = useAtomCommand(serverEnvironment.updateSettings, "project areas update");
  const saveAreas = (environmentId: EnvironmentId, projectAreas: ProjectAreas) =>
    save({ environmentId, input: { patch: { projectAreas } } });
  const areaByProject = new Map(
    [...byEnvironment].flatMap(([environmentId, areas]) =>
      areas.flatMap((area) =>
        area.projectIds.map((projectId) => [`${environmentId}:${projectId}`, area.name] as const),
      ),
    ),
  );
  return {
    byEnvironment,
    names: [...new Set([...byEnvironment.values()].flat().map((area) => area.name))],
    areaOf: (members: ReadonlyArray<ProjectMember>) =>
      members
        .map((member) => areaByProject.get(`${member.environmentId}:${member.id}`))
        .find((area) => area !== undefined) ?? null,
    saveAreas,
    moveToArea: async (members: ReadonlyArray<ProjectMember>, name: string | null) => {
      // Adding a project can take a while, so start from the areas as they are now.
      for (const [environmentId, areas] of appAtomRegistry.get(areasByEnvironmentAtom)) {
        const ids = members.flatMap((member) =>
          member.environmentId === environmentId ? [member.id] : [],
        );
        if (ids.length === 0) continue;
        const known =
          name === null || areas.some((area) => area.name === name)
            ? areas
            : [...areas, { name, projectIds: [] }];
        await saveAreas(
          environmentId,
          known.map((area) => ({
            name: area.name,
            projectIds: [
              ...area.projectIds.filter((id) => !ids.includes(id)),
              ...(area.name === name ? ids : []),
            ],
          })),
        );
      }
    },
  };
}
