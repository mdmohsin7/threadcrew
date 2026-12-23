import { Link, useLocation } from "@tanstack/react-router";
import { T } from "gt-react";
import { SquareKanbanIcon } from "lucide-react";

import { useTeamBoards } from "../teamBoard/useTeamBoards";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";

export function SidebarBoardLink() {
  const boards = useTeamBoards();
  const isActive = useLocation({ select: (location) => location.pathname === "/board" });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  if (boards.length === 0) return null;
  return (
    <SidebarMenuButton
      isActive={isActive}
      render={
        <Link
          to="/board"
          onClick={() => {
            if (isMobile) setOpenMobile(false);
          }}
        />
      }
    >
      <SquareKanbanIcon />
      <span className="min-w-0 flex-1 truncate">
        <T context="page with the team's kanban board of planned work">Board</T>
      </span>
    </SidebarMenuButton>
  );
}
