import { Link, useLocation } from "@tanstack/react-router";
import { T } from "gt-react";
import { InboxIcon } from "lucide-react";

import { useThreadsNeedingYou } from "../needsYou/useThreadsNeedingYou";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";

export function SidebarNeedsYouLink() {
  const count = useThreadsNeedingYou().length;
  const isActive = useLocation({ select: (location) => location.pathname === "/needs-you" });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return (
    <SidebarMenuButton
      isActive={isActive}
      render={
        <Link
          to="/needs-you"
          onClick={() => {
            if (isMobile) setOpenMobile(false);
          }}
        />
      }
    >
      <InboxIcon />
      <span className="min-w-0 flex-1 truncate">
        <T>Needs you</T>
      </span>
      {count > 0 ? (
        <span className="font-semibold text-sidebar-foreground tabular-nums">{count}</span>
      ) : null}
    </SidebarMenuButton>
  );
}
