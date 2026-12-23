import { createFileRoute } from "@tanstack/react-router";

import { TeamBoardPage } from "../components/teamBoard/TeamBoardPage";

export const Route = createFileRoute("/_chat/board")({
  component: TeamBoardPage,
});
