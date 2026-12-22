import type {
  EnvironmentId,
  FeedbackInboxCommand,
  FeedbackSource,
  ProjectId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CopyIcon, WebhookIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useEnvironmentHttpBaseUrl } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { RelativeTimeLabel } from "../sidebar/SidebarThreadRow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { ProjectSelect } from "./ProjectSelect";

export function FeedbackSourcesDialog({
  environmentId,
  sources,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly sources: ReadonlyArray<FeedbackSource>;
  readonly onClose: () => void;
}) {
  const update = useAtomCommand(serverEnvironment.updateFeedbackInbox, { reportFailure: false });
  const baseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const [link, setLink] = useState<string | null>(null);
  const [adding, setAdding] = useState(sources.length === 0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async (input: FeedbackInboxCommand) => {
    setBusy(true);
    setFailed(false);
    const result = await update({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      setFailed(true);
      return;
    }
    const path = result.value.linkPath;
    if (path === undefined) return;
    setAdding(false);
    setLink(baseUrl === null ? path : new URL(path, baseUrl).href);
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Feedback sources</T>
          </DialogTitle>
          <DialogDescription>
            <T>Each source has its own link. Whatever is sent to it lands on this page.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-5 text-sm">
            {link === null ? null : <LinkCard url={link} onDone={() => setLink(null)} />}
            {failed ? (
              <p role="alert" className="text-destructive">
                <T>That did not work. Try again.</T>
              </p>
            ) : null}
            {sources.length > 0 ? (
              <ul className="flex flex-col divide-y divide-border">
                {sources.map((source) => (
                  <Source
                    key={source.id}
                    environmentId={environmentId}
                    source={source}
                    busy={busy}
                    send={(input) => void send(input)}
                  />
                ))}
              </ul>
            ) : null}
            {adding ? (
              <AddSource
                environmentId={environmentId}
                busy={busy}
                onCancel={sources.length === 0 ? null : () => setAdding(false)}
                onAdd={(input) => void send({ type: "add-source", ...input })}
              />
            ) : link === null ? (
              <div>
                <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <T>Add a source</T>
                </Button>
              </div>
            ) : null}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function LinkCard({ url, onDone }: { readonly url: string; readonly onDone: () => void }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-muted/40 p-3">
      <p>
        <T>Copy this link now. It is shown only once, and anyone who has it can send feedback.</T>
      </p>
      <div className="flex items-center gap-2">
        <Input
          readOnly
          aria-label={gt`Source link`}
          value={url}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button variant="outline" onClick={() => copyToClipboard(url, undefined)}>
          <CopyIcon />
          {isCopied ? gt`Copied` : gt`Copy`}
        </Button>
      </div>
      <p className="text-muted-foreground">
        <T>
          Send a POST request with JSON to it. The fields text, subject, from and id are understood,
          and anything else is read as it is.
        </T>
      </p>
      <div>
        <Button size="sm" onClick={onDone}>
          <T>Done</T>
        </Button>
      </div>
    </div>
  );
}

function Source({
  environmentId,
  source,
  busy,
  send,
}: {
  readonly environmentId: EnvironmentId;
  readonly source: FeedbackSource;
  readonly busy: boolean;
  readonly send: (input: FeedbackInboxCommand) => void;
}) {
  const [confirming, setConfirming] = useState<"renew-link" | "remove-source" | null>(null);
  const change = (next: Partial<Pick<FeedbackSource, "projectId" | "autoPickUp">>) =>
    send({
      type: "update-source",
      sourceId: source.id,
      name: source.name,
      projectId: source.projectId,
      autoPickUp: source.autoPickUp,
      ...next,
    });
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        <WebhookIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span dir="auto" className="min-w-0 flex-1 truncate font-medium">
          {source.name}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {source.lastReceivedAt === null ? (
            <T>Nothing received yet</T>
          ) : (
            <RelativeTimeLabel timestamp={source.lastReceivedAt} />
          )}
        </span>
      </div>
      <Settings
        environmentId={environmentId}
        projectId={source.projectId}
        autoPickUp={source.autoPickUp}
        disabled={busy}
        onProject={(projectId) => change({ projectId })}
        onAutoPickUp={(autoPickUp) => change({ autoPickUp })}
      />
      {confirming === null ? (
        <div className="flex gap-1">
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => setConfirming("renew-link")}
          >
            <T>New link</T>
          </Button>
          <Button
            size="sm"
            variant="ghost-destructive"
            disabled={busy}
            onClick={() => setConfirming("remove-source")}
          >
            <T context="button, removes a feedback source">Remove</T>
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="me-auto text-muted-foreground">
            {confirming === "renew-link" ? (
              <T>The current link stops working.</T>
            ) : (
              <T>Its link stops working. Feedback already received stays.</T>
            )}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            variant={confirming === "renew-link" ? "default" : "destructive"}
            disabled={busy}
            onClick={() => {
              setConfirming(null);
              send({ type: confirming, sourceId: source.id });
            }}
          >
            {confirming === "renew-link" ? (
              <T>Create new link</T>
            ) : (
              <T context="button, removes a feedback source">Remove</T>
            )}
          </Button>
        </div>
      )}
    </li>
  );
}

function Settings(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly autoPickUp: boolean;
  readonly disabled: boolean;
  readonly onProject: (projectId: ProjectId | null) => void;
  readonly onAutoPickUp: (autoPickUp: boolean) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-3">
      <Setting
        title={gt`Project`}
        control={
          <div className="w-52">
            <ProjectSelect
              allowEmpty
              environmentId={props.environmentId}
              value={props.projectId}
              emptyLabel={gt`Decide per message`}
              disabled={props.disabled}
              onChange={props.onProject}
            />
          </div>
        }
      />
      <Setting
        title={gt`Pick up bugs and requests automatically`}
        description={gt`An agent writes a plan and waits for your approval.`}
        control={
          <Switch
            aria-label={gt`Pick up bugs and requests automatically`}
            checked={props.autoPickUp}
            disabled={props.disabled}
            onCheckedChange={props.onAutoPickUp}
          />
        }
      />
    </div>
  );
}

