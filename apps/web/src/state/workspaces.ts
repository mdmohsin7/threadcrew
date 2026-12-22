import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";

import { useComposerDraftStore } from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useUiStateStore } from "../uiStateStore";
import { environmentPresentations } from "./presentation";

/** Every other workspace is keyed by its team's name, which is never empty. */
export const PERSONAL_WORKSPACE = "";

const workspaceByEnvironmentAtom = Atom.make(
  (get): ReadonlyMap<EnvironmentId, string> =>
    new Map(
      [...get(environmentPresentations.serverConfigsAtom)].map(([environmentId, config]) => [
        environmentId,
        config.environment.capabilities.teamWorkspace ?? PERSONAL_WORKSPACE,
      ]),
    ),
).pipe(Atom.withLabel("workspace-by-environment"));

/** A saved workspace whose machines are gone reads as every workspace, so nothing stays hidden. */
export function resolveWorkspaces(
  workspaceByEnvironment: ReadonlyMap<EnvironmentId, string>,
  saved: string | null,
) {
  const workspaces = [...new Set(workspaceByEnvironment.values())].sort();
  const selected =
    workspaces.length > 1 && saved !== null && workspaces.includes(saved) ? saved : null;
  return {
    workspaces: workspaces.length > 1 ? workspaces : [],
    selected,
    excludedEnvironmentIds: new Set(
      selected === null
        ? []
        : [...workspaceByEnvironment].flatMap(([environmentId, workspace]) =>
            workspace === selected ? [] : [environmentId],
          ),
    ),
  };
}

export function useWorkspaces() {
  const workspaceByEnvironment = useAtomValue(workspaceByEnvironmentAtom);
  const saved = useUiStateStore((store) => store.sidebarWorkspace);
  return resolveWorkspaces(workspaceByEnvironment, saved);
}

export function readWorkspaces() {
  return resolveWorkspaces(
    appAtomRegistry.get(workspaceByEnvironmentAtom),
    useUiStateStore.getState().sidebarWorkspace,
  );
}

/**
 * Selected threads and the project filter belong to the workspace being left. So does an open
 * new-thread draft: its prompt would run on a machine the user no longer sees. A draft with
 * content stays in its own workspace.
 */
export function selectWorkspace(router: AnyRouter, workspace: string | null) {
  useThreadSelectionStore.getState().clearSelection();
  useUiStateStore.setState({ sidebarWorkspace: workspace, sidebarProjectScopeKeys: [] });
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  if (target?.kind !== "draft") return;
  const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
  if (
    draft &&
    draft.promotedTo == null &&
    readWorkspaces().excludedEnvironmentIds.has(draft.environmentId)
  ) {
    void router.navigate({ to: "/" });
  }
}
