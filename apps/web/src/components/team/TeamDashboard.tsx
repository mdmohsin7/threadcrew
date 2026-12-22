import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  TeamAction,
  TeamAdminCommand,
  TeamAdminResult,
  TeamDashboard,
  ThreadId,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ArrowLeftIcon, CopyIcon, LockKeyholeIcon, RefreshCwIcon, UsersIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { MessageResolver } from "~/i18n/messages";
import { useScratchProject } from "~/hooks/useScratchProject";
import { SharedThreads } from "./TeamViewer";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { DialogWindow } from "../DialogWindow";
import { SettingsSection } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { canManageTeamAtom, teamEnvironmentIdsAtom } from "./teamState";
import { teamShareDialog } from "./teamShareDialogState";

export function TeamSettings() {
  const environmentIds = useAtomValue(teamEnvironmentIdsAtom);
  if (environmentIds.length === 0) {
    return (
      <p className="px-4 text-sm text-muted-foreground">
        <T>Connect to a team server you can manage to see its members.</T>
      </p>
    );
  }
  return environmentIds.map((environmentId, index) => (
    <TeamAccess key={environmentId} environmentId={environmentId} first={index === 0} />
  ));
}

function TeamAccess({ environmentId, first }: { environmentId: EnvironmentId; first: boolean }) {
  const gt = useGT();
  const execute = useTeamAdmin(environmentId);
  const setting = useSearchableSetting()("team-members");
  const { environments } = useEnvironments();
  const environment = environments.find((item) => item.environmentId === environmentId);
  const address = environment?.displayUrl;
  return (
    <SettingsSection
      id={first ? setting.id : undefined}
      title={environment?.label ?? setting.title}
      description={gt`Invite people and manage what they can open.`}
    >
      <div className="p-4">
        <Dashboard
          inline
          initialThread={undefined}
          host={environmentId}
          signInAddress={address && URL.canParse(address) ? new URL(address).origin : undefined}
          onClose={() => {}}
          execute={execute}
        />
      </div>
    </SettingsSection>
  );
}

function useTeamAdmin(environmentId: EnvironmentId) {
  const command = useAtomCommand(serverEnvironment.teamAdmin, { reportFailure: false });
  return async (input: TeamAdminCommand, signal?: AbortSignal) => {
    const result = await command({ environmentId, input }, signal ? { signal } : undefined);
    return result._tag === "Success" ? result.value : null;
  };
}

export function TeamShareDialogHost() {
  const request = useAtomValue(teamShareDialog.atom);
  if (!request) return null;
  const close = () => teamShareDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <TeamDialog {...request.threadRef} onClose={close} />
    </DialogWindow>
  );
}

function TeamDialog({
  environmentId,
  threadId,
  onClose,
}: {
  environmentId: EnvironmentId;
  threadId?: ThreadId;
  onClose: () => void;
}) {
  const allowed = useAtomValue(canManageTeamAtom(environmentId));
  const execute = useTeamAdmin(environmentId);
  const { startScratchThread, scratchWorkspaceRootFor } = useScratchProject();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  if (!allowed) return null;
  return (
    <Dashboard
      host={config?.environment.label ?? environmentId}
      onStart={
        scratchWorkspaceRootFor(environmentId) !== null
          ? () => {
              onClose();
              void startScratchThread(environmentId);
            }
          : undefined
      }
      initialThread={threadId}
      onClose={onClose}
      execute={execute}
    />
  );
}

const TABS = ["threads", "members", "hosts", "review", "audit"] as const;
type Tab = (typeof TABS)[number];
const FULL_ACCESS_TABS: readonly Tab[] = ["members", "audit"];

type Member = TeamDashboard["members"][number];
type Item = TeamDashboard["threads"][number];
type Share = TeamDashboard["shares"][number];
type Change = Exclude<TeamAdminCommand, { type: "list" | "dashboard" }>;

