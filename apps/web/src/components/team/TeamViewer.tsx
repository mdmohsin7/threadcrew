import {
  isTeamInvite,
  isTeamViewerToken,
  TEAM_API,
  TeamPairing,
  TeamSession,
  TeamChallenge,
  type TeamQuery,
  TeamView,
  type TeamDashboard,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ChevronRightIcon, RefreshCwIcon, UsersIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Button } from "../ui/button";
import { cn } from "~/lib/utils";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

const sessionKey = "threadcrew.viewer";
const decodeView = Schema.decodeUnknownSync(TeamView);

function readSession() {
  try {
    const token = sessionStorage.getItem(sessionKey);
    return isTeamViewerToken(token) ? token : null;
  } catch {
    return null;
  }
}

function writeSession(token: string | null) {
  try {
    if (token) sessionStorage.setItem(sessionKey, token);
    else sessionStorage.removeItem(sessionKey);
  } catch {
    // Browsers with storage disabled can still use the current page.
  }
}

function post(
  action: "read" | "redeem" | "login" | "options" | "write" | "logout",
  body: unknown,
  token?: string,
  signal?: AbortSignal,
) {
  return fetch(`${TEAM_API}/${action}`, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  });
}

const decodeOptions = Schema.decodeUnknownSync(
  Schema.Struct({ oidc: Schema.Boolean, fullAccess: Schema.optionalKey(Schema.Boolean) }),
);
const decodeAdmission = Schema.decodeUnknownSync(Schema.Union([TeamSession, TeamPairing]));

/** A full-access member leaves for the app itself. Returns null once the page is navigating. */
function enter(body: unknown) {
  const admission = decodeAdmission(body);
  if ("token" in admission) return admission.token;
  window.location.replace(`/pair#token=${encodeURIComponent(admission.pairing)}`);
  return null;
}
const decodeChallenge = Schema.decodeUnknownSync(TeamChallenge);
const stateKey = "threadcrew.state";
const inviteKey = "threadcrew.invite";

async function finishLogin(params: URLSearchParams): Promise<string | null | undefined> {
  const state = params.get("state");
  const invite = sessionStorage.getItem(inviteKey);
  if (!state || state !== sessionStorage.getItem(stateKey)) return undefined;
  sessionStorage.removeItem(stateKey);
  sessionStorage.removeItem(inviteKey);
  const response = await post("login", {
    type: "finish",
    code: params.get("code"),
    state,
    iss: params.get("iss") ?? undefined,
    invite: invite || undefined,
  });
  return response.ok ? enter(await response.json()) : undefined;
}

