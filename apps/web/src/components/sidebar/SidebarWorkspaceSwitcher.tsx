import { useGT } from "gt-react";
import { ChevronsUpDownIcon, LayersIcon, UserIcon, UsersIcon } from "lucide-react";

import { PERSONAL_WORKSPACE, useWorkspaces } from "~/state/workspaces";
import { textDirection } from "~/textDirection";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarMenuButton } from "../ui/sidebar";

export function SidebarWorkspaceSwitcher(props: {
  readonly onSelect: (workspace: string | null) => void;
}) {
  const gt = useGT();
  const { workspaces, selected } = useWorkspaces();
  if (workspaces.length === 0) return null;

  const rowFor = (workspace: string | null) => {
    const Icon =
      workspace === null ? LayersIcon : workspace === PERSONAL_WORKSPACE ? UserIcon : UsersIcon;
    const label =
      workspace === null
        ? gt`All workspaces`
        : workspace === PERSONAL_WORKSPACE
          ? gt({ context: "workspace name" })`Personal`
          : workspace;
    return (
      <>
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left" dir={textDirection(label)}>
          {label}
        </span>
      </>
    );
  };

  return (
    <Menu>
      <MenuTrigger render={<SidebarMenuButton aria-label={gt`Switch workspace`} />}>
        {rowFor(selected)}
        <ChevronsUpDownIcon aria-hidden className="size-3.5 shrink-0" />
      </MenuTrigger>
      <MenuPopup align="start" className="w-(--anchor-width)">
        <MenuRadioGroup value={selected} onValueChange={props.onSelect}>
          {[null, ...workspaces].map((workspace) => (
            <MenuRadioItem key={workspace} value={workspace} closeOnClick>
              <span className="flex items-center gap-2">
                {rowFor(workspace)}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