function Setting(props: {
  readonly title: string;
  readonly description?: string;
  readonly control: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div>{props.title}</div>
        {props.description === undefined ? null : (
          <div className="text-xs text-muted-foreground">{props.description}</div>
        )}
      </div>
      {props.control}
    </div>
  );
}

function AddSource({
  environmentId,
  busy,
  onCancel,
  onAdd,
}: {
  readonly environmentId: EnvironmentId;
  readonly busy: boolean;
  readonly onCancel: (() => void) | null;
  readonly onAdd: (
    input: Omit<Extract<FeedbackInboxCommand, { type: "add-source" }>, "type">,
  ) => void;
}) {
  const gt = useGT();
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const [autoPickUp, setAutoPickUp] = useState(true);
  const trimmed = name.trim();
  return (
    <form
      className="flex flex-col gap-4 rounded-xl border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed !== "" && !busy) onAdd({ name: trimmed, projectId, autoPickUp });
      }}
    >
      <Input
        required
        maxLength={100}
        value={name}
        aria-label={gt`Name of the source`}
        placeholder={gt`Website form`}
        onChange={(event) => setName(event.target.value)}
      />
      <Settings
        environmentId={environmentId}
        projectId={projectId}
        autoPickUp={autoPickUp}
        disabled={busy}
        onProject={setProjectId}
        onAutoPickUp={setAutoPickUp}
      />
      <div className="flex justify-end gap-2">
        {onCancel === null ? null : (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            <T>Cancel</T>
          </Button>
        )}
        <Button type="submit" size="sm" disabled={busy || trimmed === ""}>
          <T>Create link</T>
        </Button>
      </div>
    </form>
  );
}
