import {
  isWebhookRawNumber,
  type WebhookRequest,
  webhookExpressionResolver,
} from "../scheduledTasks/webhookTemplate.ts";
import { htmlToText } from "./htmlText.ts";

interface IncomingFeedback {
  /** The sender's own id for it, so a repeated delivery is stored once. */
  readonly externalId: string | null;
  readonly sender: string;
  readonly subject: string;
  readonly text: string;
}

const fieldReader = (request: WebhookRequest) => {
  const resolve = webhookExpressionResolver(request);
  return (...names: ReadonlyArray<string>): string => {
    for (const name of names) {
      const value = resolve(`body.${name}`);
      const text = isWebhookRawNumber(value)
        ? value.rawJSON
        : typeof value === "string" || typeof value === "number"
          ? String(value).trim()
          : "";
      if (text !== "") return text;
    }
    return "";
  };
};

/** Null when the request carries no feedback, such as a service checking that the link works. */
export function readFeedback(request: WebhookRequest): IncomingFeedback | null {
  const field = fieldReader(request);
  const html = field("html");
  const subject = field("subject", "title");
  const text =
    field("text", "message", "feedback", "description", "content", "body", "comment") ||
    (html === "" ? "" : htmlToText(html)) ||
    // Whatever shape the sender uses, sorting can still read it.
    (subject === "" ? request.bodyText.trim() : "");
  if (subject === "" && (text === "" || text === "{}")) return null;
  return {
    externalId: field("id", "messageId", "event_id") || null,
    sender: field("email", "from", "sender", "user.email", "user.name", "user", "name"),
    subject,
    text,
  };
}
