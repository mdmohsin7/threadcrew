import {
  AuthOrchestrationOperateScope,
  CREDENTIAL_KEY_PATTERN,
  CREDENTIAL_NAME_PATTERN,
  type ProjectCredential,
  type ProjectCredentialsCommand,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { SecretInput } from "./SecretInput";
import { SettingsRow, SettingsSection } from "./settingsLayout";

const AWS_KEYS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION"] as const;
const REGION_KEY = "AWS_REGION";
const EXAMPLE_KEY = "DATABASE_URL";
const isAws = (credential: ProjectCredential) =>
  credential.keys.includes("AWS_ACCESS_KEY_ID") &&
  credential.keys.includes("AWS_SECRET_ACCESS_KEY");

/** Credentials live on one machine, so each checkout's machine has its own list. */
export function ProjectCredentialsSettings({
  members,
}: {
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  return members
    .filter((member) => !member.isScratch)
    .map((member) => (
      <CheckoutCredentials
        key={member.physicalProjectKey}
        member={member}
        showsMachine={members.length > 1}
      />
    ));
}

type AwsCheck = { readonly account: string } | "checking" | "refused";

function CheckoutCredentials({
  member,
  showsMachine,
}: {
  readonly member: SidebarProjectGroupMember;
  readonly showsMachine: boolean;
}) {
  const gt = useGT();
  const { environmentId, id: projectId } = member;
  const query = useEnvironmentQuery(
    serverEnvironment.projectCredentials({ environmentId, input: { projectId } }),
  );
  const canEdit = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const update = useAtomCommand(serverEnvironment.updateProjectCredentials, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The name being edited, or "" for a new one.
  const [editing, setEditing] = useState<string | null>(null);
  const [checks, setChecks] = useState<Readonly<Record<string, AwsCheck>>>({});
  if (query.data === null || !query.data.available) return null;
  const { credentials, selected } = query.data;

  const send = async (input: ProjectCredentialsCommand) => {
    setBusy(true);
    setFailed(false);
    const result = await update({ environmentId, input });
    setBusy(false);
    setFailed(result._tag === "Failure");
    query.refresh();
    return result._tag === "Success";
  };
  const checkAws = async (name: string) => {
    const report = (check: AwsCheck) => setChecks((current) => ({ ...current, [name]: check }));
    report("checking");
    const result = await update({ environmentId, input: { type: "check-aws", name } });
    const account = result._tag === "Success" ? result.value.awsAccount : undefined;
    report(account === undefined ? "refused" : { account });
  };
  const save = async (name: string, values: Readonly<Record<string, string>>) => {
    if (!(await send({ type: "save", name, values }))) return;
    if (editing === "") await send({ type: "select", projectId, name, selected: true });
    setEditing(null);
    if (AWS_KEYS.some((key) => key in values)) void checkAws(name);
  };

  const chosen = credentials.filter(({ name }) => selected.includes(name));
  const conflict = chosen
    .flatMap(({ keys, withheld }) => keys.filter((key) => !withheld.includes(key)))
    .find((key, index, all) => all.indexOf(key) !== index);
  const lost = selected.filter((name) => credentials.every((saved) => saved.name !== name));
  const machine = member.environmentLabel ?? gt`this machine`;
  const edited = credentials.find(({ name }) => name === editing);

  return (
    <SettingsSection
      id="project-credentials"
      title={showsMachine ? gt`Credentials on ${{ machine }}` : gt`Credentials`}
      description={gt`Agents in this project can use what you turn on, from their next message.`}
      headerAction={
        <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing("")}>
          <PlusIcon />
          <T>Add</T>
        </Button>
      }
    >
      {failed && editing === null ? (
        <Problem>
          <T>That did not work. Try again.</T>
        </Problem>
      ) : null}
      {conflict === undefined ? null : (
        <Problem>
          <T>
            Two of these set <Var name="key">{conflict}</Var>. Turn one off, or agents cannot start.
          </T>
        </Problem>
      )}
      {credentials.length === 0 && lost.length === 0 ? (
        <SettingsRow
          title={gt`Nothing saved yet`}
          description={gt`Add an AWS login, or any key or password this project needs.`}
        />
      ) : null}
      {lost.map((name) => (
        <SettingsRow
          key={name}
          title={name}
          description={gt`No longer saved. Turn it off, or agents cannot start.`}
          control={
            <Switch
              checked
              aria-label={gt`Use ${{ name }} in this project`}
              disabled={busy || !canEdit}
              onCheckedChange={() =>
                void send({ type: "select", projectId, name, selected: false })
              }
            />
          }
        />
      ))}
      {credentials.map((credential) => (
        <SettingsRow
          key={credential.name}
          title={credential.name}
          description={
            <CredentialDetails credential={credential} check={checks[credential.name]} />
          }
          control={
            <div className="flex items-center gap-2">
              {isAws(credential) ? (
                <Button
                  size="sm"
                  variant="ghost-muted"
                  disabled={!canEdit || checks[credential.name] === "checking"}
                  onClick={() => void checkAws(credential.name)}
                >
                  <T>Check</T>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost-muted"
                disabled={!canEdit}
                onClick={() => setEditing(credential.name)}
              >
                <T>Edit</T>
              </Button>
              <Switch
                checked={selected.includes(credential.name)}
                aria-label={gt`Use ${{ name: credential.name }} in this project`}
                disabled={busy || !canEdit}
                onCheckedChange={(on) =>
                  void send({ type: "select", projectId, name: credential.name, selected: on })
                }
              />
            </div>
          }
        />
      ))}
      {editing === null || (editing !== "" && edited === undefined) ? null : (
        <CredentialDialog
          key={editing}
          credential={edited}
          taken={credentials.map(({ name }) => name)}
          busy={busy}
          failed={failed}
          onSave={(name, values) => void save(name, values)}
          onUnset={(key) => send({ type: "unset", name: editing, key })}
          onRemove={() => {
            void send({ type: "remove", name: editing }).then((removed) =>
              removed ? setEditing(null) : undefined,
            );
          }}
          onClose={() => {
            setFailed(false);
            setEditing(null);
          }}
        />
      )}
    </SettingsSection>
  );
}

function Problem({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="px-4 py-3 text-sm text-destructive">
      {children}
    </p>
  );
}

function CredentialDetails({
  credential,
  check,
}: {
  readonly credential: ProjectCredential;
  readonly check: AwsCheck | undefined;
}) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="break-words">{credential.keys.join(", ")}</span>
      {check === undefined ? null : check === "checking" ? (
        <T>Checking with AWS…</T>
      ) : check === "refused" ? (
        <span role="alert" className="text-destructive">
          <T>AWS did not accept this login.</T>
        </span>
      ) : (
        <span role="status" className="text-foreground">
          <T>
            Signs in to AWS account <Var name="account">{check.account}</Var>
          </T>
        </span>
      )}
      {credential.withheld.length === 0 ? null : (
        <T>
          Not given to agents, because it would change the agent itself:{" "}
          <Var name="keys">{credential.withheld.join(", ")}</Var>
        </T>
      )}
    </span>
  );
}

type ValueRow = {
  readonly id: number;
  readonly key: string;
  readonly value: string;
  /** Already saved, so an empty value leaves it as it is. */
  readonly saved: boolean;
};

const withEntries = (
  rows: ReadonlyArray<ValueRow>,
  entries: ReadonlyArray<readonly [key: string, value: string]>,
) => {
  const kept = rows.filter(({ key, value }) => key !== "" || value !== "");
  const merged = kept.map((row) => {
    const entry = entries.findLast(([key]) => key === row.key.trim());
    return entry === undefined ? row : { ...row, value: entry[1] };
  });
  const nextId = Math.max(0, ...rows.map(({ id }) => id)) + 1;
  const added = [...new Map(entries)].filter(([key]) =>
    kept.every((row) => row.key.trim() !== key),
  );
  return [
    ...merged,
    ...added.map(([key, value], index) => ({ id: nextId + index, key, value, saved: false })),
  ];
};

const ENV_ENTRY =
  /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*("(?:\\.|[^"\\])*"|'[^']*'|[^\r\n]*)/gmu;

/** Reads the lines of a .env file or a shell's export commands. */
const parseEnv = (text: string) =>
  [...text.matchAll(ENV_ENTRY)].map(([, key = "", raw = ""]) => {
    const quoted = /^(["'])([\s\S]*)\1$/u.exec(raw.trim());
    const value =
      quoted === null
        ? raw.replace(/(?:^|\s)#.*$/u, "").trim()
        : quoted[1] === "'"
          ? quoted[2]!
          : quoted[2]!.replace(/\\(["\\$n])/gu, (_, char: string) => (char === "n" ? "\n" : char));
    return [key, value] as const;
  });

function CredentialDialog({
  credential,
  taken,
  busy,
  failed,
  onSave,
  onUnset,
  onRemove,
  onClose,
}: {
  readonly credential: ProjectCredential | undefined;
  readonly taken: ReadonlyArray<string>;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly onSave: (name: string, values: Readonly<Record<string, string>>) => void;
  readonly onUnset: (key: string) => Promise<boolean>;
  readonly onRemove: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [newName, setNewName] = useState("");
  const [rows, setRows] = useState<ReadonlyArray<ValueRow>>(
    credential === undefined
      ? [{ id: 0, key: "", value: "", saved: false }]
      : credential.keys.map((key, id) => ({ id, key, value: "", saved: true })),
  );
  const [confirming, setConfirming] = useState(false);
  const adding = credential === undefined;
  const name = credential?.name ?? newName.trim();
  const filled = rows
    .map((row) => ({ ...row, key: row.key.trim(), value: row.value.trim() }))
    .filter(({ key, value, saved }) => value !== "" || (key !== "" && !saved));
  const savedCount = rows.filter(({ saved }) => saved).length;
  const nameProblem =
    !adding || name === ""
      ? null
      : !CREDENTIAL_NAME_PATTERN.test(name)
        ? gt`Use letters, numbers, - and _ only.`
        : taken.includes(name)
          ? gt`That name is taken. Edit it instead.`
          : null;
  const repeated = filled.find((row) =>
    rows.some((other) => other.id !== row.id && other.key.trim() === row.key),
  )?.key;
  const badKey = filled.some(({ key }) => key !== "" && !CREDENTIAL_KEY_PATTERN.test(key));
  const rowProblem = badKey
    ? gt`Use letters, numbers and _ only, such as DATABASE_URL.`
    : repeated
      ? gt`${{ key: repeated }} is here twice.`
      : null;
  const ready =
    !busy &&
    name !== "" &&
    nameProblem === null &&
    rowProblem === null &&
    filled.length > 0 &&
    filled.every(({ key, value }) => key !== "" && value !== "");
  const change = (id: number, patch: Partial<Pick<ValueRow, "key" | "value">>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const removeRow = async (row: ValueRow) => {
    if (row.saved && !(await onUnset(row.key))) return;
    setRows((current) => current.filter(({ id }) => id !== row.id));
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) onSave(name, Object.fromEntries(filled.map((row) => [row.key, row.value])));
          }}
        >
          <DialogHeader>
            <DialogTitle>{adding ? gt`Add credentials` : gt`Edit ${{ name }}`}</DialogTitle>
            <DialogDescription>
              {adding ? (
                <T>Stored encrypted. Every project on this server can turn them on.</T>
              ) : (
                <T>Changes reach every project that uses these credentials.</T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {adding ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="credential-name">
                    <T>Name</T>
                  </Label>
                  <Input
                    id="credential-name"
                    value={newName}
                    placeholder="client-a"
                    aria-invalid={nameProblem !== null}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                  {nameProblem === null ? null : (
                    <p className="text-xs text-destructive">{nameProblem}</p>
                  )}
                </div>
              ) : null}
              <div className="flex flex-col gap-3 sm:gap-2">
                <p className="text-xs text-muted-foreground">
                  <T>Paste a .env file into a variable to fill in all of its lines.</T>
                </p>
                {rows.map((row) => {
                  const label = row.key.trim() || gt`new variable`;
                  const ValueInput =
                    row.key.trim() === REGION_KEY && !row.saved ? Input : SecretInput;
                  return (
                    <div key={row.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                      <div className="basis-full sm:flex-1 sm:basis-0">
                        <Input
                          aria-label={gt`Variable`}
                          value={row.key}
                          readOnly={row.saved}
                          placeholder={EXAMPLE_KEY}
                          spellCheck={false}
                          autoCapitalize="off"
                          onChange={(event) => change(row.id, { key: event.target.value })}
                          onPaste={(event) => {
                            const entries = parseEnv(event.clipboardData.getData("text"));
                            if (entries.length === 0) return;
                            event.preventDefault();
                            setRows((current) => withEntries(current, entries));
                          }}
                        />
                      </div>
                      <div className="min-w-0 flex-1 sm:basis-0">
                        <ValueInput
                          aria-label={gt`Value of ${{ key: label }}`}
                          {...(row.saved ? { configured: true } : {})}
                          placeholder={row.key.trim() === REGION_KEY ? "ap-south-1" : gt`Value`}
                          value={row.value}
                          onChange={(event) => change(row.id, { value: event.target.value })}
                        />
                      </div>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={gt`Remove ${{ key: label }}`}
                        disabled={busy || (row.saved ? savedCount === 1 : rows.length === 1)}
                        onClick={() => void removeRow(row)}
                      >
                        <XIcon />
                      </Button>
                    </div>
                  );
                })}
                {rowProblem === null ? null : (
                  <p className="text-xs text-destructive">{rowProblem}</p>
                )}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setRows((current) => [
                        ...current,
                        {
                          id: Math.max(0, ...current.map(({ id }) => id)) + 1,
                          key: "",
                          value: "",
                          saved: false,
                        },
                      ])
                    }
                  >
                    <PlusIcon />
                    <T>Add another</T>
                  </Button>
                  {AWS_KEYS.every((key) => rows.some((row) => row.key.trim() === key)) ? null : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost-muted"
                      onClick={() =>
                        setRows((current) =>
                          withEntries(
                            current,
                            AWS_KEYS.filter((key) =>
                              current.every((row) => row.key.trim() !== key),
                            ).map((key) => [key, ""]),
                          ),
                        )
                      }
                    >
                      <T>Fill in AWS names</T>
                    </Button>
                  )}
                </div>
              </div>
              {failed ? (
                <p role="alert" className="text-sm text-destructive">
                  <T>That did not work. Try again.</T>
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            {adding ? null : (
              <Button
                type="button"
                className="sm:me-auto"
                variant={confirming ? "destructive" : "ghost-destructive"}
                disabled={busy}
                onClick={() => (confirming ? onRemove() : setConfirming(true))}
              >
                {confirming ? <T>Remove for every project</T> : <T>Remove</T>}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!ready}>
              {busy ? <T>Saving…</T> : <T>Save</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