export function TeamViewer() {
  const gt = useGT();
  const [token, setToken] = useState(readSession);
  const [code, setCode] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oidc, setOidc] = useState(false);
  const [fullAccess, setFullAccess] = useState(false);
  const callback = useRef<Promise<string | null | undefined> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- complete the provider redirect once and discover the host's sign-in mode
  useEffect(() => {
    if (!window.isSecureContext) return;
    let live = true;
    const params = new URLSearchParams(window.location.search);
    if (params.has("state") && (params.has("code") || params.has("error"))) {
      history.replaceState(history.state, "", window.location.pathname);
      callback.current = finishLogin(params);
    }
    if (callback.current) {
      setBusy(true);
      void callback.current
        .catch(() => undefined)
        .then((value) => {
          if (!live || value === null) return;
          if (value) {
            writeSession(value);
            setToken(value);
          } else setError(true);
          setBusy(false);
        });
    }
    void post("options", {})
      .then((r) => r.json())
      .then((body) => {
        if (!live) return;
        const options = decodeOptions(body);
        setOidc(options.oidc);
        setFullAccess(options.fullAccess === true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const signOut = useStableCallback((denied: boolean) => {
    if (!denied && token) void post("logout", {}, token).catch(() => undefined);
    writeSession(null);
    setToken(null);
    setCode("");
    setError(denied);
  });
  async function join() {
    const input = code.trim();
    setBusy(true);
    setError(false);
    try {
      if (oidc && !isTeamViewerToken(input)) {
        if (input && !isTeamInvite(input)) {
          setError(true);
          return;
        }
        const response = await post("login", { type: "start" });
        const challenge = decodeChallenge(await response.json());
        if (new URL(challenge.url).protocol !== "https:") {
          setError(true);
          return;
        }
        sessionStorage.setItem(stateKey, challenge.state);
        sessionStorage.setItem(inviteKey, input);
        window.location.assign(challenge.url);
        return;
      }
      let credential = input;
      if (isTeamInvite(input)) {
        const response = await post("redeem", { invite: input });
        if (!response.ok) {
          setError(true);
          return;
        }
        const token = enter(await response.json());
        if (token === null) return;
        credential = token;
      }
      if (!isTeamViewerToken(credential)) {
        setError(true);
        return;
      }
      writeSession(credential);
      setToken(credential);
      setCode("");
    } catch {
      setError(true);
    }
  }
  if (window.isSecureContext && token) return <SharedThreads token={token} signOut={signOut} />;
  return (
    <main className="h-dvh overflow-y-auto scrollbar-gutter-both bg-background text-foreground">
      {!window.isSecureContext ? (
        <p role="alert" className="mx-auto max-w-md p-6">
          <T>Open this page over HTTPS to join.</T>
        </p>
      ) : (
        <div className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-5 px-6 py-10">
          <div className="flex size-11 items-center justify-center rounded-xl bg-muted">
            <UsersIcon aria-hidden className="size-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">
              {fullAccess ? <T>Join your team</T> : <T>Shared threads</T>}
            </h1>
            <p className="text-sm text-muted-foreground wrap-anywhere">{window.location.host}</p>
          </div>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void join().finally(() => setBusy(false));
            }}
          >
            {!(oidc && fullAccess) && (
              <label className="flex flex-col gap-2 text-sm font-medium">
                {oidc ? (
                  gt`Invitation code for first sign-in`
                ) : fullAccess ? (
                  <T>Invitation code</T>
                ) : (
                  <T>Invitation code or viewer token</T>
                )}
                <Input
                  data-broadcast-field
                  size="lg"
                  type="password"
                  autoComplete="off"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  required={!oidc}
                  disabled={busy}
                />
              </label>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                <T>Access unavailable. Check the host or ask for a new invitation.</T>
              </p>
            )}
            <Button type="submit" disabled={busy || (!oidc && !code.trim())}>
              {busy ? gt`Loading…` : oidc ? gt`Sign in` : fullAccess ? gt`Join` : gt`View threads`}
            </Button>
          </form>
          <p className="text-sm text-muted-foreground">
            {fullAccess ? (
              oidc ? (
                <T>Sign in with the email address your team invited.</T>
              ) : (
                <T>Ask your team for a new code for each device.</T>
              )
            ) : oidc ? (
              <T>Use your verified email address. Returning members can leave the code blank.</T>
            ) : (
              <T>Closing this tab or signing out may require a new invitation.</T>
            )}
          </p>
          {fullAccess && (
            <Button variant="link" className="self-start" render={<Link to="/pair" />}>
              <T>Use a pairing code instead</T>
            </Button>
          )}
        </div>
      )}
    </main>
  );
}

type Threads = Extract<TeamView, { threads: unknown }>["threads"];
type Messages = Extract<TeamView, { messages: unknown }>["messages"];

type Host = NonNullable<Extract<TeamView, { threads: unknown }>["hosts"]>[number];
function keyFor(t: Threads[number]) {
  return JSON.stringify([t.hostId, t.threadId]);
}

export function SharedThreads({
  token,
  signOut,
  ownerRead,
}: {
  token: string;
  signOut: (denied: boolean) => void;
  ownerRead?: (
    target: Threads[number] | undefined,
    signal: AbortSignal,
  ) => Promise<TeamView | null>;
}) {
  const read = useStableCallback(
    async (target: Threads[number] | undefined, signal: AbortSignal) => {
      if (ownerRead) return ownerRead(target, signal);
      const response = await post(
        "read",
        { workspace: true, hostId: target?.hostId, threadId: target?.threadId },
        token,
        signal,
      );
      if (response.status === 403) return "denied" as const;
      if (response.status === 404) return "missing" as const;
      return response.ok ? decodeView(await response.json()) : null;
    },
  );
  const gt = useGT();
  const [selectedKey, select] = useState<string>();
  const [hosts, setHosts] = useState<readonly Host[]>([]);
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState("");
  const [age, setAge] = useState("");
  const now = useNowMinute();
  const owners = Array.from(new Set(hosts.map((h) => h.owner)));
  const [canPropose, setCanPropose] = useState(false);
  const [control, setControl] = useState<TeamDashboard["control"]>();
  const [proposals, setProposals] = useState<TeamDashboard["proposals"]>([]);
  const [threads, setThreads] = useState<Threads>();
  const [messages, setMessages] = useState<Messages>();
  const [failed, setFailed] = useState(false);
  const refresh = useRef<() => void>(undefined);
  const active = threads?.find((t) => keyFor(t) === selectedKey);
  const visible =
    threads?.filter((t) => {
      const host = hosts.find((h) => h.hostId === t.hostId);
      return (
        (!filter || filter === t.hostId) &&
        (!owner || owner === host?.owner) &&
        (!age || Date.parse(t.updatedAt) >= Date.parse(now + "Z") - Number(age) * 86_400_000) &&
        (!status || status === t.status) &&
        [host?.owner, host?.name, t.title].some((s) =>
          s?.toLowerCase().includes(search.trim().toLowerCase()),
        )
      );
    }) ?? [];
  const statuses = Array.from(new Set(threads?.flatMap((t) => (t.status ? [t.status] : [])) ?? []));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- recheck access while visible and discard late responses when changing threads or signing out
  useEffect(() => {
    let pending: AbortController | undefined;
    let timer: number | undefined;
    function cancel() {
      pending?.abort();
      window.clearTimeout(timer);
    }
    let lastUpdate: string | undefined;
    function clear() {
      lastUpdate = undefined;
      setThreads(undefined);
      setHosts([]);
      setProposals([]);
      setControl(undefined);
      setCanPropose(false);
      setMessages(undefined);
    }
    function sync() {
      cancel();
      if (document.hidden) {
        clear();
        return;
      }
      const controller = new AbortController();
      pending = controller;
      const { signal } = controller;
      void load(signal).finally(() => {
        if (!signal.aborted) timer = window.setTimeout(sync, 15000);
      });
    }
    async function load(signal: AbortSignal) {
      try {
        const result = await read(undefined, signal);
        if (signal.aborted) return;
        if (result === "denied") {
          signOut(true);
          return;
        }
        if (!result || result === "missing" || !("threads" in result)) {
          clear();
          setFailed(true);
          return;
        }
        const selected = result.threads.find((t) => keyFor(t) === selectedKey);
        if (selectedKey && !selected) {
          clear();
          select(undefined);
          return;
        }
        const version = JSON.stringify([
          selected?.updatedAt,
          selected?.pending,
          selected?.controlRevision,
          result.canPropose,
        ]);
        if (selected && (version !== lastUpdate || selected.controlRevision)) {
          const view = await read(selected, signal);
          if (signal.aborted) return;
          if (view === "denied") {
            signOut(true);
            return;
          }
          if (view === "missing") {
            clear();
            select(undefined);
            return;
          }
          if (!view || !("messages" in view)) {
            clear();
            setFailed(true);
            return;
          }
          lastUpdate = version;
          setMessages(view.messages);
          setControl(view.control);
          setProposals(view.proposals ?? []);
        }
        setThreads(result.threads);
        setHosts(result.hosts ?? []);
        setCanPropose(result.canPropose ?? false);
        setFailed(false);
      } catch {
        if (!signal.aborted) {
          clear();
          setFailed(true);
        }
      }
    }
    const resume = () => {
      lastUpdate = undefined;
      sync();
    };
    refresh.current = resume;
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancel();
      refresh.current = undefined;
      document.removeEventListener("visibilitychange", resume);
    };
  }, [read, selectedKey, signOut]);

  return (
    <main
      key={selectedKey}
      className={cn(
        "overflow-y-auto scrollbar-gutter-both bg-background text-foreground",
        ownerRead ? "max-h-[55dvh]" : "h-dvh",
      )}
    >
      <div className="mx-auto max-w-3xl px-4 pb-12 sm:px-8">
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background py-3">
          {selectedKey ? (
            <Button
              variant="ghost"
              size="icon-xl"
              className="pointer-coarse:min-h-12 pointer-coarse:min-w-12"
              aria-label={gt`All threads`}
              onClick={() => {
                setMessages(undefined);
                select(undefined);
              }}
            >
              <ArrowLeftIcon />
            </Button>
          ) : (
            <UsersIcon aria-hidden className="size-5 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <h1 dir="auto" className="truncate font-semibold">
              {active?.title ?? gt`Shared threads`}
            </h1>
            <p className="truncate text-xs text-muted-foreground">
              {canPropose ? gt`Contributor` : <T>Read only</T>} ·{" "}
              {hosts.find((h) => h.hostId === active?.hostId)?.name ?? window.location.host}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon-xl"
            className="pointer-coarse:min-h-12 pointer-coarse:min-w-12"
            aria-label={gt`Refresh`}
            onClick={() => refresh.current?.()}
          >
            <RefreshCwIcon />
          </Button>
          <Button
            variant="outline"
            className="pointer-coarse:min-h-12"
            onClick={() => signOut(false)}
          >
            {ownerRead ? gt`Done` : <T>Sign out</T>}
          </Button>
        </header>
        {failed ? (
          <p role="alert" className="py-8 text-sm">
            <T>Could not load shared threads. Retrying…</T>
          </p>
        ) : !threads || (selectedKey && !messages) ? (
          <p role="status" className="py-8 text-sm">
            <T>Loading…</T>
          </p>
        ) : selectedKey ? (
          <div className="space-y-6 py-6">
            <p className="text-center text-xs text-muted-foreground">
              <T>Up to 50 recent messages. Text only.</T>
            </p>
            {messages?.map((m) => (
              <article
                key={`${m.createdAt}-${m.role}`}
                className={
                  m.role === "user" ? "ml-auto max-w-[90%] rounded-2xl bg-muted p-4" : "px-1"
                }
              >
                <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <strong className="text-foreground">
                    {m.role === "user" ? gt`User` : gt`Assistant`}
                  </strong>
                  <time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleString()}</time>
                </div>
                <p
                  dir="auto"
                  className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere select-text"
                >
                  {m.text}
                </p>
              </article>
            ))}
            {canPropose && active?.hostId && (
              <Proposals
                key={keyFor(active)}
                control={control?.threadId === active.threadId ? control : null}
                items={proposals}
                send={async (query) => {
                  const res = await post("write", { query, hostId: active.hostId }, token);
                  if (res.status === 403) refresh.current?.();
                  if (!res.ok) return false;
                  refresh.current?.();
                  return true;
                }}
                thread={active}
              />
            )}
            {!messages?.length && (
              <p className="text-center text-sm">
                <T>No messages yet</T>
              </p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border">
            <div className="space-y-2 py-4">
              <Input
                type="search"
                aria-label={gt`Search threads`}
                placeholder={gt`Search threads, machines or owners`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                {(hosts.length > 1 || filter) && (
                  <Filter
                    label={gt`All machines`}
                    value={filter}
                    set={setFilter}
                    options={hosts.map((h) => ({
                      id: h.hostId,
                      label: h.name + " · " + h.owner + (h.online ? "" : " · " + gt`Offline`),
                    }))}
                  />
                )}
                {(owners.length > 1 || owner) && (
                  <Filter
                    label={gt`All owners`}
                    value={owner}
                    set={setOwner}
                    options={owners.map((id) => ({ id, label: id }))}
                  />
                )}
                <Filter
                  label={gt`Any time`}
                  value={age}
                  set={setAge}
                  options={[
                    { id: "1", label: gt`Last 24 hours` },
                    { id: "7", label: gt`Last 7 days` },
                    { id: "30", label: gt`Last 30 days` },
                  ]}
                />
                {(statuses.length > 1 || status) && (
                  <Filter
                    label={gt`All statuses`}
                    value={status}
                    set={setStatus}
                    options={statuses.map((id) => ({ id, label: id }))}
                  />
                )}
              </div>
              {hosts
                .filter((h) => !h.online)
                .map((h) => (
                  <p key={h.hostId} className="text-xs text-muted-foreground">
                    {h.name} · <T>Offline</T>
                  </p>
                ))}
            </div>
            {visible.map((t) => (
              <button
                type="button"
                key={keyFor(t)}
                className="flex w-full cursor-pointer items-center gap-3 py-5 text-left hover:bg-muted/40"
                onClick={() => {
                  setMessages(undefined);
                  setProposals([]);
                  select(keyFor(t));
                }}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span dir="auto" className="font-medium wrap-anywhere">
                    {t.title}
                  </span>
                  <time className="text-xs text-muted-foreground" dateTime={t.updatedAt}>
                    {hosts
                      .filter((h) => h.hostId === t.hostId)
                      .map((h) => (
                        <span key={h.hostId}>
                          {h.name} · {h.owner} · {t.status}
                          <br />
                        </span>
                      ))}
                    {new Date(t.updatedAt).toLocaleString()}
                  </time>
                </span>
                <ChevronRightIcon className="size-4 text-muted-foreground" />
              </button>
            ))}
            {threads.length > 0 && !visible.length && (
              <p className="py-6 text-sm">
                <T>No threads found</T>
              </p>
            )}
            {!threads.length && (
              <p className="py-12 text-center text-sm text-muted-foreground">
                <T>No threads have been shared with you yet.</T>
              </p>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

function Filter({
  label,
  value,
  set,
  options,
}: {
  label: string;
  value: string;
  set: (s: string) => void;
  options: { id: string; label: string }[];
}) {
  const gt = useGT();
  return (
    <Select value={value} onValueChange={(v) => set(v ?? "")}>
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue>
          {options.find((o) => o.id === value)?.label ?? (value ? gt`Unavailable` : label)}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value="">{label}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function Proposals({
  control,
  thread,
  items,
  send,
}: {
  thread: Threads[number];
  control: TeamDashboard["control"];
  items: TeamDashboard["proposals"];
  send: (query: TeamQuery) => Promise<boolean>;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function run(query: TeamQuery) {
    setBusy(true);
    setFailed(false);
    const ok = await send(query).catch(() => false);
    setFailed(!ok);
    if (ok && (query.type === "propose" || query.type === "run")) setText("");
    setBusy(false);
  }
  return (
    <div className="space-y-3 border-t pt-4">
      {control && (
        <div className="space-y-3 rounded-lg border p-3">
          <h3 className="font-medium">
            <T>Isolated agent</T> · {control.state}
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>Runs without review. Keep this thread open. Stopping deletes the workspace.</T>
          </p>
          {control.prompt && (
            <pre className="max-h-64 overflow-auto text-sm whitespace-pre-wrap wrap-anywhere">
              {control.prompt}
              {"\n"}
              {control.output}
            </pre>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || control.state === "running" || !text.trim()}
              onClick={() =>
                void run({
                  type: "run",
                  threadId: thread.threadId,
                  revision: control.revision,
                  text: text.trim(),
                })
              }
            >
              <T>Run in sandbox</T>
            </Button>
            <Button
              disabled={busy}
              variant="outline"
              onClick={() =>
                void run({ type: "release", threadId: thread.threadId, revision: control.revision })
              }
            >
              <T>Stop and release</T>
            </Button>
          </div>
        </div>
      )}
      {items.map((p) => (
        <div key={p.proposalId} className="space-y-2 rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">
            <T>Pending</T>
          </p>
          <p className="text-sm whitespace-pre-wrap wrap-anywhere">{p.text}</p>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run({ type: "withdraw", threadId: thread.threadId, proposalId: p.proposalId })
            }
          >
            <T>Withdraw</T>
          </Button>
        </div>
      ))}
      <Textarea
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        maxLength={4000}
        placeholder={control ? gt`Prompt` : gt`Propose a prompt`}
        aria-label={gt`Propose a prompt`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {control ? (
            gt`Or ask the owner to run it on the original machine.`
          ) : (
            <T>The owner must approve before anything runs.</T>
          )}
        </p>
        <Button
          disabled={busy || !text.trim()}
          onClick={() =>
            void run({ type: "propose", threadId: thread.threadId, text: text.trim() })
          }
        >
          <T>Send for review</T>
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          <T>Could not update the proposal. Refresh to check its status.</T>
        </p>
      )}
    </div>
  );
}
