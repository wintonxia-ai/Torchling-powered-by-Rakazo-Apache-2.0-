import type { ExecutionContext, PositionPin, Scope, StepRequest } from "@rakazo/contracts/stage-a";
import { PositionPinSchema, StepRequestSchema, sameRef } from "@rakazo/contracts/stage-a";
import type { PositionBody, VersionEntry } from "@rakazo/db";
import { measurePosition, positionLabels, sixFields } from "@rakazo/db";

export type ActivationTask = {
  role?: string;
  specialty?: string;
  required: boolean;
  aux?: readonly { role: string; dutyIds: readonly string[] }[];
};
export function selectPositions(entries: readonly VersionEntry[], task: ActivationTask) {
  if (!entries.length && !task.required && !task.role && !task.specialty && !task.aux?.length)
    return null;
  if (task.role && task.specialty && task.role !== task.specialty)
    throw Error("岗位冲突，请选择或拆分");
  const requested = task.role ?? task.specialty;
  const matching = entries.filter((v) =>
    requested ? v.position.id === requested : entries.length === 1 || v.isDefault,
  );
  const [primary] = matching;
  if (!primary || matching.length !== 1) throw Error("缺岗或多岗冲突，请选择或拆分");
  const additions = (task.aux ?? []).map((a) => {
    const aux = entries.filter((v) => v.position.id === a.role);
    const v = aux[0];
    if (
      aux.length !== 1 ||
      !v ||
      !a.dutyIds.length ||
      a.role === primary.position.id ||
      a.dutyIds.some((id) => !v.duties.includes(id))
    )
      throw Error("辅助职责不可用");
    return { position: v.position, appointment: v.appointment, dutyIds: a.dutyIds };
  });
  const reason: PositionPin["reason"] = additions.length
    ? "composite"
    : entries.length === 1
      ? "single"
      : task.role
        ? "explicit"
        : task.specialty
          ? "professional"
          : "default";
  return { primary: primary.position, appointment: primary.appointment, reason, additions };
}
export function renderPosition(input: PositionPin) {
  const p = PositionPinSchema.parse(input);
  const m = measurePosition(p.six, p.limit);
  if (m.length !== p.length || m.contentDigest !== p.contentDigest)
    throw Error("岗位摘要或长度未通过核对");
  return { six: m.six, digest: m.contentDigest, text: m.text };
}

export class PositionCache {
  private readonly bodies = new Map<string, PositionBody>();
  invalidate() {
    this.bodies.clear();
  }
  async resolve(
    scope: Scope,
    entries: readonly VersionEntry[],
    task: ActivationTask,
    language: string,
    limit: number,
    load: (ref: VersionEntry["position"]) => Promise<PositionBody>,
    locked?: PositionPin,
  ) {
    const choice = locked ?? selectPositions(entries, task);
    if (!choice) return null;
    const get = async (v: Pick<VersionEntry, "appointment" | "position">) => {
      if (
        !entries.some(
          (a) => a.position.id === v.position.id && sameRef(a.appointment, v.appointment),
        )
      )
        throw Error("撤岗，暂停并重新判定");
      const key = JSON.stringify([
        scope.orgId,
        scope.spaceId,
        scope.botId,
        v.appointment,
        v.position,
        language,
      ]);
      const old = this.bodies.get(key);
      if (old) return old;
      const body = structuredClone(await load(v.position));
      const value = measurePosition(sixFields(body), limit);
      if (value.contentDigest !== v.position.digest) throw Error("岗位版本或内容不一致");
      if (this.bodies.size >= 512) this.invalidate();
      this.bodies.set(key, body);
      return body;
    };
    const body = await get({ position: choice.primary, appointment: choice.appointment });
    const six = sixFields(body),
      duties = [...six[1]];
    for (const a of choice.additions) {
      const source = await get(a);
      for (const id of a.dutyIds) {
        const duty = Object.hasOwn(source.responsibilities, id) && source.responsibilities[id];
        if (!duty) throw Error("辅助职责缺失");
        duties.push(duty);
      }
    }
    const { text: _, ...m } = measurePosition(
      [six[0], duties, six[2], six[3], six[4], six[5]],
      limit,
    );
    if (locked && (!locked.locked || renderPosition(locked).digest !== m.contentDigest))
      throw Error("锁版依据不符");
    return PositionPinSchema.parse({
      ...choice,
      ...m,
      reason: locked ? "inFlight" : choice.reason,
      locked: !!locked,
    });
  }
}

const oldMarker = "本轮岗位核对";
export function hasPositionCopy(s: string) {
  return s.includes(oldMarker) || positionLabels.some((label) => s.includes(`【${label}】`));
}
export function cleanHistory(step: StepRequest): StepRequest {
  const [platform, identity, position, task, skills, memory, history, latest] = step.layers;
  const clean = history.filter(
    (h) =>
      !(
        h.role === "assistant" &&
        !h.toolCallId &&
        h.fragments.every((f) => hasPositionCopy(f.body))
      ),
  );
  return StepRequestSchema.parse({
    layers: [platform, identity, position, task, skills, memory, clean, latest],
    tools: step.tools,
  });
}
export function systemSlot(ctx: ExecutionContext, raw: StepRequest) {
  const step = StepRequestSchema.parse(raw);
  const [platform, identity, six, task, skills, memory, history, latest] = step.layers;
  if (ctx.scope.channel === "supervision" && step.tools.length) throw Error("督导通道禁用工具");
  const rendered = ctx.position && renderPosition(ctx.position);
  if (JSON.stringify(six) !== JSON.stringify(rendered?.six ?? null))
    throw Error("岗位缺失或版本不匹配");
  if (
    rendered &&
    [
      platform,
      identity,
      ...history.flatMap((item) => item.fragments.map((f) => f.body)),
      ...memory.map((f) => f.body),
    ].some((t) => t.includes(JSON.stringify(rendered.six)))
  )
    throw Error("重复岗位副本");
  if (
    hasPositionCopy(
      JSON.stringify([platform, identity, task, skills, memory, history, latest, step.tools]),
    )
  )
    throw Error("重复岗位或历史核岗提示");
  if (
    /\d{4}-\d\d-\d\dT\d\d:|[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}/i.test(
      [platform, identity, rendered?.text].join("\n"),
    )
  )
    throw Error("不稳定的提示前缀");
  // History and latest remain protocol messages, never promoted into the system slot.
  return [
    platform,
    identity,
    rendered?.text,
    JSON.stringify(task),
    JSON.stringify(skills),
    JSON.stringify(memory),
  ]
    .filter(Boolean)
    .join("\n\n");
}
export function guardSystem(expected: string, actual: string) {
  if (expected !== actual)
    throw Error(
      !hasPositionCopy(actual) && hasPositionCopy(expected)
        ? "应有岗位缺失"
        : "系统位变更或重复岗位",
    );
}
