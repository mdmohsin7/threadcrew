import { createFileRoute } from "@tanstack/react-router";

import { FeedbackInboxPage } from "../components/feedbackInbox/FeedbackInboxPage";

export const Route = createFileRoute("/_chat/feedback")({
  component: FeedbackInboxPage,
});
