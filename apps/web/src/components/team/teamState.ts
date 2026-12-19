import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
export const canManageTeamAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.serverConfigsAtom).get(environmentId)?.environment.capabilities
        .teamSharing === true && get(serverEnvironment.teamAdmin.permissionAtom(environmentId)),
  ).pipe(Atom.withLabel(`team:available:${environmentId}`)),
);
