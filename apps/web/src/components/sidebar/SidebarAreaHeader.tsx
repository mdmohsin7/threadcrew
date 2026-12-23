import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ListFilterIcon, ListXIcon, PlusIcon } from "lucide-react";

import { textDirection } from "~/textDirection";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { HiddenThreadsDot } from "./SidebarProjectFolderHeader";

export function sidebarAreaRowId(name: string | null) {
  return `area:${name ?? ""}`;
}

/** An area's row above its project folders. A null name holds the projects without an area. */
export function SidebarAreaHeader(props: {
  readonly name: string | null;
  readonly collapsed: boolean;
  readonly hiddenThreads: readonly EnvironmentThreadShell[];
  readonly filtered: boolean;
  readonly onToggle: () => void;
  readonly onToggleFilter: (() => void) | undefined;
  readonly onAddProject: (() => void) | undefined;
  readonly onContextMenu: (position: { x: number; y: number }, source: ContextMenuSource) => void;
}) {
  const gt = useGT();
  const label = props.name ?? gt`Other projects`;
  const rowId = sidebarAreaRowId(props.name);
  const filterLabel = props.filtered ? gt`Show all projects` : gt`Show only ${{ area: label }}`;
  const addLabel = gt`New project in ${{ area: label }}`;
  return (
    <li
      data-sidebar-area=""
      className="group/area relative mt-4 list-none first:mt-0"
      onContextMenu={(event) => {
        event.preventDefault();
        props.onContextMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
      }}
    >
      <CollapsibleSectionHeader
        data-sidebar-row={rowId}
        expanded={!props.collapsed}
        onClick={props.onToggle}
        accessory={props.collapsed ? <HiddenThreadsDot threads={props.hiddenThreads} /> : undefined}
      >
        <span dir={textDirection(label)}>{label}</span>
      </CollapsibleSectionHeader>
      <span className="absolute inset-y-0 right-6 flex items-center bg-sidebar ps-1 opacity-0 focus-within:opacity-100 group-hover/area:opacity-100 pointer-coarse:opacity-100">
        {props.onToggleFilter ? (
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={filterLabel}
                onClick={props.onToggleFilter}
              />
            }
            label={filterLabel}
          >
            {props.filtered ? <ListXIcon aria-hidden /> : <ListFilterIcon aria-hidden />}
          </SharedTooltipTrigger>
        ) : null}
        {props.onAddProject ? (
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={addLabel}
                onClick={props.onAddProject}
              />
            }
            label={addLabel}
          >
            <PlusIcon aria-hidden />
          </SharedTooltipTrigger>
        ) : null}
      </span>
    </li>
  );
}
