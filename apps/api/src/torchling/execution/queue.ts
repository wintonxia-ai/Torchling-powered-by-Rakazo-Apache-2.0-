import { randomUUID } from "node:crypto";
import { hash } from "../../routes/torchling-work/model.js";
import type { Authority, HostAuthorization, HostFlags, Task, Tenant } from "./dispatch.js";
import {
  acceptance,
  assignmentMatches,
  closedHosts,
  currentAuthority,
  requireHost,
  withinParent,
} from "./dispatch.js";
import type { Answer, VerifiedEvidence } from "./evidence.js";
import { ExecutionEvidence } from "./evidence.js";
import type { ExecutionCommand, Snapshot } from "./model.js";
import { checkedSnapshot, command, refuse } from "./model.js";

type Input<K> = Extract<ExecutionCommand, { kind: K }>;
type Route = NonNullable<Snapshot["route"]>;
type Slot = {
  route: Route;
  acceptance: string;
  lead: Task;
  attempts: Map<string, Task>;
  requests: Map<string, { digest: string; task: Task }>;
  sent: Map<string, HostAuthorization>;
};
type Reader = {
  now(): number;
  // A synchronous snapshot of *current* locked state. No grant is carried
  // from reserve to dispatch. Null assignment requests the T17 lead.
  current(workId: string, path: Route["path"], assignmentId: string | null): Authority | null;
  authenticate?(task: Task): Promise<HostAuthorization | null>;
  verifiedEvidence?(evidenceId: string): VerifiedEvidence | null;
  mayAnswer?(userId: string, conversationId: string): boolean;
};

function parse<K extends ExecutionCommand["kind"]>(kind: K, input: Input<K>): Input<K> {
  const parsed = command.safeParse(input);
  if (!parsed.success || parsed.data.kind !== kind) refuse("INVALID_INPUT");
  return parsed.data as Input<K>;
}

function register(a: Authority, route: Route): Task {
  const { org, spaceId, userId, workId, revision, botId, assignmentId, parentAttemptId, target } =
    a;
  const { routeId, generation, fence } = route;
  return {
    org,
    spaceId,
    userId,
    workId,
    revision,
    botId,
    assignmentId,
    parentAttemptId,
    target,
    routeId,
    generation,
    fence,
    attemptId: randomUUID(),
  };
}

function pin(t: Task): Input<"dispatch"> {
  return {
    kind: "dispatch",
    workId: t.workId,
    expectedRevision: t.revision,
    attemptId: t.attemptId,
    routeId: t.routeId,
    generation: t.generation,
    fence: t.fence,
  };
}

// One book per org and space. The creator is checked against the winner,
// never used as an extra key that could open another route for this work.
class OrderBook {
  readonly #orders = new Map<string, Slot>();
  readonly evidence = new ExecutionEvidence();

  find(workId: string, userId: string) {
    const slot = this.#orders.get(workId);
    if (slot && slot.lead.userId !== userId) refuse("FORBIDDEN");
    return slot;
  }

  // Insert if absent in one synchronous operation. No callbacks or await
  // between the lookup and the write, including on a first reservation.
  occupy(candidate: Slot) {
    const { workId, userId } = candidate.lead;
    const winner = this.find(workId, userId);
    if (winner) return winner;
    this.#orders.set(workId, candidate);
    return candidate;
  }

  // The shared attempt record is the consumption fence across consumers.
  take(slot: Slot, task: Task, grant: HostAuthorization) {
    if (
      this.#orders.get(task.workId) !== slot ||
      slot.route.state !== "active" ||
      slot.attempts.get(task.attemptId) !== task ||
      slot.sent.has(task.attemptId)
    )
      refuse("ROUTE_CONFLICT");
    slot.sent.set(task.attemptId, grant);
  }
}

// Default queues in this module share a single offline backend. Tests can
// create a fresh backend to represent a completely independent installation.
const openBook = Symbol("execution order book");
export class ExecutionStore {
  readonly #spaces = new Map<string, OrderBook>();

  // Keep the mutable slots and authenticated receipts inside this module.
  [openBook]({ org, spaceId }: Tenant) {
    const key = JSON.stringify([org, spaceId]);
    const existing = this.#spaces.get(key);
    if (existing) return existing;
    const book = new OrderBook();
    this.#spaces.set(key, book);
    return book;
  }
}