export function Dashboard({
  onStart,
  initialThread,
  host,
  execute,
  onClose,
  inline = false,
  signInAddress,
}: {
  /** Render in place, for a settings page, instead of as a dialog. */
  inline?: boolean;
  signInAddress?: string | undefined;
  onStart?: (() => void) | undefined;
  initialThread: ThreadId | undefined;
  host: string;
  execute: (input: TeamAdminCommand, signal?: AbortSignal) => Promise<TeamAdminResult | null>;
  onClose: () => void;
}) {
  const gt = useGT();
  const [data, setData] = useState<TeamDashboard | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [threadId, setThread] = useState(initialThread);
  const [feed, setFeed] = useState(false);
  const [tab, setTab] = useState<Tab>("threads");
  const [invite, setInvite] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const refresh = useStableCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    setFailed(false);
    const result = await execute({ type: "dashboard" }, signal);
    if (signal?.aborted) return;
    if (result && "threads" in result) setData(result);
    else {
      setFailed(true);
      setData(null);
    }
    setBusy(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load the host's current access grants when the dialog opens
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  const change = async (input: Change) => {
    setBusy(true);
    setFailed(false);
    setInviting(input.type === "invite" || input.type === "host" || input.type === "device");
    const result = await execute(input);
    setInviting(false);
    if (!result) {
      setBusy(false);
      setFailed(true);
      return;
    }
    if ("key" in result) setInvite(result.key);
    // With full access and email sign-in, the invited address is all a member needs.
    if ("invite" in result && !(data?.fullAccess && data.oidc)) setInvite(result.invite);
    if (input.type === "share") setThread(undefined);
    await refresh();
  };
  const fullAccess = data?.fullAccess === true;
  const tabs = fullAccess ? FULL_ACCESS_TABS : TABS;
  const activeTab = tabs.includes(tab) ? tab : "members";
  const current = data?.threads.find((t) => t.threadId === threadId);
  const grants = new Map<ThreadId, Share[]>();
  for (const grant of data?.shares ?? []) {
    const list = grants.get(grant.threadId) ?? [];
    list.push(grant);
    grants.set(grant.threadId, list);
  }
  const filtered =
    data?.threads.filter((t) => t.title.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const content = feed ? (
    <SharedThreads
      token=""
      signOut={() => setFeed(false)}
      ownerRead={async (target, signal) => {
        const result = await execute(
          {
            type: "workspace",
            ...(target?.hostId ? { hostId: target.hostId, threadId: target.threadId } : {}),
          },
          signal,
        );
        return result && "view" in result ? result.view : null;
      }}
    />
  ) : (
    <div className="space-y-4 text-sm">
      <div className="flex items-center gap-2">
        {threadId ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setThread(undefined)}>
            <ArrowLeftIcon />
            <T>All threads</T>
          </Button>
        ) : (
          <div className="flex flex-wrap items-center gap-1">
            {tabs.map((item) =>
              data?.satellite && item === "hosts" ? null : (
                <Button
                  key={item}
                  size="sm"
                  variant={activeTab === item ? "secondary" : "ghost"}
                  aria-pressed={activeTab === item}
                  disabled={busy}
                  onClick={() => {
                    setTab(item);
                    setInvite(null);
                  }}
                >
                  {item === "threads"
                    ? gt`Threads`
                    : item === "members"
                      ? gt`Members`
                      : item === "hosts"
                        ? gt`Machines`
                        : item === "review"
                          ? gt`Review`
                          : gt`Activity`}{" "}
                  <span className="text-muted-foreground tabular-nums">
                    {item === "threads"
                      ? data?.threads.length
                      : item === "members"
                        ? data?.members.length
                        : item === "review"
                          ? data?.proposals.length
                          : null}
                  </span>
                </Button>
              ),
            )}
          </div>
        )}
        <div className="ml-auto">
          <Button
            variant="ghost"
            size="sm"
            aria-label={gt`Refresh`}
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCwIcon />
          </Button>
        </div>
      </div>
      {data?.satellite && !data.connected && (
        <p role="status" className="text-muted-foreground">
          <T>Team hub offline. You can still make threads private.</T>
        </p>
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          <T>Could not sync team access. Refresh and try again.</T>
        </p>
      )}
      {busy && !data && (
        <p role="status">
          <T>Loading…</T>
        </p>
      )}
      {invite && <Invitation code={invite} dismiss={() => setInvite(null)} />}
      {data &&
        (threadId ? (
          fullAccess ? (
            <p>
              <T>Everyone on the team can already open this thread.</T>
            </p>
          ) : current ? (
            <Audience
              key={JSON.stringify([threadId, grants.get(threadId), data.members])}
              onInvite={() => {
                setThread(undefined);
                setTab("members");
              }}
              thread={current}
              grants={grants.get(threadId) ?? []}
              members={data.members}
              busy={busy}
              control={data.control}
              connected={data.connected}
              change={change}
            />
          ) : (
            <p>
              <T>This thread is unavailable.</T>
            </p>
          )
        ) : activeTab === "members" ? (
          <Members
            signInAddress={signInAddress}
            data={data}
            members={data.members}
            busy={busy || !!invite}
            change={change}
          />
        ) : activeTab === "hosts" ? (
          <Machines data={data} busy={busy || !!invite} change={change} />
        ) : activeTab === "review" ? (
          <Review data={data} busy={busy} change={change} />
        ) : activeTab === "audit" ? (
          <Activity data={data} />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {!data.satellite && (
                <Button size="sm" variant="outline" onClick={() => setFeed(true)}>
                  <UsersIcon />
                  <T>Shared threads</T>
                </Button>
              )}
              {onStart && (
                <Button size="sm" variant="outline" onClick={onStart}>
                  <T>New private thread</T>
                </Button>
              )}
            </div>
            <Input
              type="search"
              placeholder={gt`Search threads`}
              aria-label={gt`Search threads`}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(40);
              }}
            />
            <div className="divide-y divide-border">
              {filtered.slice(0, limit).map((t) => {
                const grant = grants.get(t.threadId)?.[0];
                return (
                  <div key={t.threadId} className="flex items-center gap-3 py-3">
                    {grant ? (
                      <UsersIcon className="size-4 shrink-0 text-foreground" />
                    ) : (
                      <LockKeyholeIcon className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div dir="auto" className="truncate font-medium">
                        {t.title}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t.archived && <T>Archived</T>} {new Date(t.updatedAt).toLocaleString()} ·{" "}
                        <span className="font-mono">{t.threadId.slice(-8)}</span>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setThread(t.threadId)}
                    >
                      {!grant
                        ? gt`Private`
                        : grant.audience === "team"
                          ? gt`Entire team`
                          : gt`Selected people`}
                    </Button>
                  </div>
                );
              })}
              {filtered.length === 0 && (
                <p className="py-5 text-center text-muted-foreground">
                  <T>No threads found</T>
                </p>
              )}
            </div>
            {filtered.length > limit && (
              <Button variant="outline" onClick={() => setLimit(limit + 40)}>
                <T>Show more</T>
              </Button>
            )}
          </>
        ))}
    </div>
  );
  if (inline) return content;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !inviting) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {threadId ? gt`Share with team` : fullAccess ? gt`Team` : gt`Team sharing`}
          </DialogTitle>
          <DialogDescription>{host}</DialogDescription>
        </DialogHeader>
        <DialogPanel>{content}</DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function Invitation({ code, dismiss }: { code: string; dismiss: () => void }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <div className="space-y-3 rounded-xl border bg-muted/40 p-3">
      <p>
        {code.startsWith("tc_host_") ? (
          <T>Save this machine key privately. It connects one host to this team.</T>
        ) : (
          <T>
            Send this code privately. It works once for 24 hours. Ask the viewer to open /team on
            this host over HTTPS.
          </T>
        )}
      </p>
      <Input
        data-broadcast-field
        readOnly
        aria-label={gt`Invitation code`}
        value={code}
        onFocus={(e) => e.target.select()}
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void copyToClipboard(code)}>
          <CopyIcon />
          {isCopied ? gt`Copied` : gt`Copy code`}
        </Button>
        <Button size="sm" variant="ghost" onClick={dismiss}>
          <T>Done</T>
        </Button>
      </div>
    </div>
  );
}

