import type { Ref } from "@rakazo/contracts/stage-a";
import type { ClientError } from "@rakazo/core";
import { createDelegationInput, memberDefinition } from "./member.tool-definition.js";
import { hash, WorkError } from "./model.js";

class ParameterError extends WorkError {
  constructor(
    readonly field: string,
    readonly expected: string,
    stale = false,
  ) {
    super(stale ? 409 : 400, false, stale ? "stale" : undefined);
  }
}
function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
function requestKey(dispatch: string, key: string) {
  const h = hash(dispatch, key);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "8" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}
const formats: Record<string, string> = {
  kind: "work_order、delegation_output、artifact、skill 或 evidence",
  id: "1–160 字符的来源编号",
  rev: "1–64 字符的版本字符串",
  digest: "64 位小写十六进制 SHA-256",
  version: "64 位小写十六进制 SHA-256",
  skillId: "已挂载技能编号",
  summary: "1–400 字符摘要",
};
function problem(path: PropertyKey[], unknown = false) {
  const field =
    path
      .map((k, i) => (typeof k === "number" ? "[" + k + "]" : (i ? "." : "") + String(k)))
      .join("") || "args";
  const k = String(path.at(-1));
  const fields = memberDefinition.inputSchema.properties;
  const expected = unknown
    ? "仅允许声明的字段"
    : (formats[k] ??
      (Object.hasOwn(fields, k)
        ? fields[k as keyof typeof fields].description
        : "按示例提供完整对象"));
  return new ParameterError(field, expected);
}

export function normalizeMember(
  args: unknown,
  source: Ref,
  dispatchId: string,
  expectedRevision: number,
  criteriaVersion: number,
  draft: { objective: string; deliverable: string },
) {
  if (!object(args)) throw problem([]);
  const { memberId, memberBotId, work, inputRefs, ...extra } = args;
  if (Object.keys(extra).some((k) => !Object.hasOwn(memberDefinition.inputSchema.properties, k)))
    throw problem([], true);
  if (memberId !== undefined && memberBotId !== undefined) throw problem(["memberId"]);
  const member = memberId ?? memberBotId;
  if (
    typeof member !== "string" ||
    !member.trim() ||
    member !== member.trim() ||
    member.length > 160
  )
    throw problem([memberId !== undefined ? "memberId" : "memberBotId"]);
  if (work !== undefined && inputRefs !== undefined) throw problem(["work"]);
  const simple = work !== undefined || memberId !== undefined;
  const original = { kind: "work_order", ...source };
  const refs =
    work !== undefined
      ? [typeof work === "string" ? { id: work } : work]
      : inputRefs === undefined && simple
        ? [original]
        : inputRefs;
  if (!Array.isArray(refs) || refs.length < 1 || refs.length > 16) throw problem(["inputRefs"]);
  const expanded = refs.map((r, i) => {
    const path = work !== undefined ? "work" : "inputRefs[" + i + "]";
    if (!object(r)) throw new ParameterError(path, "原单引用或完整来源对象");
    if (work !== undefined && r.kind !== undefined && r.kind !== "work_order")
      throw problem(["work"]);
    if (r.kind !== undefined && r.kind !== "work_order") return r;
    if (r.id !== source.id) throw new ParameterError(path + ".id", "必须等于 roster.work.id");
    return { ...original, ...r };
  });
  const partKey =
    extra.partKey === undefined ? "member-" + hash(member).slice(0, 32) : extra.partKey;
  const candidate = createDelegationInput.safeParse({
    ...(simple
      ? {
          runRole: "author",
          objective: draft.objective,
          expectedOutput: draft.deliverable,
          required: true,
        }
      : {}),
    ...extra,
    partKey,
    memberBotId: member,
    inputRefs: expanded,
    idempotencyKey:
      extra.idempotencyKey === undefined && typeof partKey === "string"
        ? requestKey(dispatchId, partKey)
        : extra.idempotencyKey,
    expectedRevision,
    criteriaVersion,
    dispatchId,
    parentRunId: dispatchId,
    round: 1,
  });
  if (!candidate.success) {
    const issue = candidate.error.issues[0]!;
    const path =
      work !== undefined && issue.path[0] === "inputRefs"
        ? ["work", ...issue.path.slice(2)]
        : issue.path;
    throw problem(path, issue.code === "unrecognized_keys");
  }
  for (const [i, ref] of candidate.data.inputRefs.entries()) {
    if (ref.kind !== "work_order") continue;
    for (const k of ["rev", "digest"] as const)
      if (ref[k] !== source[k])
        throw new ParameterError(
          (work !== undefined ? "work" : "inputRefs[" + i + "]") + "." + k,
          "须匹配当前 roster.work，原单可省略此字段",
          true,
        );
  }
  return candidate.data;
}

export function memberFailure(error: ClientError) {
  const code = error.code ?? error.kind;
  const conflict = error.kind === "CONFLICT";
  const status = conflict ? 409 : error.kind === "BAD_REQUEST" ? 400 : 403;
  const fields =
    error instanceof ParameterError ? { field: error.field, expected: error.expected } : {};
  const reason =
    status === 400
      ? "参数格式错误"
      : status === 403
        ? "权限或委派范围拒绝"
        : code === "REQUEST_ID_REUSED" || code === "DELEGATION_SLOT_OCCUPIED"
          ? "本轮分工或请求编号冲突"
          : "原单或来源版本已变更";
  const nextAction =
    status === 400
      ? "根据字段格式修正，原单请直接引用 roster.work.id"
      : status === 403
        ? "停止派发，核对成员、权限与复核人"
        : "停止派发，刷新原单并核对版本及已有分工，不要换键重派";
  return { ok: false, status, code, reason, ...fields, nextAction, retryable: false };
}
