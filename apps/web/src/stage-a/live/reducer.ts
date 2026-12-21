import type { StatusFrame, StreamFrame } from "@rakazo/contracts/stage-a/dto";
import { StatusFrameSchema, StreamFrameSchema } from "@rakazo/contracts/stage-a/dto";
export type Domain = Extract<StatusFrame, { kind: "revoked" }>["domain"];
export class OrderedFeed {
  private ack = 0n;
  private epoch = -1n;
  private generation = 0;
  private denied = false;
  private awaiting = false;
  resync() {
    this.generation++;
    this.pending.clear();
    this.awaiting = true;
  }
  private readonly pending = new Map<bigint, StreamFrame | StatusFrame>();
  constructor(
    readonly id: string,
    readonly deliver: (value: StreamFrame | StatusFrame) => void,
    readonly gap: (ack: string) => void,
  ) {}
  get lastAck() {
    return String(this.ack);
  }
  ticket() {
    const generation = this.generation;
    return () => !this.denied && generation === this.generation;
  }
  reset() {
    this.generation++;
    this.pending.clear();
    this.denied = true;
  }
  accept(value: unknown) {
    const frame = StatusFrameSchema.or(StreamFrameSchema).parse(value);
    if (this.denied || ("turnId" in frame ? frame.turnId : frame.subscriptionId) !== this.id)
      return;
    const epoch = BigInt(frame.accessEpoch),
      seq = BigInt(frame.seq);
    if (frame.kind === "revoked") {
      if (frame.domain === "conversation") this.reset();
      else {
        this.pending.clear();
        this.generation++;
        if (seq > this.ack) this.ack = seq;
      }
      if (epoch > this.epoch) this.epoch = epoch;
      this.deliver(frame);
      return;
    }
    if (epoch < this.epoch) return;
    if (epoch > this.epoch && this.epoch >= 0n) {
      this.epoch = epoch;
      this.resync();
      if (frame.kind !== "snapshot") {
        this.gap(this.lastAck);
        return;
      }
    }
    const initial = this.epoch < 0n;
    this.epoch = epoch;
    if (frame.kind === "snapshot" && seq >= this.ack) {
      if (!initial && !this.awaiting && seq === this.ack) return;
      this.awaiting = false;
      this.pending.clear();
      this.ack = seq;
      this.deliver(frame);
      return;
    }
    if (this.awaiting) {
      if (frame.kind === "changed") this.gap(this.lastAck);
      return;
    }
    if (seq <= this.ack) return;
    if (seq > this.ack + 1n) {
      if (this.pending.size < 256) this.pending.set(seq, frame);
      this.gap(this.lastAck);
      return;
    }
    this.ack = seq;
    this.deliver(frame);
    while (!this.denied && this.pending.has(this.ack + 1n)) {
      const next = this.pending.get(++this.ack)!;
      this.pending.delete(this.ack);
      this.deliver(next);
    }
  }
}