type Controls = {
  members: readonly Member[];
  busy: boolean;
  change: (input: Change) => Promise<void>;
};

/** The server stores a full-access membership as ending at the close of year 9999. */
const NEVER_EXPIRES = Date.UTC(9999, 0);

function MemberLabel({ member }: { member: Member }) {
  const gt = useGT();
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate font-medium">
        <bdi>{member.name}</bdi>{" "}
        <span className="font-mono text-xs text-muted-foreground">
          {member.memberId.slice(0, 8)}
        </span>
      </div>
      <div className="text-xs text-muted-foreground">
        {member.status === "pending" ? gt`Pending` : gt`Active`}
        {member.expiresAt < NEVER_EXPIRES &&
          ` · ${gt`Expires ${{ date: new Date(member.expiresAt).toLocaleDateString() }}`}`}
      </div>
    </div>
  );
}

function Members({
  members,
  busy,
  change,
  data,
  signInAddress,
}: Controls & { data: TeamDashboard; signInAddress?: string | undefined }) {
  const gt = useGT();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [remove, setRemove] = useState<string | null>(null);
  return (
    <>
      {!data.satellite && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && !busy) {
              void change({
                type: "invite",
                name: name.trim(),
                ...(data.oidc ? { email: email.trim() } : {}),
              });
              setEmail("");
              setName("");
            }
          }}
        >
          <div className="min-w-36 flex-1">
            <Input
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={data.fullAccess ? gt`Name` : gt`Viewer name`}
              aria-label={data.fullAccess ? gt`Name` : gt`Viewer name`}
            />
          </div>
          {data.oidc && (
            <div className="min-w-44 flex-1">
              <Input
                required
                type="email"
                placeholder={gt`Email`}
                aria-label={gt`Email`}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          )}
          <Button type="submit" disabled={!name.trim() || busy}>
            <T>Invite</T>
          </Button>
        </form>
      )}
      {!data.satellite && (
        <p className="text-xs text-muted-foreground">
          {data.fullAccess ? (
            <T>
              Members can open every thread and project here, run agents and manage the team.
              Removing someone signs out all their devices.
            </T>
          ) : data.oidc ? (
            <T>Members must sign in with the invited email address.</T>
          ) : (
            <T>Anyone with the code can join and read all threads shared with the entire team.</T>
          )}
        </p>
      )}
      {data.fullAccess && data.oidc && signInAddress && (
        <p className="text-xs text-muted-foreground">
          <T>
            After inviting someone, ask them to sign in at{" "}
            <Var>
              <span className="select-all font-mono text-foreground">{signInAddress}</span>
            </Var>{" "}
            with the same email.
          </T>
        </p>
      )}
      <div className="divide-y divide-border">
        {members.map((member) => (
          <div key={member.memberId} className="flex flex-wrap items-center gap-2 py-3">
            <MemberLabel member={member} />
            {!data.satellite &&
              (remove === member.memberId ? (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setRemove(null)}>
                    <T>Cancel</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void change({ type: "remove", memberId: member.memberId })}
                  >
                    <T>Revoke access</T>
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setRemove(member.memberId)}
                >
                  <T>Remove</T>
                </Button>
              ))}
            {data.fullAccess && !data.oidc && member.status === "active" && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void change({ type: "device", memberId: member.memberId })}
              >
                <T>Add device</T>
              </Button>
            )}
            {!data.satellite && !data.fullAccess && (
              <details className="w-full text-xs text-muted-foreground">
                <summary className="cursor-pointer">
                  {member.contributor ? gt`Contributor` : gt`Viewer`} · {gt`Devices`}
                </summary>
                <div className="mt-2 space-y-2 rounded-lg border p-3">
                  <label className="flex items-center gap-2">
                    <Checkbox
                      disabled={busy}
                      checked={member.contributor}
                      onCheckedChange={(value) =>
                        void change({ type: "role", memberId: member.memberId, contributor: value })
                      }
                    />
                    <T>Allow prompt proposals with owner approval</T>
                  </label>
                  {data.devices
                    .filter((d) => d.memberId === member.memberId)
                    .map((d) => (
                      <div
                        key={d.deviceId}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>
                          {d.pending ? gt`Pending` : gt`Active`} · {d.deviceId.slice(0, 8)} ·{" "}
                          {new Date(d.expiresAt).toLocaleString()}
                        </span>
                        {member.status === "active" && (
                          <Button
                            variant="ghost-destructive"
                            size="sm"
                            disabled={busy}
                            onClick={() => void change({ type: "revoke", deviceId: d.deviceId })}
                          >
                            <T>Revoke access</T>
                          </Button>
                        )}
                      </div>
                    ))}
                  {member.status === "active" && !data.oidc && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void change({ type: "device", memberId: member.memberId })}
                    >
                      <T>Add device</T>
                    </Button>
                  )}
                </div>
              </details>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function Audience({
  control,
  connected,
  onInvite,
  thread,
  grants,
  members,
  busy,
  change,
}: Controls & {
  control: TeamDashboard["control"];
  connected: boolean;
  thread: Item;
  grants: readonly Share[];
  onInvite: () => void;
}) {
  const gt = useGT();
  const saved = grants[0]?.audience ?? "private";
  const [mode, setMode] = useState<Share["audience"] | "private">(saved);
  const [ids, setIds] = useState(() => grants.flatMap((g) => (g.memberId ? [g.memberId] : [])));
  const unchanged =
    mode === saved &&
    (mode !== "selected" ||
      (ids.length === grants.length &&
        grants.every((g) => g.memberId && ids.includes(g.memberId))));
  const options = [
    { value: "private", label: gt`Private` },
    { value: "selected", label: gt`Selected people` },
    { value: "team", label: gt`Entire team` },
  ];
  return (
    <>
      <div>
        <h3 className="font-medium wrap-anywhere" dir="auto">
          {thread.title}
        </h3>
        <div className="text-xs text-muted-foreground">
          {new Date(thread.updatedAt).toLocaleString()} ·{" "}
          <span className="font-mono">{thread.threadId.slice(-8)}</span>
        </div>
      </div>
      {thread.archived ? (
        <p>
          <T>Sharing is paused while archived.</T>
        </p>
      ) : (
        <RadioGroup
          aria-label={gt`Thread access`}
          value={mode}
          onValueChange={(value) => {
            if (value === "private" || value === "selected" || value === "team") setMode(value);
          }}
        >
          {options.map(({ value, label }) => (
            <label key={value} className="flex cursor-pointer items-center gap-3">
              <Radio value={value} />
              {label}
            </label>
          ))}
        </RadioGroup>
      )}
      {!thread.archived && mode === "selected" && (
        <div className="max-h-56 space-y-3 overflow-y-auto rounded-xl border p-3">
          {members.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <T>Invite a viewer from Members first.</T>
              <Button variant="outline" size="sm" onClick={onInvite}>
                <T>Members</T>
              </Button>
            </div>
          )}
          {members.map((m) => (
            <label className="flex cursor-pointer items-center gap-3" key={m.memberId}>
              <Checkbox
                checked={ids.includes(m.memberId)}
                disabled={ids.length >= 100 && !ids.includes(m.memberId)}
                onCheckedChange={(checked) =>
                  setIds(checked ? [...ids, m.memberId] : ids.filter((id) => id !== m.memberId))
                }
              />
              <MemberLabel member={m} />
            </label>
          ))}
        </div>
      )}
      {!thread.archived && mode === "team" && members.length > 0 && (
        <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
          {members.map((m) => (
            <span
              key={m.memberId}
              className="max-w-full truncate rounded-full border px-2 py-1 text-xs"
            >
              <bdi>{m.name}</bdi> · {m.memberId.slice(0, 8)}
            </span>
          ))}
        </div>
      )}
      {!thread.archived && mode !== "private" && (
        <p className="rounded-lg bg-muted p-3 text-muted-foreground">
          {mode === "team" && (
            <strong>
              <T>Includes future members.</T>{" "}
            </strong>
          )}
          <T>
            Viewers can read past and future prompts and replies. Check for secrets before sharing.
          </T>
        </p>
      )}
      {control !== undefined &&
        (control?.threadId === thread.threadId ||
          (!control && saved !== "private" && unchanged && !thread.archived)) && (
          <div className="space-y-3 rounded-lg border p-3">
            <h4 className="font-medium">
              <T>Isolated agent</T>
            </h4>
            <p className="text-xs text-muted-foreground">
              <T>
                One contributor can run prompts without review for up to 15 minutes. Stopping
                deletes the workspace.
              </T>
            </p>
            {control ? (
              <>
                <p className="text-sm wrap-anywhere">
                  {members.find((m) => m.memberId === control.memberId)?.name} · {control.state}
                </p>
                {control.prompt && (
                  <pre className="max-h-40 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere">
                    {control.prompt}
                    {"\n"}
                    {control.output}
                  </pre>
                )}
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() =>
                    void change({
                      type: "control",
                      threadId: thread.threadId,
                      createdAt: thread.createdAt,
                      memberId: null,
                    })
                  }
                >
                  <T>Stop and revoke control</T>
                </Button>
              </>
            ) : (
              members
                .filter(
                  (m) =>
                    m.status === "active" &&
                    m.contributor &&
                    (saved === "team" || ids.includes(m.memberId)),
                )
                .map((member) => (
                  <div key={member.memberId} className="flex items-center justify-between gap-3">
                    <MemberLabel member={member} />
                    <Button
                      variant="outline"
                      disabled={busy || !connected}
                      onClick={() =>
                        void change({
                          type: "control",
                          threadId: thread.threadId,
                          createdAt: thread.createdAt,
                          memberId: member.memberId,
                        })
                      }
                    >
                      <T>Grant control</T>
                    </Button>
                  </div>
                ))
            )}
          </div>
        )}
      <div className="flex justify-end">
        <Button
          disabled={
            busy ||
            (!thread.archived &&
              ((!connected && mode !== "private") ||
                unchanged ||
                (mode === "selected" && !ids.length)))
          }
          onClick={() =>
            void change({
              type: "share",
              threadId: thread.threadId,
              createdAt: thread.createdAt,
              audience:
                !thread.archived && mode === "team"
                  ? { type: "team" }
                  : !thread.archived && mode === "selected"
                    ? { type: "selected", memberIds: ids }
                    : { type: "private" },
            })
          }
        >
          {thread.archived || (mode === "private" && grants.length > 0)
            ? gt`Make private`
            : gt`Save changes`}
        </Button>
      </div>
    </>
  );
}

