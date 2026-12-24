import { randomUUID } from "node:crypto";
import type { CadJob } from "@rakazo/contracts/cad-preview";

export type CadSubscriber = { org: string; doc: string; ticket: string; expires: number };
export type CadTask<S extends CadSubscriber> = {
  key: string;
  org: string;
  doc: string;
  job: CadJob;
  subscriptions: Map<string, S>;
  abort: AbortController;
  until: number;
};
export class CadQueue<S extends CadSubscriber> {
  readonly jobs = new Map<string, CadTask<S>>();
  private readonly waiting = new Map<string, CadTask<S>[]>();
  private last?: string;
  readonly limit: number;
  constructor(limit = 8) {
    this.limit = limit;
  }
  submit(key: string, s: S, now = Date.now(), hit?: Extract<CadJob, { status: "succeeded" }>) {
    const tasks = [...this.jobs.values()].filter((t) => t.org === s.org);
    const existing = tasks.find(
      (t) =>
        t.key === key &&
        t.doc === s.doc &&
        !t.abort.signal.aborted &&
        (hit ? t.job.jobId === hit.jobId : ["queued", "running"].includes(t.job.status)),
    );
    if (existing) {
      if (existing.subscriptions.size >= 64 && !existing.subscriptions.has(s.ticket)) return;
      existing.subscriptions.set(s.ticket, s);
      return existing;
    }
    if (
      tasks.length >= 128 ||
      (!hit &&
        tasks.filter((t) => ["queued", "running"].includes(t.job.status)).length >= this.limit)
    )
      return;
    const job: CadJob = hit ?? { jobId: randomUUID(), status: "queued" };
    const task: CadTask<S> = {
      key,
      job,
      org: s.org,
      doc: s.doc,
      subscriptions: new Map([[s.ticket, s]]),
      abort: new AbortController(),
      until: now + 180000,
    };
    this.jobs.set(job.jobId, task);
    if (!hit) {
      const q = this.waiting.get(s.org) ?? [];
      q.push(task);
      this.waiting.set(s.org, q);
    }
    return task;
  }
  next(now = Date.now()) {
    this.sweep(now);
    while (this.waiting.size) {
      const org = [...this.waiting.keys()].find((x) => x !== this.last) ?? this.last;
      if (!org) return;
      const q = this.waiting.get(org);
      if (!q) return;
      this.waiting.delete(org);
      const task = q.shift();
      if (q.length) this.waiting.set(org, q);
      if (task && !task.abort.signal.aborted && task.job.status === "queued") {
        this.last = org;
        task.job = { jobId: task.job.jobId, status: "running" };
        return task;
      }
    }
  }
  release(task: CadTask<S>, ticket: string) {
    task.subscriptions.delete(ticket);
    if (!task.subscriptions.size) {
      task.abort.abort();
      if (this.jobs.get(task.job.jobId) === task) this.jobs.delete(task.job.jobId);
    }
  }
  sweep(now = Date.now()) {
    for (const task of this.jobs.values()) {
      for (const s of task.subscriptions.values())
        if (s.expires <= now) this.release(task, s.ticket);
      if (task.job.status === "queued" && task.until <= now) {
        task.abort.abort();
        task.job = { jobId: task.job.jobId, status: "blocked", reason: "queue_full" };
      }
    }
  }
  cancel(org?: string, doc?: string) {
    for (const task of this.jobs.values())
      if ((!org || org === task.org) && (!doc || doc === task.doc))
        for (const id of task.subscriptions.keys()) this.release(task, id);
  }
}
