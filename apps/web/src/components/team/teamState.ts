import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { shallow } from "zustand/shallow";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
export const canManageTeamAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.serverConfigsAtom).get(environmentId)?.environment.capabilities
        .teamSharing === true && get(serverEnvironment.teamAdmin.permissionAtom(environmentId)),
  ).pipe(Atom.withLabel(`team:available:${environmentId}`)),
);

export const teamEnvironmentIdsAtom = Atom.make((get) => {
  const next = [...get(environmentPresentations.serverConfigsAtom).keys()].filter((id) =>
    get(canManageTeamAtom(id)),
  );
  const previous = Option.getOrNull(get.self<ReadonlyArray<EnvironmentId>>());
  return previous !== null && shallow(previous, next) ? previous : next;
}).pipe(Atom.withLabel("team:environments"));
