import { createFileRoute } from "@tanstack/react-router";

import { SettingsPageContainer } from "../components/settings/settingsLayout";
import { TeamSettings } from "../components/team/TeamDashboard";

export const Route = createFileRoute("/_chat/settings/team")({
  component: () => (
    <SettingsPageContainer>
      <TeamSettings />
    </SettingsPageContainer>
  ),
});
