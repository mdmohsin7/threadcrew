import type { OrchestrationV2Command, TeamAction } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";

/** A signed-in member gets the same one-time link the owner could create in Sharing & access. */
export const pairMember = Effect.fn("TeamAccess.pairMember")(function* (member: {
  readonly memberId: string;
  readonly name: string;
}) {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const { credential } = yield* auth.createPairingLink({
    subject: EnvironmentAuth.teamMemberSubject(member.memberId),
    label: member.name,
    ttl: Duration.minutes(5),
  });
  return { pairing: credential };
});

/** Unspent links go first, so none can become a session after the sessions are listed. */
export const revokeMember = Effect.fn("TeamAccess.revokeMember")(function* (memberId: string) {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const subject = EnvironmentAuth.teamMemberSubject(memberId);
  for (const link of yield* auth.listPairingLinks())
    if (link.subject === subject) yield* auth.revokePairingLink(link.id);
  for (const session of yield* auth.listSessions())
    if (session.subject === subject) yield* auth.revokeSession(session.sessionId);
});

/** The commands worth a line in the team log. Reading, sorting and settings are not. */
export function teamAction(command: OrchestrationV2Command): TeamAction | undefined {
  switch (command.type) {
    case "message.dispatch":
      return command.sourcePlanRef ? "plan-approved" : "prompted";
    case "runtime-request.respond":
      if (command.decision === undefined) return "answered";
      return command.decision === "decline" || command.decision === "cancel"
        ? "declined"
        : "approved";
    case "run.interrupt":
    case "thread.stop":
      return "stopped";
    case "checkpoint.rollback":
      return "reverted";
    case "thread.archive":
      return "archived";
    case "thread.delete":
      return "deleted";
    default:
      return undefined;
  }
}
