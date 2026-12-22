import { redirect } from "@tanstack/react-router";

import { resolveSignInPath } from "./environments/primary";

export async function signInRedirect(gate: {
  readonly status: string;
  readonly errorMessage?: string;
}) {
  return redirect({ to: await resolveSignInPath(gate.errorMessage), replace: true });
}