type PanelProps = Pick<Controls, "busy" | "change"> & { data: TeamDashboard };

function Machines({ data, busy, change }: PanelProps) {
  const gt = useGT();
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [remove, setRemove] = useState<string>();
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <T>
          Each machine chooses which threads to share. Disconnecting stops team access to that
          machine.
        </T>
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && name.trim() && owner.trim()) {
            void change({ type: "host", name: name.trim(), owner: owner.trim() });
            setName("");
            setOwner("");
          }
        }}
      >
        <div className="min-w-32 flex-1">
          <Input
            maxLength={100}
            aria-label={gt`Machine name`}
            placeholder={gt`Machine name`}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="min-w-32 flex-1">
          <Input
            maxLength={100}
            aria-label={gt`Owner`}
            placeholder={gt`Owner`}
            required
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={!name.trim() || !owner.trim() || busy}>
          <T>Add machine</T>
        </Button>
      </form>
      {data.hosts.map((machine) => (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3" key={machine.hostId}>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{machine.name}</div>
            <div className="truncate text-xs text-muted-foreground">
              {machine.owner} · {machine.online ? gt`Online` : gt`Offline`} ·{" "}
              {machine.hostId.slice(0, 8)}
            </div>
          </div>
          {remove === machine.hostId ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => setRemove(undefined)}>
                <T>Cancel</T>
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => void change({ type: "disconnect", hostId: machine.hostId })}
              >
                <T>Revoke access</T>
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setRemove(machine.hostId)}
            >
              <T>Disconnect</T>
            </Button>
          )}
        </div>
      ))}
    </>
  );
}

