import { createThreadDialog } from "../chat/threadOverlayRetention";

export const teamShareDialog = createThreadDialog("team:dialog-thread");
export const openTeamShareDialog = teamShareDialog.open;
