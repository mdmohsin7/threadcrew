import {
  TEAM_API,
  TeamBatch,
  type TeamPoll,
  type TeamQuery,
  type TeamAnswer,
  type TeamMember,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import type { TeamSharingError } from "./TeamSharing.ts";
const decodeBatch = Schema.decodeUnknownEffect(TeamBatch);
type Work = NonNullable<TeamBatch["work"]>;
type Job = { work: Work; sent: boolean; result: Deferred.Deferred<TeamAnswer | null> };
type Link = { lastSeen: number; jobs: Map<string, Job>; wake?: Deferred.Deferred<void> };

export const makeBroker = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const links = new Map<string, Link>();
  const online = (hostId: string, now: number) =>
    now - (links.get(hostId)?.lastSeen ?? -Infinity) < 30000;
  const disconnect = Effect.fn("TeamSharing.disconnect")(function* (hostId: string) {
    const link = links.get(hostId);
    links.delete(hostId);
    if (!link) return;
    for (const job of link.jobs.values()) yield* Deferred.succeed(job.result, null);
    if (link.wake) yield* Deferred.succeed(link.wake, undefined);
  });
  const ask = Effect.fn("TeamSharing.ask")(function* (
    hostId: string,
    memberId: string,
    query: TeamQuery,
  ) {
    const link = links.get(hostId);
    if (!link || !online(hostId, yield* Clock.currentTimeMillis) || link.jobs.size >= 64)
      return null;
    const id = yield* random.uuidV4();
    const result = yield* Deferred.make<TeamAnswer | null>();
    link.jobs.set(id, { work: { id, memberId, query }, result, sent: false });
    if (link.wake) yield* Deferred.succeed(link.wake, undefined);
    return yield* Deferred.await(result).pipe(
      Effect.timeoutOption("6 seconds"),
      Effect.map(Option.getOrNull),
      Effect.ensuring(
        Effect.sync(() => {
          link.jobs.delete(id);
        }),
      ),
    );
  });
  const poll = Effect.fn("TeamSharing.poll")(function* (hostId: string, input: TeamPoll) {
    const link: Link = links.get(hostId) ?? { jobs: new Map(), lastSeen: 0 };
    link.lastSeen = yield* Clock.currentTimeMillis;
    links.set(hostId, link);
    if (input.reply) {
      const job = link.jobs.get(input.reply.id);
      if (job?.sent) yield* Deferred.succeed(job.result, input.reply.answer);
    }
    if (!input.verify && !input.reply && ![...link.jobs.values()].some((job) => !job.sent)) {
      const wake = yield* Deferred.make<void>();
      link.wake = wake;
      yield* Deferred.await(wake).pipe(Effect.timeoutOption("10 seconds"));
      if (link.wake === wake) delete link.wake;
    }
    if (input.verify) return null;
    const next = [...link.jobs.values()].find((job) => !job.sent);
    if (next) next.sent = true;
    return next?.work ?? null;
  });
  return { online, poll, ask, disconnect };
});

export const contact = Effect.fn("TeamSharing.contact")(
  function* (hub: { origin: string; key: string }, input: TeamPoll) {
    const client = yield* HttpClient.HttpClient;
    const request = yield* HttpClientRequest.post(hub.origin + TEAM_API + "/bridge").pipe(
      HttpClientRequest.bearerToken(hub.key),
      HttpClientRequest.bodyJson(input),
    );
    const response = yield* client.execute(request);
    return yield* decodeBatch(yield* response.json);
  },
  Effect.provide(FetchHttpClient.layer),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
  Effect.timeout("20 seconds"),
);

export const startConnector = Effect.fn("TeamSharing.startConnector")(function* (
  hub: { origin: string; key: string },
  nodeId: string,
  serve: (member: TeamMember, query: TeamQuery) => Effect.Effect<TeamAnswer, TeamSharingError>,
) {
  let snapshot: readonly TeamMember[] = [];
  let lastSeen = -Infinity;
  let reply: TeamPoll["reply"];
  const exchange = Effect.gen(function* () {
    const batch = yield* contact(hub, {
      nodeId,
      ...(reply ? { reply } : lastSeen === -Infinity ? { verify: nodeId } : {}),
    });
    reply = undefined;
    snapshot = batch.members;
    lastSeen = yield* Clock.currentTimeMillis;
    if (batch.work) {
      const { memberId, query, id } = batch.work;
      const member = snapshot.find((m) => m.memberId === memberId && m.status === "active");
      const answer = member
        ? yield* serve(member, query).pipe(Effect.orElseSucceed(() => null))
        : null;
      reply = { id, answer };
    }
  });
  yield* exchange.pipe(
    Effect.catch(() =>
      Effect.gen(function* () {
        lastSeen = -Infinity;
        snapshot = [];
        reply = undefined;
        yield* Effect.sleep("3 seconds");
      }),
    ),
    Effect.forever,
    Effect.forkScoped,
  );
  return (now: number) => (now - lastSeen < 30000 ? snapshot : null);
});
