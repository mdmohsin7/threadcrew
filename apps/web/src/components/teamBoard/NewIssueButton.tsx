import type { EnvironmentId, TeamBoard, TeamBoardCommand } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useId, useState } from "react";

import { useProjects } from "~/state/entities";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

/** GitHub repositories the board or the server's projects use, those with the most cards first. */
function useRepositories(environmentId: EnvironmentId, board: TeamBoard) {
  const projects = useProjects();
  const cards = new Map<string, { name: string; count: number }>();
  const add = (name: string, count: number) => {
    const key = name.toLowerCase();
    const known = cards.get(key);
    cards.set(key, { name: known?.name ?? name, count: (known?.count ?? 0) + count });
  };
  for (const { repository } of board.items) if (repository !== null) add(repository, 1);
  for (const { environmentId: owner, repositoryIdentity: identity } of projects) {
    if (owner !== environmentId || !identity?.canonicalKey.startsWith("github.com/")) continue;
    if (identity.owner && identity.name) add(`${identity.owner}/${identity.name}`, 0);
  }
  return [...cards.values()]
    .toSorted((left, right) => right.count - left.count)
    .map(({ name }) => name);
}

export function NewIssueButton({
  environmentId,
  board,
  onSend,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: TeamBoard;
  readonly onSend: (command: TeamBoardCommand) => Promise<boolean>;
}) {
  const gt = useGT();
  const formId = useId();
  const repositories = useRepositories(environmentId, board);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pickedRepository, setRepository] = useState<string | null>(null);
  const [pickedColumn, setColumn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const repository = repositories.find((name) => name === pickedRepository) ?? repositories[0];
  const column = board.columns.find(({ id }) => id === pickedColumn) ?? board.columns[0];
  if (repository === undefined || column === undefined) return null;
  const create = async () => {
    if (busy || title.trim() === "") return;
    setBusy(true);
    const done = await onSend({
      type: "create-issue",
      repository,
      title: title.trim(),
      body: body.trim(),
      columnId: column.id,
    });
    setBusy(false);
    if (!done) return;
    setTitle("");
    setBody("");
    setColumn(null);
    setOpen(false);
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <PlusIcon />
        <T>New issue</T>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              <T>New issue</T>
            </DialogTitle>
            <DialogDescription>
              {repositories.length > 1 ? (
                <T>It is created on GitHub and added to the board.</T>
              ) : (
                gt`It is created in ${repository} on GitHub and added to the board.`
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <form
              id={formId}
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
            >
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium">
                  <T context="title of a GitHub issue">Title</T>
                </span>
                <Input
                  autoFocus
                  value={title}
                  maxLength={256}
                  autoComplete="off"
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium">
                  <T>Description (optional)</T>
                </span>
                <Textarea
                  value={body}
                  rows={6}
                  maxLength={60_000}
                  onChange={(event) => setBody(event.target.value)}
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                {repositories.length > 1 ? (
                  <Choice
                    label={gt`Repository`}
                    value={repository}
                    options={repositories.map((name) => ({ id: name, name }))}
                    onChange={setRepository}
                  />
                ) : null}
                <Choice
                  label={gt({ context: "column of a kanban board" })`Column`}
                  value={column.id}
                  options={board.columns}
                  onChange={setColumn}
                />
              </div>
            </form>
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button variant="outline" onClick={() => setOpen(false)}>
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              form={formId}
              disabled={busy || title.trim() === ""}
              aria-busy={busy}
            >
              {busy ? <T>Creating…</T> : <T>Create issue</T>}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly onChange: (id: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <Select
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue>{options.find(({ id }) => id === value)?.name}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {options.map(({ id, name }) => (
            <SelectItem key={id} value={id}>
              {name}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
