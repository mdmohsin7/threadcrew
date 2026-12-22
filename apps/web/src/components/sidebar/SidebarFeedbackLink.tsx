import { Link, useLocation } from "@tanstack/react-router";
import { T } from "gt-react";
import { MegaphoneIcon } from "lucide-react";

import { useFeedbackInboxes } from "../feedbackInbox/useFeedbackInboxes";
import { SidebarMenuButton, useSidebarMobile } from "../ui/sidebar";

/** Only a team server collects feedback, so nobody else sees the page. */
export function SidebarFeedbackLink() {
  const inboxes = useFeedbackInboxes();
  const isActive = useLocation({ select: (location) => location.pathname === "/feedback" });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  if (inboxes.length === 0) return null;
  const count = inboxes
    .flatMap((inbox) => inbox.snapshot?.items ?? [])
    .filter((item) => item.status === "open").length;
  return (
    <SidebarMenuButton
      isActive={isActive}
      render={
        <Link
          to="/feedback"
          onClick={() => {
            if (isMobile) setOpenMobile(false);
          }}
        />
      }
    >
      <MegaphoneIcon />
      <span className="min-w-0 flex-1 truncate">
        <T context="page listing feedback customers sent">Feedback</T>
      </span>
      {count > 0 ? (
        <span className="font-semibold text-sidebar-foreground tabular-nums">
          {count >= 100 ? "99+" : count}
        </span>
      ) : null}
    </SidebarMenuButton>
  );
}
