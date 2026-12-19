import type { TeamControl, TeamMember, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

type Lease = {
  view: TeamControl;
  birth: string;
  roleId: string;
  lastSeen: number;
  stop: Deferred.Deferred<void>;
  jobs: Queue.Queue<TeamControl>;
};

export const makeSandbox = Effect.fn("TeamSharing.makeSandbox")(function* <E, A>(
  image: string | undefined,
  valid: (lease: Lease) => Effect.Effect<boolean, E>,
  audit: (action: string, subject: string) => Effect.Effect<void, A>,
) {
  const random = yield* SecureRandom.SecureRandom;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const pending = yield* Queue.unbounded<Lease>();
  let current: Lease | undefined;
  const release = Effect.fn("TeamSharing.release")(function* (lease = current) {
    if (!lease || lease !== current) return;
    current = undefined;
    yield* Deferred.succeed(lease.stop, undefined);
  });
  const assign = Effect.fn("TeamSharing.assign")(function* (
    member: TeamMember,
    threadId: ThreadId,
    birth: string,
  ) {
    if (!image || !member.roleId || current) return false;
    const now = yield* Clock.currentTimeMillis;
    const lease: Lease = {
      view: {
        threadId,
        memberId: member.memberId,
        revision: yield* random.uuidV4(),
        expiresAt: Math.min(now + 900000, member.expiresAt),
        state: "ready",
        prompt: "",
        output: "",
      },
      roleId: member.roleId,
      birth,
      lastSeen: now,
      stop: yield* Deferred.make<void>(),
      jobs: yield* Queue.unbounded<TeamControl>(),
    };
    if (current) return false;
    current = lease;
    yield* Queue.offer(pending, lease);
    return true;
  });
  const forMember = (member: TeamMember, threadId: ThreadId, birth: string, now: number) => {
    const lease = current;
    if (
      !lease ||
      lease.view.threadId !== threadId ||
      lease.birth !== birth ||
      lease.roleId !== member.roleId ||
      lease.view.memberId !== member.memberId ||
      lease.view.expiresAt <= now ||
      now - lease.lastSeen >= 60000
    )
      return;
    lease.lastSeen = now;
    return lease.view;
  };
  const submit = Effect.fn("TeamSharing.submit")(function* (view: TeamControl, text: string) {
    if (view.state === "running") return false;
    const revision = yield* random.uuidV4();
    if (!current || current.view !== view) return false;
    current.view = { ...view, revision, state: "running", prompt: text, output: "" };
    yield* Queue.offer(current.jobs, current.view);
    return true;
  });

  // Only the fixed entry point in an owner-pinned, offline image gets input. No mounts or host credentials.
  const supervise = Effect.fn("TeamSharing.supervise")(function* (lease: Lease) {
    if (!image || lease !== current) return;
    const name = "threadcrew-" + lease.view.revision;
    const live = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return (
        lease === current &&
        lease.view.expiresAt > now &&
        now - lease.lastSeen < 60000 &&
        (yield* valid(lease).pipe(
          Effect.timeout("4 seconds"),
          Effect.orElseSucceed(() => false),
        ))
      );
    });
    const watch = Effect.gen(function* () {
      while (yield* live) yield* Effect.sleep("2 seconds");
    });
    const docker = (args: string[]) =>
      ChildProcess.make("docker", args, {
        stdin: "ignore",
        stderr: "ignore",
        stdout: "ignore",
        forceKillAfter: "2 seconds",
      });
    const destroy = spawner
      .exitCode(docker(["rm", "-f", name]))
      .pipe(Effect.timeout("8 seconds"), Effect.ignore);
    const run = Effect.gen(function* () {
      if (!(yield* live)) return;
      const status = yield* spawner
        .exitCode(
          docker([
            "run",
            "--detach",
            "--rm",
            "--pull=never",
            "--name",
            name,
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--user=65534:65534",
            "--pids-limit=128",
            "--memory=2g",
            "--cpus=2",
            "--no-healthcheck",
            "--log-driver=none",
            "--tmpfs=/tmp:rw,nosuid,nodev,size=128m",
            "--tmpfs=/workspace:rw,nosuid,nodev,size=256m,uid=65534,gid=65534",
            "--workdir=/workspace",
            "--env=HOME=/tmp",
            ...["http_proxy", "https_proxy", "all_proxy", "no_proxy", "ftp_proxy"].flatMap(
              (key) => ["--env=" + key + "=", "--env=" + key.toUpperCase() + "="],
            ),
            "--entrypoint=/bin/sleep",
            image,
            "900",
          ]),
        )
        .pipe(Effect.timeout("15 seconds"));
      if (status !== 0) return;
      while (true) {
        const job = yield* Queue.take(lease.jobs);
        if (!(yield* live)) return;
        const result = yield* Effect.scoped(
          Effect.gen(function* () {
            const child = yield* spawner.spawn(
              ChildProcess.make("docker", ["exec", "-i", name, "/usr/local/bin/threadcrew-agent"], {
                stdin: Stream.make(new TextEncoder().encode(job.prompt + "\n")),
                stderr: "ignore",
                forceKillAfter: "2 seconds",
              }),
            );
            const output = yield* child.stdout.pipe(
              Stream.decodeText(),
              Stream.runFoldEffect(
                () => "",
                (acc, s) =>
                  acc.length + s.length <= 65536
                    ? Effect.succeed(acc + s)
                    : Effect.fail("output limit"),
              ),
            );
            return { output, ok: (yield* child.exitCode) === 0 };
          }),
        ).pipe(Effect.timeout("5 minutes"));
        if (lease !== current) return;
        lease.view = {
          ...job,
          state: result.ok ? "completed" : "failed",
          output: result.output,
          revision: yield* random.uuidV4(),
        };
        yield* audit(result.ok ? "sandbox-completed" : "sandbox-failed", job.revision);
      }
    });
    yield* run.pipe(
      Effect.raceFirst(watch),
      Effect.raceFirst(Deferred.await(lease.stop)),
      Effect.ensuring(release(lease)),
      Effect.ensuring(destroy),
      Effect.ensuring(
        audit("sandbox-closed", lease.view.memberId + " / " + lease.view.threadId).pipe(
          Effect.ignore,
        ),
      ),
    );
  });
  if (image)
    yield* Queue.take(pending).pipe(
      Effect.flatMap(supervise),
      Effect.ignore,
      Effect.forever,
      Effect.forkScoped,
    );
  return {
    assign,
    release,
    forMember,
    submit,
    status: () => (image ? (current?.view ?? null) : undefined),
  };
});