function Review({ data, busy, change }: PanelProps) {
  const [confirm, setConfirm] = useState<string>();
  if (!data.proposals.length)
    return (
      <p className="py-6 text-center text-muted-foreground">
        <T>No pending proposals</T>
      </p>
    );
  return (
    <>
      {data.proposals.map((item) => (
        <article key={item.proposalId} className="space-y-3 rounded-xl border p-4">
          <h3 className="font-medium wrap-anywhere">
            {data.threads.find((t) => t.threadId === item.threadId)?.title}
          </h3>
          <p className="text-xs text-muted-foreground">
            {data.members.find((m) => m.memberId === item.memberId)?.name} ·{" "}
            {item.memberId.slice(0, 8)} · {new Date(item.createdAt).toLocaleString()}
          </p>
          {data.threads
            .filter((t) => t.threadId === item.threadId)
            .map((t) => (
              <p key={t.threadId} className="text-xs text-muted-foreground">
                {[t.provider, t.model, t.mode].filter(Boolean).join(" · ")}
              </p>
            ))}
          <pre
            dir="auto"
            className="max-h-64 overflow-y-auto rounded-lg bg-muted p-3 font-sans whitespace-pre-wrap wrap-anywhere select-text"
          >
            {item.text}
          </pre>
          {confirm === item.proposalId && (
            <p className="text-muted-foreground">
              <T>
                This runs the exact text above with this thread’s current model and permissions.
              </T>
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void change({ type: "review", proposalId: item.proposalId, approve: false })
              }
            >
              <T>Dismiss</T>
            </Button>
            {confirm === item.proposalId ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setConfirm(undefined)}>
                  <T>Cancel</T>
                </Button>
                <Button
                  size="sm"
                  disabled={busy || !data.connected}
                  onClick={() => {
                    setConfirm(undefined);
                    void change({ type: "review", proposalId: item.proposalId, approve: true });
                  }}
                >
                  <T>Approve and run</T>
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                disabled={busy || !data.connected}
                onClick={() => setConfirm(item.proposalId)}
              >
                <T>Review</T>
              </Button>
            )}
          </div>
        </article>
      ))}
    </>
  );
}