const sharedStore = new ExecutionStore();

// No transport or durable outbox. K2 remains closed in the DB adapter.
export class ExecutionQueue {
  readonly #book: OrderBook;
  #returned = 0;
  readonly #tenant: Tenant;
  readonly #reader: Reader;
  readonly #flags: HostFlags;

  constructor(tenant: Tenant, reader: Reader, flags: HostFlags = closedHosts, store = sharedStore) {
    this.#isolated();
    this.#tenant = { ...tenant };
    this.#book = store[openBook](this.#tenant);
    this.#reader = reader;
    this.#flags = flags;
  }

  #isolated() {
    if (process.env.NODE_ENV !== "test" || process.env.TORCHLING_ISOLATED_DRAFTS !== "1")
      refuse("FORBIDDEN");
  }

  get dispatchedCount() {
    // Local observation only. Adding counters across consumers counts each
    // successful handoff once. Occupancy and consumption live in the book.
    return this.#returned;
  }

  #slot(workId: string) {
    this.#isolated();
    const slot = this.#book.find(workId, this.#tenant.userId);
    if (!slot) refuse("ROUTE_CONFLICT");
    return slot;
  }

  #read(
    workId: string,
    expectedRevision: number,
    path: Route["path"],
    assignmentId: string | null,
    at?: number,
  ) {
    this.#isolated();
    const a = currentAuthority(
      { ...this.#tenant, workId, expectedRevision },
      this.#reader.current(workId, path, assignmentId),
      at ?? this.#reader.now(),
    );
    if (a.target.path !== path) refuse("ROUTE_CONFLICT");
    return a;
  }

  #live(slot: Slot, task: Task, at?: number): Snapshot {
    const { workId, revision, parentAttemptId, assignmentId } = task;
    const a = this.#read(
      workId,
      revision,
      slot.route.path,
      parentAttemptId ? assignmentId : null,
      at,
    );
    if (!assignmentMatches(a, task)) refuse("FORBIDDEN");
    if (acceptance(a) !== slot.acceptance) refuse("INVALID_ACCEPTANCE");
    if (parentAttemptId) this.#live(slot, slot.lead, at);
    return {
      workId,
      revision,
      route: slot.route,
      attemptId: task.attemptId,
      workState: a.state,
      replayed: false,
    };
  }

  reserve(value: Input<"reserve">) {
    const input = parse("reserve", value);
    const { workId, expectedRevision, requestId, path } = input;
    const a = this.#read(workId, expectedRevision, path, null);
    if (a.parentAttemptId !== null) refuse("FORBIDDEN");
    if (
      input.path === "orca_local" &&
      (a.target.path !== input.path ||
        a.target.deviceId !== input.deviceId ||
        a.target.bindingId !== input.bindingId ||
        a.target.bindingVersion !== input.bindingVersion)
    )
      refuse("STALE_BINDING");
    const route: Route = {
      path,
      state: "active",
      workRevision: a.revision,
      generation: 1,
      fence: 1,
      routeId: randomUUID(),
    };
    const lead = register(a, route);
    const digest = hash(input);
    const slot = this.#book.occupy({
      route,
      lead,
      acceptance: acceptance(a),
      attempts: new Map([[lead.attemptId, lead]]),
      requests: new Map([[requestId, { digest, task: lead }]]),
      sent: new Map(),
    });
    if (slot.lead === lead) return pin(lead);
    const prior = slot.requests.get(requestId);
    if (!prior) refuse("ROUTE_OCCUPIED");
    if (prior.digest !== digest) refuse("REQUEST_CONFLICT");
    checkedSnapshot(this.#live(slot, prior.task), pin(prior.task));
    return pin(prior.task);
  }

  child(value: Input<"child">) {
    const input = parse("child", value);
    const { workId, expectedRevision, requestId, assignmentId } = input;
    const slot = this.#slot(workId);
    checkedSnapshot(this.#live(slot, slot.lead), input);
    const a = this.#read(workId, expectedRevision, slot.route.path, assignmentId);
    if (
      a.parentAttemptId !== slot.lead.attemptId ||
      a.assignmentId !== assignmentId ||
      assignmentId === slot.lead.assignmentId ||
      a.botId === slot.lead.botId ||
      !withinParent(a.target, slot.lead.target) ||
      acceptance(a) !== slot.acceptance
    )
      refuse("NO_CHILD_ASSIGNMENT");
    const prior = slot.requests.get(requestId);
    if (prior) {
      if (prior.digest !== hash(input) || !assignmentMatches(a, prior.task))
        refuse("REQUEST_CONFLICT");
      return pin(prior.task);
    }
    for (const t of slot.attempts.values()) {
      if (t.assignmentId === assignmentId) refuse("ROUTE_OCCUPIED");
    }
    const child = register(a, slot.route);
    slot.attempts.set(child.attemptId, child);
    slot.requests.set(requestId, { digest: hash(input), task: child });
    return pin(child);
  }

  async dequeue(value: Input<"dispatch">): Promise<Task> {
    const input = parse("dispatch", value);
    const slot = this.#slot(input.workId);
    const t = slot.attempts.get(input.attemptId);
    if (!t || slot.sent.has(t.attemptId)) refuse("ROUTE_CONFLICT");
    const state = checkedSnapshot(this.#live(slot, t), input);
    const enabled =
      slot.route.path === "orca_local" ? this.#flags.orcaLocalHost : this.#flags.remoteGatewayHost;
    if (enabled !== true || !this.#reader.authenticate)
      return requireHost(state, this.#flags, null);

    const proof = await this.#reader.authenticate(structuredClone(t));
    // Reacquire the bindings after attestation. Individual reads can span
    // an expiry boundary, so they cannot themselves authorize the handoff.
    checkedSnapshot(this.#live(slot, t), input);
    const result = structuredClone(t);
    // From this instant through take, the current lead, any child and the
    // host are all checked synchronously against the same clock sample.
    const now = this.#reader.now();
    const locked = checkedSnapshot(this.#live(slot, t, now), input);
    const grant = requireHost(locked, this.#flags, {
      task: t,
      authorization: proof,
      now,
    });
    this.#book.take(slot, t, grant);
    this.#returned++;
    return result;
  }

  unknown(value: Input<"unknown">) {
    const input = parse("unknown", value);
    const slot = this.#slot(input.workId);
    const t = slot.attempts.get(input.attemptId);
    if (!t) refuse("ROUTE_CONFLICT");
    const state = this.#live(slot, t);
    checkedSnapshot({ ...state, route: { ...slot.route, state: "unknown" } }, input);
    const prior = slot.requests.get(input.requestId);
    const digest = hash(input);
    if (prior) {
      if (prior.digest !== digest) refuse("REQUEST_CONFLICT");
      return;
    }
    if (slot.route.state !== "active") refuse("ROUTE_CONFLICT");
    slot.requests.set(input.requestId, { digest, task: t });
    slot.route.state = "unknown";
  }

  receipt(value: Input<"receipt"> & { attemptId: string }) {
    const input = parse("receipt", value);
    const slot = this.#slot(input.workId);
    const evidence = this.#reader.verifiedEvidence?.(input.evidenceId);
    if (!evidence?.event || !input.attemptId) refuse("UNVERIFIED_RECEIPT");
    if (input.attemptId !== evidence.event.attemptId) refuse("RECEIPT_CONFLICT");
    const grant = slot.sent.get(input.attemptId);
    if (!grant || grant.task.workId !== input.workId) refuse("UNVERIFIED_RECEIPT");
    const state = checkedSnapshot(this.#live(slot, grant.task), input);
    return this.#book.evidence.record(state, grant, this.#reader.now(), input.evidenceId, evidence);
  }

  answer(value: Answer) {
    const slot = this.#slot(value.workId);
    const grant = slot.sent.get(value.attemptId);
    if (!grant || grant.task.workId !== value.workId) refuse("CLARIFICATION_CONFLICT");
    checkedSnapshot(this.#live(slot, grant.task), pin(grant.task));
    return this.#book.evidence.answer(
      value,
      grant,
      this.#reader.now(),
      (user, conversation) => this.#reader.mayAnswer?.(user, conversation) === true,
    );
  }
}
