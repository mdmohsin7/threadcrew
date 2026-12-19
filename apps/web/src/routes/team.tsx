import { createFileRoute } from "@tanstack/react-router";
import { TeamViewer } from "../components/team/TeamViewer";

export const Route = createFileRoute("/team")({
  component: TeamViewer,
});