function actionLabel(action: TeamAction, resolve: MessageResolver) {
  switch (action) {
    case "started":
      return resolve(msg("started a thread"));
    case "prompted":
      return resolve(msg("sent a prompt"));
    case "plan-approved":
      return resolve(msg("approved the plan"));
    case "approved":
      return resolve(msg("approved a request"));
    case "declined":
      return resolve(msg("declined a request"));
    case "answered":
      return resolve(msg("answered a question"));
    case "stopped":
      return resolve(msg("stopped the agent"));
    case "reverted":
      return resolve(msg("reverted to an earlier point"));
    case "archived":
      return resolve(msg("archived the thread"));
    case "deleted":
      return resolve(msg("deleted the thread"));
  }
}

function Activity({ data }: { data: TeamDashboard }) {
  const m = useMessages();
  if (data.fullAccess && data.actions?.length)
    return (
      <div className="divide-y divide-border">
        {data.actions.map((event) => (
          <div key={event.seq} className="py-2">
            <div className="flex justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className="font-medium">{event.actor}</span> · {actionLabel(event.action, m)}
              </span>
              <time className="shrink-0 text-xs text-muted-foreground">
                {new Date(event.at).toLocaleString()}
              </time>
            </div>
            <p className="truncate text-xs text-muted-foreground select-text">
              {event.title ?? event.threadId}
            </p>
          </div>
        ))}
      </div>
    );
  return (
    <div className="divide-y divide-border">
      {data.audit.map((event) => (
        <div key={event.seq} className="py-2">
          <div className="flex justify-between gap-2">
            <code>{event.action}</code>
            <time className="text-xs text-muted-foreground">
              {new Date(event.at).toLocaleString()}
            </time>
          </div>
          <p className="truncate text-xs text-muted-foreground select-text">
            {data.members.find((m) => m.memberId === event.subject)?.name ??
              data.threads.find((t) => t.threadId === event.subject)?.title ??
              event.subject}
          </p>
        </div>
      ))}
      {!data.audit.length && (
        <p className="py-6 text-center text-muted-foreground">
          <T>No recent activity</T>
        </p>
      )}
    </div>
  );
}
