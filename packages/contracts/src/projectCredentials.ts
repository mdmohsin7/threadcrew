import * as Schema from "effect/Schema";

import { ProjectId } from "./baseSchemas.ts";

export const CREDENTIAL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/u;
export const CREDENTIAL_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,126}$/u;

const CredentialName = Schema.String.check(Schema.isPattern(CREDENTIAL_NAME_PATTERN));
const CredentialKey = Schema.String.check(Schema.isPattern(CREDENTIAL_KEY_PATTERN));

export const ProjectCredential = Schema.Struct({
  name: Schema.String,
  /** The variables saved under the name. Their values never leave the server. */
  keys: Schema.Array(Schema.String),
  /** Keys agents are not given, because they would change the agent itself. */
  withheld: Schema.Array(Schema.String),
});
export type ProjectCredential = typeof ProjectCredential.Type;

export const ProjectCredentialsSnapshot = Schema.Struct({
  /** False when this server has no credentials repository. */
  available: Schema.Boolean,
  credentials: Schema.Array(ProjectCredential),
  /** What agents in the project get. It can name a credential that is no longer saved. */
  selected: Schema.Array(Schema.String),
});
export type ProjectCredentialsSnapshot = typeof ProjectCredentialsSnapshot.Type;

export const ProjectCredentialsListInput = Schema.Struct({ projectId: ProjectId });

export const ProjectCredentialsCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("select"),
    projectId: ProjectId,
    name: CredentialName,
    selected: Schema.Boolean,
  }),
  /** Adds the values, replacing those already saved under the same keys. */
  Schema.Struct({
    type: Schema.Literal("save"),
    name: CredentialName,
    values: Schema.Record(
      CredentialKey,
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
    ),
  }),
  Schema.Struct({ type: Schema.Literal("unset"), name: CredentialName, key: CredentialKey }),
  Schema.Struct({ type: Schema.Literal("remove"), name: CredentialName }),
  /** Asks AWS which account the credential signs in to. */
  Schema.Struct({ type: Schema.Literal("check-aws"), name: CredentialName }),
]);
export type ProjectCredentialsCommand = typeof ProjectCredentialsCommand.Type;

export const ProjectCredentialsResult = Schema.Struct({
  awsAccount: Schema.optionalKey(Schema.String),
});
export type ProjectCredentialsResult = typeof ProjectCredentialsResult.Type;

export class ProjectCredentialsError extends Schema.TaggedError<ProjectCredentialsError>()(
  "ProjectCredentialsError",
  {
    reason: Schema.Literals([
      "missing",
      "locked",
      "conflict",
      "save-failed",
      "check-failed",
      "storage",
    ]),
    credential: Schema.optionalKey(Schema.String),
    /** The variable two of the project's credentials both set. */
    key: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    const name = this.credential === undefined ? "" : ` "${this.credential}"`;
    switch (this.reason) {
      case "missing":
        return `This project uses the credentials${name}, but they are no longer saved. Turn them off or save them again under Settings, Projects, Credentials.`;
      case "locked":
        return `This server could not open the credentials${name}. Its key may not have access to them.`;
      case "conflict":
        return `Two of this project's credentials both set ${this.key}. Turn one of them off under Settings, Projects, Credentials.`;
      case "save-failed":
        return `The credentials${name} could not be changed.`;
      case "check-failed":
        return `AWS did not accept the credentials${name}.`;
      case "storage":
        return "This project's credentials could not be read.";
    }
  }
}
